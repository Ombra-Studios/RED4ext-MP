#!/usr/bin/env node
// Build-time generator: compact MpClasses catalog for src/natives-classes.js, pinned to @cybermp/client-types@2.7.1.
// Input: out/game.d.ts of the official CyberMP client types (MIT, Copyright (c) 2025 CyberMP and its contributors).
// The catalog is a derived build artifact: it is NOT committed. Ship it as an opt-in asset or inject it lazily.
//
// Usage: node tools/gen-mpclasses-catalog.cjs [--input <game.d.ts>] [--package <package.json>] [--out <file.json>]
//                                            [--license <LICENSE>] [--no-fields] [--only Key1,Key2,...]
//   default input: node_modules/@cybermp/client-types/out/game.d.ts (devDependency), default output: stdout.
//   default license: the LICENSE file next to package.json. Its full MIT text (copyright line and permission notice)
//   is embedded as licenseText, because the catalog is a substantial portion of the package and reaches clients.
//   --only keeps the listed keys plus their parent chains (compact per-plugin allow-list); mod entries are refused.
//
// Catalog format 2 (format 1 had no mod marking and is refused by src/natives-classes.js):
//   {format:2, source:'@cybermp/client-types', version:'2.7.1', license:'MIT', notice, licenseText?, mods, subset, fields,
//    counts, rows} (licenseText is always present in CLI output; tools/build.cjs packages only catalogs that carry it)
//   rows[i] = [key, parent, kind, statics, fields, declName?]
//     key      MpClasses key (the property name on mp.game)
//     parent   row index of the parent class, or -1 (or the parent's declared name when it has no row)
//     kind     0 = `typeof X` entry (class object), 1 = instance-typed entry (system instance, never a constructor),
//              2 = mod-provided entry (Codeware/TweakXL/ArchiveXL, see MOD_CLASSES): refused at runtime; statics and
//              fields are dropped
//     statics  "Name/min/max/shapes;..." min/max argument counts over all overloads (max -1 = rest parameter),
//              shapes = '.'-joined distinct tuple lengths of the declared return types (0 = not a tuple). A leading
//              '!' marks a static that a mod adds to a vanilla class (refused at runtime).
//     fields   ','-joined own field names ('' when none or --no-fields)
//     declName declared class name when it differs from key (e.g. dotted Codeware keys)
//
// The 2.7.1 types do not record where a class comes from: they were generated from a game with mods loaded. Mod
// entries are therefore found by rules, never guessed: (1) every dotted key (redscript module namespaces such as
// Codeware.UI.*; vanilla script classes are not namespaced), (2) the pinned, cited MOD_CLASSES list, (3) every class
// that derives from a mod class, and for statics on vanilla classes (4) the pinned, cited MOD_STATICS list and (5) every
// static whose signature references a mod class. An undotted mod class that is in neither list nor derives from one
// cannot be told apart from a vanilla class with these types.
'use strict';
const fs = require('node:fs'), path = require('node:path');

