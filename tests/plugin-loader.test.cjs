const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
const core=vm.runInNewContext(src('named-hooks.js')+src('log-format.js')+src('core.js')+'\nRED4extMP',{console,setTimeout,clearTimeout});
const createPluginLoader=vm.runInNewContext('"use strict";\n'+src('plugin-loader.js')+'\ncreatePluginLoader',{console,Proxy,Promise});

// Known-answer constants from RED4ext.SDK include/RED4ext/Api: ApiVersion.hpp (COMPAT_0=0, V1=1),
// v1/Version.hpp (COMPAT_0_5_0 = 0.5.0; CURRENT = Version.hpp 1.0.0), v1/Runtime.hpp (INDEPENDENT = 0xFFFF x4,
// RED4EXT_V1_RUNTIME_VERSION_2_50 = 3.0.88.46235).
const values={ApiVersion:{MIN:0,MAX:1},SdkVersion:{CURRENT:'1.0.0',MINIMUM:'0.5.0'},
  RuntimeVersions:{INDEPENDENT:{major:65535,minor:65535,build:65535,revision:65535}}};
const V2_50={major:3,minor:0,build:88,revision:46235};
const validPluginId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
const compareSem=(a,b,standard=false)=>standard?core.versions.CompareRelease(a,b):core.versions.CompareSemVer(a,b);
function logger(){const l={warns:[],errors:[],infos:[]};l.warn=m=>l.warns.push(m);l.error=m=>l.errors.push(m);l.info=m=>l.infos.push(m);l.debug=()=>{};l.log=()=>{};return l;}
function make(opts={}){
  const log=opts.log||logger();
  const loader=createPluginLoader({side:'server',values,log,config:{plugins:{enabled:true,ignored:[]}},capabilities:{rpc:true,services:true,ecs:false},
    validPluginId,parseVersion:core.versions.ParseSemVer,compareSem,mpVersion:'0.1.10',...opts,log});
  return {loader,log};
}
const plugin=(id,deps=[],fn=()=>true,extra={})=>({Supports:()=>1,Query:()=>({id,author:'t',version:'1.0.0',sdk:'1.0.0',runtime:'independent',dependencies:deps,...extra}),Main:fn});
function boot(loader,modules,hooks={}){
  const {accepted,rejected}=loader.register(modules);
  const {ordered,skipped}=loader.order(accepted);
  const res=loader.loadAll(ordered,{makeSdk:e=>({id:e.info.id,onDispose:fn=>e.cleanups.push(fn)}),...hooks});
  return {accepted,rejected,ordered,skipped,...res};
}
// Loader values come from another vm realm; compare structurally via JSON.
const J=x=>JSON.parse(JSON.stringify(x)),eq=(a,b)=>assert.deepEqual(J(a),J(b));
const ids=list=>list.map(e=>e.id??e.info.id);

test('failing Main(Load) unloads only that plugin; dependents skipped, others continue',()=>{
  const seen=[];const {loader}=make();
  const rec=(h,r,s)=>{seen.push(h+r);return true;};
  const a=plugin('a',[],rec),b=plugin('b',['a'],(h,r,s)=>{seen.push(h+r);if(r===0){s.onDispose(()=>seen.push('b-cleanup'));return false;}return true;});
  const d=plugin('d',['b'],rec),c=plugin('c',[],rec);
  const failed=[];const res=boot(loader,[a,b,d,c],{onFailed:e=>failed.push(e.info.id)});
  eq(seen,['a0','b0','b1','b-cleanup','c0']);
  eq(ids(loader.getActivePlugins()),['a','c']);
  eq(failed,['b','d']);
  const inc=loader.getIncompatiblePlugins();
  assert.equal(inc.find(r=>r.id==='b').phase,'Load');assert.match(inc.find(r=>r.id==='b').reason,/Main\(Load\) failed: Main returned false/);
  assert.match(inc.find(r=>r.id==='d').reason,/dependency not active: b/);
  loader.unloadAll();eq(seen.slice(5),['c1','a1']);
});

