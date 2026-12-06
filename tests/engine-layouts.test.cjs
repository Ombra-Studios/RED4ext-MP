const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
// Same loading model as tests/port.test.cjs: plain declarations evaluated in a fresh context.
const ctx=vm.createContext({console,setTimeout,clearTimeout,Promise});
vm.runInContext(src('hashing.js')+'\n'+src('engine-layouts.js')+'\nthis.H=RED4extMPHashing;this.create=createEngineLayouts;',ctx);
const H=ctx.H,create=ctx.create;
const plain=v=>JSON.parse(JSON.stringify(v)); // values from the vm realm, compared structurally
const deq=(a,b,m)=>assert.deepStrictEqual(plain(a),plain(b),m);
const L=create({hashing:H});
const entry=()=>({cleanups:[]});
const active=()=>{};

test('gamedataLocKeyWrapper: default 0, primary keys, FNV1a64 secondary keys',()=>{
  deq(L.LocKey.Create(),{primaryKey:'0'});
  // NativeTypes-inl.hpp: ctor(const char*) = FNV1a64(key). FNV-1a 64 offset basis and the published vector for "a".
  deq(L.LocKey.Create(''),{primaryKey:'14695981039346656037'});
  deq(L.LocKey.Create('a'),{primaryKey:'12638187200555641996'});
  assert.equal(L.LocKey.FromSecondaryKey('Gameplay-Items-Name').primaryKey,H.FNV1a64('Gameplay-Items-Name'));
  deq(L.LocKey.Create(5),{primaryKey:'5'});deq(L.LocKey.Create(18446744073709551615n),{primaryKey:'18446744073709551615'});
  deq(L.LocKey.FromPrimaryKey('123'),{primaryKey:'123'});
  assert.equal(L.LocKey.Create('123').primaryKey,H.FNV1a64('123'),'a string is a secondary key, never parsed as a number');
  assert.ok(Object.isFrozen(L.LocKey.Create(1)));assert.equal(L.gamedataLocKeyWrapper,L.LocKey);
  assert.equal(L.LocKey.Equals({primaryKey:'7'},L.LocKey.Create(7)),true);assert.equal(L.LocKey.Equals({primaryKey:7},{primaryKey:'8'}),false);
  for(const bad of [-1,1.5,NaN,2**53,'18446744073709551616','01','-1',{},null,true])assert.throws(()=>L.LocKey.FromPrimaryKey(bad),/Invalid LocKey primary key/,String(bad));
  assert.throws(()=>L.LocKey.Create(-1),/Invalid/);assert.throws(()=>L.LocKey.Create({}),/Invalid/);
  assert.throws(()=>L.LocKey.FromSecondaryKey(5),/Invalid LocKey secondary key/);
  assert.throws(()=>L.LocKey.Equals(null,{primaryKey:'0'}),/Expected gamedataLocKeyWrapper/);
  // Without hashing: primary keys work, secondary keys fail closed and the capability says so.
  const bare=create();
  deq(bare.LocKey.Create(3),{primaryKey:'3'});assert.throws(()=>bare.LocKey.Create('x'),/Hashing unavailable: FNV1a64/);
  assert.equal(bare.capabilities.secondaryLocKeys,false);assert.equal(L.capabilities.secondaryLocKeys,true);assert.equal(L.capabilities.bigint,true);
});

test('opaque layouts: LocalizationString, MessageResourcePath, RuntimeEntityRef',()=>{
  deq(L.LocalizationString.Fields,['unk00','unk08']);
  deq(L.LocalizationString.Create(),{unk00:'0',unk08:''});deq(L.LocalizationString.Create(-5,'LocKey#1'),{unk00:'-5',unk08:'LocKey#1'});
  assert.equal(L.LocalizationString.Equals({unk00:0,unk08:'a'},{unk00:'0',unk08:'a'}),true);
  assert.equal(L.LocalizationString.Equals({unk00:0,unk08:'a'},{unk00:'0',unk08:'b'}),false);
  assert.throws(()=>L.LocalizationString.Create(0,5),/Invalid LocalizationString\.unk08/);
  for(const T of [L.MessageResourcePath,L.RuntimeEntityRef]){
    deq(T.Create(),{unk00:'0'});deq(T.Create('-9223372036854775808'),{unk00:'-9223372036854775808'});deq(T.Create(9223372036854775807n),{unk00:'9223372036854775807'});
    assert.throws(()=>T.Create('9223372036854775808'),/Invalid/);assert.throws(()=>T.Create(1.5),/Invalid/);assert.throws(()=>T.Create('-0'),/Invalid/);
    assert.equal(T.Equals({unk00:1},{unk00:'1'}),true);assert.throws(()=>T.Equals({unk00:1},null),/Expected/);
    assert.ok(Object.isFrozen(T.Create()));
  }
});

