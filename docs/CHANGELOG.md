# Changelog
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
