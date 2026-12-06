// Build-time index of the .archive files a resource ships through resource.toml file[] (assets.json),
// for sdk.resource.Depot (src/resource-depot.js). Clean-room reader written only from the public RDAR
// layout on https://wiki.redmodding.org/cyberpunk-2077-modding/developers/file-formats (header, file list,
// 56-byte file records with NameHash64 = FNV1a64 of the path, 16-byte segments, uint64 dependencies).
// Only the header and the file list are read: file contents are never decompressed or copied.
// Names: the archive stores hashes only. Optional depot paths (--names) are hashed with the SDK
// ResourcePath::HashSanitized port (src/hashing.js) and kept only when the hash is present.
'use strict';
const HEADER_SIZE = 44, LIST_FIXED = 28, RECORD_SIZE = 56, SEGMENT_SIZE = 16, DEPENDENCY_SIZE = 8;
const SUPPORTED_VERSIONS = [12]; // wiki: "Currently 12"; other versions are refused, never guessed
const INDEX_BYTES_LIMIT = 256 * 1024 * 1024, ARCHIVE_LIMIT = 256, ENTRY_LIMIT = 2000000, NAME_LIMIT = 1000000;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function bufferReader(buf) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) throw Error('Expected a Buffer');
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  return {size: b.length, read: (pos, len) => b.subarray(pos, pos + len)};
}
function fileReader(fs, file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  return {size, close: () => fs.closeSync(fd), read(pos, len) {
    const out = Buffer.alloc(len);
    let done = 0;
    while (done < len) { const n = fs.readSync(fd, out, done, len - done, pos + done); if (!n) break; done += n; }
    if (done !== len) throw Error('Unexpected end of archive');
    return out;
  }};
}
const safe = (v, what) => { if (v > MAX_SAFE) throw Error(what + ' too large'); return Number(v); };