test('throwing or async Main(Load) is a failure for that plugin only',()=>{
  const seen=[];const {loader,log}=make();
  const res=boot(loader,[plugin('x',[],(h,r)=>{seen.push(h+r);if(!r)throw Error('boom');}),plugin('y',[],(h,r)=>{seen.push(h+r);return r?true:Promise.reject(Error('late'));}),plugin('z',[],(h,r)=>{seen.push(h+r);})]);
  eq(seen,['x0','x1','y0','y1','z0']);
  eq(ids(res.loaded),['z']);
  assert.match(loader.getIncompatiblePlugins().find(r=>r.id==='y').reason,/synchronous/);
  assert.ok(log.errors.some(m=>/x Load: boom/.test(m)));
});

test('missing Supports: published contract (sdk/red4ext-mp.d.ts Supports?()) loads as API 1 with a warning',()=>{
  const dts=fs.readFileSync(path.join(__dirname,'..','sdk','red4ext-mp.d.ts'),'utf8');
  assert.match(dts,/Supports\?\(\)/); // pins the published contract this behavior follows
  const {loader,log}=make();const seen=[];
  const res=boot(loader,[{Query:()=>({id:'nosup',version:'1.0.0'}),Main:(h,r)=>{seen.push(h+r);return true;}},null,plugin('ok')]);
  eq(ids(res.loaded),['nosup','ok']);eq(seen,['nosup0']);
  assert.equal(res.accepted[0].apiVersion,1);assert.equal(res.accepted[0].assumedApi,true);
  assert.ok(log.warns.some(m=>/'nosup' does not export Supports; assuming RED4EXT_API_VERSION_1/.test(m)));
  const rej=loader.getRejected();
  assert.equal(rej.length,1);assert.equal(rej[0].reason,'not a plugin');assert.equal(rej[0].index,1);
  assert.equal(loader.getIncompatiblePlugins().length,0);
  // A module with neither Supports nor Query is still not a plugin.
  assert.equal(make().loader.register([{Main:()=>true}]).rejected[0].kind,'not-a-plugin');
  const bad=make().loader.register([{Supports:()=>1,Main:()=>true},{Supports:()=>1,Query:()=>({}),Main:5}]);
  eq(bad.rejected.map(r=>r.kind),['not-a-plugin','not-a-plugin']);
});

test('Supports range [RED4EXT_API_VERSION_1_COMPAT_0, RED4EXT_API_VERSION_1]',()=>{
  const {loader}=make();
  const mk=(id,s)=>({...plugin(id),Supports:s});
  const {accepted,rejected}=loader.register([mk('v0',()=>0),mk('v1',()=>1),mk('v2',()=>2),mk('vneg',()=>-1),mk('vstr',()=>'1'),mk('vthrow',()=>{throw Error('nope');}),mk('vasync',async()=>1)]);
  eq(ids(accepted),['v0','v1']);
  eq(rejected.map(r=>r.reason.slice(0,26)),['unsupported API version 2','unsupported API version -1','unsupported API version 1',"an exception occurred whil","an exception occurred whil"]);
  assert.ok(rejected.every(r=>r.phase==='Supports'&&r.kind==='incompatible'));
  assert.equal(accepted[0].apiVersion,0);
});

