({
  Query:()=>({id:"demo_client",name:"Ombra compatibility sample",author:"Ombra-Net",version:"0.3.0",sdk:"1.0.0",runtime:"independent",dependencies:[{id:"mp_client",minVersion:"0.3.0",maxVersionExclusive:"0.4.0"}],minRuntimeVersion:"0.3.0",side:"client",requiresCapabilities:["gameLifecycle","rpc"]}),
  Supports:()=>1,
  Main(handle,reason,sdk){
    if(reason===0){
      const watch=sdk.state.Watch("demo_server:world",{version:"1",schema:{online:"Bool",label:"String"}},value=>{
        if(value)sdk.logger.Info(handle,"Replicated world online: "+value.online);
      });
      sdk.gameStates.on("onGameLoaded",()=>{
        watch.Sync().catch(e=>sdk.logger.Warn(handle,String(e)));
        if(sdk.config.pollState===true)watch.Poll(2000);
        sdk.rpc.call("demo_server:vector_length",sdk.rtti.Encode("Vector3",{x:3,y:4,z:0}))
          .then(wire=>sdk.logger.InfoF(handle,"Typed RPC squared length: %g",sdk.rtti.Decode("Double",wire)))
          .catch(e=>sdk.logger.Warn(handle,String(e)));
        sdk.rpc.call("demo_server:hello",null).then(data=>sdk.logger.Info(handle,data.message)).catch(e=>sdk.logger.Warn(handle,String(e)));
      });
    }
  }
})
