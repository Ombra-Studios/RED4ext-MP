# Apeluri native către joc (`src/game-natives.js`)

Strat tipizat peste nativele CyberMP documentate. Este o adaptare la nivel de sursă a `ExecuteFunction`, `GetSystem`, `Variant`, `TweakDB`, `UpdateRegistrar` și `IGameSystem` din RED4ext.SDK. Nu există ABI binar, DLL-uri sau acces la memoria procesului.

Toate accesările host-ului trec printr-un singur helper, `call(owner, name, args, docUrl)`. Dacă funcția lipsește, aruncă `Error("CyberMP API unavailable: <nume>")`, iar eroarea poartă `docUrl`. Lângă fiecare apel din cod este citată pagina docs.cyber.mp.

## Integrare

În v0.2.0, `core.js` creează un singur `createGameNatives` per runtime (cu `RED4extMPHashing`, `createSdkValues` și `rttiSystem.system` ca `rtti`) și expune `sdk.natives = natives.forPlugin(entry, requireActive, {onStage: queueStage, installOverride})`. `installOverride` trece prin registrul `named-hooks.js`, deci `RegisterNativeFunction` și `sdk.hooking.Override` împart același slot (al doilea primește „already registered”). `natives.stop()` rulează la `resourceStop`. Capabilitățile `gameCalls`, `scriptGameInstance`, `variants`, `nativeFunctionBinding`, `systemUpdate` și `launchParameters` sunt copiate în `sdk.capabilities`; `gameVersion` este acolo mereu `false` (versiunea se află abia după `onGameLoaded`, vezi `diagnostics().gameVersion`, al cărui `capabilities.gameVersion` devine `true` doar după o rezolvare reușită).

```js
const natives = createGameNatives({side, mp, report, requireStage, hashing: RED4extMPHashing,
  values: createSdkValues(RED4extMP.versions), rtti, versionProbes, preloadGlobals});
const api = natives.forPlugin(entry, requireActive, {onStage, installOverride});
```

- `requireStage(list)` aruncă „Game stage not ready” până când una dintre etape a fost dispecerizată (aceeași semantică ca în `core.js`).
- `onStage(name, fn)` trebuie să fie `queueStage` din `core.js`: aruncă `Stage already dispatched: <nume>` pentru o etapă trecută și întoarce o funcție de dezînregistrare. Modulul acceptă și varianta care întoarce `true`, dar atunci se bazează doar pe verificarea de activitate a pluginului. Este folosit de `GameSystem.Define` și de legarea funcțiilor native înainte de `onInit`.
- `installOverride(entry, cls, method, fn)` este opțional. Fără el se folosește direct `mp.game.override`, cu sloturi inerte după descărcare (același model ca `named-hooks.js`).
- `natives.stop()` oprește tick-ul, dezactivează sloturile și golește înregistrările.

## Partea server

Pe server, toate funcțiile native aruncă `Game natives are client-only`. Excepție fac ajutoarele pure: constantele `SystemUpdate`, `TweakDB.RecordBaseHash`, `Variant.Local/IsLocal/Extract` pentru variante locale și `gameVersion.evaluate`. `LaunchParameters.*` aruncă `LaunchParameters are client-only on CyberMP`. `gameVersion.resolve()` întoarce `null`, deoarece serverul nu are joc.

## Capabilități (`natives.capabilities`, obiect înghețat)

| Cheie | Condiție |
|---|---|
| `gameCalls` | client și `mp.game` există |
| `scriptGameInstance` | `mp.game.ScriptGameInstance` este obiect sau funcție |
| `variants` | `mp.game.toVariant` și `mp.game.fromVariant` există |
| `localVariants` | a fost injectat un `rtti` |
| `nativeFunctionBinding` | `mp.game.override` există |
| `systemUpdate` | `mp.setTick` și `mp.clearTick` există |
| `launchParameters` | `mp.getLauncherSettings` sau `mp.getLauncherSettingsJSON` există |
| `tweakDB` | cele 9 funcții `mp.game.TweakDB.*` documentate există |
| `gameVersion` | Valoare fixă: `"deferred"` pe client, `false` pe server. Obiectul înghețat nu se schimbă niciodată. Rezultatul real îl dă `resolve()`, iar doar `diagnostics().capabilities.gameVersion` devine `true` după o rezolvare reușită. |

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
- `target` de tip șir (apel static pe `mp.game[Clasă]`) este **blocat**: aruncă `ExecuteFunction(className) unavailable: static class calls not documented by CyberMP`. `target === mp.game` este respins; pentru acesta se folosește `ExecuteGlobalFunction`.

### `GetClass(name)` și `New(className, init?)` (blocate)
Documentația CyberMP nu descrie constructori JS sau obiecte-clasă sub `mp.game` (singurul constructor de pe pagina despre native este `Vector4.new` din Lua). Ambele funcții aruncă `GetClass unavailable: not documented by CyberMP`, respectiv `New unavailable: not documented by CyberMP`. Sunt numărate ca blocate.

