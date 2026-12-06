// Add this object to the array in src/server-plugins.js; rebuild afterward.
const examplePlugin = {
  Query:()=>({id:"example_server",name:"Server Example",author:"Ombra-Net",version:"1.0.0",dependencies:["mp_core"]}),
  Supports:()=>1,
  Main(handle, reason, sdk) {
    sdk.logger.Info(handle,reason===0?"Server plugin loaded":"Server plugin unloaded");
    return true;
  }
};
