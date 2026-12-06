const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const createGameNatives = vm.runInNewContext(fs.readFileSync(path.join(project, 'src', 'game-natives.js'), 'utf8') + '\ncreateGameNatives', {console, JSON, Promise});

// Port of RED4ext.SDK include/RED4ext/Hashing/Murmur3-inl.hpp (default seed 0x5EEDBA5E), used only as the injected hashing.
function murmur3(text, seed = 0x5EEDBA5E) {
  const key = Buffer.from(text, 'utf8');
  const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
  let hash = seed >>> 0, i = 0;
  for (let n = key.length >> 2; n; n--, i += 4) {
    let k = key.readUInt32LE(i);
    k = Math.imul(k, 0xCC9E2D51) >>> 0; k = rotl(k, 15); k = Math.imul(k, 0x1B873593) >>> 0;
    hash = (hash ^ k) >>> 0; hash = rotl(hash, 13); hash = (Math.imul(hash, 5) + 0xE6546B64) >>> 0;
  }
  let k = 0;
  for (let n = key.length & 3; n; n--) { k = (k << 8) >>> 0; k = (k | key[i + n - 1]) >>> 0; }
  k = Math.imul(k, 0xCC9E2D51) >>> 0; k = rotl(k, 15); k = Math.imul(k, 0x1B873593) >>> 0;
  hash = (hash ^ k) >>> 0; hash = (hash ^ key.length) >>> 0;
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85EBCA6B) >>> 0;
  hash ^= hash >>> 13; hash = Math.imul(hash, 0xC2B2AE35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

// Models core.js: requireStage over stagesSeen, onStage = queueStage (throws once a stage passed, returns an unregister fn).
const STAGES = ['onTweak','onInit','onGameLoaded'];
function setup({side = 'client', mp, stages = STAGES, ...rest} = {}) {
  const seen = new Set(stages);
  let lastStage = Math.max(-1, ...stages.map(s => STAGES.indexOf(s)));
  const reports = [];
  const report = (entry, phase, e) => reports.push({id:entry.info.id, phase, message:String(e)});
  const requireStage = list => { if (side !== 'client') throw Error('Game natives are client-only'); if (!list.some(s => seen.has(s))) throw Error('Game stage not ready'); };
  const natives = createGameNatives({side, mp, report, requireStage, ...rest});
  const entry = {info:{id:'alpha'}, cleanups:[]};
  let active = true;
  const requireActive = () => { if (!active) throw Error('Plugin inactive or resource stopped'); };
  const queued = new Set();
  const onStage = (name, fn) => {
    requireActive();
    if (!STAGES.includes(name) || typeof fn !== 'function') throw Error('Invalid game stage');
    if (STAGES.indexOf(name) <= lastStage) throw Error('Stage already dispatched: ' + name);
    const reg = {name, fn}; queued.add(reg);
    return rest.onStageReturnsTrue ? true : () => queued.delete(reg);
  };
  const api = natives.forPlugin(entry, requireActive, {onStage, ...(rest.pluginOpts || {})});
  const dispatch = name => {
    const i = STAGES.indexOf(name); if (i <= lastStage) return;
    lastStage = i; seen.add(name);
    for (const q of [...queued]) if (q.name === name) { queued.delete(q); q.fn(); }
  };
  const unload = () => { active = false; for (const fn of entry.cleanups.splice(0).reverse()) fn(); };
  // A second plugin on the same runtime (shares slots and the tick).
  const addPlugin = id => {
    const e = {info:{id}, cleanups:[]};
    let on = true;
    const a = natives.forPlugin(e, () => { if (!on) throw Error('Plugin inactive or resource stopped'); }, {onStage, ...(rest.pluginOpts || {})});
    return {api:a, entry:e, unload:() => { on = false; for (const fn of e.cleanups.splice(0).reverse()) fn(); }};
  };
  return {natives, api, entry, reports, seen, dispatch, unload, queued, requireActive, addPlugin};
}

function fakeMp(extra = {}) {
  const ticks = new Map(); let tickSerial = 0;
  const game = {
    GetPlayer: () => ({name:'V', GetEntityID() { return 42; }}),
    Async: () => Promise.resolve(1),
    ScriptGameInstance: {GetStatsSystem: () => ({kind:'stats'})},
    getSingleton: name => ({singleton:name}),
    toVariant: (v, t) => ({engine:true, v, t}),
    fromVariant: x => x.v,
    Vector4: function Vector4() { this.x = 0; this.y = 0; this.z = 0; this.w = 0; },
    TweakDB: {
      getFlat: id => id === 'Items.Missing.flat' ? null : id === 'Items.Throw.flat' ? (() => { throw Error('boom'); })() : {flat:id},
      getRecord: id => ({record:id}), getRecords: t => [{type:t}], query: id => [id + '.a'],
      setFlat: () => true, setFlats: () => true, setFlatNoUpdate: () => true, updateRecord: () => true, createRecord: (k, v) => k + '<' + v
    },
    ...(extra.game || {})
  };
  game.Vector4.Static = () => 'static';
  const mp = {game, setTick: fn => { ticks.set(++tickSerial, fn); return tickSerial; }, clearTick: id => ticks.delete(id), ...(extra.mp || {})};
  return {mp, game, ticks};
}

test('server facade: natives throw client-only, pure helpers work', () => {
  const {api, natives} = setup({side:'server', mp:{}, hashing:{Murmur3_32:murmur3}});
  for (const fn of [() => api.ExecuteGlobalFunction('GetPlayer'), () => api.ExecuteFunction({}, 'X'), () => api.ScriptGameInstance.GetSystem('StatsSystem'),
    () => api.Variant.ToVariant(1, 'Int32'), () => api.RegisterNativeFunction({}), () => api.SystemUpdate.Register(0, () => {}),
    () => api.GameSystem.Define({}), () => api.TweakDB.GetRecord('Items.X'), () => api.New('Vector4')])
    assert.throws(fn, /Game natives are client-only/);
  assert.throws(() => api.LaunchParameters.Get(), /LaunchParameters are client-only on CyberMP/);
  assert.throws(() => api.TweakDB.AddFlat('x'), /not documented/);
  assert.equal(api.SystemUpdate.UpdateTickGroup.PreRenderUpdate, 11);
  assert.equal(api.TweakDB.RecordBaseHash('gamedataItem_Record'), murmur3('gamedataItem_Record'));
  assert.equal(natives.capabilities.gameVersion, false);
  assert.equal(natives.capabilities.gameCalls, false);
  assert.equal(natives.gameVersion.resolve(), null);
  assert.equal(natives.gameVersion.get(), null);
});

test('missing host functions throw CyberMP API unavailable', () => {
  const {api} = setup({mp:{game:{ScriptGameInstance:{}, TweakDB:{}}}});
  assert.throws(() => api.ExecuteGlobalFunction('GetPlayer'), /CyberMP API unavailable: GetPlayer/);
  assert.throws(() => api.ScriptGameInstance.GetSystem('StatsSystem'), /CyberMP API unavailable: GetStatsSystem/);
  assert.throws(() => api.ScriptGameInstance.GetSingleton('gameTimeSystem'), /CyberMP API unavailable: getSingleton/);
  assert.throws(() => api.Variant.ToVariant(1, 'Int32'), /CyberMP API unavailable: toVariant/);
  assert.throws(() => api.TweakDB.GetRecord('Items.X'), /CyberMP API unavailable: getRecord/);
  assert.throws(() => api.TweakDB.TryGetRecord('Items.X'), /CyberMP API unavailable: getRecord/);
  assert.throws(() => api.New('Vector4'), /New unavailable: natives-classes not wired/);
  assert.throws(() => api.SystemUpdate.Register(0, () => {}), /CyberMP API unavailable: setTick/);
  assert.throws(() => api.LaunchParameters.Get(), /CyberMP API unavailable: getLauncherSettingsJSON/);
  assert.throws(() => api.RegisterNativeFunction({className:'Stub', methodName:'Run', impl(){}}), /CyberMP API unavailable: override/);
  try { api.ExecuteGlobalFunction('Nope'); } catch (e) { assert.match(e.docUrl, /docs\.cyber\.mp/); }
});

test('ExecuteGlobalFunction is stage-gated, validates names, rejects async, honours preload whitelist', () => {
  const {mp} = fakeMp();
  const s = setup({mp, stages:['onInit'], preloadGlobals:['GetPlayer']});
  assert.throws(() => s.api.ExecuteGlobalFunction('Async'), /not ready/);
  assert.equal(s.api.ExecuteGlobalFunction('GetPlayer').name, 'V');
  s.dispatch('onGameLoaded');
  for (const bad of ['', '1abc', 'a;Int32', 'constructor', '__proto__', 'a.b', 'x'.repeat(129), 5])
    assert.throws(() => s.api.ExecuteGlobalFunction(bad), /Invalid native name/);
  assert.throws(() => s.api.ExecuteGlobalFunction('Async'), /Async native result not supported/);
});

test('ExecuteGlobalFunction refuses CyberMP helpers and namespace members', () => {
  const calls = [];
  const {mp} = fakeMp({game:{override:(...a) => calls.push(a), onInit:() => calls.push('i'), onTweak:() => calls.push('t'), observeAfter:() => calls.push('o')}});
  const {api} = setup({mp});
  for (const n of ['override','onInit','onTweak','observeAfter','toVariant','fromVariant','getSingleton','ScriptGameInstance','TweakDB'])
    assert.throws(() => api.ExecuteGlobalFunction(n, 'X', 'Y', () => {}), /Not a NativeDB global function/);
  assert.equal(calls.length, 0);
  assert.throws(() => api.ExecuteFunction(mp.game, 'override', 'X', 'Y', () => {}), /Use ExecuteGlobalFunction/);
  assert.equal(calls.length, 0);
});

test('ExecuteFunction calls instance methods; class paths go to ExecuteStaticFunction (natives-classes)', () => {
  const {mp} = fakeMp();
  const {api} = setup({mp});
  const player = api.ExecuteGlobalFunction('GetPlayer');
  assert.equal(api.ExecuteFunction(player, 'GetEntityID'), 42);
  assert.throws(() => api.ExecuteFunction('Vector4', 'Static'), /use ExecuteStaticFunction for static class calls/);
  assert.throws(() => api.ExecuteFunction(null, 'X'), /Expected host object/);
  assert.throws(() => api.ExecuteFunction(7, 'X'), /Expected host object/);
  assert.throws(() => api.ExecuteFunction(player, 'Missing'), /CyberMP API unavailable: Missing/);
  assert.throws(() => api.ExecuteFunction(player, 'constructor'), /Invalid native name/);
  // Placeholders: core.js replaces them with src/natives-classes.js; unwired they throw, never guess.
  assert.throws(() => api.New('Vector4', {x:1}), /New unavailable: natives-classes not wired/);
  assert.throws(() => api.GetClass('Vector4'), /GetClass unavailable: natives-classes not wired/);
  assert.throws(() => api.ExecuteStaticFunction('Vector4', 'EmptyVector'), /ExecuteStaticFunction unavailable: natives-classes not wired/);
});

test('mod-provided members are refused in sdk.natives before any host call (GetSystem and ExecuteFunction)', () => {
  const touched = [];
  const spy = (n, v = {}) => () => { touched.push(n); return v; };
  const handler = {ExitGame: spy('ExitGame'), StartMainMenu: spy('StartMainMenu')};
  const TweakXL = {Reload: spy('Reload')}, TDBI = {GetFlat: spy('GetFlat'), GetLocKeyRecord: spy('GetLocKeyRecord', 1)};
  const {mp} = fakeMp({game:{ScriptGameInstance:{GetStatsSystem: spy('GetStatsSystem', {kind:'stats'}),
    GetSystemRequestsHandler: spy('GetSystemRequestsHandler', handler), GetResourceDepot: spy('GetResourceDepot'), GetInkSystem: spy('GetInkSystem')},
    TweakXL, gamedataTweakDBInterface: TDBI}});
  const {api} = setup({mp});
  for (const n of ['SystemRequestsHandler','ResourceDepot','InkSystem','CallbackSystem','DynamicEntitySystem','ScriptableServiceContainer'])
    assert.throws(() => api.ScriptGameInstance.GetSystem(n), new RegExp('Mod-provided getter refused \\(not documented by CyberMP\\): ScriptGameInstance\\.Get' + n + '$'));
  const sgi = mp.game.ScriptGameInstance;
  for (const n of ['GetSystemRequestsHandler','GetResourceDepot','GetInkSystem'])
    assert.throws(() => api.ExecuteFunction(sgi, n), new RegExp('Mod-provided static refused \\(not documented by CyberMP\\): ScriptGameInstance\\.' + n + '$'));
  assert.throws(() => api.ExecuteFunction(TweakXL, 'Reload'), /Mod-provided MpClasses entry refused \(not documented by CyberMP\): TweakXL/);
  assert.throws(() => api.ExecuteFunction(TDBI, 'GetFlat', 'x'), /Mod-provided static refused \(not documented by CyberMP\): gamedataTweakDBInterface.GetFlat/);
  assert.deepEqual(touched, [], 'no host member was called');
  // Vanilla members on the same objects still work.
  assert.deepEqual({...api.ExecuteFunction(sgi, 'GetStatsSystem')}, {kind:'stats'});
  assert.equal(api.ExecuteFunction(TDBI, 'GetLocKeyRecord'), 1);
  assert.deepEqual({...api.ScriptGameInstance.GetSystem('StatsSystem')}, {kind:'stats'});
  assert.deepEqual(touched, ['GetStatsSystem', 'GetLocKeyRecord', 'GetStatsSystem']);
});

test('the sdk.natives refusal lists cover every MOD_STATICS/MOD_CLASSES entry of tools/gen-mpclasses-catalog.cjs', () => {
  const gen = require('../tools/gen-mpclasses-catalog.cjs');
  let calls = 0;
  const hit = () => { calls++; return 1; };
  const game = {};
  for (const [, , cls, names] of gen.MOD_STATICS) { game[cls] = game[cls] || {}; for (const n of names.split(' ')) game[cls][n] = hit; }
  const classes = gen.MOD_CLASSES.flatMap(r => r[2].split(' '));
  for (const cls of classes) game[cls] = {Any: hit};
  const {api} = setup({mp:fakeMp({game}).mp});
  for (const [, , cls, names] of gen.MOD_STATICS) for (const n of names.split(' '))
    assert.throws(() => api.ExecuteFunction(game[cls], n), /Mod-provided static refused/, cls + '.' + n);
  for (const cls of classes) assert.throws(() => api.ExecuteFunction(game[cls], 'Any'), /Mod-provided MpClasses entry refused/, cls);
  for (const n of gen.MOD_STATICS.filter(r => r[2] === 'ScriptGameInstance').flatMap(r => r[3].split(' ')))
    assert.throws(() => api.ScriptGameInstance.GetSystem(n.slice(3)), /Mod-provided getter refused/, n);
  assert.equal(calls, 0);
});

test('GetSystem uses only ScriptGameInstance getters; GetSingleton is explicit', () => {
  const {mp} = fakeMp();
  const {api} = setup({mp});
  assert.deepEqual({...api.ScriptGameInstance.GetSystem('StatsSystem')}, {kind:'stats'});
  assert.throws(() => api.ScriptGameInstance.GetSystem('gameTimeSystem'), /CyberMP API unavailable: GetgameTimeSystem/);
  assert.deepEqual({...api.ScriptGameInstance.GetSingleton('gameTimeSystem')}, {singleton:'gameTimeSystem'});
  assert.equal(api.ScriptGameInstance.Get(), mp.game.ScriptGameInstance);
  assert.throws(() => api.ScriptGameInstance.GetSystem('Bad.Name'), /Invalid native name/);
  const early = setup({mp, stages:['onInit']});
  assert.throws(() => early.api.ScriptGameInstance.GetSystem('StatsSystem'), /not ready/);
  assert.ok(early.api.ScriptGameInstance.GetSingleton('x'));
});

test('Variant host and local paths', () => {
  const {mp} = fakeMp();
  const types = {Int32: v => Number.isInteger(v), Vector3: v => v && typeof v === 'object' && ['x','y','z'].every(k => typeof v[k] === 'number')};
  const rtti = {GetType: t => { if (!types[t]) throw Error('Unknown type: ' + t); return {IsValid: types[t]}; }};
  const {api, natives} = setup({mp, rtti});
  const engine = api.Variant.ToVariant(5, 'Int32');
  assert.equal(engine.engine, true);
  assert.equal(api.Variant.FromVariant(engine), 5);
  assert.equal(api.Variant.Extract(engine), 5);
  const local = api.Variant.Local('Vector3', {x:1, y:2, z:3});
  assert.equal(local.local, true); assert.ok(Object.isFrozen(local) && Object.isFrozen(local.value));
  assert.ok(api.Variant.IsLocal(local)); assert.ok(!api.Variant.IsLocal({...local}));
  assert.deepEqual({...api.Variant.Extract(local)}, {x:1, y:2, z:3});
  assert.throws(() => api.Variant.FromVariant(local), /not an engine Variant/);
  assert.throws(() => api.Variant.Local('Int32', 1.5), /Invalid value for Int32/);
  assert.throws(() => api.Variant.Local('Nope', 1), /Unknown type/);
  assert.equal(natives.capabilities.localVariants, true);
  const bare = setup({mp});
  assert.throws(() => bare.api.Variant.Local('Int32', 1), /Local RTTI unavailable/);
  const legacy = setup({mp, rtti:{Validate:(t, v) => t === 'Int32' && Number.isInteger(v)}});
  assert.equal(legacy.api.Variant.Local('Int32', 3).value, 3);
});

test('Variant.Local copies plain data before validating (no TOCTOU, no silent JSON coercion)', () => {
  const {mp} = fakeMp();
  const checked = [];
  const rtti = {GetType: () => ({IsValid: v => { checked.push(v); return true; }})};
  const {api} = setup({mp, rtti});
  let n = 0;
  const flip = {get x() { return n++ ? 'evil' : 1; }};
  assert.throws(() => api.Variant.Local('T', flip), /plain data/);
  for (const bad of [{x:NaN}, {x:Infinity}, {x:undefined}, {x:() => 1}, {d:new Date(0)}, {m:new Map()}, [1, , 3], 10n, Symbol('s'), undefined, {[Symbol('k')]:1}])
    assert.throws(() => api.Variant.Local('T', bad), /plain data/);
  const cyc = {}; cyc.self = cyc;
  assert.throws(() => api.Variant.Local('T', cyc), /plain data/);
  const src = {a:[1, {b:'c'}], n:null};
  const v = api.Variant.Local('T', src);
  assert.notEqual(v.value, src);
  assert.equal(checked[checked.length - 1], v.value);
  assert.ok(Object.isFrozen(v.value.a[1]));
  src.a[1].b = 'changed';
  assert.equal(v.value.a[1].b, 'c');
  const shared = {k:1};
  assert.equal(api.Variant.Local('T', {p:shared, q:shared}).value.q.k, 1);
});

test('RegisterNativeFunction via injected installOverride dispatches and cleans up', () => {
  const {mp} = fakeMp();
  const installed = [];
  const installOverride = (entry, cls, method, fn) => { const r = {cls, method, fn, removed:false}; installed.push(r); return () => { r.removed = true; }; };
  const rtti = {GetType: t => ({IsValid: t === 'Int32' ? Number.isInteger : () => false})};
  const s = setup({mp, rtti, pluginOpts:{installOverride}});
  let stubCalls = 0;
  const off = s.api.RegisterNativeFunction({className:'MyStubs', methodName:'Add', params:['Int32','Int32'], returnType:'Int32', impl:(a, b) => a + b});
  assert.equal(installed[0].cls, 'MyStubs');
  assert.equal(installed[0].fn(2, 3, () => { stubCalls++; }), 5);
  assert.equal(stubCalls, 0);
  assert.throws(() => installed[0].fn(1, () => {}), /argument count/);
  assert.throws(() => s.api.RegisterNativeFunction({className:'MyStubs', methodName:'Add', impl(){}}), /already registered/);
  const self = {id:1};
  s.api.RegisterClassFunction({className:'PlayerPuppet', methodName:'Score', impl:(me, x) => [me.id + x, 'out'], callStub:true});
  assert.deepEqual(installed[1].fn(self, 4, (...a) => { stubCalls++; assert.deepEqual(a, [4]); }), [5, 'out']);
  assert.equal(stubCalls, 1);
  s.api.RegisterNativeFunction({className:'MyStubs', methodName:'Bad', returnType:'Int32', impl:() => 'x'});
  assert.throws(() => installed[2].fn(() => {}), /Invalid value for Int32/);
  assert.throws(() => s.api.RegisterNativeFunction({className:'MyStubs', methodName:'Later', impl:async () => 1}), /Invalid synchronous/);
  s.api.RegisterNativeFunction({className:'MyStubs', methodName:'Promise', impl:() => Promise.resolve(1)});
  assert.throws(() => installed[3].fn(() => {}), /Async native function not supported/);
  assert.ok(s.reports.length >= 3);
  assert.equal(off(), true); assert.equal(installed[0].removed, true); assert.equal(off(), false);
  s.unload();
  assert.ok(installed.every(r => r.removed));
  assert.throws(() => s.api.RegisterNativeFunction({className:'A', methodName:'B', impl(){}}), /inactive/);
});

test('RegisterNativeFunction falls back to mp.game.override at onInit with an inert slot after unload', () => {
  const calls = [];
  const {mp} = fakeMp({game:{override:(c, m, fn) => calls.push({c, m, fn})}});
  const s = setup({mp, stages:['onTweak']});
  assert.throws(() => s.api.RegisterNativeFunction({className:'S', methodName:'M', impl:async () => 1}), /Invalid synchronous/);
  s.api.RegisterNativeFunction({className:'S', methodName:'M', impl:x => x * 2});
  assert.equal(calls.length, 0);
  s.dispatch('onInit');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].fn(21, () => 'stub'), 42);
  s.unload();
  assert.equal(calls[0].fn(21, x => 'stub:' + x), 'stub:21');
  // A second plugin rebinds the same inert slot without a second mp.game.override.
  const s2 = s.addPlugin('beta');
  const off = s2.api.RegisterNativeFunction({className:'S', methodName:'M', impl:x => x + 1});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].fn(1, () => 'stub'), 2);
  assert.throws(() => s2.api.RegisterNativeFunction({className:'S', methodName:'M', impl:x => x}), /already registered/);
  assert.equal(off(), true);
  assert.equal(s2.entry.cleanups.length, 0);
  assert.equal(calls[0].fn(5, x => 'stub:' + x), 'stub:5');
  s2.api.RegisterNativeFunction({className:'S', methodName:'M', impl:x => x * 3});
  assert.equal(calls[0].fn(5, () => 'stub'), 15);
});

