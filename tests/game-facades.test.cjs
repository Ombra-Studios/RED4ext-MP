const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'src', 'game-facades.js'), 'utf8');
const createGameFacades = vm.runInNewContext(source + '\ncreateGameFacades', {console, JSON, Promise});
const plain = v => JSON.parse(JSON.stringify(v));

// Class chains used by the mock IsA (subset of the vanilla hierarchy in @cybermp/client-types).
const CHAINS = {
  PlayerPuppet:['PlayerPuppet','gameObject','entEntity','IScriptable'],
  gameSpatialQueriesSystem:['gameSpatialQueriesSystem','gameIGameSystem','IScriptable'],
  gameStatsSystem:['gameStatsSystem','gameIGameSystem','IScriptable'],
  ForceCloseHubMenuEvent:['ForceCloseHubMenuEvent','redEvent','IScriptable'],
  inkText:['inkText','inkLeafWidget','inkWidget','IScriptable'],
  inkCanvas:['inkCanvas','inkCompoundWidget','inkWidget','IScriptable'],
  SettingsMainGameController:['SettingsMainGameController','gameuiMenuGameController','inkIGameController','inkIWidgetController','IScriptable'],
  MyLogic:['MyLogic','inkWidgetLogicController','inkIWidgetLogicController','IScriptable'],
  EquipmentSystem:['EquipmentSystem','gameScriptableSystem','gameIGameSystem','IScriptable'],
  gameItemData:['gameItemData','IScriptable']
};
function scriptable(cls, props = {}) {
  return {IsA: c => CHAINS[cls].includes(c), IsExactlyA: c => c === cls, GetClassName: () => cls, ...props};
}
function widget(cls, extra = {}) {
  const st = {Name:'label', Opacity:1, Visible:true, Width:10, Height:20, Size:{x:10, y:20}, Translation:{x:0, y:0}, Rotation:0, Scale:{x:1, y:1},
    Shear:{x:0, y:0}, AnchorPoint:{x:0, y:0}, RenderTransformPivot:{x:0.5, y:0.5}, Margin:{left:0, top:0, right:0, bottom:0},
    Padding:{left:1, top:1, right:1, bottom:1}, TintColor:{Red:1, Green:1, Blue:1, Alpha:1}, Anchor:0, HAlign:0, VAlign:0, SizeRule:0,
    SizeCoefficient:1, FitToContent:false, Interactive:false, AffectsLayoutWhenHidden:false, State:'Default'};
  const calls = [];
  const w = scriptable(cls, {calls, st});
  for (const k of Object.keys(st)) {
    w[(k === 'Visible' || k === 'Interactive' ? 'Is' : 'Get') + k] = () => st[k];
    w['Set' + k] = (...a) => { calls.push(['Set' + k, ...a]); st[k] = a[0]; };
  }
  w.GetParentWidget = () => null;
  return Object.assign(w, extra);
}

function fakeMp(over = {}) {
  const ticks = new Map(); let tickSerial = 0;
  const state = {paused:false, loading:4, raycast:null, exitCalls:0, mainMenuCalls:0, lastRay:null, scenarios:0, pauseReads:0};
  const handler = {
    IsGamePaused: () => { state.pauseReads++; return state.paused; },
    ExitGame: () => { state.exitCalls++; },
    StartMainMenu: () => { state.mainMenuCalls++; }
  };
  const sqs = scriptable('gameSpatialQueriesSystem', {
    SyncRaycastByCollisionGroup: (...a) => { state.lastRay = ['group', ...a]; return state.raycast ?? [true, {position:{x:3, y:4, z:0}, normal:{x:0, y:0, z:1}, material:'concrete'}]; },
    SyncRaycastByCollisionPreset: (...a) => { state.lastRay = ['preset', ...a]; return state.raycast ?? [false, {}]; }
  });
  const equipment = scriptable('EquipmentSystem');
  const container = {Get: name => name === 'EquipmentSystem' ? equipment : null};
  const lss = {GetLoadingScreenState: () => state.loading};
  const stats = scriptable('gameStatsSystem');
  const SGI = {
    GetSpatialQueriesSystem: () => sqs,
    GetEngineTime: () => ({ticks:120, s:2}),
    GetSimTime: () => 1.5,
    GetFrameNumber: () => 77,
    GetSystemRequestsHandler: () => handler,
    GetScriptableSystemsContainer: () => container,
    IsSavingLocked: () => [true, [{}, {}]],
    GetLoadingScreenSystem: () => lss,
    GetStatsSystem: () => stats,
    GetNullSystem: () => null,
    GetBadSystem: () => 42,
    GetPlaythroughTime: () => ({ticks:9, s:0.1}),
    GetEntityList: () => [],
    ...(over.sgi || {})
  };
  const game = {
    IsEP1: () => true,
    IsFinal: () => false,
    GetGameInstanceFromEngine: () => ({gameInstance:true}),
    getDisplayResolution: () => [1920, 1080],
    Vector4: function Vector4(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; },
    EngineTime: {ToFloat: t => t.s},
    ScriptGameInstance: SGI,
    // Vanilla inkMenuScenario: a new instance reaches the system requests handler (client-types inkMenuScenario).
    inkMenuScenario: function inkMenuScenario() { state.scenarios++; this.GetSystemRequestsHandler = () => handler; },
    SpatialQueriesSystem: sqs,
    StatsSystem: stats,
    gameStatsSystem: stats,
    TweakDB: {getFlat() {}},
    gameItemData: scriptable('gameItemData'),
    ...(over.game || {})
  };
  for (const k of over.deleteGame || []) delete game[k];
  for (const k of over.deleteSgi || []) delete SGI[k];
  const mp = {
    game,
    setTick: fn => { const id = ++tickSerial; ticks.set(id, fn); return id; },
    clearTick: id => { ticks.delete(id); },
    ...(over.mp || {})
  };
  const runTicks = (n = 1) => { for (let i = 0; i < n; i++) for (const fn of [...ticks.values()]) fn(); };
  return {mp, ticks, runTicks, state, handler, sqs, SGI, game, lss};
}

const STAGES = ['onTweak','onInit','onGameLoaded'];
function setup({side = 'client', stages = STAGES, host = fakeMp(), allowTerminate} = {}) {
  const seen = new Set(stages);
  const reports = [];
  const report = (entry, phase, e) => reports.push({id:entry.info.id, phase, message:String(e)});
  const requireStage = list => { if (side !== 'client') throw Error('Game natives are client-only'); if (!list.some(s => seen.has(s))) throw Error('Game stage not ready'); };
  const facades = createGameFacades({side, mp:host.mp, report, requireStage, ...(allowTerminate === undefined ? {} : {allowTerminate})});
  const plugin = id => {
    const entry = {info:{id}, cleanups:[]};
    let active = true;
    const api = facades.forPlugin(entry, () => { if (!active) throw Error('Plugin inactive or resource stopped'); });
    return {api, entry, unload:() => { active = false; for (const fn of entry.cleanups.splice(0).reverse()) fn(); }};
  };
  const p = plugin('alpha');
  return {...p, facades, reports, seen, host, plugin, reach:s => seen.add(s)};
}

