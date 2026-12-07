// Register ported client plugins here. Native calls stay on the game client.
const plugins = [{
  Query:()=>({id:"mp_client",name:"RED4ext-MP Client",author:"Ombra-Net",version:"0.3.1",sdk:"1.0.0",runtime:"independent",dependencies:[]}),
  Supports:()=>1,
  Main(handle,reason,sdk){
    if(reason===0){
      sdk.gameStates.on("onTweak",()=>sdk.logger.Info(handle,"TweakDB stage ready"));
      sdk.gameStates.on("onInit",()=>sdk.logger.Info(handle,"Native hooks stage ready"));
      sdk.gameStates.Add(handle, sdk.gameStates.Type.Running, {OnEnter(){
        const player=sdk.game.GetPlayer();
        sdk.logger.Info(handle,"Game loaded; player handle available: "+Boolean(player));
      }});
    }
    return true;
  }
}];
