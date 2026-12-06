const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const core = vm.runInNewContext(require('../tools/build.cjs').runtimeSources('client').map(source).join('\n') + '\nRED4extMP', {console});

function startLogger(t, side = 'server') {
  const calls = [];
  const log = Object.fromEntries(['debug', 'info', 'warn', 'error', 'log'].map(level =>
    [level, message => calls.push({level, message})]));
  let logger;
  const plugin = {
    Query: () => ({id:'probe', version:'1.0.0', dependencies:[]}),
    Supports: () => 1,
    Main(handle, reason, sdk) { if (reason === 0) logger = sdk.logger; }
  };
  const mp = {game:{onInit(){}, onTweak(){}, onGameLoaded(){}}};
  const runtime = core.createRuntime({side, mp, log, plugins:[plugin]});
  runtime.start();
  t.after(() => runtime.stop());
  const prefix = '[RED4ext-MP/' + side + '/probe] ';
  function check(format, args, expected) {
    logger.InfoF('probe', format, ...args);
    assert.deepEqual(calls.pop(), {level:'info', message:prefix + expected}, format);
  }
  return {logger, prefix, calls, check};
}

for (const side of ['server', 'client']) {
  test('all 24 Logger methods route and format on ' + side, t => {
    const {logger, prefix, calls} = startLogger(t, side);
    assert.equal(Object.keys(logger).length, 24);
    for (const [name, level] of Object.entries({Trace:'debug', Debug:'debug', Info:'info', Warn:'warn', Error:'error', Critical:'error'})) {
      for (const suffix of ['', 'W', 'F', 'WF']) {
        logger[name + suffix]('probe', 'ș=%04X %%', 42);
        const expected = suffix.includes('F') ? 'ș=002A %' : 'ș=%04X %%';
        assert.deepEqual(calls.pop(), {level, message:prefix + expected});
      }
    }
  });
}

test('integer widths follow Windows LLP64 and retain exact IDs', t => {
  const {check} = startLogger(t);
  check('%hhd %hu %ld %I32u', [255, -1, 0xffffffff, -1], '-1 65535 -1 4294967295');
  check('%llu %I64X %zd', ['18446744073709551615', 0xabcdef0123456789n, -5], '18446744073709551615 ABCDEF0123456789 -5');
  check('%jd %tu %Iu', ['9223372036854775808', -1n, '9007199254740993'], '-9223372036854775808 18446744073709551615 9007199254740993');
});

test('flags, alternate bases, empty zero and precision follow integer rules', t => {
  const {check} = startLogger(t);
  check('%#08x|%+06i|%- 5d', [42, -12, 3], '0x00002a|-00012| 3   ');
  check('%08.4X|%#.3o|%#o|%+u', [15, 5, 8, 3], '    000F|005|010|3');
  check('[%#.0o][%.0x][%#x][%.0d]', [0, 0, 0, 0], '[0][][0][]');
});

test('float conversions round ties to even and switch notation after rounding', t => {
  const {check} = startLogger(t);
  check('%.0f %.0f %.1f %.2f', [2.5, 3.5, 1.25, 1.375], '2 4 1.2 1.38');
  check('%+.2e|%#.0E|%.3g|%.3G', [0.125, 1, 999.5, 0.000099999], '+1.25e-01|1.E+00|1e+03|0.0001');
  check('%#.4g|%#.3g|%g|%.2e', [12, 1000, -0, Number.MIN_VALUE], '12.00|1.00e+03|-0|4.94e-324');
  check('%.1f|%f|%010F|%E', [1e21, -0, Infinity, NaN], '1000000000000000000000.0|-0.000000|       INF|NAN');
});

test('dynamic widths, precisions, characters and strings preserve argument order', t => {
  const {check} = startLogger(t);
  check('[%*.*s] %0*.*f %lc %c %% %S', [-6, 3, 'șapte', 8, 2, 2.5, 0x0219, '★', 'gata'], '[șap   ] 00002.50 ș ★ % gata');
  check('%.*f|[%*s]|%.*u', [-1, 1.5, -4, 'x', 4, 17], '1.500000|[x   ]|0017');
});

test('unknown directives and incomplete argument lists have deterministic output', t => {
  const {check} = startLogger(t);
  check('%p|%n|%a|%2$d|%Lf|%wX|%d', [1.5, 17], '%p|%n|%a|%2$d|1.500000|%wX|17');
  check('%s %*.*f %s', ['ok', 3], 'ok %*.*f %s');
  check('%% %X %', [], '% %X %');
});

test('invalid inputs never emit a partial line and subsequent messages still work', t => {
  const {logger, calls, check} = startLogger(t);
  const errors = [
    ['%llu', [Number.MAX_SAFE_INTEGER + 2], /exact integer/],
    ['%d', [2.5], /exact integer/],
    ['%*d', [1000000, 0], /range/],
    ['%.101f', [1], /range/],
    ['%9999999s', ['x'], /range/],
    ['%.*s', [2.5, 'x'], /precision/],
    ['%.2f', ['1.5'], /floating-point/]
  ];
  for (const [format, args, message] of errors) {
    assert.throws(() => logger.InfoF('probe', format, ...args), message);
  }
  const unexpected = {toString() { throw Error('format consumed before handle check'); }};
  assert.throws(() => logger.InfoF('wrong', unexpected), /Invalid plugin handle/);
  assert.equal(calls.length, 0);
  check('%d', [42], '42');
});
