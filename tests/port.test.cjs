const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
const load=(name,globalName)=>vm.runInNewContext(src(name)+'\n'+globalName,{console,setTimeout,clearTimeout});
const {runtimeSources}=require('../tools/build.cjs');
const coreSource = runtimeSources('client').map(src).join('\n');
const core = vm.runInNewContext(coreSource + '\nRED4extMP', {console,setTimeout,clearTimeout});
const bridge=load('bridge.js','RED4extMPBridge');
const quiet={info(){},debug(){},warn(){},error(){},log(){}};
const plugin=(id,deps=[],fn=()=>true)=>({Query:()=>({id,dependencies:deps,version:'1.0.0'}),Supports:()=>1,Main:fn});
test('dependency ordering and reverse unload',()=>{
  const seen=[];const a=plugin('a',[],(h,r,s)=>{seen.push(h+r);if(!r)s.onDispose(()=>seen.push('cleanup'));});
  const b=plugin('b',['a'],(h,r)=>seen.push(h+r));
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[b,a]});
  rt.start();assert.equal(rt.list().length,2);rt.stop();rt.stop();
  assert.deepEqual(seen,['a0','b0','b1','a1','cleanup']);
});
test('reject missing, cyclic and duplicate dependencies',()=>{
  for(const plugins of [[plugin('a',['missing'])],[plugin('a',['b']),plugin('b',['a'])],[plugin('a'),plugin('a')]])assert.throws(()=>core.createRuntime({side:'server',mp:{},plugins}));
});
test('load failure rolls back active plugins',()=>{
  const seen=[];const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[plugin('a',[],(h,r)=>seen.push(h+r)),plugin('b',['a'],(h,r)=>{seen.push(h+r);return r!==0;})]});
  assert.throws(()=>rt.start(),/load failed/);assert.deepEqual(seen,['a0','b0','b1','a1']);assert.equal(rt.list().length,0);
});
test('server cannot access game memory or address hooks',()=>{
  const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r){assert.throws(()=>s.game.GetPlayer(),/client-only/);assert.throws(()=>s.hooking.Attach(h,123),/unavailable/);assert.throws(()=>s.scripts.Add(h,"test.reds"),/Compile/);}return true;})]});rt.start();rt.stop();
});
test('client lifecycle gates natives and registers named hooks',()=>{
  const handlers={},calls=[];
  const game={GetPlayer:()=>({id:1}),TweakDB:{getFlat:k=>42,setFlat:(k,v)=>{calls.push([k,v]);return true}},observeAfter:(...a)=>calls.push(a)};
  for(const name of ['onTweak','onInit','onGameLoaded'])game[name]=f=>handlers[name]=f;
  const rt=core.createRuntime({side:'client',mp:{game},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r){
    assert.throws(()=>s.game.GetPlayer(),/not ready/);
    s.gameStates.on('onTweak',()=>{assert.equal(s.game.TweakDB.GetFlat('x'),42);s.game.TweakDB.SetFlat('x',2);});
    s.hooking.ObserveAfter('PlayerPuppet','OnDeath',()=>{});
    s.gameStates.on('onGameLoaded',()=>assert.equal(s.game.GetPlayer().id,1));
  }return true;})]});
  rt.start();handlers.onTweak();handlers.onInit();handlers.onGameLoaded();handlers.onInit();assert.equal(calls.length,2);rt.stop();
});
function network(){
 const serverHandlers={},clientHandlers={},local={},stages={};
 const server={events:{onClient:(k,f)=>serverHandlers[k]=f,on:(k,f)=>local[k]=f}};
 const player={id:42,emit:(k,p)=>clientHandlers[k]?.(p)};
 const client={events:{onServer:(k,f)=>clientHandlers[k]=f,emitServer:(k,p)=>serverHandlers[k]?.(player,p)},game:{onGameLoaded:f=>stages.load=f}};
 return {server,client,player,serverHandlers,clientHandlers,local,stages};
}
test('bidirectional status exchange and lifecycle readiness',async()=>{
 const n=network(),s=bridge.createServer(n.server,{list:()=>[{id:'mp_core',version:'0.1.0'}]}),c=bridge.createClient(n.client);
 assert.equal((await c.status()).plugins[0].id,'mp_core');
 assert.equal((await s.status(n.player)).ready,false);n.stages.load();assert.equal((await s.status(n.player)).ready,true);
 c.stop();s.stop();await assert.rejects(c.status(),/unavailable/);
});
test('unknown methods rejected and rate limiting',async()=>{
 const n=network();let count=0,last;const s=bridge.createServer(n.server,{list:()=>[]},{now:()=>0});
 n.player.emit=(k,p)=>{count++;last=p;};for(let i=0;i<10;i++)n.serverHandlers[bridge.REQUEST](n.player,{version:1,id:'a'+i,method:'arbitrary-native'});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(count,5);assert.equal(last.ok,false);s.stop();
});
test('reply must originate from target player; disconnect cancels pending',async()=>{
 const n=network(),s=bridge.createServer(n.server,{list:()=>[]},{timeout:1000});let req;n.player.emit=(k,r)=>req=r;
 const promise=s.status(n.player);n.serverHandlers[bridge.CLIENT_RESPONSE]({id:999},{version:1,id:req.id,ok:true,data:{ready:true}});
 n.local.playerDisconnected(42);await assert.rejects(promise,/disconnected/);s.stop();
});
test('request times out when peer does not respond',async()=>{
 const n=network(),s=bridge.createServer(n.server,{list:()=>[]},{timeout:5});await assert.rejects(s.status(n.player),/timeout/);s.stop();
});
test('built resource runs against mock CyberMP API',()=>{
 const n=network(), handlers={},game={...n.client.game,GetPlayer:()=>({id:1}),onTweak:f=>handlers.tweak=f,onInit:f=>handlers.init=f,onGameLoaded:f=>(handlers.load??=[]).push(f)};
 n.client.events.on=(name,fn)=>{};n.client.game=game;
 const base=path.join(__dirname,'..','resources','red4ext_mp');
 for(const [side,mp] of [['server',n.server],['client',n.client]])vm.runInNewContext(fs.readFileSync(path.join(base,side+'.js'),'utf8'),{mp,console:quiet,setTimeout,clearTimeout});
 handlers.tweak();handlers.init();handlers.load.forEach(f=>f());
});
test('all nine documented TweakDB methods dispatch correctly',()=>{
  let sdk;const stages={},calls=[];
  const methods=['getFlat','getRecord','getRecords','query','setFlat','setFlats','setFlatNoUpdate','updateRecord','createRecord'];
  const game={TweakDB:Object.fromEntries(methods.map(m=>[m,(...args)=>{calls.push([m,...args]);return m;}])),onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f};
  const rt=core.createRuntime({side:'client',mp:{game},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r)sdk=s;})]});rt.start();
  assert.throws(()=>sdk.game.TweakDB.GetRecord('x'),/not ready/);stages.tweak();
  const names=['GetFlat','GetRecord','GetRecords','Query','SetFlat','SetFlats','SetFlatNoUpdate','Update','CreateRecord'];
  names.forEach((n,i)=>assert.equal(sdk.game.TweakDB[n]('x','y'),methods[i]));
  assert.equal(calls.length,9);rt.stop();
});
test('named hooks attach and disable without modifying process memory',()=>{
  let sdk,token,override;const hooks={},stages={};let seen=0;
  const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f,observeAfter:(c,m,f)=>hooks.observer=f,override:(c,m,f)=>hooks.override=f};
  const rt=core.createRuntime({side:'client',mp:{game},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r){sdk=s;token=s.hooking.Attach(h,{className:'Test',methodName:'Observe',mode:'after'},()=>seen++);override=s.hooking.Attach(h,{className:'Test',methodName:'Override',mode:'override'},(self,arg,original)=>original(arg)+1);}})]});
  rt.start();stages.init();hooks.observer();assert.equal(seen,1);
  assert.equal(hooks.override({},5,x=>x*2),11);
  assert.equal(sdk.hooking.Detach('a',token),true);hooks.observer();assert.equal(seen,1);
  assert.equal(sdk.hooking.Detach('a',override),true);assert.equal(hooks.override({},5,x=>x*2),10);
  assert.equal(sdk.hooking.Detach('a',override),false);
  assert.throws(()=>sdk.hooking.Attach('a',123,()=>{}),/Address-based/);rt.stop();
});
test('singleton, variant and hash handling preserve exact hash strings',()=>{
 let sdk;const stages={};const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f,getSingleton:n=>({name:n}),toVariant:(v,t)=>({v,t}),fromVariant:o=>o.v,hashes:{toCname:()=> '18446744073709551615',fromCname:h=>h}};
 const rt=core.createRuntime({side:'client',mp:{game},plugins:[plugin('a',[],(h,r,s)=>{if(!r)sdk=s;})]});rt.start();stages.init();
 assert.equal(sdk.game.GetSingleton('Test').name,'Test');assert.equal(sdk.game.FromVariant(sdk.game.ToVariant(5,'Int32')),5);assert.equal(sdk.game.hashes.toCname('Test'),'18446744073709551615');rt.stop();
});
test('GameStates.Add maps entry/exit and checks tick capability',()=>{
 let sdk;const stages={},seen=[];const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f};
 const rt=core.createRuntime({side:'client',mp:{game},plugins:[plugin('a',[],(h,r,s)=>{if(!r){sdk=s;s.gameStates.Add(h,0,{OnEnter:()=>seen.push('enter'),OnExit:()=>seen.push('exit')});s.gameStates.Add(h,3,{OnEnter:()=>seen.push('shutdown')});}})]});rt.start();
 assert.throws(()=>sdk.gameStates.Add('a',0,{OnUpdate:()=>true}),/tick API unavailable/);stages.tweak();rt.stop();assert.deepEqual(seen,['enter','exit','shutdown']);
});
test('compiled scripts must be declared; type registration is metadata only',()=>{
 let sdk;const rt=core.createRuntime({side:'server',mp:{},assets:['assets/test.redscript'],plugins:[plugin('a',[],(h,r,s)=>{if(!r)sdk=s;})]});rt.start();
 assert.equal(sdk.scripts.Add('a','./assets/test.redscript'),true);assert.throws(()=>sdk.scripts.Add('a','assets/missing.redscript'),/not declared/);
 assert.equal(sdk.scripts.RegisterNeverRefType('Name'),true);assert.equal(sdk.scripts.GetRegisteredType('Name'),'neverRef');assert.throws(()=>sdk.scripts.RegisterMixedRefType('Name'),/Conflicting/);rt.stop();
});
test('offline scanner detects binary files and native blockers',()=>{
 const os=require('node:os'),{scan}=require('../tools/scan.cjs');const folder=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-scan-'));
 try{fs.writeFileSync(path.join(folder,'plugin.dll'),'dummy');fs.writeFileSync(path.join(folder,'mod.cpp'),'hooking->Attach();\nTweakDB');fs.writeFileSync(path.join(folder,'mod.reds'),'dummy');
 const result=scan(folder);assert.ok(result.files.some(f=>f.status==='unsupported-binary'));assert.ok(result.files.some(f=>f.status==='compile-offline'));assert.ok(result.issues.some(f=>f.kind==='native-address-hook'));assert.ok(result.issues.some(f=>f.kind==='TweakDB'));}finally{fs.rmSync(folder,{recursive:true,force:true});}
});
test('build validates and packages only declared supported files',()=>{
 const os=require('node:os'),cp=require('node:child_process');const folder=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-build-'));
 try{fs.cpSync(path.join(__dirname,'..','src'),path.join(folder,'src'),{recursive:true});fs.mkdirSync(path.join(folder,'tools'));fs.copyFileSync(path.join(__dirname,'..','tools','build.cjs'),path.join(folder,'tools','build.cjs'));fs.mkdirSync(path.join(folder,'assets'));fs.mkdirSync(path.join(folder,'resources','red4ext_mp'),{recursive:true});
 fs.writeFileSync(path.join(folder,'assets','test.redscript'),'test fixture');fs.writeFileSync(path.join(folder,'assets.json'),'["assets/test.redscript"]');
 const run=()=>cp.spawnSync(process.execPath,[path.join(folder,'tools','build.cjs')],{encoding:'utf8'});
 assert.equal(run().status,0);assert.match(fs.readFileSync(path.join(folder,'resources/red4ext_mp/resource.toml'),'utf8'),/test.redscript/);
 fs.writeFileSync(path.join(folder,'assets.json'),'["assets/plugin.dll"]');assert.notEqual(run().status,0);
 fs.writeFileSync(path.join(folder,'assets.json'),'["assets/../outside.redscript"]');assert.notEqual(run().status,0);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
test('Running adapter invokes update each tick and clears tick on unload',()=>{
 let cb,removed=0;const stages={},seen=[];
 const mp={game:{onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f},setTick:f=>{cb=f;return 7;},clearTick:id=>{assert.equal(id,7);removed++;}};
 const rt=core.createRuntime({side:'client',mp,plugins:[plugin('a',[],(h,r,s)=>{if(!r)s.gameStates.Add(h,2,{OnEnter:()=>seen.push('enter'),OnUpdate:()=>seen.push('update'),OnExit:()=>seen.push('exit')});})]});
 rt.start();stages.loaded();cb();cb();rt.stop();cb();assert.deepEqual(seen,['enter','update','update','exit']);assert.equal(removed,1);
});
test('custom RPC validates, authorizes and bounds payload',async()=>{
 const n=network(),s=bridge.createServer(n.server,{list:()=>[]}),c=bridge.createClient(n.client);
 let executed=0;
 assert.throws(()=>s.register('no_auth',{validate:()=>true,handler:()=>null}),/registration/);
 s.register('demo:allowed',{validate:x=>typeof x==='number',authorize:({player},x)=>player.id===42&&x>0,handler:x=>{executed++;return x*2;}});
 assert.equal(await c.call('demo:allowed',3),6);
 await assert.rejects(c.call('demo:allowed',-1),/failed/);
 await assert.rejects(c.call('demo:allowed','invalid'),/failed/);
 await assert.rejects(c.call('unknown',null),/failed/);
 await assert.rejects(c.call('demo:allowed','x'.repeat(5000)),/invalid request/);
 assert.equal(executed,1);
 c.stop();s.stop();
});
test('server to client custom RPC succeeds without exposing arbitrary native calls',async()=>{
 const n=network(),s=bridge.createServer(n.server,{list:()=>[]}),c=bridge.createClient(n.client);
 c.register('demo_client:version',{validate:x=>x===null,handler:()=>({version:'0.1.5'})});
 assert.equal((await s.call(n.player,'demo_client:version',null)).version,'0.1.5');
 await assert.rejects(s.call(n.player,'game:invoke',null),/failed/);c.stop();s.stop();
});
test('bounded JSON rejects cycles, functions, prototype keys and nonfinite numbers',()=>{
 const cycle={};cycle.self=cycle;
 for(const v of [cycle,()=>1,Infinity,BigInt(1),JSON.parse('{"__proto__":1}'),Array(129).fill(0)])assert.equal(bridge.safePayload(v),false);
 assert.equal(bridge.safePayload({object:[1,null,true]}),true);
});
test('local services enforce declared plugin dependencies and clean up',()=>{
 let other;
 const a=plugin('a',[],(h,r,s)=>{if(!r)s.services.register('hello',()=>42);});
 const b=plugin('b',['a'],(h,r,s)=>{if(!r)assert.equal(s.services.call('a','hello'),42);});
 const c=plugin('c',[],(h,r,s)=>{if(!r)other=s;});
 const rt=core.createRuntime({side:'server',mp:{},plugins:[b,a,c]});rt.start();
 assert.throws(()=>other.services.call('a','hello'),/Undeclared dependency/);rt.stop();assert.throws(()=>other.services.call('c','hello'),/stopped/);
});
test('plugin configuration and RPC registrations are scoped and cleaned',()=>{
 let removed=0,name,sdk;
 const p=plugin('a',[],(h,r,s)=>{if(!r){sdk=s;s.rpc.register('test',{validate:()=>true,handler:()=>null});}});
 p.config={example:12};const fake={register:(n)=>{name=n;return ()=>{removed++;};}};
 const rt=core.createRuntime({side:'server',mp:{},plugins:[p],bridge:fake});rt.start();assert.equal(name,'a:test');assert.equal(sdk.config.example,12);rt.stop();assert.equal(removed,1);
});
test('module builder isolates server configuration and validates module paths',()=>{
 const os=require('node:os'),cp=require('node:child_process');const folder=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-modules-'));
 try{
  for(const dir of ['src','plugins','tools'])fs.cpSync(path.join(__dirname,'..',dir),path.join(folder,dir),{recursive:true});
  fs.mkdirSync(path.join(folder,'assets'));fs.mkdirSync(path.join(folder,'resources','red4ext_mp'),{recursive:true});
  fs.writeFileSync(path.join(folder,'assets.json'),'[]');
  const config={server:[{path:'plugins/demo/server.js',config:{message:'SERVER_ONLY_TEST_TOKEN'}}],client:[{path:'plugins/demo/client.js'}]};
  const write=()=>fs.writeFileSync(path.join(folder,'plugins.json'),JSON.stringify(config));write();
  const run=()=>cp.spawnSync(process.execPath,[path.join(folder,'tools','build.cjs')],{encoding:'utf8'});assert.equal(run().status,0);
  const server=fs.readFileSync(path.join(folder,'resources/red4ext_mp/server.js'),'utf8'),client=fs.readFileSync(path.join(folder,'resources/red4ext_mp/client.js'),'utf8');
  assert.ok(server.includes('SERVER_ONLY_TEST_TOKEN'));assert.ok(!client.includes('SERVER_ONLY_TEST_TOKEN'));
  config.client=[{path:'plugins/../src/core.js'}];write();assert.notEqual(run().status,0);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
test('built module demo and resource exports work across mock client/server',async()=>{
 const n=network(),stages={},logs=[],serverExports={},clientExports={};
 const log={...quiet,info:x=>logs.push(x),warn:x=>logs.push(x),log:x=>logs.push(x)};
 n.server.exports=(name,fn)=>serverExports[name]=fn;
 n.client.exports=(name,fn)=>clientExports[name]=fn;
 n.client.events.on=()=>{};
 n.client.game={GetPlayer:()=>({id:1}),onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>(stages.load??=[]).push(f)};
 const base=path.join(__dirname,'..','resources','red4ext_mp');
 for(const [side,mp] of [['server',n.server],['client',n.client]])vm.runInNewContext(fs.readFileSync(path.join(base,side+'.js'),'utf8'),{mp,console:log,setTimeout,clearTimeout});
 stages.tweak();stages.init();stages.load.forEach(f=>f());
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(serverExports.getVersion(),'0.3.0');assert.equal(clientExports.getVersion(),'0.3.0');
 assert.equal(serverExports.getCapabilities().namedHooks,false);assert.equal(clientExports.getCapabilities().gameLifecycle,true);assert.equal(clientExports.getDiagnostics().stages.length,3);
 assert.ok(serverExports.listPlugins().some(p=>p.id==='demo_server'));
 assert.ok(clientExports.listPlugins().some(p=>p.id==='demo_client'));
 assert.ok(logs.some(x=>x.includes('Ombra-Net RED4ext-MP ready')));
 assert.ok(logs.some(x=>x.includes('Typed RPC squared length: 25')));
 assert.ok(logs.some(x=>x.includes('Replicated world online: true')));
});
test('RED4ext version value helpers preserve numeric comparison and prerelease semantics',()=>{
 const v=core.versions;
 assert.equal(v.CompareSemVer('1.2.3','1.2.3-rc.1'),-1); // upstream enum order
 assert.equal(v.CompareRelease('1.2.3','1.2.3-rc.1'),1); // conventional release order
 assert.equal(v.CompareRelease('1.2.3-beta.10','1.2.3-beta.2'),1);
 assert.equal(v.CompareRelease('1.10.0','1.2.0'),1);
 assert.equal(v.ParseSemVer('0.1.5-rc.2').prerelease.type,3);
 assert.equal(v.CompareFileVer(v.CreateFileVer(2,1,0,9),v.CreateFileVer(2,1,0,10)),-1);
 for(const invalid of ['01.2.3','1.2','1.2.3-alpha','256.0.0','1.0.4294967296'])assert.throws(()=>v.ParseSemVer(invalid));
 assert.throws(()=>v.CreateFileVer(65536,0,0,0));
});
test('versioned dependencies check provider before Main and permit compatible ranges',()=>{
 const provider=plugin('provider',[],(h,r,s)=>{if(!r)s.services.register('value',()=>7);});
 let called=0;
 const consumer=plugin('consumer',[{id:'provider',minVersion:'1.0.0',maxVersionExclusive:'2.0.0'}],(h,r,s)=>{if(!r){called++;assert.equal(s.services.call('provider','value'),7);}});
 const rt=core.createRuntime({side:'server',mp:{},plugins:[consumer,provider]});rt.start();rt.stop();assert.equal(called,1);
 for(const dep of [{id:'provider',minVersion:'1.0.1'},{id:'provider',maxVersionExclusive:'1.0.0'},{id:'provider',minVersion:'2.0.0',maxVersionExclusive:'1.0.0'}])assert.throws(()=>core.createRuntime({side:'server',mp:{},plugins:[plugin('consumer',[dep]),provider]}),/dependency/);
 assert.equal(called,1);
});
test('metadata prevents side, runtime and capability mismatches before execution',()=>{
 let calls=0;
 for(const extra of [{side:'client'},{minRuntimeVersion:'1.0.0'},{requiresCapabilities:['binaryAbi']},{requiresCapabilities:['namedHooks']},{requiresCapabilities:['unknown']}]) {
  const p={Query:()=>({id:'test',version:'1.0.0',...extra}),Main:()=>calls++};
  assert.throws(()=>core.createRuntime({side:'server',mp:{},plugins:[p]}));
 }
 assert.equal(calls,0);
});
test('diagnostics reports actual capabilities, failure phase and unloaded state',()=>{
 const stages={};const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f};
 const rt=core.createRuntime({side:'client',mp:{game},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r){assert.equal(s.capabilities.namedHooks,false);assert.equal(s.capabilities.gameLifecycle,true);s.gameStates.on('onInit',()=>{throw Error('fixture failure');});}})]});
 rt.start();stages.init();assert.equal(rt.diagnostics().errors[0].phase,'onInit');assert.equal(rt.diagnostics().plugins[0].state,'active');rt.stop();assert.equal(rt.diagnostics().plugins[0].state,'unloaded');
});
test('Running without tick callback exits only at stop; callback types are validated',()=>{
 const stages={},seen=[];let sdk;const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f};
 const rt=core.createRuntime({side:'client',mp:{game},plugins:[plugin('a',[],(h,r,s)=>{if(!r){sdk=s;s.gameStates.Add(h,2,{OnEnter:()=>seen.push('enter'),OnExit:()=>seen.push('exit')});}})]});
 rt.start();assert.throws(()=>sdk.gameStates.Add('a',2,{OnExit:42}),/Invalid game state callback/);stages.loaded();assert.deepEqual(seen,['enter']);rt.stop();assert.deepEqual(seen,['enter','exit']);
});
test('compiled script folder resolves declared files only and annotations can be inspected',()=>{
 let sdk;const rt=core.createRuntime({side:'server',mp:{},assets:['assets/mod/a.redscript','assets/other.archive'],plugins:[plugin('a',[],(h,r,s)=>{if(!r)sdk=s;})]});
 rt.start();assert.equal(sdk.scripts.Add('a','assets/mod/'),true);assert.throws(()=>sdk.scripts.Add('a','assets/unknown'),/not declared/);assert.throws(()=>sdk.scripts.Add('a','assets/../mod'),/Invalid/);
 sdk.scripts.RegisterMixedRefType('Example');assert.equal(sdk.scripts.ListRegisteredTypes()[0].kind,'mixedRef');rt.stop();assert.throws(()=>sdk.scripts.RegisterNeverRefType('Late'),/inactive/);
});
test('named observer errors are contained and diagnosed',()=>{
 let callback;const stages={};const game={onTweak:f=>stages.tweak=f,onInit:f=>stages.init=f,onGameLoaded:f=>stages.loaded=f,observeAfter:(c,m,f)=>callback=f};
 const rt=core.createRuntime({side:'client',mp:{game},log:quiet,plugins:[plugin('a',[],(h,r,s)=>{if(!r)s.hooking.ObserveAfter('Game','Method',()=>{throw Error('observer failure');});})]});
 rt.start();stages.init();assert.doesNotThrow(()=>callback());assert.equal(rt.diagnostics().errors[0].phase,'Hook.observeAfter');rt.stop();
});
test('release verifier detects modified, extra and missing resource files',()=>{
 const os=require('node:os'),{verify}=require('../tools/verify.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-verify-'));
 try{
  const resource=path.join(root,'resources/red4ext_mp');
  fs.cpSync(path.join(__dirname,'../resources/red4ext_mp'),resource,{recursive:true});
  fs.copyFileSync(path.join(__dirname,'../build-info.json'),path.join(root,'build-info.json'));
  assert.equal(verify(root).ok,true);
  fs.appendFileSync(path.join(resource,'client.js'),'// edit');
  fs.writeFileSync(path.join(resource,'unused.dll'),'fixture');
  fs.unlinkSync(path.join(resource,'server.js'));
  const report=verify(root);assert.equal(report.ok,false);assert.ok(report.errors.some(e=>e.includes('Checksum mismatch: client.js')));assert.ok(report.errors.some(e=>e.includes('Unexpected file: unused.dll')));assert.ok(report.errors.some(e=>e.includes('Missing file: server.js')));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

function typedRuntime(side='server',mp={},extra=[]){
 let sdk;const rt=core.createRuntime({side,mp,log:quiet,plugins:[plugin('values',[],(h,r,s)=>{if(!r)sdk=s;}),...extra]});
 rt.start();return {rt,sdk};
}
const jsonCopy=x=>JSON.parse(JSON.stringify(x));
test('typed scalars enforce integer ranges and finite floats',()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 assert.equal(t.Validate('Int8',-128),true);assert.equal(t.Validate('Int8',128),false);
 assert.equal(t.Validate('Uint32',4294967295),true);assert.equal(t.Validate('Uint32',-1),false);
 assert.equal(t.Validate('Float',1e40),false);assert.equal(t.Validate('Double',Infinity),false);
 assert.equal(t.Validate('Bool',1),false);assert.equal(t.Validate('String','x'.repeat(4097)),false);rt.stop();
});
test('64-bit hashes and values roundtrip decimal strings without precision loss',()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 for(const type of ['Uint64','CName','ResRef','TweakDBID']){
  const wire=t.Encode(type,'18446744073709551615');assert.equal(t.Decode(type,jsonCopy(wire)),'18446744073709551615');
  for(const invalid of ['18446744073709551616','-1','01','1e10',9007199254740992])assert.equal(t.Validate(type,invalid),false);
 }
 assert.equal(t.Validate('Int64','-9223372036854775808'),true);assert.equal(t.Validate('Int64','9223372036854775808'),false);rt.stop();
});
test('vectors and structs reject foreign fields, getters and prototypes',()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 assert.deepEqual(jsonCopy(t.Decode('Vector3',t.Encode('Vector3',{x:1,y:2,z:3}))),{x:1,y:2,z:3});
 for(const v of [{x:1,y:2,z:3,w:4},{x:1,y:2},Object.create({x:1,y:2,z:3}),{get x(){throw Error('getter');},y:2,z:3},JSON.parse('{"x":1,"y":2,"z":3,"__proto__":0}')])assert.equal(t.Validate('Vector3',v),false);
 rt.stop();
});
test('registry custom structs are namespaced and allow only prior type references',()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 const name=t.RegisterStruct('Inventory',{item:'TweakDBID',quantity:'Uint16',positions:'Vector3[]'});
 const value={item:'42',quantity:1,positions:[{x:1,y:2,z:3}]};
 assert.deepEqual(jsonCopy(t.Decode(name,jsonCopy(t.Encode(name,value)))),value);
 assert.equal(t.GetType('Vector3[]').element,'Vector3');
 assert.throws(()=>t.RegisterStruct('Inventory',{quantity:'Uint32'}),/Duplicate/);
 assert.throws(()=>t.RegisterStruct('Cycle',{next:'values:Cycle'}),/Unknown/);
 assert.equal(t.Validate(name,{...value,quantity:70000}),false);
 assert.equal(rt.diagnostics().registry.types,1);rt.stop();assert.equal(rt.diagnostics().registry.types,0);assert.throws(()=>t.Encode(name,value),/inactive/);
});
test('typed arrays reject holes, nested array declarations and excessive values',()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 assert.equal(t.Validate('Int32[]',[1,2]),true);assert.equal(t.Validate('Int32[]',Array(2)),false);
 assert.equal(t.Validate('Int32[]',Array(65).fill(1)),false);assert.equal(t.Validate('Int32[][]',[[1]]),false);
 assert.equal(t.Validate('String[]',Array(5).fill('x'.repeat(4096))),false);
 assert.throws(()=>t.Decode('Int32',{type:'Uint32',value:1}),/Unexpected/);rt.stop();
});
test('local RTTI functions enforce signature and explicit plugin dependency',()=>{
 let provider,allowed,denied,invoked=0;
 const rt=core.createRuntime({side:'server',mp:{},plugins:[
  plugin('provider',[],(h,r,s)=>{if(!r){provider=s;const name=s.rtti.RegisterStruct('Result',{n:'Int32'});s.rtti.RegisterFunction('Double',{args:['Int32'],returns:name},n=>{invoked++;return {n:n*2};});}}),
  plugin('allowed',['provider'],(h,r,s)=>{if(!r)allowed=s;}),
  plugin('denied',[],(h,r,s)=>{if(!r)denied=s;})]});
 rt.start();assert.equal(allowed.rtti.Execute('provider:Double',4).n,8);
 assert.throws(()=>allowed.rtti.Execute('provider:Double','4'),/Invalid value/);
 assert.throws(()=>denied.rtti.Execute('provider:Double',4),/Undeclared/);
 assert.equal(denied.rtti.Validate('provider:Result',{n:1}),false);
 assert.equal(invoked,1);assert.equal(rt.diagnostics().registry.functions,1);
 provider.rtti.RegisterFunction('Bad',{args:[],returns:'Int32'},()=>null);
 assert.throws(()=>provider.rtti.Execute('provider:Bad'),/Invalid value/);rt.stop();
});
test('client maps network and local game IDs only after game load',()=>{
 const handlers={},net={getLocalPlayerId:()=>5,getVehicleId:g=>g===500?8:-1,getVehicleGameId:n=>n===8?500:0};
 const mp={network:net,game:{onTweak:f=>handlers.tweak=f,onInit:f=>handlers.init=f,onGameLoaded:f=>handlers.loaded=f}};
 const {rt,sdk}=typedRuntime('client',mp);const e=sdk.entities;
 assert.equal(e.GetLocalPlayerRef().netId,5);assert.throws(()=>e.ToGameId(e.Ref('vehicle',8)),/stage/);handlers.loaded();
 assert.equal(e.FromGameId('vehicle',500).netId,8);assert.equal(e.ToGameId(e.Ref('vehicle',8)),500);
 assert.equal(e.ToGameId(e.Ref('vehicle',99)),null);assert.equal(e.FromGameId('vehicle',99),null);
 assert.throws(()=>e.FromGameId('vehicle',2**53),/lossy/);assert.throws(()=>e.ResolveServer(e.Ref('vehicle',8)),/server-only/);rt.stop();
});
test('server entity lookup is typed, live, and rejects client-local game IDs',()=>{
 const player={id:7};let exists=true;
 const {rt,sdk}=typedRuntime('server',{players:{exists:id=>exists&&id===7,at:id=>player}});
 const e=sdk.entities;assert.equal(e.ResolveServer(e.Ref('player',7)),player);exists=false;
 assert.equal(e.ResolveServer(e.Ref('player',7)),null);assert.throws(()=>e.Ref('pickup',7),/Invalid/);
 assert.throws(()=>e.ToGameId(e.Ref('player',7)),/client-only/);rt.stop();
});
test('typed envelope passes explicit RPC validation without invoking a native function',async()=>{
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;
 const wire=t.Encode('NetworkEntityRef',{kind:'player',netId:7});
 const payload=jsonCopy(wire);
 assert.equal(bridge.safePayload(payload),true);assert.equal(t.Decode('NetworkEntityRef',payload).netId,7);
 assert.throws(()=>t.Decode('NetworkEntityRef',{type:'NetworkEntityRef',value:{kind:'player',netId:'7'}}),/Invalid/);rt.stop();
});

