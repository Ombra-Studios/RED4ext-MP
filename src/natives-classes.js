// Class objects, static calls and constructors under mp.game (MpClasses), client only (package natives-core).
// Source-level adaptation of RED4ext.SDK ExecuteFunction(className)/GetClass/NewObject and the CStack part of
// Scripting/Stack.hpp. CyberMP types mp.game as `MpGame & MpGlobals & MpClasses`
// (https://docs.cyber.mp/reference/client/api/global/mpclient/); the official guides construct classes with
// `new mp.game.X(...)`, assign fields on the result and call `mp.game.ScriptGameInstance.Get*()`.
// Metadata comes from a build-time catalog (tools/gen-mpclasses-catalog.cjs) pinned to @cybermp/client-types@2.7.1.
// The catalog is the allow-list: entries outside it are refused, nothing is guessed. Every host access cites its page.
// Only vanilla script classes are reachable: entries and statics the generator marks as mod-provided (Codeware, TweakXL,
// ArchiveXL; kind 2 and '!') are refused, because those mods are not documented on docs.cyber.mp.
function createNativesClasses({side, mp, requireStage, catalog=null}) {
  if (!['client','server'].includes(side)) throw Error('Invalid natives classes side');
  if (typeof requireStage !== 'function') throw Error('Invalid natives classes wiring');
  const DOC = Object.freeze({
    mpclient:'https://docs.cyber.mp/reference/client/api/global/mpclient/',
    natives:'https://docs.cyber.mp/reference/client/working-with-game-natives/',
    teleport:'https://docs.cyber.mp/guides/client/teleporting-player/',
    spawning:'https://docs.cyber.mp/guides/client/spawning-player/'
  });
  const PIN = Object.freeze({source:'@cybermp/client-types', version:'2.7.1'});
  const client = side === 'client';
  const game = client ? mp?.game : null;
  const hostRef = v => (v !== null && typeof v === 'object') || typeof v === 'function';
  const fail = (msg, docUrl) => { const e = Error(msg); if (docUrl) e.docUrl = docUrl; return e; };
  function call(owner, name, args, docUrl) {
    if (typeof owner?.[name] !== 'function') throw fail('CyberMP API unavailable: ' + name, docUrl);
    return owner[name](...args);
  }
  const syncResult = r => {
    if (r && typeof r.then === 'function') { Promise.resolve(r).catch(() => {}); throw Error('Async native result not supported'); }
    return r;
  };
  const blocked = new Set(['constructor','prototype','__proto__','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__',
    'hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString','toString','valueOf']);
  // CyberMP helpers that share mp.game with MpClasses (precomputed/game.d.ts MpGame); never treated as classes.
  const reserved = new Set(['TweakDB','hashes','override','observe','observeAfter','observeBefore','observeRaw',
    'observeAfterRaw','observeBeforeRaw','onInit','onTweak','onGameLoaded','onceGameLoaded','onLocalPlayerSpawned','onInputKeyEvent',
    'toVariant','fromVariant','getSingleton','getDisplayResolution']);
  const KEY = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/, IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const className = n => {
    if (typeof n !== 'string' || n.length > 160 || !KEY.test(n) || n.split('.').some(s => blocked.has(s)) || reserved.has(n)) throw Error('Invalid class name');
    return n;
  };
  const memberName = n => { if (typeof n !== 'string' || n.length > 128 || !IDENT.test(n) || blocked.has(n)) throw Error('Invalid native name'); return n; };
  const LOADED = ['onGameLoaded'];
  // Defense in depth against a catalog that was not produced by the generator: these keys must be marked as mod
  // entries (kind 2) and these statics as mod statics ('!'), otherwise the catalog is rejected. The generator lists are
  // the authority (tools/gen-mpclasses-catalog.cjs MOD_CLASSES/MOD_STATICS, pinned to cited mod commits).
  const MOD_GUARD = new Set(['TweakDBManager','TweakDBBatch','TweakXL','ScriptableTweak','ArchiveXL','Codeware','Reflection',
    'ReflectionClass','ReflectionFunc','ReflectionStaticFunc','ReflectionMemberFunc','ScriptableEnv','ScriptableService',
    'ScriptableServiceContainer','CallbackSystem','ResourceDepot','ResourceToken','DynamicEntitySystem','StaticEntitySystem']);
  const MOD_STATIC_GUARD = new Map([['ScriptGameInstance', ['GetResourceDepot','GetCallbackSystem','GetDynamicEntitySystem',
    'GetStaticEntitySystem','GetWorldStateSystem','GetOpenWorldSystem','GetInkSystem','GetScriptableServiceContainer']],
    ['gamedataTweakDBInterface', ['GetFlat','GetRecord','GetRecords','GetRecordCount','GetRecordByIndex']]]);
  const modRefused = cls => Error('Mod-provided MpClasses entry refused (only vanilla script classes are reachable): ' + cls);

  // ---- Catalog (format 2 of tools/gen-mpclasses-catalog.cjs), loaded once and validated before use. ----
  let table = null, loadError = null, stopped = false;
  function validate(raw) {
    if (typeof raw === 'string') { if (raw.length > 16 * 1024 * 1024) throw Error('MpClasses catalog too large'); raw = JSON.parse(raw); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid MpClasses catalog');
    // Format 1 had no mod marking: it is refused so that unmarked mod entries cannot slip through.
    if (raw.format !== 2 || raw.source !== PIN.source || raw.version !== PIN.version) throw Error('MpClasses catalog must be format 2 of ' + PIN.source + '@' + PIN.version);
    const rows = raw.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 32768) throw Error('Invalid MpClasses catalog rows');
    const byKey = new Map();
    rows.forEach((r, i) => {
      const bad = () => { throw Error('Invalid MpClasses catalog row ' + i); };
      if (!Array.isArray(r) || (r.length !== 5 && r.length !== 6)) bad();
      const [key, parent, kind, statics, fields] = r;
      try { className(key); } catch (_) { bad(); }
      if (byKey.has(key)) throw Error('Duplicate MpClasses catalog key: ' + key);
      if (!(Number.isInteger(parent) && parent >= -1 && parent < rows.length && parent !== i) && !(typeof parent === 'string' && IDENT.test(parent))) bad();
      if (kind !== 0 && kind !== 1 && kind !== 2) bad();
      if (typeof statics !== 'string' || !/^(!?[A-Za-z_][A-Za-z0-9_]*\/\d{1,2}\/(-1|\d{1,2})\/\d{1,2}(\.\d{1,2})*(;|$))*$/.test(statics)) bad();
      if (typeof fields !== 'string' || (fields && !fields.split(',').every(f => IDENT.test(f)))) bad();
      if (r.length === 6 && (typeof r[5] !== 'string' || !IDENT.test(r[5]))) bad();
      // Dotted keys are redscript module namespaces of mods; guarded names must be marked too.
      if (kind !== 2 && (key.includes('.') || MOD_GUARD.has(key))) bad();
      if (kind === 2 && (statics || fields)) bad();
      const guard = MOD_STATIC_GUARD.get(key);
      if (guard && guard.some(n => new RegExp('(^|;)' + n + '/').test(statics))) bad();
      byKey.set(key, i);
    });
    const info = Object.freeze({source:raw.source, version:raw.version, subset:raw.subset === true, fields:raw.fields !== false,
      entries:rows.length, systems:rows.filter(r => r[2] === 1).length, mods:rows.filter(r => r[2] === 2).length});
    return {rows, byKey, info, statics:new Map(), fieldSets:new Map()};
  }
  function load() {
    if (table) return table;
    if (loadError) throw loadError;
    if (catalog === null || catalog === undefined) throw Error('MpClasses catalog unavailable');
    try {
      let raw = typeof catalog === 'function' ? catalog() : catalog;
      if (raw && typeof raw.then === 'function') { Promise.resolve(raw).catch(() => {}); throw Error('Async MpClasses catalog not supported'); }
      table = validate(raw);
      return table;
    } catch (e) { loadError = e; throw e; } // fail closed for the rest of the session: no half-loaded table
  }
  const rowOf = (t, name) => {
    const i = t.byKey.get(name);
    if (i === undefined) throw Error('Not an MpClasses entry in ' + PIN.source + '@' + PIN.version + ': ' + name);
    return i;
  };
  function staticsOf(t, i) {
    let m = t.statics.get(i);
    if (m) return m;
    m = new Map();
    for (const s of t.rows[i][3] ? t.rows[i][3].split(';') : []) {
      const [n, min, max, shapes] = s.split('/'), mod = n[0] === '!';
      m.set(mod ? n.slice(1) : n, Object.freeze({min:+min, max:+max, mod, shapes:Object.freeze(shapes.split('.').map(Number))}));
    }
    t.statics.set(i, m);
    return m;
  }
  const parentIndex = (t, i) => { const p = t.rows[i][1]; return Number.isInteger(p) && p >= 0 ? p : -1; };
  // Own plus inherited field names; the chain is bounded so a malformed catalog cannot loop.
  function fieldsOf(t, i) {
    let s = t.fieldSets.get(i);
    if (s) return s;
    s = new Set();
    for (let j = i, depth = 0; j >= 0; j = parentIndex(t, j), depth++) {
      if (depth > 64) throw Error('Invalid MpClasses catalog parent chain');
      for (const f of t.rows[j][4] ? t.rows[j][4].split(',') : []) s.add(f);
    }
    t.fieldSets.set(i, s);
    return s;
  }
  const isSystem = (t, i) => t.rows[i][2] === 1;
  const isMod = (t, i) => t.rows[i][2] === 2;

  // Flags mean "supplied and not (yet) rejected": they turn false once validation fails. catalogInfo().loaded tells
  // whether the catalog was validated; core.js copies the flags only after preload() succeeded.
  const provided = client && catalog !== null && catalog !== undefined;
  const usable = () => provided && !loadError && !stopped;
  const capabilities = Object.freeze({
    get classCatalog() { return usable(); },
    get staticCalls() { return usable() && hostRef(game); },
    get constructors() { return usable() && hostRef(game); },
    get stack() { return client && hostRef(game) && usable(); }
  });

  const clientOnly = () => { throw Error('Game natives are client-only'); };
  const frameBlocked = () => { throw Error('CStackFrame unavailable: script VM frames are not accessible on CyberMP'); };

  function forPlugin(entry, requireActive, opts = {}) {
    if (!entry || !Array.isArray(entry.cleanups) || typeof requireActive !== 'function') throw Error('Invalid plugin entry');
    if (!client) {
      const deny = () => { requireActive(); clientOnly(); };
      return Object.freeze({side, capabilities, ExecuteStaticFunction:deny, GetClass:deny, New:deny,
        Stack:Object.freeze({CStack:deny, Execute:deny, IsStack:() => false, CStackFrame:frameBlocked, GetParameter:frameBlocked})});
    }
    const live = () => { requireActive(); if (stopped) throw Error('Game natives stopped'); };
    const gate = () => { live(); requireStage(LOADED); };
    const executeFunction = typeof opts.natives?.ExecuteFunction === 'function' ? opts.natives.ExecuteFunction : null;
    // Per plugin: a stack needs either ExecuteFunction (instance calls) or a usable catalog (static calls).
    const caps = Object.freeze({
      get classCatalog() { return capabilities.classCatalog; },
      get staticCalls() { return capabilities.staticCalls; },
      get constructors() { return capabilities.constructors; },
      get stack() { return !stopped && hostRef(game) && (!!executeFunction || usable()); }
    });

    function ExecuteStaticFunction(cls, fn, ...args) {
      gate(); className(cls); memberName(fn);
      const t = load(), i = rowOf(t, cls);
      if (isMod(t, i)) throw modRefused(cls);
      // Instance-typed MpClasses entries (systems) are objects, not classes: static calls on them are an undocumented probe.
      if (isSystem(t, i)) throw Error('MpClasses system entry is an instance, not a class (static call refused): ' + cls);
      const sig = staticsOf(t, i).get(fn);
      if (!sig) throw Error('Not a static function of ' + cls + ' in ' + PIN.source + '@' + PIN.version + ': ' + fn);
      if (sig.mod) throw Error('Mod-provided static refused (only vanilla script functions are reachable): ' + cls + '.' + fn);
      // Arity from the 2.7.1 types, where the GameInstance parameter is omitted; the overrides guide shows it in the
      // native signature ('IsSummoningVehiclesRestricted;GameInstance'), so the host remains the authority.
      if (args.length < sig.min || (sig.max >= 0 && args.length > sig.max)) throw Error('Static argument count mismatch: ' + cls + '.' + fn);
      // mp.game.<Class>.<static>(...): https://docs.cyber.mp/reference/client/api/global/mpclient/ (MpClasses) and
      // https://docs.cyber.mp/guides/client/spawning-player/ (mp.game.ScriptGameInstance.GetStatsSystem()).
      const owner = game?.[cls];
      if (!hostRef(owner)) throw fail('CyberMP API unavailable: ' + cls, DOC.mpclient);
      const r = syncResult(call(owner, fn, args, DOC.natives));
      // Result shape is undocumented for calls; it is inferred from the tuple return types in
      // @cybermp/client-types@2.7.1 out/game.d.ts and checked here. The only documented out-parameter shape is for
      // override returns (https://docs.cyber.mp/guides/client/overrides/#handling-methods-with-out-parameters:
      // [result, out1, ...], or [out1, ...] for void methods), so only the tuple length from the types is enforced.
      if (!sig.shapes.includes(0) && !(Array.isArray(r) && sig.shapes.includes(r.length))) throw Error('Static result must be an array of the tuple length declared in the 2.7.1 types: ' + cls + '.' + fn);
      return r;
    }

    function plainInit(init) {
      if (init === undefined || init === null) return [];
      if (typeof init !== 'object' || Array.isArray(init)) throw Error('Expected plain field object');
      const proto = Object.getPrototypeOf(init);
      if (proto !== null && Object.getPrototypeOf(proto) !== null) throw Error('Expected plain field object');
      const keys = Reflect.ownKeys(init);
      if (keys.length > 256) throw Error('Too many fields');
      return keys.map(k => {
        if (typeof k !== 'string') throw Error('Invalid field name');
        const d = Object.getOwnPropertyDescriptor(init, k);
        if (!d.enumerable || !('value' in d)) throw Error('Fields must be plain data properties');
        return [memberName(k), d.value];
      });
    }
    function New(cls, init, ctorArgs) {
      gate(); className(cls);
      const t = load(), i = rowOf(t, cls);
      if (isMod(t, i)) throw modRefused(cls);
      if (isSystem(t, i)) throw Error('MpClasses system entry is an instance, not a constructor: ' + cls);
      const fields = plainInit(init);
      if (fields.length) {
        if (!t.info.fields) throw Error('Field metadata unavailable in MpClasses catalog (generated with --no-fields)');
        const known = fieldsOf(t, i);
        for (const [k] of fields) if (!known.has(k)) throw Error('Unknown field ' + cls + '.' + k);
      }
      const args = ctorArgs === undefined ? [] : ctorArgs;
      if (!Array.isArray(args) || args.length > 32) throw Error('Expected constructor argument array');
      // new mp.game.X(...args): https://docs.cyber.mp/guides/client/teleporting-player/ (new mp.game.Vector4(x, y, z, 1.0))
      const C = game?.[cls];
      if (typeof C !== 'function') throw fail('CyberMP API unavailable: ' + cls, DOC.teleport);
      const obj = new C(...args);
      if (!hostRef(obj)) throw Error('Constructor returned no object: ' + cls);
      // Field assignment on the new object: https://docs.cyber.mp/guides/client/spawning-player/ (modifier.statType = ...)
      for (const [k, v] of fields) obj[k] = v;
      return obj;
    }

    // Wrappers are cached per plugin and dropped on unload.
    const wrappers = new Map();
    entry.cleanups.push(() => wrappers.clear());
    function GetClass(cls) {
      live(); className(cls);
      const cached = wrappers.get(cls);
      if (cached) return cached;
      const t = load(), i = rowOf(t, cls);
      const system = isSystem(t, i), mod = isMod(t, i), p = t.rows[i][1];
      const parent = Number.isInteger(p) ? (p >= 0 ? t.rows[p][0] : null) : p;
      const sigs = staticsOf(t, i);
      const staticNames = Object.freeze([...sigs.keys()].filter(n => !sigs.get(n).mod));
      const modStatics = Object.freeze([...sigs.keys()].filter(n => sigs.get(n).mod));
      const refuse = what => () => {
        live();
        if (mod) throw modRefused(cls);
        throw Error('MpClasses system entry is an instance, not a class (' + what + ' refused): ' + cls);
      };
      const w = Object.freeze({
        name:cls, kind:mod ? 'mod' : system ? 'system' : 'class', parent, declName:t.rows[i][5] || cls,
        probe:system || mod, // systems and mod entries: anything beyond metadata is refused here
        statics:staticNames, modStatics,
        Fields() { live(); return t.info.fields && !mod ? Object.freeze([...fieldsOf(t, i)]) : null; },
        HasStatic(fn) { live(); memberName(fn); return !system && !mod && staticNames.includes(fn); },
        IsA(other) {
          live(); className(other);
          for (let j = i, depth = 0; j >= 0; j = parentIndex(t, j), depth++) { if (depth > 64) throw Error('Invalid MpClasses catalog parent chain'); if (t.rows[j][0] === other) return true; }
          return false;
        },
        New: system || mod ? refuse('New') : (init, ctorArgs) => New(cls, init, ctorArgs),
        Static: system || mod ? refuse('Static') : (fn, ...args) => ExecuteStaticFunction(cls, fn, ...args)
      });
      wrappers.set(cls, w);
      return w;
    }

    // ---- Limited CStack: {context, args, result} executed through ExecuteFunction / ExecuteStaticFunction. ----
    const stacks = new WeakMap();
    function CStack(context, args) {
      live();
      const list = args === undefined ? [] : args;
      if (!Array.isArray(list) || list.length > 32) throw Error('Expected CStack argument array');
      if (typeof context === 'string') className(context);
      else if (!hostRef(context)) throw Error('CStack context must be a host object or an MpClasses name');
      const state = {result:undefined, executed:false};
      const s = Object.freeze({
        context, args:Object.freeze(list.slice()),
        get result() { return state.result; },
        get executed() { return state.executed; }
      });
      stacks.set(s, state);
      return s;
    }
    function Execute(stack, fn) {
      live();
      const state = stacks.get(stack);
      if (!state) throw Error('Not a CStack created by this plugin');
      memberName(fn);
      let r;
      if (typeof stack.context === 'string') r = ExecuteStaticFunction(stack.context, fn, ...stack.args); // refuses mod entries
      else {
        if (!executeFunction) throw Error('CyberMP API unavailable: ExecuteFunction');
        r = executeFunction(stack.context, fn, ...stack.args); // game-natives.js, working-with-game-natives page
      }
      state.result = r; state.executed = true;
      return true;
    }

    return Object.freeze({
      side, capabilities:caps, ExecuteStaticFunction, GetClass, New,
      Stack:Object.freeze({CStack, Execute, IsStack:s => stacks.has(s), CStackFrame:frameBlocked, GetParameter:frameBlocked})
    });
  }

  function stop() { stopped = true; table = null; }
  const catalogInfo = () => Object.freeze({provided, loaded:!!table, error:loadError ? String(loadError.message) : null, info:table ? table.info : null});
  return Object.freeze({forPlugin, capabilities, catalogInfo, stop, preload: () => { if (stopped) throw Error('Game natives stopped'); return load().info; }});
}
