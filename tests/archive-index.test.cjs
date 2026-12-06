const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const ai = require('../tools/archive-index.cjs');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');

// Independent FNV-1a 64 reference over the sanitized path (lowercase, "\" separators), used to check
// that the index tool and src/hashing.js agree on archive name hashes.
function fnv1a64(text) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(text, 'utf8')) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h;
}
const depotHash = p => fnv1a64(p.toLowerCase().replace(/[\\/]+/g, '\\').replace(/^\\/, ''));

// Synthetic RDAR v12 writer following the public wiki layout: header (44), file data, file list.
function buildArchive(files, {version = 12, deps = [], tamper = null} = {}) {
  const data = [], segments = [];
  let cursor = 44;
  const records = files.map(f => {
    const start = segments.length;
    for (const seg of f.segments ?? [{data: Buffer.from('payload')}]) {
      const bytes = seg.data ?? Buffer.alloc(seg.zsize ?? 0);
      segments.push({offset: seg.offset ?? cursor, zsize: seg.zsize ?? bytes.length, size: seg.size ?? bytes.length});
      data.push(bytes); cursor += bytes.length;
    }
    return {hash: f.hash, start, end: f.end ?? segments.length, depStart: f.depStart ?? 0, depEnd: f.depEnd ?? 0, sha1: f.sha1 ?? Buffer.alloc(20, 0xab)};
  });
  const listSize = 28 + records.length * 56 + segments.length * 16 + deps.length * 8;
  const list = Buffer.alloc(listSize);
  list.writeUInt32LE(8, 0); list.writeUInt32LE(listSize - 8, 4); list.writeBigUInt64LE(0x1234n, 8);
  list.writeUInt32LE(records.length, 16); list.writeUInt32LE(segments.length, 20); list.writeUInt32LE(deps.length, 24);
  records.forEach((r, i) => {
    const o = 28 + i * 56;
    list.writeBigUInt64LE(r.hash, o); list.writeBigInt64LE(132000000000000000n, o + 8); list.writeUInt32LE(0, o + 16);
    list.writeUInt32LE(r.start, o + 20); list.writeUInt32LE(r.end, o + 24); list.writeUInt32LE(r.depStart, o + 28); list.writeUInt32LE(r.depEnd, o + 32);
    r.sha1.copy(list, o + 36);
  });
  const segOff = 28 + records.length * 56;
  segments.forEach((s, i) => { const o = segOff + i * 16; list.writeBigUInt64LE(BigInt(s.offset), o); list.writeUInt32LE(s.zsize, o + 8); list.writeUInt32LE(s.size, o + 12); });
  deps.forEach((d, i) => list.writeBigUInt64LE(d, segOff + segments.length * 16 + i * 8));
  const header = Buffer.alloc(44);
  header.write('RDAR', 0, 'latin1'); header.writeUInt32LE(version, 4); header.writeBigUInt64LE(BigInt(cursor), 8); header.writeUInt32LE(listSize, 16);
  const total = cursor + listSize;
  header.writeBigUInt64LE(BigInt(total - 8), 32);
  const buf = Buffer.concat([header, ...data, list]);
  if (tamper) tamper(buf, {indexPosition: cursor, segOff, list: cursor});
  return buf;
}

test('parses the RDAR header, file records, segments and dependencies', () => {
  const a = depotHash('base\\ombra\\a.mesh'), b = depotHash('base\\ombra\\b.ent');
  const buf = buildArchive([
    {hash: a, segments: [{data: Buffer.from('main-buffer'), size: 100}, {data: Buffer.from('inline')}], depStart: 0, depEnd: 1},
    {hash: b, segments: [{data: Buffer.from('x')}]}
  ], {deps: [77n]});
  const p = ai.parseArchive(buf, 'synthetic');
  assert.equal(p.version, 12);
  assert.equal(p.fileCount, 2);
  assert.equal(p.segmentCount, 3);
  assert.equal(p.dependencyCount, 1);
  assert.equal(p.fileTableOffset, 8);
  assert.equal(p.crc, String(0x1234n));
  assert.equal(p.declaredFilesize, String(buf.length - 8));
  assert.deepEqual(p.dependencies, ['77']);
  assert.equal(p.records[0].hash, a.toString());
  assert.equal(p.records[0].size, 100);
  assert.equal(p.records[0].zsize, 11);
  assert.equal(p.records[0].segmentsStart, 0);
  assert.equal(p.records[0].segmentsEnd, 2);
  assert.equal(p.records[0].dependenciesEnd, 1);
  assert.equal(p.records[0].sha1, 'ab'.repeat(20));
  assert.equal(p.records[0].timestamp, '132000000000000000');
  assert.equal(p.records[1].hash, b.toString());
  assert.equal(p.records[1].size, 1);
  assert.deepEqual(p.segments[2], {offset: 44 + 11 + 6, zsize: 1, size: 1});
  // Empty archive and a record whose segment range is empty.
  assert.equal(ai.parseArchive(buildArchive([])).fileCount, 0);
  const none = ai.parseArchive(buildArchive([{hash: 5n, segments: []}]));
  assert.equal(none.records[0].size, null);
});

