// Authoring tool related to sdk.rtti.CreateScripted (IRTTISystem::CreateScriptedClass/Enum, RED4ext.SDK
// RTTISystem.hpp). It is NOT coverage of that item, which stays blocked: CyberMP has no runtime script type
// registration and documents no way to load new script types on clients (file[] does not take .reds, and a
// compiled bundle cannot be redistributed, see below). Plugin type declarations (plugins/<id>/types.json,
// descriptors shaped like sdk.rttiSystem RegisterType) become .reds stub sources. Optionally a redscript CLI
// installed by the user (https://github.com/jac3km4/redscript, MIT) compiles them against the user's own game
// bundle, for local, non-redistributable tests only.
//
// LICENSE BOUNDARY: a compiled .redscripts bundle contains the CDPR baseline bytecode of the game install
// it was compiled against. This tool never writes compiled output inside the project folder, never adds it
// to assets.json and never packages it. The generated .reds stubs are plain source owned by the plugin.
'use strict';
const {checkedDir, writeFileSafe} = require('./safe-write.cjs');
const STUB_LIMIT = 512, MEMBER_LIMIT = 256, PARAM_LIMIT = 32, DECL_BYTES = 256 * 1024, DEPTH_LIMIT = 8;
const PRIMITIVES = new Set(['Bool', 'Int8', 'Int16', 'Int32', 'Int64', 'Uint8', 'Uint16', 'Uint32', 'Uint64', 'Float', 'Double',
  'String', 'CName', 'TweakDBID']);
// redscript keywords and builtin type words that cannot be used as identifiers in generated code.
const RESERVED = new Set(['abstract', 'array', 'break', 'case', 'cb', 'class', 'const', 'continue', 'default', 'else', 'enum', 'exec',
  'extends', 'false', 'final', 'for', 'func', 'if', 'importonly', 'in', 'let', 'module', 'native', 'null', 'opt', 'out', 'persistent',
  'private', 'protected', 'public', 'quest', 'ref', 'return', 'script_ref', 'static', 'struct', 'super', 'switch', 'this', 'true',
  'while', 'wref', 'import', 'as', 'callback', 'unsafe', 'Void', 'IScriptable', 'ISerializable']);
const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MODULE = /^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63}){0,7}$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function plain(value, what, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object: ' + what);
  for (const k of Object.keys(value)) if (!allowed.includes(k)) throw Error('Unknown field ' + k + ' in ' + what);
  return value;
}
function ident(name, what) {
  if (typeof name !== 'string' || !IDENT.test(name) || RESERVED.has(name)) throw Error('Invalid ' + what + ' name: ' + String(name));
  return name;
}
function flagsOf(flags, allowed, what) {
  if (flags === undefined || flags === null) return {};
  plain(flags, what + ' flags', allowed);
  for (const k of Object.keys(flags)) if (typeof flags[k] !== 'boolean') throw Error('Flag ' + k + ' must be a boolean in ' + what);
  return flags;
}

