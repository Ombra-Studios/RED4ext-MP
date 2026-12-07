# Matrice de compatibilitate v0.3.1

Clasificări folosite: **real** (face același lucru ca upstream), **adaptat** (echivalent onest, diferențele sunt documentate), **controlat de gazdă** (cod real peste un API CyberMP documentat, cu un indicator de capabilitate fals când funcția lipsește), **blocat** (aruncă o eroare clară „unavailable” sau nu există echivalent). Nimic nu întoarce succes fără să fi făcut operația.

## Rezumat

| Zonă | Acoperit | Detalii |
|---|---|---|
| API-ul de plugin v1 | **34 din 34** | 2 real, 28 adaptat, 4 controlat de gazdă, 0 blocat |
| Loaderul (lista L1–L12) | **12 din 12** | 2 real, 10 adaptat, 0 blocat; vezi tabelul „Loader” |
| RED4ext.SDK (155 de elemente inventariate) | 113 din 155 (≈ 73%) | 30 real, 68 adaptat, 15 controlat de gazdă; 42 blocate (memoria procesului, ABI binar, interne ale motorului, API-uri CyberMP nedocumentate, membri adăugați de moduri) |

SDK-ul nu poate ajunge la 100%: elementele blocate cer acces la memoria procesului, relocări de adrese sau API-uri pe care docs.cyber.mp nu le documentează. Inventarul complet al SDK-ului (ID, clasificare, ce acoperă) este în [`sdk-inventory.json`](sdk-inventory.json) și în tabelul de mai jos; `tests/sdk-inventory.test.cjs` verifică numerele din acest rezumat, din `README.md` și din `CHANGELOG.md`, tabelele de mai jos și tabelele per modul față de acel fișier.

## API-ul de plugin v1 (34)

| RED4ext v1 | RED4ext-MP | Clasificare |
|---|---|---|
| `Supports` | opțional: fără `Supports`, API 1 este presupus, cu avertisment (upstream, `PluginSystem::CreatePlugin`, nu tratează un modul fără `Supports` ca plugin); acceptă 0 (`COMPAT_0`) și 1 | adaptat |
| `Query` | obiect returnat sau completarea schiței `PluginInfo`; câmpurile sunt citite o singură dată | real |
| `Main` | opțional; `Load`/`Unload` în ordinea `PluginSystem`; `false`/excepție la `Load` descarcă pluginul | real |
| `Sdk.runtime` | numele echivalent este `sdk.runtimeVersion`, deoarece `sdk.runtime` păstrează contractul v0.1 (`"CyberMP"`, aceeași valoare ca `sdk.host`). `sdk.runtimeVersion` are forma upstream (`const SemVer*`), iar extensia MP `sdk.runtimeFileVer` dă `FileVer`-ul. Nicio pagină docs.cyber.mp nu oferă versiunea jocului; sonda implicită citește, după `onGameLoaded`, `new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion()`: constructor MpClasses documentat și membri vanilla (`inkMenuScenario.GetSystemRequestsHandler` și `inkISystemRequestsHandler.GetGameVersion` din `@cybermp/client-types@2.7.1`; Codeware doar apelează primul în `scripts/UI/inkSystemRequestsHandler.reds` și adaugă numai câmpuri handler-ului). Getter-ul Codeware `ScriptGameInstance.GetSystemRequestsHandler` rămâne refuzat. Regula din `Runtime.hpp` (2.50 → 2.5.0; `null` pentru hotfixuri și pe server) se aplică rezultatului; dacă sonda lipsește sau eșuează, starea este `failed` și valorile rămân `null`. `createRuntime({gameVersionProbes})` înlocuiește sonda implicită (`[]` o dezactivează) | controlat de gazdă (sondă vanilla prin inkMenuScenario) |
| `Logger` (24: `Trace`…`Critical` × simplu/`F`/`W`/`WF`) | server cu `fs`: fișier rotit per plugin + consolă, filtrate de `logging.level`; altfel consolă; subset `printf` pentru valori JS | adaptat |
| `Hooking.Attach` | țintă `{className, methodName, mode}` peste `mp.game.observeBefore/observeAfter/override`; `original` ca obiect-suport; întoarce token | controlat de gazdă |
| `Hooking.Detach` | după token sau după țintă (toate hook-urile pluginului acolo); la descărcarea pluginului toate hook-urile lui sunt eliberate | controlat de gazdă |
| `GameStates.Add` | client: etapele CyberMP și `mp.setTick`; server: portul `StateSystem` pe `setTimeout` | controlat de gazdă |
| `Scripts.Add` | doar `.redscript(s)` precompilate, declarate în `assets.json`; aruncă în loc de `false` pentru căi invalide, întoarce `false` la limita registrului global | adaptat |
| `Scripts.RegisterNeverRefType` / `RegisterMixedRefType` | listă per plugin + listă globală pentru diagnostic; fără compilator | adaptat |

Adresele (`Attach`/`Detach` cu număr) aruncă `Address-based ... unavailable`: nu există hook-uri pe adrese în CyberMP.

## Loader

