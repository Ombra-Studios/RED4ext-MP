// Value ports of RED4ext.SDK engine layouts (NativeTypes.hpp / NativeTypes-inl.hpp) and the static half of
// TweakDB flat values (TweakDB-inl.hpp). Pure JS over plain objects and ArrayBuffers: nothing here is visible to
// the engine. The only host calls are the vanilla localization globals in forPlugin(...).Localization (client only).
function createEngineLayouts({hashing = null, side = null, mp = null, requireStage = null} = {}) {
  if (side !== null && side !== "client" && side !== "server") throw Error("Invalid engine layouts side");
  const client = side === "client";
  if (client && typeof requireStage !== "function") throw Error("Invalid engine layouts wiring");
  const freeze = Object.freeze, own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
  const isAB = v => Object.prototype.toString.call(v) === "[object ArrayBuffer]"; // realm-independent ArrayBuffer check
  const U32 = 4294967295, F = Math.fround;
  const DOC = freeze({
    natives: "https://docs.cyber.mp/reference/client/working-with-game-natives/",
    mpgame: "https://docs.cyber.mp/reference/client/api/global/mpgame/"
  });
  // ---- 64-bit decimals (canonical strings, no BigInt needed for validation) ----
  const cmp = (a, b) => a.length !== b.length ? Math.sign(a.length - b.length) : a === b ? 0 : a < b ? -1 : 1;
  function u64(v, name) {
    if (typeof v === "bigint") v = v.toString();
    if (typeof v === "number") { if (!Number.isSafeInteger(v) || v < 0) throw Error("Invalid " + name); return String(v); }
    if (typeof v !== "string" || !/^(0|[1-9][0-9]*)$/.test(v) || cmp(v, "18446744073709551615") > 0) throw Error("Invalid " + name);
    return v;
  }
  function i64(v, name) {
    if (typeof v === "bigint") v = v.toString();
    if (typeof v === "number") { if (!Number.isSafeInteger(v)) throw Error("Invalid " + name); return String(v); }
    if (typeof v !== "string" || !/^(0|-?[1-9][0-9]*)$/.test(v)) throw Error("Invalid " + name);
    const neg = v[0] === "-";
    if (cmp(neg ? v.slice(1) : v, neg ? "9223372036854775808" : "9223372036854775807") > 0) throw Error("Invalid " + name);
    return v;
  }
  const str = (v, name, max = 65536) => { if (typeof v !== "string" || v.length > max) throw Error("Invalid " + name); return v; };

  // ---- gamedataLocKeyWrapper (NativeTypes.hpp:320-327, NativeTypes-inl.hpp:101-114) ----
  // ctor() -> 0; ctor(uint64_t) -> primary key; ctor(const char*) -> FNV1a64(secondary key). JS strings are UTF-8
  // encoded by RED4extMPHashing.FNV1a64 first. A number/bigint is a primary key, a string a secondary key.
  const fnv64 = s => {
    if (typeof hashing?.FNV1a64 !== "function") throw Error("Hashing unavailable: FNV1a64");
    return u64(hashing.FNV1a64(str(s, "LocKey secondary key")), "FNV1a64 result");
  };
  const lockey = primaryKey => freeze({primaryKey});
  const readLocKey = v => { if (!isObj(v)) throw Error("Expected gamedataLocKeyWrapper"); return u64(v.primaryKey, "gamedataLocKeyWrapper.primaryKey"); };
  const LocKey = freeze({
    Create: arg => arg === undefined ? lockey("0") : typeof arg === "string" ? lockey(fnv64(arg)) : lockey(u64(arg, "LocKey primary key")),
    FromPrimaryKey: key => lockey(u64(key, "LocKey primary key")),
    FromSecondaryKey: key => lockey(fnv64(key)),
    Equals: (a, b) => readLocKey(a) === readLocKey(b)
  });

  // ---- Opaque int64 layouts: LocalizationString (unk00 + CString unk08), MessageResourcePath, RuntimeEntityRef ----
  // NativeTypes.hpp:329-346. Field meaning is unknown upstream too; only construction and equality are ported.
  const opaque = (name, keys, kinds) => freeze({
    Fields: freeze(keys.slice()),
    Create: (...vals) => { const o = {}; keys.forEach((k, i) => o[k] = kinds[i] === "s" ? str(vals[i] ?? "", name + "." + k) : i64(vals[i] ?? 0, name + "." + k)); return freeze(o); },
    Equals: (a, b) => {
      if (!isObj(a) || !isObj(b)) throw Error("Expected " + name);
      return keys.every((k, i) => kinds[i] === "s" ? str(a[k], name + "." + k) === str(b[k], name + "." + k) : i64(a[k], name + "." + k) === i64(b[k], name + "." + k));
    }
  });
  const LocalizationString = opaque("LocalizationString", ["unk00", "unk08"], ["i", "s"]);
  const MessageResourcePath = opaque("MessageResourcePath", ["unk00"], ["i"]);
  const RuntimeEntityRef = opaque("RuntimeEntityRef", ["unk00"], ["i"]);

  // ---- CurvePoint / CurveBuffer / CurveData (NativeTypes.hpp:352-406, NativeTypes-inl.hpp:291-424) ----
  // Value types used by CurveData<T> in the generated headers. Alignment is alignof(T) of the SDK C++ type:
  // hand-written Vector2/3/4 have no __declspec(align), generated HDRColor is align(0x10). Little-endian (x64).
  const flt = (v, name) => { if (typeof v !== "number" || !Number.isFinite(v) || !Number.isFinite(F(v))) throw Error("Invalid " + name); return F(v); };
  const vec = (keys, align) => ({size: keys.length * 4, align,
    def: () => Object.fromEntries(keys.map(k => [k, 0])),
    check: (v, n) => { if (!isObj(v)) throw Error("Invalid " + n); return Object.fromEntries(keys.map(k => [k, flt(v[k], n + "." + k)])); },
    read: (dv, o) => Object.fromEntries(keys.map((k, i) => [k, dv.getFloat32(o + i * 4, true)])),
    write: (dv, o, v) => keys.forEach((k, i) => dv.setFloat32(o + i * 4, v[k], true))});
  const CURVE_TYPES = freeze({
    Float: freeze({size: 4, align: 4, def: () => 0, check: (v, n) => flt(v, n), read: (dv, o) => dv.getFloat32(o, true), write: (dv, o, v) => dv.setFloat32(o, v, true)}),
    Vector2: freeze(vec(["X", "Y"], 4)), Vector3: freeze(vec(["X", "Y", "Z"], 4)), Vector4: freeze(vec(["X", "Y", "Z", "W"], 4)),
    HDRColor: freeze(vec(["Red", "Green", "Blue", "Alpha"], 16))
  });
  const HEADER = 0x10; // sizeof(CurveBuffer<T>): size, alignment, pointsOffset, valuesOffset (uint32 each)
  // Port limit (upstream has none): one Resize allocates at most 0x10 + 2^20 * (4 + 16) bytes (~20 MiB, HDRColor).
  const MAX_POINTS = 0x100000;
  const alignUp = (n, a) => Math.ceil(n / a) * a;
  const curveType = t => { if (typeof t !== "string" || !own(CURVE_TYPES, t)) throw Error("Unsupported curve value type: " + String(t)); return CURVE_TYPES[t]; };
  const int8 = (v, name) => { if (!Number.isInteger(v) || v < -128 || v > 127) throw Error("Invalid " + name); return v; };
  // Validates a CurveBuffer header and its arrays against the buffer bounds. Returns the header fields.
  function readHeader(ab, t) {
    if (!isAB(ab) || ab.byteLength < HEADER) throw Error("Invalid CurveBuffer");
    const dv = new DataView(ab), size = dv.getUint32(0, true), alignment = dv.getUint32(4, true);
    const pointsOffset = dv.getUint32(8, true), valuesOffset = dv.getUint32(12, true);
    if (size < 1 || pointsOffset < HEADER || pointsOffset % 4 || valuesOffset % t.align || alignment !== t.align ||
      pointsOffset + size * 4 > ab.byteLength || valuesOffset < pointsOffset + size * 4 || valuesOffset + size * t.size > ab.byteLength) throw Error("Invalid CurveBuffer");
    return {size, alignment, pointsOffset, valuesOffset};
  }
  function bufferView(state) {
    const ab = state.buffer, t = state.t, h = readHeader(ab, t), dv = new DataView(ab);
    return freeze({...h, buffer: ab,
      GetPoints: () => new Float32Array(ab, h.pointsOffset, h.size), // live view, like the float* of GetPoints()
      GetValues: () => freeze(Array.from({length: h.size}, (_, i) => freeze(t.read(dv, h.valuesOffset + i * t.size))))});
  }
  const CurveBuffer = freeze({
    HeaderSize: HEADER,
    // Wraps an existing buffer (not copied). The header must describe arrays inside the buffer.
    Read: (ab, valueType) => bufferView({buffer: ab, t: curveType(valueType)})
  });
  function makeCurve(valueType, opts, initial) {
    const t = curveType(valueType);
    if (opts !== undefined && !isObj(opts)) throw Error("Invalid CurveData options");
    const o = opts || {};
    const state = {t, buffer: null, name: "None", interpolationType: 0, linkType: 0};
    // Public fields of CurveData; writes are validated (CName text, int8 curve::EInterpolationType/ESegmentsLinkType).
    const curve = {
      get name() { return state.name; }, set name(v) { state.name = str(v, "CurveData.name", 512); },
      get interpolationType() { return state.interpolationType; }, set interpolationType(v) { state.interpolationType = int8(v, "CurveData.interpolationType"); },
      get linkType() { return state.linkType; }, set linkType(v) { state.linkType = int8(v, "CurveData.linkType"); },
      get valueType() { return valueType; }, set valueType(_) { throw TypeError("CurveData.valueType is read-only"); },
      GetCurve: () => state.buffer ? bufferView(state) : null,
      GetSize: () => state.buffer ? new DataView(state.buffer).getUint32(0, true) : 0,
      // Out of range: {point: +Infinity, value: T()} exactly like GetPoint.
      GetPoint: i => {
        if (!Number.isInteger(i) || i < 0 || i >= curve.GetSize()) return freeze({point: Infinity, value: freeze(t.def())});
        const dv = new DataView(state.buffer), h = readHeader(state.buffer, t);
        return freeze({point: dv.getFloat32(h.pointsOffset + i * 4, true), value: freeze(t.read(dv, h.valuesOffset + i * t.size))});
      },
      // Upstream returns void and ignores an out-of-range index; the port reports it as false instead of hiding it.
      SetPoint: (i, point, value) => {
        if (isObj(point) && value === undefined) { value = point.value; point = point.point; }
        const p = flt(point, "CurvePoint.point"), v = t.check(value, "CurvePoint.value");
        if (!Number.isInteger(i) || i < 0 || i >= curve.GetSize()) return false;
        const dv = new DataView(state.buffer), h = readHeader(state.buffer, t);
        dv.setFloat32(h.pointsOffset + i * 4, p, true);
        t.write(dv, h.valuesOffset + i * t.size, v);
        return true;
      },
      // CurveData::Resize: points stay at 0x10, values move to AlignUp(0x10 + n*4, alignof(T)), new slots are
      // float() / T(). Sizes below 1 are ignored upstream; the port returns false for them.
      Resize: n => {
        if (!Number.isInteger(n) || n > MAX_POINTS) throw Error("Invalid curve size (at most " + MAX_POINTS + " points)");
        if (n < 1) return false;
        const valuesOffset = alignUp(HEADER + n * 4, t.align), bytes = valuesOffset + n * t.size;
        const next = new ArrayBuffer(bytes), nd = new DataView(next);
        nd.setUint32(0, n, true); nd.setUint32(4, t.align, true); nd.setUint32(8, HEADER, true); nd.setUint32(12, valuesOffset, true);
        if (state.buffer) {
          const old = readHeader(state.buffer, t), od = new DataView(state.buffer), keep = Math.min(old.size, n);
          for (let i = 0; i < keep; i++) {
            nd.setFloat32(HEADER + i * 4, od.getFloat32(old.pointsOffset + i * 4, true), true);
            t.write(nd, valuesOffset + i * t.size, t.read(od, old.valuesOffset + i * t.size));
          }
        }
        state.buffer = next; // ArrayBuffer is zero-filled: float() and T() are 0 for every supported T
        return true;
      }
    };
    if (o.name !== undefined) curve.name = o.name;
    if (o.interpolationType !== undefined) curve.interpolationType = o.interpolationType;
    if (o.linkType !== undefined) curve.linkType = o.linkType;
    if (initial) { readHeader(initial, t); state.buffer = initial.slice(0); } // validated, then copied; offsets come from the header
    return Object.seal(curve);
  }
  const CurveData = freeze({
    ValueTypes: freeze(Object.keys(CURVE_TYPES)),
    MaxPoints: MAX_POINTS,
    Create: (valueType, opts) => makeCurve(valueType, opts, null),
    // Copies a serialized CurveBuffer (header + arrays) after validating it.
    FromBuffer: (valueType, ab, opts) => makeCurve(valueType, opts, ab)
  });
  const CurvePoint = freeze({Create: (valueType, point = 0, value) => { const t = curveType(valueType); return freeze({point: flt(point, "CurvePoint.point"), value: freeze(value === undefined ? t.def() : t.check(value, "CurvePoint.value"))}); }});

  // ---- ScriptRef<T> (NativeTypes.hpp:408-415): shape only; ref is a JS reference, never a pointer ----
  const ScriptRef = freeze({
    Fields: freeze(["innerType", "ref", "hash"]),
    Create: (innerType, ref = null, hash = 0) => freeze({innerType: str(innerType, "ScriptRef.innerType", 512), ref, hash: u64(hash, "ScriptRef.hash")}),
    Equals: (a, b) => {
      if (!isObj(a) || !isObj(b)) throw Error("Expected ScriptRef");
      return str(a.innerType, "ScriptRef.innerType", 512) === str(b.innerType, "ScriptRef.innerType", 512) && a.ref === b.ref && u64(a.hash, "ScriptRef.hash") === u64(b.hash, "ScriptRef.hash");
    }
  });

  // ---- BlobSpan / BlobView (NativeTypes.hpp:426-438): non-owning {data, size} over JS bytes ----
  const bytesOf = (d, name) => {
    if (d === null) return null;
    if (isAB(d)) return new Uint8Array(d);
    if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    throw Error("Invalid " + name + ".data");
  };
  const blob = name => freeze({
    Fields: freeze(["data", "size"]),
    Create: (data = null, size) => {
      const view = bytesOf(data, name), max = view ? view.byteLength : 0;
      const n = size === undefined ? max : size;
      if (!Number.isInteger(n) || n < 0 || n > U32 || n > max) throw Error("Invalid " + name + ".size");
      return freeze({data: view, size: n});
    },
    Bytes: b => { if (!isObj(b) || !Number.isInteger(b.size)) throw Error("Expected " + name); const v = bytesOf(b.data, name); if (!v ? b.size !== 0 : b.size < 0 || b.size > v.byteLength) throw Error("Invalid " + name + ".size"); return v ? v.subarray(0, b.size) : new Uint8Array(0); }
  });
  const BlobSpan = blob("BlobSpan"), BlobView = blob("BlobView");

  // ---- TweakDB flat values ----
  // GetDefaultFlatValue: the engine keeps a per-type default FlatValue (TweakDB::defaultValues). Without process memory
  // the port answers from a static table of the 13 types AllocateFlatValue accepts (TweakDB-inl.hpp, RED4EXT_TDB_FLAT_CASE)
  // plus their array: forms, filled with the SDK default-constructor values: Quaternion() = {0,0,0,1}
  // (Scripting/Natives/Quaternion.hpp), Vector2/3() = 0, TweakDBID()/CName()/gamedataLocKeyWrapper()/ResourcePath() = 0.
  // Color and EulerAngles have no constructor; they are value-initialized (zeros). Unknown types give null like nullptr.
  // 64-bit ids use the local rttiSystem spelling (canonical unsigned decimal strings).
  const FLAT_DEFAULTS = freeze({
    TweakDBID: () => "0", Quaternion: () => ({i: 0, j: 0, k: 0, r: 1}), EulerAngles: () => ({Roll: 0, Pitch: 0, Yaw: 0}),
    Vector3: () => ({X: 0, Y: 0, Z: 0}), Vector2: () => ({X: 0, Y: 0}), Color: () => ({Red: 0, Green: 0, Blue: 0, Alpha: 0}),
    gamedataLocKeyWrapper: () => ({primaryKey: "0"}), "raRef:CResource": () => ({path: "0"}), CName: () => "0",
    Bool: () => false, String: () => "", Float: () => 0, Int32: () => 0
  });
  const FLAT_TYPES = freeze(Object.keys(FLAT_DEFAULTS).flatMap(t => [t, "array:" + t]));
  const FlatValues = freeze({
    Types: FLAT_TYPES,
    // Fresh copy on every call; the table itself cannot be changed through the result.
    GetDefaultFlatValue: typeName => {
      if (typeof typeName !== "string") throw TypeError("Flat type name must be a string");
      if (own(FLAT_DEFAULTS, typeName)) return {type: typeName, value: FLAT_DEFAULTS[typeName]()};
      if (typeName.startsWith("array:") && own(FLAT_DEFAULTS, typeName.slice(6))) return {type: typeName, value: []};
      return null;
    },
    CreateFlatValue: () => { throw Error("TweakDB.CreateFlatValue unavailable: needs the live TweakDB flat buffer (process memory)"); }
  });

  // ---- Localization (vanilla script globals, reached through documented generic native access) ----
  // mp.game.<Global>(...): https://docs.cyber.mp/reference/client/api/global/mpgame/ and
  // https://docs.cyber.mp/reference/client/working-with-game-natives/. Signatures from the vanilla natives as typed in
  // @cybermp/client-types@2.7.1 out/game.d.ts (MpGlobals): GetLocalizedText(textKey: script_ref<String>) -> String,
  // GetLocalizedTextByKey(hashKey: CName) -> String, GetLocalizedTextGanderDepened(textKey, variantIsFemale: Bool),
  // GetLocalizedTextGanderDepenedByKey(hashKey: CName, variantIsFemale: Bool) (game spelling "Gander").
  const game = client ? mp?.game : null;
  const hasFn = n => !!game && typeof game[n] === "function";
  const LOC = ["GetLocalizedText", "GetLocalizedTextByKey", "GetLocalizedTextGanderDepened", "GetLocalizedTextGanderDepenedByKey"];
  const capabilities = freeze({
    bigint: hashing?.capabilities?.bigint === true,
    secondaryLocKeys: typeof hashing?.FNV1a64 === "function",
    localizedText: LOC.every(hasFn)
  });
  function hostCall(name, args) {
    if (!hasFn(name)) { const e = Error("CyberMP API unavailable: " + name); e.docUrl = DOC.mpgame; throw e; }
    const r = game[name](...args); // https://docs.cyber.mp/reference/client/api/global/mpgame/
    if (r && typeof r.then === "function") { Promise.resolve(r).catch(() => {}); throw Error("Async native result not supported"); }
    if (typeof r !== "string") throw Error("Unexpected result from " + name);
    return r;
  }
  const keyText = v => { if (typeof v !== "string" || !v.length || v.length > 512) throw Error("Expected localization key string"); return v; };
  const cnameText = v => { if (typeof v !== "string" || !v.length || v.length > 512) throw Error("Expected CName string"); return v; };
  const female = v => { if (typeof v !== "boolean") throw Error("Expected boolean variantIsFemale"); return v; };

  const values = freeze({LocKey, gamedataLocKeyWrapper: LocKey, LocalizationString, MessageResourcePath, RuntimeEntityRef,
    CurvePoint, CurveBuffer, CurveData, ScriptRef, BlobSpan, BlobView});

  function forPlugin(entry, requireActive) {
    if (!entry || !Array.isArray(entry.cleanups) || typeof requireActive !== "function") throw Error("Invalid plugin entry");
    const live = () => {
      requireActive();
      if (!client) throw Error("Game natives are client-only");
      requireStage(["onGameLoaded"]); // NativeDB globals, same gate as ExecuteGlobalFunction (docs/GAME-NATIVES.md)
    };
    const Localization = freeze({
      GetLocalizedText: key => { live(); return hostCall("GetLocalizedText", [keyText(key)]); },
      GetLocalizedTextByKey: key => { live(); return hostCall("GetLocalizedTextByKey", [cnameText(key)]); },
      GetLocalizedTextGenderDependent: (key, isFemale) => { live(); return hostCall("GetLocalizedTextGanderDepened", [keyText(key), female(isFemale)]); },
      GetLocalizedTextGenderDependentByKey: (key, isFemale) => { live(); return hostCall("GetLocalizedTextGanderDepenedByKey", [cnameText(key), female(isFemale)]); }
    });
    // Pure parts need no stage, only an active plugin when they create values.
    const gate = obj => freeze(Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === "function" ? (...a) => { requireActive(); return v(...a); } : v])));
    return freeze({capabilities, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, gate(v)])),
      FlatValues: gate(FlatValues), Localization});
  }

  return freeze({capabilities, ...values, FlatValues, forPlugin, docs: DOC});
}
