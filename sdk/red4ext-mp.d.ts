export type Stage = "onTweak" | "onInit" | "onGameLoaded";
export type MainReason = 0 | 1;
export type GameState = 0 | 1 | 2 | 3;
export interface GameStateCallbacks<UpdateResult = boolean | void> {
  OnEnter?(): void;
  /** During initialization only false requests another tick. Running ignores the return value. */
  OnUpdate?(): UpdateResult;
  OnExit?(): void;
}
export type Capability = keyof Capabilities;
export interface Capabilities {binaryAbi:false;addressHooks:false;engineTypeRegistration:false;compiledAssets:true;namedHooks:boolean;nativeTypes:boolean;gameLifecycle:boolean;runningTicks:boolean;tweakDB:boolean;rpc:boolean;services:true;localRTTI:true;typedValues:true;entityBridge:boolean;typedEvents:true;stateReplication:boolean;persistentState:boolean;entityComponents:boolean;
 /** v0.2.0: game natives (client), see Natives.GameNativesCapabilities. */
 gameCalls:boolean;scriptGameInstance:boolean;variants:boolean;nativeFunctionBinding:boolean;systemUpdate:boolean;launchParameters:boolean;
 /** Always false at registration: the game version is known only after onGameLoaded (diagnostics().gameVersion). */
 gameVersion:false;
 hashing:boolean;bigint:boolean;sdkValues:true;containers:boolean;weakRefs:boolean;nativeEnums:boolean;rttiSystem:boolean;
 jobs:boolean;serverTicks:boolean;serverGameStates:boolean;fileLogs:boolean;fileStreams:boolean}
export interface Dependency {id:string;minVersion?:string;maxVersionExclusive?:string}
/** RED4ext v1 PluginInfo plus MP fields. sdk/runtime/name/author are optional for MP compatibility (a warning is logged).
 * runtime: a game FileVer, or "independent" (default). On the server only "independent" loads. */
export interface PluginInfo { id:string; name?:string; author?:string; version:string; sdk?:string|SemVer; runtime?:FileVer|"independent"; dependencies?:(string|Dependency)[]; minRuntimeVersion?:string; requiresCapabilities?:Capability[]; side?:"client"|"server" }
export interface Prerelease {type:0|1|2|3;number:number}
export interface SemVer {major:number;minor:number;patch:number;prerelease:Prerelease}
export interface FileVer {major:number;minor:number;build:number;revision:number}
export interface Versions {
 CreateSemVer(major:number,minor:number,patch:number,type?:0|1|2|3,number?:number):Readonly<SemVer>;
 ParseSemVer(version:string):Readonly<SemVer>;
 CompareSemVer(a:string|SemVer,b:string|SemVer):number;
 CompareSemVerPrerelease(a:Prerelease,b:Prerelease):number;
 CompareRelease(a:string|SemVer,b:string|SemVer):number;
 CreateFileVer(major:number,minor:number,build:number,revision:number):Readonly<FileVer>;
 CompareFileVer(a:FileVer,b:FileVer):number;
}
/** Supports is optional (API 1 is assumed, with a warning); it may return 0 (RED4EXT_API_VERSION_1_COMPAT_0) or 1.
 * Query may return the info or fill the draft it receives. Main is optional, as upstream. A static id lets
 * plugins.ignored skip the module before Supports/Query run. */
export interface Plugin { id?:string; Query(info?:Partial<PluginInfo>):PluginInfo|void; Supports?():0|1; Main?(handle:string,reason:MainReason,sdk:Sdk):boolean|void }
export interface RuntimeInfo {side:"client"|"server";host:"CyberMP";version:string;gameVersion:Natives.GameVersionInfo|null;gameVersionStatus:"unresolved"|"resolved"|"failed"|"unavailable"}
export interface HookTarget {className:string;methodName:string;mode:"before"|"after"|"override"}
/** Out-holder for the v1 "original" trampoline (override only); call is usable only while the detour runs, null after Detach. */
export interface HookOriginal {call:((...args:any[])=>any)|null}
export interface JobsAPI {
  /** A JobQueue on the documented scheduler (client: one-shot mp.setTick, server: setTimeout). Stopped at plugin unload. Max 32. */
  CreateQueue(handle:string,options?:{group?:Containers.JobGroup;params?:Containers.JobParamSet}):Containers.JobQueue;
}
export type EntityKind = "player"|"vehicle"|"ped"|"object";
export interface NetworkEntityRef {kind:EntityKind;netId:number}
export interface TypedValue {type:string;value:unknown}
export interface LocalRTTI {
  scope:"mp-local";
  RegisterStruct(name:string,fields:Record<string,string>):string;
  GetType(name:string):{name:string;kind:"scalar"|"struct"|"array";fields?:Record<string,string>;element?:string};
  ListTypes():string[];
  Validate(name:string,value:unknown):boolean;
  Encode(name:string,value:unknown):TypedValue;
  Decode(name:string,envelope:unknown):unknown;
  RegisterFunction(name:string,signature:{args:string[];returns:string},fn:(...args:any[])=>unknown):string;
  Execute(name:string,...args:unknown[]):unknown;
}
export interface EntityBridge {
  Ref(kind:EntityKind,netId:number):NetworkEntityRef;
  FromGameId(kind:EntityKind,gameId:number):NetworkEntityRef|null;
  ToGameId(ref:NetworkEntityRef):number|null;
  ResolveServer(ref:NetworkEntityRef):unknown|null;
  GetLocalPlayerRef():NetworkEntityRef;
}
export type StateSchema = Record<string,string>;
export type StateValue = Record<string,unknown>;
export interface StateUpdate {full:boolean;revision:number;changed:string[]}
export interface StateChannel {readonly id:string;Get():StateValue;Patch(patch:StateValue):number}
export interface StateWatch {readonly id:string;Get():StateValue|null;Sync():Promise<StateValue>;Poll(ms?:number):()=>void;Stop():boolean}
export interface StateAPI {
  Define(name:string,options:{version:string;persist?:boolean;schema:StateSchema;initial:StateValue;authorize:(player:{id:number;[key:string]:unknown})=>boolean}):StateChannel;
  Watch(id:string,options:{version:string;schema:StateSchema},listener:(value:StateValue|null,update:StateUpdate)=>void):StateWatch;
}
export interface TypedEvents {
  Declare(name:string,type:string):string;
  Subscribe(id:string,listener:(value:unknown)=>void):()=>boolean;
  Emit(name:string,value:unknown):void;
}
export interface ECSHandle {
  readonly kind: EntityKind;
  readonly netId: number;
  readonly generation: number;
}
export interface ComponentRegistry {
  Track(ref:NetworkEntityRef): ECSHandle|null;
  IsAlive(handle:ECSHandle): boolean;
  Define(name:string,type:string): string;
  Set(handle:ECSHandle,id:string,value:unknown): void;
  Get(handle:ECSHandle,id:string): unknown;
  Remove(handle:ECSHandle,id:string): boolean;
  Query(ids:readonly string[]): ECSHandle[];
  ForEach(ids:readonly string[],callback:(handle:ECSHandle,...values:unknown[])=>void): number;
}
export interface Sdk {
  readonly ecs: Readonly<ComponentRegistry>|null;
  apiVersion:1; version:string; side:"client"|"server";
  /** v0.1 contract, unchanged: always "CyberMP" (same value as `host`). The upstream v1 Sdk::runtime value is `runtimeVersion`. */
  readonly runtime:"CyberMP";
  /** Equivalent of upstream v1 Sdk::runtime (const SemVer*): product version of the running game (Runtime.hpp rule,
   * 2.50 -> 2.5.0), resolved after onGameLoaded on the client through the host-gated game-version probe; null before,
   * when the probe fails, for hotfix builds and on the server. */
  readonly runtimeVersion:Readonly<SemVer>|null;
  /** MP extra: FileVer of the running game (what PluginInfo.runtime is compared with); same lifetime as `runtimeVersion`. */
  readonly runtimeFileVer:Readonly<FileVer>|null;
  readonly host:"CyberMP";
  readonly runtimeInfo:Readonly<RuntimeInfo>;
  /** Plain and W methods log literal text. F and WF take a printf format and JS values.
   * For exact 64-bit integer arguments use bigint or decimal strings. */
  logger:Record<string,(handle:string,message:unknown,...args:unknown[])=>void>;
  config:Readonly<Record<string,unknown>>;
  services:{register(name:string,callback:(...args:any[])=>unknown):string;call(pluginId:string,name:string,...args:unknown[]):unknown};
  rpc:{register(name:string,options:{validate:(payload:any,ctx:any)=>boolean;authorize?:(ctx:any,payload:any)=>boolean|Promise<boolean>;handler:(payload:any,ctx:any)=>unknown|Promise<unknown>}):()=>boolean|void;call(method:string,payload:unknown,player?:{id:number;emit:(...args:any[])=>unknown}):Promise<unknown>};
  capabilities:Readonly<Capabilities>; versions:Readonly<Versions>; rtti:Readonly<LocalRTTI>; entities:Readonly<EntityBridge>; events:Readonly<TypedEvents>; state:Readonly<StateAPI>;
  gameStates: {
    readonly Type: Readonly<{BaseInitialization:0; Initialization:1; Running:2; Shutdown:3}>;
    on(stage:Stage, callback:()=>void):boolean;
    /** Client: v0.1 adapter on the CyberMP stages. Server: StateSystem port (Lifecycle.GameStateV1 semantics, setTimeout ticks). */
    Add(handle:string, type:2, state:GameStateCallbacks<void>):boolean;
    Add(handle:string, type:GameState, state:GameStateCallbacks|Lifecycle.GameStateV1):boolean;
  };
  hooking:{
    /** Returns a (truthy) token. original: writable holder, override only. Numeric targets throw (no address hooks). */
    Attach(handle:string,target:HookTarget,callback:(...args:any[])=>any,original?:HookOriginal):string;
    Attach(handle:string,target:number|bigint,callback?:unknown,original?:unknown):never;
    /** Token: releases that hook. Target: every hook of this plugin at className.methodName (mode optional); true if any. */
    Detach(handle:string,target:string|{className:string;methodName:string;mode?:"before"|"after"|"override"}):boolean;
    Detach(handle:string,target:number|bigint):never;
    ObserveBefore(cls:string,method:string,callback:(...args:any[])=>void):string;
    ObserveAfter(cls:string,method:string,callback:(...args:any[])=>void):string;
    Override(cls:string,method:string,callback:(...args:any[])=>any):string;
  };
  scripts:{annotationScope:"plugin-local";Add(handle:string,path:string):boolean;RegisterNeverRefType(name:string):boolean;RegisterMixedRefType(name:string):boolean;GetRegisteredType(name:string):"neverRef"|"mixedRef"|undefined;ListRegisteredTypes():{name:string;kind:"neverRef"|"mixedRef"}[];
    /** Global (upstream-shaped) ref type across plugins; "conflict" when registered as both. */
    GetGlobalRefType(name:string):"neverRef"|"mixedRef"|"conflict"|undefined;
    ListScripts():{plugin:string;path:string}[]};
  game:{
    GetPlayer():unknown;GetSingleton(name:string):unknown;ToVariant(value:unknown,type:string):unknown;FromVariant(value:unknown):unknown;
    hashes:Record<"toCname"|"fromCname"|"toResref"|"fromResref"|"toTweakdbid"|"fromTweakdbid",(input:string)=>string>;
    TweakDB:{GetFlat(key:string):unknown;GetRecord(key:string):unknown;GetRecords(key:string):unknown[];Query(key:string):string[];SetFlat(key:string,value:unknown):boolean;SetFlats(key:string,values:unknown[]):boolean;SetFlatNoUpdate(key:string,value:unknown):boolean;Update(key:string):boolean;UpdateRecord(key:string):boolean;CreateRecord(key:string,type:string):boolean};
  };
  readonly hashing:Readonly<Hashing.HashingApi & {namePool:Readonly<Hashing.NamePool>}>|null;
  readonly values:Readonly<Values.SdkValues>;
  readonly containers:Readonly<Omit<Containers.Containers,"createJobQueue"|"createFileStreamFactory">>|null;
  readonly jobs:Readonly<JobsAPI>;
  readonly rttiSystem:Readonly<Rtti.RttiSystem>|null;
  readonly natives:Readonly<Natives.GameNativesApi>|null;
  readonly nativeEnums:Readonly<NativeEnums.NativeEnums>|null;
  /** Server only, per plugin (<data>/streams/<id>); null on the client or without fs. */
  readonly fileStreams:Readonly<Containers.FileStreamFactory>|null;
  onDispose(callback:()=>void):void;
}