const PIN = Object.freeze({name:'@cybermp/client-types', version:'2.7.1', license:'MIT'});
const NOTICE = 'Derived from @cybermp/client-types@2.7.1 out/game.d.ts (MIT, Copyright (c) 2025 CyberMP and its contributors)';
const KEY = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Mod sources, pinned to the commits whose files were read to build the two lists below.
const MOD_SOURCES = Object.freeze({
  cw:'https://github.com/psiberx/cp2077-codeware/tree/ed211b95ddf5a91b0bad8c0da21ba2887b6dcca4',
  txl:'https://github.com/psiberx/cp2077-tweak-xl/tree/4ba1ac07b7ae1d4a4a24749e28246833d35687c7',
  axl:'https://github.com/psiberx/cp2077-archive-xl/tree/341ebd5a9b6dca161197617e88834e56211fcc99'
});
// Classes a mod registers in RTTI (RTTI_DEFINE_CLASS in C++ or a native class in .reds): [source, path, names].
const MOD_CLASSES = Object.freeze([
  ['cw', 'src/App/Callback/', 'CallbackSystem CallbackSystemEvent CallbackSystemHandler CallbackSystemTarget'],
  ['cw', 'src/App/Callback/Events/', 'AxisInputEvent EntityBuilderEvent EntityComponentEvent EntityLifecycleEvent GameSessionEvent inkWidgetSpawnEvent KeyInputEvent ResourceEvent VehicleLightControlEvent'],
  ['cw', 'src/App/Callback/Targets/', 'ComponentTarget DynamicEntityTarget EntityTarget inkWidgetTarget InputTarget ResourceTarget StaticEntityTarget'],
  ['cw', 'src/App/Depot/', 'ResourceDepot ResourceHelper ResourceAsyncRef ResourceRef ResourceToken SoundBanksJson SoundBankEntry'],
  ['cw', 'src/App/Device/', 'ResetSecuritySystemNetwork'],
  ['cw', 'src/App/Engine/', 'JobGroup JobQueue'],
  ['cw', 'src/App/Entity/', 'EntityBuilderAppearanceWrapper EntityBuilderTemplateWrapper EntityBuilderWrapper'],
  ['cw', 'src/App/Facade.hpp', 'Codeware'],
  ['cw', 'src/App/Reflection/', 'Reflection ReflectionClass ReflectionBitfield ReflectionConst ReflectionEnum ReflectionFunc ReflectionMemberFunc ReflectionStaticFunc ReflectionProp ReflectionType'],
  ['cw', 'src/App/Scripting/', 'ScriptableService ScriptableServiceContainer ScriptableServiceContainerState StackTraceEntry'],
  ['cw', 'src/App/UI/', 'inkComponent inkKeyInputEvent inkLayerWrapper inkSystem'],
  ['cw', 'src/App/World/', 'CommunityEntryWrapper CommunityWrapper DynamicEntityEvent DynamicEntitySpec DynamicEntityState DynamicEntitySystem DynamicEntitySystemPS WorldNodeSetupWrapper OpenWorldActivityRequest OpenWorldActivityState OpenWorldSystem PopulationSpawnerWrapper StaticEntitySpec StaticEntitySystem WorldStateSystem'],
  ['txl', 'src/App/Tweaks/Executable/Scriptable/', 'TweakDBManager TweakDBBatch ScriptableTweak'],
  ['txl', 'scripts/TweakXL.reds', 'TweakXL'],
  ['axl', 'src/App/Facade.hpp', 'ArchiveXL'],
  ['axl', 'src/App/Extensions/PuppetState/System.hpp', 'PuppetStateSystem']
]);
// Statics a mod adds to vanilla classes (@addMethod in .reds or RTTI_EXPAND_CLASS in C++), by RTTI class name:
// [source, path, class, names]. Overloads cannot be split: a name the mod adds next to vanilla overloads (Show) is
// refused as a whole (fail closed).
const INK_REFS = 'Border Cache Canvas Circle Flex Grid HorizontalPanel Image Mask Rectangle ScrollArea Shape Text UniformGrid VerticalPanel Video VirtualCompound';
const MOD_STATICS = Object.freeze([
  ['cw', 'scripts/Depot/ResourceDepot.reds', 'ScriptGameInstance', 'GetResourceDepot'],
  ['cw', 'scripts/UI/inkSystem.reds', 'ScriptGameInstance', 'GetInkSystem'],
  ['cw', 'scripts/UI/inkSystemRequestsHandler.reds', 'ScriptGameInstance', 'GetSystemRequestsHandler'],
  ['cw', 'scripts/World/', 'ScriptGameInstance', 'GetDynamicEntitySystem GetOpenWorldSystem GetStaticEntitySystem GetWorldStateSystem'],
  ['cw', 'scripts/Engine/EngineTime.reds', 'EngineTime', 'GetFrequency FromTicks ToTicks'],
  ['cw', 'scripts/Entity/EntityID.reds', 'entEntityID', 'FromHash ToHash'],
  ['cw', 'scripts/Entity/PersistentID.reds', 'gamePersistentID', 'ForEntity ForComponent ToHash'],
  ['cw', 'scripts/Physics/TraceResult.reds', 'physicsTraceResult', 'GetHitObject GetHitEntity'],
  ['cw', 'scripts/UI/Core/inkWidgetLibraryReference.reds', 'inkWidgetLibraryReference', 'Create'],
  ['cw', 'scripts/UI/Core/inkWidgetRef.reds', 'inkWidgetReference', 'Create Set'],
  ...INK_REFS.split(' ').map(n => ['cw', 'scripts/UI/Core/inkWidgetRef.reds', 'ink' + n + 'WidgetReference', 'Create']),
  ['cw', 'scripts/UI/Popups/GenericMessageNotification.reds', 'GenericMessageNotification', 'Show ShowInput'],
  ['cw', 'src/App/Mesh/MeshAppearanceEx.hpp', 'meshMeshAppearance', 'SetMesh ResetMaterialCache'],
  ['cw', 'src/App/UI/inkWidgetLibraryEx.hpp', 'inkWidgetLibraryResourceWrapper', 'Create SetPath'],
  ['cw', 'src/App/Utils/TweakDBID.hpp', 'gamedataTDBIDHelper', 'FromNumber'],
  ['txl', 'scripts/TweakDBInterface.reds', 'gamedataTweakDBInterface', 'GetFlat GetRecord GetRecords GetRecordCount GetRecordByIndex GetRecordIDs']
]);
const modClassNames = () => new Set(MOD_CLASSES.flatMap(r => r[2].split(' ')));
function modStaticMap() {
  const m = new Map();
  for (const [, , cls, names] of MOD_STATICS) for (const n of names.split(' ')) (m.get(cls) || m.set(cls, new Set()).get(cls)).add(n);
  return m;
}

