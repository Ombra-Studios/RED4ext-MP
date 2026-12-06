const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const mod = vm.runInNewContext(src('loader-config.js') + '\n({createLoaderConfig, createLoaderPaths})', {});
const cfg = mod.createLoaderConfig();
const plain = v => JSON.parse(JSON.stringify(v));
const parse = t => plain(cfg.parseToml(t));

test('TOML subset: tables, dotted headers, keys, strings, integers, booleans, comments', () => {
  const text = [
    '# leading comment', 'version = 0 # trailing', '',
    '[logging]', 'level = "debug"', "flush_on = 'warn'", 'max_files = +1_000', 'neg = -42', '',
    '[a.b]', '"quoted key" = "x\\ty\\n\\"q\\"\\\\\\u0103\\U0001F600"', "'lit key' = 'C:\\no\\escape'", 'flag = false',
    'dotted.inner = true', '[ spaced . header ]', 'k = 1'
  ].join('\r\n');
  assert.deepEqual(parse(text), {
    version: 0,
    logging: {level: 'debug', flush_on: 'warn', max_files: 1000, neg: -42},
    a: {b: {'quoted key': 'x\ty\n"q"\\ă😀', 'lit key': 'C:\\no\\escape', flag: false, dotted: {inner: true}}},
    spaced: {header: {k: 1}}
  });
});

test('TOML subset: valid table definitions from the TOML 1.0 spec still parse', () => {
  // Spec "Table": sub-table header under a dotted-key table; super-table header after its sub-table.
  assert.deepEqual(parse('[fruit]\napple.color = "red"\napple.taste.sweet = true\n[fruit.apple.texture]\nsmooth = true'),
    {fruit: {apple: {color: 'red', taste: {sweet: true}, texture: {smooth: true}}}});
  assert.deepEqual(parse('[x.y.z.w]\na = 1\n[x]\nb = 2'), {x: {y: {z: {w: {a: 1}}}, b: 2}});
  assert.deepEqual(parse('a.b.c = 1\na.b.d = 2\n[t]\nu.v = 3\nu.w = 4'), {a: {b: {c: 1, d: 2}}, t: {u: {v: 3, w: 4}}});
});

test('TOML subset: single and multi-line arrays with comments and trailing comma', () => {
  assert.deepEqual(parse('a = []\nb = ["x", \'y\']\nc = [\n  1, # one\n  2,\n\n  3,\n]\n'), {a: [], b: ['x', 'y'], c: [1, 2, 3]});
});

test('TOML subset: errors carry the line number', () => {
  const cases = [
    ['version = 0\n[t]\nx = {a = 1}', 3, /inline tables/],
    ['x = 1\nx = 2', 2, /duplicate key/],
    ['[t]\n[t]', 2, /defined twice/],
    ['a = "open', 1, /unterminated string/],
    ['\n\na = [1,\n2', 4, /unterminated array|expected/],
    ['a = [[1]]', 1, /nested arrays/],
    ['a = 1.5', 1, /floats/],
    ['a = 0x10', 1, /hexadecimal/],
    ['a = 01', 1, /invalid integer/],
    ['a = 1__0', 1, /invalid integer/],
    ['a = 1_', 1, /invalid integer/],
    ['a = 1979-05-27', 1, /floats and dates/],
    ['a = "\\q"', 1, /invalid escape/],
    ['a = "\\uD800"', 1, /unicode scalar/],
    ['a = """x"""', 1, /multi-line strings/],
    ['[[arr]]', 1, /arrays of tables/],
    ['a = 1 b = 2', 1, /end of line/],
    ['a =', 1, /missing value/],
    ['= 1', 1, /expected a key/],
    ['a = 9007199254740993', 1, /out of range/],
    ['x = 1\na = 1\na.b = 2', 3, /not a table/],
    ['a = yes', 1, /invalid value/],
    ['a = "x\u0001"', 1, /control character/],
    // TOML 1.0: a table may be defined only once, whether by [header] or by dotted keys.
    ['[a]\nb.c = 1\n[a.b]\nd = 2', 3, /already defined by dotted keys/],
    ['a.b = 1\n[a]\nc = 2', 2, /already defined by dotted keys/],
    ['[a.b]\nx = 1\n[a]\nb.y = 2', 4, /extends a table defined by a header/],
    ['[a.b.c]\nz = 9\n[a]\nb.c.t = 1', 4, /extends a table defined by a header/],
    ['[a.b.c]\n[a]\nb.d = 1', 3, /extends a table defined by a header/],
    ['[a]\n[a]', 2, /defined twice/],
  ];
  for (const [text, line, re] of cases) {
    assert.throws(() => cfg.parseToml(text), e => e.message.startsWith('config.toml:' + line + ': ') && re.test(e.message), text);
  }
});