test('factory validates wiring and the opt-in flag', () => {
  const host = fakeMp();
  assert.throws(() => createGameFacades({side:'x', mp:host.mp, report() {}, requireStage() {}}), /Invalid game facades side/);
  assert.throws(() => createGameFacades({side:'client', mp:host.mp, report:null, requireStage() {}}), /Invalid game facades wiring/);
  assert.throws(() => createGameFacades({side:'client', mp:host.mp, report() {}, requireStage() {}, allowTerminate:'yes'}), /allowTerminate must be boolean/);
  const f = createGameFacades({side:'client', mp:host.mp, report() {}, requireStage() {}});
  assert.throws(() => f.forPlugin({}, () => {}), /Invalid plugin entry/);
  assert.throws(() => f.forPlugin({cleanups:[]}, null), /Invalid plugin entry/);
});

test('capabilities follow host functions; handler-based ones need the inkMenuScenario constructor', () => {
  const {facades} = setup();
  const c = plain(facades.capabilities);
  assert.deepEqual(c, {trace:true, engineGlobals:true, engineTime:true, displayResolution:true, terminate:false, mainMenu:true, gameSystems:true,
    scriptableSystems:true, pauseEvents:true, streamingWorldLoaded:true, savingLock:true, entities:true, widgets:true, serialization:true});
  assert.ok(Object.isFrozen(facades.capabilities));
  assert.equal(setup({allowTerminate:true}).facades.capabilities.terminate, true);
  const noCtor = setup({allowTerminate:true, host:fakeMp({deleteGame:['inkMenuScenario']})}).facades.capabilities;
  assert.deepEqual([noCtor.terminate, noCtor.mainMenu, noCtor.pauseEvents], [false, false, false]);
  const bare = setup({host:fakeMp({deleteGame:['Vector4','IsEP1','getDisplayResolution','inkMenuScenario'], deleteSgi:['GetSystemRequestsHandler','GetFrameNumber','IsSavingLocked','GetScriptableSystemsContainer'], mp:{setTick:undefined}}), allowTerminate:true});
  const b = bare.facades.capabilities;
  for (const k of ['trace','engineGlobals','engineTime','displayResolution','terminate','mainMenu','scriptableSystems','pauseEvents','streamingWorldLoaded','savingLock']) assert.equal(b[k], false, k);
  assert.equal(b.gameSystems, true);
  const noGame = setup({host:{mp:{}, runTicks() {}}});
  assert.ok(Object.values(noGame.facades.capabilities).every(v => v === false));
});

test('server facade denies every host call, keeps constants', () => {
  const {api, unload} = setup({side:'server'});
  assert.equal(api.side, 'server');
  assert.ok(Object.values(api.capabilities).every(v => v === false));
  assert.throws(() => api.physics.Trace({x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}), /client-only/);
  for (const [ns, fns] of Object.entries({gameengine:['Get','IsEP1','Terminate','StartMainMenu','GetDisplayResolution'], gamesystem:['GetSystem','GetScriptableSystem','Define'],
    saveHooks:['On','IsSavingLocked','IsGamePaused'], entity:['Wrap'], ink:['Wrap','FromController'], serialization:['GetClassName','PostLoad']}))
    for (const fn of fns) assert.throws(() => api[ns][fn](), /client-only/, ns + '.' + fn);
  assert.equal(api.gameengine.GetEngineState(), null);
  assert.equal(api.gameengine.EEngineState.Running, 3);
  assert.equal(api.constants.TRACE_FIELDS.length, 12);
  assert.equal(api.physics.FIELDS.length, 12);
  assert.deepEqual(plain(api.physics.HOST_FIELDS), ['position','normal','material']);
  assert.equal(api.saveHooks.ELoadingScreenState.Hidden, 4);
  assert.deepEqual(plain([api.saveHooks.ADAPTED.length, api.saveHooks.HOST.length, api.saveHooks.BLOCKED.length, api.saveHooks.IMPOSSIBLE.length]), [1, 2, 4, 2]);
  assert.equal(Object.keys(api.ink.PAIRS).length, 24);
  for (const ns of ['physics','gameengine','gamesystem','saveHooks','entity','ink','serialization']) assert.ok(Object.isFrozen(api[ns]), ns);
  unload();
  assert.throws(() => api.gameengine.GetEngineState(), /inactive/);
  assert.throws(() => api.gameengine.IsEP1(), /inactive/);
});

test('physics.Trace by collision group maps the 3 host fields and leaves the rest null', () => {
  const {api, host} = setup();
  const r = api.physics.Trace({x:0, y:0, z:0}, {x:10, y:0, z:0}, {collisionGroup:'Static'});
  assert.equal(r.hit, true);
  assert.equal(r.source, 'SyncRaycastByCollisionGroup');
  assert.deepEqual(plain(r.result.position), {x:3, y:4, z:0});
  assert.deepEqual(plain(r.result.normal), {x:0, y:0, z:1});
  assert.equal(r.result.material, 'concrete');
  for (const f of api.physics.FIELDS) if (!api.physics.HOST_FIELDS.includes(f)) assert.equal(r.result[f], null, f);
  assert.equal(Object.keys(r.result).length, 12);
  assert.equal(r.result.distance, null);
  assert.equal(r.derivedDistance, 5);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.result) && Object.isFrozen(r.result.position));
  const [mode, a, b, group, so, dyn] = host.state.lastRay;
  assert.equal(mode, 'group');
  assert.equal(a.constructor.name, 'Vector4');
  assert.deepEqual([a.x, a.y, a.z, a.w], [0, 0, 0, 1]);
  assert.deepEqual([b.x, b.w], [10, 1]);
  assert.deepEqual([group, so, dyn], ['Static', false, false]);
});