test('RegisterNativeFunction pending at onInit is dequeued on unload', () => {
  const calls = [];
  const {mp} = fakeMp({game:{override:(c, m, fn) => calls.push({c, m, fn})}});
  const s = setup({mp, stages:['onTweak']});
  s.api.RegisterNativeFunction({className:'P', methodName:'Q', impl:() => 1});
  assert.equal(s.queued.size, 1);
  s.unload();
  assert.equal(s.queued.size, 0);
  s.dispatch('onInit');
  assert.equal(calls.length, 0);
  assert.equal(s.natives.diagnostics().nativeFunctions, 0);
});

test('SystemUpdate orders by group, stage, bucket, registration; deltaMs null without getTimer; clearTick on last unregister', () => {
  const {mp, ticks} = fakeMp();
  const {api, reports} = setup({mp});
  const seen = [];
  const U = api.SystemUpdate;
  assert.deepEqual({...U.UpdateBucketMask}, {Vehicle:1, Character:2, AttachedObject:4, Everything:7});
  assert.equal(U.UpdateTickGroup.Unknown, 13); assert.equal(U.UpdateBucketStage.Entities_PostServiceEvents, 11);
  const a = U.Register(U.UpdateTickGroup.PostBuckets, i => seen.push('post:' + i.frame + ':' + i.deltaMs));
  const b = U.Register({buckets:U.UpdateBucketMask.Everything, stage:U.UpdateBucketStage.AnimationUpdate}, i => seen.push('anim:' + i.bucket));
  U.Register({buckets:U.UpdateBucketMask.Character, stage:U.UpdateBucketStage.Entities_PreTick}, i => seen.push('pre:' + i.bucket));
  U.Register(U.UpdateTickGroup.FrameBegin, () => seen.push('begin'));
  U.Register(U.UpdateTickGroup.FrameBegin, () => { throw Error('bad'); });
  assert.equal(ticks.size, 1);
  [...ticks.values()][0]();
  assert.deepEqual(seen, ['begin', 'pre:1', 'anim:0', 'anim:1', 'anim:2', 'post:1:null']);
  assert.equal(reports[0].phase, 'SystemUpdate');
  assert.throws(() => U.Register(13, () => {}), /Invalid UpdateTickGroup/);
  assert.throws(() => U.Register({buckets:0, stage:0}, () => {}), /Invalid UpdateBucketMask/);
  assert.throws(() => U.Register(0, async () => {}), /Invalid synchronous/);
  assert.equal(a(), true); assert.equal(b(), true);
  assert.equal(ticks.size, 1);
});