// ---- src/hashing.js (sdk.hashing) ----
export declare namespace Hashing {
  // sdk.hashing: exact RED4ext.SDK hashing and ID value types (src/hashing.js).
  /** Canonical unsigned decimal string of a uint64 ("0".."18446744073709551615"). */
  export type U64String = string;
  export type U64Input = bigint | U64String | number;
  export type HashInput = string | Uint8Array | readonly number[];
  export interface CharOptions { /** Reproduce MSVC `const char*` sign extension for bytes >= 0x80. */ signedChar?: boolean }
  export interface CNameApi {
    Hash(name: HashInput): U64String;
    HashBig(name: HashInput): bigint;
    IsNone(v: U64Input | {hash: U64Input}): boolean;
    Equals(a: U64Input | {hash: U64Input}, b: U64Input | {hash: U64Input}): boolean;
    ToU64(v: U64Input | {hash: U64Input}): U64String;
    MapHash(v: U64Input | {hash: U64Input}): number;
  }
  export interface NamePool {
    readonly capabilities: Readonly<{hostReverseLookup: boolean}>;
    Add(name: string): U64String;
    Get(hash: U64Input | {hash: U64Input}): string | null;
    Has(hash: U64Input | {hash: U64Input}): boolean;
    Size(): number;
    Clear(): void;
  }
  export interface NamePoolOptions {
    /** Client: mp.game.hashes (https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/). Server: null. */
    hostHashes?: {fromCname?(hash: string): unknown} | null;
    limit?: number;
  }
  export interface TweakDBIDValue { readonly hash: number; readonly length: number; readonly tdbOffset: number; readonly value: U64String }
  export type TweakDBIDInput = U64Input | {hash: number; length: number; tdbOffset?: number};
  export interface TweakDBIDApi {
    FromName(name: HashInput): Readonly<TweakDBIDValue>;
    Append(base: TweakDBIDInput, suffix: HashInput): Readonly<TweakDBIDValue>;
    FromU64(v: TweakDBIDInput): Readonly<TweakDBIDValue>;
    ToU64(id: TweakDBIDInput): U64String;
    ToU64Big(id: TweakDBIDInput): bigint;
    HasTDBOffset(id: TweakDBIDInput): boolean;
    ToTDBOffset(id: TweakDBIDInput): number;
    SetTDBOffset(id: TweakDBIDInput, offset: number): Readonly<TweakDBIDValue>;
    IsValid(id: TweakDBIDInput): boolean;
    Compare(a: TweakDBIDInput, b: TweakDBIDInput): -1 | 0 | 1;
    Equals(a: TweakDBIDInput, b: TweakDBIDInput): boolean;
  }
  export interface GlobalNodeRefValue { readonly hash: U64String; IsValid(): boolean; IsEmpty(): boolean; Equals(o: string | U64Input | {hash: U64Input}): boolean }
  export interface NodeRefApi {
    Hash(path: HashInput, options?: CharOptions): U64String;
    HashBig(path: HashInput, options?: CharOptions): bigint;
    readonly GlobalRoot: U64String;
    readonly RelativeRoot: U64String;
    GlobalNodeRef(pathOrHash: string | U64Input | {hash: U64Input}): Readonly<GlobalNodeRefValue>;
    GlobalNodeID(pathOrHash: string | U64Input | {hash: U64Input}): Readonly<GlobalNodeRefValue>;
    Equals(a: string | U64Input, b: string | U64Input): boolean;
  }
  export interface ResourcePathApi {
    Sanitize(path: HashInput, length?: number): string;
    SanitizeBytes(path: HashInput, length?: number): number[];
    HashSanitized(path: HashInput, length?: number, options?: CharOptions): U64String;
    HashSanitizedBig(path: HashInput, length?: number, options?: CharOptions): bigint;
    Hash(path: HashInput, length?: number, options?: CharOptions): U64String;
    Equals(a: string | U64Input, b: string | U64Input): boolean;
  }
  export interface ResourceReferenceValue {
    readonly path: U64String;
    readonly async: boolean;
    IsEmpty(): boolean; IsLoaded(): false; IsFailed(): false;
    /** Always throws: no documented archive resource API on CyberMP. */
    Load(): never; LoadAsync(): never; Fetch(): never; Get(): never; Resolve(): never;
    Reset(): Readonly<ResourceReferenceValue>;
    Equals(o: string | U64Input | {path: U64Input}): boolean;
  }
  export type TagInput = string | bigint | number | {hash: U64Input};
  export interface TagListValue {
    Add(v: TagInput | TagInput[] | TagListValue): void;
    Contains(v: TagInput | TagInput[] | TagListValue): boolean;
    Remove(v: TagInput | TagInput[] | TagListValue): void;
    Clear(): void; IsEmpty(): boolean; Size(): number; ToArray(): U64String[];
  }
  export type ParityKind = "cname" | "tweakdbid" | "resref";
  export type ParityHost =
    | {cname?(s: string): unknown; tweakdbid?(s: string): unknown; resref?(s: string): unknown}          // server mp.hashes
    | {toCname?(s: string): unknown; toTweakdbid?(s: string): unknown; toResref?(s: string): unknown};  // client mp.game.hashes
  export type ParityResult =
    | {available: false; missing: string[]}
    | {available: true; checked: number; mismatches: {kind: ParityKind; input: string; local: U64String; host: string | null; error?: string}[]};
  export interface HashingApi {
    readonly capabilities: Readonly<{bigint: boolean}>;
    Utf8(str: string): number[];
    ToHex(v: U64Input): string;
    FNV1a32(input: HashInput, seed?: number, options?: CharOptions): number;
    FNV1a64(input: HashInput, seed?: U64Input, options?: CharOptions): U64String;
    FNV1a64Big(input: HashInput, seed?: U64Input, options?: CharOptions): bigint;
    CRC32(input: HashInput, seed?: number): number;
    Murmur3_32(input: HashInput, seed?: number): number;
    CStringHash(input: HashInput, options?: CharOptions): number;
    readonly CName: Readonly<CNameApi>;
    createNamePool(options?: NamePoolOptions): Readonly<NamePool>;
    readonly TweakDBID: Readonly<TweakDBIDApi>;
    readonly NodeRef: Readonly<NodeRefApi>;
    readonly ResourcePath: Readonly<ResourcePathApi>;
    ResourceReference(path?: string | U64Input | {path: U64Input} | null, options?: {async?: boolean}): Readonly<ResourceReferenceValue>;
    TagList(initial?: TagInput[] | TagListValue): Readonly<TagListValue>;
    VerifyHostParity(host: ParityHost | null, samples: {kind: ParityKind; input: string}[] | Partial<Record<ParityKind, string[]>>): ParityResult;
  }
}

// ---- src/sdk-values.js (sdk.values) ----
export declare namespace Values {
  // Types for src/sdk-values.js (createSdkValues). Pure values; 64-bit integers are canonical decimal strings.
  export type U64 = string;
  export type I64 = string;
  export type U64Input = string | number;
  export type I64Input = string | number;
  export interface SemVerPrereleaseInfo { type: number; number: number }
  export interface SemVer { major: number; minor: number; patch: number; prerelease: SemVerPrereleaseInfo }
  export interface FileVer { major: number; minor: number; build: number; revision: number }
  export interface RuntimeVersionEntry { key: string; label: string; macro: string; fileVer: Readonly<FileVer> }
  export interface CompareOps<T> { Lt(a: T, b: T): boolean; Le(a: T, b: T): boolean; Gt(a: T, b: T): boolean; Ge(a: T, b: T): boolean; Eq(a: T, b: T): boolean; Ne(a: T, b: T): boolean }

  // Type-only: these objects exist at runtime only as properties of the createSdkValues() result.
  export type ApiVersionConstants = { readonly RED4EXT_API_VERSION_1: 1; readonly RED4EXT_API_VERSION_1_COMPAT_0: 0; readonly LATEST: 1; readonly MIN: 0; readonly MAX: 1 };
  export type SemVerPrereleaseEnum = { readonly NONE: 0; readonly ALPHA: 1; readonly BETA: 2; readonly RC: 3 };
  export type EMainReasonEnum = { readonly Load: 0; readonly Unload: 1 };
  export type EGameStateTypeEnum = { readonly BaseInitialization: 0; readonly Initialization: 1; readonly Running: 2; readonly Shutdown: 3 };
  export type ERTTITypeEnum = { readonly Name: 0; readonly Fundamental: 1; readonly Class: 2; readonly Array: 3; readonly Simple: 4; readonly Enum: 5; readonly StaticArray: 6; readonly NativeArray: 7; readonly Pointer: 8; readonly Handle: 9; readonly WeakHandle: 10; readonly ResourceReference: 11; readonly ResourceAsyncReference: 12; readonly BitField: 13; readonly LegacySingleChannelCurve: 14; readonly ScriptReference: 15; readonly FixedArray: 16 };
  export type EEngineStateEnum = { readonly Idle: 0; readonly BaseInitialization: 1; readonly Initialization: 2; readonly Running: 3 };
  export type ProxyTypeEnum = { readonly Invalid: 0; readonly PhysicalSystem: 1; readonly CharacterController: 2; readonly Destruction: 3; readonly ParticleSystem: 4; readonly Trigger: 5; readonly Cloth: 6; readonly WorldCollision: 7; readonly Terrain: 8; readonly SimpleCollider: 9; readonly AggregateSystem: 10; readonly CharacterObstacle: 11; readonly Ragdoll: 12; readonly FoliageDestruction: 13 };
  export type SimulationTypeEnum = { readonly Static: 0; readonly Dynamic: 1; readonly Kinematic: 2; readonly Invalid: 3 };