test('physics.Trace by preset, misses and host shapes are checked', () => {
  const {api, host} = setup();
  const miss = api.physics.Trace({x:0, y:0, z:0}, {x:1, y:1, z:1}, {collisionPreset:'World Static', dynamicOnly:true});
  assert.deepEqual(plain(miss), {hit:false, result:null, derivedDistance:null, source:'SyncRaycastByCollisionPreset'});
  assert.deepEqual(host.state.lastRay.slice(3), ['World Static', false, true]);
  const P = [{x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}];
  for (const bad of [true, [true], ['yes', {}], [true, null], [true, {position:{x:'1', y:0, z:0}, normal:{x:0, y:0, z:1}}], [true, {position:{x:1, y:0, z:0}}], {0:true, 1:{}}]) {
    host.state.raycast = bad;
    assert.throws(() => api.physics.Trace(...P), /Unexpected host result: SyncRaycastByCollisionGroup/, JSON.stringify(bad));
  }
  for (const material of [12345n, 7, {}, true]) {
    host.state.raycast = [true, {position:{x:1, y:0, z:0}, normal:{x:0, y:0, z:1}, material}];
    assert.throws(() => api.physics.Trace(...P), /Unexpected host result: SyncRaycastByCollisionGroup.material/, String(material));
  }
  for (const material of [null, undefined]) {
    host.state.raycast = [true, {position:{x:1, y:0, z:0}, normal:{x:0, y:0, z:1}, material}];
    assert.equal(api.physics.Trace(...P).result.material, null);
  }
  host.state.raycast = Promise.resolve([true, {}]);
  assert.throws(() => api.physics.Trace(...P), /Async native result not supported/);
});

test('physics.Trace input validation fails closed', () => {
  const {api} = setup();
  const s = {x:0, y:0, z:0}, e = {x:1, y:0, z:0};
  assert.throws(() => api.physics.Trace({x:0, y:0}, e, {collisionGroup:'Static'}), /Invalid start.z/);
  assert.throws(() => api.physics.Trace(s, {x:NaN, y:0, z:0}, {collisionGroup:'Static'}), /Invalid end.x/);
  assert.throws(() => api.physics.Trace(s, e), /Expected trace filter/);
  assert.throws(() => api.physics.Trace(s, e, {}), /exactly one/);
  assert.throws(() => api.physics.Trace(s, e, {collisionGroup:'A', collisionPreset:'B'}), /exactly one/);
  assert.throws(() => api.physics.Trace(s, e, {collisionGroup:''}), /Invalid collision group/);
  assert.throws(() => api.physics.Trace(s, e, {collisionPreset:'a\nb'}), /Invalid collision preset/);
  assert.throws(() => api.physics.Trace(s, e, {queryFilter:{}}), /query filters unavailable/);
  assert.throws(() => api.physics.Trace(s, e, {queryPreset:'x'}), /query filters unavailable/);
  assert.throws(() => api.physics.Trace(s, e, {collisionGroup:'Static', staticOnly:1}), /staticOnly must be boolean/);
  assert.throws(() => api.physics.Trace(s, e, {collisionGroup:'Static', staticOnly:true, dynamicOnly:true}), /exclusive/);
});

test('physics.Trace requires the world, Vector4 and the spatial queries system', () => {
  const early = setup({stages:['onTweak','onInit']});
  assert.throws(() => early.api.physics.Trace({x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}), /Game stage not ready/);
  const noVec = setup({host:fakeMp({deleteGame:['Vector4']})});
  assert.throws(() => noVec.api.physics.Trace({x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}), e => /unavailable: Vector4/.test(e.message) && /teleporting-player/.test(e.docUrl));
  const noSqs = setup({host:fakeMp({deleteSgi:['GetSpatialQueriesSystem']})});
  assert.throws(() => noSqs.api.physics.Trace({x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}), /unavailable: GetSpatialQueriesSystem/);
  const nullSqs = setup({host:fakeMp({sgi:{GetSpatialQueriesSystem:() => null}})});
  assert.throws(() => nullSqs.api.physics.Trace({x:0, y:0, z:0}, {x:1, y:0, z:0}, {collisionGroup:'Static'}), /Unexpected host result: GetSpatialQueriesSystem/);
});

test('gameengine read-only facade', () => {
  const {api} = setup();
  const g = api.gameengine;
  assert.equal(g.IsEP1(), true);
  assert.equal(g.IsFinal(), false);
  assert.deepEqual(plain(g.GetGameInstance()), {gameInstance:true});
  assert.deepEqual(plain(g.GetEngineTime()), {raw:{ticks:120, s:2}, seconds:2});
  assert.deepEqual(plain(g.GetSimTime()), {raw:1.5, seconds:null}, 'a plain number is never reinterpreted as seconds');
  assert.equal(g.GetFrameNumber(), 77);
  assert.deepEqual(plain(g.GetDisplayResolution()), {width:1920, height:1080});
  assert.equal(g.GetEngineState(), g.EEngineState.Running);
  const snap = g.Get();
  assert.equal(snap.engineState, 3);
  assert.equal(snap.terminating, false);
  assert.equal(snap.isEP1, true);
  assert.equal(snap.frameNumber, 77);
  assert.deepEqual(plain(snap.displayResolution), {width:1920, height:1080});
  assert.ok(Object.isFrozen(snap));
});

test('gameengine engineState follows the CyberMP stages and snapshot nulls unavailable reads', () => {
  const s = setup({stages:[]});
  assert.equal(s.api.gameengine.GetEngineState(), null);
  s.reach('onTweak'); assert.equal(s.api.gameengine.GetEngineState(), 1);
  s.reach('onInit'); assert.equal(s.api.gameengine.GetEngineState(), 2);
  const snap = s.api.gameengine.Get();
  assert.deepEqual(plain(snap), {engineState:2, terminating:false, isEP1:null, isFinal:null, frameNumber:null, engineTime:null, simTime:null, displayResolution:{width:1920, height:1080}});
  assert.throws(() => s.api.gameengine.IsEP1(), /Game stage not ready/);
  s.reach('onGameLoaded'); assert.equal(s.api.gameengine.GetEngineState(), 3);
  assert.equal(s.api.gameengine.GetEngineState(), 3, 'documented limitation: stages are sticky, the state only goes up');
});

