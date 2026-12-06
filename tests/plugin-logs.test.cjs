const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), os = require('node:os');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const mod = vm.runInNewContext(src('loader-config.js') + src('plugin-logs.js') + '\n({createLoaderConfig, createLoaderPaths, createPluginLogs, createDevConsole})', {});
const loaderConfig = mod.createLoaderConfig();
const config = (logging = {}, dev = {}) => loaderConfig.validate({version: 0, logging, dev}, m => { throw Error(m); });
// Fixed local time 2026-12-06 10:20:30.045 -> Utils::FormatCurrentTimestamp "2026-12-06-10-20-30".
const T = new Date(2026, 11, 6, 10, 20, 30, 45).getTime();
const STAMP = '2026-12-06-10-20-30';

function capture() {
  const calls = [];
  const out = Object.fromEntries(['debug', 'info', 'warn', 'error', 'log'].map(l => [l, m => calls.push([l, m])]));
  return {out, calls};
}
function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-mp-logs-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}
function server(t, logging, opts = {}) {
  const root = tempRoot(t);
  const paths = mod.createLoaderPaths({side: 'server', path, root});
  const {out, calls} = capture();
  const logs = mod.createPluginLogs({side: 'server', config: config(logging), console: out, fs, path, paths, now: () => T, ...opts});
  return {root, paths, logs, calls};
}

test('lazy per-plugin file with upstream name and spdlog line pattern', t => {
  const {paths, logs, calls} = server(t, {});
  const sink = logs.forPlugin('probe');
  assert.equal(fs.existsSync(paths.logs), false, 'no file before first message');
  sink.log('info', 'hello\r world');
  const file = path.join(paths.logs, 'probe-' + STAMP + '.log');
  // Pattern "[%Y-%m-%d %H:%M:%S.%e] [%-8l] [%n] %v" (thread id omitted: no threads in JS).
  assert.equal(fs.readFileSync(file, 'utf8'), '[2026-12-06 10:20:30.045] [info    ] [probe] hello world\n');
  assert.deepEqual(calls, [['info', '[RED4ext-MP/server/probe] hello world']]);
  logs.loader.log('warn', 'loader line');
  assert.equal(fs.readFileSync(path.join(paths.logs, 'red4ext_mp.loader-' + STAMP + '.log'), 'utf8'), '[2026-12-06 10:20:30.045] [warning ] [RED4ext-MP] loader line\n');
  assert.equal(logs.counts().files.probe, 'probe-' + STAMP + '.log');
  assert.equal(logs.forPlugin('probe'), sink);
  if (process.platform !== 'win32') assert.equal(fs.statSync(paths.logs).mode & 0o777, 0o700);
  assert.throws(() => logs.forPlugin('../x'), /Invalid plugin id/);
  assert.throws(() => sink.log('verbose', 'x'), /Invalid log level/);
});

test('console mapping keeps core.js prefix and tags trace/critical', t => {
  const {logs, calls} = server(t, {level: 'trace'});
  const s = logs.forPlugin('probe');
  for (const l of ['trace', 'debug', 'info', 'warn', 'error', 'critical']) s.log(l, l);
  assert.deepEqual(calls, [['debug', '[RED4ext-MP/server/probe] [trace] trace'], ['debug', '[RED4ext-MP/server/probe] debug'],
    ['info', '[RED4ext-MP/server/probe] info'], ['warn', '[RED4ext-MP/server/probe] warn'], ['error', '[RED4ext-MP/server/probe] error'],
    ['error', '[RED4ext-MP/server/probe] [critical] critical']]);
  s.log('info', 'x'.repeat(9000));
  assert.equal(calls.at(-1)[1].length, '[RED4ext-MP/server/probe] '.length + 8192);
});

