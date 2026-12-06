const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), os = require('node:os');
const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const model = vm.runInNewContext(src('script-report-model.js') + '\nRED4extMPScriptModel', {});
const {ScriptReport, Scripted} = model;
const F = (fmt, ...args) => ScriptReport.Format(fmt, args);
const {analyzeScripts} = require('../tools/script-report.cjs');

test('Format: integers, flags, width and precision match C printf', () => {
  assert.equal(F('%d|%i|%u', 42, -7, 3000000000), '42|-7|3000000000');
  assert.equal(F('[%5d][%-5d][%05d][%+d][% d]', 42, 42, -42, 5, 5), '[   42][42   ][-0042][+5][ 5]');
  assert.equal(F('%x %X %#x %#X %o %#o', 255, 255, 255, 255, 8, 8), 'ff FF 0xff 0XFF 10 010');
  assert.equal(F('%#x %#o', 0, 0), '0 0');
  assert.equal(F('%.3d|%.0d|%5.3d|%05.3d', 5, 0, 7, 7), '005||  007|  007');
  assert.equal(F('%*d|%-*d|%*d', 5, 42, 4, 1, -3, 9), '   42|1   |9  ');
  assert.equal(F('%hhd %hd %ld %lld', -128, 32767, 2147483647, 9007199254740991), '-128 32767 2147483647 9007199254740991');
  assert.equal(F('%lld %llu %llx %I64d', -9223372036854775808n, 18446744073709551615n, 255n, 1n), '-9223372036854775808 18446744073709551615 ff 1');
  assert.equal(F('%d', true), '1');
});

test('Format: strings and characters count UTF-8 bytes like vsnprintf', () => {
  assert.equal(F('%s|%5s|%-5s|%.2s', 'abc', 'ab', 'ab', 'abc'), 'abc|   ab|ab   |ab');
  assert.equal(F('%4s', 'é'), '  é'); // é is two bytes
  assert.equal(F('%.1s', 'é'), ''); // half a code point cannot be kept
  assert.equal(F('%c%c', 65, 'z'), 'Az');
  assert.equal(F('100%%'), '100%');
  assert.equal(F('%.*s', 3, 'abcdef'), 'abc');
  assert.equal(F('%.*s', -1, 'abc'), 'abc'); // negative precision: as if omitted
});

test('Format: floating point, exponent and %g', () => {
  assert.equal(F('%f', 3.14159), '3.141590');
  assert.equal(F('%.2f|%.0f|%#.0f', 1.005, 7.4, 3), '1.00|7|3.');
  assert.equal(F('%.0f %.0f %.0f %.0f', 0.5, 1.5, 2.5, 3.5), '0 2 2 4'); // exact ties: half to even
  assert.equal(F('%.1f %.1f %.2f', 0.25, 0.35, 0.125), '0.2 0.3 0.12');
  assert.equal(F('%5.1f|%08.3f|%+.1f|%-8.2f|', -2.25, -3.14159, 1, 1.5), ' -2.2|-003.142|+1.0|1.50    |');
  assert.equal(F('%f', 1e21), '1000000000000000000000.000000');
  assert.equal(F('%.0f', 1.7976931348623157e308).length, 309);
  assert.equal(F('%e|%E|%.2e|%.0e|%.0e', 12345.678, 0, 1.5e-7, 2.5, 3.5), '1.234568e+04|0.000000E+00|1.50e-07|2e+00|4e+00');
  assert.equal(F('%e', 1e100), '1.000000e+100');
  // Tie checks use the exact digits, not a 100-digit rendering that is itself rounded: 5e-100 is exactly
  // 5.0000000000000000999...e-100 (above the tie), so C rounds the 99th decimal up.
  assert.equal(F('%.99f', 5e-100), '0.' + '0'.repeat(98) + '1');
  // 4.258815627046075e-30: significant digits 100..103 are 5,0,0,0 then 4482..., above the tie at %.98e.
  assert.equal(F('%.98e', 4.258815627046075e-30), (4.258815627046075e-30).toExponential(98));
  assert.match(F('%.98e', 4.258815627046075e-30), /7041e-30$/);
  assert.equal(F('%.1f|%.2e', 2 ** -54 + 0.25, 0.125), '0.3|1.25e-01');
  // Without BigInt the 100-digit rendering is trusted only when it is exact (at most 100 fractional bits).
  const noBig = vm.runInNewContext(src('script-report-model.js') + '\nRED4extMPScriptModel', {BigInt: undefined}).ScriptReport;
  assert.equal(noBig.Format('%.99f|%.0f %.0f|%.0e', [5e-100, 2.5, 3.5, 2.5]), '0.' + '0'.repeat(98) + '1|2 4|2e+00');
  assert.equal(F('%g|%g|%g|%g|%g|%g', 0.0001, 0.00001, 123456, 1234567, 100, 0), '0.0001|1e-05|123456|1.23457e+06|100|0');
  assert.equal(F('%.3g|%#g|%G|%.0g|%g', 3.14159, 1, 1e-10, 0.5, 9.9999995), '3.14|1.00000|1E-10|0.5|10');
  assert.equal(F('%f|%F|%f|%5.1f|%e', NaN, -Infinity, Infinity, -Infinity, -0), 'nan|-INF|inf| -inf|-0.000000e+00');
  assert.equal(F('%.*f', 2, 3.14159), '3.14');
});