// Validates one declaration file and returns a normalized model. Throws on the first problem (fail closed).
function normalizeDeclarations(decl, label = 'types.json') {
  plain(decl, label, ['module', 'types', 'functions', 'externalTypes']);
  const module = decl.module === undefined ? null : decl.module;
  if (module !== null && (typeof module !== 'string' || !MODULE.test(module) || module.split('.').some(s => RESERVED.has(s)))) throw Error('Invalid module name in ' + label);
  const types = decl.types ?? [], functions = decl.functions ?? [], external = decl.externalTypes ?? [];
  if (!Array.isArray(types) || !Array.isArray(functions) || !Array.isArray(external)) throw Error('types, functions and externalTypes must be arrays in ' + label);
  if (types.length + functions.length > STUB_LIMIT) throw Error('Too many declarations in ' + label + ' (limit ' + STUB_LIMIT + ')');
  const externals = new Set();
  for (const name of external) {
    if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.]{0,127}$/.test(name) || RESERVED.has(name)) throw Error('Invalid external type: ' + String(name));
    externals.add(name);
  }
  const declared = new Map();
  for (const t of types) {
    if (t && t.kind === 'bitfield') throw Error('Bitfields cannot be declared in redscript: ' + String(t.name));
    plain(t, 'type', ['kind', 'name', 'parent', 'flags', 'properties', 'functions', 'members', 'size', 'aliases']);
    if (t.kind !== 'class' && t.kind !== 'enum') throw Error('Invalid type kind: ' + String(t.kind));
    ident(t.name, 'type');
    if (declared.has(t.name) || externals.has(t.name) || PRIMITIVES.has(t.name)) throw Error('Duplicate type name: ' + t.name);
    const flags = t.kind === 'class'
      ? flagsOf(t.flags, ['isAbstract', 'abstract', 'isScriptedStruct', 'isScriptedClass', 'scripted', 'isNative', 'native'], 'class ' + t.name)
      : flagsOf(t.flags, ['isScripted', 'scripted'], 'enum ' + t.name);
    if (flags.isNative || flags.native) throw Error('Native classes need an engine implementation: ' + t.name);
    declared.set(t.name, {kind: t.kind === 'enum' ? 'enum' : flags.isScriptedStruct ? 'struct' : 'class', desc: t, flags});
  }
  const model = {module, externals: [...externals].sort(), types: [], functions: []};
  const typeRef = (type, depth = 0, where) => {
    if (typeof type !== 'string' || !type.length || type.length > 256) throw Error('Invalid type in ' + where);
    if (depth > DEPTH_LIMIT) throw Error('Type nesting too deep in ' + where);
    const m = /^(array|handle|whandle|script_ref):(.+)$/.exec(type);
    if (m) {
      const inner = m[2];
      if (m[1] === 'handle' || m[1] === 'whandle') {
        const d = declared.get(inner);
        if (!(d && d.kind === 'class') && !externals.has(inner)) throw Error(m[1] + ' needs a declared class or external type: ' + inner + ' in ' + where);
        return (m[1] === 'handle' ? 'ref<' : 'wref<') + inner + '>';
      }
      return (m[1] === 'array' ? 'array<' : 'script_ref<') + typeRef(inner, depth + 1, where) + '>';
    }
    if (/^(static|native|rRef|raRef):/.test(type)) throw Error('Type has no redscript stub form: ' + type + ' in ' + where);
    if (PRIMITIVES.has(type) || externals.has(type)) return type;
    const d = declared.get(type);
    if (!d) throw Error('Unknown type ' + type + ' in ' + where + ' (declare it or list it in externalTypes)');
    if (d.kind === 'class') throw Error('Class values must be referenced as handle:' + type + ' in ' + where);
    return type;
  };
  const fnModel = (f, where, member) => {
    plain(f, 'function', ['name', 'params', 'returnType', 'flags']);
    ident(f.name, 'function');
    const flags = flagsOf(f.flags, ['isStatic', 'static', 'isFinal', 'final', 'isNative', 'native', 'isConst', 'const', 'isEvent', 'event',
      'isExec', 'exec', 'isPrivate', 'isProtected', 'isPublic', 'isQuest', 'quest', 'isThreadsafe'], where + '.' + f.name);
    if (flags.isNative || flags.native) throw Error('native func needs an engine implementation: ' + where + '.' + f.name);
    if (flags.isEvent || flags.event || flags.isExec || flags.exec || flags.isQuest || flags.quest) throw Error('Unsupported function flag in ' + where + '.' + f.name);
    const params = f.params ?? [];
    if (!Array.isArray(params) || params.length > PARAM_LIMIT) throw Error('Invalid params in ' + where + '.' + f.name);
    const seen = new Set();
    const ps = params.map(p => {
      plain(p, 'parameter', ['name', 'type', 'out', 'optional']);
      ident(p.name, 'parameter');
      if (seen.has(p.name)) throw Error('Duplicate parameter ' + p.name + ' in ' + where + '.' + f.name);
      seen.add(p.name);
      for (const k of ['out', 'optional']) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw Error('Parameter flag ' + k + ' must be a boolean');
      return {name: p.name, type: typeRef(p.type, 0, where + '.' + f.name), out: p.out === true, optional: p.optional === true};
    });
    const ret = f.returnType === undefined || f.returnType === null ? null : typeRef(f.returnType, 0, where + '.' + f.name + ' return');
    return {name: f.name, params: ps, ret, isStatic: member ? !!(flags.isStatic || flags.static) : true,
      isFinal: !!(flags.isFinal || flags.final), visibility: flags.isPrivate ? 'private' : flags.isProtected ? 'protected' : 'public'};
  };
  for (const [name, d] of declared) {
    const t = d.desc;
    if (d.kind === 'enum') {
      if (t.properties !== undefined || t.functions !== undefined || t.parent !== undefined) throw Error('Enums take members only: ' + name);
      if (!Array.isArray(t.members) || !t.members.length || t.members.length > MEMBER_LIMIT) throw Error('Enum needs 1..' + MEMBER_LIMIT + ' members: ' + name);
      const seen = new Set(), values = new Set();
      const members = t.members.map(m => {
        plain(m, 'enum member', ['name', 'value']);
        ident(m.name, 'enum member');
        let v = m.value;
        if (typeof v === 'number' && Number.isSafeInteger(v)) v = String(v);
        if (typeof v !== 'string' || !/^-?(0|[1-9][0-9]{0,18})$/.test(v)) throw Error('Enum value must be an integer: ' + name + '.' + m.name);
        if (typeof BigInt === 'function') {
          const b = BigInt(v);
          if (b > 9223372036854775807n || b < -9223372036854775808n) throw Error('Enum value out of Int64 range: ' + name + '.' + m.name);
        }
        if (seen.has(m.name)) throw Error('Duplicate enum member: ' + name + '.' + m.name);
        if (values.has(v)) throw Error('Duplicate enum value: ' + name + '.' + m.name);
        seen.add(m.name); values.add(v);
        return {name: m.name, value: v};
      });
      model.types.push({kind: 'enum', name, members});
      continue;
    }
    if (t.members !== undefined || t.size !== undefined || t.aliases !== undefined) throw Error('Classes take properties and functions only: ' + name);
    let parent = null;
    if (t.parent !== undefined && t.parent !== null) {
      if (d.kind === 'struct') throw Error('Structs cannot extend another type: ' + name);
      const p = declared.get(t.parent);
      if (!(p && p.kind === 'class') && !externals.has(t.parent)) throw Error('Unknown parent class ' + String(t.parent) + ' for ' + name);
      parent = t.parent;
    }
    const props = t.properties ?? [], fns = t.functions ?? [];
    if (!Array.isArray(props) || !Array.isArray(fns) || props.length + fns.length > MEMBER_LIMIT) throw Error('Invalid members of ' + name);
    const names = new Set();
    const properties = props.map(p => {
      plain(p, 'property', ['name', 'type', 'flags']);
      ident(p.name, 'property');
      flagsOf(p.flags, ['isPersistent', 'persistent', 'isScripted', 'scripted', 'isPrivate', 'isProtected', 'isPublic'], name + '.' + p.name);
      if (names.has(p.name)) throw Error('Duplicate member ' + name + '.' + p.name);
      names.add(p.name);
      if (d.kind === 'struct' && p.type === name) throw Error('Recursive struct: ' + name);
      return {name: p.name, type: typeRef(p.type, 0, name + '.' + p.name), persistent: !!(p.flags?.isPersistent || p.flags?.persistent),
        visibility: p.flags?.isPrivate ? 'private' : p.flags?.isProtected ? 'protected' : 'public'};
    });
    const functionsOut = fns.map(f => {
      const fm = fnModel(f, name, true);
      if (names.has(fm.name)) throw Error('Duplicate member ' + name + '.' + fm.name);
      names.add(fm.name);
      if (d.kind === 'struct' && !fm.isStatic) throw Error('Struct functions must be static: ' + name + '.' + fm.name);
      return fm;
    });
    model.types.push({kind: d.kind, name, parent, abstract: !!(d.flags.isAbstract || d.flags.abstract), properties, functions: functionsOut});
  }
  const globals = new Set();
  for (const f of functions) {
    const fm = fnModel(f, '<global>', false);
    if (globals.has(fm.name)) throw Error('Duplicate global function: ' + fm.name);
    globals.add(fm.name);
    model.functions.push(fm);
  }
  for (const t of model.types) { // cycle check on class parents
    const seen = new Set();
    for (let c = t; c && c.kind === 'class'; c = model.types.find(x => x.name === c.parent)) {
      if (seen.has(c.name)) throw Error('Class inheritance cycle at ' + t.name);
      seen.add(c.name);
    }
  }
  return model;
}

