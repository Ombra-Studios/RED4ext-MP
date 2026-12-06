// Known-answer vectors are copied from RED4ext.SDK headers (Runtime.hpp, Version.hpp, ERTTIType.hpp, GameEngine.hpp,
// entEntityID.hpp, NativeTypes(-inl).hpp, WorldPosition.hpp, GameTime-inl.hpp) or computed with BigInt from the C++ formula.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
const ctx=vm.createContext({console,setTimeout,clearTimeout});
const core=vm.runInContext(src('named-hooks.js')+src('log-format.js')+src('core.js')+'\nRED4extMP',ctx);
const createSdkValues=vm.runInContext(src('sdk-values.js')+'\ncreateSdkValues',ctx);
const S=createSdkValues(core.versions);
const plain=v=>JSON.parse(JSON.stringify(v));
const deepFrozen=v=>{if(v&&typeof v==='object'){assert.ok(Object.isFrozen(v));for(const k of Object.keys(v))deepFrozen(v[k]);}};

test('requires all seven version helpers',()=>{
  assert.throws(()=>createSdkValues(),/versions helpers missing/);
  const partial=Object.assign({},core.versions);delete partial.CompareRelease;
  assert.throws(()=>createSdkValues(partial),/versions helpers missing/);
  assert.ok(Object.isFrozen(S));
});
test('API and SDK version constants (ApiVersion.hpp, Version.hpp, PluginSystem.cpp)',()=>{
  assert.deepEqual(plain(S.ApiVersion),{RED4EXT_API_VERSION_1:1,RED4EXT_API_VERSION_1_COMPAT_0:0,LATEST:1,MIN:0,MAX:1});
  assert.equal(S.SdkVersion.RED4EXT_VERSION,10000);
  assert.equal(S.FormatSemVer(S.SdkVersion.CURRENT),'1.0.0');
  assert.equal(S.FormatSemVer(S.SdkVersion.V1_0_0_COMPAT_0_5_0),'0.5.0');
  assert.ok(S.SemVerOps.Eq(S.SdkVersion.MINIMUM,'0.5.0'));
  assert.ok(S.SemVerOps.Lt(S.SdkVersion.MINIMUM,S.SdkVersion.CURRENT));
  deepFrozen(S.SdkVersion);deepFrozen(S.ApiVersion);
});
test('SemVer create helpers and to_wstring formatting',()=>{
  assert.deepEqual(plain(S.SEMVER(1,2,3)),{major:1,minor:2,patch:3,prerelease:{type:0,number:0}});
  assert.equal(S.FormatSemVer(S.SEMVER(1,2,3)),'1.2.3');
  assert.equal(S.FormatSemVer(S.SEMVER_EX(1,0,0,S.SemVerPrerelease.RC,2)),'1.0.0-rc.2');
  assert.equal(S.FormatSemVer(S.SEMVER_EX(2,10,7,S.SemVerPrerelease.ALPHA,0)),'2.10.7-alpha.0');
  assert.equal(S.FormatSemVer('0.1.0-beta.4'),'0.1.0-beta.4');
  // Upstream prints "unknown" for an out-of-range type and drops the number for NONE.
  assert.equal(S.FormatSemVer({major:1,minor:0,patch:0,prerelease:{type:9,number:1}}),'1.0.0-unknown.1');
  assert.equal(S.FormatSemVer({major:1,minor:0,patch:0,prerelease:{type:0,number:5}}),'1.0.0');
  assert.equal(S.FormatSemVer({major:255,minor:65535,patch:4294967295,prerelease:{type:0,number:0}}),'255.65535.4294967295');
  assert.throws(()=>S.FormatSemVer({major:256,minor:0,patch:0,prerelease:{type:0,number:0}}),/Invalid/);
  assert.throws(()=>S.FormatSemVer('1.2'),/Invalid version/);
  assert.throws(()=>S.SEMVER(1,2,-1),/Invalid/);
  assert.deepEqual(plain(S.SemVerPrerelease),{NONE:0,ALPHA:1,BETA:2,RC:3});
});
test('SemVer, prerelease and FileVer operators follow CompareSemVer ordering',()=>{
  const O=S.SemVerOps;
  assert.ok(O.Lt('1.0.0','1.0.1')&&O.Le('1.0.0','1.0.0')&&O.Gt('2.0.0','1.99.99')&&O.Ge('1.0.0','1.0.0')&&O.Eq('1.0.0','1.0.0')&&O.Ne('1.0.0','1.0.1'));
  // SemVer-inl.hpp: NONE(0) < ALPHA < BETA < RC, so a stable release sorts before its prereleases (unlike CompareRelease).
  assert.ok(O.Lt('1.0.0','1.0.0-alpha.1'));
  assert.ok(core.versions.CompareRelease('1.0.0','1.0.0-alpha.1')>0);
  assert.ok(O.Lt('1.0.0-alpha.9','1.0.0-beta.0')&&O.Lt('1.0.0-rc.1','1.0.0-rc.2'));
  const P=S.PrereleaseOps;
  assert.ok(P.Lt({type:1,number:5},{type:2,number:0})&&P.Eq({type:3,number:2},{type:3,number:2})&&P.Ne({type:3,number:1},{type:3,number:2}));
  const F=S.FileVerOps,a=S.FILEVER(3,0,76,4238),b=S.FILEVER(3,0,76,41558);
  assert.ok(F.Lt(a,b)&&F.Le(a,a)&&F.Gt(b,a)&&F.Ge(b,b)&&F.Eq(a,S.FILEVER(3,0,76,4238))&&F.Ne(a,b));
  assert.equal(S.FormatFileVer(a),'3.0.76.4238');
  assert.throws(()=>S.FormatFileVer({major:1,minor:2,build:3,revision:65536}),/Invalid/);
  for(const ops of [S.SemVerOps,S.PrereleaseOps,S.FileVerOps,S.SemVerOpsRaw,S.PrereleaseOpsRaw])assert.ok(Object.isFrozen(ops));
});
test('SemVerOps reject prerelease type > 3 and NONE with a number; Raw operators follow upstream exactly',()=>{
  const odd={major:1,minor:0,patch:0,prerelease:{type:4,number:1}},rc={major:1,minor:0,patch:0,prerelease:{type:3,number:9}};
  assert.throws(()=>S.SemVerOps.Lt(rc,odd),/Invalid version component/);
  assert.throws(()=>S.PrereleaseOps.Lt({type:4,number:0},{type:1,number:0}),/Invalid version component/);
  assert.throws(()=>S.SemVerOps.Eq({major:1,minor:0,patch:0,prerelease:{type:0,number:5}},'1.0.0'),/prerelease number/);
  // Upstream operator< is CompareSemVer(...) < 0 on raw uint32 fields: type 4 > RC, NONE.5 > NONE.0.
  assert.ok(S.SemVerOpsRaw.Lt(rc,odd)&&S.SemVerOpsRaw.Gt({major:1,minor:0,patch:0,prerelease:{type:0,number:5}},'1.0.0'));
  assert.ok(S.PrereleaseOpsRaw.Gt({type:4,number:0},{type:3,number:7}));
  // int32 wrap: upstream says 1.0.0 > 1.0.2147483649; the mathematical SemVerOps says the opposite.
  assert.ok(S.SemVerOpsRaw.Gt('1.0.0','1.0.2147483649')&&S.SemVerOps.Lt('1.0.0','1.0.2147483649'));
  assert.ok(S.SemVerOpsRaw.Lt('1.0.0','1.0.0-alpha.1')&&S.SemVerOpsRaw.Eq('2.1.3-rc.4','2.1.3-rc.4'));
});
test('raw upstream int32 compare results, including uint32 wrap-around',()=>{
  assert.equal(S.CompareSemVerRaw('3.0.0','1.0.0'),2);
  assert.equal(S.CompareSemVerRaw('1.0.0','1.5.0'),-5);
  assert.equal(S.CompareSemVerRaw('1.0.10','1.0.3'),7);
  assert.equal(S.CompareSemVerRaw('1.0.0-rc.1','1.0.0-alpha.1'),2);
  assert.equal(S.CompareSemVerRaw('1.0.0','1.0.0'),0);
  // aLhs.patch - aRhs.patch is uint32 arithmetic converted to int32: 0 - 2147483649 -> 2147483647.
  assert.equal(S.CompareSemVerRaw('1.0.0','1.0.2147483649'),2147483647);
  assert.ok(S.SemVerOps.Lt('1.0.0','1.0.2147483649'));
  assert.equal(S.CompareSemVerPrereleaseRaw({type:0,number:0},{type:0,number:4294967295}),1);
  assert.equal(S.CompareFileVerRaw(S.FILEVER(0,0,0,0),S.FILEVER(0,0,0,65535)),-65535);
});
test('runtime version table matches Runtime.hpp',()=>{
  assert.equal(S.RuntimeVersionList.length,25);
  assert.equal(Object.keys(S.RuntimeVersions).length,27);
  assert.deepEqual(plain(S.RuntimeVersions['1_50']),{major:3,minor:0,build:58,revision:35694});
  assert.deepEqual(plain(S.RuntimeVersions['1_52_HOTFIX_1']),{major:3,minor:0,build:60,revision:1056});
  assert.deepEqual(plain(S.RuntimeVersions['2_12_HOTFIX_1']),{major:3,minor:0,build:76,revision:64179});
  assert.deepEqual(plain(S.RuntimeVersions['2_50']),{major:3,minor:0,build:88,revision:46235});
  assert.deepEqual(plain(S.RuntimeVersions.INDEPENDENT),{major:65535,minor:65535,build:65535,revision:65535});
  assert.deepEqual(S.RuntimeVersions.LATEST,S.RuntimeVersions['2_50']);
  assert.equal(S.RuntimeVersionList[0].key,'1_50');assert.equal(S.RuntimeVersionList.at(-1).key,'2_50');
  assert.equal(S.RuntimeVersionList[18].label,'2.12 Hotfix 1');
  assert.equal(S.RuntimeVersionList[18].macro,'RED4EXT_V1_RUNTIME_VERSION_2_12_HOTFIX_1');
  for(let i=1;i<S.RuntimeVersionList.length;i++)assert.ok(S.FileVerOps.Lt(S.RuntimeVersionList[i-1].fileVer,S.RuntimeVersionList[i].fileVer));
  assert.ok(S.IsRuntimeIndependent(S.RuntimeVersions.INDEPENDENT));assert.ok(!S.IsRuntimeIndependent(S.RuntimeVersions.LATEST));
  deepFrozen(S.RuntimeVersions);deepFrozen(S.RuntimeVersionList);
});
test('runtime lookup by patch string and FileVer never guesses',()=>{
  assert.equal(S.FindRuntimeByPatch('2.50').key,'2_50');
  assert.equal(S.FindRuntimeByPatch('2.12 Hotfix 1').key,'2_12_HOTFIX_1');
  assert.equal(S.FindRuntimeByPatch('1.50 hotfix 2').key,'1_50_HOTFIX_2');
  assert.equal(S.FindRuntimeByPatch('2_02').key,'2_02');
  for(const bad of ['2.12a','2.1','2.40','1.50 Hotfix 3','3.00','',null,42,'2.50 '.repeat(10)])assert.equal(S.FindRuntimeByPatch(bad),null);
  assert.equal(S.FindRuntimeByFileVer(S.FILEVER(3,0,76,4238)).key,'2_10');
  assert.equal(S.FindRuntimeByFileVer(S.FILEVER(3,0,76,4239)),null);
  assert.equal(S.FindRuntimeByFileVer(S.RuntimeVersions.INDEPENDENT),null);
  assert.throws(()=>S.FindRuntimeByFileVer({}),/Invalid/);
});
test('enums copied from upstream headers',()=>{
  assert.deepEqual(plain(S.EMainReason),{Load:0,Unload:1});
  assert.deepEqual(S.EMainReason,core.EMainReason);
  assert.deepEqual(S.EGameStateType,core.EGameStateType);
  assert.equal(Object.keys(S.ERTTIType).length,17);
  assert.equal(S.ERTTIType.Name,0);assert.equal(S.ERTTIType.Handle,9);assert.equal(S.ERTTIType.ScriptReference,15);assert.equal(S.ERTTIType.FixedArray,16);
  assert.deepEqual(plain(S.EEngineState),{Idle:0,BaseInitialization:1,Initialization:2,Running:3});
  assert.equal(S.PhysicsTrace.ProxyType.FoliageDestruction,13);assert.equal(S.PhysicsTrace.SimulationType.Invalid,3);
  for(const e of [S.EMainReason,S.EGameStateType,S.ERTTIType,S.EEngineState,S.PhysicsTrace.ProxyType,S.PhysicsTrace.SimulationType])assert.ok(Object.isFrozen(e));
});
test('EntityID classification boundaries (entEntityID.hpp)',()=>{
  const E=S.EntityID;
  assert.ok(!E.IsDefined(0)&&!E.IsDynamic('0')&&!E.IsStatic('0')&&!E.IsTransient('0'));
  assert.ok(E.IsDynamic(1)&&E.IsDynamic(0xFFFFFF)&&!E.IsStatic(0xFFFFFF));
  assert.ok(!E.IsDynamic(0x1000000)&&E.IsStatic(0x1000000));
  assert.ok(!E.IsPersistable(8999999)&&E.IsPersistable(9000000)&&E.IsPersistable('9999999')&&!E.IsPersistable(10000000));
  assert.ok(E.IsTransient(10000000)&&!E.IsTransient(9000000));
  assert.ok(E.IsStatic('18446744073709551615'));
  assert.throws(()=>E.Create('18446744073709551616'),/Invalid/);
  assert.throws(()=>E.Create(-1),/Invalid/);assert.throws(()=>E.Create('01'),/Invalid/);assert.throws(()=>E.Create(1.5),/Invalid/);
  const id=E.Create('12345678901234567890');deepFrozen(id);
  assert.ok(E.Equals(id,'12345678901234567890')&&!E.Equals(id,1));
  assert.equal(E.Compare('9',10),-1);assert.equal(E.Compare(id,id),0);
  // static_cast<uint32_t>: low 32 bits of 0x1_0000_0005.
  assert.equal(E.ToUint32('4294967301'),5);
  assert.equal(E.Compare('99','100'),-1);assert.equal(E.Compare('100','99'),1);assert.equal(E.Compare('5','5'),0);
  // The decimal comparator is internal; signed/non-canonical input is rejected by EntityID validation instead.
  assert.equal(S.cmpDecimal,undefined);
  assert.throws(()=>E.Compare('-5','3'),/Invalid/);assert.throws(()=>E.Compare('007','10'),/Invalid/);
});
test('PersistentID hash matches C++ formula (computed with BigInt)',()=>{
  const M=0xC6A4A7935BD1E995n,mask=(1n<<64n)-1n;
  const ref=(e,c)=>{if(c===0n)return e;const mc=(M*c)&mask;return (M*((e^((M*(mc^(mc>>47n)))&mask))))&mask;};
  const cases=[[1n,0n],[123456789n,1n],[18446744073709551615n,18446744073709551615n],[9000123n,0x1234567890ABCDEFn],[0n,42n]];
  for(const [e,c] of cases){
    const p=S.PersistentID.Create(String(e),String(c));deepFrozen(p);
    assert.equal(S.PersistentID.GetHash(p),String(ref(e,c)));
    assert.equal(S.PersistentID.IsComponent(p),c!==0n);assert.equal(S.PersistentID.IsEntity(p),c===0n);
    assert.equal(S.PersistentID.IsDefined(p),e!==0n);
  }
  assert.ok(S.PersistentID.Equals(S.PersistentID.Create(S.EntityID.Create(5)),S.PersistentID.Create(5,0)));
  assert.throws(()=>S.PersistentID.Create(1,-1),/Invalid/);
});
test('TweakDBID and ItemID layout and validity (NativeTypes.hpp)',()=>{
  const t=S.TweakDBID.Create({hash:0xDEADBEEF,length:12});
  assert.equal(t,String(0xDEADBEEF+12*2**32));
  assert.deepEqual(plain(S.TweakDBID.Decompose(t)),{hash:0xDEADBEEF,length:12,tdbOffsetBE:[0,0,0]});
  // value 0x0302_0105_0000_0007: hash 7, length 5, offset bytes 01 02 03 (BigInt reference).
  assert.deepEqual(plain(S.TweakDBID.Decompose(String(0x0302010500000007n))),{hash:7,length:5,tdbOffsetBE:[1,2,3]});
  assert.ok(!S.TweakDBID.IsValid({hash:0,length:3})&&!S.TweakDBID.IsValid({hash:3,length:0})&&S.TweakDBID.IsValid(t));
  const item=S.ItemID.Create({tdbid:t,rngSeed:2});deepFrozen(item);
  assert.deepEqual(plain(item),{tdbid:t,rngSeed:2,uniqueCounter:0,structure:0,flags:0});
  assert.ok(S.ItemID.IsValid(item));
  assert.ok(!S.ItemID.IsValid(S.ItemID.Create({tdbid:t})),'rngSeed 0 is invalid upstream');
  assert.ok(!S.ItemID.IsValid(S.ItemID.Create({tdbid:{hash:1,length:0},rngSeed:1})));
  assert.ok(S.ItemID.Equals(item,S.ItemID.Create({tdbid:{hash:0xDEADBEEF,length:12},rngSeed:2})));
  assert.throws(()=>S.ItemID.Create({tdbid:t,uniqueCounter:65536}),/uniqueCounter/);
  assert.throws(()=>S.ItemID.Create({tdbid:t,structure:256}),/structure/);
  assert.throws(()=>S.ItemID.Create({tdbid:{hash:2**32,length:1}}),/TweakDBID.hash/);
  // ItemID.Equals (port helper) validates every field.
  assert.throws(()=>S.ItemID.Equals({tdbid:'1',rngSeed:'x'},{tdbid:'1',rngSeed:'x'}),/rngSeed/);
  assert.throws(()=>S.ItemID.Equals(item,{tdbid:t,rngSeed:2}),/uniqueCounter/);
  assert.throws(()=>S.ItemID.IsValid({tdbid:t}),/rngSeed/);
});
test('TweakDBID operators and tdbOffset accessors (NativeTypes-inl.hpp)',()=>{
  const T=S.TweakDBID,withOff=String(0x0302010500000007n);
  assert.equal(T.HasTDBOffset(withOff),true);assert.equal(T.HasTDBOffset({hash:7,length:5}),false);
  assert.equal(T.ToTDBOffset(withOff),0x010203);
  assert.equal(T.SetTDBOffset({hash:7,length:5},0x010203),withOff);
  // int32 argument: only the low three bytes are stored.
  assert.equal(T.SetTDBOffset({hash:7,length:5},-1),String(0xFFFFFF0500000007n));
  assert.equal(T.SetTDBOffset(withOff,0),T.Create({hash:7,length:5}));
  assert.throws(()=>T.SetTDBOffset(withOff,2**31),/tdbOffset/);
  // operator== / < / > compare hash then length and ignore tdbOffsetBE.
  assert.ok(T.Equals(withOff,{hash:7,length:5}));
  assert.equal(T.Compare({hash:1,length:200},{hash:2,length:1}),-1);
  assert.equal(T.Compare({hash:2,length:3},{hash:2,length:1}),1);
  assert.ok(T.Lt({hash:2,length:1},{hash:2,length:3})&&T.Gt({hash:3,length:0},{hash:2,length:9})&&!T.Lt(withOff,{hash:7,length:5}));
  assert.ok(S.ItemID.Equals(S.ItemID.Create({tdbid:withOff,rngSeed:1}),S.ItemID.Create({tdbid:{hash:7,length:5},rngSeed:1})));
});
test('opaque native value types keep int64 fields',()=>{
  const g=S.CGUID.Create('-9223372036854775808','9223372036854775807');deepFrozen(g);
  assert.deepEqual(plain(g),{unk00:'-9223372036854775808',unk08:'9223372036854775807'});
  assert.ok(S.CGUID.Equals(g,{unk00:'-9223372036854775808',unk08:'9223372036854775807'}));
  assert.throws(()=>S.CDateTime.Create('9223372036854775808'),/Invalid/);
  assert.deepEqual(plain(S.EditorObjectID.Create(1,-2)),{unk00:'1',unk08:'-2',unk10:'0',unk18:'0'});
  assert.deepEqual(plain(S.CRUID.Create(7)),{unk00:'7'});assert.deepEqual(plain(S.CRUIDRef.Create()),{unk00:'0'});
});
test('vector math rounds like float arithmetic',()=>{
  const V=S.Vec3,a=V.Create(1,2,3),b=V.Create(4,5,6);deepFrozen(a);
  assert.deepEqual(plain(V.Add(a,b)),{X:5,Y:7,Z:9});assert.deepEqual(plain(V.Sub(b,a)),{X:3,Y:3,Z:3});
  assert.deepEqual(plain(V.Scale(a,2)),{X:2,Y:4,Z:6});assert.equal(V.Dot(a,b),32);
  assert.deepEqual(plain(V.Cross(V.Create(1,0,0),V.Create(0,1,0))),{X:0,Y:0,Z:1});
  assert.equal(V.Length(V.Create(3,4,0)),5);assert.equal(V.Distance(a,b),Math.fround(Math.sqrt(27)));
  assert.deepEqual(plain(V.Normalize(V.Create(0,0,0))),{X:0,Y:0,Z:0});
  assert.ok(Math.abs(V.Length(V.Normalize(b))-1)<1e-6);
  assert.equal(S.Vec2.Create(0.1,0).X,Math.fround(0.1));
  assert.equal(S.Vec2.Cross(S.Vec2.Create(1,0),S.Vec2.Create(0,1)),1);
  assert.deepEqual(plain(S.Vec4.Create()),{X:0,Y:0,Z:0,W:0});
  assert.deepEqual(plain(S.Vec4.FromVector3(a)),{X:1,Y:2,Z:3,W:1});
  assert.deepEqual(plain(S.Vec4.Cross(S.Vec4.Create(0,1,0,5),S.Vec4.Create(0,0,1,5))),{X:1,Y:0,Z:0,W:0});
  assert.throws(()=>V.Create(NaN,0,0),/Invalid/);assert.throws(()=>V.Create(1e39,0,0),/Invalid/);
  assert.throws(()=>V.Add({x:1,y:2,z:3},a),/Invalid Vector3.X/);
});
test('quaternion operations and Euler round trip',()=>{
  const Q=S.Quat;
  assert.deepEqual(plain(Q.Identity()),{i:0,j:0,k:0,r:1});
  assert.deepEqual(plain(Q.Create()),{i:0,j:0,k:0,r:1});
  assert.deepEqual(plain(Q.Conjugate(Q.Create(1,2,3,4))),{i:-1,j:-2,k:-3,r:4});
  // Hamilton product: i*j = k.
  assert.deepEqual(plain(Q.Multiply(Q.Create(1,0,0,0),Q.Create(0,1,0,0))),{i:0,j:0,k:1,r:0});
  assert.ok(Math.abs(Q.Magnitude(Q.Normalize(Q.Create(1,2,3,4)))-1)<1e-6);
  const yaw90=Q.FromEuler({Roll:0,Pitch:0,Yaw:90});
  const v=Q.Transform(yaw90,S.Vec4.Create(1,0,0,0));
  assert.ok(Math.abs(v.X)<1e-6&&Math.abs(v.Y-1)<1e-6&&Math.abs(v.Z)<1e-6);
  const ax=Q.AxisX(yaw90);assert.ok(Math.abs(ax.X)<1e-6&&Math.abs(ax.Y-1)<1e-6);
  for(const e of [[10,20,30],[-45,60,-170],[0,-89,45],[179,0,-1]]){
    const back=Q.ToEuler(Q.FromEuler({Roll:e[0],Pitch:e[1],Yaw:e[2]}));
    assert.ok(Math.abs(back.Roll-e[0])<1e-3&&Math.abs(back.Pitch-e[1])<1e-3&&Math.abs(back.Yaw-e[2])<1e-3,JSON.stringify([e,back]));
  }
  const inv=Q.Multiply(Q.Create(1,2,3,4),Q.Inverse(Q.Create(1,2,3,4)));
  assert.ok(Math.abs(inv.r-1)<1e-6&&Math.abs(inv.i)<1e-6);
  assert.throws(()=>Q.ToEuler(Q.Create(0,0,0,0)),/Invalid/);
});
test('Transform, Box and transport converters',()=>{
  const T=S.Transform,t=T.Create(S.Vec3.Create(1,2,3),S.Quat.FromEuler({Roll:0,Pitch:0,Yaw:90}));
  assert.equal(t.position.W,0);deepFrozen(t);
  const id=T.Multiply(t,T.Inverse(t));
  assert.ok(Math.abs(id.position.X)<1e-5&&Math.abs(id.position.Y)<1e-5&&Math.abs(id.orientation.r-1)<1e-6);
  assert.equal(T.Create(S.Vec4.Create(1,2,3,9)).position.W,0);
  const B=S.Box,box=B.FromCenter(S.Vec4.Create(0,0,0,1),2);
  assert.deepEqual(plain(box),{Min:{X:-2,Y:-2,Z:-2,W:1},Max:{X:2,Y:2,Z:2,W:1}});
  assert.ok(B.Contains(box,S.Vec3.Create(2,0,-2))&&!B.Contains(box,S.Vec3.Create(2.01,0,0)));
  assert.ok(B.IsValid(box)&&!B.IsZeroSize(box));
  assert.deepEqual(plain(B.GetSize(box)),{X:4,Y:4,Z:4,W:0});
  assert.deepEqual(plain(B.Union(box,B.Create(S.Vec4.Create(0,0,0,0),S.Vec4.Create(5,1,1,0)))).Max,{X:5,Y:2,Z:2,W:1});
  assert.deepEqual(plain(S.ToTransport('Vector4',S.Vec4.Create(1,2,3,4))),{x:1,y:2,z:3,w:4});
  assert.deepEqual(plain(S.FromTransport('EulerAngles',{roll:1,pitch:2,yaw:3})),{Roll:1,Pitch:2,Yaw:3});
  assert.deepEqual(plain(S.FromTransport('Quaternion',{i:0,j:0,k:0,r:1})),{i:0,j:0,k:0,r:1});
  assert.throws(()=>S.ToTransport('Matrix',{}),/Unknown transport type/);
  assert.throws(()=>S.FromTransport('Vector2',{X:1,Y:2}),/Invalid/);
});
// Step-by-step float32 references written from the header expressions, left-to-right operand order, no FMA.
const fr=Math.fround;
const refQNormalized=([i,j,k,r])=>{const m=fr(Math.sqrt(fr(fr(fr(fr(i*i)+fr(j*j))+fr(k*k))+fr(r*r))));if(m===0)return [i,j,k,r];const s=fr(1/m);return [fr(i*s),fr(j*s),fr(k*s),fr(r*s)];};
const refCross4=(a,b)=>[fr(fr(a[1]*b[2])-fr(a[2]*b[1])),fr(fr(a[2]*b[0])-fr(a[0]*b[2])),fr(fr(a[0]*b[1])-fr(a[1]*b[0])),0];
// Quaternion::Transform: q = Normalized().AsVector4(); t = q.Cross(v) * 2.0f; return v + t * q.W + q.Cross(t).
const refQTransform=(qq,v)=>{const q=refQNormalized(qq),t=refCross4(q,v).map(x=>fr(x*2)),c=refCross4(q,t);return [0,1,2,3].map(n=>fr(fr(v[n]+fr(t[n]*q[3]))+c[n]));};
// Quaternion::operator*(Quaternion).
const refQMul=([i,j,k,r],[bi,bj,bk,br])=>[fr(fr(fr(fr(r*bi)+fr(i*br))+fr(j*bk))-fr(k*bj)),fr(fr(fr(fr(r*bj)+fr(j*br))+fr(k*bi))-fr(i*bk)),
  fr(fr(fr(fr(r*bk)+fr(k*br))+fr(i*bj))-fr(j*bi)),fr(fr(fr(fr(r*br)-fr(i*bi))-fr(j*bj))-fr(k*bk))];
