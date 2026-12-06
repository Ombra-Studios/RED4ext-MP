const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {discoverPlugins}=require('../tools/discover-plugins.cjs');

// Sentinel: discovered files must never be executed. Each fixture file throws if required/evaluated.
const POISON='(()=>{throw Error("executed")})()';
function fixture(files){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-mp-discover-'));
  for(const [rel,body] of Object.entries(files)){
    const p=path.join(root,rel);fs.mkdirSync(path.dirname(p),{recursive:true});
    if(body===null)fs.mkdirSync(p,{recursive:true});else fs.writeFileSync(p,body);
  }
  return root;
}
const cleanup=root=>fs.rmSync(root,{recursive:true,force:true});
const paths=list=>list.map(e=>e.path);

test('depth limit, flat files, invalid names, ignored stems and manifest precedence',()=>{
  const root=fixture({
    'plugins/alpha/server.js':POISON,'plugins/alpha/client.js':POISON,'plugins/alpha/helper.js':POISON,
    'plugins/alpha/deep/server.js':POISON,                 // depth 2: never reached
    'plugins/beta.server.js':POISON,'plugins/beta.client.js':POISON,
    'plugins/Bad Dir/server.js':POISON,'plugins/README.md':'x','plugins/stray.js':POISON,
    'plugins/skipme/server.js':POISON,
    'plugins/manual/server.js':POISON,'plugins/off/client.js':POISON
  });
  try{
    const manifest={ignored:['skipme'],server:[{path:'plugins/manual/server.js',config:{a:1}}],client:[{path:'plugins/off/client.js',enabled:false}]};
    const r=discoverPlugins({fs,path,root,manifest});
    assert.deepEqual(r.server,[{path:'plugins/manual/server.js',config:{a:1},source:'manifest'},
      {path:'plugins/alpha/server.js',config:{},source:'scan'},{path:'plugins/beta.server.js',config:{},source:'scan'}]);
    assert.deepEqual(paths(r.client),['plugins/alpha/client.js','plugins/beta.client.js']);
    const why=Object.fromEntries(r.skipped.map(s=>[s.path,s.reason]));
    assert.equal(why['plugins/off/client.js'],'disabled in plugins.json');
    assert.equal(why['plugins/alpha/deep'],'depth limit exceeded');
    assert.equal(why['plugins/Bad Dir'],'invalid plugin directory name');
    assert.equal(why['plugins/stray.js'],'unrecognized plugin file name');
    assert.equal(why['plugins/skipme/server.js'],'ignored');
    assert.equal(why['plugins/alpha/helper.js'],'not a plugin entry file'); // deliberate deviation: upstream takes any .dll
    assert.ok(!r.server.concat(r.client).some(e=>/deep|helper|skipme|off/.test(e.path)));
  }finally{cleanup(root);}
});

test('ignored parameter and manifest ignored also apply to manifest entries',()=>{
  const root=fixture({'plugins/a/server.js':POISON,'plugins/b.server.js':POISON});
  try{
    const r=discoverPlugins({fs,path,root,manifest:{server:[{path:'plugins/a/server.js'}]},ignored:['a','b']});
    assert.deepEqual(r.server,[]);
    assert.deepEqual(r.skipped,[{path:'plugins/a/server.js',reason:'ignored'},{path:'plugins/b.server.js',reason:'ignored'}]);
  }finally{cleanup(root);}
});

test('symlinks are skipped',t=>{
  const root=fixture({'plugins/real/server.js':POISON,'outside/server.js':POISON});
  try{
    try{
      fs.symlinkSync(path.join(root,'outside'),path.join(root,'plugins','linked'),'junction');
      fs.symlinkSync(path.join(root,'outside','server.js'),path.join(root,'plugins','real','client.js'),'file');
    }catch(e){t.skip('symlink creation not permitted: '+e.code);return;}
    const r=discoverPlugins({fs,path,root,manifest:null});
    assert.deepEqual(paths(r.server),['plugins/real/server.js']);assert.deepEqual(r.client,[]);
    const why=Object.fromEntries(r.skipped.map(s=>[s.path,s.reason]));
    assert.equal(why['plugins/linked'],'symlink skipped');assert.equal(why['plugins/real/client.js'],'symlink skipped');
    // A manifest pointing through a symlink is rejected like build.cjs's realpath check.
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:{server:[{path:'plugins/linked/server.js'}]}}),/Unsafe plugin file/);
  }finally{cleanup(root);}
});

test('manifest path safety and validation as tools/build.cjs',()=>{
  const root=fixture({'plugins/a/server.js':POISON,'secret.js':POISON});
  try{
    for(const p of ['plugins/../secret.js','../secret.js','plugins/a/missing.js','plugins/a','plugins/./a/server.js',5])
      assert.throws(()=>discoverPlugins({fs,path,root,manifest:{server:[{path:p}]}}),/Unsafe|Invalid/);
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:{server:[{path:'plugins/a/server.js'},{path:'plugins/a/server.js'}]}}),/Invalid module/);
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:{server:[{path:'plugins/a/server.js',config:[]}]}}),/configuration/);
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:{server:{}}}),/manifest/);
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:{ignored:'a'}}),/ignored/);
    assert.throws(()=>discoverPlugins({fs,path,root,manifest:[]}),/manifest/);
    assert.throws(()=>discoverPlugins({path,root}),/requires/);
  }finally{cleanup(root);}
});

test('missing plugins directory yields nothing',()=>{
  const root=fixture({'other.txt':'x'});
  try{assert.deepEqual(discoverPlugins({fs,path,root,manifest:null}),{server:[],client:[],skipped:[]});}
  finally{cleanup(root);}
});

test('repository plugins.json discovers the demo plugins without executing them',()=>{
  const root=path.join(__dirname,'..');
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'plugins.json'),'utf8'));
  const r=discoverPlugins({fs,path,root,manifest});
  assert.deepEqual(paths(r.server),['plugins/demo/server.js']);assert.equal(r.server[0].source,'manifest');
  assert.deepEqual(paths(r.client),['plugins/demo/client.js']);
});