test('SystemUpdate computes deltaMs from mp.getTimer and clears tick when empty and on stop', () => {
  let now = 1000;
  const {mp, ticks} = fakeMp({mp:{getTimer:() => now}});
  const {api, natives} = setup({mp});
  const deltas = [];
  const off = api.SystemUpdate.Register(0, i => deltas.push(i.deltaMs));
  const tick = [...ticks.values()][0];
  tick(); now += 16; tick(); now += 17; tick();
  assert.deepEqual(deltas, [null, 16, 17]);
  off();
  assert.equal(ticks.size, 0);
  api.SystemUpdate.Register(0, () => {});
  assert.equal(ticks.size, 1);
  natives.stop();
  assert.equal(ticks.size, 0);
});

test('GameSystem maps lifecycle and rejects save/pause hooks', () => {
  const {mp, ticks} = fakeMp();
  const s = setup({mp, stages:[]});
  for (const hook of ['OnGameSave','OnGameLoad','OnGamePaused','OnGameResumed','OnStreamingWorldLoaded'])
    assert.throws(() => s.api.GameSystem.Define({[hook]() {}}), /IGameSystem save\/pause hooks are not GameSystem members/);
  assert.throws(() => s.api.GameSystem.Define({Foo() {}}), /Unknown IGameSystem member/);
  assert.throws(() => s.api.GameSystem.Define({OnInitialize: async () => {}}), /Invalid synchronous/);
  const log = [];
  s.api.GameSystem.Define({
    OnInitialize() { log.push('init'); }, OnWorldAttached() { log.push('attach'); }, OnAfterWorldAttach() { log.push('after'); },
    OnUpdate(i) { log.push('update:' + i.frame); }, OnWorldDetached() { log.push('detach'); }, OnUninitialize() { log.push('uninit'); }
  });
  s.dispatch('onInit'); s.dispatch('onGameLoaded');
  [...ticks.values()][0]();
  s.unload();
  assert.deepEqual(log, ['init', 'attach', 'after', 'update:1', 'detach', 'uninit']);
  assert.equal(ticks.size, 0);
});

