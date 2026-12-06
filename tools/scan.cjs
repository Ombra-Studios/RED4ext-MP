// Offline, read-only heuristic; never loads or executes the files being scanned.
const fs=require('node:fs'),path=require('node:path');
const rules=[
 ['native-address-hook',/\b(?:RED4EXT_OFFSET_TO_ADDR|DetourAttach|hooking\s*->\s*Attach|VirtualProtect)\b/,'Rewrite using named CyberMP methods; no address hooks'],
 ['native-memory',/\b(?:RelocPtr|reinterpret_cast|Memory::|Allocator|ReadProcessMemory|WriteProcessMemory)\b/,'Requires manual source port; no pointer or allocator equivalence'],
 ['RTTI',/\b(?:CRTTISystem|CClass|CBaseFunction|RTTIRegistrator|RegisterType)\b/,'Use supported singleton/variant/named APIs; new RTTI types unsupported'],
 ['TweakDB',/\bTweakDB\b/,'Map to sdk.game.TweakDB where supported'],
 ['redscript-registration',/\b(?:RegisterNeverRefType|RegisterMixedRefType|scripts\s*->\s*Add)\b/,'Precompile scripts and declare assets; native type registration unavailable'],
 ['framework-dependency',/\b(?:Codeware|TweakXL|ArchiveXL|CyberEngineTweaks|RED4ext)\b/,'Verify each dependency independently']
];
function scan(root){
 const issues=[],files=[];let total=0;
 function walk(p){
  const stat=fs.lstatSync(p);if(stat.isSymbolicLink())return;
  if(stat.isDirectory()){for(const name of fs.readdirSync(p).sort())if(!['.git','node_modules'].includes(name))walk(path.join(p,name));return;}
  if(!stat.isFile())return;
  if(++total>10000)throw Error('Scan limit exceeded');
  const rel=path.relative(root,p).replace(/\\/g,'/')||path.basename(p);
  const ext=path.extname(p).toLowerCase();
  if(ext==='.dll'||ext==='.asi'||ext==='.exe'){files.push({path:rel,status:'unsupported-binary'});return;}
  if(ext==='.reds'){files.push({path:rel,status:'compile-offline'});return;}
  if(/\.(archive|xl|tweak|yaml|yml|redscripts?)$/i.test(ext)){files.push({path:rel,status:'asset-candidate'});return;}
  if(!/\.(c|cc|cpp|h|hpp|inl|js|ts|lua|toml)$/i.test(ext))return;
  if(stat.size>2*1024*1024){files.push({path:rel,status:'skipped-size'});return;}
  const text=fs.readFileSync(p,'utf8');
  for(const [i,line] of text.split(/\r?\n/).entries())for(const [kind,re,advice] of rules)if(re.test(line)&&issues.length<10000)issues.push({path:rel,line:i+1,kind,advice});
 }
 walk(path.resolve(root));return {warning:'Heuristic scan, not proof of compatibility',files,issues};
}
if(require.main===module){if(!process.argv[2]){console.error('Usage: node tools/scan.cjs <plugin folder or file>');process.exitCode=2;}else console.log(JSON.stringify(scan(process.argv[2]),null,2));}
module.exports={scan};
