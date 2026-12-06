const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'script-registry.js'), 'utf8');
const {createScriptRegistry} = vm.runInNewContext(source + '\n({createScriptRegistry})', {console});
const plain = x => JSON.parse(JSON.stringify(x));
const assets = ['assets/scripts/alpha.redscripts', 'assets/mods/beta/one.redscripts', 'assets/mods/beta/two.redscript',
  'assets/archive/thing.archive', 'assets/mods/only-archive/a.archive'];

function setup() {
  const errors = [], warnings = [];
  const registry = createScriptRegistry({assets, report:(e, phase, msg) => errors.push([e.info.id, phase, String(msg)]), logWarn:m => warnings.push(m)});
  const alpha = {info:{id:'alpha'}}, beta = {info:{id:'beta'}};
  return {registry, errors, warnings, a:registry.forPlugin(alpha), b:registry.forPlugin(beta)};
}

test('.reds sources return false with a logged reason (no compiler on CyberMP)', () => {
  const h = setup();
  assert.equal(h.a.Add('alpha', 'scripts/mod.reds'), false);
  assert.equal(h.a.Add('alpha', 'assets/scripts/MOD.REDS'), false);
  assert.match(h.errors[0][2], /Compile \.reds offline first/);
  assert.equal(h.registry.List().length, 0);
});

test('declared compiled files and folders return true and are attributed to the plugin', () => {
  const h = setup();
  assert.equal(h.a.Add('alpha', './assets/scripts/alpha.redscripts'), true);
  assert.equal(h.a.Add('alpha', 'assets\\scripts\\alpha.redscripts'), true, 'deduplicated per plugin');
  assert.equal(h.b.Add('beta', 'assets/mods/beta/'), true, 'folder with declared compiled scripts');
  assert.equal(h.b.Add('beta', 'assets/scripts/alpha.redscripts'), true, 'same path by two plugins: both recorded');
  assert.deepEqual(plain(h.registry.List()), [
    {plugin:'alpha', path:'assets/scripts/alpha.redscripts'},
    {plugin:'beta', path:'assets/mods/beta'},
    {plugin:'beta', path:'assets/scripts/alpha.redscripts'}
  ]);
  assert.deepEqual(plain(h.registry.ListByPlugin('alpha')), [{plugin:'alpha', path:'assets/scripts/alpha.redscripts'}]);
  assert.equal(h.registry.removePlugin('beta'), 2);
  assert.equal(h.registry.List().length, 1);
  assert.equal(h.errors.length, 0);
});

test('wrong handle, undeclared, unsafe and non-script paths return false', () => {
  const h = setup();
  assert.equal(h.a.Add('beta', 'assets/scripts/alpha.redscripts'), false);
  assert.equal(h.a.Add(undefined, 'assets/scripts/alpha.redscripts'), false);
  assert.equal(h.a.Add('alpha', 'assets/scripts/missing.redscripts'), false);
  assert.equal(h.a.Add('alpha', 'assets/archive/thing.archive'), false);
  assert.equal(h.a.Add('alpha', 'assets/mods/only-archive'), false);
  assert.equal(h.a.Add('alpha', 'assets/../secret.redscripts'), false);
  assert.equal(h.a.Add('alpha', 'C:/game/r6/scripts/x.redscripts'), false);
  assert.equal(h.a.Add('alpha', 42), false);
  assert.equal(h.a.Add('alpha', ''), false);
  assert.equal(h.errors.length, 9);
  assert.match(h.errors[0][2], /handle/);
  assert.throws(() => h.registry.forPlugin(null), /entry/);
});

test('ref types are global, deduplicated and a conflict is kept in both lists like upstream', () => {
  const h = setup();
  assert.equal(h.registry.RegisterNeverRefType('gameObject'), true);
  assert.equal(h.registry.RegisterNeverRefType('gameObject'), true);
  assert.equal(h.registry.RegisterMixedRefType('inkWidget'), true);
  assert.equal(h.registry.GetRefType('gameObject'), 'neverRef');
  assert.equal(h.registry.GetRefType('inkWidget'), 'mixedRef');
  assert.equal(h.registry.GetRefType('unknown'), undefined);
  // Upstream ScriptCompilationSystem::RegisterMixedRefType appends without checking and v1 returns true.
  assert.equal(h.registry.RegisterMixedRefType('gameObject'), true);
  assert.equal(h.registry.GetRefType('gameObject'), 'conflict');
  assert.match(h.warnings[0], /both neverRef and mixedRef/);
  assert.deepEqual(plain(h.registry.Snapshot()), {format:1, scripts:[], neverRef:['gameObject'], mixedRef:['inkWidget', 'gameObject'], conflicts:['gameObject']});
});

test('invalid ref type names return false', () => {
  const h = setup();
  for (const bad of ['', '1abc', 'a b', 'x'.repeat(257), null, 5, 'a-b']) assert.equal(h.registry.RegisterNeverRefType(bad), false);
  assert.equal(h.registry.RegisterMixedRefType('Game.Module_Type1'), true);
  assert.equal(h.warnings.length, 7);
});

test('Add after unload returns false and does not re-attribute the script', () => {
  const h = setup();
  assert.equal(h.a.Add('alpha', 'assets/scripts/alpha.redscripts'), true);
  assert.equal(h.registry.removePlugin('alpha'), 1);
  assert.equal(h.a.Add('alpha', 'assets/scripts/alpha.redscripts'), false);
  assert.equal(h.registry.List().length, 0);
  assert.deepEqual(h.errors, [['alpha', 'Scripts.Add', 'Plugin inactive']]);
  // A reload gets a fresh, live view.
  const again = h.registry.forPlugin({info:{id:'alpha'}});
  assert.equal(again.Add('alpha', 'assets/scripts/alpha.redscripts'), true);
  // requireActive is honoured when given.
  let active = true;
  const gated = h.registry.forPlugin({info:{id:'beta'}}, () => { if (!active) throw Error('Plugin inactive: beta'); });
  active = false;
  assert.equal(gated.Add('beta', 'assets/mods/beta'), false);
  assert.match(h.errors[1][2], /inactive/);
  assert.throws(() => h.registry.forPlugin({info:{id:'beta'}}, 5), /requireActive/);
});

test('snapshot is JSON serializable and detached from internal state', () => {
  const h = setup();
  h.a.Add('alpha', 'assets/scripts/alpha.redscripts');
  const snap = h.registry.Snapshot();
  snap.scripts.push({plugin:'x', path:'y'});
  assert.equal(h.registry.List().length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.registry.Snapshot())).scripts, [{plugin:'alpha', path:'assets/scripts/alpha.redscripts'}]);
  assert.ok(Object.isFrozen(h.registry) && Object.isFrozen(h.a));
});
