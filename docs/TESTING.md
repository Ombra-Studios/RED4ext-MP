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

## v0.2.0
- [ ] Prima pornire a serverului creează `data/red4ext_mp/config.toml`, `logs/red4ext_mp.loader-*.log` și câte un log per plugin; liniile „Using the following configuration” apar în logul loaderului.
- [ ] Setează `plugins.ignored = ["demo_server"]`, repornește și confirmă că pluginul apare în `getDiagnostics().rejected`.
- [ ] Pe client, după `onGameLoaded`, verifică `getDiagnostics().gameVersion`: dacă sonda `ScriptGameInstance.GetSystemRequestsHandler().GetGameVersion()` nu funcționează pe CyberMP, starea este `failed` și pluginurile cu runtime specific rămân în așteptare (nu sunt descărcate).
- [ ] Cu `dev.console = true`, rulează comanda `red4ext status` de pe un client și confirmă că serverul scrie invocarea cu ID-ul jucătorului și refuză `loglevel <nivel>`.
- [ ] Un plugin care aruncă în `Main` este descărcat singur; celelalte rămân active, iar la oprire apare un raport în `data/red4ext_mp/crash/`.

