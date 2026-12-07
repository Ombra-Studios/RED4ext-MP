# Replicarea stării și evenimente tipizate — v0.1.7

## Modelul de autoritate
Numai pluginurile de server pot defini/muta canale. Clientul poate cere o copie a
stării autorizate. Implicit, canalele trăiesc în memoria runtime-ului. Persistența se activează pentru fiecare canal.
Nu există mutare server-side generică, native remote invocation sau transfer de cod.

Server:
```js
const channel = sdk.state.Define("world", {
  version: "1",
  schema: { online: "Bool", population: "Uint32" },
  initial: { online: true, population: 0 },
  authorize: player => Number.isInteger(player.id) // doar pentru stare publică
});
channel.Patch({population: 24});
```

Client (în Main):
```js
const watch = sdk.state.Watch("my_server_plugin:world", {
  version: "1",
  schema: { online: "Bool", population: "Uint32" }
}, (value, update) => {
  if (!value) return; // cache revocat/inaccesibil
  // update.full, update.revision, update.changed
  sdk.logger.Info(handle, value.population);
});
sdk.gameStates.on("onGameLoaded", () => {
  watch.Sync().catch(e => sdk.logger.Warn(handle, String(e)));
  watch.Poll(2000);
});
```

Numele reale ale canalelor sunt ID plugin server + ":" + nume. Versiunea și schema
trebuie să coincidă. Referințele la tipuri custom trebuie declarate la fel pe ambele
părți. Define necesită authorize sincron, determinist, fără efecte secundare; este
verificat înainte și imediat la citire. Pentru stări private, verifică drepturi,
identitate, dimensiune, sesiune etc. Nu pune date confidențiale într-un canal public.

Get returnează copie. Patch validează toate proprietățile înainte de commit.
Nu schimbă revizia dacă valorile normalizate nu se schimbă. Schema nu este
mutabilă; schimbările incompatibile cer versiune nouă. Valorile cu obiecte și
array-uri sunt actualizate la nivel de câmp întreg, nu sub-câmp.

## Protocol
- Endpoint intern _mpstate:read, pe bridge RPC v1 existent. Nu se publică scriere.
- Clientul trimite canal, versiune, epoch și ultima revizie.
- Dacă epoch diferă, revizia lipsește sau este nepotrivită, serverul trimite snapshot.
- În rest trimite doar câmpuri a căror ultimă revizie este mai nouă decât baza.
- Reviziile sunt monotone pe canal și snapshot-ul are starea completă, nu log istoric.
- Clientul validează forma, versiunile, baza și conținutul înainte de update.
- La refuz, timeout sau răspuns invalid, cache devine null și următorul Sync cere snapshot.
  Revocarea accesului devine vizibilă la următoarea sincronizare; date deja văzute
  de un client nu pot fi retrase. Nu transmite secrete dacă această limită este inacceptabilă.
- Epoch-ul diferențiază instanțele canalului, nu este semnătură sau identificator persistent.