test('CurveData: Resize layout follows CurveData::Resize (header 0x10, values at AlignUp(0x10 + n*4, alignof(T)))',()=>{
  const expect={Float:[3,28,40],Vector2:[3,28,52],Vector3:[2,24,48],Vector4:[3,28,76],HDRColor:[3,32,80]};
  deq(L.CurveData.ValueTypes,['Float','Vector2','Vector3','Vector4','HDRColor']);
  for(const [t,[n,vo,bytes]] of Object.entries(expect)){
    const c=L.CurveData.Create(t);
    assert.equal(c.GetSize(),0);assert.equal(c.GetCurve(),null);assert.equal(c.valueType,t);
    assert.equal(c.Resize(n),true);
    const h=c.GetCurve();
    assert.equal(h.size,n);assert.equal(h.pointsOffset,0x10);assert.equal(h.valuesOffset,vo,t);assert.equal(h.buffer.byteLength,bytes,t);
    assert.equal(h.alignment,t==='HDRColor'?16:4);
  }
  assert.equal(L.CurveBuffer.HeaderSize,0x10);
});

test('CurveData: points, values, out-of-range rules, grow and shrink',()=>{
  const c=L.CurveData.Create('Vector3',{name:'speed',interpolationType:1,linkType:2});
  assert.equal(c.name,'speed');assert.equal(c.interpolationType,1);assert.equal(c.linkType,2);
  // Empty curve: GetPoint gives {+Infinity, T()} and SetPoint is ignored (reported as false).
  deq(c.GetPoint(0),{point:null,value:{X:0,Y:0,Z:0}});assert.equal(c.GetPoint(0).point,Infinity);
  assert.equal(c.SetPoint(0,1,{X:1,Y:2,Z:3}),false);
  assert.equal(c.Resize(0),false);assert.equal(c.Resize(-3),false);assert.equal(c.GetSize(),0);
  assert.throws(()=>c.Resize(1.5),/Invalid curve size/);assert.throws(()=>c.Resize(0x100001),/Invalid curve size \(at most 1048576 points\)/);
  assert.equal(L.CurveData.MaxPoints,0x100000);assert.equal(c.GetSize(),0,'a rejected Resize allocates nothing');
  // The cap bounds one allocation: 0x10 + 2^20 * (4 + 16) bytes for HDRColor.
  const big=L.CurveData.Create('HDRColor');assert.equal(big.Resize(L.CurveData.MaxPoints),true);assert.equal(big.GetCurve().buffer.byteLength,0x10+0x100000*20);
  c.Resize(2);
  assert.equal(c.SetPoint(0,0.1,{X:1,Y:2,Z:3}),true);assert.equal(c.SetPoint(1,{point:0.9,value:{X:4,Y:5,Z:6}}),true);
  assert.equal(c.GetPoint(0).point,Math.fround(0.1),'points are stored as float');
  deq(c.GetPoint(1),{point:Math.fround(0.9),value:{X:4,Y:5,Z:6}});
  assert.equal(c.SetPoint(2,1,{X:0,Y:0,Z:0}),false);assert.equal(c.SetPoint(-1,1,{X:0,Y:0,Z:0}),false);
  assert.throws(()=>c.SetPoint(0,NaN,{X:0,Y:0,Z:0}),/Invalid CurvePoint\.point/);
  assert.throws(()=>c.SetPoint(0,1,{X:0,Y:0}),/Invalid CurvePoint\.value\.Z/);assert.throws(()=>c.SetPoint(0,1,3),/Invalid CurvePoint\.value/);
  assert.throws(()=>c.SetPoint(0,1e39,{X:0,Y:0,Z:0}),/Invalid/);
  // Grow: old points kept, new points float(), new values T().
  c.Resize(4);
  assert.equal(c.GetSize(),4);deq(c.GetPoint(1),{point:Math.fround(0.9),value:{X:4,Y:5,Z:6}});deq(c.GetPoint(3),{point:0,value:{X:0,Y:0,Z:0}});
  assert.equal(c.GetCurve().valuesOffset,0x10+16);
  // Shrink keeps the first n.
  c.Resize(1);deq(c.GetPoint(0),{point:Math.fround(0.1),value:{X:1,Y:2,Z:3}});assert.equal(c.GetSize(),1);
  // GetPoints is a live float view like float* GetPoints(); GetValues returns copies.
  const view=c.GetCurve();view.GetPoints()[0]=0.25;assert.equal(c.GetPoint(0).point,0.25);
  deq(view.GetValues(),[{X:1,Y:2,Z:3}]);assert.ok(Object.isFrozen(view.GetValues()[0]));
  // Field writes are validated.
  assert.throws(()=>{c.interpolationType=300;},/Invalid CurveData\.interpolationType/);assert.throws(()=>{c.name=5;},/Invalid CurveData\.name/);
  assert.throws(()=>{c.valueType='Float';},/read-only/);c.extra=1;assert.equal(c.extra,undefined,'sealed');
  c.linkType=0;assert.equal(c.linkType,0);
  assert.throws(()=>L.CurveData.Create('Matrix'),/Unsupported curve value type: Matrix/);assert.throws(()=>L.CurveData.Create('Float',3),/Invalid CurveData options/);
  assert.throws(()=>L.CurveData.Create('Float',{linkType:1.5}),/Invalid CurveData\.linkType/);
  deq(L.CurvePoint.Create('Float'),{point:0,value:0});deq(L.CurvePoint.Create('Vector2',2,{X:1,Y:1}),{point:2,value:{X:1,Y:1}});
  assert.throws(()=>L.CurvePoint.Create('Vector2',0,{X:1}),/Invalid CurvePoint\.value\.Y/);
});