test('typed payload is checked over the actual mock RPC transport',async()=>{
 const n=network(),b=bridge.createServer(n.server,{list:()=>[]}),c=bridge.createClient(n.client);
 const {rt,sdk}=typedRuntime();const t=sdk.rtti;let calls=0;
 b.register('typed:echo',{validate:payload=>{try{t.Decode('Uint64',payload);return true;}catch(_){return false;}},
 authorize:({player})=>player.id===n.player.id,handler:payload=>{calls++;return t.Encode('Uint64',t.Decode('Uint64',payload));}});
 const result=await c.call('typed:echo',t.Encode('Uint64','18446744073709551615'));
 assert.equal(t.Decode('Uint64',result),'18446744073709551615');
 await assert.rejects(c.call('typed:echo',{type:'Uint64',value:123}),/Server request failed/);
 assert.equal(calls,1);c.stop();b.stop();rt.stop();
});

function replicated({authorize=()=>true,initial={online:true,count:1,label:'test'}}={}){
 const n=network();let now=0;
 const b=bridge.createServer(n.server,{list:()=>[]},{now:()=>now+=1000}),c=bridge.createClient(n.client);
 const game=n.client.game;game.onInit=()=>{};game.onTweak=()=>{};
 let channel,watch,serverSdk,clientSdk;const updates=[];
 const shape={online:'Bool',count:'Uint32',label:'String'};
 const server=core.createRuntime({side:'server',mp:n.server,bridge:b,log:quiet,plugins:[plugin('world',[],(h,r,s)=>{if(!r){serverSdk=s;channel=s.state.Define('public',{version:'1',schema:shape,initial,authorize});}})]});
 server.start();
 const client=core.createRuntime({side:'client',mp:n.client,bridge:c,log:quiet,plugins:[plugin('watcher',[],(h,r,s)=>{if(!r){clientSdk=s;watch=s.state.Watch('world:public',{version:'1',schema:shape},(v,u)=>updates.push({value:jsonCopy(v),update:jsonCopy(u)}));}})]});
 client.start();
 return {n,b,c,server,client,channel,watch,serverSdk,clientSdk,updates,shape,stop(){client.stop();server.stop();c.stop();b.stop();}};
}
test('state replication sends snapshot then coalesced differential patches',async()=>{
 const f=replicated();try{
  assert.equal(f.watch.Get(),null);assert.equal((await f.watch.Sync()).count,1);assert.equal(f.updates[0].update.full,true);
  assert.equal(f.channel.Patch({count:2}),1);assert.equal(f.channel.Patch({count:2}),1);
  assert.equal(f.channel.Patch({online:false}),2);await f.watch.Sync();
  assert.deepEqual(f.updates[1].update.changed,['online','count']);assert.equal(f.updates[1].update.full,false);
  assert.equal(f.updates[1].update.revision,2);assert.equal(f.watch.Get().label,'test');
  await f.watch.Sync();assert.equal(f.updates.length,2);
 }finally{f.stop();}
});
test('state patch is atomic and caller cannot mutate authoritative state or cache',async()=>{
 const f=replicated();try{
  f.channel.Get().count=99;assert.equal(f.channel.Get().count,1);
  assert.throws(()=>f.channel.Patch({count:3,online:'yes'}),/Invalid value/);
  assert.throws(()=>f.channel.Patch({secret:3}),/schema/);assert.equal(f.channel.Get().count,1);
  const value=await f.watch.Sync();value.count=99;assert.equal(f.watch.Get().count,1);
  assert.equal(f.channel.Patch({count:1}),0);
 }finally{f.stop();}
});
test('state read requires current server authorization and revocation clears cache',async()=>{
 let allow=true;const f=replicated({authorize:p=>allow&&p.id===42});try{
  await f.watch.Sync();allow=false;await assert.rejects(f.watch.Sync(),/failed/);
  assert.equal(f.watch.Get(),null);assert.equal(f.updates.at(-1).value,null);
  allow=true;await f.watch.Sync();assert.equal(f.updates.at(-1).update.full,true);
 }finally{f.stop();}
});
test('state wrong schema version denied; client cannot define or patch server state',async()=>{
 const f=replicated();try{
  const bad=f.clientSdk.state.Watch('world:public',{version:'2',schema:f.shape},()=>{});
  await assert.rejects(bad.Sync(),/failed/);assert.equal(bad.Get(),null);
  assert.throws(()=>f.clientSdk.state.Define('x',{}),/server/);assert.equal(f.watch.Patch,undefined);
  assert.throws(()=>f.serverSdk.state.Watch('world:public',{},()=>{}),/client/);
 }finally{f.stop();}
});
test('state restart changes epoch and forces fresh snapshot for surviving client',async()=>{
 const f=replicated();let replacement;try{
  await f.watch.Sync();f.channel.Patch({count:8});await f.watch.Sync();f.server.stop();
  replacement=core.createRuntime({side:'server',mp:f.n.server,bridge:f.b,log:quiet,plugins:[plugin('world',[],(h,r,s)=>{if(!r)s.state.Define('public',{version:'1',schema:f.shape,initial:{online:false,count:1,label:'restarted'},authorize:()=>true});})]});
  replacement.start();await f.watch.Sync();assert.equal(f.watch.Get().label,'restarted');assert.equal(f.updates.at(-1).update.full,true);assert.equal(f.updates.at(-1).update.revision,0);
 }finally{replacement?.stop();f.stop();}
});
test('state watches deduplicate concurrent Sync and stop disposes pending cache and polling',async()=>{
 const f=replicated();try{
  const a=f.watch.Sync(),b=f.watch.Sync();assert.equal(a,b);await a;
  assert.throws(()=>f.watch.Poll(1),/interval/);const pause=f.watch.Poll(2000);assert.equal(f.client.diagnostics().replication.polling,1);
  pause();assert.equal(f.client.diagnostics().replication.polling,0);f.watch.Poll(2000);
  f.client.stop();assert.equal(f.client.diagnostics().replication.watches,0);assert.equal(f.client.diagnostics().replication.polling,0);await assert.rejects(f.watch.Sync(),/inactive/);
 }finally{f.stop();}
});
test('state late join gets current revision without replaying old changes',async()=>{
 const f=replicated();try{
  f.channel.Patch({count:4});f.channel.Patch({label:'latest'});const latest=await f.watch.Sync();
  assert.equal(latest.count,4);assert.equal(latest.label,'latest');assert.equal(f.updates[0].update.revision,2);assert.equal(f.updates[0].update.full,true);
 }finally{f.stop();}
});
test('state malformed delta clears cache and retries from snapshot',async()=>{
 let reply,request;const fake={call:(_method,q)=>{request=q;return Promise.resolve(reply);}};
 let w;const rt=core.createRuntime({side:'client',mp:{game:{onTweak(){},onInit(){},onGameLoaded(){}}},bridge:fake,log:quiet,plugins:[plugin('local',[],(h,r,s)=>{if(!r)w=s.state.Watch('world:public',{version:'1',schema:{count:'Uint32'}},()=>{});})]});
 rt.start();try{
  reply={channel:'world:public',version:'1',epoch:'one',base:-1,revision:2,full:true,fields:{count:7}};await w.Sync();
  reply={...reply,base:1,revision:3,full:false,fields:{count:8}};await assert.rejects(w.Sync(),/revision/);assert.equal(w.Get(),null);
  reply={...reply,base:-1,revision:4,full:true,fields:{count:9}};await w.Sync();assert.equal(request.revision,-1);assert.equal(w.Get().count,9);
 }finally{rt.stop();}
});
test('local typed events isolate listeners, enforce ownership and dependency',()=>{
 let a,b,c;const received=[];const rt=core.createRuntime({side:'server',mp:{},log:quiet,plugins:[
 plugin('a',[],(h,r,s)=>{if(!r){a=s;s.events.Declare('moved','Vector3');}}),
 plugin('b',['a'],(h,r,s)=>{if(!r)b=s;}),
 plugin('c',[],(h,r,s)=>{if(!r)c=s;})]});
 rt.start();try{
  const off=b.events.Subscribe('a:moved',v=>{v.x=99;throw Error('listener error');});
  b.events.Subscribe('a:moved',v=>received.push(v.x));
  assert.throws(()=>c.events.Subscribe('a:moved',()=>{}),/Undeclared/);
  assert.throws(()=>b.events.Emit('moved',{x:1,y:2,z:3}),/not declared/);
  a.events.Emit('moved',{x:1,y:2,z:3});assert.deepEqual(received,[1]);assert.equal(rt.diagnostics().errors.length,1);
  assert.throws(()=>a.events.Emit('moved',{x:1,y:2}),/Invalid value/);off();
  a.events.Emit('moved',{x:5,y:2,z:3});assert.deepEqual(received,[1,5]);
 }finally{rt.stop();}assert.equal(rt.diagnostics().replication.events,0);
});
test('migration generator creates disabled scaffolds and leaves source unchanged',()=>{
 const os=require('node:os'),{migrate}=require('../tools/migrate.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-migrate-')),input=path.join(root,'source'),output=path.join(root,'out');
 try{
  fs.mkdirSync(input);fs.writeFileSync(path.join(input,'plugin.dll'),'not executable');fs.writeFileSync(path.join(input,'plugin.cpp'),'reinterpret_cast<int>(x);');fs.writeFileSync(path.join(input,'sample.reds'),'// input');
  const result=migrate(input,'sample',output);assert.equal(result.summary.blockers,1);assert.equal(result.summary.sourceScripts,1);assert.equal(result.summary.issues,1);
  const manifest=JSON.parse(fs.readFileSync(path.join(output,'plugins.fragment.json')));assert.equal(manifest.client[0].enabled,false);
  const module=vm.runInNewContext(fs.readFileSync(path.join(output,'plugins/sample/server.js'),'utf8'));
  assert.equal(module.Query().id,'sample_server');assert.throws(()=>module.Main('sample_server',0,{}),/Manual port incomplete/);
  assert.equal(fs.readFileSync(path.join(input,'plugin.dll'),'utf8'),'not executable');
  assert.throws(()=>migrate(input,'sample',output),/new directory/);assert.throws(()=>migrate(input,'../escape',path.join(root,'other')),/Plugin id/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('stopping watch with pending request cannot repopulate cache or notify listeners',async()=>{
 let resolve,watch,notices=0;
 const fake={call:()=>new Promise(r=>{resolve=r;})};
 const rt=core.createRuntime({side:'client',mp:{game:{onTweak(){},onInit(){},onGameLoaded(){}}},bridge:fake,log:quiet,plugins:[plugin('local',[],(h,r,s)=>{if(!r)watch=s.state.Watch('world:public',{version:'1',schema:{count:'Uint32'}},()=>notices++);})]});
 rt.start();try{
  const pending=watch.Sync();await Promise.resolve();watch.Stop();
  resolve({channel:'world:public',version:'1',epoch:'x',base:-1,revision:0,full:true,fields:{count:1}});
  await assert.rejects(pending,/stopped/);assert.equal(notices,0);assert.equal(rt.diagnostics().replication.watches,0);
 }finally{rt.stop();}
});
test('state payload size rejected before saving oversized patch',()=>{
 const f=replicated();try{
  const ch=f.serverSdk.state.Define('large',{version:'1',schema:{a:'String',b:'String'},initial:{a:'x',b:'y'},authorize:()=>true});
  assert.throws(()=>ch.Patch({a:'x'.repeat(4096),b:'y'.repeat(4096)}),/limits/);assert.equal(ch.Get().a,'x');
 }finally{f.stop();}
});
test('two clients have independent cache and per-player authorization',async()=>{
 const f=replicated({authorize:p=>p.id===42});const handlers={};let denied;
 const outsider={id:99,emit:(event,payload)=>handlers[event]?.(payload)};
 const mp={events:{onServer:(k,fn)=>handlers[k]=fn,emitServer:(k,v)=>f.n.serverHandlers[k]?.(outsider,v)},game:{onTweak(){},onInit(){},onGameLoaded(){}}};
 const bridge2=bridge.createClient(mp);
 const runtime2=core.createRuntime({side:'client',mp,bridge:bridge2,log:quiet,plugins:[plugin('visitor',[],(h,r,s)=>{if(!r)denied=s.state.Watch('world:public',{version:'1',schema:f.shape},()=>{});})]});
 runtime2.start();try{
  await f.watch.Sync();await assert.rejects(denied.Sync(),/failed/);assert.equal(denied.Get(),null);
  f.channel.Patch({count:11});await f.watch.Sync();assert.equal(f.watch.Get().count,11);assert.equal(denied.Get(),null);
 }finally{runtime2.stop();bridge2.stop();f.stop();}
});
test('poll scheduler refreshes and removes scheduled work on unsubscribe',async()=>{
 const timers=new Map();let next=0,calls=0,w;
 const custom=vm.runInNewContext(coreSource+'\nRED4extMP',{console,setTimeout:f=>{const id=++next;timers.set(id,f);return id;},clearTimeout:id=>timers.delete(id)});
 const fake={call:(_m,q)=>{calls++;return Promise.resolve({channel:q.channel,version:'1',epoch:'one',base:-1,revision:calls,full:true,fields:{n:calls}});}};
 const rt=custom.createRuntime({side:'client',mp:{game:{onTweak(){},onInit(){},onGameLoaded(){}}},bridge:fake,log:quiet,plugins:[plugin('poller',[],(h,r,s)=>{if(!r)w=s.state.Watch('world:public',{version:'1',schema:{n:'Uint32'}},()=>{});})]});
 rt.start();try{
  const pause=w.Poll();assert.equal(timers.size,1);
  const [id,fn]=timers.entries().next().value;timers.delete(id);fn();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.equal(w.Get().n,1);assert.equal(timers.size,1);
  pause();assert.equal(timers.size,0);
 }finally{rt.stop();}
});

test('build packages opt-in data files and the native class catalog only when asked, and verify accepts them',()=>{
 const os=require('node:os'),cp=require('node:child_process'),{verify}=require('../tools/verify.cjs');const folder=fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-data-'));
 try{
  for(const dir of ['src','tools'])fs.cpSync(path.join(__dirname,'..',dir),path.join(folder,dir),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'..','package.json'),path.join(folder,'package.json'));
  fs.mkdirSync(path.join(folder,'assets'));fs.writeFileSync(path.join(folder,'assets.json'),'[]');fs.writeFileSync(path.join(folder,'plugins.json'),'{}');
  const run=(env={})=>cp.spawnSync(process.execPath,[path.join(folder,'tools','build.cjs')],{encoding:'utf8',env:{...process.env,RED4EXT_MP_NATIVE_CLASSES:'',...env}});
  const out=p=>path.join(folder,'resources','red4ext_mp',p);
  let r=run();assert.equal(r.status,0,r.stderr);
  let client=fs.readFileSync(out('client.js'),'utf8');
  assert.ok(client.includes('const packagedData = [];'));assert.ok(client.includes('const buildOptions = {"nativeClasses":false};'));
  assert.ok(!client.includes('RED4extMPNativeClasses = '));assert.ok(client.includes('function createResourceDepot'));
  assert.ok(!fs.readFileSync(out('server.js'),'utf8').includes('function createResourceDepot'));
  fs.mkdirSync(path.join(folder,'build'));
  // The catalog must carry the package's MIT license text (copyright line and permission notice) to be packaged.
  const licenseText='Copyright (c) 2025 CyberMP and its contributors\n\nPermission is hereby granted, free of charge, to any person ...\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.';
  const cat={format:2,source:'@cybermp/client-types',version:'2.7.1',license:'MIT',rows:[['Vector4',-1,0,'','']]};
  fs.writeFileSync(path.join(folder,'build','mpclasses.json'),JSON.stringify(cat));
  r=run();assert.notEqual(r.status,0);assert.match(r.stderr,/Unexpected data file format/);
  fs.writeFileSync(path.join(folder,'build','mpclasses.json'),JSON.stringify({...cat,licenseText}));
  r=run({RED4EXT_MP_NATIVE_CLASSES:'1'});assert.equal(r.status,0,r.stderr);
  assert.match(fs.readFileSync(out('mpclasses.json'),'utf8'),/Permission is hereby granted/);
  client=fs.readFileSync(out('client.js'),'utf8');
  assert.ok(client.includes('const packagedData = ["mpclasses.json"];'));assert.ok(client.includes('"nativeClasses":true'));
  assert.ok(client.indexOf('RED4extMPNativeClasses = ')>client.indexOf('RED4extMPNativeEnums = '));
  assert.match(fs.readFileSync(out('resource.toml'),'utf8'),/file = \["\.\/mpclasses\.json"\]/);
  assert.equal(verify(folder).ok,true);
  fs.writeFileSync(path.join(folder,'build','mpclasses.json'),JSON.stringify({format:1}));
  r=run();assert.notEqual(r.status,0);assert.match(r.stderr,/Unexpected data file format/);
  assert.notEqual(run({RED4EXT_MP_NATIVE_CLASSES:'yes'}).status,0);
  fs.rmSync(path.join(folder,'build'),{recursive:true});
  r=run();assert.equal(r.status,0,r.stderr);assert.equal(fs.existsSync(out('mpclasses.json')),false); // stale data file removed
  assert.equal(verify(folder).ok,true);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
