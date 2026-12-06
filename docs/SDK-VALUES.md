# Valori SDK (`src/sdk-values.js`)

Modul pur, disponibil pe ambele părți (server și client). Nu apelează nicio funcție CyberMP, nu citește memoria procesului și nu depinde de executabilul jocului. Se construiește cu `createSdkValues(RED4extMP.versions)` și refolosește funcțiile de versiune din `core.js` (`CreateSemVer`, `ParseSemVer`, `CompareSemVer`, `CompareSemVerPrerelease`, `CompareRelease`, `CreateFileVer`, `CompareFileVer`); dacă lipsește oricare dintre ele, aruncă `versions helpers missing`.

Toate obiectele returnate sunt înghețate (`Object.freeze`). Valorile pe 64 de biți (hash-uri, CName, TweakDBID, tick-uri) sunt șiruri zecimale canonice, la fel ca în `sdk.rtti`; aritmetica pe 64 de biți se face exact, fără `BigInt`.

## Constante și macro-uri upstream

| Macro upstream (fișier) | RED4ext-MP | Valoare |
|---|---|---|
| `RED4EXT_API_VERSION_1` (`Api/ApiVersion.hpp`) | `ApiVersion.RED4EXT_API_VERSION_1` | `1` |
| `RED4EXT_API_VERSION_1_COMPAT_0` | `ApiVersion.RED4EXT_API_VERSION_1_COMPAT_0` | `0` |
| — (nu există macro `LATEST` upstream) | `ApiVersion.LATEST`, `MIN`, `MAX` | `1`, `0`, `1` (comoditate a portului) |
| `RED4EXT_VER_MAJOR/MINOR/PATCH` (`Version.hpp`) | `SdkVersion.RED4EXT_VER_*` | `1`, `0`, `0` |
| `RED4EXT_VERSION` = `MAJOR*10000 + MINOR*100 + PATCH` | `SdkVersion.RED4EXT_VERSION` | `10000` |
| `RED4EXT_V1_SDK_VERSION_CURRENT` (`Api/v1/Version.hpp`) | `SdkVersion.CURRENT` | `1.0.0` |
| `RED4EXT_V1_SDK_VERSION_1_0_0_COMPAT_0_5_0` | `SdkVersion.V1_0_0_COMPAT_0_5_0` | `0.5.0` |
| `MINIMUM_SDK_VERSION` (loader, `src/dll/Systems/PluginSystem.cpp`) | `SdkVersion.MINIMUM` | `0.5.0` |
| `RED4EXT_V1_SEMVER_PRERELEASE_TYPE_NONE/ALPHA/BETA/RC` | `SemVerPrerelease.NONE/ALPHA/BETA/RC` | `0/1/2/3` |
| `RED4EXT_V1_SEMVER(...)`, `RED4EXT_V1_SEMVER_EX(...)` | `SEMVER(...)`, `SEMVER_EX(...)` | apel direct `versions.CreateSemVer` |
| `RED4EXT_V1_FILEVER(...)` | `FILEVER(...)` | apel direct `versions.CreateFileVer` |
| `RED4EXT_V1_RUNTIME_VERSION_<KEY>` (`Api/v1/Runtime.hpp`) | `RuntimeVersions['<KEY>']` | 25 intrări, `1_50` … `2_50` |
| `RED4EXT_V1_RUNTIME_VERSION_INDEPENDENT` | `RuntimeVersions.INDEPENDENT` | `65535.65535.65535.65535` |
| `RED4EXT_V1_RUNTIME_VERSION_LATEST` | `RuntimeVersions.LATEST` | identic cu `2_50` = `3.0.88.46235` |

Tabelul `RuntimeVersionList` păstrează ordinea din antet: fiecare intrare are `key` (sufixul macro-ului, de ex. `2_12_HOTFIX_1`), `label` (`2.12 Hotfix 1`), `macro` și `fileVer`.

`FindRuntimeByPatch` acceptă doar forme care corespund unu-la-unu unei chei: `2.12`, `2.12 Hotfix 1` (fără diferență între majuscule și minuscule) sau cheia însăși. Formele `2.1`, `2.12a` sau patch-uri necunoscute întorc `null`; antetul nu definește aceste nume, deci portul nu ghicește.