test('Query fill-in draft, exceptions and unknown fields',()=>{
  const {loader}=make({side:'client'});
  const fill={Supports:()=>1,Query(info){info.id='filled';info.name='Filled';info.author='me';info.version={major:1,minor:2,patch:3,prerelease:{type:3,number:1}};info.sdk={major:1,minor:0,patch:0};info.runtime=V2_50;},Main:()=>true};
  const thrower={...plugin('thrower'),Query:()=>{throw Error('query broke');}};
  const unknown={Supports:()=>1,Query(info){info.id='unk';info.version='1.0.0';info.color='red';},Main:()=>true};
  const define={Supports:()=>1,Query(info){Object.defineProperty(info,'extra',{value:1});},Main:()=>true};
  const del={Supports:()=>1,Query(info){delete info.name;},Main:()=>true};
  const asyncQ={Supports:()=>1,Query:async()=>({id:'aq',version:'1.0.0'}),Main:()=>true};
  const {accepted,rejected}=loader.register([fill,thrower,unknown,define,del,asyncQ,plugin('after')]);
  eq(ids(accepted),['filled','after']);
  const f=accepted[0].info;
  assert.equal(f.version,'1.2.3-rc.1');assert.equal(f.sdk,'1.0.0');eq({...f.runtime},V2_50);assert.equal(f.name,'Filled');
  assert.equal(Object.isFrozen(f),true);
  assert.match(rejected[0].reason,/query broke/);
  assert.match(rejected[1].reason,/Unknown PluginInfo field: color/);
  assert.match(rejected[2].reason,/Unknown PluginInfo field: extra/);
  assert.match(rejected[3].reason,/cannot be deleted/);
  assert.match(rejected[4].reason,/synchronous/);
  assert.ok(rejected.every(r=>r.phase==='Query'));
});

test('Query field validation',()=>{
  const {loader}=make();
  const q=(o)=>({Supports:()=>1,Query:()=>o,Main:()=>true});
  const {accepted,rejected}=loader.register([q({version:'1.0.0'}),q({id:'Bad',version:'1.0.0'}),q({id:'nov'}),q({id:'badv',version:'1.0'}),
    q({id:'badrt',version:'1.0.0',runtime:{major:70000,minor:0,build:0,revision:0}}),q({id:'badsdk',version:'1.0.0',sdk:{major:1,minor:0,patch:0,prerelease:{type:0,number:2}}}),
    q({id:'longname',version:'1.0.0',name:'x'.repeat(129)}),q({id:'selfdep',version:'1.0.0',dependencies:['selfdep']}),q({id:'dupdep',version:'1.0.0',dependencies:['a','a']}),
    q({id:'badrange',version:'1.0.0',dependencies:[{id:'a',minVersion:'2.0.0',maxVersionExclusive:'1.0.0'}]}),q({id:'badside',version:'1.0.0',side:'both'}),
    q({id:'noname',version:'1.0.0'})]);
  eq(ids(accepted),['noname']);assert.equal(accepted[0].info.name,'noname');assert.equal(accepted[0].info.author,'');
  eq(rejected.map(r=>r.reason.split(':')[0]),['missing id','invalid id','missing version','invalid version','invalid runtime','invalid sdk version','invalid name','plugin depends on itself','duplicate dependency','invalid dependency range','invalid side']);
});

test('SDK minimum 0.5.0 (RED4EXT_V1_SDK_VERSION_1_0_0_COMPAT_0_5_0), upstream CompareSemVer ordering',()=>{
  const {loader,log}=make();
  const s=(id,sdk)=>plugin(id,[],undefined,{sdk});
  const {accepted,rejected}=loader.register([s('old','0.4.0'),s('older','0.4.999'),s('min','0.5.0'),s('pre','0.5.0-alpha.1'),s('future','9.0.0'),s('missing',undefined)]);
  // Upstream CompareSemVerPrerelease compares type numerically (none=0 < alpha=1), so 0.5.0-alpha.1 >= 0.5.0.
  // Upstream has no upper bound on the plugin's SDK version (PluginSystem::Load only checks < MINIMUM_SDK_VERSION).
  eq(ids(accepted),['min','pre','future','missing']);
  assert.equal(accepted[3].info.sdk,'1.0.0');
  assert.ok(log.warns.some(m=>/PluginInfo\.sdk missing for 'missing'; assuming current/.test(m)));
  assert.ok(rejected.every(r=>r.phase==='Sdk'&&/RED4ext\.SDK >= 0\.5\.0/.test(r.reason)));
  eq(ids(rejected),['old','older']);
});

