// Named, explicitly registered RPC methods only. No arbitrary native dispatch.
const RED4extMPBridge = (() => {
 const REQUEST="red4extmp:v1:request", RESPONSE="red4extmp:v1:response";
 const CLIENT_REQUEST="red4extmp:v1:client-request", CLIENT_RESPONSE="red4extmp:v1:client-response";
 const VERSION=1, MAX=64;
 const validId=x=>typeof x==="string"&&/^[a-zA-Z0-9:_-]{1,64}$/.test(x);
 const valid=x=>x&&x.version===VERSION&&validId(x.id)&&validId(x.method);
 const reply=(id,ok,data)=>({version:VERSION,id,ok,...(ok?{data}:{error:String(data).slice(0,200)})});
 // Limit depth, node count, string/collection lengths and reject executable or non-JSON values.
 function safePayload(value){
   let nodes=0,chars=0;
   function visit(v,depth){
     if(++nodes>1024||depth>8)return false;
     if(v===null||typeof v==="boolean")return true;
     if(typeof v==="number")return Number.isFinite(v);
     if(typeof v==="string"){chars+=v.length;return v.length<=4096&&chars<=16384;}
     if(!v||typeof v!=="object")return false;
     if(Array.isArray(v))return v.length<=128&&v.every(x=>visit(x,depth+1));
     if(Object.prototype.toString.call(v)!=="[object Object]")return false;
     const keys=Object.keys(v);
     return keys.length<=64&&keys.every(k=>k.length<=64&&!["__proto__","constructor","prototype"].includes(k)&&visit(v[k],depth+1));
   }
   try{return visit(value,0);}catch(_){return false;}
 }
 function makeRouter(requireAuth=false){
   const methods=new Map();
   return {
     register(name,opts){
       if(!validId(name)||name==="status"||methods.has(name)||!opts||typeof opts.validate!=="function"||typeof opts.handler!=="function"||(requireAuth&&typeof opts.authorize!=="function"))throw Error("Invalid or duplicate RPC registration");
       methods.set(name,opts);return ()=>{if(methods.get(name)===opts)return methods.delete(name);return false;};
     },
     async invoke(name,payload,ctx){
       const m=methods.get(name);if(!m)throw Error("Method not allowed");
       if(!safePayload(payload)||m.validate(payload,ctx)!==true)throw Error("Invalid payload");
       if(m.authorize&&await m.authorize(ctx,payload)!==true)throw Error("Unauthorized");
       const result=await m.handler(payload,ctx);
       if(!safePayload(result))throw Error("Invalid response");
       return result;
     },clear(){methods.clear();}
   };
 }
 function createServer(mp,runtime,{now=Date.now,timeout=5000}={}) {
   const rates=new Map(),pending=new Map(),inflight=new Map(),router=makeRouter(true);let seq=0,closed=false;
   const rate=player=>{
     const key=player.id,t=now();let r=rates.get(key);
     if(!r||t-r.start>=1000){r={start:t,count:0};rates.set(key,r);}
     return ++r.count<=5;
   };
   mp.events.onClient(REQUEST,(player,req)=>{
     if(closed||!player||!rate(player)||!valid(req))return;
     if(req.method==="status"){player.emit(RESPONSE,reply(req.id,true,{version:VERSION,plugins:runtime.list().map(p=>({id:p.id,version:p.version}))}));return;}
     const key=player.id+":"+req.id;
     if(inflight.size>=MAX||inflight.has(key)){player.emit(RESPONSE,reply(req.id,false,"Bridge busy"));return;}
     const ticket={};inflight.set(key,ticket);
     router.invoke(req.method,req.payload,{player}).then(
       data=>{if(!closed&&inflight.get(key)===ticket)player.emit(RESPONSE,reply(req.id,true,data));},
       ()=>{if(!closed&&inflight.get(key)===ticket)player.emit(RESPONSE,reply(req.id,false,"Request rejected"));}
     ).catch(()=>{}).finally(()=>{if(inflight.get(key)===ticket)inflight.delete(key);});
   });
   mp.events.onClient(CLIENT_RESPONSE,(player,msg)=>{
     if(closed||!player||!msg||msg.version!==VERSION||!validId(msg.id))return;
     const p=pending.get(msg.id);if(!p||p.playerId!==player.id)return;
     pending.delete(msg.id);clearTimeout(p.timer);
     if(msg.ok===true&&safePayload(msg.data)&&(p.method!=="status"||typeof msg.data?.ready==="boolean"))p.resolve(p.method==="status"?{ready:msg.data.ready}:msg.data);
     else p.reject(Error("Client request failed"));
   });
   function cancel(id,reason){for(const [key,p] of pending)if(id===undefined||p.playerId===id){clearTimeout(p.timer);pending.delete(key);p.reject(Error(reason));}}
   mp.events.on("playerDisconnected",(id)=>{const key=typeof id==="object"?id.id:id;rates.delete(key);cancel(key,"Player disconnected");for(const k of inflight.keys())if(k.startsWith(key+":"))inflight.delete(k);});
   function call(player,method,payload=null){
     if(closed||!player||!Number.isInteger(player.id)||pending.size>=MAX||!validId(method)||!safePayload(payload))return Promise.reject(Error("Bridge unavailable or invalid request"));
     const id="server:"+ ++seq;
     return new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>{pending.delete(id);reject(Error("Client timeout"));},timeout);
       pending.set(id,{playerId:player.id,method,timer,resolve,reject});
       try{player.emit(CLIENT_REQUEST,{version:VERSION,id,method,payload});}catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
     });
   }
   return {call,status:player=>call(player,"status"),register:router.register,stop(){closed=true;cancel(undefined,"Bridge stopped");rates.clear();inflight.clear();router.clear();}};
 }
 function createClient(mp,{timeout=5000}={}){
   let closed=false,ready=false,seq=0;const pending=new Map(),inflight=new Set(),router=makeRouter();
   mp.game.onGameLoaded(()=>{ready=true;});
   mp.events.onServer(CLIENT_REQUEST,req=>{
     if(closed||!valid(req))return;
     if(req.method==="status"){mp.events.emitServer(CLIENT_RESPONSE,reply(req.id,true,{ready}));return;}
     if(inflight.size>=MAX||inflight.has(req.id))return;
     inflight.add(req.id);
     router.invoke(req.method,req.payload,{ready}).then(
       data=>{if(!closed)mp.events.emitServer(CLIENT_RESPONSE,reply(req.id,true,data));},
       ()=>{if(!closed)mp.events.emitServer(CLIENT_RESPONSE,reply(req.id,false,"Request rejected"));}
     ).catch(()=>{}).finally(()=>inflight.delete(req.id));
   });
   mp.events.onServer(RESPONSE,msg=>{
     if(closed||!msg||msg.version!==VERSION||!validId(msg.id))return;
     const p=pending.get(msg.id);if(!p)return;
     pending.delete(msg.id);clearTimeout(p.timer);
     if(msg.ok===true&&safePayload(msg.data))p.resolve(msg.data);else p.reject(Error("Server request failed"));
   });
   function call(method,payload=null){
     if(closed||pending.size>=MAX||!validId(method)||!safePayload(payload))return Promise.reject(Error("Bridge unavailable or invalid request"));
     const id="client:"+ ++seq;
     return new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>{pending.delete(id);reject(Error("Server timeout"));},timeout);
       pending.set(id,{timer,resolve,reject});
       try{mp.events.emitServer(REQUEST,{version:VERSION,id,method,payload});}catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
     });
   }
   return {call,status:()=>call("status"),register:router.register,stop(){closed=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error("Bridge stopped"));}pending.clear();inflight.clear();router.clear();}};
 }
 return {createServer,createClient,safePayload,REQUEST,RESPONSE,CLIENT_REQUEST,CLIENT_RESPONSE};
})();
