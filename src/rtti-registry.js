// Local RED4ext-shaped RTTI system (CRTTISystem facade). Pure JS: no host calls, no engine memory.
// Everything registered here is invisible to REDengine; engine type lookups return null like upstream nullptr, except the
// read-only engine enum (src/native-enums.js) and, when bundled, engine class metadata views (src/native-classes.js).
// Upstream reference: RED4ext.SDK include/RED4ext/{RTTISystem,RTTITypes,RTTI/IType,Scripting/*,Dump/Reflection}.hpp
function createRttiRegistry({hashing = null, engineEnums = null, engineClasses = null, limits} = {}) {
  const lim = {types: 2048, functions: 2048, properties: 256, depth: 8, params: 32, arrayLength: 4096, nodes: 65536};
  if (limits !== undefined) {
    if (!limits || typeof limits !== "object") throw Error("Invalid RTTI limits");
    for (const k of Object.keys(limits)) {
      if (!Object.prototype.hasOwnProperty.call(lim, k) || !Number.isSafeInteger(limits[k]) || limits[k] < 1) throw Error("Invalid RTTI limit: " + k);
      lim[k] = Math.min(lim[k], limits[k]);
    }
  }
  Object.freeze(lim);
  // rtti::ERTTIType (RTTI/ERTTIType.hpp) and IType::GetTypeName strings (RTTI/IType-inl.hpp).
  const ERTTIType = Object.freeze({Name: 0, Fundamental: 1, Class: 2, Array: 3, Simple: 4, Enum: 5, StaticArray: 6, NativeArray: 7, Pointer: 8,
    Handle: 9, WeakHandle: 10, ResourceReference: 11, ResourceAsyncReference: 12, BitField: 13, LegacySingleChannelCurve: 14, ScriptReference: 15, FixedArray: 16});
  const RT_NAMES = Object.freeze(Object.fromEntries(Object.entries(ERTTIType).map(([k, v]) => [v, v <= 15 ? "RT_" + k : "Unhandled ERTTITypeType"])));
  const CLASS_FLAGS = ["isAbstract", "isNative", "isScriptedClass", "isScriptedStruct", "hasNoDefaultObjectSerialization", "isAlwaysTransient", "isImportOnly", "isPrivate", "isProtected", "isTestOnly", "isSavable"];
  const CLASS_SHORT = {abstract: "isAbstract", native: "isNative", scripted: "isScriptedClass"};
  const PROP_FLAGS = ["notSerializable", "notSerializableInCookedMode", "isScripted", "isReturn", "isLocalVar", "isOut", "isOptional", "isOverriding", "isPrivate", "isProtected", "isPublic", "inValueHolder", "isHandle", "isPersistent", "onlySerializableInCookedMode", "isSavable"];
  const FN_FLAGS = ["isNative", "isStatic", "isFinal", "isEvent", "isExec", "isPrivate", "isProtected", "isPublic", "isConst", "isQuest", "isThreadsafe"];
  const FN_SHORT = {static: "isStatic", native: "isNative", final: "isFinal", event: "isEvent", exec: "isExec", const: "isConst"};
  const SCRIPTABLE = ["GetType", "GetNativeType", "GetClassName", "IsA", "CanBeDestructed", "AddRef", "Release", "GetRefCount"];
  const reserved = new Set([...Object.getOwnPropertyNames(Object.prototype), "prototype", "__proto__"]);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const validName = n => typeof n === "string" && /^[A-Za-z_][A-Za-z0-9_.]{0,127}$/.test(n) && !reserved.has(n);
  const memberName = n => validName(n) && !n.includes(".") && !SCRIPTABLE.includes(n);
  const isFn = f => typeof f === "function" && !["AsyncFunction", "AsyncGeneratorFunction", "GeneratorFunction"].includes(f.constructor?.name);
  const MAX_VALUE_DEPTH = 64; // node depth limit shared by check/ser/unser and enforced at class registration
  const thenable = r => r !== null && (typeof r === "object" || typeof r === "function") && typeof r.then === "function";
  const SYSTEM = Object.freeze({owner: null, system: true});

  function record(value, what) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected plain " + what);
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) throw Error("Expected plain " + what);
    const keys = Reflect.ownKeys(value);
    if (keys.some(k => typeof k !== "string" || !own(Object.getOwnPropertyDescriptor(value, k), "value"))) throw Error("Invalid " + what + " fields");
    return keys;
  }
  function flagSet(input, names, shorthand, what) {
    const out = Object.fromEntries(names.map(n => [n, false]));
    if (input === undefined || input === null) return out;
    for (const k of record(input, what)) {
      const key = own(shorthand, k) ? shorthand[k] : k;
      if (!names.includes(key) || typeof input[k] !== "boolean") throw Error("Invalid " + what + ": " + k);
      out[key] = input[k];
    }
    return out;
  }
  const trueFlags = f => Object.keys(f).filter(k => f[k]).sort();

  // ---- integers -------------------------------------------------------------------------------
  const integer = (lo, hi) => x => Number.isSafeInteger(x) && x >= lo && x <= hi;
  const decimal = (x, signed = false) => {
    if (typeof x !== "string" || x.length > 20 || !/^(0|-?[1-9][0-9]*)$/.test(x)) return false;
    const negative = x[0] === "-", digits = negative ? x.slice(1) : x;
    if (negative && !signed) return false;
    const limit = signed ? (negative ? "9223372036854775808" : "9223372036854775807") : "18446744073709551615";
    return digits.length < limit.length || (digits.length === limit.length && digits <= limit);
  };
  // Enum values: int64 storage (CEnum::valueList); size<=4 -> Number, size 8 -> decimal string.
  // signed: true/false restricts to the exact C range (engine enums); null accepts either (local enums).
  function canonInt(v, size, mode, signed = null) {
    let b;
    if (typeof v === "number" && Number.isSafeInteger(v)) b = BigInt(v);
    else if (typeof v === "string" && (decimal(v, true) || decimal(v))) b = BigInt(v);
    else if (typeof v === "bigint") b = v;
    else throw Error("Invalid integer value");
    const bits = BigInt(size * 8);
    let lo = mode === "bitfield" ? 0n : -(1n << (bits - 1n)), hi = mode === "bitfield" || size < 8 ? (1n << bits) - 1n : (1n << 63n) - 1n;
    if (mode === "enum" && signed === true) hi = (1n << (bits - 1n)) - 1n;
    if (mode === "enum" && signed === false) { lo = 0n; hi = (1n << bits) - 1n; }
    if (b < lo || b > hi) throw Error("Integer out of range for size " + size);
    return size === 8 ? String(b) : Number(b);
  }
  function canonU64(h) {
    if (typeof h === "bigint" && h >= 0n && h < (1n << 64n)) return String(h);
    if (typeof h === "number" && Number.isSafeInteger(h) && h >= 0) return String(h);
    if (typeof h === "string" && decimal(h)) return h;
    return null;
  }
  // Prefer RED4extMPHashing.CName.Hash (CName semantics: "None" -> 0), then plain FNV1a64.
  const hashFn = !hashing ? null : typeof hashing.CName?.Hash === "function" ? n => hashing.CName.Hash(n)
    : typeof hashing.FNV1a64 === "function" ? n => hashing.FNV1a64(n) : null;
  function hashOf(name) {
    if (!hashFn) throw Error("CName hashing unavailable");
    const h = canonU64(hashFn(name));
    if (h === null) throw Error("Invalid CName hash for " + name);
    return h;
  }

  // ---- state ----------------------------------------------------------------------------------
  let nextId = 0, fnIndex = 0, sealed = false;
  const nextIdFn = () => ++nextId; // RTTIRegistrator::GetNextId: monotonic, never reused.
  const types = new Map();          // name -> rec (builtins + local)
  const byAsync = new Map();        // asyncId -> rec
  const reservedIds = new Map();    // asyncId reserved via GetNextId -> owner ctx
  const compound = new Map();       // cached compound recs (capped at lim.types * 4)
  const engineCache = new Map();    // engine enum recs
  const functions = new Map();      // global functions: name -> fn rec
  const nativeToScript = new Map(), scriptToNative = new Map();
  let callbacks = [];
  const recOf = new WeakMap();      // public object -> rec
  const instances = new WeakMap();  // instance -> state
  const report = (ctx, phase, error) => { if (ctx.report) { try { ctx.report(ctx.entry, phase, error); } catch (_) {} } };

  // ---- built-in types -------------------------------------------------------------------------
  const isStr = x => typeof x === "string" && x.length <= 4096;
  const SCALARS = [
    ["Bool", 1, x => typeof x === "boolean", false], ["Int8", 1, integer(-128, 127), 0], ["Uint8", 1, integer(0, 255), 0],
    ["Int16", 1, integer(-32768, 32767), 0], ["Uint16", 1, integer(0, 65535), 0], ["Int32", 1, integer(-2147483648, 2147483647), 0],
    ["Uint32", 1, integer(0, 4294967295), 0], ["Int64", 1, x => decimal(x, true), "0"], ["Uint64", 1, x => decimal(x), "0"],
    ["Float", 1, x => typeof x === "number" && Number.isFinite(x) && Number.isFinite(Math.fround(x)), 0],
    ["Double", 1, x => typeof x === "number" && Number.isFinite(x), 0], ["String", 4, isStr, ""],
    ["CName", 0, x => decimal(x), "0"], ["TweakDBID", 4, x => decimal(x), "0"]
  ];
  for (const [name, rtti, test, def] of SCALARS) {
    const rec = {kind: "scalar", name, rtti, owner: null, test, def, asyncId: nextIdFn(), builtin: true};
    rec.pub = typePub(rec, {});
    types.set(name, rec); byAsync.set(rec.asyncId, rec);
  }
  const BUILTIN_COUNT = types.size;

  // ---- type lookup ----------------------------------------------------------------------------
  const COMPOUND = /^(array|handle|whandle|rRef|raRef|script_ref):(.+)$/, FIXED = /^(static|native):([1-9][0-9]{0,3}),(.+)$/;
  const COMPOUND_RTTI = {array: 3, static: 6, native: 7, handle: 9, whandle: 10, rRef: 11, raRef: 12, script_ref: 15};
  function lookupType(name) {
    if (typeof name !== "string" || name.length > 512) return null;
    const direct = types.get(name);
    if (direct) return direct;
    if (compound.has(name)) return compound.get(name);
    const m = COMPOUND.exec(name), f = m ? null : FIXED.exec(name);
    if (m || f) {
      const prefix = m ? m[1] : f[1], inner = lookupType(m ? m[2] : f[3]);
      if (!inner || (inner.nesting ?? 0) >= lim.depth) return null;
      if (["handle", "whandle", "rRef", "raRef"].includes(prefix) && inner.kind !== "class") return null;
      const kind = {array: "array", static: "array", native: "array", handle: "handle", whandle: "handle", rRef: "ref", raRef: "ref", script_ref: "sref"}[prefix];
      const rec = {kind, prefix, name, rtti: COMPOUND_RTTI[prefix], owner: null, inner, length: f ? Number(f[2]) : null, compound: true, nesting: (inner.nesting ?? 0) + 1};
      rec.pub = typePub(rec, compoundExtra(rec));
      if (compound.size < lim.types * 4) compound.set(name, rec); // past the cap: built per lookup, not retained
      return rec;
    }
    return engineEnum(name);
  }
  function compoundExtra(rec, ctx = SYSTEM) {
    const extra = {GetInnerType: () => pub(rec.inner, ctx)};
    if (rec.kind === "array") extra.GetMaxLength = () => rec.prefix === "array" ? -1 : rec.length; // CRTTIBaseArrayType::GetMaxLength (dyn array ret -1)
    return extra;
  }
  function engineEnum(name) {
    if (!engineEnums || typeof engineEnums.get !== "function" || !validName(name)) return null;
    if (engineCache.has(name)) return engineCache.get(name);
    let raw = null;
    try { raw = engineEnums.get(name); } catch (_) { raw = null; }
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.members)) return null;
    // RED4extMPNativeEnums.get(): {type: "int8_t".."uint64_t", size: 1|2|4|8, signed: boolean} (src/native-enums.js).
    const C_TYPES = {int8_t: [1, true], uint8_t: [1, false], int16_t: [2, true], uint16_t: [2, false], int32_t: [4, true], uint32_t: [4, false], int64_t: [8, true], uint64_t: [8, false]};
    const ct = typeof raw.type === "string" && own(C_TYPES, raw.type) ? C_TYPES[raw.type] : null;
    const size = [1, 2, 4, 8].includes(raw.size) ? raw.size : ct ? ct[0] : null;
    if (size === null || (ct && ct[0] !== size)) return null; // unknown width: never guess
    const signed = typeof raw.signed === "boolean" ? raw.signed : ct ? ct[1] : null;
    if (ct && signed !== ct[1]) return null;
    let rec;
    try {
      rec = enumRec({name, size, signed, members: raw.members.map(m => ({name: String(m?.name), value: m?.value}))}, null, true);
    } catch (_) { return null; }
    engineCache.set(name, rec);
    return rec;
  }
  // Engine class/bitfield metadata (RED4extMPNativeClasses.TypeOf, opt-in at build). Read-only frozen views with
  // IsEngine: true; Construct/GetValue and friends throw there. Only exact engine names; never part of compound types.
  function engineClass(name, rtti) {
    if (!engineClasses || typeof engineClasses.TypeOf !== "function" || !validName(name)) return null;
    let v = null;
    try { v = engineClasses.TypeOf(name); } catch (_) { v = null; }
    if (!v || typeof v.GetType !== "function" || typeof v.GetName !== "function" || v.GetName() !== name) return null;
    return rtti === undefined || v.GetType() === rtti ? v : null;
  }
  function engineClassByAlias(alias, rtti) {
    if (!engineClasses || typeof engineClasses.get !== "function" || !validName(alias)) return null;
    let e = null;
    try { e = engineClasses.get(alias); } catch (_) { e = null; }
    return e && e.alias === alias && typeof e.name === "string" ? engineClass(e.name, rtti) : null;
  }
  function permitted(ctx, rec) {
    const dep = rec;
    if (!dep.owner || ctx === SYSTEM || dep.owner === ctx.owner) return rec;
    if (!ctx.deps.includes(dep.owner)) throw Error("Undeclared type dependency: " + dep.owner);
    return rec;
  }
  const namedRoots = rec => rec.compound ? namedRoots(rec.inner) : [rec];
  function resolveRef(ctx, ref) {
    const rec = typeof ref === "string" ? lookupType(ref) : (ref && typeof ref === "object" ? recOf.get(ref) : null);
    if (!rec || rec.dead) throw Error("Unknown type: " + (typeof ref === "string" ? ref : "<object>"));
    namedRoots(rec).forEach(r => permitted(ctx, r));
    return rec;
  }
  // Caller-side gate for anything that creates, destroys or runs code of a type: the calling plugin must own the
  // type (every named root of a compound) or have declared a dependency on its owner. Looking at a type stays free.
  function usable(ctx, rec) {
    if (ctx === SYSTEM) return rec;
    ctx.requireActive();
    namedRoots(rec).forEach(r => permitted(ctx, r));
    return rec;
  }
  function callable(ctx, f) {
    if (ctx === SYSTEM || !f.owner || f.owner === ctx.owner) return f;
    if (!ctx.deps.includes(f.owner)) throw Error("Undeclared function dependency: " + f.owner);
    return f;
  }
  // Compound types get a per-plugin view so Construct/FromString/Unserialize/GetInnerType carry the caller.
  function compoundView(rec, ctx) {
    rec.views ??= new WeakMap();
    if (!rec.views.has(ctx)) rec.views.set(ctx, typePub(rec, compoundExtra(rec, ctx), ctx));
    return rec.views.get(ctx);
  }
  const pub = (rec, ctx) => rec.kind === "class" ? classView(rec, ctx) : rec.compound && ctx !== SYSTEM ? compoundView(rec, ctx) : rec.pub;

  // ---- value semantics ------------------------------------------------------------------------
  const fail = rec => { throw Error("Invalid value for " + rec.name); };
  const budget = () => ({nodes: 0, depth: 0, seen: new Set()});
  function isA(cls, base) { for (let c = cls; c; c = c.parent) if (c === base) return true; return false; }
  function liveInstance(v) { const s = instances.get(v); return s && !s.destructed ? s : null; }
  function check(rec, v, b = budget(), depth = 0) {
    if (++b.nodes > lim.nodes || depth > MAX_VALUE_DEPTH) throw Error("Typed value exceeds limits");
    switch (rec.kind) {
      case "scalar": if (!rec.test(v)) fail(rec); return;
      case "enum": try { if (canonInt(v, rec.size, "enum", rec.signed) !== v) fail(rec); } catch (_) { fail(rec); } return;
      case "bitfield": try { if (canonInt(v, rec.size, "bitfield") !== v) fail(rec); } catch (_) { fail(rec); } return;
      case "class": { const s = liveInstance(v); if (!s || !isA(s.cls, rec)) fail(rec); return; }
      case "handle": { if (v === null) return; const s = liveInstance(v); if (!s || !isA(s.cls, rec.inner)) fail(rec); return; }
      case "ref": if (!decimal(v)) fail(rec); return;
      case "sref": if (v !== null) check(rec.inner, v, b, depth + 1); return;
      case "array": {
        if (!Array.isArray(v) || v.length > lim.arrayLength || Reflect.ownKeys(v).length !== v.length + 1) fail(rec);
        if (rec.prefix === "static" && v.length > rec.length) fail(rec);
        if (rec.prefix === "native" && v.length !== rec.length) fail(rec);
        for (let i = 0; i < v.length; i++) { const d = Object.getOwnPropertyDescriptor(v, String(i)); if (!d || !own(d, "value")) fail(rec); check(rec.inner, d.value, b, depth + 1); }
        return;
      }
    }
    fail(rec);
  }
  function expect(rec, v) { try { check(rec, v); } catch (e) { if (/^Invalid value for /.test(e.message)) fail(rec); throw e; } }
  function valid(rec, v) { try { check(rec, v); return true; } catch (_) { return false; } }
  // ctx: the plugin on whose behalf instances are created (their GetType()/GetNativeType() views carry it).
  function construct(rec, ctx = SYSTEM) {
    switch (rec.kind) {
      case "scalar": return rec.def;
      case "enum": case "bitfield": return rec.size === 8 ? "0" : 0;
      case "class": return createInstance(rec, ctx, undefined);
      case "handle": case "sref": return null;
      case "ref": return "0";
      case "array": return Object.freeze(rec.prefix === "native" ? Array.from({length: rec.length}, () => construct(rec.inner, ctx)) : []);
    }
    throw Error("Cannot construct " + rec.name);
  }
  function copy(rec, v) {
    switch (rec.kind) {
      case "class": { const s = instances.get(v); const out = createInstance(s.cls, s.ctx, undefined); copyProps(s.cls, out, v); return out; }
      case "sref": return v === null ? null : copy(rec.inner, v);
      case "array": return Object.freeze(v.map(x => copy(rec.inner, x)));
      default: return v; // scalars, enums, bitfields, refs; handles keep identity
    }
  }
  function copyProps(cls, target, source) {
    const t = instances.get(target), s = instances.get(source);
    for (const p of allProps(cls)) if (s.values.has(p.name)) t.values.set(p.name, copy(p.type, s.values.get(p.name)));
  }
  function equal(rec, a, b) {
    switch (rec.kind) {
      case "class": {
        const sa = instances.get(a), sb = instances.get(b);
        if (sa.cls !== sb.cls) return false;
        return allProps(sa.cls).every(p => equal(p.type, sa.values.get(p.name), sb.values.get(p.name)));
      }
      case "sref": return a === null || b === null ? a === b : equal(rec.inner, a, b);
      case "array": return a.length === b.length && a.every((x, i) => equal(rec.inner, x, b[i]));
      default: return a === b; // handles compare identity (pointer equality)
    }
  }
  function assign(rec, target, source) {
    expect(rec, source);
    if (rec.kind !== "class") return copy(rec, source);
    check(rec, target);
    copyProps(rec, target, source);
    return target;
  }
  function ser(rec, v, b, depth = 0) {
    if (++b.nodes > lim.nodes || depth > MAX_VALUE_DEPTH) throw Error("Typed value exceeds limits");
    switch (rec.kind) {
      case "class": case "handle": {
        if (v === null) return null;
        if (b.seen.has(v)) throw Error("Cyclic reference cannot be serialized");
        b.seen.add(v);
        const s = instances.get(v), out = {$type: s.cls.name};
        for (const p of allProps(s.cls)) out[p.name] = ser(p.type, s.values.get(p.name), b, depth + 1);
        b.seen.delete(v);
        return out;
      }
      case "sref": return v === null ? null : ser(rec.inner, v, b, depth + 1);
      case "array": return v.map(x => ser(rec.inner, x, b, depth + 1));
      default: return v;
    }
  }
  function unser(rec, j, b, depth = 0, ctx = SYSTEM) {
    if (++b.nodes > lim.nodes || depth > MAX_VALUE_DEPTH) throw Error("Typed value exceeds limits");
    switch (rec.kind) {
      case "handle": if (j === null) return null; return unser(rec.inner, j, b, depth + 1, ctx);
      case "class": {
        const keys = record(j, "serialized instance");
        let cls = rec;
        if (own(j, "$type")) {
          const t = types.get(j.$type);
          if (!t || t.kind !== "class" || !isA(t, rec)) throw Error("Invalid serialized type for " + rec.name);
          // A subclass picked by the data is chosen by the caller: it needs the caller's dependency on its owner.
          if (t !== rec) permitted(ctx, t);
          cls = t;
        }
        const inst = createInstance(cls, ctx, undefined), s = instances.get(inst);
        for (const k of keys) {
          if (k === "$type") continue;
          const p = findProp(cls, k);
          if (!p) throw Error("Unknown property " + k + " for " + cls.name);
          const value = unser(p.type, j[k], b, depth + 1, ctx);
          check(p.type, value);
          s.values.set(p.name, value);
        }
        return inst;
      }
      case "sref": return j === null ? null : unser(rec.inner, j, b, depth + 1, ctx);
      case "array": {
        if (!Array.isArray(j)) fail(rec);
        const out = Object.freeze(j.map(x => unser(rec.inner, x, b, depth + 1, ctx)));
        check(rec, out);
        return out;
      }
      default: check(rec, j); return j;
    }
  }
  function toStr(rec, v) {
    check(rec, v);
    switch (rec.kind) {
      case "scalar": return typeof v === "string" ? v : String(v);
      case "enum": { const n = enumName(rec, v); if (n === null) throw Error("No enumerator with value " + v + " in " + rec.name); return n; }
      case "bitfield": {
        const bv = BigInt(v);
        // Unnamed set bits have no textual form: refuse instead of silently dropping them (like enum ToString).
        if (bv & ~BigInt(rec.validBits)) throw Error("Unnamed bits set in value " + v + " for " + rec.name);
        return rec.bitNames.map((n, i) => n !== null && (bv >> BigInt(i)) & 1n ? n : null).filter(n => n !== null).join("|"); }
      default: return JSON.stringify(ser(rec, v, budget()));
    }
  }
  function fromStr(rec, text, ctx = SYSTEM) {
    if (typeof text !== "string" || text.length > 65536) throw Error("Cannot parse " + rec.name);
    const bad = () => { throw Error("Cannot parse " + rec.name + ": " + text.slice(0, 64)); };
    switch (rec.kind) {
      case "scalar": {
        let v = text;
        if (rec.name === "Bool") { if (text !== "true" && text !== "false") bad(); v = text === "true"; }
        else if (rec.def === 0) {
          const re = rec.name === "Float" || rec.name === "Double" ? /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/ : /^-?(0|[1-9][0-9]*)$/;
          if (!re.test(text)) bad();
          v = Number(text);
        }
        if (!rec.test(v)) bad();
        return v;
      }
      case "enum": { const v = enumValue(rec, text); if (v === null) bad(); return v; }
      case "bitfield": {
        let bv = 0n;
        if (text !== "") for (const n of text.split("|")) { const i = rec.bitNames.indexOf(n); if (n === "" || i < 0) bad(); bv |= 1n << BigInt(i); }
        return canonInt(bv, rec.size, "bitfield");
      }
      default: { let j; try { j = JSON.parse(text); } catch (_) { bad(); } return unser(rec, j, budget(), 0, ctx); }
    }
  }

  // ---- public IType ---------------------------------------------------------------------------
  function common(rec, ctx = SYSTEM) {
    return {
      GetName: () => rec.name, GetType: () => rec.rtti, GetTypeName: () => RT_NAMES[rec.rtti],
      // IType::GetComputedName (RTTI/IType-inl.hpp) = "script_ref:" + name; CClass/CEnum/CBitfield cache the same value.
      GetComputedName: () => "script_ref:" + rec.name,
      GetSize: () => null, GetAlignment: () => null, // no binary layout in a JS registry
      IsValid: v => valid(rec, v), Construct: () => construct(usable(ctx, rec), ctx),
      // IType::Destruct on an instance of this type only (an Int32 type cannot destroy a class instance).
      Destruct: v => {
        if (rec.kind !== "class") return false;
        const s = liveInstance(v);
        if (!s || !isA(s.cls, rec)) return false;
        usable(ctx, rec);
        destructInstance(v, s);
        return true;
      },
      IsEqual: (a, b) => valid(rec, a) && valid(rec, b) && equal(rec, a, b),
      Assign: (target, source) => assign(rec, target, source), Move: (target, source) => assign(rec, target, source),
      ToString: v => toStr(rec, v), FromString: text => fromStr(usable(ctx, rec), text, ctx),
      Serialize: v => { check(rec, v); return ser(rec, v, budget()); },
      Unserialize: json => { const v = unser(usable(ctx, rec), json, budget(), 0, ctx); check(rec, v); return v; }
    };
  }
  function typePub(rec, extra, ctx = SYSTEM) {
    const p = Object.freeze({...common(rec, ctx), name: rec.name, ...extra});
    recOf.set(p, rec);
    return p;
  }

  // ---- enums / bitfields ----------------------------------------------------------------------
  function enumName(rec, v) { const m = rec.members.find(x => x.value === v); return m ? m.name : null; }
  function enumValue(rec, n) { const m = rec.members.find(x => x.name === n) || rec.aliases.find(x => x.name === n); return m ? m.value : null; }
  const enumMemberName = (n, engine) => typeof n === "string" && (engine ? n.length > 0 && n.length <= 256 : /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(n) && !reserved.has(n));
  function enumRec(desc, ctx, engine = false) {
    if (![1, 2, 4, 8].includes(desc.size)) throw Error("Invalid enum size");
    const list = (arr, what) => {
      if (arr === undefined && what === "aliases") return [];
      if (!Array.isArray(arr) || arr.length > 4096) throw Error("Invalid enum " + what);
      return arr.map(m => {
        if (!m || typeof m !== "object" || !enumMemberName(m.name, engine)) throw Error("Invalid enum member name");
        return Object.freeze({name: m.name, value: canonInt(m.value, desc.size, "enum", desc.signed ?? null)});
      });
    };
    const members = list(desc.members, "members"), aliases = list(desc.aliases, "aliases");
    const names = [...members, ...aliases].map(m => m.name);
    if (new Set(names).size !== names.length) throw Error("Duplicate enum member name");
    const rec = {kind: "enum", name: desc.name, rtti: ERTTIType.Enum, owner: engine ? null : ctx.owner, size: desc.size, members, aliases,
      signed: engine ? desc.signed ?? null : null, flags: Object.freeze({isScripted: !!desc.flags?.isScripted}), engine, asyncId: engine ? null : 0};
    rec.pub = typePub(rec, {
      actualSize: rec.size, signed: rec.signed, flags: rec.flags, IsEngine: engine, owner: rec.owner,
      hashList: Object.freeze(members.map(m => m.name)), valueList: Object.freeze(members.map(m => m.value)),
      aliasList: Object.freeze(aliases.map(m => m.name)), aliasValueList: Object.freeze(aliases.map(m => m.value)),
      GetValueName: v => { try { return enumName(rec, canonInt(v, rec.size, "enum", rec.signed)); } catch (_) { return null; } },
      GetValueByName: n => typeof n === "string" ? enumValue(rec, n) : null
    });
    return rec;
  }
  function bitfieldRec(desc, ctx) {
    if (![1, 2, 4, 8].includes(desc.size)) throw Error("Invalid bitfield size");
    if (!Array.isArray(desc.bits) || desc.bits.length > desc.size * 8) throw Error("Invalid bitfield bits");
    const bitNames = Array.from({length: 64}, (_, i) => i < desc.bits.length ? desc.bits[i] : null);
    let valid = 0n;
    bitNames.forEach((n, i) => {
      if (n === null || n === undefined) { bitNames[i] = null; return; }
      if (!enumMemberName(n, false)) throw Error("Invalid bit name");
      valid |= 1n << BigInt(i);
    });
    const named = bitNames.filter(n => n !== null);
    if (new Set(named).size !== named.length) throw Error("Duplicate bit name");
    Object.freeze(bitNames);
    const rec = {kind: "bitfield", name: desc.name, rtti: ERTTIType.BitField, owner: ctx.owner, size: desc.size, bitNames,
      flags: Object.freeze({isScripted: !!desc.flags?.isScripted}), validBits: canonInt(valid, desc.size, "bitfield")};
    rec.pub = typePub(rec, {
      actualSize: rec.size, flags: rec.flags, owner: rec.owner, bitNames, validBits: rec.validBits,
      GetBitName: i => Number.isInteger(i) && i >= 0 && i < 64 ? bitNames[i] : null,
      GetBitByName: n => { const i = typeof n === "string" ? bitNames.indexOf(n) : -1; return i < 0 ? null : i; }
    });
    return rec;
  }

  // ---- classes, properties, instances ---------------------------------------------------------
  function allProps(cls) { const chain = []; for (let c = cls; c; c = c.parent) chain.unshift(c); return chain.flatMap(c => c.props); }
  function findProp(cls, name) { for (let c = cls; c; c = c.parent) { const p = c.props.find(x => x.name === name); if (p) return p; } return null; }
  function propRec(desc, parent, ctx) {
    if (!desc || typeof desc !== "object") throw Error("Invalid property descriptor");
    let name = desc.name;
    // CProperty ctor strips a leading "m_" member prefix (Scripting/CProperty-inl.hpp).
    if (typeof name === "string" && name.startsWith("m_")) name = name.slice(2);
    if (!memberName(name)) throw Error("Invalid property name: " + desc.name);
    if (desc.group !== undefined && desc.group !== null && !validName(desc.group)) throw Error("Invalid property group");
    const p = {name, type: resolveRef(ctx, desc.type), group: desc.group ?? null, parent,
      flags: Object.freeze(flagSet(desc.flags, PROP_FLAGS, {scripted: "isScripted", out: "isOut", optional: "isOptional"}, "property flag"))};
    p.pub = propPub(p, SYSTEM);
    return p;
  }
  // Plugin-scoped views re-check the *calling* plugin on every method call (unloaded plugins lose access).
  function guard(ctx, obj) {
    if (ctx === SYSTEM) return obj;
    const out = {};
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {
      if (own(d, "value") && typeof d.value === "function") { const fn = d.value; d.value = (...args) => { ctx.requireActive(); return fn(...args); }; }
      Object.defineProperty(out, k, d);
    }
    return out;
  }
  function propView(p, ctx) {
    if (ctx === SYSTEM) return p.pub;
    p.views ??= new WeakMap();
    if (!p.views.has(ctx)) p.views.set(ctx, propPub(p, ctx));
    return p.views.get(ctx);
  }
  function propPub(p, ctx) {
    const target = inst => {
      if (!p.parent) throw Error("Property has no parent class");
      const s = liveInstance(inst);
      if (!s || !isA(s.cls, p.parent)) throw Error("Instance is not a " + p.parent.name);
      return s;
    };
    return Object.freeze(guard(ctx, {
      name: p.name, type: pub(p.type, ctx), group: p.group, flags: p.flags, valueOffset: null,
      get parent() { return p.parent ? classView(p.parent, ctx) : null; },
      GetValue: inst => target(inst).values.get(p.name),
      SetValue: (inst, v) => { const s = target(inst); expect(p.type, v); s.values.set(p.name, copy(p.type, v)); return true; },
      IsEqual: (inst, v) => valid(p.type, v) && equal(p.type, target(inst).values.get(p.name), v),
      GetValuePtr: () => { throw Error("Raw property pointers unavailable"); }
    }));
  }
  function scriptableProto(cls) {
    if (cls.proto) return cls.proto;
    const state = self => { const s = instances.get(self); if (!s) throw Error("Not an RTTI instance"); return s; };
    cls.proto = Object.freeze({
      GetType() { return state(this).view; },
      GetNativeType() { const s = state(this); for (let c = s.cls; c; c = c.parent) if (c.flags.isNative) return classView(c, s.ctx); return null; },
      GetClassName() { return state(this).cls.name; },
      IsA(x) { const r = typeof x === "string" ? types.get(x) : recOf.get(x); return !!r && isA(state(this).cls, r); },
      CanBeDestructed() { return true; },
      AddRef() { return ++state(this).refs; },
      Release() { const s = state(this); if (s.refs <= 0) throw Error("Reference count underflow"); return --s.refs; },
      GetRefCount() { return state(this).refs; }
    });
    return cls.proto;
  }
  function createInstance(cls, ctx, initial) {
    if (cls.dead) throw Error("Type unregistered: " + cls.name);
    if (cls.flags.isAbstract) throw Error("Cannot instantiate abstract class: " + cls.name);
    const view = classView(cls, ctx);
    const inst = Object.create(scriptableProto(cls)), values = new Map(), s = {cls, view, ctx, values, refs: 0, destructed: false};
    instances.set(inst, s);
    for (const p of allProps(cls)) {
      values.set(p.name, construct(p.type, ctx));
      Object.defineProperty(inst, p.name, {enumerable: true, configurable: false,
        get() { if (s.destructed) throw Error("Instance destructed"); return values.get(p.name); },
        set(v) { if (s.destructed) throw Error("Instance destructed"); expect(p.type, v); values.set(p.name, copy(p.type, v)); }});
    }
    Object.seal(inst);
    if (initial !== undefined) {
      for (const k of record(initial, "initial values")) {
        const p = findProp(cls, k);
        if (!p) throw Error("Unknown property " + k + " for " + cls.name);
        expect(p.type, initial[k]);
        values.set(p.name, copy(p.type, initial[k]));
      }
    }
    notify(s, inst, "create");
    return inst;
  }
  function destructInstance(inst, s) {
    s.destructed = true;
    notify(s, inst, "destroy");
    s.values.clear();
  }
  function notify(s, inst, event) {
    for (let c = s.cls; c; c = c.parent) for (const l of [...c.listeners]) {
      try { const r = l.fn(inst, event); if (thenable(r)) { Promise.resolve(r).catch(() => {}); throw Error("Async listener not supported"); } }
      catch (e) { report(l.ctx, "RTTIListener", e); }
    }
  }
  function byValueReaches(rec, target) {
    if (rec === target) return true;
    if (rec.kind === "array" && rec.prefix === "native") return byValueReaches(rec.inner, target);
    if (rec.kind === "class") return allProps(rec).some(p => byValueReaches(p.type, target));
    return false;
  }
  // Deepest value node below rec when stored by value (handles stop: their targets are separate objects).
  function valueDepth(t) {
    if (t.kind === "array" || t.kind === "sref") return 1 + valueDepth(t.inner);
    if (t.kind !== "class") return 0;
    if (t.valueDepth !== undefined) return t.valueDepth;
    // Memoized: props are fixed once registered (ClearScriptedData only removes, so a stale value is conservative).
    return t.valueDepth = allProps(t).reduce((m, p) => Math.max(m, 1 + valueDepth(p.type)), 0);
  }
  function classView(rec, ctx) {
    rec.views ??= new WeakMap();
    if (rec.views.has(ctx)) return rec.views.get(ctx);
    const plugin = () => {
      if (ctx === SYSTEM) throw Error("Plugin RTTI facade required");
      ctx.requireActive();
      if (rec.dead) throw Error("Type unregistered: " + rec.name);
    };
    const ownerOnly = () => { plugin(); if (rec.owner !== ctx.owner) throw Error("Type owned by " + rec.owner); };
    const instanceOf = inst => { const s = liveInstance(inst); if (!s || !isA(s.cls, rec)) throw Error("Instance is not a " + rec.name); return s; };
    // Creating, initializing or destroying instances runs the owner's listeners and needs a declared dependency.
    const use = () => usable(ctx, rec);
    const view = Object.freeze(guard(ctx, {
      ...common(rec, ctx), name: rec.name, flags: rec.flags, owner: rec.owner, IsEngine: false,
      parent: rec.parent ? classView(rec.parent, ctx) : null,
      GetParent: () => rec.parent ? classView(rec.parent, ctx) : null,
      IsA: x => { const r = typeof x === "string" ? types.get(x) : recOf.get(x); return !!r && isA(rec, r); },
      GetProperty: n => { const p = findProp(rec, n); return p ? propView(p, ctx) : null; },
      GetProperties: () => allProps(rec).map(p => propView(p, ctx)),
      // CClass::GetFunction: static functions first, then member functions, then parents (RTTITypes-inl.hpp).
      GetFunction: n => { for (let c = rec; c; c = c.parent) { const f = c.staticFuncs.find(x => x.shortName === n) || c.funcs.find(x => x.shortName === n); if (f) return fnView(f, ctx); } return null; },
      GetFunctions: () => rec.funcs.map(f => fnView(f, ctx)),
      GetStaticFunctions: () => rec.staticFuncs.map(f => fnView(f, ctx)),
      RegisterFunction: desc => { plugin(); permitted(ctx, rec); return fnView(addFunction(desc, ctx, rec), ctx); },
      ClearScriptedData: () => {
        ownerOnly();
        rec.props = rec.props.filter(p => !p.flags.isScripted);
        for (const list of [rec.funcs, rec.staticFuncs]) for (const f of list.filter(x => !x.flags.isNative)) removeFunction(f);
        return true;
      },
      AddListener: fn => {
        plugin(); permitted(ctx, rec);
        if (!isFn(fn)) throw Error("Invalid listener");
        const l = {fn, ctx};
        rec.listeners.add(l);
        const off = () => rec.listeners.delete(l);
        ctx.listeners.add(off);
        return off;
      },
      CreateInstance: (initial = undefined) => { use(); return createInstance(rec, ctx, initial); },
      ConstructCls: (initial = undefined) => { use(); return createInstance(rec, ctx, initial); },
      DestructCls: inst => { use(); const s = instanceOf(inst); destructInstance(inst, s); return true; },
      InitializeProperties: inst => { use(); const s = instanceOf(inst); for (const p of allProps(s.cls)) s.values.set(p.name, construct(p.type, ctx)); return inst; }
    }));
    recOf.set(view, rec);
    rec.views.set(ctx, view);
    return view;
  }

  // ---- functions ------------------------------------------------------------------------------
  function functionCount() { let n = functions.size; for (const r of types.values()) if (r.kind === "class") n += r.funcs.length + r.staticFuncs.length; return n; }
  function makeParam(ctx, p) {
    const desc = typeof p === "string" ? null : p;
    if (!desc) throw Error("Invalid parameter descriptor");
    return propRec({name: desc.name, type: desc.type, flags: {isOut: !!desc.out, isOptional: !!desc.optional}}, null, ctx);
  }
  function addFunction(desc, ctx, parent) {
    if (!desc || typeof desc !== "object") throw Error("Invalid function descriptor");
    const name = desc.name;
    if (!(parent ? memberName(name) : validName(name))) throw Error("Invalid function name: " + name);
    if (desc.fullName !== undefined && !validName(desc.fullName)) throw Error("Invalid function full name");
    if (!isFn(desc.impl)) throw Error("Function impl must be a synchronous function");
    const params = desc.params ?? [];
    if (!Array.isArray(params) || params.length > lim.params) throw Error("Invalid function parameters");
    if (functionCount() >= lim.functions) throw Error("Function registry limit reached");
    const flags = flagSet(desc.flags, FN_FLAGS, FN_SHORT, "function flag");
    if (!desc.flags || !own(desc.flags, "isNative") && !own(desc.flags, "native")) flags.isNative = true;
    if (!parent) flags.isStatic = true;
    const f = {name: desc.fullName ?? name, shortName: name, owner: ctx.owner, ctx, parent, flags: Object.freeze(flags), impl: desc.impl,
      params: params.map(p => makeParam(ctx, p)), ret: null, regIndex: ++fnIndex, hash: null};
    if (new Set(f.params.map(p => p.name)).size !== f.params.length) throw Error("Duplicate parameter name");
    if (desc.returnType !== undefined && desc.returnType !== null) f.ret = propRec({name: "__return", type: desc.returnType, flags: {isReturn: true}}, null, ctx);
    if (parent) {
      const list = flags.isStatic ? parent.staticFuncs : parent.funcs;
      if (parent.funcs.some(x => x.shortName === name) || parent.staticFuncs.some(x => x.shortName === name)) throw Error("Duplicate class function: " + parent.name + "." + name);
      list.push(f);
    } else {
      if (functions.has(f.name)) throw Error("Function already registered by " + functions.get(f.name).owner + ": " + f.name);
      functions.set(f.name, f);
    }
    return f;
  }
  function removeFunction(f) {
    f.dead = true;
    if (!f.parent) { if (functions.get(f.name) === f) functions.delete(f.name); return; }
    for (const k of ["funcs", "staticFuncs"]) { const i = f.parent[k].indexOf(f); if (i >= 0) f.parent[k].splice(i, 1); }
  }
  function execute(f, self, args) {
    if (f.dead) throw Error("Function unregistered: " + f.name);
    f.ctx.requireActive();
    if (args.length > f.params.length) throw Error("Invalid argument count");
    let required = 0;
    f.params.forEach((p, i) => { if (!p.flags.isOptional) required = i + 1; });
    if (args.length < required) throw Error("Invalid argument count");
    const values = f.params.map((p, i) => {
      if (i >= args.length || (args[i] === undefined && p.flags.isOptional)) return construct(p.type, f.ctx);
      try { check(p.type, args[i]); } catch (_) { throw Error("Invalid argument " + p.name + " for " + f.name + ": expected " + p.type.name); }
      return copy(p.type, args[i]);
    });
    const result = self === undefined ? f.impl(...values) : f.impl(self, ...values);
    if (thenable(result)) { Promise.resolve(result).catch(() => {}); throw Error("Async function not supported"); }
    const outs = f.params.filter(p => p.flags.isOut);
    const checkRet = (type, v, what) => {
      if (!type) { if (v !== undefined) throw Error("Unexpected return value from " + f.name); return undefined; }
      try { check(type, v); } catch (_) { throw Error("Invalid " + what + " from " + f.name + ": expected " + type.name); }
      return v;
    };
    if (!outs.length) return checkRet(f.ret?.type, result, "return value");
    // Out parameters follow the documented override convention: [result, out1, ...]
    // https://docs.cyber.mp/guides/client/overrides/
    if (!Array.isArray(result) || result.length !== outs.length + 1) throw Error("Function with out parameters must return [result, ...outs]");
    return Object.freeze([checkRet(f.ret?.type, result[0], "return value"), ...outs.map((p, i) => checkRet(p.type, result[i + 1], "out parameter " + p.name))]);
  }
  function fnView(f, ctx) {
    f.views ??= new WeakMap();
    if (f.views.has(ctx)) return f.views.get(ctx);
    const ownerOnly = () => {
      if (ctx === SYSTEM) throw Error("Plugin RTTI facade required");
      ctx.requireActive();
      if (f.owner !== ctx.owner) throw Error("Function owned by " + f.owner);
      if (f.dead) throw Error("Function unregistered: " + f.name);
    };
    // guard(): Execute and every other method also require the *calling* plugin to be active,
    // in addition to the owner check inside execute().
    const view = Object.freeze(guard(ctx, {
      fullName: f.name, shortName: f.shortName, flags: f.flags, owner: f.owner,
      get params() { return f.params.map(p => propView(p, ctx)); },
      get returnType() { return f.ret ? propView(f.ret, ctx) : null; },
      GetName: () => f.name, GetShortName: () => f.shortName, GetRegIndex: () => f.regIndex,
      GetParent: () => f.parent ? classView(f.parent, ctx) : null,
      // CBaseFunction::AddParam / SetReturnType return false when the type is unknown (Scripting/Functions-inl.hpp).
      AddParam: (type, name, isOut = false, isOptional = false) => {
        ownerOnly();
        if (f.params.length >= lim.params) throw Error("Parameter limit reached");
        let p;
        try { p = makeParam(ctx, {name, type, out: !!isOut, optional: !!isOptional}); } catch (e) { if (/^Unknown type/.test(e.message)) return false; throw e; }
        if (f.params.some(x => x.name === p.name)) throw Error("Duplicate parameter name");
        f.params.push(p);
        return true;
      },
      SetReturnType: type => {
        ownerOnly();
        let r;
        try { r = propRec({name: "__return", type, flags: {isReturn: true}}, null, ctx); } catch (e) { if (/^Unknown type/.test(e.message)) return false; throw e; }
        f.ret = r;
        return true;
      },
      // Running another plugin's code needs a declared dependency on it (same rule as services.call).
      Execute: (...args) => {
        callable(ctx, f);
        if (!f.parent || f.flags.isStatic) return execute(f, undefined, args);
        const [self, ...rest] = args, s = liveInstance(self);
        if (!s || !isA(s.cls, f.parent)) throw Error("Invalid context instance for " + f.parent.name + "." + f.shortName);
        return execute(f, self, rest);
      }
    }));
    f.views.set(ctx, view);
    return view;
  }

  // ---- registration ---------------------------------------------------------------------------
  const localTypes = () => [...types.values()].filter(r => !r.builtin);
  function registerType(ctx, desc, asyncId) {
    const keys = record(desc, "type descriptor");
    if (!["class", "enum", "bitfield"].includes(desc.kind)) throw Error("Invalid type kind");
    if (!validName(desc.name) || COMPOUND.test(desc.name)) throw Error("Invalid type name: " + desc.name);
    const allowed = {class: ["kind", "name", "parent", "flags", "properties", "functions"], enum: ["kind", "name", "size", "members", "aliases", "flags"], bitfield: ["kind", "name", "size", "bits", "flags"]}[desc.kind];
    const extra = keys.find(k => !allowed.includes(k));
    if (extra) throw Error("Unknown descriptor field: " + extra);
    const existing = types.get(desc.name);
    if (existing) throw Error(existing.builtin ? "Built-in type: " + desc.name : "Type already registered by " + existing.owner + ": " + desc.name);
    if (engineEnum(desc.name) || engineClass(desc.name)) throw Error("Engine type name: " + desc.name);
    if (localTypes().length >= lim.types) throw Error("Type registry limit reached");
    // Only an id this same plugin reserved through GetNextId (and has not used yet) is accepted.
    if (asyncId !== undefined && (!Number.isSafeInteger(asyncId) || reservedIds.get(asyncId) !== ctx || byAsync.has(asyncId))) throw Error("Invalid async id");
    const norm = desc.kind !== "class" && desc.flags ? {...desc, flags: flagSet(desc.flags, ["isScripted"], {scripted: "isScripted"}, "type flag")} : desc;
    let rec;
    if (desc.kind === "enum") rec = enumRec(norm, ctx);
    else if (desc.kind === "bitfield") rec = bitfieldRec(norm, ctx);
    else rec = classRec(desc, ctx);
    types.set(rec.name, rec);
    rec.asyncId = asyncId ?? nextIdFn();
    reservedIds.delete(rec.asyncId);
    byAsync.set(rec.asyncId, rec);
    rec.order = rec.asyncId;
    compound.clear();
    return pub(rec, ctx);
  }
  function classRec(desc, ctx) {
    const flags = flagSet(desc.flags, CLASS_FLAGS, CLASS_SHORT, "class flag");
    const parent = desc.parent === undefined || desc.parent === null ? null : resolveRef(ctx, desc.parent);
    if (parent && parent.kind !== "class") throw Error("Parent must be a class");
    const props = desc.properties ?? [], fns = desc.functions ?? [];
    if (!Array.isArray(props) || props.length > lim.properties) throw Error("Invalid class properties");
    if (!Array.isArray(fns)) throw Error("Invalid class functions");
    const rec = {kind: "class", name: desc.name, rtti: ERTTIType.Class, owner: ctx.owner, ctx, parent, flags: Object.freeze(flags), props: [], funcs: [], staticFuncs: [], listeners: new Set()};
    // Provisional insertion lets properties refer to the class itself through handles.
    types.set(rec.name, rec);
    try {
      for (const d of props) {
        const p = propRec(d, rec, ctx);
        if (findProp(rec, p.name)) throw Error("Duplicate property: " + p.name);
        if (p.type.kind === "class" && p.type.flags.isAbstract) throw Error("Abstract class cannot be stored by value: " + p.type.name);
        if (byValueReaches(p.type, rec)) throw Error("Recursive by-value property: " + p.name);
        rec.props.push(p);
      }
      // By-value nesting must fit the value depth limit used by check/Serialize/Unserialize.
      if (valueDepth(rec) > MAX_VALUE_DEPTH) throw Error("By-value nesting deeper than " + MAX_VALUE_DEPTH + ": " + rec.name);
      for (const d of fns) addFunction(d, ctx, rec);
    } catch (e) {
      types.delete(rec.name);
      rec.dead = true;
      compound.clear();
      throw e;
    }
    return rec;
  }
  const typeMentions = (t, target) => t === target || (!!t.compound && typeMentions(t.inner, target));
  function usersOf(target) {
    const users = new Set();
    const fnUses = f => [...f.params, ...(f.ret ? [f.ret] : [])].some(p => typeMentions(p.type, target));
    for (const r of types.values()) {
      if (r === target || r.kind !== "class") continue;
      if (r.parent === target || r.props.some(p => typeMentions(p.type, target)) || [...r.funcs, ...r.staticFuncs].some(fnUses)) users.add(r.name);
    }
    for (const f of functions.values()) if (fnUses(f)) users.add(f.name);
    return [...users];
  }
  function removeType(rec) {
    rec.dead = true;
    if (types.get(rec.name) === rec) types.delete(rec.name);
    byAsync.delete(rec.asyncId);
    if (rec.kind === "class") { [...rec.funcs, ...rec.staticFuncs].forEach(f => { f.dead = true; }); rec.listeners.clear(); }
    compound.clear();
  }
  function removeOwned(ctx) {
    callbacks = callbacks.filter(c => c.ctx !== ctx);
    for (const [id, owner] of [...reservedIds]) if (owner === ctx) reservedIds.delete(id); // ids are still never reused
    for (const off of ctx.listeners) off();
    ctx.listeners.clear();
    for (const r of types.values()) if (r.kind === "class") for (const f of [...r.funcs, ...r.staticFuncs]) if (f.owner === ctx.owner) removeFunction(f);
    for (const f of [...functions.values()]) if (f.owner === ctx.owner) removeFunction(f);
    for (const r of localTypes().filter(r => r.owner === ctx.owner).sort((a, b) => b.order - a.order)) removeType(r);
    for (const [k, v] of [...nativeToScript]) if (v.owner === ctx.owner) { nativeToScript.delete(k); scriptToNative.delete(v.name); }
  }

  // ---- script names ---------------------------------------------------------------------------
  function registerScriptName(ctx, nativeName, scriptName) {
    if (!validName(nativeName) || !validName(scriptName)) throw Error("Invalid script name mapping");
    const a = nativeToScript.get(nativeName), b = scriptToNative.get(scriptName);
    if (a && a.name === scriptName && b && b.name === nativeName) {
      if (a.owner !== ctx.owner) throw Error("Script name already registered by " + a.owner);
      return true;
    }
    if (a) throw Error("Native name already mapped: " + nativeName + " -> " + a.name);
    if (b) throw Error("Script name already mapped: " + scriptName + " -> " + b.name);
    nativeToScript.set(nativeName, {name: scriptName, owner: ctx.owner});
    scriptToNative.set(scriptName, {name: nativeName, owner: ctx.owner});
    return true;
  }
  // Identity when unmapped: the engine's conversion maps are lookups over nativeToScript/scriptToNative (RTTISystem.hpp).
  const toScript = n => nativeToScript.get(n)?.name ?? n;
  const toNative = n => scriptToNative.get(n)?.name ?? n;

  // ---- callbacks ------------------------------------------------------------------------------
  function runCallback(c) {
    try {
      c.ctx.requireActive();
      const r = c.fn();
      if (thenable(r)) { Promise.resolve(r).catch(() => {}); throw Error("Async RTTI callback not supported"); }
      return null;
    } catch (e) { report(c.ctx, c.phase === "register" ? "RTTIRegister" : "RTTIPostRegister", e); return e; }
  }
  function addCallback(ctx, phase, fn) {
    if (!isFn(fn)) throw Error("Invalid RTTI callback");
    const c = {ctx, phase, fn};
    if (sealed) { runCallback(c); return true; } // after seal, callbacks run immediately
    callbacks.push(c);
    return true;
  }
  function seal() {
    if (sealed) throw Error("RTTI registry already sealed");
    sealed = true;
    const pending = callbacks;
    callbacks = [];
    const errors = [];
    let register = 0, postRegister = 0;
    for (const phase of ["register", "post"]) for (const c of pending.filter(x => x.phase === phase)) {
      const e = runCallback(c);
      if (phase === "register") register++; else postRegister++;
      if (e) errors.push((c.ctx.owner ?? "?") + ": " + (e?.message ?? String(e)));
    }
    return Object.freeze({register, postRegister, errors: Object.freeze(errors)});
  }

  // ---- reflection dump ------------------------------------------------------------------------
  // Exact port of the NameSantizer in Dump/Reflection-inl.hpp (INVALID_CHARACTERS / INVALID_KEYWORDS from Reflection.hpp).
  // upstream std::regex runs on std::string bytes in the C locale: \s there is ASCII whitespace only.
  const INVALID_CHARACTERS = /-|'|\(|\)|\]|\[|\/|\.|[ \t\n\v\f\r]|:/g;
  const INVALID_KEYWORDS = /\bregister\b|\bbool\b|\bint\b|\btemplate\b|\bdefault\b|\btrue\b|\bfalse\b|\bsmall\b|\bswitch\b|\bPlane\b/g;
  function sanitizeInfo(input) {
    if (typeof input !== "string") throw Error("Invalid name");
    let modified = new RegExp(INVALID_CHARACTERS.source).test(input) || new RegExp(INVALID_KEYWORDS.source).test(input);
    let output = input.replace(INVALID_CHARACTERS, "_").replace(INVALID_KEYWORDS, "$&_");
    if (input.length && /[0-9]/.test(input[0])) { output = "_" + output; modified = true; }
    return Object.freeze({name: output, modified});
  }
  const sanitize = n => sanitizeInfo(n).name;
  const TS_RESERVED = new Set(["break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "import", "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with"]);
  const tsIdent = n => { const s = sanitize(n); return TS_RESERVED.has(s) ? s + "_" : s; };
  function tsType(rec) {
    switch (rec.kind) {
      case "scalar": return rec.name === "Bool" ? "boolean" : typeof rec.def === "number" ? "number" : "string";
      case "enum": return rec.engine ? (rec.size === 8 ? "string" : "number") : tsIdent(rec.name);
      case "bitfield": case "class": return tsIdent(rec.name);
      case "handle": case "sref": return tsType(rec.inner) + " | null";
      case "ref": return "string";
      case "array": { const t = tsType(rec.inner); return (t.includes("|") ? "(" + t + ")" : t) + "[]"; }
    }
    return "unknown";
  }
  const lit = v => typeof v === "string" ? JSON.stringify(v) : String(v);
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  // Distinct source names that sanitize to the same identifier would emit an invalid .d.ts: throw instead.
  // At top level a class and a global function with the same source name may merge (interface/namespace + function).
  function identScope(where) {
    const seen = new Map();
    return (name, kind = "member") => {
      const id = tsIdent(name), prev = seen.get(id);
      if (prev && !(prev.name === name && [prev.kind, kind].sort().join() === "class,function"))
        throw Error("Dump.ToDTS: name collision in " + where + ": '" + prev.name + "' and '" + name + "' -> " + id);
      seen.set(id, {name, kind});
      return id;
    };
  }
  function tsSignature(f, isMethod) {
    const pid = identScope("parameters of " + f.name);
    const params = f.params.map(p => pid(p.name) +(p.flags.isOptional ? "?" : "") + ": " + tsType(p.type)).join(", ");
    const ret = f.ret ? tsType(f.ret.type) : (f.params.some(p => p.flags.isOut) ? "undefined" : "void");
    const outs = f.params.filter(p => p.flags.isOut).map(p => tsType(p.type));
    return (isMethod ? "" : "function ") + tsIdent(f.shortName) + "(" + params + "): " + (outs.length ? "[" + [ret, ...outs].join(", ") + "]" : ret) + ";";
  }
  function dumpSelection(filter) {
    if (filter !== undefined && filter !== null && typeof filter !== "function") throw Error("Invalid dump filter");
    const keep = r => !filter || !!filter(pub(r, SYSTEM));
    const local = localTypes().filter(keep).sort(byName);
    return {classes: local.filter(r => r.kind === "class"), enums: local.filter(r => r.kind === "enum"), bitfields: local.filter(r => r.kind === "bitfield"),
      functions: [...functions.values()].filter(f => !filter || !!filter(fnView(f, SYSTEM))).sort(byName)};
  }
  const fnJSON = f => ({name: f.shortName, fullName: f.name, flags: trueFlags(f.flags),
    params: f.params.map(p => ({name: p.name, type: p.type.name, optional: p.flags.isOptional, out: p.flags.isOut})), returnType: f.ret ? f.ret.type.name : null});
  function toJSON(filter) {
    const s = dumpSelection(filter);
    return {
      classes: s.classes.map(c => ({name: c.name, parent: c.parent ? c.parent.name : null, flags: trueFlags(c.flags),
        properties: c.props.map(p => ({name: p.name, type: p.type.name, group: p.group, flags: trueFlags(p.flags)})),
        functions: [...c.staticFuncs, ...c.funcs].sort((a, b) => a.shortName < b.shortName ? -1 : a.shortName > b.shortName ? 1 : 0).map(fnJSON)})),
      enums: s.enums.map(e => ({name: e.name, size: e.size, members: e.members.map(m => ({...m})), aliases: e.aliases.map(m => ({...m}))})),
      bitfields: s.bitfields.map(b => ({name: b.name, size: b.size, bits: b.bitNames.slice(0, b.size * 8), validBits: b.validBits})),
      functions: s.functions.map(fnJSON)
    };
  }
  function toDTS(filter) {
    const s = dumpSelection(filter), out = ["// RED4ext-MP local RTTI declarations (Dump.ToDTS). Local registry only; not engine types.", ""];
    const top = identScope("top-level declarations");
    for (const e of s.enums) {
      const n = top(e.name, "enum"), all = [...e.members, ...e.aliases], mid = identScope(e.name);
      const values = [...new Set(e.members.map(m => lit(m.value)))];
      out.push("export type " + n + " = " + (values.length ? values.join(" | ") : "never") + ";");
      out.push("export declare const " + n + ": {" + all.map(m => " readonly " + mid(m.name) + ": " + lit(m.value) + ";").join("") + " };", "");
    }
    for (const b of s.bitfields) {
      const n = top(b.name, "bitfield"), mid = identScope(b.name);
      out.push("export type " + n + " = " + (b.size === 8 ? "string" : "number") + ";");
      out.push("export declare const " + n + ": {" + b.bitNames.map((x, i) => x === null ? "" : " readonly " + mid(x) + ": " + lit(canonInt(1n << BigInt(i), b.size, "bitfield")) + ";").join("") + " };", "");
    }
    const byShort = (a, b) => a.shortName < b.shortName ? -1 : a.shortName > b.shortName ? 1 : 0;
    for (const c of s.classes) {
      const mid = identScope(c.name), sid = identScope(c.name + " (static)");
      out.push("export interface " + top(c.name, "class") + (c.parent ? " extends " + tsIdent(c.parent.name) : "") + " {");
      for (const p of c.props) out.push("  " + mid(p.name) + ": " + tsType(p.type) + ";");
      for (const f of [...c.funcs].sort(byShort)) { mid(f.shortName); out.push("  " + tsSignature(f, true)); }
      out.push("}");
      if (c.staticFuncs.length) {
        out.push("export declare namespace " + tsIdent(c.name) + " {");
        for (const f of [...c.staticFuncs].sort(byShort)) { sid(f.shortName); out.push("  " + tsSignature(f, false)); }
        out.push("}");
      }
      out.push("");
    }
    for (const f of s.functions) { top(f.name, "function"); out.push("export declare " + tsSignature({...f, shortName: f.name}, false)); }
    return out.join("\n").replace(/\n+$/, "") + "\n";
  }
  const Dump = Object.freeze({ToJSON: toJSON, ToDTS: toDTS, SanitizeName: sanitize, SanitizeNameInfo: sanitizeInfo});

  // ---- facades --------------------------------------------------------------------------------
  function reads(ctx) {
    const listOf = (kind, filter, scriptedOnly) => {
      if (filter !== undefined && filter !== null && typeof filter !== "function") throw Error("Invalid filter");
      return localTypes().filter(r => r.kind === kind && (!scriptedOnly || r.flags.isScripted)).sort((a, b) => a.order - b.order)
        .map(r => pub(r, ctx)).filter(t => !filter || !!filter(t));
    };
    const opts = (a, b) => typeof a === "function" || a === undefined || a === null ? {filter: a ?? null, scriptedOnly: !!b} : (record(a, "options"), {filter: a.filter ?? null, scriptedOnly: !!a.scriptedOnly, includeEngine: !!a.includeEngine});
    const asClass = x => { const r = typeof x === "string" ? types.get(x) : recOf.get(x); return r && r.kind === "class" && !r.dead ? r : null; };
    const getEnum = n => { const r = lookupType(n); return r && r.kind === "enum" ? r.pub : null; };
    const getClass = n => { const r = typeof n === "string" ? types.get(n) : null; return r && r.kind === "class" ? classView(r, ctx) : engineClass(n, ERTTIType.Class); };
    return {
      ERTTIType,
      GetType: n => { const r = lookupType(n); return r ? pub(r, ctx) : engineClass(n); },
      GetTypeByAsyncId: id => { const r = byAsync.get(id); return r ? pub(r, ctx) : null; },
      GetClass: getClass,
      GetClassByScriptName: n => typeof n === "string" ? getClass(toNative(n)) ?? engineClassByAlias(n, ERTTIType.Class) : null,
      GetEnum: getEnum,
      GetEnumByScriptName: n => typeof n === "string" ? getEnum(toNative(n)) : null,
      GetBitfield: n => { const r = typeof n === "string" ? types.get(n) : null; return r && r.kind === "bitfield" ? r.pub : engineClass(n, ERTTIType.BitField); },
      GetFunction: n => { const f = typeof n === "string" ? functions.get(n) : null; return f ? fnView(f, ctx) : null; },
      GetFunctionByHash: h => {
        if (!hashFn) throw Error("CName hashing unavailable");
        const key = canonU64(h);
        if (key === null) return null;
        for (const f of functions.values()) { f.hash ??= hashOf(f.name); if (f.hash === key) return fnView(f, ctx); }
        return null;
      },
      GetNativeTypes: filter => {
        if (filter !== undefined && filter !== null && typeof filter !== "function") throw Error("Invalid filter");
        return [...types.values()].sort((a, b) => a.asyncId - b.asyncId).map(r => pub(r, ctx)).filter(t => !filter || !!filter(t));
      },
      GetClasses: (base = null, filter = null, includeAbstract = false) => {
        const b = base === null || base === undefined ? null : asClass(base);
        if (base !== null && base !== undefined && !b) return [];
        return listOf("class", filter, false).filter(v => { const r = recOf.get(v); return (!b || isA(r, b)) && (includeAbstract || !r.flags.isAbstract); });
      },
      GetDerivedClasses: base => { const b = asClass(base); return b ? listOf("class").filter(v => { const r = recOf.get(v); return r !== b && isA(r, b); }) : []; },
      GetEnums: (a, b) => {
        const o = opts(a, b), list = listOf("enum", o.filter, o.scriptedOnly);
        if (!o.includeEngine || o.scriptedOnly || !engineEnums) return list;
        let names = [];
        try { const src = typeof engineEnums.names === "function" ? engineEnums.names() : typeof engineEnums.list === "function" ? engineEnums.list() : [...engineCache.keys()]; names = Array.isArray(src) ? src.map(x => typeof x === "string" ? x : x?.name) : []; } catch (_) { names = [...engineCache.keys()]; }
        const engine = [...new Set(names)].filter(n => typeof n === "string" && !types.has(n)).sort().map(engineEnum).filter(Boolean).map(r => r.pub);
        return [...list, ...engine.filter(t => !o.filter || !!o.filter(t))];
      },
      GetBitfields: (a, b) => { const o = opts(a, b); return listOf("bitfield", o.filter, o.scriptedOnly); },
      GetGlobalFunctions: filter => [...functions.values()].map(f => fnView(f, ctx)).filter(v => !filter || !!filter(v)),
      GetClassFunctions: cls => {
        const one = cls === undefined || cls === null ? null : asClass(cls);
        if (cls !== undefined && cls !== null && !one) return [];
        return localTypes().filter(r => r.kind === "class" && (!one || r === one)).sort((a, b) => a.order - b.order).flatMap(r => [...r.staticFuncs, ...r.funcs]).map(f => fnView(f, ctx));
      },
      ConvertNativeToScriptName: n => typeof n === "string" ? toScript(n) : n,
      ConvertScriptToNativeName: n => typeof n === "string" ? toNative(n) : n,
      Dump
    };
  }
  const system = (() => { let api; api = Object.freeze({...reads(SYSTEM), scope: "mp-local", Get: () => api}); return api; })();
  function forPlugin(entry, requireActive, options = {}) {
    if (!entry || !entry.info || typeof entry.info.id !== "string" || !Array.isArray(entry.cleanups) || typeof requireActive !== "function") throw Error("Invalid plugin entry");
    if (options.report !== undefined && typeof options.report !== "function") throw Error("Invalid report hook");
    const deps = Array.isArray(entry.info.dependencies) ? entry.info.dependencies.map(d => typeof d === "string" ? d : d?.id).filter(Boolean) : [];
    const ctx = {owner: entry.info.id, entry, requireActive, report: options.report ?? null, deps, listeners: new Set()};
    entry.cleanups.push(() => removeOwned(ctx));
    const active = fn => (...args) => { requireActive(); return fn(...args); };
    const r = reads(ctx), wrapped = {};
    for (const [k, v] of Object.entries(r)) wrapped[k] = typeof v === "function" ? active(v) : v;
    const registrator = Object.freeze({
      GetNextId: active(() => {
        if (reservedIds.size >= lim.types * 4) throw Error("Async id reservation limit reached");
        const id = nextIdFn();
        reservedIds.set(id, ctx);
        return id;
      }),
      Add: active((registerFn, postRegisterFn) => {
        if (registerFn == null && postRegisterFn == null) throw Error("Invalid RTTI callback");
        if (registerFn != null && !isFn(registerFn) || postRegisterFn != null && !isFn(postRegisterFn)) throw Error("Invalid RTTI callback");
        if (registerFn != null) addCallback(ctx, "register", registerFn);
        if (postRegisterFn != null) addCallback(ctx, "post", postRegisterFn);
        return true;
      })
    });
    let api;
    api = Object.freeze({
      ...wrapped, scope: "mp-local", Get: () => api, RTTIRegistrator: registrator,
      GetNextId: registrator.GetNextId,
      RegisterType: active((desc, asyncId) => registerType(ctx, desc, asyncId)),
      UnregisterType: active(type => {
        const rec = typeof type === "string" ? types.get(type) : recOf.get(type);
        if (!rec || rec.builtin || rec.engine || rec.compound || rec.dead) throw Error("Unknown local type");
        if (rec.owner !== ctx.owner) throw Error("Type owned by " + rec.owner);
        const users = usersOf(rec);
        if (users.length) throw Error("Type in use by " + users.join(", "));
        removeType(rec);
        return true;
      }),
      RegisterFunction: active(desc => fnView(addFunction(desc, ctx, null), ctx)),
      UnregisterFunction: active(fn => {
        const f = typeof fn === "string" ? functions.get(fn) : [...functions.values()].find(x => x.views?.get(ctx) === fn || x.views?.get(SYSTEM) === fn);
        if (!f) throw Error("Unknown local function");
        if (f.owner !== ctx.owner) throw Error("Function owned by " + f.owner);
        removeFunction(f);
        return true;
      }),
      AddRegisterCallback: active(fn => addCallback(ctx, "register", fn)),
      AddPostRegisterCallback: active(fn => addCallback(ctx, "post", fn)),
      RegisterScriptName: active((nativeName, scriptName) => registerScriptName(ctx, nativeName, scriptName)),
      // TTypedClass equivalent: schema-backed class with typed methods.
      DefineClass: active((name, spec = {}) => {
        const keys = record(spec, "class spec");
        const bad = keys.find(k => !["parent", "properties", "methods", "flags"].includes(k));
        if (bad) throw Error("Unknown class spec field: " + bad);
        const properties = spec.properties === undefined ? [] : record(spec.properties, "properties").map(k => ({name: k, type: spec.properties[k]}));
        const functionsList = spec.methods === undefined ? [] : record(spec.methods, "methods").map(k => {
          const m = spec.methods[k];
          if (!m || typeof m !== "object") throw Error("Invalid method: " + k);
          const params = (m.params ?? []).map((p, i) => typeof p === "string" ? {name: "arg" + i, type: p} : p);
          return {name: k, params, returnType: m.returnType ?? null, impl: m.impl, flags: m.static ? {isStatic: true} : undefined};
        });
        return registerType(ctx, {kind: "class", name, parent: spec.parent, flags: spec.flags ?? {isNative: true}, properties, functions: functionsList});
      })
    });
    return api;
  }
  function counts() {
    const local = localTypes();
    let classFunctions = 0;
    for (const r of local) if (r.kind === "class") classFunctions += r.funcs.length + r.staticFuncs.length;
    return Object.freeze({builtins: BUILTIN_COUNT, types: local.length, classes: local.filter(r => r.kind === "class").length,
      enums: local.filter(r => r.kind === "enum").length, bitfields: local.filter(r => r.kind === "bitfield").length,
      functions: functions.size, classFunctions, scriptNames: nativeToScript.size, pendingCallbacks: callbacks.length, sealed, nextId});
  }
  function clear() {
    for (const r of localTypes()) removeType(r);
    for (const f of [...functions.values()]) removeFunction(f);
    nativeToScript.clear(); scriptToNative.clear(); compound.clear(); engineCache.clear(); reservedIds.clear();
    callbacks = []; sealed = false;
  }
  return Object.freeze({system, forPlugin, seal, counts, clear, ERTTIType});
}
