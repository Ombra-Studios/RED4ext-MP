// natives-core: src/natives-classes.js (ExecuteStaticFunction, GetClass, New, limited CStack) and
// tools/gen-mpclasses-catalog.cjs, against mock CyberMP hosts. The module is loaded in a vm like tests/port.test.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), os = require('node:os');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'natives-classes.js'), 'utf8');
const createNativesClasses = vm.runInNewContext(source + '\ncreateNativesClasses', {console, JSON, Promise});
const gen = require('../tools/gen-mpclasses-catalog.cjs');
const quietStderr = {stdio:['ignore', 'pipe', 'pipe']};
// Standard MIT text with the package's copyright line (the generator embeds the package's own LICENSE file).
const MIT_TEXT = ['MIT License', '', 'Copyright (c) 2025 CyberMP and its contributors', '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:', '',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.', '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.'].join('\n');

// Same line format as @cybermp/client-types@2.7.1 out/game.d.ts (synthetic entries, no upstream text).
const FIXTURE = [
  '// THIS CODE IS GENERATED, PLEASE DO NOT EDIT THIS',
  'type Handle<T = any> = T;',
  '',
  'export interface MpGlobals {',
  '    "GetPlayer"(): Handle<PlayerPuppet>;',
  '}',
  '',
  'export class IScriptable {',
  '    "GetClassName"(): string;',
  '}',
  '',
  'export class Vector4 {',
  '    "w": number;',
  '    "x": number;',
  '    "y": number;',
  '    "z": number;',
  '    static "Distance"(from: Vector4, to: Vector4): number;',
  '    static "EmptyVector"(): Vector4;',
  '    static "Rand2"(min?: number, max?: number): Vector4;',
  '    static "Sum"(first: number, ...rest: number[]): number;',
  '    static "Pairs"(): [number, number][];',
  '}',
  '',
  'export class gameStatModifierData_Deprecated extends IScriptable {',
  '    "modifierType": number;',
  '    "statType": number;',
  '}',
  '',
  'export class gameConstantStatModifierData_Deprecated extends gameStatModifierData_Deprecated {',
  '    "value": number;',
  '}',
  '',
  'export class gameObject extends IScriptable {',
  '    static "GetTargetAngleInInt"(target: Handle<gameObject>, owner: Handle<gameObject>): [number, boolean];',
  '    static "GetTargetAngleInInt"(target: Handle<gameObject>): number;',
  '    static "GetAngles"(target: Handle<gameObject>, cache: Map<string, number>): [number, number, Vector4];',
  '    "GetEntityID"(): number;',
  '}',
  '',
  'export class ScriptGameInstance {',
  '    static "GetStatsSystem"(): Handle<gameStatsSystem>;',
  '    static "GetCallbackSystem"(): Handle<CallbackSystem>;',
  '    static "GetResourceDepot"(): Handle<ResourceDepot>;',
  '    static "GetSplit"(value: number): [number, number];',
  '}',
  '',
  'export class gameStatsSystem extends IScriptable {',
  '    "AddModifier"(objID: number, modifier: Handle<gameStatModifierData_Deprecated>): boolean;',
  '}',
  '',
  'export class StatsSystem extends gameStatsSystem {',
  '    static "Odd"(): void;',
  '}',
  '',
  'export class Codeware_Localization_LocalizationSystem extends IScriptable {',
  '    "interfaceLanguage": string;',
  '    static "GetInstance"(): Handle<Codeware_Localization_LocalizationSystem>;',
  '}',
  '',
  'export class TweakDBManager extends IScriptable {',
  '    static "SetFlat"(path: string, value: any): boolean;',
  '}',
  '',
  'export class TweakXL extends IScriptable {',
  '    static "Reload"(): void;',
  '}',
  '',
  'export class Reflection extends IScriptable {',
  '    static "Call"(self: any, name: string): any;',
  '}',
  '',
  'export class ScriptableService extends IScriptable {',
  '}',
  '',
  'export class ScriptableEnv extends ScriptableService {',
  '    static "Get"(name: string): Handle<ScriptableService>;',
  '}',
  '',
  'export class CallbackSystem extends IScriptable {',
  '    "RegisterCallback"(name: string): void;',
  '}',
  '',
  'export class ResourceDepot extends IScriptable {',
  '}',
  '',
  'export class gameVanillaHelper extends IScriptable {',
  '    static "Wrap"(service: Handle<ScriptableService>): void;',
  '    static "Popup"(): Handle<Codeware.Localization.LocalizationSystem>;',
  '    static "Plain"(ResourceDepot: number): number;',
  '}',
  '',
  'export interface MpClasses {',
  '    "IScriptable": typeof IScriptable;',
  '    "Vector4": typeof Vector4;',
  '    "gameStatModifierData_Deprecated": typeof gameStatModifierData_Deprecated;',
  '    "gameConstantStatModifierData_Deprecated": typeof gameConstantStatModifierData_Deprecated;',
  '    "gameObject": typeof gameObject;',
  '    "ScriptGameInstance": typeof ScriptGameInstance;',
  '    "gameStatsSystem": gameStatsSystem;',
  '    "StatsSystem": StatsSystem;',
  '    "Codeware.Localization.LocalizationSystem": typeof Codeware_Localization_LocalizationSystem;',
  '    "TweakDBManager": typeof TweakDBManager;',
  '    "TweakXL": typeof TweakXL;',
  '    "Reflection": typeof Reflection;',
  '    "ScriptableService": typeof ScriptableService;',
  '    "ScriptableEnv": typeof ScriptableEnv;',
  '    "CallbackSystem": CallbackSystem;',
  '    "ResourceDepot": typeof ResourceDepot;',
  '    "gameVanillaHelper": typeof gameVanillaHelper;',
  '}',
  ''
].join('\n');
const CATALOG = gen.build(FIXTURE);

function mockGame(log = []) {
  class Vector4 {
    constructor(x = 0, y = 0, z = 0, w = 0) { log.push(['new Vector4', x, y, z, w]); Object.assign(this, {x, y, z, w}); }
    static Distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }
    static EmptyVector() { return new Vector4(); }
    static Rand2(...a) { return a.length; }
    static Sum(...a) { return a.reduce((x, y) => x + y, 0); }
    static Pairs() { return [[1, 2]]; }
  }
  class Modifier { constructor() { log.push(['new Modifier']); } }
  const stats = {AddModifier: () => true};
  let angles = [1, true], split = [1, 2];
  const gameObject = class { static GetTargetAngleInInt(...a) { return a.length === 2 ? angles : 7; } static GetAngles() { return angles; } };
  return {
    Vector4, gameObject, gameConstantStatModifierData_Deprecated: Modifier, gameStatModifierData_Deprecated: class {},
    IScriptable: class {}, StatsSystem: stats, gameStatsSystem: stats,
    ScriptGameInstance: {GetStatsSystem: () => stats, GetCallbackSystem: () => 'cb', GetResourceDepot: () => 'depot', GetSplit: () => split},
    // Mod classes are present on the mock host: refusal must come from the catalog, not from a missing host member.
    'Codeware.Localization.LocalizationSystem': class { static GetInstance() { return 'loc'; } },
    TweakDBManager: class { static SetFlat() { log.push(['SetFlat']); return true; } },
    TweakXL: class { static Reload() { log.push(['Reload']); } },
    Reflection: class { static Call() { log.push(['Call']); } },
    ScriptableEnv: class { static Get() { return 'svc'; } }, ResourceDepot: class {},
    gameVanillaHelper: class { static Plain(x) { return x; } static Wrap() {} static Popup() {} },
    setSplit: v => { split = v; },
    setAngles: v => { angles = v; }, stats, log
  };
}