const v4=v=>[v.X,v.Y,v.Z,v.W],q4=q=>[q.i,q.j,q.k,q.r];
test('exact float32 known answers for Quaternion.Transform, Transform.Multiply and Vector4 normalization',()=>{
  const q=S.Quat.Create(0.3,-0.5,0.7,0.2),v=S.Vec4.Create(1.25,-2.5,3.75,0.5);
  assert.deepEqual(v4(S.Quat.Transform(q,v)),refQTransform(q4(q),v4(v)));
  assert.deepEqual(v4(S.Quat.Transform(q,v)),[1.7385058403015137,-2.7298848628997803,3.376436710357666,0.5]);
  const A=S.Transform.Create(S.Vec4.Create(1,2,3,0),S.Quat.Create(0.1,0.2,0.3,0.9)),B=S.Transform.Create(S.Vec4.Create(-4.5,0.25,7,0),S.Quat.Create(-0.6,0.1,0.05,0.7));
  const m=S.Transform.Multiply(A,B);
  // Transform::operator*: orientation = (other.orientation * orientation).Normalized(); position = (other.orientation * position) + other.position.
  assert.deepEqual(q4(m.orientation),refQNormalized(refQMul(q4(B.orientation),q4(A.orientation))));
  assert.deepEqual(v4(m.position),refQTransform(q4(B.orientation),v4(A.position)).map((x,n)=>n===3?0:fr(x+v4(B.position)[n])));
  assert.deepEqual(v4(m.position),[-3.6913044452667236,3.4673914909362793,5.269564628601074,0]);
  assert.deepEqual(q4(m.orientation),[-0.4971313774585724,0.458465576171875,0.1380920261144638,0.7236023545265198]);
  // Vector4::Normalized divides by mag; Vector4::Normalize multiplies by 1.f/mag. They differ in the last bit for (1,2,3,4).
  const n4=S.Vec4.Create(1,2,3,4);
  assert.equal(S.Vec4.Normalized(n4).Z,0.5477225184440613);
  assert.equal(S.Vec4.Normalize(n4).Z,0.547722578048706);
  assert.deepEqual(v4(S.Vec4.Div(n4,S.Vec4.Create(2,4,-8,0.5))),[0.5,0.5,-0.375,8]);
  assert.throws(()=>S.Vec4.Div(n4,S.Vec4.Create(1,1,0,1)),/Invalid/);
  // Transform W keeps the IEEE sum: -0 + (0 * r) + 0.f = +0.
  assert.ok(Object.is(S.Quat.Transform(S.Quat.Identity(),S.Vec4.Create(1,0,0,-0)).W,0));
});
test('Box rotation (operator*(Quaternion)) and subtraction',()=>{
  const B=S.Box,b=B.Create(S.Vec4.Create(-1,-2,-3,0),S.Vec4.Create(1,2,3,0));
  assert.deepEqual(plain(B.Rotate(b,S.Quat.Identity())),{Min:{X:-1,Y:-2,Z:-3,W:1},Max:{X:1,Y:2,Z:3,W:1}});
  // 90 degrees about Z from an unnormalized quaternion; float rounding of sqrt(0.5) still gives exact axes here.
  assert.deepEqual(plain(B.Rotate(b,S.Quat.Create(0,0,1,1))),{Min:{X:-2,Y:-1,Z:-3,W:1},Max:{X:2,Y:1,Z:3,W:1}});
  assert.deepEqual(plain(B.Sub(b,S.Vec4.Create(1,1,1,1))),{Min:{X:-2,Y:-3,Z:-4,W:-1},Max:{X:0,Y:1,Z:2,W:-1}});
});
test('WorldPosition fixed point truncates like static_cast<int32_t>',()=>{
  const W=S.WorldPosition;
  assert.equal(W.Scale,131072);
  const wp=W.FromVector4(S.Vec4.Create(1.5,-2.25,1000.123,1));deepFrozen(wp);
  assert.equal(wp.x.Bits,196608);assert.equal(wp.y.Bits,-294912);
  // Truncation toward zero: 1/131072 * 0.75 -> 0, and -0.75/131072 -> 0.
  assert.equal(W.FromVector3(S.Vec3.Create(0.75/131072,-0.75/131072,0)).x.Bits,0);
  assert.equal(W.FromVector3(S.Vec3.Create(0.75/131072,-0.75/131072,0)).y.Bits,0);
  for(const x of [0,1.5,-3.3,1234.5678,-8000.001]){
    const back=W.ToVector4(W.FromVector3(S.Vec3.Create(x,x,x)));
    assert.ok(Math.abs(back.X-Math.fround(x))<=1/131072,String(x)); // input is stored as float first
  }
  assert.equal(W.ToVector4(wp).W,0);
  assert.deepEqual(plain(W.ToVector3(W.Create(131072,-65536,1))),{X:1,Y:-0.5,Z:Math.fround(1/131072)});
  assert.throws(()=>W.FromVector3(S.Vec3.Create(20000,0,0)),/Out of range/);
  assert.throws(()=>W.Create(2**31,0,0),/Invalid/);
});
test('GameTime accessors and uint32 arithmetic (GameTime-inl.hpp)',()=>{
  const G=S.GameTime,t=G.Create(90061);deepFrozen(t);
  assert.deepEqual([G.GetDay(t),G.GetHour(t),G.GetMinute(t),G.GetSecond(t)],[1,1,1,1]);
  assert.equal(G.ToString(t),'1 01:01:01');
  assert.deepEqual(G.FromDHMS(1,1,1,1),t);assert.equal(G.FromHMS(25,0,0).seconds,90000);
  assert.equal(G.AddDays(t,1).seconds,176461);assert.equal(G.AddHours(t,2).seconds,97261);
  assert.equal(G.AddMinutes(t,1).seconds,90121);assert.equal(G.AddSeconds(t,59).seconds,90120);
  assert.equal(G.SetHour(t,23).seconds,86400+23*3600+61);
  assert.equal(G.ToString(G.SetDay(t,12)),'12 01:01:01');
  // uint32 wrap: 4294967295 + 2 -> 1; 49711 days * 86400 = 4295030400 -> 63104.
  assert.equal(G.AddSeconds(G.Create(4294967295),2).seconds,1);
  assert.equal(G.AddDays(G.Create(0),49711).seconds,63104);
  assert.throws(()=>G.Create(-1),/Invalid/);assert.throws(()=>G.AddHours(t,1.5),/Invalid/);
});
test('EngineTime uint64 ticks and explicit QPC frequency',()=>{
  const E=S.EngineTime,t=E.Create('10000000');deepFrozen(t);
  assert.equal(E.ToSeconds(t,10000000),1);
  assert.throws(()=>E.ToSeconds(t),/qpcFrequency/);assert.throws(()=>E.ToSeconds(t,0),/qpcFrequency/);assert.throws(()=>E.ToSeconds(t,1.5),/qpcFrequency/);
  assert.equal(E.Add(t,5).ticks,'10000005');
  assert.equal(E.Add(E.Create('18446744073709551615'),2).ticks,'1');
  assert.equal(E.Add(E.Create('9007199254740993'),E.Create('9007199254740993')).ticks,'18014398509481986');
  assert.equal(E.Compare(t,E.Create(9999999)),1);assert.ok(E.Equals(t,{ticks:'10000000'}));
});
test('physics value shapes validate; tracing is unavailable',()=>{
  const P=S.PhysicsTrace,r=P.TraceResult({position:S.Vec3.Create(1,2,3),distance:4.5,proxyType:P.ProxyType.Terrain,proxyID:7});deepFrozen(r);
  assert.equal(r.distance,4.5);assert.equal(r.proxyType,8);assert.equal(r.material,'0');assert.equal(r.transform.orientation.r,1);
  assert.throws(()=>P.TraceResult({proxyType:14}),/proxyType/);
  assert.throws(()=>P.TraceResult({flags:256}),/flags/);
  const f=P.FilterData({queryFilter:{mask1:'18446744073709551615'},preset:'123'});deepFrozen(f);
  assert.deepEqual(plain(f),{queryFilter:{mask1:'18446744073709551615',mask2:'0'},simulationFilter:{mask1:'0',mask2:'0'},preset:'123',customFilterData:null});
  assert.throws(()=>P.FilterData({customFilterData:{}}),/not representable/);
  assert.throws(()=>P.Trace(),/unavailable/);
});
test('AlignUp, AlignDown, IsPowerOfTwo (Utils.hpp)',()=>{
  assert.equal(S.AlignUp(13,8),16);assert.equal(S.AlignUp(16,8),16);assert.equal(S.AlignUp(0,16),0);
  assert.equal(S.AlignDown(13,8),8);assert.equal(S.AlignUp(1,1),1);
  assert.equal(S.AlignUp(2**40+1,2**12),2**40+2**12);
  assert.ok(S.IsPowerOfTwo(1)&&S.IsPowerOfTwo(2**52)&&!S.IsPowerOfTwo(0)&&!S.IsPowerOfTwo(12)&&!S.IsPowerOfTwo(-4)&&!S.IsPowerOfTwo(0.5));
  assert.throws(()=>S.AlignUp(13,12),/power of two/);assert.throws(()=>S.AlignUp(-1,8),/Invalid/);
  assert.throws(()=>S.AlignUp(Number.MAX_SAFE_INTEGER,8),/overflow/);
});