test('Format: NUL bytes end the C string and output is capped at 4095 bytes', () => {
  assert.equal(F('a%cb', 0), 'a');
  assert.equal(F('%s!', 'x\0y'), 'x!');
  assert.equal(ScriptReport.Format('ab\0%d', []), 'ab');
  assert.equal(F('%s', 'a'.repeat(5000)).length, 4095);
  assert.equal(F('%s', 'é'.repeat(3000)).length, 2047); // 4094 bytes; a 2048th é would need 4096
  assert.equal(F('%5000d', 1).length, 4095);
  assert.equal(ScriptReport.FORMAT_BUFFER, 4096);
});

test('Format fails closed on bad specifiers and arguments', () => {
  assert.throws(() => F('%d'), /Missing format argument/);
  assert.throws(() => F('%d', 1.5), /integer/);
  assert.throws(() => F('%d', '1'), /integer/);
  assert.throws(() => F('%d', 2 ** 31), /out of range/);
  assert.throws(() => F('%hhd', 128), /out of range/);
  assert.throws(() => F('%u', -1), /out of range/);
  assert.throws(() => F('%lld', 2n ** 63n), /out of range/);
  assert.throws(() => F('%lld', 2 ** 60), /integer/); // unsafe Number
  assert.throws(() => F('%s', 5), /expects a string/);
  assert.throws(() => F('%s', null), /expects a string/);
  assert.throws(() => F('%f', '1'), /expects a number/);
  assert.throws(() => F('%c', 200), /ASCII/);
  assert.throws(() => F('%c', 'ab'), /one character/);
  for (const bad of ['%n', '%p', '%a', '%ls', '%lc', '%Ld', '%hf', '%5%', '%', 'x%-']) assert.throws(() => F(bad, 1), /./, bad);
  assert.throws(() => F('%.101f', 1), /precision/);
  assert.throws(() => F('%*d', 1.5, 1), /width/);
  assert.throws(() => ScriptReport.Format(5, []), /Format string/);
  assert.throws(() => ScriptReport.Format('%d', 1), /array/);
});

test('ScriptReport default constructor stores errors in its own array', () => {
  const r = ScriptReport.Create();
  assert.equal(r.errors, r.unk10);
  assert.equal(r.fillErrors, true);
  assert.equal(r.maxErrors, 0);
  assert.equal(r.HasErrors(), false);
  assert.equal(r.ToString(), '');
  r.AddValidationError('Missing %s in %s', 'Foo', 'Bar');
  r.AddBindingError('Missing native global function %s', 'Baz');
  assert.equal(r.HasErrors(), true);
  assert.deepEqual([...r.unk10], ['Missing Foo in Bar', 'Missing native global function Baz']);
  assert.equal(r.ToString(), 'Missing Foo in Bar\nMissing native global function Baz');
  assert.ok(Object.isSealed(r));
});

test('ScriptReport with an external array keeps maxErrors stored but not enforced', () => {
  const sink = [];
  const r = ScriptReport.Create(sink, 2);
  assert.equal(r.errors, sink);
  for (let i = 0; i < 5; i++) r.AddValidationError('e%d', i);
  assert.equal(sink.length, 5); // upstream never checks maxErrors
  assert.equal(r.maxErrors, 2);
  assert.equal(r.unk10.length, 0);
});

test('ScriptReport honours fillErrors and a null errors pointer', () => {
  const r = ScriptReport.Create();
  r.fillErrors = false;
  r.AddValidationError('dropped');
  assert.equal(r.HasErrors(), false);
  r.fillErrors = true;
  r.errors = null;
  r.AddBindingError('dropped too');
  assert.equal(r.HasErrors(), false);
  assert.equal(r.ToString(), '');
  assert.equal(r.unk10.length, 0);
});