// Stub body: returns the default value of the return type. These types exist only in a locally compiled,
// non-redistributable bundle; on a regular CyberMP client they do not exist at runtime.
const body = ret => (ret ? '{\n    let r: ' + ret + ';\n    return r;\n  }' : '{}');
const signature = f => f.params.map(p => (p.out ? 'out ' : p.optional ? 'opt ' : '') + p.name + ': ' + p.type).join(', ');
function renderReds(model, source) {
  const out = ['// Generated by tools/gen-scripted-types.cjs from ' + source + '. Do not edit.',
    '// Authoring stubs only: bodies return default values. CyberMP documents no way to load these types',
    '// on clients; a bundle compiled from them is for local, non-redistributable tests only.'];
  if (model.module) out.push('module ' + model.module);
  for (const t of model.types) {
    out.push('');
    if (t.kind === 'enum') {
      out.push('enum ' + t.name + ' {');
      t.members.forEach((m, i) => out.push('  ' + m.name + ' = ' + m.value + (i < t.members.length - 1 ? ',' : '')));
      out.push('}');
      continue;
    }
    const head = t.kind === 'struct' ? 'public struct ' + t.name
      : 'public ' + (t.abstract ? 'abstract ' : '') + 'class ' + t.name + ' extends ' + (t.parent || 'IScriptable');
    out.push(head + ' {');
    for (const p of t.properties) out.push('  ' + p.visibility + (p.persistent ? ' persistent' : '') + ' let ' + p.name + ': ' + p.type + ';');
    for (const f of t.functions) {
      out.push('  ' + f.visibility + (f.isStatic ? ' static' : '') + (f.isFinal ? ' final' : '') + ' func ' + f.name + '(' + signature(f) + ')' +
        (f.ret ? ' -> ' + f.ret : '') + ' ' + body(f.ret));
    }
    out.push('}');
  }
  for (const f of model.functions) {
    out.push('', f.visibility + ' func ' + f.name + '(' + signature(f) + ')' + (f.ret ? ' -> ' + f.ret : '') + ' ' + body(f.ret).replace(/\n {2}/g, '\n'));
  }
  return out.join('\n') + '\n';
}

