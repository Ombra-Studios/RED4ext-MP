# RED4ext-MP v0.3.1 — Ombra-Net
Port la nivel de sursă/API, fără DLL-uri, pentru CyberMP (cyber.mp).
Nu este compilarea RED4ext originală și nici un loader binar universal.
API MP v1 rămâne la nivel de sursă; vechile pluginuri JS pot fi păstrate în array-urile src. Hookurile returnează token începând cu v0.1.1.

## Instalare / upgrade
1. Oprește serverul, fă backup la resursa anterioară dacă ai modificat-o.
2. Copiază folderul `resources/red4ext_mp` din arhivă în folderul `resources` al serverului.
3. În `server.toml`, păstrează toate resursele existente și adaugă `"red4ext_mp"` dacă nu exista deja.
4. Repornește serverul și clientul CyberMP. Nu modifica DLL-urile, launcherul sau anti-cheat-ul.
5. Verifică logul din server și consola F8: "Loaded server compatibility core", "Game loaded" și "Server status".
6. Pentru rollback, oprește serverul și reinstalează resursa din versiunea anterioară (v0.3.0).
7. La prima pornire, serverul creează `data/red4ext_mp/config.toml` (valori implicite) și scrie logurile în `data/red4ext_mp/logs/`.

Bundle-urile sunt generate în arhivă. Nu este necesar npm sau RED4ext original pe client.

## Modificări v0.3.1

Versiune de reparații, după rularea pe un client CyberMP real (jocul 2.5, 2026-12-07). Acoperirea rămâne cea din v0.3.0: 113 din 155 pentru RED4ext.SDK.

