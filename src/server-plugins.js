// Register ported server plugins here. No automatic DLL loading.
const plugins = [{
  Query:()=>({id:"mp_core",name:"RED4ext-MP Core",author:"Ombra-Net",version:"0.2.0",sdk:"1.0.0",runtime:"independent",dependencies:[]}),
  Supports:()=>1,
  Main(handle,reason,sdk){
    sdk.logger.Info(handle,reason===0?"Loaded server compatibility core":"Unloaded server compatibility core");
    return true;
  }
}];