const STAGES = ['onTweak', 'onInit', 'onGameLoaded'];
function setup({side = 'client', game = mockGame(), mp, catalog = CATALOG, stages = STAGES, natives} = {}) {
  const seen = new Set(stages);
  const requireStage = list => { if (side !== 'client') throw Error('Game natives are client-only'); if (!list.some(s => seen.has(s))) throw Error('Game stage not ready'); };
  const runtime = createNativesClasses({side, mp: mp === undefined ? {game} : mp, requireStage, catalog});
  const entry = {info: {id: 'alpha'}, cleanups: []};
  let active = true;
  const requireActive = () => { if (!active) throw Error('Plugin inactive or resource stopped'); };
  const api = runtime.forPlugin(entry, requireActive, {natives});
  const unload = () => { active = false; for (const fn of entry.cleanups.splice(0).reverse()) fn(); };
  return {runtime, api, entry, game, unload, dispatch: s => seen.add(s)};
}

// ---------------------------------------------------------------- generator

test('generator parses MpClasses kinds, arity, optional/rest parameters and tuple lengths', () => {
  assert.equal(CATALOG.format, 2);
  assert.equal(CATALOG.source, '@cybermp/client-types');
  assert.equal(CATALOG.version, '2.7.1');
  assert.equal(CATALOG.license, 'MIT');
  assert.match(CATALOG.notice, /MIT, Copyright \(c\) 2025 CyberMP and its contributors/);
  assert.deepEqual(CATALOG.counts, {entries: 17, classes: 7, systems: 2, mods: 8, statics: 15, modStatics: 4});
  assert.ok(CATALOG.mods.every(u => /^https:\/\/github\.com\/psiberx\/cp2077-(codeware|tweak-xl|archive-xl)\/tree\/[0-9a-f]{40}$/.test(u)), 'mod sources pinned to commits');
  const row = k => CATALOG.rows.find(r => r[0] === k);
  assert.deepEqual(row('Vector4').slice(0, 5), ['Vector4', -1, 0, 'Distance/2/2/0;EmptyVector/0/0/0;Rand2/0/2/0;Sum/1/-1/0;Pairs/0/0/0', 'w,x,y,z']);
  assert.equal(row('gameObject')[3], 'GetTargetAngleInInt/1/2/0.2;GetAngles/2/2/3', 'overloads merge; Map<string, number> commas stay nested; tuple lengths');
  assert.equal(row('StatsSystem')[2], 1);
  assert.equal(row('gameStatsSystem')[2], 1);
  const cons = row('gameConstantStatModifierData_Deprecated');
  assert.equal(CATALOG.rows[cons[1]][0], 'gameStatModifierData_Deprecated');
  assert.equal(row('Codeware.Localization.LocalizationSystem')[5], 'Codeware_Localization_LocalizationSystem');
  assert.equal(gen.tupleLength('[boolean, physicsTraceResult]'), 2);
  assert.equal(gen.tupleLength('[number]'), 1, 'void method with one out: no ret slot, length still recorded');
  assert.equal(gen.tupleLength('[a, b][]'), 0);
  assert.equal(gen.tupleLength('number[]'), 0);
  assert.deepEqual(gen.signature('(a: number, b?: string): void;'), {min: 1, max: 2, shape: 0});
  assert.deepEqual([...gen.typeRefs('(ResourceDepot: number, b?: Handle<CallbackSystem>): void;')].sort(), ['CallbackSystem', 'Handle', 'number', 'void']);
});

test('generator --only keeps parent chains, --no-fields drops fields, malformed input fails closed', () => {
  const sub = gen.build(FIXTURE, {only: ['gameConstantStatModifierData_Deprecated']});
  assert.equal(sub.subset, true);
  assert.deepEqual(sub.rows.map(r => r[0]), ['IScriptable', 'gameStatModifierData_Deprecated', 'gameConstantStatModifierData_Deprecated']);
  assert.equal(sub.rows[2][1], 1);
  assert.equal(sub.rows[1][1], 0);
  assert.throws(() => gen.build(FIXTURE, {only: ['Nope']}), /Unknown MpClasses key/);
  assert.throws(() => gen.build(FIXTURE, {only: []}), /non-empty/);
  for (const k of ['TweakDBManager', 'TweakXL', 'Reflection', 'ScriptableEnv', 'CallbackSystem', 'Codeware.Localization.LocalizationSystem'])
    assert.throws(() => gen.build(FIXTURE, {only: [k]}), /Mod-provided MpClasses entry refused/, k);
  assert.deepEqual(gen.build(FIXTURE, {only: ['ScriptGameInstance']}).rows[0][3], 'GetStatsSystem/0/0/0;!GetCallbackSystem/0/0/0;!GetResourceDepot/0/0/0;GetSplit/1/1/2', 'mod statics stay marked in subsets');
  const bare = gen.build(FIXTURE, {fields: false});
  assert.equal(bare.fields, false);
  assert.ok(bare.rows.every(r => r[4] === ''));
  assert.throws(() => gen.build(FIXTURE.replace('    "w": number;', '    weird line')), /Unexpected class member line/);
  assert.throws(() => gen.build(FIXTURE.replace('export interface MpClasses {', 'export interface Other {')), /MpClasses interface not found/);
  assert.throws(() => gen.build(FIXTURE.replace('"Vector4": typeof Vector4;', '"Vector4": typeof Missing;')), /without class declaration/);
  assert.throws(() => gen.build(FIXTURE.replace('"IScriptable": typeof IScriptable;', '"Vector4": typeof IScriptable;')), /Duplicate MpClasses key/);
  assert.throws(() => gen.checkPackage({name: '@cybermp/client-types', version: '2.7.2', license: 'MIT'}), /pinned to/);
  assert.throws(() => gen.checkPackage({name: '@cybermp/client-types', version: '2.7.1', license: 'GPL-3.0'}), /Unexpected license/);
  assert.throws(() => gen.checkPackage({name: 'other', version: '2.7.1', license: 'MIT'}), /Expected/);
  assert.equal(gen.checkPackage({name: '@cybermp/client-types', version: '2.7.1', license: 'MIT'}), true);
});