const sysDef = log => ({OnInitialize() { log.push('init'); }, OnWorldAttached() { log.push('attach'); }, OnUpdate() { log.push('update'); }, OnUninitialize() { log.push('uninit'); }});

test('GameSystem: unload before stages runs no hooks and leaves no tick (unregister and liveness guard)', () => {
  for (const onStageReturnsTrue of [false, true]) {
    const {mp, ticks} = fakeMp();
    const s = setup({mp, stages:[], onStageReturnsTrue});
    const log = [];
    s.api.GameSystem.Define(sysDef(log));
    assert.equal(s.queued.size, 2);
    s.unload();
    if (!onStageReturnsTrue) assert.equal(s.queued.size, 0);
    s.dispatch('onInit'); s.dispatch('onGameLoaded');
    assert.deepEqual(log, []);
    assert.equal(ticks.size, 0);
    assert.equal(s.natives.diagnostics().updates, 0);
    assert.equal(s.entry.cleanups.length, 0);
  }
});

test('GameSystem: unload between onInit and onGameLoaded skips attach/update', () => {
  const {mp, ticks} = fakeMp();
  const s = setup({mp, stages:[], onStageReturnsTrue:true});
  const log = [];
  s.api.GameSystem.Define(sysDef(log));
  s.dispatch('onInit');
  s.unload();
  s.dispatch('onGameLoaded');
  assert.deepEqual(log, ['init', 'uninit']);
  assert.equal(ticks.size, 0);
});