test('CurveBuffer.Read / CurveData.FromBuffer validate the header before use',()=>{
  const c=L.CurveData.Create('Float');c.Resize(2);c.SetPoint(0,1,10);c.SetPoint(1,2,20);
  const ab=c.GetCurve().buffer;
  const copy=L.CurveData.FromBuffer('Float',ab,{name:'copy'});
  deq(copy.GetPoint(1),{point:2,value:20});assert.equal(copy.name,'copy');
  new DataView(ab).setFloat32(0x10,99,true);assert.equal(copy.GetPoint(0).point,1,'FromBuffer copies');
  const wrapped=L.CurveBuffer.Read(ab,'Float');assert.equal(wrapped.buffer,ab,'Read wraps without copying');assert.equal(wrapped.GetPoints()[0],99);
  const header=(size,align,po,vo,bytes=64)=>{const b=new ArrayBuffer(bytes),d=new DataView(b);d.setUint32(0,size,true);d.setUint32(4,align,true);d.setUint32(8,po,true);d.setUint32(12,vo,true);return b;};
  assert.equal(L.CurveBuffer.Read(header(2,4,16,24,32),'Float').size,2);
  for(const [b,why] of [[header(0,4,16,16),'size 0'],[header(2,8,16,24),'alignment'],[header(2,4,8,24),'points inside header'],[header(2,4,16,20),'values overlap points'],
    [header(2,4,16,60),'values past the end'],[header(1000,4,16,24),'points past the end'],[header(2,16,16,32,64),'Float alignment is 4'],[new ArrayBuffer(8),'short'],[new Uint8Array(32),'not an ArrayBuffer'],[null,'null']])
    assert.throws(()=>L.CurveBuffer.Read(b,'Float'),/Invalid CurveBuffer/,why);
  assert.equal(L.CurveBuffer.Read(header(1,16,16,32,48),'HDRColor').alignment,16);
  assert.throws(()=>L.CurveData.FromBuffer('HDRColor',header(1,16,16,24,48)),/Invalid CurveBuffer/,'HDRColor values must be 16-aligned');
  // A buffer corrupted after creation is rejected on the next access instead of being read out of bounds.
  const d=L.CurveData.Create('Float');d.Resize(1);new DataView(d.GetCurve().buffer).setUint32(12,4096,true);
  assert.throws(()=>d.GetPoint(0),/Invalid CurveBuffer/);assert.throws(()=>d.Resize(2),/Invalid CurveBuffer/);
});