// Split at top-level commas, ignoring commas nested in <> () [] {}.
function splitTop(text) {
  const out = []; let depth = 0, cur = '';
  for (const ch of text) {
    if ('<([{'.includes(ch)) depth++;
    else if ('>)]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// Index of the ')' matching the '(' at `open`.
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}
// Element count of a tuple return type (`[ret, out1, ...]`, or `[out1, ...]` for a void method with outs per
// https://docs.cyber.mp/guides/client/overrides/#handling-methods-with-out-parameters); 0 for any other return type.
// The types do not say whether the first element is a return slot, so only the length is recorded.
function tupleLength(ret) {
  const r = ret.trim();
  if (!r.startsWith('[') || !r.endsWith(']')) return 0;
  let depth = 0;
  for (let i = 0; i < r.length; i++) {
    if ('<([{'.includes(r[i])) depth++;
    else if ('>)]}'.includes(r[i])) { depth--; if (depth === 0 && i !== r.length - 1) return 0; } // e.g. `[a, b][]`
  }
  return splitTop(r.slice(1, -1)).length;
}
// Type names referenced by a signature, parameter names removed.
function typeRefs(rest) {
  return new Set(rest.replace(/([A-Za-z_$][A-Za-z0-9_$]*)\??\s*:/g, ':').match(/[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/g) || []);
}
function signature(rest) {
  const open = rest.indexOf('(');
  const close = open < 0 ? -1 : closing(rest, open);
  if (close < 0) throw Error('Unbalanced signature: ' + rest);
  const params = splitTop(rest.slice(open + 1, close));
  const tail = rest.slice(close + 1).trim();
  if (!tail.startsWith(':') || !tail.endsWith(';')) throw Error('Unexpected signature tail: ' + rest);
  let min = 0, max = 0;
  for (const p of params) {
    if (p.startsWith('...')) { max = -1; continue; }
    if (max >= 0) max++;
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*\?\s*:/.test(p)) min = max < 0 ? min : max;
  }
  return {min, max, shape:tupleLength(tail.slice(1, -1))};
}

function parse(text) {
  const lines = text.split(/\r?\n/);
  const classes = new Map(); // declared name -> {parent, statics: Map, fields: []}
  const entries = [];        // [key, declName, kind]
  let cur = null, inMp = false;
  for (const line of lines) {
    let m;
    if (inMp) {
      if (line === '}') { inMp = false; continue; }
      if (!line.trim()) continue;
      m = /^    "([^"]+)": (typeof )?([A-Za-z_][A-Za-z0-9_]*);$/.exec(line);
      if (!m) throw Error('Unexpected MpClasses line: ' + line);
      if (!KEY.test(m[1])) throw Error('Unexpected MpClasses key: ' + m[1]);
      entries.push([m[1], m[3], m[2] ? 0 : 1]);
      continue;
    }
    if (cur) {
      if (line === '}') { cur = null; continue; }
      if (!line.trim()) continue;
      if ((m = /^    static "([^"]+)"(\(.*)$/.exec(line))) {
        if (!IDENT.test(m[1])) continue; // only plain identifiers are callable through ExecuteStaticFunction
        const s = signature(m[2]);
        const prev = cur.statics.get(m[1]);
        const refs = typeRefs(m[2]);
        if (!prev) cur.statics.set(m[1], {min:s.min, max:s.max, shapes:new Set([s.shape]), refs});
        else {
          prev.min = Math.min(prev.min, s.min);
          prev.max = prev.max < 0 || s.max < 0 ? -1 : Math.max(prev.max, s.max);
          prev.shapes.add(s.shape);
          for (const r of refs) prev.refs.add(r);
        }
        continue;
      }
      if ((m = /^    "([^"]+)"\??: [^(].*;$/.exec(line))) { if (IDENT.test(m[1])) cur.fields.push(m[1]); continue; }
      if (/^    "[^"]+"\(.*;$/.test(line)) continue; // instance method: reached through ExecuteFunction on an instance
      throw Error('Unexpected class member line: ' + line);
    }
    if ((m = /^export class ([A-Za-z_][A-Za-z0-9_]*)(?: extends ([A-Za-z_][A-Za-z0-9_]*))? \{$/.exec(line))) {
      if (classes.has(m[1])) throw Error('Duplicate class: ' + m[1]);
      cur = {parent:m[2] || null, statics:new Map(), fields:[]};
      classes.set(m[1], cur);
      continue;
    }
    if (line === 'export interface MpClasses {') { inMp = true; continue; }
  }
  if (!entries.length) throw Error('MpClasses interface not found');
  return {classes, entries};
}