test('level filter drops below configured level for console and file; setLevel changes it', t => {
  const {paths, logs, calls} = server(t, {level: 'warn'});
  const s = logs.forPlugin('probe');
  assert.equal(s.log('info', 'nope'), false);
  assert.equal(fs.existsSync(paths.logs), false);
  s.log('error', 'yes');
  assert.equal(calls.length, 1);
  assert.equal(logs.counts().dropped, 1);
  assert.equal(logs.setLevel('debug'), 'debug'); s.log('debug', 'now');
  assert.equal(calls.length, 2);
  assert.equal(logs.setLevel('off'), 'off'); s.log('critical', 'muted'); assert.equal(calls.length, 2);
  assert.throws(() => logs.setLevel('loud'), /Invalid log level/);
  assert.equal(logs.setLevel('warning'), 'warn');
});

test('flush_on: lower levels stay buffered until a flushing level or flushAll/close', t => {
  const {paths, logs} = server(t, {level: 'trace', flush_on: 'error'});
  const s = logs.forPlugin('probe');
  const file = path.join(paths.logs, 'probe-' + STAMP + '.log');
  s.log('debug', 'a'); s.log('info', 'b');
  assert.equal(fs.existsSync(file), false);
  s.log('error', 'c');
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').length, 4);
  s.log('trace', 'd');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\] d\n/);
  logs.flushAll();
  assert.match(fs.readFileSync(file, 'utf8'), /\[trace   \] \[probe\] d\n$/);
  s.log('info', 'e'); logs.close();
  assert.match(fs.readFileSync(file, 'utf8'), /\] e\n$/);
  s.log('error', 'after close');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /after close/);
});

test('size rotation follows rotating_file_sink: name.log -> name.1.log ... name.<max_files>.log', t => {
  const {paths, logs} = server(t, {max_file_size: 1, max_files: 2});
  const s = logs.forPlugin('probe');
  const base = path.join(paths.logs, 'probe-' + STAMP);
  const chunk = 'x'.repeat(8000);
  // Each message carries a sequence number; one file holds ~131 messages of ~8 KB.
  let seq = 0;
  const write = n => { for (let i = 0; i < n; i++) s.log('info', 'seq=' + String(seq++).padStart(5, '0') + ' ' + chunk); };
  const seqs = f => [...fs.readFileSync(f, 'utf8').matchAll(/seq=(\d{5})/g)].map(m => Number(m[1]));
  write(140);
  assert.ok(fs.existsSync(base + '.1.log'));
  assert.ok(fs.statSync(base + '.1.log').size <= 1048576);
  write(400);
  logs.flushAll();
  assert.ok(fs.existsSync(base + '.2.log'));
  assert.equal(fs.existsSync(base + '.3.log'), false, 'max index is max_files');
  for (const f of [base + '.log', base + '.1.log', base + '.2.log']) assert.ok(fs.statSync(f).size <= 1048576, f);
  // Shift order: .log newest, .1.log older, .2.log oldest; each file contiguous, no gaps between generations.
  const [cur, one, two] = [base + '.log', base + '.1.log', base + '.2.log'].map(seqs);
  for (const arr of [cur, one, two]) for (let i = 1; i < arr.length; i++) assert.equal(arr[i], arr[i - 1] + 1);
  assert.equal(cur.at(-1), seq - 1, 'live file ends with the newest message');
  assert.equal(one.at(-1) + 1, cur[0]);
  assert.equal(two.at(-1) + 1, one[0]);
  assert.ok(two[0] > 0, 'oldest generation was dropped');
});

