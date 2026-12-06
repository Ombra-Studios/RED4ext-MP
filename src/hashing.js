// Exact JS ports of RED4ext.SDK hashing and ID value types. Pure code: no host calls except the
// optional reverse lookup in createNamePool and the opt-in VerifyHostParity helper.
// Upstream hashes `const char*` bytes; JS strings are UTF-8 encoded first (see Utf8).
const RED4extMPHashing = (() => {
  const hasBigInt = typeof BigInt === "function";
  const B = hasBigInt ? BigInt : null;
  const need64 = () => { if (!hasBigInt) throw Error("BigInt unavailable: 64-bit hashing requires BigInt"); };
  const MASK64 = hasBigInt ? (B(1) << B(64)) - B(1) : null;
  const SH32 = hasBigInt ? B(32) : null, MASK32 = hasBigInt ? B(0xFFFFFFFF) : null;
  const FNV64_SEED = hasBigInt ? B("14695981039346656037") : null; // 0xCBF29CE484222325
  const FNV64_PRIME = hasBigInt ? B("1099511628211") : null;      // 0x100000001b3
  const SIGN_EXT64 = hasBigInt ? B("18446744073709551360") : null; // 0xFFFFFFFFFFFFFF00
  const DEC = /^(?:0|[1-9][0-9]{0,19})$/;
  const CNAME_MAX_BYTES = 512, RES_MAX_PATH = 216;

  // CRC-32 (reflected, poly 0xEDB88320) table generated at init, checked against RED4ext/Hashing/CRC.hpp.
  const CRC_TABLE = (() => {
    const t = new Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : c >>> 1;
      t[n] = c >>> 0;
    }
    if (t[1] !== 0x77073096 || t[128] !== 0xEDB88320 || t[255] !== 0x2D02EF8D) throw Error("CRC32 table self-check failed");
    return Object.freeze(t);
  })();

  function utf8(str) {
    if (typeof str !== "string") throw TypeError("Expected string");
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) {
        const d = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
        if (d >= 0xDC00 && d <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; } else c = 0xFFFD;
      } else if (c >= 0xDC00 && c <= 0xDFFF) c = 0xFFFD;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  // Lenient decoder (invalid sequences -> U+FFFD), used only to display sanitized paths.
  function utf8Decode(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length;) {
      const b = bytes[i];
      let n = b < 0x80 ? 0 : b >= 0xC2 && b < 0xE0 ? 1 : b >= 0xE0 && b < 0xF0 ? 2 : b >= 0xF0 && b < 0xF5 ? 3 : -1;
      let c = n === 0 ? b : n === 1 ? b & 31 : n === 2 ? b & 15 : b & 7;
      let ok = n >= 0;
      for (let k = 1; ok && k <= n; k++) {
        const x = bytes[i + k];
        if (x === undefined || (x & 0xC0) !== 0x80) ok = false; else c = (c << 6) | (x & 63);
      }
      if (ok && ((n === 2 && (c < 0x800 || (c >= 0xD800 && c <= 0xDFFF))) || (n === 3 && (c < 0x10000 || c > 0x10FFFF)))) ok = false;
      if (!ok) { s += "�"; i++; continue; }
      s += String.fromCodePoint(c);
      i += n + 1;
    }
    return s;
  }

  const isU8 = x => x !== null && typeof x === "object" && Object.prototype.toString.call(x) === "[object Uint8Array]";
  function bytesOf(input, what) {
    if (typeof input === "string") return utf8(input);
    if (Array.isArray(input) || isU8(input)) {
      for (let i = 0; i < input.length; i++) {
        const b = input[i];
        if (!Number.isInteger(b) || b < 0 || b > 255) throw TypeError(what + ": byte " + i + " is not an integer 0..255");
      }
      return input;
    }
    throw TypeError(what + ": expected string or byte array");
  }
  function noNul(bytes, what) {
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) throw TypeError(what + ": NUL byte not allowed (upstream takes a C string)");
    return bytes;
  }
  function u32(v, what, def) {
    if (v === undefined) return def;
    if (!Number.isInteger(v) || v < 0 || v > 0xFFFFFFFF) throw RangeError(what + ": expected uint32");
    return v >>> 0;
  }
  function opts(o) {
    if (o === undefined) return {};
    if (o === null || typeof o !== "object") throw TypeError("Expected options object");
    return o;
  }

  // ---- uint64 values without BigInt: {hi, lo} uint32 halves ----
  function parseDecimal(str) {
    const l = [0, 0, 0, 0];
    for (let j = 0; j < str.length; j++) {
      let c = str.charCodeAt(j) - 48;
      for (let i = 3; i >= 0; i--) { const cur = l[i] * 10 + c; l[i] = cur & 0xFFFF; c = cur >>> 16; }
      if (c) throw RangeError("uint64 out of range: " + str);
    }
    return { hi: ((l[0] << 16) | l[1]) >>> 0, lo: ((l[2] << 16) | l[3]) >>> 0 };
  }
  function formatU64(hi, lo) {
    const l = [hi >>> 16, hi & 0xFFFF, lo >>> 16, lo & 0xFFFF];
    let s = "";
    while (l[0] || l[1] || l[2] || l[3]) {
      let r = 0;
      for (let i = 0; i < 4; i++) { const cur = r * 65536 + l[i]; l[i] = Math.floor(cur / 10); r = cur % 10; }
      s = r + s;
    }
    return s || "0";
  }
  function parseU64(v, what) {
    if (typeof v === "bigint") {
      need64();
      if (v < B(0) || v > MASK64) throw RangeError(what + ": uint64 out of range");
      return { hi: Number((v >> SH32) & MASK32), lo: Number(v & MASK32) };
    }
    if (typeof v === "string") {
      if (!DEC.test(v)) throw TypeError(what + ": expected canonical unsigned decimal string");
      return parseDecimal(v);
    }
    if (typeof v === "number") {
      if (!Number.isSafeInteger(v) || v < 0) throw RangeError(what + ": expected non-negative safe integer");
      return { hi: Math.floor(v / 4294967296) >>> 0, lo: v >>> 0 };
    }
    throw TypeError(what + ": expected BigInt or decimal string");
  }
  const big = p => (need64(), (B(p.hi) << SH32) | B(p.lo));
  const fromBig = b => ({ hi: Number((b >> SH32) & MASK32), lo: Number(b & MASK32) });
  const dec = p => formatU64(p.hi, p.lo);
  const normU64 = (v, what) => dec(parseU64(v, what));
  const hex8 = n => ("0000000" + (n >>> 0).toString(16)).slice(-8);
  function ToHex(v) { const p = parseU64(v, "ToHex"); return hex8(p.hi) + hex8(p.lo); }
  const isHashLike = v => typeof v === "bigint" || typeof v === "number" || (typeof v === "string" && DEC.test(v));

  // ---- 32-bit hashes ----
  function FNV1a32(input, seed, options) {
    const bytes = bytesOf(input, "FNV1a32"), signedChar = !!opts(options).signedChar;
    let h = u32(seed, "FNV1a32 seed", 0x811C9DC5);
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      h = Math.imul(h ^ (signedChar && b >= 0x80 ? (0xFFFFFF00 | b) : b), 0x01000193) >>> 0;
    }
    return h;
  }
  function CRC32(input, seed) {
    const bytes = bytesOf(input, "CRC32");
    let crc = ~u32(seed, "CRC32 seed", 0) >>> 0;
    for (let i = 0; i < bytes.length; i++) crc = ((crc >>> 8) ^ CRC_TABLE[(crc & 0xFF) ^ bytes[i]]) >>> 0;
    return ~crc >>> 0;
  }
  const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
  function Murmur3_32(input, seed) {
    const key = bytesOf(input, "Murmur3_32"), len = key.length;
    const c1 = 0xCC9E2D51, c2 = 0x1B873593;
    let hash = u32(seed, "Murmur3_32 seed", 0x5EEDBA5E), p = 0, k;
    for (let i = len >>> 2; i; i--) {
      k = (key[p] | (key[p + 1] << 8) | (key[p + 2] << 16) | (key[p + 3] << 24)) >>> 0; // memcpy on little-endian x86
      p += 4;
      k = Math.imul(k, c1); k = rotl(k, 15); k = Math.imul(k, c2) >>> 0;
      hash = (hash ^ k) >>> 0;
      hash = rotl(hash, 13);
      hash = (Math.imul(hash, 5) + 0xE6546B64) >>> 0;
    }
    k = 0;
    for (let i = len & 3; i; i--) { k = (k << 8) >>> 0; k = (k | key[p + i - 1]) >>> 0; }
    k = Math.imul(k, c1); k = rotl(k, 15); k = Math.imul(k, c2) >>> 0;
    hash = (hash ^ k) >>> 0;
    hash = (hash ^ len) >>> 0;
    hash ^= hash >>> 16; hash = Math.imul(hash, 0x85EBCA6B) >>> 0;
    hash ^= hash >>> 13; hash = Math.imul(hash, 0xC2B2AE35) >>> 0;
    hash ^= hash >>> 16;
    return hash >>> 0;
  }
  // HashMapHash<CString>: hash = static_cast<uint32_t>(char) + 31u * hash. `char` is signed on MSVC,
  // so bytes >= 0x80 are sign-extended by default; pass {signedChar:false} for unsigned bytes.
  function CStringHash(input, options) {
    const bytes = bytesOf(input, "CStringHash"), o = opts(options), signedChar = o.signedChar !== false;
    let h = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      h = ((signedChar && b >= 0x80 ? (0xFFFFFF00 | b) >>> 0 : b) + Math.imul(31, h)) >>> 0;
    }
    return h;
  }

  // ---- 64-bit FNV-1a ----
  function fnv64(bytes, seed, signedChar) {
    let h = seed;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      h = ((h ^ (signedChar && b >= 0x80 ? SIGN_EXT64 | B(b) : B(b))) * FNV64_PRIME) & MASK64;
    }
    return h;
  }
  function FNV1a64Big(input, seed, options) {
    need64();
    const bytes = bytesOf(input, "FNV1a64");
    return fnv64(bytes, seed === undefined ? FNV64_SEED : big(parseU64(seed, "FNV1a64 seed")), !!opts(options).signedChar);
  }
  const FNV1a64 = (input, seed, options) => FNV1a64Big(input, seed, options).toString();

  // ---- CName (CName.hpp) ----
  function cnameBig(input) {
    need64();
    const bytes = bytesOf(input, "CName");
    if (bytes.length > CNAME_MAX_BYTES) throw RangeError("CName longer than " + CNAME_MAX_BYTES + " UTF-8 bytes");
    const h = fnv64(bytes, FNV64_SEED, false);
    return h === EMPTY_HASH || h === NONE_HASH ? B(0) : h;
  }
  const EMPTY_HASH = hasBigInt ? FNV64_SEED : null;
  const NONE_HASH = hasBigInt ? fnv64([0x4E, 0x6F, 0x6E, 0x65], FNV64_SEED, false) : null;
  function cnameValue(v, what) {
    if (v !== null && typeof v === "object" && "hash" in v) v = v.hash;
    return normU64(v, what);
  }
  const CName = Object.freeze({
    Hash: input => cnameBig(input).toString(),
    HashBig: cnameBig,
    IsNone: v => cnameValue(v, "CName.IsNone") === "0",
    Equals: (a, b) => cnameValue(a, "CName.Equals") === cnameValue(b, "CName.Equals"),
    ToU64: v => cnameValue(v, "CName.ToU64"),
    // HashMapHash<CName>: low32 ^ high32.
    MapHash: v => { const p = parseU64(cnameValue(v, "CName.MapHash"), "CName.MapHash"); return (p.lo ^ p.hi) >>> 0; }
  });

  // ---- CNamePool: per-runtime local pool (the engine pool is unreachable on CyberMP) ----
  function createNamePool(options) {
    const o = opts(options);
    const hostHashes = o.hostHashes === undefined ? null : o.hostHashes;
    const limit = o.limit === undefined ? 4096 : o.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000000) throw RangeError("NamePool limit must be 1..1000000");
    if (hostHashes !== null && typeof hostHashes !== "object" && typeof hostHashes !== "function") throw TypeError("hostHashes must be an object or null");
    const hostReverseLookup = !!hostHashes && typeof hostHashes.fromCname === "function";
    const names = new Map();
    function store(hash, name) {
      const prev = names.get(hash);
      if (prev !== undefined) { if (prev !== name) throw Error("CName collision: '" + name + "' and '" + prev + "' -> " + hash); return; }
      if (names.size >= limit) throw Error("NamePool full (" + limit + " names)");
      names.set(hash, name);
    }
    return Object.freeze({
      capabilities: Object.freeze({ hostReverseLookup }),
      Add(name) {
        if (typeof name !== "string") throw TypeError("NamePool.Add expects a string");
        const hash = CName.Hash(name);
        if (hash !== "0") store(hash, name);
        return hash;
      },
      Get(v) {
        const hash = cnameValue(v, "NamePool.Get");
        if (hash === "0") return "None"; // 'None' is always 0 in CNamePool (CName.hpp remark)
        const local = names.get(hash);
        if (local !== undefined) return local;
        if (!hostReverseLookup) return null;
        let name;
        try {
          // https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/
          name = hostHashes.fromCname(hash);
        } catch (error) {
          return null;
        }
        if (typeof name !== "string" || !name.length || utf8(name).length > CNAME_MAX_BYTES) return null;
        if (CName.Hash(name) !== hash) return null; // never trust an unverified host name
        if (names.size < limit) names.set(hash, name);
        return name;
      },
      Has: v => names.has(cnameValue(v, "NamePool.Has")),
      Size: () => names.size,
      Clear() { names.clear(); }
    });
  }

  // ---- TweakDBID (NativeTypes.hpp): u64 = hash | length<<32 | tdbOffsetBE[0..2] in bytes 5..7 ----
  function makeTdb(hash, length, offset) {
    const hi = ((length & 0xFF) | (((offset >>> 16) & 0xFF) << 8) | (((offset >>> 8) & 0xFF) << 16) | ((offset & 0xFF) << 24)) >>> 0;
    return Object.freeze({ hash: hash >>> 0, length: length & 0xFF, tdbOffset: offset, value: formatU64(hi, hash >>> 0) });
  }
  function tdbOf(v, what) {
    if (v !== null && typeof v === "object") {
      const offset = v.tdbOffset === undefined ? 0 : v.tdbOffset;
      if (!Number.isInteger(v.hash) || v.hash < 0 || v.hash > 0xFFFFFFFF) throw TypeError(what + ": hash must be uint32");
      if (!Number.isInteger(v.length) || v.length < 0 || v.length > 0xFF) throw TypeError(what + ": length must be uint8");
      if (!Number.isInteger(offset) || offset < 0 || offset > 0xFFFFFF) throw TypeError(what + ": tdbOffset must be 0..0xFFFFFF");
      return makeTdb(v.hash, v.length, offset);
    }
    const p = parseU64(v, what);
    return makeTdb(p.lo, p.hi & 0xFF, (((p.hi >>> 8) & 0xFF) << 16) | (((p.hi >>> 16) & 0xFF) << 8) | (p.hi >>> 24));
  }
  function tdbCompare(a, b) {
    a = tdbOf(a, "TweakDBID.Compare"); b = tdbOf(b, "TweakDBID.Compare");
    if (a.hash !== b.hash) return a.hash < b.hash ? -1 : 1;
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }
  const TweakDBID = Object.freeze({
    // TweakDBID(std::string_view): CRC32(bytes, 0), length = (uint8_t)len; names > 255 bytes wrap.
    FromName(name) {
      const bytes = bytesOf(name, "TweakDBID.FromName");
      return makeTdb(CRC32(bytes, 0), bytes.length & 0xFF, 0);
    },
    // operator+: CRC32(suffix, seed = base.hash), length = base.length + (uint8_t)len; offset cleared.
    Append(base, suffix) {
      const b = tdbOf(base, "TweakDBID.Append"), bytes = bytesOf(suffix, "TweakDBID.Append");
      return makeTdb(CRC32(bytes, b.hash), (b.length + (bytes.length & 0xFF)) & 0xFF, 0);
    },
    FromU64: v => tdbOf(v, "TweakDBID.FromU64"),
    ToU64: id => tdbOf(id, "TweakDBID.ToU64").value,
    ToU64Big: id => big(parseDecimal(tdbOf(id, "TweakDBID.ToU64Big").value)),
    HasTDBOffset: id => tdbOf(id, "TweakDBID.HasTDBOffset").tdbOffset !== 0,
    ToTDBOffset: id => tdbOf(id, "TweakDBID.ToTDBOffset").tdbOffset,
    SetTDBOffset(id, offset) {
      const t = tdbOf(id, "TweakDBID.SetTDBOffset");
      if (!Number.isInteger(offset) || offset < 0 || offset > 0xFFFFFF) throw RangeError("TweakDBID.SetTDBOffset: offset must be 0..0xFFFFFF");
      return makeTdb(t.hash, t.length, offset);
    },
    IsValid(id) { const t = tdbOf(id, "TweakDBID.IsValid"); return t.hash !== 0 && t.length !== 0; },
    Compare: tdbCompare,
    Equals: (a, b) => tdbCompare(a, b) === 0 // upstream operator== ignores tdbOffset
  });

  // ---- NodeRef (NodeRef.hpp) ----
  function nodeRefBig(path, options) {
    need64();
    const bytes = noNul(bytesOf(path, "NodeRef.Hash"), "NodeRef.Hash"), signedChar = !!opts(options).signedChar;
    let h = FNV64_SEED;
    for (let i = 0; i < bytes.length;) {
      if (bytes[i] === 0x23) { ++i; continue; } // '#'
      if (bytes[i] === 0x3B) {                  // ';' alias: skip until '/'
        ++i;
        while (i < bytes.length && bytes[i] !== 0x2F) ++i;
        if (i >= bytes.length) break;
      }
      const b = bytes[i];
      h = ((h ^ (signedChar && b >= 0x80 ? SIGN_EXT64 | B(b) : B(b))) * FNV64_PRIME) & MASK64;
      ++i;
    }
    return h === FNV64_SEED ? B(0) : h;
  }
  function nodeRefValue(v, what) {
    if (v !== null && typeof v === "object" && "hash" in v) v = v.hash;
    return isHashLike(v) ? normU64(v, what) : nodeRefBig(v).toString();
  }
  function GlobalNodeRef(pathOrHash) {
    const hash = nodeRefValue(pathOrHash, "GlobalNodeRef");
    return Object.freeze({ hash, IsValid: () => hash !== "0", IsEmpty: () => hash === "0", Equals: o => nodeRefValue(o, "GlobalNodeRef.Equals") === hash });
  }
  const NodeRef = Object.freeze({
    Hash: (path, options) => nodeRefBig(path, options).toString(),
    HashBig: nodeRefBig,
    get GlobalRoot() { return FNV1a64("$"); },
    get RelativeRoot() { return FNV1a64("~"); },
    GlobalNodeRef,
    GlobalNodeID: GlobalNodeRef,
    Equals: (a, b) => nodeRefValue(a, "NodeRef.Equals") === nodeRefValue(b, "NodeRef.Equals")
  });

  // ---- ResourcePath (ResourcePath.hpp HashSanitized) ----
  function sanitizeBytes(path, length) {
    const bytes = noNul(bytesOf(path, "ResourcePath"), "ResourcePath");
    if (length !== undefined && (!Number.isInteger(length) || length < 0)) throw RangeError("ResourcePath length must be a non-negative integer");
    const max = !length || length > RES_MAX_PATH ? RES_MAX_PATH : length;
    const out = [], n = bytes.length;
    let i = 0;
    const slash = b => b === 0x2F || b === 0x5C, quote = b => b === 0x22 || b === 0x27;
    if (i < n && quote(bytes[i])) ++i;
    while (i < n && slash(bytes[i])) ++i;
    while (i < n && !quote(bytes[i])) {
      if (slash(bytes[i])) {
        out.push(0x5C); ++i;
        while (i < n && slash(bytes[i])) ++i;
      } else {
        const b = bytes[i++];
        out.push(b >= 0x41 && b <= 0x5A ? b + 0x20 : b);
      }
      if (out.length === max) break;
    }
    return out;
  }
  function resBig(path, length, options) {
    need64();
    const bytes = sanitizeBytes(path, length);
    if (!bytes.length) return B(0);
    return fnv64(bytes, FNV64_SEED, !!opts(options).signedChar);
  }
  function resValue(v, what) {
    if (v !== null && typeof v === "object" && "path" in v) v = v.path;
    return isHashLike(v) ? normU64(v, what) : resBig(v).toString();
  }
  const ResourcePath = Object.freeze({
    Sanitize: (path, length) => utf8Decode(sanitizeBytes(path, length)),
    SanitizeBytes: (path, length) => sanitizeBytes(path, length),
    HashSanitized: (path, length, options) => resBig(path, length, options).toString(),
    HashSanitizedBig: resBig,
    // ResourcePath(const char*) constructor calls HashSanitized.
    Hash: (path, length, options) => resBig(path, length, options).toString(),
    Equals: (a, b) => resValue(a, "ResourcePath.Equals") === resValue(b, "ResourcePath.Equals")
  });

  // ---- ResourceReference / ResourceAsyncReference: path only, loading unavailable ----
  const noLoader = () => { throw Error("ResourceLoader unavailable on CyberMP: no documented archive resource API"); };
  function makeRef(path, async) {
    return Object.freeze({
      path, async,
      IsEmpty: () => path === "0",
      IsLoaded: () => false,
      IsFailed: () => false,
      Load: noLoader, LoadAsync: noLoader, Fetch: noLoader, Get: noLoader, Resolve: noLoader,
      Reset: () => makeRef("0", async),
      Equals: o => resValue(o, "ResourceReference.Equals") === path
    });
  }
  function ResourceReference(path, options) {
    const o = opts(options);
    if (o.async !== undefined && typeof o.async !== "boolean") throw TypeError("ResourceReference async must be boolean");
    return makeRef(path === undefined || path === null ? "0" : resValue(path, "ResourceReference"), !!o.async);
  }

  // ---- red::TagList (redTagList-inl.hpp): DynArray<CName> used as an ordered set ----
  const tagLists = new WeakMap();
  function tagHash(v) {
    if (typeof v === "string" && !DEC.test(v)) return CName.Hash(v);
    return cnameValue(v, "TagList");
  }
  function tagItems(v, what) {
    if (v !== null && typeof v === "object" && tagLists.has(v)) return tagLists.get(v).slice();
    if (Array.isArray(v)) return v.map(tagHash);
    if (v === undefined) throw TypeError(what + ": expected tag");
    return null;
  }
  function TagList(initial) {
    const tags = [];
    const add = h => { if (!tags.includes(h)) tags.push(h); };
    const list = Object.freeze({
      Add(v) { const many = tagItems(v, "TagList.Add"); if (many) many.forEach(add); else add(tagHash(v)); },
      Contains(v) { const many = tagItems(v, "TagList.Contains"); return many ? many.every(h => tags.includes(h)) : tags.includes(tagHash(v)); },
      Remove(v) {
        const many = tagItems(v, "TagList.Remove") || [tagHash(v)];
        for (const h of many) { const i = tags.indexOf(h); if (i >= 0) tags.splice(i, 1); }
      },
      Clear() { tags.length = 0; },
      IsEmpty: () => tags.length === 0,
      Size: () => tags.length,
      ToArray: () => tags.slice()
    });
    tagLists.set(list, tags);
    if (initial !== undefined) list.Add(initial);
    return list;
  }

  // ---- Optional parity check against the host's own hashers ----
  const PARITY_KINDS = ["cname", "tweakdbid", "resref"];
  function VerifyHostParity(host, samples) {
    let list = [];
    if (Array.isArray(samples)) list = samples.map(s => ({ kind: s && s.kind, input: s && s.input }));
    else if (samples !== null && typeof samples === "object") {
      for (const kind of Object.keys(samples)) {
        if (!Array.isArray(samples[kind])) throw TypeError("VerifyHostParity: samples." + kind + " must be an array");
        for (const input of samples[kind]) list.push({ kind, input });
      }
    } else throw TypeError("VerifyHostParity: samples must be an array or object");
    for (const s of list) {
      if (!PARITY_KINDS.includes(s.kind)) throw TypeError("VerifyHostParity: unknown kind " + s.kind);
      if (typeof s.input !== "string") throw TypeError("VerifyHostParity: input must be a string");
    }
    if (host === null || (typeof host !== "object" && typeof host !== "function")) return { available: false, missing: PARITY_KINDS.slice() };
    // Server: https://docs.cyber.mp/reference/server/api/global/mphashes/ (mp.hashes.cname/tweakdbid/resref)
    // Client: https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/ (mp.game.hashes.toCname/toTweakdbid/toResref)
    const serverForm = PARITY_KINDS.some(k => typeof host[k] === "function");
    const names = serverForm ? { cname: "cname", tweakdbid: "tweakdbid", resref: "resref" } : { cname: "toCname", tweakdbid: "toTweakdbid", resref: "toResref" };
    const used = PARITY_KINDS.filter(k => list.some(s => s.kind === k));
    const missing = (used.length ? used : PARITY_KINDS).filter(k => typeof host[names[k]] !== "function");
    if (missing.length) return { available: false, missing: missing.map(k => names[k]) };
    const mismatches = [];
    for (const { kind, input } of list) {
      const local = kind === "cname" ? CName.Hash(input) : kind === "tweakdbid" ? TweakDBID.FromName(input).value : ResourcePath.Hash(input);
      let remote;
      try {
        remote = String(host[names[kind]](input));
      } catch (error) {
        mismatches.push({ kind, input, local, host: null, error: String(error && error.message || error) });
        continue;
      }
      if (remote !== local) mismatches.push({ kind, input, local, host: remote });
    }
    return { available: true, checked: list.length, mismatches };
  }

  return Object.freeze({
    capabilities: Object.freeze({ bigint: hasBigInt }),
    Utf8: str => utf8(str),
    ToHex,
    FNV1a32, FNV1a64, FNV1a64Big, CRC32, Murmur3_32, CStringHash,
    CName, createNamePool, TweakDBID, NodeRef, ResourcePath, ResourceReference, TagList,
    VerifyHostParity
  });
})();