test('GameSystem: Define after onInit runs OnInitialize now and queues onGameLoaded; after onGameLoaded runs both', () => {
  const {mp, ticks} = fakeMp();
  const s = setup({mp, stages:['onTweak','onInit']});
  const log = [];
  assert.equal(s.api.GameSystem.Define(sysDef(log)), true);
  assert.deepEqual(log, ['init']);
  s.dispatch('onGameLoaded');
  assert.deepEqual(log, ['init', 'attach']);
  assert.equal(ticks.size, 1);
  const late = setup({mp:fakeMp().mp});
  const log2 = [];
  late.api.GameSystem.Define(sysDef(log2));
  assert.deepEqual(log2, ['init', 'attach']);
  assert.equal(late.queued.size, 0);
  late.unload();
  assert.deepEqual(log2, ['init', 'attach', 'uninit']);
  assert.equal(late.natives.diagnostics().updates, 0);
});

test('SystemUpdate: manual unregister drains entry.cleanups; per-plugin cap', () => {
  const {mp} = fakeMp();
  const s = setup({mp});
  for (let i = 0; i < 1000; i++) s.api.SystemUpdate.Register(0, () => {})();
  assert.equal(s.entry.cleanups.length, 0);
  const offs = [];
  for (let i = 0; i < 128; i++) offs.push(s.api.SystemUpdate.Register(0, () => {}));
  assert.throws(() => s.api.SystemUpdate.Register(0, () => {}), /per-plugin registration limit/);
  offs.pop()();
  s.api.SystemUpdate.Register(0, () => {});
  s.unload();
  assert.equal(s.natives.diagnostics().updates, 0);
});