test('duplicate ids keep the first',()=>{
  const seen=[];const {loader}=make();
  const res=boot(loader,[plugin('a',[],(h,r)=>seen.push('first'+r)),plugin('a',[],(h,r)=>seen.push('second'+r))]);
  eq(seen,['first0']);assert.equal(res.rejected[0].reason,'duplicate plugin');assert.equal(res.rejected[0].index,1);
});

test('config: plugins.enabled=false loads nothing; ignored ids skipped',()=>{
  const seen=[];
  const off=make({config:{plugins:{enabled:false,ignored:[]}}}).loader;
  const r=boot(off,[plugin('a',[],()=>seen.push(1))]);
  assert.equal(seen.length,0);assert.equal(r.rejected[0].reason,'plugins disabled by config');assert.equal(off.getActivePlugins().length,0);
  const ign=make({config:{plugins:{enabled:true,ignored:['b']}}}).loader;
  const r2=boot(ign,[plugin('a'),plugin('b')]);
  eq(ids(r2.loaded),['a']);assert.equal(r2.rejected[0].reason,'ignored by config');assert.equal(ign.getIncompatiblePlugins().length,0);
  const def=make({config:null}).loader;assert.equal(def.snapshot().enabled,true);
  assert.throws(()=>make({config:{plugins:{enabled:'yes'}}}),/enabled/);
  assert.throws(()=>make({config:{plugins:{ignored:'b'}}}),/ignored/);
});

test('runtime: INDEPENDENT accepted, runtimeCheck false incompatible, unknown deferred',()=>{
  const calls=[];
  const {loader}=make({side:'client',runtimeCheck:f=>{calls.push(f);return f.build===88?{compatible:null}:{compatible:false,reason:'game 2.21'};}});
  const seen=[];const rec=(h,r)=>{seen.push(h+r);return true;};
  const res=boot(loader,[plugin('ind',[],rec),plugin('old',[],rec,{runtime:{major:3,minor:0,build:78,revision:57301}}),
    plugin('late',[],rec,{runtime:V2_50}),plugin('child',['late'],rec),plugin('grand',['child'],rec),plugin('other',['ind'],rec)]);
  assert.equal(calls.length,2);
  eq(ids(res.loaded),['ind','late','child','grand','other']);
  const old=res.rejected.find(r=>r.id==='old');assert.equal(old.phase,'Runtime');
  assert.match(old.reason,/is incompatible with the current patch\. The requested runtime of the plugin is 3\.0\.78\.57301 \(game 2\.21\)/);
  assert.equal(res.accepted.find(e=>e.info.id==='late').runtimePending,true);
  assert.equal(res.accepted.find(e=>e.info.id==='ind').runtimePending,false);
  eq(loader.deferRuntimeCheck(()=>null),{unloaded:[],pending:['late']});
  const out=loader.deferRuntimeCheck(f=>({compatible:false}));
  eq(out.unloaded,['grand','child','late']);
  eq(seen.slice(5),['grand1','child1','late1']);
  eq(ids(loader.getActivePlugins()),['ind','other']);
  assert.match(loader.getIncompatiblePlugins().find(r=>r.id==='child').reason,/dependency unloaded: late/);
  eq(loader.deferRuntimeCheck(()=>false),{unloaded:[],pending:[]});
});

test('runtime: no runtimeCheck means pending (client); compatible true clears pending',()=>{
  const {loader}=make({side:'client'});
  const res=boot(loader,[plugin('p',[],undefined,{runtime:V2_50})]);
  assert.equal(res.loaded[0].runtimePending,true);
  eq(loader.deferRuntimeCheck(()=>true),{unloaded:[],pending:[]});
  assert.equal(res.loaded[0].runtimePending,false);assert.equal(loader.getActivePlugins().length,1);
});