// Mod classes (declared names) by rules 1-3 of the header: dotted keys, MOD_CLASSES and their descendants.
function modClasses(classes, entries) {
  const listed = modClassNames(), mod = new Set();
  for (const [key, decl] of entries) if (key.includes('.')) mod.add(decl);
  for (const n of listed) if (classes.has(n)) mod.add(n);
  for (let grew = true; grew;) {
    grew = false;
    for (const [d, c] of classes) if (!mod.has(d) && c.parent !== null && mod.has(c.parent)) { mod.add(d); grew = true; }
  }
  return mod;
}

// only: optional list of MpClasses keys; their parent chains are added so inherited fields still resolve.
function build(text, {fields = true, only = null, licenseText = null} = {}) {
  if (licenseText !== null) checkLicense(licenseText);
  const {classes, entries} = parse(text);
  const rowOf = new Map(), byKey = new Map();
  entries.forEach(([key, decl], i) => {
    if (byKey.has(key)) throw Error('Duplicate MpClasses key: ' + key);
    byKey.set(key, i);
    if (!classes.has(decl)) throw Error('MpClasses entry without class declaration: ' + key);
    if (!rowOf.has(decl)) rowOf.set(decl, i);
  });
  const mod = modClasses(classes, entries);
  const modKeys = new Set(entries.filter(([, decl]) => mod.has(decl)).map(([key]) => key));
  const modStatic = modStaticMap();
  // Rules 4 and 5: pinned list, or a signature that references a mod class (by declared name or dotted key).
  const isModStatic = (decl, name, st) => modStatic.get(decl)?.has(name) || [...st.refs].some(r => mod.has(r) || modKeys.has(r));
  let pick = null;
  if (only !== null) {
    if (!Array.isArray(only) || !only.length) throw Error('Expected a non-empty --only list');
    pick = new Set();
    for (const key of only) {
      if (!byKey.has(key)) throw Error('Unknown MpClasses key: ' + key);
      if (modKeys.has(key)) throw Error('Mod-provided MpClasses entry refused (only vanilla script classes): ' + key);
      for (let i = byKey.get(key); i !== undefined && !pick.has(i);) {
        pick.add(i);
        const p = classes.get(entries[i][1]).parent;
        i = p === null ? undefined : rowOf.get(p);
      }
    }
  }
  const index = new Map();
  entries.forEach((_, i) => { if (!pick || pick.has(i)) index.set(i, index.size); });
  let statics = 0, systems = 0, mods = 0, modStatics = 0;
  const rows = entries.filter((_, i) => index.has(i)).map(([key, decl, kind]) => {
    const c = classes.get(decl);
    const parent = c.parent === null ? -1 : rowOf.has(c.parent) ? index.get(rowOf.get(c.parent)) : c.parent;
    if (mod.has(decl)) { mods++; const row = [key, parent, 2, '', '']; if (decl !== key) row.push(decl); return row; }
    if (kind) systems++;
    const st = [...c.statics].map(([n, s]) => {
      const marked = isModStatic(decl, n, s);
      if (marked) modStatics++;
      return (marked ? '!' : '') + n + '/' + s.min + '/' + s.max + '/' + [...s.shapes].sort((a, b) => a - b).join('.');
    }).join(';');
    statics += c.statics.size;
    const row = [key, parent, kind, st, fields ? c.fields.join(',') : ''];
    if (decl !== key) row.push(decl);
    return row;
  });
  return {format:2, source:PIN.name, version:PIN.version, license:PIN.license, notice:NOTICE,
    ...(licenseText !== null ? {licenseText} : {}), mods:Object.values(MOD_SOURCES), subset:!!pick, fields:!!fields,
    counts:{entries:rows.length, classes:rows.length - systems - mods, systems, mods, statics, modStatics}, rows};
}

