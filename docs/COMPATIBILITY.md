# Matrice de compatibilitate v0.2.0

Clasificări folosite: **real** (face același lucru ca upstream), **adaptat** (echivalent onest, diferențele sunt documentate), **controlat de gazdă** (cod real peste un API CyberMP documentat, cu un indicator de capabilitate fals când funcția lipsește), **blocat** (aruncă o eroare clară „unavailable” sau nu există echivalent). Nimic nu întoarce succes fără să fi făcut operația.

## Rezumat

| Zonă | Acoperit | Detalii |
|---|---|---|
| API-ul de plugin v1 | **34 din 34** | 2 real, 28 adaptat, 4 controlat de gazdă, 0 blocat |
| Loaderul (lista L1–L12) | **12 din 12** | 2 real, 10 adaptat, 0 blocat; vezi tabelul „Loader” |
| RED4ext.SDK (138 de elemente inventariate) | 94 din 138 (≈ 68%) | 30 real, 54 adaptat, 10 controlat de gazdă; 44 blocate (memoria procesului, ABI binar, interne ale motorului, API-uri CyberMP nedocumentate) |

SDK-ul nu poate ajunge la 100%: elementele blocate cer acces la memoria procesului, relocări de adrese sau API-uri pe care docs.cyber.mp nu le documentează. Inventarul complet al SDK-ului (ID, clasificare, ce acoperă) este în [`sdk-inventory.json`](sdk-inventory.json) și în tabelul de mai jos; `tests/sdk-inventory.test.cjs` verifică numerele din acest rezumat, din `README.md` și din `CHANGELOG.md`, tabelele de mai jos și tabelele per modul față de acel fișier.

## API-ul de plugin v1 (34)

