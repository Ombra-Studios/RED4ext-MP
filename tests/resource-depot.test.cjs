const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const ctx = vm.runInNewContext(src('hashing.js') + '\n' + src('resource-depot.js') + '\n({hashing: RED4extMPHashing, createResourceDepot})', {});
const {hashing, createResourceDepot} = ctx;
const H = p => hashing.ResourcePath.HashSanitized(p);

const ASSETS = ['assets/mods/a.archive', 'assets/b.archive', 'assets/x.xl'];
const known = 'base\\ombra\\a.mesh';
function sampleIndex() {
  return {format: 1, kind: 'red4ext-mp-archive-index', hash: 'ResourcePath.HashSanitized (FNV-1a 64)',
    archives: [{path: 'assets/mods/a.archive', version: 12, bytes: 100, files: 2, segments: 2, dependencies: 0, sha256: 'ab'},
      {path: 'assets/b.archive', version: 12, bytes: 80, files: 1, segments: 1, dependencies: 0, sha256: 'cd'}],
    entries: [['3', 0, null, null], ['3', 1, 5, 5], [H(known), 0, 40, 4]],
    names: {[H(known)]: known}};
}
function entry(id = 'p') { return {info: {id}, cleanups: []}; }
function mpWith(text, calls = []) {
  return {resources: {getCurrentName: () => 'red4ext_mp', loadFile: (r, p) => { calls.push([r, p]); return typeof text === 'function' ? text(r, p) : text; }}};
}
function setup({side = 'client', mp = mpWith(JSON.stringify(sampleIndex())), withHashing = true, assets = ASSETS, limits} = {}) {
  let live = true;
  const e = entry();
  const depot = createResourceDepot({side, mp, hashing: withHashing ? hashing : null, assets, limits});
  const view = depot.forPlugin(e, () => { if (!live) throw Error('Plugin inactive or resource stopped'); });
  return {depot, view, e, kill: () => { live = false; }};
}

test('capabilities reflect the documented host functions and stay false otherwise', () => {
  assert.deepEqual({...setup().depot.capabilities}, {indexFile: true, pathLookup: true, liveDepot: false, requestResource: false});
  assert.equal(setup({mp: {resources: {loadFile() {}}}}).depot.capabilities.indexFile, false); // getCurrentName missing
  assert.equal(setup({mp: {}}).depot.capabilities.indexFile, false);
  assert.equal(createResourceDepot({side: 'client', mp: undefined}).capabilities.indexFile, false);
  assert.equal(setup({side: 'server'}).depot.capabilities.indexFile, false);
  assert.equal(setup({withHashing: false}).depot.capabilities.pathLookup, false);
  assert.deepEqual({...createResourceDepot({side: 'client', mp: {}}).ArchiveScope}, {Invalid: 0, Content: 1, DLC: 2, Patch: 3, Mod: 6});
  assert.throws(() => createResourceDepot({side: 'both', mp: {}}), /side/);
  assert.throws(() => createResourceDepot({side: 'client', mp: {}, limits: {entries: 0}}), /limit/);
  assert.throws(() => createResourceDepot({side: 'client', mp: {}, limits: {bogus: 1}}), /limit/);
  assert.throws(() => createResourceDepot({side: 'client', mp: {}, limits: {textBytes: 1}}), /limit: textBytes/);
});

test('LoadIndex reads the index through mp.resources.loadFile; ResourceExists is true or throws, never a guess', () => {
  const calls = [];
  const {view} = setup({mp: mpWith(JSON.stringify(sampleIndex()), calls)});
  assert.equal(view.IsLoaded(), false);
  assert.throws(() => view.ResourceExists(known), /Archive index not loaded/);
  assert.equal(view.LoadIndex('p'), 2);
  assert.deepEqual(calls, [['red4ext_mp', 'archive-index.json']]);
  assert.equal(view.IsLoaded(), true);
  assert.equal(view.ResourceExists(known), true);
  assert.equal(view.ResourceExists('BASE/Ombra//A.MESH'), true); // ResourcePath sanitizing
  assert.equal(view.ResourceExistsByHash('3'), true);
  assert.equal(view.ResourceExistsByHash(3n), true);
  // Outside the index the bool answer is unknown: a throw, never a truthy "unknown" or a false.
  for (const call of [() => view.ResourceExists('base\\ombra\\missing.mesh'), () => view.ResourceExists(''),
    () => view.ResourceExistsByHash('18446744073709551615'), () => view.ResourceExistsByHash('0')]) {
    assert.throws(call, /ResourceExists outside the resource index is unknown.*ResourceStatus/);
  }
  // The tri-state answer is explicit and never boolean.
  assert.equal(view.ResourceStatus(known), 'indexed');
  assert.equal(view.ResourceStatus('base\\ombra\\missing.mesh'), 'unknown');
  assert.equal(view.ResourceStatusByHash(3n), 'indexed');
  assert.equal(view.ResourceStatusByHash('0'), 'unknown');
  assert.throws(() => view.ResourceStatusByHash('01'), /canonical uint64/);
  view.LoadIndex('p', {resource: 'other', path: 'data/index.json'});
  assert.deepEqual(calls[1], ['other', 'data/index.json']);
});

