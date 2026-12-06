# Hook-uri înlănțuite, stări de joc și scripturi

Acest capitol descrie trei sisteme portate din RED4ext: `HookingSystem`, `StateSystem` și `ScriptCompilationSystem`, plus raportul de scripturi generat la build. Codul este în `src/hook-chains.js`, `src/game-state-system.js`, `src/script-registry.js` și `tools/script-report.cjs`.

> **Stare în v0.2.0.** `src/hook-chains.js` **nu este inclus** în pachete: lanțurile de override ar înlocui regula testată din v0.1 „un singur override per metodă” (`src/named-hooks.js`). Modulul rămâne disponibil și testat separat; secțiunea „Hook-uri înlănțuite” de mai jos îl descrie. `sdk.hooking` din pachet folosește `named-hooks.js`, cu `Attach`/`Detach` v1 extinse în `core.js` (vezi „Integrarea în `core.js`”). `game-state-system.js` și `script-registry.js` sunt incluse și folosite.

## Hook-uri înlănțuite (`hooking`)

RED4ext folosește Detours pe adrese din memorie. CyberMP nu oferă hook-uri pe adrese, așa că ținta este numită: `{className, methodName, mode}`. API-urile gazdei folosite sunt `mp.game.observeBefore` / `mp.game.observeAfter` ([ghid observes](https://docs.cyber.mp/guides/client/observes/)) și `mp.game.override` ([ghid overrides](https://docs.cyber.mp/guides/client/overrides/)). Hook-urile sunt disponibile doar pe client.

Mai multe pluginuri pot agăța aceeași metodă. Pentru fiecare combinație (mod, clasă, metodă) se face **o singură** înregistrare la gazdă, iar aceasta apelează lanțul de pluginuri. Înregistrarea se face la `onInit`, ca în ghidul CyberMP.

### Ordinea în lanț

| Mod | Ordine | Ce primește callback-ul |
|---|---|---|
| `before` / `after` | în ordinea atașării | `(self, ...args)` |
| `override` | **ultimul atașat rulează primul** (ca la Detours) | `(self, ...args, next)` |

- La Detours, când atașezi un al doilea hook pe aceeași funcție, hook-ul nou rulează primul. Trampolina lui continuă în hook-ul anterior și, la final, în funcția originală. Aici, `next(...args)` apelează override-ul anterior. Ultimul `next` apelează `wrappedMethod` de la gazdă.
- Un override care **nu** apelează `next` blochează restul lanțului și metoda originală. Asta este echivalentul unui detour care nu apelează trampolina.
- Dacă un override aruncă o excepție, eroarea este raportată pluginului, iar lanțul continuă cu `next` și cu argumentele primite de acel override. Astfel jocul rămâne stabil. Dacă override-ul apelase deja `next` înainte să arunce, continuarea nu este rulată a doua oară; se returnează rezultatul ei.
- O excepție aruncată **sub** `next()` (de `wrappedMethod`, adică de joc sau de gazdă) nu este atribuită pluginului. Ea trece neschimbată prin toate override-urile și ajunge la apelant, la fel ca la Detours, unde o excepție din funcția originală trece prin trampolină. Dacă un override prinde această eroare și aruncă una proprie, eroarea proprie este raportată pluginului.
- Rezultatele asincrone (Promise) sunt respinse și raportate. CyberMP cere override-uri sincrone.
- Erorile unui observer sunt raportate pluginului respectiv și nu îi opresc pe ceilalți.
- Limite: 64 de hook-uri pe aceeași țintă și 1024 în total.

### API v1

```js
const original = {};
sdk.hooking.Attach(h, {className:'PlayerPuppet', methodName:'OnDeath', mode:'override'},
  (self, evt) => original.call(evt), original);   // true
sdk.hooking.Detach(h, {className:'PlayerPuppet', methodName:'OnDeath'}); // true dacă a eliminat ceva
```

- `Attach` returnează `true` sau `false`, ca în v1. Returnează `false` pentru: handle necunoscut, țintă `null`, mod invalid (numele din prototip, ca `constructor`, nu sunt moduri), detour care nu este funcție sau este asincron, ori eșec la gazdă.
- Funcția gazdei (`mp.game.override`, `observeBefore` sau `observeAfter`) este verificată **în momentul** apelului `Attach`, nu abia la `onInit`. Dacă lipsește, `Attach` returnează `false` (iar `ObserveBefore` / `ObserveAfter` / `Override` aruncă `CyberMP API unavailable: <mod>`), fără să lase vreo legătură sau instalare programată. Verificarea se repetă și la instalarea amânată, pentru gazdele care pierd funcția între timp.
- O țintă numerică (adresă) aruncă `Address-based Attach unavailable`. Această formă rămâne blocată. La fel, `Detach` cu o țintă numerică aruncă `Address-based Detach unavailable`.
- `original.call(...)` poate fi apelat **doar în timpul** apelului agățat. În afara lui, aruncă eroarea `original is only callable during the hooked call`. După `Detach`, `original.call` devine `null`, la fel cum upstream pune `*aOriginal = nullptr`.

### Detach după țintă

`Detach(handle, {className, methodName, mode?})` elimină **toate** hook-urile pluginului de pe acea țintă, ca `HookingSystem::Detach`. Dacă `mode` lipsește, se elimină toate modurile. Hook-urile altor pluginuri rămân neatinse. Funcția returnează `true` dacă a eliminat cel puțin un hook. Un token string, primit de la `ObserveBefore`, `ObserveAfter` sau `Override`, este acceptat în continuare.

Când nu mai rămâne niciun hook pe o țintă, callback-ul păstrat de gazdă devine inert: observer-ul nu face nimic, iar override-ul apelează direct `wrappedMethod`. La oprirea resursei, toate callback-urile devin inerte imediat. La descărcarea unui plugin, toate hook-urile lui sunt eliminate.

## Stări de joc (`gameStates`)

Semantica urmează `StateSystem::Run` din upstream, cu adaptările marcate mai jos. Fiecare callback primește un context înghețat, care înlocuiește `CGameApplication*` (adaptare parțială: contextul nu expune nimic din obiectul aplicației jocului, doar starea, etapa gazdei și numărul cadrului):

```js
{state, stateName, side, stage, frame}
```

`frame` crește la fiecare trecere de update.

| Rezultat callback | OnEnter / OnExit | OnUpdate |
|---|---|---|
| `true` (sau orice valoare diferită de `false`, inclusiv lipsa return-ului) | eliminat din listă | eliminat; nu mai este apelat |
| `false` | rămâne în listă, dar starea nu este reintrată, deci nu mai rulează | rămâne; este apelat din nou la tick-ul următor |
| excepție (**adaptare**) | raportată; callback-ul **rămâne**, trecerea merge mai departe și rezultatul ei nu se schimbă | la fel |

- **Excepții — adaptare, nu comportament upstream.** În upstream, `StateSystem::Run` scrie un avertisment, dar nu avansează iteratorul, așa că același callback este reapelat imediat, în aceeași trecere; un callback care aruncă mereu blochează bucla la nesfârșit. Portul păstrează callback-ul și trece la următorul. Eșecurile repetate ale aceluiași callback sunt raportate **o singură dată**, până când callback-ul se termină fără excepție; un eșec nou după aceea este raportat din nou. Astfel un `OnUpdate` din `Running` care aruncă nu umple jurnalul la fiecare cadru.
- **Descărcarea pluginului (adaptare).** Primul `Add` reușit al unui plugin înregistrează o curățare în `entry.cleanups`. La descărcare, toate callback-urile pluginului sunt scoase din toate listele, iar dacă starea curentă nu mai are niciun `OnUpdate`, tick-ul se oprește imediat. Un `Add` ulterior pentru același plugin returnează `false` și raportează `Plugin inactive`. În upstream, `StateItem`-urile unui plugin eșuat rămân vii printr-un `shared_ptr`; acest comportament nu este portat.
- **OnEnter** și **OnExit** rulează o singură trecere, iar rezultatul lor este ignorat. Am verificat sursa upstream: `States/*.cpp` returnează rezultatul motorului, nu pe cel al `StateSystem`. Callback-urile care returnează `false` nu sunt reîncercate.
- **OnUpdate** în `BaseInitialization`, `Initialization` și `Shutdown`: trecerile se repetă la fiecare tick până când trecerea întreagă returnează `true`. În `Running`, motorul ignoră rezultatul, dar apelează update-ul la fiecare cadru. De aceea lista rulează până se golește, iar un callback care aruncă excepții continuă să fie apelat (raportat o singură dată, vezi mai sus) până la descărcarea pluginului.
- **Adaptare:** CyberMP nu poate amâna etapa următoare. Un update încă nefinalizat nu întârzie trecerea la starea următoare: la schimbarea etapei, update-urile se opresc și rulează `OnExit`.
- Prima trecere `OnUpdate` a stărilor de inițializare rulează imediat după `OnEnter`. Pentru `Running`, update-urile rulează doar pe tick-uri.
- **Shutdown** are o singură trecere de `OnEnter`, `OnUpdate` și `OnExit`, deoarece după `resourceStop` nu mai există tick-uri. Un `OnUpdate` care returnează `false` aici este raportat. La final, toate listele se golesc, ca în `StateSystem::Shutdown`.
- Funcțiile `async` sau generator sunt refuzate la `Add`, cu un mesaj care conține „synchronous”. O valoare Promise returnată este raportată.
- `Add` returnează `false`, cu motivul raportat, pentru: plugin descărcat, tip invalid, stare lipsă, o stare deja încheiată sau lipsa unei surse de tick pentru `OnUpdate`.

### Corespondența cu etapele gazdei

| Stare | Client | Server |
|---|---|---|
| BaseInitialization | `mp.game.onTweak` | sincron la pornirea runtime-ului |
| Initialization | `mp.game.onInit` | sincron, imediat după |
| Running | `mp.game.onGameLoaded` | imediat după Initialization |
| Shutdown | `resourceStop` | `resourceStop` |
| Tick | `mp.setTick` / `mp.clearTick` ([referință](https://docs.cyber.mp/reference/client/api/global/mpclient/#settick)) | lanțuri `setTimeout(fn, 16)` ([rețeta hot reload](https://docs.cyber.mp/guides/recipes/hotreload/)) |

Etapele clientului sunt descrise în [ghidul lifecycle](https://docs.cyber.mp/guides/client/lifecycle/). Dacă pe server `setTimeout` lipsește, `Add` cu `OnUpdate` returnează `false` și raportează `server tick unavailable`.

## Scripturi (`scripts`)

### De ce nu se pot compila fișiere `.reds`

RED4ext colectează căile `.reds` și le trimite compilatorului redscript la pornirea jocului. CyberMP nu are compilator de scripturi. Resursele pot livra doar fișiere deja compilate (`.redscripts`), prin `file[]` din `resource.toml` ([adăugarea fișierelor în resursă](https://docs.cyber.mp/guides/resources/adding-resource-files/)). De aceea:

- `Scripts.Add(h, 'x.reds')` returnează `false` și raportează `Compile .reds offline first; CyberMP has no script compiler`.
- `Scripts.Add(h, 'assets/.../mod.redscripts')`, sau un folder care conține scripturi compilate, returnează `true` doar dacă fișierul este declarat în `assets.json`. Calea este atribuită pluginului. Aceeași cale poate fi atribuită mai multor pluginuri.
- După descărcarea pluginului (`removePlugin(id)`), `Add` prin orice referință păstrată la vechiul `sdk` returnează `false` și raportează `Plugin inactive`; scriptul nu mai este reatribuit. `core.js` trimite `requireActive` la `forPlugin(entry, requireActive)`, iar acesta este verificat la fiecare `Add`.
- `RegisterNeverRefType` și `RegisterMixedRefType` sunt globale, fără handle, ca în upstream. Ele sunt păstrate doar pentru diagnostic și pentru raport, nu sunt trimise unui compilator. Upstream nu verifică dacă un tip este declarat în ambele liste și returnează `true`. Portul face la fel, dar emite un avertisment, iar `GetRefType` returnează `'conflict'`.

### Cum precompilezi

1. Compilează sursele `.reds` offline cu compilatorul redscript, pe o instalare locală a jocului, și obține un fișier `.redscripts`.
2. Copiază rezultatul în `assets/` și adaugă calea în `assets.json`.
3. Opțional, creează `plugins/<id>/scripts.json`:

```json
{"compiled":["assets/ombra/ombra.redscripts"],"neverRef":["gameObject"],"mixedRef":[]}
```

4. Păstrează sursele în `plugins/<id>/scripts/**/*.reds`. Raportul le citește doar ca text.

### Raportul de scripturi

```sh
node tools/script-report.cjs            # raport text
node tools/script-report.cjs --json     # JSON pentru unelte
node tools/script-report.cjs --root <director>
```

Raportul semnalează următoarele probleme, fiecare cu referință `fișier:linie`:

| Severitate | Cod | Situație |
|---|---|---|
| CONFLICT | `REPLACE_REPLACE` | două pluginuri folosesc `@replaceMethod` pe aceeași metodă |
| WARN | `REPLACE_WRAP` | pe aceeași țintă există `@replaceMethod` și `@wrapMethod` din pluginuri diferite |
| CONFLICT | `DUPLICATE_MEMBER` | același `@addMethod` / `@addField` vine din mai multe pluginuri |
| CONFLICT | `DUPLICATE_TYPE` | aceeași clasă, structură sau enum este declarată în același modul de două pluginuri |
| ERROR | `COMPILED_UNDECLARED` / `COMPILED_MISSING` | blobul compilat lipsește din `assets.json` sau de pe disc |
| WARN | `SOURCES_NOT_COMPILED` | există surse `.reds` fără blob compilat; CyberMP **nu** le compilează |
| ERROR | `REF_KIND_CONFLICT` | un tip este declarat atât `neverRef` cât și `mixedRef` |
| WARN | `NATIVE_FUNC` | `native func` global cere o implementare nativă în joc |

Comentariile (inclusiv cele imbricate) și șirurile sunt ignorate la analiză. Limitele sunt 5000 de fișiere și 1 MiB pe fișier. Legăturile simbolice și joncțiunile nu sunt urmate, nici în interiorul folderului `scripts`, nici când `plugins/<id>` sau `plugins/<id>/scripts` este el însuși o legătură. Raportul listează pluginurile incompatibile, echivalentul popup-ului upstream din `ValidateScripts.cpp`. Codul de ieșire este 1 dacă există cel puțin un CONFLICT sau ERROR.

## Integrarea în `core.js` (v0.2.0)

- **`hooking`** (client): `Attach(handle, {className, methodName, mode}, detour, original?)` folosește registrul `named-hooks.js` și întoarce un token (valoare adevărată; upstream întoarce `bool`). `original` este un obiect-suport scriptibil: `original.call(...args)` continuă în metoda originală, doar pentru `override` și doar în timpul apelului; după `Detach` devine `null`. `Detach(handle, token)` eliberează un hook; `Detach(handle, {className, methodName, mode?})` eliberează toate hook-urile pluginului la acea țintă (`true` dacă a eliberat cel puțin unul, ca `HookingSystem::Detach`). O țintă numerică aruncă `Address-based Attach/Detach unavailable`. Pe același `(clasă, metodă)` există un singur override; `natives.RegisterNativeFunction` folosește același slot. Fiecare token este înregistrat (cel mult 1024 de hook-uri active per plugin; peste limită, `ObserveBefore`/`ObserveAfter`/`Override` aruncă `Hook limit reached` în loc să piardă tokenul). La descărcarea unui singur plugin în timpul sesiunii (`Main(Load)` eșuat sau runtime incompatibil la `onGameLoaded`), toate hook-urile lui sunt eliberate: observatorii devin inerți, instalarea în așteptare pentru `onInit` este anulată, slotul de override se eliberează pentru alt plugin, iar `original.call` devine `null`.
- **`gameStates.Add`**: pe client rămâne adaptorul v0.1 peste etapele CyberMP (`onTweak`/`onInit`/`onGameLoaded`, câte un tick per callback; vezi [tabelul stărilor](COMPATIBILITY.md#stările-jocului-pe-client)). Pe server, unde v0.1 arunca „client-only”, folosește `createGameStateSystem`: după încărcarea pluginurilor, `BaseInitialization` și `Initialization` sunt parcurse sincron (o trecere `OnEnter`/`OnUpdate`/`OnExit`), apoi `Running` primește tick-uri `setTimeout` până la `resourceStop`, când rulează `Shutdown` **înaintea** descărcării pluginurilor. Pe server `Add` întoarce `false` (cu motiv raportat) în loc să arunce.
- **`scripts`**: `Add` păstrează validarea v0.1 (aruncă pentru `.reds`, căi invalide sau nedeclarate; upstream întoarce `false`) și, la succes, atribuie scriptul pluginului în registrul global (`ListScripts()`, `diagnostics().scripts`). Rezultatul este verdictul registrului: când registrul global a atins limita de 1024 de intrări, `Add` întoarce `false` (motivul este raportat), nu `true`. `RegisterNeverRefType`/`RegisterMixedRefType` păstrează lista per plugin (`GetRegisteredType`, conflict în același plugin = excepție) și alimentează lista globală, ca upstream (`GetGlobalRefType` întoarce `"conflict"` pentru un nume declarat în ambele feluri de pluginuri diferite).

## Acoperire

| Element upstream | Clasificare |
|---|---|
| `v1::Hooking::Attach` / `Detach` cu țintă numită | controlat de gazdă (`mp.game.observeBefore/observeAfter/override`); întoarce token în loc de `bool` |
| `Attach` / `Detach` cu adresă | blocat (aruncă `Address-based ... unavailable`) |
| Lanțuri Detours multi-plugin (`src/hook-chains.js`) | modul disponibil, neinclus în pachet în v0.2.0 |
| `v1::GameStates::Add`, `StateSystem` | controlat de gazdă (client: etape și `mp.setTick`; server: `setTimeout`) |
| `GameApplication` (`CGameApplication*`) | înlocuit de `GameStateContext` pe server (adaptat, parțial) |
| `v1::Scripts::Add` | adaptat (doar scripturi precompilate declarate în `assets.json`; aruncă în loc de `false`) |
| `RegisterNeverRefType` / `RegisterMixedRefType` | adaptat (doar diagnostic, fără compilator) |
| Validarea scripturilor (`ValidateScripts.cpp`) | adaptat (raport la build: `tools/script-report.cjs`, `npm run script-report`) |