test('ScriptReport rejects invalid state instead of guessing', () => {
  assert.throws(() => ScriptReport.Create(null), /errors array/);
  assert.throws(() => ScriptReport.Create({}), /array or null/);
  assert.throws(() => ScriptReport.Create([], -1), /uint32/);
  assert.throws(() => ScriptReport.Create([], 2 ** 32), /uint32/);
  assert.throws(() => ScriptReport.Create([], 1.5), /uint32/);
  const r = ScriptReport.Create();
  r.errors = 'x';
  assert.throws(() => r.HasErrors(), /array or null/);
  assert.throws(() => r.AddValidationError('x'), /array or null/);
  r.errors = [1];
  assert.throws(() => r.ToString(), /strings/);
  r.errors = [];
  r.fillErrors = 1;
  assert.throws(() => r.AddValidationError('x'), /boolean/);
  r.fillErrors = true;
  assert.throws(() => r.AddValidationError('%d'), /Missing format argument/);
  assert.equal(r.errors.length, 0);
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4mp-srm-'));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive: true}); fs.writeFileSync(path.join(root, rel), text); };
  write('assets.json', '[]');
  write('plugins/a/scripts/a.reds', 'module A\n@replaceMethod(PlayerPuppet)\nfunc OnDeath() -> Bool { return true; }\nnative func Native100Percent() -> Void\n');
  write('plugins/b/scripts/b.reds', 'module B\n@replaceMethod(PlayerPuppet)\nfunc OnDeath() -> Bool { return false; }\n');
  return root;
}

test('FromAnalysis feeds tools/script-report.cjs findings into a ScriptReport', () => {
  const root = fixture();
  try {
    const result = analyzeScripts({fs, path, root});
    assert.equal(result.ok, false);
    const r = ScriptReport.FromAnalysis(result);
    assert.equal(r.HasErrors(), true);
    const text = r.ToString();
    assert.match(text, /^\[CONFLICT\] REPLACE_REPLACE: @replaceMethod pe PlayerPuppet\.OnDeath/);
    assert.match(text, / at plugins\/a\/scripts\/a\.reds:2 \(a\), at plugins\/b\/scripts\/b\.reds:2 \(b\)/);
    assert.doesNotMatch(text, /NATIVE_FUNC|SOURCES_NOT_COMPILED/);
    const blocking = result.findings.filter(f => f.severity !== 'WARN').length;
    assert.equal(r.errors.length, blocking);

    const sink = [];
    const all = ScriptReport.FromAnalysis(result, {errors: sink, maxErrors: 1, warnings: true});
    assert.equal(all.errors, sink);
    assert.equal(sink.length, result.findings.length); // maxErrors not enforced
    assert.ok(sink.some(e => /^\[WARN\] NATIVE_FUNC: native func Native100Percent/.test(e)));
    assert.ok(sink.some(e => e.includes('100Percent'))); // messages are arguments, never format strings
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('FromAnalysis validates the result shape and options', () => {
  const ok = {format: 1, findings: []};
  assert.equal(ScriptReport.FromAnalysis(ok).HasErrors(), false);
  assert.equal(ScriptReport.FromAnalysis({format: 1, findings: [{severity: 'ERROR', code: 'X', message: '50% done', refs: [{plugin: null, file: 'assets.json', line: 1}]}]}).ToString(),
    '[ERROR] X: 50% done at assets.json:1');
  for (const bad of [null, {}, {format: 2, findings: []}, {format: 1, findings: {}},
    {format: 1, findings: [{severity: 'FATAL', code: 'X', message: 'm', refs: []}]},
    {format: 1, findings: [{severity: 'ERROR', code: 1, message: 'm', refs: []}]},
    {format: 1, findings: [{severity: 'ERROR', code: 'X', message: 'm', refs: [{file: 'a', line: '1'}]}]},
    {format: 1, findings: [{severity: 'ERROR', code: 'X', message: 'm', refs: [{file: 'a', line: 1, plugin: 5}]}]}]) {
    assert.throws(() => ScriptReport.FromAnalysis(bad), {name: 'TypeError'});
  }
  assert.throws(() => ScriptReport.FromAnalysis(ok, {max: 1}), /Unknown FromAnalysis option/);
  assert.throws(() => ScriptReport.FromAnalysis(ok, {errors: 'x'}), /array/);
  assert.throws(() => ScriptReport.FromAnalysis(ok, null), /options/);
});

test('CreateScripted is blocked at runtime', () => {
  for (const fn of ['CreateScripted', 'CreateScriptedClass', 'CreateScriptedEnum', 'CreateScriptedBitfield']) {
    assert.throws(() => Scripted[fn]('Foo'), /CreateScripted unavailable.*no runtime script type registration.*authoring stubs/);
  }
  assert.equal(Scripted.available, false);
  assert.equal(model.capabilities.createScripted, false);
  assert.equal(model.capabilities.engineReports, false);
  assert.ok(Object.isFrozen(Scripted) && Object.isFrozen(ScriptReport));
});

test('forPlugin gates every factory on plugin liveness', () => {
  let live = true;
  const view = model.forPlugin(() => { if (!live) throw Error('Plugin inactive or resource stopped'); });
  const r = view.ScriptReport.Create();
  r.AddValidationError('x');
  assert.equal(view.ScriptReport.Format('%d', [1]), '1');
  live = false;
  assert.throws(() => view.ScriptReport.Create(), /inactive/);
  assert.throws(() => view.ScriptReport.Format('x', []), /inactive/);
  assert.throws(() => view.ScriptReport.FromAnalysis({format: 1, findings: []}), /inactive/);
  assert.equal(r.ToString(), 'x'); // existing reports are plain values
  assert.throws(() => view.Scripted.CreateScripted(), /CreateScripted unavailable/);
  assert.throws(() => model.forPlugin(null), /requireActive/);
});