test('dependency ordering with per-plugin isolation',()=>{
  const {loader}=make();
  const mods=[plugin('top',['mid']),plugin('mid',['base']),plugin('base'),plugin('lonely',['ghost']),plugin('c1',['c2']),plugin('c2',['c1']),
    plugin('needc',['c1']),plugin('ver',[{id:'base',minVersion:'2.0.0'}]),plugin('free')];
  const {accepted}=loader.register(mods);
  const {ordered,skipped}=loader.order(accepted);
  eq(ids(ordered),['base','mid','top','free']);
  const why=Object.fromEntries(skipped.map(s=>[s.id,s.reason]));
  assert.equal(why.lonely,'missing dependency: ghost');
  assert.match(why.c1,/circular dependency/);assert.match(why.c2,/circular dependency/);
  assert.equal(why.needc,'dependency skipped: c1');
  assert.equal(why.ver,'incompatible dependency version: base (1.0.0)');
  assert.ok(loader.getIncompatiblePlugins().filter(r=>r.phase==='Dependencies').length===5);
});

test('getPlugin unknown handle -> null + one warning; requireHandle throws',()=>{
  const {loader,log}=make();boot(loader,[plugin('a')]);
  assert.equal(loader.getPlugin('a').info.id,'a');
  assert.equal(loader.getPlugin('nope'),null);assert.equal(loader.getPlugin('nope'),null);
  assert.equal(log.warns.filter(m=>/Could not find a plugin with handle nope/.test(m)).length,1);
  assert.equal(loader.getPlugin(42),null);
  assert.throws(()=>loader.requireHandle('nope'),/Invalid plugin handle/);
  assert.equal(loader.requireHandle('a').info.id,'a');
});

test('getPlugin works during Main(Load) like upstream m_plugins insertion',()=>{
  const {loader}=make();let during=null;
  boot(loader,[plugin('a',[],(h,r)=>{if(!r)during=loader.getPlugin(h)?.state;return true;})]);
  assert.equal(during,'loading');
});

test('unloadAll reverse, idempotent, cleanup errors reported not thrown',()=>{
  const seen=[],reports=[];
  const {loader}=make({report:(e,phase,err)=>reports.push(e.info.id+':'+phase+':'+err.message)});
  const mk=id=>plugin(id,[],(h,r,s)=>{seen.push(h+r);if(!r){s.onDispose(()=>seen.push(h+'-c1'));s.onDispose(()=>{throw Error('cleanup '+h);});}if(r&&h==='b')throw Error('unload b');return true;});
  boot(loader,[mk('a'),mk('b')]);
  loader.unloadAll();loader.unloadAll();
  eq(seen,['a0','b0','b1','b-c1','a1','a-c1']);
  eq(reports,['b:Unload:unload b','b:Dispose:cleanup b','a:Dispose:cleanup a']);
  assert.equal(loader.getActivePlugins().length,0);
  eq(loader.snapshot().plugins.map(p=>p.state),['unloaded','unloaded']);
});

test('plugin without Main export loads (upstream skips the call)',()=>{
  const {loader}=make();const m=plugin('nomain');delete m.Main;
  const res=boot(loader,[m]);eq(ids(res.loaded),['nomain']);loader.unloadAll();
});

test('side, capability and minRuntimeVersion recorded per plugin',()=>{
  const {loader}=make();
  const {accepted,rejected}=loader.register([plugin('cl',[],undefined,{side:'client'}),plugin('cap',[],undefined,{requiresCapabilities:['ecs']}),
    plugin('capx',[],undefined,{requiresCapabilities:['nope']}),plugin('mrv',[],undefined,{minRuntimeVersion:'0.2.0'}),plugin('ok',[],undefined,{requiresCapabilities:['rpc'],minRuntimeVersion:'0.1.8',side:'server'})]);
  eq(ids(accepted),['ok']);
  eq(rejected.map(r=>r.phase),['Side','Capabilities','Capabilities','Runtime']);
  const unk=make({mpVersion:null}).loader.register([plugin('m',[],undefined,{minRuntimeVersion:'0.1.0'})]);
  assert.match(unk.rejected[0].reason,/MP runtime version unknown/);
});