test('gameengine rejects malformed host results', () => {
  const s = setup({host:fakeMp({game:{IsEP1:() => 1, IsFinal:() => 'no', GetGameInstanceFromEngine:() => null, getDisplayResolution:() => [1920], EngineTime:{ToFloat:() => 'x'}},
    sgi:{GetFrameNumber:() => -1, GetEngineTime:() => undefined, GetSimTime:() => ({opaque:true})}})});
  const g = s.api.gameengine;
  assert.throws(() => g.IsEP1(), /Unexpected host result: IsEP1/);
  assert.throws(() => g.IsFinal(), /Unexpected host result: IsFinal/);
  assert.throws(() => g.GetGameInstance(), /Unexpected host result: GetGameInstanceFromEngine/);
  assert.throws(() => g.GetDisplayResolution(), /Unexpected host result: getDisplayResolution/);
  assert.throws(() => g.GetFrameNumber(), /Unexpected host result: GetFrameNumber/);
  assert.throws(() => g.GetEngineTime(), /Unexpected host result: GetEngineTime/);
  assert.deepEqual(plain(g.GetSimTime()), {raw:{opaque:true}, seconds:null}, 'seconds stays null when ToFloat misbehaves');
  for (const raw of ['1.5', true, NaN, -1n]) {
    const h = setup({host:fakeMp({sgi:{GetEngineTime:() => raw}})});
    assert.throws(() => h.api.gameengine.GetEngineTime(), /Unexpected host result: GetEngineTime/, String(raw));
  }
  const ticks = setup({host:fakeMp({sgi:{GetEngineTime:() => 123456789n}})});
  assert.deepEqual(ticks.api.gameengine.GetEngineTime().seconds, null);
  let toFloatCalls = 0;
  const num = setup({host:fakeMp({game:{EngineTime:{ToFloat:() => (toFloatCalls++, 1)}}})});
  assert.equal(num.api.gameengine.GetSimTime().seconds, null);
  assert.equal(toFloatCalls, 0, 'ToFloat is only called on an EngineTime object');
  const big = setup({host:fakeMp({sgi:{GetFrameNumber:() => 5n}, deleteGame:['EngineTime']})});
  assert.equal(big.api.gameengine.GetFrameNumber(), 5n);
  assert.equal(big.api.gameengine.GetEngineTime().seconds, null);
  for (const r of [[0, 1080], [1.5, 2], 'x', [1, 2, 3]]) {
    const h = setup({host:fakeMp({game:{getDisplayResolution:() => r}})});
    assert.throws(() => h.api.gameengine.GetDisplayResolution(), /getDisplayResolution/);
  }
  const missing = setup({host:fakeMp({deleteGame:['IsEP1']})});
  assert.throws(() => missing.api.gameengine.IsEP1(), e => /unavailable: IsEP1/.test(e.message) && /mpgame/.test(e.docUrl));
});

test('Terminate and StartMainMenu go through a new inkMenuScenario; the Codeware getter is never called', () => {
  const off = setup();
  assert.throws(() => off.api.gameengine.Terminate(), /Terminate disabled: runtime opt-in allowTerminate is off/);
  assert.equal(off.host.state.scenarios, 0);
  const s = setup({allowTerminate:true});
  for (const v of [0, 3, 1.5, null]) assert.throws(() => s.api.gameengine.Terminate(v), /Terminate exit status unavailable: ExitGame takes none/);
  assert.equal(s.host.state.scenarios, 0, 'refusals happen before any host access');
  const early = setup({allowTerminate:true, stages:['onInit']});
  assert.throws(() => early.api.gameengine.Terminate(), /Game stage not ready/);
  assert.throws(() => early.api.gameengine.StartMainMenu(), /Game stage not ready/);
  s.api.gameengine.StartMainMenu();
  assert.equal(s.host.state.mainMenuCalls, 1);
  assert.equal(s.api.gameengine.Terminate(), undefined);
  assert.equal(s.host.state.exitCalls, 1);
  assert.equal(s.host.state.scenarios, 2, 'a new scenario per use, nothing cached');
  assert.equal(s.api.gameengine.Get().terminating, true);
  assert.equal(s.facades.diagnostics().terminating, true);
  assert.throws(() => s.api.gameengine.Terminate(), /Terminate already requested/);
  assert.equal(s.host.state.exitCalls, 1);
  // Fail closed on missing constructor, null handler, missing method.
  const none = setup({allowTerminate:true, host:fakeMp({deleteGame:['inkMenuScenario']})});
  assert.throws(() => none.api.gameengine.Terminate(), e => /unavailable: inkMenuScenario/.test(e.message) && /mpclient/.test(e.docUrl));
  assert.equal(none.api.gameengine.Get().terminating, false);
  const nul = setup({allowTerminate:true, host:fakeMp({game:{inkMenuScenario:function () { this.GetSystemRequestsHandler = () => null; }}})});
  assert.throws(() => nul.api.gameengine.Terminate(), /Unexpected host result: GetSystemRequestsHandler/);
  assert.throws(() => nul.api.gameengine.StartMainMenu(), /Unexpected host result: GetSystemRequestsHandler/);
  const noExit = setup({allowTerminate:true, host:fakeMp({game:{inkMenuScenario:function () { this.GetSystemRequestsHandler = () => ({}); }}})});
  assert.throws(() => noExit.api.gameengine.Terminate(), /CyberMP API unavailable: ExitGame/);
  assert.throws(() => noExit.api.gameengine.StartMainMenu(), e => /unavailable: StartMainMenu/.test(e.message) && /extended__inkisystemrequestshandler/.test(e.docUrl));
  assert.equal(noExit.api.gameengine.Get().terminating, false);
  let touched = 0;
  const spy = setup({allowTerminate:true, host:fakeMp({sgi:{GetSystemRequestsHandler:() => { touched++; return {}; }}})});
  spy.api.gameengine.StartMainMenu();
  spy.api.saveHooks.On('OnGamePaused', () => {});
  spy.host.runTicks(3);
  spy.api.gameengine.Terminate();
  assert.equal(touched, 0, 'the mod-provided getter is never called');
});

test('saveHooks OnGamePaused/OnGameResumed: edge detection on IsGamePaused, baseline without event, throttled', () => {
  const s = setup({stages:['onInit']});
  const beta = s.plugin('beta');
  const got = [];
  s.api.saveHooks.On('OnGamePaused', info => got.push(['alpha', info.hook]));
  beta.api.saveHooks.On('OnGameResumed', info => got.push(['beta', info.hook]));
  s.host.runTicks(3);
  assert.equal(s.host.state.pauseReads, 0, 'no host read before the world loads');
  s.reach('onGameLoaded');
  s.host.state.paused = true;
  s.host.runTicks(); // baseline: paused, no event
  assert.deepEqual(got, []);
  assert.deepEqual(plain(s.facades.diagnostics().pause), {status:'active', paused:true});
  const N = s.facades.constants.PAUSE_POLL_FRAMES;
  assert.equal(N, 10);
  s.host.state.paused = false;
  s.host.runTicks(N);
  assert.deepEqual(got, [['beta', 'OnGameResumed']]);
  s.host.state.paused = true;
  s.host.runTicks(N);
  assert.deepEqual(got, [['beta', 'OnGameResumed'], ['alpha', 'OnGamePaused']]);
  assert.ok(s.host.state.pauseReads <= 3, 'throttled reads: ' + s.host.state.pauseReads);
  beta.unload();
  s.host.state.paused = false; s.host.runTicks(N);
  assert.equal(got.length, 2);
  assert.equal(s.api.saveHooks.IsGamePaused(), false);
  s.unload();
  assert.equal(s.host.ticks.size, 0);
  // Errors: missing constructor at registration, malformed result while polling.
  const none = setup({host:fakeMp({deleteGame:['inkMenuScenario']})});
  assert.throws(() => none.api.saveHooks.On('OnGamePaused', () => {}), /unavailable: inkMenuScenario/);
  assert.equal(none.facades.diagnostics().pause.status, 'unavailable');
  const b = setup({host:fakeMp({game:{inkMenuScenario:function () { this.GetSystemRequestsHandler = () => ({IsGamePaused:() => 1}); }}})});
  b.api.saveHooks.On('OnGamePaused', () => {});
  b.host.runTicks();
  assert.equal(b.facades.diagnostics().pause.status, 'failed');
  assert.match(b.reports[0].message, /Unexpected host result: IsGamePaused/);
  assert.throws(() => b.api.saveHooks.On('OnGameResumed', () => {}), /host polling failed/);
  assert.throws(() => b.api.saveHooks.IsGamePaused(), /Unexpected host result: IsGamePaused/);
  assert.throws(() => setup({stages:['onInit']}).api.saveHooks.IsGamePaused(), /Game stage not ready/);
});