test('a plugin with id red4ext_mp never shares the loader log file', t => {
  const {paths, logs} = server(t, {});
  logs.loader.log('info', 'L1');
  logs.forPlugin('red4ext_mp').log('info', 'P1');
  logs.loader.log('info', 'L2');
  const loaderFile = path.join(paths.logs, 'red4ext_mp.loader-' + STAMP + '.log');
  const pluginFile = path.join(paths.logs, 'red4ext_mp-' + STAMP + '.log');
  assert.equal(fs.readFileSync(loaderFile, 'utf8'), '[2026-12-06 10:20:30.045] [info    ] [RED4ext-MP] L1\n[2026-12-06 10:20:30.045] [info    ] [RED4ext-MP] L2\n');
  assert.equal(fs.readFileSync(pluginFile, 'utf8'), '[2026-12-06 10:20:30.045] [info    ] [red4ext_mp] P1\n');
  assert.deepEqual(fs.readdirSync(paths.logs).filter(n => /\.\d+\.log$/.test(n)), [], 'nothing rotated');
  // RotateLogs treats the two as separate stems.
  for (let d = 1; d <= 7; d++) {
    fs.writeFileSync(path.join(paths.logs, 'red4ext_mp-2025-01-0' + d + '-00-00-00.log'), 'p');
    fs.writeFileSync(path.join(paths.logs, 'red4ext_mp.loader-2025-01-0' + d + '-00-00-00.log'), 'l');
  }
  logs.rotateAll([]);
  const left = fs.readdirSync(paths.logs);
  assert.equal(left.filter(n => n.startsWith('red4ext_mp-')).length, 8, 'plugin stem untouched when not listed');
  assert.equal(left.filter(n => n.startsWith('red4ext_mp.loader-')).length, 5);
  logs.rotateAll(['red4ext_mp']);
  assert.equal(fs.readdirSync(paths.logs).filter(n => n.startsWith('red4ext_mp-')).length, 5);
  assert.ok(fs.existsSync(pluginFile) && fs.existsSync(loaderFile), 'live files kept');
});

test('rotate_on_open: an existing non-empty file with the same name is rotated first', t => {
  const {paths, logs} = server(t, {});
  fs.mkdirSync(paths.logs, {recursive: true});
  const file = path.join(paths.logs, 'probe-' + STAMP + '.log');
  fs.writeFileSync(file, 'old\n');
  logs.forPlugin('probe').log('info', 'new');
  assert.equal(fs.readFileSync(file.replace(/\.log$/, '.1.log'), 'utf8'), 'old\n');
  assert.match(fs.readFileSync(file, 'utf8'), /\] new\n$/);
});

test('RotateLogs keeps newest max_files per stem and never touches other files or symlinks', t => {
  const {paths, logs} = server(t, {max_files: 3});
  fs.mkdirSync(paths.logs, {recursive: true});
  const names = [1, 2, 3, 4, 5, 6].map(d => 'probe-2026-01-0' + d + '-00-00-00.log');
  for (const n of names) fs.writeFileSync(path.join(paths.logs, n), n);
  fs.writeFileSync(path.join(paths.logs, 'probe-2026-01-06-00-00-00.1.log'), 'r');
  const loaderOld = ['red4ext_mp.loader-2025-01-01-00-00-00.log', 'red4ext_mp.loader-2025-01-02-00-00-00.log', 'red4ext_mp.loader-2025-01-03-00-00-00.log', 'red4ext_mp.loader-2025-01-04-00-00-00.log'];
  for (const n of loaderOld) fs.writeFileSync(path.join(paths.logs, n), n);
  const untouched = ['notes.txt', 'probe-extra.log', 'probex-2020-01-01-00-00-00.log', 'other-2020-01-01-00-00-00.log', 'probe-2020-01-01-00-00-00.log.bak'];
  for (const n of untouched) fs.writeFileSync(path.join(paths.logs, n), n);
  fs.mkdirSync(path.join(paths.logs, 'probe-2019-01-01-00-00-00.log'));
  const outside = path.join(path.dirname(paths.logs), 'outside.txt'); fs.writeFileSync(outside, 'keep');
  let link = null;
  try { link = path.join(paths.logs, 'probe-2018-01-01-00-00-00.log'); fs.symlinkSync(outside, link, 'file'); }
  catch (e) { if (e.code === 'EPERM' || e.code === 'EACCES') link = null; else throw e; }
  const removed = logs.rotateAll(['probe']);
  const left = fs.readdirSync(paths.logs).sort();
  // Upstream sorts names descending (timestamps sort chronologically) and removes index >= max_files.
  assert.deepEqual(left.filter(n => /^probe-2026/.test(n)), ['probe-2026-01-05-00-00-00.log', 'probe-2026-01-06-00-00-00.1.log', 'probe-2026-01-06-00-00-00.log']);
  assert.deepEqual(left.filter(n => n.startsWith('red4ext_mp.loader-')), loaderOld.slice(1));
  for (const n of untouched) assert.ok(left.includes(n), n);
  assert.ok(fs.statSync(path.join(paths.logs, 'probe-2019-01-01-00-00-00.log')).isDirectory());
  if (link) assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  assert.equal(removed, 4 + 1);
  assert.equal(logs.rotateAll(['probe']), 0);
  // missing directory: ignored like upstream (retry next time)
  const other = server(t, {});
  assert.equal(other.logs.rotateAll(['probe']), 0);
  assert.throws(() => logs.rotateAll('probe'), /Invalid plugin list/);
});