Poll este opțional, interval 2-60s; maximum 4 watch-uri care rulează Poll simultan
per runtime, 32 watch-uri în total, 128 canale pe server. Fiecare watch are o cerere
în zbor; Sync concomitent reutilizează promisiunea. Poll programează următoarea
cerere după terminarea anterioară. Pause (funcția returnată de Poll) păstrează
cache, Stop îl elimină; unload curăță automat. Poll folosește bugetul RPC existent
de 5 cereri/s/jucător împreună cu celelalte pluginuri. Ajustează intervalele și
evită burst-uri. Un Sync peste acest buget este refuzat imediat de server (eroare cu
`code: "rate_limited"`, vezi [Limita de cereri](PLUGIN-MODULES.md#limita-de-cereri)) și, ca orice
refuz, golește cache-ul; Poll încearcă din nou la intervalul următor. Demo face Sync o dată implicit; setează pollState=true în
configurația client din plugins.json înainte de build pentru polling.

Snapshot limitat la 32 câmpuri, 900 noduri, 6 niveluri de adâncime, 8000 caractere
JSON (nu bytes). Tipurile individuale și bridge au propriile limite. Nu este
replicare în timp real a mișcării, nici event log sau tranzacție
între canale. Toți observatorii autorizați ai unui canal primesc aceeași stare.

## Persistența pe server

Pentru o valoare care trebuie să supraviețuiască unui restart, adaugă `persist: true` la definiția canalului.

```js
const shift = sdk.state.Define("shift", {
  version: "1",
  persist: true,
  schema: { number: "Uint32" },
  initial: { number: 1 },
  authorize: player => Number.isInteger(player.id) // informație publică
});
shift.Patch({number: shift.Get().number + 1});
```

La prima inițializare, Define scrie valoarea inițială la revizia 0. La următoarele porniri validează fișierul existent și restaurează valoarea și revizia. Identificatorul instanței de canal se schimbă la fiecare pornire. Clienții conectați primesc starea completă la următorul Sync. Autorizarea este verificată de codul activ al pluginului.

Pentru pluginul `garage` și canalul `shift`, fișierul este `data/red4ext_mp/channel-garage.shift.json`. Directorul este relativ la directorul de lucru al procesului server și se creează la prima scriere. Păstrează același director de lucru după upgrade. Într-un container, montează directorul de date pe un volum persistent. Folosește câte un director pentru fiecare instanță de server.

Fiecare Patch care schimbă date scrie sincron un snapshot temporar în același director, execută fsync pe fișier și îl redenumește peste cel activ. Actualizarea în memorie și publicarea reviziei au loc după redenumire. Poți grupa mai multe câmpuri într-un singur Patch. Frecvența recomandată depinde de latența discului. Păstrează stările actualizate la fiecare cadru în memorie. Durabilitatea la întreruperea alimentării depinde de sistemul de fișiere. Importanța acestei distincții este mai mare pe un volum de rețea.

Fișierul conține ID-ul canalului, versiunea, schema declarată, revizia și ultima valoare. Limita pe fișier este de 64 KiB. Limitele stării replicate se aplică în continuare. Capabilitatea `persistentState` indică disponibilitatea adaptorului, iar `getDiagnostics().replication.persistentChannels` arată câte canale folosesc discul. Datele ECS și generațiile entităților rămân locale sesiunii.

### Backup și recuperare

Pentru un backup coerent între mai multe canale, oprește serverul și copiază directorul de date. La restaurare, folosește o versiune de plugin compatibilă cu schema salvată. Un JSON invalid, o versiune diferită ori o valoare incompatibilă produc o eroare la încărcarea resursei. Fișierul rămâne disponibil pentru recuperare. La o schimbare intenționată de schemă, migrează datele offline dintr-o copie sau folosește un nume nou de canal pentru o stare inițială separată.

### Verificare cu demo

În `plugins.json`, adaugă `"persistStarts": true` în obiectul `config` pentru `plugins/demo/server.js`. Rulează `npm run build` și `npm run verify`, apoi instalează resursa generată. Pe o instalare nouă, primele două porniri trebuie să producă în log `Persistent starts: 1` și `Persistent starts: 2`. Configurația livrată păstrează exemplul dezactivat.

Referința CyberMP pentru utilizarea modulelor fs și path în resurse de server este [Resource Hotreload](https://docs.cyber.mp/guides/recipes/hotreload/).

## Evenimente locale

Provider:
```js
const event = sdk.events.Declare("changed", "Vector3");
sdk.events.Emit("changed", {x:1,y:2,z:3});
```
Consumer (declară dependența de provider):
```js
const off = sdk.events.Subscribe("provider:changed", v => {
  sdk.logger.Info(handle, v.x);
});
```
Evenimentele sunt locale pe același runtime, nu mesaje de rețea. Doar providerul
poate emite. Fiecare listener primește copie; erorile sunt înregistrate și nu
opresc ceilalți listeneri. Listenerii sunt sincroni. Maximum 128 evenimente,
64 listeneri/eveniment și 8 niveluri de emit recursiv. Unsubscribe și cleanup
automat la unload.

Testele sunt offline, nu dovada compatibilității cu un server real.
