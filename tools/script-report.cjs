// Build-time redscript report: the CyberMP counterpart of RED4ext's script validation popup
// (src/dll/Hooks/ValidateScripts.cpp, ScriptValidationError.cpp, SourceRefRepository.cpp).
// CyberMP does not compile .reds at runtime (https://docs.cyber.mp/guides/resources/adding-resource-files/
// streams precompiled .redscripts), so conflicts that upstream discovers while compiling are reported
// here, before packaging, with file:line source references. Sources are read as text only: never
// executed, never compiled.
'use strict';
const FILE_LIMIT = 5000, BYTE_LIMIT = 1024 * 1024;
const severityRank = {CONFLICT:3, ERROR:3, WARN:1};

// Blank out comments (nested block comments allowed, as redscript does) and string contents while
// keeping line breaks, so every remaining token keeps its line number.
function stripCode(text) {
  let out = '', i = 0, depth = 0, quote = null;
  const blank = ch => (ch === '\n' || ch === '\r' ? ch : ' ');
  while (i < text.length) {
    const ch = text[i], two = text.slice(i, i + 2);
    if (depth > 0) {
      if (two === '/*') { depth++; out += '  '; i += 2; continue; }
      if (two === '*/') { depth--; out += '  '; i += 2; continue; }
      out += blank(ch); i++; continue;
    }
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) { out += ' ' + blank(text[i + 1]); i += 2; continue; }
      if (ch === quote) { quote = null; out += ch; i++; continue; }
      out += blank(ch); i++; continue;
    }
    if (two === '//') { while (i < text.length && text[i] !== '\n') { out += blank(text[i]); i++; } continue; }
    if (two === '/*') { depth = 1; out += '  '; i += 2; continue; }
    if (ch === '"') { quote = ch; out += ch; i++; continue; } // redscript has only double-quoted literals (n"", r"", ...)
    out += ch; i++;
  }
  return out;
}

const NAME = '[A-Za-z_][A-Za-z0-9_]*';
const QNAME = '[A-Za-z_][A-Za-z0-9_.]*';
const annotationRe = new RegExp('@(replaceMethod|wrapMethod|addMethod|addField)\\s*\\(\\s*(' + QNAME + ')\\s*\\)', 'g');
const moduleRe = new RegExp('^\\s*module\\s+(' + QNAME + ')');
const typeRe = new RegExp('(?:^|[\\s;}])(class|struct|enum)\\s+(' + NAME + ')(?:\\s+extends\\s+(' + QNAME + '))?');
const funcRe = new RegExp('\\bfunc\\s+(' + NAME + ')\\s*\\(');
const nativeFuncRe = new RegExp('\\bnative\\s+(?:(?:static|final|const|public|private|protected|cb|quest|exec)\\s+)*func\\s+(' + NAME + ')\\s*\\(');
const letRe = new RegExp('\\blet\\s+(' + NAME + ')\\s*:');

// Line-based scanner. Returns declarations with 1-based line numbers.
function scanSource(text) {
  const lines = stripCode(text).split('\n');
  const out = {module:'', modules:[], types:[], annotated:[], natives:[]};
  let pending = [], depth = 0;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/, ''), n = index + 1;
    const mod = moduleRe.exec(line);
    if (mod && depth === 0) { out.module = mod[1]; out.modules.push({name:mod[1], line:n}); }
    annotationRe.lastIndex = 0;
    for (let m; (m = annotationRe.exec(line));) pending.push({kind:m[1], target:m[2], line:n});
    const func = funcRe.exec(line), field = letRe.exec(line);
    if (func && pending.length) {
      for (const p of pending) if (p.kind !== 'addField') out.annotated.push({...p, member:func[1], declLine:n});
      pending = [];
    } else if (field && pending.length) {
      for (const p of pending) if (p.kind === 'addField') out.annotated.push({...p, member:field[1], declLine:n});
      pending = [];
    } else if (func) {
      const native = nativeFuncRe.exec(line);
      if (native && depth === 0) out.natives.push({name:native[1], line:n});
    }
    const type = typeRe.exec(line);
    if (type && depth === 0 && !func) {
      out.types.push({kind:type[1], name:type[2], base:type[3] || null, module:out.module, line:n});
      pending = [];
    }
    for (const ch of line) { if (ch === '{') depth++; else if (ch === '}' && depth > 0) depth--; }
  });
  return out;
}

