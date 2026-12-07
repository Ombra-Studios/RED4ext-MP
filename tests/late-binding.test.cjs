// A host that binds its members late, as a real CyberMP client does. Measured on 2026-12-07 with game 2.5:
//   resource start: mp.setTick/clearTick, mp.game.hashes, toVariant/fromVariant, getSingleton, the observe/override
//                   helpers and the stage hooks;
//   onTweak:        mp.game.TweakDB;
//   onInit:         GetPlayer, ScriptGameInstance, inkMenuScenario, Vector4, IsEP1 (game classes and globals).
// The same order holds when the resource restarts in a loaded world: the stages are dispatched on the first tick.
// https://docs.cyber.mp/guides/client/lifecycle/ ("onInit - Game classes bound").
//
// Before the fix the capability flags were computed once, when the runtime was created: on a real client seven of them
// stayed false (scriptGameInstance, tweakDB, pauseEvents, engineFacade, gameSystemFacade, savingLock, physicsTrace),
// saveHooks.On("OnGamePaused") was refused and a plugin requiring one of them would have been rejected at load.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const {runtimeSources} = require('../tools/build.cjs');
const project = path.resolve(__dirname, '..');
const src = name => fs.readFileSync(path.join(project, 'src', name), 'utf8');
const J = x => JSON.parse(JSON.stringify(x));
const quiet = {debug() {}, info() {}, warn() {}, error() {}, log() {}};
const TWEAK_FUNCTIONS = ['getFlat', 'getRecord', 'getRecords', 'query', 'setFlat', 'setFlats', 'setFlatNoUpdate', 'updateRecord', 'createRecord'];

// `never` names members the host never binds.
function lateHost({never = []} = {}) {
  const state = {paused: false, scenarios: 0, ticks: new Map(), tickSerial: 0, callbacks: {}};
  const handler = {IsGamePaused: () => state.paused, GetGameVersion: () => '2.5', ExitGame() { throw Error('ExitGame must never be called'); }};
  const stageHook = name => fn => { (state.callbacks[name] ??= []).push(fn); };
  const game = {
    onTweak: stageHook('onTweak'), onInit: stageHook('onInit'), onGameLoaded: stageHook('onGameLoaded'),
    observeBefore() {}, observeAfter() {}, override() {},
    hashes: {toCname: () => '0', fromCname: () => '', toTweakdbid: () => '0', fromTweakdbid: () => '', toResref: () => '0', fromResref: () => ''},
    toVariant: (value, type) => ({value, type}), fromVariant: v => v.value, getSingleton: () => ({})
  };
  const late = {
    onTweak: {TweakDB: Object.fromEntries(TWEAK_FUNCTIONS.map(n => [n, () => null]))},
    onInit: {
      GetPlayer: () => ({IsA: () => true}),
      ScriptGameInstance: {GetStatsSystem: () => ({}), IsSavingLocked: () => [false, []]},
      inkMenuScenario: function inkMenuScenario() { state.scenarios++; this.GetSystemRequestsHandler = () => handler; },
      Vector4: function Vector4(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; },
      IsEP1: () => true, IsFinal: () => true, GetGameInstanceFromEngine: () => ({})
    }
  };
  const mp = {game, setTick: fn => { const id = ++state.tickSerial; state.ticks.set(id, fn); return id; }, clearTick: id => { state.ticks.delete(id); }};
  const bind = stage => { for (const [k, v] of Object.entries(late[stage] || {})) if (!never.includes(k)) game[k] = v; };
  // What the host does at a stage: bind, then run the callbacks registered through mp.game.<stage>(fn).
  const reach = stage => { bind(stage); for (const fn of state.callbacks[stage] || []) fn(); };
  const tick = (n = 1) => { for (let i = 0; i < n; i++) for (const fn of [...state.ticks.values()]) fn(); };
  return {mp, game, state, bind, reach, tick};
}
// Module-level wiring as core.js does it: requireStage over the stages seen so far.
function stageGate(host) {
  const seen = new Set();
  const requireStage = list => { if (!list.some(s => seen.has(s))) throw Error('Game stage not ready'); };
  return {seen, requireStage, stage: name => { host.bind(name); seen.add(name); }};
}