test('LaunchParameters return a deep-frozen copy and enforce limits', () => {
  const settings = {server:{host:'127.0.0.1', ports:[1, 2]}, lang:'ro'};
  const {mp} = fakeMp({mp:{getLauncherSettings:() => settings}});
  const {api, natives} = setup({mp});
  const got = api.LaunchParameters.Get();
  assert.notEqual(got, settings);
  assert.ok(Object.isFrozen(got) && Object.isFrozen(got.server) && Object.isFrozen(got.server.ports));
  assert.equal(api.LaunchParameters.Has('lang'), true);
  assert.equal(api.LaunchParameters.Has('toString'), false);
  assert.equal(api.LaunchParameters.GetValue('lang'), 'ro');
  assert.equal(natives.capabilities.launchParameters, true);
  const json = setup({mp:fakeMp({mp:{getLauncherSettingsJSON:() => '{"a":{"b":1}}'}}).mp});
  assert.equal(json.api.LaunchParameters.GetValue('a').b, 1);
  const big = setup({mp:fakeMp({mp:{getLauncherSettingsJSON:() => '"' + 'x'.repeat(70000) + '"'}}).mp});
  assert.throws(() => big.api.LaunchParameters.Get(), /64 KiB/);
});

test('TweakDB facade: documented ops, Try variants, stage gate, undocumented ops', () => {
  const {mp} = fakeMp();
  const s = setup({mp, stages:[], hashing:{Murmur3_32:murmur3}});
  assert.throws(() => s.api.TweakDB.GetRecord('Items.X'), /not ready/);
  s.dispatch('onTweak');
  const T = s.api.TweakDB;
  assert.equal(T.Get(), T);
  assert.deepEqual({...T.GetRecord('Items.X')}, {record:'Items.X'});
  assert.deepEqual({...T.TryGetValue('Items.Missing.flat')}, {ok:false, value:null});
  assert.deepEqual({...T.TryGetValue('Items.Throw.flat')}, {ok:false, value:null});
  assert.equal(T.TryGetValue('Items.A.flat').ok, true);
  assert.equal(T.GetRecordsByType('gamedataItem_Record')[0].type, 'gamedataItem_Record');
  assert.equal(T.CreateRecord('Items.New', 'gamedataItem_Record'), 'Items.New<gamedataItem_Record');
  assert.throws(() => T.CreateRecord('Items.New'), /record type/);
  assert.throws(() => T.SetFlats('Items.A', 'x'), /Expected array/);
  assert.equal(T.SetFlats('Items.A', [1]), true);
  assert.throws(() => T.GetRecord(123), /record path/);
  for (const op of ['AddQuery','ReplaceQuery','AddFlat','AddFlats','RemoveFlat','RemoveRecord','CreateFlatValue','AddGroupTag','ReplaceGroupTag','HasGroupTag'])
    assert.throws(() => T[op]('x'), new RegExp('TweakDB.' + op + ' unavailable: not documented'));
  // HasQuery over the documented query(): true only on a non-empty result, otherwise it throws (never false).
  assert.equal(T.HasQuery('Query.Weapons'), true);
  const q = r => { const m = fakeMp(); m.mp.game.TweakDB.query = () => r; const t = setup({mp:m.mp, stages:['onTweak']}); return () => t.api.TweakDB.HasQuery('Query.X'); };
  assert.throws(q([]), /TweakDB.HasQuery unknown: query returned no ids/);
  assert.throws(q(null), /Unexpected host result: query/);
  assert.throws(q('x'), /Unexpected host result: query/);
  assert.throws(() => T.HasQuery(''), /record path/);
  assert.throws(() => setup({mp:fakeMp().mp, stages:[]}).api.TweakDB.HasQuery('Query.X'), /not ready/);
  // GetDefaultFlatValue comes from src/engine-layouts.js FlatValues (core.js wiring); without it, it throws.
  assert.throws(() => T.GetDefaultFlatValue('Bool'), /GetDefaultFlatValue unavailable: engine layouts not bundled/);
  assert.equal(T.RecordBaseHash('gamedataItem_Record'), murmur3('gamedataItem_Record'));
  assert.equal(s.natives.capabilities.tweakDB, true);
});

