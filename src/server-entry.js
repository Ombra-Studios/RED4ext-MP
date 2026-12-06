let runtime;
let channelStore = null;
if (typeof require === "function") {
  try {
    const fs = require("fs");
    const path = require("path");
    channelStore = createChannelFileStore(fs, path, path.join("data", "red4ext_mp"));
  } catch (error) {
    console.warn("[RED4ext-MP] Persistent state storage unavailable: " + String(error));
  }
}
const bridge=RED4extMPBridge.createServer(mp,{list:()=>runtime?runtime.list():[]});
try{runtime=RED4extMP.createRuntime({side:"server",mp,plugins,assets:packagedAssets,bridge,ecsFactory:createEntityComponents,channelStore});runtime.start();}catch(e){bridge.stop();throw e;}
if(typeof mp.exports==="function"){
 mp.exports("getVersion",()=>RED4extMP.VERSION);
 mp.exports("getCapabilities",()=>runtime.diagnostics().capabilities);
 mp.exports("getDiagnostics",()=>runtime.diagnostics());
 mp.exports("listPlugins",()=>runtime.list().map(({id,version})=>({id,version})));
}
mp.events.on("resourceStop",()=>{runtime.stop();bridge.stop();});
