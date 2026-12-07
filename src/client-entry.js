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
 // On a real CyberMP client the raw diagnostics() object did not cross mp.exports ("failed trigger export getDiagnostics").
 // The export therefore hands out a fresh plain JSON copy: BigInt -> decimal string, Map -> object, Set -> array,
 // functions and symbols dropped, frozen objects replaced by unfrozen copies. Which of these the host rejects is not
 // documented, so the first call logs which top-level fields were not plain data; if the export still fails, that line
 // tells the causes apart.
 const tagOf=v=>Object.prototype.toString.call(v);
 const exportSafe=v=>JSON.parse(JSON.stringify(v,(key,x)=>{
  if(typeof x==="bigint")return x.toString();
  if(typeof x==="function"||typeof x==="symbol")return undefined;
  if(x!==null&&typeof x==="object"){const tag=tagOf(x);if(tag==="[object Map]")return Object.fromEntries(x);if(tag==="[object Set]")return[...x];}
  return x;
 }));
 const unsafeKinds=(v,seen)=>{
  if(v===null||typeof v!=="object")return typeof v==="bigint"||typeof v==="function"||typeof v==="symbol"?[typeof v]:[];
  if(seen.has(v))return["circular"];
  seen.add(v);
  const tag=tagOf(v),collection=tag==="[object Map]"||tag==="[object Set]";
  const out=new Set(tag==="[object Object]"||tag==="[object Array]"?[]:[tag.slice(8,-1)]);
  if(Object.isFrozen(v))out.add("frozen");
  for(const x of collection?v.values():Object.values(v))for(const kind of unsafeKinds(x,seen))out.add(kind);
  seen.delete(v);
  return[...out];
 };
 let exportKindsReported=false;
 mp.exports("getDiagnostics",()=>{
  const d=runtime.diagnostics();
  if(!exportKindsReported){
   exportKindsReported=true;
   try{
    const bad=Object.keys(d).map(key=>[key,unsafeKinds(d[key],new Set())]).filter(([,kinds])=>kinds.length).map(([key,kinds])=>key+"="+kinds.join("/"));
    console.log("[RED4ext-MP] getDiagnostics: fields that were not plain data before the export copy: "+(bad.join(", ")||"none"));
   }catch(_){/* the report is best effort; the copy below still decides the result */}
  }
  try{return exportSafe(d);}catch(e){return{error:"diagnostics could not be copied for export: "+String(e&&e.message||e)};}
 });
 mp.exports("listPlugins",()=>runtime.list().map(({id,version})=>({id,version})));
}
mp.game.onGameLoaded(()=>{if(runtime.stopped)return;return bridge.status().then(s=>console.log("[RED4ext-MP] Server status: "+JSON.stringify(s))).catch(e=>console.warn("[RED4ext-MP] "+String(e)));});
