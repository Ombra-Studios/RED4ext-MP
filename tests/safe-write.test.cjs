// tools/safe-write.cjs and the generator outputs that use it (gen-scripted-types writeStubs, gen-mpclasses-catalog --out,
// archive-index --out): symbolic links and junctions are refused, never followed, on the way from the project root.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {spawnSync} = require('node:child_process');
const {checkedDir, writeFileSafe} = require('../tools/safe-write.cjs');
const gen = require('../tools/gen-scripted-types.cjs');
const project = path.resolve(__dirname, '..');

const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const write = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, text); return f; };
// Junctions need no privilege on Windows; directory symlinks elsewhere. null when the OS refuses.
const linkDir = (target, at) => { try { fs.symlinkSync(target, at, 'junction'); return true; } catch (_) { return false; } };
const linkFile = (target, at) => { try { fs.symlinkSync(target, at, 'file'); return true; } catch (_) { return false; } };

test('writeFileSafe writes through temp + rename and creates missing folders inside the project', () => {
  const root = tmp('r4mp-sw-');
  try {
    const f = writeFileSafe({fs, path, root, file: path.join(root, 'build', 'a', 'x.json'), data: '{}'});
    assert.equal(fs.readFileSync(f, 'utf8'), '{}');
    writeFileSafe({fs, path, root, file: f, data: '[]'});
    assert.equal(fs.readFileSync(f, 'utf8'), '[]');
    assert.deepEqual(fs.readdirSync(path.dirname(f)), ['x.json'], 'no temp file left');
    fs.mkdirSync(path.join(root, 'build', 'dir.json'));
    assert.throws(() => writeFileSafe({fs, path, root, file: path.join(root, 'build', 'dir.json'), data: ''}), /Not a regular file/);
    write(root, 'plain', 'x');
    assert.throws(() => checkedDir({fs, path, root, dir: path.join(root, 'plain', 'sub')}), /Not a directory/);
    assert.throws(() => writeFileSafe({fs, path, root, file: '', data: ''}), /requires a file path/);
    assert.throws(() => checkedDir({fs, path, root}), /requires/);
    // Outside the project the user chose the folder: written normally.
    const outside = tmp('r4mp-sw-out-');
    writeFileSafe({fs, path, root, file: path.join(outside, 'new', 'y.json'), data: '1'});
    assert.equal(fs.readFileSync(path.join(outside, 'new', 'y.json'), 'utf8'), '1');
    fs.rmSync(outside, {recursive: true, force: true});
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('a linked build/ folder or a linked target file is refused and the outside target is untouched', (t) => {
  const root = tmp('r4mp-sw-link-'), outside = tmp('r4mp-sw-victim-');
  try {
    const victim = write(outside, 'victim.txt', 'keep');
    if (linkDir(outside, path.join(root, 'build'))) {
      assert.throws(() => writeFileSafe({fs, path, root, file: path.join(root, 'build', 'x.json'), data: 'evil'}), /symbolic link or junction/);
      assert.throws(() => checkedDir({fs, path, root, dir: path.join(root, 'build', 'scripted-types')}), /symbolic link or junction/);
      assert.deepEqual(fs.readdirSync(outside), ['victim.txt']);
      fs.rmSync(path.join(root, 'build'));
    } else t.diagnostic('junction creation not permitted; linked folder case skipped');
    fs.mkdirSync(path.join(root, 'build'));
    if (linkFile(victim, path.join(root, 'build', 'x.json'))) {
      assert.throws(() => writeFileSafe({fs, path, root, file: path.join(root, 'build', 'x.json'), data: 'evil'}), /symbolic link or junction/);
      assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
    } else t.diagnostic('file symlink creation not permitted; linked file case skipped');
  } finally { fs.rmSync(root, {recursive: true, force: true}); fs.rmSync(outside, {recursive: true, force: true}); }
});

test('gen-scripted-types writeStubs refuses a linked build/ and a linked stub file', (t) => {
  const root = tmp('r4mp-sw-gst-'), outside = tmp('r4mp-sw-gst-out-');
  try {
    write(root, 'plugins/demo/types.json', JSON.stringify({types: [{kind: 'class', name: 'DemoThing'}]}));
    const victim = write(outside, 'victim.txt', 'keep');
    if (linkDir(outside, path.join(root, 'build'))) {
      const res = gen.generateStubs({fs, path, root});
      assert.equal(res.stubs.length, 1);
      assert.throws(() => gen.writeStubs({fs, path, result: res}), /symbolic link or junction/);
      assert.deepEqual(fs.readdirSync(outside), ['victim.txt'], 'nothing written through the junction');
      fs.rmSync(path.join(root, 'build'));
    } else t.diagnostic('junction creation not permitted; linked folder case skipped');
    fs.mkdirSync(path.join(root, 'build', 'scripted-types'), {recursive: true});
    if (linkFile(victim, path.join(root, 'build', 'scripted-types', 'demo.reds'))) {
      assert.throws(() => gen.writeStubs({fs, path, result: gen.generateStubs({fs, path, root})}), /symbolic link or junction/);
      assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
      fs.rmSync(path.join(root, 'build', 'scripted-types', 'demo.reds'));
    } else t.diagnostic('file symlink creation not permitted; linked file case skipped');
    const files = gen.writeStubs({fs, path, result: gen.generateStubs({fs, path, root})});
    assert.match(fs.readFileSync(files[0], 'utf8'), /DemoThing/);
    assert.throws(() => gen.writeStubs({fs, path, result: {stubs: []}}), /requires a generateStubs result/);
    const forged = {root, outDir: path.join(root, 'build', 'scripted-types'), stubs: [{file: path.join(outside, 'x.reds'), code: ''}]};
    assert.throws(() => gen.writeStubs({fs, path, result: forged}), /outside the output directory/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); fs.rmSync(outside, {recursive: true, force: true}); }
});

test('gen-mpclasses-catalog and archive-index CLIs refuse a linked build/ inside the project', (t) => {
  const root = tmp('r4mp-sw-cli-'), outside = tmp('r4mp-sw-cli-out-');
  try {
    // Copies of the tools: gen-mpclasses-catalog resolves the project root from its own folder.
    for (const f of ['gen-mpclasses-catalog.cjs', 'archive-index.cjs', 'safe-write.cjs']) write(root, 'tools/' + f, fs.readFileSync(path.join(project, 'tools', f)));
    write(root, 'assets.json', '[]');
    if (!linkDir(outside, path.join(root, 'build'))) { t.diagnostic('junction creation not permitted; skipped'); return; }
    // The catalog generator checks the package first; a missing package fails before any write as well.
    write(root, 'types/out/game.d.ts', 'export interface MpClasses {\n    "Vector4": typeof Vector4;\n}\nexport class Vector4 {\n}\n');
    write(root, 'types/package.json', JSON.stringify({name: '@cybermp/client-types', version: '2.7.1', license: 'MIT'}));
    write(root, 'types/LICENSE', 'MIT License\n\nCopyright (c) 2025 CyberMP and its contributors\n\nPermission is hereby granted, free of charge, to any person ...\n\n' +
      'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY.\n');
    const cat = spawnSync(process.execPath, [path.join(root, 'tools', 'gen-mpclasses-catalog.cjs'), '--input', path.join(root, 'types', 'out', 'game.d.ts'),
      '--out', 'build/mpclasses.json'], {cwd: root, encoding: 'utf8'});
    assert.equal(cat.status, 1, cat.stderr);
    assert.match(cat.stderr, /symbolic link or junction/);
    const idx = spawnSync(process.execPath, [path.join(root, 'tools', 'archive-index.cjs'), '--root', root, '--out', path.join(root, 'build', 'archive-index.json')], {encoding: 'utf8'});
    assert.equal(idx.status, 1, idx.stderr);
    assert.match(idx.stderr, /symbolic link or junction/);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written through the junction');
    // Without the link both write normally.
    fs.rmSync(path.join(root, 'build'));
    assert.equal(spawnSync(process.execPath, [path.join(root, 'tools', 'gen-mpclasses-catalog.cjs'), '--input', path.join(root, 'types', 'out', 'game.d.ts'),
      '--out', 'build/mpclasses.json'], {cwd: root, encoding: 'utf8'}).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'build', 'mpclasses.json'), 'utf8')).rows[0][0], 'Vector4');
    assert.equal(spawnSync(process.execPath, [path.join(root, 'tools', 'archive-index.cjs'), '--root', root, '--out', path.join(root, 'build', 'archive-index.json')]).status, 0);
  } finally { fs.rmSync(root, {recursive: true, force: true}); fs.rmSync(outside, {recursive: true, force: true}); }
});
