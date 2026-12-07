// v0.2.0/v0.3.0 integration: core.js wired to the loader, SDK modules, log sinks, fault journal, server game states and the
// v0.3.0 modules (natives-classes, game-facades, engine-layouts, resource-depot, script-report-model).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {runtimeSources}=require('../tools/build.cjs');
const project=path.resolve(__dirname,'..');
const src=n=>fs.readFileSync(path.join(project,'src',n),'utf8');
const load=(side,ctx={})=>vm.runInNewContext(runtimeSources(side).map(src).join('\n')+
  '\n({core:RED4extMP,createLoaderConfig,createLoaderPaths,createPluginLogs,createFaultJournal})',{console,setTimeout,clearTimeout,...ctx});
const j=x=>JSON.parse(JSON.stringify(x));
const quiet={debug(){},info(){},warn(){},error(){},log(){}};
const P=(id,extra={},main=()=>true)=>({Supports:()=>1,Query:()=>({id,version:'1.0.0',author:'test',sdk:'1.0.0',runtime:'independent',...extra}),Main:main});
// The default game version probe uses new mp.game.inkMenuScenario() (absent from clientMp, so it fails there); tests pass
// the embedder option gameVersionProbes over a synthetic getter. The Codeware GetSystemRequestsHandler getter is never called.
const PROBE=[['GetVersionSource','GetGameVersion']];
function clientMp(game={},extra={}){
  const stages={},hooks={};
  const mp={game:{onTweak:f=>stages.onTweak=f,onInit:f=>stages.onInit=f,onGameLoaded:f=>stages.onGameLoaded=f,
    override:(c,m,f)=>hooks[c+'.'+m]=f,observeAfter:(c,m,f)=>hooks[c+'.'+m]=f,...game},...extra};
  return {mp,stages,hooks,all(){stages.onTweak();stages.onInit();stages.onGameLoaded();}};
}
function fakeTimers(){
  const timers=new Map();let n=0;
  return {setTimeout:f=>{timers.set(++n,f);return n;},clearTimeout:id=>{timers.delete(id);},
    run(){const list=[...timers];timers.clear();for(const [,f] of list)f();},get size(){return timers.size;}};
}
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-int-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};

test('Sdk table keeps the v1 members and exposes the SDK modules', () => {
  const {core}=load('server');let sdk;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})]});rt.start();
  try{
    assert.equal(core.VERSION,'0.3.1');
    assert.ok(Object.isFrozen(sdk));
    for(const k of ['runtime','logger','hooking','gameStates','scripts'])assert.ok(k in sdk,k);
    assert.equal(sdk.runtime,'CyberMP');assert.equal(sdk.runtimeVersion,null);assert.equal(sdk.runtimeFileVer,null);assert.equal(sdk.host,'CyberMP');assert.equal(sdk.runtimeInfo.gameVersionStatus,'unavailable');
    assert.equal(sdk.hashing.CName.Hash('None'),'0');
    assert.equal(sdk.hashing.namePool.capabilities.hostReverseLookup,false);
    assert.equal(sdk.values.ApiVersion.LATEST,1);
    assert.equal(sdk.containers.DynArray([1,2]).Size(),2);
    assert.equal(sdk.containers.createJobQueue,undefined);assert.equal(sdk.containers.createFileStreamFactory,undefined);
    assert.ok(sdk.nativeEnums.has('AIArgumentType'));
    assert.equal(sdk.rttiSystem.scope,'mp-local');
    assert.equal(sdk.natives.side,'server');assert.throws(()=>sdk.natives.ExecuteGlobalFunction('GetPlayer'),/client-only/);
    assert.equal(sdk.fileStreams,null);
    const c=sdk.capabilities;
    assert.equal(c.hashing,true);assert.equal(c.containers,true);assert.equal(c.rttiSystem,true);assert.equal(c.gameVersion,false);
    assert.equal(c.serverTicks,true);assert.equal(c.serverGameStates,true);assert.equal(c.fileLogs,false);
    // v0.3.0 modules on the server: pure parts work, game-facing parts deny, the depot is not bundled.
    assert.equal(sdk.natives.TweakDB.GetDefaultFlatValue('Bool').value,false);
    assert.throws(()=>sdk.natives.ExecuteStaticFunction('Vector4','EmptyVector'),/client-only/);
    assert.throws(()=>sdk.natives.GetClass('Vector4'),/client-only/);assert.throws(()=>sdk.natives.New('Vector4'),/client-only/);
    assert.throws(()=>sdk.scripting.Stack.CStack('Vector4'),/client-only/);
    assert.throws(()=>sdk.scripting.Stack.CStackFrame(),/CStackFrame unavailable/);
    assert.equal(sdk.scripting.ScriptReport.Create().HasErrors(),false);
    assert.throws(()=>sdk.scripting.Scripted.CreateScriptedClass(),/CreateScripted unavailable/);
    assert.equal(sdk.facades.side,'server');assert.throws(()=>sdk.facades.physics.Trace(),/client-only/);
    assert.equal(sdk.facades.physics.FIELDS.length,12);
    assert.equal(sdk.engineLayouts.LocKey.Create(5).primaryKey,'5');
    assert.equal(sdk.resourceDepot,null);assert.equal(sdk.nativeClasses,null);
    for(const k of ['classCatalog','staticCalls','constructors','scriptStack','physicsTrace','engineTerminate','archiveIndex','nativeClasses','localizedText'])assert.equal(c[k],false,k);
    assert.equal(c.engineLayouts,true);assert.equal(c.scriptReport,true);
    assert.equal(rt.diagnostics().mpClasses.provided,false);
  }finally{rt.stop();}
});

