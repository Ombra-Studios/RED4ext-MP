# Apeluri native către joc (`src/game-natives.js`)

Strat tipizat peste nativele CyberMP documentate. Este o adaptare la nivel de sursă a `ExecuteFunction`, `GetSystem`, `Variant`, `TweakDB`, `UpdateRegistrar` și `IGameSystem` din RED4ext.SDK. Din v0.3.0, apelurile statice, `GetClass`, `New` și partea `CStack` din `Scripting/Stack.hpp` vin din `src/natives-classes.js` (secțiunea [Clase, apeluri statice și constructori](#clase-apeluri-statice-și-constructori-srcnatives-classesjs)). Nu există ABI binar, DLL-uri sau acces la memoria procesului.

Toate accesările host-ului trec printr-un singur helper, `call(owner, name, args, docUrl)`. Dacă funcția lipsește, aruncă `Error("CyberMP API unavailable: <nume>")`, iar eroarea poartă `docUrl`. Lângă fiecare apel din cod este citată pagina docs.cyber.mp.

## Integrare

Din v0.2.0, `core.js` creează un singur `createGameNatives` per runtime (cu `RED4extMPHashing`, `createSdkValues` și `rttiSystem.system` ca `rtti`) și expune `sdk.natives = natives.forPlugin(entry, requireActive, {onStage: queueStage, installOverride})`. `installOverride` trece prin registrul `named-hooks.js`, deci `RegisterNativeFunction` și `sdk.hooking.Override` împart același slot (al doilea primește „already registered”). `natives.stop()` rulează la `resourceStop`. Capabilitățile `gameCalls`, `scriptGameInstance`, `variants`, `nativeFunctionBinding`, `systemUpdate` și `launchParameters` apar și în `sdk.capabilities`, citite tot din gazdă la fiecare acces (vezi [Capabilități](#capabilități-nativescapabilities-obiect-înghețat-cu-valori-vii)); `gameVersion` este acolo mereu `false` (versiunea se află abia după `onGameLoaded`, vezi `diagnostics().gameVersion`, al cărui `capabilities.gameVersion` devine `true` doar după o rezolvare reușită).

În v0.3.0, `core.js` mai transmite `flatValues` (`FlatValues` din `src/engine-layouts.js`, pentru `TweakDB.GetDefaultFlatValue`) și înlocuiește `ExecuteStaticFunction`, `GetClass` și `New` cu funcțiile din `src/natives-classes.js`. Fără acel modul în bundle, cele trei funcții aruncă `... unavailable: natives-classes not wired`.

```js
const natives = createGameNatives({side, mp, report, requireStage, hashing: RED4extMPHashing,
  values: createSdkValues(RED4extMP.versions), rtti, versionProbes, preloadGlobals, flatValues: layouts.FlatValues});
const api = natives.forPlugin(entry, requireActive, {onStage, installOverride});
```

- `requireStage(list)` aruncă „Game stage not ready” până când una dintre etape a fost dispecerizată (aceeași semantică ca în `core.js`).
- `onStage(name, fn)` trebuie să fie `queueStage` din `core.js`: aruncă `Stage already dispatched: <nume>` pentru o etapă trecută și întoarce o funcție de dezînregistrare. Modulul acceptă și varianta care întoarce `true`, dar atunci se bazează doar pe verificarea de activitate a pluginului. Este folosit de `GameSystem.Define` și de legarea funcțiilor native înainte de `onInit`.
- `installOverride(entry, cls, method, fn)` este opțional. Fără el se folosește direct `mp.game.override`, cu sloturi inerte după descărcare (același model ca `named-hooks.js`).
- `natives.stop()` oprește tick-ul, dezactivează sloturile și golește înregistrările.

## Partea server

Pe server, toate funcțiile native aruncă `Game natives are client-only`. Excepție fac ajutoarele pure: constantele `SystemUpdate`, `TweakDB.RecordBaseHash`, `Variant.Local/IsLocal/Extract` pentru variante locale și `gameVersion.evaluate`. `LaunchParameters.*` aruncă `LaunchParameters are client-only on CyberMP`. `gameVersion.resolve()` întoarce `null`, deoarece serverul nu are joc.

## Capabilități (`natives.capabilities`, obiect înghețat cu valori vii)

Fiecare cheie este un accesor care citește gazda în momentul citirii, nu o valoare calculată la crearea runtime-ului. CyberMP leagă `mp.game.TweakDB` la `onTweak`, iar clasele și funcțiile globale ale jocului (`ScriptGameInstance`, `inkMenuScenario`, `GetPlayer` etc.) la `onInit` ([ciclul de viață al clientului](https://docs.cyber.mp/guides/client/lifecycle/)), inclusiv când resursa repornește într-o lume deja încărcată. La pornirea resursei există doar ajutoarele punții (`toVariant`, `fromVariant`, `getSingleton`, `override`, `hashes`) și `mp.setTick`. O cheie care depinde de joc este deci `false` înainte de etapa ei și `true` după.

Ordinea a fost măsurată pe un client real (jocul 2.5, 2026-12-07). Până la v0.3.0 inclusiv valorile erau calculate o singură dată, la crearea runtime-ului, iar `scriptGameInstance` și `tweakDB` rămâneau `false` pe un client real, deși apelurile funcționau după încărcarea lumii.

| Cheie | Condiție |
|---|---|
| `gameCalls` | client și `mp.game` există |
| `scriptGameInstance` | `mp.game.ScriptGameInstance` este obiect sau funcție (legat de gazdă la `onInit`) |
| `variants` | `mp.game.toVariant` și `mp.game.fromVariant` există |
| `localVariants` | a fost injectat un `rtti` |
| `nativeFunctionBinding` | `mp.game.override` există |
| `systemUpdate` | `mp.setTick` și `mp.clearTick` există |
| `launchParameters` | `mp.getLauncherSettings` sau `mp.getLauncherSettingsJSON` există |
| `tweakDB` | cele 9 funcții `mp.game.TweakDB.*` documentate există (legate de gazdă la `onTweak`) |
| `gameVersion` | `"deferred"` pe client când o sondă poate rula: există un lanț dat de integrator sau, pentru sonda implicită, clasa `mp.game.inkMenuScenario` este legată (de la `onInit`). Altfel `false`, la fel ca pe server. Rezultatul real îl dă `resolve()`, iar doar `diagnostics().capabilities.gameVersion` devine `true` după o rezolvare reușită. |

## Funcții

### `ExecuteGlobalFunction(name, ...args)`
Apelează o funcție globală NativeDB `mp.game.<Nume>` (de exemplu `GetPlayer`).
- Documentație: https://docs.cyber.mp/reference/client/api/global/mpgame/
- Funcționează doar după `onGameLoaded`. Excepție fac numele din `preloadGlobals`.
- Numele trebuie să respecte `^[A-Za-z_][A-Za-z0-9_]{0,127}$` și să înceapă cu literă mare. Sufixul `;Tipuri` nu este acceptat aici. Numele `constructor`, `__proto__` și cele similare sunt respinse.
- Ajutoarele CyberMP cu literă mică (`override`, `observe*`, `onInit`, `onTweak`, `onGameLoaded`, `toVariant`, `getSingleton` etc.) și membrii `ScriptGameInstance` și `TweakDB` aruncă `Not a NativeDB global function`. Ele nu sunt funcții globale și ar ocoli registrul de sloturi, etapele și curățarea la descărcare.
- Un rezultat Promise aruncă `Async native result not supported`.

### `ExecuteFunction(target, name, ...args)`
Apelează o metodă de instanță pe un obiect al host-ului (de exemplu `player.GetEntityID()`).
- Documentație: https://docs.cyber.mp/reference/client/working-with-game-natives/
- Funcționează doar după `onGameLoaded`.
- `target` de tip șir nu este acceptat aici (`ExecuteFunction(className): use ExecuteStaticFunction for static class calls`). Apelurile statice pe `mp.game[Clasă]` trec prin `ExecuteStaticFunction(className, fn, ...args)` (vezi mai jos), care le verifică față de catalogul MpClasses. `target === mp.game` este respins; pentru acesta se folosește `ExecuteGlobalFunction`.
- Membrii adăugați de moduri sunt refuzați înainte de orice apel către gazdă, cu aceleași liste ca generatorul de catalog (`MOD_STATICS`/`MOD_CLASSES` din `tools/gen-mpclasses-catalog.cjs`, citite din Codeware, TweakXL și ArchiveXL fixate pe commit). Dacă `target` este obiectul-clasă `mp.game.ScriptGameInstance` sau o altă clasă vanilla cu statice din moduri, numele acelor statice aruncă `Mod-provided static refused (not documented by CyberMP): <Clasă>.<nume>` (de exemplu `ScriptGameInstance.GetSystemRequestsHandler`, `ScriptGameInstance.GetResourceDepot`, `gamedataTweakDBInterface.GetFlat`). Dacă `target` este obiectul-clasă al unei clase din moduri (de exemplu `mp.game.TweakXL`, `mp.game.TweakDBManager`), orice apel aruncă `Mod-provided MpClasses entry refused (not documented by CyberMP): <Clasă>`. Comparația se face după identitate, cu obiectele citite o singură dată din `mp.game` (citiri de proprietăți, niciun apel).

### `ExecuteStaticFunction`, `GetClass(name)` și `New(className, init?, ctorArgs?)`
Premisa din v0.2.0 („obiectele-clasă și constructorii de sub `mp.game` nu sunt documentați”) era greșită. CyberMP documentează obiectele-clasă sub `mp.game`: `mp.game` are tipul `MpGame & MpGlobals & MpClasses` (https://docs.cyber.mp/reference/client/api/global/mpclient/), iar ghidurile oficiale folosesc constructori JS (`new mp.game.Vector4(x, y, z, 1.0)`, https://docs.cyber.mp/guides/client/teleporting-player/), atribuire de câmpuri pe obiectul nou (`modifier.statType = ...`, https://docs.cyber.mp/guides/client/spawning-player/) și apeluri statice (`mp.game.ScriptGameInstance.GetStatsSystem()`). Funcțiile sunt implementate în `src/natives-classes.js`, cu lista permisă dată de catalogul MpClasses generat la build din `@cybermp/client-types@2.7.1`. Sunt accesibile doar clasele de script vanilla. Cele 495 de intrări vanilla tipate ca instanță (sisteme), cele 126 de intrări din moduri (Codeware, TweakXL, ArchiveXL) și cele 51 de funcții statice adăugate de moduri pe clase vanilla sunt refuzate. Forma rezultatului unui apel care întoarce un tuplu este dedusă din tipuri și verificată la runtime. Fără catalog, funcțiile aruncă `MpClasses catalog unavailable`. Detalii în [secțiunea dedicată](#clase-apeluri-statice-și-constructori-srcnatives-classesjs).

### `ScriptGameInstance.Get()`, `.GetSystem(name)`, `.GetSingleton(name)`
`GetSystem("StatsSystem")` apelează doar `ScriptGameInstance.GetStatsSystem()`. Dacă metoda lipsește, aruncă `CyberMP API unavailable: GetStatsSystem`. Getter-ele adăugate de moduri (`SystemRequestsHandler`, `ResourceDepot`, `InkSystem`, `CallbackSystem`, `DynamicEntitySystem`, `OpenWorldSystem`, `StaticEntitySystem`, `WorldStateSystem`, `ScriptableServiceContainer`) aruncă `Mod-provided getter refused (not documented by CyberMP): ScriptGameInstance.Get<nume>` înainte de orice acces la gazdă, la fel ca în `sdk.facades.gamesystem`. Obiectul întors de `Get()` este însă obiectul gazdei: un plugin care îl folosește direct, în afara SDK, nu mai trece prin aceste verificări. Nu există fallback ascuns: un singleton de clasă nu este un sistem al `GameInstance`, așa că `GetSingleton(name)` (`mp.game.getSingleton`) se apelează explicit.
- Documentație: https://docs.cyber.mp/reference/client/working-with-game-natives/ și https://docs.cyber.mp/reference/client/api/global/mpgame/#getsingleton

### `Variant`
`ToVariant(value, type)` și `FromVariant(v)` folosesc `mp.game.toVariant/fromVariant` (https://docs.cyber.mp/reference/client/api/global/mpgame/#tovariant).

`Local(type, value)` este o cale **adaptată** care nu creează un Variant al motorului. Produce un obiect înghețat `{typeName, value, local:true}`, validat prin registrul RTTI local. Valoarea este mai întâi copiată ca date simple și înghețată, apoi copia este validată, deci valoarea stocată este exact cea validată. Sunt respinse (`Local variant value must be plain data`): accesorii (getteri), funcțiile, simbolurile, `undefined`, `bigint`, `NaN`/`Infinity`, obiectele cu prototip nesimplu (`Date`, `Map` etc.), tablourile cu goluri și ciclurile. Fără `rtti`, aruncă `Local RTTI unavailable`. `IsLocal(v)` recunoaște doar variantele create de acest modul. `Extract(v)` întoarce valoarea locală sau apelează `FromVariant`.

### `RegisterNativeFunction(spec)` și `RegisterClassFunction(spec)`
Leagă o implementare JS de o metodă a unei clase prin `mp.game.override` (https://docs.cyber.mp/guides/client/overrides/).

**Cerință obligatorie:** metoda trebuie să existe deja în joc. Trebuie livrată o clasă sau metodă „stub” precompilată (`.redscripts`), declarată în `assets.json` și încărcată cu `scripts.Add`. CyberMP nu poate înregistra funcții native noi în RTTI. Modulul doar înlocuiește corpul unui stub existent.

- Metodele membre (`RegisterClassFunction`, implicit `static:false`) primesc `(self, ...args)`, conform documentației pentru override, care descrie forma `(self, ...args, wrappedMethod)`. Pentru metodele statice (`RegisterNativeFunction`, implicit `static:true`), forma `(...args, wrappedMethod)` fără `self` este **dedusă**: ghidul de override nu menționează metodele statice. Este o presupunere best-effort, nu o garanție documentată.
- Stub-ul original nu este apelat, cu excepția cazului `callStub:true`. Atunci este apelat înaintea implementării, iar rezultatul lui este ignorat.
- `params` verifică **doar numărul** argumentelor. Șirurile de tip nu sunt validate, nici când există `rtti`, deoarece argumentele sunt de obicei obiecte ale host-ului.
- Parametrii de ieșire respectă regula din documentație: se întoarce `[rezultat, out1, ...]`. Opțiunea `outParams: n` validează această formă.
- `returnType` validează rezultatul prin RTTI-ul local și necesită `rtti`. Validarea folosește aceeași copie de date simple ca `Variant.Local`, deci un rezultat care este obiect al host-ului nu poate fi validat astfel.
- Funcțiile `async` și rezultatele Promise sunt respinse. Erorile sunt raportate (`NativeFunction`) și apoi propagate.
- O singură legare este permisă pentru fiecare `clasă.metodă`.
- Funcția întoarsă dezînregistrează legarea și își scoate intrarea din lista de curățare a pluginului. Același lucru se întâmplă automat la descărcarea pluginului. După descărcare, slotul devine inert și apelează stub-ul. Un alt plugin poate lega din nou același slot fără un al doilea `mp.game.override`.
- O legare încă în așteptarea etapei `onInit` este scoasă din coadă la dezînregistrare sau la descărcare.
- Fără `installOverride` și fără `mp.game.override`, aruncă `CyberMP API unavailable: override`.

### `SystemUpdate`
Constantele `UpdateTickGroup`, `UpdateBucketEnum`, `UpdateBucketMask` și `UpdateBucketStage` sunt copiate exact din `RED4ext.SDK/include/RED4ext/SystemUpdate.hpp`.

`Register(group, fn)` sau `Register({buckets, stage}, fn)` întoarce o funcție de dezînregistrare.
- Un singur `mp.setTick` (https://docs.cyber.mp/reference/client/api/global/mpclient/#settick) execută totul, în ordinea: grup de tick, etapă de bucket, bucket, ordinea înregistrării.
- O înregistrare pe bucket rulează în grupul `Buckets`, câte o dată pentru fiecare bit din mască.
- `fn` primește `{frame, deltaMs}`. `deltaMs` se calculează din `mp.getTimer()` (https://docs.cyber.mp/reference/client/api/global/mpclient/#gettimer). Altfel este `null` și nu este niciodată inventat.
- Limite: 512 înregistrări în total și 128 pentru fiecare plugin (`SystemUpdate per-plugin registration limit`), ca un plugin să nu le poată consuma pe toate. Dezînregistrarea manuală eliberează locul și scoate intrarea din lista de curățare.
- La ultima dezînregistrare și la `stop()` se apelează `mp.clearTick` (https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick).
- Este o **adaptare**: ordinea reală a motorului nu este accesibilă. Toate grupurile rulează în același callback de frame.

### `GameSystem.Define(def)` (adaptat)
Corespondența cu ciclul de viață CyberMP (https://docs.cyber.mp/guides/client/lifecycle/):

| IGameSystem | CyberMP |
|---|---|
| `OnInitialize` | `onInit` |
| `OnWorldAttached`, apoi `OnAfterWorldAttach` | `onGameLoaded` |
| `OnUpdate` | `SystemUpdate`, cu `tickGroup` (implicit `FrameBegin`) |
| `OnBeforeWorldDetach`, `OnWorldDetached`, `OnAfterWorldDetach`, apoi `OnUninitialize` | descărcarea pluginului / `resourceStop` |

Reguli de ciclu de viață:
- O etapă deja atinsă rulează imediat. `Define` apelat după `onInit` rulează `OnInitialize` pe loc și pune în coadă `onGameLoaded`. Apelat după `onGameLoaded`, rulează ambele pe loc.
- Callback-urile puse în coadă sunt scoase din coadă la descărcarea pluginului. În plus, fiecare callback verifică dacă pluginul mai este activ, așa că un plugin descărcat nu primește `OnInitialize`, `OnWorldAttached` sau `OnUpdate`, iar tick-ul nu rămâne înregistrat.

`OnGameSave`, `OnGameLoad`, `OnGamePaused`, `OnGameResumed`, `OnStreamingWorldLoaded` și celelalte hook-uri de salvare nu sunt membri acceptați în `Define`: aruncă `IGameSystem save/pause hooks are not GameSystem members (OnStreamingWorldLoaded, OnGamePaused/OnGameResumed and IsSavingLocked: sdk.facades.saveHooks; save/restore hooks blocked)`. `OnStreamingWorldLoaded`, `OnGamePaused`, `OnGameResumed` și `IsSavingLocked` se pot observa prin `sdk.facades.saveHooks` ([GAME-FACADES](GAME-FACADES.md)); pauza se citește cu `IsGamePaused` pe handler-ul obținut din `new mp.game.inkMenuScenario()`, nu prin getter-ul Codeware. Hook-urile de salvare și restaurare rămân blocate.

### `LaunchParameters`
Adaptare: în loc de argv, folosește `mp.getLauncherSettings()` (https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettings) sau `mp.getLauncherSettingsJSON()` (https://docs.cyber.mp/reference/client/api/global/mpclient/#getlaunchersettingsjson). Limita este de 64 KiB.
- `Get()` întoarce o copie înghețată în adâncime.
- `Has(key)` și `GetValue(key)` caută doar cheile proprii de la primul nivel.
- Pe server aruncă.

### `TweakDB`
Fațadă în stilul SDK peste https://docs.cyber.mp/reference/client/api/natives/tweakdb/. Este disponibilă după `onTweak`, `onInit` sau `onGameLoaded`. ID-urile sunt căi de record sub formă de șir.

| Metodă | Corespondență |
|---|---|
| `GetFlatValue`, `GetValue` | `getFlat(id)` |
| `TryGetValue` | `getFlat(id)`, întoarce `{ok, value}` și nu aruncă la valori lipsă |
| `GetRecord`, `TryGetRecord` | `getRecord(id)` |
| `GetRecordsByType` | `getRecords(type)` |
| `Query`, `TryQuery` | `query(id)` |
| `HasQuery` | `query(id)`: `true` dacă rezultatul are cel puțin un id; altfel aruncă (vezi mai jos) |
| `CreateRecord` | `createRecord(key, typeName)` |
| `UpdateRecord` | `updateRecord(id)` |
| `SetFlat`, `SetFlats`, `SetFlatNoUpdate` | `setFlat`, `setFlats(id, array)`, `setFlatNoUpdate` |

`CreateRecord(id, typeName)`: al doilea argument este numele complet al tipului de înregistrare din motor, de exemplu `gamedataConsumableItem_Record`. Referința Lua a CyberMP descrie `TweakDB:CreateRecord(recordId, typeName)` și, separat, `CloneRecord(newId, sourceId)`; interfața JS documentată are doar `createRecord`, deci clonarea dintr-o înregistrare existentă nu este disponibilă. Verificat pe un client real (jocul 2.5): cu numele complet, `createRecord` întoarce `true` atât la `onTweak`, cât și după încărcarea lumii, iar `SetFlat` și `UpdateRecord` pe înregistrarea nouă funcționează; cu numele scurt (`ConsumableItem`) sau cu calea unei înregistrări existente întoarce `false`.

`RecordBaseHash(type)` = `Murmur3_32(type)` (seed `0x5EEDBA5E`), ca în `TweakDB-inl.hpp`. Necesită `hashing`.

`AddQuery`, `ReplaceQuery`, `AddFlat`, `AddFlats`, `RemoveFlat`, `RemoveRecord`, `CreateFlatValue`, `AddGroupTag`, `ReplaceGroupTag` și `HasGroupTag` aruncă `TweakDB.<op> unavailable: not documented by CyberMP`.

`HasQuery(id)` (v0.3.0, adaptat) se sprijină pe `query(id)` documentat. Un tablou nevid dovedește că query-ul există și întoarce `true`. Un tablou gol nu poate deosebi un query gol de unul lipsă, deci aruncă `TweakDB.HasQuery unknown: query returned no ids (empty or missing query)` în loc să întoarcă `false`; orice rezultat care nu e tablou aruncă `Unexpected host result: query`. Pe server aruncă `client-only`.

`GetDefaultFlatValue(typeName)` (v0.3.0) întoarce `{type, value}` din tabelul static `FlatValues` al `src/engine-layouts.js`: valorile constructorilor impliciți din SDK, **nu valorile din joc** (`TweakDB::defaultValues` este memoria procesului). Un tip necunoscut întoarce `null`. Este pur, deci funcționează și pe server. Fără `engine-layouts.js` în bundle aruncă `TweakDB.GetDefaultFlatValue unavailable: engine layouts not bundled`. Detalii în [CATALOGS](CATALOGS.md#sdktweakdbflatvalues).

### Versiunea jocului (`gameVersion`)
Determinarea versiunii este **controlată de gazdă**. Versiunea nu este niciodată presupusă.

Nicio pagină docs.cyber.mp nu oferă versiunea jocului. Calea `mp.game.ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()` din v0.2.0 începea cu un getter adăugat de Codeware (`@addMethod(GameInstance)` în `scripts/UI/inkSystemRequestsHandler.reds`, [cp2077-codeware@ed211b9](https://github.com/psiberx/cp2077-codeware/tree/ed211b95ddf5a91b0bad8c0da21ba2887b6dcca4)), care rămâne refuzat peste tot în SDK și nu este apelat niciodată.

Sonda implicită (opțiunea `versionProbes` lipsă sau `null`) citește, după `onGameLoaded`, `new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion()`:
- constructorul `new mp.game.X()` al unei intrări MpClasses este documentat (https://docs.cyber.mp/reference/client/api/global/mpclient/);
- `inkMenuScenario.GetSystemRequestsHandler()` și `inkISystemRequestsHandler.GetGameVersion()` sunt membri vanilla (`@cybermp/client-types@2.7.1`); Codeware doar apelează primul în corpul staticei sale și adaugă handler-ului numai câmpuri (detalii în [GAME-FACADES](GAME-FACADES.md#handler-ul-de-sistem-inkisystemrequestshandler));
- un constructor lipsă, un handler `null`, o metodă lipsă, un rezultat care nu e șir nevid de cel mult 64 de caractere sau un Promise duc la starea `failed`, iar `sdk.runtimeVersion` și `sdk.runtimeFileVer` rămân `null` (`sdk.runtime` rămâne `"CyberMP"`);
- `capabilities.gameVersion` este `"deferred"` când constructorul există, altfel `false`. Constructorul este legat de gazdă la `onInit`, deci înainte de această etapă valoarea este `false`.

Un integrator poate înlocui sonda implicită prin `createRuntime({gameVersionProbes})` (în fabrică: `versionProbes`): `[]` o dezactivează, iar un tablou de lanțuri, de exemplu `[["GetX", "GetV"]]`, o înlocuiește. Fiecare pas este un getter al `ScriptGameInstance` sau o metodă pe rezultatul pasului anterior, apelate prin accesul generic la native (https://docs.cyber.mp/reference/client/working-with-game-natives/). Un lanț care începe cu un getter din moduri este refuzat la creare (`Mod-provided getter refused`). Resursa livrată (`client-entry.js`) nu setează opțiunea, deci folosește sonda implicită.

Șirul obținut este interpretat (`"2.50"`, `"v2.5"`, `"1.63 Hotfix 1"`) și căutat în tabelul exact din `Runtime.hpp`, prin `values.FindRuntimeByPatch` sau prin tabelul intern identic.
- Rezultatul este `{raw, patch, fileVer|null, semver|null}`.
- `semver` urmează regula din comentariul `Runtime.hpp` (2.50 → 2.5.0). Pentru hotfixuri este `null`, deoarece nu este documentat.
- Dacă nativele lipsesc, rezultatul este `null` și starea devine `failed`.
- O versiune necunoscută păstrează `raw`, cu `fileVer: null`.

`evaluate(pluginRuntime)` urmează `PluginSystem.cpp` și `App.cpp`:

| Situație | Rezultat |
|---|---|
| runtime INDEPENDENT | `true` |
| versiunea jocului necunoscută | `null` („game version unknown”) |
| joc sub `RUNTIME_VERSION_2_50` | `false` („game below 2.50”) |
| runtime egal cu FileVer-ul jocului | `true` |
| altfel | `false` |

Abatere documentată: în upstream, `App.cpp` oprește complet încărcătorul sub 2.50. CyberMP rulează oricum, așa că pluginurile INDEPENDENT rămân acceptate.

`sdkRuntimeSemVer()` întoarce forma SemVer pentru `Sdk.runtime` sau `null`. `core.js` o expune ca `sdk.runtimeVersion` (forma upstream `const SemVer*`; `sdk.runtime` rămâne `"CyberMP"`, ca în v0.1), iar `fileVer` ca `sdk.runtimeFileVer`.

## Clase, apeluri statice și constructori (`src/natives-classes.js`)

Deblochează `sdk.natives.ExecuteStaticFunction`, `sdk.natives.GetClass`, `sdk.natives.New` și partea `CStack` din `sdk.scripting.Stack`, **doar pentru clasele de script vanilla**. Este o adaptare la nivel de sursă a `ExecuteFunction(className)`, `GetClass`/`NewObject` și `Scripting/Stack.hpp` din RED4ext.SDK. Modulul rulează doar pe client și funcționează doar cu un catalog MpClasses opt-in: fără el, capabilitățile sunt `false` și toate apelurile aruncă `MpClasses catalog unavailable`.

### Temeiul documentat

Premisa veche („obiectele-clasă și constructorii de sub `mp.game` nu sunt documentați”) era greșită. Documentația CyberMP o contrazice:

| Comportament | Sursă |
|---|---|
| `mp.game` are tipul `MpGame & MpGlobals & MpClasses` | https://docs.cyber.mp/reference/client/api/global/mpclient/ |
| `new mp.game.Vector4(x, y, z, 1.0)`, `new mp.game.EulerAngles(0, 0, yaw)`, `new mp.game.ForceCloseHubMenuEvent()` | https://docs.cyber.mp/guides/client/teleporting-player/ |
| `new mp.game.gameConstantStatModifierData_Deprecated()`, apoi `modifier.statType = ...`, `modifier.value = ...` | https://docs.cyber.mp/guides/client/spawning-player/ |
| apel static `mp.game.ScriptGameInstance.GetStatsSystem()` | https://docs.cyber.mp/guides/client/spawning-player/ |
| forma rezultatului unui apel static care întoarce un tuplu | **nedocumentată**. Este dedusă din tipurile tuplu din `@cybermp/client-types@2.7.1` `out/game.d.ts` și verificată la runtime după lungimea tuplului din tipuri. Singura formă documentată privește valorile întoarse de un override: `[rezultat, out1, ...]`, respectiv `[out1, ...]` pentru metodele void (https://docs.cyber.mp/guides/client/overrides/#handling-methods-with-out-parameters). Pagina https://docs.cyber.mp/reference/client/working-with-game-natives/ nu pomenește parametrii de ieșire. |

Lângă fiecare acces la gazdă din cod este citată una dintre aceste pagini. Verificarea formei rezultatului citează tipurile și ghidul de override-uri, nu pagina despre nativele jocului. Ambele reguli sunt verificate de `tests/natives-classes.test.cjs`.

### Catalogul MpClasses (generat la build)

`tools/gen-mpclasses-catalog.cjs` citește `out/game.d.ts` din pachetul oficial `@cybermp/client-types@2.7.1` și produce un catalog JSON compact. Catalogul este **lista permisă**: orice nume care nu apare în el este refuzat. Nimic nu se ghicește.

**Licență.** Pachetul declară MIT (`package.json` și fișierul `LICENSE`, „Copyright (c) 2025 CyberMP and its contributors”). Generatorul verifică numele, versiunea `2.7.1` și licența `MIT` și se oprește la orice abatere. Deși MIT ar permite publicarea cu notificare, catalogul **nu se comite**: este mare și conține nume provenite din reflecția jocului. Se generează la build dintr-o devDependency și poartă câmpurile `license`, `notice` și `licenseText`. MIT cere ca nota de copyright și nota de permisiune să însoțească orice copie sau porțiune substanțială, iar catalogul ajunge pe clienți: generatorul citește fișierul `LICENSE` de lângă `package.json` (sau `--license <fișier>`), verifică linia de copyright și nota de permisiune și include textul integral în `licenseText`. `tools/build.cjs` împachetează `mpclasses.json` doar dacă `licenseText` conține ambele note.

```sh
npm install                       # aduce devDependency-ul fixat @cybermp/client-types@2.7.1
npm run gen:mpclasses             # catalog complet -> build/mpclasses.json
node tools/gen-mpclasses-catalog.cjs --only Vector4,EulerAngles,ScriptGameInstance \
  --out build/mpclasses.json      # subset pentru pluginurile resursei
npm run build                     # împachetează build/mpclasses.json în resursă
```

Opțiuni: `--input <game.d.ts>`, `--package <package.json>`, `--out <fișier>` (implicit stdout), `--no-fields` (fără nume de câmpuri), `--only <chei>` (păstrează cheile date și lanțul lor de părinți, ca să funcționeze câmpurile moștenite; o cheie din moduri este refuzată cu `Mod-provided MpClasses entry refused`).

Formatul 2: `{format:2, source, version:'2.7.1', license, notice, licenseText, mods, subset, fields, counts, rows}` (`licenseText` lipsește doar când `build()` este apelat direct, fără `licenseText`). Formatul 1 nu marca intrările din moduri, de aceea este refuzat la încărcare. Fiecare rând are forma `[cheie, părinte, tip, statice, câmpuri, declName?]`:
- `tip` este `0` pentru intrările `typeof X` (obiect-clasă), `1` pentru intrările tipate ca instanță (sisteme) și `2` pentru intrările din moduri. La tipul `2`, staticele și câmpurile nu se păstrează;
- `statice` are forma `Nume/min/max/forme;...` și reunește toate supraîncărcările. `max = -1` înseamnă parametru rest. `forme` sunt lungimile tipurilor tuplu întoarse, iar `0` înseamnă că tipul întors nu este tuplu. Tipurile nu spun dacă primul element este rezultatul (la metodele void cu parametri de ieșire nu este), de aceea se reține doar lungimea. Un `!` în față marchează o funcție statică adăugată de un mod pe o clasă vanilla;
- `declName` apare doar când numele declarat diferă de cheie (de exemplu cheile cu punct `Codeware.Localization.*`);
- `mods` conține adresele depozitelor de moduri, fixate pe commit, din care s-au citit listele de mai jos.

### Clase din moduri (refuzate)

Tipurile 2.7.1 au fost generate dintr-un joc cu moduri încărcate și **nu înregistrează proveniența unei clase**. Pe lângă clasele vanilla, `MpClasses` conține și clase din Codeware, TweakXL și ArchiveXL. Exemple: `TweakDBManager` (`SetFlat`, `CreateRecord`, `CloneRecord`, `UpdateRecord`, `StartBatch`), `TweakXL` (`Import`, `Reload`, `Execute`), `Reflection` (`Call`, `GetClass`, `GetGlobalFunction`), `ScriptableEnv.Get`. Codeware și TweakXL nu apar deloc pe docs.cyber.mp. ArchiveXL apare doar ca intrare în lista de fișiere din `reference/server/configuration.mdx` și `guides/getting-started.mdx`, fără vreun API de script documentat. `TweakDBManager` și `TweakXL` ar fi o ușă din spate către mutatorii TweakDB blocați, iar `Reflection.Call` ar ocoli lista permisă, deoarece apelează funcții după nume. De aceea toate sunt refuzate.

Generatorul marchează intrările din moduri numai după reguli verificabile:

| Regulă | Ce prinde | Temei |
|---|---|---|
| 1. cheie cu punct | cele 52 de chei `Codeware.*` | spațiile de nume de modul redscript; clasele de script vanilla nu au spațiu de nume |
| 2. listă fixată `MOD_CLASSES` | 73 de clase fără punct (de exemplu `TweakDBManager`, `TweakDBBatch`, `TweakXL`, `ScriptableTweak`, `ArchiveXL`, `PuppetStateSystem`, `Codeware`, `Reflection*`, `CallbackSystem*`, `ScriptableService*`, `ResourceDepot`, `ResourceToken`, `DynamicEntitySystem`) | `RTTI_DEFINE_CLASS` sau `native class` în sursele modurilor, fiecare intrare cu calea ei: [cp2077-codeware@ed211b9](https://github.com/psiberx/cp2077-codeware/tree/ed211b95ddf5a91b0bad8c0da21ba2887b6dcca4), [cp2077-tweak-xl@4ba1ac0](https://github.com/psiberx/cp2077-tweak-xl/tree/4ba1ac07b7ae1d4a4a24749e28246833d35687c7), [cp2077-archive-xl@341ebd5](https://github.com/psiberx/cp2077-archive-xl/tree/341ebd5a9b6dca161197617e88834e56211fcc99) |
| 3. moștenire | o clasă care derivă dintr-o clasă de mod (în 2.7.1: `ScriptableEnv`, derivată din `ScriptableService`) | o clasă vanilla nu poate deriva dintr-un tip definit de un mod |
| 4. listă fixată `MOD_STATICS` | 49 de funcții statice adăugate pe clase vanilla, de exemplu `ScriptGameInstance.GetResourceDepot`, `gamedataTweakDBInterface.GetFlat`/`GetRecord`, `ink*WidgetReference.Create`, `entEntityID.FromHash` | `@addMethod` în `.reds` sau `RTTI_EXPAND_CLASS` în C++, cu calea în aceleași depozite |
| 5. semnătură | funcțiile statice ale căror semnături folosesc un tip de mod (în 2.7.1: `ScriptGameInstance.GetCallbackSystem`, `ScriptGameInstance.GetScriptableServiceContainer`) | o funcție vanilla nu poate referi un tip definit de un mod |

Supraîncărcările nu se pot separa. Un nume căruia un mod îi adaugă supraîncărcări lângă cele vanilla (`GenericMessageNotification.Show`) este refuzat în întregime: eșec închis.

**Limită.** O clasă de mod fără punct, care nu este în `MOD_CLASSES` și nu derivă dintr-o clasă de mod, nu se poate deosebi de o clasă vanilla cu aceste tipuri. Listele acoperă versiunile fixate ale celor trei moduri. Un alt mod prezent la generarea tipurilor ar trece neobservat. Listele trebuie revăzute la fiecare versiune nouă a `@cybermp/client-types`. Ca apărare suplimentară, `src/natives-classes.js` respinge un catalog în care o cheie cu punct sau unul dintre numele critice (`TweakDBManager`, `TweakXL`, `Reflection*`, `ScriptableEnv`, `CallbackSystem`, `ResourceDepot` etc.) nu are tipul `2`, sau în care staticele critice ale `ScriptGameInstance` și `gamedataTweakDBInterface` nu sunt marcate cu `!`.

#### Cifre măsurate (client-types 2.7.1)

| Element | Valoare |
|---|---|
| Intrări MpClasses | 19.174: 18.553 clase vanilla `typeof`, 495 sisteme vanilla tipate ca instanță, 126 de intrări din moduri (52 cu punct, 73 din listă, 1 prin moștenire; 7 dintre ele sunt sisteme) |
| Funcții statice pe clase vanilla (după reunirea supraîncărcărilor) | 5.316, dintre care 51 adăugate de moduri (refuzate) și 5.265 apelabile. După formă: 5.171 fără tuplu, 139 cu tuplu de lungime 2, 6 mixte. Alte 134 de funcții statice aparțin claselor din moduri și nu intră în catalog |
| Catalog complet | 1.624.436 octeți (411.551 cu gzip) |
| Catalog `--no-fields` | 974.585 octeți (185.437 cu gzip) |
| Subset `--only Vector4,EulerAngles,ScriptGameInstance,gameConstantStatModifierData_Deprecated,ForceCloseHubMenuEvent,gameObject,PlayerPuppet` (17 rânduri cu părinții) | 13.441 octeți (4.955 cu gzip) |
| Generare / încărcare și validare | ≈ 210 ms / ≈ 45 ms pentru catalogul complet |

Catalogul complet ar mări bundle-ul clientului (714.863 de octeți în v0.3.0) de peste trei ori, de aceea **nu intră în bundle**. Este un fișier de date opt-in (`mpclasses.json` la rădăcina resursei, declarat în `file[]`), citit leneș cu `mp.resources.loadFile`. Varianta recomandată este un subset `--only` cu clasele folosite de pluginurile resursei. `src/natives-classes.js` adaugă 19.260 de octeți la fiecare bundle (6.200 cu gzip -9).

### Integrare în v0.3.0

- `tools/build.cjs` pune `natives-classes.js` în `SHARED`, după `game-natives.js` și înainte de `core.js`. Pe server, funcțiile aruncă `Game natives are client-only`.
- `package.json` declară `"@cybermp/client-types": "2.7.1"` ca devDependency, cu versiunea fixată exact. Scriptul `npm run gen:mpclasses` scrie `build/mpclasses.json`. Dacă fișierul există, `npm run build` îl validează (format 2, sursa și versiunea fixate), îl copiază la rădăcina resursei ca `mpclasses.json`, îl adaugă în `file[]` din `resource.toml` (`mp.resources.loadFile` citește doar fișiere declarate de resursă) și îl trece în `packagedData`. Un fișier vechi rămas în resursă de la un build anterior este șters dacă nu mai este generat. **Fără acest pas nu se livrează niciun catalog**, iar toate apelurile aruncă `MpClasses catalog unavailable`.
- `client-entry.js` transmite `createRuntime({mpClassesCatalog})` ca funcție leneșă: `mp.resources.loadFile(mp.resources.getCurrentName(), "mpclasses.json")` (https://docs.cyber.mp/reference/client/api/global/mpresources/).
- `core.js` apelează `classes.preload()` la crearea runtime-ului, într-un `try`. Capabilitățile `classCatalog`, `staticCalls` și `constructors` din `sdk.capabilities` devin `true` **numai dacă validarea a reușit**. Altfel rămân `false`, avertismentul `MpClasses catalog rejected: ...` ajunge în consolă, iar eroarea apare în `diagnostics().mpClasses` (`catalogInfo()`).
- `sdk.natives` primește `ExecuteStaticFunction`, `GetClass`, `New` și `classCapabilities` (flag-urile vii ale pluginului). `sdk.scripting.Stack` este partea `CStack`. `classes.stop()` rulează la `resourceStop`, lângă `natives.stop()`.
- `sdk.capabilities.scriptStack` este `true` când modulul este în bundle și `mp.game` există: `Stack.Execute` pe un obiect al gazdei folosește `ExecuteFunction` și nu are nevoie de catalog.
- CI: testul pe catalogul real din `tests/natives-classes.test.cjs` rulează când pachetul este instalat (`node_modules/@cybermp/client-types`) sau când se dă `MPCLASSES_DTS`. `MPCLASSES_PKG` (calea spre `package.json`) este necesar când `game.d.ts` nu stă în structura pachetului instalat (`<pachet>/out/game.d.ts`); fără el, testul este sărit cu mesajul `set MPCLASSES_PKG`, nu eșuează. Depozitul nu are încă `package-lock.json`; CI trebuie să ruleze `npm install` (sau `npm ci` după ce lock-ul este comis) înainte de `npm test`, ca testul să nu mai fie sărit.

### Capabilități (`capabilities`, obiect înghețat cu valori vii)

Flag-urile modulului (`classes.capabilities`, respectiv `sdk.natives.classCapabilities` per plugin) înseamnă „furnizat și neinvalidat”. Ele devin `false` după un eșec de validare sau după `stop()`. Dacă validarea a avut loc se vede din `catalogInfo().loaded`.

| Cheie | Condiție |
|---|---|
| `classCatalog` | client, catalog furnizat, validarea nu a eșuat |
| `staticCalls` | `classCatalog` și `mp.game` există |
| `constructors` | `classCatalog` și `mp.game` există |
| `stack` | la nivelul runtime-ului: ca `staticCalls`. Per plugin (`api.capabilities`): `mp.game` există și pluginul are fie `ExecuteFunction`, fie un catalog utilizabil |

Pe server, toate capabilitățile sunt `false`, iar toate funcțiile aruncă `Game natives are client-only`.

### Funcții

#### `ExecuteStaticFunction(className, fn, ...args)`
Apelează `mp.game[className][fn](...args)`.
- Funcționează doar după `onGameLoaded`, ca `ExecuteFunction`.
- `className` trebuie să fie o intrare vanilla `typeof` din catalog. Lipsa din catalog aruncă `Not an MpClasses entry in @cybermp/client-types@2.7.1: <nume>`.
- Intrările din moduri (tip `2`) aruncă `Mod-provided MpClasses entry refused (only vanilla script classes are reachable)`, iar funcțiile statice marcate cu `!` aruncă `Mod-provided static refused (only vanilla script functions are reachable)`. Refuzul are loc înainte de orice acces la gazdă (vezi limita listelor, mai sus).
- Cele 495 de intrări-sistem vanilla (tip `1`) sunt obiecte, nu clase. Ele aruncă `MpClasses system entry is an instance, not a class (static call refused)`: un apel static pe ele ar fi o probă nedocumentată.
- `fn` trebuie să fie o funcție statică **proprie** a clasei, conform tipurilor 2.7.1. Metodele de instanță și staticele moștenite sunt refuzate.
- Numărul de argumente se verifică față de intervalul `[min, max]` din tipuri. În tipurile 2.7.1, parametrul `GameInstance` al staticelor vanilla este omis (de exemplu `ScriptGameInstance.GetStatsSystem()`). Ghidul de override-uri arată însă parametrul în semnătura nativă (`'IsSummoningVehiclesRestricted;GameInstance'`, iar callback-ul primește `gameInstance`, https://docs.cyber.mp/guides/client/overrides/). Dacă gazda așteaptă de fapt acest argument, staticele respective eșuează închis la verificarea arității. Contradicția trebuie lămurită pe un client real.
- Când toate supraîncărcările întorc tupluri, rezultatul trebuie să fie un `Array` (verificat cu `Array.isArray`) de lungimea tuplului din tipuri. Altfel aruncă `Static result must be an array of the tuple length declared in the 2.7.1 types`. Forma este dedusă, nu documentată (vezi tabelul de temei). Când o supraîncărcare întoarce un tip care nu este tuplu, forma nu se verifică, deoarece un tablou poate fi și rezultat legitim.
- La gazdă, `mp.game[className]` trebuie să fie obiect sau funcție (documentația nu precizează care dintre ele este `ScriptGameInstance`), iar `mp.game[className][fn]` trebuie să fie funcție.
- Clasa lipsă la gazdă aruncă `CyberMP API unavailable: <Clasă>` (cu `docUrl`), iar metoda lipsă aruncă `CyberMP API unavailable: <fn>`. Un rezultat Promise aruncă `Async native result not supported`.
- Numele ajutoarelor CyberMP (`override`, `observe*`, `onInit`, `TweakDB`, `toVariant`, `getSingleton` etc.) și numele de prototip (`constructor`, `__proto__`, `toString` etc.) sunt refuzate chiar dacă un catalog modificat le-ar conține.

#### `GetClass(className)` (adaptat)
Întoarce un obiect înghețat, păstrat în cache per plugin și golit la descărcare:

| Membru | Conținut |
|---|---|
| `name`, `declName` | cheia MpClasses și numele declarat |
| `kind` | `"class"`, `"system"` sau `"mod"` |
| `parent` | cheia părintelui sau `null` |
| `probe` | `true` pentru sisteme și pentru intrările din moduri: orice dincolo de metadate este refuzat |
| `statics` | numele funcțiilor statice vanilla proprii |
| `modStatics` | funcțiile statice adăugate de moduri pe clasă (doar pentru diagnostic, refuzate) |
| `Fields()` | câmpurile proprii și moștenite, sau `null` pentru un catalog `--no-fields` și pentru intrările din moduri |
| `HasStatic(fn)`, `IsA(clasă)` | interogări pe metadate. `HasStatic` întoarce `false` pentru staticele din moduri |
| `New(init, ctorArgs)`, `Static(fn, ...args)` | delegă la `New` și `ExecuteStaticFunction`; la sisteme și la intrările din moduri aruncă |

Metadatele sunt date pure și nu ating gazda, deci `GetClass` merge înainte de `onGameLoaded`. Apelurile prin `New()`/`Static()` păstrează poarta `onGameLoaded`. Nu există offset-uri, dimensiuni sau flag-uri RTTI, de aceea clasificarea este „adaptat”.

#### `New(className, init?, ctorArgs?)`
Execută `new mp.game[className](...ctorArgs)`, apoi atribuie fiecare câmp din `init`.
- Funcționează doar după `onGameLoaded`.
- Totul se validează **înainte** de construire: intrarea există în catalog, nu este sistem și nu provine dintr-un mod; `init` este un obiect simplu, cu proprietăți de date enumerabile (maximum 256) și nume de câmpuri valide; fiecare câmp există în catalog, inclusiv cele moștenite; `ctorArgs` este un `Array` (maximum 32). O cerere respinsă nu apelează niciun constructor.
- La gazdă se verifică `typeof mp.game[className] === "function"`. Altfel aruncă `CyberMP API unavailable: <Clasă>`, cu `docUrl` spre ghidul de teleportare.
- Un catalog generat cu `--no-fields` refuză `init` nevid (`Field metadata unavailable`). `New` fără câmpuri funcționează și cu un astfel de catalog.
- Rămâne „controlat de gazdă”: durata de viață a obiectelor create cu `new mp.game.X()` nu este documentată.

#### `Stack` (partea CStack, adaptat limitat)
- `Stack.CStack(context, args?)` creează un obiect înghețat `{context, args, result, executed}`. `context` este un obiect al gazdei (apel de instanță) sau o cheie MpClasses (apel static). `args` este copiat și înghețat, iar `result` este doar pentru citire.
- `Stack.Execute(stack, fn)` rulează `ExecuteFunction(context, fn, ...args)` din `game-natives.js` sau `ExecuteStaticFunction(context, fn, ...args)`, salvează rezultatul și întoarce `true`, ca `CBaseFunction::Execute`. Pentru context de tip cheie se aplică aceleași refuzuri ca la `ExecuteStaticFunction`, inclusiv pentru intrările și staticele din moduri. Erorile se propagă, iar rezultatul anterior rămâne neschimbat. Sunt acceptate doar stivele create de același plugin (`Stack.IsStack`).
- `Stack.CStackFrame()` și `Stack.GetParameter()` sunt **blocate**: aruncă `CStackFrame unavailable: script VM frames are not accessible on CyberMP`. Cadrele mașinii virtuale de scripturi nu sunt accesibile.

**În afara acestui modul.** `ExecuteFunction` (instanțe) și `ExecuteGlobalFunction` nu consultă catalogul. `ExecuteFunction` refuză totuși, după identitate, staticele din moduri ale `ScriptGameInstance` și ale celorlalte clase vanilla și obiectele-clasă din moduri (vezi [`ExecuteFunction`](#executefunctiontarget-name-args)). Metodele de instanță și funcțiile globale adăugate de moduri rămân accesibile dacă un plugin obține un obiect de mod. Prin `natives-classes.js` nu se mai poate obține unul, deoarece staticele și constructorii din moduri sunt refuzați. Un filtru echivalent pentru metodele de instanță ar cere date despre metodele de instanță, pe care catalogul nu le păstrează.

### De verificat pe un client CyberMP real înainte de a declara funcțional

- forma rezultatului la apelurile statice care întorc tupluri (cu sau fără slot pentru rezultat la metodele void);
- omiterea parametrului `GameInstance` la staticele vanilla, așa cum apare în tipuri, față de semnătura din ghidul de override-uri;
- dacă `mp.game.<Clasă>` este funcție pentru toate clasele `typeof` (condiție pentru `New`) și ce tip are `ScriptGameInstance`;
- că un fișier `.json` declarat în `file[]` ajunge la client fără să fie tratat ca asset de joc și că `mp.resources.loadFile` îl citește integral (catalogul complet are aproximativ 1,6 MB);
- dacă instalarea de referință CyberMP aduce și alte moduri care înregistrează clase. Ele ar trebui adăugate în `MOD_CLASSES` înainte de regenerarea catalogului.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`). `sdk.natives.IGameSystem.SaveHooks` (și sub-elementele lui) este în [GAME-FACADES](GAME-FACADES.md), iar `sdk.tweakdb.FlatValues` în [CATALOGS](CATALOGS.md).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.natives.ExecuteGlobalFunction` | controlat de gazdă | mp.game.<Nume>; client real: confirmat |
| `sdk.natives.ExecuteFunction` | controlat de gazdă | metodă pe un obiect al gazdei; staticele și obiectele-clasă din moduri sunt refuzate; client real: confirmat |
| `sdk.natives.ExecuteStaticFunction` | adaptat | doar clase de script vanilla din catalogul MpClasses opt-in; aritate și lungimea tuplului deduse din tipurile 2.7.1 |
| `sdk.natives.ExecuteStaticFunction.SystemEntries` | blocat | cele 495 de intrări-sistem vanilla sunt instanțe; un apel static ar fi o probă nedocumentată |
| `sdk.natives.ExecuteStaticFunction.ModEntries` | blocat | clasele și staticele Codeware/TweakXL/ArchiveXL nu sunt documentate pe docs.cyber.mp |
| `sdk.natives.GetClass` | adaptat | metadate din catalogul MpClasses opt-in; fără offseturi sau flaguri RTTI |
| `sdk.natives.New` | controlat de gazdă | new mp.game.X(...) și câmpuri verificate; durata de viață a obiectelor nedocumentată; client real: neconfirmat |
| `sdk.scripting.Stack` | adaptat | {context, args, result} peste ExecuteFunction/ExecuteStaticFunction; nu este stiva mașinii virtuale |
| `sdk.scripting.StackFrame` | blocat | cadrele mașinii virtuale de scripturi nu sunt accesibile |
| `sdk.natives.ScriptGameInstance` | controlat de gazdă | doar getterii documentați; getter-ele din moduri sunt refuzate; client real: confirmat |
| `sdk.natives.GetSingleton` | controlat de gazdă | mp.game.getSingleton; client real: confirmat |
| `sdk.natives.Variant` | controlat de gazdă | mp.game.toVariant/fromVariant; client real: confirmat |
| `sdk.natives.Variant.Local` | adaptat | valoare locală validată, nu un Variant al motorului |
| `sdk.natives.RegisterNativeFunction` | controlat de gazdă | prin mp.game.override pe un stub precompilat; client real: neconfirmat |
| `sdk.natives.SystemUpdate` | real | constante copiate exact |
| `sdk.natives.UpdateRegistrar` | adaptat | un singur mp.setTick; ordinea reală a motorului nu este accesibilă |
| `sdk.natives.IGameSystem` | adaptat | corespondență cu etapele CyberMP |
| `sdk.natives.LaunchParameters` | adaptat | setările launcherului în loc de argv |
| `sdk.natives.GameVersion` | controlat de gazdă | sonda implicită `GetGameVersion()` prin `new mp.game.inkMenuScenario().GetSystemRequestsHandler()` (membri vanilla), după `onGameLoaded`; getter-ul Codeware rămâne refuzat; client real: confirmat |
| `sdk.tweakdb.Read` | controlat de gazdă | mp.game.TweakDB.getFlat/getRecord/getRecords/query; client real: confirmat parțial |
| `sdk.tweakdb.Write` | controlat de gazdă | mp.game.TweakDB.createRecord/updateRecord/setFlat*; client real: confirmat parțial |
| `sdk.tweakdb.RecordBaseHash` | real | Murmur3_32 al numelui tipului |
| `sdk.tweakdb.Queries` | blocat | `AddQuery`, `ReplaceQuery`: CyberMP nu documentează `setQuery` sau echivalent |
| `sdk.tweakdb.Queries.Has` | adaptat | `HasQuery` peste `query()`: `true` sau excepție, niciodată `false` |
| `sdk.tweakdb.Flats` | blocat | nedocumentate de CyberMP |
| `sdk.tweakdb.RemoveRecord` | blocat | nedocumentat de CyberMP |
| `sdk.tweakdb.GroupTag` | blocat | nedocumentate de CyberMP |
