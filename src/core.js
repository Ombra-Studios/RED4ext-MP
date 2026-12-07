// Source-level adaptation of the RED4ext v1 plugin lifecycle. Not its binary ABI.
const RED4extMP = (() => {
  const EMainReason = Object.freeze({Load:0, Unload:1});
  const API_VERSION = 1;
  const VERSION = "0.3.1";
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
  // Plugin registration, ordering and loading go through createPluginLoader (src/plugin-loader.js).
  // isolatePlugins:false keeps the strict v0.1 contract of createRuntime (any rejected plugin throws here,
  // a failed Main(Load) unloads everything). The packaged resource passes true: per-plugin isolation as upstream.
  let sdkValues = null;
  const getValues = () => sdkValues ??= createSdkValues(versions);
  const asyncKinds = ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'];
  function createRuntime({side, mp, log=console, plugins=[], assets=[], bridge=null, ecsFactory=null, channelStore=null,
    loaderConfig=null, isolatePlugins=false, sinks=null, faults=null, streams=null, mpClassesCatalog=null, allowTerminate=false,
    gameVersionProbes=null}) {
    const callbacks = new Map(), stagesSeen = new Set();
    if(!["client","server"].includes(side))throw Error("Invalid runtime side");
    if(typeof allowTerminate!=="boolean")throw Error("allowTerminate must be boolean");
    // Embedder option (the packaged resource does not set it): game version probe chains replacing the default
    // inkMenuScenario probe ([] disables it), see src/game-natives.js.
    if(gameVersionProbes!==null&&!Array.isArray(gameVersionProbes))throw Error("gameVersionProbes must be an array or null");
    let stopped = false, started = false, lastStage = -1;
    const openStates = new Set(), shutdownStates = [], pendingLifecycle = [];
    let deliveringLifecycle = false;
    const has=(obj,name)=>typeof obj?.[name]==="function";
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    const client=side==="client", game=client?mp.game:null;
    const ecs = !client && ecsFactory && has(mp.events,"on") && has(mp.events,"off")
      ? ecsFactory(mp) : null;
    // Pure SDK modules bundled before core.js; each is optional so a partial bundle still starts.
    const hashing = typeof RED4extMPHashing !== "undefined" ? RED4extMPHashing : null;
    const containers = typeof RED4extMPContainers !== "undefined" ? RED4extMPContainers : null;
    const nativeEnums = typeof RED4extMPNativeEnums !== "undefined" ? RED4extMPNativeEnums : null;
    // Opt-in at build time (RED4EXT_MP_NATIVE_CLASSES=1, tools/build.cjs): engine class metadata, never instances.
    const nativeClasses = typeof RED4extMPNativeClasses !== "undefined" ? RED4extMPNativeClasses : null;
    const scriptModel = typeof RED4extMPScriptModel !== "undefined" ? RED4extMPScriptModel : null;
    const values = getValues();
    const errors=[];
    const journal = faults ?? (typeof createFaultJournal === "function" ? createFaultJournal({side, sink:{log(){}}}) : null);
    // An integrator journal (server-entry.js: sink = loader log, console + file) already prints every fault;
    // the built-in fallback journal has a silent sink, so the console line comes from here.
    const journalEchoes = !!faults;
    function report(entry,phase,e){
      const message=String(e).slice(0,300);
      if(errors.length<100)errors.push({plugin:entry.info.id,phase,message});
      let recorded=false;
      if(journal){try{journal.record(entry.info.id,phase,e);recorded=true;}catch(_){}}
      if(!(journalEchoes&&recorded))log.error("[RED4ext-MP] "+entry.info.id+" "+phase+": "+message);
    }
    // Runtime-wide stage gate (per-plugin liveness is checked by the plugin-scoped wrappers).
    const stageReady=allowed=>{
      if(!client)throw Error("Game natives are client-only");
      if(!allowed.some(s=>stagesSeen.has(s)))throw Error("Game stage not ready");
    };
    const rttiRegistry = typeof createRttiRegistry === "function" ? createRttiRegistry({hashing, engineEnums:nativeEnums, engineClasses:nativeClasses}) : null;
    const layouts = typeof createEngineLayouts === "function" ? createEngineLayouts({hashing, side, mp, requireStage:stageReady}) : null;
    const natives = typeof createGameNatives === "function"
      ? createGameNatives({side, mp, report, requireStage:stageReady, hashing, values, rtti:rttiRegistry?.system ?? null, flatValues:layouts?.FlatValues ?? null, versionProbes:gameVersionProbes}) : null;
    // MpClasses (src/natives-classes.js): the catalog is an opt-in build artifact (npm run gen:mpclasses). Its flags are
    // copied only after preload() validated it; a rejected catalog leaves them false and every call throws.
    const classes = typeof createNativesClasses === "function"
      ? createNativesClasses({side, mp, requireStage:stageReady, catalog:client ? mpClassesCatalog : null}) : null;
    let classCatalogReady = false;
    if (classes && client && mpClassesCatalog !== null && mpClassesCatalog !== undefined) {
      try { classes.preload(); classCatalogReady = true; }
      catch (e) { (log.warn||log.log).call(log, "[RED4ext-MP] MpClasses catalog rejected: " + String(e && e.message || e).slice(0, 300)); }
    }
    const facades = typeof createGameFacades === "function"
      ? createGameFacades({side, mp, report, requireStage:stageReady, allowTerminate}) : null;
    // Client only (tools/build.cjs SIDE_FIRST.client): every depot call throws on the server.
    const depot = client && typeof createResourceDepot === "function" ? createResourceDepot({side, mp, hashing, assets}) : null;
    const scriptRegistry = typeof createScriptRegistry === "function"
      ? createScriptRegistry({assets, report, logWarn:m=>(log.warn||log.log).call(log,m)}) : null;
    const nat = natives?.capabilities ?? {};
    const fac = facades?.capabilities ?? {}, cls = classes?.capabilities ?? {};
    // Server timers: setTimeout chains, https://docs.cyber.mp/guides/recipes/hotreload/
    const serverTimers = !client && typeof setTimeout === "function" && typeof clearTimeout === "function";
    // Client ticks: https://docs.cyber.mp/reference/client/api/global/mpclient/#settick and #cleartick
    const clientTicks = client && has(mp,"setTick") && has(mp,"clearTick");
    const serverStates = !client && typeof createGameStateSystem === "function"
      ? createGameStateSystem({side:"server", report, deliver:fn=>deliverLifecycle(fn), values:EGameStateType}) : null;
    // Flags derived from the host are accessors (live(...)): they read the host each time they are read. CyberMP binds
    // mp.game.TweakDB at onTweak and the game classes and globals at onInit (https://docs.cyber.mp/guides/client/lifecycle/),
    // after this object is created, also when the resource restarts in a loaded world. Measured on a real client (game
    // 2.5): values computed here once stayed false for scriptGameInstance, tweakDB, pauseEvents, engineFacade,
    // gameSystemFacade, savingLock and physicsTrace although the calls worked after the world loaded. A flag is false
    // before its stage and true afterwards; CAPABILITY_STAGE below tells the loader which stage decides a requirement.
    const live=get=>({live:get});
    const ticksNow=()=>client&&has(mp,"setTick")&&has(mp,"clearTick");
    const capabilitySpec={binaryAbi:false,addressHooks:false,engineTypeRegistration:false,compiledAssets:true,
      namedHooks:live(()=>client&&["observeBefore","observeAfter","override"].every(n=>has(game,n))),
      nativeTypes:live(()=>client&&["getSingleton","toVariant","fromVariant"].every(n=>has(game,n))),
      gameLifecycle:live(()=>client&&stages.every(n=>has(game,n))),runningTicks:live(ticksNow),
      tweakDB:live(()=>client&&["getFlat","getRecord","getRecords","query","setFlat","setFlats","setFlatNoUpdate","updateRecord","createRecord"].every(n=>has(game?.TweakDB,n))),
      rpc:!!bridge,services:true,localRTTI:true,typedValues:true,typedEvents:true,stateReplication:!!bridge,persistentState:!client&&!!bridge&&has(channelStore,"read")&&has(channelStore,"write"),entityComponents:!!ecs,
      entityBridge:live(()=>client?["Player","Vehicle","Ped","Object"].every(k=>has(mp.network,"get"+k+"GameId")&&has(mp.network,"get"+k+"Id")):["players","vehicles","peds","objects"].every(k=>has(mp[k],"exists")&&has(mp[k],"at"))),
      gameCalls:live(()=>nat.gameCalls===true),scriptGameInstance:live(()=>nat.scriptGameInstance===true),variants:live(()=>nat.variants===true),
      nativeFunctionBinding:live(()=>nat.nativeFunctionBinding===true),systemUpdate:live(()=>nat.systemUpdate===true),launchParameters:live(()=>nat.launchParameters===true),
      // The game version is known only after onGameLoaded; see diagnostics().gameVersion.
      gameVersion:false,
      hashing:!!hashing,bigint:hashing?.capabilities?.bigint===true,sdkValues:true,containers:!!containers,
      weakRefs:containers?.capabilities?.weakRefs===true,nativeEnums:!!nativeEnums,rttiSystem:!!rttiRegistry,
      jobs:live(()=>!!containers&&(ticksNow()||serverTimers)),serverTicks:serverTimers,serverGameStates:!!serverStates&&serverTimers,
      fileLogs:!client&&sinks?.counts?.().fileOutput===true,fileStreams:!client&&!!containers&&!!streams,
      // v0.3.0 modules (false when the module is not bundled or the host function is missing).
      nativeClasses:!!nativeClasses,engineLayouts:!!layouts,localizedText:layouts?.capabilities?.localizedText===true,
      scriptReport:!!scriptModel,archiveIndex:depot?.capabilities?.indexFile===true,
      classCatalog:live(()=>classCatalogReady&&cls.classCatalog===true),staticCalls:live(()=>classCatalogReady&&cls.staticCalls===true),
      constructors:live(()=>classCatalogReady&&cls.constructors===true),scriptStack:live(()=>!!classes&&nat.gameCalls===true),
      physicsTrace:live(()=>fac.trace===true),engineFacade:live(()=>fac.engineGlobals===true),engineTerminate:live(()=>fac.terminate===true),
      gameSystemFacade:live(()=>fac.gameSystems===true),pauseEvents:live(()=>fac.pauseEvents===true),streamingWorldLoaded:live(()=>fac.streamingWorldLoaded===true),
      savingLock:live(()=>fac.savingLock===true),entityFacade:live(()=>fac.entities===true),inkWidgets:live(()=>fac.widgets===true)};
    const capabilities={};
    for(const [name,value] of Object.entries(capabilitySpec)){
      if(value!==null&&typeof value==="object"&&typeof value.live==="function")Object.defineProperty(capabilities,name,{enumerable:true,get:value.live});
      else capabilities[name]=value;
    }
    Object.freeze(capabilities);
    // The stage that binds what a capability needs: TweakDB at onTweak, game classes and globals at onInit. Until that
    // stage was dispatched a false flag is undecided, so a plugin requiring it is loaded and checked again at the stage
    // (plugin-loader.js deferCapabilityCheck). null: decided now (server, not stage-bound, or the stage already passed).
    const CAPABILITY_STAGE={tweakDB:"onTweak",scriptGameInstance:"onInit",physicsTrace:"onInit",engineFacade:"onInit",
      engineTerminate:"onInit",gameSystemFacade:"onInit",pauseEvents:"onInit",savingLock:"onInit"};
    const capabilityStage=name=>client&&own(CAPABILITY_STAGE,name)&&!stagesSeen.has(CAPABILITY_STAGE[name])?CAPABILITY_STAGE[name]:null;
    const valueRegistry=makeValueRegistry();
    const pluginState=makePluginState({side,bridge,report,channelStore});
    const namedHooks = client ? createNamedHookRegistry(game, report) : null;
    const assetSet=new Set(assets);
    const services=new Map();
    const strip=m=>String(m).replace(/^\[RED4ext-MP\] /,"");
    // Loader messages (upstream PluginSystem wording) go to the loader log file when configured, to the console in
    // isolation mode, and are dropped in strict mode, where every rejection throws from createRuntime instead.
    const loaderLog = sinks
      ? Object.fromEntries(["debug","info","warn","error","log"].map(l=>[l,m=>sinks.loader.log(l==="log"?"info":l,strip(m))]))
      : isolatePlugins ? log : Object.freeze({debug(){},info(){},warn(){},error(){},log(){}});
    const loader = createPluginLoader({side, values, log:loaderLog, report, config:loaderConfig, capabilities, capabilityStage,
      runtimeCheck: client && natives ? rt => natives.gameVersion.evaluate(rt) : null,
      validPluginId, parseVersion, compareSem, mpVersion:VERSION, isStopped:()=>stopped});
    const registration = loader.register(Array.from(plugins));
    const ordering = loader.order(registration.accepted);
    if(!isolatePlugins){
      const bad=registration.rejected.find(r=>r.kind==="not-a-plugin"||r.kind==="incompatible");
      if(bad)throw Error("Plugin rejected "+(bad.id?bad.id:"#"+bad.index)+" ("+bad.phase+"): "+bad.reason);
      if(ordering.skipped.length)throw Error("Plugin rejected "+ordering.skipped[0].id+": "+ordering.skipped[0].reason);
    }
    const entries = registration.accepted, order = ordering.ordered;
    const isLive = entry => !stopped && (entry.state==="active"||entry.state==="loading"||entry.state==="unloading");
    // Per-runtime SDK values shared by every plugin.
    // https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/ (fromCname)
    const stageHashes = client ? Object.freeze({fromCname:v=>{stageReady(["onTweak","onInit","onGameLoaded"]);if(!has(mp.game?.hashes,"fromCname"))throw Error("CyberMP API unavailable: fromCname");return mp.game.hashes.fromCname(v);}}) : null;
    const sdkContainers = containers ? Object.freeze(Object.fromEntries(Object.entries(containers).filter(([k])=>k!=="createJobQueue"&&k!=="createFileStreamFactory"))) : null;
    const jobScheduler = clientTicks
      // https://docs.cyber.mp/reference/client/api/global/mpclient/#settick (one-shot: cleared on first frame)
      ? {schedule:fn=>{const h={id:null,done:false};h.id=mp.setTick(()=>{if(h.done)return;h.done=true;try{mp.clearTick(h.id);}catch(_){}fn();});return h;},
         cancel:h=>{if(h&&!h.done){h.done=true;mp.clearTick(h.id);}}}
      // https://docs.cyber.mp/guides/recipes/hotreload/ (server setTimeout)
      : serverTimers ? {schedule:fn=>setTimeout(fn,0),cancel:id=>clearTimeout(id)} : null;
    const runtimeInfo=()=>Object.freeze({side,host:"CyberMP",version:VERSION,gameVersion:natives?.gameVersion.get()??null,gameVersionStatus:natives?.gameVersion.status()??"unavailable"});
    function makeSdk(entry) {
      const levelNames={Trace:"trace",Debug:"debug",Info:"info",Warn:"warn",Error:"error",Critical:"critical"};
      const pluginSink=sinks?sinks.forPlugin(entry.info.id):null;
      const emit=(name,level,handle,message,args)=>{
        if(handle!==entry.info.id) throw Error("Invalid plugin handle");
        const text = args === undefined ? String(message) : formatLogMessage(message, args);
        // Server with config/fs: per-plugin rotating file + console through the configured level (plugin-logs.js).
        if(pluginSink){pluginSink.log(levelNames[name],text);return;}
        (log[level]||log.log).call(log, "[RED4ext-MP/"+side+"/"+handle+"] "+text);
      };
      const logger={};
      for(const [name,level] of Object.entries({Trace:"debug",Debug:"debug",Info:"info",Warn:"warn",Error:"error",Critical:"error"})) {
        logger[name]=(handle,message)=>emit(name,level,handle,message);
        logger[name+"W"]=logger[name];
        logger[name+"F"]=logger[name+"WF"]=(handle,format,...args)=>emit(name,level,handle,format,args);
      }
      const requireActive=()=>{if(!isLive(entry))throw Error("Plugin inactive or resource stopped");};
      // CNamePool: one pool per plugin (own quota, Clear only touches the caller's names), emptied at unload.
      const pool = hashing ? hashing.createNamePool({hostHashes:stageHashes, limit:4096}) : null;
      if(pool)entry.cleanups.push(()=>pool.Clear());
      const gated=fn=>(...args)=>{requireActive();return fn(...args);};
      const namePool = pool ? Object.freeze({capabilities:pool.capabilities, Add:gated(pool.Add), Get:gated(pool.Get), Has:gated(pool.Has),
        Size:gated(pool.Size), Clear:gated(()=>pool.Clear())}) : null;
      const sdkHashing = hashing ? Object.freeze({...hashing, namePool}) : null;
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
        stageReady(allowed);
      };
      const checkHandle=h=>{if(h!==entry.info.id)throw Error("Invalid plugin handle");};
      const keyString=v=>{if(typeof v!=="string"||!v.length)throw Error("Expected nonempty native name");return v;};
      const call=(owner,name,args)=>{
        if(typeof owner?.[name]!=="function")throw Error("CyberMP API unavailable: "+name);
        return owner[name](...args);
      };
      // Named hooks: https://docs.cyber.mp/guides/client/observes/ and https://docs.cyber.mp/guides/client/overrides/
      // Every live token is recorded (bounded: new hooks over the limit are refused), so Detach-by-target and the
      // unload cleanup below always find it. With isolatePlugins one plugin can unload while the runtime keeps running.
      const hookTargets=new Map(), holders=new Map(); // token -> {cls,method,mode}; token -> original holder
      const hook = (mode, cls, method, fn) => {
        requireClient();
        keyString(cls);
        keyString(method);
        if(hookTargets.size>=1024)throw Error("Hook limit reached (1024 per plugin)");
        const token = namedHooks.attach(entry, mode, cls, method, fn, install => {
          if (!stagesSeen.has('onInit')) return queueStage('onInit', install);
          install();
          return null;
        });
        hookTargets.set(token,{cls,method,mode});
        return token;
      };
      const release=token=>{
        const ok=namedHooks?.detach(entry,token)??false;
        if(hookTargets.has(token)){
          hookTargets.delete(token);
          const holder=holders.get(token);
          if(holder){holders.delete(token);try{holder.call=null;}catch(_){}}
        }
        return ok;
      };
      // Unload: drop every binding (observers go inert, a pending onInit install is cancelled, the override slot is freed).
      if(namedHooks)entry.cleanups.push(()=>{for(const t of [...hookTargets.keys()])release(t);});
      const v1Modes={before:"observeBefore",after:"observeAfter",override:"override"};
      const hostModes=new Set(Object.values(v1Modes));
      // v1 Hooking::Attach(handle, target, detour, original): target is {className, methodName, mode} instead of an
      // address; `original` is a writable holder whose .call(...) continues into the original method (override only).
      const attach=(h,target,fn,original)=>{
        checkHandle(h);
        if(!target||typeof target!=="object"||!own(v1Modes,target.mode))throw Error("Address-based Attach unavailable; specify {className,methodName,mode}");
        const mode=v1Modes[target.mode];
        if(original===undefined||original===null)return hook(mode,target.className,target.methodName,fn);
        if(typeof original!=="object"||Object.isFrozen(original))throw Error("Attach: original must be a writable object holder");
        if(mode!=="override")throw Error("Attach: original is only available for override hooks");
        if(typeof fn!=="function"||asyncKinds.includes(fn.constructor?.name))throw Error("Invalid synchronous hook");
        const stack=[];
        const token=hook(mode,target.className,target.methodName,(...args)=>{stack.push(args[args.length-1]);try{return fn(...args);}finally{stack.pop();}});
        holders.set(token,original);
        original.call=(...args)=>{if(!stack.length)throw Error("original is only callable during the hooked call");return stack[stack.length-1](...args);};
        return token;
      };
      // v1 Hooking::Detach(handle, target): every hook of this plugin at {className, methodName, mode?}, or one token.
      const detach = (handle, target) => {
        checkHandle(handle);
        if(typeof target==="number"||typeof target==="bigint")throw Error("Address-based Detach unavailable; specify {className,methodName,mode?} or a hook token");
        if(target&&typeof target==="object"){
          const wanted=target.mode===undefined?null:own(v1Modes,target.mode)?v1Modes[target.mode]:hostModes.has(target.mode)?target.mode:undefined;
          if(wanted===undefined)return false;
          let count=0;
          for(const [token,t] of [...hookTargets])if(t.cls===target.className&&t.method===target.methodName&&(wanted===null||t.mode===wanted)&&release(token))count++;
          return count>0;
        }
        return release(target);
      };
      const tweakMethods={GetFlat:"getFlat",GetRecord:"getRecord",GetRecords:"getRecords",Query:"query",SetFlat:"setFlat",SetFlats:"setFlats",SetFlatNoUpdate:"setFlatNoUpdate",Update:"updateRecord",UpdateRecord:"updateRecord",CreateRecord:"createRecord"};
      const tweak={};
      for(const [alias,method] of Object.entries(tweakMethods))tweak[alias]=(...args)=>{requireStage(["onTweak","onInit","onGameLoaded"]);keyString(args[0]);return call(mp.game.TweakDB,method,args);};
      const hashes={};
      for(const name of ["toCname","fromCname","toResref","fromResref","toTweakdbid","fromTweakdbid"])hashes[name]=v=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game.hashes,name,[keyString(v)]);};
      const types=new Map();
      const registerType=(name,kind)=>{
        requireActive();keyString(name);
        if(types.has(name)&&types.get(name)!==kind)throw Error("Conflicting type annotation");
        types.set(name,kind);
        // Global, upstream-shaped list (diagnostics and tools/script-report.cjs only; there is no compiler).
        if(scriptRegistry&&/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)&&name.length<=256)scriptRegistry[kind==="neverRef"?"RegisterNeverRefType":"RegisterMixedRefType"](name);
        return true;
      };
      const scriptView=scriptRegistry?scriptRegistry.forPlugin(entry,requireActive):null;
      if(scriptRegistry)entry.cleanups.push(()=>scriptRegistry.removePlugin(entry.info.id));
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
          if (client) {
            requireClient();
            return registerGameState(entry, type, handlers, onStage);
          }
          // Server: StateSystem port (src/game-state-system.js) driven by setTimeout ticks.
          requireActive();
          if (!serverStates) throw Error('Server game states unavailable');
          return serverStates.add(entry, type, handlers);
        }
      };
      // Job queues (RED4ext JobQueue adaptation, src/sdk-containers.js); every queue stops at plugin unload.
      const queues=new Set();
      entry.cleanups.push(()=>{for(const q of [...queues]){try{q.Stop();}catch(e){report(entry,"JobQueue.Stop",e);}}queues.clear();});
      const jobs=Object.freeze({
        CreateQueue(handle,opts={}){
          checkHandle(handle);requireActive();
          if(!containers||!jobScheduler)throw Error("Job queues unavailable: no documented scheduler");
          if(!opts||typeof opts!=="object")throw Error("Invalid job queue options");
          if(queues.size>=32)throw Error("Job queue limit reached");
          const queue=containers.createJobQueue({...(opts.group!==undefined?{group:opts.group}:{}),...(opts.params!==undefined?{params:opts.params}:{}),
            schedule:jobScheduler.schedule,cancel:jobScheduler.cancel,report:e=>report(entry,"JobQueue",e)});
          queues.add(queue);
          return queue;
        }
      });
      // The factory (and every writer it opened) checks liveness on Open and before each commit: a reference kept
      // past Main(Load) failure, unload or resourceStop throws instead of writing.
      let fileStreams=null,streamsDead=false;
      entry.cleanups.push(()=>{streamsDead=true;fileStreams=null;});
      const getFileStreams=()=>{
        if(streamsDead||!isLive(entry)||!capabilities.fileStreams)return null;
        return fileStreams??=containers.createFileStreamFactory(streams.fs,streams.path,streams.root,entry.info.id,undefined,
          ()=>{if(streamsDead)throw Error("Plugin inactive or resource stopped");requireActive();});
      };
      const installOverride = client && namedHooks && has(game,"override")
        ? (_owner, cls, method, callback) => { const token = hook("override", cls, method, callback); return () => release(token); }
        : undefined;
      const baseNatives = natives ? natives.forPlugin(entry, requireActive, {onStage:queueStage, installOverride}) : null;
      // ExecuteStaticFunction/GetClass/New and the limited CStack come from src/natives-classes.js (MpClasses catalog).
      const classApi = classes ? classes.forPlugin(entry, requireActive, {natives:baseNatives}) : null;
      const gameNatives = baseNatives && classApi ? Object.freeze({...baseNatives, ExecuteStaticFunction:classApi.ExecuteStaticFunction,
        GetClass:classApi.GetClass, New:classApi.New, classCapabilities:classApi.capabilities}) : baseNatives;
      const scriptModelApi = scriptModel ? scriptModel.forPlugin(requireActive) : null;
      const scripting = classApi || scriptModelApi ? Object.freeze({Stack:classApi ? classApi.Stack : null,
        ScriptReport:scriptModelApi ? scriptModelApi.ScriptReport : null, Scripted:scriptModelApi ? scriptModelApi.Scripted : null}) : null;
      const gameFacades = facades ? facades.forPlugin(entry, requireActive) : null;
      const engineLayouts = layouts ? layouts.forPlugin(entry, requireActive) : null;
      const resourceDepot = depot ? depot.forPlugin(entry, requireActive) : null;
      const rttiSystem = rttiRegistry ? rttiRegistry.forPlugin(entry, requireActive, {report}) : null;
      const legacyHooking=Object.freeze({
        Attach:attach,
        Detach:detach,
        ObserveBefore:(c,m,f)=>hook("observeBefore",c,m,f),
        ObserveAfter:(c,m,f)=>hook("observeAfter",c,m,f),
        Override:(c,m,f)=>hook("override",c,m,f)
      });
      const scripts=Object.freeze({
        Add:(h,path)=>{
          checkHandle(h);requireActive();
          if(typeof path!=="string")throw Error("Expected compiled script path");
          const key=path.replace(/^\.\//,"").replace(/\\/g,"/").replace(/\/$/,"");
          if(/\.reds$/i.test(key))throw Error("Compile .reds offline first");
          if(!key.startsWith("assets/")||key.split("/").some(s=>!s||s==="."||s===".."))throw Error("Invalid compiled script path");
          const declared=(/\.redscripts?$/i.test(key)&&assetSet.has(key))||[...assetSet].some(p=>p.startsWith(key+"/")&&/\.redscripts?$/i.test(p));
          if(!declared)throw Error("Compiled script not declared in assets.json");
          // The global registry's verdict is the result (false at its 1024-entry limit), never a silent success.
          if(scriptView&&scriptView.Add(h,key)!==true)return false;
          return true;
        },
        // Metadata only, cannot register native RTTI types with the actual engine.
        RegisterNeverRefType:name=>registerType(name,"neverRef"),
        annotationScope:"plugin-local",
        RegisterMixedRefType:name=>registerType(name,"mixedRef"),
        GetRegisteredType:name=>types.get(name),
        ListRegisteredTypes:()=>Array.from(types,([name,kind])=>({name,kind})),
        GetGlobalRefType:name=>scriptRegistry?scriptRegistry.GetRefType(name):types.get(name),
        ListScripts:()=>scriptRegistry?scriptRegistry.List():[]
      });
      return createPluginLoader.makeSdkTable({
        // v0.1 contract kept: sdk.runtime === "CyberMP". The upstream v1 Sdk::runtime value lives in runtimeVersion.
        runtime:"CyberMP",
        logger:Object.freeze(logger), hooking:legacyHooking, gameStates:Object.freeze(states), scripts,
        extras:{
          apiVersion:API_VERSION, version:VERSION, host:"CyberMP", side,
          // Upstream v1 Sdk::runtime (const SemVer*): product version of the running game (Runtime.hpp rule, 2.50 -> 2.5.0),
          // known after onGameLoaded on the client; null before, for hotfix builds (no documented product SemVer) and on the server.
          get runtimeVersion(){return natives?.gameVersion.sdkRuntimeSemVer() ?? null;},
          // MP extra: the game's FileVer (what PluginInfo.runtime is compared with), same lifetime as runtimeVersion.
          get runtimeFileVer(){return natives?.gameVersion.get()?.fileVer ?? null;},
          get runtimeInfo(){return runtimeInfo();},
          config:Object.freeze({...entry.plugin.config}),
          services:Object.freeze({
            register(name,fn){
              if(!isLive(entry)||typeof name!=="string"||!/^[a-z][a-z0-9_]{0,31}$/.test(name)||typeof fn!=="function")throw Error("Invalid service");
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
              if(!isLive(entry))throw Error("Plugin inactive");
              if(typeof name!=="string"||!/^[a-z][a-z0-9_]{0,31}$/.test(name))throw Error("Invalid RPC method name");
              const remove=bridge.register(entry.info.id+":"+name,options);
              entry.cleanups.push(remove);return remove;
            },
            call(method,payload,player){
              if(!bridge||!isLive(entry))return Promise.reject(Error("RPC unavailable"));
              return side==="server"?bridge.call(player,method,payload):bridge.call(method,payload);
            }
          }),
          capabilities, versions, rtti, entities, events:eventApi, state:stateApi,
          ecs:ecs?.forPlugin(entry,rtti,requireActive) ?? null,
          game:Object.freeze({
            GetPlayer:()=>{requireStage(["onGameLoaded"]);return call(mp.game,"GetPlayer",[]);},
            GetSingleton:name=>{requireStage(["onInit","onGameLoaded"]);return call(mp.game,"getSingleton",[keyString(name)]);},
            ToVariant:(value,type)=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game,"toVariant",[value,keyString(type)]);},
            FromVariant:value=>{requireStage(["onTweak","onInit","onGameLoaded"]);return call(mp.game,"fromVariant",[value]);},
            hashes:Object.freeze(hashes),
            TweakDB:Object.freeze(tweak)
          }),
          hashing:sdkHashing, values, containers:sdkContainers, jobs, rttiSystem, natives:gameNatives, nativeEnums,
          nativeClasses, scripting, facades:gameFacades, engineLayouts, resourceDepot,
          get fileStreams(){return getFileStreams();},
          onDispose:fn=>{requireActive();if(typeof fn!=="function")throw Error("Invalid cleanup");entry.cleanups.push(fn);}
        }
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
    // CyberMP reports the game version only after the world loads (game-natives.js, probe labelled inferred).
    // Non-independent plugins stay "pending" until then and are unloaded late when they do not match (L6).
    function checkGameRuntime() {
      if (!client || !natives) return;
      try { natives.gameVersion.resolve(); } catch (_) { /* unresolved: pending plugins stay pending */ }
      try { loader.deferRuntimeCheck(rt => natives.gameVersion.evaluate(rt)); }
      catch (error) { log.error("[RED4ext-MP] runtime check failed: " + String(error).slice(0, 300)); }
    }
    // A plugin that requires a capability the host binds at a stage (CAPABILITY_STAGE) was loaded with the requirement
    // pending. It is decided here, once the stage was dispatched and before the stage callbacks run: a plugin whose
    // capability is still missing is unloaded and listed as incompatible, like a late runtime mismatch.
    function checkStageCapabilities(index) {
      if (!client) return;
      try { loader.deferCapabilityCheck(stages.slice(0, index + 1)); }
      catch (error) { log.error("[RED4ext-MP] capability check failed: " + String(error).slice(0, 300)); }
    }
    function sessionEvent(name) { if (journal) { try { journal.sessionEvent(name); } catch (_) {} } }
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
        sessionEvent(name);
        checkStageCapabilities(index);
        if (name === 'onGameLoaded') checkGameRuntime();
        const list = callbacks.get(name) || [];
        callbacks.delete(name);
        for (const {entry, fn} of list) {
          if (stopped) break;
          if (!isLive(entry)) continue; // unloaded plugins (failed, incompatible) receive no further stages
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
      sessionEvent('resourceStop');
      for (const leave of openStates) leave();
      for (const shutdown of shutdownStates.splice(0).reverse()) shutdown();
      // StateSystem::Shutdown runs before the plugins unload, otherwise their Shutdown callbacks are gone.
      if (serverStates) { try { serverStates.shutdown('resourceStop'); } catch (_) {} }
      loader.unloadAll();
      namedHooks?.clear();
      natives?.stop();
      classes?.stop();
      facades?.stop();
      callbacks.clear();services.clear();pluginState.stop();valueRegistry.clear();ecs?.stop();rttiRegistry?.clear();
    }
    function start(){
      if(stopped||started)throw Error("Runtime already used");
      if(client&&!capabilities.gameLifecycle)throw Error("CyberMP lifecycle API unavailable");
      started=true;
      try{
        ecs?.start();
        let failure=null;
        loader.loadAll(order,{makeSdk,
          onFailed:(entry,error)=>{if(failure===null)failure={entry,error};},
          isStopped:()=>stopped||(!isolatePlugins&&failure!==null)});
        if(stopped)return;
        if(failure&&!isolatePlugins){
          const e=failure.error;
          throw e&&typeof e==="object"&&e.message!=="Main returned false"&&!/^dependency not active/.test(e.message)?e:Error("Plugin load failed: "+failure.entry.info.id);
        }
      }catch(e){stop();throw e;}
      // RTTIRegistrator: every register callback, then every post-register callback, once all plugins ran Main(Load)
      // (upstream runs them when the engine initializes RTTI, after plugins load). Callback errors go through report();
      // callbacks added later run immediately. A stop requested inside a callback is finished after the pass.
      if(rttiRegistry)deliverLifecycle(()=>{try{rttiRegistry.seal();}catch(e){log.error("[RED4ext-MP] RTTI seal failed: "+String(e).slice(0,300));}});
      if(stopped)return;
      if(serverStates){
        // No engine stages on the server: BaseInitialization and Initialization run one synchronous pass each
        // right after loading, then Running is driven by setTimeout ticks until resourceStop (Shutdown).
        for(const type of [EGameStateType.BaseInitialization,EGameStateType.Initialization,EGameStateType.Running]){if(stopped)break;serverStates.enter(type);}
      }
      if(side==="client") {
        try{for(const name of stages){if(stopped)break;mp.game[name](()=>dispatch(name));}}catch(e){stop();throw e;}
      }
    }
    const isActive=e=>e.state==="active"||e.state==="loading";
    return Object.freeze({start,stop,dispatch,diagnostics:()=>({side,version:VERSION,started,stopped,capabilities:{...capabilities},
      registry:valueRegistry.counts(),ecs:ecs?.counts() ?? null,replication:pluginState.counts(),stages:[...stagesSeen],
      plugins:entries.map(e=>({id:e.info.id,version:e.info.version,state:e.state})),errors:errors.map(e=>({...e})),
      incompatible:loader.getIncompatiblePlugins(),rejected:loader.getRejected(),
      faults:journal?journal.list():[],sessionEvents:journal?journal.sessionEvents():[],
      config:loaderConfig&&typeof createLoaderConfig==="function"?(()=>{try{return [...createLoaderConfig().describe(loaderConfig)];}catch(_){return null;}})():null,
      gameVersion:natives?natives.diagnostics():null,runtimeInfo:runtimeInfo(),
      gameStates:serverStates?serverStates.counts():null,scripts:scriptRegistry?scriptRegistry.Snapshot():null,
      rttiSystem:rttiRegistry?rttiRegistry.counts():null,logs:sinks?sinks.counts():null,
      mpClasses:classes?classes.catalogInfo():null,facades:facades?facades.diagnostics():null}),
      list:()=>order.filter(isActive).map(e=>({...e.info})),get stopped(){return stopped;}});
  }
  return Object.freeze({createRuntime,EMainReason,EGameStateType,API_VERSION,VERSION,versions});
})();
