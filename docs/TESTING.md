# Testare integrată (de efectuat într-un mediu CyberMP real)
- [ ] Salvează backup server.toml și resurse înainte de instalare.
- [ ] Pornește serverul și confirmă logul core.
- [ ] Conectează primul client, verifică logurile onTweak / onInit / onGameLoaded și status.
- [ ] Conectează al doilea client și confirmă status independent.
- [ ] Adaugă un plugin demonstrativ cu un apel native documentat; verifică efectul local.
- [ ] Verifică unload/restart de resursă. Pentru modificări ale asseturilor efectuează restart de joc complet.
- [ ] Înainte de producție testează fiecare dependență și sincronizarea datelor server-side.

- [ ] Verifică getCapabilities/getDiagnostics în altă resursă locală și confirmă valorile pe server și client.
- [ ] Verifică intervalele de dependențe pentru pluginurile portate și comportamentul la restart.

- [ ] Verifică mesajul Typed RPC squared length: 25 în consola client.
- [ ] Testează Entity Bridge cu două persoane, vehicul, NPC și obiect, în/din streaming range; verifică ID-urile reale și rezultatele null.
- [ ] Verifică gameId nesigur numeric; nu îl transmite sau rotunji.

- [ ] Verifică mesajul Replicated world online: true la client.
- [ ] Testează un canal cu doi clienți, permisiuni diferite, reconnect și restart server.
- [ ] Activează pollState în demo client doar pentru verificarea pollingului la 2s și oprește/repornește resursa.

- [ ] Pe un client real, pornește resursa de la zero și repornește-o cu lumea încărcată. Înregistrează `OnEnter`, `OnUpdate` și `OnExit` într-un plugin de probă. Compară ordinea din consolă cu [tabelul stărilor](COMPATIBILITY.md#stările-jocului-pe-client).
- [ ] Într-o etapă de inițializare, întoarce `false` la primul update. Confirmă că actualizările încetează când întorci `true` sau când clientul avansează la etapa următoare. După oprire, verifică absența actualizărilor din instanța veche.

- [ ] Pe client, activează un override care scrie în log și apelează continuarea. Dezactivează-l, declanșează aceeași metodă, apoi activează-l din nou în aceeași sesiune. Confirmă că metoda își păstrează efectul și că primești exact un mesaj pentru fiecare apel cu jurnalizarea activă. [Exemplu de plugin](COMPATIBILITY.md#înlocuirea-unui-override).

## v0.3.0
- [ ] Rulează `npm install`, `npm run gen:mpclasses -- --only Vector4,EulerAngles,ScriptGameInstance` (sau catalogul complet) și `npm run build`. Pe client, confirmă că `getCapabilities()` are `classCatalog`, `staticCalls` și `constructors` pe `true` și că `mpclasses.json` ajunge la client prin `file[]`.
- [ ] Într-un plugin de probă, după `onGameLoaded`, apelează `sdk.natives.ExecuteStaticFunction("ScriptGameInstance", "GetStatsSystem")` și `sdk.natives.New("Vector4", {x: 1}, [0, 0, 0, 1])`. Notează forma rezultatului unei statice care întoarce un tuplu și dacă staticele cer parametrul `GameInstance`.
- [ ] Verifică `sdk.facades.physics.Trace` (forma `[boolean, physicsTraceResult]`), `sdk.facades.saveHooks.IsSavingLocked()` și `OnStreamingWorldLoaded` la o călătorie rapidă.
- [ ] Verifică `sdk.facades.gamesystem.GetSystemByType("gameStatsSystem")` și că `IsA("gameIGameSystem")` răspunde `true` pentru sistemele din `mp.game`.
- [ ] Cu `npm run archive-index` și o arhivă declarată în `assets.json`, confirmă că `sdk.resourceDepot.LoadIndex(handle)` citește `archive-index.json`.
- [ ] După `onGameLoaded`, `sdk.facades.saveHooks.IsGamePaused()` întoarce un boolean; un observator `OnGamePaused`/`OnGameResumed` primește un hook la deschiderea și închiderea meniului de pauză, sau niciunul dacă jocul nu intră în pauză în multiplayer.
- [ ] Într-un runtime de test creat cu `allowTerminate: true`, `sdk.facades.gameengine.Terminate()` închide clientul, iar `StartMainMenu()` revine în meniul principal; resursa livrată refuză `Terminate`.
- [ ] `sdk.natives.TweakDB.HasQuery("<query existent>")` întoarce `true`; pentru un query gol sau inexistent aruncă `HasQuery unknown`.

## v0.2.0
- [ ] Prima pornire a serverului creează `data/red4ext_mp/config.toml`, `logs/red4ext_mp.loader-*.log` și câte un log per plugin; liniile „Using the following configuration” apar în logul loaderului.
- [ ] Setează `plugins.ignored = ["demo_server"]`, repornește și confirmă că pluginul apare în `getDiagnostics().rejected`.
- [ ] Pe client, după `onGameLoaded`, verifică `getDiagnostics().gameVersion`: sonda implicită citește `new mp.game.inkMenuScenario().GetSystemRequestsHandler().GetGameVersion()` (getter-ul Codeware `ScriptGameInstance.GetSystemRequestsHandler` este refuzat și nu este apelat). Starea trebuie să fie `resolved` cu versiunea reală a jocului; dacă este `failed`, notează eroarea gazdei, iar pluginurile cu runtime specific trebuie să rămână în așteptare (nu descărcate).
- [ ] Cu `dev.console = true`, rulează comanda `red4ext status` de pe un client și confirmă că serverul scrie invocarea cu ID-ul jucătorului și refuză `loglevel <nivel>`.
- [ ] Un plugin care aruncă în `Main` este descărcat singur; celelalte rămân active, iar la oprire apare un raport în `data/red4ext_mp/crash/`.