test('rejects archives outside the documented layout', () => {
  const ok = () => buildArchive([{hash: 1n}, {hash: 2n}], {deps: [9n]});
  const bad = (mutate, re) => { const buf = ok(); mutate(buf); assert.throws(() => ai.parseArchive(buf, 'x.archive'), re); };
  assert.throws(() => ai.parseArchive(Buffer.alloc(10)), /44-byte/);
  bad(b => b.write('RDAX', 0, 'latin1'), /magic/);
  bad(b => b.writeUInt32LE(11, 4), /unsupported RDAR version 11/);
  bad(b => b.writeBigUInt64LE(10n, 8), /inside the header/);
  bad(b => b.writeBigUInt64LE(BigInt(b.length), 8), /outside the file/);
  bad(b => b.writeBigUInt64LE(2n ** 60n, 8), /too large/);
  bad(b => b.writeUInt32LE(10, 16), /smaller than the file list header/);
  bad(b => b.writeUInt32LE(b.length, 16), /outside the file/);
  const list = b => Number(b.readBigUInt64LE(8));
  bad(b => b.writeUInt32LE(4, list(b)), /FileTableOffset is 4/);
  bad(b => b.writeUInt32LE(50, list(b) + 16), /counts exceed IndexSize/);
  bad(b => b.writeUInt32LE(9, list(b) + 24), /counts exceed IndexSize/);
  bad(b => b.writeUInt32LE(3000000, list(b) + 16), /too many file records/);
  bad(b => b.writeBigUInt64LE(1n, list(b) + 28 + 56), /duplicate name hash 1/);
  bad(b => b.writeUInt32LE(5, list(b) + 28 + 24), /segment range invalid/);
  bad(b => { b.writeUInt32LE(1, list(b) + 28 + 20); b.writeUInt32LE(0, list(b) + 28 + 24); }, /segment range invalid/);
  bad(b => b.writeUInt32LE(2, list(b) + 28 + 32), /dependency range invalid/);
  bad(b => b.writeBigUInt64LE(BigInt(b.length), list(b) + 28 + 2 * 56), /segment 0 outside the file/);
  bad(b => b.writeUInt32LE(0xffffff, list(b) + 28 + 2 * 56 + 8), /segment 0 outside the file/);
  assert.throws(() => ai.parseArchive('nope'), /Buffer/);
});

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4mp-ai-'));
  for (const [rel, bytes] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), {recursive: true});
    fs.writeFileSync(f, bytes);
  }
  return root;
}

