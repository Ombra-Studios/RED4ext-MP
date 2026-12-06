// Offline migration scaffold. Does not execute, convert or copy native plugin code.
const fs=require('node:fs'),path=require('node:path');
const {scan}=require('./scan.cjs');
const version=require('../package.json').version;
function migrate(source,id,output){
 if(typeof id!=='string'||!/^[a-z][a-z0-9_]{0,30}$/.test(id))throw Error('Plugin id must match [a-z][a-z0-9_]{0,30}');
 if(!source||!output)throw Error('Source and output are required');
 source=path.resolve(source);output=path.resolve(output);
 if(fs.existsSync(output)||fs.lstatSync(source).isSymbolicLink())throw Error('Output must be a new directory; source cannot be a symlink');
 const report=scan(source);
 const summary={id,runtime:version,warning:'Scaffold only: manual port required; this report is heuristic, not a compiler.',
  blockers:report.files.filter(f=>f.status==='unsupported-binary'),
  sourceScripts:report.files.filter(f=>f.status==='compile-offline'),
  assetCandidates:report.files.filter(f=>f.status==='asset-candidate'),
  issues:report.issues,files:report.files};
 fs.mkdirSync(output); // no overwrite, including if another process created it
 const put=(name,data)=>{const p=path.join(output,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,data,{flag:'wx'});};
 for(const side of ['server','client']){
  const moduleId=id+'_'+side;
  put('plugins/'+id+'/'+side+'.js',`// Generated scaffold, deliberately incomplete. Do not enable before manual port.
({
  Query:()=>({id:${JSON.stringify(moduleId)},name:${JSON.stringify(id+' '+side)},version:"0.0.1",side:${JSON.stringify(side)},minRuntimeVersion:${JSON.stringify(version)},dependencies:[]}),
  Supports:()=>1,
  Main(handle,reason,sdk){
    if(reason===0){
      // TODO: port reviewed source and replace this failure with actual initialization.
      throw Error("Manual port incomplete: "+handle);
    }
    return true;
  }
})
`);
 }
 const manifest=Object.fromEntries(['server','client'].map(side=>[side,[{path:'plugins/'+id+'/'+side+'.js',enabled:false,config:{}}]]));
 put('plugins.fragment.json',JSON.stringify(manifest,null,2)+'\n');
 put('migration-report.json',JSON.stringify(summary,null,2)+'\n');
 put('README.md',`# Migration scaffold: ${id}
Generated for RED4ext-MP ${version}. This is NOT a converted mod.
1. Review migration-report.json and the original source; binaries cannot be loaded.
2. Port server logic to plugins/${id}/server.js, client logic to client.js. Keep native calls on client.
3. Review assets individually, compile redscript offline where required, and declare compatible output in assets.json.
4. Copy the reviewed modules into RED4ext-MP, merge (do not replace) plugins.fragment.json entries into plugins.json.
5. Replace incomplete Main implementations, test dependencies, enable entries deliberately.
6. Run npm run build, npm run verify, npm test and a live CyberMP integration test.
No source code or assets were copied or executed. Original files were not changed.
`);
 return {output,summary:{blockers:summary.blockers.length,sourceScripts:summary.sourceScripts.length,assetCandidates:summary.assetCandidates.length,issues:summary.issues.length}};
}
if(require.main===module){
 try{if(process.argv.length!==5)throw Error('Usage: node tools/migrate.cjs <source> <plugin_id> <new_output_dir>');console.log(JSON.stringify(migrate(...process.argv.slice(2)),null,2));}
 catch(e){console.error(String(e));process.exitCode=1;}
}
module.exports={migrate};
