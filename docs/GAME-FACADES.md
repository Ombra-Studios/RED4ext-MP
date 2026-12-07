# Fațade peste handle-urile jocului (`src/game-facades.js`)

Fațade JS peste obiectele pe care gazda CyberMP le întoarce prin accesul documentat la nativele jocului, expuse pluginurilor ca `sdk.facades` (v0.3.0). Este o adaptare la nivel de sursă a următoarelor părți din RED4ext.SDK: `physics::TraceResult` și `Trace`, `CGameEngine`/`CBaseEngine` (vedere read-only), interfețele `IGameSystem`, hook-ul de streaming din `gameIGameSystem.hpp` și `IsSavingLocked`, `entEntity`, `inkWidget` și `ISerializable`. `Terminate` (doar pe client, opt-in), `StartMainMenu` și hook-urile de pauză ajung la `inkISystemRequestsHandler` printr-un `inkMenuScenario` nou, nu prin getter-ul Codeware (vezi [Handler-ul de sistem](#handler-ul-de-sistem-inkisystemrequestshandler)).

Nu există layout-uri de memorie, adrese sau DLL-uri. Toate accesările gazdei trec prin `call(owner, name, args, docUrl)`. Lângă fiecare apel din cod este citată fie o pagină docs.cyber.mp, fie metoda de script vanilla atinsă prin accesul generic documentat (https://docs.cyber.mp/reference/client/working-with-game-natives/). Numele sunt cele din NativeDB, iar semnăturile au fost verificate în `@cybermp/client-types@2.7.1` (`out/game.d.ts`, licență MIT). Din pachetul de tipuri nu se livrează niciun catalog: modulul conține doar numele metodelor pe care le apelează.

## Reguli comune (fail closed)

- Toate fațadele funcționează doar pe client. Pe server, fiecare funcție aruncă `Game facades are client-only`. Excepție fac constantele (`constants`, `physics.FIELDS`/`HOST_FIELDS`, `saveHooks.ELoadingScreenState`/`ADAPTED`/`HOST`/`BLOCKED`/`IMPOSSIBLE`, `ink.PAIRS`), prezente și pe server, și `gameengine.GetEngineState()`, care întoarce `null`.
- Orice apel către joc cere etapa `onGameLoaded` („Always wait until the world is loaded before invoking native methods”, pagina despre native). Înainte de ea aruncă `Game stage not ready`.
- O funcție lipsă a gazdei aruncă `CyberMP API unavailable: <nume>`, iar eroarea poartă `docUrl`.
- O valoare a gazdei cu altă formă decât cea documentată aruncă `Unexpected host result: <nume>`. Verificările sunt explicite: `typeof`, `Array.isArray`, `Number.isFinite`, `Number.isSafeInteger`.
- Un rezultat Promise aruncă `Async native result not supported: <nume>`.
- Handle-urile se verifică înainte de folosire cu `IsA` din vanilla (`IScriptable.IsA`). Un obiect care nu răspunde cu `true` pentru clasa cerută este respins (`Not a <clasă> handle`), chiar dacă are metodele potrivite.
- Fiecare funcție verifică `requireActive()`. După descărcarea pluginului sau după `resourceStop`, și fațadele deja create aruncă eroare.
- Nimic nu întoarce un succes fals: ce nu se poate face aruncă eroare, iar câmpurile pe care gazda nu le expune sunt `null` și documentate ca atare.

## Membri din moduri (refuzați)

Tipurile `@cybermp/client-types@2.7.1` au fost generate dintr-un joc cu Codeware, TweakXL și ArchiveXL și nu spun ce membru vine dintr-un mod (vezi [GAME-NATIVES](GAME-NATIVES.md#clase-din-moduri-refuzate)). Listele `MOD_STATICS`/`MOD_CLASSES` din `tools/gen-mpclasses-catalog.cjs`, citite din sursele modurilor fixate pe commit, arată că `ScriptGameInstance.GetSystemRequestsHandler` este adăugat de Codeware (`@addMethod(GameInstance)` în `scripts/UI/inkSystemRequestsHandler.reds`, [cp2077-codeware@ed211b9](https://github.com/psiberx/cp2077-codeware/tree/ed211b95ddf5a91b0bad8c0da21ba2887b6dcca4)). Fațadele **nu apelează niciodată** acest getter. Handler-ul se obține pe o cale fără moduri, descrisă în [Handler-ul de sistem](#handler-ul-de-sistem-inkisystemrequestshandler).

Tot din aceste liste, `gamesystem.GetSystem(name)` și `HasSystem(name)` refuză getter-ele adăugate de moduri (`ResourceDepot`, `InkSystem`, `SystemRequestsHandler`, `DynamicEntitySystem`, `OpenWorldSystem`, `StaticEntitySystem`, `WorldStateSystem`, `CallbackSystem`, `ScriptableServiceContainer`) cu `Mod-provided getter refused`, iar `GetSystemByType` refuză clasele-sistem din moduri (`CallbackSystem`, `ResourceDepot`, `ScriptableServiceContainer`, `inkSystem`, `DynamicEntitySystem`, `OpenWorldSystem`, `StaticEntitySystem`, `WorldStateSystem`, `PuppetStateSystem`) cu `Mod-provided MpClasses entry refused`. Refuzul are loc înainte de orice acces la gazdă.

Sonda de versiune din v0.2.0 (`ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()`) folosea același getter Codeware (`@addMethod(GameInstance)`) și chiar îl apela când Codeware era instalat. Din v0.3.0 sonda implicită din `src/game-natives.js` folosește calea `inkMenuScenario` de mai jos, iar `sdk.natives.GameVersion` este clasificat **controlat de gazdă** (vezi [GAME-NATIVES](GAME-NATIVES.md#versiunea-jocului-gameversion)).

Aceleași refuzuri se aplică și în `sdk.natives`, înainte de orice acces la gazdă: `ScriptGameInstance.GetSystem(name)` refuză getter-ele din moduri, iar `ExecuteFunction(mp.game.ScriptGameInstance, "GetSystemRequestsHandler")` (și celelalte statice din moduri, ori obiectele-clasă din moduri) aruncă. Prin `sdk.natives`, `ExitGame` și `StartMainMenu` nu pot fi atinse pe calea Codeware; fațadele folosesc doar calea `inkMenuScenario`. Un plugin care folosește direct obiectul gazdei (de exemplu `mp.game` sau rezultatul lui `ScriptGameInstance.Get()`) iese din SDK și din aceste verificări.

## Handler-ul de sistem (`inkISystemRequestsHandler`)

Fațadele obțin handler-ul cu `new mp.game.inkMenuScenario().GetSystemRequestsHandler()`, fără getter-ul Codeware:

- `inkMenuScenario` este o intrare MpClasses (`game: MpGame & MpGlobals & MpClasses`, https://docs.cyber.mp/reference/client/api/global/mpclient/), iar constructorii `new mp.game.X()` apar în ghidurile oficiale (https://docs.cyber.mp/guides/client/teleporting-player/).
- `inkMenuScenario.GetSystemRequestsHandler()` este un membru nativ vanilla: apare în `@cybermp/client-types@2.7.1` (`class inkMenuScenario extends IScriptable`), iar Codeware doar îl apelează, în corpul staticei sale (`scripts/UI/inkSystemRequestsHandler.reds`: `return new inkMenuScenario().GetSystemRequestsHandler();`). Nici Codeware, nici TweakXL, nici ArchiveXL nu îl declară.
- `ExitGame()`, `IsGamePaused()` și `GetGameVersion()` sunt metode vanilla ale `inkISystemRequestsHandler`: `scripts/Base/Addons/inkISystemRequestsHandler.reds` din Codeware adaugă handler-ului doar câmpuri (`@addField`), nicio metodă. `StartMainMenu()` este extensia documentată de CyberMP (https://docs.cyber.mp/reference/client/api/natives/extended__inkisystemrequestshandler/).
- Durata de viață a unui scenariu creat din JS nu este documentată, deci nimic nu se păstrează: fiecare folosire construiește un scenariu nou și citește din nou handler-ul. Un constructor lipsă aruncă `CyberMP API unavailable: inkMenuScenario`, un handler `null` sau care nu e obiect aruncă `Unexpected host result: GetSystemRequestsHandler`, iar o metodă lipsă aruncă `CyberMP API unavailable: <metodă>`.
- Clasificarea este **controlat de gazdă**: comportamentul unui `inkMenuScenario` creat din JS nu este descris de docs.cyber.mp. Capabilitățile `terminate`, `mainMenu` și `pauseEvents` verifică doar constructorul, pentru că handler-ul nu poate fi citit înainte de `onGameLoaded`. Constructorul este legat de gazdă la `onInit`, deci aceste chei sunt `false` înainte de acea etapă.

## Integrare (v0.3.0)

Modulul este o fabrică, la fel ca `game-natives.js`. `tools/build.cjs` îl pune în `SHARED` (după `natives-classes.js`, înainte de `core.js`), deci este în ambele bundle-uri: pe server oferă constantele și refuză restul.

```js
const facades = createGameFacades({side, mp, report, requireStage: stageReady, allowTerminate});
// în makeSdk(entry): sdk.facades = facades.forPlugin(entry, requireActive);
// în finishStop(): facades.stop();
```

- `requireStage(list)` este `stageReady` din `core.js`: aruncă până când una dintre etape a fost dispecerizată.
- `allowTerminate` este opțiunea `createRuntime({allowTerminate})`, boolean, implicit `false`. Resursa livrată nu o setează, deci acolo `Terminate` aruncă mereu `Terminate disabled`.
- `forPlugin(entry, requireActive)` înregistrează curățările în `entry.cleanups`, iar `stop()` golește observatorii și oprește tick-ul.
- `diagnostics()` apare în `runtime.diagnostics().facades`: capabilitățile, `engineState`, `terminating` (`true` după un `ExitGame` reușit), numărul de observatori, starea tick-ului și stările `pause` (`unavailable`, `idle`, `active` sau `failed`, plus ultima valoare citită) și `stream`.
- În `sdk.capabilities`: `physicsTrace` (`trace`), `engineFacade` (`engineGlobals`), `engineTerminate` (`terminate`), `gameSystemFacade` (`gameSystems`), `pauseEvents`, `streamingWorldLoaded`, `savingLock`, `entityFacade` (`entities`) și `inkWidgets` (`widgets`).

## Capabilități (`facades.capabilities`, obiect înghețat cu valori vii)

Fiecare cheie este un accesor care citește gazda în momentul citirii. CyberMP leagă clasele și funcțiile globale ale jocului la `onInit` ([ciclul de viață al clientului](https://docs.cyber.mp/guides/client/lifecycle/)), inclusiv când resursa repornește într-o lume deja încărcată; la pornirea resursei există doar `mp.setTick`/`mp.clearTick` și ajutoarele punții. Cheile care depind de joc sunt deci `false` înainte de `onInit` și `true` după. Până la v0.3.0 inclusiv erau calculate o singură dată, la crearea runtime-ului, iar pe un client real (jocul 2.5) `trace`, `engineGlobals`, `gameSystems`, `pauseEvents` și `savingLock` rămâneau `false`, deși apelurile funcționau după încărcarea lumii. Aceeași regulă este descrisă pentru `natives.capabilities` în [GAME-NATIVES](GAME-NATIVES.md#capabilități-nativescapabilities-obiect-înghețat-cu-valori-vii).

| Cheie | Condiție |
|---|---|
| `trace` | `ScriptGameInstance.GetSpatialQueriesSystem` și constructorul `mp.game.Vector4` există |
| `engineGlobals` | `mp.game.IsEP1`, `IsFinal` și `GetGameInstanceFromEngine` există |
| `engineTime` | `ScriptGameInstance.GetEngineTime`, `GetSimTime` și `GetFrameNumber` există |
| `displayResolution` | `mp.game.getDisplayResolution` există |
| `terminate` | `allowTerminate` este `true` și constructorul `mp.game.inkMenuScenario` există |
| `mainMenu` | constructorul `mp.game.inkMenuScenario` există |
| `gameSystems` | `mp.game.ScriptGameInstance` este obiect sau funcție |
| `scriptableSystems` | `ScriptGameInstance.GetScriptableSystemsContainer` există |
| `pauseEvents` | `mp.setTick`, `mp.clearTick` și constructorul `mp.game.inkMenuScenario` există |
| `streamingWorldLoaded` | `mp.setTick` și `mp.clearTick` există |
| `savingLock` | `ScriptGameInstance.IsSavingLocked` există |
| `entities`, `widgets`, `serialization` | `mp.game` există |

## `physics.Trace(start, end, filter)`

Port al `Trace` peste `gameSpatialQueriesSystem` din vanilla.

- `start` și `end` sunt obiecte `{x, y, z}` cu numere finite. Se convertesc cu `new mp.game.Vector4(x, y, z, 1.0)`, constructor folosit în ghidul oficial https://docs.cyber.mp/guides/client/teleporting-player/.
- `filter` conține exact una dintre cheile `collisionGroup` și `collisionPreset` (un CName, ca șir). Opțional mai poate avea `staticOnly` și `dynamicOnly`, ambele boolene; implicit sunt `false`, iar ambele pe `true` sunt refuzate.
- `queryFilter` și `queryPreset` sunt refuzate: `physicsQueryFilter` nu are o cale documentată de construire.
- Apelul este `ScriptGameInstance.GetSpatialQueriesSystem().SyncRaycastByCollisionGroup(...)` sau `...ByCollisionPreset(...)`, ambele metode vanilla. Tipurile oficiale declară rezultatul `[boolean, physicsTraceResult]`. Orice altă formă aruncă eroare: convenția `[ret, ...outs]` pentru parametrii `out` nu este documentată în proză, deci nu se presupune.
- Rezultatul are forma `{hit, result, derivedDistance, source}`. La ratare, `result` este `null`.
- `result` urmează forma din `physicsTraceResult.hpp`, care are **12** câmpuri numite. Gazda expune doar **3**: `position`, `normal` și `material`. Celelalte 9 (`transform`, `unk40`, `proxyID`, `actorIndex`, `shapeIndex`, `distance`, `flags`, `proxyType`, `simulationType`) sunt mereu `null`. Antetul upstream `physicsTraceResult.hpp` are 12 câmpuri numite. Tipurile oficiale declară `material: string`: un `material` absent (`null`/`undefined`) devine `null`, iar orice altă valoare care nu este șir aruncă `Unexpected host result: SyncRaycastBy….material`.
- `derivedDistance` este distanța euclidiană start→`position`, calculată local. Nu este `TraceResult.distance`, care rămâne `null`.
- `physics.FIELDS` și `physics.HOST_FIELDS` listează cele 12, respectiv cele 3 câmpuri.

## `gameengine` (fațadă read-only)

| Funcție | Sursă | Verificare |
|---|---|---|
| `IsEP1()`, `IsFinal()` | globale `mp.game.IsEP1/IsFinal` (MpGlobals; https://docs.cyber.mp/reference/client/api/global/mpgame/) | boolean |
| `GetGameInstance()` | globala `mp.game.GetGameInstanceFromEngine()` | obiect gazdă |
| `GetEngineTime()`, `GetSimTime()` | `ScriptGameInstance.GetEngineTime/GetSimTime` (vanilla) | `{raw, seconds}` |
| `GetFrameNumber()` | `ScriptGameInstance.GetFrameNumber` (vanilla) | întreg sigur ≥ 0 sau bigint ≥ 0 |
| `GetDisplayResolution()` | `mp.game.getDisplayResolution()` (https://docs.cyber.mp/reference/client/api/global/mpgame/#getdisplayresolution) | `[width, height]` întregi pozitivi → `{width, height}` |
| `GetEngineState()` | derivat din etapele CyberMP | `onTweak`→1, `onInit`→2, `onGameLoaded`→3, nicio etapă→`null`; valoarea doar crește |
| `Get()` | toate cele de mai sus | instantaneu înghețat |

- În `{raw, seconds}`, `raw` este valoarea `EngineTime` a gazdei. Tipurile oficiale declară `EngineTime` ca o clasă opacă (cu staticele `ToFloat`/`ToTicks`), iar în SDK `EngineTime` numără tick-uri `QueryPerformanceCounter` de 64 de biți. De aceea `seconds` se calculează doar cu `mp.game.EngineTime.ToFloat(raw)` (statică vanilla pe intrarea MpClasses), doar când `raw` este obiect și doar dacă rezultatul este un număr finit.
- Dacă gazda întoarce un număr finit (sau un bigint ≥ 0), acesta se păstrează doar în `raw`, iar `seconds` rămâne `null`: numărul poate fi în tick-uri, deci nu este reinterpretat ca secunde și nu i se aplică `ToFloat`. Orice altă formă (`null`, șir, boolean, `NaN`) aruncă `Unexpected host result`.
- `GetDisplayResolution()` este API CyberMP, nu un apel nativ către joc, deci nu cere `onGameLoaded`.
- `GetEngineState()` este o aproximare: `EEngineState` (`Idle=0` … `Running=3`, copiat din `GameEngine.hpp`) nu se citește din motor.
- **Limitare:** etapele din `core.js` (`stagesSeen`) nu se uită niciodată, deci `engineState` doar crește. După o întoarcere în meniul principal, `GetEngineState()` raportează în continuare `Running` (3), iar poarta `onGameLoaded` a fiecărei fațade rămâne deschisă deși nicio lume nu este încărcată. Apelurile native făcute atunci pot eșua la gazdă; fațada nu are o cale documentată de a observa ieșirea din lume.
- În instantaneul `Get()`, un câmp este `null` când citirea lui nu e disponibilă (de exemplu înainte de `onGameLoaded`) sau eșuează. Getter-ele individuale aruncă eroare în aceleași situații.

### `gameengine.Terminate()` și `gameengine.StartMainMenu()` (controlate de gazdă, doar pe client)

- Fără `allowTerminate: true` la crearea runtime-ului, `Terminate` aruncă `Terminate disabled: runtime opt-in allowTerminate is off`.
- `ExitGame()` nu primește un cod de ieșire. Orice `exitStatus` (inclusiv `0`) aruncă `Terminate exit status unavailable: ExitGame takes none` înainte de orice acces la gazdă: codul nu este pierdut în tăcere (sub-elementul blocat `sdk.gameengine.Terminate.ExitStatus`).
- Cu opțiunea și fără argument, după `onGameLoaded`, `Terminate()` apelează `ExitGame()` pe handler-ul obținut ca mai sus, apoi fixează `terminating = true`. Un al doilea apel aruncă `Terminate already requested`. Dacă apelul eșuează, `terminating` rămâne `false`.
- `StartMainMenu()` apelează extensia documentată de CyberMP pe același handler, după `onGameLoaded`; erorile poartă `docUrl` spre pagina extensiei. Nu este o terminare și nu schimbă `terminating`.
- Pe server nu există un echivalent documentat: ambele funcții aruncă `Game facades are client-only`.

## `gamesystem` (interfețele `IGameSystem`, părțile 1–2)

- `GetSystem(name)` refuză întâi getter-ele din moduri (vezi mai sus), apoi apelează `ScriptGameInstance.Get<name>()`, tipar arătat în pagina despre native (`GetStatsSystem()` etc.). Dacă gazda întoarce `null`, rezultatul este `null`; o valoare care nu e obiect aruncă eroare. Un rezultat nenul trebuie să răspundă `IsA("gameIGameSystem") === true`, altfel aruncă `Not a game system instance: <name>`. Astfel, getter-ele care nu întorc sisteme (`GetPlaythroughTime` → `EngineTime`, `GetEntityList` → tablou) sunt refuzate; pentru ele se folosește accesul generic `sdk.natives` (`ScriptGameInstance.GetSystem` sau `ExecuteFunction`), care refuză la rândul lui getter-ele din moduri.
- `HasSystem(name)` refuză getter-ele din moduri și verifică doar că getter-ul `Get<name>` există (`typeof`). Nu îl apelează și nu verifică `IsA`, deci un `true` nu garantează că `GetSystem(name)` reușește.
- `GetSystemByType(typeName)` citește `mp.game[typeName]`. Pagina mpclient declară `game: MpGame & MpGlobals & MpClasses`, iar tipurile oficiale declară intrările-sistem ca instanțe. Se acceptă doar un obiect (nu un constructor) pentru care `IsA("gameIGameSystem") === true`. Sunt acceptate și numele native cu literă mică (de exemplu `gameStatsSystem`, `gameAutoSaveSystem`), multe fără alias cu majusculă. `ScriptGameInstance`, `TweakDB` și clasele-sistem din moduri sunt refuzate explicit.
- `GetScriptableSystem(name)` apelează `ScriptGameInstance.GetScriptableSystemsContainer().Get(name)`. Metoda `Get` este declarată în `@cybermp/client-types@2.7.1` `precomputed/game.d.ts`. Numele acceptă puncte (module redscript). Un sistem necunoscut întoarce `null`.
- **Partea 3 este blocată:** `Define()` aruncă eroare. Sistemele definite de plugin ar cere un stub `.redscripts` și un comportament nedocumentat al gazdei.

## `saveHooks` (hook-urile din `IGameSystem`)

`On(hook, fn)` primește o funcție sincronă și întoarce o funcție de dezînregistrare; curățarea se face și automat la descărcarea pluginului. Limitele sunt 64 de observatori per plugin și 512 per runtime. Erorile din callback sunt raportate cu `report(entry, "SaveHooks.<hook>", e)`.

| Hook | Stare | Mecanism |
|---|---|---|
| `OnStreamingWorldLoaded` | adaptat | `ScriptGameInstance.GetLoadingScreenSystem().GetLoadingScreenState()` (https://docs.cyber.mp/reference/client/api/natives/loadingscreensystem/), cu `onGameLoaded` ca poartă |
| `IsSavingLocked` | adaptat ca API de citire | `saveHooks.IsSavingLocked()` → `{locked, lockCount}` |
| `OnGamePaused`, `OnGameResumed` | controlat de gazdă | detectare de front pe `inkISystemRequestsHandler.IsGamePaused()`, citit prin [handler-ul de sistem](#handler-ul-de-sistem-inkisystemrequestshandler) |
| `IsGamePaused` | controlat de gazdă, API de citire | `saveHooks.IsGamePaused()` → boolean |
| `OnBeforeGameSave`, `OnAfterGameSave`, `OnGameRestored`, `OnGamePrepared` | blocat | CyberMP nu documentează evenimente de salvare sau restaurare |
| `OnGameSave`, `OnGameLoad` | blocat (imposibil) | stream-ul de salvare al motorului nu este accesibil |

**Tick-ul.** Un singur `mp.setTick` per runtime rulează cât timp există cel puțin un observator; `mp.clearTick` îl oprește după ultimul. Înainte de `onGameLoaded` nu se citește nimic din joc.

**Streaming.**
- Un observator înregistrat înainte de `onGameLoaded` primește prima încărcare: fie la prima citire, dacă ecranul de încărcare este deja `Hidden` (4), fie la trecerea la `Hidden`.
- Un observator înregistrat după încărcare primește doar încărcările următoare, adică trecerile din `Started`/`Loading`/`PreEnded` în `Hidden`. Același lucru se întâmplă în SDK pentru un sistem creat târziu.
- Fără `GetLoadingScreenSystem`, starea devine `stage-only`: se emite o singură dată, la `onGameLoaded`, iar încărcările următoare nu sunt observabile.
- O stare în afara valorilor 1–4 duce la `failed`.

**Pauză.**
- Prima citire după `onGameLoaded` fixează starea de referință și nu emite nimic. Fiecare schimbare ulterioară emite un singur hook: `OnGamePaused` la trecerea în pauză, `OnGameResumed` la ieșire. Un observator primește doar hook-ul pentru care s-a înregistrat.
- `IsGamePaused` se citește la fiecare al 10-lea tick (`constants.PAUSE_POLL_FRAMES`), deci un hook poate întârzia până la 10 cadre. Fiecare citire construiește un `inkMenuScenario` nou.
- Un rezultat care nu este boolean sau o eroare a gazdei trec starea în `failed`, cu raport pentru fiecare plugin care observă; înregistrările noi aruncă `host polling failed`.
- În multiplayer jocul poate să nu intre niciodată în pauză; atunci hook-urile nu se emit. Nu se presupune nimic despre meniul de pauză.
- Un observator de pauză poate fi înregistrat din `Main`, înainte de `onInit`. Clasa `inkMenuScenario` nu este încă legată atunci, așa că înregistrarea este acceptată, iar prima citire de după încărcarea lumii decide: dacă nici atunci constructorul nu există, starea trece în `failed`, cu raport pentru fiecare plugin care observă. După `onInit`, o înregistrare fără constructor este refuzată pe loc cu `CyberMP API unavailable: inkMenuScenario`.

**`IsSavingLocked()`.** Tipurile oficiale declară `ScriptGameInstance.IsSavingLocked(): [boolean, gameSaveLock[]]`. Se acceptă doar un tablou cu cel puțin două elemente, primul boolean și al doilea tablou; `lockCount` este lungimea celui de-al doilea. Orice altă formă (inclusiv un boolean simplu sau `[boolean]`) aruncă `Unexpected host result: IsSavingLocked`.

## `entity.Wrap(handle)` (`entEntity`)

Handle-ul trebuie să răspundă `IsA("entEntity") === true`. `IsEntity(h)` face aceeași verificare fără să arunce eroare. Toate metodele sunt metode de instanță pe obiectul gazdei (pagina despre native, `player.GetEntityID()`).

| Metodă | Verificare |
|---|---|
| `GetEntityID()` | diferit de `null`/`undefined`; valoarea gazdei se întoarce nemodificată |
| `GetCurrentAppearanceName()` | șir |
| `GetWorldTransform()` | obiect gazdă |
| `IsAttached()` | boolean |
| `MatchVisualTag(tag)` / `MatchVisualTags(tags)` | intrare: CName nevid / tablou de 1–64 CName; rezultat: boolean |
| `QueueEvent(evt)` | `evt` trebuie să răspundă `IsA("redEvent")`; tiparul vine din ghidul teleporting-player |
| `GetMorphWeights()` | tablou (extensie CyberMP) |
| `ReassembleWithComponents(list)` | tablou de handle-uri (extensie CyberMP) |
| `TeleportPed(position, rotation?)` | `{x,y,z}` și, opțional, `{pitch,roll,yaw}`, cu numere finite (extensie CyberMP) |

Extensiile CyberMP sunt documentate la https://docs.cyber.mp/reference/client/api/natives/extended__ententity/. `Unwrap()` întoarce handle-ul original. Metodele Codeware (`GetComponents`, `AddComponent`, `GetTemplatePath`) și `FindEntityByID` nu sunt expuse.

## `ink` (`inkWidget`)

- `ink.FromController(self)` primește `self` dintr-un callback `observe`/`override` (https://docs.cyber.mp/guides/client/observes/). Acesta trebuie să răspundă `IsA("inkIWidgetController")` sau `IsA("inkWidgetLogicController")`. Fațada întoarsă are `GetRootWidget()`, `GetRootCompoundWidget()` și `GetWidget(path)`, unde `path` este un CName, de exemplu `"panel/label"`. Un widget negăsit întoarce `null`.
- `ink.Wrap(widget)` cere `IsA("inkWidget")` și expune 24 de perechi `Get*/Set*`. `Visible` și `Interactive` folosesc `Is*` în loc de `Get*`. Lista este în `ink.PAIRS`.

| Tip | Perechi | Intrare / rezultat |
|---|---|---|
| CName | `Name`, `State` | șir nevid |
| număr | `Opacity`, `Width`, `Height`, `Rotation`, `SizeCoefficient` | număr finit |
| boolean | `Visible`, `Interactive`, `FitToContent`, `AffectsLayoutWhenHidden` | boolean |
| `Vector2` | `Size`, `Translation`, `Scale`, `Shear`, `AnchorPoint`, `RenderTransformPivot` | `{x, y}` |
| `inkMargin` | `Margin`, `Padding` | `{left, top, right, bottom}` |
| `HDRColor` | `TintColor` | `{Red, Green, Blue, Alpha}` |
| enum | `Anchor`, `HAlign`, `VAlign`, `SizeRule` | întreg 0–255 |

- Vectorii se trimit mereu ca un singur obiect, conform regulii 1 a punții („Vector Structs as Objects”). Overload-urile cu argumente numerice separate nu sunt folosite niciodată. Cheile suplimentare din obiect sunt eliminate.
- O valoare întoarsă cu altă formă decât cea așteptată aruncă eroare. De exemplu, un enum întors ca șir de caractere este respins.
- Toate widget-urile au `GetParentWidget()`. Widget-urile compuse (`IsA("inkCompoundWidget")`) mai au `GetNumChildren()`, `GetWidgetByIndex(i)` și `GetWidgetByPath(path)` (`GetWidgetByPathName` din vanilla).
- Ca orice apel nativ, fațada cere `onGameLoaded`. Widget-urile din meniul principal, dinainte de încărcarea lumii, nu sunt accesibile prin ea.

## `serialization` (`ISerializable`, partea vie)

- `GetClassName(h)`, `IsA(h, cls)` și `IsExactlyA(h, cls)` sunt metode vanilla `IScriptable`, apelate pe handle-uri vii. Numele clasei trebuie să respecte `^[A-Za-z_][A-Za-z0-9_]{0,127}$`, iar rezultatele trebuie să fie șir nevid, respectiv boolean.
- `PostLoad()` și `Clone()` aruncă eroare (subitem blocat). `Clone` apare în tipurile oficiale, dar acestea sunt generate dintr-un joc cu Codeware instalat, iar Codeware nu este documentat ca parte a clientului.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`). Sub-elementele separă partea deblocată de cea care rămâne blocată.

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.physics.Trace` | adaptat | SyncRaycastByCollisionGroup/Preset; 3 din cele 12 câmpuri TraceResult vin de la gazdă |
| `sdk.physics.Trace.QueryFilter` | blocat | `physicsQueryFilter`/QueryPreset și Overlap nu au o cale documentată de construire |
| `sdk.gameengine` | adaptat | doar „CGameEngine::Get (fațadă read-only)” și „GameInstance (handle opac)”: IsEP1, IsFinal, `GetGameInstanceFromEngine`, timp și cadru din `ScriptGameInstance`, rezoluția CyberMP, engineState derivat din etape |
| `sdk.gameengine.Internals` | blocat | câmpurile `CBaseEngine`, `TakeScreenshot`, `GameInstance::GetSystem(IType*)`/`systemInstances`: fără API documentat |
| `sdk.gameengine.Terminate` | controlat de gazdă | doar pe client, cu `allowTerminate`: `ExitGame()` prin `new mp.game.inkMenuScenario().GetSystemRequestsHandler()`; getter-ul Codeware rămâne refuzat; client real: neconfirmat |
| `sdk.gameengine.Terminate.ExitStatus` | blocat | `ExitGame` nu primește cod de ieșire (orice `exitStatus` este refuzat); oprirea serverului nu are API documentat |
| `sdk.gamesystem.Interfaces` | adaptat | părțile 1–2: `mp.game` (sisteme tipizate, inclusiv nume native cu literă mică), `ScriptGameInstance.Get*` (rezultat verificat cu `IsA("gameIGameSystem")`, getter-ele din moduri refuzate), `GetScriptableSystemsContainer().Get` |
| `sdk.gamesystem.Interfaces.PluginDefined` | blocat | partea 3: sisteme definite de plugin (stub `.redscripts` nedocumentat) |
| `sdk.natives.IGameSystem.SaveHooks` | adaptat | OnStreamingWorldLoaded (LoadingScreenSystem), IsSavingLocked (citire) |
| `sdk.natives.IGameSystem.SaveHooks.Pause` | controlat de gazdă | OnGamePaused, OnGameResumed: detectare de front pe `IsGamePaused`, la fiecare al 10-lea tick; client real: limită a jocului |
| `sdk.natives.IGameSystem.SaveHooks.SaveRestore` | blocat | OnBeforeGameSave, OnAfterGameSave, OnGameRestored, OnGamePrepared: fără eveniment documentat |
| `sdk.natives.IGameSystem.SaveHooks.Stream` | blocat | OnGameSave, OnGameLoad: stream-ul motorului nu este accesibil |
| `sdk.entity.Entity` | controlat de gazdă | fațadă de metode peste handle-uri, cu extensiile CyberMP; client real: confirmat parțial |
| `sdk.entity.Entity.Components` | blocat | componente și template (Codeware), `FindEntityByID` |
| `sdk.ink.Widgets` | controlat de gazdă | 24 de perechi Get*/Set*, rădăcină și căi din `self`; client real: confirmat parțial |
| `sdk.serialization.ISerializable` | adaptat | GetClassName/IsA/IsExactlyA pe handle-uri IScriptable vii |
| `sdk.serialization.ISerializable.PostLoad` | blocat | `PostLoadParams`, `PostLoad`, `Clone` |

## Verificat pe un client CyberMP real (2026-12-07, jocul 2.5)

Rezultatul pentru fiecare element „controlat de gazdă” este în [COMPATIBILITY](COMPATIBILITY.md#elemente-controlate-de-gazdă-verificare-pe-un-client-real-15). Ce privește fațadele:

- Ordinea în care gazda își leagă membrii: la pornirea scriptului `mp.game` are 23 de membri (ajutoarele `on*`, `observe*` și `override`, `hashes`, `getSingleton`, `toVariant`, `fromVariant` și câteva funcții de afișare). `mp.game.TweakDB` apare la `onTweak`. Clasele și funcțiile globale ale jocului apar la `onInit`: 19.734 de membri, între ei `GetPlayer`, `ScriptGameInstance`, `inkMenuScenario`, `Vector4` și `IsEP1`. La `onGameLoaded` nu mai apare nimic. La intrarea pe server, `onTweak` și `onInit` au sosit în primele 2,5 secunde de la pornirea scriptului, iar `onGameLoaded` după 30–35 de secunde; la o repornire a resursei într-o lume încărcată, etapele sosesc în prima jumătate de secundă, în aceeași ordine.
- `new mp.game.inkMenuScenario().GetSystemRequestsHandler()` întoarce un handler valid: `GetGameVersion()` a întors `"2.5"`, iar `IsGamePaused()` a întors `false`. Clientul avea Codeware instalat, deci faptul că acești membri sunt vanilla rămâne dedus din surse, nu dovedit acolo. `GetMenusState()` pe un scenariu construit astfel a întors `null`.
- Pauza: jocul nu a intrat în pauză. `IsGamePaused()` a rămas `false` la 0, 100, 250, 500, 1000, 2000 și 5000 ms după `MenuScenario_PauseMenu.OnEnterScenario` și în toate cele 2341 de citiri la 250 ms din 10 minute, cu două deschideri ale meniului de pauză și două ale meniului hub. `saveHooks.On("OnGamePaused" | "OnGameResumed")` acceptă observatorii, dar evenimentele nu au apărut; un plugin de multiplayer nu se poate baza pe ele.
- Apelurile `ScriptGameInstance.Get*` funcționează fără parametrul `GameInstance` (`GetTransactionSystem`, `GetWorkspotSystem`, `GetTeleportationFacility`).
- `IsA("entEntity")` răspunde `true` pentru jucător; `GetEntityID`, `IsAttached`, `GetCurrentAppearanceName` și `GetWorldTransform` au formele așteptate. `PlayerPuppet` nu are `GetMorphWeights`, deși documentația CyberMP o descrie ca extensie a `entEntity`; are `GetMorphTargets` și `ApplyMorphTarget`.
- `sdk.facades.ink`: `FromController(self)` a dat rădăcina, iar cei 24 de getteri au răspuns, atât din `MenuHubGameController.OnInitialize`, cât și din `StaminabarWidgetGameController.EvaluateStaminaBarVisibility`. Controlerele de HUD sunt apelate la intrarea pe server; după o repornire a resursei într-o lume încărcată nu mai sunt, fiindcă widget-urile lor există deja. Niciun `Set*` nu a fost exercitat.

## De verificat pe un client CyberMP real

- Forma `[boolean, physicsTraceResult]` la `SyncRaycast*` și forma `[boolean, gameSaveLock[]]` la `IsSavingLocked` (un boolean simplu este refuzat).
- Forma valorii `EngineTime` întoarse de `GetEngineTime`/`GetSimTime` (obiect acceptat de `EngineTime.ToFloat` sau număr); pentru un număr, `seconds` rămâne `null`.
- Faptul că `IsA("gameIGameSystem")` răspunde `true` pentru intrările-sistem din `mp.game` și pentru rezultatele getter-elor `ScriptGameInstance.Get*System`.
- Faptul că apelurile `ScriptGameInstance.Get*` funcționează fără parametrul `GameInstance`. Pagina despre native arată acest tipar doar pentru getter-ele de sisteme.
- Faptul că `IsA` acceptă numele native (`gameIGameSystem`, `entEntity`, `inkWidget`, `redEvent`).
- Faptul că `new mp.game.inkMenuScenario().GetSystemRequestsHandler()` întoarce un handler valid fără Codeware, că `ExitGame()` închide clientul în timpul unei sesiuni MP și că `IsGamePaused()` reflectă pauza reală (sau rămâne `false` în multiplayer).
- Corespondența dintre `LoadingScreenState = Hidden` și încărcarea efectivă a lumii la teleportări sau călătorii rapide.

## Dimensiune

`src/game-facades.js` are aproximativ 37 KB (≈ 10,5 KB cu gzip -9) și nu conține date generate. Este inclus în ambele bundle-uri; creșterea totală a bundle-urilor în v0.3.0 este detaliată în [CHANGELOG](CHANGELOG.md).
