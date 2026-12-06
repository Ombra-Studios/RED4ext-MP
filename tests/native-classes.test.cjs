const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),os=require('node:os');
const gen=require('../tools/gen-native-classes.cjs');
const tablePath=path.join(__dirname,'..','src','native-classes.js');
const load=text=>vm.runInNewContext(text+'\nRED4extMPNativeClasses',{});
const plain=v=>JSON.parse(JSON.stringify(v)); // values from the vm realm, compared structurally
const deq=(a,b,m)=>assert.deepStrictEqual(plain(a),plain(b),m);
// Upstream RED4ext.SDK clone used to produce src/native-classes.js (read-only): RED4EXT_SDK_PATH, else a sibling
// ../RED4ext.SDK checkout next to the repo. The reproduction test is skipped when neither exists.
const UPSTREAM=process.env.RED4EXT_SDK_PATH||path.join(__dirname,'..','..','RED4ext.SDK');
const GEN=['include','RED4ext','Scripting','Natives','Generated'];
// Header layout as written by RED4ext.SDK Dump/Reflection-inl.hpp (ClassFileDescriptor::EmitFile).
const cls=({ns,name,engine,alias,parent,align,body,size,usings=''})=>'#pragma once\n\n// clang-format off\n\n// This file is generated from the Game\'s Reflection data\n\n#include <cstdint>\n#include <RED4ext/Common.hpp>\n\nnamespace RED4ext\n{\nnamespace ent { struct SlotComponent; }\n'+
  (ns?'namespace '+ns+'\n{\n':'')+'struct '+(align?'__declspec(align(0x10)) ':'')+name+(parent?' : '+parent:'')+'\n{\n    static constexpr const char* NAME = "'+engine+'";\n    static constexpr const char* ALIAS = '+(alias?'"'+alias+'"':'NAME')+';\n\n'+body+'};\nRED4EXT_ASSERT_SIZE('+name+', 0x'+size+');\n'+
  (ns?'} // namespace '+ns+'\n':'')+usings+'} // namespace RED4ext\n\n// clang-format on\n';
function fixture(files){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nc-fixture-'));
  for(const [rel,text] of Object.entries(files)){const p=path.join(root,...GEN,...rel.split('/'));fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text);}
  return root;
}
const one=(text,file='t.hpp')=>{const r=gen.parseHeader(text,file);assert.equal(r.length,1);return r[0];};

test('class header: NAME, ALIAS, parent, alignment, gap fillers skipped, sanitized names kept',()=>{
  const t=one(cls({ns:'game',name:'Object',engine:'gameObject',alias:'GameObject',parent:'ent::GameEntity',size:'40',
    body:'    uint8_t unk00[0x8 - 0x0]; // 00\n    Handle<game::PersistentState> persistentState; // 08\n    float Min_offset; // 18 -- Min offset\n#pragma warning(suppress : 4324)\n    alignas(16) StaticArray<Vector4, 2> pts; // 20\n',
    usings:'using gameObject = game::Object;\nusing GameObject = game::Object;\n'}),'game/Object.hpp');
  assert.equal(t.name,'gameObject');assert.equal(t.alias,'GameObject');assert.equal(t.parent,'entGameEntity');assert.equal(t.kind,'class');
  assert.equal(t.size,0x40);assert.equal(t.align,null);assert.equal(t.override,false);
  deq(t.fields,[{name:'persistentState',type:'handle:gamePersistentState',offset:8},{name:'Min offset',type:'Float',offset:0x18},{name:'pts',type:'static:2,Vector4',offset:0x20}]);
  const a=one(cls({name:'Box',engine:'Box',align:true,size:'20',body:'    Vector4 Min; // 00\n    Vector4 Max; // 10\n'}));
  assert.equal(a.align,16);assert.equal(a.parent,null);assert.equal(a.alias,null);
});

