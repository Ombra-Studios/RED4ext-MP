// Source-level adaptation of the RED4ext v1 plugin lifecycle. Not its binary ABI.
const RED4extMP = (() => {
  const EMainReason = Object.freeze({Load:0, Unload:1});
  const API_VERSION = 1;
  const VERSION = "0.1.10";
  const EGameStateType = Object.freeze({BaseInitialization:0,Initialization:1,Running:2,Shutdown:3});
  const stateNames = Object.keys(EGameStateType);
  // Value-only version helpers; no dependency on executable metadata or process memory.
  const uint=(v,max)=>{if(!Number.isInteger(v)||v<0||v>max)throw Error("Invalid version component");return v;};
  const createSemVer=(major,minor,patch,type=0,number=0)=>{
    uint(type,3);uint(number,4294967295);
    if(type===0&&number!==0)throw Error("Stable versions cannot have a prerelease number");
    return Object.freeze({major:uint(major,255),minor:uint(minor,65535),patch:uint(patch,4294967295),prerelease:Object.freeze({type,number})});
  };
  function parseVersion(v){
    if(typeof v!=="string")throw Error("Expected version string");
    const m=/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(alpha|beta|rc)\.(0|[1-9][0-9]*))?$/.exec(v);
    if(!m)throw Error("Invalid version: "+v);
    return createSemVer(+m[1],+m[2],+m[3],m[4]?["","alpha","beta","rc"].indexOf(m[4]):0,m[5]?+m[5]:0);
  }
  const sem=v=>typeof v==="string"?parseVersion(v):createSemVer(v.major,v.minor,v.patch,v.prerelease?.type,v.prerelease?.number);
  const compareParts=(a,b)=>{for(let i=0;i<a.length;i++){if(a[i]!==b[i])return Math.sign(a[i]-b[i]);}return 0;};
  const comparePre=(a,b)=>compareParts([uint(a.type,3),uint(a.number,4294967295)],[uint(b.type,3),uint(b.number,4294967295)]);
  function compareSem(a,b,standard=false){
    a=sem(a);b=sem(b);
    const core=compareParts([a.major,a.minor,a.patch],[b.major,b.minor,b.patch]);
    if(core)return core;
    if(standard&&a.prerelease.type!==b.prerelease.type&&(!a.prerelease.type||!b.prerelease.type))return a.prerelease.type?-1:1;
    return comparePre(a.prerelease,b.prerelease);
  }
  const createFileVer=(major,minor,build,revision)=>Object.freeze({major:uint(major,65535),minor:uint(minor,65535),build:uint(build,65535),revision:uint(revision,65535)});
  const fileParts=v=>{const x=createFileVer(v.major,v.minor,v.build,v.revision);return [x.major,x.minor,x.build,x.revision];};
  const versions=Object.freeze({CreateSemVer:createSemVer,ParseSemVer:parseVersion,CompareSemVer:(a,b)=>compareSem(a,b),CompareSemVerPrerelease:comparePre,CompareRelease:(a,b)=>compareSem(a,b,true),CreateFileVer:createFileVer,CompareFileVer:(a,b)=>compareParts(fileParts(a),fileParts(b))});
  const validPluginId=v=>typeof v==="string"&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
  const stages = ["onTweak","onInit","onGameLoaded"];
  // Transport-safe value schemas only. Not native REDengine RTTI descriptors.
  function makeValueRegistry(){
    const structs=new Map(),functions=new Map();
    const validName=n=>typeof n==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(n)&&!["constructor","prototype"].includes(n);
    const fail=(type)=>{throw Error("Invalid value for "+type);};
    const integer=(x,lo,hi)=>Number.isSafeInteger(x)&&x>=lo&&x<=hi;
    const decimal=(x,signed=false)=>{
      if(typeof x!=="string"||x.length>20||!/^(0|-?[1-9][0-9]*)$/.test(x))return false;
      const negative=x[0]==="-",digits=negative?x.slice(1):x;
      if(negative&&!signed)return false;
      const limit=signed?(negative?"9223372036854775808":"9223372036854775807"):"18446744073709551615";
      return digits.length<limit.length||(digits.length===limit.length&&digits<=limit);
    };
    const scalars={
      Bool:x=>typeof x==="boolean",Int8:x=>integer(x,-128,127),Uint8:x=>integer(x,0,255),
      Int16:x=>integer(x,-32768,32767),Uint16:x=>integer(x,0,65535),Int32:x=>integer(x,-2147483648,2147483647),Uint32:x=>integer(x,0,4294967295),
      Int64:x=>decimal(x,true),Uint64:x=>decimal(x),Float:x=>typeof x==="number"&&Number.isFinite(x)&&Number.isFinite(Math.fround(x)),
      Double:x=>typeof x==="number"&&Number.isFinite(x),String:x=>typeof x==="string"&&x.length<=4096,
      CName:x=>decimal(x),TweakDBID:x=>decimal(x),ResRef:x=>decimal(x),EntityKind:x=>["player","vehicle","ped","object"].includes(x)
    };
    const builtinStructs={
      Vector2:{x:"Float",y:"Float"},Vector3:{x:"Float",y:"Float",z:"Float"},
      Vector4:{x:"Float",y:"Float",z:"Float",w:"Float"},Quaternion:{i:"Float",j:"Float",k:"Float",r:"Float"},
      EulerAngles:{roll:"Float",pitch:"Float",yaw:"Float"},NetworkEntityRef:{kind:"EntityKind",netId:"Uint32"}
    };
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    function fields(value){
      if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Expected plain record");
      const proto=Object.getPrototypeOf(value);
      if(proto!==null&&Object.getPrototypeOf(proto)!==null)throw Error("Expected plain record");
      const keys=Reflect.ownKeys(value);
      if(keys.length>64||keys.some(k=>!validName(k)||!Object.getOwnPropertyDescriptor(value,k)?.enumerable||!own(Object.getOwnPropertyDescriptor(value,k),"value")))throw Error("Invalid record fields");
      return keys;
    }
    const lookup=type=>own(scalars,type)?{kind:"scalar"}:own(builtinStructs,type)?{kind:"struct",fields:builtinStructs[type]}:structs.get(type);
    function permitted(entry,type){
      if(typeof type!=="string"||type.length>140)throw Error("Invalid type name");
      const base=type.endsWith("[]")?type.slice(0,-2):type;
      const desc=lookup(base);
      if(!desc)throw Error("Unknown type: "+type);
      if(desc.owner&&desc.owner!==entry.info.id&&!entry.info.dependencies.includes(desc.owner))throw Error("Undeclared type dependency: "+desc.owner);
      return type;
    }
    function copy(type,value,limit={nodes:0,chars:0},depth=0){
      if(++limit.nodes>1024||depth>8)throw Error("Typed value exceeds limits");
      if(type.endsWith("[]")){
        if(!Array.isArray(value)||value.length>64||Reflect.ownKeys(value).length!==value.length+1)fail(type);
        const out=[];
        for(let i=0;i<value.length;i++){const d=Object.getOwnPropertyDescriptor(value,String(i));if(!d||!own(d,"value"))fail(type);out.push(copy(type.slice(0,-2),d.value,limit,depth+1));}
        return out;
      }
      const desc=lookup(type);if(!desc)throw Error("Unknown type: "+type);
      if(desc.kind==="scalar"){
        if(!scalars[type](value))fail(type);
        if(typeof value==="string"&&(limit.chars+=value.length)>16384)throw Error("Typed string budget exceeded");
        return value;
      }
      const keys=fields(value),schema=desc.fields,expected=Object.keys(schema);
      if(keys.length!==expected.length||expected.some(k=>!own(value,k)))fail(type);
      return Object.fromEntries(expected.map(k=>[k,copy(schema[k],value[k],limit,depth+1)]));
    }
    function forPlugin(entry,requireActive){
      const owner=entry.info.id;
      const qualified=name=>{if(!validName(name))throw Error("Invalid registry name");return owner+":"+name;};
      const type=ref=>permitted(entry,ref);
      const resolveFunction=name=>{
        if(typeof name!=="string")throw Error("Invalid function name");
        const f=functions.get(name);if(!f)throw Error("Unknown local function: "+name);
        if(f.owner!==owner&&!entry.info.dependencies.includes(f.owner))throw Error("Undeclared function dependency: "+f.owner);
        return f;
      };
      return Object.freeze({
        scope:"mp-local",
        RegisterStruct(name,schema){
          requireActive();const id=qualified(name);
          if(structs.has(id)||structs.size>=256)throw Error("Duplicate type or registry limit: "+id);
          const keys=fields(schema);if(!keys.length)throw Error("Empty schema");
          const shape=Object.freeze(Object.fromEntries(keys.map(k=>[k,type(schema[k])])));
          // Only previously registered types can be referenced: cycles cannot be introduced.
          structs.set(id,{kind:"struct",owner,fields:shape});entry.cleanups.push(()=>structs.delete(id));return id;
        },
        GetType(name){requireActive();type(name);if(name.endsWith("[]"))return {name,kind:"array",element:name.slice(0,-2)};const d=lookup(name);return {name,kind:d.kind,...(d.fields?{fields:{...d.fields}}:{})};},
        ListTypes(){requireActive();return [...Object.keys(scalars),...Object.keys(builtinStructs),...structs.keys()].filter(k=>{try{type(k);return true;}catch(_){return false;}});},
        Validate(name,value){requireActive();try{copy(type(name),value);return true;}catch(_){return false;}},
        Encode(name,value){requireActive();return {type:type(name),value:copy(name,value)};},
        Decode(name,wire){requireActive();if(fields(wire).length!==2||!own(wire,"type")||!own(wire,"value")||wire.type!==name)throw Error("Unexpected typed envelope");return copy(type(name),wire.value);},
        RegisterFunction(name,signature,fn){
          requireActive();const id=qualified(name);
          if(functions.has(id)||functions.size>=256)throw Error("Duplicate function or registry limit: "+id);
          if(!signature||!Array.isArray(signature.args)||signature.args.length>16||typeof fn!=="function"||fn.constructor?.name==="AsyncFunction")throw Error("Invalid function signature");
          const args=Array.from(signature.args,type),returns=type(signature.returns);
          functions.set(id,{owner,args,returns,fn});entry.cleanups.push(()=>functions.delete(id));return id;
        },
        Execute(name,...args){
          requireActive();const f=resolveFunction(name);
          if(args.length!==f.args.length)throw Error("Invalid argument count");
          const budget={nodes:0,chars:0};
          const result=f.fn(...f.args.map((t,i)=>copy(t,args[i],budget)));
          if(result&&typeof result.then==="function"){Promise.resolve(result).catch(()=>{});throw Error("Async function not supported");}
          return copy(f.returns,result);
        }
      });
    }
    return {forPlugin,counts:()=>({types:structs.size,functions:functions.size}),clear(){structs.clear();functions.clear();}};
  }
  // Local typed events and opt-in, server-authoritative replication over the existing RPC.
  function makePluginState({side,bridge,report,channelStore}){
    const channels=new Map(),watches=new Set(),events=new Map();
    const endpoint="_mpstate:read";
    let closed=false,removeRoute=null,serial=0,polling=0,emitDepth=0;
    const epoch=Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    const fieldName=k=>typeof k==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)&&!["constructor","prototype"].includes(k);
    const nameOK=n=>typeof n==="string"&&/^[a-z][a-z0-9_]{0,31}$/.test(n);
    const channelOK=n=>typeof n==="string"&&/^[a-z][a-z0-9_-]{0,63}:[a-z][a-z0-9_]{0,31}$/.test(n);
    const versionOK=v=>typeof v==="string"&&/^[a-zA-Z0-9_.-]{1,32}$/.test(v);
    function keys(o){
      if(!o||typeof o!=="object"||Array.isArray(o))throw Error("Expected plain record");
      const p=Object.getPrototypeOf(o);
      if(p!==null&&Object.getPrototypeOf(p)!==null)throw Error("Expected plain record");
      const k=Reflect.ownKeys(o);
      if(k.length>32||k.some(x=>!fieldName(x)||!own(Object.getOwnPropertyDescriptor(o,x),"value")||!Object.getOwnPropertyDescriptor(o,x).enumerable))throw Error("Invalid state fields");
      return k;
    }
    const clone=v=>JSON.parse(JSON.stringify(v));
    function schema(rtti,s){
      const ks=keys(s);if(!ks.length)throw Error("Empty state schema");
      return Object.freeze(Object.fromEntries(ks.map(k=>{rtti.GetType(s[k]);return [k,s[k]];})));
    }
    function copyFields(rtti,s,input,full=false){
      const ks=keys(input);
      if(ks.some(k=>!own(s,k))||(full&&ks.length!==Object.keys(s).length))throw Error("State schema mismatch");
      return Object.fromEntries(ks.map(k=>[k,rtti.Encode(s[k],input[k]).value]));
    }
    function budget(value){
      let nodes=0;
      function walk(v,d){
        if(++nodes>900||d>6)throw Error("State payload exceeds limits");
        if(v&&typeof v==="object")for(const x of Object.values(v))walk(x,d+1);
      }
      walk(value,0);
      if(JSON.stringify(value).length>8000)throw Error("State payload exceeds limits");
    }
    function validRead(q){
      try{return keys(q).length===4&&channelOK(q.channel)&&versionOK(q.version)&&
        (q.epoch===null||(typeof q.epoch==="string"&&q.epoch.length<=64))&&Number.isSafeInteger(q.revision)&&q.revision>=-1;}catch(_){return false;}
    }
    function authorized(ctx,q){
      const c=channels.get(q.channel);
      if(closed||!c||c.version!==q.version)return false;
      const decision=c.authorize(ctx.player);
      if(decision&&typeof decision.then==="function"){Promise.resolve(decision).catch(()=>{});return false;}
      return decision===true;
    }
    function install(){
      if(removeRoute)return;
      removeRoute=bridge.register(endpoint,{validate:validRead,authorize:authorized,
        handler:(q,ctx)=>{
          if(!authorized(ctx,q))throw Error("State unavailable");
          const c=channels.get(q.channel);
          const full=q.epoch!==c.epoch||q.revision<0||q.revision>c.revision;
          const fields=Object.fromEntries(Object.keys(c.shape).filter(k=>full||c.changed[k]>q.revision).map(k=>[k,clone(c.value[k])]));
          return {channel:q.channel,version:c.version,epoch:c.epoch,base:full?-1:q.revision,revision:c.revision,full,fields};
        }});
    }
    function forPlugin(entry,rtti,requireActive){
      const owner=entry.info.id,qualify=n=>{if(!nameOK(n))throw Error("Invalid channel name");return owner+":"+n;};
      const check=()=>{requireActive();if(closed)throw Error("State runtime stopped");};
      const onError=(phase,e)=>report(entry,phase,e);
      function notify(fn,...args){
        try{const result=fn(...args);if(result&&typeof result.then==="function"){Promise.resolve(result).catch(()=>{});throw Error("Async listener not supported");}}
        catch(e){onError("State/Event listener",e);}
      }
      const eventApi=Object.freeze({
        Declare(name,type){
          check();const id=qualify(name);rtti.GetType(type);
          if(events.has(id)||events.size>=128)throw Error("Duplicate event or event limit");
          events.set(id,{owner,type,validate:value=>rtti.Encode(type,value).value,listeners:new Set()});
          entry.cleanups.push(()=>events.delete(id));return id;
        },
        Subscribe(id,fn){
          check();const e=events.get(id);
          if(!e||typeof fn!=="function"||fn.constructor?.name==="AsyncFunction")throw Error("Invalid event subscription");
          if(e.owner!==owner&&!entry.info.dependencies.includes(e.owner))throw Error("Undeclared event dependency");
          if(e.listeners.size>=64)throw Error("Event listener limit");
          const listener={fn,notify};e.listeners.add(listener);
          const off=()=>e.listeners.delete(listener);entry.cleanups.push(off);return off;
        },
        Emit(name,value){
          check();const e=events.get(qualify(name));if(!e)throw Error("Event not declared");
          if(emitDepth>=8)throw Error("Event recursion limit");
          const validated=e.validate(value);budget(validated);emitDepth++;
          try{for(const listener of [...e.listeners])if(e.listeners.has(listener))listener.notify(listener.fn,clone(validated));}
          finally{emitDepth--;}
        }
      });
      const stateApi=Object.freeze({
        Define(name,opts){
          check();if(side!=="server"||!bridge)throw Error("State definition requires server RPC");
          const id=qualify(name);if(channels.has(id)||channels.size>=128||!opts||!versionOK(opts.version)||typeof opts.authorize!=="function"||opts.authorize.constructor?.name==="AsyncFunction")throw Error("Invalid state definition");
          if (opts.persist !== undefined && typeof opts.persist !== "boolean") {
            throw Error("persist must be boolean");
          }
          const persistent = opts.persist === true;
          if (persistent && (!channelStore || typeof channelStore.read !== "function" || typeof channelStore.write !== "function")) {
            throw Error("Persistent storage unavailable for " + id);
          }
          const shape = schema(rtti, opts.schema);
          const version = opts.version;
          const snapshot = (value, revision) => ({format:1, id, version, schema:shape, revision, value});
          let value = copyFields(rtti, shape, opts.initial, true);
          budget(value);
          let revision = 0;
          let needsInitialSave = false;
          if (persistent) {
            const saved = channelStore.read(id);
            if (saved === undefined) {
              needsInitialSave = true;
            } else {
              if (!saved || saved.format !== 1 || saved.id !== id || saved.version !== version ||
                  !Number.isSafeInteger(saved.revision) || saved.revision < 0) {
                throw Error("Incompatible persistent snapshot: " + id);
              }
              const storedFields = keys(saved.schema);
              if (storedFields.length !== Object.keys(shape).length ||
                  storedFields.some(key => !own(shape, key) || saved.schema[key] !== shape[key])) {
                throw Error("Persistent schema mismatch: " + id);
              }
              value = copyFields(rtti, shape, saved.value, true);
              budget(value);
              revision = saved.revision;
            }
          }
          install();
          if (needsInitialSave) channelStore.write(id, snapshot(value, revision));
          const c = {shape, value, version, persistent, revision, authorize:opts.authorize,
            epoch:epoch+"-"+(++serial), changed:Object.fromEntries(Object.keys(shape).map(k=>[k,revision]))};
          channels.set(id,c);entry.cleanups.push(()=>channels.delete(id));
          const live=()=>{check();if(channels.get(id)!==c)throw Error("Channel unavailable");};
          return Object.freeze({
            id,
            Get(){live();return clone(c.value);},
            Patch(patch){
              live();const next=copyFields(rtti,shape,patch);
              const delta=Object.keys(next).filter(k=>JSON.stringify(next[k])!==JSON.stringify(c.value[k]));
              if(!delta.length)return c.revision;
              const candidate={...c.value,...next};budget(candidate);
              if(c.revision===Number.MAX_SAFE_INTEGER)throw Error("State revision exhausted");
              const nextRevision = c.revision + 1;
              if (persistent) channelStore.write(id, snapshot(candidate, nextRevision));
              c.revision = nextRevision;
              c.value = candidate;
              for (const key of delta) c.changed[key] = nextRevision;
              return c.revision;
            }
          });
        },
        Watch(id,opts,fn){
          check();if(side!=="client"||!bridge)throw Error("State watch requires client RPC");
          if(!channelOK(id)||!opts||!versionOK(opts.version)||typeof fn!=="function"||fn.constructor?.name==="AsyncFunction"||watches.size>=32)throw Error("Invalid state watch");
          const shape=schema(rtti,opts.schema),version=opts.version;
          let value=null,currentEpoch=null,revision=-1,pending=null,dead=false,timer=null,interval=0,generation=0;
          function forget(){const had=value!==null;value=null;currentEpoch=null;revision=-1;if(had&&!dead)notify(fn,null,{full:true,revision:-1,changed:[]});}
          function alive(){check();if(dead)throw Error("Watch stopped");}
          function apply(reply,request){
            if(dead||closed)throw Error("Watch stopped");
            if(!reply||keys(reply).length!==7||reply.channel!==id||reply.version!==version||typeof reply.epoch!=="string"||reply.epoch.length>64||
               !Number.isSafeInteger(reply.revision)||reply.revision<0||typeof reply.full!=="boolean")throw Error("Invalid state reply");
            if(reply.full){
              if(reply.base!==-1||(currentEpoch===reply.epoch&&reply.revision<revision))throw Error("Invalid snapshot revision");
            }else if(value===null||reply.epoch!==currentEpoch||reply.base!==request.revision||reply.base!==revision||reply.revision<revision)throw Error("State revision mismatch");
            const patch=copyFields(rtti,shape,reply.fields,reply.full);
            if(!reply.full&&((reply.revision===revision&&Object.keys(patch).length)||(reply.revision>revision&&!Object.keys(patch).length)))throw Error("Invalid delta revision");
            const next=reply.full?patch:{...value,...patch};budget(next);
            const changed=Object.keys(patch),updated=reply.full||reply.revision!==revision;
            value=next;currentEpoch=reply.epoch;revision=reply.revision;
            if(updated)notify(fn,clone(value),{full:reply.full,revision,changed});
            return clone(value);
          }
          function sync(){
            try{alive();}catch(e){return Promise.reject(e);}
            if(pending)return pending;
            const request={channel:id,version,epoch:currentEpoch,revision};
            pending=Promise.resolve().then(()=>{alive();return bridge.call(endpoint,request);}).then(r=>apply(r,request))
              .catch(e=>{if(!dead&&!closed)forget();throw e;}).finally(()=>{pending=null;});
            return pending;
          }
          function pause(){if(interval){interval=0;generation++;polling--;if(timer!==null)clearTimeout(timer);timer=null;}}
          function schedule(token){if(interval&&!dead&&!closed&&token===generation)timer=setTimeout(()=>{timer=null;sync().catch(()=>{}).finally(()=>schedule(token));},interval);}
          function stop(){if(dead)return false;pause();dead=true;value=null;watches.delete(stop);return true;}
          watches.add(stop);entry.cleanups.push(stop);
          return Object.freeze({
            id,Get(){alive();return value===null?null:clone(value);},Sync:sync,
            Poll(ms=2000){alive();if(!Number.isInteger(ms)||ms<2000||ms>60000)throw Error("Poll interval must be 2000-60000ms");if(interval)throw Error("Already polling");if(polling>=4)throw Error("Polling limit");interval=ms;polling++;const token=++generation;schedule(token);return ()=>{if(token===generation)pause();};},
            Stop:stop
          });
        }
      });
      return {eventApi,stateApi};
    }
    return {forPlugin,counts:()=>({channels:channels.size,persistentChannels:[...channels.values()].filter(c=>c.persistent).length,watches:watches.size,events:events.size,polling}),stop(){closed=true;for(const stop of [...watches])stop();channels.clear();events.clear();if(removeRoute)removeRoute();}};
  }
  function createRuntime({side, mp, log=console, plugins=[], assets=[], bridge=null, ecsFactory=null, channelStore=null}) {
    const registry = new Map(), active = [], callbacks = new Map(), stagesSeen = new Set();
    if(!["client","server"].includes(side))throw Error("Invalid runtime side");
    let stopped = false, started = false, lastStage = -1;
    const openStates = new Set(), shutdownStates = [], pendingLifecycle = [];
    let deliveringLifecycle = false;
    const has=(obj,name)=>typeof obj?.[name]==="function";
    const client=side==="client", game=client?mp.game:null;
    const ecs = !client && ecsFactory && has(mp.events,"on") && has(mp.events,"off")
      ? ecsFactory(mp) : null;
    const capabilities=Object.freeze({binaryAbi:false,addressHooks:false,engineTypeRegistration:false,compiledAssets:true,
      namedHooks:client&&["observeBefore","observeAfter","override"].every(n=>has(game,n)),
      nativeTypes:client&&["getSingleton","toVariant","fromVariant"].every(n=>has(game,n)),
      gameLifecycle:client&&stages.every(n=>has(game,n)),runningTicks:client&&has(mp,"setTick")&&has(mp,"clearTick"),
      tweakDB:client&&["getFlat","getRecord","getRecords","query","setFlat","setFlats","setFlatNoUpdate","updateRecord","createRecord"].every(n=>has(game?.TweakDB,n)),
      rpc:!!bridge,services:true,localRTTI:true,typedValues:true,typedEvents:true,stateReplication:!!bridge,persistentState:!client&&!!bridge&&has(channelStore,"read")&&has(channelStore,"write"),entityComponents:!!ecs,
      entityBridge:client?["Player","Vehicle","Ped","Object"].every(k=>has(mp.network,"get"+k+"GameId")&&has(mp.network,"get"+k+"Id")):["players","vehicles","peds","objects"].every(k=>has(mp[k],"exists")&&has(mp[k],"at"))});
    const valueRegistry=makeValueRegistry();
    const errors=[];
    function report(entry,phase,e){
      const message=String(e).slice(0,300);
      if(errors.length<100)errors.push({plugin:entry.info.id,phase,message});
      log.error("[RED4ext-MP] "+entry.info.id+" "+phase+": "+message);
    }
    const pluginState=makePluginState({side,bridge,report,channelStore});
    const namedHooks = client ? createNamedHookRegistry(game, report) : null;
    const assetSet=new Set(assets);
    const services=new Map();
    for (const plugin of plugins) {
      if(!plugin||typeof plugin.Query!=="function"||typeof plugin.Main!=="function")throw Error("Invalid plugin");
      const raw=plugin.Query();
      if(!raw||!validPluginId(raw.id))throw Error("Invalid plugin");
      parseVersion(raw.version);
      if(raw.dependencies!==undefined&&!Array.isArray(raw.dependencies))throw Error("Invalid dependencies: "+raw.id);
      const requirements=(raw.dependencies||[]).map(dep=>{
        const d=typeof dep==="string"?{id:dep}:dep;
        if(!d||!validPluginId(d.id))throw Error("Invalid dependency: "+raw.id);
        if(d.minVersion!==undefined)parseVersion(d.minVersion);
        if(d.maxVersionExclusive!==undefined)parseVersion(d.maxVersionExclusive);
        if(d.minVersion&&d.maxVersionExclusive&&compareSem(d.minVersion,d.maxVersionExclusive,true)>=0)throw Error("Invalid dependency range: "+d.id);
        return Object.freeze({id:d.id,minVersion:d.minVersion,maxVersionExclusive:d.maxVersionExclusive});
      });
      if(new Set(requirements.map(d=>d.id)).size!==requirements.length)throw Error("Duplicate dependency: "+raw.id);
      if(raw.minRuntimeVersion!==undefined&&compareSem(VERSION,raw.minRuntimeVersion,true)<0)throw Error("Incompatible MP runtime: "+raw.id);
      const required=raw.requiresCapabilities??[];
      if(!Array.isArray(required)||required.some(k=>typeof k!=="string"||!Object.prototype.hasOwnProperty.call(capabilities,k)||!capabilities[k]))throw Error("Required capability unavailable: "+raw.id);
      if(raw.side!==undefined&&raw.side!==side)throw Error("Plugin side mismatch: "+raw.id);
      if(registry.has(raw.id))throw Error("Duplicate plugin: "+raw.id);
      if(plugin.Supports&&plugin.Supports()!==API_VERSION)throw Error("Incompatible API: "+raw.id);
      const info=Object.freeze({id:raw.id,name:typeof raw.name==="string"?raw.name:raw.id,author:typeof raw.author==="string"?raw.author:"",version:raw.version,
        dependencies:Object.freeze(requirements.map(d=>d.id)),requiresCapabilities:Object.freeze([...required]),side});
      registry.set(info.id,{plugin,info,requirements,cleanups:[],state:"registered"});
    }
    const order=[], visiting=new Set(), visited=new Set();
    function visit(id) {
      if (visiting.has(id)) throw Error("Circular dependency: "+id);
      if (visited.has(id)) return;
      const entry=registry.get(id);
      if (!entry) throw Error("Missing dependency: "+id);
      visiting.add(id);
      for(const dep of entry.requirements){
        visit(dep.id);
        const v=registry.get(dep.id).info.version;
        if((dep.minVersion&&compareSem(v,dep.minVersion,true)<0)||(dep.maxVersionExclusive&&compareSem(v,dep.maxVersionExclusive,true)>=0))throw Error("Incompatible dependency version: "+id+" -> "+dep.id+" ("+v+")");
      }
      visiting.delete(id); visited.add(id); order.push(entry);
    }
    for(const id of registry.keys()) visit(id);
    function makeSdk(entry) {
      const emit=(level,handle,message,args)=>{
        if(handle!==entry.info.id) throw Error("Invalid plugin handle");
        const text = args === undefined ? String(message) : formatLogMessage(message, args);
        (log[level]||log.log).call(log, "[RED4ext-MP/"+side+"/"+handle+"] "+text);
      };
      const logger={};
      for(const [name,level] of Object.entries({Trace:"debug",Debug:"debug",Info:"info",Warn:"warn",Error:"error",Critical:"error"})) {
        logger[name]=(handle,message)=>emit(level,handle,message);
        logger[name+"W"]=logger[name];
        logger[name+"F"]=logger[name+"WF"]=(handle,format,...args)=>emit(level,handle,format,args);
      }
      const requireActive=()=>{if(stopped||!active.includes(entry))throw Error("Plugin inactive or resource stopped");};
      const requireClient=()=>{if(side!=="client")throw Error("Game natives are client-only");requireActive();};
      const queueStage=(name,fn)=>{
        requireClient();
        if(!stages.includes(name)||typeof fn!=="function")throw Error("Invalid game stage");
        if(stages.indexOf(name) <= lastStage)throw Error("Stage already dispatched: "+name);
        let list = callbacks.get(name);
        if (!list) callbacks.set(name, list = new Set());
        const registration = {entry, fn};
        list.add(registration);
        return () => list.delete(registration);
      };
      const onStage=(name,fn)=>{queueStage(name,fn);return true;};
      const requireStage=(allowed)=>{
        requireClient();
        if(!allowed.some(s=>stagesSeen.has(s)))throw Error("Game stage not ready");
      };
      const checkHandle=h=>{if(h!==entry.info.id)throw Error("Invalid plugin handle");};
      const keyString=v=>{if(typeof v!=="string"||!v.length)throw Error("Expected nonempty native name");return v;};
      const call=(owner,name,args)=>{
        if(typeof owner?.[name]!=="function")throw Error("CyberMP API unavailable: "+name);
        return owner[name](...args);
      };
      const hook = (mode, cls, method, fn) => {
        requireClient();
        keyString(cls);
        keyString(method);
        return namedHooks.attach(entry, mode, cls, method, fn, install => {
          if (!stagesSeen.has('onInit')) return queueStage('onInit', install);
          install();
          return null;
        });
      };
      const detach = (handle, token) => {
        checkHandle(handle);
        return namedHooks?.detach(entry, token) ?? false;
      };
      const tweakMethods={GetFlat:"getFlat",GetRecord:"getRecord",GetRecords:"getRecords",Query:"query",SetFlat:"setFlat",SetFlats:"setFlats",SetFlatNoUpdate:"setFlatNoUpdate",Update:"updateRecord",UpdateRecord:"updateRecord",CreateRecord:"createRecord"};
      const tweak={};
      for(const [alias,method] of Object.entries(tweakMethods))tweak[alias]=(...args)=>{requireStage(["onTweak","onInit","onGameLoaded"]);keyString(args[0]);return call(mp.game.TweakDB,method,args);};
      const hashes={};
      for(const name of ["toCname","fromCname","toResref","fromResref","toTweakdbid","fromTweakdbid"])hashes[name]=v=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game.hashes,name,[keyString(v)]);};
      const types=new Map();
      const registerType=(name,kind)=>{requireActive();keyString(name);if(types.has(name)&&types.get(name)!==kind)throw Error("Conflicting type annotation");types.set(name,kind);return true;};
      const rtti=valueRegistry.forPlugin(entry,requireActive);
      const {eventApi,stateApi}=pluginState.forPlugin(entry,rtti,requireActive);
      const entityKinds={player:["Player","players"],vehicle:["Vehicle","vehicles"],ped:["Ped","peds"],object:["Object","objects"]};
      const ref=(kind,netId)=>rtti.Decode("NetworkEntityRef",rtti.Encode("NetworkEntityRef",{kind,netId}));
      const gameIdOk=id=>Number.isSafeInteger(id)&&id>0;
      const entities=Object.freeze({
        Ref:ref,
        FromGameId(kind,gameId){
          requireStage(["onGameLoaded"]);if(!gameIdOk(gameId))throw Error("Invalid or lossy game ID");
          ref(kind,0);const [label]=entityKinds[kind];
          const id=call(mp.network,"get"+label+"Id",[gameId]);
          if(!rtti.Validate("NetworkEntityRef",{kind,netId:id}))return null;
          return call(mp.network,"get"+label+"GameId",[id])===gameId?ref(kind,id):null;
        },
        ToGameId(value){
          requireStage(["onGameLoaded"]);const {kind,netId}=rtti.Encode("NetworkEntityRef",value).value;
          const [label]=entityKinds[kind],id=call(mp.network,"get"+label+"GameId",[netId]);
          if(!gameIdOk(id))return null;
          return call(mp.network,"get"+label+"Id",[id])===netId?id:null;
        },
        ResolveServer(value){
          requireActive();if(side!=="server")throw Error("Server entity lookup is server-only");
          const {kind,netId}=rtti.Encode("NetworkEntityRef",value).value;
          const pool=mp[entityKinds[kind][1]];
          if(!call(pool,"exists",[netId]))return null;
          // A lookup is not authorization; always verify ownership/dimension in the RPC handler.
          return call(pool,"at",[netId]);
        },
        GetLocalPlayerRef(){requireClient();return ref("player",call(mp.network,"getLocalPlayerId",[]));}
      });
      const states = {
        Type: EGameStateType,
        on: onStage,
        Add(handle, type, handlers) {
          checkHandle(handle);
          requireClient();
          return registerGameState(entry, type, handlers, onStage);
        }
      };
      return Object.freeze({
        apiVersion:API_VERSION, version:VERSION, runtime:"CyberMP", side, logger:Object.freeze(logger),
        config:Object.freeze({...entry.plugin.config}),
        services:Object.freeze({
          register(name,fn){
            if(stopped||!active.includes(entry)||typeof name!=="string"||!/^[a-z][a-z0-9_]{0,31}$/.test(name)||typeof fn!=="function")throw Error("Invalid service");
            const key=entry.info.id+":"+name;if(services.has(key))throw Error("Duplicate service: "+key);
            services.set(key,{entry,fn});entry.cleanups.push(()=>services.delete(key));return key;
          },
          call(pluginId,name,...args){
            if(stopped)throw Error("Resource stopped");
            if(pluginId!==entry.info.id&&!(entry.info.dependencies||[]).includes(pluginId))throw Error("Undeclared dependency: "+pluginId);
            const svc=services.get(pluginId+":"+name);if(!svc)throw Error("Service not found");
            return svc.fn(...args);
          }
        }),
        rpc:Object.freeze({
          register(name,options){
            if(!bridge)throw Error("RPC unavailable");
            if(stopped||!active.includes(entry))throw Error("Plugin inactive");
            if(typeof name!=="string"||!/^[a-z][a-z0-9_]{0,31}$/.test(name))throw Error("Invalid RPC method name");
            const remove=bridge.register(entry.info.id+":"+name,options);
            entry.cleanups.push(remove);return remove;
          },
          call(method,payload,player){
            if(!bridge||stopped||!active.includes(entry))return Promise.reject(Error("RPC unavailable"));
            return side==="server"?bridge.call(player,method,payload):bridge.call(method,payload);
          }
        }),
        gameStates:Object.freeze(states),
        capabilities, versions, rtti, entities, events:eventApi, state:stateApi,
        ecs:ecs?.forPlugin(entry,rtti,requireActive) ?? null,
        hooking:Object.freeze({
          Attach:(h,target,fn)=>{checkHandle(h);if(!target||typeof target!=="object"||!["before","after","override"].includes(target.mode))throw Error("Address-based Attach unavailable; specify {className,methodName,mode}");return hook({before:"observeBefore",after:"observeAfter",override:"override"}[target.mode],target.className,target.methodName,fn);},
          Detach:detach,
          ObserveBefore:(c,m,f)=>hook("observeBefore",c,m,f),
          ObserveAfter:(c,m,f)=>hook("observeAfter",c,m,f),
          Override:(c,m,f)=>hook("override",c,m,f)
        }),
        scripts:Object.freeze({
          Add:(h,path)=>{
            checkHandle(h);requireActive();
            if(typeof path!=="string")throw Error("Expected compiled script path");
            const key=path.replace(/^\.\//,"").replace(/\\/g,"/").replace(/\/$/,"");
            if(/\.reds$/i.test(key))throw Error("Compile .reds offline first");
            if(!key.startsWith("assets/")||key.split("/").some(s=>!s||s==="."||s===".."))throw Error("Invalid compiled script path");
            if(/\.redscripts?$/i.test(key)&&assetSet.has(key))return true;
            if([...assetSet].some(p=>p.startsWith(key+"/")&&/\.redscripts?$/i.test(p)))return true;
            throw Error("Compiled script not declared in assets.json");
          },
          // Metadata only, cannot register native RTTI types with the actual engine.
          RegisterNeverRefType:name=>registerType(name,"neverRef"),
          annotationScope:"plugin-local",
          RegisterMixedRefType:name=>registerType(name,"mixedRef"),
          GetRegisteredType:name=>types.get(name),
          ListRegisteredTypes:()=>Array.from(types,([name,kind])=>({name,kind}))
        }),
        game:Object.freeze({
          GetPlayer:()=>{requireStage(["onGameLoaded"]);return mp.game.GetPlayer();},
          GetSingleton:name=>{requireStage(["onInit","onGameLoaded"]);return call(mp.game,"getSingleton",[keyString(name)]);},
          ToVariant:(value,type)=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game,"toVariant",[value,keyString(type)]);},
          FromVariant:value=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game,"fromVariant",[value]);},
          hashes:Object.freeze(hashes),
          TweakDB:Object.freeze(tweak)
        }),
        onDispose:fn=>{requireActive();if(typeof fn!=="function")throw Error("Invalid cleanup");entry.cleanups.push(fn);}
      });
    }
    // A stage change or resource stop may be requested inside a plugin callback.
    // Finish the current delivery before running another phase or unloading plugins.
    function deliverLifecycle(action) {
      if (stopped) return;
      if (deliveringLifecycle) {
        pendingLifecycle.push(action);
        return;
      }
      deliveringLifecycle = true;
      try {
        for (let next = action; next && !stopped; next = pendingLifecycle.shift()) next();
      } finally {
        deliveringLifecycle = false;
        if (stopped) {
          pendingLifecycle.length = 0;
          finishStop();
        }
      }
    }

    function registerGameState(entry, type, handlers, onStage) {
      if (!Number.isInteger(type) || !stateNames[type] || !handlers || typeof handlers !== 'object') {
        throw Error('Invalid game state');
      }
      const stateName = stateNames[type];
      const methods = {};
      for (const key of ['OnEnter', 'OnUpdate', 'OnExit']) {
        const fn = handlers[key];
        if (fn === undefined) continue;
        if (typeof fn !== 'function' || ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'].includes(fn.constructor?.name)) {
          throw Error('Invalid game state callback: ' + key + ' must be synchronous');
        }
        methods[key] = fn;
      }

      const failed = Symbol('failed callback');
      function invoke(key) {
        try {
          const result = methods[key]?.call(handlers);
          if (result && typeof result.then === 'function') {
            Promise.resolve(result).catch(() => {});
            throw Error('Game state callbacks must be synchronous');
          }
          return result;
        } catch (error) {
          report(entry, stateName + '.' + key, error);
          return failed;
        }
      }
      if (type === EGameStateType.Shutdown) {
        shutdownStates.push(() => {
          if (invoke('OnEnter') !== failed && invoke('OnUpdate') === false) {
            report(entry, 'Shutdown.OnUpdate', 'No further tick is available during resourceStop');
          }
          invoke('OnExit');
        });
        return true;
      }

      if (methods.OnUpdate && !capabilities.runningTicks) throw Error('CyberMP tick API unavailable');
      const running = type === EGameStateType.Running;
      let tick = null, updating = false, retryOnUnload = false;
      function cancelUpdates() {
        updating = false;
        if (tick === null) return;
        try {
          mp.clearTick(tick);
          tick = null;
        } catch (error) {
          report(entry, stateName + '.clearTick', error);
          if (!retryOnUnload) {
            retryOnUnload = true;
            entry.cleanups.push(cancelUpdates);
          }
        }
      }
      function leave() {
        openStates.delete(leave);
        cancelUpdates();
        invoke('OnExit');
      }
      function update() {
        if (!updating || stopped) return;
        const result = invoke('OnUpdate');
        if (result === failed || (!running && result !== false)) cancelUpdates();
      }
      const onTick = () => { if (updating) deliverLifecycle(update); };
      return onStage(stages[type], () => {
        openStates.add(leave);
        if (invoke('OnEnter') === failed || stopped || !methods.OnUpdate) return;
        updating = true;
        if (!running) update();
        if (!updating || stopped) return;
        try {
          tick = mp.setTick(onTick);
        } catch (error) {
          updating = false;
          report(entry, stateName + '.setTick', error);
        }
      });
    }

    function dispatch(name) {
      const index = stages.indexOf(name);
      if (index < 0) throw Error('Invalid game stage: ' + name);
      if (!started || index <= lastStage) return;
      deliverLifecycle(() => {
        if (index <= lastStage) return;
        for (const leave of openStates) leave();
        if (stopped) return;
        lastStage = index;
        stagesSeen.add(name);
        const list = callbacks.get(name) || [];
        callbacks.delete(name);
        for (const {entry, fn} of list) {
          if (stopped) break;
          try { fn(); } catch (error) { report(entry, name, error); }
        }
      });
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      namedHooks?.pause();
      if (!deliveringLifecycle) finishStop();
    }
    function finishStop() {
      for (const leave of openStates) leave();
      for (const shutdown of shutdownStates.splice(0).reverse()) shutdown();
      for(const entry of active.splice(0).reverse()){
        try{entry.plugin.Main(entry.info.id,EMainReason.Unload,entry.sdk);}catch(e){report(entry,"Unload",e);}
        for(const fn of entry.cleanups.splice(0).reverse()){try{fn();}catch(e){report(entry,"Dispose",e);}}
        entry.state="unloaded";
      }
      namedHooks?.clear();
      callbacks.clear();services.clear();pluginState.stop();valueRegistry.clear();ecs?.stop();
    }
    function start(){
      if(stopped||started)throw Error("Runtime already used");
      if(client&&!capabilities.gameLifecycle)throw Error("CyberMP lifecycle API unavailable");
      started=true;
      try{
        ecs?.start();
        for(const entry of order){
          entry.sdk=makeSdk(entry); active.push(entry);entry.state="loading";
          const result=entry.plugin.Main(entry.info.id,EMainReason.Load,entry.sdk);
          if(result===false||(result&&typeof result.then==="function"))throw Error("Plugin load failed: "+entry.info.id);
          if(stopped)return;
          entry.state="active";
        }
      }catch(e){stop();throw e;}
      if(side==="client") {
        try{for(const name of stages){if(stopped)break;mp.game[name](()=>dispatch(name));}}catch(e){stop();throw e;}
      }
    }
    return Object.freeze({start,stop,dispatch,diagnostics:()=>({side,version:VERSION,started,stopped,capabilities:{...capabilities},registry:valueRegistry.counts(),ecs:ecs?.counts() ?? null,replication:pluginState.counts(),stages:[...stagesSeen],plugins:[...registry.values()].map(e=>({id:e.info.id,version:e.info.version,state:e.state})),errors:errors.map(e=>({...e}))}),list:()=>active.map(e=>({...e.info})),get stopped(){return stopped;}});
  }
  return Object.freeze({createRuntime,EMainReason,EGameStateType,API_VERSION,VERSION,versions});
})();
