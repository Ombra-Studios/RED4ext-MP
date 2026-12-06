const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),os=require('node:os');
const gen=require('../tools/gen-native-enums.cjs');
const tablePath=path.join(__dirname,'..','src','native-enums.js');
const load=text=>vm.runInNewContext(text+'\nRED4extMPNativeEnums',{});
// Upstream clone used to produce src/native-enums.js (read-only). Override with RED4EXT_SDK_PATH.
const UPSTREAM=process.env.RED4EXT_SDK_PATH||'C:/Users/ellob/AppData/Local/Temp/claude/d9921915886439c6/89cb82e4-fccc-470d-af23-01816403e874/scratchpad/upstream/RED4ext.SDK';
const GEN=['include','RED4ext','Scripting','Natives','Generated'];
const hdr=(body,ns)=>'#pragma once\n// clang-format off\n#include <cstdint>\nnamespace RED4ext\n{\n'+(ns?'namespace '+ns+' {\n':'')+body+(ns?'\n} // namespace '+ns:'')+'\n} // namespace RED4ext\n';
const vals=e=>e.members.map(([n,v])=>[n,typeof v==='bigint'?v.toString():v]);
function fixture(files,git){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ne-fixture-'));
  for(const [rel,text] of Object.entries(files)){const p=path.join(root,...GEN,...rel.split('/'));fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text);}
  if(git){fs.mkdirSync(path.join(root,'.git','refs','heads'),{recursive:true});for(const [k,v] of Object.entries(git))fs.writeFileSync(path.join(root,'.git',...k.split('/')),v);}
  return root;
}

test('implicit increments, hex, negative, references, OR and shift combos',()=>{
  const [e]=gen.parseHeader(hdr(`enum class Flags : int32_t
{
    A = 1, // one
    B, /* implicit */
    C = -1,
    D,
    E = 0x10,
    F = A | B,
    G = (1 << 4) | 0x1,
    H = ~0,
    I = Flags::E + 2,
    J
};`),'t.hpp');
  assert.equal(e.name,'Flags');assert.equal(e.type,'int32_t');assert.deepEqual(e.aliases,[]);
  assert.deepEqual(vals(e).map(x=>x[1]),['1','2','-1','0','16','3','17','-1','18','19'].map(BigInt).map(String));
});

// Naming rule taken from SDK headers such as game/DamageListenerPipelineType.hpp and AI/action/ParamsPackageTypes.hpp.
test('naming rule: concatenated namespaces, aliases kept, missing alias fails',()=>{
  const text='namespace RED4ext\n{\nnamespace AI::action {\nenum class Kind : int8_t\n{\n    X = 0,\n};\n} // namespace AI::action\nusing AIactionKind = AI::action::Kind;\nusing ScriptKind = AI::action::Kind;\n}\n';
  const [e]=gen.parseHeader(text,'AI/action/Kind.hpp');
  assert.equal(e.name,'AIactionKind');assert.equal(e.cppName,'AI::action::Kind');assert.deepEqual(e.aliases,['ScriptKind']);
  assert.throws(()=>gen.parseHeader(hdr('enum class Kind : int8_t\n{\n    X = 0,\n};','game'),'game/Kind.hpp'),/game\/Kind\.hpp:\d+: naming rule mismatch/);
  const [g]=gen.parseHeader(hdr('enum class Reason : int8_t\n{\n    A = 0,\n};\nusing ShortReason = Reason;'),'g.hpp');
  assert.equal(g.name,'Reason');assert.deepEqual(g.aliases,['ShortReason']);
});

test('namespace-scope NAME constant takes precedence; class NAME constants are ignored',()=>{
  const [e]=gen.parseHeader(hdr('static constexpr const char* NAME = "engineName";\nenum class Local : uint8_t\n{\n    A,\n};'),'n.hpp');
  assert.equal(e.name,'engineName');assert.deepEqual(e.aliases,[]);
  const s=gen.parseHeader(hdr('struct Foo\n{\n    static constexpr const char* NAME = "Foo";\n    int enum; uint8_t unk[0x4 - 0x3];\n};'),'s.hpp');
  assert.deepEqual(s,[]);
});