// Synthetic format-2 MpClasses catalog (same row format as tools/gen-mpclasses-catalog.cjs; no upstream text).
const CATALOG={format:2,source:'@cybermp/client-types',version:'2.7.1',license:'MIT',notice:'test',subset:true,fields:true,rows:[
  ['Vector4',-1,0,'EmptyVector/0/0/0','x,y,z,w'],['ScriptGameInstance',-1,0,'GetSplit/1/1/2',''],['TweakDBManager',-1,2,'','']]};
test('client: MpClasses catalog, game facades, depot and layouts are wired into the Sdk', () => {
  const {core}=load('client');
  function V4(x,y,z,w){this.x=x;this.y=y;this.z=z;this.w=w;}
  V4.EmptyVector=()=>new V4(0,0,0,0);
  const env=clientMp({Vector4:V4,ScriptGameInstance:{GetSplit:n=>[n,n*2]},TweakDBManager:{SetFlat:()=>{throw Error('must not be reached');}}},
    {resources:{getCurrentName:()=>'red4ext_mp',loadFile:()=>''}});
  let sdk,loads=0;
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})],assets:[],
    mpClassesCatalog:()=>{loads++;return JSON.stringify(CATALOG);}});
  rt.start();
  try{
    assert.equal(loads,1); // validated once at start (preload), before the flags are published
    const c=sdk.capabilities;
    assert.equal(c.classCatalog,true);assert.equal(c.staticCalls,true);assert.equal(c.constructors,true);assert.equal(c.scriptStack,true);
    assert.equal(c.engineTerminate,false);assert.equal(c.archiveIndex,true);
    assert.equal(sdk.natives.GetClass('Vector4').kind,'class'); // metadata: no stage needed
    assert.throws(()=>sdk.natives.ExecuteStaticFunction('Vector4','EmptyVector'),/Game stage not ready/);
    env.all();
    assert.equal(sdk.natives.ExecuteStaticFunction('Vector4','EmptyVector').w,0);
    assert.deepEqual([...sdk.natives.ExecuteStaticFunction('ScriptGameInstance','GetSplit',3)],[3,6]);
    assert.equal(sdk.natives.New('Vector4',{x:2},[1,1,1,1]).x,2);
    assert.throws(()=>sdk.natives.ExecuteStaticFunction('TweakDBManager','SetFlat','a',1),/Mod-provided MpClasses entry refused/);
    assert.throws(()=>sdk.natives.New('Vector4',{q:1}),/Unknown field Vector4.q/);
    const st=sdk.scripting.Stack.CStack('ScriptGameInstance',[4]);
    assert.equal(sdk.scripting.Stack.Execute(st,'GetSplit'),true);assert.deepEqual([...st.result],[4,8]);
    assert.equal(sdk.natives.TweakDB.GetDefaultFlatValue('Quaternion').value.r,1);
    assert.equal(sdk.facades.side,'client');assert.equal(sdk.facades.gameengine.GetEngineState(),3);
    assert.throws(()=>sdk.facades.gameengine.Terminate(),/Terminate disabled/);
    assert.throws(()=>sdk.resourceDepot.LoadIndex('a'),/Archive index file empty or unreadable/);
    assert.equal(sdk.resourceDepot.UseIndex('a',{format:1,kind:'red4ext-mp-archive-index',hash:'x',archives:[],entries:[]}),0);
    assert.equal(rt.diagnostics().mpClasses.loaded,true);
  }finally{rt.stop();}
  assert.throws(()=>sdk.natives.GetClass('Vector4'),/inactive|stopped/);
  assert.equal(rt.diagnostics().mpClasses.loaded,false);
});

