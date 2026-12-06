const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const tool = path.join(__dirname, '..', 'tools', 'script-report.cjs');
const {analyzeScripts, formatReport, scanSource, stripCode} = require(tool);

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-script-report-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive:true});
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const find = (result, code) => result.findings.filter(f => f.code === code);
const refs = f => f.refs.map(r => r.file + ':' + r.line);

test('stripCode blanks comments (nested) and string contents but keeps lines', () => {
  const src = 'a // @replaceMethod(X)\n/* outer /* inner */ still */ b\n"@addField(Y) let q:" c';
  const out = stripCode(src);
  assert.equal(out.split('\n').length, 3);
  assert.equal(out.length, src.length);
  assert.ok(!out.includes('@'));
  assert.match(out, /^a\s+\n\s+b\n"\s+" c$/);
});

test('scanSource extracts declarations with 1-based line numbers', () => {
  const s = scanSource([
    'module Ombra.Hud',                            // 1
    'public class Widget extends inkWidget {',     // 2
    '  func Inner() {}',                           // 3
    '}',                                           // 4
    'struct Point { let x: Float; }',              // 5
    'enum Mode { A = 0 }',                         // 6
    '@replaceMethod(PlayerPuppet)',                // 7
    'protected cb func OnDeath(evt: ref<Event>) -> Bool {', // 8
    '}',                                           // 9
    '@addField(PlayerPuppet) let ombra: Int32;',   // 10
    'public static native func OmbraNative() -> Void;' // 11
  ].join('\n'));
  assert.equal(s.module, 'Ombra.Hud');
  assert.deepEqual(s.types.map(t => [t.kind, t.name, t.base, t.line]), [
    ['class', 'Widget', 'inkWidget', 2], ['struct', 'Point', null, 5], ['enum', 'Mode', null, 6]]);
  assert.deepEqual(s.annotated.map(a => [a.kind, a.target, a.member, a.line]), [
    ['replaceMethod', 'PlayerPuppet', 'OnDeath', 7], ['addField', 'PlayerPuppet', 'ombra', 10]]);
  assert.deepEqual(s.natives, [{name:'OmbraNative', line:11}]);
});

test('every finding kind is produced with correct file:line and exit code 1', t => {
  const root = fixture(t, {
    'assets.json': JSON.stringify(['assets/alpha/alpha.redscripts', 'assets/beta/declared-only.redscripts']),
    'assets/alpha/alpha.redscripts': 'blob',
    'plugins/alpha/scripts.json': JSON.stringify({neverRef:['gameObject'], compiled:['assets/alpha/alpha.redscripts']}),
    'plugins/alpha/scripts/hud.reds': [
      'module Ombra',                         // 1
      '// @replaceMethod(Ignored) func Nope() {}', // 2 comment must be ignored
      '@replaceMethod(PlayerPuppet)',         // 3
      'func OnDeath() -> Bool { return true; }', // 4
      '@wrapMethod(Hud)',                     // 5
      'func Paint() { wrappedMethod(); }',    // 6
      '@addField(PlayerPuppet)',              // 7
      'let ombraLevel: Int32;',               // 8
      'class Shared {}',                      // 9
      'let s = "@replaceMethod(Fake) func X(";' // 10 string must be ignored
    ].join('\n'),
    'plugins/beta/scripts.json': JSON.stringify({mixedRef:['gameObject'], compiled:['assets/beta/declared-only.redscripts', 'assets/beta/undeclared.redscripts']}),
    'plugins/beta/scripts/sub/game.reds': [
      'module Ombra',                         // 1
      '',                                     // 2
      '@replaceMethod(PlayerPuppet) func OnDeath() -> Bool { return false; }', // 3
      '@replaceMethod(Hud)',                  // 4
      'func Paint() {}',                      // 5
      '@addField(PlayerPuppet) let ombraLevel: Int32;', // 6
      'class Shared {}',                      // 7
      'native func BetaNative() -> Void;'     // 8
    ].join('\n'),
    'plugins/gamma/scripts/only.reds': 'module Other\nclass Shared {}\n'
  });
  const result = analyzeScripts({fs, path, root});
  assert.equal(result.files, 3);
  assert.deepEqual(result.plugins, ['alpha', 'beta', 'gamma']);
  assert.deepEqual(refs(find(result, 'REPLACE_REPLACE')[0]), ['plugins/alpha/scripts/hud.reds:3', 'plugins/beta/scripts/sub/game.reds:3']);
  assert.deepEqual(refs(find(result, 'REPLACE_WRAP')[0]), ['plugins/beta/scripts/sub/game.reds:4', 'plugins/alpha/scripts/hud.reds:5']);
  assert.deepEqual(refs(find(result, 'DUPLICATE_MEMBER')[0]), ['plugins/alpha/scripts/hud.reds:7', 'plugins/beta/scripts/sub/game.reds:6']);
  const dupType = find(result, 'DUPLICATE_TYPE');
  assert.equal(dupType.length, 1, 'gamma declares Shared in another module');
  assert.deepEqual(refs(dupType[0]), ['plugins/alpha/scripts/hud.reds:9', 'plugins/beta/scripts/sub/game.reds:7']);
  assert.deepEqual(find(result, 'COMPILED_UNDECLARED').map(f => f.message.includes('assets/beta/undeclared.redscripts')), [true]);
  assert.deepEqual(find(result, 'COMPILED_MISSING').map(f => refs(f)), [['plugins/beta/scripts.json:1']]);
  assert.deepEqual(find(result, 'SOURCES_NOT_COMPILED').map(f => f.plugins), [['gamma']]);
  assert.deepEqual(find(result, 'REF_KIND_CONFLICT')[0].plugins, ['alpha', 'beta']);
  assert.deepEqual(refs(find(result, 'NATIVE_FUNC')[0]), ['plugins/beta/scripts/sub/game.reds:8']);
  assert.equal(result.findings.some(f => /Ignored|Fake/.test(f.message)), false, 'comments and strings ignored');
  assert.deepEqual(result.incompatiblePlugins, ['alpha', 'beta']);
  assert.equal(result.exitCode, 1);
  const text = formatReport(result);
  assert.match(text, /Următoarele pluginuri sunt incompatibile/);
  assert.match(text, /- alpha\n- beta/);
  assert.match(text, /plugins\/alpha\/scripts\/hud\.reds:3 \(alpha\)/);
  assert.deepEqual(JSON.parse(JSON.stringify(result)).findings.length, result.findings.length);
});

