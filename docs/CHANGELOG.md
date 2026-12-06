# Changelog
## 0.3.0
- RED4ext.SDK: 113 din 155 (≈ 73%), 42 de elemente blocate. API-ul de plugin v1: 34 din 34 (`Sdk.runtime` este controlat de gazdă). Inventarul are 17 elemente noi: sub-elementele separă partea deblocată de cea blocată (`ExecuteStaticFunction.SystemEntries`/`ModEntries`, `scripting.StackFrame`, `physics.Trace.QueryFilter`, `gameengine.Internals`, `gamesystem.Interfaces.PluginDefined`, `SaveHooks.Pause`/`SaveRestore`/`Stream`, `entity.Entity.Components`, `serialization.ISerializable.PostLoad`, `native.EngineLayouts.Unported`, `generated.Classes.Instances`, `tweakdb.FlatValues.Create`, `gameengine.Terminate.ExitStatus`, `tweakdb.Queries.Has`, iar `resource.Depot` devine `Depot.Index`/`Depot.Live`).
- Corectarea premisei din v0.2.0: obiectele-clasă și constructorii de sub `mp.game` sunt documentați. `sdk.natives.ExecuteStaticFunction` și `GetClass` sunt adaptate, `New` este controlat de gazdă, doar pentru clasele de script vanilla, cu catalogul MpClasses generat la build din `@cybermp/client-types@2.7.1` (MIT, devDependency fixată exact; catalogul nu se comite). Mesajele vechi „not documented by CyberMP” pentru aceste funcții au dispărut; `ExecuteFunction("Clasă", ...)` trimite la `ExecuteStaticFunction`.
- Intrările-sistem MpClasses, clasele și staticele adăugate de Codeware/TweakXL/ArchiveXL (de exemplu `TweakDBManager`, `TweakXL`, `Reflection`) și getter-ele `ScriptGameInstance` adăugate de moduri sunt refuzate înainte de orice acces la gazdă, în `sdk.facades`, în `sdk.natives.ExecuteStaticFunction` și în accesul generic `sdk.natives`: `ScriptGameInstance.GetSystem(name)` refuză getter-ele din moduri, iar `ExecuteFunction` refuză, după identitate, staticele din moduri ale `mp.game.ScriptGameInstance` și ale altor clase vanilla și obiectele-clasă din moduri (de exemplu `mp.game.TweakXL`).
- Handler-ul de sistem fără Codeware: `new mp.game.inkMenuScenario().GetSystemRequestsHandler()` (constructor MpClasses documentat; `GetSystemRequestsHandler`, `ExitGame`, `IsGamePaused` și `GetGameVersion` sunt membri vanilla, pe care Codeware doar îi apelează; `StartMainMenu` este extensia documentată de CyberMP). Fiecare folosire creează un scenariu nou, nimic nu se păstrează. Getter-ul Codeware `ScriptGameInstance.GetSystemRequestsHandler` rămâne refuzat și nu este apelat.
- Versiunea jocului: sonda `ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()` din v0.2.0 a fost înlocuită cu sonda implicită `new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion()`, după `onGameLoaded`. `sdk.natives.GameVersion` și `Sdk.runtime` sunt „controlat de gazdă”; dacă sonda eșuează, starea este `failed` și `sdk.runtimeVersion`/`sdk.runtimeFileVer` rămân `null`. Opțiune nouă pentru integratori: `createRuntime({gameVersionProbes})`, care înlocuiește sonda implicită (`[]` o dezactivează) și refuză lanțurile ce încep cu un getter din moduri.
- `sdk.facades` (`src/game-facades.js`): `physics.Trace`, `gameengine` read-only, `gamesystem`, `saveHooks` (`OnStreamingWorldLoaded`, `IsSavingLocked`, `OnGamePaused`/`OnGameResumed` și `IsGamePaused` prin handler-ul de sistem, cu detectare de front la fiecare al 10-lea tick), `entity`, `ink`, `serialization`. `Terminate` (doar pe client, cu `allowTerminate`) și `StartMainMenu` folosesc același handler; orice cod de ieșire este refuzat (`sdk.gameengine.Terminate.ExitStatus`, blocat).
- `sdk.natives.TweakDB.HasQuery` peste `query()` documentat: `true` sau excepție, niciodată `false`.
- `sdk.engineLayouts`, `sdk.natives.TweakDB.GetDefaultFlatValue`, `sdk.nativeClasses` (build opt-in `RED4EXT_MP_NATIVE_CLASSES=1`) și căderea `sdk.rttiSystem` pe metadatele claselor motorului (doar citiri, doar în build-ul opt-in).
- `sdk.scripting` (`Stack`, `ScriptReport`, `Scripted`) și `sdk.resourceDepot` (doar client). `CreateScripted` rămâne blocat.
- Build: `natives-classes.js`, `game-facades.js`, `engine-layouts.js` și `script-report-model.js` în ambele bundle-uri, `resource-depot.js` doar pe client; fișierele de date opționale `mpclasses.json` și `archive-index.json` sunt validate, împachetate și declarate în `file[]`; `tools/verify.cjs` le acceptă. Scripturi npm noi: `gen:mpclasses`, `archive-index`, `gen:scripted-types`, `gen:native-classes`.
- Unelte: `gen-scripted-types.cjs`, `archive-index.cjs --out` și `gen-mpclasses-catalog.cjs --out` scriu prin `tools/safe-write.cjs`: legăturile simbolice și joncțiunile de la rădăcina proiectului până la fișierul țintă sunt refuzate, iar scrierea se face printr-un fișier temporar redenumit peste țintă. Catalogul MpClasses include textul integral al licenței MIT (`licenseText`, din fișierul `LICENSE` al pachetului), iar `tools/build.cjs` îl împachetează doar cu acest text.
- `ScriptReport.Format`: rotunjirea spre par la valorile exact la jumătate se decide pe cifrele exacte ale valorii (`%.99f` pentru `5e-100` dă `0.000…01`, ca în C).
- Dimensiuni: `client.js` 607.154 → 726.669 de octeți (172.724 → 206.122 cu gzip -9), `server.js` 614.955 → 722.555 de octeți (174.866 → 205.088 cu gzip -9). Calea `inkMenuScenario` (`Terminate`, `StartMainMenu`, pauza, sonda de versiune) și `HasQuery` adaugă 4.928 de octeți la fiecare bundle (≈ 1,3 KB cu gzip -9) față de 721.741 și 717.627. `native-classes.js` este în `SHARED`, deci un build opt-in cu clasele native (`RED4EXT_MP_NATIVE_CLASSES=1`) mărește ambele bundle-uri: `client.js` 1.484.284 și `server.js` 1.480.170 de octeți (≈ 1,48 MB fiecare).
- Tipurile părților au fost unite în `sdk/red4ext-mp.d.ts` (spații de nume `Facades`, `NativeClasses`, `EngineLayouts`, `BuildTools` și extinderea `Natives`), iar documentația în `docs/GAME-NATIVES.md`, `docs/GAME-FACADES.md`, `docs/CATALOGS.md` și `docs/BUILD-TOOLS.md`.
## 0.2.0
- API-ul de plugin v1: 34 din 34 de funcții acoperite (2 real, 28 adaptat, 4 controlat de gazdă). Loader: 12 din 12 (lista L1–L12; componentele upstream din afara listei, de exemplu `loader.saveableSystems`, blocat, sunt listate separat). RED4ext.SDK: 94 din 138 (≈ 68%), 44 de elemente blocate; inventarul complet este în `docs/sdk-inventory.json`, verificat de `tests/sdk-inventory.test.cjs`.
- Izolare per plugin completată: la descărcarea unui singur plugin se eliberează hook-urile lui (observatori inerți, slotul de override liber pentru alt plugin), `sdk.fileStreams` nu mai scrie după descărcare sau oprire, iar `sdk.hashing.namePool` este propriu fiecărui plugin.
- `sdk.rttiSystem`: executarea funcțiilor și crearea, distrugerea sau deserializarea instanțelor altui plugin cer dependența declarată.
- Logurile per plugin scriu fiecare mesaj pe o singură linie (fără linii falsificate); comanda `red4ext` de pe server are o limită de 5 apeluri/s per jucător; un defect de plugin apare o singură dată în consola serverului; `Scripts.Add` întoarce verdictul registrului global.
- `createRuntime` folosește `src/plugin-loader.js`; resursa livrată rulează cu izolare per plugin (`isolatePlugins: true`). Diagnosticul include `incompatible`, `rejected`, `faults`, `sessionEvents`, `config`, `gameVersion`, `scripts`, `rttiSystem`, `logs`.
- Build: lista surselor este exportată de `tools/build.cjs` (`runtimeSources`), descoperirea pluginurilor folosește `tools/discover-plugins.cjs`.
- Server: `config.toml`, loguri rotite per plugin și loader, jurnal de defecte, raport `crash/`, consola `red4ext` doar în citire (`dev.console`).
- SDK nou: `sdk.hashing`, `sdk.values`, `sdk.containers`, `sdk.jobs`, `sdk.rttiSystem`, `sdk.nativeEnums`, `sdk.natives`, `sdk.fileStreams`, `sdk.host`, `sdk.runtimeVersion`, `sdk.runtimeFileVer`, `sdk.runtimeInfo`; capabilități noi corespunzătoare.
- `sdk.runtime` rămâne `"CyberMP"` (contractul v0.1, neschimbat; aceeași valoare și în `sdk.host`). Echivalentul lui `Sdk::runtime` din upstream (`const SemVer*`) este membrul nou `sdk.runtimeVersion`: versiunea de produs a jocului (`{major, minor, patch, prerelease}`, de exemplu 2.5.0 pentru 2.50) sau `null`. `FileVer`-ul jocului este în `sdk.runtimeFileVer`.
- **Incompatibil (doar server):** un plugin de server cu `runtime` specific este respins.
- Sonda versiunii jocului este clasificată „controlat de gazdă”: apelează o metodă de script a jocului prin accesul generic documentat la native, nu un API specific CyberMP.
- `sdk.rttiSystem`: `core.js` apelează `seal()` după `Main(Load)` al tuturor pluginurilor, deci apelurile `AddRegisterCallback`, `AddPostRegisterCallback` și `RTTIRegistrator.Add` rulează efectiv (întâi cele de înregistrare, apoi cele post-înregistrare), o singură dată; erorile ajung în `diagnostics().errors` și în jurnalul de defecte.
- Eliminate din pachet `createLoaderApp`, `gate` și `ESystemType` din `src/plugin-loader.js`: nicio intrare nu le apela. Configurația clientului nu este citită (clientul folosește valorile implicite); comentariile și documentația care spuneau altceva au fost corectate.
- `Hooking.Attach` cu `original`, `Hooking.Detach` după țintă; `GameStates.Add` pe server; registru global de scripturi.
- `src/hook-chains.js` rămâne în depozit, testat, dar nu este inclus în pachete (ar schimba regula „un singur override per metodă”).
- Tipurile părților au fost unite în `sdk/red4ext-mp.d.ts`, iar documentația în `docs/`.
## 0.1.10
- După `Detach`, pluginurile de client pot refolosi aceeași metodă pentru un override nou, inclusiv din alt plugin.
- Tokenurile sunt legate de instanța resursei. O detașare înainte de `onInit` anulează înregistrarea în așteptare.
## 0.1.9
- Actualizări pe tick în cele două etape de inițializare. Trecerea la etapa următoare închide stările active.
- Oprire ordonată la restart sau în timpul unui callback, cu diagnostic separat pentru erori în fiecare stare.
- Constantele celor patru stări sunt accesibile prin `sdk.gameStates.Type`.
## 0.1.8
- Logger pe server și client cu lățime, precizie, întregi pe 64 de biți, format exponențial și general.
- Cele 24 de metode sunt acoperite de teste, inclusiv variantele Unicode și cele cu formatare.
## 0.1.7
- Persistență opțională pentru canalele de server, cu salvare înainte de publicarea reviziei.
- Restaurare validată la restart și demo cu numărul de porniri ale resursei.
## 0.1.6
- ECS pe server, componente tipizate și referințe locale cu generație.
- Căutare și procesare sincronă după componente.
- Integrare cu evenimentele de spawn și despawn și exemplu de contorizare a intrărilor în vehicule.
## 0.1.5
- State Replication autoritar cu epoch, snapshot, delta, cache invalidat și polling opt-in.
- Local Typed Events cu ownership, dependențe și cleanup.
- Migration CLI: raport și scaffold dezactivat; 57 teste totale.
## 0.1.4
- Registru local de structuri și funcții JS, validare tipizată și codec JSON cu precizie 64-bit.
- Entity Bridge client/server, verificare existență și conversie round-trip.
- Demo RPC tipizat, diagnostic și SDK TypeScript actualizate; 43 teste totale.
## 0.1.3
- SemVer/FileVer și comparatoare; validarea PluginInfo și a intervalelor de dependențe.
- Detectarea capabilităților și diagnostic local.
- Running lifecycle corectat, observer errors izolate, directoare cu scripturi compilate.
- Inventar SHA-256 și verificator de resursă; 33 teste totale.
## 0.1.2
- Module separate, manifest, configurație server/client.
- Services cu dependențe, RPC personalizat cu autorizare, limite și validare.
- Resource exports getVersion/listPlugins.
- Demo end-to-end; 25 teste totale.
## 0.1.1
- 9 metode TweakDB, 6 hash helpers, singleton/Variant.
- Compat Attach/Detach pe nume + dezactivare logică.
- GameStates.Add și Running tick cu cleanup.
- Scripts.Add prin asset inventory; adnotări locale explicite.
- Manifest generator, scan CLI și SDK TypeScript.
- 8 teste suplimentare (18 total).
## 0.1.0
- Runtime pluginuri JS, lifecycle, logging și bridge de status.