test('buildIndex indexes every .archive declared in assets.json and annotates known names', () => {
  const names = ['base\\ombra\\a.mesh', 'Base/Ombra/B.ent', 'base\\missing.ent'];
  const modA = buildArchive([{hash: depotHash(names[0]), segments: [{data: Buffer.from('aaaa'), size: 40}]}, {hash: 3n}]);
  const modB = buildArchive([{hash: depotHash('base/ombra/b.ent')}, {hash: 3n}]);
  const root = project({'assets/mods/a.archive': modA, 'assets/b.archive': modB, 'assets/x.xl': 'xl',
    'assets.json': JSON.stringify(['assets/mods/a.archive', 'assets/x.xl', 'assets/b.archive'])});
  try {
    const index = ai.buildIndex({fs, path, root, names});
    assert.equal(index.format, 1);
    assert.equal(index.kind, 'red4ext-mp-archive-index');
    assert.deepEqual(index.archives.map(a => a.path), ['assets/mods/a.archive', 'assets/b.archive']);
    assert.equal(index.archives[0].sha256, crypto.createHash('sha256').update(modA).digest('hex'));
    assert.equal(index.archives[0].bytes, modA.length);
    assert.equal(index.archives[0].files, 2);
    assert.equal(index.archives[0].version, 12);
    // Sorted numerically by hash, then by archive; the same hash in two archives keeps both entries.
    const hashes = index.entries.map(e => BigInt(e[0]));
    assert.deepEqual(hashes, [...hashes].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    assert.deepEqual(index.entries.filter(e => e[0] === '3').map(e => e[1]), [0, 1]);
    assert.deepEqual(index.entries.find(e => e[0] === depotHash(names[0]).toString()), [depotHash(names[0]).toString(), 0, 40, 4]);
    // Names are hashed with the SDK ResourcePath port and kept only when present.
    assert.deepEqual(index.names, {[depotHash(names[0]).toString()]: 'base\\ombra\\a.mesh', [depotHash(names[1]).toString()]: 'base\\ombra\\b.ent'});
    // The output is accepted by the runtime depot.
    const ctx = vm.runInNewContext(src('hashing.js') + src('resource-depot.js') + '\n({h: RED4extMPHashing, create: createResourceDepot})', {});
    const depot = ctx.create({side: 'client', mp: {}, hashing: ctx.h, assets: ['assets/mods/a.archive', 'assets/b.archive', 'assets/x.xl']});
    assert.equal(depot.validateIndex(JSON.parse(JSON.stringify(index))), true);
    // Explicit archive list.
    assert.equal(ai.buildIndex({fs, path, root, archives: ['assets/b.archive']}).archives.length, 1);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('buildIndex rejects unsafe paths, missing files and invalid archives', () => {
  const root = project({'assets/a.archive': buildArchive([{hash: 1n}]), 'assets/bad.archive': Buffer.from('garbage-garbage-garbage-garbage-garbage-garbage'),
    'outside.archive': buildArchive([]), 'assets.json': '[]'});
  try {
    assert.deepEqual(ai.buildIndex({fs, path, root}).archives, []);
    for (const p of ['../outside.archive', 'assets/../outside.archive', 'outside.archive', 'assets\\a.archive', 'assets/a.xl', 'assets//a.archive', 5, 'assets/a$.archive']) {
      assert.throws(() => ai.buildIndex({fs, path, root, archives: [p]}), /unsafe archive path/, String(p));
    }
    assert.throws(() => ai.buildIndex({fs, path, root, archives: ['assets/a.archive', 'assets/a.archive']}), /Duplicate archive/);
    assert.throws(() => ai.buildIndex({fs, path, root, archives: ['assets/none.archive']}), /ENOENT/);
    assert.throws(() => ai.buildIndex({fs, path, root, archives: ['assets/bad.archive']}), /assets\/bad\.archive: missing RDAR magic/);
    assert.throws(() => ai.buildIndex({fs, path, root, archives: 'assets/a.archive'}), /array/);
    assert.throws(() => ai.buildIndex({fs, path, root, archives: Array.from({length: 257}, (_, i) => 'assets/' + i + '.archive')}), /Too many archives/);
    assert.throws(() => ai.buildIndex({fs, path, root, names: [1]}), /names/);
    assert.throws(() => ai.buildIndex({}), /requires/);
    fs.writeFileSync(path.join(root, 'assets.json'), '{}');
    assert.throws(() => ai.buildIndex({fs, path, root}), /array/);
    fs.writeFileSync(path.join(root, 'assets.json'), '{');
    assert.throws(() => ai.buildIndex({fs, path, root}), /cannot be read/);
    fs.rmSync(path.join(root, 'assets.json'));
    assert.deepEqual(ai.buildIndex({fs, path, root}).entries, []);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('the CLI writes a compact JSON index', () => {
  const {spawnSync} = require('node:child_process');
  const root = project({'assets/a.archive': buildArchive([{hash: depotHash('base\\x.ent')}]), 'assets.json': '["assets/a.archive"]', 'names.txt': 'base\\x.ent\r\n\r\nbase\\y.ent\n'});
  try {
    const out = path.join(root, 'index.json');
    const tool = path.join(__dirname, '..', 'tools', 'archive-index.cjs');
    const res = spawnSync(process.execPath, [tool, '--root', root, '--names', path.join(root, 'names.txt'), '--out', out], {encoding: 'utf8'});
    assert.equal(res.status, 0, res.stderr);
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(!text.includes('\n  ')); // single line
    const index = JSON.parse(text);
    assert.deepEqual(Object.values(index.names), ['base\\x.ent']);
    assert.equal(spawnSync(process.execPath, [tool, '--bogus'], {encoding: 'utf8'}).status, 2);
    fs.writeFileSync(path.join(root, 'assets/a.archive'), 'RDAR');
    const bad = spawnSync(process.execPath, [tool, '--root', root], {encoding: 'utf8'});
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /44-byte/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