test('client: a rejected or missing MpClasses catalog leaves the class flags false and the calls throw', () => {
  const {core}=load('client');
  for(const catalog of [null,()=>JSON.stringify({...CATALOG,format:1}),()=>JSON.stringify({...CATALOG,rows:[['TweakXL',-1,0,'Reload/0/0/0','']]})]){
    const env=clientMp({Vector4:function(){}});let sdk;const warns=[];
    const rt=core.createRuntime({side:'client',mp:env.mp,log:{...quiet,warn:m=>warns.push(m)},plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})],mpClassesCatalog:catalog});
    rt.start();env.all();
    try{
      for(const k of ['classCatalog','staticCalls','constructors'])assert.equal(sdk.capabilities[k],false,k);
      assert.throws(()=>sdk.natives.ExecuteStaticFunction('Vector4','EmptyVector'),catalog?/MpClasses catalog|Invalid MpClasses/:/MpClasses catalog unavailable/);
      assert.equal(warns.length,catalog?1:0);
    }finally{rt.stop();}
  }
  assert.throws(()=>core.createRuntime({side:'client',mp:clientMp().mp,log:quiet,plugins:[],allowTerminate:'yes'}),/allowTerminate must be boolean/);
});

test('isolation: a failing plugin is unloaded alone and its dependents are skipped', () => {
  const {core}=load('server');const seen=[];
  const rec=id=>(h,r)=>{seen.push(h+r);return id!=='b'||r!==0?true:false;};
  const plugins=[P('a',{},rec('a')),P('b',{},rec('b')),P('c',{dependencies:['b']},rec('c')),P('d',{},rec('d')),
    {Supports:()=>2,Query:()=>({id:'e',version:'1.0.0'})},P('f',{dependencies:['missing']})];
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins,isolatePlugins:true});
  rt.start();
  try{
    assert.deepEqual(seen,['a0','b0','b1','d0']);
    assert.deepEqual(j(rt.list().map(p=>p.id)),['a','d']);
    const inc=rt.diagnostics().incompatible;
    assert.ok(inc.some(x=>x.id==='b'&&x.phase==='Load'));
    assert.ok(inc.some(x=>x.id==='c'&&/dependency not active: b/.test(x.reason)));
    assert.ok(inc.some(x=>x.phase==='Supports'));
    assert.ok(inc.some(x=>x.id==='f'&&/missing dependency/.test(x.reason)));
    assert.equal(rt.diagnostics().plugins.find(p=>p.id==='b').state,'failed');
    assert.ok(rt.diagnostics().faults.some(f=>f.plugin==='b'&&f.phase==='Load'));
  }finally{rt.stop();}
  assert.deepEqual(seen.slice(-2),['d1','a1']);
});

test('strict mode (default) keeps throwing from createRuntime', () => {
  const {core}=load('server');
  assert.throws(()=>core.createRuntime({side:'server',mp:{},log:quiet,plugins:[{Supports:()=>2,Query:()=>({id:'x',version:'1.0.0'})}]}),/unsupported API version/);
});

test('loader config: plugins.ignored and plugins.enabled', () => {
  const {core}=load('server');const seen=[];
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,loaderConfig:{plugins:{enabled:true,ignored:['b']}},
    plugins:[P('a',{},h=>seen.push(h)),P('b',{},h=>seen.push(h)),Object.assign(P('c',{},h=>seen.push(h)),{id:'c'})]});
  rt.start();rt.stop();
  assert.deepEqual(seen,['a','c','c','a']);
  assert.ok(rt.diagnostics().rejected.some(r=>r.id==='b'&&r.kind==='ignored'));
  const off=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,loaderConfig:{plugins:{enabled:false,ignored:[]}},plugins:[P('a')]});
  off.start();assert.equal(off.list().length,0);off.stop();
});

test('server GameStates run the StateSystem port on setTimeout ticks', () => {
  const timers=fakeTimers();const {core}=load('server',timers);const trace=[];let k=0;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[P('a',{},(h,r,s)=>{if(r)return;
    assert.equal(s.gameStates.Add(h,0,{OnEnter:()=>trace.push('E0'),OnExit:()=>trace.push('X0')}),true);
    s.gameStates.Add(h,2,{OnEnter:()=>trace.push('E2'),OnUpdate(){trace.push('U2');return ++k>=2;},OnExit:()=>trace.push('X2')});
    s.gameStates.Add(h,3,{OnEnter:()=>trace.push('E3')});
  })]});
  rt.start();
  assert.deepEqual(trace,['E0','X0','E2']);
  timers.run();timers.run();timers.run();
  assert.deepEqual(trace,['E0','X0','E2','U2','U2']);
  assert.equal(timers.size,0);
  rt.stop();
  assert.deepEqual(trace,['E0','X0','E2','U2','U2','X2','E3']);
});