const inside = (path, parent, child) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Reads plugins/<id>/types.json for every plugin folder (links are never followed) and returns
// {stubs:[{plugin, source, file, code, model}], errors:[{plugin, file, message}]}.
function generateStubs({fs, path, root, plugins, outDir} = {}) {
  if (!fs || !path || typeof root !== 'string') throw Error('generateStubs requires {fs, path, root}');
  const pluginRoot = path.join(root, 'plugins');
  const rel = p => path.relative(root, p).split(path.sep).join('/');
  let ids = plugins;
  if (ids === undefined) {
    ids = [];
    try { for (const d of fs.readdirSync(pluginRoot, {withFileTypes: true})) if (d.isDirectory() && !d.isSymbolicLink()) ids.push(d.name); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (!Array.isArray(ids)) throw Error('plugins must be an array of plugin folder names');
  ids = ids.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)).sort();
  const target = path.resolve(outDir ?? path.join(root, 'build', 'scripted-types'));
  const stubs = [], errors = [];
  const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
  const owners = new Map();
  for (const plugin of ids) {
    const file = path.join(pluginRoot, plugin, 'types.json');
    if (isLink(path.join(pluginRoot, plugin)) || isLink(file)) { errors.push({plugin, file: rel(file), message: 'Symbolic links are not followed'}); continue; }
    if (!fs.existsSync(file)) continue;
    try {
      if (fs.statSync(file).size > DECL_BYTES) throw Error('types.json larger than 256 KiB');
      const model = normalizeDeclarations(JSON.parse(fs.readFileSync(file, 'utf8')), rel(file));
      for (const t of [...model.types.map(x => x.name), ...model.functions.map(x => 'func ' + x.name)]) {
        const key = (model.module || '<global>') + ':' + t;
        if (owners.has(key)) throw Error('Declaration ' + t + ' already generated for plugin ' + owners.get(key));
      }
      for (const t of [...model.types.map(x => x.name), ...model.functions.map(x => 'func ' + x.name)]) owners.set((model.module || '<global>') + ':' + t, plugin);
      stubs.push({plugin, source: rel(file), file: path.join(target, plugin + '.reds'), code: renderReds(model, rel(file)), model});
    } catch (error) {
      errors.push({plugin, file: rel(file), message: String(error && error.message || error)});
    }
  }
  return {root: path.resolve(root), outDir: target, stubs, errors};
}

// Link-safe writes (tools/safe-write.cjs): every folder from the project root down to outDir and every target
// file is checked with lstat; symbolic links and junctions are refused, files are written via temp + rename.
function writeStubs({fs, path, result, root = result && result.root}) {
  if (!result || !Array.isArray(result.stubs) || typeof result.outDir !== 'string') throw Error('writeStubs requires a generateStubs result');
  if (typeof root !== 'string') throw Error('writeStubs requires the project root');
  checkedDir({fs, path, root, dir: result.outDir});
  for (const s of result.stubs) {
    if (path.dirname(path.resolve(s.file)) !== path.resolve(result.outDir)) throw Error('Stub file outside the output directory: ' + s.file);
    writeFileSafe({fs, path, root, file: s.file, data: s.code});
  }
  return result.stubs.map(s => s.file);
}