// Default probe: new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion() (vanilla members). The Codeware
// getter ScriptGameInstance.GetSystemRequestsHandler is never called. Other tests pass an embedder chain over a synthetic getter.
const PROBE = [['GetVersionSource','GetGameVersion']];
test('game version: default probe through a new inkMenuScenario, the Codeware getter is never called and is refused as a probe', () => {
  let touched = 0, scenarios = 0;
  const mp = fakeMp({game:{ScriptGameInstance:{GetSystemRequestsHandler:() => { touched++; return {GetGameVersion:() => '2.50'}; }}}}).mp;
  const d = setup({mp});
  assert.equal(d.natives.capabilities.gameVersion, false, 'no inkMenuScenario constructor');
  assert.equal(d.natives.gameVersion.resolve(), null);
  assert.equal(d.natives.gameVersion.status(), 'failed');
  assert.equal(d.natives.diagnostics().capabilities.gameVersion, false);
  assert.equal(touched, 0);
  const scenario = handler => function inkMenuScenario() { scenarios++; this.GetSystemRequestsHandler = () => handler; };
  const ok = setup({mp:fakeMp({game:{inkMenuScenario:scenario({GetGameVersion:() => '2.31'}), ScriptGameInstance:{GetSystemRequestsHandler:() => { touched++; return null; }}}}).mp, stages:['onTweak','onInit']});
  assert.equal(ok.natives.capabilities.gameVersion, 'deferred');
  assert.throws(() => ok.natives.gameVersion.resolve(), /not ready/);
  assert.equal(scenarios, 0, 'no host access before the world loads');
  ok.dispatch('onGameLoaded');
  assert.equal(ok.natives.gameVersion.resolve().patch, '2.31');
  assert.equal(ok.natives.gameVersion.status(), 'resolved');
  assert.equal(scenarios, 1);
  for (const handler of [null, {}, {GetGameVersion:() => 231}, {GetGameVersion:() => ''}, {GetGameVersion:() => Promise.resolve('2.31')}]) {
    const f = setup({mp:fakeMp({game:{inkMenuScenario:scenario(handler)}}).mp});
    assert.equal(f.natives.gameVersion.resolve(), null);
    assert.equal(f.natives.gameVersion.status(), 'failed');
  }
  // An embedder array replaces the default probe; [] disables it.
  const off = setup({mp:fakeMp({game:{inkMenuScenario:scenario({GetGameVersion:() => '2.31'})}}).mp, versionProbes:[]});
  assert.equal(off.natives.capabilities.gameVersion, false);
  assert.equal(off.natives.gameVersion.resolve(), null);
  assert.throws(() => setup({mp, versionProbes:'x'}), /Invalid game version probes/);
  assert.equal(touched, 0);
  assert.throws(() => setup({mp, versionProbes:[['GetSystemRequestsHandler','GetGameVersion']]}), /Mod-provided getter refused/);
  assert.throws(() => setup({mp, versionProbes:[[]]}), /Invalid game version probe/);
  assert.throws(() => setup({mp, versionProbes:['GetX']}), /Invalid game version probe/);
  assert.throws(() => setup({mp, versionProbes:[['constructor']]}), /Invalid native name/);
  assert.equal(touched, 0);
});