| RED4ext v1 | RED4ext-MP | Clasificare |
|---|---|---|
| `Supports` | opțional: fără `Supports`, API 1 este presupus, cu avertisment (upstream, `PluginSystem::CreatePlugin`, nu tratează un modul fără `Supports` ca plugin); acceptă 0 (`COMPAT_0`) și 1 | adaptat |
| `Query` | obiect returnat sau completarea schiței `PluginInfo`; câmpurile sunt citite o singură dată | real |
| `Main` | opțional; `Load`/`Unload` în ordinea `PluginSystem`; `false`/excepție la `Load` descarcă pluginul | real |
| `Sdk.runtime` | numele echivalent este `sdk.runtimeVersion`, deoarece `sdk.runtime` păstrează contractul v0.1 (`"CyberMP"`, aceeași valoare ca `sdk.host`). `sdk.runtimeVersion` este un accesor cu forma upstream (`const SemVer*`): versiunea de produs a jocului după `onGameLoaded` (client), după regula din `Runtime.hpp` (2.50 → 2.5.0); `null` înainte, pentru hotfixuri (versiunea de produs SemVer nu este documentată) și pe server. `FileVer`-ul jocului (cu care se compară `PluginInfo.runtime`) este în extensia MP `sdk.runtimeFileVer`. Sursa este sonda `ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()`: o metodă de script a jocului apelată prin accesul generic la nativele jocului, documentat de CyberMP (https://docs.cyber.mp/reference/client/working-with-game-natives/), **nu un API specific CyberMP** (pagina CyberMP a clasei listează doar `StartMainMenu`). Dacă gazda nu expune metoda, starea devine `failed`, `diagnostics().gameVersion.capabilities.gameVersion` rămâne `false`, iar `sdk.runtimeVersion` rămâne `null` toată sesiunea | controlat de gazdă (sondă prin accesul generic documentat la nativele jocului) |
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
| L6 | Verificarea runtime-ului jocului | client: amânată la `onGameLoaded`, apoi descărcare târzie, pe baza sondei de versiune controlate de gazdă (vezi `Sdk.runtime`); dacă versiunea rămâne necunoscută, pluginurile non-`independent` rămân în așteptare; server: doar `independent` | adaptat (amânat; depinde de sonda controlată de gazdă) | idem |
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
| Versiuni, enumerări, tipuri valoare, matematică, timp, `Align` | `sdk.values` | real (cu excepțiile din tabel; `sdk.physics.Trace` și `sdk.meta.Common`: blocat) | [SDK-VALUES](SDK-VALUES.md) |
| Containere, șiruri, buffere, handle-uri, sincronizare, JobQueue, stream-uri | `sdk.containers`, `sdk.jobs`, `sdk.fileStreams` | adaptat (`DeferredDataBuffer`: blocat) | [SDK-CONTAINERS](SDK-CONTAINERS.md) |
| Enumerările generate (1098) | `sdk.nativeEnums` | real (layout-urile claselor generate: blocat) | [NATIVE-ENUMS](NATIVE-ENUMS.md) |
| `CRTTISystem` local (clase, enumerări, bitfield-uri, funcții, apeluri de înregistrare) | `sdk.rttiSystem` | adaptat (local, nevizibil pentru motor) | [RTTI-REGISTRY](RTTI-REGISTRY.md) |
| `ExecuteFunction`, `GetSystem`, `Variant`, `TweakDB`, `SystemUpdate`, `IGameSystem`, funcții native | `sdk.natives` | controlat de gazdă / adaptat (`GetClass`, `New`, apelurile statice, hook-urile de salvare și mutatorii TweakDB nedocumentați: blocat) | [GAME-NATIVES](GAME-NATIVES.md) |
| Fizică: `Trace` | — | blocat (doar formele `TraceResult`/`FilterData`) | [SDK-VALUES](SDK-VALUES.md) |

### Inventarul complet RED4ext.SDK (138)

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
| `sdk.native.EngineLayouts` | blocat | `LocalizationString`, `gamedataLocKeyWrapper`, `MessageResourcePath`, `RuntimeEntityRef`, `CurvePoint`, `CurveBuffer`, `CurveData`, `ScriptRef`, `BlobSpan`, `BlobView`, `BitSetDynamicBase`, `RenderProxyTransform` | — |
| `sdk.math.Vectors` | real | `Vector2`, `Vector3`, `Vector4` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Quaternion` | real | `Quaternion`, `EulerAngles` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Transform` | real | `Transform` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.Box` | real | `Box` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.math.WorldPosition` | real | `WorldPosition` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.time.GameTime` | real | `GameTime` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.time.EngineTime` | real | `EngineTime` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.physics.TraceResultShape` | adaptat | `physicsTraceResult`, `physicsFilterData` | [SDK-VALUES](SDK-VALUES.md) |
| `sdk.physics.Trace` | blocat | `Trace` | [SDK-VALUES](SDK-VALUES.md) |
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
| `sdk.generated.Classes` | blocat | `Scripting/Natives/Generated/** struct` | [NATIVE-ENUMS](NATIVE-ENUMS.md) |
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
| `sdk.rtti.CreateScripted` | blocat | `CClass::CreateScripted` | — |
| `sdk.rtti.StringTable` | blocat | `StringTable` | — |
| `sdk.serialization.ISerializable` | blocat | `ISerializable`, `PostLoadParams` | — |
| `sdk.scripting.Stack` | blocat | `CStack`, `CStackFrame` | — |
| `sdk.scripting.OpcodeHandlers` | blocat | `OpcodeHandlers` | — |
| `sdk.scripting.ScriptReport` | blocat | `ScriptReport` | — |
| `sdk.scripting.Script` | blocat | `Scripting/Script.hpp` | — |
| `sdk.natives.ExecuteGlobalFunction` | controlat de gazdă | `ExecuteGlobalFunction` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteFunction` | controlat de gazdă | `ExecuteFunction (instanță)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ExecuteStaticFunction` | blocat | `ExecuteFunction(className)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GetClass` | blocat | `GetClass` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.New` | blocat | `New` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.ScriptGameInstance` | controlat de gazdă | `ScriptGameInstance`, `GetSystem` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GetSingleton` | controlat de gazdă | `GetSingleton` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.Variant` | controlat de gazdă | `Variant` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.Variant.Local` | adaptat | `Variant (local)` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.RegisterNativeFunction` | controlat de gazdă | `RegisterNativeFunction`, `RegisterClassFunction` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.SystemUpdate` | real | `UpdateTickGroup`, `UpdateBucketEnum`, `UpdateBucketMask`, `UpdateBucketStage` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.UpdateRegistrar` | adaptat | `UpdateRegistrar::Register` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.IGameSystem` | adaptat | `IGameSystem` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.IGameSystem.SaveHooks` | blocat | `OnGameSave`, `OnGameLoad`, `OnGamePaused`, `OnGameResumed`, `OnStreamingWorldLoaded`, `OnBeforeGameSave`, `OnAfterGameSave`, `OnGameRestored`, `OnGamePrepared`, `IsSavingLocked` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.LaunchParameters` | adaptat | `LaunchParameters` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.natives.GameVersion` | controlat de gazdă | `detectarea versiunii jocului` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Read` | controlat de gazdă | `GetFlatValue`, `GetValue`, `TryGetValue`, `GetRecord`, `TryGetRecord`, `GetRecordsByType`, `Query`, `TryQuery` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Write` | controlat de gazdă | `CreateRecord`, `UpdateRecord`, `SetFlat`, `SetFlats`, `SetFlatNoUpdate` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.RecordBaseHash` | real | `CreateTDBRecord base hash` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Queries` | blocat | `AddQuery`, `ReplaceQuery`, `HasQuery` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.Flats` | blocat | `AddFlat`, `AddFlats`, `RemoveFlat` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.RemoveRecord` | blocat | `RemoveRecord` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.FlatValues` | blocat | `CreateFlatValue`, `GetDefaultFlatValue` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.tweakdb.GroupTag` | blocat | `AddGroupTag`, `ReplaceGroupTag`, `HasGroupTag` | [GAME-NATIVES](GAME-NATIVES.md) |
| `sdk.gameapp.CGameApplication` | adaptat | `CGameApplication`, `CBaseGameApplication`, `CGameOptions` | [HOOKS-STATES-SCRIPTS](HOOKS-STATES-SCRIPTS.md) |
| `sdk.mem.Allocator` | blocat | `Memory/Allocators.hpp`, `IAllocator` | — |
| `sdk.mem.Pools` | blocat | `Memory/Pool.hpp`, `Memory/Pools.hpp` | — |
| `sdk.mem.NewDelete` | blocat | `Memory/Utils.hpp` | — |
| `sdk.mem.Vault` | blocat | `Memory/Vault.hpp` | — |
| `sdk.tls.TLS` | blocat | `TLS` | — |
| `sdk.gameengine` | blocat | `CGameEngine::Get`, `CBaseEngine`, `GameInstance` | — |
| `sdk.gameengine.Terminate` | blocat | `CBaseEngine::Terminate` | — |
| `sdk.gamesystem.Interfaces` | blocat | `IGameSystem (interfețe native)` | — |
| `sdk.resource.LoadAsync` | blocat | `ResourceLoader::LoadAsync`, `ResourceRequest` | — |
| `sdk.resource.Token` | blocat | `ResourceToken` | — |
| `sdk.resource.Depot` | blocat | `ResourceDepot`, `Archive`, `ArchiveGroup` | — |
| `sdk.resource.Bank` | blocat | `ResourceBank`, `ResourceBankEntry`, `ResourceCacheEntry` | — |
| `sdk.resource.CResource` | blocat | `CResource` | — |
| `sdk.package.Package` | blocat | `PackageHeader`, `PackageReader`, `ObjectPackageReader`, `ObjectPackageExtractor` | — |
| `sdk.reloc.Relocation` | blocat | `Relocation.hpp`, `Detail/AddressHashes.hpp` | — |
| `sdk.reloc.UniversalRelocFunc` | blocat | `UniversalRelocFunc` | — |
| `sdk.entity.Entity` | blocat | `entEntity` | — |
| `sdk.ink.Widgets` | blocat | `inkWidget` | — |
| `sdk.world.Nodes` | blocat | `worldNode` | — |
| `sdk.anim.Animation` | blocat | `anim*` | — |
| `sdk.natives.Misc` | blocat | `Scripting/Natives (scrise manual)` | — |
| `sdk.gpuapi` | blocat | `GpuApi/*` | — |
| `sdk.rendering` | blocat | `Rendering/*` | — |

### Elemente SDK blocate (44)

| ID | Motiv |
|---|---|
| `sdk.native.EngineLayouts` | structuri cu pointeri sau layout de motor; fără memoria procesului nu au utilizare corectă |
| `sdk.physics.Trace` | CyberMP nu documentează niciun API de interogare fizică |
| `sdk.meta.Common` | macro-uri de compilare și metaprogramare C++, fără echivalent fără layout binar |
| `sdk.buffer.DeferredDataBuffer` | CyberMP nu documentează IO de motor; Load/LoadAsync/LoadCopyAsync aruncă |
| `sdk.generated.Classes` | ≈ 9.100 de layout-uri; fără valoare executabilă fără memorie |
| `sdk.rtti.CreateScripted` | interne ale încărcătorului de scripturi; CyberMP nu oferă acces la runtime-ul de scripturi |
| `sdk.rtti.StringTable` | tabela de constante șir din memoria motorului; fără API documentat |
| `sdk.serialization.ISerializable` | baza obiectelor motorului; cere alocatorul și memoria procesului |
| `sdk.scripting.Stack` | cadre ale mașinii virtuale; un înveliș pozițional ar fi paritate falsă |
| `sdk.scripting.OpcodeHandlers` | cere scriere în memoria procesului |
| `sdk.scripting.ScriptReport` | structură internă a compilatorului; validarea la build este acoperită separat |
| `sdk.scripting.Script` | structuri binare ale motorului |
| `sdk.natives.ExecuteStaticFunction` | apelurile statice pe clasă nu sunt documentate de CyberMP |
| `sdk.natives.GetClass` | obiecte-clasă sub mp.game nedocumentate |
| `sdk.natives.New` | constructori JS nedocumentați |
| `sdk.natives.IGameSystem.SaveHooks` | CyberMP nu documentează hook-uri de salvare sau pauză |
| `sdk.tweakdb.Queries` | nedocumentate de CyberMP |
| `sdk.tweakdb.Flats` | nedocumentate de CyberMP |
| `sdk.tweakdb.RemoveRecord` | nedocumentat de CyberMP |
| `sdk.tweakdb.FlatValues` | nedocumentate de CyberMP |
| `sdk.tweakdb.GroupTag` | nedocumentate de CyberMP |
| `sdk.mem.Allocator` | alocatorul motorului cere memoria procesului |
| `sdk.mem.Pools` | alocatorul motorului cere memoria procesului |
| `sdk.mem.NewDelete` | alocatorul motorului cere memoria procesului |
| `sdk.mem.Vault` | alocatorul motorului cere memoria procesului |
| `sdk.tls.TLS` | bloc TLS al motorului; fără API și fără fire de execuție în JS |
| `sdk.gameengine` | relocare de adresă; fără echivalent documentat |
| `sdk.gameengine.Terminate` | relocare de adresă; fără echivalent documentat |
| `sdk.gamesystem.Interfaces` | sistemele documentate sunt accesibile doar prin sdk.natives |
| `sdk.resource.LoadAsync` | ResourceLoader nu este documentat |
| `sdk.resource.Token` | ResourceLoader nu este documentat |
| `sdk.resource.Depot` | depozitul de arhive nu este documentat |
| `sdk.resource.Bank` | ResourceLoader nu este documentat |
| `sdk.resource.CResource` | layout de resursă din memoria procesului |
| `sdk.package.Package` | formatul pachetelor se citește din memoria motorului |
| `sdk.reloc.Relocation` | relocarea de adrese este blocată prin proiect |
| `sdk.reloc.UniversalRelocFunc` | relocarea de adrese este blocată prin proiect |
| `sdk.entity.Entity` | layout de memorie al motorului |
| `sdk.ink.Widgets` | layout de memorie al motorului |
| `sdk.world.Nodes` | layout de memorie al motorului |
| `sdk.anim.Animation` | layout de memorie al motorului |
| `sdk.natives.Misc` | layout de memorie al motorului |
| `sdk.gpuapi` | interne ale renderer-ului; fără API |
| `sdk.rendering` | interne ale renderer-ului; fără API |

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