test('unsupported expressions and malformed enums fail with file:line',()=>{
  const bad=[
    ['    A = sizeof(int),',/u\.hpp:8: unsupported expression: call of sizeof/],
    ['    A = 2 * 3,',/u\.hpp:8: unsupported expression token "\*"/],
    ['    A = Missing,',/u\.hpp:8: unsupported expression: unknown identifier Missing/],
    ['    A = Other::B,',/u\.hpp:8: unsupported qualified reference/],
    ['    A = 1.5,',/u\.hpp:8: unsupported expression token/],
    ['    A = ,',/u\.hpp:8: missing value for A/],
    ['    A = 1 << 64,',/u\.hpp:8: shift count out of range/],
    ['    A = 128,',/u\.hpp:8: A = 128 out of range for int8_t/],
    ['    A = -129,',/u\.hpp:8: A = -129 out of range for int8_t/],
    ['    A = 1,\n    A = 2,',/u\.hpp:9: duplicate enumerator A/],
    ['    A = 1\n    B = 2,',/u\.hpp:9: unsupported expression token "B"/],
    ['    A\n    B,',/u\.hpp:9: expected ',' or '}' after A/],
    ['    A = (1 | 2,',/u\.hpp:8: missing '\)'/],
  ];
  for(const [line,re] of bad)assert.throws(()=>gen.parseHeader(hdr('enum class U : int8_t\n{\n'+line+'\n};'),'u.hpp'),re,line);
  assert.throws(()=>gen.parseHeader(hdr('enum class U : int8_t\n{\n    A = 127,\n    B,\n};'),'u.hpp'),/u\.hpp:9: B = 128 out of range/);
  assert.throws(()=>gen.parseHeader(hdr('enum Plain\n{\n    A,\n};'),'p.hpp'),/p\.hpp:6: unscoped enum/);
  assert.throws(()=>gen.parseHeader(hdr('enum class F : float\n{\n    A,\n};'),'f.hpp'),/f\.hpp:6: unsupported underlying type float/);
  assert.throws(()=>gen.parseHeader(hdr('enum class O : int32_t;'),'o.hpp'),/o\.hpp:6: opaque/);
  assert.throws(()=>gen.parseHeader('enum class Top : int8_t { A };','top.hpp'),/top\.hpp:1: enum Top outside namespace RED4ext/);
  assert.throws(()=>gen.parseHeader(hdr('struct S {\nenum class In : int8_t { A };\n};'),'in.hpp'),/in\.hpp:7: enum In nested inside a class/);
  assert.throws(()=>gen.parseHeader(hdr('enum class U : int8_t\n{\n    A = 1,'),'e.hpp'),/e\.hpp:\d+: (unterminated|expected)/);
  assert.throws(()=>gen.parseHeader('/* open','c.hpp'),/c\.hpp:1: unterminated comment/);
  assert.throws(()=>gen.parseHeader('namespace RED4ext {\n}\n}','b.hpp'),/b\.hpp:3: unbalanced/);
});

test('underlying types: default int32, std:: qualified, 64-bit values beyond 2^53 as strings',()=>{
  const [d]=gen.parseHeader(hdr('enum class D\n{\n    A,\n};'),'d.hpp');assert.equal(d.type,'int32_t');
  const [s]=gen.parseHeader(hdr('enum class S : std::uint16_t\n{\n    A = 0xFFFF,\n};'),'s.hpp');assert.equal(s.type,'uint16_t');
  assert.throws(()=>gen.parseHeader(hdr('enum class S : std::uint16_t\n{\n    A = 0x10000,\n};'),'s.hpp'),/out of range for uint16_t/);
  const [b]=gen.parseHeader(hdr('enum class Big : uint64_t\n{\n    Max = 0xFFFFFFFFFFFFFFFF,\n    Small = 3,\n};'),'b.hpp');
  assert.deepEqual(gen.encodeValues(b.members),['s','18446744073709551615',3]);
  const [n]=gen.parseHeader(hdr('enum class Neg : int64_t\n{\n    Min = -0x7FFFFFFFFFFFFFFF - 1,\n    Safe = 9007199254740991,\n    Next,\n};'),'n.hpp');
  assert.deepEqual(gen.encodeValues(n.members),['s','-9223372036854775808',9007199254740991,'9007199254740992']);
  // Encoding vectors: sequential -> start; otherwise first absolute then deltas; empty -> 0.
  assert.equal(gen.encodeValues([['A',-1n],['B',0n],['C',1n]]),-1);
  assert.deepEqual(gen.encodeValues([['A',0n],['B',1n],['C',1n],['D',-3n]]),[0,1,0,-4]);
  assert.equal(gen.encodeValues([]),0);
});

