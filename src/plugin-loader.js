// Source-level adaptation of RED4ext's PluginSystem (src/dll/Systems/PluginSystem.cpp, PluginBase.cpp, v1/Plugin.cpp).
// Plugins are JS objects {Supports, Query, Main}; a plugin handle is its string id instead of an HMODULE.
// No DLLs, no binary ABI, no process memory access. The App bootstrap (App.cpp, ESystemType ordering) and the
// Image::IsCyberpunk gate are not ported: server-entry.js/client-entry.js start the systems in a fixed order and the
// resource manifest (server_script/client_script) already decides which side runs which bundle.
// Log wording mirrors upstream spdlog messages where an upstream equivalent exists.
function createPluginLoader({side, values, log=console, report=null, config=null, capabilities={}, capabilityStage=null, runtimeCheck=null,
  validPluginId, parseVersion, compareSem, mpVersion=null, isStopped=null}) {
  if(!["client","server"].includes(side))throw Error("Invalid loader side");
  if(typeof validPluginId!=="function"||typeof parseVersion!=="function"||typeof compareSem!=="function")throw Error("Loader validators missing");
  if(runtimeCheck!==null&&typeof runtimeCheck!=="function")throw Error("Invalid runtimeCheck");
  // capabilityStage(name) -> the stage at which the host binds what the capability needs, when that stage was not
  // dispatched yet; null when the capability is decided now. Without it every missing capability is refused at once.
  if(capabilityStage!==null&&typeof capabilityStage!=="function")throw Error("Invalid capabilityStage");
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const PRE=["","alpha","beta","rc"];
  const msg=e=>{let m;try{m=e&&typeof e==="object"&&typeof e.message==="string"?e.message:String(e);}catch(_){m="unknown error";}return m.slice(0,300);};
  const warn=m=>(log.warn||log.log).call(log,"[RED4ext-MP] "+m);
  const info=m=>(log.info||log.log).call(log,"[RED4ext-MP] "+m);
  // SemVer: version string or {major,minor,patch,prerelease:{type,number}} -> canonical string (validated by parseVersion).
  function semString(v){
    if(typeof v==="string"){parseVersion(v);return v;}
    if(!v||typeof v!=="object")throw Error("Expected SemVer");
    const t=v.prerelease?.type??0,n=v.prerelease?.number??0;
    if(!Number.isInteger(t)||t<0||t>3||!Number.isInteger(n)||(t===0&&n!==0))throw Error("Invalid SemVer prerelease");
    const s=v.major+"."+v.minor+"."+v.patch+(t?"-"+PRE[t]+"."+n:"");
    parseVersion(s);return s;
  }
  const FILE_KEYS=["major","minor","build","revision"];
  function fileVer(v){
    if(!v||typeof v!=="object")throw Error("Invalid runtime FileVer");
    const p=FILE_KEYS.map(k=>v[k]);
    if(p.some(x=>!Number.isInteger(x)||x<0||x>65535))throw Error("Invalid runtime FileVer");
    return Object.freeze({major:p[0],minor:p[1],build:p[2],revision:p[3]});
  }
  const fileStr=f=>FILE_KEYS.map(k=>f[k]).join(".");
  // Upstream constants: RED4EXT_API_VERSION_1_COMPAT_0..RED4EXT_API_VERSION_1, RED4EXT_V1_SDK_VERSION_1_0_0_COMPAT_0_5_0,
  // RED4EXT_V1_RUNTIME_VERSION_INDEPENDENT. Values come from createSdkValues; only the 0.5.0 floor and the all-0xFFFF
  // INDEPENDENT FileVer fall back to the upstream literals.
  const apiMin=values?.ApiVersion?.MIN, apiMax=values?.ApiVersion?.MAX;
  if(!Number.isInteger(apiMin)||!Number.isInteger(apiMax)||apiMin<0||apiMin>apiMax)throw Error("Invalid ApiVersion values");
  if(values?.SdkVersion?.CURRENT===undefined)throw Error("Invalid SdkVersion values");
  const sdkCurrent=semString(values.SdkVersion.CURRENT), sdkMinimum=semString(values.SdkVersion.MINIMUM??"0.5.0");
  const INDEPENDENT=fileVer(values?.RuntimeVersions?.INDEPENDENT??{major:65535,minor:65535,build:65535,revision:65535});
  const independent=f=>FILE_KEYS.every(k=>f[k]===INDEPENDENT[k]);
  const plugins=config?.plugins;
  if(plugins!==undefined&&plugins!==null&&(typeof plugins!=="object"||Array.isArray(plugins)))throw Error("Invalid loader plugins config");
  const enabled=plugins?.enabled===undefined?true:plugins.enabled;
  if(typeof enabled!=="boolean")throw Error("Invalid plugins.enabled");
  const ignoredList=plugins?.ignored??[];
  if(!Array.isArray(ignoredList)||ignoredList.some(x=>typeof x!=="string"))throw Error("Invalid plugins.ignored");
  const ignored=new Set(ignoredList);

  const registered=new Map(), active=[], incompatible=[], rejected=[], warnedHandles=new Set();
  const LIMIT=256;
  const pushIncompatible=(id,name,reason,phase)=>{if(incompatible.length<LIMIT)incompatible.push(Object.freeze({id,name:name??id,reason,phase}));};
  const fault=(entry,phase,e)=>{
    if(typeof report==="function"){try{report(entry,phase,e);return;}catch(_){}}
    (log.error||log.log).call(log,"[RED4ext-MP] "+entry.info.id+" "+phase+": "+msg(e));
  };
  const bad=(phase,reason)=>{const e=Error(reason);e.loaderPhase=phase;throw e;};
  const sync=(r,what)=>{if(r&&typeof r.then==="function"){Promise.resolve(r).catch(()=>{});throw Error(what+" must be synchronous");}return r;};

  // PluginInfo* draft: Query may assign the known fields only (fill-in semantics of the C struct).
  function makeDraft(){
    const target=Object.seal({sdk:null,name:"",author:"",version:null,runtime:null,id:undefined,dependencies:[],
      minRuntimeVersion:undefined,requiresCapabilities:[],side:undefined});
    const deny=k=>{throw TypeError("Unknown PluginInfo field: "+String(k));};
    const proxy=new Proxy(target,{
      set(t,k,v){if(!own(t,k))deny(k);t[k]=v;return true;},
      defineProperty(t,k,d){if(!own(t,k)||!own(d,"value"))deny(k);t[k]=d.value;return true;},
      deleteProperty(_,k){throw TypeError("PluginInfo field cannot be deleted: "+String(k));}
    });
    return {target,proxy};
  }

  function evaluateRuntime(fn,runtime){
    const r=fn(runtime);
    if(r===true||r===false)return {compatible:r,reason:""};
    if(r===null||r===undefined)return {compatible:null,reason:""};
    if(typeof r==="object"&&(r.compatible===true||r.compatible===false||r.compatible===null||r.compatible===undefined))
      return {compatible:r.compatible??null,reason:typeof r.reason==="string"?r.reason.slice(0,200):""};
    throw Error("Invalid runtime check result");
  }

  // Every known field of the Query result is read exactly once into a plain object, so getters cannot return one
  // value at validation time and another when stored (time-of-check/time-of-use).
  const INFO_KEYS=["id","name","author","version","sdk","runtime","dependencies","minRuntimeVersion","requiresCapabilities","side"];
  function snapshotInfo(src){
    const o={};for(const k of INFO_KEYS)o[k]=src[k];
    if(Array.isArray(o.dependencies))o.dependencies=Array.prototype.slice.call(o.dependencies,0,65).map(d=>
      typeof d==="string"?d:d&&typeof d==="object"?{id:d.id,minVersion:d.minVersion,maxVersionExclusive:d.maxVersionExclusive}:d);
    if(Array.isArray(o.requiresCapabilities))o.requiresCapabilities=Array.prototype.slice.call(o.requiresCapabilities,0,65);
    return o;
  }

  // Normalizes a Query result snapshot into the frozen PluginInfo, in upstream check order (Query -> runtime -> SDK).
  function normalize(raw){
    const id=raw.id;
    if(id===undefined)bad("Query","missing id");
    if(!validPluginId(id))bad("Query","invalid id");
    if(ignored.has(id))return {ignored:true,id};
    let name=raw.name;
    if(name===undefined||name===null||name===""){warn("'"+id+"' does not have a name; using its id (MP compatibility)");name=id;}
    if(typeof name!=="string"||name.length>128)bad("Query","invalid name");
    let author=raw.author;
    if(author===undefined||author===null||author===""){warn("'"+id+"' does not have any author(s) (MP compatibility: accepted)");author="";}
    if(typeof author!=="string"||author.length>128)bad("Query","invalid author");
    if(raw.version===undefined||raw.version===null)bad("Query","missing version");
    let version;try{version=semString(raw.version);}catch(e){bad("Query","invalid version: "+msg(e));}
    let runtime;
    if(raw.runtime===undefined||raw.runtime===null){warn("PluginInfo.runtime missing for '"+id+"'; assuming RED4EXT_V1_RUNTIME_VERSION_INDEPENDENT");runtime=INDEPENDENT;}
    else if(raw.runtime==="independent")runtime=INDEPENDENT;
    else try{runtime=fileVer(raw.runtime);}catch(e){bad("Query","invalid runtime: "+msg(e));}
    let sdk;
    if(raw.sdk===undefined||raw.sdk===null){warn("PluginInfo.sdk missing for '"+id+"'; assuming current");sdk=sdkCurrent;}
    else try{sdk=semString(raw.sdk);}catch(e){bad("Query","invalid sdk version: "+msg(e));}
    const deps=raw.dependencies??[];
    if(!Array.isArray(deps)||deps.length>64)bad("Query","invalid dependencies");
    const requirements=deps.map(dep=>{
      const d=typeof dep==="string"?{id:dep}:dep;
      if(!d||!validPluginId(d.id))bad("Query","invalid dependency");
      try{
        if(d.minVersion!==undefined)parseVersion(d.minVersion);
        if(d.maxVersionExclusive!==undefined)parseVersion(d.maxVersionExclusive);
      }catch(e){bad("Query","invalid dependency version: "+d.id);}
      if(d.minVersion&&d.maxVersionExclusive&&compareSem(d.minVersion,d.maxVersionExclusive,true)>=0)bad("Query","invalid dependency range: "+d.id);
      if(d.id===id)bad("Query","plugin depends on itself");
      return Object.freeze({id:d.id,minVersion:d.minVersion,maxVersionExclusive:d.maxVersionExclusive});
    });
    if(new Set(requirements.map(d=>d.id)).size!==requirements.length)bad("Query","duplicate dependency");
    const required=raw.requiresCapabilities??[];
    if(!Array.isArray(required)||required.length>64||required.some(k=>typeof k!=="string"))bad("Query","invalid requiresCapabilities");
    if(raw.side!==undefined&&raw.side!=="client"&&raw.side!=="server")bad("Query","invalid side");
    if(raw.minRuntimeVersion!==undefined){try{parseVersion(raw.minRuntimeVersion);}catch(e){bad("Query","invalid minRuntimeVersion");}}
    const out=Object.freeze({id,name,author,version,sdk,runtime,dependencies:Object.freeze(requirements.map(d=>d.id)),
      requiresCapabilities:Object.freeze([...required]),side,minRuntimeVersion:raw.minRuntimeVersion}); // side = loader side, as core.js
    let runtimePending=false;
    if(!independent(runtime)){
      let verdict={compatible:null,reason:""};
      if(runtimeCheck){try{verdict=evaluateRuntime(runtimeCheck,runtime);}catch(e){warn("Runtime check failed for '"+id+"': "+msg(e));}}
      if(verdict.compatible===false)bad("Runtime",name+" (version: "+version+") is incompatible with the current patch. The requested runtime of the plugin is "+fileStr(runtime)+(verdict.reason?" ("+verdict.reason+")":""));
      // A server never learns a game version, so an unconfirmed specific runtime would stay pending forever: fail closed.
      if(verdict.compatible!==true&&side==="server")bad("Runtime",name+" (version: "+version+") requests runtime "+fileStr(runtime)+" but the server has no game runtime to check; use runtime 'independent'");
      runtimePending=verdict.compatible!==true;
    }
    if(compareSem(sdk,sdkMinimum)<0)bad("Sdk",name+" (version: "+version+") uses RED4ext.SDK v"+sdk+" which is not supported. Recompile the plugin with RED4ext.SDK >= "+sdkMinimum);
    if(raw.side!==undefined&&raw.side!==side)bad("Side","plugin side mismatch: "+raw.side);
    // A capability that is false now is refused, unless the host binds it at a stage that was not dispatched yet
    // (capabilityStage: TweakDB at onTweak, game classes at onInit). Then the plugin loads with the requirement pending
    // and deferCapabilityCheck() decides it at that stage.
    const capabilitiesPending=[];
    for(const k of required){
      if(own(capabilities,k)&&capabilities[k]===true)continue;
      const stage=own(capabilities,k)&&capabilityStage?capabilityStage(k):null;
      if(typeof stage!=="string"||!stage.length)bad("Capabilities","required capability unavailable: "+k);
      capabilitiesPending.push(Object.freeze({name:k,stage}));
    }
    if(raw.minRuntimeVersion!==undefined){
      if(typeof mpVersion!=="string")bad("Runtime","MP runtime version unknown; minRuntimeVersion cannot be checked");
      if(compareSem(mpVersion,raw.minRuntimeVersion,true)<0)bad("Runtime","incompatible MP runtime: requires >= "+raw.minRuntimeVersion);
    }
    return {info:out,requirements,runtimePending,capabilitiesPending};
  }

  function register(modules){
    if(!Array.isArray(modules))throw Error("Expected plugin module array");
    const accepted=[],out=[];
    const reject=(index,id,reason,phase,kind,name)=>{
      const r=Object.freeze({id,index,reason,phase,kind});out.push(r);
      if(kind==="incompatible")pushIncompatible(id,name,reason,phase);else if(rejected.length<LIMIT)rejected.push(r);
      (kind==="disabled"||kind==="ignored"?(log.debug||log.log):(log.warn||log.log)).call(log,"[RED4ext-MP] module #"+index+(id?" '"+id+"'":"")+" skipped ("+phase+"): "+reason);
    };
    if(!enabled){modules.forEach((_,i)=>reject(i,null,"plugins disabled by config","Config","disabled"));return {accepted,rejected:out};}
    modules.forEach((m,i)=>{
      if(!m||(typeof m!=="object"&&typeof m!=="function"))return reject(i,null,"not a plugin","Module","not-a-plugin");
      let supports,query,main,staticId;
      try{supports=m.Supports;query=m.Query;main=m.Main;staticId=m.id;}
      catch(e){return reject(i,null,"not a plugin: exports unreadable: "+msg(e),"Module","not-a-plugin");}
      // Optional static `id` export: upstream ignores by file stem before LoadLibrary, so an ignored plugin's code never
      // runs. Without a static id the id is only known after Query, so Supports and Query of ignored plugins still run.
      if(staticId!==undefined&&!validPluginId(staticId))return reject(i,null,"not a plugin: invalid static id","Module","not-a-plugin");
      if(staticId!==undefined&&ignored.has(staticId))return reject(i,staticId,"ignored by config","Config","ignored");
      if(supports!==undefined&&typeof supports!=="function")return reject(i,null,"not a plugin: Supports is not a function","Supports","not-a-plugin");
      if(typeof query!=="function")return reject(i,null,"not a plugin: could not retrieve 'Query' function","Query","not-a-plugin");
      // Upstream PluginBase::Main skips the call when 'Main' is not exported; a non-function export is malformed.
      if(main!==undefined&&typeof main!=="function")return reject(i,null,"not a plugin: Main is not a function","Main","not-a-plugin");
      // MP compatibility (published contract sdk/red4ext-mp.d.ts: `Supports?()`): a module with Query but no Supports
      // is assumed to target RED4EXT_API_VERSION_1. Upstream treats it as a dependency DLL instead.
      let apiVersion,assumedApi=false;
      if(supports===undefined){apiVersion=apiMax;assumedApi=true;}
      else{
        try{apiVersion=sync(supports.call(m),"Supports");}
        catch(e){return reject(i,staticId??null,"an exception occurred while calling 'Supports': "+msg(e),"Supports","incompatible");}
        if(!Number.isInteger(apiVersion)||apiVersion<apiMin||apiVersion>apiMax)return reject(i,staticId??null,"unsupported API version "+String(apiVersion).slice(0,32),"Supports","incompatible");
      }
      let raw;
      try{
        const d=makeDraft(),r=sync(query.call(m,d.proxy),"Query");
        raw=snapshotInfo(r&&typeof r==="object"?r:d.target);
      }catch(e){return reject(i,staticId??null,"an exception occurred while calling 'Query': "+msg(e),"Query","incompatible");}
      let res;
      try{
        if(staticId!==undefined&&raw.id!==staticId)bad("Query","static id does not match Query id");
        res=normalize(raw);
      }catch(e){
        const id=validPluginId(raw.id)?raw.id:null,name=typeof raw.name==="string"&&raw.name?raw.name.slice(0,128):undefined;
        return reject(i,id,msg(e),e.loaderPhase||"Query","incompatible",name);
      }
      if(res.ignored)return reject(i,res.id,"ignored by config","Config","ignored");
      if(registered.has(res.info.id))return reject(i,res.info.id,"duplicate plugin","Query","incompatible",res.info.name);
      if(assumedApi)warn("'"+res.info.id+"' does not export Supports; assuming RED4EXT_API_VERSION_1 (MP compatibility)");
      const entry={plugin:m,info:res.info,requirements:res.requirements,cleanups:[],state:"registered",sdk:null,index:i,
        runtimePending:res.runtimePending,capabilitiesPending:res.capabilitiesPending,apiVersion,assumedApi};
      registered.set(entry.info.id,entry);accepted.push(entry);
    });
    return {accepted,rejected:out};
  }

  // Dependency order with per-plugin isolation: only the broken plugin and its dependents are skipped.
  // Dependencies outside the batch resolve against plugins registered by earlier register() calls; such a dependency
  // must be registered or active (loadAll then requires it to be active, so load earlier batches first).
  function order(accepted){
    if(!Array.isArray(accepted))throw Error("Expected accepted entries");
    const byId=new Map(accepted.map(e=>[e.info.id,e])), reason=new Map();
    const state=new Map(),stack=[];
    const external=id=>{const e=registered.get(id);return e&&!byId.has(id)?e:null;};
    function visit(id){
      if(state.get(id)===2)return;
      if(state.get(id)===1){
        const cycle=stack.slice(stack.indexOf(id));
        for(const c of cycle)if(!reason.has(c))reason.set(c,"circular dependency: "+[...cycle,id].join(" -> "));
        return;
      }
      state.set(id,1);stack.push(id);
      const entry=byId.get(id);
      for(const dep of entry.requirements){
        let d=byId.get(dep.id);
        if(!d){
          d=external(dep.id);
          if(!d){if(!reason.has(id))reason.set(id,"missing dependency: "+dep.id);continue;}
          if(d.state!=="registered"&&d.state!=="loading"&&d.state!=="active"){if(!reason.has(id))reason.set(id,"dependency not active: "+dep.id);continue;}
        }else visit(dep.id);
        const v=d.info.version;
        if(((dep.minVersion&&compareSem(v,dep.minVersion,true)<0)||(dep.maxVersionExclusive&&compareSem(v,dep.maxVersionExclusive,true)>=0))&&!reason.has(id))
          reason.set(id,"incompatible dependency version: "+dep.id+" ("+v+")");
      }
      stack.pop();state.set(id,2);
    }
    for(const e of accepted)visit(e.info.id);
    for(let changed=true;changed;){
      changed=false;
      for(const e of accepted){
        if(reason.has(e.info.id))continue;
        const broken=e.requirements.find(d=>reason.has(d.id));
        if(broken){reason.set(e.info.id,"dependency skipped: "+broken.id);changed=true;}
      }
    }
    const ordered=[],skipped=[],done=new Set();
    function emit(e){
      if(done.has(e.info.id))return;done.add(e.info.id);
      for(const d of e.requirements)if(byId.has(d.id))emit(byId.get(d.id));
      ordered.push(e);
    }
    for(const e of accepted){
      const r=reason.get(e.info.id);
      if(r===undefined){emit(e);continue;}
      e.state="skipped";skipped.push(Object.freeze({id:e.info.id,reason:r}));
      pushIncompatible(e.info.id,e.info.name,r,"Dependencies");
      warn(e.info.id+" skipped: "+r);
    }
    return {ordered,skipped};
  }

  function callMain(entry,reason){
    if(entry.plugin.Main===undefined)return true;
    return entry.plugin.Main(entry.info.id,reason,entry.sdk);
  }
  // Main(Unload) followed by the plugin's cleanups in reverse; errors are reported, never thrown.
  // As upstream PluginSystem::Unload, the plugin stays in the active list during Main(Unload) (state "unloading"),
  // so getPlugin/requireHandle still resolve it; it is removed afterwards. Re-entrant unloads are ignored.
  function unloadEntry(entry,finalState){
    if(entry.state==="unloading")return;
    entry.state="unloading";
    try{sync(callMain(entry,1),"Main(Unload)");}catch(e){fault(entry,"Unload",e);}
    const i=active.indexOf(entry);if(i>=0)active.splice(i,1);
    for(const fn of entry.cleanups.splice(0).reverse()){try{fn();}catch(e){fault(entry,"Dispose",e);}}
    entry.state=finalState;
    info(entry.info.name+" has been unloaded");
  }

  function loadAll(ordered,{makeSdk,onLoaded=null,onFailed=null,isStopped:stopped=isStopped}={}){
    if(!Array.isArray(ordered)||typeof makeSdk!=="function")throw Error("Invalid loadAll arguments");
    const halted=()=>typeof stopped==="function"&&stopped()===true;
    const loaded=[],failed=[];
    for(const entry of ordered){
      if(halted())break;
      if(entry.state!=="registered")continue;
      const inactive=entry.info.dependencies.find(d=>!active.some(a=>a.info.id===d&&a.state==="active"));
      if(inactive!==undefined){
        const reason="dependency not active: "+inactive;
        entry.state="skipped";pushIncompatible(entry.info.id,entry.info.name,reason,"Load");warn(entry.info.id+" skipped: "+reason);
        failed.push(entry);
        if(typeof onFailed==="function"){try{onFailed(entry,Error(reason));}catch(e){fault(entry,"onFailed",e);}}
        continue;
      }
      // A pending capability whose stage was dispatched between register() and this load would never be re-checked by
      // deferCapabilityCheck(): it is decided now instead (capabilityStage answers null once the stage has passed).
      if(entry.capabilitiesPending.length&&capabilityStage){
        const decided=entry.capabilitiesPending.filter(c=>capabilityStage(c.name)===null);
        entry.capabilitiesPending=entry.capabilitiesPending.filter(c=>!decided.includes(c));
        const lacking=decided.find(c=>!own(capabilities,c.name)||capabilities[c.name]!==true);
        if(lacking!==undefined){
          const reason="required capability unavailable: "+lacking.name+" (checked at load, after "+lacking.stage+")";
          entry.state="skipped";pushIncompatible(entry.info.id,entry.info.name,reason,"Capabilities");warn(entry.info.id+" skipped: "+reason);
          failed.push(entry);
          if(typeof onFailed==="function"){try{onFailed(entry,Error(reason));}catch(e){fault(entry,"onFailed",e);}}
          continue;
        }
      }
      let error=null;
      try{entry.sdk=makeSdk(entry);}catch(e){error=e;}
      if(!error){
        // Upstream inserts the plugin into m_plugins before Main(Load), so GetPlugin works during Main.
        active.push(entry);entry.state="loading";
        try{
          const result=callMain(entry,0);
          if(result&&typeof result.then==="function"){Promise.resolve(result).catch(()=>{});throw Error("Main(Load) must be synchronous");}
          if(result===false)throw Error("Main returned false");
        }catch(e){error=e;}
        if(entry.state!=="loading")break; // unloaded while Main ran (runtime stopped)
        if(error){warn(entry.info.name+" did not initialize properly, unloading...");unloadEntry(entry,"failed");}
      }else entry.state="failed";
      if(error){
        pushIncompatible(entry.info.id,entry.info.name,"Main(Load) failed: "+msg(error),"Load");
        fault(entry,"Load",error);failed.push(entry);
        if(typeof onFailed==="function"){try{onFailed(entry,error);}catch(e){fault(entry,"onFailed",e);}}
        continue;
      }
      entry.state="active";loaded.push(entry);
      info(entry.info.name+" (version: "+entry.info.version+", author(s): "+entry.info.author+") has been loaded");
      if(typeof onLoaded==="function"){try{onLoaded(entry);}catch(e){fault(entry,"onLoaded",e);}}
    }
    return {loaded,failed};
  }

  function unloadAll(){
    for(const entry of active.slice().reverse())unloadEntry(entry,"unloaded");
  }

  function getPlugin(handle){
    const entry=active.find(e=>e.info.id===handle);
    if(entry)return entry;
    const key=typeof handle==="string"?handle.slice(0,80):typeof handle;
    if(!warnedHandles.has(key)&&warnedHandles.size<LIMIT){warnedHandles.add(key);warn("Could not find a plugin with handle "+key);}
    return null;
  }
  function requireHandle(handle){
    const entry=active.find(e=>e.info.id===handle);
    if(!entry)throw Error("Invalid plugin handle");
    return entry;
  }

  // CyberMP reports the game version only after the world loads, so non-independent plugins whose runtime was
  // unknown at registration are re-checked here and unloaded late (dependents first).
  function deferRuntimeCheck(evaluate){
    if(typeof evaluate!=="function")throw Error("Invalid runtime evaluator");
    const unloaded=[],pending=[];
    for(const entry of active.slice()){
      if(!entry.runtimePending||!active.includes(entry))continue;
      let verdict;
      try{verdict=evaluateRuntime(evaluate,entry.info.runtime);}
      catch(e){fault(entry,"Runtime",e);pending.push(entry.info.id);continue;}
      if(verdict.compatible===null){pending.push(entry.info.id);continue;}
      entry.runtimePending=false;
      if(verdict.compatible===true)continue;
      const reason=entry.info.name+" (version: "+entry.info.version+") is incompatible with the current patch. The requested runtime of the plugin is "+fileStr(entry.info.runtime)+(verdict.reason?" ("+verdict.reason+")":"");
      unloadLate(entry,reason,"incompatible runtime","Runtime",unloaded);
    }
    return {unloaded,pending};
  }
  // Late unload of a plugin that turned out incompatible after it was loaded, together with the active plugins that
  // depend on it (dependents first).
  function unloadLate(entry,reason,why,phase,unloaded){
    const victims=new Set([entry.info.id]);
    for(let grew=true;grew;){grew=false;for(const a of active)if(!victims.has(a.info.id)&&a.info.dependencies.some(d=>victims.has(d))){victims.add(a.info.id);grew=true;}}
    for(const a of active.slice().reverse()){
      if(!victims.has(a.info.id))continue;
      const r=a===entry?reason:"dependency unloaded: "+entry.info.id+" ("+why+")";
      warn(a.info.id+": "+r);unloadEntry(a,"incompatible");pushIncompatible(a.info.id,a.info.name,r,phase);unloaded.push(a.info.id);
    }
  }

  // CyberMP binds mp.game.TweakDB at onTweak and the game classes and globals at onInit, after the plugins were loaded.
  // A required capability that depends on them was left pending by validate(); it is decided here once its stage was
  // dispatched. `reached` lists the stages dispatched so far. A plugin whose capability is still false is unloaded late.
  function deferCapabilityCheck(reached){
    if(!Array.isArray(reached)||reached.some(s=>typeof s!=="string"))throw Error("Invalid stage list");
    const unloaded=[],pending=[];
    for(const entry of active.slice()){
      if(!entry.capabilitiesPending.length||!active.includes(entry))continue;
      const due=entry.capabilitiesPending.filter(c=>reached.includes(c.stage));
      entry.capabilitiesPending=entry.capabilitiesPending.filter(c=>!reached.includes(c.stage));
      const missing=due.find(c=>!own(capabilities,c.name)||capabilities[c.name]!==true);
      if(missing===undefined){if(entry.capabilitiesPending.length)pending.push(entry.info.id);continue;}
      entry.capabilitiesPending=[];
      unloadLate(entry,"required capability unavailable: "+missing.name+" (checked at "+missing.stage+")","missing capability","Capabilities",unloaded);
    }
    return {unloaded,pending};
  }

  const copyInfo=e=>Object.freeze({...e.info});
  const loader={
    register,order,loadAll,unloadAll,getPlugin,requireHandle,deferRuntimeCheck,deferCapabilityCheck,
    getActivePlugins:()=>active.map(copyInfo),
    getIncompatiblePlugins:()=>incompatible.map(r=>({...r})),
    getRejected:()=>rejected.map(r=>({...r})),
    snapshot:()=>({side,enabled,ignored:[...ignored],sdk:{current:sdkCurrent,minimum:sdkMinimum},api:{min:apiMin,max:apiMax},
      plugins:[...registered.values()].map(e=>({id:e.info.id,version:e.info.version,state:e.state,runtimePending:e.runtimePending,capabilitiesPending:e.capabilitiesPending.map(c=>c.name)})),
      active:active.map(e=>e.info.id),incompatible:incompatible.map(r=>({...r})),rejected:rejected.map(r=>({...r}))}),
    makeSdkTable:createPluginLoader.makeSdkTable
  };
  return Object.freeze(loader);
}
Object.defineProperties(createPluginLoader,(()=>{
  const V1_MEMBERS=["runtime","logger","hooking","gameStates","scripts"];
  // v1 Sdk table {runtime, logger, hooking, gameStates, scripts} plus MP extras. A function `runtime` becomes a getter,
  // so the game version can appear after it is resolved.
  function makeSdkTable({runtime=null,logger,hooking,gameStates,scripts,extras={}}={}){
    const table={};
    if(typeof runtime==="function")Object.defineProperty(table,"runtime",{get:runtime,enumerable:true});
    else Object.defineProperty(table,"runtime",{value:runtime,enumerable:true});
    for(const [k,v] of [["logger",logger],["hooking",hooking],["gameStates",gameStates],["scripts",scripts]])Object.defineProperty(table,k,{value:v??null,enumerable:true});
    if(!extras||typeof extras!=="object")throw Error("Invalid Sdk extras");
    for(const k of Object.keys(extras)){
      if(V1_MEMBERS.includes(k))throw Error("Sdk extra shadows v1 member: "+k);
      const d=Object.getOwnPropertyDescriptor(extras,k);
      Object.defineProperty(table,k,{...d,enumerable:true,configurable:false,...(own(d,"value")?{writable:false}:{})});
    }
    return Object.freeze(table);
  }
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  return {makeSdkTable:{value:makeSdkTable}};
})());