test('file errors are reported once and disable file output for that sink only', t => {
  const root = tempRoot(t);
  const paths = mod.createLoaderPaths({side: 'server', path, root});
  let appends = 0;
  const brokenFs = {...fs, appendFileSync(file, ...a) { appends++; if (String(file).includes('probe-')) throw Object.assign(Error('disk full'), {code: 'ENOSPC'}); return fs.appendFileSync(file, ...a); }};
  const {out, calls} = capture();
  const logs = mod.createPluginLogs({side: 'server', config: config({}), console: out, fs: brokenFs, path, paths, now: () => T});
  const s = logs.forPlugin('probe');
  s.log('info', 'one'); s.log('info', 'two'); s.log('error', 'three');
  const errors = calls.filter(([l, m]) => l === 'error' && /dezactivată/.test(m));
  assert.equal(errors.length, 1); assert.match(errors[0][1], /disk full/);
  assert.equal(appends, 1);
  assert.deepEqual(calls.filter(([, m]) => /\] (one|two|three)$/.test(m)).length, 3, 'console keeps working');
  assert.equal(logs.counts().fileErrors, 1);
  logs.forPlugin('other').log('info', 'ok');
  assert.ok(fs.existsSync(path.join(paths.logs, 'other-' + STAMP + '.log')));
});

test('client side never touches fs and writes console only', () => {
  const trap = new Proxy({}, {get() { throw Error('fs touched'); }});
  const {out, calls} = capture();
  const logs = mod.createPluginLogs({side: 'client', config: config({level: 'debug'}), console: out, fs: trap, path, paths: mod.createLoaderPaths({side: 'client'}), now: () => T});
  const s = logs.forPlugin('probe');
  s.log('debug', 'd'); s.log('critical', 'c'); s.log('trace', 'filtered');
  logs.flushAll(); logs.close();
  assert.equal(logs.rotateAll(['probe']), 0);
  assert.deepEqual(calls, [['debug', '[RED4ext-MP/client/probe] d'], ['error', '[RED4ext-MP/client/probe] [critical] c']]);
  assert.equal(logs.counts().fileOutput, false);
  assert.throws(() => mod.createPluginLogs({side: 'client', config: {logging: {level: 'loud'}}, console: out, paths: {}}), /Invalid log level/);
});

function fakeCommands() {
  const map = new Map();
  return {map, add(name, cb) { if (map.has(name)) throw Error('exists'); map.set(name, cb); }, remove(name) { map.delete(name); }};
}