  export interface SdkVersionConstants { RED4EXT_VER_MAJOR: number; RED4EXT_VER_MINOR: number; RED4EXT_VER_PATCH: number; RED4EXT_VERSION: number; CURRENT: Readonly<SemVer>; V1_0_0_COMPAT_0_5_0: Readonly<SemVer>; MINIMUM: Readonly<SemVer> }

  export interface EntityIDValue { hash: U64 }
  export interface PersistentIDValue { entityID: Readonly<EntityIDValue>; componentName: U64 }
  export type TweakDBIDInput = U64Input | { hash: number; length: number } | { value: U64Input };
  export interface ItemIDValue { tdbid: U64; rngSeed: number; uniqueCounter: number; structure: number; flags: number }
  export interface Vector2 { X: number; Y: number }
  export interface Vector3 { X: number; Y: number; Z: number }
  export interface Vector4 { X: number; Y: number; Z: number; W: number }
  export interface Quaternion { i: number; j: number; k: number; r: number }
  export interface EulerAngles { Roll: number; Pitch: number; Yaw: number }
  export interface Transform { position: Readonly<Vector4>; orientation: Readonly<Quaternion> }
  export interface Box { Min: Readonly<Vector4>; Max: Readonly<Vector4> }
  export interface FixedPoint { Bits: number }
  export interface WorldPosition { x: Readonly<FixedPoint>; y: Readonly<FixedPoint>; z: Readonly<FixedPoint> }
  export interface GameTimeValue { seconds: number }
  export interface EngineTimeValue { ticks: U64 }
  export interface QueryFilter { mask1: U64; mask2: U64 }
  export interface TraceResult { position: Readonly<Vector3>; normal: Readonly<Vector3>; material: U64; transform: Readonly<Transform>; unk40: U64; proxyID: number; actorIndex: number; shapeIndex: number; distance: number; flags: number; proxyType: number; simulationType: number }
  export interface FilterData { queryFilter: Readonly<QueryFilter>; simulationFilter: Readonly<QueryFilter>; preset: U64; customFilterData: null }

  interface VecOps<V, Cross> {
    Create(...c: number[]): Readonly<V>; Add(a: V, b: V): Readonly<V>; Sub(a: V, b: V): Readonly<V>; Mul(a: V, b: V): Readonly<V>; Neg(a: V): Readonly<V>;
    Scale(a: V, s: number): Readonly<V>; Dot(a: V, b: V): number; Magnitude(a: V): number; Length(a: V): number; Distance(a: V, b: V): number;
    Normalize(a: V): Readonly<V>; Equals(a: V, b: V): boolean; Min(a: V, b: V): Readonly<V>; Max(a: V, b: V): Readonly<V>; Cross(a: V, b: V): Cross;
  }
  type Opaque<K extends string> = { Fields: readonly K[]; Create(...v: I64Input[]): Readonly<Record<K, I64>>; Equals(a: Record<K, I64Input>, b: Record<K, I64Input>): boolean };
  export type TransportType = "Vector2" | "Vector3" | "Vector4" | "Quaternion" | "EulerAngles";

  export interface SdkValues {
    ApiVersion: ApiVersionConstants; SdkVersion: Readonly<SdkVersionConstants>; SemVerPrerelease: SemVerPrereleaseEnum;
    SEMVER(major: number, minor: number, patch: number): Readonly<SemVer>;
    SEMVER_EX(major: number, minor: number, patch: number, type: number, number: number): Readonly<SemVer>;
    FILEVER(major: number, minor: number, build: number, revision: number): Readonly<FileVer>;
    FormatSemVer(v: SemVer | string): string; FormatFileVer(v: FileVer): string;
    SemVerOps: CompareOps<SemVer | string>; PrereleaseOps: CompareOps<SemVerPrereleaseInfo>; FileVerOps: CompareOps<FileVer>;
    /** Upstream-exact operators: sign of the int32 Compare*Raw result; any uint32 prerelease type. SemVerOps/PrereleaseOps accept only types 0..3 (and NONE with number 0 for SemVer). */
    SemVerOpsRaw: CompareOps<SemVer | string>; PrereleaseOpsRaw: CompareOps<SemVerPrereleaseInfo>;
    CompareSemVerRaw(a: SemVer | string, b: SemVer | string): number; CompareSemVerPrereleaseRaw(a: SemVerPrereleaseInfo, b: SemVerPrereleaseInfo): number; CompareFileVerRaw(a: FileVer, b: FileVer): number;
    RuntimeVersions: Readonly<Record<string, Readonly<FileVer>>> & { INDEPENDENT: Readonly<FileVer>; LATEST: Readonly<FileVer> };
    RuntimeVersionList: readonly Readonly<RuntimeVersionEntry>[];
    IsRuntimeIndependent(v: FileVer): boolean; FindRuntimeByPatch(patch: string): Readonly<RuntimeVersionEntry> | null; FindRuntimeByFileVer(v: FileVer): Readonly<RuntimeVersionEntry> | null;
    EMainReason: EMainReasonEnum; EGameStateType: EGameStateTypeEnum; ERTTIType: ERTTITypeEnum; EEngineState: EEngineStateEnum;
    EntityID: { DynamicUpperBound: number; PersistableLowerBound: number; PersistableUpperBound: number; Create(hash?: U64Input): Readonly<EntityIDValue>;
      IsDefined(v: EntityIDValue | U64Input): boolean; IsDynamic(v: EntityIDValue | U64Input): boolean; IsStatic(v: EntityIDValue | U64Input): boolean;
      IsPersistable(v: EntityIDValue | U64Input): boolean; IsTransient(v: EntityIDValue | U64Input): boolean; Compare(a: EntityIDValue | U64Input, b: EntityIDValue | U64Input): -1 | 0 | 1;
      Equals(a: EntityIDValue | U64Input, b: EntityIDValue | U64Input): boolean; ToUint32(v: EntityIDValue | U64Input): number };
    PersistentID: { Create(entityID?: EntityIDValue | U64Input, componentName?: U64Input): Readonly<PersistentIDValue>; IsDefined(v: PersistentIDValue): boolean;
      IsEntity(v: PersistentIDValue): boolean; IsComponent(v: PersistentIDValue): boolean; GetHash(v: PersistentIDValue): U64; Equals(a: PersistentIDValue, b: PersistentIDValue): boolean };
    TweakDBID: { Create(v: TweakDBIDInput): U64; Decompose(v: TweakDBIDInput): Readonly<{ hash: number; length: number; tdbOffsetBE: readonly [number, number, number] }>; IsValid(v: TweakDBIDInput): boolean;
      HasTDBOffset(v: TweakDBIDInput): boolean; ToTDBOffset(v: TweakDBIDInput): number; /** int32 offset; only the low three bytes are stored. */ SetTDBOffset(v: TweakDBIDInput, offset: number): U64;
      /** Upstream operators: hash, then length; tdbOffsetBE ignored. */ Compare(a: TweakDBIDInput, b: TweakDBIDInput): -1 | 0 | 1; Equals(a: TweakDBIDInput, b: TweakDBIDInput): boolean;
      Lt(a: TweakDBIDInput, b: TweakDBIDInput): boolean; Gt(a: TweakDBIDInput, b: TweakDBIDInput): boolean };
    ItemID: { Create(f?: { tdbid?: TweakDBIDInput; rngSeed?: number; uniqueCounter?: number; structure?: number; flags?: number }): Readonly<ItemIDValue>; IsValid(v: ItemIDValue): boolean;
      /** Port helper (no ItemID operator== upstream): tdbid by TweakDBID.Equals, other fields exact; all fields validated. */ Equals(a: ItemIDValue, b: ItemIDValue): boolean };
    CDateTime: Opaque<"unk00">; CGUID: Opaque<"unk00" | "unk08">; CRUID: Opaque<"unk00">; CRUIDRef: Opaque<"unk00">; EditorObjectID: Opaque<"unk00" | "unk08" | "unk10" | "unk18">;
    Vector2: VecOps<Vector2, number>; Vec2: VecOps<Vector2, number>;
    Vector3: VecOps<Vector3, Readonly<Vector3>>; Vec3: VecOps<Vector3, Readonly<Vector3>>;
    Vector4: VecOps<Vector4, Readonly<Vector4>> & { Div(a: Vector4, s: number | Vector4): Readonly<Vector4>; Normalized(a: Vector4): Readonly<Vector4>; FromVector3(v: Vector3, w?: number): Readonly<Vector4>; AsVector3(a: Vector4): Readonly<Vector3> };
    Vec4: SdkValues["Vector4"];
    Quaternion: { Create(i?: number, j?: number, k?: number, r?: number): Readonly<Quaternion>; Identity(): Readonly<Quaternion>; Multiply(a: Quaternion, b: Quaternion): Readonly<Quaternion>;
      Conjugate(q: Quaternion): Readonly<Quaternion>; MagnitudeSquared(q: Quaternion): number; Magnitude(q: Quaternion): number; Normalize(q: Quaternion): Readonly<Quaternion>;
      Normalized(q: Quaternion): Readonly<Quaternion>; Inverse(q: Quaternion): Readonly<Quaternion>; Equals(a: Quaternion, b: Quaternion): boolean; Transform(q: Quaternion, v: Vector4): Readonly<Vector4>;
      AxisX(q: Quaternion): Readonly<Vector3>; AxisY(q: Quaternion): Readonly<Vector3>; AxisZ(q: Quaternion): Readonly<Vector3>;
      /** Port convention: degrees, Z-up, Rz(Yaw)*Rx(Pitch)*Ry(Roll). Not verified against the engine. */
      FromEuler(e: EulerAngles): Readonly<Quaternion>; ToEuler(q: Quaternion): Readonly<EulerAngles> };
    Quat: SdkValues["Quaternion"];
    EulerAngles: { Create(roll?: number, pitch?: number, yaw?: number): Readonly<EulerAngles>; Equals(a: EulerAngles, b: EulerAngles): boolean };
    Transform: { Create(position?: Vector3 | Vector4, orientation?: Quaternion): Readonly<Transform>; Multiply(a: Transform, b: Transform): Readonly<Transform>; Inverse(t: Transform): Readonly<Transform>; Equals(a: Transform, b: Transform): boolean };
    Box: { Create(min?: Vector4, max?: Vector4): Readonly<Box>; FromCenter(center: Vector4, halfExtents: number): Readonly<Box>; Union(a: Box, b: Box): Readonly<Box>;
      Translate(b: Box, p: Vector4): Readonly<Box>; Sub(b: Box, p: Vector4): Readonly<Box>; /** operator*(Quaternion); result Min/Max have W = 1. */ Rotate(b: Box, q: Quaternion): Readonly<Box>; Scale(b: Box, s: number | Vector4): Readonly<Box>; GetCenter(b: Box): Readonly<Vector4>; GetExtents(b: Box): Readonly<Vector4>;
      GetSize(b: Box): Readonly<Vector4>; IsZeroSize(b: Box): boolean; IsValid(b: Box): boolean; Contains(b: Box, p: Vector3 | Vector4): boolean; Equals(a: Box, b: Box): boolean };
    ToTransport(type: TransportType, v: object): Readonly<Record<string, number>>;
    FromTransport(type: TransportType, v: object): Readonly<Record<string, number>>;
    WorldPosition: { Scale: 131072; Create(x?: number, y?: number, z?: number): Readonly<WorldPosition>; FromVector3(v: Vector3): Readonly<WorldPosition>; FromVector4(v: Vector4): Readonly<WorldPosition>;
      ToVector3(w: WorldPosition): Readonly<Vector3>; ToVector4(w: WorldPosition): Readonly<Vector4> };
    GameTime: { OneSecond: 1; OneMinute: 60; OneHour: 3600; OneDay: 86400; Create(seconds?: number): Readonly<GameTimeValue>; FromHMS(h: number, m: number, s: number): Readonly<GameTimeValue>;
      FromDHMS(d: number, h: number, m: number, s: number): Readonly<GameTimeValue>; SetTime(d: number, h: number, m: number, s: number): Readonly<GameTimeValue>; ToSeconds(t: GameTimeValue): number;
      GetDay(t: GameTimeValue): number; GetHour(t: GameTimeValue): number; GetMinute(t: GameTimeValue): number; GetSecond(t: GameTimeValue): number;
      AddDays(t: GameTimeValue, n: number): Readonly<GameTimeValue>; AddHours(t: GameTimeValue, n: number): Readonly<GameTimeValue>; AddMinutes(t: GameTimeValue, n: number): Readonly<GameTimeValue>; AddSeconds(t: GameTimeValue, n: number): Readonly<GameTimeValue>;
      SetDay(t: GameTimeValue, v: number): Readonly<GameTimeValue>; SetHour(t: GameTimeValue, v: number): Readonly<GameTimeValue>; SetMinute(t: GameTimeValue, v: number): Readonly<GameTimeValue>; SetSecond(t: GameTimeValue, v: number): Readonly<GameTimeValue>;
      ToString(t: GameTimeValue): string; Compare(a: GameTimeValue, b: GameTimeValue): number; Equals(a: GameTimeValue, b: GameTimeValue): boolean };
    EngineTime: { Create(ticks?: U64Input): Readonly<EngineTimeValue>; Add(t: EngineTimeValue, ticks: EngineTimeValue | U64Input): Readonly<EngineTimeValue>;
      Compare(a: EngineTimeValue, b: EngineTimeValue): -1 | 0 | 1; Equals(a: EngineTimeValue, b: EngineTimeValue): boolean; ToSeconds(t: EngineTimeValue, qpcFrequency: number): number };
    PhysicsTrace: { ProxyType: ProxyTypeEnum; SimulationType: SimulationTypeEnum; TraceResult(f?: Partial<TraceResult>): Readonly<TraceResult>; FilterData(f?: Partial<FilterData>): Readonly<FilterData>;
      /** Always throws: no documented CyberMP physics query API. */ Trace(): never };
    AlignUp(value: number, alignment: number): number; AlignDown(value: number, alignment: number): number; IsPowerOfTwo(value: number): boolean;
  }
  export function createSdkValues(versions: Versions): SdkValues;
}

