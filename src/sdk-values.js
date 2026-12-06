// Pure RED4ext.SDK value types, constants and formatters. No host calls, no process memory.
// Built on the existing RED4extMP.versions helpers from core.js; nothing there is reimplemented.
function createSdkValues(versions) {
  const need=["CreateSemVer","ParseSemVer","CompareSemVer","CompareSemVerPrerelease","CompareRelease","CreateFileVer","CompareFileVer"];
  if(!versions||typeof versions!=="object"||need.some(k=>typeof versions[k]!=="function"))throw Error("versions helpers missing");
  const freeze=Object.freeze,own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const isObj=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
  const uint=(v,max,name)=>{if(!Number.isInteger(v)||v<0||v>max)throw Error("Invalid "+name);return v;};
  const int=(v,lo,hi,name)=>{if(!Number.isInteger(v)||v<lo||v>hi)throw Error("Invalid "+name);return v;};
  const U8=255,U16=65535,U32=4294967295;
  // ---- 64-bit decimal values (no BigInt dependency: 4 x 16-bit little-endian limbs) ----
  // Internal only: callers pass canonical unsigned decimals already validated by u64/i64.
  const cmpDecimal=(a,b)=>a.length!==b.length?Math.sign(a.length-b.length):a===b?0:a<b?-1:1;
  const U64_MAX="18446744073709551615",I64_MAX="9223372036854775807",I64_MIN_ABS="9223372036854775808";
  function u64(v,name){
    if(typeof v==="number"){if(!Number.isSafeInteger(v)||v<0)throw Error("Invalid "+name);return String(v);}
    if(typeof v!=="string"||!/^(0|[1-9][0-9]*)$/.test(v)||cmpDecimal(v,U64_MAX)>0)throw Error("Invalid "+name);
    return v;
  }
  function i64(v,name){
    if(typeof v==="number"){if(!Number.isSafeInteger(v))throw Error("Invalid "+name);return String(v);}
    if(typeof v!=="string"||!/^(0|-?[1-9][0-9]*)$/.test(v))throw Error("Invalid "+name);
    const neg=v[0]==="-";if(cmpDecimal(neg?v.slice(1):v,neg?I64_MIN_ABS:I64_MAX)>0)throw Error("Invalid "+name);
    return v;
  }
  const limbs=s=>{const r=[0,0,0,0];for(const ch of s){let c=+ch;for(let i=0;i<4;i++){const x=r[i]*10+c;r[i]=x&0xFFFF;c=Math.floor(x/65536);}}return r;};
  const decimal=l=>{const r=l.slice();let out="";do{let rem=0;for(let i=3;i>=0;i--){const x=rem*65536+r[i];r[i]=Math.floor(x/10);rem=x%10;}out=rem+out;}while(r.some(x=>x));return out;};
  const mul64=(a,b)=>{const r=[0,0,0,0];for(let i=0;i<4;i++)for(let j=0;i+j<4;j++)r[i+j]+=a[i]*b[j];let c=0;for(let i=0;i<4;i++){const x=r[i]+c;r[i]=x%65536;c=Math.floor(x/65536);}return r;};
  const add64=(a,b)=>{const r=[0,0,0,0];let c=0;for(let i=0;i<4;i++){const x=a[i]+b[i]+c;r[i]=x&0xFFFF;c=x>>>16;}return r;};
  const xor64=(a,b)=>a.map((x,i)=>x^b[i]);
  const shr64=(a,n)=>{const q=Math.floor(n/16),s=n%16,r=[0,0,0,0];for(let i=0;i<4;i++){const lo=a[i+q]||0,hi=a[i+q+1]||0;r[i]=((lo>>>s)|(hi<<(16-s)))&0xFFFF;}return r;};
  const toNumber=l=>((l[3]*65536+l[2])*65536+l[1])*65536+l[0];
  // ---- SemVer / FileVer (RED4ext.SDK Api/v1/SemVer.hpp, FileVer.hpp) ----
  const SemVerPrerelease=freeze({NONE:0,ALPHA:1,BETA:2,RC:3});
  const SEMVER_EX=(major,minor,patch,type,number)=>versions.CreateSemVer(major,minor,patch,type,number);
  const SEMVER=(major,minor,patch)=>versions.CreateSemVer(major,minor,patch,SemVerPrerelease.NONE,0);
  const FILEVER=(major,minor,build,revision)=>versions.CreateFileVer(major,minor,build,revision);
  // Raw field read with upstream widths; accepts any uint32 prerelease type (to_wstring prints "unknown").
  function rawSem(v){
    if(typeof v==="string")v=versions.ParseSemVer(v);
    if(!isObj(v)||!isObj(v.prerelease))throw Error("Expected SemVer");
    return {major:uint(v.major,U8,"SemVer.major"),minor:uint(v.minor,U16,"SemVer.minor"),patch:uint(v.patch,U32,"SemVer.patch"),
      type:uint(v.prerelease.type,U32,"SemVer.prerelease.type"),number:uint(v.prerelease.number,U32,"SemVer.prerelease.number")};
  }
  const rawPre=p=>{if(!isObj(p))throw Error("Expected PrereleaseInfo");return {type:uint(p.type,U32,"prerelease.type"),number:uint(p.number,U32,"prerelease.number")};};
  const rawFile=v=>{if(!isObj(v))throw Error("Expected FileVer");return [uint(v.major,U16,"FileVer.major"),uint(v.minor,U16,"FileVer.minor"),uint(v.build,U16,"FileVer.build"),uint(v.revision,U16,"FileVer.revision")];};
  // std::to_wstring(SemVer) from SemVer-inl.hpp: "M.m.p" plus "-alpha|beta|rc|unknown.N" when type != NONE.
  function FormatSemVer(v){
    const s=rawSem(v);let out=s.major+"."+s.minor+"."+s.patch;
    if(s.type!==SemVerPrerelease.NONE)out+="-"+(["","alpha","beta","rc"][s.type]||"unknown")+"."+s.number;
    return out;
  }
  const FormatFileVer=v=>rawFile(v).join(".");
  // Exact upstream int32 results: uint8/uint16 differences promote to int; uint32 differences wrap to int32.
  const wrap32=(a,b)=>((a-b)>>>0)|0;
  function CompareSemVerPrereleaseRaw(a,b){a=rawPre(a);b=rawPre(b);if(a.type!==b.type)return wrap32(a.type,b.type);if(a.number!==b.number)return wrap32(a.number,b.number);return 0;}
  function CompareSemVerRaw(a,b){
    a=rawSem(a);b=rawSem(b);
    if(a.major!==b.major)return a.major-b.major;
    if(a.minor!==b.minor)return a.minor-b.minor;
    if(a.patch!==b.patch)return wrap32(a.patch,b.patch);
    return CompareSemVerPrereleaseRaw(a,b);
  }
  function CompareFileVerRaw(a,b){a=rawFile(a);b=rawFile(b);for(let i=0;i<4;i++)if(a[i]!==b[i])return a[i]-b[i];return 0;}
  // Operators in SemVer.hpp/FileVer.hpp are all defined on CompareSemVer/CompareSemVerPrerelease/CompareFileVer (not a "standard" release compare).
  // SemVerOps/PrereleaseOps use core.js (mathematical order; prerelease type limited to 0..3, SemVer NONE requires number 0).
  // SemVerOpsRaw/PrereleaseOpsRaw are the upstream-exact operators: sign of the int32 Compare*Raw result, any uint32 type.
  const ops=cmp=>freeze({Lt:(a,b)=>cmp(a,b)<0,Le:(a,b)=>cmp(a,b)<=0,Gt:(a,b)=>cmp(a,b)>0,Ge:(a,b)=>cmp(a,b)>=0,Eq:(a,b)=>cmp(a,b)===0,Ne:(a,b)=>cmp(a,b)!==0});
  const SemVerOps=ops(versions.CompareSemVer),PrereleaseOps=ops(versions.CompareSemVerPrerelease),FileVerOps=ops(versions.CompareFileVer);
  const SemVerOpsRaw=ops(CompareSemVerRaw),PrereleaseOpsRaw=ops(CompareSemVerPrereleaseRaw);
  // ---- API / SDK versions (Api/ApiVersion.hpp, Version.hpp, Api/v1/Version.hpp) ----
  // Upstream defines no RED4EXT_API_VERSION_LATEST macro; LATEST is a port convenience equal to the newest macro.
  const ApiVersion=freeze({RED4EXT_API_VERSION_1:1,RED4EXT_API_VERSION_1_COMPAT_0:0,LATEST:1,MIN:0,MAX:1});
  const VER={major:1,minor:0,patch:0};
  const SdkVersion=freeze({RED4EXT_VER_MAJOR:VER.major,RED4EXT_VER_MINOR:VER.minor,RED4EXT_VER_PATCH:VER.patch,
    RED4EXT_VERSION:VER.major*10000+VER.minor*100+VER.patch,CURRENT:SEMVER(VER.major,VER.minor,VER.patch),
    V1_0_0_COMPAT_0_5_0:SEMVER(0,5,0),
    // Loader: RED4ext/src/dll/Systems/PluginSystem.cpp `#define MINIMUM_SDK_VERSION RED4EXT_V1_SDK_VERSION_1_0_0_COMPAT_0_5_0`.
    MINIMUM:SEMVER(0,5,0)});
  // ---- Runtime versions (Api/v1/Runtime.hpp), header order ----
  const runtimeRows=[["1_50",58,35694],["1_50_HOTFIX_1",58,60196],["1_50_HOTFIX_2",58,63411],["1_52",59,40169],["1_52_HOTFIX_1",60,1056],
    ["1_60",64,38113],["1_61",66,28510],["1_61_HOTFIX_1",68,49653],["1_62",70,58535],["1_62_HOTFIX_1",71,13361],["1_63",72,45053],
    ["1_63_HOTFIX_1",72,54038],["2_00",74,53121],["2_01",74,63017],["2_02",75,25522],["2_10",76,4238],["2_11",76,41558],["2_12",76,55031],
    ["2_12_HOTFIX_1",76,64179],["2_13",77,64623],["2_20",78,41888],["2_21",78,57301],["2_30",80,33925],["2_31",80,51928],["2_50",88,46235]];
  const labelOf=key=>{const m=/^(\d)_(\d\d)(?:_HOTFIX_(\d+))?$/.exec(key);return m[1]+"."+m[2]+(m[3]?" Hotfix "+m[3]:"");};
  const RuntimeVersionList=freeze(runtimeRows.map(([key,build,revision])=>freeze({key,label:labelOf(key),macro:"RED4EXT_V1_RUNTIME_VERSION_"+key,fileVer:FILEVER(3,0,build,revision)})));
  const runtimeTable={};for(const e of RuntimeVersionList)runtimeTable[e.key]=e.fileVer;
  runtimeTable.INDEPENDENT=FILEVER(U16,U16,U16,U16);
  runtimeTable.LATEST=runtimeTable["2_50"];
  const RuntimeVersions=freeze(runtimeTable);
  const IsRuntimeIndependent=v=>CompareFileVerRaw(v,RuntimeVersions.INDEPENDENT)===0;
  // Accepts only names that map 1:1 to a header key: "2.12", "2.12 Hotfix 1" (case-insensitive) or the key itself.
  function FindRuntimeByPatch(patch){
    if(typeof patch!=="string"||patch.length>32)return null;
    const s=patch.trim();let key=null,m;
    if((m=/^(\d)\.(\d\d)(?:\s+hotfix\s+([1-9]\d?))?$/i.exec(s)))key=m[1]+"_"+m[2]+(m[3]?"_HOTFIX_"+m[3]:"");
    else if(/^\d_\d\d(?:_HOTFIX_[1-9]\d?)?$/.test(s))key=s;
    return key&&RuntimeVersionList.find(e=>e.key===key)||null;
  }
  const FindRuntimeByFileVer=v=>{rawFile(v);return RuntimeVersionList.find(e=>CompareFileVerRaw(e.fileVer,v)===0)||null;};
  // ---- Enums ----
  const EMainReason=freeze({Load:0,Unload:1});
  const EGameStateType=freeze({BaseInitialization:0,Initialization:1,Running:2,Shutdown:3});
  const ERTTIType=freeze({Name:0,Fundamental:1,Class:2,Array:3,Simple:4,Enum:5,StaticArray:6,NativeArray:7,Pointer:8,Handle:9,WeakHandle:10,
    ResourceReference:11,ResourceAsyncReference:12,BitField:13,LegacySingleChannelCurve:14,ScriptReference:15,FixedArray:16});
  const EEngineState=freeze({Idle:0,BaseInitialization:1,Initialization:2,Running:3});
  const ProxyType=freeze({Invalid:0,PhysicalSystem:1,CharacterController:2,Destruction:3,ParticleSystem:4,Trigger:5,Cloth:6,WorldCollision:7,
    Terrain:8,SimpleCollider:9,AggregateSystem:10,CharacterObstacle:11,Ragdoll:12,FoliageDestruction:13});
  const SimulationType=freeze({Static:0,Dynamic:1,Kinematic:2,Invalid:3});
  const enumValue=(e,v,name)=>{if(!Object.values(e).includes(v))throw Error("Invalid "+name);return v;};
  // ---- EntityID (Scripting/Natives/entEntityID.hpp) ----
  const DYN_UPPER="16777215",PERS_LO="9000000",PERS_HI="10000000";
  const hashOf=v=>isObj(v)?u64(v.hash,"EntityID.hash"):u64(v,"EntityID.hash");
  const EntityID=freeze({
    DynamicUpperBound:0xFFFFFF,PersistableLowerBound:9000000,PersistableUpperBound:10000000,
    Create:(hash=0)=>freeze({hash:u64(hash,"EntityID.hash")}),
    IsDefined:v=>hashOf(v)!=="0",
    IsDynamic:v=>{const h=hashOf(v);return h!=="0"&&cmpDecimal(h,DYN_UPPER)<=0;},
    IsStatic:v=>{const h=hashOf(v);return h!=="0"&&cmpDecimal(h,DYN_UPPER)>0;},
    IsPersistable:v=>{const h=hashOf(v);return cmpDecimal(h,PERS_LO)>=0&&cmpDecimal(h,PERS_HI)<0;},
    IsTransient:v=>{const h=hashOf(v);return h!=="0"&&!(cmpDecimal(h,PERS_LO)>=0&&cmpDecimal(h,PERS_HI)<0);},
    Compare:(a,b)=>cmpDecimal(hashOf(a),hashOf(b)),
    Equals:(a,b)=>hashOf(a)===hashOf(b),
    ToUint32:v=>{const l=limbs(hashOf(v));return l[1]*65536+l[0];}
  });
  // ---- PersistentID (Scripting/Natives/gamePersistentID.hpp) ----
  const MAGIC=[0xE995,0x5BD1,0xA793,0xC6A4]; // 0xC6A4A7935BD1E995
  const pid=v=>{if(!isObj(v)||!isObj(v.entityID))throw Error("Expected PersistentID");return {e:hashOf(v.entityID),c:u64(v.componentName,"PersistentID.componentName")};};
  const PersistentID=freeze({
    Create:(entityID=0,componentName=0)=>freeze({entityID:freeze({hash:hashOf(entityID)}),componentName:u64(componentName,"PersistentID.componentName")}),
    IsDefined:v=>pid(v).e!=="0",
    IsEntity:v=>pid(v).c==="0",
    IsComponent:v=>pid(v).c!=="0",
    // GetHash: magic * (e ^ (magic * ((magic * c) ^ ((magic * c) >> 47)))) mod 2^64 for components, entity hash otherwise.
    GetHash:v=>{const {e,c}=pid(v);if(c==="0")return e;const mc=mul64(MAGIC,limbs(c));return decimal(mul64(MAGIC,xor64(limbs(e),mul64(MAGIC,xor64(mc,shr64(mc,47))))));},
    Equals:(a,b)=>{a=pid(a);b=pid(b);return a.e===b.e&&a.c===b.c;}
  });
  // ---- TweakDBID / ItemID (NativeTypes.hpp, NativeTypes-inl.hpp) ----
  function tdbValue(v){
    if(isObj(v)){if(own(v,"value"))return u64(v.value,"TweakDBID");return String(uint(v.hash,U32,"TweakDBID.hash")+uint(v.length,U8,"TweakDBID.length")*4294967296);}
    return u64(v,"TweakDBID");
  }
  // Layout: hash (bytes 0-3), length (byte 4), tdbOffsetBE[0..2] (bytes 5-7). Name -> CRC32 lives in hashing.js (TweakDBID.FromName).
  const tdbParts=v=>{const l=limbs(tdbValue(v));return {l,hash:l[1]*65536+l[0],length:l[2]&0xFF,be:[l[2]>>>8,l[3]&0xFF,l[3]>>>8]};};
  // NativeTypes-inl.hpp operator</>/==: hash first, then length; tdbOffsetBE is ignored.
  const tdbCompare=(a,b)=>{a=tdbParts(a);b=tdbParts(b);return a.hash!==b.hash?(a.hash<b.hash?-1:1):a.length!==b.length?(a.length<b.length?-1:1):0;};
  const TweakDBID=freeze({
    Create:v=>tdbValue(v),
    Decompose:v=>{const p=tdbParts(v);return freeze({hash:p.hash,length:p.length,tdbOffsetBE:freeze(p.be)});},
    IsValid:v=>{const p=tdbParts(v);return p.hash!==0&&p.length!==0;},
    HasTDBOffset:v=>tdbParts(v).be.some(x=>x!==0),
    // ToTDBOffset: bytes BE[2],BE[1],BE[0] into the low three bytes of an int32 (top byte 0), so 0..0xFFFFFF.
    ToTDBOffset:v=>{const b=tdbParts(v).be;return b[0]*65536+b[1]*256+b[2];},
    // SetTDBOffset(int32): stores the low three bytes big-endian; the top byte is dropped as upstream does.
    SetTDBOffset:(v,offset)=>{const p=tdbParts(v),o=int(offset,-2147483648,2147483647,"TweakDBID.tdbOffset")>>>0;
      return decimal([p.l[0],p.l[1],p.length|(((o>>>16)&0xFF)<<8),((o>>>8)&0xFF)|((o&0xFF)<<8)]);},
    Compare:tdbCompare,
    Equals:(a,b)=>tdbCompare(a,b)===0,
    Lt:(a,b)=>tdbCompare(a,b)<0,Gt:(a,b)=>tdbCompare(a,b)>0
  });
  // Create fills omitted fields with 0; IsValid/Equals require every field to be present and in range.
  const ritem=(v,def)=>{if(!isObj(v))throw Error("Expected ItemID");const g=k=>def&&v[k]===undefined?0:v[k];
    return {tdbid:tdbValue(g("tdbid")),rngSeed:uint(g("rngSeed"),U32,"ItemID.rngSeed"),uniqueCounter:uint(g("uniqueCounter"),U16,"ItemID.uniqueCounter"),
      structure:uint(g("structure"),U8,"ItemID.structure"),flags:uint(g("flags"),U8,"ItemID.flags")};};
  const ItemID=freeze({
    // rngSeed has no default in the SDK; 0 mirrors value-initialized ItemID{} (which IsValid rejects).
    Create:(fields={})=>freeze(ritem(fields,true)),
    IsValid:v=>{v=ritem(v);return TweakDBID.IsValid(v.tdbid)&&v.rngSeed!==0;},
    // Port helper: upstream ItemID has no operator==. tdbid uses TweakDBID::operator== (hash+length, offset ignored); other fields exact.
    Equals:(a,b)=>{a=ritem(a);b=ritem(b);return TweakDBID.Equals(a.tdbid,b.tdbid)&&["rngSeed","uniqueCounter","structure","flags"].every(k=>a[k]===b[k]);}
  });
  // ---- Opaque native value types (NativeTypes.hpp): int64 unkXX fields, semantics unknown upstream too ----
  const opaque=(name,keys)=>freeze({
    Fields:freeze(keys.slice()),
    Create:(...vals)=>{const o={};keys.forEach((k,i)=>o[k]=i64(vals[i]??0,name+"."+k));return freeze(o);},
    Equals:(a,b)=>{if(!isObj(a)||!isObj(b))throw Error("Expected "+name);return keys.every(k=>i64(a[k],name+"."+k)===i64(b[k],name+"."+k));}
  });
  const CDateTime=opaque("CDateTime",["unk00"]),CGUID=opaque("CGUID",["unk00","unk08"]),CRUID=opaque("CRUID",["unk00"]),
    CRUIDRef=opaque("CRUIDRef",["unk00"]),EditorObjectID=opaque("EditorObjectID",["unk00","unk08","unk10","unk18"]);
  // ---- Math (float storage, each operation rounded to float like C++ float arithmetic) ----
  const F=Math.fround;
  const flt=(v,name)=>{if(typeof v!=="number"||!Number.isFinite(v)||!Number.isFinite(F(v)))throw Error("Invalid "+name);return F(v);};
  const mk=(name,keys,defs)=>(...vals)=>{const o={};keys.forEach((k,i)=>o[k]=flt(vals[i]??defs[i],name+"."+k));return freeze(o);};
  const from=(name,keys)=>v=>{if(!isObj(v))throw Error("Expected "+name);const o={};for(const k of keys)o[k]=flt(v[k],name+"."+k);return o;};
  const V2=mk("Vector2",["X","Y"],[0,0]),V3=mk("Vector3",["X","Y","Z"],[0,0,0]),V4=mk("Vector4",["X","Y","Z","W"],[0,0,0,0]);
  const Q=mk("Quaternion",["i","j","k","r"],[0,0,0,1]),EA=mk("EulerAngles",["Roll","Pitch","Yaw"],[0,0,0]);
  const r2=from("Vector2",["X","Y"]),r3=from("Vector3",["X","Y","Z"]),r4=from("Vector4",["X","Y","Z","W"]),rq=from("Quaternion",["i","j","k","r"]),re=from("EulerAngles",["Roll","Pitch","Yaw"]);
  const sum=(...xs)=>xs.reduce((a,x)=>F(a+x));
  const vecOps=(read,make,keys)=>{
    const map2=(a,b,f)=>{a=read(a);b=read(b);return make(...keys.map(k=>F(f(a[k],b[k]))));};
    const dot=(a,b)=>{a=read(a);b=read(b);return sum(...keys.map(k=>F(a[k]*b[k])));};
    const mag=a=>F(Math.sqrt(dot(a,a)));
    const scale=(a,s)=>{a=read(a);s=flt(s,"scalar");return make(...keys.map(k=>F(a[k]*s)));};
    return {Create:make,Add:(a,b)=>map2(a,b,(x,y)=>x+y),Sub:(a,b)=>map2(a,b,(x,y)=>x-y),Mul:(a,b)=>map2(a,b,(x,y)=>x*y),
      Neg:a=>{a=read(a);return make(...keys.map(k=>-a[k]));},Scale:scale,Dot:dot,Magnitude:mag,Length:mag,
      Distance:(a,b)=>mag(map2(a,b,(x,y)=>x-y)),
      Normalize:a=>{const m=mag(a);if(m===0)return make(...keys.map(k=>read(a)[k]));return scale(a,F(1/m));},
      Equals:(a,b)=>{a=read(a);b=read(b);return keys.every(k=>a[k]===b[k]);},
      Min:(a,b)=>map2(a,b,(x,y)=>y<x?y:x),Max:(a,b)=>map2(a,b,(x,y)=>x<y?y:x)}; // std::min/std::max operand selection
  };
  const cross3=(a,b)=>[F(F(a.Y*b.Z)-F(a.Z*b.Y)),F(F(a.Z*b.X)-F(a.X*b.Z)),F(F(a.X*b.Y)-F(a.Y*b.X))];
  const Vec2=freeze(Object.assign(vecOps(r2,V2,["X","Y"]),{Cross:(a,b)=>{a=r2(a);b=r2(b);return F(F(a.X*b.Y)-F(a.Y*b.X));}}));
  const Vec3=freeze(Object.assign(vecOps(r3,V3,["X","Y","Z"]),{Cross:(a,b)=>V3(...cross3(r3(a),r3(b)))}));
  const v4base=vecOps(r4,V4,["X","Y","Z","W"]);
  const Vec4=freeze(Object.assign(v4base,{
    Cross:(a,b)=>V4(...cross3(r4(a),r4(b)),0),
    // operator/(float) and operator/(const Vector4&) (component-wise). Division by zero yields +-Infinity/NaN as IEEE float does and is rejected.
    Div:(a,s)=>{a=r4(a);const d=typeof s==="number"?(f=>({X:f,Y:f,Z:f,W:f}))(flt(s,"scalar")):r4(s);return V4(F(a.X/d.X),F(a.Y/d.Y),F(a.Z/d.Z),F(a.W/d.W));},
    Normalized:a=>{const m=v4base.Magnitude(a);return m!==0?Vec4.Div(a,m):V4(...Object.values(r4(a)));},
    FromVector3:(v,w=1)=>{v=r3(v);return V4(v.X,v.Y,v.Z,w);},
    AsVector3:a=>{a=r4(a);return V3(a.X,a.Y,a.Z);}
  }));
  const qmul=(a,b)=>[sum(F(a.r*b.i),F(a.i*b.r),F(a.j*b.k),F(-F(a.k*b.j))),sum(F(a.r*b.j),F(a.j*b.r),F(a.k*b.i),F(-F(a.i*b.k))),
    sum(F(a.r*b.k),F(a.k*b.r),F(a.i*b.j),F(-F(a.j*b.i))),sum(F(a.r*b.r),F(-F(a.i*b.i)),F(-F(a.j*b.j)),F(-F(a.k*b.k)))];
  const qscale=(q,s)=>Q(F(q.i*s),F(q.j*s),F(q.k*s),F(q.r*s));
  const qmag2=q=>sum(F(q.i*q.i),F(q.j*q.j),F(q.k*q.k),F(q.r*q.r));
  const qnorm=q=>{const m=F(Math.sqrt(qmag2(q)));return m!==0?qscale(q,F(1/m)):Q(q.i,q.j,q.k,q.r);};
  const DEG=Math.PI/180;
  const Quat=freeze({
    Create:Q,Identity:()=>Q(0,0,0,1),
    Multiply:(a,b)=>Q(...qmul(rq(a),rq(b))),
    Conjugate:q=>{q=rq(q);return Q(-q.i,-q.j,-q.k,q.r);},
    MagnitudeSquared:q=>qmag2(rq(q)),Magnitude:q=>F(Math.sqrt(qmag2(rq(q)))),
    Normalize:q=>qnorm(rq(q)),Normalized:q=>qnorm(rq(q)),
    Inverse:q=>{q=rq(q);return qscale({i:-q.i,j:-q.j,k:-q.k,r:q.r},F(1/qmag2(q)));},
    Equals:(a,b)=>{a=rq(a);b=rq(b);return a.i===b.i&&a.j===b.j&&a.k===b.k&&a.r===b.r;},
    // Quaternion::Transform: t = 2*(q x v); v + t*q.W + (q x t), q normalized.
    Transform:(q,v)=>{const n=qnorm(rq(q)),qv={X:n.i,Y:n.j,Z:n.k},a=r4(v);
      const t=cross3(qv,a).map(x=>F(x*2)),tv={X:t[0],Y:t[1],Z:t[2]},c=cross3(qv,tv);
      // W: v.W + t.W*q.W + 0.f with t.W = 0.f*2 (Vector4::Cross sets W to 0.f); kept as an expression for exact signed zeros.
      return V4(sum(a.X,F(t[0]*n.r),c[0]),sum(a.Y,F(t[1]*n.r),c[1]),sum(a.Z,F(t[2]*n.r),c[2]),sum(a.W,F(0*n.r),0));},
    AxisX:q=>{const {i,j,k,r}=rq(q);return V3(F(1-F(2*F(F(j*j)+F(k*k)))),F(2*F(F(i*j)+F(r*k))),F(2*F(F(i*k)-F(r*j))));},
    AxisY:q=>{const {i,j,k,r}=rq(q);return V3(F(2*F(F(i*j)-F(r*k))),F(1-F(2*F(F(i*i)+F(k*k)))),F(2*F(F(j*k)+F(r*i))));},
    AxisZ:q=>{const {i,j,k,r}=rq(q);return V3(F(2*F(F(i*k)+F(r*j))),F(2*F(F(j*k)-F(r*i))),F(1-F(2*F(F(i*i)+F(j*j)))));},
    // Port convention (not in the SDK): degrees, Z-up, q = Rz(Yaw) * Rx(Pitch) * Ry(Roll), computed in double then stored as float.
    FromEuler:e=>{e=re(e);const h=x=>[Math.sin(x*DEG/2),Math.cos(x*DEG/2)];const [sy,cy]=h(e.Yaw),[sp,cp]=h(e.Pitch),[sr,cr]=h(e.Roll);
      const m=(a,b)=>({i:a.r*b.i+a.i*b.r+a.j*b.k-a.k*b.j,j:a.r*b.j+a.j*b.r+a.k*b.i-a.i*b.k,k:a.r*b.k+a.k*b.r+a.i*b.j-a.j*b.i,r:a.r*b.r-a.i*b.i-a.j*b.j-a.k*b.k});
      const q=m(m({i:0,j:0,k:sy,r:cy},{i:sp,j:0,k:0,r:cp}),{i:0,j:sr,k:0,r:cr});return Q(q.i,q.j,q.k,q.r);},
    ToEuler:q=>{let {i:x,j:y,k:z,r:w}=rq(q);const n=Math.hypot(x,y,z,w);if(n===0)throw Error("Invalid Quaternion");x/=n;y/=n;z/=n;w/=n;
      const r21=Math.max(-1,Math.min(1,2*(y*z+w*x))),pitch=Math.asin(r21);let yaw,roll;
      if(Math.abs(r21)>0.9999999){roll=0;yaw=Math.atan2(2*(x*y+w*z),1-2*(y*y+z*z));}
      else{yaw=Math.atan2(-2*(x*y-w*z),1-2*(x*x+z*z));roll=Math.atan2(-2*(x*z-w*y),1-2*(x*x+y*y));}
      return EA(roll/DEG,pitch/DEG,yaw/DEG);}
  });
  const EulerAngles=freeze({Create:EA,Equals:(a,b)=>{a=re(a);b=re(b);return a.Roll===b.Roll&&a.Pitch===b.Pitch&&a.Yaw===b.Yaw;}});
  // Transform.hpp: position is a Vector4 with W forced to 0.
  const posOf=p=>{if(!isObj(p))throw Error("Expected position");return own(p,"W")?r4(p):Object.assign(r3(p),{W:0});};
  const mkT=(p,o)=>{p=posOf(p);o=rq(o);return freeze({position:V4(p.X,p.Y,p.Z,0),orientation:Q(o.i,o.j,o.k,o.r)});};
  const rt=t=>{if(!isObj(t))throw Error("Expected Transform");return mkT(t.position,t.orientation);};
  const Transform=freeze({
    Create:(position={X:0,Y:0,Z:0,W:0},orientation={i:0,j:0,k:0,r:1})=>mkT(position,orientation),
    Multiply:(a,b)=>{a=rt(a);b=rt(b);return mkT(Vec4.Add(Quat.Transform(b.orientation,a.position),b.position),Quat.Normalized(Quat.Multiply(b.orientation,a.orientation)));},
    Inverse:t=>{t=rt(t);const inv=Quat.Conjugate(t.orientation);return mkT(Quat.Transform(inv,Vec4.Neg(t.position)),inv);},
    Equals:(a,b)=>{a=rt(a);b=rt(b);return Vec4.Equals(a.position,b.position)&&Quat.Equals(a.orientation,b.orientation);}
  });
  const mkBox=(mn,mx)=>freeze({Min:Vec4.Create(...Object.values(r4(mn))),Max:Vec4.Create(...Object.values(r4(mx)))});
  const rb=b=>{if(!isObj(b))throw Error("Expected Box");return mkBox(b.Min,b.Max);};
  const Box=freeze({
    Create:(mn=V4(),mx=V4())=>mkBox(mn,mx),
    FromCenter:(c,h)=>{h=flt(h,"halfExtents");const e=V4(h,h,h,0);return mkBox(Vec4.Sub(c,e),Vec4.Add(c,e));},
    Union:(a,b)=>{a=rb(a);b=rb(b);return mkBox(Vec4.Min(a.Min,b.Min),Vec4.Max(a.Max,b.Max));},
    Translate:(b,p)=>{b=rb(b);return mkBox(Vec4.Add(b.Min,p),Vec4.Add(b.Max,p));},
    Sub:(b,p)=>{b=rb(b);return mkBox(Vec4.Sub(b.Min,p),Vec4.Sub(b.Max,p));},
    // operator*(const Quaternion&): AABB of the rotated box from normalized-quaternion axes; Vector3 results widen to Vector4 with W = 1.
    Rotate:(b,q)=>{b=rb(b);const rn=Quat.Normalized(q),ax=[Quat.AxisX(rn),Quat.AxisY(rn),Quat.AxisZ(rn)];
      const lo=[],hi=[];["X","Y","Z"].forEach((k,i)=>{const p1=Vec3.Scale(ax[i],b.Min[k]),p2=Vec3.Scale(ax[i],b.Max[k]);lo.push(Vec3.Min(p1,p2));hi.push(Vec3.Max(p1,p2));});
      const pMin=Vec3.Add(Vec3.Add(lo[0],lo[1]),lo[2]),pMax=Vec3.Add(Vec3.Add(hi[0],hi[1]),hi[2]);
      return mkBox(Vec4.FromVector3(pMin,1),Vec4.FromVector3(pMax,1));},
    Scale:(b,s)=>{b=rb(b);return typeof s==="number"?mkBox(Vec4.Scale(b.Min,s),Vec4.Scale(b.Max,s)):mkBox(Vec4.Mul(b.Min,s),Vec4.Mul(b.Max,s));},
    GetCenter:b=>{b=rb(b);return Vec4.Scale(Vec4.Add(b.Max,b.Min),0.5);},
    GetExtents:b=>{b=rb(b);return Vec4.Scale(Vec4.Sub(b.Max,b.Min),0.5);},
    GetSize:b=>{b=rb(b);return Vec4.Sub(b.Max,b.Min);},
    IsZeroSize:b=>{b=rb(b);return Vec4.Equals(b.Max,b.Min);},
    IsValid:b=>{b=rb(b);return b.Max.X>=b.Min.X&&b.Max.Y>=b.Min.Y&&b.Max.Z>=b.Min.Z;},
    // Port helper (not in Box.hpp): inclusive X/Y/Z containment; W ignored.
    Contains:(b,p)=>{b=rb(b);p=own(p||{},"W")?r4(p):r3(p);return ["X","Y","Z"].every(k=>p[k]>=b.Min[k]&&p[k]<=b.Max[k]);},
    Equals:(a,b)=>{a=rb(a);b=rb(b);return Vec4.Equals(a.Min,b.Min)&&Vec4.Equals(a.Max,b.Max);}
  });
  // Upstream PascalCase/upper fields <-> core.js builtinStructs transport fields.
  const transportMap=freeze({Vector2:[["X","x"],["Y","y"]],Vector3:[["X","x"],["Y","y"],["Z","z"]],Vector4:[["X","x"],["Y","y"],["Z","z"],["W","w"]],
    Quaternion:[["i","i"],["j","j"],["k","k"],["r","r"]],EulerAngles:[["Roll","roll"],["Pitch","pitch"],["Yaw","yaw"]]});
  const conv=(type,v,dir)=>{if(!own(transportMap,type))throw Error("Unknown transport type: "+type);if(!isObj(v))throw Error("Expected "+type);
    const o={};for(const p of transportMap[type])o[p[1-dir]]=flt(v[p[dir]],type+"."+p[dir]);return freeze(o);};
  const ToTransport=(type,v)=>conv(type,v,0),FromTransport=(type,v)=>conv(type,v,1);
  // ---- WorldPosition / FixedPoint (WorldPosition.hpp, Generated/FixedPoint.hpp) ----
  // static_cast<int32_t>(float * (2 << 16)): float product, truncation toward zero; out-of-range is UB upstream, rejected here.
  const SCALE=2<<16;
  const fixed=(f,name)=>{const x=Math.trunc(F(F(f)*SCALE));if(x<-2147483648||x>2147483647)throw Error("Out of range "+name);return freeze({Bits:x|0});};
  const bits=(v,name)=>{if(!isObj(v))throw Error("Expected FixedPoint");return int(v.Bits,-2147483648,2147483647,name);};
  const rw=w=>{if(!isObj(w))throw Error("Expected WorldPosition");return [bits(w.x,"x.Bits"),bits(w.y,"y.Bits"),bits(w.z,"z.Bits")];};
  const WorldPosition=freeze({
    Scale:SCALE,
    Create:(x=0,y=0,z=0)=>freeze({x:freeze({Bits:int(x,-2147483648,2147483647,"x.Bits")}),y:freeze({Bits:int(y,-2147483648,2147483647,"y.Bits")}),z:freeze({Bits:int(z,-2147483648,2147483647,"z.Bits")})}),
    FromVector3:v=>{v=r3(v);return freeze({x:fixed(v.X,"X"),y:fixed(v.Y,"Y"),z:fixed(v.Z,"Z")});},
    FromVector4:v=>{v=r4(v);return freeze({x:fixed(v.X,"X"),y:fixed(v.Y,"Y"),z:fixed(v.Z,"Z")});},
    ToVector3:w=>V3(...rw(w).map(b=>F(F(b)/SCALE))),
    ToVector4:w=>V4(...rw(w).map(b=>F(F(b)/SCALE)),0)
  });
  // ---- GameTime (GameTime.hpp, GameTime-inl.hpp): uint32 seconds, uint32 wrap-around arithmetic ----
  const DAY=86400,HOUR=3600,MIN=60;
  const gsec=t=>{if(!isObj(t))throw Error("Expected GameTime");return uint(t.seconds,U32,"GameTime.seconds");};
  const gt=s=>freeze({seconds:s>>>0});
  const addMul=(s,n,unit,name)=>gt((s+(Math.imul(uint(n,U32,name),unit)>>>0))>>>0);
  const setTime=(d,h,m,s)=>addMul(addMul(addMul(addMul(0,d,DAY,"day").seconds,h,HOUR,"hour").seconds,m,MIN,"minute").seconds,s,1,"second");
  const pad=n=>(n<10?"0":"")+n;
  const GameTime=freeze({
    OneSecond:1,OneMinute:MIN,OneHour:HOUR,OneDay:DAY,
    Create:(seconds=0)=>gt(uint(seconds,U32,"GameTime.seconds")),
    FromHMS:(h,m,s)=>setTime(0,h,m,s),
    FromDHMS:(d,h,m,s)=>setTime(d,h,m,s),
    ToSeconds:gsec,
    GetDay:t=>Math.floor(gsec(t)/DAY),GetHour:t=>Math.floor((gsec(t)%DAY)/HOUR),GetMinute:t=>Math.floor((gsec(t)%HOUR)/MIN),GetSecond:t=>gsec(t)%MIN,
    AddDays:(t,n)=>addMul(gsec(t),n,DAY,"days"),AddHours:(t,n)=>addMul(gsec(t),n,HOUR,"hours"),
    AddMinutes:(t,n)=>addMul(gsec(t),n,MIN,"minutes"),AddSeconds:(t,n)=>addMul(gsec(t),n,1,"seconds"),
    SetDay:(t,d)=>{gsec(t);return setTime(d,GameTime.GetHour(t),GameTime.GetMinute(t),GameTime.GetSecond(t));},
    SetHour:(t,h)=>{gsec(t);return setTime(GameTime.GetDay(t),h,GameTime.GetMinute(t),GameTime.GetSecond(t));},
    SetMinute:(t,m)=>{gsec(t);return setTime(GameTime.GetDay(t),GameTime.GetHour(t),m,GameTime.GetSecond(t));},
    SetSecond:(t,s)=>{gsec(t);return setTime(GameTime.GetDay(t),GameTime.GetHour(t),GameTime.GetMinute(t),s);},
    SetTime:(d,h,m,s)=>setTime(d,h,m,s),
    // "D HH:MM:SS" as std::setfill('0') << std::setw(2) in GameTime::ToString.
    ToString:t=>GameTime.GetDay(t)+" "+pad(GameTime.GetHour(t))+":"+pad(GameTime.GetMinute(t))+":"+pad(GameTime.GetSecond(t)),
    Compare:(a,b)=>Math.sign(gsec(a)-gsec(b)),Equals:(a,b)=>gsec(a)===gsec(b)
  });
  // ---- EngineTime (EngineTime.hpp): uint64 QueryPerformanceCounter ticks ----
  const eticks=t=>{if(!isObj(t))throw Error("Expected EngineTime");return u64(t.ticks,"EngineTime.ticks");};
  const EngineTime=freeze({
    Create:(ticks=0)=>freeze({ticks:u64(ticks,"EngineTime.ticks")}),
    Add:(t,ticks)=>freeze({ticks:decimal(add64(limbs(eticks(t)),limbs(isObj(ticks)?eticks(ticks):u64(ticks,"ticks"))))}),
    Compare:(a,b)=>cmpDecimal(eticks(a),eticks(b)),
    Equals:(a,b)=>eticks(a)===eticks(b),
    // Frequency must come from the caller; no QPC frequency is assumed.
    ToSeconds:(t,qpcFrequency)=>{if(!Number.isSafeInteger(qpcFrequency)||qpcFrequency<=0)throw Error("qpcFrequency must be a positive integer");return toNumber(limbs(eticks(t)))/qpcFrequency;}
  });
  // ---- Physics value shapes (physicsTraceResult.hpp, physicsFilterData.hpp). Tracing itself is unavailable. ----
  const mask=(v,name)=>{v=v??{};if(!isObj(v))throw Error("Expected "+name);return freeze({mask1:u64(v.mask1??0,name+".mask1"),mask2:u64(v.mask2??0,name+".mask2")});};
  const PhysicsTrace=freeze({
    ProxyType,SimulationType,
    TraceResult:(f={})=>{if(!isObj(f))throw Error("Expected TraceResult");return freeze({
      position:V3(...Object.values(r3(f.position??{X:0,Y:0,Z:0}))),normal:V3(...Object.values(r3(f.normal??{X:0,Y:0,Z:0}))),
      material:u64(f.material??0,"TraceResult.material"),transform:f.transform===undefined?Transform.Create():rt(f.transform),
      unk40:u64(f.unk40??0,"TraceResult.unk40"),proxyID:uint(f.proxyID??0,U32,"TraceResult.proxyID"),actorIndex:uint(f.actorIndex??0,U32,"TraceResult.actorIndex"),
      shapeIndex:uint(f.shapeIndex??0,U32,"TraceResult.shapeIndex"),distance:flt(f.distance??0,"TraceResult.distance"),flags:uint(f.flags??0,U8,"TraceResult.flags"),
      proxyType:enumValue(ProxyType,f.proxyType??0,"TraceResult.proxyType"),simulationType:enumValue(SimulationType,f.simulationType??0,"TraceResult.simulationType")});},
    // customFilterData is Handle<CustomFilterData>; only an empty handle (null) is representable as a value.
    FilterData:(f={})=>{if(!isObj(f))throw Error("Expected FilterData");if(f.customFilterData!=null)throw Error("FilterData.customFilterData: native handles are not representable");
      return freeze({queryFilter:mask(f.queryFilter,"queryFilter"),simulationFilter:mask(f.simulationFilter,"simulationFilter"),preset:u64(f.preset??0,"FilterData.preset"),customFilterData:null});},
    Trace(){throw Error("Physics trace unavailable: CyberMP documents no physics query API");}
  });
  // ---- Utils.hpp AlignUp/AlignDown on non-negative safe integers; alignment must be a power of two ----
  const IsPowerOfTwo=v=>Number.isSafeInteger(v)&&v>0&&2**Math.round(Math.log2(v))===v;
  const align=(n,a)=>{if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid value");if(!IsPowerOfTwo(a))throw Error("Alignment must be a power of two");return a;};
  const AlignDown=(n,a)=>{align(n,a);return n-n%a;};
  const AlignUp=(n,a)=>{align(n,a);if(!Number.isSafeInteger(n+(a-1)))throw Error("AlignUp overflow");return AlignDown(n+(a-1),a);};
  return freeze({
    ApiVersion,SdkVersion,SemVerPrerelease,SEMVER,SEMVER_EX,FILEVER,
    FormatSemVer,FormatFileVer,SemVerOps,PrereleaseOps,FileVerOps,SemVerOpsRaw,PrereleaseOpsRaw,
    CompareSemVerRaw,CompareSemVerPrereleaseRaw,CompareFileVerRaw,
    RuntimeVersions,RuntimeVersionList,IsRuntimeIndependent,FindRuntimeByPatch,FindRuntimeByFileVer,
    EMainReason,EGameStateType,ERTTIType,EEngineState,
    EntityID,PersistentID,TweakDBID,ItemID,CDateTime,CGUID,CRUID,CRUIDRef,EditorObjectID,
    Vector2:Vec2,Vector3:Vec3,Vector4:Vec4,Vec2,Vec3,Vec4,Quaternion:Quat,Quat,EulerAngles,Transform,Box,
    ToTransport,FromTransport,WorldPosition,GameTime,EngineTime,PhysicsTrace,
    AlignUp,AlignDown,IsPowerOfTwo
  });
}