// Parses the RDAR header and file list. Throws on anything outside the documented layout (fail closed).
function parseArchive(input, label = 'archive') {
  const r = input && typeof input.read === 'function' && Number.isSafeInteger(input.size) ? input : bufferReader(input);
  const fail = m => { throw Error(label + ': ' + m); };
  if (r.size < HEADER_SIZE) fail('file smaller than the 44-byte RDAR header');
  const h = r.read(0, HEADER_SIZE);
  if (h.length !== HEADER_SIZE || h.toString('latin1', 0, 4) !== 'RDAR') fail('missing RDAR magic');
  const version = h.readUInt32LE(4);
  if (!SUPPORTED_VERSIONS.includes(version)) fail('unsupported RDAR version ' + version);
  const indexPosition = safe(h.readBigUInt64LE(8), 'IndexPosition'), indexSize = h.readUInt32LE(16);
  const debugPosition = h.readBigUInt64LE(20).toString(), debugSize = h.readUInt32LE(28);
  const declaredFilesize = h.readBigUInt64LE(32).toString(), customDataLength = h.readUInt32LE(40);
  if (indexPosition < HEADER_SIZE) fail('IndexPosition inside the header');
  if (indexSize < LIST_FIXED) fail('IndexSize smaller than the file list header');
  if (indexSize > INDEX_BYTES_LIMIT) fail('file list larger than 256 MiB');
  if (indexPosition + indexSize > r.size) fail('file list outside the file');
  const list = r.read(indexPosition, indexSize);
  if (list.length !== indexSize) fail('truncated file list');
  const fileTableOffset = list.readUInt32LE(0), fileTableSize = list.readUInt32LE(4), crc = list.readBigUInt64LE(8).toString();
  const fileCount = list.readUInt32LE(16), segmentCount = list.readUInt32LE(20), dependencyCount = list.readUInt32LE(24);
  if (fileTableOffset !== 8) fail('FileTableOffset is ' + fileTableOffset + ', expected 8');
  if (fileCount > ENTRY_LIMIT) fail('too many file records');
  const need = LIST_FIXED + fileCount * RECORD_SIZE + segmentCount * SEGMENT_SIZE + dependencyCount * DEPENDENCY_SIZE;
  if (need > indexSize) fail('file list counts exceed IndexSize');
  const segOff = LIST_FIXED + fileCount * RECORD_SIZE, depOff = segOff + segmentCount * SEGMENT_SIZE;
  const segments = [];
  for (let i = 0; i < segmentCount; i++) {
    const o = segOff + i * SEGMENT_SIZE;
    const offset = safe(list.readBigUInt64LE(o), 'segment offset'), zsize = list.readUInt32LE(o + 8), size = list.readUInt32LE(o + 12);
    if (offset + zsize > r.size) fail('segment ' + i + ' outside the file');
    segments.push({offset, zsize, size});
  }
  const records = [], seen = new Set();
  for (let i = 0; i < fileCount; i++) {
    const o = LIST_FIXED + i * RECORD_SIZE;
    const hash = list.readBigUInt64LE(o).toString();
    if (seen.has(hash)) fail('duplicate name hash ' + hash);
    seen.add(hash);
    const rec = {hash, timestamp: list.readBigInt64LE(o + 8).toString(), inlineSegments: list.readUInt32LE(o + 16),
      segmentsStart: list.readUInt32LE(o + 20), segmentsEnd: list.readUInt32LE(o + 24),
      dependenciesStart: list.readUInt32LE(o + 28), dependenciesEnd: list.readUInt32LE(o + 32),
      sha1: list.toString('hex', o + 36, o + 56)};
    if (rec.segmentsStart > rec.segmentsEnd || rec.segmentsEnd > segmentCount) fail('record ' + i + ' segment range invalid');
    if (rec.dependenciesStart > rec.dependenciesEnd || rec.dependenciesEnd > dependencyCount) fail('record ' + i + ' dependency range invalid');
    // The wiki names SegmentsEnd "index of the last file segment" without saying whether it is inclusive;
    // only the first segment (the main buffer) is used for size/zsize, the raw range is kept as is.
    const first = rec.segmentsStart < segmentCount ? segments[rec.segmentsStart] : null;
    rec.size = first ? first.size : null;
    rec.zsize = first ? first.zsize : null;
    records.push(rec);
  }
  const dependencies = [];
  for (let i = 0; i < dependencyCount; i++) dependencies.push(list.readBigUInt64LE(depOff + i * DEPENDENCY_SIZE).toString());
  return {version, indexPosition, indexSize, debugPosition, debugSize, declaredFilesize, customDataLength,
    fileTableOffset, fileTableSize, crc, fileCount, segmentCount, dependencyCount, records, segments, dependencies};
}

function loadHashing(fs, path) {
  const vm = require('node:vm');
  const file = path.join(__dirname, '..', 'src', 'hashing.js');
  return vm.runInNewContext(fs.readFileSync(file, 'utf8') + '\nRED4extMPHashing', {});
}