test('v1 Hooking: original holder and Detach by target', () => {
  const {core}=load('client');const env=clientMp();let sdk;const holder={};
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins:[P('a',{},(h,r,s)=>{if(r)return;sdk=s;
    assert.ok(s.hooking.Attach(h,{className:'C',methodName:'M',mode:'override'},(self,x)=>holder.call(x)+1,holder));
    assert.throws(()=>s.hooking.Attach(h,{className:'C',methodName:'N',mode:'after'},()=>{}, {}),/only available for override/);
  })]});
  rt.start();env.stages.onInit();
  try{
    assert.equal(env.hooks['C.M']({},5,x=>x*2),11);
    assert.throws(()=>holder.call(1),/only callable during the hooked call/);
    assert.equal(sdk.hooking.Detach('a',{className:'C',methodName:'M',mode:'override'}),true);
    assert.equal(holder.call,null);
    assert.equal(env.hooks['C.M']({},5,x=>x*2),10);
    assert.equal(sdk.hooking.Detach('a',{className:'C',methodName:'M'}),false);
    assert.throws(()=>sdk.hooking.Detach('a',123),/Address-based Detach unavailable/);
  }finally{rt.stop();}
});

test('client defers the runtime check to onGameLoaded and unloads a mismatching plugin', () => {
  const {core}=load('client');
  const env=clientMp({ScriptGameInstance:{GetVersionSource:()=>({GetGameVersion:()=>'2.50'})}});
  const seen=[];let sdk;
  const plugins=[
    P('match',{runtime:{major:3,minor:0,build:88,revision:46235}},(h,r,s)=>{if(!r){sdk=s;s.gameStates.on('onGameLoaded',()=>seen.push('match'));}}),
    P('old',{runtime:{major:3,minor:0,build:76,revision:64179}},(h,r,s)=>{seen.push('old'+r);if(!r)s.gameStates.on('onGameLoaded',()=>seen.push('old loaded'));})];
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins,isolatePlugins:true,gameVersionProbes:PROBE});
  rt.start();
  try{
    assert.equal(rt.list().length,2);assert.equal(sdk.runtime,'CyberMP');assert.equal(sdk.runtimeVersion,null);assert.equal(sdk.runtimeFileVer,null);
    env.all();
    assert.deepEqual(seen,['old0','old1','match']);
    assert.deepEqual(j(rt.list().map(p=>p.id)),['match']);
    // sdk.runtime keeps the v0.1 string; upstream v1 Sdk::runtime (SemVer*, Runtime.hpp rule 2.50 -> 2.5.0) is runtimeVersion;
    // the FileVer the loader compares is runtimeFileVer.
    assert.deepEqual(j(sdk.runtimeVersion),{major:2,minor:5,patch:0,prerelease:{type:0,number:0}});
    assert.ok(Object.isFrozen(sdk.runtimeVersion));
    assert.deepEqual({...sdk.runtimeFileVer},{major:3,minor:0,build:88,revision:46235});
    assert.equal(sdk.host,'CyberMP');assert.equal(sdk.runtime,'CyberMP');
    assert.equal(rt.diagnostics().plugins.find(p=>p.id==='old').state,'incompatible');
    assert.ok(rt.diagnostics().incompatible.some(x=>x.id==='old'&&x.phase==='Runtime'));
    assert.deepEqual(j(rt.diagnostics().sessionEvents.map(e=>e.name)),['onTweak','onInit','onGameLoaded']);
  }finally{rt.stop();}
});

test('client hotfix build: sdk.runtimeVersion stays null (no documented product SemVer), runtimeFileVer is exact', () => {
  const {core}=load('client');
  const env=clientMp({ScriptGameInstance:{GetVersionSource:()=>({GetGameVersion:()=>'1.63 Hotfix 1'})}});let sdk;
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})],gameVersionProbes:PROBE});
  rt.start();
  try{
    env.all();
    assert.equal(sdk.runtimeVersion,null);assert.equal(sdk.runtime,'CyberMP');
    assert.deepEqual({...sdk.runtimeFileVer},{major:3,minor:0,build:72,revision:54038});
    assert.equal(sdk.runtimeInfo.gameVersionStatus,'resolved');
  }finally{rt.stop();}
  const failed=clientMp();let s2;
  const rt2=core.createRuntime({side:'client',mp:failed.mp,log:quiet,plugins:[P('b',{},(h,r,s)=>{if(!r)s2=s;})]});
  rt2.start();
  try{failed.all();assert.equal(s2.runtime,'CyberMP');assert.equal(s2.runtimeVersion,null);assert.equal(s2.runtimeFileVer,null);assert.equal(s2.runtimeInfo.gameVersionStatus,'failed');}
  finally{rt2.stop();}
});