// ---- src/sdk-containers.js (sdk.containers, sdk.jobs, sdk.fileStreams) ----
export declare namespace Containers {
  // Types for src/sdk-containers.js (RED4extMPContainers). Pure JS adaptations of RED4ext.SDK containers.
  export type SyncFn<A extends unknown[] = any[], R = unknown> = (...args: A) => R;
  export type Bytes = Uint8Array | ArrayBuffer | number[];
  export type U64 = string | bigint | number;
  /** Accepted initial/source values: a real Array or a typed array (other ArrayLike objects throw TypeError). */
  export type TypedArray = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array
    | Float32Array | Float64Array | BigInt64Array | BigUint64Array;
  export type ArraySource<T> = readonly T[] | TypedArray;

  export interface ArrayOps<T> extends Iterable<T> {
    PushBack(value: T): void;
    EmplaceBack(...args: unknown[]): T;
    Insert(index: number, value: T): void;
    Remove(value: T): boolean;
    RemoveAt(index: number): boolean;
    Resize(size: number, fill?: T): void;
    Contains(value: T): boolean;
    IndexOf(value: T): number;
    Clear(): void;
    Size(): number;
    IsEmpty(): boolean;
    Get(index: number): T;
    Set(index: number, value: T): void;
    Front(): T;
    Back(): T;
    ToArray(): T[];
  }
  export interface DynArray<T> extends ArrayOps<T> { Reserve(capacity: number): void; GetCapacity(): number; ShrinkToFit(): void }
  export interface StaticArray<T> extends ArrayOps<T> { MaxSize(): number; GetCapacity(): number; IsFull(): boolean }
  export interface SortedArray<T> extends Iterable<T> {
    Insert(value: T): boolean; Emplace(value: T): boolean; InsertOrAssign(value: T): boolean;
    Find(value: T): number; Contains(value: T): boolean; Remove(value: T): boolean; RemoveAt(index: number): boolean;
    Get(index: number): T; Size(): number; IsEmpty(): boolean; GetCapacity(): number; Clear(): void; ToArray(): T[];
  }
  export interface Span<T> extends Iterable<T> {
    Size(): number; IsEmpty(): boolean; Get(index: number): T; Set(index: number, value: T): void;
    Front(): T; Back(): T; Subspan(offset: number, length?: number): Span<T>; ToArray(): T[];
  }
  export type HashKeyKind = "string" | "u64" | "number" | "cname";
  export interface HashMap<V> {
    Insert(key: unknown, value: V): boolean; Emplace(key: unknown, ...args: [V, ...unknown[]]): boolean;
    InsertOrAssign(key: unknown, value: V): boolean; Get(key: unknown): V | undefined;
    Has(key: unknown): boolean; Contains(key: unknown): boolean; Remove(key: unknown): boolean;
    ForEach(fn: (key: string | number, value: V) => void): void; Keys(): (string | number)[];
    Size(): number; GetSize(): number; IsEmpty(): boolean; GetCapacity(): number; Reserve(n: number): void;
    GetKeyType(): HashKeyKind; Clear(): void;
  }
  export interface SortedMap<K, V> {
    Insert(key: K, value: V): boolean; Emplace(key: K, ...args: [V, ...unknown[]]): boolean;
    InsertOrAssign(key: K, value: V): boolean; Get(key: K): V | undefined; Has(key: K): boolean; Contains(key: K): boolean;
    Remove(key: K): boolean; RemoveAt(index: number): boolean; ForEach(fn: (key: K, value: V) => void): void;
    Keys(): K[]; Values(): V[]; Size(): number; GetSize(): number; IsEmpty(): boolean;
    GetCapacity(): number; Reserve(n: number): void; Clear(): void;
  }
  export type StringLike = string | CString | StringView;
  interface StringBase {
    Length(): number; IsEmpty(): boolean; Equals(other: StringLike): boolean; Compare(other: StringLike): -1 | 0 | 1;
    ToString(): string; ToBytes(): Uint8Array;
  }
  export interface CString extends StringBase { c_str(): string }
  export interface StringView extends StringBase { Data(): string }

  interface ByteAccess { Size(): number; GetSize(): number; IsEmpty(): boolean; Get(index: number): number; ToBytes(): Uint8Array }
  export interface RawBuffer extends ByteAccess {
    IsValid(): boolean; GetAlignment(): number; Set(index: number, byte: number): void;
    Resize(size: number): void; Clear(): void; Swap(other: RawBuffer): void;
  }
  export interface DataBuffer extends ByteAccess { Front(): number; Back(): number }
  export interface SharedDataBuffer extends ByteAccess {
    Set(index: number, byte: number): void; Share(): SharedDataBuffer; SharesWith(other: SharedDataBuffer): boolean;
  }
  export interface DeferredDataBuffer {
    GetPath(): string; GetState(): "Unloaded"; IsLoaded(): false;
    /** Always throws: CyberMP has no documented engine IO. */ Load(): never; LoadAsync(): never; LoadCopyAsync(): never;
  }
  type Scalar = "U8" | "I8" | "U16" | "I16" | "U32" | "I32" | "F32" | "F64";
  type Wide = "U64" | "I64";
  export type BufferView = {
    Size(): number; IsEmpty(): boolean; GetOffset(): number; ToBytes(): Uint8Array; Iterator(start?: number): BufferIterator;
  } & { [K in `Read${Scalar}`]: (offset: number) => number } & { [K in `Read${Wide}`]: (offset: number) => string }
    & { [K in `Write${Scalar}`]: (offset: number, value: number) => void }
    & { [K in `Write${Wide}`]: (offset: number, value: U64) => void };
  export type BufferIterator = {
    Position(): number; Seek(position: number): void; Remaining(): number; GetView(): BufferView;
  } & { [K in `Read${Scalar}`]: () => number } & { [K in `Read${Wide}`]: () => string }
    & { [K in `Write${Scalar}`]: (value: number) => void } & { [K in `Write${Wide}`]: (value: U64) => void };

  export interface Callback<A extends unknown[] = any[], R = unknown> {
    IsBound(): boolean; Bind(fn: SyncFn<A, R>): void; Reset(): void; Invoke(...args: A): R;
  }
  export interface SpinLock { Lock(): void; TryLock(): boolean; Unlock(): void; IsLocked(): boolean }
  export interface Mutex extends SpinLock { GetRecursionCount(): number }
  export interface SharedSpinLock extends SpinLock {
    LockShared(): void; TryLockShared(): boolean; UnlockShared(): void; GetReaderCount(): number;
  }
  export interface Handle<T extends object = object> {
    Get(): T | null; GetPtr(): T | null; IsValid(): boolean; Reset(next?: T | null): void; Swap(other: Handle<T>): void;
    Equals(other: Handle<T>): boolean; Cast<U extends object = T>(test: string | ((obj: T) => boolean)): Handle<U>;
  }
  export interface WeakHandle<T extends object = object> { Lock(): Handle<T>; Expired(): boolean; Reset(): void; Swap(other: WeakHandle<T>): void }
  export interface SharedPtr<T extends object = object> {
    Get(): T | null; GetPtr(): T | null; IsValid(): boolean; GetUseCount(): number; Share(): SharedPtr<T>;
    Reset(next?: T | null): void; Swap(other: SharedPtr<T>): void; Deref(): T;
  }
  export interface UniquePtr<T extends object = object> {
    Get(): T | null; GetPtr(): T | null; IsValid(): boolean; Release(): T | null; Reset(next?: T | null): void;
    Move(): UniquePtr<T>; Swap(other: UniquePtr<T>): void; Deref(): T;
  }