- **Capabilități legate de gazdă**: CyberMP își leagă membrii jocului pe etape (`mp.game.TweakDB` la `onTweak`, clasele și funcțiile globale la `onInit`), iar steagurile `scriptGameInstance`, `tweakDB`, `pauseEvents`, `engineFacade`, `gameSystemFacade`, `savingLock` și `physicsTrace` erau calculate o singură dată, la pornire, deci rămâneau `false`. Un plugin care cerea unul dintre ele prin `requiresCapabilities` era respins. Acum steagurile sunt citite la fiecare acces, iar cerința este verificată la etapa la care gazda leagă membrul.
- **`getDiagnostics` pe client**: exportul eșua prin `mp.exports`. Acum întoarce o copie JSON simplă.
- **Limita RPC**: o cerere peste cele 5 pe secundă ale unui jucător era ignorată fără răspuns, iar apelul aștepta 5 s. Acum este refuzată imediat, iar `sdk.rpc.call` este respins cu `code: "rate_limited"` și `retryAfterMs` ([Limita de cereri](docs/PLUGIN-MODULES.md#limita-de-cereri)).
- **`TweakDB.CreateRecord`**: documentația, tipurile și mesajul de eroare spun acum că gazda acceptă doar numele complet al tipului (`gamedataConsumableItem_Record`). Comportamentul apelului nu s-a schimbat.
- **Inventarul SDK**: cele 15 elemente „controlat de gazdă” au rezultatul verificării pe clientul real: 7 confirmate, 4 confirmate parțial, 3 neconfirmate și unul limitat de joc. În multiplayer jocul nu intră în pauză, deci `OnGamePaused` și `OnGameResumed` nu se declanșează. Tabelul este în [COMPATIBILITY.md](docs/COMPATIBILITY.md#elemente-controlate-de-gazdă-verificare-pe-un-client-real-15).

Pentru upgrade de la v0.3.0: înlocuiește resursa și repornește-o. Un plugin care deosebește erorile RPC după mesaj primește acum `Server rate limited` în loc de `Server timeout` pentru o cerere peste limită. Lista completă este în [CHANGELOG.md](docs/CHANGELOG.md).

## Modificări v0.3.0

API-ul de plugin v1 este acoperit 34 din 34 (`Sdk.runtime`, adică `sdk.runtimeVersion`, este controlat de gazdă, vezi mai jos), loaderul acoperă toate cele 12 funcții din lista L1–L12, iar RED4ext.SDK este acoperit în proporție de aproximativ 73% (113 din 155 de elemente inventariate; cele 42 blocate cer memoria procesului, API-uri nedocumentate sau membri adăugați de moduri). Mai multe elemente au fost împărțite în sub-elemente, ca partea deblocată și cea care rămâne blocată să fie numărate separat. Detalii: [matricea de compatibilitate](docs/COMPATIBILITY.md).

- **Clase, apeluri statice și constructori** (`src/natives-classes.js`): premisa din v0.2.0 era greșită, CyberMP documentează obiectele-clasă sub `mp.game` (`MpClasses`) și constructorii JS (`new mp.game.Vector4(...)`). `sdk.natives.ExecuteStaticFunction`, `GetClass` și `New` funcționează acum pentru **clasele de script vanilla**, cu o listă permisă generată la build din `@cybermp/client-types@2.7.1` (`npm install`, apoi `npm run gen:mpclasses` înainte de `npm run build`). Fără catalog, apelurile aruncă și capabilitățile `classCatalog`, `staticCalls`, `constructors` rămân `false`. Clasele și staticele adăugate de Codeware, TweakXL și ArchiveXL sunt refuzate. `sdk.scripting.Stack` oferă partea `CStack`; `CStackFrame` rămâne blocat. [Detalii](docs/GAME-NATIVES.md#clase-apeluri-statice-și-constructori-srcnatives-classesjs).
- **Fațade peste handle-urile jocului** (`sdk.facades`, `src/game-facades.js`): `physics.Trace` peste metodele vanilla `SyncRaycast*`, o vedere read-only `gameengine`, `gamesystem` (sisteme verificate cu `IsA`), `saveHooks` (`OnStreamingWorldLoaded`, `OnGamePaused`/`OnGameResumed`, `IsSavingLocked`, `IsGamePaused`), `entity`, `ink` și `serialization`. `Terminate` (doar pe client, cu opțiunea `allowTerminate`, fără cod de ieșire), `StartMainMenu` și hook-urile de pauză folosesc handler-ul de sistem obținut cu `new mp.game.inkMenuScenario().GetSystemRequestsHandler()` (membri vanilla); getter-ul adăugat de Codeware (`ScriptGameInstance.GetSystemRequestsHandler`) rămâne refuzat atât în `sdk.facades`, cât și în `sdk.natives`. [Detalii](docs/GAME-FACADES.md#handler-ul-de-sistem-inkisystemrequestshandler).
- **Versiunea jocului**: sonda din v0.2.0 (`ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()`) începea cu același getter Codeware, deci a fost înlocuită. Sonda implicită citește acum `GetGameVersion()` pe handler-ul obținut din `new mp.game.inkMenuScenario()`, după `onGameLoaded`; `sdk.natives.GameVersion` și `Sdk.runtime` sunt controlate de gazdă. Dacă sonda eșuează, `sdk.runtimeVersion` și `sdk.runtimeFileVer` rămân `null`, iar pluginurile cu `runtime` specific rămân încărcate și în așteptare. `createRuntime({gameVersionProbes})` înlocuiește sonda (`[]` o dezactivează). [Detalii](docs/GAME-NATIVES.md#versiunea-jocului-gameversion).
- **Cataloage** (`src/engine-layouts.js`, `src/native-classes.js`): `sdk.engineLayouts` (LocKey, CurveData, ScriptRef, Blob*, localizare), `sdk.natives.TweakDB.GetDefaultFlatValue` (valorile constructorilor din SDK, nu cele din joc) și, într-un build opt-in (`RED4EXT_MP_NATIVE_CLASSES=1`), metadatele celor 9.091 de tipuri generate (9.066 de clase, 25 de bitfield-uri) ca `sdk.nativeClasses` și în căutările `sdk.rttiSystem`. [Detalii](docs/CATALOGS.md).
- **Unelte la build** (`src/script-report-model.js`, `src/resource-depot.js`): `sdk.scripting.ScriptReport` (port exact, alimentat la build) și `sdk.resourceDepot` (doar client) peste indexul arhivelor resursei (`npm run archive-index`). `CreateScripted` rămâne blocat; `npm run gen:scripted-types` este doar o unealtă de autor. [Detalii](docs/BUILD-TOOLS.md).
- **Build**: fișierele de date opționale `build/mpclasses.json` și `build/archive-index.json` sunt validate, copiate la rădăcina resursei și declarate în `file[]`; `npm run verify` le acceptă. `mpclasses.json` este împachetat doar dacă poartă textul integral al licenței MIT a `@cybermp/client-types` (`licenseText`). Generatoarele nu scriu prin legături simbolice sau joncțiuni (`tools/safe-write.cjs`). Scripturi npm noi: `gen:mpclasses`, `archive-index`, `gen:scripted-types`, `gen:native-classes`.
- **Capabilități noi** în `sdk.capabilities`: `nativeClasses`, `engineLayouts`, `localizedText`, `scriptReport`, `archiveIndex`, `classCatalog`, `staticCalls`, `constructors`, `scriptStack`, `physicsTrace`, `engineFacade`, `engineTerminate`, `gameSystemFacade`, `pauseEvents`, `streamingWorldLoaded`, `savingLock`, `entityFacade`, `inkWidgets`.
- **`TweakDB.HasQuery`** (adaptat, peste `query()` documentat): întoarce `true` doar când query-ul are id-uri; un rezultat gol aruncă în loc să întoarcă `false`. `AddQuery`/`ReplaceQuery` rămân blocate.
- Dimensiunea bundle-urilor: `client.js` 726.669 de octeți (de la 607.154, +19,7%; 206.122 cu gzip -9), `server.js` 722.555 de octeți (de la 614.955, +17,5%; 205.088 cu gzip -9). Un build opt-in cu clasele native (`RED4EXT_MP_NATIVE_CLASSES=1`) are ambele bundle-uri de aproximativ 1,48 MB. Datele mari (catalogul MpClasses, catalogul claselor native) nu intră în bundle-ul implicit.

Pentru upgrade de la v0.2.0: `ExecuteFunction("Clasă", ...)` aruncă în continuare; folosește `sdk.natives.ExecuteStaticFunction`. Pluginurile care depind de `mp_client`/`mp_core` cu `maxVersionExclusive: "0.3.0"` trebuie actualizate.

## Modificări v0.2.0

API-ul de plugin v1 este acoperit integral (34 din 34), loaderul acoperă toate cele 12 funcții din lista L1–L12, iar RED4ext.SDK este acoperit în proporție de aproximativ 68% (94 din 138 de elemente inventariate; cele 44 blocate cer memoria procesului sau API-uri nedocumentate). Inventarul complet: [`docs/sdk-inventory.json`](docs/sdk-inventory.json). Detalii: [matricea de compatibilitate](docs/COMPATIBILITY.md).

- **Loader nou** (`src/plugin-loader.js`): în resursa livrată, un plugin defect este omis sau descărcat singur, iar celelalte continuă. Pluginurile respinse apar în `getDiagnostics().incompatible` și `rejected`. `Supports` și `Main` sunt opționale, iar API 0 (`COMPAT_0`) este acceptat. Apelurile directe ale `createRuntime` păstrează comportamentul strict din v0.1 dacă nu treci `isolatePlugins: true`. [Detalii](docs/PLUGIN-LOADER.md).
- **Descoperire la build**: pe lângă `plugins.json`, build-ul scanează `plugins/<id>/server.js`, `plugins/<id>/client.js` și `plugins/<id>.<parte>.js`. Intrările din `plugins.json` au prioritate, inclusiv `enabled: false`.
- **Configurație și loguri pe server**: `data/red4ext_mp/config.toml` (`logging.*`, `plugins.enabled`, `plugins.ignored`, `dev.console`), loguri rotite per plugin și pentru loader, jurnal de defecte și raport `crash/` la oprire când au existat defecte. [Detalii](docs/LOADER-CONFIG-LOGGING.md).
- **`PluginInfo`** acceptă `sdk` și `runtime` (`FileVer` sau `"independent"`). Pe client, un plugin cu runtime specific este verificat la `onGameLoaded` și descărcat dacă nu se potrivește cu jocul. Pe server este acceptat doar `"independent"`.
- **`sdk.runtime`** rămâne `"CyberMP"`, ca în v0.1 (aceeași valoare este și în `sdk.host`). Echivalentul lui `Sdk::runtime` din upstream (`SemVer`) este noul membru **`sdk.runtimeVersion`**: versiunea de produs a jocului după `onGameLoaded` (de exemplu `{major:2, minor:5, patch:0}` pentru 2.50), altfel `null`. `FileVer`-ul jocului este în `sdk.runtimeFileVer`. Versiunea vine dintr-o sondă controlată de gazdă (metodă a jocului prin accesul generic la native), deci poate rămâne `null`.
- **`sdk.rttiSystem`**: apelurile de înregistrare și post-înregistrare RTTI rulează după `Main(Load)` al tuturor pluginurilor.
- **Module SDK noi**: `sdk.hashing` (FNV, CRC32, Murmur3, CName, TweakDBID, NodeRef, ResourcePath), `sdk.values` (constante, versiuni, tipuri valoare, matematică), `sdk.containers` și `sdk.jobs`, `sdk.rttiSystem` (RTTI local), `sdk.nativeEnums` (1098 de enumerări generate), `sdk.natives` (apeluri native, `GetSystem`, `Variant`, `SystemUpdate`, `IGameSystem`), `sdk.fileStreams` (doar server).
- **Hooking**: `Attach` primește obiectul-suport `original` (doar `override`), iar `Detach` acceptă și ținta `{className, methodName, mode?}`.
- **`GameStates.Add` pe server**: portul `StateSystem` cu tick-uri `setTimeout` (pe client rămâne adaptorul v0.1).
- **Scripturi**: registru global (`ListScripts`, `GetGlobalRefType`) și raportul de build `npm run script-report`.
- Tipurile din `sdk/red4ext-mp.d.ts` includ toate modulele noi (spații de nume `Hashing`, `Values`, `Containers`, `NativeEnums`, `Rtti`, `Natives`, `Loader`, `LoaderConfig`, `Lifecycle`).

Pentru upgrade de la v0.1.10: verificările `sdk.runtime === "CyberMP"` continuă să funcționeze. Reconstruiește resursa și verifică `getDiagnostics().incompatible` după pornire. Singura schimbare incompatibilă rămâne pe server: un plugin cu `runtime` specific (diferit de `"independent"`) este respins.

## Modificări v0.1.10

Un plugin de client poate înlocui un override în timpul sesiunii. După `sdk.hooking.Detach(handle, token)`, același plugin sau alt plugin poate atașa un nou callback la aceeași clasă și metodă. Până la noua atașare, apelurile trec mai departe la următorul override sau la metoda jocului. CyberMP păstrează o singură înregistrare pentru acel override al resursei.

Această schimbare se aplică funcțiilor JavaScript deja incluse în resursă. Dacă modifici fișierele sursă, reconstruiește și reinstalează bundle-ul. [Exemplu și reguli pentru tokenuri](docs/COMPATIBILITY.md#înlocuirea-unui-override).

## Modificări v0.1.9

În `GameStates.Add`, un plugin poate continua inițializarea pe mai multe tick-uri. Dacă funcția `OnUpdate` întoarce `false`, clientul o apelează din nou cât timp etapa este activă. `OnExit` rulează la trecerea la etapa următoare sau la oprirea resursei.

La oprire, clientul închide stările active înainte de `Shutdown` și de descărcarea pluginurilor. [Ordinea callback-urilor, migrare din v0.1.8 și limite](docs/COMPATIBILITY.md#stările-jocului-pe-client).

## Modificări v0.1.8

Pluginurile pot folosi aceleași formate numerice în logurile de server și de client. Exemplul afișează `Jucător 0000002A | distanță 12.35 m`.

```js
sdk.logger.InfoF(handle, "Jucător %08X | distanță %.2f m", 42, 12.345);
```

Pentru identificatori pe 64 de biți, transmite un `BigInt` sau un șir zecimal. De exemplu, `sdk.logger.InfoF(handle, "%016llX", "18446744073709551615")` afișează `FFFFFFFFFFFFFFFF`. [Formate acceptate și limite](docs/COMPATIBILITY.md#formatarea-mesajelor-de-log).

## Modificări v0.1.7

Canalele de server definite cu `persist: true` salvează valoarea și revizia în `data/red4ext_mp/`, în directorul de lucru al serverului. La restart, clienții primesc un snapshot complet la următoarea sincronizare. O salvare eșuată păstrează ultima revizie confirmată.

Exemplul cu numărul de porniri se activează prin `persistStarts: true` în configurația pluginului demo de server, urmat de rebuild. [Activare, backup și recuperare](docs/REPLICATION.md#persistența-pe-server).

## Modificări v0.1.6

- `sdk.ecs` asociază componente tipizate cu o instanță de jucător, vehicul, NPC sau obiect pe server.
- Query și ForEach selectează entitățile care au toate componentele cerute. Referințele expiră la spawn, despawn și restart.
- Pluginul demo numără intrările în fiecare vehicul. Un plugin dependent poate citi contorul prin serviciul local `demo_server:boardings`.

[Exemple, reguli de acces și verificare în joc](docs/ECS.md).

## Modificări v0.1.5
- State Replication autoritar server-side, snapshot inițial, update diferențial per proprietate, revizii și identificator de instanță (epoch).
- Watch client-side, Sync la cerere, Poll opțional cu rate limit, cleanup automat și invalidare cache după eroare.
- Event Manager local: declarații tipizate, subscribe/unsubscribe, emit permis doar providerului, acces prin dependențe și izolarea listenerilor.
- Instrument CLI migrate: raport euristic al blocajelor și scaffold client/server dezactivat, fără modificarea modului original.
- Demo replicare, SDK TypeScript actualizat, 57 teste offline.

Vezi [docs/REPLICATION.md](docs/REPLICATION.md) și [docs/MIGRATION.md](docs/MIGRATION.md).
Replicarea folosește RPC-ul existent; nu necesită nativi noi. Poll este opt-in, nu replicare push per-frame.

## Modificări v0.1.4
- Registru RTTI local: înregistrează structuri și funcții JS tipizate, inspectează metadata, validează argumente și rezultate; acces prin dependențe explicite.
- 22 tipuri de valori de transport (inclusiv vectori, Quaternion, EulerAngles, hash-uri pe 64 biți și NetworkEntityRef); array-uri limitate și structuri compuse. Acestea nu sunt handle-uri native.
- Encode/Decode cu un plic tipizat JSON și validare strictă; păstrează Int64/Uint64/identificatori hash ca șiruri zecimale.
- Entity Bridge: conversii bidirecționale între netId și gameId pe client, căutare entitate server-side, identificarea jucătorului local.
- Demo RPC tipizat Vector3 -> Double și diagnostic al numărului de tipuri/funcții înregistrate.
- 43 teste automate; verificarea resursei SHA-256 reușită.

Vezi [docs/TYPED-RTTI.md](docs/TYPED-RTTI.md). Nu se înregistrează clase sau funcții în RTTI-ul REDengine. Tipurile de transport nu reprezintă structuri binare și nici nu dau drept de acces la entități. Tipurile numeric native trebuie adaptate explicit unde sunt folosite.

## Modificări v0.1.3
- Port value-only pentru SemVer, FileVer și funcțiile de comparație din SDK RED4ext.
- Verificarea versiunilor pluginurilor, intervale de dependențe, versiune minimă de runtime MP, side și capabilități obligatorii, înainte de Main.
- Capabilități detectate din API-ul efectiv prezent (nu doar din side). Exporturi locale getCapabilities și getDiagnostics pentru etape, starea pluginurilor și erori.
- Running rămâne activ până la unload chiar fără OnUpdate. Erorile din observer sunt izolate și raportate.
- Scripts.Add acceptă și directoare cu scripturi precompilate declarate; inventar adnotări locale de tip.
- Verificare offline SHA-256 a resursei (npm run verify), detectează fișiere vechi, lipsă sau modificate. Nu reprezintă semnătură criptografică.
- 33 teste automatizate, inclusiv regresiile v0.1.2.

Vezi docs/PLUGIN-MODULES.md pentru exemple. Nu s-a adăugat nicio încărcare DLL, înregistrare RTTI în motor sau API native CyberMP nedocumentat. PluginInfo.version trebuie să conțină trei componente numerice și, opțional, prerelease alpha/beta/rc.N.

## Modificări v0.1.2
- Module JS separate în plugins/, declarate explicit în plugins.json; configurație separată server/client, încărcare la build și nu din rețea.
- API services pentru comunicare locală între pluginuri, cu dependențe declarate.
- API RPC bidirecțional personalizabil, pe nume, cu validator obligatoriu și autorizare obligatorie pentru procedurile server-side.
- Payload JSON limitat, număr de cereri per jucător și cereri concurente limitate; timeout și verificare sender.
- Exporturi CyberMP getVersion și listPlugins pentru alte resurse din același runtime.
- Plugin demo server/client inclus. Testare mock end-to-end prin cele două bundle-uri construite.
- Tipuri TypeScript actualizate.

Vezi docs/PLUGIN-MODULES.md pentru utilizare și modelul de securitate. Pentru upgrade din v0.1.1 salvează resursa veche și păstrează propriile pluginuri/configurații; reconstruiește înainte de deploy.

## Modificări v0.1.1
- TweakDB: toate cele 9 metode documentate în API-ul JS CyberMP: GetFlat, GetRecord, GetRecords, Query, SetFlat, SetFlats, SetFlatNoUpdate, Update/UpdateRecord, CreateRecord.
- Hooking.Attach: acceptă descriptor de clasă/metodă în loc de adresă C++; returnează token. Detach dezactivează logica portată, iar override-ul dezactivat apelează metoda originală. Nu detașează hook-ul intern CyberMP din memorie.
- GameStates.Add: adaptor pentru BaseInitialization (onTweak), Initialization (onInit), Running (onGameLoaded + tick pentru OnUpdate), Shutdown (resource cleanup). Nu promite sincronizare exactă cu stările interne C++.
- Native types: GetSingleton, ToVariant/FromVariant, 6 conversii de hash CName / ResRef / TweakDBID prin API documentat.
- Scripts.Add: validează că un redscript deja compilat se află în manifestul generat; nu compilează și nu încarcă cod la runtime. RegisterNeverRefType/MixedRefType sunt numai adnotări locale de plugin, NU înregistrări în RTTI.
- Asset packager: listează și copiază numai fișiere acceptate (.archive, .xl, .tweak, .yaml/.yml, .redscript/.redscripts); respinge DLL și traversarea de căi.
- Scanner offline al sursei: semnalează hook-uri pe adrese, acces la memorie, RTTI, dependențe și scripturi de compilat.
- Declarații TypeScript în sdk/red4ext-mp.d.ts.
- Plugin manager, logger, lifecycle, verificarea expeditorului și protocolul de status din v0.1.0 sunt păstrate.

## Dezvoltare
Node.js 22+ este necesar numai pe calculatorul de dezvoltare.
```sh
npm run build
npm run verify
npm test
npm run scan -- "C:/Mods/PluginSource"
npm run migrate -- "C:/Mods/PluginSource" example "C:/Mods/example-port"
npm run script-report
npm install && npm run gen:mpclasses   # opțional: catalogul MpClasses pentru ExecuteStaticFunction/GetClass/New
npm run archive-index                  # opțional: indexul arhivelor pentru sdk.resourceDepot
```
Scannerul este euristic: nu execută fișierele, nu este compilator și nu demonstrează compatibilitatea.
Pluginurile JS sunt cod de încredere, nu sunt izolate ca securitate. Adaugă-le în `plugins/<id>/server.js` / `plugins/<id>/client.js` (sau în `plugins.json`), apoi rebuild.

## Exemplu de hook
```js
Main(handle, reason, sdk) {
  if (reason === 0) {
    const token = sdk.hooking.Attach(handle, {
      className: "PlayerPuppet", methodName: "OnDeath", mode: "after"
    }, () => sdk.logger.Info(handle, "Player death observed"));
    // sdk.hooking.Detach(handle, token) dezactivează callback-ul portat.
  }
  return true;
}
```
Metoda trebuie să existe în versiunea de joc folosită. Nu se întorc pointeri C++ și nu sunt acceptate hook-uri prin rețea.

## Asseturi și redscript
Pune fișierele deja construite în assets/ și declară-le în assets.json (array JSON).
Exemplu: ["assets/mod.archive","assets/mod.archive.xl","assets/final.redscript"].
Rulează npm run build. Manifestul include câmpul file; scripturile JS incluse primesc inventarul.
Nu declara un .reds necompilat. Compatibilitatea redscript, ArchiveXL, TweakXL, Codeware și formatul exact al fișierelor depind de versiunea jocului și de CyberMP.
SDK-ul nu construiește și nu îmbină redscript compilat din mai multe moduri. Dacă un script trebuie integrat în script bundle-ul core, fă această operație cu toolchain-ul compatibil înainte de împachetare.
Build-ul nu șterge fișiere locale neincluse; npm run verify va respinge fișierele neincluse sau modificate. Fă backup înainte de a elimina fișierele vechi. build-info.json este inventarul de integritate, nu face parte din resursa instalată.

## Limite
Compatibilitatea binară RED4ext C++, DLL loader, adrese/pointeri, allocatori, Detours, structuri C++ RTTI și înregistrarea tipurilor în motor sunt indisponibile prin API-ul public CyberMP. Reimplementarea completă ar necesita integrare oficială în nucleu. Nu există promisiune de compatibilitate cu DLL-urile existente. Modurile trebuie portate la nivel de sursă. Efectele multiplayer trebuie validate și sincronizate pe server, separat de accesul nativ local.
Testele Node folosesc mock CyberMP; nu s-a executat într-un CyberMP real.

## Surse
- https://docs.cyber.mp/guides/client/network-ids/
- https://docs.cyber.mp/reference/client/api/global/mpnetwork/
- https://docs.cyber.mp/reference/server/api/entities/mpentities/
- https://docs.cyber.mp/reference/client/working-with-game-natives/
- https://github.com/WopsS/RED4ext
- https://github.com/WopsS/RED4ext.SDK (PluginInfo, Logger, EMainReason, Sdk, GameState, GameStates, Hooking, Scripts, hashing, containere, RTTI, enumerări generate)
- https://docs.cyber.mp/reference/server/api/global/mpcommands/
- https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
- https://docs.cyber.mp/guides/client/overrides/
- https://github.com/Cyber-MP/CyberMP-Schemas/blob/main/resource/schema.json
- https://docs.cyber.mp/reference/client/api/natives/tweakdb/
- https://docs.cyber.mp/reference/client/api/global/mpgame/
- https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/
- https://docs.cyber.mp/guides/client/local-entities/
- https://docs.cyber.mp/guides/client/overrides/
- https://docs.cyber.mp/guides/client/lifecycle/
- https://docs.cyber.mp/guides/resources/adding-resource-files/
- https://docs.cyber.mp/guides/resources/exports/
- https://docs.cyber.mp/guides/client/teleporting-player/
- https://docs.cyber.mp/guides/client/spawning-player/
- https://docs.cyber.mp/reference/client/api/global/mpresources/
- https://www.npmjs.com/package/@cybermp/client-types (MIT; tipurile din care se generează catalogul MpClasses)

RED4ext este proiectul Octavian Dima / contributors. Licența upstream este inclusă ca referință. Implementare independentă, neafiliată cu RED4ext sau CyberMP.
