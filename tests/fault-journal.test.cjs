const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), os = require('node:os');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const mod = vm.runInNewContext(src('loader-config.js') + src('fault-journal.js') + '\n({createLoaderPaths, createFaultJournal, RED4EXT_MP_LOADING_SCREEN_STATES})', {});
const T = new Date(2026, 11, 6, 10, 20, 30, 45).getTime();
const sinkOf = () => { const lines = []; return {lines, sink: {log: (l, m) => lines.push([l, m])}}; };
const errWith = (message, stack) => Object.assign(new Error(message), {stack});

test('stack parsing extracts the first file:line:col frame from V8 stack strings', () => {
  const {sink} = sinkOf();
  const j = mod.createFaultJournal({side: 'client', sink, now: () => T});
  const cases = [
    ['Error: x\n    at Object.Main (C:\\mods\\plugin.js:10:5)\n    at run (core.js:1:1)', 'C:\\mods\\plugin.js:10:5'],
    ['Error: x\n    at /srv/plugins/a.js:3:7', '/srv/plugins/a.js:3:7'],
    ['Error: x\n    at async load (file:///srv/a.js:12:34)', 'file:///srv/a.js:12:34'],
    ['Error: x\n    at evalmachine.<anonymous>:4:9', 'evalmachine.<anonymous>:4:9'],
    ['Error: x\n    at Array.map (<anonymous>)\n    at fn (b.js:2:3)', 'b.js:2:3'],
    ['Error: x\n    at eval (eval at f (x.js:1:2), <anonymous>:1:1)\n    at g (y.js:5:6)', 'y.js:5:6'],
    ['no frames here', null],
  ];
  for (const [stack, loc] of cases) assert.equal(j.locate(stack), loc, stack);
  assert.equal(j.locate(undefined), null);
  // real V8 error thrown in this file
  let real; try { null.x; } catch (e) { real = e; }
  assert.match(j.record('probe', 'main', real).location, /fault-journal\.test\.cjs:\d+:\d+$/);
});

test('record stores entries, logs at error level and caps to limit', () => {
  const {sink, lines} = sinkOf();
  const j = mod.createFaultJournal({side: 'server', sink, now: () => T, limit: 3});
  const e = j.record('probe', 'load', errWith('boom\nline2', 'Error: boom\n    at f (p.js:1:2)'));
  assert.deepEqual({...e}, {plugin: 'probe', phase: 'load', message: 'boom\nline2', location: 'p.js:1:2', time: T});
  assert.deepEqual(lines[0], ['error', 'Defect plugin probe (load): boom line2 la p.js:1:2']);
  j.record(null, 'bad phase!', 'string error');
  assert.deepEqual({...j.list()[1]}, {plugin: '(loader)', phase: 'unknown', message: 'string error', location: null, time: T});
  for (let i = 0; i < 5; i++) j.record('p' + i, 'hook', new Error('e' + i));
  assert.deepEqual([...j.list().map(f => f.plugin)], ['p2', 'p3', 'p4']);
  assert.equal(j.record('x', 'main', {message: 'm'.repeat(5000)}).message.length, 1024);
  const hostile = {get message() { throw Error('trap'); }};
  assert.equal(j.record('x', 'main', hostile).message, '<eroare neconvertibilă>');
  j.clear(); assert.equal(j.list().length, 0);
  assert.throws(() => mod.createFaultJournal({side: 'server', sink, limit: 0}), /limit/);
  assert.throws(() => mod.createFaultJournal({side: 'server'}), /Sink required/);
});

test('session events are capped at 200 and logged at info', () => {
  const {sink, lines} = sinkOf();
  const j = mod.createFaultJournal({side: 'client', sink, now: () => T});
  j.sessionEvent('anyResourceStart', 'red4ext_mp');
  assert.deepEqual(lines[0], ['info', 'Sesiune: anyResourceStart red4ext_mp']);
  for (let i = 0; i < 250; i++) j.sessionEvent('loadingScreen', i);
  assert.equal(j.sessionEvents().length, 200);
  assert.equal(j.sessionEvents()[0].detail, '50');
  assert.throws(() => j.sessionEvent('bad name'), /Invalid session event name/);
  assert.equal(j.sessionEvent('anyResourceStop').detail, null);
});

test('ELoadingScreenState names come from the documented enum, numeric otherwise', () => {
  // https://docs.cyber.mp/reference/client/api/enums/eloadingscreenstate/ : Started=1, Loading=2, PreEnded=3, Hidden=4
  const j = mod.createFaultJournal({side: 'client', sink: sinkOf().sink});
  assert.deepEqual(['1', '2', '3', '4', '0', '9', 'x'].map(v => j.loadingScreenState(v)), ['Started', 'Loading', 'PreEnded', 'Hidden', '0', '9', 'x']);
  assert.ok(Object.isFrozen(mod.RED4EXT_MP_LOADING_SCREEN_STATES));
});

