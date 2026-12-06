const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
// Bundle source order per side. Pure modules and factories come before core.js, which calls them at
// createRuntime time. Every file is a plain list of top-level declarations; names must stay unique.
// hook-chains.js is intentionally not bundled (see docs/HOOKS-STATES-SCRIPTS.md): it would replace the
// tested one-override-per-method rule of named-hooks.js.
// v0.3.0: engine-layouts.js (its FlatValues feed game-natives.js), script-report-model.js, natives-classes.js and
// game-facades.js are factories or pure modules that core.js feature-detects; resource-depot.js is client only.
// native-classes.js (about 740 KiB of engine class metadata) is opt-in: RED4EXT_MP_NATIVE_CLASSES=1 puts it after native-enums.js.
const SHARED=['log-format.js','hashing.js','sdk-values.js','sdk-containers.js','native-enums.js','rtti-registry.js',
 'loader-config.js','plugin-logs.js','fault-journal.js','plugin-loader.js','game-state-system.js','script-registry.js',
 'engine-layouts.js','script-report-model.js','game-natives.js','natives-classes.js','game-facades.js','core.js','bridge.js'];
const SIDE_FIRST={server:['ecs.js','channel-files.js'],client:['named-hooks.js','resource-depot.js']};
function runtimeSources(side,{nativeClasses=false}={}){
 if(!Object.prototype.hasOwnProperty.call(SIDE_FIRST,side))throw Error('Invalid side: '+side);
 if(typeof nativeClasses!=='boolean')throw Error('nativeClasses must be boolean');
 const shared=nativeClasses?SHARED.flatMap(n=>n==='native-enums.js'?[n,'native-classes.js']:[n]):SHARED;
 return [...SIDE_FIRST[side],...shared];
}
const bundleSources=(side,opts)=>[...runtimeSources(side,opts),side+'-plugins.js',side+'-entry.js'];
// Optional data files read on the client with mp.resources.loadFile (https://docs.cyber.mp/reference/client/api/global/mpresources/).
// They must be declared in resource.toml file[] to reach clients (https://docs.cyber.mp/guides/resources/adding-resource-files/).
// They are packaged only when their generator was run (npm run gen:mpclasses / npm run archive-index, output under build/).
const DATA_FILES=Object.freeze({
 // mpclasses.json is derived from @cybermp/client-types (MIT): it must carry the package's full LICENSE text (licenseText).
 'mpclasses.json':{source:'build/mpclasses.json',check:j=>!!j&&j.format===2&&j.source==='@cybermp/client-types'&&j.version==='2.7.1'&&j.license==='MIT'&&Array.isArray(j.rows)&&mitNotice(j.licenseText)},
 'archive-index.json':{source:'build/archive-index.json',check:j=>!!j&&j.format===1&&j.kind==='red4ext-mp-archive-index'&&Array.isArray(j.archives)}
});
const mitNotice=t=>typeof t==='string'&&['Copyright (c) 2025 CyberMP and its contributors','Permission is hereby granted, free of charge','The above copyright notice and this permission notice shall be included in all'].every(p=>t.replace(/\s+/g,' ').includes(p));
const envFlag=(name,env=process.env)=>{const v=env[name];if(v===undefined||v===''||v==='0')return false;if(v==='1')return true;throw Error(name+' must be 0 or 1');};
module.exports={runtimeSources,bundleSources,DATA_FILES};