test('game-natives: capability flags follow the host as it binds TweakDB and the game classes', () => {
  const createGameNatives = vm.runInNewContext(src('game-natives.js') + '\ncreateGameNatives', {console, JSON, Promise});
  const host = lateHost(), gate = stageGate(host);
  const natives = createGameNatives({side: 'client', mp: host.mp, report() {}, requireStage: gate.requireStage});
  const c = natives.capabilities;
  assert.ok(Object.isFrozen(c));
  // Resource start: only what the bridge itself provides.
  assert.deepEqual(J(c), {gameCalls: true, scriptGameInstance: false, variants: true, localVariants: false, nativeFunctionBinding: true,
    systemUpdate: true, launchParameters: false, tweakDB: false, gameVersion: false});
  gate.stage('onTweak');
  assert.equal(c.tweakDB, true);
  assert.equal(c.scriptGameInstance, false);
  assert.equal(c.gameVersion, false, 'the default probe needs the inkMenuScenario class, bound at onInit');
  gate.stage('onInit');
  assert.equal(c.scriptGameInstance, true);
  assert.equal(c.gameVersion, 'deferred');
  assert.equal(natives.diagnostics().capabilities.tweakDB, true);
  assert.equal(natives.diagnostics().capabilities.scriptGameInstance, true);
  // The flags stay read-only and report the host as it is now, in both directions.
  assert.throws(() => { 'use strict'; c.tweakDB = false; }, TypeError);
  delete host.game.TweakDB;
  assert.equal(c.tweakDB, false);
  // The game version probe works once the world loaded, through the class bound at onInit.
  gate.stage('onGameLoaded');
  assert.equal(natives.gameVersion.resolve().raw, '2.5');
  assert.equal(natives.diagnostics().capabilities.gameVersion, true);
  // A server never gets these flags, whatever the object passed as mp carries.
  const server = createGameNatives({side: 'server', mp: host.mp, report() {}, requireStage() {}}).capabilities;
  assert.deepEqual([server.gameCalls, server.scriptGameInstance, server.tweakDB, server.gameVersion], [false, false, false, false]);
});

test('game-facades: flags follow the host; a pause watcher registered before onInit is accepted and receives the hooks', () => {
  const createGameFacades = vm.runInNewContext(src('game-facades.js') + '\ncreateGameFacades', {console, JSON, Promise});
  const host = lateHost(), gate = stageGate(host), reports = [];
  const facades = createGameFacades({side: 'client', mp: host.mp, report: (entry, phase, e) => reports.push(phase + ': ' + String(e)), requireStage: gate.requireStage});
  const api = facades.forPlugin({info: {id: 'alpha'}, cleanups: []}, () => {});
  const c = facades.capabilities;
  assert.ok(Object.isFrozen(c));
  assert.deepEqual(J(c), {trace: false, engineGlobals: false, engineTime: false, displayResolution: false, terminate: false, mainMenu: false,
    gameSystems: false, scriptableSystems: false, pauseEvents: false, streamingWorldLoaded: true, savingLock: false, entities: true, widgets: true, serialization: true});
  assert.equal(facades.diagnostics().pause.status, 'unavailable');
  // A plugin registers its hooks in Main, before any stage: the inkMenuScenario class is not bound yet and that is fine.
  const events = [];
  api.saveHooks.On('OnGamePaused', e => events.push(e.hook));
  api.saveHooks.On('OnGameResumed', e => events.push(e.hook));
  host.tick(3);
  assert.equal(host.state.scenarios, 0, 'nothing is read from the game before the world loads');
  gate.stage('onTweak'); gate.stage('onInit');
  assert.deepEqual([c.pauseEvents, c.mainMenu, c.engineGlobals, c.gameSystems, c.savingLock], [true, true, true, true, true]);
  assert.equal(c.trace, false, 'this host has no GetSpatialQueriesSystem');
  assert.equal(c.terminate, false, 'allowTerminate is off');
  assert.equal(facades.diagnostics().pause.status, 'idle');
  gate.stage('onGameLoaded');
  host.tick(1);                                   // first read: baseline, no event
  assert.deepEqual(events, []);
  host.state.paused = true; host.tick(10);
  host.state.paused = false; host.tick(10);
  assert.deepEqual(events, ['OnGamePaused', 'OnGameResumed']);
  assert.equal(facades.diagnostics().pause.status, 'active');
  assert.equal(api.saveHooks.IsGamePaused(), false);
  assert.deepEqual(reports, []);
  facades.stop();
  assert.equal(host.state.ticks.size, 0);
});

