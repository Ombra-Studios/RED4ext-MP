// Build-time module expression; never downloaded or executed from the network.
({
  Query:()=>({id:"demo_server",name:"Ombra compatibility sample",author:"Ombra-Net",version:"0.3.1",sdk:"1.0.0",runtime:"independent",dependencies:[{id:"mp_core",minVersion:"0.3.0",maxVersionExclusive:"0.4.0"}],minRuntimeVersion:"0.3.0",side:"server",requiresCapabilities:["services","rpc"]}),
  Supports:()=>1,
  Main(handle,reason,sdk){
    if(reason===0){
      if (sdk.ecs && typeof mp.vehicles?.exists === "function") {
        const boardings = sdk.ecs.Define("boardings", "Uint32");
        const onBoard = (_playerId, vehicleId) => {
          const vehicle = sdk.ecs.Track({kind:"vehicle", netId:vehicleId});
          if (!vehicle) return;
          const previous = sdk.ecs.Get(vehicle, boardings) ?? 0;
          sdk.ecs.Set(vehicle, boardings, Math.min(0xffffffff, previous + 1));
        };
        mp.events.on("playerEnterVehicle", onBoard);
        sdk.onDispose(() => mp.events.off("playerEnterVehicle", onBoard));
        sdk.services.register("boardings", vehicleId => {
          const vehicle = sdk.ecs.Track({kind:"vehicle", netId:vehicleId});
          return vehicle ? sdk.ecs.Get(vehicle, boardings) ?? 0 : null;
        });
      }
      if (sdk.config.persistStarts === true) {
        const boots = sdk.state.Define("starts", {
          persist:true, version:"1", schema:{count:"Uint32"}, initial:{count:0},
          authorize:player=>Number.isInteger(player.id)
        });
        boots.Patch({count:boots.Get().count + 1});
        sdk.logger.InfoF(handle, "Persistent starts: %u", boots.Get().count);
      }
      const channel=sdk.state.Define("world",{
        version:"1",schema:{online:"Bool",label:"String"},initial:{online:false,label:sdk.config.message},
        authorize:player=>Number.isInteger(player.id)
      });
      channel.Patch({online:true});
      sdk.services.register("message",()=>sdk.config.message);
      sdk.rtti.RegisterFunction("SquaredLength",{args:["Vector3"],returns:"Double"},v=>v.x*v.x+v.y*v.y+v.z*v.z);
      sdk.rpc.register("vector_length",{
        validate:wire=>{try{sdk.rtti.Decode("Vector3",wire);return true;}catch(_){return false;}},
        authorize:({player})=>Number.isInteger(player.id), // public read-only arithmetic
        handler:wire=>sdk.rtti.Encode("Double",sdk.rtti.Execute("demo_server:SquaredLength",sdk.rtti.Decode("Vector3",wire)))
      });
      sdk.rpc.register("hello",{
        validate:payload=>payload===null,
        authorize:({player})=>Number.isInteger(player.id),
        handler:()=>({message:sdk.config.message})
      });
    }
  }
})
