// Add this object to the array in src/client-plugins.js; rebuild afterward. As a plugins/<id>/client.js file, keep only the object expression in parentheses.
// Example: read an explicitly chosen TweakDB flat and observe a named method.
// No game state is modified by default.
const examplePlugin = {
  Query:()=>({id:"example_native",name:"Native Example",author:"Ombra-Net",version:"1.0.0",sdk:"1.0.0",runtime:"independent",dependencies:["mp_client"]}),
  Supports:()=>1,
  Main(handle, reason, sdk) {
    if (reason===0) {
      sdk.logger.Info(handle,"Loaded");
      sdk.gameStates.on("onGameLoaded",()=>{
        const player=sdk.game.GetPlayer();
        sdk.logger.Info(handle,"Player available: "+Boolean(player));
      });
      // Uncomment after confirming the class/method against the installed game:
      // sdk.hooking.ObserveAfter("PlayerPuppet","OnDeath",()=>sdk.logger.Info(handle,"Death observed"));
      // sdk.gameStates.on("onTweak",()=>sdk.logger.Info(handle, sdk.game.TweakDB.GetFlat("Your.Valid.Flat")));
    }
    return true;
  }
};