  export type JobState = "pending" | "done" | "failed" | "cancelled";
  export interface JobHandle {
    GetState(): JobState; IsDone(): boolean; IsFailed(): boolean; IsCancelled(): boolean; IsPending(): boolean;
    GetError(): unknown; Join(other: JobHandle): void;
  }
  export interface JobParamSet { readonly priority: number }
  export interface JobFamily { GetName(): string; GetHash(): number; GetDispatchCount(): number }
  export interface JobGroup { GetParams(): JobParamSet; GetQueueCount(): number; Capture(): JobHandle }
  export interface DispatchOptions { dependsOn?: JobHandle[]; params?: JobParamSet; family?: JobFamily }
  export interface ParallelOptions extends DispatchOptions {
    count: number; batchSize?: number; fn: (index: number, group: JobGroup) => void;
    finisher?: (count: number, group: JobGroup) => void;
  }
  export interface JobQueueOptions {
    /** Client: fn => mp.setTick(...) adapter; server: fn => setTimeout(fn, 0). Must return an id. */
    schedule(fn: () => void): unknown; cancel(id: unknown): void; report?(error: unknown): void;
    group?: JobGroup; params?: JobParamSet;
  }
  export interface JobQueue {
    Dispatch(fn: (group: JobGroup) => void, options?: DispatchOptions): JobHandle;
    DispatchParallel(options: ParallelOptions): JobHandle;
    Wait(handle: JobHandle): void; Capture(): JobHandle; SyncWait(handle: JobHandle): JobState;
    Pending(): number; IsStopped(): boolean; GetGroup(): JobGroup; Stop(): boolean;
  }
  export type SeekOrigin = "begin" | "current" | "end";
  export interface BaseStream {
    IsReading(): boolean; IsWriting(): boolean; ReadWrite(buffer: Uint8Array, length: number): number;
    Seek(offset: number, origin?: SeekOrigin): boolean; GetPointerPosition(): number; Tell(): number; GetLength(): number;
    Flush(): boolean; GetFileName(): string; ToBytes(): Uint8Array; IsClosed(): boolean; Close(): boolean;
  }
  export interface FileStreamLimits { maxFiles?: number; maxTotalBytes?: number; maxOpenWriters?: number }
  export interface FileStreamFactory {
    /** <rootDirectory>/<pluginId> */ GetRoot(): string; GetPluginId(): string;
    GetLimits(): Readonly<Required<FileStreamLimits>>; GetOpenWriterCount(): number;
    Open(name: string, mode: "read" | "write"): BaseStream;
  }

  export interface Containers {
    readonly capabilities: Readonly<{ weakRefs: boolean; bigInt: boolean; threads: false; engineIO: false }>;
    readonly limits: Readonly<{ elements: number; bytes: number; pendingJobs: number; sharedReaders: number; jobGraphDepth: number }>;
    DynArray<T>(initial?: ArraySource<T>, options?: { make?: SyncFn<any[], T> }): DynArray<T>;
    StaticArray<T>(capacity: number, initial?: ArraySource<T>): StaticArray<T>;
    SortedArray<T>(compare?: (a: T, b: T) => number): SortedArray<T>;
    SortedUniqueArray<T>(compare?: (a: T, b: T) => number): SortedArray<T>;
    Span<T>(source: T[] | TypedArray, begin?: number, end?: number): Span<T>;
    HashMap<V>(options?: { key?: HashKeyKind }): HashMap<V>;
    SortedMap<K, V>(compare?: (a: K, b: K) => number): SortedMap<K, V>;
    CString(str?: StringLike): CString;
    StringView(str?: StringLike): StringView;
    RawBuffer(sizeOrBytes?: number | Bytes, alignment?: number): RawBuffer;
    DataBuffer(bytes?: Bytes): DataBuffer;
    SharedDataBuffer(bytesOrShared?: Bytes | SharedDataBuffer): SharedDataBuffer;
    DeferredDataBuffer(path: string): DeferredDataBuffer;
    BufferView(buffer: RawBuffer | DataBuffer | SharedDataBuffer | Uint8Array | ArrayBuffer, offset?: number, length?: number): BufferView;
    BufferIterator(source: BufferView | RawBuffer | DataBuffer | SharedDataBuffer | Uint8Array | ArrayBuffer, start?: number): BufferIterator;
    Callback<A extends unknown[] = any[], R = unknown>(fn?: SyncFn<A, R> | null): Callback<A, R>;
    SpinLock(): SpinLock; SharedSpinLock(): SharedSpinLock; Mutex(): Mutex;
    ScopedLock<R>(lock: SpinLock, fn: () => R): R;
    ScopedSharedLock<R>(lock: SharedSpinLock, fn: () => R): R;
    Handle<T extends object>(obj?: T | null): Handle<T>; MakeHandle<T extends object>(obj: T): Handle<T>;
    /** Throws "WeakHandle unavailable: WeakRef missing" when the runtime lacks WeakRef. */
    WeakHandle<T extends object>(source?: Handle<T> | T | null): WeakHandle<T>;
    SharedPtr<T extends object>(obj?: T | null): SharedPtr<T>; MakeShared<T extends object>(obj?: T | null): SharedPtr<T>;
    UniquePtr<T extends object>(obj?: T | null): UniquePtr<T>; MakeUnique<T extends object>(obj?: T | null): UniquePtr<T>;
    createJobQueue(options: JobQueueOptions): JobQueue;
    /** Iterative, memoized state evaluation; Join is deduplicated and throws RangeError past limits.jobGraphDepth. */
    JobHandle(): JobHandle; JobGroup(params?: JobParamSet): JobGroup; JobFamily(name?: string): JobFamily;
    JobParamSet(options?: { priority?: number }): JobParamSet;
    ParallelJobClosure(options: ParallelOptions & { queue: JobQueue }): JobHandle;
    ComputeParallelBatches(count: number, batchSize?: number): [number, number][];
    MemoryStream(bytes?: Bytes | null, name?: string, mode?: "read" | "write"): BaseStream;
    /** Server only; fs/path injected by server-entry.js. One factory per plugin (validated id, Windows device names refused). */
    createFileStreamFactory(fs: unknown, path: unknown, rootDirectory: string, pluginId: string, limits?: FileStreamLimits, requireLive?: () => void): FileStreamFactory;
  }
  export const RED4extMPContainers: Containers;
}

// ---- src/native-enums.js (sdk.nativeEnums) ----
export declare namespace NativeEnums {
  // Generated engine enums from RED4ext.SDK (src/native-enums.js, global RED4extMPNativeEnums).
  export type NativeEnumUnderlying = "int8_t"|"int16_t"|"int32_t"|"int64_t"|"uint8_t"|"uint16_t"|"uint32_t"|"uint64_t";
  /** number for values inside the safe integer range, decimal string otherwise (64-bit only). */
  export type NativeEnumValue = number|string;
  export interface NativeEnumMember {readonly name:string;readonly value:NativeEnumValue}
  export interface NativeEnum {
   /** Engine (RTTI) name, e.g. "gameDamageListenerPipelineType". */
   readonly name:string;
   readonly type:NativeEnumUnderlying;
   readonly size:1|2|4|8;
   readonly signed:boolean;
   /** Extra `using` aliases from the SDK header (script names), e.g. "DMGPipelineType". */
   readonly aliases:readonly string[];
   /** Declaration order; duplicated values keep every member. */
   readonly members:readonly NativeEnumMember[];
  }
  export interface NativeEnumsSource {readonly sdk:"RED4ext.SDK";readonly license:"MIT";readonly commit:string|null;readonly headers:number;readonly generator:string}
  export interface NativeEnums {
   readonly count:number;
   /** Engine name first, then alias. Unknown -> null. Non-string -> TypeError. */
   get(name:string):NativeEnum|null;
   has(name:string):boolean;
   /** Sorted engine names (frozen). */
   names():readonly string[];
   /** First declared member with that value, or null. */
   valueName(enumName:string,value:number|bigint|string):string|null;
   valueOf(enumName:string,memberName:string):NativeEnumValue|null;
   readonly source:NativeEnumsSource;
  }
  export const RED4extMPNativeEnums:NativeEnums;
}