test('RTTI register callbacks run once after every Main(Load): register phase, then post-register, in order', () => {
  const {core}=load('server');const trace=[];const sdks={};
  const rtti=(id,extra={})=>P(id,extra,(h,r,s)=>{
    if(r){trace.push('unload:'+h);return;}
    sdks[h]=s;trace.push('main:'+h);
    const api=s.rttiSystem;
    assert.equal(api.AddPostRegisterCallback(()=>trace.push('post:'+h)),true);
    assert.equal(api.AddRegisterCallback(()=>{trace.push('reg:'+h);if(h==='b')api.RegisterType({kind:'enum',name:'BColor',size:1,members:[{name:'Red',value:0}]});}),true);
    assert.equal(api.RTTIRegistrator.Add(()=>trace.push('reg2:'+h),()=>trace.push('post2:'+h)),true);
    if(h==='b')api.AddRegisterCallback(()=>{throw Error('register boom');});
    if(h==='c')return false; // failed Main(Load): its pending callbacks are dropped with its cleanups
  });
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,plugins:[rtti('a'),rtti('b',{dependencies:['a']}),rtti('c')]});
  assert.deepEqual(trace,[]);
  rt.start();
  try{
    assert.deepEqual(trace,['main:a','main:b','main:c','unload:c',
      'reg:a','reg2:a','reg:b','reg2:b','post:a','post2:a','post:b','post2:b']);
    const d=rt.diagnostics();
    assert.equal(d.rttiSystem.sealed,true);assert.equal(d.rttiSystem.pendingCallbacks,0);
    assert.ok(d.errors.some(e=>e.plugin==='b'&&e.phase==='RTTIRegister'&&/register boom/.test(e.message)));
    assert.ok(d.faults.some(f=>f.plugin==='b'&&f.phase==='RTTIRegister'));
    assert.ok(sdks.a.rttiSystem.GetEnum('BColor'),'type registered inside a register callback is visible');
    // After seal, a new callback runs immediately (documented), exactly once.
    trace.length=0;
    assert.equal(sdks.a.rttiSystem.AddRegisterCallback(()=>trace.push('late-reg')),true);
    assert.equal(sdks.b.rttiSystem.RTTIRegistrator.Add(null,()=>trace.push('late-post')),true);
    assert.deepEqual(trace,['late-reg','late-post']);
  }finally{rt.stop();}
  assert.deepEqual(trace.slice(-2),['unload:b','unload:a']);
});

test('RTTI seal: strict runtime that fails Main(Load) never runs the callbacks', () => {
  const {core}=load('server');const trace=[];
  const plugins=[P('a',{},(h,r,s)=>{if(!r)s.rttiSystem.AddRegisterCallback(()=>trace.push('reg:a'));}),P('b',{},()=>false)];
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins});
  assert.throws(()=>rt.start(),/Plugin load failed: b/);
  assert.deepEqual(trace,[]);assert.equal(rt.stopped,true);
});

test('server rejects a game-specific runtime because no game version exists there', () => {
  const {core}=load('server');
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,plugins:[P('x',{runtime:{major:3,minor:0,build:88,revision:46235}})]});
  rt.start();assert.equal(rt.list().length,0);assert.ok(rt.diagnostics().incompatible.some(x=>x.phase==='Runtime'));rt.stop();
});

test('server log sinks write per-plugin files; the fault journal records failures', t => {
  const dir=tmp(t);const m=load('server');
  const paths=m.createLoaderPaths({side:'server',path,root:dir});
  const config=m.createLoaderConfig().defaults();
  const out={...quiet,lines:[],info(x){this.lines.push(x);}};
  const sinks=m.createPluginLogs({side:'server',config,console:out,fs,path,paths});
  const faults=m.createFaultJournal({side:'server',sink:sinks.loader,fs,path,paths});
  const rt=m.core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,sinks,faults,plugins:[
    P('ok',{},(h,r,s)=>{if(!r){s.logger.Info(h,'salut');s.logger.Trace(h,'filtrat');}}),P('bad',{},()=>{throw Error('boom');})]});
  rt.start();
  assert.equal(rt.diagnostics().capabilities.fileLogs,true);
  rt.stop();sinks.close();
  const files=fs.readdirSync(paths.logs);
  const okFile=files.find(f=>/^ok-.*\.log$/.test(f));assert.ok(okFile,files.join(','));
  const text=fs.readFileSync(path.join(paths.logs,okFile),'utf8');
  assert.match(text,/\[info {4}\] \[ok\] salut/);assert.doesNotMatch(text,/filtrat/);
  assert.ok(files.some(f=>f.startsWith('red4ext_mp.loader-')));
  assert.ok(out.lines.some(l=>l.includes('[RED4ext-MP/server/ok] salut')));
  assert.ok(faults.list().some(f=>f.plugin==='bad'&&f.phase==='Load'&&f.message==='boom'));
});

