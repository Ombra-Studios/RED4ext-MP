// Typed game-function call layer over documented CyberMP natives (client only).
// Source-level adaptation of RED4ext.SDK ExecuteFunction/GetSystem/Variant/TweakDB/SystemUpdate/IGameSystem.
// Every host access goes through call(); every call site cites its docs.cyber.mp page.
function createGameNatives({side, mp, report, requireStage, hashing=null, values=null, rtti=null, versionProbes=null, preloadGlobals=[], flatValues=null}) {
  if (!['client','server'].includes(side)) throw Error('Invalid game natives side');
  if (typeof report !== 'function' || typeof requireStage !== 'function') throw Error('Invalid game natives wiring');
  const DOC = Object.freeze({
    natives:'https://docs.cyber.mp/reference/client/working-with-game-natives/',
    mpgame:'https://docs.cyber.mp/reference/client/api/global/mpgame/',
    singleton:'https://docs.cyber.mp/reference/client/api/global/mpgame/#getsingleton',
    variant:'https://docs.cyber.mp/reference/client/api/global/mpgame/#tovariant',
    override:'https://docs.cyber.mp/guides/client/overrides/',
    tweak:'https://docs.cyber.mp/reference/client/api/natives/tweakdb/',
    setTick:'https://docs.cyber.mp/reference/client/api/global/mpclient/#settick',
    clearTick:'https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick',
    timer:'https://docs.cyber.mp/reference/client/api/global/mpclient/#gettimer',
    launcher:'https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettings',
    launcherJSON:'https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettingsjson',
    lifecycle:'https://docs.cyber.mp/guides/client/lifecycle/'
  });
  const client = side === 'client';
  const game = client ? mp?.game : null;
  const has = (o, n) => typeof o?.[n] === 'function';
  const hostRef = v => (v !== null && typeof v === 'object') || typeof v === 'function';
  // The single host access helper. docUrl is attached to the error for diagnostics.
  function call(owner, name, args, docUrl) {
    if (typeof owner?.[name] !== 'function') { const e = Error('CyberMP API unavailable: ' + name); e.docUrl = docUrl; throw e; }
    return owner[name](...args);
  }
  const syncResult = (r, what='Async native result not supported') => {
    if (r && typeof r.then === 'function') { Promise.resolve(r).catch(() => {}); throw Error(what); }
    return r;
  };
  const asyncKinds = ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'];
  const syncFn = (fn, what) => { if (typeof fn !== 'function' || asyncKinds.includes(fn.constructor?.name)) throw Error('Invalid synchronous ' + what); return fn; };
  const blocked = new Set(['constructor','prototype','__proto__','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__']);
  const nativeName = n => {
    if (typeof n !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(n) || blocked.has(n)) throw Error('Invalid native name');
    return n;
  };
  const idString = v => { if (typeof v !== 'string' || !v.length || v.length > 256) throw Error('Expected TweakDB record path'); return v; };
  const preload = new Set(Array.isArray(preloadGlobals) ? preloadGlobals.filter(n => { try { return nativeName(n); } catch (_) { return false; } }) : []);
  const LOADED = ['onGameLoaded'], INIT = ['onInit','onGameLoaded'], TWEAK = ['onTweak','onInit','onGameLoaded'];

  // RED4ext.SDK include/RED4ext/SystemUpdate.hpp, copied value for value.
  const UpdateTickGroup = Object.freeze({FrameBegin:0,Multiplayer_UpdateStateSnapshots:1,EntityUpdateState:2,PreBuckets:3,Buckets:4,PostBuckets:5,CameraUpdate:6,PlayerAimUpdate:7,PostPlayerAimUpdate:8,MappinsUpdate:9,BlackboardCallbacks_SecondPass:10,PreRenderUpdate:11,Multiplayer_CaptureStateSnapshots:12,Unknown:13});
  const UpdateBucketEnum = Object.freeze({Vehicle:0,Character:1,AttachedObject:2,BucketCount:3});
  const UpdateBucketMask = Object.freeze({Vehicle:1,Character:2,AttachedObject:4,Everything:7});
  const UpdateBucketStage = Object.freeze({Entities_PreTick:0,Entities_ServiceEvents:1,PrePhysicsTick:2,UpdateTransformPrePhysics:3,PhysicsFlushBufferedState:4,PhysicsExecuteAsyncQueries:5,PostPhysicsSyncResults:6,UpdateTransformPostPhysics:7,AnimationUpdate:8,PostPhysicsTick:9,Entities_PostTick:10,Entities_PostServiceEvents:11,Unknown:12});

  // RED4ext.SDK include/RED4ext/Api/v1/Runtime.hpp, copied value for value.
  const fv = (major, minor, build, revision) => Object.freeze({major, minor, build, revision});
  const RUNTIME = Object.freeze({
    '1.50':fv(3,0,58,35694),'1.50 hotfix 1':fv(3,0,58,60196),'1.50 hotfix 2':fv(3,0,58,63411),
    '1.52':fv(3,0,59,40169),'1.52 hotfix 1':fv(3,0,60,1056),'1.60':fv(3,0,64,38113),
    '1.61':fv(3,0,66,28510),'1.61 hotfix 1':fv(3,0,68,49653),'1.62':fv(3,0,70,58535),
    '1.62 hotfix 1':fv(3,0,71,13361),'1.63':fv(3,0,72,45053),'1.63 hotfix 1':fv(3,0,72,54038),
    '2.00':fv(3,0,74,53121),'2.01':fv(3,0,74,63017),'2.02':fv(3,0,75,25522),'2.10':fv(3,0,76,4238),
    '2.11':fv(3,0,76,41558),'2.12':fv(3,0,76,55031),'2.12 hotfix 1':fv(3,0,76,64179),'2.13':fv(3,0,77,64623),
    '2.20':fv(3,0,78,41888),'2.21':fv(3,0,78,57301),'2.30':fv(3,0,80,33925),'2.31':fv(3,0,80,51928),
    '2.50':fv(3,0,88,46235)
  });
  const RUNTIME_2_50 = RUNTIME['2.50'];
  const INDEPENDENT = fv(65535,65535,65535,65535);
  const fileParts = v => {
    if (!v || typeof v !== 'object') throw Error('Invalid FileVer');
    const p = [v.major, v.minor, v.build, v.revision];
    if (p.some(x => !Number.isInteger(x) || x < 0 || x > 65535)) throw Error('Invalid FileVer');
    return p;
  };
  const compareFile = (a, b) => { const x = fileParts(a), y = fileParts(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]); return 0; };

  // Patch strings such as "2.21", "v2.5", "1.63 Hotfix 1". Anything else is unknown, never guessed.
  function parsePatch(raw) {
    if (typeof raw !== 'string' || raw.length > 64) return null;
    const m = /^\s*v?(\d)\.(\d{1,2})(?:\s*(?:hotfix|hf)\s*([1-9]))?\s*$/i.exec(raw);
    if (!m) return null;
    const minor = m[2].length === 1 ? m[2] + '0' : m[2];
    return {patch:m[1] + '.' + minor, hotfix:m[3] ? +m[3] : 0};
  }
  function lookupRuntime(p) {
    const key = p.patch + (p.hotfix ? ' hotfix ' + p.hotfix : '');
    if (has(values, 'FindRuntimeByPatch')) {
      const r = values.FindRuntimeByPatch(key);
      const f = r && typeof r === 'object' && 'fileVer' in r ? r.fileVer : r;
      if (!f) return null;
      try { fileParts(f); return fv(f.major, f.minor, f.build, f.revision); } catch (_) { return null; }
    }
    return Object.prototype.hasOwnProperty.call(RUNTIME, key) ? RUNTIME[key] : null;
  }
  // Runtime.hpp comment: "1.03 -> 1.0.3, 1.10 -> 1.1.0". Hotfix product versions are not documented -> null.
  function semverOf(p) {
    if (!p || p.hotfix) return null;
    const [maj, min] = p.patch.split('.');
    return Object.freeze({major:+maj, minor:+min[0], patch:+min[1], prerelease:Object.freeze({type:0, number:0})});
  }

  // Mod members are refused before any host access: CyberMP does not document them. Same lists as
  // tools/gen-mpclasses-catalog.cjs MOD_STATICS/MOD_CLASSES (Codeware ed211b95, TweakXL 4ba1ac07, ArchiveXL 341ebd5a,
  // pinned in MOD_SOURCES there) and src/game-facades.js MOD_GETTERS. ScriptGameInstance.GetSystemRequestsHandler is
  // @addMethod(GameInstance) in Codeware scripts/UI/inkSystemRequestsHandler.reds.
  const MOD_GETTERS = new Set(['ResourceDepot','InkSystem','SystemRequestsHandler','DynamicEntitySystem','OpenWorldSystem',
    'StaticEntitySystem','WorldStateSystem','CallbackSystem','ScriptableServiceContainer']);
  const INK_REFS = 'Border Cache Canvas Circle Flex Grid HorizontalPanel Image Mask Rectangle ScrollArea Shape Text UniformGrid VerticalPanel Video VirtualCompound';
  const MOD_STATIC_MEMBERS = new Map([
    ['ScriptGameInstance', [...MOD_GETTERS].map(n => 'Get' + n)], ['EngineTime', ['GetFrequency','FromTicks','ToTicks']],
    ['entEntityID', ['FromHash','ToHash']], ['gamePersistentID', ['ForEntity','ForComponent','ToHash']],
    ['physicsTraceResult', ['GetHitObject','GetHitEntity']], ['inkWidgetLibraryReference', ['Create']], ['inkWidgetReference', ['Create','Set']],
    ...INK_REFS.split(' ').map(n => ['ink' + n + 'WidgetReference', ['Create']]),
    ['GenericMessageNotification', ['Show','ShowInput']], ['meshMeshAppearance', ['SetMesh','ResetMaterialCache']],
    ['inkWidgetLibraryResourceWrapper', ['Create','SetPath']], ['gamedataTDBIDHelper', ['FromNumber']],
    ['gamedataTweakDBInterface', ['GetFlat','GetRecord','GetRecords','GetRecordCount','GetRecordByIndex','GetRecordIDs']]
  ].map(([k, v]) => [k, new Set(v)]));
  // MOD_CLASSES names of the generator, plus ScriptableEnv (derives from ScriptableService); tests check they stay equal.
  const MOD_CLASS_KEYS = new Set(('CallbackSystem CallbackSystemEvent CallbackSystemHandler CallbackSystemTarget AxisInputEvent ' +
    'EntityBuilderEvent EntityComponentEvent EntityLifecycleEvent GameSessionEvent inkWidgetSpawnEvent ' +
    'KeyInputEvent ResourceEvent VehicleLightControlEvent ComponentTarget DynamicEntityTarget EntityTarget ' +
    'inkWidgetTarget InputTarget ResourceTarget StaticEntityTarget ResourceDepot ResourceHelper ResourceAsyncRef ' +
    'ResourceRef ResourceToken SoundBanksJson SoundBankEntry ResetSecuritySystemNetwork JobGroup JobQueue ' +
    'EntityBuilderAppearanceWrapper EntityBuilderTemplateWrapper EntityBuilderWrapper Codeware Reflection ' +
    'ReflectionClass ReflectionBitfield ReflectionConst ReflectionEnum ReflectionFunc ReflectionMemberFunc ' +
    'ReflectionStaticFunc ReflectionProp ReflectionType ScriptableService ScriptableServiceContainer ' +
    'ScriptableServiceContainerState StackTraceEntry inkComponent inkKeyInputEvent inkLayerWrapper inkSystem ' +
    'CommunityEntryWrapper CommunityWrapper DynamicEntityEvent DynamicEntitySpec DynamicEntityState ' +
    'DynamicEntitySystem DynamicEntitySystemPS WorldNodeSetupWrapper OpenWorldActivityRequest ' +
    'OpenWorldActivityState OpenWorldSystem PopulationSpawnerWrapper StaticEntitySpec StaticEntitySystem ' +
    'WorldStateSystem TweakDBManager TweakDBBatch ScriptableTweak TweakXL ArchiveXL PuppetStateSystem ScriptableEnv').split(' '));
  const modGetter = name => { if (MOD_GETTERS.has(name)) throw Error('Mod-provided getter refused (not documented by CyberMP): ScriptGameInstance.Get' + name); };
  // Identity check of a host target against the class objects under mp.game named above (MpClasses keys,
  // https://docs.cyber.mp/reference/client/api/global/mpclient/). Property reads only, done once, never a host call.
  let modTargets = null;
  const peek = k => { try { const v = game?.[k]; return hostRef(v) ? v : null; } catch (_) { return null; } };
  function refuseModTarget(target, name) {
    if (!modTargets) {
      modTargets = new Map();
      for (const cls of [...MOD_STATIC_MEMBERS.keys(), ...MOD_CLASS_KEYS]) { const v = peek(cls); if (v && !modTargets.has(v)) modTargets.set(v, cls); }
    }
    const cls = modTargets.get(target);
    if (cls === undefined) return;
    if (MOD_STATIC_MEMBERS.get(cls)?.has(name)) throw Error('Mod-provided static refused (not documented by CyberMP): ' + cls + '.' + name);
    if (MOD_CLASS_KEYS.has(cls)) throw Error('Mod-provided MpClasses entry refused (not documented by CyberMP): ' + cls);
  }

  let stopped = false;
  let version = null, versionStatus = client ? 'unresolved' : 'unavailable';
  // Default probe (versionProbes null): new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion(), vanilla
  // members only (client-types inkMenuScenario/inkISystemRequestsHandler; Codeware merely calls GetSystemRequestsHandler in
  // scripts/UI/inkSystemRequestsHandler.reds and adds only fields to the handler, scripts/Base/Addons/inkISystemRequestsHandler.reds).
  // The Codeware static ScriptGameInstance.GetSystemRequestsHandler stays refused. No documented CyberMP API returns the game
  // version, so the probe is host-gated. An embedder array replaces the default ([] = no probe); each chain starts at
  // ScriptGameInstance and its first step is checked against MOD_GETTERS. Nothing resolved -> status 'failed'.
  const defaultProbe = versionProbes === null || versionProbes === undefined;
  if (!defaultProbe && !Array.isArray(versionProbes)) throw Error('Invalid game version probes');
  const probes = (defaultProbe ? [] : versionProbes).map(p => {
    if (!Array.isArray(p) || !p.length || p.length > 8) throw Error('Invalid game version probe');
    const chain = Object.freeze(Array.from(p, nativeName));
    if (chain[0].startsWith('Get')) modGetter(chain[0].slice(3));
    return chain;
  });
  const gameVersion = Object.freeze({
    get: () => version,
    status: () => versionStatus,
    resolve() {
      if (!client) return null; // The server has no game process.
      if (version) return version;
      requireStage(LOADED);
      let raw = null;
      if (defaultProbe) {
        try {
          if (typeof game?.inkMenuScenario !== 'function') throw Error('CyberMP API unavailable: inkMenuScenario');
          // new mp.game.X() constructors of MpClasses: https://docs.cyber.mp/reference/client/api/global/mpclient/
          const scenario = new game.inkMenuScenario();
          // Vanilla inkMenuScenario.GetSystemRequestsHandler and inkISystemRequestsHandler.GetGameVersion (client-types), DOC.natives
          const handler = syncResult(call(scenario, 'GetSystemRequestsHandler', [], DOC.natives));
          if (!hostRef(handler)) throw Error('Unexpected host result: GetSystemRequestsHandler');
          const v = syncResult(call(handler, 'GetGameVersion', [], DOC.natives));
          if (typeof v === 'string' && v.length && v.length <= 64) raw = v;
        } catch (_) { /* default probe missing or failed: 'failed' unless an embedder chain answers */ }
      }
      for (const chain of raw === null ? probes : []) {
        try {
          // Embedder-supplied chain: ScriptGameInstance getters and game script methods reached through the documented
          // generic native access (https://docs.cyber.mp/reference/client/working-with-game-natives/). Missing/failing -> 'failed'.
          let owner = game?.ScriptGameInstance;
          for (const step of chain) owner = syncResult(call(owner, step, [], DOC.natives));
          if (typeof owner === 'string' && owner.length && owner.length <= 64) { raw = owner; break; }
        } catch (_) { /* probe missing or failed: try the next one */ }
      }
      if (raw === null) { versionStatus = 'failed'; return null; }
      const p = parsePatch(raw);
      version = Object.freeze({raw, patch:p ? p.patch + (p.hotfix ? ' hotfix ' + p.hotfix : '') : null, fileVer:p ? lookupRuntime(p) : null, semver:semverOf(p)});
      versionStatus = 'resolved';
      return version;
    },
    // PluginSystem.cpp: INDEPENDENT skips the check, otherwise the plugin runtime must equal the image FileVer.
    // App.cpp refuses games below RUNTIME_VERSION_2_50; CyberMP keeps loading INDEPENDENT plugins (adapted).
    evaluate(pluginRuntime) {
      fileParts(pluginRuntime);
      if (compareFile(pluginRuntime, INDEPENDENT) === 0) return Object.freeze({compatible:true, reason:'runtime independent'});
      if (!version || !version.fileVer) return Object.freeze({compatible:null, reason:'game version unknown'});
      if (compareFile(version.fileVer, RUNTIME_2_50) < 0) return Object.freeze({compatible:false, reason:'game below 2.50'});
      return compareFile(pluginRuntime, version.fileVer) === 0
        ? Object.freeze({compatible:true, reason:'runtime matches game'})
        : Object.freeze({compatible:false, reason:'runtime does not match game'});
    },
    // v1 Sdk::runtime shape (const SemVer*); core.js returns it as sdk.runtimeVersion.
    sdkRuntimeSemVer: () => version ? version.semver : null,
    RUNTIME, RUNTIME_VERSION_2_50:RUNTIME_2_50, RUNTIME_VERSION_INDEPENDENT:INDEPENDENT, parsePatch
  });

  // Every flag is an accessor that reads the host when it is read. CyberMP binds mp.game.TweakDB at onTweak and the game
  // classes and globals (ScriptGameInstance, inkMenuScenario, ...) at onInit (DOC.lifecycle: "onInit - Game classes
  // bound"), also when the resource restarts in a loaded world; only the bridge helpers exist when the script starts.
  // Measured on a real client (game 2.5): a value computed here once stayed false for scriptGameInstance and tweakDB
  // although the calls worked after the world loaded. A flag is therefore false before its stage and true afterwards.
  const liveFlags = defs => {
    const flags = {};
    for (const [name, get] of Object.entries(defs)) Object.defineProperty(flags, name, {enumerable:true, get});
    return Object.freeze(flags);
  };
  const capabilities = liveFlags({
    gameCalls: () => client && hostRef(game),
    scriptGameInstance: () => client && hostRef(game?.ScriptGameInstance),
    variants: () => client && has(game, 'toVariant') && has(game, 'fromVariant'),
    localVariants: () => !!rtti && (has(rtti, 'GetType') || has(rtti, 'Validate')),
    nativeFunctionBinding: () => client && has(game, 'override'),
    systemUpdate: () => client && has(mp, 'setTick') && has(mp, 'clearTick'),
    launchParameters: () => client && (has(mp, 'getLauncherSettings') || has(mp, 'getLauncherSettingsJSON')),
    tweakDB: () => client && ['getFlat','getRecord','getRecords','query','setFlat','setFlats','setFlatNoUpdate','updateRecord','createRecord'].every(n => has(game?.TweakDB, n)),
    // 'deferred' once a probe can run: an embedder chain, or the default probe when the inkMenuScenario class is bound.
    gameVersion: () => client && (probes.length > 0 || (defaultProbe && typeof game?.inkMenuScenario === 'function')) ? 'deferred' : false
  });

  // Cleanup tracking: a manual unregister also removes its entry from entry.cleanups.
  const track = (entry, fn) => {
    const cleanup = () => fn();
    entry.cleanups.push(cleanup);
    return () => { const i = entry.cleanups.indexOf(cleanup); if (i >= 0) entry.cleanups.splice(i, 1); return fn(); };
  };

  // ---- SystemUpdate: one mp.setTick per runtime drives every registration. ----
  const UPDATE_LIMIT = 512, UPDATE_LIMIT_PER_PLUGIN = 128;
  const perPlugin = new WeakMap();
  const updates = new Set();
  let tickId = null, frame = 0, lastTimer = null, serial = 0;
  function startTick() {
    if (tickId !== null) return;
    frame = 0; lastTimer = null;
    // https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
    tickId = call(mp, 'setTick', [onTick], DOC.setTick);
  }
  function stopTick() {
    if (tickId === null) return;
    const id = tickId; tickId = null;
    // https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick
    call(mp, 'clearTick', [id], DOC.clearTick);
  }
  const order = (a, b) => a.group - b.group || a.stage - b.stage || a.bucket - b.bucket || a.serial - b.serial;
  function onTick() {
    if (stopped || !updates.size) return;
    frame++;
    let deltaMs = null;
    if (has(mp, 'getTimer')) {
      // https://docs.cyber.mp/reference/client/api/global/mpclient/#gettimer
      const now = call(mp, 'getTimer', [], DOC.timer);
      if (typeof now === 'number' && Number.isFinite(now)) { deltaMs = lastTimer === null ? null : now - lastTimer; lastTimer = now; }
    }
    for (const r of [...updates].sort(order)) {
      if (!updates.has(r) || stopped) continue;
      const info = r.bucket < 0 ? Object.freeze({frame, deltaMs}) : Object.freeze({frame, deltaMs, bucket:r.bucket, stage:r.stage});
      try { syncResult(r.fn(info), 'Async SystemUpdate callback not supported'); }
      catch (e) { report(r.entry, 'SystemUpdate', e); }
    }
  }
  function addUpdate(entry, spec, fn) {
    syncFn(fn, 'SystemUpdate callback');
    const base = {entry, fn, serial:++serial};
    let regs;
    if (Number.isInteger(spec)) {
      if (spec < 0 || spec >= UpdateTickGroup.Unknown) throw Error('Invalid UpdateTickGroup');
      regs = [{...base, group:spec, stage:-1, bucket:-1}];
    } else if (spec && typeof spec === 'object' && Number.isInteger(spec.buckets) && Number.isInteger(spec.stage)) {
      if (spec.buckets < 1 || spec.buckets > UpdateBucketMask.Everything) throw Error('Invalid UpdateBucketMask');
      if (spec.stage < 0 || spec.stage >= UpdateBucketStage.Unknown) throw Error('Invalid UpdateBucketStage');
      regs = [0, 1, 2].filter(b => spec.buckets & (1 << b)).map(b => ({...base, group:UpdateTickGroup.Buckets, stage:spec.stage, bucket:b}));
    } else throw Error('Expected UpdateTickGroup or {buckets, stage}');
    const mine = perPlugin.get(entry) || 0;
    if (updates.size + regs.length > UPDATE_LIMIT) throw Error('SystemUpdate registration limit');
    if (mine + regs.length > UPDATE_LIMIT_PER_PLUGIN) throw Error('SystemUpdate per-plugin registration limit');
    for (const r of regs) updates.add(r);
    try { startTick(); } catch (e) { for (const r of regs) updates.delete(r); throw e; }
    perPlugin.set(entry, mine + regs.length);
    let live = true;
    return track(entry, () => {
      if (!live) return false;
      live = false;
      for (const r of regs) updates.delete(r);
      perPlugin.set(entry, Math.max(0, (perPlugin.get(entry) || 0) - regs.length));
      if (!updates.size) stopTick();
      return true;
    });
  }

  // ---- Native function binding over mp.game.override; slots stay inert after unload. ----
  const slots = new Map();
  function bindSlot(entry, key, cls, method, binding, installOverride, onStage) {
    let slot = slots.get(key);
    if (slot?.binding) throw Error('Native function already registered: ' + cls + '.' + method);
    const fresh = !slot;
    if (fresh) { slot = {binding:null, installed:false, remove:null, dequeue:null}; slots.set(key, slot); }
    slot.binding = binding;
    const unbind = () => {
      if (slot.binding !== binding) return false;
      slot.binding = null;
      if (typeof slot.remove === 'function') { const r = slot.remove; slot.remove = null; if (slots.get(key) === slot) slots.delete(key); r(); }
      else if (!slot.installed) {
        if (typeof slot.dequeue === 'function') { const d = slot.dequeue; slot.dequeue = null; d(); }
        if (slots.get(key) === slot) slots.delete(key);
      }
      return true;
    };
    if (!fresh) return track(entry, unbind);
    const callback = (...args) => {
      const b = slot.binding;
      if (!stopped && b) return b(args);
      const wrapped = args.pop();
      if (typeof wrapped !== 'function') throw Error('Missing wrapped method');
      return wrapped(...(binding.isStatic ? args : args.slice(1)));
    };
    if (typeof installOverride === 'function') {
      try {
        const r = installOverride(entry, cls, method, callback);
        slot.installed = true;
        if (typeof r === 'function') slot.remove = r;
      } catch (e) { slots.delete(key); throw e; }
    } else {
      const install = () => {
        slot.dequeue = null;
        if (!slot.binding || stopped) { if (!slot.installed && slots.get(key) === slot) slots.delete(key); return; }
        // https://docs.cyber.mp/guides/client/overrides/ (register in onInit)
        call(game, 'override', [cls, method, callback], DOC.override);
        slot.installed = true;
      };
      let ready = false;
      try { requireStage(INIT); ready = true; } catch (_) { /* defer to onInit */ }
      try {
        if (ready) install();
        else if (typeof onStage === 'function') { const d = onStage('onInit', install); if (typeof d === 'function') slot.dequeue = d; }
        else throw Error('CyberMP API unavailable: onInit');
      } catch (e) { slots.delete(key); throw e; }
    }
    return track(entry, unbind);
  }

  const clientOnly = () => { throw Error('Game natives are client-only'); };
  const localVariants = new WeakSet();
  // Plain-data copy taken before validation, so the validated value is exactly what gets frozen.
  // Rejects accessors, functions, symbols, undefined, bigint, non-finite numbers, non-plain prototypes, holes and cycles.
  function plainCopy(v, depth = 0, path = new Set()) {
    const bad = () => { throw Error('Local variant value must be plain data'); };
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : bad();
    if (typeof v !== 'object' || depth > 32 || path.has(v)) bad();
    const isArray = Array.isArray(v);
    const proto = Object.getPrototypeOf(v);
    if (!isArray && proto !== null && Object.getPrototypeOf(proto) !== null) bad();
    const keys = Reflect.ownKeys(v);
    if (keys.length > 4097) bad();
    path.add(v);
    const out = isArray ? [] : {};
    for (const k of keys) {
      if (typeof k !== 'string') bad();
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (!d || !('value' in d)) bad();
      if (isArray && k === 'length') continue;
      if (!d.enumerable || blocked.has(k) || (isArray && !/^(0|[1-9][0-9]*)$/.test(k))) bad();
      Object.defineProperty(out, k, {value:plainCopy(d.value, depth + 1, path), enumerable:true, writable:true, configurable:true});
    }
    if (isArray && Object.keys(out).length !== out.length) bad();
    path.delete(v);
    return out;
  }
  function makeLocalVariant(typeName, input) {
    if (typeof typeName !== 'string' || !typeName.length || typeName.length > 140) throw Error('Invalid type name');
    if (!rtti) throw Error('Local RTTI unavailable');
    const deepFreeze = o => { if (o && typeof o === 'object') { for (const v of Object.values(o)) deepFreeze(v); Object.freeze(o); } return o; };
    const value = deepFreeze(plainCopy(input)); // frozen before validation: the validated value is the stored value
    let ok;
    if (has(rtti, 'GetType')) {
      const t = rtti.GetType(typeName);
      ok = has(t, 'IsValid') ? t.IsValid(value) === true : has(rtti, 'Validate') ? rtti.Validate(typeName, value) === true : null;
    } else if (has(rtti, 'Validate')) ok = rtti.Validate(typeName, value) === true;
    if (ok === null || ok === undefined) throw Error('Local RTTI unavailable');
    if (!ok) throw Error('Invalid value for ' + typeName);
    const v = Object.freeze({typeName, value, local:true});
    localVariants.add(v);
    return v;
  }
  const recordBaseHash = typeName => {
    if (typeof typeName !== 'string' || !typeName.length || typeName.length > 256) throw Error('Invalid record type name');
    if (!has(hashing, 'Murmur3_32')) throw Error('Hashing unavailable');
    return hashing.Murmur3_32(typeName); // TweakDB-inl.hpp: CreateTDBRecord(aBaseMurmur3 = Murmur3 of record type name).
  };
  const undocumented = ['AddQuery','ReplaceQuery','AddFlat','AddFlats','RemoveFlat','RemoveRecord','CreateFlatValue','AddGroupTag','ReplaceGroupTag','HasGroupTag'];
  // GetDefaultFlatValue: SDK default-constructor values from src/engine-layouts.js FlatValues (pure, both sides), not values
  // read from the game (TweakDB::defaultValues is process memory). Without that module it throws, never guesses.
  const defaultFlat = has(flatValues, 'GetDefaultFlatValue') ? flatValues.GetDefaultFlatValue : null;
  const getDefaultFlatValue = typeName => {
    if (!defaultFlat) throw Error('TweakDB.GetDefaultFlatValue unavailable: engine layouts not bundled');
    return defaultFlat(typeName);
  };
  const SAVE_HOOKS = ['OnGameSave','OnGameLoad','OnGamePaused','OnGameResumed','OnStreamingWorldLoaded','OnBeforeGameSave','OnAfterGameSave','OnGameRestored','OnGamePrepared','IsSavingLocked'];
  const SYSTEM_HOOKS = ['OnInitialize','OnWorldAttached','OnAfterWorldAttach','OnBeforeWorldDetach','OnWorldDetached','OnAfterWorldDetach','OnUninitialize','OnUpdate'];
  const updateConstants = {UpdateTickGroup, UpdateBucketEnum, UpdateBucketMask, UpdateBucketStage};

  function serverFacade(entry, requireActive) {
    const deny = () => { requireActive(); clientOnly(); };
    const tweak = {Get:deny, RecordBaseHash:n => { requireActive(); return recordBaseHash(n); }};
    for (const n of ['GetFlatValue','GetValue','TryGetValue','GetRecord','TryGetRecord','GetRecordsByType','Query','TryQuery','CreateRecord','UpdateRecord','SetFlat','SetFlats','SetFlatNoUpdate']) tweak[n] = deny;
    for (const n of undocumented) tweak[n] = () => { throw Error('TweakDB.' + n + ' unavailable: not documented by CyberMP'); };
    tweak.HasQuery = deny;
    tweak.GetDefaultFlatValue = n => { requireActive(); return getDefaultFlatValue(n); };
    const launch = () => { throw Error('LaunchParameters are client-only on CyberMP'); };
    return Object.freeze({
      side, capabilities,
      ExecuteGlobalFunction:deny, ExecuteFunction:deny, ExecuteStaticFunction:deny, GetClass:deny, New:deny,
      ScriptGameInstance:Object.freeze({Get:deny, GetSystem:deny, GetSingleton:deny}),
      Variant:Object.freeze({ToVariant:deny, FromVariant:deny,
        Local:(t, v) => { requireActive(); return makeLocalVariant(t, v); },
        IsLocal:v => localVariants.has(v),
        Extract:v => { requireActive(); if (localVariants.has(v)) return v.value; clientOnly(); }}),
      RegisterNativeFunction:deny, RegisterClassFunction:deny,
      SystemUpdate:Object.freeze({...updateConstants, Register:deny}),
      GameSystem:Object.freeze({Define:deny}),
      LaunchParameters:Object.freeze({Get:launch, Has:launch, GetValue:launch}),
      TweakDB:Object.freeze(tweak),
      gameVersion
    });
  }

  function forPlugin(entry, requireActive, opts = {}) {
    if (!entry || !Array.isArray(entry.cleanups) || typeof requireActive !== 'function') throw Error('Invalid plugin entry');
    if (!client) return serverFacade(entry, requireActive);
    const live = () => { requireActive(); if (stopped) throw Error('Game natives stopped'); };
    const gate = list => { live(); requireStage(list); };
    const onStage = opts.onStage, installOverride = opts.installOverride;

    // NativeDB globals start with an uppercase letter; the lowercase CyberMP helpers (override, observe*, onInit,
    // onTweak, toVariant, getSingleton, ...) and the namespace members below are not globals and stay behind their own APIs.
    const notGlobals = new Set(['ScriptGameInstance','TweakDB']);
    function ExecuteGlobalFunction(name, ...args) {
      live(); nativeName(name);
      if (!/^[A-Z]/.test(name) || notGlobals.has(name)) throw Error('Not a NativeDB global function: ' + name);
      if (!preload.has(name)) requireStage(LOADED);
      // Globals named as in NativeDB: https://docs.cyber.mp/reference/client/api/global/mpgame/
      return syncResult(call(game, name, args, DOC.mpgame));
    }
    function ExecuteFunction(target, name, ...args) {
      gate(LOADED); nativeName(name);
      // Static calls on mp.game.<Class> (MpClasses: https://docs.cyber.mp/reference/client/api/global/mpclient/) go through
      // ExecuteStaticFunction in src/natives-classes.js, which checks them against the client-types 2.7.1 catalog.
      if (typeof target === 'string') throw Error('ExecuteFunction(className): use ExecuteStaticFunction for static class calls');
      if (!hostRef(target)) throw Error('Expected host object');
      if (target === game) throw Error('Use ExecuteGlobalFunction for mp.game members');
      refuseModTarget(target, name);
      // Instance methods on host objects (e.g. player.GetEntityID()): https://docs.cyber.mp/reference/client/working-with-game-natives/
      return syncResult(call(target, name, args, DOC.natives));
    }
    // Class objects and constructors under mp.game are documented (MpClasses, new mp.game.X(...) in the guides); they are
    // served by src/natives-classes.js. core.js replaces these placeholders; they only throw when that module is not wired.
    function ExecuteStaticFunction() { live(); throw Error('ExecuteStaticFunction unavailable: natives-classes not wired'); }
    function GetClass() { live(); throw Error('GetClass unavailable: natives-classes not wired'); }
    function New() { live(); throw Error('New unavailable: natives-classes not wired'); }
    const sgi = Object.freeze({
      Get() {
        gate(LOADED);
        const s = game?.ScriptGameInstance; // https://docs.cyber.mp/reference/client/api/global/mpgame/
        if (!hostRef(s)) throw Error('CyberMP API unavailable: ScriptGameInstance');
        return s;
      },
      GetSystem(name) {
        gate(LOADED); nativeName(name); modGetter(name);
        const s = game?.ScriptGameInstance;
        // ScriptGameInstance.Get<Name>(): https://docs.cyber.mp/reference/client/working-with-game-natives/
        // No getSingleton fallback: a class singleton is not a GameInstance system (use GetSingleton explicitly).
        return syncResult(call(s, 'Get' + name, [], DOC.natives));
      },
      GetSingleton(name) {
        gate(INIT); nativeName(name);
        // https://docs.cyber.mp/reference/client/api/global/mpgame/#getsingleton
        return syncResult(call(game, 'getSingleton', [name], DOC.singleton));
      }
    });
    const variant = Object.freeze({
      ToVariant(value, typeName) {
        gate(TWEAK);
        if (typeof typeName !== 'string' || !typeName.length || typeName.length > 140) throw Error('Invalid type name');
        // https://docs.cyber.mp/reference/client/api/global/mpgame/#tovariant
        return call(game, 'toVariant', [value, typeName], DOC.variant);
      },
      FromVariant(v) {
        gate(TWEAK);
        if (localVariants.has(v)) throw Error('Local variant is not an engine Variant');
        // https://docs.cyber.mp/reference/client/api/global/mpgame/#tovariant
        return call(game, 'fromVariant', [v], DOC.variant);
      },
      Local(typeName, value) { live(); return makeLocalVariant(typeName, value); },
      IsLocal: v => localVariants.has(v),
      Extract(v) { live(); return localVariants.has(v) ? v.value : variant.FromVariant(v); }
    });

    function register(spec, isStaticDefault) {
      live();
      if (!spec || typeof spec !== 'object') throw Error('Invalid native function spec');
      const cls = nativeName(spec.className);
      const method = spec.methodName;
      if (typeof method !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,127}(;[A-Za-z0-9_.:]{1,128})?$/.test(method) || blocked.has(method)) throw Error('Invalid native name');
      const isStatic = spec.static === undefined ? isStaticDefault : spec.static;
      if (typeof isStatic !== 'boolean') throw Error('static must be boolean');
      const impl = syncFn(spec.impl, 'native function');
      const params = spec.params === undefined ? null : spec.params;
      if (params !== null && (!Array.isArray(params) || params.length > 32 || params.some(p => typeof p !== 'string' || !p.length))) throw Error('Invalid params');
      const outParams = spec.outParams ?? 0;
      if (!Number.isInteger(outParams) || outParams < 0 || outParams > 16) throw Error('Invalid outParams');
      const returnType = spec.returnType ?? null;
      if (returnType !== null && (typeof returnType !== 'string' || !returnType.length)) throw Error('Invalid returnType');
      if (returnType !== null && !rtti) throw Error('Local RTTI unavailable');
      const callStub = spec.callStub === true;
      if (!installOverride && !capabilities.nativeFunctionBinding) throw Error('CyberMP API unavailable: override');
      const check = (value) => {
        if (returnType === null) return value;
        const result = outParams ? (Array.isArray(value) && value.length === outParams + 1 ? value[0] : undefined) : value;
        if (outParams && result === undefined) throw Error('Native function must return [result, ...outs]');
        makeLocalVariant(returnType, result);
        return value;
      };
      const binding = args => {
        try {
          const wrapped = args.pop();
          const self = isStatic ? undefined : args.shift();
          if (params && args.length !== params.length) throw Error('Native function argument count mismatch');
          if (callStub) {
            if (typeof wrapped !== 'function') throw Error('Missing wrapped method');
            wrapped(...args);
          }
          const value = syncResult(isStatic ? impl(...args) : impl(self, ...args), 'Async native function not supported');
          return check(value);
        } catch (e) { report(entry, 'NativeFunction', e); throw e; }
      };
      binding.isStatic = isStatic;
      return bindSlot(entry, JSON.stringify([cls, method]), cls, method, binding, installOverride, onStage);
    }

    const systemUpdate = Object.freeze({...updateConstants, Register(spec, fn) { live(); return addUpdate(entry, spec, fn); }});

    function DefineGameSystem(def) {
      live();
      if (!def || typeof def !== 'object') throw Error('Invalid IGameSystem definition');
      for (const k of Object.keys(def)) {
        if (SAVE_HOOKS.includes(k)) throw Error('IGameSystem save/pause hooks are not GameSystem members (OnStreamingWorldLoaded, OnGamePaused/OnGameResumed and IsSavingLocked: sdk.facades.saveHooks; save/restore hooks blocked)');
        if (!SYSTEM_HOOKS.includes(k) && k !== 'tickGroup') throw Error('Unknown IGameSystem member: ' + k);
      }
      const hooks = {};
      for (const k of SYSTEM_HOOKS) if (def[k] !== undefined) hooks[k] = syncFn(def[k], 'IGameSystem.' + k);
      const tickGroup = def.tickGroup ?? UpdateTickGroup.FrameBegin;
      if (hooks.OnUpdate && !Number.isInteger(tickGroup)) throw Error('Invalid UpdateTickGroup');
      if (hooks.OnUpdate && !capabilities.systemUpdate) throw Error('CyberMP API unavailable: setTick');
      if (typeof onStage !== 'function') throw Error('Game stage registration unavailable');
      const invoke = k => {
        try { syncResult(hooks[k]?.call(def), 'IGameSystem callbacks must be synchronous'); return true; }
        catch (e) { report(entry, 'GameSystem.' + k, e); return false; }
      };
      let initialized = false, attached = false, offUpdate = null, gone = false;
      const dequeue = [];
      const alive = () => { if (gone || stopped) return false; try { requireActive(); return true; } catch (_) { return false; } };
      const onInitialize = () => { if (alive()) initialized = invoke('OnInitialize'); };
      const onAttach = () => {
        if (!alive()) return;
        attached = true;
        if (!invoke('OnWorldAttached')) return;
        invoke('OnAfterWorldAttach');
        if (hooks.OnUpdate && alive()) {
          try { offUpdate = addUpdate(entry, tickGroup, info => hooks.OnUpdate.call(def, info)); }
          catch (e) { report(entry, 'GameSystem.OnUpdate', e); }
        }
      };
      // Cleanups run in reverse: detach before uninitialize (plugin unload / resourceStop).
      entry.cleanups.push(() => { if (initialized) { initialized = false; invoke('OnUninitialize'); } });
      entry.cleanups.push(() => {
        gone = true;
        for (const d of dequeue.splice(0)) { try { d(); } catch (_) {} }
        if (offUpdate) { const off = offUpdate; offUpdate = null; off(); }
        if (!attached) return;
        attached = false;
        invoke('OnBeforeWorldDetach'); invoke('OnWorldDetached'); invoke('OnAfterWorldDetach');
      });
      // Lifecycle stages: https://docs.cyber.mp/guides/client/lifecycle/
      // A stage already reached runs now (core queueStage throws "Stage already dispatched"); a later one is queued.
      const schedule = (stage, reached, fn) => {
        let now = false;
        try { requireStage(reached); now = true; } catch (_) { /* not reached yet: queue */ }
        if (now) { fn(); return; }
        const d = onStage(stage, fn);
        if (typeof d === 'function') dequeue.push(d);
      };
      try {
        schedule('onInit', INIT, onInitialize);
        schedule('onGameLoaded', LOADED, onAttach);
      } catch (e) {
        gone = true;
        for (const d of dequeue.splice(0)) { try { d(); } catch (_) {} }
        throw e;
      }
      return true;
    }

    function readLauncher() {
      live();
      let text;
      if (has(mp, 'getLauncherSettings')) {
        // https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettings
        const v = call(mp, 'getLauncherSettings', [], DOC.launcher);
        text = JSON.stringify(v === undefined ? null : v);
      } else {
        // https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettingsjson
        text = call(mp, 'getLauncherSettingsJSON', [], DOC.launcherJSON);
        if (typeof text !== 'string') throw Error('Invalid launcher settings');
      }
      if (typeof text !== 'string' || text.length > 65536) throw Error('Launcher settings exceed 64 KiB');
      const freeze = o => { if (o && typeof o === 'object') { for (const v of Object.values(o)) freeze(v); Object.freeze(o); } return o; };
      return freeze(JSON.parse(text));
    }
    const launchKey = k => { if (typeof k !== 'string' || !k.length || k.length > 128) throw Error('Invalid launch parameter key'); return k; };
    const launchParameters = Object.freeze({
      Get: readLauncher,
      Has(key) { launchKey(key); const s = readLauncher(); return !!s && typeof s === 'object' && Object.prototype.hasOwnProperty.call(s, key); },
      GetValue(key) { launchKey(key); const s = readLauncher(); return s && typeof s === 'object' && Object.prototype.hasOwnProperty.call(s, key) ? s[key] : undefined; }
    });

    const tdb = () => game?.TweakDB;
    // All TweakDB members: https://docs.cyber.mp/reference/client/api/natives/tweakdb/
    const tweakCall = (method, args) => { gate(TWEAK); idString(args[0]); return syncResult(call(tdb(), method, args, DOC.tweak)); };
    const tryCall = (method, id) => {
      gate(TWEAK); idString(id);
      if (!has(tdb(), method)) throw Error('CyberMP API unavailable: ' + method);
      try { const value = syncResult(call(tdb(), method, [id], DOC.tweak)); return Object.freeze({ok:value !== null && value !== undefined, value:value ?? null}); }
      catch (_) { return Object.freeze({ok:false, value:null}); }
    };
    const tweak = {
      GetFlatValue: id => tweakCall('getFlat', [id]),
      GetValue: id => tweakCall('getFlat', [id]),
      TryGetValue: id => tryCall('getFlat', id),
      GetRecord: id => tweakCall('getRecord', [id]),
      TryGetRecord: id => tryCall('getRecord', id),
      GetRecordsByType: typeName => tweakCall('getRecords', [typeName]),
      Query: id => tweakCall('query', [id]),
      TryQuery: id => tryCall('query', id),
      // HasQuery from the documented query(): a non-empty result proves the query exists. An empty or failed result cannot
      // tell an empty query from a missing one, so it throws instead of answering false (no setQuery/hasQuery in CyberMP).
      HasQuery(id) {
        const r = tweakCall('query', [id]);
        if (!Array.isArray(r)) throw Error('Unexpected host result: query');
        if (r.length) return true;
        throw Error('TweakDB.HasQuery unknown: query returned no ids (empty or missing query)');
      },
      // createRecord(key, typeName): the CyberMP Lua reference documents TweakDB:CreateRecord(recordId, typeName) and a separate
      // CloneRecord; the JS interface only has createRecord. On a real client (game 2.5) the full engine type name
      // ("gamedataConsumableItem_Record") is accepted, the short name and the path of an existing record return false.
      CreateRecord(id, typeName) { if (typeof typeName !== 'string' || !typeName.length) throw Error('Expected record type name'); return tweakCall('createRecord', [id, typeName]); },
      UpdateRecord: id => tweakCall('updateRecord', [id]),
      SetFlat: (id, value) => tweakCall('setFlat', [id, value]),
      SetFlats(id, list) { if (!Array.isArray(list)) throw Error('Expected array for setFlats'); return tweakCall('setFlats', [id, list]); },
      SetFlatNoUpdate: (id, value) => tweakCall('setFlatNoUpdate', [id, value]),
      RecordBaseHash: n => { live(); return recordBaseHash(n); }
    };
    for (const n of undocumented) tweak[n] = () => { throw Error('TweakDB.' + n + ' unavailable: not documented by CyberMP'); };
    tweak.GetDefaultFlatValue = n => { live(); return getDefaultFlatValue(n); };
    tweak.Get = () => { gate(TWEAK); if (!hostRef(tdb())) throw Error('CyberMP API unavailable: TweakDB'); return frozenTweak; };
    const frozenTweak = Object.freeze(tweak);

    return Object.freeze({
      side, capabilities,
      ExecuteGlobalFunction, ExecuteFunction, ExecuteStaticFunction, GetClass, New,
      ScriptGameInstance:sgi, Variant:variant,
      RegisterNativeFunction: spec => register(spec, true),
      RegisterClassFunction: spec => register(spec, false),
      SystemUpdate:systemUpdate,
      GameSystem:Object.freeze({Define:DefineGameSystem}),
      LaunchParameters:launchParameters,
      TweakDB:frozenTweak,
      gameVersion
    });
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    updates.clear();
    try { stopTick(); } catch (_) { tickId = null; }
    for (const slot of slots.values()) { slot.binding = null; if (typeof slot.remove === 'function') { try { slot.remove(); } catch (_) {} } }
    slots.clear();
  }

  return Object.freeze({
    forPlugin, capabilities, gameVersion, stop,
    diagnostics: () => ({capabilities:{...capabilities, gameVersion:versionStatus === 'resolved' && !!version?.fileVer}, gameVersion:versionStatus, version, updates:updates.size, nativeFunctions:[...slots.values()].filter(s => s.binding).length, ticking:tickId !== null})
  });
}