test('generator marks mod entries (dotted, pinned list, descendants) and mod statics (pinned list, signature refs)', () => {
  const row = k => CATALOG.rows.find(r => r[0] === k);
  for (const k of ['Codeware.Localization.LocalizationSystem', 'TweakDBManager', 'TweakXL', 'Reflection', 'ScriptableService', 'ResourceDepot'])
    assert.equal(row(k)[2], 2, k);
  assert.deepEqual(row('ScriptableEnv').slice(2, 5), [2, '', ''], 'derives from a mod class; statics and fields dropped');
  assert.equal(row('CallbackSystem')[2], 2, 'mod marking wins over the instance-typed kind');
  assert.equal(row('TweakDBManager')[3], '', 'SetFlat is not listed at all');
  assert.equal(row('gameVanillaHelper')[3], '!Wrap/1/1/0;!Popup/0/0/0;Plain/1/1/0', 'signature refs mark statics; parameter names are ignored');
  // Every pinned list entry cites a source of a pinned repository.
  for (const [src, p] of [...gen.MOD_CLASSES, ...gen.MOD_STATICS]) {
    assert.ok(gen.MOD_SOURCES[src], src);
    assert.match(p, /^(src|scripts)\//, p);
  }
  const names = gen.MOD_CLASSES.flatMap(r => r[2].split(' '));
  for (const n of ['TweakDBManager', 'TweakDBBatch', 'TweakXL', 'ArchiveXL', 'Codeware', 'Reflection', 'ReflectionStaticFunc', 'CallbackSystem', 'ResourceDepot', 'ScriptableService'])
    assert.ok(names.includes(n), n);
});

test('generator CLI writes the catalog only for the pinned MIT package', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mpclasses-'));
  try {
    fs.mkdirSync(path.join(dir, 'out'));
    fs.writeFileSync(path.join(dir, 'out', 'game.d.ts'), FIXTURE);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: '@cybermp/client-types', version: '2.7.1', license: 'MIT'}));
    const tool = path.join(root, 'tools', 'gen-mpclasses-catalog.cjs'), out = path.join(dir, 'cat', 'mpclasses.json');
    // No LICENSE next to package.json: refused (the MIT permission notice must travel with the catalog).
    assert.throws(() => execFileSync(process.execPath, [tool, '--input', path.join(dir, 'out', 'game.d.ts'), '--out', out], quietStderr));
    fs.writeFileSync(path.join(dir, 'LICENSE'), 'Copyright (c) 2025 CyberMP and its contributors\nAll rights reserved.');
    assert.throws(() => execFileSync(process.execPath, [tool, '--input', path.join(dir, 'out', 'game.d.ts'), '--out', out], quietStderr));
    assert.equal(fs.existsSync(out), false);
    fs.writeFileSync(path.join(dir, 'LICENSE'), MIT_TEXT.replace(/\n/g, '\r\n'));
    execFileSync(process.execPath, [tool, '--input', path.join(dir, 'out', 'game.d.ts'), '--out', out, '--only', 'Vector4'], quietStderr);
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepEqual(written.rows.map(r => r[0]), ['Vector4']);
    assert.equal(written.licenseText, MIT_TEXT.replace(/\n/g, '\r\n'), 'full LICENSE text embedded verbatim');
    assert.ok(require('../tools/build.cjs').DATA_FILES['mpclasses.json'].check(written), 'tools/build.cjs accepts it');
    assert.equal(require('../tools/build.cjs').DATA_FILES['mpclasses.json'].check({...written, licenseText: undefined}), false);
    assert.throws(() => gen.build(FIXTURE, {licenseText: 'MIT'}), /lacks/);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: '@cybermp/client-types', version: '2.8.0', license: 'MIT'}));
    assert.throws(() => execFileSync(process.execPath, [tool, '--input', path.join(dir, 'out', 'game.d.ts'), '--out', out], quietStderr));
    assert.throws(() => execFileSync(process.execPath, [tool, '--bogus'], quietStderr));
    assert.throws(() => execFileSync(process.execPath, [tool, '--out'], quietStderr));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// Runs only when the official types are installed (devDependency) or pointed to by MPCLASSES_DTS. The package.json is
// MPCLASSES_PKG, or <pkg>/package.json when game.d.ts sits in an installed <pkg>/out/ layout; otherwise the test skips.
const realInput = process.env.MPCLASSES_DTS || path.join(root, 'node_modules', '@cybermp', 'client-types', 'out', 'game.d.ts');
const realPkg = process.env.MPCLASSES_PKG || path.join(path.dirname(path.dirname(realInput)), 'package.json');
const realSkip = !fs.existsSync(realInput) ? 'client-types not installed'
  : !fs.existsSync(realPkg) ? 'package.json not found next to ' + realInput + ': set MPCLASSES_PKG' : false;