**Detectarea versiunii jocului nu se face aici.** Tabelul este doar date; potrivirea cu jocul care rulează aparține pachetului `game-natives`, unde este blocată în resursa livrată: nicio cale documentată nu dă versiunea jocului (vezi [GAME-NATIVES](GAME-NATIVES.md#versiunea-jocului-gameversion)).

## SemVer și FileVer

- `FormatSemVer(v)` reproduce exact `std::to_wstring(SemVer)` din `SemVer-inl.hpp`: `M.m.p`, iar pentru tip diferit de `NONE` se adaugă `-alpha.N`, `-beta.N`, `-rc.N` sau `-unknown.N` (tip în afara intervalului). Pentru `NONE`, numărul de prerelease este ignorat, ca upstream. Acceptă obiect SemVer sau șir de versiune.
- `FormatFileVer(v)` produce `major.minor.build.revision`.
- `SemVerOps`, `PrereleaseOps`, `FileVerOps` oferă `Lt/Le/Gt/Ge/Eq/Ne`. Operatorii upstream din `SemVer.hpp` folosesc `CompareSemVer` (care compară și prerelease, cu ordinea `NONE < ALPHA < BETA < RC`), **nu** o comparație „standard”. Prin urmare `1.0.0 < 1.0.0-alpha.1`. `versions.CompareRelease` din `core.js` rămâne disponibil pentru ordinea SemVer standard, dar nu este folosit de acești operatori.
- **Restricții ale `SemVerOps`/`PrereleaseOps`.** Ele delegă la `versions.CompareSemVer`/`CompareSemVerPrerelease` din `core.js`, care acceptă doar tipuri de prerelease `0..3`. Un tip mai mare aruncă `Invalid version component`. În plus, `SemVerOps` aruncă `Stable versions cannot have a prerelease number` pentru `NONE` cu număr diferit de zero. Upstream, `operator<` acceptă orice `uint32`; `FormatSemVer` și `Compare*Raw` acceptă și ele aceste valori.
- `SemVerOpsRaw`, `PrereleaseOpsRaw` sunt operatorii exacți din upstream: semnul rezultatului `int32` al `CompareSemVerRaw`/`CompareSemVerPrereleaseRaw`. Acceptă orice tip `uint32` și reproduc înfășurarea `int32` (de exemplu `SemVerOpsRaw.Gt('1.0.0','1.0.2147483649')` este `true`, ca în C++). Pentru `FileVer` nu există variantă separată: diferențele pe `uint16` nu se înfășoară, deci `FileVerOps` este deja exact.
- `CompareSemVerRaw`, `CompareSemVerPrereleaseRaw`, `CompareFileVerRaw` întorc exact valoarea `int32_t` din C++. Diferențele pe `uint8`/`uint16` sunt promovate la `int`, iar cele pe `uint32` (patch, tip și număr prerelease) se înfășoară la `int32`. De exemplu, `CompareSemVerRaw('1.0.0','1.0.2147483649')` întoarce `2147483647`. `versions.CompareSemVer` (și `SemVerOps`) dau ordinea matematic corectă, cu rezultat `-1/0/1`; diferența apare doar la diferențe de cel puțin 2^31.

## Enumerări

`EMainReason` (`Load=0`, `Unload=1`), `EGameStateType` (`BaseInitialization=0` … `Shutdown=3`), `ERTTIType` (17 membri, `Name=0` … `FixedArray=16`, din `RTTI/ERTTIType.hpp`), `EEngineState` (`Idle=0` … `Running=3`, din `GameEngine.hpp`), `PhysicsTrace.ProxyType` (0–13) și `PhysicsTrace.SimulationType` (0–3). Valorile sunt copiate exact din antete.

## Tipuri valoare

| Tip | Câmpuri (nume upstream) | Note |
|---|---|---|
| `EntityID` | `hash` (uint64) | `IsDefined`, `IsDynamic` (`hash != 0 && hash <= 0xFFFFFF`), `IsStatic` (`hash > 0xFFFFFF`), `IsPersistable` (`[9000000, 10000000)`), `IsTransient`, `Compare`, `Equals`, `ToUint32` |
| `PersistentID` | `entityID`, `componentName` (CName) | `GetHash` reproduce exact formula cu constanta `0xC6A4A7935BD1E995`; `Equals` este ajutor al portului (nu există în SDK) |
| `TweakDBID` | uint64 | `Create({hash,length})` sau zecimal, `Decompose` → `{hash, length, tdbOffsetBE}`, `IsValid`, `HasTDBOffset`, `ToTDBOffset`, `SetTDBOffset` (argument `int32`, se păstrează doar cei 3 octeți de jos, ca upstream), `Compare`/`Equals`/`Lt`/`Gt` (`operator==/</>`: hash, apoi lungime; `tdbOffsetBE` este ignorat). Construcția din nume (CRC32) și `operator+` sunt în `RED4extMPHashing.TweakDBID.FromName`/`Append` (`hashing.js`), nu aici |
| `ItemID` | `tdbid`, `rngSeed`, `uniqueCounter`, `structure`, `flags` | `IsValid` = TweakDBID valid **și** `rngSeed != 0` (`NativeTypes-inl.hpp`). SDK-ul nu definește o valoare implicită pentru `rngSeed`; `Create` folosește `0`, ca `ItemID{}`. `IsValid` și `Equals` cer toate câmpurile, validate pe lățimea lor. `Equals` este ajutor al portului (nu există în SDK): `tdbid` se compară cu `TweakDBID.Equals` (hash + lungime), restul câmpurilor exact |
| `CDateTime`, `CRUID`, `CRUIDRef` | `unk00` (int64) | opace și upstream |
| `CGUID` | `unk00`, `unk08` | opace și upstream |
| `EditorObjectID` | `unk00`, `unk08`, `unk10`, `unk18` | opace și upstream |
| `Vector2/3/4` | `X`, `Y`, `Z`, `W` | stocare `float` (`Math.fround`), fiecare operație rotunjită ca în C++, în ordinea operanzilor din antet (fără FMA). `Vector4.Div` acceptă un scalar sau un `Vector4` (împărțire pe componente) |
| `Quaternion` | `i`, `j`, `k`, `r` | implicit `(0,0,0,1)`; `Multiply`, `Conjugate`, `Inverse`, `Normalized`, `Transform`, `AxisX/Y/Z`, `MagnitudeSquared`, `Magnitude` |
| `EulerAngles` | `Roll`, `Pitch`, `Yaw` | |
| `Transform` | `position` (Vector4, `W=0`), `orientation` | `Multiply`, `Inverse` exact ca în `Transform.hpp` |
| `Box` | `Min`, `Max` | `FromCenter`, `Union`, `Translate` (`operator+`), `Sub` (`operator-`), `Scale`, `Rotate` (`operator*(Quaternion)`; `Min`/`Max` rezultate au `W = 1`, din conversia `Vector3` → `Vector4`), `GetCenter/Extents/Size`, `IsValid`, `IsZeroSize`, `Equals` |
| `WorldPosition` | `x/y/z.Bits` (int32) | `static_cast<int32_t>(float * 131072)` cu trunchiere spre zero; valorile în afara `int32` aruncă (UB în C++). `ToVector4` pune `W = 0`, exact ca `AsVector4()` |
| `GameTime` | `seconds` (uint32) | `GetDay/GetHour/GetMinute/GetSecond`, `Add*`, `Set*`, `ToString` (`D HH:MM:SS`), aritmetică cu înfășurare `uint32` |
| `EngineTime` | `ticks` (uint64) | upstream are doar câmpul `ticks`; toate operațiile de mai jos sunt ajutoare ale portului |

### Ajutoare ale portului (nu există în SDK)

Următoarele funcții nu au corespondent în antetele RED4ext.SDK. Sunt adăugate de port pentru comoditate și nu trebuie citite ca semantică upstream:

| Funcție | Observație |
|---|---|
| `EngineTime.Add`, `EngineTime.Compare`, `EngineTime.Equals`, `EngineTime.ToSeconds` | `Add` este modulo 2^64; `ToSeconds(t, qpcFrequency)` cere frecvența explicit, nu presupune nicio valoare |
| `GameTime.Compare`, `GameTime.Equals`, `GameTime.ToSeconds` | comparație pe `seconds` |
| `PersistentID.Equals`, `ItemID.Equals` | vezi tabelul de mai sus |
| `Vector2/3/4.Length`, `Vector2/3/4.Distance` | upstream există doar `Magnitude` |
| `Vector2.Min`, `Vector2.Max` | doar `Vector3` și `Vector4` au `Min/Max` upstream |
| `Vector2/3/4.Add/Sub/Mul/Neg/Scale/Equals` | forme funcționale ale operatorilor `+ - * ==` (aceeași semantică) |
| `Vector2/3/4.Normalize` | upstream `Normalize()` modifică obiectul (`void`); portul întoarce o valoare nouă, cu aceeași aritmetică (înmulțire cu `1.f / mag`). `Vector4.Normalized` împarte la `mag`, ca upstream; rezultatele pot diferi în ultimul bit |
| `Vector4.FromVector3(v, w = 1)` | constructorul `Vector4(const Vector3&, float aW = 1.0)` |
| `Quaternion.Normalize` | alias pentru `Normalized` (upstream nu are `Normalize`) |
| `Quaternion.Identity` | echivalent cu `Quaternion()` |
| `Quaternion.FromEuler`, `Quaternion.ToEuler` | convenție proprie, vezi mai jos |
| `Box.Contains` | inclusiv, doar X/Y/Z |
| `Transform.Equals`, `Quaternion.Equals`, `EulerAngles.Equals` | egalitate exactă pe câmpuri (antetele nu definesc `operator==` pentru aceste tipuri) |

`Quat.FromEuler`/`Quat.ToEuler` nu există în SDK. Convenția aleasă de port: grade, axa Z în sus, `q = Rz(Yaw) * Rx(Pitch) * Ry(Roll)`. Ea **nu** a fost verificată față de conversia internă a motorului; nu vă bazați pe egalitate bit cu bit cu jocul.

`ToTransport(type, v)` / `FromTransport(type, v)` convertesc între numele upstream (`X`, `Roll`) și numele structurilor de transport din `core.js` (`x`, `roll`) pentru `Vector2`, `Vector3`, `Vector4`, `Quaternion`, `EulerAngles`.

## Fizică: doar valori

`PhysicsTrace.TraceResult(fields)` și `PhysicsTrace.FilterData(fields)` validează forme cu numele câmpurilor din `physicsTraceResult.hpp` și `physicsFilterData.hpp`; câmpurile omise primesc valoarea zero a structurii. `customFilterData` (un `Handle` nativ) poate fi doar `null`. **Executarea unui trace nu este disponibilă aici**: `PhysicsTrace.Trace()` din `sdk.values` aruncă o eroare explicită, pentru că acest modul nu atinge gazda. Din v0.3.0, trace-ul propriu-zis este `sdk.facades.physics.Trace`, peste metodele vanilla `SyncRaycastByCollisionGroup/Preset` ([GAME-FACADES](GAME-FACADES.md#physicstracestart-end-filter)); acolo este numărat elementul `sdk.physics.Trace`. Formele valorilor sunt numărate aici (adaptat).

## Utilitare

`AlignUp`, `AlignDown` (`Utils.hpp`) lucrează pe întregi sigure nenegative; alinierea trebuie să fie putere a lui doi, altfel se aruncă o eroare (upstream rezultatul ar fi nedefinit). `IsPowerOfTwo` este un ajutor al portului (nu există în SDK).

**Nu sunt portate:** macro-urile din `Common.hpp` (`RED4EXT_ASSERT_SIZE/OFFSET`, `RED4EXT_C_EXPORT`, `RED4EXT_DECLARE_TYPE`, `RED4EXT_INLINE`, `RED4EXT_UNUSED_PARAMETER`) și utilitarele de metaprogramare din `Meta.hpp` (`GetFunctionArgs`, `ForEach` peste tipuri). Ele lucrează la compilare, pe layout-ul binar și pe tipurile C++; JavaScript nu are un echivalent, iar portul nu are layout binar. Sunt numărate ca **blocate**, nu ca adaptate.

## Acoperire

| Id | Clasificare | Motiv / observație |
|---|---|---|
| `sdk.api.Version` | real | constantele din `ApiVersion.hpp`, `Version.hpp`, `Api/v1/Version.hpp` |
| `sdk.api.SemVer` | real | creare, formatare, `Compare*Raw`, `SemVerOpsRaw`/`PrereleaseOpsRaw` exacte; `SemVerOps` matematic, cu restricțiile de mai sus |
| `sdk.api.FileVer` | real | |
| `sdk.api.Runtime` | real | tabel de date; detectarea jocului este în `game-natives` |
| `sdk.enums` | real | `EMainReason`, `EGameStateType`, `ERTTIType`, `EEngineState`, `ProxyType`, `SimulationType` |
| `sdk.native.EntityID` | real | |
| `sdk.native.PersistentID` | real | `Equals` este ajutor al portului |
| `sdk.native.TweakDBID` | real | toți membrii puri; construcția din nume este în `hashing.js` |
| `sdk.native.ItemID` | real | `Equals` este ajutor al portului |
| `sdk.native.Opaque` | adaptat | `CDateTime`, `CGUID`, `CRUID`, `CRUIDRef`, `EditorObjectID`: doar câmpuri `int64` opace |
| `sdk.math.Vectors` | real | `Vector2/3/4` cu toți operatorii din antete; `Normalize` întoarce valoare (adaptat față de `void`) |
| `sdk.math.Quaternion` | real | `FromEuler`/`ToEuler` sunt convenție a portului |
| `sdk.math.Transform` | real | |
| `sdk.math.Box` | real | inclusiv `operator*(Quaternion)` și `operator-` |
| `sdk.math.WorldPosition` | real | intrările în afara `int32` aruncă (UB upstream) |
| `sdk.time.GameTime` | real | |
| `sdk.time.EngineTime` | real | doar câmpul `ticks`; operațiile sunt ajutoare ale portului |
| `sdk.physics.TraceResultShape` | adaptat | forme de valori `TraceResult`/`FilterData`; `customFilterData` doar `null` |
| `sdk.utils.Align` | real | `AlignUp`/`AlignDown` din `Utils.hpp` |
| `sdk.meta.Common` | blocat | macro-uri de compilare și metaprogramare C++ (`Common.hpp`, `Meta.hpp`), fără echivalent fără layout binar |

## Limitări

- Portul nu cunoaște layout-ul binar și nu poate citi aceste structuri din memoria jocului.
- `PersistentID.GetHash` și `EntityID` lucrează pe valori, nu pe entități vii.