test('gamesystem parts 1-2: getters, typed mp.game instances, scriptable systems; part 3 blocked', () => {
  const {api, host} = setup();
  const gs = api.gamesystem;
  assert.equal(gs.GetSystem('StatsSystem'), host.game.StatsSystem);
  assert.equal(gs.GetSystem('NullSystem'), null);
  assert.throws(() => gs.GetSystem('BadSystem'), /Unexpected host result: GetBadSystem/);
  assert.throws(() => gs.GetSystem('MissingSystem'), /unavailable: GetMissingSystem/);
  assert.throws(() => gs.GetSystem('__proto__'), /Invalid class name/);
  assert.throws(() => gs.GetSystem('Stats;Int32'), /Invalid class name/);
  assert.throws(() => gs.GetSystem('PlaythroughTime'), /Not a game system instance: PlaythroughTime/);
  assert.throws(() => gs.GetSystem('SystemRequestsHandler'), /Mod-provided getter refused/);
  for (const n of ['ResourceDepot','CallbackSystem','DynamicEntitySystem','InkSystem']) {
    assert.throws(() => gs.GetSystem(n), /Mod-provided getter refused/, n);
    assert.throws(() => gs.HasSystem(n), /Mod-provided getter refused/, n);
  }
  for (const n of ['CallbackSystem','DynamicEntitySystem','PuppetStateSystem']) assert.throws(() => gs.GetSystemByType(n), /Mod-provided MpClasses entry refused/, n);
  assert.throws(() => gs.GetSystem('EntityList'), /Not a game system instance: EntityList/);
  assert.equal(gs.HasSystem('PlaythroughTime'), true, 'HasSystem only checks that the getter exists');
  assert.equal(gs.HasSystem('StatsSystem'), true);
  assert.equal(gs.HasSystem('MissingSystem'), false);
  assert.equal(gs.GetSystemByType('SpatialQueriesSystem'), host.sqs);
  assert.equal(gs.GetSystemByType('gameStatsSystem'), host.game.StatsSystem, 'lowercase native names are accepted');
  assert.throws(() => gs.GetSystemByType('gameItemData'), /Not a game system instance: gameItemData/);
  assert.throws(() => gs.GetSystemByType('toString'), /Not a game system instance/);
  assert.throws(() => gs.GetSystemByType('TweakDB'), /Not a game system type/);
  assert.throws(() => gs.GetSystemByType('ScriptGameInstance'), /Not a game system type/);
  assert.throws(() => gs.GetSystemByType('Vector4'), /Not a game system instance/, 'constructors are not instances');
  assert.throws(() => gs.GetSystemByType('Missing'), /Not a game system instance/);
  host.game.FakeSystem = {IsA:() => 'yes'};
  assert.throws(() => gs.GetSystemByType('FakeSystem'), /Unexpected host result: IsA/);
  host.game.PlainObject = {};
  assert.throws(() => gs.GetSystemByType('PlainObject'), /Not a game system instance/);
  assert.equal(gs.GetScriptableSystem('EquipmentSystem').GetClassName(), 'EquipmentSystem');
  assert.equal(gs.GetScriptableSystem('MyMod.UnknownSystem'), null);
  assert.throws(() => gs.GetScriptableSystem('a b'), /Invalid class name/);
  assert.throws(() => gs.Define({}), /Plugin-defined game systems unavailable/);
  const noContainer = setup({host:fakeMp({sgi:{GetScriptableSystemsContainer:() => ({})}})});
  assert.throws(() => noContainer.api.gamesystem.GetScriptableSystem('EquipmentSystem'), e => /unavailable: Get/.test(e.message) && /client-types/.test(e.docUrl));
  const early = setup({stages:['onInit']});
  assert.throws(() => early.api.gamesystem.GetSystem('StatsSystem'), /Game stage not ready/);
});

test('saveHooks: blocked and impossible hooks throw, unknown names are refused', () => {
  const {api} = setup();
  for (const h of api.saveHooks.BLOCKED) assert.throws(() => api.saveHooks.On(h, () => {}), /documents no save\/restore event/, h);
  for (const h of api.saveHooks.IMPOSSIBLE) assert.throws(() => api.saveHooks.On(h, () => {}), /save stream is not reachable/, h);
  assert.throws(() => api.saveHooks.On('IsSavingLocked', () => {}), /is a query/);
  assert.throws(() => api.saveHooks.On('OnWhatever', () => {}), /Unknown IGameSystem hook/);
  assert.throws(() => api.saveHooks.On('OnStreamingWorldLoaded', async () => {}), /Invalid synchronous/);
  assert.throws(() => api.saveHooks.On('OnStreamingWorldLoaded', 1), /Invalid synchronous/);
  assert.deepEqual([...api.saveHooks.ADAPTED, ...api.saveHooks.HOST, ...api.saveHooks.BLOCKED, ...api.saveHooks.IMPOSSIBLE].sort(),
    ['OnAfterGameSave','OnBeforeGameSave','OnGameLoad','OnGamePaused','OnGamePrepared','OnGameRestored','OnGameResumed','OnGameSave','OnStreamingWorldLoaded']);
});