function analyzeScripts({fs, path, root, plugins} = {}) {
  if (!fs || !path || typeof root !== 'string') throw Error('analyzeScripts requires {fs, path, root}');
  const findings = [], files = [];
  const rel = p => path.relative(root, p).split(path.sep).join('/');
  const add = (severity, code, message, refs, involved) =>
    findings.push({severity, code, message, plugins:[...new Set(involved || refs.map(r => r.plugin))].sort(), refs});
  const pluginRoot = path.join(root, 'plugins');
  let ids = plugins;
  if (ids === undefined) {
    ids = [];
    try {
      for (const d of fs.readdirSync(pluginRoot, {withFileTypes:true})) if (d.isDirectory()) ids.push(d.name);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (!Array.isArray(ids)) throw Error('plugins must be an array of plugin folder names');
  ids = ids.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)).sort();

  let assets = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, 'assets.json'), 'utf8'));
    if (Array.isArray(parsed)) assets = parsed.filter(x => typeof x === 'string');
    else add('ERROR', 'ASSETS_INVALID', 'assets.json trebuie să conțină o listă', [{plugin:null, file:'assets.json', line:1}], []);
  } catch (error) {
    if (error.code !== 'ENOENT') add('ERROR', 'ASSETS_INVALID', 'assets.json nu poate fi citit: ' + String(error.message || error), [{plugin:null, file:'assets.json', line:1}], []);
  }
  const assetSet = new Set(assets);

  let limitHit = false;
  function walk(plugin, dir) {
    let entries;
    try { entries = fs.readdirSync(dir, {withFileTypes:true}); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const d of entries) {
      if (limitHit) return;
      const full = path.join(dir, d.name);
      if (d.isSymbolicLink()) continue; // never follow links out of the plugin folder
      if (d.isDirectory()) { walk(plugin, full); continue; }
      if (!d.isFile() || !/\.reds$/i.test(d.name)) continue;
      if (files.length >= FILE_LIMIT) {
        limitHit = true;
        add('ERROR', 'FILE_LIMIT', 'Prea multe fișiere .reds (limita este ' + FILE_LIMIT + ')', [{plugin, file:rel(full), line:1}]);
        return;
      }
      const size = fs.statSync(full).size;
      if (size > BYTE_LIMIT) {
        add('ERROR', 'FILE_TOO_LARGE', 'Fișier .reds mai mare de 1 MiB, nu a fost analizat', [{plugin, file:rel(full), line:1}]);
        continue;
      }
      files.push({plugin, file:rel(full), scan:scanSource(fs.readFileSync(full, 'utf8'))});
    }
  }

  // The walk roots themselves (plugins/<id> and plugins/<id>/scripts) must not be links or junctions
  // either; otherwise the report would read files outside the plugin folder.
  const isLink = p => {
    try { return fs.lstatSync(p).isSymbolicLink(); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  const meta = new Map();
  for (const plugin of ids) {
    const scriptsDir = path.join(pluginRoot, plugin, 'scripts');
    if (!isLink(path.join(pluginRoot, plugin)) && !isLink(scriptsDir)) walk(plugin, scriptsDir);
    const metaFile = path.join(pluginRoot, plugin, 'scripts.json');
    let m = {neverRef:[], mixedRef:[], compiled:[]};
    if (fs.existsSync(metaFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('expected an object');
        for (const key of ['neverRef', 'mixedRef', 'compiled']) {
          if (parsed[key] === undefined) continue;
          if (!Array.isArray(parsed[key]) || parsed[key].some(x => typeof x !== 'string')) throw Error(key + ' must be a list of strings');
          m[key] = parsed[key];
        }
      } catch (error) {
        add('ERROR', 'META_INVALID', 'scripts.json invalid: ' + String(error.message || error), [{plugin, file:rel(metaFile), line:1}]);
      }
    }
    meta.set(plugin, {...m, file:rel(metaFile)});
  }

  // Annotated members: @replaceMethod / @wrapMethod / @addMethod / @addField.
  const targets = new Map();
  for (const f of files) for (const a of f.scan.annotated) {
    const key = a.target + '.' + a.member;
    if (!targets.has(key)) targets.set(key, []);
    targets.get(key).push({...a, plugin:f.plugin, file:f.file});
  }
  const ref = x => ({plugin:x.plugin, file:x.file, line:x.line});
  const distinct = list => new Set(list.map(x => x.plugin)).size > 1;
  for (const [key, list] of [...targets].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const replaces = list.filter(x => x.kind === 'replaceMethod');
    const wraps = list.filter(x => x.kind === 'wrapMethod');
    const additions = list.filter(x => x.kind === 'addMethod' || x.kind === 'addField');
    if (distinct(replaces)) {
      add('CONFLICT', 'REPLACE_REPLACE', '@replaceMethod pe ' + key + ' din mai multe pluginuri; compilarea upstream se termină cu eroare de validare', replaces.map(ref));
    }
    if (replaces.length && wraps.length && distinct([...replaces, ...wraps])) {
      add('WARN', 'REPLACE_WRAP', '@replaceMethod și @wrapMethod pe ' + key + ' din pluginuri diferite; ordinea depinde de compilator', [...replaces, ...wraps].map(ref));
    }
    if (distinct(additions)) {
      add('CONFLICT', 'DUPLICATE_MEMBER', 'Membru adăugat de mai multe pluginuri: ' + key, additions.map(ref));
    }
  }

  // Type declarations: same name in the same module from two plugins.
  const types = new Map();
  for (const f of files) for (const t of f.scan.types) {
    const key = (t.module || '<global>') + ':' + t.name;
    if (!types.has(key)) types.set(key, []);
    types.get(key).push({...t, plugin:f.plugin, file:f.file});
  }
  for (const [key, list] of types) {
    if (distinct(list)) add('CONFLICT', 'DUPLICATE_TYPE', 'Tipul ' + key.replace('<global>:', '') + ' este declarat de mai multe pluginuri în același modul', list.map(ref));
  }

  for (const f of files) for (const n of f.scan.natives) {
    add('WARN', 'NATIVE_FUNC', 'native func ' + n.name + ' cere o implementare nativă în joc; dacă lipsește, validarea scripturilor eșuează (Missing native global function)', [{plugin:f.plugin, file:f.file, line:n.line}]);
  }

  // Compiled blobs and ref-type annotations.
  const refKinds = new Map();
  for (const plugin of ids) {
    const m = meta.get(plugin);
    const sources = files.filter(f => f.plugin === plugin);
    for (const p of m.compiled) {
      const key = p.replace(/\\/g, '/').replace(/^\.\//, '');
      if (!assetSet.has(key)) add('ERROR', 'COMPILED_UNDECLARED', 'Scriptul compilat ' + key + ' lipsește din assets.json', [{plugin, file:m.file, line:1}]);
      else if (!/\.redscripts?$/i.test(key)) add('ERROR', 'COMPILED_INVALID', key + ' nu este un fișier .redscripts', [{plugin, file:m.file, line:1}]);
      else if (key.split('/').some(s => s === '..') || !fs.existsSync(path.join(root, key))) add('ERROR', 'COMPILED_MISSING', 'Fișierul compilat ' + key + ' nu există', [{plugin, file:m.file, line:1}]);
    }
    if (sources.length && !m.compiled.length) {
      add('WARN', 'SOURCES_NOT_COMPILED', 'Pluginul are ' + sources.length + ' surse .reds fără blob compilat; CyberMP NU le compilează', [{plugin, file:sources[0].file, line:1}]);
    }
    for (const kind of ['neverRef', 'mixedRef']) for (const name of m[kind]) {
      if (!refKinds.has(name)) refKinds.set(name, []);
      refKinds.get(name).push({kind, plugin, file:m.file, line:1});
    }
  }
  for (const [name, list] of refKinds) {
    if (new Set(list.map(x => x.kind)).size > 1) {
      add('ERROR', 'REF_KIND_CONFLICT', 'Tipul ' + name + ' este declarat atât neverRef cât și mixedRef', list.map(ref));
    }
  }

  findings.sort((a, b) => severityRank[b.severity] - severityRank[a.severity] ||
    (a.refs[0]?.file || '').localeCompare(b.refs[0]?.file || '') || (a.refs[0]?.line || 0) - (b.refs[0]?.line || 0));
  const blocking = findings.filter(f => f.severity !== 'WARN');
  const incompatible = [...new Set(blocking.flatMap(f => f.plugins))].filter(Boolean).sort();
  return {format:1, plugins:ids, files:files.length, findings, incompatiblePlugins:incompatible,
    ok:blocking.length === 0, exitCode:blocking.length ? 1 : 0};
}

function formatReport(result) {
  const out = [];
  out.push('Raport scripturi RED4ext-MP: ' + result.files + ' fișiere .reds în ' + result.plugins.length + ' pluginuri');
  if (result.incompatiblePlugins.length) {
    out.push('', 'Următoarele pluginuri sunt incompatibile între ele sau incomplete și vor împiedica pornirea corectă:');
    for (const p of result.incompatiblePlugins) out.push('- ' + p);
  }
  if (result.findings.length) {
    out.push('');
    for (const f of result.findings) {
      out.push('[' + f.severity + '] ' + f.code + ': ' + f.message);
      for (const r of f.refs) out.push('    ' + r.file + ':' + r.line + (r.plugin ? ' (' + r.plugin + ')' : ''));
    }
  } else {
    out.push('Nicio problemă găsită.');
  }
  if (!result.ok) out.push('', 'Verifică dacă pluginurile sunt actualizate și instalate corect. Detalii suplimentare mai sus.');
  return out.join('\n') + '\n';
}

module.exports = {analyzeScripts, formatReport, scanSource, stripCode};

if (require.main === module) {
  const fs = require('node:fs'), path = require('node:path');
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf('--root');
  const root = path.resolve(rootIndex >= 0 && args[rootIndex + 1] ? args[rootIndex + 1] : path.resolve(__dirname, '..'));
  const result = analyzeScripts({fs, path, root});
  process.stdout.write(args.includes('--json') ? JSON.stringify(result, null, 2) + '\n' : formatReport(result));
  process.exitCode = result.exitCode;
}