test('generator end to end on a fixture tree: sorting, determinism, commit, runtime table, 64-bit',()=>{
  const files={
    'Zeta.hpp':hdr('enum class Zeta : int8_t\n{\n    A = 5,\n    B,\n};'),
    'game/Kind.hpp':hdr('enum class Kind : int32_t\n{\n    None = 0,\n    Damage = 1,\n    All = -1,\n};','game').replace('} // namespace RED4ext','using gameKind = game::Kind;\nusing DMGKind = game::Kind;\n} // namespace RED4ext'),
    'Big.hpp':hdr('enum class Big : uint64_t\n{\n    Zero,\n    Max = 0xFFFFFFFFFFFFFFFF,\n};'),
    'Empty.hpp':hdr('enum class Empty : int16_t\n{\n};'),
    'Struct.hpp':hdr('struct NotAnEnum\n{\n    static constexpr const char* NAME = "NotAnEnum";\n};'),
  };
  const sha='0123456789abcdef0123456789abcdef01234567';
  const root=fixture(files,{'HEAD':'ref: refs/heads/main\n','packed-refs':'# pack-refs\n'+sha+' refs/heads/main\n'});
  try{
    const a=gen.generate(root),b=gen.generate(root);
    assert.equal(a.text,b.text);
    assert.equal(a.stats.enums,4);assert.equal(a.stats.inventory,4);assert.deepEqual(a.stats.mismatch,[]);assert.equal(a.stats.commit,sha);
    assert.match(a.text,/^\/\/ Generated by tools\/gen-native-enums\.cjs from RED4ext\.SDK \(MIT, see docs\/UPSTREAM-RED4ext-LICENSE\.txt\)\. Do not edit\.\n\/\/ Upstream commit: 0123456789abcdef/);
    const E=load(a.text);
    assert.equal(E.count,4);assert.deepEqual([...E.names()],['Big','Empty','Zeta','gameKind']);
    assert.deepEqual([...E.get('Zeta').members].map(m=>[m.name,m.value]),[['A',5],['B',6]]);
    assert.deepEqual([...E.get('gameKind').members].map(m=>m.value),[0,1,-1]);
    assert.equal(E.get('DMGKind'),E.get('gameKind'));assert.equal(E.has('DMGKind'),true);
    assert.equal(E.valueOf('Big','Max'),'18446744073709551615');
    assert.equal(E.valueName('Big',18446744073709551615n),'Max');assert.equal(E.valueName('Big','18446744073709551615'),'Max');
    assert.equal(E.valueName('Big',0),'Zero');
    assert.equal(E.get('Empty').members.length,0);assert.equal(E.get('Empty').size,2);
    assert.equal(E.get('Big').signed,false);assert.equal(E.source.commit,sha);
    // main writes atomically to --out and leaves no temp file
    const out=path.join(root,'out.js');const log=console.log;console.log=()=>{};
    try{assert.equal(gen.main([root,'--out',out]),0);}finally{console.log=log;}
    assert.equal(fs.readFileSync(out,'utf8'),a.text);
    assert.deepEqual(fs.readdirSync(root).filter(f=>f.includes('.tmp-')),[]);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('generator: inventory mismatch, commit from loose ref or detached HEAD, parse error aborts, symlinks skipped',()=>{
  const sha='89abcdef0123456789abcdef0123456789abcdef';
  const root=fixture({'Two.hpp':hdr('enum class One : int8_t\n{\n    A,\n};\nenum class Two : int8_t\n{\n    B,\n};')},{'HEAD':'ref: refs/heads/main\n','refs/heads/main':sha+'\n'});
  try{
    const r=gen.generate(root);
    assert.equal(r.stats.commit,sha);assert.equal(r.stats.enums,2);assert.equal(r.stats.inventory,1);
    assert.deepEqual(r.stats.mismatch,['include/RED4ext/Scripting/Natives/Generated/Two.hpp']);
    const err=console.error,lines=[];console.error=m=>lines.push(m);
    try{assert.equal(gen.main([root,'--out',path.join(root,'never.js')]),1);}finally{console.error=err;}
    assert.match(lines.join('\n'),/Inventory mismatch: 2 enums vs 1 headers[\s\S]*Two\.hpp/);
    assert.equal(fs.existsSync(path.join(root,'never.js')),false);
    fs.writeFileSync(path.join(root,'.git','HEAD'),sha+'\n');assert.equal(gen.readCommit(root),sha);
    fs.writeFileSync(path.join(root,'.git','HEAD'),'ref: refs/../../escape\n');assert.equal(gen.readCommit(root),null);
    fs.rmSync(path.join(root,'.git'),{recursive:true});assert.equal(gen.readCommit(root),null);
    fs.writeFileSync(path.join(root,...GEN,'Bad.hpp'),hdr('enum class Bad : int8_t\n{\n    A = 1 * 2,\n};'));
    assert.throws(()=>gen.generate(root),/Generated\/Bad\.hpp:8: unsupported expression/);
    fs.rmSync(path.join(root,...GEN,'Bad.hpp'));
    const target=fixture({'Linked.hpp':hdr('enum class Linked : int8_t\n{\n    A,\n};')});
    let linked=false;
    try{fs.symlinkSync(path.join(target,...GEN),path.join(root,...GEN,'link'),'junction');linked=true;}catch{}
    if(linked)assert.equal(gen.generate(root).stats.enums,2);
    fs.rmSync(target,{recursive:true,force:true});
  }finally{fs.rmSync(root,{recursive:true,force:true});}
  assert.throws(()=>gen.generate(path.join(os.tmpdir(),'ne-does-not-exist-'+process.pid)),/Generated headers not found/);
  assert.throws(()=>gen.main([]),/usage/);
});

// Independent reader for the real-header known-answer check: only `Name = int`, `Name = Earlier` and implicit members.
function readHeaderValues(file){
  const body=/enum class \w+ : \w+\s*\{([\s\S]*?)\};/.exec(fs.readFileSync(file,'utf8'))[1];
  const out=[],seen=new Map();let next=0;
  for(const raw of body.split('\n')){
    const line=raw.replace(/\/\/.*$/,'').trim();if(!line)continue;
    const m=/^(\w+)(?:\s*=\s*(-?\d+|\w+))?,?$/.exec(line);assert.ok(m,'unexpected line '+line);
    const v=m[2]===undefined?next:/^-?\d+$/.test(m[2])?Number(m[2]):seen.get(m[2]);
    assert.equal(typeof v,'number');seen.set(m[1],v);out.push([m[1],v]);next=v+1;
  }
  return out;
}

test('generated table: loads in an empty context, size budget, frozen, unknown -> null',()=>{
  const text=fs.readFileSync(tablePath,'utf8');
  assert.ok(Buffer.byteLength(text)<700*1024);
  assert.match(text,/^\/\/ Generated by tools\/gen-native-enums\.cjs from RED4ext\.SDK \(MIT, see docs\/UPSTREAM-RED4ext-LICENSE\.txt\)\. Do not edit\./);
  const E=load(text);
  assert.ok(E.count>1000);assert.equal(E.count,1098);assert.equal(E.names().length,E.count);
  assert.ok(Object.isFrozen(E)&&Object.isFrozen(E.names())&&Object.isFrozen(E.source));
  const names=[...E.names()];assert.deepEqual(names,[...names].sort((a,b)=>a<b?-1:a>b?1:0));
  assert.match(E.source.license,/MIT/);assert.match(String(E.source.commit),/^[0-9a-f]{40}$/);
  const e=E.get('gameDamageListenerPipelineType');
  assert.ok(Object.isFrozen(e)&&Object.isFrozen(e.members)&&Object.isFrozen(e.members[0])&&Object.isFrozen(e.aliases));
  assert.equal(E.get('gameDamageListenerPipelineType'),e,'decoded once and cached');
  assert.throws(()=>{'use strict';e.members.push(1);});
  assert.deepEqual([...e.aliases],['DMGPipelineType']);assert.equal(E.get('DMGPipelineType'),e);
  assert.equal(e.type,'int32_t');assert.equal(e.size,4);assert.equal(e.signed,true);
  assert.equal(E.get('NoSuchEnum'),null);assert.equal(E.has('NoSuchEnum'),false);
  assert.equal(E.valueOf('NoSuchEnum','A'),null);assert.equal(E.valueOf('gameDamageListenerPipelineType','Nope'),null);
  assert.equal(E.valueName('NoSuchEnum',0),null);assert.equal(E.valueName('gameDamageListenerPipelineType',12345),null);
  assert.equal(E.valueName('gameDamageListenerPipelineType',0.5),null);
  assert.equal(E.valueName('gameDamageListenerPipelineType',-1),'All');assert.equal(E.valueName('gameDamageListenerPipelineType','-1'),'All');
  assert.equal(E.get('constructor'),null);assert.equal(E.get('__proto__'),null);assert.equal(E.has('toString'),false);
  for(const bad of [undefined,null,1,{},Symbol.iterator])assert.throws(()=>E.get(bad),{name:'TypeError'});
  assert.throws(()=>E.valueOf('gameDamageListenerPipelineType',1),{name:'TypeError'});
  for(const bad of ['01','-0','1e3',' 1',{}])assert.throws(()=>E.valueName('gameDamageListenerPipelineType',bad),{name:'TypeError'});
  // first declared member wins for duplicated values (TEXFMT_R8 = TEXFMT_R8_Unorm)
  assert.equal(E.valueName('GpuWrapApieTextureFormat',E.valueOf('GpuWrapApieTextureFormat','TEXFMT_R8')),'TEXFMT_R8_Unorm');
});

test('generated table matches values read directly from upstream headers',t=>{
  const root=path.join(UPSTREAM,...GEN);
  if(!fs.existsSync(root)){t.skip('RED4ext.SDK clone not found at '+UPSTREAM+' (set RED4EXT_SDK_PATH)');return;}
  const E=load(fs.readFileSync(tablePath,'utf8'));
  // Known-answer vectors: each header file is the source of the expected members/values.
  for(const [name,rel,type] of [
    ['AdvertisementFormat','AdvertisementFormat.hpp','int8_t'],
    ['gameDamageListenerPipelineType','game/DamageListenerPipelineType.hpp','int32_t'],
    ['GpuWrapApieTextureFormat','GpuWrapApi/eTextureFormat.hpp','int8_t'],
    ['AIactionParamsPackageTypes','AI/action/ParamsPackageTypes.hpp','int32_t'],
  ]){
    const expected=readHeaderValues(path.join(root,...rel.split('/')));
    const e=E.get(name);assert.ok(e,name);assert.equal(e.type,type,name);
    assert.deepEqual([...e.members].map(m=>[m.name,m.value]),expected,name);
    for(const [m,v] of expected)assert.equal(E.valueOf(name,m),v);
  }
  // Regenerating from the clone reproduces the committed file byte for byte.
  assert.equal(gen.generate(UPSTREAM).text,fs.readFileSync(tablePath,'utf8'));
});