| # | Funcție | RED4ext-MP | Clasificare | Document |
|---|---|---|---|---|
| L1 | Descoperirea pluginurilor | `tools/discover-plugins.cjs` la build: `plugins.json` are prioritate, apoi `plugins/` la adâncime 1; legăturile simbolice sunt sărite | adaptat | [PLUGIN-LOADER](PLUGIN-LOADER.md) |
| L2 | `plugins.enabled` | `config.toml` pe server (`data/red4ext_mp`); clientul folosește valorile implicite | adaptat | [LOADER-CONFIG-LOGGING](LOADER-CONFIG-LOGGING.md) |
| L3 | `plugins.ignored` | după ID (sau `id` static, înainte de `Supports`/`Query`) și la build după numele directorului | adaptat | idem |
| L4 | Verificarea `Supports` / versiunea API | interval `[0, 1]`, ca upstream; abatere: un modul fără `Supports` este acceptat cu API 1 presupus și un avertisment (upstream nu îl tratează ca plugin) | adaptat | [PLUGIN-LOADER](PLUGIN-LOADER.md) |
| L5 | Validarea `PluginInfo` (nume, autor, versiune, SDK minim 0.5.0) | ca upstream, cu avertismente MP pentru câmpuri lipsă | adaptat | idem |
| L6 | Verificarea runtime-ului jocului | client: amânată la `onGameLoaded`, apoi descărcare târzie, după versiunea citită de sonda implicită (vezi `Sdk.runtime`) sau de sondele integratorului; dacă versiunea rămâne necunoscută, pluginurile non-`independent` rămân încărcate și în așteptare (nu se presupune nimic); server: doar `independent` | adaptat (amânat; depinde de sonda controlată de gazdă) | idem |
| L7 | Ordinea după dependențe, cicluri, versiuni | izolare per plugin; dependenții unui plugin omis sunt omiși | adaptat | idem |
| L8 | `Main(Load)` cu izolare | un plugin eșuat primește `Main(Unload)` și este descărcat singur, cu tot ce a înregistrat (hook-uri, stream-uri, tipuri, servicii) | real | idem |
| L9 | Descărcarea la oprire | ordine inversă, `Main(Unload)` apoi curățările | real | idem |
| L10 | Handle-uri de plugin | handle = ID; valid și în timpul `Main(Unload)` | adaptat | idem |
| L11 | Tabela `Sdk` v1 | `runtime` (`"CyberMP"`, contractul v0.1; SemVer-ul upstream este în `runtimeVersion`), `logger`, `hooking`, `gameStates`, `scripts` + extensii MP (`runtimeVersion`, `host`, `runtimeFileVer`, `runtimeInfo` etc.) | adaptat | idem |
| L12 | Lista pluginurilor incompatibile și logurile | `diagnostics().incompatible`/`rejected`, log de loader și loguri per plugin rotite, jurnal de defecte, raport `crash/` | adaptat | [LOADER-CONFIG-LOGGING](LOADER-CONFIG-LOGGING.md) |

### Componente upstream în afara listei L1–L12

Aceste componente ale `src/dll` nu sunt funcții ale loaderului vizibile pluginurilor și nu intră în numărul de mai sus. Sunt listate ca să fie clar ce s-a întâmplat cu fiecare.

| Componentă upstream | RED4ext-MP | Clasificare |
|---|---|---|
| `Config.cpp` (restul cheilor) | `config.toml`: `logging.*`, `dev.*` | adaptat |
| `Paths.cpp` | `createLoaderPaths`: `data/red4ext_mp` pe server | adaptat |
| `LoggerSystem::RotateLogs` | `rotateAll(id-uri)`, păstrează și fișierele pluginurilor eliminate | adaptat |
| `DevConsole.cpp` | comanda `red4ext` prin `mp.commands`; pe server doar în citire, cu limită per jucător | adaptat |
| `dev.wait_for_debugger` | doar un avertisment în log; nu există API pentru depanator | blocat |
| `Hooks/AssertionFailed.cpp` | jurnal de defecte ale pluginurilor JS; aserțiunile motorului nu pot fi capturate | adaptat |
| `Hooks/gsmState_SessionActive.cpp` | evenimente de sesiune din evenimentele documentate ale resursei | adaptat |
| `Hooks/ValidateScripts.cpp` | raportul de scripturi la build (`npm run script-report`) | adaptat |
| `Hooks/InitScripts.cpp`, `LoadScripts.cpp`, `LoadScriptBlob.cpp`, `ExecuteProcess.cpp`, `ScriptCompiler/*` | nu există compilator redscript pe CyberMP; se livrează doar `.redscripts` precompilate | blocat |
| `Hooks/CGameApplication.cpp`, `States/*`, `StateSystem` | `GameStates.Add` (vezi API-ul v1) | adaptat |
| `Hooks/CollectSaveableSystems.cpp` (`loader.saveableSystems`) | funcție internă a motorului, la nivel de adresă; CyberMP nu documentează cârlige pentru salvări | blocat |
| `Hooks/WinMain.cpp`, `Hooks/QuickExit.cpp`, `Main.cpp`, `App.cpp` | pornirea și oprirea resursei (`resourceStop`) în ordine fixă (`server-entry.js`: configurație, loguri și jurnal, apoi pluginurile; `client-entry.js`: direct pluginurile); sortarea `ESystemType` nu este portată ca modul separat | adaptat |
| `Addresses.cpp`, `DetourTransaction.cpp`, `MemoryProtection.cpp`, `Image.cpp` | adrese, Detours și protecția memoriei: blocate prin proiect; verificarea `Image::IsCyberpunk()` nu are echivalent (manifestul resursei alege `server_script`/`client_script`) | blocat |

## RED4ext.SDK