test('FindEntries, ListArchives and the ResourceDepot facade expose index data only', () => {
  const {view} = setup();
  view.LoadIndex('p');
  assert.deepEqual(Array.from(view.FindEntries(known), x => ({...x})), [{hash: H(known), path: known, archive: 'assets/mods/a.archive', size: 40, zsize: 4}]);
  assert.deepEqual(Array.from(view.FindEntriesByHash('3'), x => x.archive), ['assets/mods/a.archive', 'assets/b.archive']);
  assert.equal(view.FindEntries('nothing').length, 0);
  const list = view.ListArchives();
  assert.deepEqual(Array.from(list, a => a.path), ['assets/mods/a.archive', 'assets/b.archive']);
  list[0].path = 'changed';
  assert.equal(view.ListArchives()[0].path, 'assets/mods/a.archive');
  const depot = view.Get();
  assert.equal(depot.groups.length, 1);
  assert.equal(depot.groups[0].scope, null); // mount scope of file[] archives is undocumented
  assert.deepEqual(Array.from(depot.groups[0].archives, a => ({...a})), [{instance: null, asyncHandle: null, path: 'assets/mods/a.archive'}, {instance: null, asyncHandle: null, path: 'assets/b.archive'}]);
  assert.equal(depot.rootPath, null);
  assert.equal(depot.hasModArchives, true);
  assert.equal(depot.ResourceExists(known), true);
  assert.throws(() => depot.ResourceExists('nope'), /outside the resource index is unknown/);
  assert.equal(depot.ResourceExistsByHash('3'), true);
  assert.equal(depot.ResourceStatus('nope'), 'unknown');
  assert.equal(depot.ResourceStatusByHash('3'), 'indexed');
  assert.throws(() => depot.RequestResource(), /RequestResource unavailable/);
  assert.throws(() => depot.GetAllocator(), /GetAllocator unavailable/);
  assert.ok(Object.isFrozen(depot) && Object.isFrozen(depot.groups[0].archives[0]));
  // An empty index is valid: no groups.
  view.UseIndex('p', {format: 1, kind: 'red4ext-mp-archive-index', archives: [], entries: []});
  assert.deepEqual([...view.Get().groups], []);
  assert.equal(view.Get().hasModArchives, false);
});

test('UseIndex accepts an index object (for example from the plugin configuration)', () => {
  const {view} = setup({mp: {}});
  assert.throws(() => view.LoadIndex('p'), /mp\.resources\.loadFile/);
  assert.equal(view.UseIndex('p', sampleIndex()), 2);
  assert.equal(view.ResourceExists(known), true);
});

test('hash and path arguments are validated', () => {
  const {view} = setup();
  view.LoadIndex('p');
  for (const bad of ['01', '-1', '18446744073709551616', '99999999999999999999', 'abc', '', 5, null, {}]) {
    assert.throws(() => view.ResourceExistsByHash(bad), /canonical uint64/, String(bad));
  }
  for (const bad of [5, null, 'a\0b', 'x'.repeat(5000)]) assert.throws(() => view.ResourceExists(bad), /Invalid resource path/);
  const noHash = setup({withHashing: false}).view;
  noHash.LoadIndex('p');
  assert.throws(() => noHash.ResourceExists(known), /ResourcePath hashing unavailable/);
  assert.equal(noHash.ResourceExistsByHash(H(known)), true);
});

test('LoadIndex fails closed on host and content problems', () => {
  const load = (text, opts) => setup({mp: mpWith(text)}).view.LoadIndex('p', opts);
  assert.throws(() => load(undefined), /empty or unreadable/);
  assert.throws(() => load(''), /empty or unreadable/);
  assert.throws(() => load(42), /empty or unreadable/);
  assert.throws(() => load('{'), /not JSON/);
  assert.throws(() => load(() => { throw Error('host failure'); }), /host failure/);
  assert.throws(() => load('{}', {path: '../secret.json'}), /Invalid index path/);
  assert.throws(() => load('{}', {path: 'a\\b.json'}), /Invalid index path/);
  assert.throws(() => load('{}', {resource: ''}), /Invalid resource name/);
  assert.throws(() => load('{}', null), /options/);
  assert.throws(() => setup({mp: mpWith('x'.repeat(50)), limits: {textChars: 10}}).view.LoadIndex('p'), /too large/);
});

