// Cross-checks docs/sdk-inventory.json (the RED4ext.SDK inventory) against the compatibility matrix, the per-module
// coverage tables, README/CHANGELOG figures and the code that throws "unavailable" for blocked operations.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const inventory = JSON.parse(read('docs/sdk-inventory.json'));
const items = inventory.items;
const KINDS = ['real', 'adaptat', 'controlat de gazdă', 'blocat'];
const kindOf = cell => { const k = KINDS.find(x => cell === x || cell.startsWith(x + ' ')); if (!k) throw Error('Unknown classification: ' + cell); return k; };
const count = list => Object.fromEntries(KINDS.map(k => [k, list.filter(x => x === k).length]));
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim());

// Rows of the first markdown table after the heading that matches `heading`.
function tableAfter(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => heading.test(l));
  assert.ok(start >= 0, 'heading not found: ' + heading);
  const rows = [];
  let i = start + 1;
  while (i < lines.length && !lines[i].startsWith('|')) { assert.ok(!/^#/.test(lines[i]), 'no table under ' + heading); i++; }
  for (i += 2; i < lines.length && lines[i].startsWith('|'); i++) rows.push(cells(lines[i]));
  return rows;
}
const idOf = cell => { const m = /^`([^`]+)`$/.exec(cell); assert.ok(m, 'expected `id` cell: ' + cell); return m[1]; };

const totals = count(items.map(i => i.classification));
const covered = items.length - totals['blocat'];
const percent = Math.round(covered / items.length * 100);

test('inventory entries are unique, classified and point to an existing document', () => {
  assert.equal(inventory.format, 1);
  assert.deepEqual(inventory.classifications, KINDS);
  const ids = new Set();
  for (const item of items) {
    assert.match(item.id, /^sdk\.[A-Za-z0-9_.]+$/, item.id);
    assert.ok(!ids.has(item.id), 'duplicate id ' + item.id);
    ids.add(item.id);
    assert.ok(KINDS.includes(item.classification), item.id + ': ' + item.classification);
    assert.ok(fs.existsSync(path.join(root, 'docs', item.doc)), item.id + ': missing doc ' + item.doc);
    assert.ok(Array.isArray(item.covers) && item.covers.length, item.id + ': covers');
    if (item.classification === 'blocat') assert.ok(item.note, item.id + ': a blocked item needs a reason');
  }
  assert.equal(items.length, Object.values(totals).reduce((a, b) => a + b, 0));
});

test('summary figures in COMPATIBILITY.md, README.md and CHANGELOG.md match the inventory', () => {
  const compat = read('docs/COMPATIBILITY.md');
  const row = tableAfter(compat, /^## Rezumat/).find(r => /^RED4ext\.SDK/.test(r[0]));
  assert.ok(row, 'SDK summary row');
  assert.equal(row[0], 'RED4ext.SDK (' + items.length + ' de elemente inventariate)');
  assert.equal(row[1], covered + ' din ' + items.length + ' (≈ ' + percent + '%)');
  assert.ok(row[2].startsWith(totals['real'] + ' real, ' + totals['adaptat'] + ' adaptat, ' + totals['controlat de gazdă'] + ' controlat de gazdă; ' + totals['blocat'] + ' blocate'), row[2]);
  assert.ok(read('README.md').includes('aproximativ ' + percent + '% (' + covered + ' din ' + items.length + ' de elemente inventariate; cele ' + totals['blocat'] + ' blocate'));
  assert.ok(read('docs/CHANGELOG.md').includes('RED4ext.SDK: ' + covered + ' din ' + items.length + ' (≈ ' + percent + '%), ' + totals['blocat'] + ' de elemente blocate'));
  for (const stale of ['116 din 148', '≈ 78%', '13 din 14', '110 din 153', '≈ 72%']) {
    for (const f of ['docs/COMPATIBILITY.md', 'README.md', 'docs/CHANGELOG.md']) assert.ok(!read(f).includes(stale), f + ' still says ' + stale);
  }
});

test('the full inventory and the blocked list in COMPATIBILITY.md are exactly the inventory', () => {
  const compat = read('docs/COMPATIBILITY.md');
  assert.match(compat, new RegExp('^### Inventarul complet RED4ext\\.SDK \\(' + items.length + '\\)$', 'm'));
  const full = tableAfter(compat, /^### Inventarul complet RED4ext\.SDK/);
  assert.deepEqual(full.map(r => [idOf(r[0]), r[1]]), items.map(i => [i.id, i.classification]));
  const blocked = items.filter(i => i.classification === 'blocat');
  assert.match(compat, new RegExp('^### Elemente SDK blocate \\(' + blocked.length + '\\)$', 'm'));
  assert.deepEqual(tableAfter(compat, /^### Elemente SDK blocate/).map(r => idOf(r[0])), blocked.map(i => i.id));
});

test('per-module coverage tables list exactly the inventory items of that module', () => {
  for (const doc of ['SDK-VALUES.md', 'HASHING.md', 'SDK-CONTAINERS.md', 'NATIVE-ENUMS.md', 'RTTI-REGISTRY.md', 'GAME-NATIVES.md',
    'GAME-FACADES.md', 'CATALOGS.md', 'BUILD-TOOLS.md']) {
    const rows = tableAfter(read('docs/' + doc), /^#{2,3} Acoperire\b/);
    const actual = rows.map(r => [idOf(r[0]), kindOf(r[1])]).sort();
    const expected = items.filter(i => i.doc === doc).map(i => [i.id, i.classification]).sort();
    assert.deepEqual(actual, expected, doc);
  }
  assert.match(read('docs/HOOKS-STATES-SCRIPTS.md'), /CGameApplication.*adaptat/);
});

test('every operation the code throws "unavailable" for is a blocked inventory item', () => {
  const blockedCovers = new Set(items.filter(i => i.classification === 'blocat').flatMap(i => i.covers));
  const natives = read('src/game-natives.js');
  const m = /const undocumented = \[([^\]]+)\]/.exec(natives);
  assert.ok(m, 'undocumented TweakDB list');
  const ops = [...m[1].matchAll(/'([A-Za-z]+)'/g)].map(x => x[1]);
  assert.ok(ops.length >= 10); // v0.3.0: GetDefaultFlatValue (src/engine-layouts.js FlatValues) and HasQuery (over query()) left the list
  for (const op of ops) assert.ok(blockedCovers.has(op), 'TweakDB.' + op + ' throws unavailable but is not blocked in the inventory');
  for (const op of ['ExecuteFunction(systemClassName)', 'ExecuteFunction(modClassName)', 'New(modClassName)', 'CStackFrame', 'DeferredDataBuffer',
    'physicsQueryFilter', 'CBaseEngine::Terminate(exitStatus)', 'CreateFlatValue', 'PostLoad']) assert.ok(blockedCovers.has(op), op);
  // v0.3.0: the class/constructor placeholders in game-natives.js only throw when src/natives-classes.js is not wired.
  assert.match(natives, /GetClass unavailable: natives-classes not wired/);
  assert.match(natives, /New unavailable: natives-classes not wired/);
  assert.doesNotMatch(natives, /static class calls not documented by CyberMP/);
  const classes = read('src/natives-classes.js'), facades = read('src/game-facades.js');
  assert.match(classes, /CStackFrame unavailable: script VM frames are not accessible on CyberMP/);
  assert.match(classes, /Mod-provided MpClasses entry refused/);
  // v0.3.0: Terminate (client) and the pause hooks reach inkISystemRequestsHandler through a new inkMenuScenario; the exit
  // status and the save/restore hooks stay refused.
  assert.ok(facades.includes("Error('Terminate exit status unavailable: ExitGame takes none')"), 'exit status refusal');
  assert.ok(facades.includes("unavailable: CyberMP documents no save/restore event"), 'save/restore hook refusal');
  assert.match(facades, /call\(scenario, 'GetSystemRequestsHandler', \[\], DOC\.natives\)/);
  assert.match(natives, /throw Error\('TweakDB\.HasQuery unknown: query returned no ids/);
  assert.match(read('src/engine-layouts.js'), /CreateFlatValue unavailable/);
  assert.match(read('src/sdk-containers.js'), /DeferredDataBuffer unavailable/);
  // Generic "unavailable" throw sites in the documented modules must not be classified real.
  for (const id of ['sdk.buffer.DeferredDataBuffer', 'sdk.natives.ExecuteStaticFunction.SystemEntries', 'sdk.natives.ExecuteStaticFunction.ModEntries',
    'sdk.scripting.StackFrame', 'sdk.physics.Trace.QueryFilter', 'sdk.gameengine.Terminate.ExitStatus', 'sdk.tweakdb.Queries',
    'sdk.tweakdb.FlatValues.Create', 'sdk.meta.Common'])
    assert.equal(items.find(i => i.id === id)?.classification, 'blocat', id);
  // Out of scope: memory, TLS, CResource, packages, DeferredDataBuffer and the experimental items stay blocked.
  for (const id of ['sdk.mem.Allocator', 'sdk.mem.Pools', 'sdk.mem.NewDelete', 'sdk.mem.Vault', 'sdk.tls.TLS', 'sdk.resource.CResource', 'sdk.package.Package',
    'sdk.tweakdb.Flats', 'sdk.tweakdb.RemoveRecord', 'sdk.resource.LoadAsync', 'sdk.resource.Token'])
    assert.equal(items.find(i => i.id === id)?.classification, 'blocat', id);
});

test('plugin API v1 and loader L1–L12 summaries match their tables', () => {
  const compat = read('docs/COMPATIBILITY.md');
  const v1 = tableAfter(compat, /^## API-ul de plugin v1 \(34\)/);
  const weighted = [];
  for (const r of v1) {
    const n = /\((\d+):/.exec(r[0]) ? Number(/\((\d+):/.exec(r[0])[1]) : r[0].split(' / ').length;
    for (let i = 0; i < n; i++) weighted.push(kindOf(r[2]));
  }
  assert.equal(weighted.length, 34);
  const v = count(weighted);
  const summary = tableAfter(compat, /^## Rezumat/);
  assert.equal(summary[0][2], v['real'] + ' real, ' + v['adaptat'] + ' adaptat, ' + v['controlat de gazdă'] + ' controlat de gazdă, ' + v['blocat'] + ' blocat');
  assert.equal(v1.find(r => r[0] === '`Supports`')[2], 'adaptat');
  // Host-gated: the default probe reads GetGameVersion() through new mp.game.inkMenuScenario().GetSystemRequestsHandler()
  // (vanilla members); no documented CyberMP API returns the game version. The Codeware getter stays refused as a probe.
  assert.match(v1.find(r => r[0] === '`Sdk.runtime`')[2], /^controlat de gazdă \(sondă vanilla prin inkMenuScenario\)$/);
  assert.equal(items.find(i => i.id === 'sdk.natives.GameVersion')?.classification, 'controlat de gazdă');
  const natives = read('src/game-natives.js');
  assert.match(natives, /const defaultProbe = versionProbes === null \|\| versionProbes === undefined;/, 'default version probe');
  assert.match(natives, /call\(handler, 'GetGameVersion', \[\], DOC\.natives\)/);
  assert.doesNotMatch(natives, /\[\['GetSystemRequestsHandler','GetGameVersion'\]\]/);
  const loader = tableAfter(compat, /^## Loader$/);
  assert.deepEqual(loader.map(r => r[0]), Array.from({length: 12}, (_, i) => 'L' + (i + 1)));
  const l = count(loader.map(r => kindOf(r[3])));
  assert.ok(summary[1][2].startsWith(l['real'] + ' real, ' + l['adaptat'] + ' adaptat, ' + l['blocat'] + ' blocat'), summary[1][2]);
  assert.equal(l['real'] + l['adaptat'] + l['controlat de gazdă'], 12);
});

// docs/COMPATIBILITY.md records what a real CyberMP client showed for every host-gated item; the same result is kept in
// the note of the inventory entry. A new host-gated item needs a row (and a measurement) before this passes.
test('the real-client verification table lists exactly the host-gated items and matches their notes', () => {
  const compat = read('docs/COMPATIBILITY.md');
  const gated = items.filter(i => i.classification === 'controlat de gazdă');
  assert.match(compat, new RegExp('^### Elemente controlate de gazdă: verificare pe un client real \\(' + gated.length + '\\)$', 'm'));
  const rows = tableAfter(compat, /^### Elemente controlate de gazdă: verificare pe un client real/);
  assert.deepEqual(rows.map(r => idOf(r[0])), gated.map(i => i.id));
  const RESULTS = ['confirmat', 'confirmat parțial', 'limită a jocului', 'neconfirmat'];
  for (const [n, row] of rows.entries()) {
    assert.ok(RESULTS.includes(row[1]), gated[n].id + ': unknown result ' + row[1]);
    assert.ok(row[2].length >= 20, gated[n].id + ': the row must say what was measured');
    assert.ok(gated[n].note.includes('client real (jocul 2.5, 2026-12-07): ' + row[1] + ': '), gated[n].id + ': the inventory note must carry the same result');
  }
  const tally = RESULTS.map(k => k + ' ' + rows.filter(r => r[1] === k).length).join(', ');
  assert.ok(compat.includes('Elemente pe rezultat: ' + tally + '.'), 'summary line under the table: ' + tally);
});