function build(){
const root=path.resolve(__dirname,'..');
const target=path.join(root,'resources/red4ext_mp');
const assetRoot=path.join(root,'assets');
const entries=JSON.parse(fs.readFileSync(path.join(root,'assets.json'),'utf8'));
if(!Array.isArray(entries))throw Error('assets.json must contain an array');
const allowed=/\.(archive|xl|tweak|yaml|yml|redscript|redscripts)$/i;
const safeAssets=new Set();
for(const entry of entries){
 if(typeof entry!=='string'||entry.includes('\\')||entry.split('/').some(s=>!s||s==='.'||s==='..')||!entry.startsWith('assets/')||!/^[a-zA-Z0-9_ .\/-]+$/.test(entry)||!allowed.test(entry))throw Error('Unsupported/unsafe asset: '+entry);
 if(safeAssets.has(entry))throw Error('Duplicate asset: '+entry);
 const src=path.join(root,entry);
 if(!fs.statSync(src).isFile()||!fs.realpathSync(src).startsWith(fs.realpathSync(assetRoot)+path.sep))throw Error('Invalid asset file: '+entry);
 safeAssets.add(entry);
}
const files=[...safeAssets];
// Opt-in data files (see DATA_FILES): validated before anything is written; the bundle learns which ones exist.
const dataFiles=new Map();
for(const [name,{source,check}] of Object.entries(DATA_FILES)){
 const src=path.join(root,source);
 if(!fs.existsSync(src))continue;
 if(fs.lstatSync(src).isSymbolicLink()||!fs.statSync(src).isFile())throw Error('Unsafe data file: '+source);
 const bytes=fs.readFileSync(src);
 if(bytes.length>16*1024*1024)throw Error('Data file too large: '+source);
 let json;try{json=JSON.parse(bytes.toString('utf8'));}catch(_){throw Error('Data file is not JSON: '+source);}
 if(!check(json))throw Error('Unexpected data file format: '+source);
 dataFiles.set(name,bytes);
}
const nativeClasses=envFlag('RED4EXT_MP_NATIVE_CLASSES');
const buildOptions={nativeClasses};
const packagedData=[...dataFiles.keys()];
const manifestFiles=[...files,...packagedData];
const manifest='server_script = "./server.js"\nclient_script = "./client.js"\nuse_game_natives = true\n'+(manifestFiles.length?'file = '+JSON.stringify(manifestFiles.map(x=>'./'+x))+'\n':'');
const pluginConfig=fs.existsSync(path.join(root,'plugins.json'))?JSON.parse(fs.readFileSync(path.join(root,'plugins.json'),'utf8')):{};
// Plugin discovery (tools/discover-plugins.cjs, adapted from PluginSystem::Startup): plugins.json entries first,
// then a depth-1 scan of plugins/. Without the tool (minimal copies of build.cjs) only plugins.json is used.
let discover=null;
try{discover=require('./discover-plugins.cjs').discoverPlugins;}catch(_){discover=null;}
let lists;
if(discover){
 lists=discover({fs,path,root,manifest:pluginConfig&&typeof pluginConfig==='object'&&!Array.isArray(pluginConfig)?pluginConfig:null});
 for(const s of lists.skipped)if(!/^disabled/.test(s.reason))console.warn('[build] plugin skipped: '+s.path+' ('+s.reason+')');
}else{
 lists={server:[],client:[]};
 for(const side of ['server','client']){
  const list=pluginConfig[side]||[];
  if(!Array.isArray(list))throw Error('Invalid plugin manifest: '+side);
  for(const entry of list){
   if(!entry||typeof entry!=='object'||Array.isArray(entry))throw Error('Invalid plugin manifest entry: '+side);
   if(entry.enabled===false)continue;
   lists[side].push({path:entry.path,config:entry.config??{}});
  }
 }
}
const allModules={}, outputs=new Map([['resource.toml',Buffer.from(manifest)]]);
for(const side of ['server','client']){
 const seen=new Set();allModules[side]=[];
 for(const entry of lists[side]){
  const p=entry.path;
  if(typeof p!=='string'||!/^plugins\/[a-zA-Z0-9_./-]+\.js$/.test(p)||p.split('/').some(v=>!v||v==='..'||v==='.')||seen.has(p))throw Error('Invalid module: '+p);
  const file=path.join(root,p),real=fs.realpathSync(file),base=fs.realpathSync(path.join(root,'plugins'))+path.sep;
  if(!real.startsWith(base)||!fs.statSync(file).isFile())throw Error('Unsafe plugin file: '+p);
  const source=fs.readFileSync(file,'utf8');
  const expression='('+source+'\n)';
  new vm.Script(expression,{filename:p});
  const cfg=entry.config??{};
  if(typeof cfg!=='object'||cfg===null||Array.isArray(cfg))throw Error('Invalid module configuration: '+p);
  allModules[side].push('plugins.push(Object.assign('+expression+',{config:'+JSON.stringify(cfg)+'}));');
  seen.add(p);
 }
}
for(const side of ['server','client']){
 const sources=bundleSources(side,{nativeClasses});
 const out='// Generated by tools/build.cjs\n(function(){\n"use strict";\nconst packagedAssets = '+JSON.stringify(files)+';\nconst packagedData = '+JSON.stringify(packagedData)+';\nconst buildOptions = '+JSON.stringify(buildOptions)+';\n'+sources.map(p=>fs.readFileSync(path.join(root,'src',p),'utf8')+(p===side+'-plugins.js'?'\n'+allModules[side].join('\n'):'')).join('\n')+'\n})();\n';
 new vm.Script(out,{filename:side+'.js'});
 outputs.set(side+'.js',Buffer.from(out));
}

// Validate everything before writing any bundle or asset. Do not delete unrelated files.
for(const entry of safeAssets)outputs.set(entry,fs.readFileSync(path.join(root,entry)));
for(const [name,bytes] of dataFiles)outputs.set(name,bytes);
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function checkedPath(rel){
 const dst=path.join(target,rel);let cursor=target;
 for(const segment of ['',...rel.split('/')]){
  if(segment)cursor=path.join(cursor,segment);
  if(fs.existsSync(cursor)&&fs.lstatSync(cursor).isSymbolicLink())throw Error('Unsafe output symlink: '+rel);
 }
 return dst;
}
const runtimeVersion=/const VERSION = "([^"]+)"/.exec(fs.readFileSync(path.join(root,'src/core.js'),'utf8'))?.[1];
if(!runtimeVersion)throw Error('Missing runtime version');
const packageFile=path.join(root,'package.json');
const version=fs.existsSync(packageFile)?JSON.parse(fs.readFileSync(packageFile,'utf8')).version:runtimeVersion;
if(version!==runtimeVersion)throw Error('Package/runtime version mismatch');
for(const rel of outputs.keys())checkedPath(rel);
for(const [rel,bytes] of outputs){const dst=checkedPath(rel);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,bytes);}
// A data file packaged by an earlier build but not generated now would be stale: remove it (only these known names).
for(const name of Object.keys(DATA_FILES)){if(!outputs.has(name)){const dst=checkedPath(name);if(fs.existsSync(dst))fs.rmSync(dst);}}
const info={version,files:[...outputs].map(([path,bytes])=>({path,size:bytes.length,sha256:hash(bytes)}))};
fs.writeFileSync(path.join(root,'build-info.json'),JSON.stringify(info,null,2)+'\n');
}
if(require.main===module)build();