test('real @cybermp/client-types@2.7.1 catalog: 18553 vanilla classes, 495 systems, 126 mod entries refused', {skip: realSkip}, () => {
  const pkg = JSON.parse(fs.readFileSync(realPkg, 'utf8'));
  gen.checkPackage(pkg);
  const cat = gen.build(fs.readFileSync(realInput, 'utf8'));
  assert.deepEqual(cat.counts, {entries: 19174, classes: 18553, systems: 495, mods: 126, statics: 5316, modStatics: 51});
  assert.equal(cat.rows.filter(r => r[0].includes('.')).length, 52, 'Codeware.* keys');
  const game = {TweakDBManager: {SetFlat: () => true}, TweakXL: {Reload: () => {}}, Reflection: {Call: () => {}}, ScriptGameInstance: {GetResourceDepot: () => ({})}};
  const rt = createNativesClasses({side: 'client', mp: {game}, requireStage: () => {}, catalog: cat});
  const info = rt.preload();
  assert.equal(info.entries, 19174);
  assert.equal(info.systems, 495);
  assert.equal(info.mods, 126);
  const api = rt.forPlugin({cleanups: []}, () => {});
  assert.throws(() => api.ExecuteStaticFunction('TweakDBManager', 'SetFlat', 'a', 1), /Mod-provided MpClasses entry refused/);
  assert.throws(() => api.ExecuteStaticFunction('TweakXL', 'Reload'), /Mod-provided MpClasses entry refused/);
  assert.throws(() => api.ExecuteStaticFunction('Reflection', 'Call', {}, 'x'), /Mod-provided MpClasses entry refused/);
  assert.throws(() => api.ExecuteStaticFunction('ScriptableEnv', 'Get', 'x'), /Mod-provided MpClasses entry refused/);
  assert.throws(() => api.ExecuteStaticFunction('ScriptGameInstance', 'GetResourceDepot'), /Mod-provided static refused/);
  assert.equal(api.GetClass('Codeware.UI.CustomPopup').kind, 'mod');
  assert.equal(api.GetClass('CallbackSystem').kind, 'mod');
  assert.equal(api.GetClass('Vector4').kind, 'class');
  assert.ok(api.GetClass('Vector4').statics.includes('Distance'));
  assert.equal(api.GetClass('StatsSystem').kind, 'system');
  assert.ok(api.GetClass('gameConstantStatModifierData_Deprecated').Fields().includes('statType'));
  assert.ok(api.GetClass('ScriptGameInstance').HasStatic('GetStatsSystem'));
});

// ---------------------------------------------------------------- capabilities and wiring

test('wiring is validated and capabilities are false without host or catalog', () => {
  assert.throws(() => createNativesClasses({side: 'x', mp: {}, requireStage: () => {}}), /Invalid natives classes side/);
  assert.throws(() => createNativesClasses({side: 'client', mp: {}}), /wiring/);
  const full = setup().runtime.capabilities;
  assert.ok(Object.isFrozen(full));
  assert.deepEqual({...full}, {classCatalog: true, staticCalls: true, constructors: true, stack: true});
  const noCat = setup({catalog: null});
  assert.deepEqual({...noCat.runtime.capabilities}, {classCatalog: false, staticCalls: false, constructors: false, stack: false});
  assert.equal(noCat.api.capabilities.stack, false, 'no catalog and no ExecuteFunction: every Execute would throw');
  assert.equal(setup({catalog: null, natives: {ExecuteFunction: () => 1}}).api.capabilities.stack, true, 'instance stacks only');
  const noGame = setup({mp: {}}).runtime.capabilities;
  assert.equal(noGame.staticCalls, false); assert.equal(noGame.constructors, false); assert.equal(noGame.stack, false);
  const server = setup({side: 'server'});
  assert.deepEqual({...server.runtime.capabilities}, {classCatalog: false, staticCalls: false, constructors: false, stack: false});
  assert.deepEqual({...server.api.capabilities}, {classCatalog: false, staticCalls: false, constructors: false, stack: false});
  // Flags mean "supplied, not rejected": a catalog that fails validation turns them false.
  const broken = setup({catalog: {...CATALOG, format: 1}});
  assert.equal(broken.runtime.capabilities.staticCalls, true);
  assert.equal(broken.runtime.catalogInfo().loaded, false);
  assert.throws(() => broken.runtime.preload(), /format 2/);
  assert.deepEqual({...broken.runtime.capabilities}, {classCatalog: false, staticCalls: false, constructors: false, stack: false});
  assert.deepEqual({...broken.api.capabilities}, {classCatalog: false, staticCalls: false, constructors: false, stack: false});
  const stopped = setup();
  stopped.runtime.stop();
  assert.equal(stopped.api.capabilities.staticCalls, false);
  assert.equal(stopped.api.capabilities.stack, false);
  const {runtime} = setup();
  assert.throws(() => runtime.forPlugin({}, () => {}), /Invalid plugin entry/);
  assert.throws(() => runtime.forPlugin({cleanups: []}, null), /Invalid plugin entry/);
});

test('server facade is client-only; CStackFrame stays blocked everywhere', () => {
  const {api, unload} = setup({side: 'server'});
  for (const fn of [() => api.ExecuteStaticFunction('Vector4', 'Distance'), () => api.GetClass('Vector4'), () => api.New('Vector4'), () => api.Stack.CStack('Vector4'), () => api.Stack.Execute({}, 'x')]) assert.throws(fn, /client-only/);
  assert.equal(api.Stack.IsStack({}), false);
  assert.throws(() => api.Stack.CStackFrame(), /CStackFrame unavailable/);
  assert.throws(() => api.Stack.GetParameter(), /CStackFrame unavailable/);
  unload();
  assert.throws(() => api.GetClass('Vector4'), /inactive/);
  const client = setup().api;
  assert.throws(() => client.Stack.CStackFrame(), /script VM frames are not accessible/);
  assert.throws(() => client.Stack.GetParameter(0), /script VM frames are not accessible/);
});

// ---------------------------------------------------------------- ExecuteStaticFunction