test('scripts feed the global script registry; ref-type conflicts across plugins are visible', () => {
  const {core}=load('server');let a,b;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,assets:['assets/a.redscripts'],plugins:[P('a',{},(h,r,s)=>{if(!r)a=s;}),P('b',{},(h,r,s)=>{if(!r)b=s;})]});
  rt.start();
  try{
    assert.equal(a.scripts.Add('a','assets/a.redscripts'),true);
    assert.deepEqual(j(a.scripts.ListScripts()),[{plugin:'a',path:'assets/a.redscripts'}]);
    a.scripts.RegisterNeverRefType('Shared');b.scripts.RegisterMixedRefType('Shared');
    assert.equal(a.scripts.GetRegisteredType('Shared'),'neverRef');
    assert.equal(a.scripts.GetGlobalRefType('Shared'),'conflict');
    assert.deepEqual(j(rt.diagnostics().scripts.conflicts),['Shared']);
  }finally{rt.stop();}
  assert.equal(rt.diagnostics().scripts.scripts.length,0);
});

test('job queues run on the server timer and stop at unload', () => {
  const timers=fakeTimers();const {core}=load('server',timers);let q;const ran=[];
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r){q=s.jobs.CreateQueue(h);q.Dispatch(()=>ran.push(1));}})]});
  rt.start();
  timers.run();
  assert.deepEqual(ran,[1]);
  rt.stop();
  assert.equal(q.IsStopped(),true);
});

test('client job queue uses one-shot setTick and RegisterNativeFunction shares the override slot', () => {
  const {core}=load('client');const ticks=new Map();let n=0;
  const env=clientMp({},{setTick:f=>{ticks.set(++n,f);return n;},clearTick:id=>ticks.delete(id)});
  let sdk;const ran=[];
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r){sdk=s;
    s.jobs.CreateQueue(h).Dispatch(()=>ran.push('job'));
    s.natives.RegisterClassFunction({className:'Npc',methodName:'Speak',impl:(self,x)=>x+1});
  }})]});
  rt.start();
  try{
    for(const f of [...ticks.values()])f();
    assert.deepEqual(ran,['job']);assert.equal(ticks.size,0);
    env.stages.onInit();
    assert.equal(env.hooks['Npc.Speak']({},1,()=>0),2);
    assert.throws(()=>sdk.hooking.Override('Npc','Speak',()=>0),/already registered/);
  }finally{rt.stop();}
});

test('packaged server writes config.toml and plugin log files in a real Node process', t => {
  const dir=tmp(t);
  for(const name of ['src','tools','plugins','assets'])fs.cpSync(path.join(project,name),path.join(dir,name),{recursive:true});
  for(const name of ['assets.json','package.json','plugins.json'])fs.copyFileSync(path.join(project,name),path.join(dir,name));
  execFileSync(process.execPath,['tools/build.cjs'],{cwd:dir});
  const boot="global.mp={events:{on(n,f){if(n==='resourceStop')global.stop=f;},onClient(){}},exports(){}};require('./resources/red4ext_mp/server.js');global.stop();";
  const output=execFileSync(process.execPath,['-e',boot],{cwd:dir,encoding:'utf8'});
  assert.match(output,/Using the following configuration/);
  const base=path.join(dir,'data','red4ext_mp');
  assert.match(fs.readFileSync(path.join(base,'config.toml'),'utf8'),/^version = 0$/m);
  const logs=fs.readdirSync(path.join(base,'logs'));
  assert.ok(logs.some(f=>/^mp_core-.*\.log$/.test(f)),logs.join(','));
  assert.ok(logs.some(f=>/^red4ext_mp\.loader-.*\.log$/.test(f)));
});

test('without gameVersionProbes and without inkMenuScenario the Codeware getter is never called and specific-runtime plugins stay pending', () => {
  const {core}=load('client');let touched=0;
  const env=clientMp({ScriptGameInstance:{GetSystemRequestsHandler:()=>{touched++;return {GetGameVersion:()=>'2.50'};}}});
  assert.throws(()=>core.createRuntime({side:'client',mp:env.mp,log:quiet,gameVersionProbes:'x'}),/gameVersionProbes must be an array/);
  assert.throws(()=>core.createRuntime({side:'client',mp:env.mp,log:quiet,gameVersionProbes:[['GetSystemRequestsHandler','GetGameVersion']]}),/Mod-provided getter refused/);
  let sdk;
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,isolatePlugins:true,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})]});
  rt.start();
  try{
    env.all();
    assert.equal(touched,0);
    assert.equal(sdk.runtimeInfo.gameVersionStatus,'failed');assert.equal(sdk.runtimeFileVer,null);
    assert.equal(rt.diagnostics().gameVersion.capabilities.gameVersion,false);
  }finally{rt.stop();}
});