test('saveHooks listener errors are reported per plugin; unloaded plugins receive nothing', () => {
  const s = setup({stages:['onInit']});
  const beta = s.plugin('beta');
  const got = [];
  s.api.saveHooks.On('OnStreamingWorldLoaded', () => { throw Error('listener boom'); });
  beta.api.saveHooks.On('OnStreamingWorldLoaded', () => got.push('beta'));
  s.reach('onGameLoaded');
  s.host.runTicks();
  assert.deepEqual(got, ['beta']);
  assert.deepEqual(s.reports.map(r => [r.id, r.phase]), [['alpha', 'SaveHooks.OnStreamingWorldLoaded']]);
  beta.unload();
  s.host.state.loading = 1; s.host.runTicks();
  s.host.state.loading = 4; s.host.runTicks();
  assert.deepEqual(got, ['beta']);
  assert.equal(s.host.ticks.size, 1, 'alpha still watching');
  assert.throws(() => beta.api.saveHooks.On('OnStreamingWorldLoaded', () => {}), /inactive/);
  assert.equal(s.facades.diagnostics().pause.status, 'idle');
});

test('saveHooks OnStreamingWorldLoaded via LoadingScreenSystem: first load and later loads', () => {
  const s = setup({stages:['onInit']});
  const early = [], late = [];
  s.api.saveHooks.On('OnStreamingWorldLoaded', info => early.push(info.hook));
  s.host.state.loading = 2;
  s.host.runTicks();
  s.reach('onGameLoaded');
  s.host.runTicks(); // baseline: still loading
  assert.deepEqual(early, []);
  s.host.state.loading = 3; s.host.runTicks();
  s.host.state.loading = 4; s.host.runTicks(3);
  assert.deepEqual(early, ['OnStreamingWorldLoaded']);
  s.api.saveHooks.On('OnStreamingWorldLoaded', () => late.push(1));
  s.host.runTicks(2);
  assert.deepEqual(late, [], 'a watcher registered after the load sees only later loads');
  s.host.state.loading = 1; s.host.runTicks();
  s.host.state.loading = 4; s.host.runTicks();
  assert.deepEqual(early.length, 2);
  assert.deepEqual(late, [1]);
});

test('saveHooks OnStreamingWorldLoaded: baseline Hidden fires once for pre-load watchers, never for late ones', () => {
  const s = setup({stages:['onInit']});
  const pre = [];
  s.api.saveHooks.On('OnStreamingWorldLoaded', () => pre.push(1));
  s.reach('onGameLoaded');
  s.host.runTicks(3);
  assert.deepEqual(pre, [1]);
  const t = setup();
  const late = [];
  t.api.saveHooks.On('OnStreamingWorldLoaded', () => late.push(1));
  t.host.runTicks(3);
  assert.deepEqual(late, []);
});

test('saveHooks OnStreamingWorldLoaded: stage-only fallback and malformed state', () => {
  const s = setup({stages:['onInit'], host:fakeMp({deleteSgi:['GetLoadingScreenSystem']})});
  const got = [];
  s.api.saveHooks.On('OnStreamingWorldLoaded', () => got.push(1));
  s.reach('onGameLoaded');
  s.host.runTicks(4);
  assert.deepEqual(got, [1]);
  assert.equal(s.facades.diagnostics().stream.status, 'stage-only');
  const b = setup({host:fakeMp()});
  b.host.state.loading = 9;
  b.api.saveHooks.On('OnStreamingWorldLoaded', () => {});
  b.host.runTicks();
  assert.equal(b.facades.diagnostics().stream.status, 'failed');
  assert.match(b.reports[0].message, /Unexpected host result: GetLoadingScreenState/);
});

test('saveHooks need ticks; limits; stop() clears everything', () => {
  const none = setup({host:fakeMp({mp:{setTick:undefined}})});
  assert.throws(() => none.api.saveHooks.On('OnStreamingWorldLoaded', () => {}), /unavailable: setTick/);
  const s = setup();
  for (let i = 0; i < 64; i++) s.api.saveHooks.On('OnStreamingWorldLoaded', () => {});
  assert.throws(() => s.api.saveHooks.On('OnStreamingWorldLoaded', () => {}), /per-plugin registration limit/);
  assert.equal(s.facades.diagnostics().watchers, 64);
  s.facades.stop();
  assert.equal(s.host.ticks.size, 0);
  assert.equal(s.facades.diagnostics().watchers, 0);
  assert.throws(() => s.api.saveHooks.On('OnStreamingWorldLoaded', () => {}), /Game facades stopped/);
  assert.throws(() => s.api.gameengine.IsEP1(), /Game facades stopped/);
  s.unload(); // cleanups after stop are harmless
});

test('saveHooks.IsSavingLocked read API accepts only the declared [boolean, gameSaveLock[]] shape', () => {
  const s = setup();
  assert.deepEqual(plain(s.api.saveHooks.IsSavingLocked()), {locked:true, lockCount:2});
  const free = setup({host:fakeMp({sgi:{IsSavingLocked:() => [false, []]}})});
  assert.deepEqual(plain(free.api.saveHooks.IsSavingLocked()), {locked:false, lockCount:0});
  for (const r of [1, null, false, true, [false], [true, null], [true, 2], ['x', []], {}, {0:true, 1:[]}]) {
    const h = setup({host:fakeMp({sgi:{IsSavingLocked:() => r}})});
    assert.throws(() => h.api.saveHooks.IsSavingLocked(), /Unexpected host result: IsSavingLocked/);
  }
  assert.throws(() => setup({stages:['onInit']}).api.saveHooks.IsSavingLocked(), /Game stage not ready/);
});