test('isStopped halts loading; unload during Main is respected',()=>{
  let stop=false;const seen=[];const {loader}=make();
  const res=boot(loader,[plugin('a',[],(h,r)=>{seen.push(h+r);if(!r)stop=true;return true;}),plugin('b',[],(h,r)=>seen.push(h+r))],{isStopped:()=>stop});
  eq(ids(res.loaded),['a']);eq(seen,['a0']);
  const l2=make().loader;
  const r2=boot(l2,[plugin('x',[],(h,r)=>{if(!r)l2.unloadAll();return true;}),plugin('y')]);
  eq(ids(r2.loaded),[]);assert.equal(l2.getActivePlugins().length,0);
});

test('incompatible list is capped at 256',()=>{
  const {loader}=make();
  loader.register(Array.from({length:300},(_,i)=>({...plugin('p'+i),Supports:()=>7})));
  assert.equal(loader.getIncompatiblePlugins().length,256);
});

test('makeSdkTable: exact v1 members, runtime accessor, extras after',()=>{
  let rt=null;
  const t=createPluginLoader.makeSdkTable({runtime:()=>rt,logger:{l:1},hooking:{h:1},gameStates:{g:1},scripts:{s:1},extras:{rpc:{r:1},side:'client'}});
  eq(Object.keys(t),['runtime','logger','hooking','gameStates','scripts','rpc','side']);
  assert.equal(t.runtime,null);rt={major:2,minor:2,patch:0};assert.equal(t.runtime.major,2);
  assert.ok(Object.isFrozen(t));
  assert.throws(()=>createPluginLoader.makeSdkTable({extras:{logger:1}}),/shadows/);
  const s=createPluginLoader.makeSdkTable({runtime:{major:1,minor:0,patch:0}});assert.equal(s.runtime.major,1);assert.equal(s.logger,null);
  assert.equal(make().loader.makeSdkTable,createPluginLoader.makeSdkTable);
});