test('type conversion inverts TypeToString (s_typeMap, containers, QualifiedType rule)',()=>{
  const c=t=>gen.convertType(t,'x.hpp',1,null);
  const cases={int8_t:'Int8',int16_t:'Int16',int32_t:'Int32',int64_t:'Int64',uint8_t:'Uint8',uint16_t:'Uint16',uint32_t:'Uint32',uint64_t:'Uint64',
    float:'Float',bool:'Bool',double:'Double',CString:'String',ItemID:'gameItemID',CName:'CName',
    'DynArray<Handle<game::ui::Widget>>':'array:handle:gameuiWidget','WeakHandle<ent::Entity>':'whandle:entEntity',
    'Ref<CMesh>':'rRef:CMesh','RaRef<CResource>':'raRef:CResource','CurveData<float>':'curveData:Float',
    'StaticArray<CName, 3>':'static:3,CName','NativeArray<uint8_t, 16>':'native:16,Uint8','DynArray<StaticArray<float, 2>>':'array:static:2,Float',
    'AI::behavior::Node':'AIbehaviorNode','std::array<uint8_t, 60>/* UNHANDLED: [5][6]Uint16 (RT_FixedArray) */':'[5][6]Uint16',
    'ChannelCurve:Float':'!ChannelCurve:Float'};
  for(const [k,v] of Object.entries(cases))assert.equal(c(k),v,k);
  const refs=[];gen.convertType('DynArray<game::Object>','x.hpp',3,refs);deq(refs,[{cpp:'game::Object',name:'gameObject',file:'x.hpp',line:3}]);
  for(const [t,re] of [['Map<CName, int32_t>',/unsupported template Map/],['DynArray<float, 2>',/expects one type/],['StaticArray<float>',/expects <type, length>/],
    ['StaticArray<float, 0>',/expects <type, length>/],['char',/unsupported fundamental type/],['std::string',/unsupported fundamental type/],['float*',/unsupported property type/],
    ['DynArray<float',/unsupported property type|unbalanced/],['Foo /* x */',/unsupported comment/],['',/bad property type/]])
    assert.throws(()=>c(t),re,t);
});

test('bitfields: unnamed b<N> placeholders become null, sanitized names and script alias kept',()=>{
  const text='#pragma once\n#include <cstdint>\nnamespace RED4ext\n{\nnamespace anim {\nstruct Mute\n{\n    uint8_t STANDARD : 1; // 0\n    uint8_t b1 : 1; // 1\n    uint8_t b2 : 1; // 2\n    uint8_t default_ : 1; // 3 default\n    uint8_t b5 : 1; // 4\n    uint8_t b5 : 1; // 5\n    uint8_t b6 : 1; // 6\n    uint8_t b7 : 1; // 7\n};\nRED4EXT_ASSERT_SIZE(Mute, 0x1);\n} // namespace anim\nusing MuteScript = anim::Mute;\n} // namespace RED4ext\n';
  const b=one(text,'anim/Mute.hpp');
  assert.equal(b.kind,'bitfield');assert.equal(b.name,'animMute');assert.equal(b.alias,'MuteScript');assert.equal(b.size,1);
  deq(b.bits,['STANDARD',null,null,'default','b5',null,null,null]);
  assert.throws(()=>gen.parseHeader(text.replace('// 2','// 9'),'m.hpp'),/m\.hpp:10: bit index out of order: 9/);
  assert.throws(()=>gen.parseHeader(text.replace('uint8_t b1','uint16_t b1'),'m.hpp'),/m\.hpp:9: mixed bitfield widths/);
  assert.throws(()=>gen.parseHeader(text.replace('0x1);','0x2);'),'m.hpp'),/size mismatch/);
});

