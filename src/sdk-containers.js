// RED4ext.SDK container, string, buffer, handle, sync, stream and job adaptations (both sides).
// Pure JS: no host calls, no allocator, no threads. Upstream method names are kept in PascalCase.
// What is exact and what is adapted is listed per type in docs/SDK-CONTAINERS.md.
// Bundled in both resources (tools/build.cjs SHARED); core.js exposes it as sdk.containers, sdk.jobs and sdk.fileStreams.
const RED4extMPContainers = (() => {
  const MAX_ELEMENTS = 1000000, MAX_BYTES = 16 * 1024 * 1024, MAX_JOBS = 10000, MAX_DEPS = 10000;
  const MAX_READERS = 127; // SharedSpinLock keeps readers in a signed 8-bit state; -1 means exclusive.
  const U64_MAX = "18446744073709551615";
  const DEFERRED_MSG = "DeferredDataBuffer unavailable: CyberMP has no documented engine IO";
  const bannedFns = ["AsyncFunction", "GeneratorFunction", "AsyncGeneratorFunction"];
  const hasBigInt = typeof BigInt === "function" && typeof DataView.prototype.getBigUint64 === "function";
  const tag = value => Object.prototype.toString.call(value);
  const isU8 = value => tag(value) === "[object Uint8Array]";
  const isTyped = value => ArrayBuffer.isView(value) && tag(value) !== "[object DataView]";
  const sameValueZero = (a, b) => a === b || (a !== a && b !== b);

  function syncFn(fn, what) {
    if (typeof fn !== "function" || bannedFns.includes(fn.constructor?.name)) {
      throw TypeError(what + " must be a synchronous function");
    }
    return fn;
  }

  function index(i, size, what) {
    if (!Number.isInteger(i) || i < 0 || i >= size) {
      throw RangeError(what + ": index " + String(i) + " out of range (size " + size + ")");
    }
    return i;
  }

  function count(n, max, what) {
    if (!Number.isInteger(n) || n < 0 || n > max) throw RangeError(what + ": " + String(n) + " outside 0.." + max);
    return n;
  }

  function toList(initial, what) {
    if (initial === undefined || initial === null) return [];
    if (!Array.isArray(initial) && !isTyped(initial)) throw TypeError(what + " initial values must be an array");
    count(initial.length, MAX_ELEMENTS, what + " size");
    return Array.from(initial);
  }

  // ---- UTF-8 (manual encoder: lone surrogates become U+FFFD like the engine's converters) ----
  function codePoints(str, visit) {
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
        c = 0x10000 + ((c - 0xd800) << 10) + (str.charCodeAt(++i) - 0xdc00);
      } else if (c >= 0xd800 && c <= 0xdfff) {
        c = 0xfffd;
      }
      if (visit(c) === false) return;
    }
  }

  function utf8Length(str) {
    let n = 0;
    codePoints(str, c => { n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; });
    return n;
  }

  function utf8Encode(str) {
    const out = new Uint8Array(utf8Length(str));
    let p = 0;
    codePoints(str, c => {
      if (c < 0x80) out[p++] = c;
      else if (c < 0x800) { out[p++] = 0xc0 | c >> 6; out[p++] = 0x80 | c & 63; }
      else if (c < 0x10000) { out[p++] = 0xe0 | c >> 12; out[p++] = 0x80 | c >> 6 & 63; out[p++] = 0x80 | c & 63; }
      else {
        out[p++] = 0xf0 | c >> 18; out[p++] = 0x80 | c >> 12 & 63;
        out[p++] = 0x80 | c >> 6 & 63; out[p++] = 0x80 | c & 63;
      }
    });
    return out;
  }

  // Code point order equals UTF-8 byte order, i.e. strcmp on the engine's char buffers.
  function utf8Compare(a, b) {
    const left = [], right = [];
    codePoints(a, c => { left.push(c); });
    codePoints(b, c => { right.push(c); });
    const n = Math.min(left.length, right.length);
    for (let i = 0; i < n; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
    return left.length === right.length ? 0 : left.length < right.length ? -1 : 1;
  }

  // RED4ext::FNV1a32(const char*) as used by JobFamily::hash: `hash ^= *aText` on an MSVC (signed) char, so
  // UTF-8 bytes >= 0x80 are sign-extended to 0xFFFFFFxx. The C string ends at NUL; callers reject U+0000.
  function fnv1a32(str) {
    let h = 0x811c9dc5;
    for (const byte of utf8Encode(str)) h = Math.imul(h ^ (byte >= 0x80 ? (0xffffff00 | byte) : byte), 0x01000193) >>> 0;
    return h >>> 0;
  }

  // ---- Arrays ----
  function arrayCore(name, values, grow, make) {
    const api = {
      PushBack(value) { grow(values.length + 1); values.push(value); },
      EmplaceBack(...args) {
        const value = make ? make(...args) : args[0];
        grow(values.length + 1);
        values.push(value);
        return value;
      },
      Insert(i, value) {
        if (!Number.isInteger(i) || i < 0 || i > values.length) {
          throw RangeError(name + ".Insert: index " + String(i) + " out of range (size " + values.length + ")");
        }
        grow(values.length + 1);
        values.splice(i, 0, value);
      },
      Remove(value) {
        const i = api.IndexOf(value);
        if (i < 0) return false;
        values.splice(i, 1);
        return true;
      },
      RemoveAt(i) {
        if (!Number.isInteger(i)) throw RangeError(name + ".RemoveAt: index must be an integer");
        if (i < 0 || i >= values.length) return false;
        values.splice(i, 1);
        return true;
      },
      Resize(n, fill) {
        count(n, MAX_ELEMENTS, name + ".Resize");
        if (n > values.length) {
          grow(n);
          while (values.length < n) values.push(fill);
        } else {
          values.length = n;
        }
      },
      Contains: value => api.IndexOf(value) >= 0,
      IndexOf(value) {
        for (let i = 0; i < values.length; i++) if (sameValueZero(values[i], value)) return i;
        return -1;
      },
      Clear() { values.length = 0; },
      Size: () => values.length,
      IsEmpty: () => values.length === 0,
      Get: i => values[index(i, values.length, name + ".Get")],
      Set(i, value) { values[index(i, values.length, name + ".Set")] = value; },
      Front() {
        if (!values.length) throw RangeError(name + ".Front: array is empty");
        return values[0];
      },
      Back() {
        if (!values.length) throw RangeError(name + ".Back: array is empty");
        return values[values.length - 1];
      },
      ToArray: () => values.slice(),
      *[Symbol.iterator]() { for (let i = 0; i < values.length; i++) yield values[i]; }
    };
    return api;
  }

  // Exact DynArray::CalculateGrowth: max(requested, capacity + capacity / 2).
  const growth = (capacity, requested) => Math.max(requested, capacity + Math.floor(capacity / 2));

  function DynArray(initial, options) {
    const values = toList(initial, "DynArray");
    const make = options?.make === undefined ? null : syncFn(options.make, "DynArray make");
    let capacity = values.length;
    const reserve = n => {
      count(n, MAX_ELEMENTS, "DynArray capacity");
      if (capacity < n) capacity = growth(capacity, n);
    };
    const api = arrayCore("DynArray", values, reserve, make);
    api.Reserve = n => { reserve(n); };
    api.GetCapacity = () => capacity;
    api.ShrinkToFit = () => { if (capacity > values.length) capacity = values.length; };
    return Object.freeze(api);
  }

  function StaticArray(capacity, initial) {
    count(capacity, MAX_ELEMENTS, "StaticArray capacity");
    if (capacity < 1) throw RangeError("StaticArray capacity must be at least 1");
    const values = toList(initial, "StaticArray");
    if (values.length > capacity) throw RangeError("StaticArray capacity exceeded");
    const api = arrayCore("StaticArray", values, n => {
      if (n > capacity) throw RangeError("StaticArray capacity exceeded");
    }, null);
    api.MaxSize = () => capacity;
    api.GetCapacity = () => capacity;
    api.IsFull = () => values.length === capacity;
    return Object.freeze(api);
  }

  // ---- Ordered containers ----
  function defaultCompare(a, b) {
    const type = typeof a;
    if (type !== typeof b || (type !== "number" && type !== "string" && type !== "bigint")) {
      throw TypeError("Default comparator needs two numbers, strings or BigInts of the same type");
    }
    if (type === "number" && (a !== a || b !== b)) throw TypeError("Default comparator rejects NaN");
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function comparator(compare, what) {
    const fn = compare === undefined ? defaultCompare : syncFn(compare, what + " compare");
    return (a, b) => {
      const result = fn(a, b);
      if (typeof result !== "number" || result !== result) throw TypeError(what + " compare must return a number");
      return result;
    };
  }

  // std::lower_bound: first position whose element is not less than value.
  function lowerBound(list, value, cmp) {
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cmp(list[mid], value) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function sortedArray(compare, unique) {
    const name = unique ? "SortedUniqueArray" : "SortedArray";
    const cmp = comparator(compare, name), values = [];
    let capacity = 0;
    function emplace(value, assign) {
      cmp(value, value); // validates the value even when the array is empty
      // Emplace_INTERNAL reserves size + 1 before the uniqueness check, so a rejected duplicate still grows.
      if (values.length + 1 > capacity && values.length < MAX_ELEMENTS) capacity = growth(capacity, values.length + 1);
      const i = lowerBound(values, value, cmp);
      if (unique && i < values.length && cmp(values[i], value) === 0) {
        if (assign) values[i] = value;
        return false;
      }
      count(values.length + 1, MAX_ELEMENTS, name + " size");
      values.splice(i, 0, value);
      return true;
    }
    function find(value) {
      const i = lowerBound(values, value, cmp);
      return i < values.length && cmp(values[i], value) === 0 ? i : -1;
    }
    return Object.freeze({
      Insert: value => emplace(value, false),
      Emplace: value => emplace(value, false),
      InsertOrAssign: value => emplace(value, true),
      Find: find,
      Contains: value => find(value) >= 0,
      Remove(value) {
        const i = find(value);
        if (i < 0) return false;
        values.splice(i, 1);
        return true;
      },
      RemoveAt(i) {
        if (!Number.isInteger(i)) throw RangeError(name + ".RemoveAt: index must be an integer");
        if (i < 0 || i >= values.length) return false;
        values.splice(i, 1);
        return true;
      },
      Get: i => values[index(i, values.length, name + ".Get")],
      Size: () => values.length,
      IsEmpty: () => values.length === 0,
      GetCapacity: () => capacity,
      Clear() { values.length = 0; },
      ToArray: () => values.slice(),
      *[Symbol.iterator]() { for (let i = 0; i < values.length; i++) yield values[i]; }
    });
  }

  const SortedArray = compare => sortedArray(compare, false);
  const SortedUniqueArray = compare => sortedArray(compare, true);

  function Span(source, begin = 0, end) {
    if (!Array.isArray(source) && !isTyped(source)) throw TypeError("Span needs an array or typed array");
    if (end === undefined) end = source.length;
    if (!Number.isInteger(begin) || !Number.isInteger(end) || begin < 0 || end < begin || end > source.length) {
      throw RangeError("Span bounds out of range");
    }
    const size = end - begin;
    const at = (i, what) => {
      index(i, size, what);
      if (begin + i >= source.length) throw RangeError(what + ": backing storage shrank below the span");
      return begin + i;
    };
    return Object.freeze({
      Size: () => size,
      IsEmpty: () => size === 0,
      Get: i => source[at(i, "Span.Get")],
      Set(i, value) { source[at(i, "Span.Set")] = value; },
      Front: () => source[at(0, "Span.Front")],
      Back: () => source[at(size - 1, "Span.Back")],
      Subspan(offset, length) {
        if (!Number.isInteger(offset) || offset < 0 || offset > size) throw RangeError("Span.Subspan offset out of range");
        if (length === undefined) length = size - offset;
        if (!Number.isInteger(length) || length < 0 || offset + length > size) {
          throw RangeError("Span.Subspan length out of range");
        }
        return Span(source, begin + offset, begin + offset + length);
      },
      ToArray() {
        const out = [];
        for (let i = 0; i < size; i++) out.push(source[at(i, "Span.ToArray")]);
        return out;
      },
      *[Symbol.iterator]() { for (let i = 0; i < size; i++) yield source[at(i, "Span iteration")]; }
    });
  }

  // ---- Maps ----
  function normalizeU64(key, what) {
    let text;
    if (typeof key === "bigint") text = key.toString();
    else if (typeof key === "number" && Number.isSafeInteger(key) && key >= 0) text = String(key);
    else if (typeof key === "string") text = key;
    if (text === undefined || !/^(0|[1-9][0-9]{0,19})$/.test(text) || (text.length === 20 && text > U64_MAX)) {
      throw TypeError("Invalid " + what + ": canonical decimal 0.." + U64_MAX + " expected");
    }
    return text;
  }

  const keyKinds = Object.freeze({
    string(key) {
      if (typeof key !== "string" || key.length > 4096) throw TypeError("Invalid string key");
      return key;
    },
    number(key) {
      if (typeof key !== "number" || !Number.isFinite(key)) throw TypeError("Invalid number key: finite number expected");
      return key === 0 ? 0 : key;
    },
    u64: key => normalizeU64(key, "u64 key"),
    cname(key) {
      // Names only: hashing would need mp.game.hashes / mp.hashes, which this pure module does not call.
      if (typeof key !== "string" || !/^[^\u0000-\u001f]{1,512}$/.test(key)) throw TypeError("Invalid cname key");
      return key;
    }
  });

  function HashMap(options) {
    const kind = options?.key === undefined ? "string" : options.key;
    const normalize = Object.prototype.hasOwnProperty.call(keyKinds, kind) ? keyKinds[kind] : null;
    if (!normalize) throw TypeError("HashMap key must be 'string', 'u64', 'number' or 'cname'");
    const entries = new Map();
    let capacity = 0;
    function reserve(n) {
      count(n, MAX_ELEMENTS, "HashMap capacity");
      if (n > capacity) capacity = n;
    }
    function emplace(key, value, assign) {
      const k = normalize(key);
      if (entries.has(k)) {
        if (assign) entries.set(k, value);
        return false;
      }
      count(entries.size + 1, MAX_ELEMENTS, "HashMap size");
      // Exact HashMap::Emplace growth: max(4, size + size / 2) when size + 1 exceeds capacity.
      if (entries.size + 1 > capacity) reserve(Math.max(4, entries.size + Math.floor(entries.size / 2)));
      entries.set(k, value);
      return true;
    }
    return Object.freeze({
      Insert: (key, value) => emplace(key, value, false),
      Emplace: (key, ...args) => emplace(key, args[0], false),
      InsertOrAssign: (key, value) => emplace(key, value, true),
      Get: key => entries.get(normalize(key)),
      Has: key => entries.has(normalize(key)),
      Contains: key => entries.has(normalize(key)),
      Remove: key => entries.delete(normalize(key)),
      ForEach(fn) {
        syncFn(fn, "HashMap.ForEach callback");
        for (const [key, value] of Array.from(entries)) fn(key, value);
      },
      Keys: () => Array.from(entries.keys()),
      Size: () => entries.size,
      GetSize: () => entries.size,
      IsEmpty: () => entries.size === 0,
      GetCapacity: () => capacity,
      Reserve(n) { reserve(n); },
      GetKeyType: () => kind,
      Clear() { entries.clear(); }
    });
  }

  function SortedMap(compare) {
    const cmp = comparator(compare, "SortedMap"), keys = [], values = [];
    let capacity = 0;
    function locate(key) {
      cmp(key, key);
      const i = lowerBound(keys, key, cmp);
      return {i, found: i < keys.length && cmp(keys[i], key) === 0};
    }
    function emplace(key, value, assign) {
      const {i, found} = locate(key);
      if (found) {
        if (assign) values[i] = value;
        return false;
      }
      count(keys.length + 1, MAX_ELEMENTS, "SortedMap size");
      if (keys.length + 1 > capacity) capacity = growth(capacity, keys.length + 1);
      keys.splice(i, 0, key);
      values.splice(i, 0, value);
      return true;
    }
    function removeAt(i) {
      if (!Number.isInteger(i)) throw RangeError("SortedMap.RemoveAt: index must be an integer");
      if (i < 0 || i >= keys.length) return false;
      keys.splice(i, 1);
      values.splice(i, 1);
      return true;
    }
    return Object.freeze({
      Insert: (key, value) => emplace(key, value, false),
      Emplace: (key, ...args) => emplace(key, args[0], false),
      InsertOrAssign: (key, value) => emplace(key, value, true),
      Get(key) {
        const {i, found} = locate(key);
        return found ? values[i] : undefined;
      },
      Has: key => locate(key).found,
      Contains: key => locate(key).found,
      Remove(key) {
        const {i, found} = locate(key);
        return found ? removeAt(i) : false;
      },
      RemoveAt: removeAt,
      ForEach(fn) {
        syncFn(fn, "SortedMap.ForEach callback");
        const k = keys.slice(), v = values.slice();
        for (let i = 0; i < k.length; i++) fn(k[i], v[i]);
      },
      Keys: () => keys.slice(),
      Values: () => values.slice(),
      Size: () => keys.length,
      GetSize: () => keys.length,
      IsEmpty: () => keys.length === 0,
      GetCapacity: () => capacity,
      Reserve(n) {
        count(n, MAX_ELEMENTS, "SortedMap capacity");
        if (capacity < n) capacity = growth(capacity, n);
      },
      Clear() { keys.length = 0; values.length = 0; }
    });
  }

  // ---- Strings ----
  const strings = new WeakMap();

  function textOf(value, what) {
    if (typeof value === "string") return value;
    if (strings.has(value)) return strings.get(value);
    throw TypeError(what + " expects a string, CString or StringView");
  }

  function stringApi(kind, str) {
    if (str === undefined) str = "";
    const text = textOf(str, kind);
    const length = utf8Length(text);
    if (length > MAX_BYTES) throw RangeError(kind + " exceeds 16 MiB");
    const api = {
      Length: () => length,
      IsEmpty: () => length === 0,
      Equals: other => textOf(other, kind + ".Equals") === text,
      Compare: other => utf8Compare(text, textOf(other, kind + ".Compare")),
      ToString: () => text,
      toString: () => text,
      ToBytes: () => utf8Encode(text)
    };
    if (kind === "CString") api.c_str = () => text;
    else api.Data = () => text;
    Object.freeze(api);
    strings.set(api, text);
    return api;
  }

  const CString = str => stringApi("CString", str);
  const StringView = str => stringApi("StringView", str);

  // ---- Buffers ----
  const storages = new WeakMap(); // buffer API -> {bytes}

  function bytesFrom(source, what) {
    let bytes;
    if (isU8(source)) bytes = Uint8Array.from(source);
    else if (tag(source) === "[object ArrayBuffer]") bytes = new Uint8Array(source.slice(0));
    else if (Array.isArray(source)) {
      count(source.length, MAX_BYTES, what + " size");
      for (const b of source) if (!Number.isInteger(b) || b < 0 || b > 255) throw TypeError(what + " bytes must be 0..255");
      bytes = Uint8Array.from(source);
    } else if (storages.has(source)) bytes = storages.get(source).bytes.slice();
    else throw TypeError(what + " expects bytes (Uint8Array, ArrayBuffer or byte array)");
    count(bytes.length, MAX_BYTES, what + " size");
    return bytes;
  }

  function byteAccess(storage, name) {
    return {
      Size: () => storage.bytes.length,
      GetSize: () => storage.bytes.length,
      IsEmpty: () => storage.bytes.length === 0,
      Get: i => storage.bytes[index(i, storage.bytes.length, name + ".Get")],
      ToBytes: () => storage.bytes.slice()
    };
  }

  function RawBuffer(sizeOrBytes, alignment = 8) {
    if (!Number.isInteger(alignment) || alignment < 1 || alignment > 4096 || (alignment & (alignment - 1))) {
      throw RangeError("RawBuffer alignment must be a power of two up to 4096");
    }
    const storage = {bytes: typeof sizeOrBytes === "number" || sizeOrBytes === undefined
      ? new Uint8Array(count(sizeOrBytes === undefined ? 0 : sizeOrBytes, MAX_BYTES, "RawBuffer size"))
      : bytesFrom(sizeOrBytes, "RawBuffer")};
    const api = Object.freeze({
      ...byteAccess(storage, "RawBuffer"),
      IsValid: () => storage.bytes.length > 0,
      GetAlignment: () => alignment,
      Set(i, value) {
        if (!Number.isInteger(value) || value < 0 || value > 255) throw TypeError("RawBuffer.Set byte must be 0..255");
        storage.bytes[index(i, storage.bytes.length, "RawBuffer.Set")] = value;
      },
      Resize(n) {
        const next = new Uint8Array(count(n, MAX_BYTES, "RawBuffer.Resize"));
        next.set(storage.bytes.subarray(0, Math.min(n, storage.bytes.length)));
        storage.bytes = next;
      },
      Clear() { storage.bytes = new Uint8Array(0); },
      Swap(other) {
        const o = storages.get(other);
        if (!o || o.kind !== "RawBuffer") throw TypeError("RawBuffer.Swap expects a RawBuffer");
        [storage.bytes, o.bytes] = [o.bytes, storage.bytes];
      }
    });
    storage.kind = "RawBuffer";
    storages.set(api, storage);
    return api;
  }

  function DataBuffer(bytes) {
    const storage = {bytes: bytesFrom(bytes === undefined ? [] : bytes, "DataBuffer"), kind: "DataBuffer"};
    const api = Object.freeze({
      ...byteAccess(storage, "DataBuffer"),
      Front: () => storage.bytes[index(0, storage.bytes.length, "DataBuffer.Front")],
      Back: () => storage.bytes[index(storage.bytes.length - 1, storage.bytes.length, "DataBuffer.Back")]
    });
    storages.set(api, storage);
    return api;
  }

  function SharedDataBuffer(bytesOrShared) {
    const existing = storages.get(bytesOrShared);
    const storage = existing && existing.kind === "SharedDataBuffer" ? existing
      : {bytes: bytesFrom(bytesOrShared === undefined ? [] : bytesOrShared, "SharedDataBuffer"), kind: "SharedDataBuffer"};
    const api = Object.freeze({
      ...byteAccess(storage, "SharedDataBuffer"),
      Set(i, value) {
        if (!Number.isInteger(value) || value < 0 || value > 255) throw TypeError("SharedDataBuffer.Set byte must be 0..255");
        storage.bytes[index(i, storage.bytes.length, "SharedDataBuffer.Set")] = value;
      },
      Share: () => SharedDataBuffer(api),
      SharesWith: other => storages.get(other) === storage
    });
    storages.set(api, storage);
    return api;
  }

  function DeferredDataBuffer(path) {
    if (typeof path !== "string" || !/^[^\u0000-\u001f]{1,1024}$/.test(path)) throw TypeError("Invalid DeferredDataBuffer path");
    const unavailable = () => { throw Error(DEFERRED_MSG); };
    return Object.freeze({
      GetPath: () => path,
      GetState: () => "Unloaded",
      IsLoaded: () => false,
      Load: unavailable,
      LoadAsync: unavailable,
      LoadCopyAsync: unavailable
    });
  }

  const scalarTypes = Object.freeze({
    U8: [1, "Uint8", 0, 255], I8: [1, "Int8", -128, 127],
    U16: [2, "Uint16", 0, 65535], I16: [2, "Int16", -32768, 32767],
    U32: [4, "Uint32", 0, 4294967295], I32: [4, "Int32", -2147483648, 2147483647],
    F32: [4, "Float32"], F64: [8, "Float64"], U64: [8, "BigUint64"], I64: [8, "BigInt64"]
  });

  function encode64(type, value) {
    if (!hasBigInt) throw Error(type + " unavailable: BigInt missing");
    if (type === "U64") return BigInt(normalizeU64(value, "u64 value for WriteU64"));
    const text = typeof value === "bigint" ? value.toString()
      : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
    if (typeof text !== "string" || !/^-?(0|[1-9][0-9]{0,18})$/.test(text) || text === "-0") {
      throw TypeError("Invalid I64 value: canonical decimal expected");
    }
    const big = BigInt(text);
    if (big !== BigInt.asIntN(64, big)) throw TypeError("Invalid I64 value: out of range");
    return big;
  }

  const views = new WeakMap(); // BufferView API -> accessor

  function BufferView(buffer, offset = 0, length) {
    let storage = storages.get(buffer);
    if (!storage) {
      if (isU8(buffer)) storage = {bytes: buffer};
      else if (tag(buffer) === "[object ArrayBuffer]") storage = {bytes: new Uint8Array(buffer)};
      else throw TypeError("BufferView expects a buffer, Uint8Array or ArrayBuffer");
    }
    const total = storage.bytes.length;
    if (!Number.isInteger(offset) || offset < 0 || offset > total) throw RangeError("BufferView offset out of range");
    if (length === undefined) length = total - offset;
    if (!Number.isInteger(length) || length < 0 || offset + length > total) throw RangeError("BufferView length out of range");
    function data(at, size, what) {
      const bytes = storage.bytes;
      if (offset + length > bytes.length) throw RangeError("BufferView backing buffer shrank");
      if (!Number.isInteger(at) || at < 0 || at + size > length) {
        throw RangeError("BufferView." + what + ": offset " + String(at) + " out of range (size " + length + ")");
      }
      return new DataView(bytes.buffer, bytes.byteOffset + offset + at, size);
    }
    function read(type, at) {
      const [size, kind] = scalarTypes[type];
      if (size === 8 && kind.startsWith("Big")) {
        if (!hasBigInt) throw Error(type + " unavailable: BigInt missing");
        return data(at, size, "Read" + type)["get" + kind](0, true).toString();
      }
      return data(at, size, "Read" + type)["get" + kind](0, true);
    }
    function write(type, at, value) {
      const [size, kind, min, max] = scalarTypes[type];
      let encoded = value;
      if (kind.startsWith("Big")) encoded = encode64(type, value);
      else if (min !== undefined) {
        if (!Number.isInteger(value) || value < min || value > max) throw TypeError("Write" + type + ": value outside " + min + ".." + max);
      } else if (typeof value !== "number") throw TypeError("Write" + type + ": number expected");
      data(at, size, "Write" + type)["set" + kind](0, encoded, true);
    }
    const api = {
      Size: () => length,
      IsEmpty: () => length === 0,
      GetOffset: () => offset,
      ToBytes: () => {
        data(0, length, "ToBytes");
        return storage.bytes.slice(offset, offset + length);
      },
      Iterator: start => BufferIterator(api, start)
    };
    for (const type of Object.keys(scalarTypes)) {
      api["Read" + type] = at => read(type, at);
      api["Write" + type] = (at, value) => { write(type, at, value); };
    }
    Object.freeze(api);
    views.set(api, {read, write, size: () => length});
    return api;
  }

  function BufferIterator(source, start = 0) {
    const view = views.has(source) ? source : BufferView(source);
    const access = views.get(view);
    let position = 0;
    const seek = at => {
      if (!Number.isInteger(at) || at < 0 || at > access.size()) throw RangeError("BufferIterator.Seek out of range");
      position = at;
    };
    seek(start);
    const api = {
      Position: () => position,
      Seek(at) { seek(at); },
      Remaining: () => access.size() - position,
      GetView: () => view
    };
    for (const [type, [size]] of Object.entries(scalarTypes)) {
      api["Read" + type] = () => {
        const value = access.read(type, position);
        position += size;
        return value;
      };
      api["Write" + type] = value => {
        access.write(type, position, value);
        position += size;
      };
    }
    return Object.freeze(api);
  }

  // ---- Callback ----
  function Callback(fn) {
    let target = fn === undefined || fn === null ? null : syncFn(fn, "Callback");
    return Object.freeze({
      IsBound: () => target !== null,
      Bind(next) { target = syncFn(next, "Callback.Bind"); },
      Reset() { target = null; },
      Invoke(...args) {
        if (!target) throw Error("Callback is not bound");
        return target(...args);
      }
    });
  }

  // ---- Locks: single-threaded JS cannot block, so misuse is reported instead of spinning forever ----
  const locks = new WeakSet();
  const HELD = "Lock already held: single-threaded JS cannot block";

  function SpinLock() {
    let held = false;
    const api = Object.freeze({
      Lock() { if (held) throw Error(HELD); held = true; },
      TryLock() { if (held) return false; held = true; return true; },
      Unlock() { if (!held) throw Error("SpinLock is not locked"); held = false; },
      IsLocked: () => held
    });
    locks.add(api);
    return api;
  }

  // Upstream Mutex is a Windows CRITICAL_SECTION, which the owning thread may re-enter. All JS code runs on
  // one thread, so Lock nests with a recursion count exactly like same-thread EnterCriticalSection.
  function Mutex() {
    let depth = 0;
    const api = Object.freeze({
      Lock() {
        if (depth >= MAX_ELEMENTS) throw RangeError("Mutex recursion limit reached");
        depth++;
      },
      TryLock() { api.Lock(); return true; },
      Unlock() { if (!depth) throw Error("Mutex is not locked"); depth--; },
      IsLocked: () => depth > 0,
      GetRecursionCount: () => depth
    });
    locks.add(api);
    return api;
  }

  function SharedSpinLock() {
    let state = 0; // -1 exclusive, 0 free, n readers
    const api = Object.freeze({
      TryLock() { if (state !== 0) return false; state = -1; return true; },
      Lock() { if (!api.TryLock()) throw Error(HELD); },
      Unlock() { if (state !== -1) throw Error("SharedSpinLock is not exclusively locked"); state = 0; },
      TryLockShared() {
        if (state === -1 || state >= MAX_READERS) return false;
        state++;
        return true;
      },
      LockShared() {
        if (state === -1) throw Error(HELD);
        if (!api.TryLockShared()) throw RangeError("SharedSpinLock reader limit (127) reached");
      },
      UnlockShared() { if (state <= 0) throw Error("SharedSpinLock has no shared owners"); state--; },
      IsLocked: () => state === -1,
      GetReaderCount: () => state > 0 ? state : 0
    });
    locks.add(api);
    return api;
  }

  function ScopedLock(lock, fn) {
    if (!locks.has(lock)) throw TypeError("ScopedLock expects a SpinLock, SharedSpinLock or Mutex");
    syncFn(fn, "ScopedLock body");
    lock.Lock();
    try { return fn(); } finally { lock.Unlock(); }
  }

  function ScopedSharedLock(lock, fn) {
    if (!locks.has(lock) || typeof lock.LockShared !== "function") throw TypeError("ScopedSharedLock expects a SharedSpinLock");
    syncFn(fn, "ScopedSharedLock body");
    lock.LockShared();
    try { return fn(); } finally { lock.UnlockShared(); }
  }

  // ---- Handles and smart pointers (GC owns memory; counts are bookkeeping) ----
  const handles = new WeakMap(), weakHandles = new WeakMap(), sharedPtrs = new WeakMap(), uniquePtrs = new WeakMap();

  function target(obj, what) {
    if (obj === undefined || obj === null) return null;
    if (typeof obj !== "object" && typeof obj !== "function") throw TypeError(what + " target must be an object or null");
    return obj;
  }

  function Handle(obj) {
    const state = {obj: target(obj, "Handle")};
    const api = Object.freeze({
      Get: () => state.obj,
      GetPtr: () => state.obj,
      IsValid: () => state.obj !== null,
      Reset(next) { state.obj = target(next, "Handle.Reset"); },
      Swap(other) {
        const o = handles.get(other);
        if (!o) throw TypeError("Handle.Swap expects a Handle");
        [state.obj, o.obj] = [o.obj, state.obj];
      },
      Equals: other => handles.has(other) && handles.get(other).obj === state.obj,
      Cast(test) {
        if (state.obj === null) return Handle(null);
        let match;
        if (typeof test === "string") {
          // Duck-typed on the caller's object (RTTI-style GetType().GetName()); no host API is called here.
          const name = state.obj.GetType?.()?.GetName?.();
          match = name !== undefined && name !== null && String(name) === test;
        } else {
          match = syncFn(test, "Handle.Cast predicate")(state.obj);
          if (typeof match !== "boolean") throw TypeError("Handle.Cast predicate must return a boolean");
        }
        return Handle(match ? state.obj : null);
      }
    });
    handles.set(api, state);
    return api;
  }

  function MakeHandle(obj) {
    if (target(obj, "MakeHandle") === null) throw TypeError("MakeHandle needs an object");
    return Handle(obj);
  }

  function WeakHandle(source) {
    if (typeof WeakRef !== "function") throw Error("WeakHandle unavailable: WeakRef missing");
    const obj = handles.has(source) ? handles.get(source).obj : target(source, "WeakHandle");
    const state = {ref: obj === null ? null : new WeakRef(obj)};
    const api = Object.freeze({
      Lock: () => Handle(state.ref ? state.ref.deref() ?? null : null),
      Expired: () => !state.ref || state.ref.deref() === undefined,
      Reset() { state.ref = null; },
      Swap(other) {
        const o = weakHandles.get(other);
        if (!o) throw TypeError("WeakHandle.Swap expects a WeakHandle");
        [state.ref, o.ref] = [o.ref, state.ref];
      }
    });
    weakHandles.set(api, state);
    return api;
  }

  function sharedWrapper(control) {
    const state = {ctl: control};
    const release = () => {
      if (state.ctl && --state.ctl.count === 0) state.ctl.obj = null;
      state.ctl = null;
    };
    const api = Object.freeze({
      Get: () => state.ctl ? state.ctl.obj : null,
      GetPtr: () => state.ctl ? state.ctl.obj : null,
      IsValid: () => state.ctl !== null,
      GetUseCount: () => state.ctl ? state.ctl.count : 0,
      Share() {
        if (!state.ctl) return sharedWrapper(null);
        if (state.ctl.count >= MAX_ELEMENTS) throw RangeError("SharedPtr use count limit reached");
        state.ctl.count++;
        return sharedWrapper(state.ctl);
      },
      Reset(next) {
        const obj = target(next, "SharedPtr.Reset");
        release();
        if (obj !== null) state.ctl = {obj, count: 1};
      },
      Swap(other) {
        const o = sharedPtrs.get(other);
        if (!o) throw TypeError("SharedPtr.Swap expects a SharedPtr");
        [state.ctl, o.ctl] = [o.ctl, state.ctl];
      },
      Deref() {
        if (!state.ctl) throw Error("SharedPtr is empty");
        return state.ctl.obj;
      }
    });
    sharedPtrs.set(api, state);
    return api;
  }

  function SharedPtr(obj) {
    const t = target(obj, "SharedPtr");
    return sharedWrapper(t === null ? null : {obj: t, count: 1});
  }

  function UniquePtr(obj) {
    const state = {obj: target(obj, "UniquePtr")};
    const api = Object.freeze({
      Get: () => state.obj,
      GetPtr: () => state.obj,
      IsValid: () => state.obj !== null,
      Release() {
        const released = state.obj;
        state.obj = null;
        return released;
      },
      Reset(next) { state.obj = target(next, "UniquePtr.Reset"); },
      Move: () => UniquePtr(api.Release()),
      Swap(other) {
        const o = uniquePtrs.get(other);
        if (!o) throw TypeError("UniquePtr.Swap expects a UniquePtr");
        [state.obj, o.obj] = [o.obj, state.obj];
      },
      Deref() {
        if (state.obj === null) throw Error("UniquePtr is empty");
        return state.obj;
      }
    });
    uniquePtrs.set(api, state);
    return api;
  }

  // ---- Jobs: dependency ordering is exact, execution is sequential on an injected scheduler ----
  // The dependency graph is a DAG (Join refuses cycles). State is evaluated iteratively with a per-call memo,
  // so shared subgraphs cost O(nodes + edges) and deep chains cannot overflow the stack. Terminal results are
  // cached on the record: "failed" is monotonic (own states never revert and joins only grow) and is kept for
  // good; "done" is kept until the next Join anywhere (linkEpoch), the only operation that can add a pending edge.
  const MAX_DEPTH = 100000;
  const jobHandles = new WeakMap(), groups = new WeakMap(), families = new WeakMap();
  const paramSets = new WeakSet(), queues = new WeakSet(), liveQueues = new Set();
  let linkEpoch = 0;

  function JobParamSet(options) {
    const priority = options?.priority === undefined ? 0 : options.priority;
    if (!Number.isInteger(priority) || priority < 0 || priority > 255) throw RangeError("JobParamSet priority must be 0..255");
    const params = Object.freeze({priority});
    paramSets.add(params);
    return params;
  }

  function paramsOf(params) {
    if (!paramSets.has(params)) throw TypeError("Expected a JobParamSet");
    return params;
  }

  function JobFamily(name = "") {
    if (typeof name !== "string" || name.length > 256) throw TypeError("JobFamily name must be a string up to 256 chars");
    // Upstream hashes a C string, which would stop at the first NUL; such names cannot round-trip, so refuse them.
    if (name.includes("\u0000")) throw TypeError("JobFamily name must not contain U+0000");
    const record = {count: 0};
    const hash = fnv1a32(name);
    const api = Object.freeze({
      GetName: () => name,
      GetHash: () => hash,
      GetDispatchCount: () => record.count
    });
    families.set(api, record);
    return api;
  }

  function JobGroup(params) {
    const record = {params: params === undefined ? JobParamSet() : paramsOf(params), queues: new Set()};
    const api = Object.freeze({
      GetParams: () => record.params,
      GetQueueCount: () => record.queues.size,
      Capture() {
        const joint = handleRecord("done");
        for (const queue of record.queues) for (const job of queue.outstanding()) link(joint, job);
        return wrapHandle(joint);
      }
    });
    groups.set(api, record);
    return api;
  }

  const handleRecord = own => ({own, joins: [], joinSet: new Set(), job: null, error: undefined,
    depth: 0, linked: false, cached: null, cachedEpoch: -1});

  // Adds an edge record -> child (deduplicated). Depth is tracked at link time as a guard against runaway graphs.
  function link(record, child) {
    if (record.joinSet.has(child)) return;
    const depth = Math.max(record.depth, child.depth + 1);
    if (depth > MAX_DEPTH) throw RangeError("Job dependency graph deeper than " + MAX_DEPTH + " levels");
    record.joinSet.add(child);
    record.joins.push(child);
    record.depth = depth;
    child.linked = true;
    linkEpoch++;
  }

  function cachedState(record) {
    if (record.own === "failed" || record.own === "cancelled") return record.own;
    if (record.cached === "failed") return "failed";
    if (record.cached === "done" && record.cachedEpoch === linkEpoch) return "done";
    return null;
  }

  function stateOf(root, memo) {
    const quick = cachedState(root);
    if (quick) return quick;
    if (memo === undefined) memo = new Map();
    if (memo.has(root)) return memo.get(root);
    const stack = [root], expanded = new Set();
    while (stack.length) {
      const record = stack[stack.length - 1];
      if (memo.has(record)) { stack.pop(); continue; }
      const known = cachedState(record);
      if (known) { memo.set(record, known); stack.pop(); continue; }
      if (!expanded.has(record)) {
        expanded.add(record);
        for (const joined of record.joins) if (!memo.has(joined)) stack.push(joined);
        continue;
      }
      stack.pop();
      let pending = record.own === "pending", cancelled = false, failed = false;
      for (const joined of record.joins) {
        const state = memo.get(joined);
        if (state === "failed") { failed = true; break; }
        if (state === "cancelled") cancelled = true;
        else if (state !== "done") pending = true;
      }
      const state = failed ? "failed" : cancelled ? "cancelled" : pending ? "pending" : "done";
      if (state === "failed" || state === "done") { record.cached = state; record.cachedEpoch = linkEpoch; }
      memo.set(record, state);
    }
    return memo.get(root);
  }

  function errorOf(record) {
    const memo = new Map();
    for (let current = record; current;) {
      if (current.error !== undefined) return current.error;
      let next = null;
      for (const joined of current.joins) {
        const state = stateOf(joined, memo);
        if (state === "failed" || state === "cancelled") { next = joined; break; }
      }
      current = next;
    }
    return undefined;
  }

  // A record nobody links to cannot be reached from anything, so a fresh handle never needs the graph walk.
  function reaches(from, goal) {
    if (!goal.linked) return false;
    const seen = new Set(), stack = [from];
    while (stack.length) {
      const record = stack.pop();
      if (record === goal) return true;
      if (seen.has(record)) continue;
      seen.add(record);
      for (const joined of record.joins) stack.push(joined);
      if (record.job) for (const dep of record.job.deps) stack.push(dep);
    }
    return false;
  }

  function recordOf(handle, what) {
    const record = jobHandles.get(handle);
    if (!record) throw TypeError(what + " expects a JobHandle");
    return record;
  }

  function wrapHandle(record) {
    const api = Object.freeze({
      GetState: () => stateOf(record),
      IsDone: () => stateOf(record) === "done",
      IsFailed: () => stateOf(record) === "failed",
      IsCancelled: () => stateOf(record) === "cancelled",
      IsPending: () => stateOf(record) === "pending",
      GetError: () => errorOf(record),
      Join(other) {
        const o = recordOf(other, "JobHandle.Join");
        if (record.joinSet.has(o)) return;
        if (o === record || reaches(o, record)) throw Error("JobHandle.Join would create a dependency cycle");
        if (record.joins.length >= MAX_DEPS) throw RangeError("JobHandle join limit reached");
        link(record, o);
      }
    });
    jobHandles.set(api, record);
    return api;
  }

  // A standalone joint handle, like a default-constructed RED4ext::JobHandle.
  const JobHandle = () => wrapHandle(handleRecord("done"));

  // Batch split: an explicit batchSize gives [k*b, min((k+1)*b, count)). Upstream leaves batchSize 0 to the
  // engine dispatcher ("auto calculated if zero"), whose rule is not in the SDK; ours is ceil(count / 16).
  function ComputeParallelBatches(jobSize, batchSize = 0) {
    count(jobSize, MAX_ELEMENTS, "Parallel job size");
    count(batchSize, MAX_ELEMENTS, "Parallel batch size");
    const size = batchSize > 0 ? batchSize : Math.max(1, Math.ceil(jobSize / 16));
    const ranges = [];
    for (let from = 0; from < jobSize; from += size) ranges.push([from, Math.min(from + size, jobSize)]);
    return ranges;
  }

  // Live queues are module-wide: every queue a plugin created must be Stop()ped when it unloads (core.js sdk.jobs does).
  function createJobQueue(options) {
    if (!options || typeof options !== "object") throw TypeError("createJobQueue needs {schedule, cancel}");
    const schedule = syncFn(options.schedule, "JobQueue schedule"), cancel = syncFn(options.cancel, "JobQueue cancel");
    const report = options.report === undefined ? null : syncFn(options.report, "JobQueue report");
    const groupApi = options.group === undefined ? JobGroup(options.params) : options.group;
    const group = groups.get(groupApi);
    if (!group) throw TypeError("createJobQueue group must be a JobGroup");
    const pending = [], waits = [], waitSet = new Set();
    let outstanding = [], flushId = null, stopped = false, captured = false;
    const internal = {outstanding: () => prune().slice()};

    function prune() {
      outstanding = outstanding.filter(record => stateOf(record) !== "done");
      return outstanding;
    }
    function classify(job, memo) {
      let blocked = false;
      for (const dep of job.deps) {
        const state = stateOf(dep, memo);
        if (state === "failed" || state === "cancelled") return "doomed";
        if (state === "pending") blocked = true;
      }
      return blocked ? "blocked" : "ready";
    }
    // Highest priority ready job first; pending keeps dispatch order, so ties stay FIFO. One memo per pass.
    function pick() {
      const memo = new Map();
      let best = -1;
      for (let i = 0; i < pending.length; i++) {
        const kind = classify(pending[i], memo);
        if (kind === "doomed") return i;
        if (kind === "ready" && (best < 0 || pending[i].priority > pending[best].priority)) best = i;
      }
      return best;
    }
    function reportError(error) {
      if (report) try { report(error); } catch (_) { /* reporting must not break the queue */ }
    }
    // Finished jobs may unblock jobs in other queues. Each queue's own safeKick reports its own errors, so a
    // failure in another plugin's queue never reaches this queue's reporter.
    function notifyOthers() {
      for (const other of Array.from(liveQueues)) {
        if (other !== safeKick) try { other(); } catch (_) { /* safeKick already routed it */ }
      }
    }
    function runAt(i) {
      const [job] = pending.splice(i, 1), record = job.handle;
      if (classify(job) === "doomed") {
        record.own = "failed";
        record.error = Error("Dependency failed");
      } else {
        try {
          const result = job.fn(groupApi);
          if (result && typeof result.then === "function") throw Error("Job returned a Promise; jobs must be synchronous");
          record.own = "done";
        } catch (error) {
          record.own = "failed";
          record.error = error;
          reportError(error);
        }
      }
      record.job = null;
    }
    function drain(goal, limit) {
      let ran = 0, reached = false;
      for (; ran < limit; ran++) {
        if (goal && stateOf(goal) !== "pending") { reached = true; break; }
        const i = pick();
        if (i < 0) break;
        runAt(i);
      }
      if (ran) notifyOthers();
      return reached;
    }
    function flush() {
      flushId = null;
      drain(null, MAX_JOBS);
      kick();
    }
    function kick() {
      if (stopped || flushId !== null || pick() < 0) return;
      const id = schedule(flush);
      if (id === undefined || id === null) throw Error("JobQueue schedule must return an id");
      flushId = id;
    }
    function safeKick() {
      try { kick(); } catch (error) { reportError(error); }
    }
    function live() {
      if (stopped) throw Error("JobQueue stopped");
      if (captured) throw Error("JobQueue already captured");
    }
    function enqueue(fn, opts, family) {
      if (opts !== undefined && (opts === null || typeof opts !== "object")) throw TypeError("Dispatch options must be an object");
      if (pending.length >= MAX_JOBS) throw RangeError("JobQueue pending job limit (10000) reached");
      const dependsOn = opts?.dependsOn === undefined ? [] : opts.dependsOn;
      if (!Array.isArray(dependsOn) || dependsOn.length > MAX_DEPS) throw TypeError("dependsOn must be an array of JobHandles");
      const deps = waits.slice(), seen = new Set(waits);
      let depth = 0;
      for (const dep of waits) depth = Math.max(depth, dep.depth + 1);
      for (const handle of dependsOn) {
        const dep = recordOf(handle, "Dispatch dependsOn");
        if (seen.has(dep)) continue;
        seen.add(dep);
        deps.push(dep);
        depth = Math.max(depth, dep.depth + 1);
      }
      if (depth > MAX_DEPTH) throw RangeError("Job dependency graph deeper than " + MAX_DEPTH + " levels");
      const params = opts?.params === undefined ? group.params : paramsOf(opts.params);
      const record = handleRecord("pending");
      record.depth = depth;
      for (const dep of deps) dep.linked = true;
      record.job = {fn, deps, priority: params.priority, handle: record};
      if (family) family.count++;
      pending.push(record.job);
      if (outstanding.length >= MAX_JOBS) prune();
      outstanding.push(record);
      kick();
      return wrapHandle(record);
    }
    function familyOf(opts) {
      if (opts?.family === undefined) return null;
      const family = families.get(opts.family);
      if (!family) throw TypeError("Dispatch family must be a JobFamily");
      return family;
    }

    const api = Object.freeze({
      Dispatch(fn, opts) {
        live();
        syncFn(fn, "Job");
        return enqueue(fn, opts, familyOf(opts));
      },
      DispatchParallel(opts) {
        live();
        if (!opts || typeof opts !== "object") throw TypeError("DispatchParallel needs options");
        const fn = syncFn(opts.fn, "Parallel job fn");
        const finisher = opts.finisher === undefined ? null : syncFn(opts.finisher, "Parallel job finisher");
        const ranges = ComputeParallelBatches(opts.count, opts.batchSize === undefined ? 0 : opts.batchSize);
        if (pending.length + ranges.length + 1 > MAX_JOBS) throw RangeError("JobQueue pending job limit (10000) reached");
        const dependsOn = opts.dependsOn === undefined ? [] : opts.dependsOn;
        if (!Array.isArray(dependsOn) || dependsOn.length + ranges.length > MAX_DEPS) {
          throw TypeError("dependsOn must be an array of JobHandles");
        }
        dependsOn.forEach(handle => recordOf(handle, "DispatchParallel dependsOn"));
        if (opts.params !== undefined) paramsOf(opts.params);
        const family = familyOf(opts), base = {dependsOn, params: opts.params};
        const batches = ranges.map(([from, to]) => enqueue(jobGroup => {
          for (let i = from; i < to; i++) {
            const result = fn(i, jobGroup);
            if (result && typeof result.then === "function") throw Error("Parallel job fn returned a Promise");
          }
        }, base, null));
        const after = dependsOn.concat(batches);
        return enqueue(jobGroup => { if (finisher) finisher(opts.count, jobGroup); }, {...base, dependsOn: after}, family);
      },
      Wait(handle) {
        live();
        const record = recordOf(handle, "JobQueue.Wait");
        if (waitSet.has(record)) return;
        if (waits.length >= MAX_DEPS) throw RangeError("JobQueue wait limit reached");
        waitSet.add(record);
        waits.push(record);
      },
      Capture() {
        live();
        const joint = handleRecord("done");
        for (const record of prune()) link(joint, record);
        captured = true;
        return wrapHandle(joint);
      },
      SyncWait(handle) {
        const goal = recordOf(handle, "JobQueue.SyncWait");
        drain(goal, MAX_JOBS * 10);
        const state = stateOf(goal);
        if (state === "pending") {
          throw Error("SyncWait cannot complete: remaining dependencies are blocked (cycle or job owned by another queue)");
        }
        return state;
      },
      Pending: () => pending.length,
      IsStopped: () => stopped,
      GetGroup: () => groupApi,
      Stop() {
        if (stopped) return false;
        stopped = true;
        if (flushId !== null) {
          const id = flushId;
          flushId = null;
          cancel(id);
        }
        for (const job of pending.splice(0)) {
          job.handle.own = "cancelled";
          job.handle.error = Error("JobQueue stopped");
          job.handle.job = null;
        }
        liveQueues.delete(safeKick);
        group.queues.delete(internal);
        notifyOthers();
        return true;
      }
    });
    liveQueues.add(safeKick);
    group.queues.add(internal);
    queues.add(api);
    return api;
  }

  function ParallelJobClosure(options) {
    if (!queues.has(options?.queue)) throw TypeError("ParallelJobClosure needs a queue from createJobQueue");
    return options.queue.DispatchParallel(options);
  }

  // ---- Streams (BaseStream: ReadWrite, Seek, GetPointerPosition, GetLength, Flush, GetFileName) ----
  function streamCore(initial, mode, name, onFlush, onClose) {
    let bytes = initial, length = initial.length, position = 0, closed = false;
    const live = () => { if (closed) throw Error("Stream closed: " + name); };
    function ensure(n) {
      if (n > MAX_BYTES) throw RangeError("Stream exceeds 16 MiB: " + name);
      if (n <= bytes.length) return;
      const next = new Uint8Array(Math.min(MAX_BYTES, Math.max(n, bytes.length * 2, 64)));
      next.set(bytes.subarray(0, length));
      bytes = next;
    }
    const commit = () => { if (onFlush && mode === "write") onFlush(bytes.subarray(0, length)); };
    return Object.freeze({
      IsReading: () => mode === "read",
      IsWriting: () => mode === "write",
      ReadWrite(buffer, size) {
        live();
        if (!isU8(buffer)) throw TypeError("ReadWrite buffer must be a Uint8Array");
        count(size, buffer.length, "ReadWrite length");
        if (mode === "read") {
          if (position + size > length) throw RangeError("ReadWrite past end of stream: " + name);
          buffer.set(bytes.subarray(position, position + size));
        } else {
          ensure(position + size);
          bytes.set(buffer.subarray(0, size), position);
          if (position + size > length) length = position + size;
        }
        position += size;
        return size;
      },
      Seek(offset, origin = "begin") {
        live();
        if (!Number.isInteger(offset)) throw TypeError("Seek offset must be an integer");
        const base = origin === "begin" ? 0 : origin === "current" ? position : origin === "end" ? length : null;
        if (base === null) throw TypeError("Seek origin must be 'begin', 'current' or 'end'");
        if (base + offset < 0 || base + offset > length) return false;
        position = base + offset;
        return true;
      },
      GetPointerPosition: () => position,
      Tell: () => position,
      GetLength: () => length,
      Flush() { live(); commit(); return true; },
      GetFileName: () => name,
      ToBytes: () => bytes.slice(0, length),
      IsClosed: () => closed,
      // Close always closes (and releases any writer slot); a failed final commit is still thrown to the caller.
      Close() {
        if (closed) return false;
        try {
          commit();
        } finally {
          closed = true;
          if (onClose) onClose();
        }
        return true;
      }
    });
  }

  function MemoryStream(bytes, name = "memory", mode) {
    if (typeof name !== "string" || !/^[^\u0000-\u001f]{1,256}$/.test(name)) throw TypeError("Invalid MemoryStream name");
    const initial = bytes === undefined || bytes === null ? new Uint8Array(0) : bytesFrom(bytes, "MemoryStream");
    if (mode === undefined) mode = bytes === undefined || bytes === null ? "write" : "read";
    if (mode !== "read" && mode !== "write") throw TypeError("MemoryStream mode must be 'read' or 'write'");
    return streamCore(initial, mode, name, null, null);
  }

  // Server only: fs and path are injected by server-entry.js like the channel file store (src/channel-files.js). Never bundled with require.
  // One factory per plugin: files live in <root>/<pluginId>, with per-plugin file count, byte and writer quotas.
  // requireLive (optional) throws once the owning plugin is unloaded or the resource stopped; it runs at Open and
  // again right before every commit, so a factory or writer kept past unload cannot create or replace files.
  function createFileStreamFactory(fs, path, rootDirectory, pluginId, limits, requireLive) {
    if (!fs || !path || typeof rootDirectory !== "string" || !rootDirectory) {
      throw TypeError("createFileStreamFactory needs fs, path and a root directory");
    }
    if (requireLive !== undefined && typeof requireLive !== "function") throw TypeError("requireLive must be a function");
    const live = () => { if (requireLive) requireLive(); };
    const devices = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
    if (typeof pluginId !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(pluginId) || devices.test(pluginId)) {
      throw TypeError("createFileStreamFactory needs a valid plugin id");
    }
    if (limits !== undefined && (limits === null || typeof limits !== "object")) throw TypeError("Stream limits must be an object");
    const limit = (key, fallback, max) => {
      const value = limits?.[key] === undefined ? fallback : limits[key];
      if (!Number.isInteger(value) || value < 1 || value > max) throw RangeError("Stream limit " + key + " must be 1.." + max);
      return value;
    };
    const maxFiles = limit("maxFiles", 256, 10000);
    const maxTotalBytes = limit("maxTotalBytes", 4 * MAX_BYTES, 64 * MAX_BYTES);
    const maxOpenWriters = limit("maxOpenWriters", 16, 256);
    const base = path.resolve(rootDirectory), root = path.join(base, pluginId);
    const namePattern = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
    const writers = new Set();
    const noFollow = typeof fs.constants?.O_NOFOLLOW === "number" ? fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW : null;

    function lstat(file) {
      try {
        return fs.lstatSync(file);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    }
    function realDirectory(dir) {
      const stat = lstat(dir);
      if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) throw Error("Stream root must be a real directory");
    }
    function resolveName(name) {
      if (typeof name !== "string" || !namePattern.test(name) || name.includes("..") || name.endsWith(".") ||
          devices.test(name)) {
        throw Error("Invalid stream file name");
      }
      realDirectory(base);
      realDirectory(root);
      const file = path.join(root, name);
      if (path.dirname(file) !== root) throw Error("Invalid stream file name");
      return file;
    }
    // Usage of the plugin directory, leaving out the file about to be replaced. Stray temp files count too.
    function usage(skip) {
      let files = 0, bytes = 0;
      for (const entry of fs.readdirSync(root)) {
        const full = path.join(root, entry);
        if (full === skip) continue;
        const stat = lstat(full);
        if (stat && stat.isFile()) { files++; bytes += stat.size; }
      }
      return {files, bytes};
    }
    function atomicWrite(file, name, contents) {
      if (contents.length > MAX_BYTES) throw RangeError("Stream exceeds 16 MiB: " + name);
      realDirectory(base);
      fs.mkdirSync(root, {recursive: true, mode: 0o700});
      realDirectory(root);
      const existing = lstat(file);
      if (existing && !existing.isFile()) throw Error("Stream target is not a regular file: " + name);
      const used = usage(file);
      if (used.files + 1 > maxFiles) throw RangeError("Stream quota exceeded: more than " + maxFiles + " files for " + pluginId);
      if (used.bytes + contents.length > maxTotalBytes) {
        throw RangeError("Stream quota exceeded: more than " + maxTotalBytes + " bytes for " + pluginId);
      }
      const temporary = file + "." + Math.random().toString(36).slice(2) + ".tmp";
      const fd = fs.openSync(temporary, "wx", 0o600);
      let committed = false;
      try {
        try {
          fs.writeFileSync(fd, contents);
          if (fs.fstatSync(fd).size > MAX_BYTES) throw RangeError("Stream exceeds 16 MiB: " + name);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        const target = lstat(file);
        if (target && !target.isFile()) throw Error("Stream target is not a regular file: " + name);
        fs.renameSync(temporary, file);
        committed = true;
      } finally {
        if (!committed) fs.unlinkSync(temporary);
      }
    }
    // Reads through one descriptor: O_NOFOLLOW where the platform has it, and fstat on that same descriptor,
    // so the checked file is the file that is read. The lstat pre-check gives clear errors on every platform.
    function readFile(file, name) {
      const stat = lstat(file);
      if (!stat) throw Error("Stream file not found: " + name);
      if (!stat.isFile() || stat.size > MAX_BYTES) throw Error("Invalid stream file: " + name);
      let fd;
      try {
        fd = fs.openSync(file, noFollow === null ? "r" : noFollow);
      } catch (error) {
        if (error.code === "ELOOP") throw Error("Invalid stream file: " + name);
        throw error;
      }
      try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.size > MAX_BYTES) throw Error("Invalid stream file: " + name);
        const contents = new Uint8Array(opened.size);
        let offset = 0;
        while (offset < contents.length) {
          const n = fs.readSync(fd, contents, offset, contents.length - offset, offset);
          if (!n) break;
          offset += n;
        }
        return contents.slice(0, offset);
      } finally {
        fs.closeSync(fd);
      }
    }

    return Object.freeze({
      GetRoot: () => root,
      GetPluginId: () => pluginId,
      GetLimits: () => Object.freeze({maxFiles, maxTotalBytes, maxOpenWriters}),
      GetOpenWriterCount: () => writers.size,
      Open(name, mode) {
        live();
        const file = resolveName(name);
        if (mode === "read") return streamCore(readFile(file, name), "read", name, null, null);
        if (mode === "write") {
          const stat = lstat(file);
          if (stat && !stat.isFile()) throw Error("Stream target is not a regular file: " + name);
          if (writers.size >= maxOpenWriters) throw RangeError("Too many open stream writers (" + maxOpenWriters + ") for " + pluginId);
          const token = {};
          writers.add(token);
          return streamCore(new Uint8Array(0), "write", name, contents => { live(); atomicWrite(file, name, contents); },
            () => { writers.delete(token); });
        }
        throw TypeError("Stream mode must be 'read' or 'write'");
      }
    });
  }

  return Object.freeze({
    capabilities: Object.freeze({
      weakRefs: typeof WeakRef === "function",
      bigInt: hasBigInt,
      threads: false,
      engineIO: false
    }),
    limits: Object.freeze({elements: MAX_ELEMENTS, bytes: MAX_BYTES, pendingJobs: MAX_JOBS, sharedReaders: MAX_READERS,
      jobGraphDepth: MAX_DEPTH}),
    DynArray, StaticArray, SortedArray, SortedUniqueArray, Span,
    HashMap, SortedMap,
    CString, StringView,
    RawBuffer, DataBuffer, SharedDataBuffer, DeferredDataBuffer, BufferView, BufferIterator,
    Callback,
    SpinLock, SharedSpinLock, Mutex, ScopedLock, ScopedSharedLock,
    Handle, MakeHandle, WeakHandle, SharedPtr, MakeShared: SharedPtr, UniquePtr, MakeUnique: UniquePtr,
    createJobQueue, JobHandle, JobGroup, JobFamily, JobParamSet, ParallelJobClosure, ComputeParallelBatches,
    MemoryStream, createFileStreamFactory
  });
})();