| Zonă SDK | RED4ext-MP | Clasificare | Document |
|---|---|---|---|
| Hashing: FNV1a32/64, CRC32, Murmur3, CName, TweakDBID, NodeRef, ResourcePath, TagList | `sdk.hashing` | real (CNamePool: adaptat / controlat de gazdă; `ResourceReference`: adaptat, încărcarea aruncă) | [HASHING](HASHING.md) |
| Versiuni, enumerări, tipuri valoare, matematică, timp, `Align` | `sdk.values` | real (cu excepțiile din tabel; `sdk.meta.Common`: blocat) | [SDK-VALUES](SDK-VALUES.md) |
| Containere, șiruri, buffere, handle-uri, sincronizare, JobQueue, stream-uri | `sdk.containers`, `sdk.jobs`, `sdk.fileStreams` | adaptat (`DeferredDataBuffer`: blocat) | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| Enumerările generate (1098) | `sdk.nativeEnums` | real | [NATIVE-ENUMS](NATIVE-ENUMS.md) |
| Clasele generate (metadate, opt-in la build), layout-uri de valori ale motorului, `FlatValues` | `sdk.nativeClasses`, `sdk.engineLayouts` | adaptat (instanțele claselor, `BitSetDynamicBase`, `RenderProxyTransform`, `CreateFlatValue`: blocat) | [CATALOGS](CATALOGS.md) |
| `CRTTISystem` local (clase, enumerări, bitfield-uri, funcții, apeluri de înregistrare) | `sdk.rttiSystem` | adaptat (local, nevizibil pentru motor; clasele motorului doar ca vederi de metadate în build-ul opt-in) | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `ExecuteFunction`, apeluri statice, `GetClass`, `New`, `GetSystem`, `Variant`, `TweakDB`, `SystemUpdate`, `IGameSystem`, funcții native, `CStack` | `sdk.natives`, `sdk.scripting.Stack` | controlat de gazdă / adaptat (apelurile statice, `GetClass` și `New` doar pentru clase vanilla, cu catalogul MpClasses opt-in; intrările-sistem, clasele din moduri, `CStackFrame` și mutatorii TweakDB nedocumentați: blocat; `HasQuery`: adaptat) | [GAME-NATIVES](GAME-NATIVES.md) |
| Fizică (`Trace`), `CGameEngine` (vedere read-only), interfețele `IGameSystem`, `OnStreamingWorldLoaded`/`IsSavingLocked`, `entEntity`, `inkWidget`, `ISerializable` | `sdk.facades` | adaptat / controlat de gazdă (`Terminate` pe client și pauza: controlat de gazdă; codul de ieșire, hook-urile de salvare, `physicsQueryFilter`, componentele Codeware, `PostLoad`: blocat) | [GAME-FACADES](GAME-FACADES.md) |
| `ScriptReport`, `ResourceDepot` (indexul arhivelor resursei), `CreateScripted` | `sdk.scripting.ScriptReport`, `sdk.resourceDepot` | adaptat (`CreateScripted` și depozitul viu: blocat) | [BUILD-TOOLS](BUILD-TOOLS.md) |

### Inventarul complet RED4ext.SDK (155)

Sursa de adevăr este [`sdk-inventory.json`](sdk-inventory.json). Fiecare element are un ID stabil; antetele `Detail/*` și ajutoarele interne sunt incluse în elementul pe care îl servesc.