test('game-facades: pause watchers fail closed when the host never binds inkMenuScenario', () => {
  const createGameFacades = vm.runInNewContext(src('game-facades.js') + '\ncreateGameFacades', {console, JSON, Promise});
  // Registered before onInit: accepted, then the first poll after the world loads reports the missing class.
  const host = lateHost({never: ['inkMenuScenario']}), gate = stageGate(host), reports = [];
  const facades = createGameFacades({side: 'client', mp: host.mp, report: (entry, phase, e) => reports.push(entry.info.id + ' ' + phase + ': ' + String(e)), requireStage: gate.requireStage});
  const api = facades.forPlugin({info: {id: 'alpha'}, cleanups: []}, () => {});
  let called = 0;
  api.saveHooks.On('OnGamePaused', () => { called++; });
  gate.stage('onTweak'); gate.stage('onInit'); gate.stage('onGameLoaded');
  assert.equal(facades.capabilities.pauseEvents, false);
  host.tick(2);
  assert.deepEqual(reports, ['alpha SaveHooks.IsGamePaused: Error: CyberMP API unavailable: inkMenuScenario']);
  assert.equal(facades.diagnostics().pause.status, 'failed');
  assert.equal(called, 0);
  // From here on the classes are bound, so a new registration is refused with the missing class as the reason.
  assert.throws(() => api.saveHooks.On('OnGameResumed', () => {}), /CyberMP API unavailable: inkMenuScenario/);
  // Registered once the classes are bound: the missing constructor is definitive, so the registration is refused.
  const host2 = lateHost({never: ['inkMenuScenario']}), gate2 = stageGate(host2);
  const api2 = createGameFacades({side: 'client', mp: host2.mp, report() {}, requireStage: gate2.requireStage}).forPlugin({info: {id: 'beta'}, cleanups: []}, () => {});
  gate2.stage('onTweak'); gate2.stage('onInit');
  assert.throws(() => api2.saveHooks.On('OnGamePaused', () => {}), /CyberMP API unavailable: inkMenuScenario/);
  // The streaming hook only needs ticks, which exist from the start.
  assert.equal(typeof api2.saveHooks.On('OnStreamingWorldLoaded', () => {}), 'function');
});