// ---- src/rtti-registry.js (sdk.rttiSystem) ----
export declare namespace Rtti {
  // Local RED4ext-shaped RTTI system (sdk.rttiSystem). Local registry only: nothing is visible to REDengine.
  export type ERTTITypeValue = 0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15|16;
  export interface ERTTITypeEnum {Name:0;Fundamental:1;Class:2;Array:3;Simple:4;Enum:5;StaticArray:6;NativeArray:7;Pointer:8;Handle:9;WeakHandle:10;ResourceReference:11;ResourceAsyncReference:12;BitField:13;LegacySingleChannelCurve:14;ScriptReference:15;FixedArray:16}
  export type RttiTypeRef = string | IType;
  export interface IType {
    readonly name:string;
    GetName():string;
    GetType():ERTTITypeValue;
    GetTypeName():string;
    /** "script_ref:" + name, as rtti::IType::GetComputedName. */
    GetComputedName():string;
    /** Always null: a JS registry has no binary layout. */
    GetSize():null;
    GetAlignment():null;
    IsValid(value:unknown):boolean;
    Construct():unknown;
    /** true only for a live local class instance (destructs it); false otherwise. */
    Destruct(value:unknown):boolean;
    IsEqual(a:unknown,b:unknown):boolean;
    /** Class types copy properties into target and return it; other types return a validated copy of source. */
    Assign(target:unknown,source:unknown):unknown;
    Move(target:unknown,source:unknown):unknown;
    /** Enums throw for a value without a member; bitfields throw when a set bit has no name. */
    ToString(value:unknown):string;
    FromString(text:string):unknown;
    Serialize(value:unknown):unknown;
    Unserialize(json:unknown):unknown;
  }
  export interface CompoundType extends IType { GetInnerType():IType; GetMaxLength?():number }
  export interface CEnumMember {name:string;value:number|string}
  export interface CEnum extends IType {
    readonly actualSize:1|2|4|8;
    /** Engine enums: exact C signedness (range enforced). Local enums: null (signed or unsigned values of actualSize accepted). */
    readonly signed:boolean|null;
    readonly flags:Readonly<{isScripted:boolean}>; readonly IsEngine:boolean; readonly owner:string|null;
    readonly hashList:readonly string[]; readonly valueList:readonly (number|string)[];
    readonly aliasList:readonly string[]; readonly aliasValueList:readonly (number|string)[];
    GetValueName(value:number|string):string|null;
    GetValueByName(name:string):number|string|null;
  }
  export interface CBitfield extends IType {
    readonly actualSize:1|2|4|8; readonly flags:Readonly<{isScripted:boolean}>; readonly owner:string;
    readonly bitNames:readonly (string|null)[]; readonly validBits:number|string;
    GetBitName(index:number):string|null;
    GetBitByName(name:string):number|null;
  }
  export type PropertyFlag = "notSerializable"|"notSerializableInCookedMode"|"isScripted"|"isReturn"|"isLocalVar"|"isOut"|"isOptional"|"isOverriding"|"isPrivate"|"isProtected"|"isPublic"|"inValueHolder"|"isHandle"|"isPersistent"|"onlySerializableInCookedMode"|"isSavable";
  export interface CProperty {
    readonly name:string; readonly type:IType; readonly group:string|null; readonly flags:Readonly<Record<PropertyFlag,boolean>>;
    readonly parent:CClass|null; readonly valueOffset:null;
    GetValue(instance:IScriptable):unknown;
    SetValue(instance:IScriptable,value:unknown):true;
    IsEqual(instance:IScriptable,value:unknown):boolean;
    /** Always throws: raw property pointers are unavailable. */
    GetValuePtr():never;
  }
  export type FunctionFlag = "isNative"|"isStatic"|"isFinal"|"isEvent"|"isExec"|"isPrivate"|"isProtected"|"isPublic"|"isConst"|"isQuest"|"isThreadsafe";
  export interface ParamDescriptor {name:string;type:RttiTypeRef;optional?:boolean;out?:boolean}
  export interface FunctionDescriptor {
    name:string; fullName?:string; params?:ParamDescriptor[]; returnType?:RttiTypeRef|null;
    flags?:Partial<Record<FunctionFlag|"static"|"native"|"final"|"event"|"exec"|"const",boolean>>;
    /** Synchronous. Member functions receive (self, ...args). With out params return [result, ...outs]. */
    impl:(...args:any[])=>unknown;
  }
  export interface CBaseFunction {
    readonly fullName:string; readonly shortName:string; readonly flags:Readonly<Record<FunctionFlag,boolean>>; readonly owner:string;
    readonly params:CProperty[]; readonly returnType:CProperty|null;
    GetName():string; GetShortName():string; GetRegIndex():number; GetParent():CClass|null;
    AddParam(type:RttiTypeRef,name:string,isOut?:boolean,isOptional?:boolean):boolean;
    SetReturnType(type:RttiTypeRef):boolean;
    Execute(...args:unknown[]):unknown;
  }
  export type ClassFlag = "isAbstract"|"isNative"|"isScriptedClass"|"isScriptedStruct"|"hasNoDefaultObjectSerialization"|"isAlwaysTransient"|"isImportOnly"|"isPrivate"|"isProtected"|"isTestOnly"|"isSavable";
  export interface IScriptable {
    GetType():CClass; GetNativeType():CClass|null; GetClassName():string; IsA(type:string|CClass):boolean;
    CanBeDestructed():true; AddRef():number; Release():number; GetRefCount():number;
    [property:string]:unknown;
  }
  export interface CClass extends IType {
    readonly flags:Readonly<Record<ClassFlag,boolean>>; readonly owner:string; readonly IsEngine:false; readonly parent:CClass|null;
    GetParent():CClass|null;
    IsA(type:string|CClass):boolean;
    GetProperty(name:string):CProperty|null;
    GetProperties():CProperty[];
    GetFunction(shortName:string):CBaseFunction|null;
    GetFunctions():CBaseFunction[];
    GetStaticFunctions():CBaseFunction[];
    RegisterFunction(desc:FunctionDescriptor):CBaseFunction;
    ClearScriptedData():true;
    AddListener(fn:(instance:IScriptable,event:"create"|"destroy")=>void):()=>void;
    CreateInstance(initial?:Record<string,unknown>):IScriptable;
    ConstructCls(initial?:Record<string,unknown>):IScriptable;
    DestructCls(instance:IScriptable):true;
    InitializeProperties(instance:IScriptable):IScriptable;
  }
  export interface ClassDescriptor {
    kind:"class"; name:string; parent?:string|CClass|null;
    flags?:Partial<Record<ClassFlag|"abstract"|"native"|"scripted",boolean>>;
    properties?:{name:string;type:RttiTypeRef;group?:string;flags?:Partial<Record<PropertyFlag|"scripted"|"out"|"optional",boolean>>}[];
    functions?:FunctionDescriptor[];
  }
  export interface EnumDescriptor {kind:"enum";name:string;size:1|2|4|8;members:CEnumMember[];aliases?:CEnumMember[];flags?:{isScripted?:boolean;scripted?:boolean}}
  export interface BitfieldDescriptor {kind:"bitfield";name:string;size:1|2|4|8;bits:(string|null)[];flags?:{isScripted?:boolean;scripted?:boolean}}
  export interface TypedClassSpec {
    parent?:string|CClass; flags?:ClassDescriptor["flags"]; properties?:Record<string,RttiTypeRef>;
    methods?:Record<string,{params?:(RttiTypeRef|ParamDescriptor)[];returnType?:RttiTypeRef|null;static?:boolean;impl:(...args:any[])=>unknown}>;
  }
  export interface RttiDumpJSON {classes:unknown[];enums:unknown[];bitfields:unknown[];functions:unknown[]}
  export interface RttiDump {
    ToJSON(filter?:(type:IType|CBaseFunction)=>boolean):RttiDumpJSON;
    /** Throws "Dump.ToDTS: name collision ..." when distinct names sanitize to the same identifier. */
    ToDTS(filter?:(type:IType|CBaseFunction)=>boolean):string;
    /** Exact port of the NameSantizer in RED4ext.SDK Dump/Reflection-inl.hpp. */
    SanitizeName(name:string):string;
    SanitizeNameInfo(name:string):Readonly<{name:string;modified:boolean}>;
  }
  export interface EnumQuery {filter?:(e:CEnum)=>boolean;scriptedOnly?:boolean;includeEngine?:boolean}
  export interface RttiSystemReads {
    readonly scope:"mp-local";
    readonly ERTTIType:Readonly<ERTTITypeEnum>;
    readonly Dump:RttiDump;
    GetType(name:string):IType|null;
    GetTypeByAsyncId(id:number):IType|null;
    GetClass(name:string):CClass|null;
    GetClassByScriptName(scriptName:string):CClass|null;
    GetEnum(name:string):CEnum|null;
    GetEnumByScriptName(scriptName:string):CEnum|null;
    GetBitfield(name:string):CBitfield|null;
    GetFunction(name:string):CBaseFunction|null;
    /** Throws "CName hashing unavailable" when the hashing package is absent. */
    GetFunctionByHash(cname:string|bigint|number):CBaseFunction|null;
    GetNativeTypes(filter?:(t:IType)=>boolean):IType[];
    GetClasses(base?:string|CClass|null,filter?:((c:CClass)=>boolean)|null,includeAbstract?:boolean):CClass[];
    GetDerivedClasses(base:string|CClass):CClass[];
    GetEnums(filter?:((e:CEnum)=>boolean)|null|EnumQuery,scriptedOnly?:boolean):CEnum[];
    GetBitfields(filter?:((b:CBitfield)=>boolean)|null|EnumQuery,scriptedOnly?:boolean):CBitfield[];
    GetGlobalFunctions(filter?:(f:CBaseFunction)=>boolean):CBaseFunction[];
    GetClassFunctions(cls?:string|CClass):CBaseFunction[];
    ConvertNativeToScriptName(name:string):string;
    ConvertScriptToNativeName(name:string):string;
  }
  export interface RttiSystemSystem extends RttiSystemReads { Get():RttiSystemSystem }
  export interface RttiSystem extends RttiSystemReads {
    Get():RttiSystem;
    /** Reserves an async id for this plugin only; RegisterType accepts it only from the same plugin. */
    GetNextId():number;
    RTTIRegistrator:Readonly<{GetNextId():number;Add(registerFn?:(()=>void)|null,postRegisterFn?:(()=>void)|null):true}>;
    RegisterType(desc:ClassDescriptor,asyncId?:number):CClass;
    RegisterType(desc:EnumDescriptor,asyncId?:number):CEnum;
    RegisterType(desc:BitfieldDescriptor,asyncId?:number):CBitfield;
    UnregisterType(type:string|IType):true;
    RegisterFunction(desc:FunctionDescriptor):CBaseFunction;
    UnregisterFunction(fn:string|CBaseFunction):true;
    AddRegisterCallback(fn:()=>void):true;
    AddPostRegisterCallback(fn:()=>void):true;
    RegisterScriptName(nativeName:string,scriptName:string):true;
    DefineClass(name:string,spec?:TypedClassSpec):CClass;
  }
  export interface RttiRegistryCounts {builtins:number;types:number;classes:number;enums:number;bitfields:number;functions:number;classFunctions:number;scriptNames:number;pendingCallbacks:number;sealed:boolean;nextId:number}
  export interface RttiSealSummary {register:number;postRegister:number;errors:readonly string[]}
  export interface RttiRegistry {
    readonly system:RttiSystemSystem;
    readonly ERTTIType:Readonly<ERTTITypeEnum>;
    forPlugin(entry:{info:{id:string;dependencies?:(string|{id:string})[]};cleanups:(()=>void)[]},requireActive:()=>void,options?:{report?:(entry:unknown,phase:string,error:unknown)=>void}):RttiSystem;
    seal():RttiSealSummary;
    counts():RttiRegistryCounts;
    clear():void;
  }
  export function createRttiRegistry(options?:{
    hashing?:{CName?(name:string):string|bigint|number;FNV1a64?(name:string):string|bigint|number}|null;
    engineEnums?:{get(name:string):{name:string;type:string;members:{name:string;value:number|string}[]}|null;names?():string[]}|null;
    limits?:Partial<{types:number;functions:number;properties:number;depth:number;params:number;arrayLength:number;nodes:number}>;
  }):RttiRegistry;
}