test('hand-written override: commented declaration parsed, live size must agree',()=>{
  const inner='namespace RED4ext\n{\nnamespace AI\n{\nstruct CAgent : game::Component\n{\n    static constexpr const char* NAME = "AICAgent";\n    static constexpr const char* ALIAS = "AIComponent";\n\n    uint8_t unkA8[0x4F0 - 0xA8]; // A8\n};\nRED4EXT_ASSERT_SIZE(CAgent, 0x4F0);\n} // namespace AI\nusing AICAgent = AI::CAgent;\n} // namespace RED4ext\n';
  const text=(size)=>'#pragma once\n#include <RED4ext/Scripting/Natives/AICAgent.hpp>\n\nnamespace RED4ext\n{\nRED4EXT_ASSERT_SIZE(AI::CAgent, 0x'+size+');\nusing AICAgent = AI::CAgent;\n} // namespace RED4ext\n\n/*\n#include <cstdint>\n'+inner+'*/\n\n// clang-format on\n';
  const t=one(text('4F0'),'AI/CAgent.hpp');
  assert.equal(t.name,'AICAgent');assert.equal(t.alias,'AIComponent');assert.equal(t.parent,'gameComponent');assert.equal(t.override,true);deq(t.fields,[]);assert.equal(t.size,0x4F0);
  assert.throws(()=>gen.parseHeader(text('4F8'),'AI/CAgent.hpp'),/AI\/CAgent\.hpp:10: size of hand-written CAgent does not match/);
  assert.throws(()=>gen.parseHeader(text('4F0')+'/*\n*/\n','d.hpp'),/more than one block comment/);
  assert.throws(()=>gen.parseHeader(text('4F0').replace('*/\n',''),'u.hpp'),/unterminated block comment/);
  assert.throws(()=>gen.parseHeader('namespace RED4ext\n{\n/* inline */\n}\n','i.hpp'),/i\.hpp:3: unsupported block comment layout/);
});

test('malformed headers fail closed with file:line',()=>{
  const base={ns:'game',name:'Foo',engine:'gameFoo',size:'10',body:'    float a; // 00\n'};
  const bad=[
    [{...base,body:'    float a; // 00\n    int b = 3;\n'},/f\.hpp:\d+: unsupported line in struct Foo/],
    [{...base,engine:'gameBar'},/naming rule mismatch: NAME gameBar for game::Foo/],
    [{...base,body:'    float a; // 00\n    float a; // 04\n'},/duplicate property a/],
    [{...base,body:'    float a; // 08\n    float b; // 04\n'},/property offsets out of order/],
    [{...base,body:'    float a; // 10\n'},/property offset beyond size/],
    [{...base,body:'    uint8_t unk04[0x8 - 0x2]; // 4\n'},/malformed gap filler unk04/],
    [{...base,body:'    uint16_t unk04[0x8 - 0x4]; // 4\n'},/malformed gap filler/],
    [{...base,body:'    float a|b; // 00\n'},/unsupported line/],
    [{...base,body:'    float x; // 00 -- a,b\n'},/unsupported property name "a,b"/],
    [{...base,body:'    Map<CName, float> m; // 00\n'},/unsupported template Map/],
  ];
  for(const [spec,re] of bad)assert.throws(()=>gen.parseHeader(cls(spec),'f.hpp'),re,JSON.stringify(spec.body||spec.engine));
  const ok=cls(base);
  assert.throws(()=>gen.parseHeader(ok.replace('RED4EXT_ASSERT_SIZE(Foo, 0x10);\n',''),'f.hpp'),/missing or repeated RED4EXT_ASSERT_SIZE for Foo/);
  assert.throws(()=>gen.parseHeader(ok.replace('RED4EXT_ASSERT_SIZE(Foo, 0x10);','RED4EXT_ASSERT_SIZE(Foo, 0x10);\nRED4EXT_ASSERT_SIZE(Foo, 0x10);'),'f.hpp'),/missing or repeated/);
  assert.throws(()=>gen.parseHeader(ok.replace(/ {4}static constexpr const char\* NAME = "gameFoo";\n {4}static constexpr const char\* ALIAS = NAME;\n/,''),'f.hpp'),/property before NAME constant/);
  assert.throws(()=>gen.parseHeader(ok.replace('    static constexpr const char* ALIAS = NAME;\n',''),'f.hpp'),/has no ALIAS constant/);
  assert.throws(()=>gen.parseHeader(ok.replace('struct Foo\n{','struct Foo\n    {'),'f.hpp'),/expected '\{' after struct Foo/);
  assert.throws(()=>gen.parseHeader(ok.replace('struct Foo','struct __declspec(align(0x8)) Foo'),'f.hpp'),/unsupported alignment 0x8/);
  assert.throws(()=>gen.parseHeader(ok.replace('    float a; // 00\n','    float a; // 00\n    uint8_t b : 1; // 0\n'),'f.hpp'),/bit line inside a class/);
  assert.throws(()=>gen.parseHeader(ok.replace('} // namespace RED4ext','} // namespace RED4ext\n}'),'f.hpp'),/unbalanced '\}'/);
  assert.throws(()=>gen.parseHeader(ok.replace('} // namespace RED4ext',''),'f.hpp'),/unbalanced '\{'/);
  assert.throws(()=>gen.parseHeader(ok.replace('};\nRED4EXT','\nRED4EXT'),'f.hpp'),/unsupported line in struct Foo|unterminated struct/);
  assert.throws(()=>gen.parseHeader('namespace Other\n{\n}\n','o.hpp'),/o\.hpp:1: namespace Other outside namespace RED4ext/);
  assert.throws(()=>gen.parseHeader('struct Top\n{\n};\n','top.hpp'),/top\.hpp:1: struct Top outside namespace RED4ext/);
  assert.throws(()=>gen.parseHeader('namespace RED4ext\n{\nenum class E : int8_t\n}\n','e.hpp'),/e\.hpp:3: enum in a class header/);
  assert.throws(()=>gen.parseHeader('namespace RED4ext\n{\nint x;\n}\n','x.hpp'),/x\.hpp:3: unsupported line/);
  assert.throws(()=>gen.parseHeader(ok.replace('"gameFoo"','"game Foo"'),'f.hpp'),/invalid NAME/);
  assert.throws(()=>gen.parseHeader(null,'n.hpp'),/header is not text/);
});