test('default version probe: new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion() after onGameLoaded', () => {
  const {core}=load('client');let touched=0,scenarios=0;
  const handler={GetGameVersion:()=>'2.31',ExitGame(){},IsGamePaused:()=>false};
  const env=clientMp({inkMenuScenario:function inkMenuScenario(){scenarios++;this.GetSystemRequestsHandler=()=>handler;},
    ScriptGameInstance:{GetSystemRequestsHandler:()=>{touched++;return handler;}}},{setTick:()=>1,clearTick(){}});
  let sdk;
  const plugins=[P('a',{},(h,r,s)=>{if(!r)sdk=s;}),P('old',{runtime:{major:3,minor:0,build:76,revision:64179}})];
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,isolatePlugins:true,plugins});
  rt.start();
  try{
    env.stages.onTweak();env.stages.onInit();
    assert.equal(scenarios,0,'no host access before the world loads');
    assert.equal(sdk.runtimeVersion,null);
    env.stages.onGameLoaded();
    assert.equal(sdk.runtimeInfo.gameVersionStatus,'resolved');
    assert.deepEqual(j(sdk.runtimeVersion),{major:2,minor:3,patch:1,prerelease:{type:0,number:0}});
    assert.deepEqual(j(sdk.runtimeFileVer),{major:3,minor:0,build:80,revision:51928});
    assert.equal(rt.diagnostics().plugins.find(p=>p.id==='old').state,'incompatible');
    assert.equal(touched,0,'the Codeware getter is never called');
    assert.equal(sdk.capabilities.engineTerminate,false,'allowTerminate is off by default');
    assert.equal(sdk.capabilities.pauseEvents,true);
  }finally{rt.stop();}
});

test('a plugin unloaded by the deferred runtime check releases its observer', () => {
  const {core}=load('client');const installed=[];let calls=0;
  const env=clientMp({observeBefore:(c,m,f)=>installed.push(f),ScriptGameInstance:{GetVersionSource:()=>({GetGameVersion:()=>'2.50'})}});
  const plugins=[P('old',{runtime:{major:3,minor:0,build:76,revision:64179}},(h,r,s)=>{if(!r)s.hooking.ObserveBefore('C','M',()=>calls++);})];
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins,isolatePlugins:true,gameVersionProbes:PROBE});
  rt.start();
  try{
    env.stages.onTweak();env.stages.onInit();
    assert.equal(installed.length,1);installed[0]({});assert.equal(calls,1);
    env.stages.onGameLoaded();
    assert.equal(rt.diagnostics().plugins.find(p=>p.id==='old').state,'incompatible');
    installed[0]({});
    assert.equal(calls,1,'observer of an unloaded plugin no longer fires');
  }finally{rt.stop();}
});

test('a plugin that fails Main(Load) frees its override for the next plugin, installed at onInit', () => {
  const {core}=load('client');const env=clientMp();let bErr=null;const holder={};
  const plugins=[
    P('a',{},(h,r,s)=>{if(!r){s.hooking.Override('C','M',()=>'a');s.hooking.Attach(h,{className:'C',methodName:'N',mode:'override'},()=>holder.call(),holder);return false;}}),
    P('b',{},(h,r,s)=>{if(!r){try{s.hooking.Override('C','M',(self,x,next)=>'b'+next(x));}catch(e){bErr=e.message;}}})];
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins,isolatePlugins:true,gameVersionProbes:PROBE});
  rt.start();
  try{
    assert.deepEqual(j(rt.list().map(p=>p.id)),['b']);
    assert.equal(bErr,null);
    assert.equal(holder.call,null,'original holder of the unloaded plugin is cleared');
    env.stages.onTweak();env.stages.onInit();
    assert.equal(env.hooks['C.M']({},1,x=>x+1),'b2');
    assert.equal(env.hooks['C.N'],undefined,'the unloaded plugin\'s pending override was never installed');
  }finally{rt.stop();}
});

test('hooks over the per-plugin limit are refused, never silently untracked', () => {
  const {core}=load('client');const env=clientMp({observeBefore(){}});let sdk;
  const rt=core.createRuntime({side:'client',mp:env.mp,log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})],gameVersionProbes:PROBE});
  rt.start();
  try{
    for(let i=0;i<1024;i++)sdk.hooking.ObserveBefore('C','M'+i,()=>{});
    assert.throws(()=>sdk.hooking.ObserveBefore('C','X',()=>{}),/Hook limit reached/);
    assert.equal(sdk.hooking.Detach('a',{className:'C',methodName:'M1023'}),true);
    sdk.hooking.ObserveBefore('C','X',()=>{});
  }finally{rt.stop();}
});

