// Facades over host handles reached through documented CyberMP natives (client only).
// Source-level adaptation of RED4ext.SDK physics Trace, CGameEngine (read-only view plus client Terminate), the gamesystem
// interfaces, the IGameSystem streaming and pause hooks, entEntity, inkWidget and ISerializable. No layouts, no addresses.
// Every host access goes through call(). Each call site cites a docs.cyber.mp page, or the vanilla game script member
// reached through the documented generic native access (names as in NativeDB, https://nativedb.red4ext.com/, which the
// natives guide prescribes; signatures checked against @cybermp/client-types@2.7.1 out/game.d.ts, MIT).
function createGameFacades({side, mp, report, requireStage, allowTerminate=false}) {
  if (!['client','server'].includes(side)) throw Error('Invalid game facades side');
  if (typeof report !== 'function' || typeof requireStage !== 'function') throw Error('Invalid game facades wiring');
  if (typeof allowTerminate !== 'boolean') throw Error('allowTerminate must be boolean');
  const DOC = Object.freeze({
    natives:'https://docs.cyber.mp/reference/client/working-with-game-natives/',
    mpgame:'https://docs.cyber.mp/reference/client/api/global/mpgame/',
    mpclient:'https://docs.cyber.mp/reference/client/api/global/mpclient/',
    resolution:'https://docs.cyber.mp/reference/client/api/global/mpgame/#getdisplayresolution',
    teleport:'https://docs.cyber.mp/guides/client/teleporting-player/',
    requests:'https://docs.cyber.mp/reference/client/api/natives/extended__inkisystemrequestshandler/',
    loading:'https://docs.cyber.mp/reference/client/api/natives/loadingscreensystem/',
    entity:'https://docs.cyber.mp/reference/client/api/natives/extended__ententity/',
    setTick:'https://docs.cyber.mp/reference/client/api/global/mpclient/#settick',
    clearTick:'https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick',
    types:'https://unpkg.com/@cybermp/client-types@2.7.1/precomputed/game.d.ts'
  });
  const client = side === 'client';
  const game = client ? mp?.game : null;
  const has = (o, n) => typeof o?.[n] === 'function';
  const hostRef = v => (v !== null && typeof v === 'object') || typeof v === 'function';
  // The single host access helper. docUrl is attached to the error for diagnostics.
  function call(owner, name, args, docUrl) {
    if (typeof owner?.[name] !== 'function') { const e = Error('CyberMP API unavailable: ' + name); e.docUrl = docUrl; throw e; }
    const r = owner[name](...args);
    if (r && typeof r.then === 'function') { Promise.resolve(r).catch(() => {}); throw Error('Async native result not supported: ' + name); }
    return r;
  }
  const bad = name => { throw Error('Unexpected host result: ' + name); };
  const asyncKinds = ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'];
  const syncFn = (fn, what) => { if (typeof fn !== 'function' || asyncKinds.includes(fn.constructor?.name)) throw Error('Invalid synchronous ' + what); return fn; };
  const blocked = new Set(['constructor','prototype','__proto__','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__']);
  const className = (n, dots) => {
    if (typeof n !== 'string' || !(dots ? /^[A-Za-z_][A-Za-z0-9_.]{0,255}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,127}$/).test(n) || blocked.has(n)) throw Error('Invalid class name');
    return n;
  };
  const cname = (v, what) => { if (typeof v !== 'string' || !v.length || v.length > 256 || /[\x00-\x1f]/.test(v)) throw Error('Invalid ' + what); return v; };
  const num = (v, what) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw Error('Invalid ' + what); return v; };
  const vec = (v, keys, what) => { if (!hostRef(v)) throw Error('Invalid ' + what); const o = {}; for (const k of keys) o[k] = num(v[k], what + '.' + k); return o; };
  const readVec = (v, keys, what) => { let o; try { o = vec(v, keys, what); } catch (_) { bad(what); } return Object.freeze(o); };
  const boolR = (r, n) => typeof r === 'boolean' ? r : bad(n);
  const strR = (r, n) => typeof r === 'string' ? r : bad(n);
  const refR = (r, n) => hostRef(r) ? r : bad(n);
  const optRef = (r, n) => r === null || r === undefined ? null : refR(r, n);
  const LOADED = ['onGameLoaded'];
  const sgi = () => game?.ScriptGameInstance; // https://docs.cyber.mp/reference/client/working-with-game-natives/

  // RED4ext.SDK GameEngine.hpp EEngineState and docs.cyber.mp enums/eloadingscreenstate, copied value for value.
  const EEngineState = Object.freeze({Idle:0, BaseInitialization:1, Initialization:2, Running:3});
  const ELoadingScreenState = Object.freeze({Started:1, Loading:2, PreEnded:3, Hidden:4});
  // Scripting/Natives/physicsTraceResult.hpp: 12 named fields; the host exposes 3 (client-types physicsTraceResult).
  const TRACE_FIELDS = Object.freeze(['position','normal','material','transform','unk40','proxyID','actorIndex','shapeIndex','distance','flags','proxyType','simulationType']);
  const TRACE_HOST_FIELDS = Object.freeze(['position','normal','material']);
  // Mod-provided members are refused: CyberMP does not document them (tools/gen-mpclasses-catalog.cjs MOD_STATICS/MOD_CLASSES,
  // read from https://github.com/psiberx/cp2077-codeware/tree/ed211b95ddf5a91b0bad8c0da21ba2887b6dcca4). In particular
  // ScriptGameInstance.GetSystemRequestsHandler is @addMethod(GameInstance) in Codeware scripts/UI/inkSystemRequestsHandler.reds
  // and stays refused. inkISystemRequestsHandler is reached without it, see requests() below.
  const MOD_GETTERS = new Set(['ResourceDepot','InkSystem','SystemRequestsHandler','DynamicEntitySystem','OpenWorldSystem',
    'StaticEntitySystem','WorldStateSystem','CallbackSystem','ScriptableServiceContainer']);
  const MOD_SYSTEM_TYPES = new Set(['CallbackSystem','ResourceDepot','ScriptableServiceContainer','inkSystem','DynamicEntitySystem',
    'OpenWorldSystem','StaticEntitySystem','WorldStateSystem','PuppetStateSystem']);
  // Scripting/Natives/gameIGameSystem.hpp hooks, split by what CyberMP lets us observe.
  const HOOKS_ADAPTED = Object.freeze(['OnStreamingWorldLoaded']);
  const HOOKS_PAUSE = Object.freeze(['OnGamePaused','OnGameResumed']); // host-gated: IsGamePaused polled through requests()
  const HOOKS_BLOCKED = Object.freeze(['OnBeforeGameSave','OnAfterGameSave','OnGameRestored','OnGamePrepared']);
  const PAUSE_POLL_FRAMES = 10; // IsGamePaused is read on every 10th tick: up to 10 frames of latency, one host object per read
  const HOOKS_IMPOSSIBLE = Object.freeze(['OnGameSave','OnGameLoad']);
  // inkWidget Get*/Set* pairs present in client-types inkWidget (s CName, n float, b bool, v Vector2, m inkMargin, c HDRColor, e enum).
  const WIDGET_PAIRS = Object.freeze({Name:'s',Opacity:'n',Visible:'b',Width:'n',Height:'n',Size:'v',Translation:'v',Rotation:'n',Scale:'v',Shear:'v',
    AnchorPoint:'v',RenderTransformPivot:'v',Margin:'m',Padding:'m',TintColor:'c',Anchor:'e',HAlign:'e',VAlign:'e',SizeRule:'e',SizeCoefficient:'n',
    FitToContent:'b',Interactive:'b',AffectsLayoutWhenHidden:'b',State:'s'});
  const VKEYS = {v:['x','y'], m:['left','top','right','bottom'], c:['Red','Green','Blue','Alpha']};
  const getterOf = k => (k === 'Visible' || k === 'Interactive' ? 'Is' : 'Get') + k;

  // Every flag is an accessor that reads the host when it is read. CyberMP binds the game classes and globals
  // (ScriptGameInstance, inkMenuScenario, Vector4, IsEP1, ...) at onInit (https://docs.cyber.mp/guides/client/lifecycle/:
  // "onInit - Game classes bound"), also when the resource restarts in a loaded world; when the script starts only the
  // bridge helpers and mp.setTick exist. Measured on a real client (game 2.5): values computed here once stayed false for
  // trace, engineGlobals, gameSystems, pauseEvents and savingLock although the calls worked after the world loaded.
  const ticks = () => client && has(mp, 'setTick') && has(mp, 'clearTick');
  // Constructor present; the handler and its methods are checked on each use (natives only after the world loads).
  const scenarioCtor = () => client && typeof game?.inkMenuScenario === 'function';
  const liveFlags = defs => {
    const flags = {};
    for (const [name, get] of Object.entries(defs)) Object.defineProperty(flags, name, {enumerable:true, get});
    return Object.freeze(flags);
  };
  const capabilities = liveFlags({
    trace: () => client && has(sgi(), 'GetSpatialQueriesSystem') && typeof game?.Vector4 === 'function',
    engineGlobals: () => client && ['IsEP1','IsFinal','GetGameInstanceFromEngine'].every(n => has(game, n)),
    engineTime: () => client && ['GetEngineTime','GetSimTime','GetFrameNumber'].every(n => has(sgi(), n)),
    displayResolution: () => client && has(game, 'getDisplayResolution'),
    terminate: () => scenarioCtor() && allowTerminate,
    mainMenu: () => scenarioCtor(),
    gameSystems: () => client && hostRef(sgi()),
    scriptableSystems: () => client && has(sgi(), 'GetScriptableSystemsContainer'),
    pauseEvents: () => ticks() && scenarioCtor(),
    streamingWorldLoaded: () => ticks(),
    savingLock: () => client && has(sgi(), 'IsSavingLocked'),
    entities: () => client && hostRef(game),
    widgets: () => client && hostRef(game),
    serialization: () => client && hostRef(game)
  });
  // True once the stage that binds the game classes was dispatched: only then does a missing class mean "not there".
  const classesBound = () => { try { requireStage(['onInit', 'onGameLoaded']); return true; } catch (_) { return false; } };

  let stopped = false;
  let terminating = false; // latched after a successful ExitGame request, never reset
  // inkISystemRequestsHandler without the Codeware getter: new mp.game.inkMenuScenario().GetSystemRequestsHandler().
  // inkMenuScenario is a vanilla MpClasses entry (client-types out/game.d.ts `class inkMenuScenario extends IScriptable` and the
  // MpClasses key) and GetSystemRequestsHandler a vanilla native member of it: Codeware only calls it, in the body of its static
  // (scripts/UI/inkSystemRequestsHandler.reds: return new inkMenuScenario().GetSystemRequestsHandler()), and neither Codeware,
  // TweakXL nor ArchiveXL declare it. ExitGame/IsGamePaused/StartMainMenu are not added by Codeware either
  // (scripts/Base/Addons/inkISystemRequestsHandler.reds only adds fields). The lifetime of a scenario created from JS is not
  // documented, so nothing is cached: every use builds a new scenario and re-reads the handler (host-gated).
  function requests() {
    if (typeof game?.inkMenuScenario !== 'function') { const e = Error('CyberMP API unavailable: inkMenuScenario'); e.docUrl = DOC.mpclient; throw e; }
    // new mp.game.X() constructors of MpClasses (game: MpGame & MpGlobals & MpClasses): DOC.mpclient, DOC.teleport
    const scenario = refR(new game.inkMenuScenario(), 'inkMenuScenario');
    // Vanilla inkMenuScenario.GetSystemRequestsHandler -> wref<inkISystemRequestsHandler> (client-types), DOC.natives
    return refR(call(scenario, 'GetSystemRequestsHandler', [], DOC.natives), 'GetSystemRequestsHandler');
  }
  const engineState = () => {
    if (!client) return null;
    // Derived from the CyberMP lifecycle stages (https://docs.cyber.mp/guides/client/lifecycle/), not read from the engine.
    // Stages are sticky (core never forgets one), so the value only goes up: a return to the main menu is not seen.
    for (const [stage, v] of [['onGameLoaded', 3], ['onInit', 2], ['onTweak', 1]]) { try { requireStage([stage]); return v; } catch (_) { /* not reached */ } }
    return null;
  };

  // ---- Streaming and pause watchers: one mp.setTick per runtime polls the host while a watcher exists. ----
  const WATCH_LIMIT = 512, WATCH_LIMIT_PER_PLUGIN = 64;
  const watchers = new Set(), perPlugin = new WeakMap();
  let tickId = null, frame = 0;
  // pause.status is idle | active | failed here; diagnostics() reports 'unavailable' while idle without the host members.
  const pause = {status:'idle', paused:null}, stream = {status:'idle', state:null};
  const kindCount = kind => { let n = 0; for (const w of watchers) if (w.kind === kind) n++; return n; };
  function emit(kind, hook, onlyInitial) {
    for (const w of [...watchers]) {
      if (stopped || !watchers.has(w) || w.kind !== kind || w.hook !== hook || (onlyInitial && !w.initial)) continue;
      w.initial = false;
      if (!w.alive()) continue;
      try { const r = w.fn(Object.freeze({hook, frame})); if (r && typeof r.then === 'function') { Promise.resolve(r).catch(() => {}); throw Error('Async SaveHooks callback not supported'); } }
      catch (e) { report(w.entry, 'SaveHooks.' + hook, e); }
    }
  }
  function fail(state, kind, phase, e) {
    state.status = 'failed';
    const seen = new Set();
    for (const w of watchers) if (w.kind === kind && !seen.has(w.entry)) { seen.add(w.entry); report(w.entry, phase, e); }
  }
  function pollStream() {
    let state;
    try {
      const s = sgi();
      if (!has(s, 'GetLoadingScreenSystem')) {
        // No LoadingScreenSystem: only the onGameLoaded stage is known, later loads are not observable.
        if (stream.status !== 'stage-only') { stream.status = 'stage-only'; emit('stream', 'OnStreamingWorldLoaded', true); }
        return;
      }
      // https://docs.cyber.mp/reference/client/api/natives/loadingscreensystem/ (GetLoadingScreenSystem, GetLoadingScreenState)
      const lss = refR(call(s, 'GetLoadingScreenSystem', [], DOC.loading), 'GetLoadingScreenSystem');
      state = call(lss, 'GetLoadingScreenState', [], DOC.loading);
      if (!Object.values(ELoadingScreenState).includes(state)) bad('GetLoadingScreenState');
    } catch (e) { fail(stream, 'stream', 'SaveHooks.GetLoadingScreenState', e); return; }
    const hidden = state === ELoadingScreenState.Hidden, first = stream.state === null;
    const was = stream.state;
    stream.status = 'active'; stream.state = state;
    if (first) { if (hidden) emit('stream', 'OnStreamingWorldLoaded', true); return; }
    if (hidden && was !== ELoadingScreenState.Hidden) emit('stream', 'OnStreamingWorldLoaded', false);
  }
  // Edge detection on IsGamePaused: the first read sets the baseline (no event), each later change emits one hook.
  function pollPause() {
    let paused;
    try {
      // Vanilla inkISystemRequestsHandler.IsGamePaused (client-types), generic native access: DOC.natives
      paused = call(requests(), 'IsGamePaused', [], DOC.natives);
      if (typeof paused !== 'boolean') bad('IsGamePaused');
    } catch (e) { fail(pause, 'pause', 'SaveHooks.IsGamePaused', e); return; }
    const was = pause.paused;
    pause.status = 'active'; pause.paused = paused;
    if (was !== null && was !== paused) emit('pause', paused ? 'OnGamePaused' : 'OnGameResumed', false);
  }
  function onTick() {
    if (stopped || !watchers.size) return;
    try { requireStage(LOADED); } catch (_) { return; } // natives only after the world loads (DOC.natives)
    frame++;
    if (stream.status !== 'failed' && kindCount('stream')) pollStream();
    if (pause.status !== 'failed' && kindCount('pause') && (pause.paused === null || frame % PAUSE_POLL_FRAMES === 0)) pollPause();
  }
  function startTick() {
    if (tickId !== null) return;
    // https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
    tickId = call(mp, 'setTick', [onTick], DOC.setTick);
  }
  function stopTick() {
    if (tickId === null) return;
    const id = tickId; tickId = null;
    // https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick
    call(mp, 'clearTick', [id], DOC.clearTick);
  }
  function addWatcher(entry, alive, hook, fn) {
    const isPause = HOOKS_PAUSE.includes(hook);
    if (!isPause && hook !== 'OnStreamingWorldLoaded') throw Error('Unknown IGameSystem hook: ' + hook);
    const kind = isPause ? 'pause' : 'stream', state = isPause ? pause : stream;
    if (!capabilities.streamingWorldLoaded) throw Error('CyberMP API unavailable: setTick');
    // The inkMenuScenario class is bound at onInit. Before that stage its absence says nothing, so a pause watcher
    // registered early (in Main, as upstream systems register their hooks) is accepted and the first poll after the world
    // loads decides: a constructor still missing then fails the pause state and is reported to every observer.
    if (isPause && classesBound() && !capabilities.pauseEvents) throw Error('CyberMP API unavailable: inkMenuScenario');
    if (state.status === 'failed') throw Error('SaveHooks.' + hook + ' unavailable: host polling failed');
    const mine = perPlugin.get(entry) || 0;
    if (watchers.size >= WATCH_LIMIT) throw Error('SaveHooks registration limit');
    if (mine >= WATCH_LIMIT_PER_PLUGIN) throw Error('SaveHooks per-plugin registration limit');
    let loaded = false;
    try { requireStage(LOADED); loaded = true; } catch (_) { /* before the world loads */ }
    // A watcher registered before the world loaded receives the first load; later ones only see subsequent loads.
    const w = {entry, alive, hook, kind, fn, initial:!isPause && !loaded};
    if (!kindCount(kind)) { if (isPause) { pause.paused = null; pause.status = 'idle'; } else if (stream.status !== 'stage-only') stream.state = null; }
    watchers.add(w);
    try { startTick(); } catch (e) { watchers.delete(w); throw e; }
    perPlugin.set(entry, mine + 1);
    let on = true;
    const remove = () => {
      if (!on) return false;
      on = false; watchers.delete(w);
      perPlugin.set(entry, Math.max(0, (perPlugin.get(entry) || 0) - 1));
      if (!watchers.size) { try { stopTick(); } catch (_) { tickId = null; } }
      return true;
    };
    entry.cleanups.push(remove);
    return () => { const i = entry.cleanups.indexOf(remove); if (i >= 0) entry.cleanups.splice(i, 1); return remove(); };
  }

  const clientOnly = () => { throw Error('Game facades are client-only'); };
  const constants = {EEngineState, ELoadingScreenState, TRACE_FIELDS, TRACE_HOST_FIELDS, HOOKS_ADAPTED, HOOKS_PAUSE, HOOKS_BLOCKED, HOOKS_IMPOSSIBLE, WIDGET_PAIRS, PAUSE_POLL_FRAMES};

  function serverFacade(requireActive) {
    const deny = () => { requireActive(); clientOnly(); };
    const fill = names => Object.freeze(Object.fromEntries(names.map(n => [n, deny])));
    return Object.freeze({
      side, capabilities, constants:Object.freeze(constants),
      physics:Object.freeze({Trace:deny, FIELDS:TRACE_FIELDS, HOST_FIELDS:TRACE_HOST_FIELDS}),
      gameengine:Object.freeze({EEngineState, GetEngineState:() => { requireActive(); return null; },
        ...fill(['Get','IsEP1','IsFinal','GetGameInstance','GetEngineTime','GetSimTime','GetFrameNumber','GetDisplayResolution','Terminate','StartMainMenu'])}),
      gamesystem:fill(['GetSystem','HasSystem','GetSystemByType','GetScriptableSystem','Define']),
      saveHooks:Object.freeze({ELoadingScreenState, ADAPTED:HOOKS_ADAPTED, HOST:HOOKS_PAUSE, BLOCKED:HOOKS_BLOCKED, IMPOSSIBLE:HOOKS_IMPOSSIBLE, On:deny, IsSavingLocked:deny, IsGamePaused:deny}),
      entity:fill(['Wrap','IsEntity']), ink:Object.freeze({PAIRS:WIDGET_PAIRS, Wrap:deny, FromController:deny}),
      serialization:fill(['GetClassName','IsA','IsExactlyA','PostLoad','Clone'])
    });
  }

  function forPlugin(entry, requireActive) {
    if (!entry || !Array.isArray(entry.cleanups) || typeof requireActive !== 'function') throw Error('Invalid plugin entry');
    if (!client) return serverFacade(requireActive);
    const live = () => { requireActive(); if (stopped) throw Error('Game facades stopped'); };
    const gate = () => { live(); requireStage(LOADED); }; // "Always wait until the world is loaded": DOC.natives
    const alive = () => { if (stopped) return false; try { requireActive(); return true; } catch (_) { return false; } };
    // Vanilla IScriptable.IsA / IsExactlyA / GetClassName (client-types IScriptable), generic native access: DOC.natives
    const isA = (h, cls) => boolR(call(h, 'IsA', [cls], DOC.natives), 'IsA');
    const kindOf = (h, classes, what) => {
      if (!hostRef(h)) throw Error('Expected ' + what + ' handle');
      if (!has(h, 'IsA') || !classes.some(c => isA(h, c))) throw Error('Not a ' + classes[0] + ' handle');
      return h;
    };

    // ---- sdk.physics.Trace ----
    const point = (v, what) => vec(v, ['x','y','z'], what);
    function Trace(start, end, filter) {
      gate();
      const a = point(start, 'start'), b = point(end, 'end');
      if (!filter || typeof filter !== 'object') throw Error('Expected trace filter');
      if (filter.queryFilter !== undefined || filter.queryPreset !== undefined) throw Error('Trace query filters unavailable: not covered by this facade');
      const byGroup = filter.collisionGroup !== undefined, byPreset = filter.collisionPreset !== undefined;
      if (byGroup === byPreset) throw Error('Trace needs exactly one of collisionGroup or collisionPreset');
      const name = cname(byGroup ? filter.collisionGroup : filter.collisionPreset, byGroup ? 'collision group' : 'collision preset');
      const flags = ['staticOnly','dynamicOnly'].map(k => { const v = filter[k] ?? false; if (typeof v !== 'boolean') throw Error(k + ' must be boolean'); return v; });
      if (flags[0] && flags[1]) throw Error('staticOnly and dynamicOnly are exclusive');
      // new mp.game.Vector4(x, y, z, 1.0): https://docs.cyber.mp/guides/client/teleporting-player/
      if (typeof game?.Vector4 !== 'function') { const e = Error('CyberMP API unavailable: Vector4'); e.docUrl = DOC.teleport; throw e; }
      const v4 = p => new game.Vector4(p.x, p.y, p.z, 1.0);
      // Vanilla ScriptGameInstance.GetSpatialQueriesSystem (client-types ScriptGameInstance), DOC.natives
      const sqs = refR(call(sgi(), 'GetSpatialQueriesSystem', [], DOC.natives), 'GetSpatialQueriesSystem');
      const method = byGroup ? 'SyncRaycastByCollisionGroup' : 'SyncRaycastByCollisionPreset';
      // Vanilla gameSpatialQueriesSystem.SyncRaycastByCollisionGroup/Preset -> [Bool, physicsTraceResult] (client-types), DOC.natives
      const r = call(sqs, method, [v4(a), v4(b), name, flags[0], flags[1]], DOC.natives);
      if (!Array.isArray(r) || r.length < 2 || typeof r[0] !== 'boolean') bad(method);
      if (!r[0]) return Object.freeze({hit:false, result:null, derivedDistance:null, source:method});
      if (!hostRef(r[1])) bad(method);
      const position = readVec(r[1].position, ['x','y','z'], method + '.position');
      const normal = readVec(r[1].normal, ['x','y','z'], method + '.normal');
      // client-types physicsTraceResult.material: string (CName); an absent field is null, any other shape fails closed.
      const mat = r[1].material;
      const material = mat === null || mat === undefined ? null : typeof mat === 'string' ? mat : bad(method + '.material');
      const result = {};
      for (const f of TRACE_FIELDS) result[f] = null;
      Object.assign(result, {position, normal, material});
      // Euclidean start->hit distance computed locally; TraceResult.distance stays null (not exposed by the host).
      const derivedDistance = Math.hypot(position.x - a.x, position.y - a.y, position.z - a.z);
      return Object.freeze({hit:true, result:Object.freeze(result), derivedDistance, source:method});
    }

    // ---- sdk.gameengine (read-only facade) and Terminate ----
    // client-types declare EngineTime as an opaque class; the SDK EngineTime counts QueryPerformanceCounter ticks.
    // A plain number could be ticks or seconds, so it is returned only as raw (seconds:null), never reinterpreted.
    const seconds = raw => {
      if (!hostRef(raw) || !has(game?.EngineTime, 'ToFloat')) return null;
      // Vanilla static EngineTime.ToFloat(self) on the MpClasses entry (game: MpGame & MpGlobals & MpClasses, DOC.mpclient)
      try { const s = call(game.EngineTime, 'ToFloat', [raw], DOC.mpclient); return typeof s === 'number' && Number.isFinite(s) ? s : null; }
      catch (_) { return null; }
    };
    const time = name => {
      gate();
      // Vanilla ScriptGameInstance.GetEngineTime / GetSimTime (client-types ScriptGameInstance), DOC.natives
      const raw = call(sgi(), name, [], DOC.natives);
      if (!hostRef(raw) && !(typeof raw === 'number' && Number.isFinite(raw)) && !(typeof raw === 'bigint' && raw >= 0n)) bad(name);
      return Object.freeze({raw, seconds:seconds(raw)});
    };
    const gameengine = {
      EEngineState,
      // Globals named as in NativeDB (client-types MpGlobals IsEP1/IsFinal/GetGameInstanceFromEngine): DOC.mpgame
      IsEP1() { gate(); return boolR(call(game, 'IsEP1', [], DOC.mpgame), 'IsEP1'); },
      IsFinal() { gate(); return boolR(call(game, 'IsFinal', [], DOC.mpgame), 'IsFinal'); },
      GetGameInstance() { gate(); return refR(call(game, 'GetGameInstanceFromEngine', [], DOC.mpgame), 'GetGameInstanceFromEngine'); },
      GetEngineTime: () => time('GetEngineTime'),
      GetSimTime: () => time('GetSimTime'),
      GetFrameNumber() {
        gate();
        // Vanilla ScriptGameInstance.GetFrameNumber (client-types ScriptGameInstance), DOC.natives
        const r = call(sgi(), 'GetFrameNumber', [], DOC.natives);
        if ((typeof r === 'number' && Number.isSafeInteger(r) && r >= 0) || (typeof r === 'bigint' && r >= 0n)) return r;
        return bad('GetFrameNumber');
      },
      GetDisplayResolution() {
        live();
        // https://docs.cyber.mp/reference/client/api/global/mpgame/#getdisplayresolution -> [width, height]
        const r = call(game, 'getDisplayResolution', [], DOC.resolution);
        if (!Array.isArray(r) || r.length !== 2 || !r.every(x => Number.isSafeInteger(x) && x > 0)) bad('getDisplayResolution');
        return Object.freeze({width:r[0], height:r[1]});
      },
      GetEngineState() { live(); return engineState(); },
      // Snapshot: a field is null when its host read is unavailable or failed (each getter above throws instead).
      Get() {
        live();
        const read = fn => { try { return fn(); } catch (_) { return null; } };
        return Object.freeze({engineState:engineState(), terminating, isEP1:read(gameengine.IsEP1), isFinal:read(gameengine.IsFinal),
          frameNumber:read(gameengine.GetFrameNumber), engineTime:read(gameengine.GetEngineTime), simTime:read(gameengine.GetSimTime),
          displayResolution:read(gameengine.GetDisplayResolution)});
      },
      Terminate(exitStatus) {
        live();
        if (!allowTerminate) throw Error('Terminate disabled: runtime opt-in allowTerminate is off');
        // ExitGame takes no argument: an exit status would be dropped, so it is refused (sdk.gameengine.Terminate.ExitStatus).
        if (exitStatus !== undefined) throw Error('Terminate exit status unavailable: ExitGame takes none');
        if (terminating) throw Error('Terminate already requested');
        gate();
        // Vanilla inkISystemRequestsHandler.ExitGame (client-types), generic native access: DOC.natives
        call(requests(), 'ExitGame', [], DOC.natives);
        terminating = true;
      },
      StartMainMenu() {
        gate();
        // CyberMP extension: https://docs.cyber.mp/reference/client/api/natives/extended__inkisystemrequestshandler/
        call(requests(), 'StartMainMenu', [], DOC.requests);
      }
    };

    // ---- sdk.gamesystem.Interfaces (parts 1-2; part 3 blocked) ----
    const notSystems = new Set(['ScriptGameInstance','TweakDB']);
    const modGetter = name => { if (MOD_GETTERS.has(name)) throw Error('Mod-provided getter refused (not documented by CyberMP): ScriptGameInstance.Get' + name); };
    const sysOnly = (v, what) => {
      if (v === null || typeof v !== 'object' || !has(v, 'IsA') || !isA(v, 'gameIGameSystem')) throw Error('Not a game system instance: ' + what);
      return v;
    };
    const gamesystem = {
      GetSystem(name) {
        gate(); className(name); modGetter(name);
        // ScriptGameInstance.Get<Name>(): https://docs.cyber.mp/reference/client/working-with-game-natives/
        const r = optRef(call(sgi(), 'Get' + name, [], DOC.natives), 'Get' + name);
        // Non-system getters (GetPlaythroughTime, GetEntityList...) are refused: use sdk.natives for them. Mod getters
        // (MOD_GETTERS) are refused there too (src/game-natives.js).
        return r === null ? null : sysOnly(r, name);
      },
      HasSystem(name) { gate(); className(name); modGetter(name); return has(sgi(), 'Get' + name); },
      GetSystemByType(typeName) {
        gate(); className(typeName);
        if (notSystems.has(typeName)) throw Error('Not a game system type: ' + typeName);
        if (MOD_SYSTEM_TYPES.has(typeName)) throw Error('Mod-provided MpClasses entry refused (not documented by CyberMP): ' + typeName);
        // mp.game.<SystemType> instance entries of MpClasses (game: MpGame & MpGlobals & MpClasses): DOC.mpclient
        return sysOnly(game[typeName], typeName);
      },
      GetScriptableSystem(name) {
        gate(); className(name, true);
        // Vanilla ScriptGameInstance.GetScriptableSystemsContainer (client-types ScriptGameInstance), DOC.natives
        const c = refR(call(sgi(), 'GetScriptableSystemsContainer', [], DOC.natives), 'GetScriptableSystemsContainer');
        // gameScriptableSystemsContainer.Get(systemName): client-types precomputed/game.d.ts (DOC.types)
        return optRef(call(c, 'Get', [name], DOC.types), 'ScriptableSystemsContainer.Get');
      },
      Define() { live(); throw Error('Plugin-defined game systems unavailable: needs an undocumented .redscripts ScriptableSystem stub'); }
    };

    // ---- sdk.natives.IGameSystem.SaveHooks (streaming adapted, pause host-gated) ----
    const saveHooks = {
      ELoadingScreenState, ADAPTED:HOOKS_ADAPTED, HOST:HOOKS_PAUSE, BLOCKED:HOOKS_BLOCKED, IMPOSSIBLE:HOOKS_IMPOSSIBLE,
      On(hook, fn) {
        live();
        if (HOOKS_BLOCKED.includes(hook)) throw Error('IGameSystem.' + hook + ' unavailable: CyberMP documents no save/restore event');
        if (HOOKS_IMPOSSIBLE.includes(hook)) throw Error('IGameSystem.' + hook + ' unavailable: the engine save stream is not reachable');
        if (hook === 'IsSavingLocked') throw Error('IsSavingLocked is a query: use saveHooks.IsSavingLocked()');
        if (!HOOKS_ADAPTED.includes(hook) && !HOOKS_PAUSE.includes(hook)) throw Error('Unknown IGameSystem hook: ' + hook);
        return addWatcher(entry, alive, hook, syncFn(fn, 'SaveHooks.' + hook));
      },
      IsSavingLocked() {
        gate();
        // Vanilla static ScriptGameInstance.IsSavingLocked() -> [Bool, gameSaveLock[]] (client-types), DOC.natives
        const r = call(sgi(), 'IsSavingLocked', [], DOC.natives);
        if (!Array.isArray(r) || r.length < 2 || typeof r[0] !== 'boolean' || !Array.isArray(r[1])) bad('IsSavingLocked');
        return Object.freeze({locked:r[0], lockCount:r[1].length});
      },
      IsGamePaused() {
        gate();
        // Vanilla inkISystemRequestsHandler.IsGamePaused (client-types), generic native access: DOC.natives
        return boolR(call(requests(), 'IsGamePaused', [], DOC.natives), 'IsGamePaused');
      }
    };

    // ---- sdk.entity.Entity ----
    const tagList = tags => {
      if (!Array.isArray(tags) || !tags.length || tags.length > 64) throw Error('Expected visual tag array');
      return tags.map(t => cname(t, 'visual tag'));
    };
    function wrapEntity(h) {
      gate(); kindOf(h, ['entEntity'], 'entity');
      // Instance methods on host objects (e.g. player.GetEntityID()): https://docs.cyber.mp/reference/client/working-with-game-natives/
      const m = (name, args, check, doc = DOC.natives) => { gate(); const r = call(h, name, args, doc); return check ? check(r, name) : r; };
      return Object.freeze({
        Unwrap() { live(); return h; },
        GetEntityID: () => m('GetEntityID', [], (r, n) => r === null || r === undefined ? bad(n) : r),
        GetCurrentAppearanceName: () => m('GetCurrentAppearanceName', [], strR),
        GetWorldTransform: () => m('GetWorldTransform', [], refR),
        IsAttached: () => m('IsAttached', [], boolR),
        MatchVisualTag(tag) { cname(tag, 'visual tag'); return m('MatchVisualTag', [tag], boolR); },
        MatchVisualTags(tags) { const list = tagList(tags); return m('MatchVisualTags', [list], boolR); },
        // player.QueueEvent(new mp.game.ForceCloseHubMenuEvent()): https://docs.cyber.mp/guides/client/teleporting-player/
        QueueEvent(evt) { gate(); kindOf(evt, ['redEvent'], 'event'); m('QueueEvent', [evt]); },
        // CyberMP extensions of entEntity: https://docs.cyber.mp/reference/client/api/natives/extended__ententity/
        GetMorphWeights: () => m('GetMorphWeights', [], (r, n) => Array.isArray(r) ? r : bad(n), DOC.entity),
        ReassembleWithComponents(list) {
          live();
          if (!Array.isArray(list) || list.length > 256 || list.some(c => !hostRef(c))) throw Error('Expected component handles');
          m('ReassembleWithComponents', [list], null, DOC.entity);
        },
        TeleportPed(position, rotation) {
          live();
          const args = [point(position, 'position')];
          if (rotation !== undefined) args.push(vec(rotation, ['pitch','roll','yaw'], 'rotation'));
          m('TeleportPed', args, null, DOC.entity);
        }
      });
    }
    const entity = {
      Wrap: wrapEntity,
      IsEntity(h) { gate(); return hostRef(h) && has(h, 'IsA') && isA(h, 'entEntity'); }
    };

    // ---- sdk.ink.Widgets ----
    const inValue = (kind, v, what) => {
      if (kind === 's') return cname(v, what);
      if (kind === 'n') return num(v, what);
      if (kind === 'b') { if (typeof v !== 'boolean') throw Error('Invalid ' + what); return v; }
      if (kind === 'e') { if (!Number.isInteger(v) || v < 0 || v > 255) throw Error('Invalid ' + what); return v; }
      return vec(v, VKEYS[kind], what); // Bridge rule 1: vectors pass as objects (DOC.natives)
    };
    const outValue = (kind, r, what) => {
      if (kind === 's') return strR(r, what);
      if (kind === 'n') return typeof r === 'number' && Number.isFinite(r) ? r : bad(what);
      if (kind === 'b') return boolR(r, what);
      if (kind === 'e') return Number.isInteger(r) ? r : bad(what);
      return readVec(r, VKEYS[kind], what);
    };
    function wrapWidget(w) {
      if (w === null || w === undefined) return null;
      kindOf(w, ['inkWidget'], 'widget');
      // Vanilla inkWidget / inkCompoundWidget methods (client-types), generic native access: DOC.natives
      const m = (name, args, check) => { gate(); const r = call(w, name, args, DOC.natives); return check ? check(r, name) : r; };
      const out = {Unwrap() { live(); return w; }};
      for (const [k, kind] of Object.entries(WIDGET_PAIRS)) {
        const g = getterOf(k);
        out[g] = () => m(g, [], (r, n) => outValue(kind, r, n));
        out['Set' + k] = v => { live(); m('Set' + k, [inValue(kind, v, k)]); };
      }
      out.GetParentWidget = () => wrapWidget(m('GetParentWidget', [], optRef));
      if (isA(w, 'inkCompoundWidget')) {
        out.GetNumChildren = () => m('GetNumChildren', [], (r, n) => Number.isSafeInteger(r) && r >= 0 ? r : bad(n));
        out.GetWidgetByIndex = i => { live(); if (!Number.isSafeInteger(i) || i < 0) throw Error('Invalid widget index'); return wrapWidget(m('GetWidgetByIndex', [i], optRef)); };
        out.GetWidgetByPath = path => { live(); return wrapWidget(m('GetWidgetByPathName', [cname(path, 'widget path')], optRef)); };
      }
      return Object.freeze(out);
    }
    const ink = {
      PAIRS: WIDGET_PAIRS,
      Wrap(w) { gate(); if (w === null || w === undefined) throw Error('Expected widget handle'); return wrapWidget(w); },
      // `self` of an observe/override callback (https://docs.cyber.mp/guides/client/observes/): game or logic controller.
      FromController(self) {
        gate(); kindOf(self, ['inkIWidgetController','inkWidgetLogicController'], 'controller');
        // Vanilla inkIWidgetController / inkWidgetLogicController GetRootWidget, GetRootCompoundWidget, GetWidget (client-types), DOC.natives
        const m = (name, args) => { gate(); return optRef(call(self, name, args, DOC.natives), name); };
        return Object.freeze({
          Unwrap() { live(); return self; },
          GetRootWidget: () => wrapWidget(m('GetRootWidget', [])),
          GetRootCompoundWidget: () => wrapWidget(m('GetRootCompoundWidget', [])),
          GetWidget(path) { live(); return wrapWidget(m('GetWidget', [cname(path, 'widget path')])); }
        });
      }
    };

    // ---- sdk.serialization.ISerializable (live handles; PostLoad/Clone blocked) ----
    const scriptable = h => { if (!hostRef(h) || !has(h, 'GetClassName')) throw Error('Expected IScriptable handle'); return h; };
    const serialization = {
      GetClassName(h) {
        gate(); scriptable(h);
        // Vanilla IScriptable.GetClassName (client-types IScriptable), DOC.natives
        const r = call(h, 'GetClassName', [], DOC.natives);
        return typeof r === 'string' && r.length ? r : bad('GetClassName');
      },
      IsA(h, cls) { gate(); scriptable(h); return isA(h, className(cls)); },
      // Vanilla IScriptable.IsExactlyA (client-types IScriptable), DOC.natives
      IsExactlyA(h, cls) { gate(); scriptable(h); return boolR(call(h, 'IsExactlyA', [className(cls)], DOC.natives), 'IsExactlyA'); },
      PostLoad() { live(); throw Error('ISerializable.PostLoad unavailable: no documented host API'); },
      Clone() { live(); throw Error('ISerializable.Clone unavailable: no documented host API'); }
    };

    return Object.freeze({
      side, capabilities, constants:Object.freeze(constants),
      physics:Object.freeze({Trace, FIELDS:TRACE_FIELDS, HOST_FIELDS:TRACE_HOST_FIELDS}),
      gameengine:Object.freeze(gameengine),
      gamesystem:Object.freeze(gamesystem),
      saveHooks:Object.freeze(saveHooks),
      entity:Object.freeze(entity),
      ink:Object.freeze(ink),
      serialization:Object.freeze(serialization)
    });
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    watchers.clear();
    try { stopTick(); } catch (_) { tickId = null; }
  }

  return Object.freeze({
    forPlugin, capabilities, stop, constants:Object.freeze(constants),
    diagnostics: () => ({capabilities:{...capabilities}, engineState:engineState(), terminating, watchers:watchers.size, ticking:tickId !== null,
      pause:{...pause, status:pause.status === 'idle' && !capabilities.pauseEvents ? 'unavailable' : pause.status}, stream:{...stream}})
  });
}
