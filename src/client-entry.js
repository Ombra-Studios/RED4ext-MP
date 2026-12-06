const bridge=RED4extMPBridge.createClient(mp);
let runtime;
// Opt-in MpClasses catalog packaged by tools/build.cjs (npm run gen:mpclasses). Read lazily, once, with
// mp.resources.loadFile(getCurrentName(), "mpclasses.json") (https://docs.cyber.mp/reference/client/api/global/mpresources/).
const readPackagedData=name=>()=>{
  if(typeof mp.resources?.loadFile!=="function"||typeof mp.resources?.getCurrentName!=="function")throw Error("CyberMP API unavailable: mp.resources.loadFile");
  const text=mp.resources.loadFile(mp.resources.getCurrentName(),name);
  if(typeof text!=="string"||!text.length)throw Error("Packaged data file empty or unreadable: "+name);
  return text;
};
const mpClassesCatalog=packagedData.includes("mpclasses.json")?readPackagedData("mpclasses.json"):null;
try {
  // Per-plugin isolation as upstream PluginSystem. No config file is packaged for the client and it has no documented
  // filesystem: loader config defaults (all plugins enabled, none ignored), console logging, no log files.
  runtime = RED4extMP.createRuntime({side:"client",mp,plugins,assets:packagedAssets,bridge,isolatePlugins:true,mpClassesCatalog});
  mp.events.on("resourceStop", () => { runtime.stop(); bridge.stop(); });
  runtime.start();
} catch (error) {
  bridge.stop();
  throw error;
}
if(typeof mp.exports==="function"){
 mp.exports("getVersion",()=>RED4extMP.VERSION);
 mp.exports("getCapabilities",()=>runtime.diagnostics().capabilities);
 mp.exports("getDiagnostics",()=>runtime.diagnostics());
 mp.exports("listPlugins",()=>runtime.list().map(({id,version})=>({id,version})));
}
mp.game.onGameLoaded(()=>{if(runtime.stopped)return;return bridge.status().then(s=>console.log("[RED4ext-MP] Server status: "+JSON.stringify(s))).catch(e=>console.warn("[RED4ext-MP] "+String(e)));});