| ID | Clasificare | Acoperă | Document |
|---|---|---|---|
| `sdk.api.Version` | real | `Api/ApiVersion.hpp`, `Version.hpp`, `Api/v1/Version.hpp` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.api.SemVer` | real | `Api/v1/SemVer.hpp` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.api.FileVer` | real | `Api/v1/FileVer.hpp` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.api.Runtime` | real | `Api/v1/Runtime.hpp` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.enums` | real | `EMainReason`, `EGameStateType`, `ERTTIType`, `EEngineState` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.EntityID` | real | `EntityID` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.PersistentID` | real | `PersistentID` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.TweakDBID` | real | `TweakDBID` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.ItemID` | real | `ItemID` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.Opaque` | adaptat | `CDateTime`, `CGUID`, `CRUID`, `CRUIDRef`, `EditorObjectID` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.native.EngineLayouts` | adaptat | `LocalizationString`, `gamedataLocKeyWrapper`, `MessageResourcePath`, `RuntimeEntityRef`, `CurvePoint`, `CurveBuffer`, `CurveData`, `ScriptRef`, `BlobSpan`, `BlobView` | [CATALOGS](CATALOGS.md) |
| `sdk.native.EngineLayouts.Unported` | blocat | `BitSetDynamicBase`, `RenderProxyTransform` | [CATALOGS](CATALOGS.md) |
| `sdk.math.Vectors` | real | `Vector2`, `Vector3`, `Vector4` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Quaternion` | real | `Quaternion`, `EulerAngles` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Transform` | real | `Transform` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Box` | real | `Box` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.WorldPosition` | real | `WorldPosition` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.time.GameTime` | real | `GameTime` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.time.EngineTime` | real | `EngineTime` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.physics.TraceResultShape` | adaptat | `physicsTraceResult`, `physicsFilterData` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.physics.Trace` | adaptat | `Trace` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.physics.Trace.QueryFilter` | blocat | `physicsQueryFilter`, `QueryPreset`, `Overlap` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.utils.Align` | real | `AlignUp`, `AlignDown` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.meta.Common` | blocat | `Common.hpp`, `Meta.hpp`, `InstanceType.hpp` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.hashing.FNV1a32` | real | `FNV1a32` | [HASHING](HASHING.md) |
| `sdk.hashing.FNV1a64` | real | `FNV1a64` | [HASHING](HASHING.md) |
| `sdk.hashing.CRC32` | real | `CRC32` | [HASHING](HASHING.md) |
| `sdk.hashing.Murmur3` | real | `Murmur3_32` | [HASHING](HASHING.md) |
| `sdk.hashing.CStringHash` | real | `HashMapHash<CString>` | [HASHING](HASHING.md) |
| `sdk.hashing.CName` | real | `CName` | [HASHING](HASHING.md) |
| `sdk.hashing.CNamePool.Add` | adaptat | `CNamePool::Add` | [HASHING](HASHING.md) |
| `sdk.hashing.CNamePool.Get` | controlat de gazdă | `CNamePool::Get` | [HASHING](HASHING.md) |
| `sdk.hashing.TweakDBID` | real | `TweakDBID(name)`, `TweakDBID operator+` | [HASHING](HASHING.md) |
| `sdk.hashing.NodeRef` | real | `NodeRef`, `GlobalNodeRef`, `GlobalNodeID` | [HASHING](HASHING.md) |
| `sdk.hashing.ResourcePath` | real | `ResourcePath` | [HASHING](HASHING.md) |
| `sdk.hashing.ResourceReference` | adaptat | `ResourceReference`, `ResourceAsyncReference` | [HASHING](HASHING.md) |
| `sdk.hashing.TagList` | real | `redTagList` | [HASHING](HASHING.md) |
| `sdk.containers.DynArray` | adaptat | `DynArray` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.containers.StaticArray` | adaptat | `StaticArray` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.containers.SortedArray` | adaptat | `SortedArray`, `SortedUniqueArray` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.containers.Span` | adaptat | `Span` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.containers.HashMap` | adaptat | `HashMap` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.containers.Map` | adaptat | `Map` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.string.CString` | adaptat | `CString` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.string.StringView` | adaptat | `StringView` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.buffer.RawBuffer` | adaptat | `RawBuffer` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.buffer.DataBuffer` | adaptat | `DataBuffer` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.buffer.SharedDataBuffer` | adaptat | `SharedDataBuffer` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.buffer.DeferredDataBuffer` | blocat | `DeferredDataBuffer` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.buffer.BufferView` | adaptat | `BufferView`, `BufferIterator` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.callback.Callback` | adaptat | `Callback` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.sync.SpinLock` | adaptat | `SpinLock` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.sync.SharedSpinLock` | adaptat | `SharedSpinLock` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.sync.Mutex` | adaptat | `Mutex` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.sync.ScopedLock` | adaptat | `ScopedLock`, `ScopedSharedLock` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.handle.Handle` | adaptat | `Handle`, `MakeHandle` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.handle.WeakHandle` | adaptat | `WeakHandle` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.mem.SharedPtr` | adaptat | `SharedPtr`, `MakeShared` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.mem.UniquePtr` | adaptat | `UniquePtr`, `MakeUnique` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.jobs.JobQueue` | adaptat | `JobQueue` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.jobs.Primitives` | adaptat | `JobHandle`, `JobGroup`, `JobFamily`, `JobParamSet` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.jobs.ParallelJobClosure` | adaptat | `ParallelJobClosure` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.io.MemoryStream` | adaptat | `BaseStream` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.io.FileStream` | adaptat | `BaseStream (fișier)` | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| `sdk.generated.Enums` | real | `Scripting/Natives/Generated/** enum class` | [NATIVE-ENUMS](NATIVE-ENUMS.md) |
| `sdk.generated.Classes` | adaptat | `Scripting/Natives/Generated/** struct (metadate)` | [CATALOGS](CATALOGS.md) |
| `sdk.generated.Classes.Instances` | blocat | `Scripting/Natives/Generated/** struct (instanțe și layout în memorie)` | [CATALOGS](CATALOGS.md) |
| `sdk.rtti.Get` | adaptat | `CRTTISystem::Get` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.TypeLookup` | adaptat | `GetType`, `GetTypeByAsyncId`, `GetClass`, `GetClassByScriptName`, `GetEnum`, `GetEnumByScriptName`, `GetBitfield` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.FunctionLookup` | adaptat | `GetFunction`, `GetFunctionByHash` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.Enumeration` | adaptat | `GetNativeTypes`, `GetClasses`, `GetDerivedClasses`, `GetEnums`, `GetBitfields`, `GetGlobalFunctions`, `GetClassFunctions` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.RegisterType` | adaptat | `RegisterType`, `UnregisterType` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.RegisterFunction` | adaptat | `RegisterFunction`, `UnregisterFunction` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.Callbacks` | adaptat | `AddRegisterCallback`, `AddPostRegisterCallback` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.RTTIRegistrator` | adaptat | `RTTIRegistrator::Add`, `GetNextId` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.ScriptNames` | adaptat | `RegisterScriptName`, `ConvertNativeToScriptName`, `ConvertScriptToNativeName` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.IType` | adaptat | `IType` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CClass` | adaptat | `CClass` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CEnum` | adaptat | `CEnum` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CBitfield` | adaptat | `CBitfield` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CompoundTypes` | adaptat | `CRTTIArrayType`, `CRTTIStaticArrayType`, `CRTTINativeArrayType`, `CRTTIHandleType`, `CRTTIWeakHandleType`, `CRTTIResourceReferenceType`, `CRTTIResourceAsyncReferenceType`, `CRTTIScriptReferenceType` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CProperty` | adaptat | `CProperty` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CBaseFunction` | adaptat | `CBaseFunction`, `CGlobalFunction`, `CClassFunction`, `CClassStaticFunction` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.IScriptable` | adaptat | `IScriptable` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.TTypedClass` | adaptat | `TTypedClass` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.Dump` | adaptat | `Dump/Reflection.hpp` | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `sdk.rtti.CreateScripted` | blocat | `CClass::CreateScripted` | [BUILD-TOOLS](BUILD-TOOLS.md) |
| `sdk.rtti.StringTable` | blocat | `StringTable` | — |
| `sdk.serialization.ISerializable` | adaptat | `ISerializable (GetClassName/IsA/IsExactlyA pe handle-uri vii)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.serialization.ISerializable.PostLoad` | blocat | `PostLoadParams`, `PostLoad`, `Clone` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.scripting.Stack` | adaptat | `CStack` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.scripting.StackFrame` | blocat | `CStackFrame`, `CStackFrame::GetParameter` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.scripting.OpcodeHandlers` | blocat | `OpcodeHandlers` | — |
| `sdk.scripting.ScriptReport` | adaptat | `ScriptReport` | [BUILD-TOOLS](BUILD-TOOLS.md) |
| `sdk.scripting.Script` | blocat | `Scripting/Script.hpp` | — |
| `sdk.natives.ExecuteGlobalFunction` | controlat de gazdă | `ExecuteGlobalFunction` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteFunction` | controlat de gazdă | `ExecuteFunction (instanță)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteStaticFunction` | adaptat | `ExecuteFunction(className)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteStaticFunction.SystemEntries` | blocat | `ExecuteFunction(systemClassName)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteStaticFunction.ModEntries` | blocat | `ExecuteFunction(modClassName)`, `New(modClassName)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GetClass` | adaptat | `GetClass` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.New` | controlat de gazdă | `New` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ScriptGameInstance` | controlat de gazdă | `ScriptGameInstance`, `GetSystem` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GetSingleton` | controlat de gazdă | `GetSingleton` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.Variant` | controlat de gazdă | `Variant` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.Variant.Local` | adaptat | `Variant (local)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.RegisterNativeFunction` | controlat de gazdă | `RegisterNativeFunction`, `RegisterClassFunction` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.SystemUpdate` | real | `UpdateTickGroup`, `UpdateBucketEnum`, `UpdateBucketMask`, `UpdateBucketStage` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.UpdateRegistrar` | adaptat | `UpdateRegistrar::Register` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.IGameSystem` | adaptat | `IGameSystem` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.IGameSystem.SaveHooks` | adaptat | `OnStreamingWorldLoaded`, `IsSavingLocked` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.natives.IGameSystem.SaveHooks.Pause` | controlat de gazdă | `OnGamePaused`, `OnGameResumed` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.natives.IGameSystem.SaveHooks.SaveRestore` | blocat | `OnBeforeGameSave`, `OnAfterGameSave`, `OnGameRestored`, `OnGamePrepared` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.natives.IGameSystem.SaveHooks.Stream` | blocat | `OnGameSave`, `OnGameLoad` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.natives.LaunchParameters` | adaptat | `LaunchParameters` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GameVersion` | controlat de gazdă | `detectarea versiunii jocului` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Read` | controlat de gazdă | `GetFlatValue`, `GetValue`, `TryGetValue`, `GetRecord`, `TryGetRecord`, `GetRecordsByType`, `Query`, `TryQuery` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Write` | controlat de gazdă | `CreateRecord`, `UpdateRecord`, `SetFlat`, `SetFlats`, `SetFlatNoUpdate` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.RecordBaseHash` | real | `CreateTDBRecord base hash` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Queries` | blocat | `AddQuery`, `ReplaceQuery` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Queries.Has` | adaptat | `HasQuery` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Flats` | blocat | `AddFlat`, `AddFlats`, `RemoveFlat` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.RemoveRecord` | blocat | `RemoveRecord` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.FlatValues` | adaptat | `GetDefaultFlatValue` | [CATALOGS](CATALOGS.md) |
| `sdk.tweakdb.FlatValues.Create` | blocat | `CreateFlatValue` | [CATALOGS](CATALOGS.md) |
| `sdk.tweakdb.GroupTag` | blocat | `AddGroupTag`, `ReplaceGroupTag`, `HasGroupTag` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.gameapp.CGameApplication` | adaptat | `CGameApplication`, `CBaseGameApplication`, `CGameOptions` | [HOOKS-STATES-SCRIPTS](HOOKS-STATES-SCRIPTS.md) |
| `sdk.mem.Allocator` | blocat | `Memory/Allocators.hpp`, `IAllocator` | — |
| `sdk.mem.Pools` | blocat | `Memory/Pool.hpp`, `Memory/Pools.hpp` | — |
| `sdk.mem.NewDelete` | blocat | `Memory/Utils.hpp` | — |
| `sdk.mem.Vault` | blocat | `Memory/Vault.hpp` | — |
| `sdk.tls.TLS` | blocat | `TLS` | — |
| `sdk.gameengine` | adaptat | `CGameEngine::Get (fațadă read-only)`, `GameInstance (handle opac)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.gameengine.Internals` | blocat | `CBaseEngine (câmpuri: scripts*, terminating/exitStatus, hWnd)`, `CBaseEngine::TakeScreenshot`, `GameInstance::GetSystem(IType*)/systemInstances` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.gameengine.Terminate` | controlat de gazdă | `CBaseEngine::Terminate (client, fără cod de ieșire)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.gameengine.Terminate.ExitStatus` | blocat | `CBaseEngine::Terminate(exitStatus)`, `Terminate pe server` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.gamesystem.Interfaces` | adaptat | `IGameSystem (părțile 1–2: mp.game, ScriptGameInstance.Get* verificat cu IsA, ScriptableSystemsContainer.Get)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.gamesystem.Interfaces.PluginDefined` | blocat | `sisteme definite de plugin` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.resource.LoadAsync` | blocat | `ResourceLoader::LoadAsync`, `ResourceRequest` | — |
| `sdk.resource.Token` | blocat | `ResourceToken` | — |
| `sdk.resource.Depot.Index` | adaptat | `ResourceDepot (fațadă peste index)`, `Archive`, `ArchiveGroup` | [BUILD-TOOLS](BUILD-TOOLS.md) |
| `sdk.resource.Depot.Live` | blocat | `ResourceDepot::RequestResource`, `GetAllocator`, `arhivele jocului și ale modurilor` | [BUILD-TOOLS](BUILD-TOOLS.md) |
| `sdk.resource.Bank` | blocat | `ResourceBank`, `ResourceBankEntry`, `ResourceCacheEntry` | — |
| `sdk.resource.CResource` | blocat | `CResource` | — |
| `sdk.package.Package` | blocat | `PackageHeader`, `PackageReader`, `ObjectPackageReader`, `ObjectPackageExtractor` | — |
| `sdk.reloc.Relocation` | blocat | `Relocation.hpp`, `Detail/AddressHashes.hpp` | — |
| `sdk.reloc.UniversalRelocFunc` | blocat | `UniversalRelocFunc` | — |
| `sdk.entity.Entity` | controlat de gazdă | `entEntity (fațadă de metode)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.entity.Entity.Components` | blocat | `componente/template (Codeware)`, `FindEntityByID` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.ink.Widgets` | controlat de gazdă | `inkWidget (24 de perechi Get*/Set*)` | [GAME-FACADES](GAME-FACADES.md) |
| `sdk.world.Nodes` | blocat | `worldNode` | — |
| `sdk.anim.Animation` | blocat | `anim*` | — |
| `sdk.natives.Misc` | blocat | `Scripting/Natives (scrise manual)` | — |
| `sdk.gpuapi` | blocat | `GpuApi/*` | — |
| `sdk.rendering` | blocat | `Rendering/*` | — |

### Elemente SDK blocate (42)

| ID | Motiv |
|---|---|
| `sdk.native.EngineLayouts.Unported` | BitSetDynamicBase nu are metode upstream; RenderProxyTransform cere un port WorldTransform care nu există |
| `sdk.physics.Trace.QueryFilter` | fără cale documentată de construire a unui physicsQueryFilter |
| `sdk.meta.Common` | macro-uri de compilare și metaprogramare C++, fără echivalent fără layout binar |
| `sdk.buffer.DeferredDataBuffer` | CyberMP nu documentează IO de motor; Load/LoadAsync/LoadCopyAsync aruncă |
| `sdk.generated.Classes.Instances` | structurile C++ compilate cer memoria procesului; Construct/CreateInstance/GetValue aruncă |
| `sdk.rtti.CreateScripted` | crearea tipurilor la runtime nu este documentată de CyberMP; tipurile noi nu pot ajunge la clienți în mod documentat și redistribuibil; tools/gen-scripted-types.cjs este o unealtă de autor și nu se contează ca acoperire |
| `sdk.rtti.StringTable` | tabela de constante șir din memoria motorului; fără API documentat |
| `sdk.serialization.ISerializable.PostLoad` | cer memoria procesului; Clone apare doar în tipurile generate cu Codeware, nedocumentat |
| `sdk.scripting.StackFrame` | cadrele mașinii virtuale de scripturi nu sunt accesibile pe CyberMP |
| `sdk.scripting.OpcodeHandlers` | cere scriere în memoria procesului |
| `sdk.scripting.Script` | structuri binare ale motorului |
| `sdk.natives.ExecuteStaticFunction.SystemEntries` | cele 495 de intrări MpClasses vanilla tipate ca instanță; un apel static pe ele ar fi o probă nedocumentată |
| `sdk.natives.ExecuteStaticFunction.ModEntries` | clasele și staticele din Codeware/TweakXL/ArchiveXL (126 de intrări, 51 de statice pe clase vanilla) nu sunt documentate pe docs.cyber.mp; tipurile 2.7.1 nu înregistrează proveniența, deci clasele de mod fără punct se exclud doar prin lista fixată și citată din generator |
| `sdk.natives.IGameSystem.SaveHooks.SaveRestore` | CyberMP nu documentează evenimente de salvare sau restaurare |
| `sdk.natives.IGameSystem.SaveHooks.Stream` | stream-ul de salvare al motorului nu este accesibil |
| `sdk.tweakdb.Queries` | CyberMP nu documentează setQuery sau echivalent; TweakXL refuză editarea query-urilor |
| `sdk.tweakdb.Flats` | nedocumentate de CyberMP |
| `sdk.tweakdb.RemoveRecord` | nedocumentat de CyberMP |
| `sdk.tweakdb.FlatValues.Create` | cere bufferul viu de flat-uri TweakDB din memoria procesului |
| `sdk.tweakdb.GroupTag` | nedocumentate de CyberMP |
| `sdk.mem.Allocator` | alocatorul motorului cere memoria procesului |
| `sdk.mem.Pools` | alocatorul motorului cere memoria procesului |
| `sdk.mem.NewDelete` | alocatorul motorului cere memoria procesului |
| `sdk.mem.Vault` | alocatorul motorului cere memoria procesului |
| `sdk.tls.TLS` | bloc TLS al motorului; fără API și fără fire de execuție în JS |
| `sdk.gameengine.Internals` | fără API documentat |
| `sdk.gameengine.Terminate.ExitStatus` | ExitGame nu primește cod de ieșire (orice exitStatus este refuzat), iar oprirea serverului dintr-o resursă nu are API documentat |
| `sdk.gamesystem.Interfaces.PluginDefined` | partea 3: ar cere un stub .redscripts și un comportament nedocumentat al gazdei |
| `sdk.resource.LoadAsync` | ResourceLoader nu este documentat |
| `sdk.resource.Token` | ResourceLoader nu este documentat |
| `sdk.resource.Depot.Live` | depozitul viu al motorului nu este documentat de CyberMP |
| `sdk.resource.Bank` | ResourceLoader nu este documentat |
| `sdk.resource.CResource` | layout de resursă din memoria procesului |
| `sdk.package.Package` | formatul pachetelor se citește din memoria motorului |
| `sdk.reloc.Relocation` | relocarea de adrese este blocată prin proiect |
| `sdk.reloc.UniversalRelocFunc` | relocarea de adrese este blocată prin proiect |
| `sdk.entity.Entity.Components` | API-urile Codeware nu sunt documentate pe docs.cyber.mp |
| `sdk.world.Nodes` | layout de memorie al motorului |
| `sdk.anim.Animation` | layout de memorie al motorului |
| `sdk.natives.Misc` | layout de memorie al motorului |
| `sdk.gpuapi` | interne ale renderer-ului; fără API |
| `sdk.rendering` | interne ale renderer-ului; fără API |

### Elemente controlate de gazdă: verificare pe un client real (15)

Măsurat la 2026-12-07 pe un client CyberMP real (jocul 2.5, FileVer 3.0.88.46235), pe un singur server, cu un plugin de auto-test și cu un plugin de diagnostic care citește valori din joc la cerere. „confirmat” înseamnă că apelul a întors rezultatul așteptat pe acel client; nu spune nimic despre alte versiuni ale jocului sau ale CyberMP. Clasificarea elementelor nu s-a schimbat.

| ID | Rezultat | Ce s-a măsurat |
|---|---|---|
| `sdk.hashing.CNamePool.Get` | confirmat | căutarea inversă a întors `PlayerPuppet` și `default` pentru hash-urile lor; `mp.game.hashes` are `fromCname` |
| `sdk.natives.ExecuteGlobalFunction` | confirmat | `ClampF`, `FloorF`, `AbsF` și `GetPlayer`; funcțiile globale apar ca membri `mp.game` la `onInit` |
| `sdk.natives.ExecuteFunction` | confirmat | pe jucător: `GetClassName()` a întors `PlayerPuppet`, `IsA("PlayerPuppet")` a întors `true`, `GetEntityID()` a întors un obiect |
| `sdk.natives.New` | neconfirmat | build-ul testat nu avea catalogul MpClasses, iar `New("Vector4")` a fost refuzat corect. Clientul expune la `onInit`, ca membri `mp.game`, toate cele 19.174 de clase din `@cybermp/client-types` 2.7.1; cele 52 de clase Codeware au puncte în nume (`Codeware.UI.X`), nu liniuțe de subliniere |
| `sdk.natives.ScriptGameInstance` | confirmat | `GetSystem` pentru `TransactionSystem`, `WorkspotSystem` și `TeleportationFacility`; getter-ul Codeware a fost refuzat. Pe client clasa are 120 de metode statice |
| `sdk.natives.GetSingleton` | confirmat | `GetSingleton("gameItemID")` a întors un obiect |
| `sdk.natives.Variant` | confirmat | `ToVariant({x:10,y:20,z:30}, "Vector3")` urmat de `FromVariant` a întors aceleași trei valori |
| `sdk.natives.RegisterNativeFunction` | neconfirmat | neexercitat: cere un stub `.redscripts` precompilat, iar testul nu suprascrie metode ale jocului |
| `sdk.natives.IGameSystem.SaveHooks.Pause` | limită a jocului | `IsGamePaused()` se citește și observatorii sunt acceptați, dar jocul nu a intrat în pauză: valoarea a rămas `false` la 0, 100, 250, 500, 1000, 2000 și 5000 ms după `MenuScenario_PauseMenu.OnEnterScenario` și în toate cele 2341 de citiri la 250 ms din 10 minute (două deschideri ale meniului de pauză, două ale meniului hub). `OnGamePaused` și `OnGameResumed` nu au apărut |
| `sdk.natives.GameVersion` | confirmat | sonda a citit `"2.5"`, adică 2.5.0, FileVer 3.0.88.46235, stare `resolved` |
| `sdk.tweakdb.Read` | confirmat parțial | `GetRecord`, `TryGetRecord` (o înregistrare inexistentă este recunoscută), `TryGetValue` și `GetFlatValue`; `GetValue`, `GetRecordsByType`, `Query` și `TryQuery` nu au fost exercitate |
| `sdk.tweakdb.Write` | confirmat parțial | `CreateRecord` reușește doar cu numele complet al tipului (`gamedataConsumableItem_Record`), la `onTweak` și după încărcare; `SetFlat` și `UpdateRecord` pe înregistrarea nouă, cu sursa neschimbată. `SetFlats` și `SetFlatNoUpdate` nu au fost exercitate |
| `sdk.gameengine.Terminate` | neconfirmat | neexercitat intenționat: fără `allowTerminate`, `Terminate(0)` a fost refuzat înainte de orice apel către joc. Calea handler-ului a fost citită doar prin `IsGamePaused`; `ExitGame` nu a fost apelat |
| `sdk.entity.Entity` | confirmat parțial | pe jucător: `IsA("entEntity")`, `GetEntityID`, `IsAttached`, `GetCurrentAppearanceName`, `GetWorldTransform`. Extensia `GetMorphWeights` lipsește pe `PlayerPuppet` (există `GetMorphTargets` și `ApplyMorphTarget`) |
| `sdk.ink.Widgets` | confirmat parțial | doar citirea: rădăcina și 24 din 24 de getteri, pe un controler de meniu (`MenuHubGameController`) și pe unul de HUD (`StaminabarWidgetGameController`). Niciun `Set*` nu a fost apelat |

Elemente pe rezultat: confirmat 7, confirmat parțial 4, limită a jocului 1, neconfirmat 3.

## Extensii MP și infrastructură

| Element | RED4ext-MP | Status |
|---|---|---|
| SemVer, FileVer | `sdk.versions`: create, parse, compare | port doar de valori |
| TweakDB | toate cele 9 metode documentate (`sdk.game.TweakDB`) | implementat în adaptor |
| RTTI lookup / Variant / hash-uri | `GetSingleton`, `ToVariant`, `FromVariant` și 6 ajutoare de hash | subset |
| Registru de valori de transport | `sdk.rtti`: structuri, funcții și metadate JS locale | adaptare locală; nu în motor |
| Serializarea valorilor | codec JSON tipizat, hash-uri pe 64 de biți ca șiruri zecimale | implementat pentru subset |
| EntityID / netId | `sdk.entities`, adaptor `mp.network` și colecții server | implementat în adaptor; depinde de streaming |
| DLL loader / binar C++ | plugin JS portat | incompatibil prin proiect |
| Asset pipeline | manifest CyberMP generat la build | implementat |
| Diagnostic local | capabilități, etape, erori, incompatibile, defecte, evenimente de sesiune, versiunea jocului | implementat |
| Verificare build | inventar SHA-256 | implementat |
| Scan mod | raport JSON offline | euristică |
| Componente entități | `sdk.ecs` pe server | extensie MP |
| Stare persistentă | canale de server cu `persist: true` | extensie MP |
| Replicarea stării | `sdk.state`: autoritate pe server, snapshot/delta prin RPC | extensie MP |
| Evenimente tipizate locale | `sdk.events`, dependențe explicite | extensie MP |
| Migration CLI | raport și scaffold JS dezactivat | asistat, nu conversie automată |

Bridge: status și RPC explicit înregistrate în ambele direcții, limită 5 solicitări/s/client, pending limit, timeout și verificarea player.id. Nicio funcție native nu este expusă prin rețea.

Modulele sunt construite static din plugins.json și din scanarea plugins/; serviciile locale și RPC-urile personalizate nu reproduc ABI-ul C++.

SemVer: CompareSemVer păstrează ordinea numerică a enumului RED4ext (NONE=0, ALPHA=1, BETA=2, RC=3), iar CompareRelease folosește precedența convențională în care release stabil este după prerelease; intervalele de dependențe folosesc CompareRelease. Sunt acceptate doar alpha/beta/rc.N, în limitele câmpurilor RED4ext. FileVer este un tip valoare, nu citește versiunea executabilului.

## Formatarea mesajelor de log

Cele șase niveluri sunt `Trace`, `Debug`, `Info`, `Warn`, `Error` și `Critical`. Variantele simple și `W` scriu mesajul literal. Variantele `F` și `WF` acceptă următoarele formate.

| Valoare | Formate | Comportament |
|---|---|---|
| Întreg | `d i u o x X` | Lățimi Windows pe 64 de biți. `hh` folosește 8 biți, `h` 16, implicit și `l/I32` folosesc 32, iar `ll/I64/j/z/t/I` folosesc 64. |
| Număr real | `f F e E g G` | Valoare JS `Number`, separator zecimal punct, rotunjire la cel mai apropiat rezultat cu ultima cifră pară în caz de egalitate. Precizia implicită este 6. |
| Text | `s S c C` | Șir JS sau, pentru caractere, un punct de cod Unicode. Lățimea și precizia șirurilor se măsoară în unități UTF-16. |
| Procent literal | `%%` | Scrie un singur semn procent. |

Sunt disponibile steagurile `-`, `+`, spațiu, `0` și `#`, lățimea câmpului, precizia și parametrii dinamici `*`. O lățime negativă aliniază la stânga. O precizie dinamică negativă folosește valoarea implicită. Limita pe câmp este 4096 pentru lățime și precizia textului sau a întregilor, respectiv 100 pentru precizia numerelor reale.

Pentru valori întregi, adaptorul acceptă un `Number` întreg sigur, un `BigInt` sau un șir zecimal de cel mult 20 de cifre. Tipurile și dimensiunile invalide produc o eroare înainte de emiterea mesajului. La upgrade de la v0.1.7, folosește `%s` pentru text arbitrar și `%.0f` pentru valori reale rotunjite la întreg.

Directivele necunoscute, inclusiv `%a`, `%p`, `%n` și formele poziționale precum `%2$d`, rămân în mesaj ca text și nu consumă argumente. Dacă lipsesc argumente, directiva incompletă rămâne literală. Variantele `W` și `WF` folosesc șirurile Unicode din JavaScript.

## Stările jocului pe client

Într-un plugin, folosește constantele din `sdk.gameStates.Type`. Înregistrează stările în `Main` la încărcare. Pluginurile care cer actualizări în timpul inițializării sau în `Running` au nevoie de capabilitatea `runningTicks`. Toate callback-urile din `GameStates.Add` sunt sincrone și primesc zero argumente.

| Stare | Intrare | Cum rulează `OnUpdate` | Ieșire |
|---|---|---|---|
| `BaseInitialization` (0) | `onTweak` | O dată la intrare. Dacă întoarce `false`, continuă la fiecare tick cât timp starea este activă. | La următoarea etapă observată sau la oprire. |
| `Initialization` (1) | `onInit` | Aceleași reguli. `true` sau lipsa unui rezultat încheie actualizările pentru înregistrarea respectivă. | La `onGameLoaded` sau la oprire. |
| `Running` (2) | Prima notificare `onGameLoaded` din viața resursei | La fiecare tick. Valoarea returnată este ignorată. | La oprirea resursei. |
| `Shutdown` (3) | La oprire, după ieșirea din stările active | Un singur apel. Dacă întoarce `false`, apare un diagnostic pentru `Shutdown.OnUpdate`. | Imediat, înainte de descărcarea pluginurilor. |

La restart cu lumea deja încărcată, adaptorul livrează doar etapele anunțate de CyberMP. Notificările duplicate sau mai vechi decât etapa curentă sunt ignorate. O inițializare care cere încă un tick se încheie la următoarea etapă transmisă de gazdă. Callback-urile nu pot amâna pornirea motorului.

La upgrade de la v0.1.8, mută în `OnEnter` și operațiile care trebuie executate imediat după inițializarea timpurie. `OnExit` se execută acum la trecerea dintre etape. La oprire, toate stările active primesc `OnExit`, urmează `Shutdown`, apoi `Main(Unload)`. În timpul opririi poți scrie loguri și elibera resurse păstrate de plugin. Apelurile SDK care cer un plugin activ se închid la începutul opririi. Erorile apar în exportul `getDiagnostics().errors`, cu ID-ul pluginului și numele callback-ului.

[Etapele clientului CyberMP](https://docs.cyber.mp/guides/client/lifecycle/) · [Contractul GameState din RED4ext](https://github.com/WopsS/RED4ext.SDK/blob/master/include/RED4ext/Api/v1/GameState.hpp).

## Înlocuirea unui override

Fiecare pereche clasă–metodă acceptă un singur override activ al adaptorului. Numele complet al metodei include sufixul de semnătură pentru o supraîncărcare. Pluginul care a primit tokenul poate elibera metoda, apoi orice plugin de client o poate prelua.

Următorul fragment se execută în `Main`, la încărcare. Un alt cod din același plugin poate apela ulterior `seteazaJurnalizarea(true)` sau `seteazaJurnalizarea(false)` în timpul sesiunii.

```js
let token;
function seteazaJurnalizarea(activa) {
  if (token) {
    sdk.hooking.Detach(handle, token);
    token = undefined;
  }
  if (activa) {
    token = sdk.hooking.Override("PlayerPuppet", "OnDeath", (_self, event, next) => {
      sdk.logger.Info(handle, "PlayerPuppet.OnDeath");
      return next(event);
    });
  }
}
seteazaJurnalizarea(true);
```

- Înainte de `onInit`, `Detach` anulează înregistrarea în așteptare. După instalare, înregistrarea CyberMP continuă să trimită apelurile la următorul override sau la metoda jocului când locul este liber. O reatașare folosește aceeași înregistrare și păstrează poziția ei în lanț.
- Semnătura documentată pentru o metodă de instanță este `(self, ...argumente, wrappedMethod)`. Continuarea primește argumentele metodei, iar CyberMP păstrează instanța. Rezultatele și valorile `out` sunt transmise așa cum le returnează continuarea.
- Tokenul este opac și aparține pluginului și instanței curente a resursei. Un token expirat sau al altui plugin produce `false` la `Detach`. La oprirea resursei, adaptorul dezactivează toate callback-urile.
- Observatorii `before` și `after` păstrează ordinea individuală de înregistrare la CyberMP. După instalare, un observator detașat rămâne inactiv la gazdă. Refolosirea aceleiași înregistrări se aplică override-urilor.
- Un override este sincron. Dacă aruncă o excepție după ce a apelat continuarea, eroarea ajunge în diagnostic și se propagă către gazdă. Adaptorul nu repetă apelul.

[Ghid CyberMP pentru override-uri](https://docs.cyber.mp/guides/client/overrides/) · [Semnătura JavaScript](https://docs.cyber.mp/reference/client/api/global/overridefunction/).