test('ScriptRef, BlobSpan and BlobView shapes',()=>{
  const target={};
  const r=L.ScriptRef.Create('Int32',target);
  assert.equal(r.innerType,'Int32');assert.equal(r.ref,target);assert.equal(r.hash,'0');assert.ok(Object.isFrozen(r));
  assert.equal(L.ScriptRef.Equals(r,L.ScriptRef.Create('Int32',target,0)),true);assert.equal(L.ScriptRef.Equals(r,L.ScriptRef.Create('Int32',{})),false);
  assert.throws(()=>L.ScriptRef.Create(5),/Invalid ScriptRef\.innerType/);assert.throws(()=>L.ScriptRef.Create('Int32',null,-1),/Invalid ScriptRef\.hash/);
  assert.throws(()=>L.ScriptRef.Equals(r,null),/Expected ScriptRef/);
  for(const B of [L.BlobSpan,L.BlobView]){
    deq(B.Fields,['data','size']);
    const empty=B.Create();assert.equal(empty.data,null);assert.equal(empty.size,0);assert.equal(B.Bytes(empty).length,0);
    const bytes=new Uint8Array([1,2,3,4,5]),sub=bytes.subarray(1,4);
    const b=B.Create(sub);assert.equal(b.size,3);sub[0]=9;assert.equal(B.Bytes(b)[0],9,'non-owning view');
    const part=B.Create(bytes.buffer,2);deq([...B.Bytes(part)],[1,9],'same memory as the view above');
    assert.throws(()=>B.Create(bytes,6),/size/);assert.throws(()=>B.Create(null,1),/size/);assert.throws(()=>B.Create('abc'),/data/);assert.throws(()=>B.Create(bytes,-1),/size/);
    assert.throws(()=>B.Bytes({data:bytes,size:9}),/size/);assert.throws(()=>B.Bytes(null),/Expected/);
    assert.ok(Object.isFrozen(b));
  }
});

test('FlatValues: GetDefaultFlatValue static table (13 types + array:), CreateFlatValue blocked',()=>{
  const F=L.FlatValues;
  const scalars=['TweakDBID','Quaternion','EulerAngles','Vector3','Vector2','Color','gamedataLocKeyWrapper','raRef:CResource','CName','Bool','String','Float','Int32'];
  deq(F.Types,scalars.flatMap(t=>[t,'array:'+t]));
  const expect={TweakDBID:'0',Quaternion:{i:0,j:0,k:0,r:1},EulerAngles:{Roll:0,Pitch:0,Yaw:0},Vector3:{X:0,Y:0,Z:0},Vector2:{X:0,Y:0},
    Color:{Red:0,Green:0,Blue:0,Alpha:0},gamedataLocKeyWrapper:{primaryKey:'0'},'raRef:CResource':{path:'0'},CName:'0',Bool:false,String:'',Float:0,Int32:0};
  for(const t of scalars){
    deq(F.GetDefaultFlatValue(t),{type:t,value:expect[t]},t);
    deq(F.GetDefaultFlatValue('array:'+t),{type:'array:'+t,value:[]});
  }
  // A fresh copy every time: mutating a result does not change the table.
  const q=F.GetDefaultFlatValue('Quaternion');q.value.r=5;q.type='x';assert.equal(F.GetDefaultFlatValue('Quaternion').value.r,1);
  const a=F.GetDefaultFlatValue('array:Int32');a.value.push(1);deq(F.GetDefaultFlatValue('array:Int32').value,[]);
  for(const t of ['Int64','array:','array:array:Int32','Vector4','quaternion','raRef:CMesh','toString','__proto__'])assert.equal(F.GetDefaultFlatValue(t),null,t);
  assert.throws(()=>F.GetDefaultFlatValue(5),/must be a string/);
  assert.throws(()=>F.CreateFlatValue({type:'Int32',value:1}),/TweakDB\.CreateFlatValue unavailable: needs the live TweakDB flat buffer/);
});

test('forPlugin: entry checks, requireActive on every call, pure parts on the server',()=>{
  assert.throws(()=>L.forPlugin(null,active),/Invalid plugin entry/);assert.throws(()=>L.forPlugin({},active),/Invalid plugin entry/);assert.throws(()=>L.forPlugin(entry(),null),/Invalid plugin entry/);
  const server=create({hashing:H,side:'server'});
  let alive=true;const api=server.forPlugin(entry(),()=>{if(!alive)throw Error('Plugin is not active');});
  assert.equal(api.LocKey.Create('a').primaryKey,'12638187200555641996');assert.equal(api.FlatValues.GetDefaultFlatValue('Bool').value,false);
  deq(api.FlatValues.Types,L.FlatValues.Types);assert.ok(Object.isFrozen(api.LocKey));
  assert.throws(()=>api.Localization.GetLocalizedText('LocKey#1'),/client-only/);
  alive=false;
  assert.throws(()=>api.LocKey.Create(),/Plugin is not active/);assert.throws(()=>api.CurveData.Create('Float'),/Plugin is not active/);assert.throws(()=>api.Localization.GetLocalizedTextByKey('x'),/Plugin is not active/);
  assert.equal(server.capabilities.localizedText,false);
});