test('sdk.fileStreams refuses to write after the plugin is unloaded or the resource stops', t => {
  const dir=tmp(t);const {core}=load('server');let keptA,keptB,writer;
  const root=path.join(dir,'streams');
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,streams:{fs,path,root},plugins:[
    P('a',{},(h,r,s)=>{if(!r){keptA=s.fileStreams;writer=keptA.Open('w.bin','write');}}),
    P('b',{},(h,r,s)=>{if(!r){keptB=s.fileStreams;return false;}})]});
  rt.start();
  assert.deepEqual(j(rt.list().map(p=>p.id)),['a']);
  assert.throws(()=>keptB.Open('x.bin','write'),/Plugin inactive or resource stopped/);
  assert.equal(fs.existsSync(path.join(root,'b','x.bin')),false);
  const ok=keptA.Open('ok.bin','write');ok.ReadWrite(new Uint8Array([1]),1);assert.equal(ok.Close(),true);
  assert.ok(fs.existsSync(path.join(root,'a','ok.bin')));
  rt.stop();
  assert.throws(()=>keptA.Open('y.bin','write'),/Plugin inactive or resource stopped/);
  writer.ReadWrite(new Uint8Array([1,2]),2);
  assert.throws(()=>writer.Flush(),/Plugin inactive or resource stopped/);
  assert.throws(()=>writer.Close(),/Plugin inactive or resource stopped/);
  assert.equal(writer.IsClosed(),true);
  assert.equal(fs.existsSync(path.join(root,'a','y.bin')),false);
  assert.equal(fs.existsSync(path.join(root,'a','w.bin')),false);
});

test('each plugin has its own CNamePool: Clear and the quota never touch another plugin', () => {
  const {core}=load('server');let a,b;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[P('a',{},(h,r,s)=>{if(!r)a=s;}),P('b',{},(h,r,s)=>{if(!r)b=s;})]});
  rt.start();
  const keep=a.hashing.namePool;
  const h=keep.Add('Shared');
  b.hashing.namePool.Clear();
  assert.equal(keep.Get(h),'Shared');
  assert.equal(b.hashing.namePool.Get(h),null);
  for(let i=0;i<4096;i++)b.hashing.namePool.Add('n'+i);
  assert.throws(()=>b.hashing.namePool.Add('more'),/NamePool full/);
  assert.equal(typeof keep.Add('stillFine'),'string');
  rt.stop();
  assert.throws(()=>keep.Get(h),/Plugin inactive or resource stopped/);
});

test('scripts.Add returns the global registry verdict at its limit', () => {
  const assets=Array.from({length:1025},(_,i)=>'assets/s'+i+'.redscripts');
  const {core}=load('server');let sdk;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,assets,plugins:[P('a',{},(h,r,s)=>{if(!r)sdk=s;})]});
  rt.start();
  try{
    for(let i=0;i<1024;i++)assert.equal(sdk.scripts.Add('a',assets[i]),true);
    assert.equal(sdk.scripts.Add('a',assets[1024]),false);
    assert.equal(rt.diagnostics().scripts.scripts.length,1024);
  }finally{rt.stop();}
});

test('a plugin fault is printed once on the packaged server (journal line only)', t => {
  const dir=tmp(t);const m=load('server');
  const paths=m.createLoaderPaths({side:'server',path,root:dir});
  const config=m.createLoaderConfig().defaults();
  const out={...quiet,errs:[],error(x){this.errs.push(x);}};
  const log={...quiet,errs:out.errs,error(x){this.errs.push(x);}};
  const sinks=m.createPluginLogs({side:'server',config,console:out,fs,path,paths});
  const faults=m.createFaultJournal({side:'server',sink:sinks.loader,fs,path,paths});
  const rt=m.core.createRuntime({side:'server',mp:{},log,isolatePlugins:true,sinks,faults,plugins:[P('bad',{},()=>{throw Error('boom');})]});
  rt.start();rt.stop();sinks.close();
  const lines=out.errs.filter(l=>/boom/.test(l));
  assert.equal(lines.length,2,lines.join('\n'));
  assert.ok(lines.every(l=>/Defect plugin bad \((Load|Unload)\)/.test(l)));
  assert.equal(rt.diagnostics().errors.length,2);
});

test('server runtime: a plugin cannot run another plugin\'s RTTI function without a dependency', () => {
  const {core}=load('server');let granted=0,bErr=null,cOk=false;
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,isolatePlugins:true,plugins:[
    P('a',{},(h,r,s)=>{if(!r)s.rttiSystem.RegisterFunction({name:'Grant',impl:()=>{granted++;}});}),
    P('b',{},(h,r,s)=>{if(!r){try{s.rttiSystem.GetFunction('Grant').Execute();}catch(e){bErr=e.message;}}}),
    P('c',{dependencies:['a']},(h,r,s)=>{if(!r){s.rttiSystem.GetFunction('Grant').Execute();cOk=true;}})]});
  rt.start();
  try{
    assert.match(bErr,/Undeclared function dependency: a/);
    assert.equal(cOk,true);assert.equal(granted,1);
  }finally{rt.stop();}
});