test('malformed or undeclared indexes are rejected', () => {
  const {view, depot} = setup();
  const mutate = fn => { const ix = sampleIndex(); fn(ix); return ix; };
  const cases = [
    [mutate(ix => { ix.extra = 1; }), /unknown field extra/],
    [mutate(ix => { ix.format = 2; }), /format/],
    [mutate(ix => { ix.kind = 'other'; }), /format/],
    [mutate(ix => { ix.archives = {}; }), /archives/],
    [mutate(ix => { ix.entries = null; }), /entries/],
    [mutate(ix => { ix.archives[0].path = 'assets/../x.archive'; }), /archive path/],
    [mutate(ix => { ix.archives[0].path = 'other/a.archive'; }), /archive path/],
    [mutate(ix => { ix.archives[0].path = 'assets/x.xl'; }), /archive path/],
    [mutate(ix => { ix.archives[0].path = 'assets/undeclared.archive'; }), /not declared in assets\.json/],
    [mutate(ix => { ix.archives[1].path = 'assets/mods/a.archive'; }), /duplicate archive/],
    [mutate(ix => { ix.archives[0].files = 3; }), /entry count/],
    [mutate(ix => { ix.archives[0].version = '12'; }), /archive assets/],
    [mutate(ix => { ix.entries.push(['3', 0, 1, 1]); }), /duplicate entry/],
    [mutate(ix => { ix.entries[0] = ['3', 5, 1, 1]; }), /entry/],
    [mutate(ix => { ix.entries[0] = ['03', 0, 1, 1]; }), /entry/],
    [mutate(ix => { ix.entries[0] = ['3', 0, -1, 1]; }), /entry/],
    [mutate(ix => { ix.entries[0] = ['3', 0, 1]; }), /entry/],
    [mutate(ix => { ix.names = {'4': 'x'}; }), /name 4/],
    [mutate(ix => { ix.names = []; }), /names/],
    [mutate(ix => { ix.archives[0] = Object.assign(Object.create({inherited: true}), ix.archives[0]); }), /archive 0/],
    [null, /root/], [[], /root/]
  ];
  for (const [ix, re] of cases) {
    assert.throws(() => view.UseIndex('p', ix), re, JSON.stringify(ix));
    assert.throws(() => depot.validateIndex(ix), re);
  }
  // A failed load keeps the previous index.
  view.UseIndex('p', sampleIndex());
  assert.throws(() => view.UseIndex('p', null));
  assert.equal(view.ResourceExists(known), true);
  // Without the packaged asset list nothing can be checked.
  assert.throws(() => setup({assets: null}).view.UseIndex('p', sampleIndex()), /Packaged asset list unavailable/);
  assert.throws(() => setup({limits: {entries: 2}}).view.UseIndex('p', sampleIndex()), /entries/);
  assert.throws(() => setup({limits: {archives: 1}}).view.UseIndex('p', sampleIndex()), /archives/);
});

test('plugin handle, liveness, client-only gating and unload cleanup', () => {
  const s = setup();
  assert.throws(() => s.view.LoadIndex('other'), /Invalid plugin handle/);
  assert.throws(() => s.view.UseIndex(undefined, sampleIndex()), /Invalid plugin handle/);
  s.view.LoadIndex('p');
  const facade = s.view.Get();
  assert.equal(s.e.cleanups.length, 1);
  s.e.cleanups[0]();
  assert.throws(() => s.view.ResourceExists(known), /inactive/);
  assert.throws(() => facade.ResourceExists(known), /inactive/);
  assert.throws(() => facade.ResourceStatus(known), /inactive/);
  assert.throws(() => s.view.LoadIndex('p'), /inactive/);
  const k = setup();
  k.view.LoadIndex('p');
  k.kill();
  assert.throws(() => k.view.ResourceExists(known), /inactive/);
  assert.throws(() => k.view.IsLoaded(), /inactive/);
  const server = setup({side: 'server'});
  for (const call of [() => server.view.LoadIndex('p'), () => server.view.UseIndex('p', sampleIndex()), () => server.view.ResourceExists(known), () => server.view.Get()]) {
    assert.throws(call, /client-only/);
  }
  const d = createResourceDepot({side: 'client', mp: {}, assets: ASSETS});
  assert.throws(() => d.forPlugin(null, () => {}), /plugin entry/);
  assert.throws(() => d.forPlugin({info: {id: 'p'}}, () => {}), /plugin entry/); // cleanup contract is mandatory
  assert.throws(() => d.forPlugin({info: {id: 'p'}, cleanups: {}}, () => {}), /plugin entry/);
  assert.throws(() => d.forPlugin(entry(), null), /requireActive/);
  // Two plugins hold independent indexes.
  const e1 = entry('p1'), e2 = entry('p2');
  const v1 = d.forPlugin(e1, () => {}), v2 = d.forPlugin(e2, () => {});
  v1.UseIndex('p1', sampleIndex());
  assert.equal(v1.IsLoaded(), true);
  assert.equal(v2.IsLoaded(), false);
});