test('ExecuteStaticFunction calls mp.game[cls][fn] after onGameLoaded only', () => {
  const ctx = setup({stages: ['onTweak', 'onInit']});
  assert.throws(() => ctx.api.ExecuteStaticFunction('Vector4', 'Distance', {x: 0, y: 0, z: 0}, {x: 3, y: 4, z: 0}), /not ready/);
  ctx.dispatch('onGameLoaded');
  assert.equal(ctx.api.ExecuteStaticFunction('Vector4', 'Distance', {x: 0, y: 0, z: 0}, {x: 3, y: 4, z: 0}), 5);
  assert.equal(ctx.api.ExecuteStaticFunction('ScriptGameInstance', 'GetStatsSystem'), ctx.game.stats);
  assert.deepEqual(ctx.api.ExecuteStaticFunction('ScriptGameInstance', 'GetSplit', 1), [1, 2]);
  assert.equal(ctx.api.ExecuteStaticFunction('gameVanillaHelper', 'Plain', 3), 3);
  assert.equal(ctx.api.ExecuteStaticFunction('Vector4', 'Sum', 1, 2, 3, 4), 10, 'rest parameter: no upper bound');
  assert.equal(ctx.api.ExecuteStaticFunction('Vector4', 'Rand2'), 0);
  assert.equal(ctx.api.ExecuteStaticFunction('Vector4', 'Rand2', 1, 2), 2);
  assert.deepEqual(ctx.api.ExecuteStaticFunction('Vector4', 'Pairs'), [[1, 2]], 'array return type is not an out-param tuple');
});

test('ExecuteStaticFunction refuses entries outside the allow-list, systems and arity mismatches', () => {
  const {api} = setup();
  assert.throws(() => api.ExecuteStaticFunction('Nope', 'Distance'), /Not an MpClasses entry in @cybermp\/client-types@2\.7\.1: Nope/);
  assert.throws(() => api.ExecuteStaticFunction('Vector4', 'Cross'), /Not a static function of Vector4/);
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetEntityID'), /Not a static function/, 'instance methods are not statics');
  assert.throws(() => api.ExecuteStaticFunction('StatsSystem', 'Odd'), /system entry is an instance, not a class/);
  assert.throws(() => api.ExecuteStaticFunction('gameStatsSystem', 'AddModifier'), /system entry/);
  assert.throws(() => api.ExecuteStaticFunction('Vector4', 'Distance', 1), /argument count mismatch/);
  assert.throws(() => api.ExecuteStaticFunction('Vector4', 'Distance', 1, 2, 3), /argument count mismatch/);
  assert.throws(() => api.ExecuteStaticFunction('Vector4', 'Sum'), /argument count mismatch/);
  for (const bad of ['__proto__', 'constructor', 'override', 'TweakDB', 'a-b', 'a..b', '', 7, null, 'x'.repeat(161), 'Vector4.prototype'])
    assert.throws(() => api.ExecuteStaticFunction(bad, 'Distance'), /Invalid class name/, String(bad));
  for (const bad of ['constructor', '__proto__', 'toString', 'a.b', '', 3]) assert.throws(() => api.ExecuteStaticFunction('Vector4', bad), /Invalid native name/, String(bad));
});

test('mod entries and mod statics are refused everywhere, before any host access', () => {
  const ctx = setup({natives: {ExecuteFunction: () => 'inst'}});
  const {api, game} = ctx;
  const before = game.log.length;
  const entry = /Mod-provided MpClasses entry refused \(only vanilla script classes are reachable\)/;
  assert.throws(() => api.ExecuteStaticFunction('TweakDBManager', 'SetFlat', 'Items.X.price', 1), entry);
  assert.throws(() => api.ExecuteStaticFunction('TweakXL', 'Reload'), entry);
  assert.throws(() => api.ExecuteStaticFunction('Reflection', 'Call', {}, 'GetEntityID'), entry);
  assert.throws(() => api.ExecuteStaticFunction('ScriptableEnv', 'Get', 'x'), entry);
  assert.throws(() => api.ExecuteStaticFunction('Codeware.Localization.LocalizationSystem', 'GetInstance'), entry);
  assert.throws(() => api.ExecuteStaticFunction('CallbackSystem', 'RegisterCallback'), entry);
  for (const k of ['TweakDBManager', 'Reflection', 'ResourceDepot', 'Codeware.Localization.LocalizationSystem']) assert.throws(() => api.New(k), entry, k);
  const stat = /Mod-provided static refused \(only vanilla script functions are reachable\)/;
  assert.throws(() => api.ExecuteStaticFunction('ScriptGameInstance', 'GetResourceDepot'), stat);
  assert.throws(() => api.ExecuteStaticFunction('ScriptGameInstance', 'GetCallbackSystem'), stat);
  assert.throws(() => api.ExecuteStaticFunction('gameVanillaHelper', 'Wrap', 1), stat);
  assert.throws(() => api.ExecuteStaticFunction('gameVanillaHelper', 'Popup'), stat);
  const w = api.GetClass('TweakDBManager');
  assert.equal(w.kind, 'mod'); assert.equal(w.probe, true); assert.deepEqual([...w.statics], []); assert.equal(w.Fields(), null);
  assert.equal(w.HasStatic('SetFlat'), false);
  assert.throws(() => w.Static('SetFlat', 'a', 1), entry);
  assert.throws(() => w.New(), entry);
  assert.equal(api.GetClass('CallbackSystem').kind, 'mod');
  const loc = api.GetClass('Codeware.Localization.LocalizationSystem');
  assert.equal(loc.declName, 'Codeware_Localization_LocalizationSystem');
  assert.throws(() => loc.Static('GetInstance'), entry);
  const gi = api.GetClass('ScriptGameInstance');
  assert.deepEqual([...gi.statics], ['GetStatsSystem', 'GetSplit']);
  assert.deepEqual([...gi.modStatics], ['GetCallbackSystem', 'GetResourceDepot']);
  assert.equal(gi.HasStatic('GetResourceDepot'), false);
  assert.throws(() => gi.Static('GetResourceDepot'), stat);
  assert.throws(() => api.Stack.Execute(api.Stack.CStack('TweakXL'), 'Reload'), entry);
  assert.throws(() => api.Stack.Execute(api.Stack.CStack('ScriptGameInstance'), 'GetResourceDepot'), stat);
  assert.equal(game.log.length, before, 'no mod function or constructor reached the host');
});