// ---- src/game-natives.js (sdk.natives) ----
export declare namespace Natives {
  // Typed game-function call layer (src/game-natives.js). Client only; the server facade throws "Game natives are client-only".
  export interface GameNativesCapabilities {
    gameCalls:boolean; scriptGameInstance:boolean; variants:boolean; localVariants:boolean;
    nativeFunctionBinding:boolean; systemUpdate:boolean; launchParameters:boolean; tweakDB:boolean;
    /** Fixed value: "deferred" on the client, false on the server. Never changes; only diagnostics().capabilities.gameVersion turns true after a successful resolve(). */
    gameVersion:"deferred"|false;
  }
  export interface GameFileVer {major:number;minor:number;build:number;revision:number}
  export interface GameVersionInfo {raw:string;patch:string|null;fileVer:Readonly<GameFileVer>|null;semver:{major:number;minor:number;patch:number;prerelease:{type:0;number:0}}|null}
  export interface GameVersionEvaluation {compatible:boolean|null;reason:"runtime independent"|"game version unknown"|"game below 2.50"|"runtime matches game"|"runtime does not match game"}
  export interface GameVersionApi {
    get():Readonly<GameVersionInfo>|null;
    status():"unresolved"|"resolved"|"failed"|"unavailable";
    /** Best-effort; client after onGameLoaded. Never assumes a version. */
    resolve():Readonly<GameVersionInfo>|null;
    evaluate(pluginRuntime:GameFileVer):Readonly<GameVersionEvaluation>;
    sdkRuntimeSemVer():GameVersionInfo["semver"];
    readonly RUNTIME:Readonly<Record<string,Readonly<GameFileVer>>>;
    readonly RUNTIME_VERSION_2_50:Readonly<GameFileVer>;
    readonly RUNTIME_VERSION_INDEPENDENT:Readonly<GameFileVer>;
    parsePatch(raw:string):{patch:string;hotfix:number}|null;
  }
  export interface LocalVariant<T = unknown> {readonly typeName:string;readonly value:T;readonly local:true}
  export interface NativeFunctionSpec {
    className:string;
    /** Overload suffix "Method;ArgTypes" allowed, as for overrides. */
    methodName:string;
    /** Only the count is checked; type strings are not validated. */
    params?:string[];
    returnType?:string;
    /** Number of out parameters; the impl then returns [result, out1, ...]. */
    outParams?:number;
    impl:(...args:any[])=>unknown;
    /** Static impls receive (...args) without self; this convention is inferred, the overrides guide documents only member methods. */
    static?:boolean;
    /** Invoke the precompiled stub before the impl. */
    callStub?:boolean;
  }
  export interface UpdateInfo {frame:number;deltaMs:number|null;bucket?:0|1|2;stage?:number}
  export interface SystemUpdateApi {
    readonly UpdateTickGroup:Readonly<{FrameBegin:0;Multiplayer_UpdateStateSnapshots:1;EntityUpdateState:2;PreBuckets:3;Buckets:4;PostBuckets:5;CameraUpdate:6;PlayerAimUpdate:7;PostPlayerAimUpdate:8;MappinsUpdate:9;BlackboardCallbacks_SecondPass:10;PreRenderUpdate:11;Multiplayer_CaptureStateSnapshots:12;Unknown:13}>;
    readonly UpdateBucketEnum:Readonly<{Vehicle:0;Character:1;AttachedObject:2;BucketCount:3}>;
    readonly UpdateBucketMask:Readonly<{Vehicle:1;Character:2;AttachedObject:4;Everything:7}>;
    readonly UpdateBucketStage:Readonly<{Entities_PreTick:0;Entities_ServiceEvents:1;PrePhysicsTick:2;UpdateTransformPrePhysics:3;PhysicsFlushBufferedState:4;PhysicsExecuteAsyncQueries:5;PostPhysicsSyncResults:6;UpdateTransformPostPhysics:7;AnimationUpdate:8;PostPhysicsTick:9;Entities_PostTick:10;Entities_PostServiceEvents:11;Unknown:12}>;
    Register(groupOrBuckets:number|{buckets:number;stage:number},fn:(info:UpdateInfo)=>void):()=>boolean;
  }
  export interface GameSystemDefinition {
    OnInitialize?():void; OnWorldAttached?():void; OnAfterWorldAttach?():void;
    OnBeforeWorldDetach?():void; OnWorldDetached?():void; OnAfterWorldDetach?():void; OnUninitialize?():void;
    OnUpdate?(info:UpdateInfo):void; tickGroup?:number;
  }
  export interface TryResult<T = unknown> {ok:boolean;value:T|null}
  export interface GameTweakDB {
    Get():GameTweakDB;
    GetFlatValue<T = any>(id:string):T; GetValue<T = any>(id:string):T; TryGetValue<T = any>(id:string):TryResult<T>;
    GetRecord<T = any>(id:string):T; TryGetRecord<T = any>(id:string):TryResult<T>; GetRecordsByType<T = any>(typeName:string):T[];
    Query(id:string):string[]; TryQuery(id:string):TryResult<string[]>;
    CreateRecord(id:string,typeOrSource:string):boolean; UpdateRecord(id:string):boolean;
    SetFlat(id:string,value:any):boolean; SetFlats(id:string,values:any[]):boolean; SetFlatNoUpdate(id:string,value:any):boolean;
    RecordBaseHash(typeName:string):number;
    /** Undocumented by CyberMP: always throw. */
    AddQuery(...a:any[]):never; ReplaceQuery(...a:any[]):never; HasQuery(...a:any[]):never; AddFlat(...a:any[]):never; AddFlats(...a:any[]):never;
    RemoveFlat(...a:any[]):never; RemoveRecord(...a:any[]):never; CreateFlatValue(...a:any[]):never; GetDefaultFlatValue(...a:any[]):never;
    AddGroupTag(...a:any[]):never; ReplaceGroupTag(...a:any[]):never; HasGroupTag(...a:any[]):never;
  }
  export interface GameNativesApi {
    readonly side:"client"|"server";
    readonly capabilities:Readonly<GameNativesCapabilities>;
    /** NativeDB globals only (uppercase first letter); CyberMP helpers such as override/onInit/toVariant are refused. */
    ExecuteGlobalFunction<T = any>(name:string,...args:any[]):T;
    /** Instance methods on host objects. A class-name string target throws: static class calls are not documented by CyberMP. */
    ExecuteFunction<T = any>(target:object,name:string,...args:any[]):T;
    /** Blocked: always throws "GetClass unavailable: not documented by CyberMP". */
    GetClass(name:string):never;
    /** Blocked: always throws "New unavailable: not documented by CyberMP". */
    New(className:string,init?:Record<string,unknown>):never;
    /** GetSystem calls only ScriptGameInstance.Get<Name>() (no getSingleton fallback). */
    ScriptGameInstance:{Get():any;GetSystem<T = any>(name:string):T;GetSingleton<T = any>(name:string):T};
    Variant:{ToVariant(value:unknown,typeName:string):unknown;FromVariant(v:unknown):unknown;Local<T>(typeName:string,value:T):LocalVariant<T>;IsLocal(v:unknown):boolean;Extract(v:unknown):unknown};
    RegisterNativeFunction(spec:NativeFunctionSpec):()=>boolean;
    RegisterClassFunction(spec:NativeFunctionSpec):()=>boolean;
    SystemUpdate:SystemUpdateApi;
    GameSystem:{Define(def:GameSystemDefinition):true};
    LaunchParameters:{Get():unknown;Has(key:string):boolean;GetValue(key:string):unknown};
    TweakDB:GameTweakDB;
    gameVersion:GameVersionApi;
  }
}

// ---- src/plugin-loader.js (internal loader) ----
export declare namespace Loader {
  // Types for src/plugin-loader.js (source-level adaptation of RED4ext PluginSystem / v1 PluginInfo / v1 Sdk).

  export interface SemVerObject {
    major: number; minor: number; patch: number;
    prerelease?: { type: 0 | 1 | 2 | 3; number: number };
  }
  /** SemVer as an object or as a string such as "1.2.3" / "1.2.3-rc.1". */
  export type SemVerLike = string | SemVerObject;
  /** RED4ext::v1::FileVer (uint16 parts). All 65535 = RED4EXT_V1_RUNTIME_VERSION_INDEPENDENT. */
  export interface FileVer { major: number; minor: number; build: number; revision: number }

  export type DependencySpec = string | { id: string; minVersion?: string; maxVersionExclusive?: string };

  /** Writable draft passed to Query (fill-in semantics of PluginInfo*). Unknown fields throw. */
  export interface PluginInfoDraft {
    sdk: SemVerLike | null;
    name: string;
    author: string;
    version: SemVerLike | null;
    runtime: FileVer | "independent" | null;
    /** MP extension, required. /^[a-z][a-z0-9_-]{0,63}$/ */
    id: string | undefined;
    dependencies: DependencySpec[];
    minRuntimeVersion: string | undefined;
    requiresCapabilities: string[];
    side: "client" | "server" | undefined;
  }

  /** Normalized, frozen PluginInfo. `version`/`sdk` are canonical SemVer strings. */
  export interface PluginInfo {
    readonly id: string;
    readonly name: string;
    readonly author: string;
    readonly version: string;
    readonly sdk: string;
    readonly runtime: Readonly<FileVer>;
    readonly dependencies: readonly string[];
    readonly requiresCapabilities: readonly string[];
    readonly side: "client" | "server";
    readonly minRuntimeVersion?: string;
  }

  /** Opaque plugin handle: the plugin id (replaces HMODULE). */
  export type PluginHandle = string;

  export const enum EMainReason { Load = 0, Unload = 1 }

  export interface PluginModule {
    /** Optional static id: lets plugins.ignored skip the module before Supports/Query run. Must equal Query's id. */
    id?: string;
    /**
     * Must return an API version in [0 (RED4EXT_API_VERSION_1_COMPAT_0), 1 (RED4EXT_API_VERSION_1)].
     * Optional for MP compatibility (sdk/red4ext-mp.d.ts): when absent, API 1 is assumed and a warning is logged.
     */
    Supports?(): number;
    Query(info: PluginInfoDraft): Partial<PluginInfoDraft> | void;
    /** Optional, as upstream. Returning false (or throwing/returning a Promise) on Load unloads this plugin only. */
    Main?(handle: PluginHandle, reason: EMainReason, sdk: any): boolean | void;
  }

  export type LoaderPhase = "Module" | "Supports" | "Query" | "Main" | "Config" | "Runtime" | "Sdk" | "Side" |
    "Capabilities" | "Dependencies" | "Load";

  export interface RejectedRecord {
    id: string | null; index: number; reason: string; phase: LoaderPhase;
    kind: "not-a-plugin" | "disabled" | "ignored" | "incompatible";
  }
  export interface IncompatibleRecord { id: string | null; name: string | null; reason: string; phase: LoaderPhase }

  export interface LoaderEntry {
    plugin: PluginModule;
    info: PluginInfo;
    requirements: readonly { id: string; minVersion?: string; maxVersionExclusive?: string }[];
    cleanups: (() => void)[];
    /** "unloading" while Main(Unload) runs; the entry is still returned by getPlugin/requireHandle then. */
    state: "registered" | "skipped" | "loading" | "active" | "unloading" | "failed" | "unloaded" | "incompatible";
    sdk: any;
    index: number;
    apiVersion: number;
    /** true when the module had no Supports export and API 1 was assumed. */
    assumedApi: boolean;
    runtimePending: boolean;
  }

  export type RuntimeVerdict = boolean | null | { compatible: boolean | null; reason?: string };

  export interface SdkValues {
    ApiVersion: { MIN: number; MAX: number };
    SdkVersion: { CURRENT: SemVerLike; MINIMUM?: SemVerLike };
    RuntimeVersions?: { INDEPENDENT?: FileVer };
  }

  export interface PluginLoaderOptions {
    side: "client" | "server";
    values: SdkValues;
    log?: Partial<Console>;
    report?: (entry: { info: { id: string } }, phase: string, error: unknown) => void;
    config?: { plugins?: { enabled?: boolean; ignored?: string[] } } | null;
    capabilities?: Record<string, boolean>;
    runtimeCheck?: ((runtime: FileVer) => RuntimeVerdict) | null;
    validPluginId: (id: unknown) => boolean;
    parseVersion: (v: string) => SemVerObject;
    compareSem: (a: SemVerLike, b: SemVerLike, standard?: boolean) => number;
    /** MP runtime version used for PluginInfo.minRuntimeVersion. */
    mpVersion?: string | null;
    isStopped?: (() => boolean) | null;
  }

  export interface SdkTableParts {
    runtime?: SemVerObject | null | (() => SemVerObject | null);
    logger?: any; hooking?: any; gameStates?: any; scripts?: any;
    extras?: Record<string, any>;
  }