test('no unwired App bootstrap or host gate ships: neither entry would call them',()=>{
  // App.cpp/ESystemType ordering and Image::IsCyberpunk are not ported (docs/PLUGIN-LOADER.md); the bundle must not carry them.
  for(const k of ['createLoaderApp','gate','ESystemType']){
    assert.equal(createPluginLoader[k],undefined,k);
    assert.equal(make().loader[k],undefined,k);
  }
  const root=path.join(__dirname,'..');
  for(const f of ['src/plugin-loader.js','src/server-entry.js','src/client-entry.js'])
    assert.doesNotMatch(fs.readFileSync(path.join(root,f),'utf8'),/createLoaderApp|isServer\(/,f);
});

test('constructor validation',()=>{
  assert.throws(()=>make({side:'both'}),/side/);
  assert.throws(()=>make({values:{ApiVersion:{MIN:2,MAX:1},SdkVersion:{CURRENT:'1.0.0'}}}),/ApiVersion/);
  assert.throws(()=>make({values:{ApiVersion:{MIN:0,MAX:1}}}),/SdkVersion/);
  assert.throws(()=>make({validPluginId:null}),/validators/);
  assert.throws(()=>make({runtimeCheck:5}),/runtimeCheck/);
  const l=make({values:{ApiVersion:{MIN:0,MAX:1},SdkVersion:{CURRENT:'1.0.0'}}}).loader;
  assert.equal(l.snapshot().sdk.minimum,'0.5.0');
  assert.throws(()=>l.register('x'),/array/);
  assert.throws(()=>l.loadAll([],{}),/loadAll/);
});

test('server: specific runtime without a confirming check is rejected (no game version on the server)',()=>{
  const {loader}=make();
  const {accepted,rejected}=loader.register([plugin('rt',[],undefined,{runtime:V2_50}),plugin('ind')]);
  eq(ids(accepted),['ind']);assert.equal(rejected[0].phase,'Runtime');
  assert.match(rejected[0].reason,/requests runtime 3\.0\.88\.46235 but the server has no game runtime/);
  const ok=make({runtimeCheck:()=>true}).loader.register([plugin('rt',[],undefined,{runtime:V2_50})]);
  eq(ids(ok.accepted),['rt']);assert.equal(ok.accepted[0].runtimePending,false);
});

test('getPlugin/requireHandle work during Main(Unload), as upstream PluginSystem::Unload',()=>{
  const {loader}=make();const during=[];
  const mk=id=>plugin(id,[],(h,r)=>{if(r===1){during.push(loader.getPlugin(h)?.state,loader.requireHandle(h).info.id);loader.unloadAll();}return true;});
  boot(loader,[mk('a')]);
  loader.unloadAll();
  eq(during,['unloading','a']);
  assert.equal(loader.getPlugin('a'),null);assert.throws(()=>loader.requireHandle('a'),/Invalid plugin handle/);
  eq(loader.snapshot().plugins.map(p=>p.state),['unloaded']);
  // Failed Main(Load): Main(Unload) also sees the plugin.
  const l2=make().loader;let seen=null;
  boot(l2,[plugin('f',[],(h,r)=>{if(r===1)seen=l2.getPlugin(h)?.state;return r===1;})]);
  assert.equal(seen,'unloading');assert.equal(l2.getActivePlugins().length,0);
});

test('dependencies resolve across register() batches',()=>{
  const {loader}=make();
  boot(loader,[plugin('a')]);
  const r=boot(loader,[plugin('b',[{id:'a',minVersion:'1.0.0'}]),plugin('c',[{id:'a',minVersion:'2.0.0'}]),plugin('d',['ghost'])]);
  eq(ids(r.loaded),['b']);
  const why=Object.fromEntries(r.skipped.map(s=>[s.id,s.reason]));
  assert.equal(why.c,'incompatible dependency version: a (1.0.0)');assert.equal(why.d,'missing dependency: ghost');
  const l2=make().loader;
  boot(l2,[plugin('x',[],()=>false)]);
  const r2=boot(l2,[plugin('y',['x'])]);
  assert.equal(r2.skipped[0].reason,'dependency not active: x');
});

test('ignored: static id skips before Supports/Query run; without it Supports/Query still run',()=>{
  const calls=[];
  const {loader}=make({config:{plugins:{enabled:true,ignored:['s','q']}}});
  const s={id:'s',Supports(){calls.push('s.Supports');throw Error('crash');},Query(){calls.push('s.Query');}};
  const q={Supports(){calls.push('q.Supports');return 1;},Query(){calls.push('q.Query');return {id:'q',version:'1.0.0'};}};
  const mism={...plugin('real'),id:'other'};
  const {accepted,rejected}=loader.register([s,q,mism]);
  eq(accepted,[]);eq(calls,['q.Supports','q.Query']);
  eq(rejected.map(r=>[r.id,r.reason]),[['s','ignored by config'],['q','ignored by config'],['real','static id does not match Query id']]);
  assert.equal(loader.register([{...plugin('z'),id:'Bad'}]).rejected[0].reason,'not a plugin: invalid static id');
});

test('Query result fields are read once (no time-of-check/time-of-use through getters)',()=>{
  const {loader}=make();let n=0,reads=0;
  const info={id:'g',version:'1.0.0',runtime:'independent',get side(){n++;return n===1?undefined:'client';},
    get minRuntimeVersion(){reads++;return reads===1?'0.0.1':'99.0.0';},
    dependencies:[{id:'dep',get minVersion(){reads++;return '1.0.0';}}]};
  const {accepted}=loader.register([plugin('dep'),{Supports:()=>1,Query:()=>info}]);
  eq(ids(accepted),['dep','g']);
  const g=accepted[1].info;assert.equal(g.side,'server');assert.equal(g.minRuntimeVersion,'0.0.1');
  assert.equal(n,1);assert.equal(reads,2);
  assert.equal(accepted[1].requirements[0].minVersion,'1.0.0');
  const thrower=loader.register([{Supports:()=>1,Query:()=>({get id(){throw Error('getter');}})}]);
  assert.match(thrower.rejected[0].reason,/an exception occurred while calling 'Query': getter/);
});