test('a catalog that leaves mod entries or mod statics unmarked is rejected', () => {
  const mutate = (fn) => { const c = JSON.parse(JSON.stringify(CATALOG)); fn(c); return setup({catalog: c}).api; };
  const idx = k => CATALOG.rows.findIndex(r => r[0] === k);
  assert.throws(() => mutate(c => { c.rows[idx('TweakDBManager')][2] = 0; c.rows[idx('TweakDBManager')][3] = 'SetFlat/2/2/0'; }).GetClass('Vector4'), /catalog row/);
  assert.throws(() => mutate(c => { c.rows[idx('Reflection')][2] = 0; }).GetClass('Vector4'), /catalog row/);
  assert.throws(() => mutate(c => { c.rows[idx('Codeware.Localization.LocalizationSystem')][2] = 0; }).GetClass('Vector4'), /catalog row/, 'dotted keys are mod namespaces');
  assert.throws(() => mutate(c => { c.rows[idx('ScriptGameInstance')][3] = 'GetStatsSystem/0/0/0;GetResourceDepot/0/0/0'; }).GetClass('Vector4'), /catalog row/);
  assert.throws(() => mutate(c => { c.rows[idx('TweakXL')][3] = 'Reload/0/0/0'; }).GetClass('Vector4'), /catalog row/, 'mod rows carry no statics');
  assert.throws(() => mutate(c => { c.format = 1; }).GetClass('Vector4'), /format 2/, 'format 1 had no mod marking');
});

test('ExecuteStaticFunction verifies the tuple length declared in the types at runtime', () => {
  const {api, game} = setup();
  game.setAngles([1, 2]);
  const shape = /must be an array of the tuple length declared in the 2\.7\.1 types/;
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), /tuple length declared in the 2\.7\.1 types: gameObject\.GetAngles/);
  game.setAngles('not an array');
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), shape);
  game.setAngles({length: 3, 0: 1});
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), shape, 'array-like is not an array');
  game.setAngles([1, 2, 3, 4]);
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), shape);
  game.setAngles([1, 2, 3]);
  assert.deepEqual(api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), [1, 2, 3]);
  // Overloads with 0 and 1 out-params: a plain return is legitimate, so nothing is asserted on shape.
  game.setAngles([4, false]);
  assert.deepEqual(api.ExecuteStaticFunction('gameObject', 'GetTargetAngleInInt', 1, 2), [4, false]);
  assert.equal(api.ExecuteStaticFunction('gameObject', 'GetTargetAngleInInt', 1), 7);
});

test('ExecuteStaticFunction fails closed on missing host classes, methods and async results', () => {
  const game = mockGame();
  delete game.Vector4;
  game.gameObject = class {};
  game.ScriptGameInstance = {GetStatsSystem: () => Promise.resolve(1)};
  const {api} = setup({game});
  let err;
  try { api.ExecuteStaticFunction('Vector4', 'EmptyVector'); } catch (e) { err = e; }
  assert.match(err.message, /CyberMP API unavailable: Vector4/);
  assert.equal(err.docUrl, 'https://docs.cyber.mp/reference/client/api/global/mpclient/');
  assert.throws(() => api.ExecuteStaticFunction('gameObject', 'GetAngles', 1, 2), /CyberMP API unavailable: GetAngles/);
  assert.throws(() => api.ExecuteStaticFunction('ScriptGameInstance', 'GetStatsSystem'), /Async native result not supported/);
  const noGame = setup({mp: {}}).api;
  assert.throws(() => noGame.ExecuteStaticFunction('Vector4', 'EmptyVector'), /CyberMP API unavailable: Vector4/);
  const host = mockGame(); host.Vector4 = 5;
  assert.throws(() => setup({game: host}).api.ExecuteStaticFunction('Vector4', 'EmptyVector'), /CyberMP API unavailable: Vector4/);
});

// ---------------------------------------------------------------- catalog loading