  export interface PluginLoader {
    register(modules: unknown[]): { accepted: LoaderEntry[]; rejected: RejectedRecord[] };
    /** Dependencies outside the batch resolve against entries from earlier register() calls. */
    order(accepted: LoaderEntry[]): { ordered: LoaderEntry[]; skipped: { id: string; reason: string }[] };
    loadAll(ordered: LoaderEntry[], hooks: {
      makeSdk(entry: LoaderEntry): any;
      onLoaded?(entry: LoaderEntry): void;
      onFailed?(entry: LoaderEntry, error: unknown): void;
      isStopped?: () => boolean;
    }): { loaded: LoaderEntry[]; failed: LoaderEntry[] };
    unloadAll(): void;
    getPlugin(handle: PluginHandle): LoaderEntry | null;
    requireHandle(handle: PluginHandle): LoaderEntry;
    getActivePlugins(): PluginInfo[];
    getIncompatiblePlugins(): IncompatibleRecord[];
    getRejected(): RejectedRecord[];
    deferRuntimeCheck(evaluate: (runtime: FileVer) => RuntimeVerdict): { unloaded: string[]; pending: string[] };
    snapshot(): object;
    makeSdkTable(parts: SdkTableParts): Readonly<Record<string, any>>;
  }

  export interface CreatePluginLoader {
    (options: PluginLoaderOptions): PluginLoader;
    makeSdkTable: PluginLoader["makeSdkTable"];
  }
}

// ---- src/loader-config.js, src/plugin-logs.js, src/fault-journal.js (internal) ----
export declare namespace LoaderConfig {
  // Loader configuration, per-plugin logging, dev console and fault journal (src/loader-config.js,
  // src/plugin-logs.js, src/fault-journal.js). Internal loader surface; plugins keep using sdk.logger.
  export type ConfigLevel = "trace" | "debug" | "info" | "warning" | "error" | "critical" | "off";
  export type SinkLevel = "trace" | "debug" | "info" | "warn" | "error" | "critical" | "off";
  export interface LoaderConfig {
    readonly version: 0;
    readonly logging: Readonly<{level: ConfigLevel; flush_on: Exclude<ConfigLevel, "off">; max_files: number; max_file_size: number}>;
    readonly plugins: Readonly<{enabled: boolean; ignored: readonly string[]}>;
    readonly dev: Readonly<{console: boolean; wait_for_debugger: boolean}>;
  }
  export interface LoaderConfigApi {
    parseToml(text: string): Record<string, unknown>;
    defaults(): LoaderConfig;
    validate(obj: unknown, warn?: ((message: string) => void) | null): LoaderConfig;
    load(io: {read(): string | undefined | null; write?: ((text: string) => void) | null; warn?: ((message: string) => void) | null}): LoaderConfig;
    serialize(cfg: LoaderConfig): string;
    describe(cfg: LoaderConfig): readonly string[];
    readonly levelNames: readonly ConfigLevel[];
    canonicalLevel(name: unknown): ConfigLevel | null;
  }
  export function createLoaderConfig(): LoaderConfigApi;
  export interface LoaderPaths {
    readonly side: "server" | "client";
    readonly root: string | null;
    readonly logs: string | null;
    readonly crash: string | null;
    readonly config: string;
    pluginLog(id: string, stamp: string): string;
    loaderLog(stamp: string): string;
  }
  export function createLoaderPaths(options: {side: "server" | "client"; path?: unknown; root?: string; resourceName?: string | null}): LoaderPaths;
  export interface LogSink { log(level: SinkLevel | "warning" | "err", text: string): boolean }
  export interface LogCounts {
    readonly trace: number; readonly debug: number; readonly info: number; readonly warn: number; readonly error: number; readonly critical: number;
    readonly dropped: number; readonly fileErrors: number; readonly level: SinkLevel; readonly files: Readonly<Record<string, string>>; readonly fileOutput: boolean;
  }
  export interface PluginLogs {
    forPlugin(id: string): LogSink;
    readonly loader: LogSink;
    readonly levels: readonly SinkLevel[];
    readonly level: SinkLevel;
    setLevel(name: SinkLevel | "warning" | "err"): SinkLevel;
    flushAll(): void;
    close(): void;
    rotateAll(pluginIds?: string[]): number;
    counts(): LogCounts;
  }
  /** File stem of the loader log ("red4ext_mp.loader"); contains '.', so it never equals a plugin id. */
  export const RED4EXT_MP_LOADER_LOG_STEM: "red4ext_mp.loader";
  export function createPluginLogs(options: {side: "server" | "client"; config: LoaderConfig; console: Pick<Console, "debug" | "info" | "warn" | "error" | "log">; fs?: unknown; path?: unknown; paths: LoaderPaths; now?: () => number}): PluginLogs;
  /** Server: the command is read-only (players invoke it) and each call is logged at warn with the player id. */
  export function createDevConsole(options: {commands?: {add(name: string, cb: (...args: any[]) => void): void; remove?(name: string): void} | null; sinks: PluginLogs; describe?: () => readonly string[]; getDiagnostics?: () => any; side: "server" | "client"; config: LoaderConfig; console?: Pick<Console, "info" | "log">; now?: () => number}): () => void;
  export interface FaultEntry { readonly plugin: string; readonly phase: string; readonly message: string; readonly location: string | null; readonly time: number }
  export interface SessionEvent { readonly name: string; readonly detail: string | null; readonly time: number }
  export interface FaultJournal {
    record(pluginId: string | null, phase: string, error: unknown): FaultEntry;
    list(): FaultEntry[];
    writeCrashReport(reason?: string): string | null;
    sessionEvent(name: string, detail?: unknown): SessionEvent;
    sessionEvents(): SessionEvent[];
    loadingScreenState(value: unknown): string;
    locate(stack: unknown): string | null;
    clear(): void;
  }
  export function createFaultJournal(options: {side: "server" | "client"; sink: LogSink; fs?: unknown; path?: unknown; paths?: LoaderPaths | null; now?: () => number; limit?: number; maxReports?: number}): FaultJournal;
  export const RED4EXT_MP_LOADING_SCREEN_STATES: Readonly<Record<1 | 2 | 3 | 4, "Started" | "Loading" | "PreEnded" | "Hidden">>;
}

// ---- src/game-state-system.js, src/script-registry.js, src/hook-chains.js, tools/script-report.cjs ----
export declare namespace Lifecycle {
  // Types for src/game-state-system.js and src/script-registry.js (bundled), src/hook-chains.js
  // (repo-only, not bundled) and tools/script-report.cjs (build-time).

  /** Named hook target. Numeric (address) targets throw "Address-based Attach unavailable". */
  export interface HookTarget {className:string; methodName:string; mode:"before"|"after"|"override"}
  /** Detach target: mode omitted detaches every mode at that class+method. */
  export interface HookDetachTarget {className:string; methodName:string; mode?:"before"|"after"|"override"}
  /** Out-holder for the v1 "original" trampoline. call is usable only while the detour runs; null after Detach. */
  export interface HookOriginal {call:((...args:any[])=>any)|null}
  /** Override detour: receives (self, ...args, next). next(...args) runs the previous detour or the game method. */
  export type OverrideDetour = (self:unknown, ...argsAndNext:any[]) => any;
  export type ObserverDetour = (self:unknown, ...args:any[]) => void;

  export interface V1Hooking {
    /** RED4ext v1 Hooking::Attach. false for unknown handle, null target, invalid mode, non-function or async
     * detour, a missing host function (mp.game.override/observeBefore/observeAfter, checked at Attach time even
     * when the install is deferred to onInit) or host failure. An error thrown by the game method below next()
     * propagates unchanged to the caller and is not reported against the plugin. */
    Attach(handle:string, target:HookTarget, detour:OverrideDetour|ObserverDetour, original?:HookOriginal):boolean;
    /** Throws: address hooks are unavailable on CyberMP. */
    Attach(handle:string, target:number|bigint, detour?:unknown, original?:unknown):never;
    /** Target object: removes all of this plugin's hooks there (true if count > 0). String: a token from ObserveBefore/Override. */
    Detach(handle:string, target:HookDetachTarget|string):boolean;
    /** Throws "Address-based Detach unavailable": address hooks are unavailable on CyberMP. */
    Detach(handle:string, target:number|bigint):never;
  }

  /** Replaces CGameApplication* (adapted, partial: no game application object is exposed). Frozen. */
  export interface GameStateContext {
    readonly state:0|1|2|3;
    readonly stateName:"BaseInitialization"|"Initialization"|"Running"|"Shutdown";
    readonly side:"client"|"server";
    /** Host stage that entered the state (client: onTweak/onInit/onGameLoaded; resourceStop for Shutdown). */
    readonly stage:string|null;
    /** Increments for every update pass (tick). */
    readonly frame:number;
  }
  /** RED4ext v1 GameState. Returning false keeps the callback; anything else (true, undefined) removes it.
   * A thrown exception is reported (once until the callback succeeds again) and the callback is kept; this
   * adapts upstream, which re-invokes a throwing callback at once. Callbacks are removed when the plugin
   * unloads. Callbacks must be synchronous. */
  export interface GameStateV1 {
    OnEnter?(ctx:GameStateContext):boolean|void;
    OnUpdate?(ctx:GameStateContext):boolean|void;
    OnExit?(ctx:GameStateContext):boolean|void;
  }
  export interface V1GameStates {
    /** false (and a reported reason) for an unloaded plugin, an invalid type/state, a state that already ended,
     * or a missing tick source. */
    Add(handle:string, type:0|1|2|3, state:GameStateV1):boolean;
  }

  export interface V1Scripts {
    /** Compiled .redscript(s) file or folder declared in assets.json. .reds returns false (no compiler on CyberMP).
     * false ("Plugin inactive") after the plugin unloaded. */
    Add(handle:string, path:string):boolean;
    /** Global, like upstream. Recorded for diagnostics and the script report; not passed to a compiler. */
    RegisterNeverRefType(name:string):boolean;
    RegisterMixedRefType(name:string):boolean;
  }
  export interface ScriptRegistrySnapshot {
    format:1;
    scripts:{plugin:string; path:string}[];
    neverRef:string[];
    mixedRef:string[];
    /** Names registered as both kinds (upstream keeps both). */
    conflicts:string[];
  }

  export type ScriptFindingSeverity = "CONFLICT"|"ERROR"|"WARN";
  export type ScriptFindingCode = "REPLACE_REPLACE"|"REPLACE_WRAP"|"DUPLICATE_MEMBER"|"DUPLICATE_TYPE"|"NATIVE_FUNC"|
    "COMPILED_UNDECLARED"|"COMPILED_INVALID"|"COMPILED_MISSING"|"SOURCES_NOT_COMPILED"|"REF_KIND_CONFLICT"|
    "ASSETS_INVALID"|"META_INVALID"|"FILE_LIMIT"|"FILE_TOO_LARGE";
  export interface ScriptFinding {
    severity:ScriptFindingSeverity; code:ScriptFindingCode; message:string; plugins:string[];
    refs:{plugin:string|null; file:string; line:number}[];
  }
  /** Output of tools/script-report.cjs (analyzeScripts / --json). */
  export interface ScriptReport {
    format:1; plugins:string[]; files:number; findings:ScriptFinding[];
    incompatiblePlugins:string[]; ok:boolean; exitCode:0|1;
  }
  /** Optional plugins/<id>/scripts.json read by the script report. */
  export interface PluginScriptsMeta {neverRef?:string[]; mixedRef?:string[]; compiled?:string[]}
}

declare global {
  const RED4extMPHashing: Readonly<Hashing.HashingApi>;
  const RED4extMPContainers: Containers.Containers;
  const RED4extMPNativeEnums: NativeEnums.NativeEnums;
}