test('dev console on server: read-only red4ext command, every player invocation logged, level filter untouched', t => {
  const {paths, logs, calls} = server(t, {level: 'error'});
  const commands = fakeCommands();
  const {out, calls: printed} = capture();
  const diag = {version: '1.2.3', started: true, stopped: false, plugins: [{id: 'probe', version: '1.0.0', state: 'active'}], errors: [{plugin: 'bad', phase: 'load', message: 'boom'}]};
  const cfg = config({level: 'error'}, {console: true});
  let clock = 0; // one call per second: below the per-player rate limit
  const dispose = mod.createDevConsole({commands, sinks: logs, describe: () => loaderConfig.describe(cfg), getDiagnostics: () => diag, side: 'server', config: cfg, console: out, now: () => clock});
  const s = logs.forPlugin('probe');
  // Upstream: the console sink sits on the same logger, so it obeys the level like the file.
  assert.equal(s.log('trace', 'filtered'), false);
  assert.equal(calls.length, 0);
  const cmd = commands.map.get('red4ext');
  assert.equal(typeof cmd, 'function');
  const run = (...args) => { clock += 1000; printed.length = 0; cmd({id: 1}, args); return printed.map(p => p[1].replace('[RED4ext-MP/server/console] ', '')); };
  assert.match(run('status')[0], /versiune=1\.2\.3 .*pluginuri=1 erori=1/);
  assert.deepEqual(run('plugins'), ['probe 1.0.0 [active]']);
  assert.deepEqual(run('incompatible'), ['bad (load): boom']);
  assert.deepEqual(run('config'), [...loaderConfig.describe(cfg)]);
  assert.deepEqual(run('loglevel'), ['Nivel curent: error']);
  assert.match(run()[0], /^Utilizare: red4ext status \| plugins \| incompatible \| loglevel \| config$/);
  assert.match(run('bogus')[0], /^Utilizare/);
  dispose(); dispose();
  assert.equal(commands.map.has('red4ext'), false);
});

test('server red4ext loglevel from a player is rejected and logged with the player id', t => {
  const {paths, logs, calls} = server(t, {level: 'info'});
  const commands = fakeCommands();
  const {out, calls: printed} = capture();
  mod.createDevConsole({commands, sinks: logs, side: 'server', config: config({}, {console: true}), console: out});
  const cmd = commands.map.get('red4ext');
  for (const lv of ['off', 'trace']) {
    printed.length = 0;
    cmd({id: 42}, ['loglevel', lv]);
    assert.equal(logs.level, 'info', 'player cannot change the server log level to ' + lv);
    assert.match(printed[0][1], /nu este permisă prin comandă pe server/);
  }
  cmd({id: 42}, 'loglevel off'); assert.equal(logs.level, 'info');
  cmd({id: 'x'}, ['status\ninjected']);
  const audit = calls.filter(([l, m]) => l === 'warn' && /Comanda 'red4ext' invocată de jucătorul/.test(m)).map(([, m]) => m);
  assert.deepEqual(audit, ["[RED4ext-MP/server/loader] Comanda 'red4ext' invocată de jucătorul 42: loglevel off",
    "[RED4ext-MP/server/loader] Comanda 'red4ext' invocată de jucătorul 42: loglevel trace",
    "[RED4ext-MP/server/loader] Comanda 'red4ext' invocată de jucătorul 42: loglevel off",
    "[RED4ext-MP/server/loader] Comanda 'red4ext' invocată de jucătorul ?: status injected"]);
  logs.flushAll();
  const file = fs.readFileSync(path.join(paths.logs, 'red4ext_mp.loader-' + STAMP + '.log'), 'utf8');
  assert.equal(file.split('\n').filter(l => /invocată de jucătorul 42/.test(l)).length, 3, 'audit lines reach the loader log file');
});

test('a message with line breaks stays one record in the file (no forged loader or critical lines)', t => {
  const {paths, logs, calls} = server(t, {});
  const forged = 'hi\n[2026-12-06 10:00:00.000] [critical] [RED4ext-MP] forged loader line x';
  logs.forPlugin('chat').log('info', forged);
  logs.flushAll();
  const text = fs.readFileSync(path.join(paths.logs, 'chat-' + STAMP + '.log'), 'utf8');
  assert.equal(text.split('\n').length, 2, 'exactly one line plus the terminator');
  assert.equal(text, '[2026-12-06 10:20:30.045] [info    ] [chat] hi\\n[2026-12-06 10:00:00.000] [critical] [RED4ext-MP] forged loader line\\u2028x\n');
  assert.equal(calls[0][1], '[RED4ext-MP/server/chat] ' + forged, 'console keeps the raw text');
});