test('clean tree exits 0; warnings alone do not fail; same plugin is not in conflict with itself', t => {
  const root = fixture(t, {
    'assets.json': JSON.stringify(['assets/a.redscripts']),
    'assets/a.redscripts': 'x',
    'plugins/solo/scripts.json': JSON.stringify({compiled:['./assets/a.redscripts']}),
    'plugins/solo/scripts/a.reds': '@replaceMethod(A)\nfunc M() {}\n',
    'plugins/solo/scripts/b.reds': '@replaceMethod(A)\nfunc M() {}\n',
    'plugins/warn/scripts/c.reds': 'class Lonely {}\n'
  });
  const result = analyzeScripts({fs, path, root});
  assert.deepEqual(result.findings.map(f => f.code), ['SOURCES_NOT_COMPILED']);
  assert.equal(result.exitCode, 0);
  assert.equal(result.ok, true);
  const empty = fixture(t, {'assets.json': '[]'});
  const none = analyzeScripts({fs, path, root:empty});
  assert.equal(none.files, 0);
  assert.match(formatReport(none), /Nicio problemă/);
});

test('invalid metadata, oversized files and explicit plugin lists', t => {
  const root = fixture(t, {
    'assets.json': '{"not":"a list"}',
    'plugins/bad/scripts.json': '{"neverRef": "gameObject"}',
    'plugins/bad/scripts/big.reds': 'x'.repeat(1024 * 1024 + 1),
    'plugins/skip/scripts/a.reds': 'class A {}'
  });
  const result = analyzeScripts({fs, path, root, plugins:['bad', '../evil']});
  assert.deepEqual(result.plugins, ['bad']);
  assert.deepEqual(result.findings.map(f => f.code).sort(), ['ASSETS_INVALID', 'FILE_TOO_LARGE', 'META_INVALID']);
  assert.equal(result.exitCode, 1);
  assert.throws(() => analyzeScripts({fs, path}), /requires/);
});

test('a linked plugins/<id>/scripts folder is not followed', t => {
  const outside = fixture(t, {'elsewhere/a.reds': 'class Outside {}\n'});
  const root = fixture(t, {'assets.json': '[]', 'plugins/linked/scripts.json': '{}'});
  try {
    // A junction needs no privilege on Windows; on other systems this is a plain directory symlink.
    fs.symlinkSync(path.join(outside, 'elsewhere'), path.join(root, 'plugins', 'linked', 'scripts'), 'junction');
  } catch (error) {
    t.skip('cannot create a directory link here: ' + error.code);
    return;
  }
  const result = analyzeScripts({fs, path, root});
  assert.deepEqual(result.plugins, ['linked']);
  assert.equal(result.files, 0);
});

test('CLI prints Romanian text or JSON and sets the exit code', t => {
  const root = fixture(t, {
    'assets.json': '[]',
    'plugins/a/scripts/x.reds': '@addMethod(Hud) func Ombra() {}',
    'plugins/b/scripts/y.reds': '@addMethod(Hud)\nfunc Ombra() {}'
  });
  const text = spawnSync(process.execPath, [tool, '--root', root], {encoding:'utf8'});
  assert.equal(text.status, 1);
  assert.match(text.stdout, /\[CONFLICT\] DUPLICATE_MEMBER: Membru adăugat de mai multe pluginuri: Hud\.Ombra/);
  assert.match(text.stdout, /plugins\/b\/scripts\/y\.reds:1 \(b\)/);
  const json = spawnSync(process.execPath, [tool, '--root', root, '--json'], {encoding:'utf8'});
  assert.equal(json.status, 1);
  assert.deepEqual(JSON.parse(json.stdout).incompatiblePlugins, ['a', 'b']);
  const clean = fixture(t, {'assets.json': '[]'});
  assert.match(execFileSync(process.execPath, [tool, '--root', clean], {encoding:'utf8'}), /Nicio problemă/);
});