test('game version: resolve, unknown, missing natives, diagnostics', () => {
  const withVersion = v => fakeMp({game:{ScriptGameInstance:{GetVersionSource:() => ({GetGameVersion:() => v})}}}).mp;
  const setup0 = setup;
  { const setup = o => setup0({versionProbes:PROBE, ...o});
  const a = setup({mp:withVersion('2.50')});
  assert.equal(a.natives.capabilities.gameVersion, 'deferred');
  assert.equal(a.natives.gameVersion.get(), null);
  const r = a.natives.gameVersion.resolve();
  assert.deepEqual({...r.fileVer}, {major:3, minor:0, build:88, revision:46235});
  assert.equal(r.patch, '2.50');
  assert.deepEqual({major:r.semver.major, minor:r.semver.minor, patch:r.semver.patch}, {major:2, minor:5, patch:0});
  assert.equal(a.natives.gameVersion.sdkRuntimeSemVer(), r.semver);
  assert.equal(a.natives.diagnostics().capabilities.gameVersion, true);
  const hf = setup({mp:withVersion('1.63 Hotfix 1')}).natives.gameVersion.resolve();
  assert.deepEqual({...hf.fileVer}, {major:3, minor:0, build:72, revision:54038});
  assert.equal(hf.semver, null);
  const unknown = setup({mp:withVersion('Phantom Liberty')}).natives.gameVersion.resolve();
  assert.equal(unknown.raw, 'Phantom Liberty'); assert.equal(unknown.fileVer, null); assert.equal(unknown.patch, null);
  const future = setup({mp:withVersion('2.60')}).natives.gameVersion.resolve();
  assert.equal(future.fileVer, null); assert.equal(future.patch, '2.60');
  const missing = setup({mp:fakeMp().mp});
  assert.equal(missing.natives.gameVersion.resolve(), null);
  assert.equal(missing.natives.gameVersion.status(), 'failed');
  assert.equal(missing.natives.diagnostics().capabilities.gameVersion, false);
  assert.throws(() => setup({mp:withVersion('2.50'), stages:['onInit']}).natives.gameVersion.resolve(), /not ready/);
  const injected = setup({mp:withVersion('2.21'), values:{FindRuntimeByPatch:p => p === '2.21' ? {fileVer:{major:3, minor:0, build:78, revision:57301}} : null}});
  assert.equal(injected.natives.gameVersion.resolve().fileVer.revision, 57301);
  const probes = setup({mp:fakeMp({game:{ScriptGameInstance:{GetX:() => ({GetV:() => '2.31'})}}}).mp, versionProbes:[['Missing'], ['GetX','GetV']]});
  assert.equal(probes.natives.gameVersion.resolve().fileVer.build, 80);
  }
});

test('game version evaluate matrix (PluginSystem.cpp + App.cpp rules)', () => {
  const at = v => { const s = setup({mp:fakeMp({game:{ScriptGameInstance:{GetVersionSource:() => ({GetGameVersion:() => v})}}}).mp, versionProbes:PROBE}); s.natives.gameVersion.resolve(); return s.natives.gameVersion; };
  const gv = at('2.50');
  const IND = {major:65535, minor:65535, build:65535, revision:65535};
  assert.deepEqual({...gv.evaluate(IND)}, {compatible:true, reason:'runtime independent'});
  assert.equal(gv.evaluate(gv.RUNTIME_VERSION_2_50).compatible, true);
  assert.equal(gv.evaluate(gv.RUNTIME['2.31']).compatible, false);
  const unresolved = setup({mp:fakeMp().mp}).natives.gameVersion;
  assert.deepEqual({...unresolved.evaluate(gv.RUNTIME_VERSION_2_50)}, {compatible:null, reason:'game version unknown'});
  const old = at('2.31');
  assert.deepEqual({...old.evaluate(old.RUNTIME['2.31'])}, {compatible:false, reason:'game below 2.50'});
  assert.equal(old.evaluate(IND).compatible, true);
  assert.equal(at('2.70').evaluate(gv.RUNTIME_VERSION_2_50).compatible, null);
  assert.throws(() => gv.evaluate({major:1}), /Invalid FileVer/);
  assert.throws(() => gv.evaluate({major:70000, minor:0, build:0, revision:0}), /Invalid FileVer/);
  assert.equal(gv.parsePatch('v2.5').patch, '2.50');
  assert.equal(gv.parsePatch('2.5.0'), null);
});

test('capabilities are frozen and reflect the host', () => {
  const {natives} = setup({mp:fakeMp().mp});
  assert.ok(Object.isFrozen(natives.capabilities));
  assert.equal(natives.capabilities.gameCalls, true);
  assert.equal(natives.capabilities.scriptGameInstance, true);
  assert.equal(natives.capabilities.variants, true);
  assert.equal(natives.capabilities.nativeFunctionBinding, false);
  assert.equal(natives.capabilities.systemUpdate, true);
  assert.equal(natives.capabilities.launchParameters, false);
  assert.throws(() => createGameNatives({side:'x', mp:{}, report(){}, requireStage(){}}), /Invalid game natives side/);
  assert.throws(() => createGameNatives({side:'client', mp:{}}), /Invalid game natives wiring/);
});

test('integration with sdk-values FindRuntimeByPatch and hashing Murmur3_32 when those modules are present', {skip:!['sdk-values.js','hashing.js'].every(f => fs.existsSync(path.join(project, 'src', f)))}, () => {
  const src = ['core.js','sdk-values.js','hashing.js'].map(f => fs.readFileSync(path.join(project, 'src', f), 'utf8')).join('\n');
  const {values, hashing} = vm.runInNewContext(src + '\n({values:createSdkValues(RED4extMP.versions), hashing:RED4extMPHashing})', {console});
  const mp = fakeMp({game:{ScriptGameInstance:{GetVersionSource:() => ({GetGameVersion:() => '2.12 Hotfix 1'})}}}).mp;
  const s = setup({mp, values, hashing, versionProbes:PROBE});
  const r = s.natives.gameVersion.resolve();
  assert.deepEqual({...r.fileVer}, {major:3, minor:0, build:76, revision:64179});
  assert.equal(s.api.TweakDB.RecordBaseHash('gamedataItem_Record'), murmur3('gamedataItem_Record'));
});