test('crash report: atomic write in crash dir, unique names, size cap', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-mp-crash-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const paths = mod.createLoaderPaths({side: 'server', path, root});
  const {sink, lines} = sinkOf();
  const renames = [];
  const spyFs = {...fs, renameSync(a, b) { renames.push([a, b]); return fs.renameSync(a, b); }};
  const j = mod.createFaultJournal({side: 'server', sink, fs: spyFs, path, paths, now: () => T});
  j.record('probe', 'main', errWith('boom', 'Error: boom\n    at f (p.js:1:2)'));
  j.sessionEvent('anyResourceStart', 'red4ext_mp');
  const name = j.writeCrashReport('resource stop');
  assert.equal(name, 'crash-2026-12-06-10-20-30.log');
  const text = fs.readFileSync(path.join(paths.crash, name), 'utf8');
  assert.match(text, /^Raport de eroare RED4ext-MP\n/);
  assert.match(text, /Motiv: resource stop\n/);
  assert.match(text, /plugin=probe faza=main loc=p\.js:1:2 mesaj=boom/);
  assert.match(text, /anyResourceStart red4ext_mp/);
  assert.equal(renames.length, 1); assert.match(renames[0][0], /\.tmp$/); assert.equal(renames[0][1], path.join(paths.crash, name));
  assert.deepEqual(fs.readdirSync(paths.crash).filter(n => n.endsWith('.tmp')), []);
  assert.equal(j.writeCrashReport('again'), 'crash-2026-12-06-10-20-30-1.log');
  // cap: 100 faults x 1 KiB message + many events stays <= 256 KiB
  for (let i = 0; i < 400; i++) j.record('p', 'hook', new Error('m'.repeat(1024)));
  for (let i = 0; i < 300; i++) j.sessionEvent('evt', 'd'.repeat(256));
  const big = j.writeCrashReport('big');
  assert.ok(fs.statSync(path.join(paths.crash, big)).size <= 262144);
  assert.ok(lines.some(([l, m]) => l === 'error' && m === 'Raport de eroare scris: ' + big));
});

test('crash reports are pruned to the newest maxReports and never overwritten', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-mp-crash-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const paths = mod.createLoaderPaths({side: 'server', path, root});
  const {sink, lines} = sinkOf();
  fs.mkdirSync(paths.crash, {recursive: true});
  const old = ['crash-2025-01-01-00-00-00.log', 'crash-2025-01-02-00-00-00.log', 'crash-2025-01-02-00-00-00-1.log', 'crash-2025-01-02-00-00-00-10.log'];
  for (const n of old) fs.writeFileSync(path.join(paths.crash, n), n);
  const foreign = ['notes.txt', 'crash-2020-01-01-00-00-00.log.bak', 'crash-x.log'];
  for (const n of foreign) fs.writeFileSync(path.join(paths.crash, n), n);
  fs.mkdirSync(path.join(paths.crash, 'crash-2019-01-01-00-00-00.log'));
  let clock = T;
  const j = mod.createFaultJournal({side: 'server', sink, fs, path, paths, now: () => clock, maxReports: 3});
  assert.equal(j.writeCrashReport('a'), 'crash-2026-12-06-10-20-30.log');
  clock += 1000;
  assert.equal(j.writeCrashReport('b'), 'crash-2026-12-06-10-20-31.log');
  const left = fs.readdirSync(paths.crash).sort();
  // newest 3 by stamp then suffix: 10-20-31, 10-20-30, 2025-01-02 -10 (suffix 10 > 1 > none)
  assert.deepEqual(left.filter(n => /^crash-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}(-\d+)?\.log$/.test(n) && fs.lstatSync(path.join(paths.crash, n)).isFile()),
    ['crash-2025-01-02-00-00-00-10.log', 'crash-2026-12-06-10-20-30.log', 'crash-2026-12-06-10-20-31.log']);
  for (const n of foreign) assert.ok(left.includes(n), n);
  assert.ok(fs.statSync(path.join(paths.crash, 'crash-2019-01-01-00-00-00.log')).isDirectory());
  assert.throws(() => mod.createFaultJournal({side: 'server', sink, maxReports: 0}), /crash report limit/);
  // 100 names taken in one second -> fail, nothing overwritten
  const stamp = '2026-12-06-10-20-31';
  for (let i = 1; i < 100; i++) fs.writeFileSync(path.join(paths.crash, 'crash-' + stamp + '-' + i + '.log'), 'keep' + i);
  const full = mod.createFaultJournal({side: 'server', sink, fs, path, paths, now: () => clock, maxReports: 1000});
  const before = fs.readFileSync(path.join(paths.crash, 'crash-' + stamp + '-99.log'), 'utf8');
  assert.equal(full.writeCrashReport('c'), null);
  assert.equal(fs.readFileSync(path.join(paths.crash, 'crash-' + stamp + '-99.log'), 'utf8'), before);
  assert.match(lines.at(-1)[1], /nu a putut fi scris: nu există un nume liber/);
  assert.deepEqual(fs.readdirSync(paths.crash).filter(n => n.endsWith('.tmp')), []);
});

test('record keeps the plugin id on one log line', () => {
  const {sink, lines} = sinkOf();
  const j = mod.createFaultJournal({side: 'server', sink, now: () => T});
  const e = j.record('evil\r\nFAKE line', 'main', new Error('m'));
  assert.equal(e.plugin, 'evil FAKE line');
  assert.equal(lines[0][1].includes('\n'), false);
});

test('crash report failure cleans temp file and returns null; client returns null', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-mp-crash-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const paths = mod.createLoaderPaths({side: 'server', path, root});
  const {sink, lines} = sinkOf();
  const badFs = {...fs, renameSync() { throw Error('EBUSY'); }};
  const j = mod.createFaultJournal({side: 'server', sink, fs: badFs, path, paths, now: () => T});
  assert.equal(j.writeCrashReport('x'), null);
  assert.deepEqual(fs.readdirSync(paths.crash), []);
  assert.match(lines.at(-1)[1], /nu a putut fi scris: EBUSY/);
  const trap = new Proxy({}, {get() { throw Error('fs touched'); }});
  const c = mod.createFaultJournal({side: 'client', sink, fs: trap, path, paths: mod.createLoaderPaths({side: 'client'})});
  c.record('probe', 'main', new Error('x'));
  assert.equal(c.writeCrashReport('x'), null);
  assert.equal(mod.createFaultJournal({side: 'server', sink}).writeCrashReport('no fs'), null);
});