test('entity facade validates the handle and every result', () => {
  const calls = [];
  const player = scriptable('PlayerPuppet', {
    GetEntityID: () => ({hash:42}), GetCurrentAppearanceName: () => 'default', GetWorldTransform: () => ({pos:1}), IsAttached: () => true,
    MatchVisualTag: t => t === 'Hacker', MatchVisualTags: list => (calls.push(list), list.includes('Hacker')),
    QueueEvent: e => calls.push(['event', e.GetClassName()]), GetMorphWeights: () => [{w:1}],
    ReassembleWithComponents: arr => calls.push(['reassemble', arr.length]), TeleportPed: (...a) => calls.push(['tp', ...a])
  });
  const {api} = setup();
  const e = api.entity.Wrap(player);
  assert.equal(api.entity.IsEntity(player), true);
  assert.equal(api.entity.IsEntity({}), false);
  assert.equal(e.Unwrap(), player);
  assert.deepEqual(plain(e.GetEntityID()), {hash:42});
  assert.equal(e.GetCurrentAppearanceName(), 'default');
  assert.deepEqual(plain(e.GetWorldTransform()), {pos:1});
  assert.equal(e.IsAttached(), true);
  assert.equal(e.MatchVisualTag('Hacker'), true);
  assert.equal(e.MatchVisualTags(['Hacker', 'Corpo']), true);
  e.QueueEvent(scriptable('ForceCloseHubMenuEvent'));
  assert.deepEqual(plain(e.GetMorphWeights()), [{w:1}]);
  e.ReassembleWithComponents([{}, {}]);
  e.TeleportPed({x:1, y:2, z:3}, {pitch:0, roll:0, yaw:90});
  e.TeleportPed({x:1, y:2, z:3});
  assert.deepEqual(plain(calls), [['Hacker', 'Corpo'], ['event', 'ForceCloseHubMenuEvent'], ['reassemble', 2],
    ['tp', {x:1, y:2, z:3}, {pitch:0, roll:0, yaw:90}], ['tp', {x:1, y:2, z:3}]]);
  assert.ok(Object.isFrozen(e));
  // Negative cases.
  assert.throws(() => api.entity.Wrap(null), /Expected entity handle/);
  assert.throws(() => api.entity.Wrap({GetEntityID() {}}), /Not a entEntity handle/);
  assert.throws(() => api.entity.Wrap(scriptable('gameItemData')), /Not a entEntity handle/);
  assert.throws(() => e.MatchVisualTag(''), /Invalid visual tag/);
  assert.throws(() => e.MatchVisualTags([]), /Expected visual tag array/);
  assert.throws(() => e.MatchVisualTags('Hacker'), /Expected visual tag array/);
  assert.throws(() => e.MatchVisualTags(['ok', 3]), /Invalid visual tag/);
  assert.throws(() => e.QueueEvent({}), /Not a redEvent handle/);
  assert.throws(() => e.QueueEvent(scriptable('gameItemData')), /Not a redEvent handle/);
  assert.throws(() => e.ReassembleWithComponents([1]), /Expected component handles/);
  assert.throws(() => e.TeleportPed({x:1, y:2}), /Invalid position.z/);
  assert.throws(() => e.TeleportPed({x:1, y:2, z:3}, {yaw:1}), /Invalid rotation.pitch/);
  const broken = api.entity.Wrap(scriptable('PlayerPuppet', {GetCurrentAppearanceName: () => 7, IsAttached: () => 'y', GetWorldTransform: () => null, GetEntityID: () => undefined, GetMorphWeights: () => ({})}));
  assert.throws(() => broken.GetCurrentAppearanceName(), /Unexpected host result: GetCurrentAppearanceName/);
  assert.throws(() => broken.IsAttached(), /Unexpected host result: IsAttached/);
  assert.throws(() => broken.GetWorldTransform(), /Unexpected host result: GetWorldTransform/);
  assert.throws(() => broken.GetEntityID(), /Unexpected host result: GetEntityID/);
  assert.throws(() => broken.GetMorphWeights(), e2 => /GetMorphWeights/.test(e2.message));
  assert.throws(() => broken.MatchVisualTag('x'), e2 => /unavailable: MatchVisualTag/.test(e2.message) && /working-with-game-natives/.test(e2.docUrl));
  assert.throws(() => broken.TeleportPed({x:0, y:0, z:0}), e2 => /unavailable: TeleportPed/.test(e2.message) && /extended__ententity/.test(e2.docUrl));
});

test('entity facade is gated by stage and plugin liveness', () => {
  const s = setup({stages:['onInit']});
  const player = scriptable('PlayerPuppet', {IsAttached: () => true});
  assert.throws(() => s.api.entity.Wrap(player), /Game stage not ready/);
  s.reach('onGameLoaded');
  const e = s.api.entity.Wrap(player);
  assert.equal(e.IsAttached(), true);
  s.unload();
  assert.throws(() => e.IsAttached(), /inactive/);
  assert.throws(() => e.Unwrap(), /inactive/);
});

test('ink facade: Get/Set pairs from a controller self handle, compound navigation', () => {
  const label = widget('inkText');
  const root = widget('inkCanvas', {GetNumChildren: () => 1, GetWidgetByIndex: i => i === 0 ? label : null, GetWidgetByPathName: p => p === 'panel/label' ? label : null});
  label.GetParentWidget = () => root;
  const self = scriptable('SettingsMainGameController', {GetRootWidget: () => root, GetRootCompoundWidget: () => root, GetWidget: p => p === 'panel/label' ? label : null});
  const {api} = setup();
  const ctl = api.ink.FromController(self);
  assert.equal(ctl.Unwrap(), self);
  const r = ctl.GetRootCompoundWidget();
  assert.equal(r.Unwrap(), root);
  assert.equal(r.GetNumChildren(), 1);
  const l = ctl.GetWidget('panel/label');
  assert.equal(l.Unwrap(), label);
  assert.equal(ctl.GetWidget('missing'), null);
  assert.equal(r.GetWidgetByIndex(0).Unwrap(), label);
  assert.equal(r.GetWidgetByIndex(5), null);
  assert.equal(r.GetWidgetByPath('panel/label').GetName(), 'label');
  assert.equal(l.GetParentWidget().Unwrap(), root);
  assert.equal(r.GetParentWidget(), null);
  assert.equal(l.GetNumChildren, undefined, 'leaf widgets have no compound helpers');
  // Every pair round-trips; vectors go as objects (Bridge rule 1).
  assert.equal(Object.keys(api.ink.PAIRS).length, 24);
  assert.equal(l.GetOpacity(), 1);
  l.SetOpacity(0.5); assert.equal(l.GetOpacity(), 0.5);
  assert.equal(l.IsVisible(), true);
  l.SetVisible(false); assert.equal(l.IsVisible(), false);
  l.SetTranslation({x:100, y:250});
  assert.deepEqual(plain(l.GetTranslation()), {x:100, y:250});
  l.SetAnchorPoint({x:0.5, y:0.5, extra:1});
  assert.deepEqual(plain(label.calls.find(c => c[0] === 'SetAnchorPoint')), ['SetAnchorPoint', {x:0.5, y:0.5}]);
  l.SetMargin({left:1, top:2, right:3, bottom:4});
  assert.deepEqual(plain(l.GetMargin()), {left:1, top:2, right:3, bottom:4});
  l.SetTintColor({Red:0.1, Green:0.2, Blue:0.3, Alpha:1});
  assert.deepEqual(plain(l.GetTintColor()), {Red:0.1, Green:0.2, Blue:0.3, Alpha:1});
  l.SetHAlign(2); assert.equal(l.GetHAlign(), 2);
  l.SetName('title'); assert.equal(l.GetName(), 'title');
  l.SetInteractive(true); assert.equal(l.IsInteractive(), true);
  assert.equal(api.ink.Wrap(label).GetName(), 'title');
  const logic = scriptable('MyLogic', {GetRootWidget: () => label});
  assert.equal(api.ink.FromController(logic).GetRootWidget().GetName(), 'title');
});

