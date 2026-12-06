let runtime;
let channelStore = null, files = null;
if (typeof require === "function") {
  try {
    const fs = require("fs");
    const path = require("path");
    files = {fs, path, root:path.join("data", "red4ext_mp")};
    channelStore = createChannelFileStore(fs, path, files.root);
  } catch (error) {
    console.warn("[RED4ext-MP] Persistent state storage unavailable: " + String(error));
  }
}
// Loader configuration, per-plugin log files and the fault journal (server only; fs/path are injected, never bundled).
// Upstream: Config.cpp (config.ini), LoggerSystem.cpp (rotating files), App.cpp crash handling.
const loaderConfigApi = createLoaderConfig();
let loaderConfig = null, sinks = null, faults = null, disposeConsole = () => {};
if (files) {
  try {
    const paths = createLoaderPaths({side:"server", path:files.path, root:files.root});
    loaderConfig = loaderConfigApi.load({
      read: () => { try { return files.fs.readFileSync(paths.config, "utf8"); } catch (e) { if (e && e.code === "ENOENT") return null; throw e; } },
      write: text => { files.fs.mkdirSync(paths.root, {recursive:true}); files.fs.writeFileSync(paths.config, text, {encoding:"utf8", flag:"wx"}); },
      warn: message => console.warn("[RED4ext-MP] " + message)
    });
    sinks = createPluginLogs({side:"server", config:loaderConfig, console, fs:files.fs, path:files.path, paths});
    faults = createFaultJournal({side:"server", sink:sinks.loader, fs:files.fs, path:files.path, paths, maxReports:loaderConfig.logging.max_files});
    for (const line of loaderConfigApi.describe(loaderConfig)) sinks.loader.log("info", line);
  } catch (error) {
    console.warn("[RED4ext-MP] Loader configuration or log files unavailable: " + String(error));
    sinks = null; faults = null;
  }
}
if (!loaderConfig) loaderConfig = loaderConfigApi.defaults();
const bridge=RED4extMPBridge.createServer(mp,{list:()=>runtime?runtime.list():[]});
try{
  runtime=RED4extMP.createRuntime({side:"server",mp,plugins,assets:packagedAssets,bridge,ecsFactory:createEntityComponents,channelStore,
    loaderConfig,isolatePlugins:true,sinks,faults,streams:files?{fs:files.fs,path:files.path,root:files.path.join(files.root,"streams")}:null});
  runtime.start();
}catch(e){bridge.stop();sinks?.close();throw e;}
if (sinks) {
  try { sinks.rotateAll(runtime.list().map(p => p.id)); } catch (_) {}
  // dev.console: read-only 'red4ext' command, https://docs.cyber.mp/reference/server/api/global/mpcommands/
  try {
    disposeConsole = createDevConsole({commands:mp.commands, sinks, describe:() => loaderConfigApi.describe(loaderConfig),
      getDiagnostics:() => runtime.diagnostics(), side:"server", config:loaderConfig, console});
  } catch (error) { sinks.loader.log("warn", "dev.console unavailable: " + String(error)); }
}
if(typeof mp.exports==="function"){
 mp.exports("getVersion",()=>RED4extMP.VERSION);
 mp.exports("getCapabilities",()=>runtime.diagnostics().capabilities);
 mp.exports("getDiagnostics",()=>runtime.diagnostics());
 mp.exports("listPlugins",()=>runtime.list().map(({id,version})=>({id,version})));
}
mp.events.on("resourceStop",()=>{
  runtime.stop();
  disposeConsole();
  // Adapted crash handling: a report is written only when plugin faults were recorded during the session.
  if (faults && faults.list().length) { try { faults.writeCrashReport("resourceStop după defecte de plugin"); } catch (_) {} }
  sinks?.close();
  bridge.stop();
});