### `ScriptGameInstance.Get()`, `.GetSystem(name)`, `.GetSingleton(name)`
`GetSystem("StatsSystem")` apelează doar `ScriptGameInstance.GetStatsSystem()`. Dacă metoda lipsește, aruncă `CyberMP API unavailable: GetStatsSystem`. Nu există fallback ascuns: un singleton de clasă nu este un sistem al `GameInstance`, așa că `GetSingleton(name)` (`mp.game.getSingleton`) se apelează explicit.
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

`OnGameSave`, `OnGameLoad`, `OnGamePaused`, `OnGameResumed`, `OnStreamingWorldLoaded` și celelalte hook-uri de salvare aruncă `IGameSystem save/pause hooks unavailable on CyberMP`.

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
| `CreateRecord` | `createRecord(key, value)` |
| `UpdateRecord` | `updateRecord(id)` |
| `SetFlat`, `SetFlats`, `SetFlatNoUpdate` | `setFlat`, `setFlats(id, array)`, `setFlatNoUpdate` |

`RecordBaseHash(type)` = `Murmur3_32(type)` (seed `0x5EEDBA5E`), ca în `TweakDB-inl.hpp`. Necesită `hashing`.

`AddQuery`, `ReplaceQuery`, `HasQuery`, `AddFlat`, `AddFlats`, `RemoveFlat`, `RemoveRecord`, `CreateFlatValue`, `GetDefaultFlatValue`, `AddGroupTag`, `ReplaceGroupTag` și `HasGroupTag` aruncă `TweakDB.<op> unavailable: not documented by CyberMP`.

### Versiunea jocului (`gameVersion`)
Determinarea versiunii este **controlată de gazdă**. Versiunea nu este niciodată presupusă.

`resolve()` rulează pe client după `onGameLoaded` și încearcă calea `mp.game.ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()`. Nu este un API specific CyberMP: este o metodă de script a jocului, apelată prin accesul generic la nativele jocului pe care CyberMP îl documentează (https://docs.cyber.mp/reference/client/working-with-game-natives/). Pagina CyberMP pentru `inkISystemRequestsHandler` listează doar `StartMainMenu`, deci existența metodei depinde de gazdă și de joc. Dacă sonda lipsește sau eșuează, starea devine `failed`, `diagnostics().capabilities.gameVersion` rămâne `false`, iar `sdk.runtimeVersion` și `sdk.runtimeFileVer` rămân `null` (`sdk.runtime` rămâne `"CyberMP"`). Lista de sonde se poate configura prin `versionProbes`.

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

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.natives.ExecuteGlobalFunction` | controlat de gazdă | mp.game.<Nume> |
| `sdk.natives.ExecuteFunction` | controlat de gazdă | metodă pe un obiect al gazdei |
| `sdk.natives.ExecuteStaticFunction` | blocat | apelurile statice pe clasă nu sunt documentate de CyberMP |
| `sdk.natives.GetClass` | blocat | obiecte-clasă sub mp.game nedocumentate |
| `sdk.natives.New` | blocat | constructori JS nedocumentați |
| `sdk.natives.ScriptGameInstance` | controlat de gazdă | doar getterii documentați |
| `sdk.natives.GetSingleton` | controlat de gazdă | mp.game.getSingleton |
| `sdk.natives.Variant` | controlat de gazdă | mp.game.toVariant/fromVariant |
| `sdk.natives.Variant.Local` | adaptat | valoare locală validată, nu un Variant al motorului |
| `sdk.natives.RegisterNativeFunction` | controlat de gazdă | prin mp.game.override pe un stub precompilat |
| `sdk.natives.SystemUpdate` | real | constante copiate exact |
| `sdk.natives.UpdateRegistrar` | adaptat | un singur mp.setTick; ordinea reală a motorului nu este accesibilă |
| `sdk.natives.IGameSystem` | adaptat | corespondență cu etapele CyberMP |
| `sdk.natives.IGameSystem.SaveHooks` | blocat | CyberMP nu documentează hook-uri de salvare sau pauză |
| `sdk.natives.LaunchParameters` | adaptat | setările launcherului în loc de argv |
| `sdk.natives.GameVersion` | controlat de gazdă | metodă de joc prin accesul generic documentat la native, nu un API CyberMP; poate rămâne necunoscută toată sesiunea |
| `sdk.tweakdb.Read` | controlat de gazdă | mp.game.TweakDB.getFlat/getRecord/getRecords/query |
| `sdk.tweakdb.Write` | controlat de gazdă | mp.game.TweakDB.createRecord/updateRecord/setFlat* |
| `sdk.tweakdb.RecordBaseHash` | real | Murmur3_32 al numelui tipului |
| `sdk.tweakdb.Queries` | blocat | nedocumentate de CyberMP |
| `sdk.tweakdb.Flats` | blocat | nedocumentate de CyberMP |
| `sdk.tweakdb.RemoveRecord` | blocat | nedocumentat de CyberMP |
| `sdk.tweakdb.FlatValues` | blocat | nedocumentate de CyberMP |
| `sdk.tweakdb.GroupTag` | blocat | nedocumentate de CyberMP |