test('ink facade negative cases', () => {
  const {api} = setup();
  const label = widget('inkText');
  const l = api.ink.Wrap(label);
  assert.throws(() => api.ink.Wrap(null), /Expected widget handle/);
  assert.throws(() => api.ink.Wrap({}), /Not a inkWidget handle/);
  assert.throws(() => api.ink.Wrap(scriptable('gameItemData')), /Not a inkWidget handle/);
  assert.throws(() => api.ink.FromController(label), /Not a inkIWidgetController handle/);
  assert.throws(() => api.ink.FromController(null), /Expected controller handle/);
  assert.throws(() => l.SetOpacity('1'), /Invalid Opacity/);
  assert.throws(() => l.SetOpacity(Infinity), /Invalid Opacity/);
  assert.throws(() => l.SetVisible(1), /Invalid Visible/);
  assert.throws(() => l.SetTranslation(100, 250), /Invalid Translation/);
  assert.throws(() => l.SetTranslation({x:1}), /Invalid Translation.y/);
  assert.throws(() => l.SetMargin({left:1}), /Invalid Margin.top/);
  assert.throws(() => l.SetHAlign(-1), /Invalid HAlign/);
  assert.throws(() => l.SetName(''), /Invalid Name/);
  assert.equal(label.calls.length, 0, 'nothing reached the host');
  label.GetOpacity = () => 'x'; label.IsVisible = () => 1; label.GetSize = () => ({x:1}); label.GetHAlign = () => 'Left'; label.GetName = () => null;
  assert.throws(() => l.GetOpacity(), /Unexpected host result: GetOpacity/);
  assert.throws(() => l.IsVisible(), /Unexpected host result: IsVisible/);
  assert.throws(() => l.GetSize(), /Unexpected host result: GetSize/);
  assert.throws(() => l.GetHAlign(), /Unexpected host result: GetHAlign/);
  assert.throws(() => l.GetName(), /Unexpected host result: GetName/);
  label.GetParentWidget = () => scriptable('gameItemData');
  assert.throws(() => l.GetParentWidget(), /Not a inkWidget handle/);
  const self = scriptable('SettingsMainGameController', {GetRootWidget: () => 5});
  assert.throws(() => api.ink.FromController(self).GetRootWidget(), /Unexpected host result: GetRootWidget/);
  assert.throws(() => api.ink.FromController(self).GetWidget(''), /Invalid widget path/);
  assert.throws(() => api.ink.FromController(self).GetRootCompoundWidget(), /unavailable: GetRootCompoundWidget/);
  const root = api.ink.Wrap(widget('inkCanvas', {GetNumChildren: () => -1}));
  assert.throws(() => root.GetNumChildren(), /Unexpected host result: GetNumChildren/);
  assert.throws(() => root.GetWidgetByIndex(1.5), /Invalid widget index/);
  const s = setup({stages:['onInit']});
  assert.throws(() => s.api.ink.Wrap(label), /Game stage not ready/);
});

test('serialization live part: GetClassName/IsA/IsExactlyA; PostLoad and Clone blocked', () => {
  const {api} = setup();
  const item = scriptable('gameItemData');
  assert.equal(api.serialization.GetClassName(item), 'gameItemData');
  assert.equal(api.serialization.IsA(item, 'IScriptable'), true);
  assert.equal(api.serialization.IsA(item, 'entEntity'), false);
  assert.equal(api.serialization.IsExactlyA(item, 'gameItemData'), true);
  assert.equal(api.serialization.IsExactlyA(item, 'IScriptable'), false);
  assert.throws(() => api.serialization.GetClassName({}), /Expected IScriptable handle/);
  assert.throws(() => api.serialization.GetClassName(null), /Expected IScriptable handle/);
  assert.throws(() => api.serialization.IsA(item, 'bad name'), /Invalid class name/);
  assert.throws(() => api.serialization.IsA(item, '__proto__'), /Invalid class name/);
  assert.throws(() => api.serialization.GetClassName(scriptable('gameItemData', {GetClassName: () => ''})), /Unexpected host result: GetClassName/);
  assert.throws(() => api.serialization.IsExactlyA(scriptable('gameItemData', {IsExactlyA: () => 1}), 'x'), /Unexpected host result: IsExactlyA/);
  assert.throws(() => api.serialization.IsA(scriptable('gameItemData', {IsA: () => Promise.resolve(true)}), 'x'), /Async native result not supported/);
  assert.throws(() => api.serialization.PostLoad(item), /PostLoad unavailable/);
  assert.throws(() => api.serialization.Clone(item), /Clone unavailable/);
  assert.throws(() => setup({stages:['onInit']}).api.serialization.GetClassName(item), /Game stage not ready/);
});

test('the facade surface is frozen and the factory exposes constants and diagnostics', () => {
  const {api, facades} = setup();
  for (const ns of ['physics','gameengine','gamesystem','saveHooks','entity','ink','serialization','constants']) assert.ok(Object.isFrozen(api[ns]), ns);
  assert.ok(Object.isFrozen(api));
  assert.equal(facades.constants.ELoadingScreenState.Hidden, 4);
  assert.deepEqual(plain(facades.constants.TRACE_HOST_FIELDS), ['position','normal','material']);
  const d = facades.diagnostics();
  assert.deepEqual(Object.keys(d).sort(), ['capabilities','engineState','pause','stream','terminating','ticking','watchers']);
  assert.equal(d.engineState, 3);
});

test('every host call site carries a docs.cyber.mp URL or a vanilla/client-types citation', () => {
  const lines = source.split(/\r?\n/);
  const cites = /docs\.cyber\.mp|client-types|Vanilla|vanilla/;
  let sites = 0;
  lines.forEach((line, i) => {
    if (/^\s*\/\//.test(line) || !/\bcall\((?!owner)/.test(line)) return;
    sites++;
    const window = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
    assert.match(window, cites, 'line ' + (i + 1) + ': ' + line.trim());
    assert.match(line, /DOC\.[a-zA-Z]+/, 'line ' + (i + 1) + ' passes a docUrl');
  });
  assert.ok(sites >= 20, 'call sites found: ' + sites);
  assert.doesNotMatch(source, /WolvenKit/);
  // Mod-provided (Codeware) getter on ScriptGameInstance: never called; the handler comes from a new inkMenuScenario.
  assert.doesNotMatch(source, /call\((sgi\(\)|S0|s), 'GetSystemRequestsHandler'/);
  assert.equal([...source.matchAll(/call\([^)]*'GetSystemRequestsHandler'/g)].length, 1);
  assert.match(source, /call\(scenario, 'GetSystemRequestsHandler', \[\], DOC\.natives\)/);
});