function assetArchives(fs, path, root) {
  let entries;
  try { entries = JSON.parse(fs.readFileSync(path.join(root, 'assets.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw Error('assets.json cannot be read: ' + String(error.message || error)); }
  if (!Array.isArray(entries)) throw Error('assets.json must contain an array');
  return entries.filter(e => typeof e === 'string' && /\.archive$/i.test(e));
}

// Builds the JSON index read by src/resource-depot.js. archives: asset paths (default: every .archive in
// assets.json); names: optional depot paths to annotate.
function buildIndex({fs, path, root, archives, names = [], hashing = null, crypto = require('node:crypto')} = {}) {
  if (!fs || !path || typeof root !== 'string') throw Error('buildIndex requires {fs, path, root}');
  const list = archives ?? assetArchives(fs, path, root);
  if (!Array.isArray(list)) throw Error('archives must be an array');
  if (list.length > ARCHIVE_LIMIT) throw Error('Too many archives (limit ' + ARCHIVE_LIMIT + ')');
  if (!Array.isArray(names) || names.length > NAME_LIMIT || names.some(n => typeof n !== 'string')) throw Error('names must be an array of strings');
  const assetRoot = path.join(root, 'assets');
  const out = {format: 1, kind: 'red4ext-mp-archive-index', hash: 'ResourcePath.HashSanitized (FNV-1a 64)', archives: [], entries: [], names: {}};
  const seenPaths = new Set();
  let total = 0;
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.includes('\\') || !entry.startsWith('assets/') || entry.split('/').some(s => !s || s === '.' || s === '..') ||
      !/^[a-zA-Z0-9_ .\/-]+$/.test(entry) || !/\.archive$/i.test(entry)) throw Error('Unsupported/unsafe archive path: ' + String(entry));
    if (seenPaths.has(entry)) throw Error('Duplicate archive: ' + entry);
    seenPaths.add(entry);
    const file = path.join(root, entry);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('Archive must not be a link: ' + entry);
    if (!fs.statSync(file).isFile() || !fs.realpathSync(file).startsWith(fs.realpathSync(assetRoot) + path.sep)) throw Error('Invalid archive file: ' + entry);
    const reader = fileReader(fs, file);
    let parsed;
    try { parsed = parseArchive(reader, entry); } finally { reader.close(); }
    const sha256 = hashFile(fs, file, crypto);
    total += parsed.records.length;
    if (total > ENTRY_LIMIT) throw Error('Too many indexed files (limit ' + ENTRY_LIMIT + ')');
    const idx = out.archives.length;
    out.archives.push({path: entry, version: parsed.version, bytes: reader.size, files: parsed.fileCount, segments: parsed.segmentCount,
      dependencies: parsed.dependencyCount, sha256});
    for (const r of parsed.records) out.entries.push([r.hash, idx, r.size, r.zsize]);
  }
  const cmp = (a, b) => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0); // numeric order of decimal strings
  out.entries.sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]);
  if (names.length) {
    const h = hashing ?? loadHashing(fs, path);
    const present = new Set(out.entries.map(e => e[0]));
    for (const n of names) {
      const text = n.trim();
      if (!text) continue;
      const hash = h.ResourcePath.HashSanitized(text);
      if (present.has(hash) && !Object.prototype.hasOwnProperty.call(out.names, hash)) out.names[hash] = h.ResourcePath.Sanitize(text);
    }
  }
  return out;
}

function hashFile(fs, file, crypto) {
  const hash = crypto.createHash('sha256'), fd = fs.openSync(file, 'r'), buf = Buffer.alloc(1024 * 1024);
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

module.exports = {parseArchive, buildIndex, bufferReader, HEADER_SIZE, LIST_FIXED, RECORD_SIZE, SEGMENT_SIZE, SUPPORTED_VERSIONS};

if (require.main === module) {
  const fs = require('node:fs'), path = require('node:path');
  const args = process.argv.slice(2), opt = {};
  for (let i = 0; i < args.length; i++) {
    if (['--root', '--out', '--names'].includes(args[i]) && i + 1 < args.length) opt[args[i].slice(2)] = args[++i];
    else { console.error('Unknown argument: ' + args[i]); process.exit(2); }
  }
  const root = path.resolve(opt.root ?? path.resolve(__dirname, '..'));
  try {
    const names = opt.names ? fs.readFileSync(path.resolve(opt.names), 'utf8').split(/\r?\n/) : [];
    const index = buildIndex({fs, path, root, names});
    const text = JSON.stringify(index) + '\n';
    // Link-safe (tools/safe-write.cjs): inside the project no folder or target may be a link or junction.
    if (opt.out) { require('./safe-write.cjs').writeFileSafe({fs, path, root, file: path.resolve(opt.out), data: text}); console.log('Indexed ' + index.entries.length + ' files from ' + index.archives.length + ' archives -> ' + path.resolve(opt.out)); }
    else process.stdout.write(text);
  } catch (error) { console.error('[ERROR] ' + String(error.message || error)); process.exitCode = 1; }
}