test('catalog is required, validated once and never half-loaded', () => {
  assert.throws(() => setup({catalog: null}).api.ExecuteStaticFunction('Vector4', 'EmptyVector'), /MpClasses catalog unavailable/);
  assert.throws(() => setup({catalog: null}).api.GetClass('Vector4'), /MpClasses catalog unavailable/);
  assert.throws(() => setup({catalog: null}).api.New('Vector4'), /MpClasses catalog unavailable/);
  let calls = 0;
  const lazy = setup({catalog: () => { calls++; return CATALOG; }});
  assert.equal(calls, 0, 'lazy table: nothing loaded at startup');
  lazy.api.GetClass('Vector4'); lazy.api.GetClass('gameObject'); lazy.api.ExecuteStaticFunction('Vector4', 'EmptyVector');
  assert.equal(calls, 1);
  assert.equal(lazy.runtime.catalogInfo().loaded, true);
  assert.equal(lazy.runtime.catalogInfo().info.entries, 17);
  assert.equal(lazy.runtime.catalogInfo().info.mods, 8);
  assert.equal(setup({catalog: JSON.stringify(CATALOG)}).api.GetClass('Vector4').name, 'Vector4', 'JSON text accepted');
  let bad = 0;
  const wrong = setup({catalog: () => { bad++; return {...CATALOG, version: '2.7.2'}; }});
  assert.throws(() => wrong.api.GetClass('Vector4'), /format 2 of @cybermp\/client-types@2\.7\.1/);
  assert.throws(() => wrong.api.GetClass('Vector4'), /format 2/);
  assert.equal(bad, 1, 'a failed load is cached: fail closed for the session');
  assert.match(wrong.runtime.catalogInfo().error, /format 2/);
  assert.throws(() => setup({catalog: () => Promise.resolve(CATALOG)}).api.GetClass('Vector4'), /Async MpClasses catalog not supported/);
  const mutate = (fn) => { const c = JSON.parse(JSON.stringify(CATALOG)); fn(c); return setup({catalog: c}).api; };
  assert.throws(() => mutate(c => { c.source = 'x'; }).GetClass('Vector4'), /format 2/);
  assert.throws(() => mutate(c => { c.format = 3; }).GetClass('Vector4'), /format 2/);
  assert.throws(() => mutate(c => { c.rows = []; }).GetClass('Vector4'), /catalog rows/);
  assert.throws(() => mutate(c => { c.rows.push(c.rows[1].slice()); }).GetClass('Vector4'), /Duplicate MpClasses catalog key/);
  assert.throws(() => mutate(c => { c.rows[1][1] = 1; }).GetClass('Vector4'), /catalog row 1/, 'self parent');
  assert.throws(() => mutate(c => { c.rows[1][1] = 99; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => mutate(c => { c.rows[1][2] = 3; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => mutate(c => { c.rows[1][3] = 'Distance/x'; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => mutate(c => { c.rows[1][4] = 'a,b-c'; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => mutate(c => { c.rows[1][0] = '__proto__'; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => mutate(c => { c.rows[1][0] = 'override'; }).GetClass('Vector4'), /catalog row 1/, 'CyberMP helpers are never classes');
  assert.throws(() => mutate(c => { c.rows[1] = {}; }).GetClass('Vector4'), /catalog row 1/);
  assert.throws(() => setup({catalog: '{'}).api.GetClass('Vector4'), SyntaxError);
  assert.throws(() => setup({catalog: [1]}).api.GetClass('Vector4'), /Invalid MpClasses catalog/);
  // A parent cycle in a tampered catalog is bounded instead of looping.
  const cyc = mutate(c => { c.rows[0][1] = 2; c.rows[2][1] = 0; });
  assert.throws(() => cyc.GetClass('gameStatModifierData_Deprecated').Fields(), /parent chain/);
});

// ---------------------------------------------------------------- New

test('New constructs mp.game classes with constructor arguments and catalog-checked fields', () => {
  const ctx = setup();
  const v = ctx.api.New('Vector4', null, [1, 2, 3, 1.0]);
  assert.ok(v instanceof ctx.game.Vector4);
  assert.deepEqual({...v}, {x: 1, y: 2, z: 3, w: 1});
  const m = ctx.api.New('gameConstantStatModifierData_Deprecated', {statType: 4, modifierType: 0, value: 250});
  assert.ok(m instanceof ctx.game.gameConstantStatModifierData_Deprecated);
  assert.deepEqual({...m}, {statType: 4, modifierType: 0, value: 250}, 'inherited fields resolve through the parent chain');
  const empty = ctx.api.New('Vector4');
  assert.deepEqual({...empty}, {x: 0, y: 0, z: 0, w: 0});
  const nullProto = Object.assign(Object.create(null), {value: 1});
  assert.equal(ctx.api.New('gameConstantStatModifierData_Deprecated', nullProto).value, 1);
});

test('New validates everything before constructing and refuses systems', () => {
  const ctx = setup();
  const before = ctx.game.log.length;
  assert.throws(() => ctx.api.New('gameConstantStatModifierData_Deprecated', {value: 1, nope: 2}), /Unknown field gameConstantStatModifierData_Deprecated\.nope/);
  assert.throws(() => ctx.api.New('Vector4', {x: 1}, 'not-an-array'), /constructor argument array/);
  assert.throws(() => ctx.api.New('Vector4', {x: 1}, new Array(33).fill(0)), /constructor argument array/);
  assert.throws(() => ctx.api.New('Vector4', [1, 2]), /plain field object/);
  assert.throws(() => ctx.api.New('Vector4', new Date()), /plain field object/);
  assert.throws(() => ctx.api.New('Vector4', 'x'), /plain field object/);
  assert.throws(() => ctx.api.New('Vector4', {get x() { return 1; }}), /plain data properties/);
  assert.throws(() => ctx.api.New('Vector4', {[Symbol('s')]: 1}), /Invalid field name/);
  assert.throws(() => ctx.api.New('Vector4', {__proto__: null, constructor: 1}), /Invalid native name/);
  const many = {}; for (let i = 0; i < 257; i++) many['f' + i] = i;
  assert.throws(() => ctx.api.New('Vector4', many), /Too many fields/);
  assert.equal(ctx.game.log.length, before, 'no constructor ran for a rejected request');
  assert.throws(() => ctx.api.New('StatsSystem'), /system entry is an instance, not a constructor/);
  assert.throws(() => ctx.api.New('gameStatsSystem'), /system entry/);
  assert.throws(() => ctx.api.New('Missing'), /Not an MpClasses entry/);
  const host = mockGame(); host.ScriptGameInstance = {};
  let err; try { setup({game: host}).api.New('ScriptGameInstance'); } catch (e) { err = e; }
  assert.match(err.message, /CyberMP API unavailable: ScriptGameInstance/, 'typeof function check');
  assert.equal(err.docUrl, 'https://docs.cyber.mp/guides/client/teleporting-player/');
  const late = setup({stages: ['onTweak']});
  assert.throws(() => late.api.New('Vector4'), /not ready/);
  const bare = setup({catalog: gen.build(FIXTURE, {fields: false})});
  assert.throws(() => bare.api.New('Vector4', {x: 1}), /Field metadata unavailable/);
  assert.equal(bare.api.New('Vector4', {}, [1]).x, 1, 'no fields requested: metadata not needed');
  assert.equal(bare.api.GetClass('Vector4').Fields(), null);
});

// ---------------------------------------------------------------- GetClass

test('GetClass returns a frozen wrapper with catalog metadata, New() and Static()', () => {
  const ctx = setup({stages: ['onTweak']});
  const v = ctx.api.GetClass('Vector4');
  assert.ok(Object.isFrozen(v));
  assert.equal(v.name, 'Vector4'); assert.equal(v.kind, 'class'); assert.equal(v.parent, null); assert.equal(v.probe, false);
  assert.deepEqual([...v.statics], ['Distance', 'EmptyVector', 'Rand2', 'Sum', 'Pairs']);
  assert.deepEqual([...v.Fields()], ['w', 'x', 'y', 'z']);
  assert.equal(v.HasStatic('Distance'), true); assert.equal(v.HasStatic('Cross'), false);
  assert.throws(() => v.Static('EmptyVector'), /not ready/, 'metadata is pure; host calls keep the LOADED gate');
  ctx.dispatch('onGameLoaded');
  assert.ok(v.Static('EmptyVector') instanceof ctx.game.Vector4);
  assert.equal(v.New({}, [1, 1, 1, 1]).w, 1);
  assert.equal(ctx.api.GetClass('Vector4'), v, 'cached per plugin');
  const m = ctx.api.GetClass('gameConstantStatModifierData_Deprecated');
  assert.equal(m.parent, 'gameStatModifierData_Deprecated');
  assert.deepEqual([...m.Fields()].sort(), ['modifierType', 'statType', 'value']);
  assert.equal(m.IsA('IScriptable'), true); assert.equal(m.IsA('Vector4'), false); assert.equal(m.IsA('gameConstantStatModifierData_Deprecated'), true);
  const s = ctx.api.GetClass('StatsSystem');
  assert.equal(s.kind, 'system'); assert.equal(s.probe, true); assert.equal(s.parent, 'gameStatsSystem');
  assert.equal(s.HasStatic('Odd'), false);
  assert.throws(() => s.New(), /system entry is an instance, not a class \(New refused\)/);
  assert.throws(() => s.Static('Odd'), /\(Static refused\)/);
  assert.throws(() => ctx.api.GetClass('Nope'), /Not an MpClasses entry/);
  assert.throws(() => ctx.api.GetClass('constructor'), /Invalid class name/);
  assert.throws(() => v.HasStatic('__proto__'), /Invalid native name/);
});

test('plugin unload clears wrappers; wrappers and stacks stop working after unload or stop()', () => {
  const ctx = setup();
  const v = ctx.api.GetClass('Vector4');
  const stack = ctx.api.Stack.CStack('Vector4', []);
  assert.equal(ctx.entry.cleanups.length, 1);
  ctx.unload();
  assert.throws(() => v.Static('EmptyVector'), /inactive/);
  assert.throws(() => v.Fields(), /inactive/);
  assert.throws(() => ctx.api.Stack.Execute(stack, 'EmptyVector'), /inactive/);
  assert.throws(() => ctx.api.New('Vector4'), /inactive/);
  const other = setup();
  other.runtime.stop();
  assert.throws(() => other.api.ExecuteStaticFunction('Vector4', 'EmptyVector'), /Game natives stopped/);
  assert.throws(() => other.api.GetClass('Vector4'), /Game natives stopped/);
  assert.throws(() => other.runtime.preload(), /Game natives stopped/);
});

// ---------------------------------------------------------------- limited CStack

test('Stack.CStack holds {context, args, result}; Execute runs static and instance calls', () => {
  const seen = [];
  const natives = {ExecuteFunction: (target, name, ...args) => { seen.push([target, name, args]); return 'ok:' + name; }};
  const ctx = setup({natives});
  const s = ctx.api.Stack.CStack('Vector4', [{x: 0, y: 0, z: 0}, {x: 0, y: 3, z: 4}]);
  assert.ok(Object.isFrozen(s)); assert.ok(Object.isFrozen(s.args));
  assert.equal(s.result, undefined); assert.equal(s.executed, false);
  assert.equal(ctx.api.Stack.Execute(s, 'Distance'), true);
  assert.equal(s.result, 5); assert.equal(s.executed, true);
  assert.equal(ctx.api.Stack.IsStack(s), true); assert.equal(ctx.api.Stack.IsStack({context: 1}), false);
  const args = [1, 2];
  const player = {id: 1};
  const i = ctx.api.Stack.CStack(player, args);
  args.push(3);
  assert.deepEqual([...i.args], [1, 2], 'arguments are copied');
  assert.equal(ctx.api.Stack.Execute(i, 'GetEntityID'), true);
  assert.equal(i.result, 'ok:GetEntityID');
  assert.deepEqual(seen, [[player, 'GetEntityID', [1, 2]]]);
  assert.equal(Reflect.set(s, 'result', 1), false, 'result is read-only');
  // Errors propagate and leave the previous result untouched.
  assert.throws(() => ctx.api.Stack.Execute(s, 'Cross'), /Not a static function/);
  assert.equal(s.result, 5);
});

test('Stack rejects foreign stacks, bad contexts and missing ExecuteFunction', () => {
  const ctx = setup();
  assert.throws(() => ctx.api.Stack.CStack(null), /host object or an MpClasses name/);
  assert.throws(() => ctx.api.Stack.CStack(5), /host object or an MpClasses name/);
  assert.throws(() => ctx.api.Stack.CStack('bad name!'), /Invalid class name/);
  assert.throws(() => ctx.api.Stack.CStack('Vector4', 'x'), /CStack argument array/);
  assert.throws(() => ctx.api.Stack.CStack('Vector4', new Array(33).fill(0)), /CStack argument array/);
  const inst = ctx.api.Stack.CStack({id: 1});
  assert.throws(() => ctx.api.Stack.Execute(inst, 'GetEntityID'), /CyberMP API unavailable: ExecuteFunction/);
  const other = setup();
  const foreign = other.api.Stack.CStack('Vector4', []);
  assert.throws(() => ctx.api.Stack.Execute(foreign, 'EmptyVector'), /Not a CStack created by this plugin/);
  assert.throws(() => ctx.api.Stack.Execute({context: 'Vector4', args: []}, 'EmptyVector'), /Not a CStack/);
  const sys = ctx.api.Stack.CStack('StatsSystem');
  assert.throws(() => ctx.api.Stack.Execute(sys, 'Odd'), /system entry/);
  assert.throws(() => ctx.api.Stack.Execute(ctx.api.Stack.CStack('Vector4'), 'constructor'), /Invalid native name/);
});

// ---------------------------------------------------------------- source hygiene

test('every host access in natives-classes.js cites a docs.cyber.mp page and no stub returns success', () => {
  const lines = source.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/new C\(|call\(owner, fn|game\?\.\[cls\]|obj\[k\] = v/.test(line)) {
      const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      assert.match(near, /https:\/\/docs\.cyber\.mp\//, 'line ' + (i + 1) + ' lacks a citation: ' + line.trim());
    }
  });
  // The call-result shape is undocumented: its check must cite the types and the overrides guide (override returns
  // only), never working-with-game-natives, which says nothing about out parameters.
  const shapeAt = lines.findIndex(l => /sig\.shapes/.test(l));
  assert.ok(shapeAt > 0, 'result-shape check present');
  let start = shapeAt; while (start > 0 && /^\s*\/\//.test(lines[start - 1])) start--;
  const block = lines.slice(start, shapeAt + 1).join('\n');
  assert.match(block, /@cybermp\/client-types@2\.7\.1 out\/game\.d\.ts/);
  assert.match(block, /https:\/\/docs\.cyber\.mp\/guides\/client\/overrides\/#handling-methods-with-out-parameters/);
  assert.match(block, /inferred/);
  assert.doesNotMatch(block, /working-with-game-natives/);
  // Mod refusal sits before the host lookup in every entry point.
  assert.ok(source.indexOf('if (isMod(t, i)) throw modRefused(cls);') < source.indexOf('const owner = game?.[cls];'));
  assert.ok(!/return true;\s*}\s*\/\/\s*stub/i.test(source));
  assert.ok(!/WolvenKit/i.test(source));
});
