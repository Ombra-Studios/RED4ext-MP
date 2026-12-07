// src/client-entry.js: the resource exports. On a real CyberMP client the raw diagnostics() object did not cross
// mp.exports ("failed trigger export getDiagnostics"), so the export hands out a fresh plain JSON copy.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const entry=fs.readFileSync(path.join(__dirname,'..','src','client-entry.js'),'utf8');

// Runs the entry file alone against stubs. `diagnosticsSource` is evaluated inside the same context as the entry, as in
// the real bundle, where the runtime and the entry share one realm.
function boot(diagnosticsSource,mpExtra={}){
  const exported={},logs=[],calls={start:0,stop:0,bridgeStop:0};
  const context=vm.createContext({
    mp:{exports:(name,fn)=>{exported[name]=fn;},events:{on(){}},game:{onGameLoaded(){}},...mpExtra},
    RED4extMPBridge:{createClient:()=>({stop(){calls.bridgeStop++;},status:()=>Promise.resolve({})})},
    plugins:[],packagedAssets:{},packagedData:[],
    console:{log:x=>logs.push(String(x)),warn:x=>logs.push(String(x))}
  });
  context.calls=calls;
  vm.runInContext('var RED4extMP={VERSION:"9.9.9",createRuntime:()=>({start(){calls.start++;},stop(){calls.stop++;},stopped:false,'+
    'diagnostics:'+diagnosticsSource+',list:()=>[{id:"a",version:"1.0.0",name:"A",extra:()=>1}]})};',context);
  vm.runInContext(entry,context);
  return {exported,logs,calls};
}
const tag=v=>Object.prototype.toString.call(v);
function assertPlain(v,p='value'){
  assert.ok(!['bigint','function','symbol','undefined'].includes(typeof v),p+' is '+typeof v);
  if(v===null||typeof v!=='object')return;
  assert.ok(tag(v)==='[object Object]'||tag(v)==='[object Array]',p+' is '+tag(v));
  assert.ok(!Object.isFrozen(v),p+' is frozen');
  for(const k of Object.keys(v))assertPlain(v[k],p+'.'+k);
}
const json=x=>JSON.parse(JSON.stringify(x));

test('getDiagnostics exports a plain JSON copy of values the host cannot transfer', () => {
  const {exported,logs,calls}=boot(`()=>({
    side:"client",
    big:{hash:12345678901234567890n,list:[1n,2]},
    fn:{keep:1,drop(){return 1;}},
    sym:{keep:2,drop:Symbol("s")},
    map:new Map([["a",1],["b",{deep:5n}]]),
    set:new Set([1,"x"]),
    frozen:Object.freeze({inner:Object.freeze([1,2,3])}),
    undef:{keep:3,drop:undefined},
    nan:{value:NaN},
    plain:{text:"ok",n:1.5,flag:true,none:null,list:[{a:1}]}
  })`);
  assert.equal(calls.start,1);
  const d=exported.getDiagnostics();
  assertPlain(d);
  assert.equal(d.error,undefined);
  assert.deepEqual(json(d),{side:'client',big:{hash:'12345678901234567890',list:['1',2]},fn:{keep:1},sym:{keep:2},
    map:{a:1,b:{deep:'5'}},set:[1,'x'],frozen:{inner:[1,2,3]},undef:{keep:3},nan:{value:null},
    plain:{text:'ok',n:1.5,flag:true,none:null,list:[{a:1}]}});
  // The first call reports, once, which top-level fields were not plain data.
  const lines=logs.filter(x=>x.includes('getDiagnostics: fields that were not plain data'));
  assert.equal(lines.length,1);
  for(const part of ['big=bigint','fn=function','sym=symbol','map=Map/bigint','set=Set','frozen=frozen'])assert.ok(lines[0].includes(part),part+' missing in: '+lines[0]);
  assert.ok(!/\b(side|plain|undef|nan)=/.test(lines[0]),lines[0]);
  exported.getDiagnostics();
  assert.equal(logs.filter(x=>x.includes('getDiagnostics: fields that were not plain data')).length,1);
});

test('getDiagnostics reports "none" for plain data and returns an equal copy', () => {
  const {exported,logs}=boot('()=>({side:"client",stages:["onTweak","onInit"],capabilities:{rpc:true,gameVersion:"deferred"},plugins:[{id:"a",state:"active"}],ecs:null})');
  const d=exported.getDiagnostics();
  assertPlain(d);
  assert.deepEqual(json(d),{side:'client',stages:['onTweak','onInit'],capabilities:{rpc:true,gameVersion:'deferred'},plugins:[{id:'a',state:'active'}],ecs:null});
  assert.ok(logs.some(x=>x.endsWith('before the export copy: none')),logs.join('\n'));
});

test('getDiagnostics returns an error object instead of throwing on data that cannot be copied', () => {
  const circular=boot('()=>{const a={name:"a"};a.self=a;return {side:"client",loop:a};}');
  const d=circular.exported.getDiagnostics();
  assertPlain(d);
  assert.match(d.error,/^diagnostics could not be copied for export: /);
  assert.ok(circular.logs.some(x=>x.includes('loop=circular')),circular.logs.join('\n'));
  // A getter that throws while the report walks the object must not break the export either.
  const hostile=boot('()=>({side:"client",bad:{get boom(){throw Error("getter failed");}}})');
  const h=hostile.exported.getDiagnostics();
  assertPlain(h);
  assert.match(h.error,/getter failed/);
});

test('the other exports stay small plain values and missing mp.exports is tolerated', () => {
  const {exported}=boot('()=>({capabilities:{rpc:true}})');
  assert.equal(exported.getVersion(),'9.9.9');
  assert.deepEqual(json(exported.getCapabilities()),{rpc:true});
  const list=exported.listPlugins();
  assertPlain(list);
  assert.deepEqual(json(list),[{id:'a',version:'1.0.0'}]);
  // A host without mp.exports (the CyberMP server has none): the entry still starts the runtime.
  const none=boot('()=>({})',{exports:undefined});
  assert.equal(none.calls.start,1);
  assert.deepEqual(Object.keys(none.exported),[]);
});
