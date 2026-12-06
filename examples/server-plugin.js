// Save as plugins/example_server/server.js (discovered at build) or list it in plugins.json; rebuild afterward.
({
  Query:()=>({id:"example_server",name:"Server Example",author:"Ombra-Net",version:"1.0.0",sdk:"1.0.0",runtime:"independent",dependencies:["mp_core"]}),
  Supports:()=>1,
  Main(handle, reason, sdk) {
    if (reason===0) {
      sdk.logger.InfoF(handle,"Server plugin loaded; CName('Vehicle') = %s",sdk.hashing.CName.Hash("Vehicle"));
      // Server GameStates (v0.2.0): Running ticks on setTimeout until resourceStop.
      sdk.gameStates.Add(handle, sdk.gameStates.Type.Running, {OnUpdate(){ return true; }});
    } else sdk.logger.Info(handle,"Server plugin unloaded");
    return true;
  }
})
