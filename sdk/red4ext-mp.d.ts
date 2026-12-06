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
export interface Capabilities {binaryAbi:false;addressHooks:false;engineTypeRegistration:false;compiledAssets:true;namedHooks:boolean;nativeTypes:boolean;gameLifecycle:boolean;runningTicks:boolean;tweakDB:boolean;rpc:boolean;services:true;localRTTI:true;typedValues:true;entityBridge:boolean;typedEvents:true;stateReplication:boolean;persistentState:boolean;entityComponents:boolean}
export interface Dependency {id:string;minVersion?:string;maxVersionExclusive?:string}
export interface PluginInfo { id:string; name?:string; author?:string; version:string; dependencies?:(string|Dependency)[]; minRuntimeVersion?:string; requiresCapabilities?:Capability[]; side?:"client"|"server" }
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
export interface Plugin { Query():PluginInfo; Supports?():1; Main(handle:string,reason:MainReason,sdk:Sdk):boolean|void }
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
  apiVersion:1; version:string; runtime:"CyberMP"; side:"client"|"server";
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
    Add(handle:string, type:2, state:GameStateCallbacks<void>):boolean;
    Add(handle:string, type:GameState, state:GameStateCallbacks):boolean;
  };
  hooking:{
    Attach(handle:string,target:{className:string;methodName:string;mode:"before"|"after"|"override"},callback:(...args:any[])=>any):string;
    /** Releases a token owned by this plugin instance. An installed override target can be reused immediately. */
    Detach(handle:string,token:string):boolean;
    ObserveBefore(cls:string,method:string,callback:(...args:any[])=>void):string;
    ObserveAfter(cls:string,method:string,callback:(...args:any[])=>void):string;
    Override(cls:string,method:string,callback:(...args:any[])=>any):string;
  };
  scripts:{annotationScope:"plugin-local";Add(handle:string,path:string):boolean;RegisterNeverRefType(name:string):boolean;RegisterMixedRefType(name:string):boolean;GetRegisteredType(name:string):"neverRef"|"mixedRef"|undefined;ListRegisteredTypes():{name:string;kind:"neverRef"|"mixedRef"}[]};
  game:{
    GetPlayer():unknown;GetSingleton(name:string):unknown;ToVariant(value:unknown,type:string):unknown;FromVariant(value:unknown):unknown;
    hashes:Record<"toCname"|"fromCname"|"toResref"|"fromResref"|"toTweakdbid"|"fromTweakdbid",(input:string)=>string>;
    TweakDB:{GetFlat(key:string):unknown;GetRecord(key:string):unknown;GetRecords(key:string):unknown[];Query(key:string):string[];SetFlat(key:string,value:unknown):boolean;SetFlats(key:string,values:unknown[]):boolean;SetFlatNoUpdate(key:string,value:unknown):boolean;Update(key:string):boolean;UpdateRecord(key:string):boolean;CreateRecord(key:string,type:string):boolean};
  };
  onDispose(callback:()=>void):void;
}
