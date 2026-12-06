# Changelog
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