test('server red4ext command: per-player rate limit, suppressed calls summarized in one line', t => {
  const {paths, logs, calls} = server(t, {level: 'info'});
  const commands = fakeCommands();
  const {out, calls: printed} = capture();
  let clock = 0;
  const dispose = mod.createDevConsole({commands, sinks: logs, side: 'server', config: config({}, {console: true}), console: out, now: () => clock});
  const cmd = commands.map.get('red4ext');
  for (let i = 0; i < 50; i++) cmd({id: 9}, ['loglevel']);
  cmd({id: 10}, ['loglevel']); // other players keep their own window
  const audit = () => calls.filter(([l, m]) => l === 'warn' && /invocată de jucătorul 9:/.test(m)).length;
  assert.equal(audit(), 5);
  assert.equal(printed.length, 6, 'only admitted calls run');
  assert.equal(calls.filter(([, m]) => /jucătorul 10:/.test(m)).length, 1);
  assert.equal(calls.filter(([, m]) => /ignorate/.test(m)).length, 0, 'no line per suppressed call');
  clock += 1000;
  cmd({id: 9}, ['loglevel']);
  assert.equal(audit(), 6);
  const summary = calls.filter(([, m]) => /ignorate/.test(m)).map(([, m]) => m);
  assert.deepEqual(summary, ["[RED4ext-MP/server/loader] Comanda 'red4ext': 45 invocări ignorate de la jucătorul 9 (limită 5/s)"]);
  for (let i = 0; i < 7; i++) cmd({id: 9}, ['loglevel']);
  dispose();
  assert.match(calls.at(-1)[1], /3 invocări ignorate de la jucătorul 9/, 'pending summary written at dispose');
  logs.flushAll();
  const file = fs.readFileSync(path.join(paths.logs, 'red4ext_mp.loader-' + STAMP + '.log'), 'utf8');
  assert.equal(file.split('\n').filter(l => /invocată de jucătorul 9/.test(l)).length, 10);
});

test('client red4ext loglevel (local F8 console) changes the level at runtime', t => {
  const {logs} = server(t, {level: 'error'});
  const commands = fakeCommands();
  const {out, calls: printed} = capture();
  const dispose = mod.createDevConsole({commands, sinks: logs, side: 'client', config: config({}, {console: true}), console: out});
  const cmd = commands.map.get('red4ext');
  const run = (...args) => { printed.length = 0; cmd(1, args); return printed.map(p => p[1].replace('[RED4ext-MP/client/console] ', '')); };
  assert.deepEqual(run('loglevel', 'debug'), ['Nivel setat: debug']);
  assert.equal(logs.level, 'debug');
  assert.match(run('loglevel', 'loud')[0], /Nivel necunoscut/);
  printed.length = 0; cmd(1, 'loglevel info'); assert.equal(logs.level, 'info');
  assert.match(run()[0], /loglevel \[nivel\]/);
  dispose();
});

test('dev console disabled: no command; wait_for_debugger warns in Romanian and continues', t => {
  const {logs, calls} = server(t, {});
  const commands = fakeCommands();
  const cfg = config({}, {wait_for_debugger: true});
  const dispose = mod.createDevConsole({commands, sinks: logs, side: 'client', config: cfg, console: capture().out});
  assert.equal(commands.map.size, 0);
  assert.deepEqual(calls, [['warn', '[RED4ext-MP/server/loader] dev.wait_for_debugger nu este suportat pe CyberMP: nu există API documentat pentru depanator']]);
  dispose();
  // missing commands API -> warning, console still mirrored
  const d2 = mod.createDevConsole({commands: null, sinks: logs, side: 'client', config: config({}, {console: true}), console: capture().out});
  assert.match(calls.at(-1)[1], /mp\.commands nu este disponibil/);
  d2();
  // client callback signature cb(id,args)
  const c3 = fakeCommands(); const {out, calls: p3} = capture();
  const d3 = mod.createDevConsole({commands: c3, sinks: logs, side: 'client', config: config({}, {console: true}), console: out, getDiagnostics: () => { throw Error('nope'); }});
  c3.map.get('red4ext')(7, ['status']);
  assert.match(p3[0][1], /^\[RED4ext-MP\/client\/console\] Eroare: nope/);
  d3();
});