test('plugin-loader: a requirement on a capability the host binds later is deferred to its stage', () => {
  const core = vm.runInNewContext(src('named-hooks.js') + src('log-format.js') + src('core.js') + '\nRED4extMP', {console, setTimeout, clearTimeout});
  const createPluginLoader = vm.runInNewContext('"use strict";\n' + src('plugin-loader.js') + '\ncreatePluginLoader', {console, Proxy, Promise});
  const values = {ApiVersion: {MIN: 0, MAX: 1}, SdkVersion: {CURRENT: '1.0.0', MINIMUM: '0.5.0'},
    RuntimeVersions: {INDEPENDENT: {major: 65535, minor: 65535, build: 65535, revision: 65535}}};
  const validPluginId = v => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(v);
  const compareSem = (a, b, standard = false) => standard ? core.versions.CompareRelease(a, b) : core.versions.CompareSemVer(a, b);
  const host = {tweakDB: false, scriptGameInstance: false}, seen = new Set(), calls = [];
  const capabilities = Object.freeze(Object.defineProperties({rpc: false, services: true}, {
    tweakDB: {enumerable: true, get: () => host.tweakDB}, scriptGameInstance: {enumerable: true, get: () => host.scriptGameInstance}}));
  const STAGE = {tweakDB: 'onTweak', scriptGameInstance: 'onInit'};
  const capabilityStage = name => (STAGE[name] && !seen.has(STAGE[name]) ? STAGE[name] : null);
  const base = {side: 'client', values, log: quiet, config: {plugins: {enabled: true, ignored: []}}, capabilities, validPluginId,
    parseVersion: core.versions.ParseSemVer, compareSem, mpVersion: '0.3.1'};
  const plugin = (id, extra = {}) => ({Supports: () => 1, Query: () => ({id, author: 't', version: '1.0.0', sdk: '1.0.0', runtime: 'independent', ...extra}),
    Main: (handle, reason) => { calls.push(id + reason); return true; }});
  const loader = createPluginLoader({...base, capabilityStage});
  const {accepted, rejected} = loader.register([
    plugin('tweak', {requiresCapabilities: ['tweakDB']}),
    plugin('sys', {requiresCapabilities: ['services', 'scriptGameInstance']}),
    plugin('dep', {dependencies: ['sys']}),
    plugin('rpc', {requiresCapabilities: ['rpc']}),       // false and not stage-bound: decided now
    plugin('nope', {requiresCapabilities: ['nope']})      // unknown capability: decided now
  ]);
  assert.deepEqual(J(accepted.map(e => e.info.id)), ['tweak', 'sys', 'dep']);   // loader values come from another vm realm
  assert.deepEqual(J(rejected).map(r => [r.id, r.reason, r.phase]), [['rpc', 'required capability unavailable: rpc', 'Capabilities'], ['nope', 'required capability unavailable: nope', 'Capabilities']]);
  const pendingOf = () => Object.fromEntries(J(loader.snapshot().plugins).map(p => [p.id, p.capabilitiesPending]));
  assert.deepEqual(pendingOf(), {tweak: ['tweakDB'], sys: ['scriptGameInstance'], dep: []});
  loader.loadAll(loader.order(accepted).ordered, {makeSdk: e => ({id: e.info.id})});
  assert.deepEqual(calls, ['tweak0', 'sys0', 'dep0']);
  // onTweak: the host bound TweakDB.
  host.tweakDB = true; seen.add('onTweak');
  assert.deepEqual(J(loader.deferCapabilityCheck(['onTweak'])), {unloaded: [], pending: ['sys']});
  assert.deepEqual(pendingOf(), {tweak: [], sys: ['scriptGameInstance'], dep: []});
  // onInit: this host never binds ScriptGameInstance. The plugin and its dependent are unloaded, dependents first.
  seen.add('onInit');
  assert.deepEqual(J(loader.deferCapabilityCheck(['onTweak', 'onInit'])), {unloaded: ['dep', 'sys'], pending: []});
  assert.deepEqual(calls.slice(3), ['dep1', 'sys1']);
  assert.deepEqual(J(loader.getActivePlugins()).map(p => p.id), ['tweak']);
  const incompatible = Object.fromEntries(J(loader.getIncompatiblePlugins()).map(r => [r.id, [r.phase, r.reason]]));
  assert.deepEqual(incompatible.sys, ['Capabilities', 'required capability unavailable: scriptGameInstance (checked at onInit)']);
  assert.deepEqual(incompatible.dep, ['Capabilities', 'dependency unloaded: sys (missing capability)']);
  assert.deepEqual(J(loader.deferCapabilityCheck(['onTweak', 'onInit', 'onGameLoaded'])), {unloaded: [], pending: []});
  // Once the stage passed the flag is final: a requirement that is still false is refused at once.
  assert.deepEqual(J(loader.register([plugin('later', {requiresCapabilities: ['scriptGameInstance']})]).rejected).map(r => r.reason), ['required capability unavailable: scriptGameInstance']);
  // Registered before its stage but loaded after it: deferCapabilityCheck() already ran for that stage, so the load
  // itself decides. One plugin finds its capability bound, the other does not and is skipped before Main runs.
  const host3 = {tweakDB: false, scriptGameInstance: false}, seen3 = new Set(), calls3 = [];
  const capabilities3 = Object.freeze(Object.defineProperties({}, {tweakDB: {enumerable: true, get: () => host3.tweakDB}, scriptGameInstance: {enumerable: true, get: () => host3.scriptGameInstance}}));
  const loader3 = createPluginLoader({...base, capabilities: capabilities3, capabilityStage: name => (STAGE[name] && !seen3.has(STAGE[name]) ? STAGE[name] : null)});
  const mk = (id, extra) => ({Supports: () => 1, Query: () => ({id, author: 't', version: '1.0.0', sdk: '1.0.0', runtime: 'independent', ...extra}), Main: (h, r) => { calls3.push(id + r); return true; }});
  const batch = loader3.register([mk('early_ok', {requiresCapabilities: ['tweakDB']}), mk('early_missing', {requiresCapabilities: ['scriptGameInstance']})]);
  assert.equal(batch.accepted.length, 2);
  host3.tweakDB = true; seen3.add('onTweak'); seen3.add('onInit');
  assert.deepEqual(J(loader3.deferCapabilityCheck(['onTweak', 'onInit'])), {unloaded: [], pending: []}, 'nothing is active yet');
  loader3.loadAll(loader3.order(batch.accepted).ordered, {makeSdk: e => ({id: e.info.id})});
  assert.deepEqual(calls3, ['early_ok0']);
  assert.deepEqual(J(loader3.getIncompatiblePlugins()).map(r => [r.id, r.phase, r.reason]), [['early_missing', 'Capabilities', 'required capability unavailable: scriptGameInstance (checked at load, after onInit)']]);
  assert.deepEqual(J(loader3.snapshot().plugins).map(p => [p.id, p.state, p.capabilitiesPending]), [['early_ok', 'active', []], ['early_missing', 'skipped', []]]);
  // Without capabilityStage (the server, or an embedder that does not pass it) nothing is deferred.
  const strict = createPluginLoader(base).register([plugin('tweak2', {requiresCapabilities: ['scriptGameInstance']})]);
  assert.deepEqual(J(strict.rejected).map(r => r.reason), ['required capability unavailable: scriptGameInstance']);
  assert.throws(() => createPluginLoader({...base, capabilityStage: 5}), /Invalid capabilityStage/);
  assert.throws(() => loader.deferCapabilityCheck('onInit'), /Invalid stage list/);
});