// Invokes `redscript-cli compile -s <stubs> -b <bundle> -o <output>` (redscript README, MIT). The executable,
// the baseline bundle and the output path come from the user. The output must lie outside the project.
function compileStubs({fs, path, root, spawnSync, redscript, bundle, sources, output, timeout = 120000} = {}) {
  if (!fs || !path || typeof root !== 'string' || typeof spawnSync !== 'function') throw Error('compileStubs requires {fs, path, root, spawnSync}');
  for (const [k, v] of Object.entries({redscript, bundle, sources, output})) if (typeof v !== 'string' || !v.length || v.includes('\0')) throw Error('Missing ' + k + ' path');
  const exe = path.resolve(redscript), base = path.resolve(bundle), src = path.resolve(sources), out = path.resolve(output);
  if (!fs.existsSync(exe) || !fs.statSync(exe).isFile()) throw Error('redscript CLI not found: ' + exe);
  if (!fs.existsSync(base) || !fs.statSync(base).isFile()) throw Error('Baseline bundle not found (your game r6/cache): ' + base);
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw Error('Stub directory not found: ' + src);
  const project = fs.realpathSync(path.resolve(root));
  let outParent = path.dirname(out);
  while (!fs.existsSync(outParent) && path.dirname(outParent) !== outParent) outParent = path.dirname(outParent);
  const realOut = path.join(fs.realpathSync(outParent), path.relative(outParent, out));
  if (inside(path, project, realOut) || inside(path, path.resolve(root), out)) {
    throw Error('Refusing to write compiled output inside the project: a .redscripts bundle contains CDPR baseline bytecode and must not be committed or redistributed');
  }
  if (path.resolve(out) === base) throw Error('Output must not overwrite the baseline bundle');
  const res = spawnSync(exe, ['compile', '-s', src, '-b', base, '-o', out], {shell: false, timeout, encoding: 'utf8', windowsHide: true});
  if (!res || typeof res !== 'object') throw Error('spawnSync returned no result');
  if (res.error) throw Error('redscript failed to start: ' + String(res.error.message || res.error));
  const stdout = String(res.stdout ?? ''), stderr = String(res.stderr ?? '');
  return {ok: res.status === 0, status: res.status, signal: res.signal ?? null, output: out, stdout, stderr};
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--compile' || a === '--dry-run' || a === '--json') { opts[a.slice(2)] = true; continue; }
    if (['--root', '--out-dir', '--redscript', '--bundle', '--output'].includes(a)) {
      if (i + 1 >= argv.length) throw Error('Missing value for ' + a);
      opts[a.slice(2)] = argv[++i]; continue;
    }
    throw Error('Unknown argument: ' + a);
  }
  return opts;
}

module.exports = {normalizeDeclarations, renderReds, generateStubs, writeStubs, compileStubs, parseArgs, PRIMITIVES, RESERVED};

if (require.main === module) {
  const fs = require('node:fs'), path = require('node:path'), {spawnSync} = require('node:child_process');
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (error) { console.error(String(error.message)); process.exit(2); }
  const root = path.resolve(opts.root ?? path.resolve(__dirname, '..'));
  const result = generateStubs({fs, path, root, outDir: opts['out-dir'] ? path.resolve(opts['out-dir']) : undefined});
  for (const e of result.errors) console.error('[ERROR] ' + e.file + ': ' + e.message);
  if (!opts['dry-run']) {
    try { writeStubs({fs, path, result}); } catch (error) { console.error('[ERROR] ' + String(error.message)); process.exit(1); }
  }
  let compiled = null;
  if (opts.compile && !result.errors.length) {
    try {
      compiled = compileStubs({fs, path, root, spawnSync, redscript: opts.redscript ?? process.env.REDSCRIPT_CLI, bundle: opts.bundle,
        sources: result.outDir, output: opts.output});
    } catch (error) { console.error('[ERROR] ' + String(error.message)); process.exitCode = 1; }
    if (compiled && !compiled.ok) { process.stderr.write(compiled.stderr); process.exitCode = 1; }
  }
  if (opts.json) process.stdout.write(JSON.stringify({outDir: result.outDir, stubs: result.stubs.map(s => ({plugin: s.plugin, source: s.source, file: s.file})),
    errors: result.errors, compiled: compiled && {ok: compiled.ok, status: compiled.status, output: compiled.output}}, null, 2) + '\n');
  else for (const s of result.stubs) console.log((opts['dry-run'] ? '[dry-run] ' : '') + s.source + ' -> ' + s.file);
  if (compiled && compiled.ok) console.log('Compiled locally to ' + compiled.output + ' (contains CDPR baseline bytecode: do not commit or redistribute)');
  if (result.errors.length) process.exitCode = 1;
}
