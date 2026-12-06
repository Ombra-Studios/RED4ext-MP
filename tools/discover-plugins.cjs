// Build-time plugin discovery adapted from RED4ext PluginSystem::Startup (src/dll/Systems/PluginSystem.cpp):
// depth limit 1 under plugins/ and ignored stems skipped, as upstream.
// Deliberate deviations (stricter than upstream): upstream follows working directory symlinks and skips only broken
// ones; here every symlink is skipped. Upstream takes any .dll at depth 0-1; here only plugins/<id>/server.js,
// plugins/<id>/client.js and plugins/<id>.<side>.js are entry files, and other .js files are reported in `skipped`.
// Discovered files are only stat'ed; they are never required, read as code or executed here.
'use strict';
const ID=/^[a-z][a-z0-9_-]{0,63}$/;
const FLAT=/^([a-z][a-z0-9_-]{0,63})\.(server|client)\.js$/;
const SIDES=['server','client'];

function discoverPlugins({fs,path,root,manifest=null,ignored=[]}){
  if(!fs||!path||typeof root!=='string')throw Error('discoverPlugins requires fs, path and root');
  if(manifest!==null&&(typeof manifest!=='object'||Array.isArray(manifest)))throw Error('Invalid plugin manifest');
  const extra=manifest?.ignored??[];
  if(!Array.isArray(extra)||extra.some(x=>typeof x!=='string')||!Array.isArray(ignored)||ignored.some(x=>typeof x!=='string'))throw Error('Invalid ignored list');
  const ignore=new Set([...ignored,...extra]);
  const out={server:[],client:[],skipped:[]};
  const pluginsDir=path.join(root,'plugins');
  let base=null;
  try{if(fs.lstatSync(pluginsDir).isDirectory())base=fs.realpathSync(pluginsDir)+path.sep;}catch(_){}
  const skip=(p,reason)=>out.skipped.push({path:p,reason});
  // Same path rules as tools/build.cjs, widened to allow the flat '<id>.<side>.js' form.
  function safe(rel){
    if(typeof rel!=='string'||!/^plugins\/[a-zA-Z0-9_.\/-]+\.js$/.test(rel)||rel.split('/').some(v=>!v||v==='..'||v==='.'))return false;
    if(!base)return false;
    const file=path.join(root,rel);
    try{
      if(fs.lstatSync(file).isSymbolicLink())return false;
      return fs.realpathSync(file).startsWith(base)&&fs.statSync(file).isFile();
    }catch(_){return false;}
  }
  const stemOf=rel=>{const s=rel.split('/');return s.length===2?s[1].replace(/\.(server|client)\.js$|\.js$/,''):s[1];};
  const listed=new Set();
  for(const side of SIDES){
    const list=manifest?.[side]??[];
    if(!Array.isArray(list))throw Error('Invalid plugin manifest: '+side);
    for(const entry of list){
      if(!entry||typeof entry!=='object'||Array.isArray(entry))throw Error('Invalid plugin manifest entry: '+side);
      const p=entry.path;
      if(typeof p!=='string'||listed.has(p))throw Error('Invalid module: '+p);
      listed.add(p);
      if(entry.enabled===false){skip(p,'disabled in plugins.json');continue;}
      if(!safe(p))throw Error('Unsafe plugin file: '+p);
      if(ignore.has(stemOf(p))){skip(p,'ignored');continue;}
      const cfg=entry.config??{};
      if(typeof cfg!=='object'||cfg===null||Array.isArray(cfg))throw Error('Invalid module configuration: '+p);
      out[side].push({path:p,config:cfg,source:'manifest'});
    }
  }
  if(!base)return out;
  const add=(rel,side,stem)=>{
    if(listed.has(rel))return; // plugins.json takes precedence, including enabled:false
    if(ignore.has(stem))return skip(rel,'ignored');
    if(!safe(rel))return skip(rel,'unsafe path');
    out[side].push({path:rel,config:{},source:'scan'});
  };
  const read=dir=>{try{return fs.readdirSync(dir).sort();}catch(_){return null;}};
  const lstat=p=>{try{return fs.lstatSync(p);}catch(_){return null;}};
  for(const name of read(pluginsDir)||[]){
    const rel='plugins/'+name,full=path.join(pluginsDir,name),st=lstat(full);
    if(!st){skip(rel,'unreadable entry');continue;}
    if(st.isSymbolicLink()){skip(rel,'symlink skipped');continue;}
    if(st.isFile()){
      if(!name.endsWith('.js'))continue;
      const m=FLAT.exec(name);
      if(!m){skip(rel,'unrecognized plugin file name');continue;}
      add(rel,m[2],m[1]);continue;
    }
    if(!st.isDirectory())continue;
    if(!ID.test(name)){skip(rel,'invalid plugin directory name');continue;}
    const inner=read(full);
    if(!inner){skip(rel,'unreadable entry');continue;}
    for(const child of inner){
      const crel=rel+'/'+child,cst=lstat(path.join(full,child));
      if(!cst){skip(crel,'unreadable entry');continue;}
      if(cst.isSymbolicLink()){skip(crel,'symlink skipped');continue;}
      if(cst.isDirectory()){skip(crel,'depth limit exceeded');continue;}
      if(!cst.isFile())continue;
      const side=child==='server.js'?'server':child==='client.js'?'client':null;
      if(side)add(crel,side,name);
      else if(child.endsWith('.js'))skip(crel,'not a plugin entry file');
    }
  }
  return out;
}

module.exports={discoverPlugins};

if(require.main===module){
  const fs=require('node:fs'),path=require('node:path');
  const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
  const file=path.join(root,'plugins.json');
  const manifest=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
  process.stdout.write(JSON.stringify(discoverPlugins({fs,path,root,manifest}),null,2)+'\n');
}