const loadRuntime = side => vm.runInNewContext(runtimeSources(side).map(src).join('\n') + '\nRED4extMP', {console, setTimeout, clearTimeout});
const P = (id, extra = {}, main = () => true) => ({Supports: () => 1, Query: () => ({id, version: '1.0.0', author: 'test', sdk: '1.0.0', runtime: 'independent', ...extra}), Main: main});

test('core: sdk.capabilities is live and stage-bound requirements are decided at their stage', () => {
  const core = loadRuntime('client');
  const host = lateHost({never: ['IsEP1']});       // engineFacade never becomes available on this host
  const seenAt = {}, mains = [], pauseEvents = [];
  let sdkA = null;
  const track = id => (handle, reason) => { mains.push(id + reason); return true; };
  const plugins = [
    P('needs_tweak', {requiresCapabilities: ['tweakDB', 'scriptGameInstance']}, (handle, reason, sdk) => {
      mains.push('needs_tweak' + reason);
      if (reason !== 0) return true;
      sdkA = sdk;
      seenAt.main = [sdk.capabilities.tweakDB, sdk.capabilities.scriptGameInstance, sdk.capabilities.pauseEvents];
      for (const stage of ['onTweak', 'onInit', 'onGameLoaded']) sdk.gameStates.on(stage, () => { seenAt[stage] = [sdk.capabilities.tweakDB, sdk.capabilities.scriptGameInstance, sdk.capabilities.pauseEvents]; });
      return true;
    }),
    P('needs_pause', {requiresCapabilities: ['pauseEvents']}, (handle, reason, sdk) => {
      mains.push('needs_pause' + reason);
      if (reason === 0) sdk.facades.saveHooks.On('OnGamePaused', e => pauseEvents.push(e.hook));   // registered in Main
      return true;
    }),
    P('needs_engine', {requiresCapabilities: ['engineFacade']}, track('needs_engine')),
    P('child', {dependencies: ['needs_engine']}, track('child')),
    P('needs_rpc', {requiresCapabilities: ['rpc']}, track('needs_rpc'))      // no bridge: decided when the resource starts
  ];
  const rt = core.createRuntime({side: 'client', mp: host.mp, log: quiet, isolatePlugins: true, plugins});
  rt.start();
  assert.deepEqual(mains, ['needs_tweak0', 'needs_pause0', 'needs_engine0', 'child0'], 'stage-bound requirements do not block the load');
  assert.deepEqual(seenAt.main, [false, false, false]);
  assert.ok(Object.isFrozen(sdkA.capabilities));
  let d = rt.diagnostics();
  assert.deepEqual(J(d.incompatible).map(r => [r.id, r.reason]), [['needs_rpc', 'required capability unavailable: rpc']]);
  assert.deepEqual([d.capabilities.tweakDB, d.capabilities.scriptGameInstance, d.capabilities.namedHooks, d.capabilities.nativeTypes], [false, false, true, true]);

  host.reach('onTweak');
  assert.deepEqual(seenAt.onTweak, [true, false, false]);
  host.reach('onInit');
  assert.deepEqual(seenAt.onInit, [true, true, true]);
  // engineFacade is decided at onInit: still missing, so the plugin and its dependent are unloaded before their callbacks.
  assert.deepEqual(mains.slice(4), ['child1', 'needs_engine1']);
  host.reach('onGameLoaded');
  assert.deepEqual(seenAt.onGameLoaded, [true, true, true]);

  d = rt.diagnostics();
  assert.deepEqual(J(rt.list()).map(p => p.id), ['needs_tweak', 'needs_pause']);
  const why = Object.fromEntries(J(d.incompatible).map(r => [r.id, [r.phase, r.reason]]));
  assert.deepEqual(why.needs_engine, ['Capabilities', 'required capability unavailable: engineFacade (checked at onInit)']);
  assert.deepEqual(why.child, ['Capabilities', 'dependency unloaded: needs_engine (missing capability)']);
  assert.deepEqual([d.capabilities.tweakDB, d.capabilities.scriptGameInstance, d.capabilities.pauseEvents, d.capabilities.gameSystemFacade, d.capabilities.savingLock,
    d.capabilities.engineFacade, d.capabilities.physicsTrace], [true, true, true, true, true, false, false]);
  assert.equal(d.gameVersion.version.raw, '2.5');
  assert.equal(d.facades.pause.status, 'idle');

  // The hook registered in Main, before the class existed, is delivered once the game pauses.
  host.tick(1);
  host.state.paused = true; host.tick(10);
  assert.deepEqual(pauseEvents, ['OnGamePaused']);
  assert.equal(d.errors.length, 0, JSON.stringify(d.errors));
  rt.stop();
});

test('core: on the server a required client capability is refused when the resource starts', () => {
  const core = loadRuntime('server');
  const mains = [];
  const rt = core.createRuntime({side: 'server', mp: {}, log: quiet, isolatePlugins: true, plugins: [
    P('wants_tweak', {requiresCapabilities: ['tweakDB']}, (h, r) => { mains.push('wants_tweak' + r); return true; }),
    P('plain', {requiresCapabilities: ['services']}, (h, r) => { mains.push('plain' + r); return true; })]});
  rt.start();
  assert.deepEqual(mains, ['plain0']);
  assert.deepEqual(J(rt.diagnostics().incompatible).map(r => [r.id, r.phase, r.reason]), [['wants_tweak', 'Capabilities', 'required capability unavailable: tweakDB']]);
  assert.equal(rt.diagnostics().capabilities.tweakDB, false);
  rt.stop();
});
