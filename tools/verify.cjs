// Offline integrity checker for a generated install resource. No file execution.
// A checksum detects accidental changes, not authenticity or trust.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function verify(root){
  const target=path.join(root,'resources','red4ext_mp');
  const info=JSON.parse(fs.readFileSync(path.join(root,'build-info.json'),'utf8'));
  const errors=[],expected=new Map(),actual=new Set();
  if(!Array.isArray(info.files))throw Error('Invalid build-info.json');
  for(const entry of info.files){
    const p=entry.path;
    if(typeof p!=='string'||!(/^(server\.js|client\.js|resource\.toml|mpclasses\.json|archive-index\.json)$/.test(p)||/^assets\/[a-zA-Z0-9_ ./-]+\.(archive|xl|tweak|yaml|yml|redscripts?)$/i.test(p))||p.split('/').some(s=>!s||s==='.'||s==='..')||expected.has(p)||!Number.isSafeInteger(entry.size)||entry.size<0||!/^[a-f0-9]{64}$/.test(entry.sha256))throw Error('Invalid inventory entry: '+p);
    expected.set(p,entry);
  }
  for(const p of ['server.js','client.js','resource.toml'])if(!expected.has(p))errors.push('Missing inventory entry: '+p);
  function walk(dir){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const full=path.join(dir,entry.name),rel=path.relative(target,full).replace(/\\/g,'/');
      if(entry.isSymbolicLink()){errors.push('Unexpected symlink: '+rel);continue;}
      if(entry.isDirectory()){walk(full);continue;}
      actual.add(rel);
      const wanted=expected.get(rel);
      if(!wanted||!entry.isFile()){errors.push('Unexpected file: '+rel);continue;}
      const bytes=fs.readFileSync(full);
      if(bytes.length!==wanted.size||crypto.createHash('sha256').update(bytes).digest('hex')!==wanted.sha256)errors.push('Checksum mismatch: '+rel);
    }
  }
  if(fs.lstatSync(target).isSymbolicLink())throw Error('Unsafe resource symlink');
  walk(target);
  for(const p of expected.keys())if(!actual.has(p))errors.push('Missing file: '+p);
  return {ok:errors.length===0,version:info.version,files:expected.size,errors};
}
if(require.main===module){
 try{const result=verify(process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'..'));console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=1;}
 catch(e){console.error(String(e));process.exitCode=1;}
}
module.exports={verify};