test('TOML subset: input and key limits', () => {
  assert.throws(() => cfg.parseToml('#'.repeat(65537)), /config\.toml:0: .*65536/);
  assert.doesNotThrow(() => cfg.parseToml('#'.repeat(65536)));
  // multibyte characters count as UTF-8 bytes (ă = 2 bytes)
  assert.throws(() => cfg.parseToml('#' + 'ă'.repeat(32768)), /65536/);
  const keys = n => Array.from({length: n}, (_, i) => 'k' + i + ' = ' + i).join('\n');
  assert.doesNotThrow(() => cfg.parseToml(keys(512)));
  assert.throws(() => cfg.parseToml(keys(513)), /config\.toml:513: too many keys/);
  assert.throws(() => cfg.parseToml(42), /must be a string/);
  // prototype keys stay data
  const o = cfg.parseToml('__proto__ = 1\n[constructor]\nx = 1');
  assert.equal(o.__proto__, 1); assert.equal(Object.getPrototypeOf(o), null);
});

// Known-answer vector: defaults from RED4ext src/dll/Config.hpp (level=info, flushOn=info, maxFiles=5,
// maxFileSize=10, isEnabled=true, hasConsole=false, waitForDebugger=false), key order from Config::Save.
const DEFAULTS = {version: 0, logging: {level: 'info', flush_on: 'info', max_files: 5, max_file_size: 10},
  plugins: {enabled: true, ignored: []}, dev: {console: false, wait_for_debugger: false}};

test('missing file: defaults returned, default file written and parses back identically', () => {
  let written = null; const warnings = [];
  const c = cfg.load({read: () => undefined, write: t => { written = t; }, warn: w => warnings.push(w)});
  assert.deepEqual(plain(c), DEFAULTS);
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.logging) && Object.isFrozen(c.plugins.ignored));
  assert.equal(warnings.length, 0);
  assert.match(written, /^# .*\nversion = 0\n\n\[logging\]\nlevel = "info"\nflush_on = "info"\nmax_files = 5\nmax_file_size = 10\n\n\[plugins\]\nenabled = true\nignored = \[\]\n\n\[dev\]\nconsole = false\nwait_for_debugger = false\n$/);
  assert.deepEqual(plain(cfg.parseToml(written)), DEFAULTS);
  assert.deepEqual(plain(cfg.load({read: () => written})), DEFAULTS);
  // write failure is a warning, not fatal (upstream: warning message box on save failure)
  const w2 = [];
  assert.deepEqual(plain(cfg.load({read: () => undefined, write: () => { throw Error('EACCES'); }, warn: w => w2.push(w)})), DEFAULTS);
  assert.match(w2[0], /EACCES/);
});

test('serialize round-trips non-default values including ignored ids', () => {
  const custom = cfg.load({read: () => 'version = 0\n[logging]\nlevel = "warn"\nflush_on = "err"\nmax_files = 2\nmax_file_size = 3\n[plugins]\nenabled = false\nignored = ["a", "b-c"]\n[dev]\nconsole = true\nwait_for_debugger = true\n'});
  assert.deepEqual(plain(custom), {version: 0, logging: {level: 'warning', flush_on: 'error', max_files: 2, max_file_size: 3}, plugins: {enabled: false, ignored: ['a', 'b-c']}, dev: {console: true, wait_for_debugger: true}});
  assert.deepEqual(plain(cfg.load({read: () => cfg.serialize(custom)})), plain(custom));
});

test('level names follow spdlog::level::from_str; invalid -> warning and default', () => {
  for (const [given, expected] of [['trace', 'trace'], ['debug', 'debug'], ['info', 'info'], ['warn', 'warning'], ['warning', 'warning'], ['err', 'error'], ['error', 'error'], ['critical', 'critical'], ['off', 'off']]) {
    assert.equal(cfg.load({read: () => 'version = 0\n[logging]\nlevel = "' + given + '"'}).logging.level, expected, given);
  }
  for (const bad of ['"verbose"', '"OFF"', '3', 'true']) {
    const w = [];
    assert.equal(cfg.load({read: () => 'version = 0\n[logging]\nlevel = ' + bad, warn: m => w.push(m)}).logging.level, 'info');
    assert.equal(w.length, 1); assert.match(w[0], /logging\.level/);
  }
  // empty string keeps default silently (upstream checks levelName.empty())
  const w = []; assert.equal(cfg.load({read: () => 'version = 0\n[logging]\nlevel = ""', warn: m => w.push(m)}).logging.level, 'info'); assert.equal(w.length, 0);
  // flush_on = off is rejected (upstream: "Do not allow flushing to be off")
  const w2 = []; assert.equal(cfg.load({read: () => 'version = 0\n[logging]\nflush_on = "off"', warn: m => w2.push(m)}).logging.flush_on, 'info'); assert.match(w2[0], /flush_on/);
});