test('Localization: vanilla GetLocalizedText* globals behind client, stage and type checks',()=>{
  const calls=[];let stage=false;
  const game={GetLocalizedText:k=>{calls.push(['GetLocalizedText',k]);return 'Text '+k;},GetLocalizedTextByKey:k=>{calls.push(['ByKey',k]);return 'Key '+k;},
    GetLocalizedTextGanderDepened:(k,f)=>{calls.push(['G',k,f]);return f?'F':'M';},GetLocalizedTextGanderDepenedByKey:(k,f)=>{calls.push(['GK',k,f]);return f?'KF':'KM';}};
  const requireStage=list=>{deq(list,['onGameLoaded']);if(!stage)throw Error('Game stage not ready');};
  const C=create({hashing:H,side:'client',mp:{game},requireStage});
  assert.equal(C.capabilities.localizedText,true);
  const api=C.forPlugin(entry(),active);
  assert.throws(()=>api.Localization.GetLocalizedText('LocKey#1'),/Game stage not ready/);assert.equal(calls.length,0);
  stage=true;
  assert.equal(api.Localization.GetLocalizedText('LocKey#1'),'Text LocKey#1');
  assert.equal(api.Localization.GetLocalizedTextByKey('Story-base-gameplay'),'Key Story-base-gameplay');
  assert.equal(api.Localization.GetLocalizedTextGenderDependent('LocKey#2',true),'F');
  assert.equal(api.Localization.GetLocalizedTextGenderDependentByKey('k',false),'KM');
  deq(calls,[['GetLocalizedText','LocKey#1'],['ByKey','Story-base-gameplay'],['G','LocKey#2',true],['GK','k',false]]);
  // Arguments are checked before the host is touched.
  for(const f of [()=>api.Localization.GetLocalizedText(''),()=>api.Localization.GetLocalizedText(5),()=>api.Localization.GetLocalizedTextByKey('x'.repeat(513)),
    ()=>api.Localization.GetLocalizedTextGenderDependent('k','yes'),()=>api.Localization.GetLocalizedTextGenderDependentByKey('k')])assert.throws(f,/Expected/);
  assert.equal(calls.length,4);
  // Results must be strings; promises are rejected.
  game.GetLocalizedText=()=>42;assert.throws(()=>api.Localization.GetLocalizedText('a'),/Unexpected result from GetLocalizedText/);
  game.GetLocalizedText=()=>Promise.resolve('late');assert.throws(()=>api.Localization.GetLocalizedText('a'),/Async native result not supported/);
  // Missing host function: capability false and a clear error carrying the docs URL.
  delete game.GetLocalizedTextByKey;
  const partial=create({hashing:H,side:'client',mp:{game},requireStage});
  assert.equal(partial.capabilities.localizedText,false);
  try{partial.forPlugin(entry(),active).Localization.GetLocalizedTextByKey('k');assert.fail('expected throw');}
  catch(e){assert.match(e.message,/CyberMP API unavailable: GetLocalizedTextByKey/);assert.equal(e.docUrl,'https://docs.cyber.mp/reference/client/api/global/mpgame/');}
  const noGame=create({side:'client',mp:{},requireStage});assert.equal(noGame.capabilities.localizedText,false);
  assert.throws(()=>noGame.forPlugin(entry(),active).Localization.GetLocalizedText('a'),/CyberMP API unavailable: GetLocalizedText/);
});

test('wiring is validated',()=>{
  assert.throws(()=>create({side:'both'}),/Invalid engine layouts side/);
  assert.throws(()=>create({side:'client',mp:{game:{}}}),/Invalid engine layouts wiring/);
  const pure=create();assert.equal(pure.capabilities.localizedText,false);
  assert.throws(()=>pure.forPlugin(entry(),active).Localization.GetLocalizedText('a'),/client-only/);
  assert.equal(pure.docs.mpgame,'https://docs.cyber.mp/reference/client/api/global/mpgame/');
  assert.ok(Object.isFrozen(pure)&&Object.isFrozen(pure.capabilities));
});