// Fail closed unless the input belongs to the pinned, MIT-licensed package version.
function checkPackage(pkg) {
  if (!pkg || pkg.name !== PIN.name) throw Error('Expected ' + PIN.name + ' package.json');
  if (pkg.version !== PIN.version) throw Error('Catalog is pinned to ' + PIN.name + '@' + PIN.version + ', got ' + pkg.version);
  if (pkg.license !== PIN.license) throw Error('Unexpected license for ' + PIN.name + ': ' + pkg.license);
  return true;
}

// MIT requires the copyright notice and the permission notice in copies or substantial portions: both must be present.
const MIT_PHRASES = Object.freeze(['Copyright (c) 2025 CyberMP and its contributors', 'Permission is hereby granted, free of charge',
  'The above copyright notice and this permission notice shall be included in all', 'THE SOFTWARE IS PROVIDED "AS IS"']);
function checkLicense(text) {
  if (typeof text !== 'string' || text.length > 16384) throw Error('Expected the MIT LICENSE text of ' + PIN.name);
  const flat = text.replace(/\s+/g, ' ');
  for (const p of MIT_PHRASES) if (!flat.includes(p)) throw Error('LICENSE of ' + PIN.name + ' lacks: ' + p);
  return true;
}

function main(argv) {
  const opt = {input:null, pkg:null, out:null, license:null, fields:true, only:null};
  const value = i => { const v = argv[i]; if (typeof v !== 'string' || !v.length || v.startsWith('--')) throw Error('Missing value for ' + argv[i - 1]); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input') opt.input = value(++i);
    else if (a === '--package') opt.pkg = value(++i);
    else if (a === '--out') opt.out = value(++i);
    else if (a === '--license') opt.license = value(++i);
    else if (a === '--no-fields') opt.fields = false;
    else if (a === '--only') opt.only = value(++i).split(',').map(s => s.trim()).filter(Boolean);
    else throw Error('Unknown argument: ' + a);
  }
  const base = path.join(process.cwd(), 'node_modules', '@cybermp', 'client-types');
  const input = opt.input || path.join(base, 'out', 'game.d.ts');
  const pkgFile = opt.pkg || (opt.input ? path.join(path.dirname(path.dirname(input)), 'package.json') : path.join(base, 'package.json'));
  checkPackage(JSON.parse(fs.readFileSync(pkgFile, 'utf8')));
  const licenseText = fs.readFileSync(opt.license || path.join(path.dirname(pkgFile), 'LICENSE'), 'utf8');
  const catalog = build(fs.readFileSync(input, 'utf8'), {fields:opt.fields, only:opt.only, licenseText});
  const json = JSON.stringify(catalog);
  if (opt.out) {
    // Link-safe: inside the project (default build/mpclasses.json) no folder or target may be a link or junction.
    require('./safe-write.cjs').writeFileSafe({fs, path, root:path.resolve(__dirname, '..'), file:path.resolve(opt.out), data:json});
    console.error('[gen-mpclasses-catalog] ' + catalog.counts.entries + ' entries (' + catalog.counts.systems + ' systems, ' + catalog.counts.mods + ' mod entries refused, ' + catalog.counts.statics + ' statics, ' + catalog.counts.modStatics + ' mod statics refused), ' + Buffer.byteLength(json) + ' bytes -> ' + opt.out);
  } else process.stdout.write(json + '\n');
  return catalog;
}

module.exports = {build, parse, checkPackage, checkLicense, MIT_PHRASES, signature, tupleLength, typeRefs, PIN, MOD_SOURCES, MOD_CLASSES, MOD_STATICS};
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error('[gen-mpclasses-catalog] ' + e.message); process.exit(1); }
}