test('bad keys fall back individually; unknown keys and tables are warned', () => {
  const w = [];
  const c = cfg.load({warn: m => w.push(m), read: () => 'version = 0\nextra = 1\n[logging]\nlevel = "debug"\nmax_files = 0\nmax_file_size = -3\ncolor = true\n[plugins]\nenabled = "yes"\nignored = ["ok", "Bad ID", 5, "ok"]\n[dev]\nconsole = 1\n[other]\nx = 1\n'});
  assert.deepEqual(plain(c), {version: 0, logging: {level: 'debug', flush_on: 'info', max_files: 5, max_file_size: 10}, plugins: {enabled: true, ignored: ['ok']}, dev: {console: false, wait_for_debugger: false}});
  for (const re of [/'extra'/, /'logging\.color'/, /'other'/, /max_files/, /max_file_size/, /plugins\.enabled/, /"Bad ID"/, /5 \(ignorat\)/, /dev\.console/]) assert.ok(w.some(m => re.test(m)), String(re));
  const w3 = []; cfg.load({read: () => 'version = 0\nlogging = 3', warn: m => w3.push(m)}); assert.match(w3[0], /tabel/);
});

test('version handling: missing or unsupported version -> warning and defaults', () => {
  for (const text of ['[logging]\nlevel = "trace"', 'version = 1\n[logging]\nlevel = "trace"', 'version = -1', 'version = "0"']) {
    const w = []; const c = cfg.load({read: () => text, warn: m => w.push(m)});
    assert.deepEqual(plain(c), DEFAULTS, text); assert.equal(w.length, 1); assert.match(w[0], /version|versiunea/);
  }
});

test('parse error and read error fall back to defaults with warning and no write', () => {
  let wrote = false; const w = [];
  assert.deepEqual(plain(cfg.load({read: () => 'version = 0\n[logging\n', write: () => { wrote = true; }, warn: m => w.push(m)})), DEFAULTS);
  assert.match(w[0], /^config\.toml:2: /); assert.equal(wrote, false);
  const w2 = [];
  assert.deepEqual(plain(cfg.load({read: () => { throw Error('EIO'); }, write: () => { wrote = true; }, warn: m => w2.push(m)})), DEFAULTS);
  assert.match(w2[0], /EIO/); assert.equal(wrote, false);
  assert.throws(() => cfg.load({}), /reader required/);
});

test('describe mirrors App.cpp effective-config lines', () => {
  assert.deepEqual([...cfg.describe(cfg.defaults())], ['Using the following configuration:', '  version: 0', '  dev.console: false',
    '  logging.level: info', '  logging.flush_on: info', '  logging.max_files: 5', '  logging.max_file_size: 10 MB',
    '  plugins.enabled: true', '  plugins.ignored: []']);
  const c = cfg.load({read: () => 'version = 0\n[plugins]\nignored = ["a", "b"]'});
  assert.equal(cfg.describe(c).at(-1), '  plugins.ignored: [ a, b ]');
});

test('paths: server uses injected node path, client uses resource-relative names', () => {
  const p = mod.createLoaderPaths({side: 'server', path, root: path.join('data', 'red4ext_mp')});
  const root = path.resolve('data', 'red4ext_mp');
  assert.equal(p.root, root); assert.equal(p.logs, path.join(root, 'logs')); assert.equal(p.crash, path.join(root, 'crash'));
  assert.equal(p.config, path.join(root, 'config.toml'));
  assert.equal(p.pluginLog('probe', '2026-12-06-10-20-30'), path.join(root, 'logs', 'probe-2026-12-06-10-20-30.log'));
  // Loader stem contains '.', so it can never equal a plugin id (a plugin may be named red4ext_mp).
  assert.equal(p.loaderLog('2026-12-06-10-20-30'), path.join(root, 'logs', 'red4ext_mp.loader-2026-12-06-10-20-30.log'));
  assert.equal(p.pluginLog('red4ext_mp', '2026-12-06-10-20-30'), path.join(root, 'logs', 'red4ext_mp-2026-12-06-10-20-30.log'));
  assert.throws(() => p.pluginLog('red4ext_mp.loader', '2026-12-06-10-20-30'), /Invalid log id/);
  assert.ok(Object.isFrozen(p));
  for (const bad of ['../x', 'A', 'a/b', '', 'con.log']) assert.throws(() => p.pluginLog(bad, '2026-12-06-10-20-30'), /Invalid log id/);
  assert.throws(() => p.pluginLog('probe', '../../x'), /timestamp/);
  assert.throws(() => mod.createLoaderPaths({side: 'server'}), /path module/);
  assert.throws(() => mod.createLoaderPaths({side: 'other'}), /side/);
  const c = mod.createLoaderPaths({side: 'client', resourceName: 'red4ext_mp'});
  assert.equal(c.config, 'config.toml'); assert.equal(c.logs, null); assert.equal(c.crash, null); assert.equal(c.root, 'red4ext_mp');
  assert.equal(c.pluginLog('probe', '2026-12-06-10-20-30'), 'probe-2026-12-06-10-20-30.log');
  assert.throws(() => mod.createLoaderPaths({side: 'client', resourceName: '../x'}), /resource name/);
});

test('example config file parses to defaults', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'examples', 'red4ext_mp.config.toml'), 'utf8');
  const w = []; assert.deepEqual(plain(cfg.load({read: () => text, warn: m => w.push(m)})), DEFAULTS); assert.equal(w.length, 0);
});