test('generate: fixture SDK, enum headers skipped, duplicates and mixed headers rejected',()=>{
  const files={
    'game/Object.hpp':cls({ns:'game',name:'Object',engine:'gameObject',alias:'GameObject',parent:'ent::Entity',size:'20',body:'    CName audio; // 10\n    DynArray<Handle<game::Object>> kids; // 18\n'}),
    'ent/Entity.hpp':cls({ns:'ent',name:'Entity',engine:'entEntity',alias:'Entity',parent:'IScriptable',size:'10',body:'    uint8_t unk00[0x8 - 0x0]; // 00\n    ent::EntityID id; // 08\n'}),
    'game/Puppet.hpp':cls({ns:'game',name:'Puppet',engine:'gamePuppet',parent:'game::Object',size:'28',body:'    float hp; // 20\n    float audio; // 24\n'}),
    'Vector4.hpp':cls({name:'Vector4',engine:'Vector4',align:true,size:'10',body:'    float X; // 00\n    float Y; // 04\n    float Z; // 08\n    float W; // 0C\n'}),
    'game/Kind.hpp':'namespace RED4ext\n{\nnamespace game {\nenum class Kind : int8_t\n{\n    A = 0,\n};\n} // namespace game\nusing gameKind = game::Kind;\n}\n',
  };
  const root=fixture(files);
  const {text,stats}=gen.generate(root);
  assert.equal(stats.types,4);assert.equal(stats.enumHeaders,1);assert.equal(stats.headers,5);assert.equal(stats.bitfields,0);assert.equal(stats.fields,9);
  deq(stats.external,['CName','IScriptable','entEntityID']);
  const C=load(text);
  assert.equal(C.count,4);deq([...C.names()],['Vector4','entEntity','gameObject','gamePuppet']);assert.ok(Object.isFrozen(C.names()));
  assert.equal(C.source.generator,'tools/gen-native-classes.cjs');assert.equal(C.source.license,'MIT');assert.equal(C.source.commit,null);
  const o=C.get('gameObject');
  assert.ok(Object.isFrozen(o)&&Object.isFrozen(o.fields)&&Object.isFrozen(o.fields[0]));
  deq(JSON.parse(JSON.stringify(o)),{name:'gameObject',kind:'class',alias:'GameObject',parent:'entEntity',size:32,alignment:null,override:false,IsEngine:true,
    fields:[{name:'audio',type:'CName',offset:16},{name:'kids',type:'array:handle:gameObject',offset:24}]});
  assert.equal(C.get('GameObject'),o,'script alias lookup');assert.equal(C.get('Entity').name,'entEntity');
  assert.equal(C.get('Vector4').alignment,16);
  assert.equal(C.get('missing'),null);assert.equal(C.has('gamePuppet'),true);assert.equal(C.has('x'.repeat(300)),false);
  assert.throws(()=>C.get(1),/must be a string/);assert.throws(()=>C.has(null),/must be a string/);
  deq(C.chain('gamePuppet').map(c=>c.name),['gamePuppet','gameObject','entEntity']);
  assert.equal(C.isA('gamePuppet','entEntity'),true);assert.equal(C.isA('gamePuppet','IScriptable'),true);assert.equal(C.isA('gamePuppet','GameObject'),true);
  assert.equal(C.isA('entEntity','gamePuppet'),false);assert.equal(C.isA('nope','entEntity'),false);assert.throws(()=>C.isA('gamePuppet',3),/must be a string/);
  // Beyond the first parent outside the catalog: hand-written bases (IScriptable : ISerializable).
  assert.equal(C.isA('gamePuppet','ISerializable'),true);assert.equal(C.isA('gamePuppet','CBaseEngine'),false);assert.equal(C.isA('Vector4','ISerializable'),false);
  // Shared tables are frozen: one plugin cannot retype rows for the others.
  const types=C.types();assert.ok(Object.isFrozen(types));const before=[...types];
  assert.throws(()=>{'use strict';types[0]='Int32';},TypeError);assert.throws(()=>{'use strict';types.length=0;},TypeError);
  deq([...C.types()],before);assert.equal(C.get('gamePuppet').fields[0].type,'Float');
  assert.throws(()=>gen.generate(fixture({'a/A.hpp':cls({ns:'a',name:'A',engine:'aA',parent:'Unknown::Base',size:'4',body:'    float x; // 00\n'})})),/parent UnknownBase is neither generated nor a known hand-written base/);
  assert.throws(()=>gen.generate(fixture({'IScriptable.hpp':cls({name:'IScriptable',engine:'IScriptable',size:'4',body:'    float x; // 00\n'})})),/hand-written base IScriptable is also a generated type/);
  deq([...C.derived('gameObject')],['gamePuppet']);deq([...C.derived('gamePuppet')],[]);assert.equal(C.derived('nope'),null);
  deq(C.fields('gamePuppet').map(f=>f.name),['id','audio','kids','hp','audio']);
  deq(C.fields('gamePuppet',false).map(f=>f.name),['hp','audio']);assert.equal(C.fields('nope'),null);
  // TypeOf: read-only IType-shaped view
  const T=C.TypeOf('gamePuppet');
  assert.equal(T,C.TypeOf('gamePuppet'));assert.ok(Object.isFrozen(T));
  assert.equal(T.GetName(),'gamePuppet');assert.equal(T.GetType(),2);assert.equal(T.GetTypeName(),'RT_Class');assert.equal(T.IsEngine,true);
  assert.equal(T.GetSize(),0x28);assert.equal(T.GetAlignment(),null);assert.equal(T.GetComputedName(),'script_ref:gamePuppet');
  assert.equal(T.GetParent().GetName(),'gameObject');assert.equal(T.GetParent().GetParent().GetParent(),null,'parent outside the catalog');
  assert.equal(T.IsA('entEntity'),true);assert.equal(T.IsA(C.TypeOf('gameObject')),true);assert.equal(T.IsA(5),false);
  assert.equal(T.GetProperties().length,5);assert.equal(T.GetProperty('audio').typeName,'Float','own property shadows the inherited one');
  assert.equal(T.GetProperty('kids').valueOffset,24);assert.equal(T.GetProperty('nope'),null);assert.equal(T.GetProperty(7),null);
  for(const f of ['Construct','Destruct','FromString','Unserialize','CreateInstance','ConstructCls','DestructCls'])assert.throws(()=>T[f](),/unavailable: engine class metadata only/,f);
  for(const f of ['GetValue','SetValue','GetValuePtr'])assert.throws(()=>T.GetProperty('hp')[f]({}),/unavailable/,f);
  assert.equal(C.TypeOf('nope'),null);
  // Corrupted rows fail closed instead of decoding garbage.
  const broken=load(text.replace(/"0Vector4\|[^"]*"/,'"0Vector4|||10"'));
  assert.throws(()=>broken.get('Vector4'),/Corrupt native class row/);
  // Duplicates and mixed headers
  assert.throws(()=>gen.generate(fixture({...files,'other/Object.hpp':files['game/Object.hpp']})),/duplicate engine type gameObject/);
  assert.throws(()=>gen.generate(fixture({...files,'game/Mix.hpp':files['game/Kind.hpp']+'\nstruct X\n{\n};\n'})),/header mixes an enum with a struct/);
  assert.throws(()=>gen.generate(fixture({'two.hpp':cls({name:'A',engine:'A',size:'4',body:'    float a; // 00\n'})+cls({name:'B',engine:'B',size:'4',body:'    float a; // 00\n'})})),/expected exactly one type, found 2/);
  assert.throws(()=>gen.generate(path.join(os.tmpdir(),'nc-missing-'+process.pid)),/Generated headers not found/);
});

test('encoding: front-coded names, suffix aliases, parent indexes round-trip',()=>{
  const types=['gameuiA','gameuiAB','gameuiB','zz'].map((n,i)=>({name:n,kind:'class',alias:i===0?'A':i===1?'Other':null,parent:i===2?'gameuiA':i===3?'IScriptable':null,size:4+i,align:null,override:false,fields:[{name:'f',type:'Float',offset:0}]}));
  const {table,rows}=gen.encode(types);
  deq(table,['Float']);
  assert.equal(rows[0],'0gameuiA|=6||4||f:0:0');assert.equal(rows[1],'7B|Other||5||f:0:0');assert.equal(rows[2],'6B||~0|6||f:0:0');assert.equal(rows[3],'0zz||IScriptable|7||f:0:0');
  assert.throws(()=>gen.encode([types[1],types[0]]),/sorted order/);
});

test('committed table: loads, matches upstream counts and spot checks',()=>{
  const text=fs.readFileSync(tablePath,'utf8');
  const C=load(text);
  assert.equal(C.count,9091);assert.equal(C.names().length,9091);assert.equal(new Set(C.names()).size,9091);
  assert.equal(C.source.sdk,'RED4ext.SDK');assert.equal(C.source.license,'MIT');assert.equal(C.source.headers,9091);
  const enums=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','src','native-enums.js'),'utf8')+'\nRED4extMPNativeEnums',{});
  assert.equal(C.source.commit,enums.source.commit,'same SDK commit as native-enums.js');
  assert.ok(Buffer.byteLength(text)<1.5*1024*1024,'catalog stays under the 1.5 MiB budget');
  // game/Object.hpp
  const o=C.get('gameObject');
  assert.equal(o.alias,'GameObject');assert.equal(o.parent,'entGameEntity');assert.equal(o.size,0x240);
  deq(plain(o.fields.map(f=>[f.name,f.type,f.offset])),[['persistentState','handle:gamePersistentState',0x168],['displayName','LocalizationString',0x178],
    ['displayDescription','LocalizationString',0x1A0],['audioResourceName','CName',0x1C8],['playerSocket','gamePlayerSocket',0x1D0],
    ['visibilityCheckDistance','Float',0x1F8],['uiSlotComponent','handle:entSlotComponent',0x218],['tags','redTagList',0x230]]);
  // Vector4.hpp: hand-written override, commented declaration, align(0x10)
  const v=C.get('Vector4');assert.equal(v.override,true);assert.equal(v.alignment,16);assert.equal(v.size,16);deq(v.fields.map(f=>f.name),['X','Y','Z','W']);
  // AI/CAgent.hpp: NAME AICAgent, ALIAS AIComponent
  assert.equal(C.get('AIComponent').name,'AICAgent');
  // anim/MuteAnimEvents.hpp: bitfield
  const b=C.get('animMuteAnimEvents');assert.equal(b.kind,'bitfield');assert.equal(b.size,4);assert.equal(b.bits.length,32);
  deq(b.bits.slice(0,3),['STANDARD','FACE_ANIMS',null]);assert.equal(C.TypeOf('animMuteAnimEvents').GetBitByName('FACE_ANIMS'),1);
  assert.equal(C.TypeOf('animMuteAnimEvents').GetType(),13);assert.equal(C.TypeOf('animMuteAnimEvents').GetBitName(2),null);assert.equal(C.TypeOf('animMuteAnimEvents').GetBitName(99),null);
  assert.equal(C.isA('gamePuppet','gameObject'),true);
  // Every row decodes; parents outside the catalog are the hand-written base types only.
  const outside=new Set();let bitfields=0,lossy=0;
  for(const n of C.names()){const c=C.get(n);assert.equal(c.name,n);if(c.kind==='bitfield')bitfields++;
    if(c.parent&&!C.has(c.parent))outside.add(c.parent);
    for(const f of c.fields||[]){if(f.type===null){lossy++;assert.equal(typeof f.headerType,'string');}else assert.equal(typeof f.type,'string');assert.ok(Number.isInteger(f.offset)&&f.offset<c.size);}}
  deq([...outside].sort(),['BaseGameEngine','CGameEngine','IScriptable','ISerializable']);
  for(const p of outside)assert.ok(Object.prototype.hasOwnProperty.call(gen.EXTERNAL_BASES,p),p);
  assert.ok(Object.isFrozen(C.types())&&C.types().length===2966);
  // Engine spellings that src/rtti-registry.js does not parse yet (documented in docs/CATALOGS.md).
  deq(C.types().filter(t=>/^\[|curveData:/.test(t)).sort(),['[3]inkTextureSlot','[5][6]Uint16','curveData:Float','curveData:HDRColor','curveData:Vector2','curveData:Vector3','curveData:Vector4',
    'native:16,curveData:HDRColor','native:6,curveData:HDRColor','native:8,curveData:Float']);
  assert.equal(C.isA('gameObject','ISerializable'),true);assert.equal(C.isA('gameObject','IScriptable'),true);
  const engines=C.names().filter(n=>C.get(n).parent==='CGameEngine');assert.ok(engines.length>0);
  for(const n of engines){assert.equal(C.isA(n,'CBaseEngine'),true,n);assert.equal(C.isA(n,'ISerializable'),false,n);}
  assert.equal(bitfields,25);assert.equal(lossy,2);
  const lossyField=C.get('CEvaluatorColorMultiCurve').fields.find(f=>f.name==='curves');
  deq({...lossyField},{name:'curves',type:null,headerType:'ChannelCurve:Float',offset:0x30});
});

test('committed table is reproducible from the upstream headers',{skip:!fs.existsSync(path.join(UPSTREAM,...GEN))&&'upstream RED4ext.SDK clone not available'},()=>{
  const {text,stats}=gen.generate(UPSTREAM);
  assert.equal(stats.types+stats.enumHeaders,stats.headers);
  assert.equal(text,fs.readFileSync(tablePath,'utf8'));
});

test('bundles next to the runtime sources without name clashes',()=>{
  const {runtimeSources}=require('../tools/build.cjs');
  const src=n=>fs.readFileSync(path.join(__dirname,'..','src',n),'utf8');
  for(const side of ['client','server']){
    const code='(function(){\n"use strict";\n'+[...runtimeSources(side).filter(n=>n!=='native-classes.js'&&n!=='engine-layouts.js'),'native-classes.js','engine-layouts.js'].map(src).join('\n')+'\nreturn [RED4extMPNativeClasses.count, typeof createEngineLayouts];\n})()';
    deq(plain(vm.runInNewContext(code,{console,setTimeout,clearTimeout})),[9091,'function'],side);
  }
});

test('CLI: usage errors and atomic write',()=>{
  assert.throws(()=>gen.main([]),/usage/);assert.throws(()=>gen.main(['a','b']),/unexpected argument b/);assert.throws(()=>gen.main(['a','--out']),/--out needs a path/);
  const root=fixture({'Box.hpp':cls({name:'Box',engine:'Box',size:'20',body:'    Vector4 Min; // 00\n    Vector4 Max; // 10\n'})});
  const out=path.join(root,'out.js');
  const log=console.log;let line='';console.log=s=>{line=s;};
  try{assert.equal(gen.main([root,'--out',out]),0);}finally{console.log=log;}
  assert.match(line,/^types=1 classes=1 bitfields=0 fields=2 /);
  assert.equal(load(fs.readFileSync(out,'utf8')).get('Box').fields[1].type,'Vector4');
});
