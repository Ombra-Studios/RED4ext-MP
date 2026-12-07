# Încărcătorul de pluginuri (`src/plugin-loader.js`)

Adaptare la nivel de sursă a `PluginSystem` din RED4ext (`src/dll/Systems/PluginSystem.cpp`, `PluginBase.cpp`,
`v1/Plugin.cpp`). Pluginurile sunt obiecte JavaScript `{Supports, Query, Main}`; mânerul unui plugin (`PluginHandle`)
este id-ul său text, nu un `HMODULE`. Nu există DLL-uri, ABI binar sau acces la memoria procesului.

Pornirea `App` (`App.cpp`, sortarea `Systems/ESystemType.hpp`) și poarta `Image::IsCyberpunk()` **nu sunt portate** ca
module: `server-entry.js` pornește în ordine fixă configurația, logurile și jurnalul de defecte, apoi runtime-ul cu
pluginurile; `client-entry.js` pornește direct runtime-ul. Manifestul resursei (`server_script`, `client_script`)
decide deja ce pachet rulează pe fiecare parte, deci o verificare suplimentară a gazdei nu ar avea ce proteja.

## Ciclul de viață

```
modul JS
  │  config.plugins.enabled === false ──► respins „plugins disabled by config” (nu se încarcă nimic)
  │  id static (`module.id`) în plugins.ignored ──► „ignored by config” (Supports/Query nu rulează)
  ▼
Supports() ── lipsește (dar există Query) ──► API 1 presupus, cu avertisment (compatibilitate MP)
  │          ── aruncă / nu e întreg / în afara [0, 1] ──► incompatibil (faza Supports)
  ▼
Query(draft) ── aruncă / Promise / câmp necunoscut ──► incompatibil (faza Query)
  │  (draft completat sau obiect returnat)
  ▼
validare PluginInfo ── id în plugins.ignored ──► „ignored by config”
  │                 ── câmp invalid ──► incompatibil (faza Query)
  ▼
runtime ≠ INDEPENDENT ── runtimeCheck → false ──► incompatibil (faza Runtime)
  │                   ── necunoscut, client ──► acceptat, runtimePending = true
  │                   ── necunoscut, server ──► incompatibil (faza Runtime)
  ▼
SDK < 0.5.0 ──► incompatibil (faza Sdk)
  ▼
side / minRuntimeVersion / id duplicat ──► incompatibil
  ▼
requiresCapabilities ── capabilitate false, decisă acum ──► incompatibil (faza Capabilities)
  │                  ── capabilitate legată de gazdă la o etapă viitoare ──► acceptat, capabilitiesPending
  ▼
order(): sortare topologică (dependențele din apeluri register() anterioare sunt rezolvate și ele);
  │      dependență lipsă, ciclu sau versiune în afara intervalului
  │      ──► pluginul (și tranzitiv dependenții lui) omis, faza Dependencies
  ▼
loadAll(): pentru fiecare plugin cu toate dependențele active
  makeSdk(entry) → stare „loading” → Main(id, Load, sdk)
     ├─ true / undefined ──► „active”
     └─ false / excepție / Promise ──► Main(id, Unload, sdk), curățări în ordine inversă,
                                       stare „failed”, incompatibil (faza Load); dependenții sunt omiși
  ▼
(client) la onTweak și la onInit, înaintea callback-urilor etapei: deferCapabilityCheck(etape)
     capabilitate încă false ──► Main(Unload) mai întâi pentru dependenții activi, apoi pentru plugin (faza Capabilities)
  ▼
(client) după onGameLoaded: deferRuntimeCheck(evaluate)
     incompatibil ──► Main(Unload) mai întâi pentru dependenții activi, apoi pentru plugin
  ▼
unloadAll(): Main(Unload) în ordinea inversă activării (pluginul rămâne în lista activă, stare „unloading”),
             apoi scoaterea din listă, curățări inverse, stare „unloaded” (idempotent)
```

## Motive de respingere

| Motiv (text exact, în engleză) | Faza | Tip |
|---|---|---|
| `plugins disabled by config` | Config | disabled |
| `not a plugin` | Module | not-a-plugin |
| `not a plugin: exports unreadable: …`, `not a plugin: invalid static id` | Module | not-a-plugin |
| `not a plugin: Supports is not a function` | Supports | not-a-plugin |
| `not a plugin: could not retrieve 'Query' function` | Query | not-a-plugin |
| `not a plugin: Main is not a function` | Main | not-a-plugin |
| `an exception occurred while calling 'Supports': …` | Supports | incompatible |
| `unsupported API version N` | Supports | incompatible |
| `an exception occurred while calling 'Query': …` (inclusiv `Unknown PluginInfo field: X`, `Query must be synchronous`) | Query | incompatible |
| `static id does not match Query id`, `missing id`, `invalid id`, `invalid name`, `invalid author`, `missing version`, `invalid version: …`, `invalid runtime: …`, `invalid sdk version: …`, `invalid dependencies`, `invalid dependency`, `invalid dependency version: X`, `invalid dependency range: X`, `plugin depends on itself`, `duplicate dependency`, `invalid requiresCapabilities`, `invalid side`, `invalid minRuntimeVersion` | Query | incompatible |
| `ignored by config` | Config | ignored |
| `<nume> (version: V) is incompatible with the current patch. The requested runtime of the plugin is a.b.c.d` | Runtime | incompatible |
| `<nume> (version: V) requests runtime a.b.c.d but the server has no game runtime to check; use runtime 'independent'` | Runtime | incompatible |
| `<nume> (version: V) uses RED4ext.SDK vX which is not supported. Recompile the plugin with RED4ext.SDK >= 0.5.0` | Sdk | incompatible |
| `plugin side mismatch: X` | Side | incompatible |
| `required capability unavailable: X` | Capabilities | incompatible |
| `MP runtime version unknown; minRuntimeVersion cannot be checked`, `incompatible MP runtime: requires >= X` | Runtime | incompatible |
| `duplicate plugin` (se păstrează primul, ca upstream) | Query | incompatible |
| `missing dependency: X`, `dependency not active: X` (dependență dintr-un lot anterior), `circular dependency: a -> b -> a`, `incompatible dependency version: X (V)`, `dependency skipped: X` | Dependencies | incompatible |
| `dependency not active: X`, `Main(Load) failed: …` | Load | incompatible |
| `dependency unloaded: X (incompatible runtime)` | Runtime | incompatible |

`getRejected()` întoarce modulele care nu sunt pluginuri, cele dezactivate și cele ignorate. `getIncompatiblePlugins()`
întoarce `{id, name, reason, phase}` (maxim 256). Upstream pune în `m_incompatiblePlugins` doar nepotrivirile de runtime;
aici lista este mai largă, iar câmpul `phase` permite filtrarea la comportamentul upstream (`phase === "Runtime"`).

## Fidelitate față de upstream

- Ordinea verificărilor: `Supports` → `Query` → runtime → SDK, exact ca în `PluginSystem::Load`.
- `Supports`, când există, trebuie să fie în `[RED4EXT_API_VERSION_1_COMPAT_0, RED4EXT_API_VERSION_1]` = `[0, 1]`.
- Verificarea SDK este doar `sdk < 0.5.0` (`RED4EXT_V1_SDK_VERSION_1_0_0_COMPAT_0_5_0`), cu `CompareSemVer` din upstream
  (tipul de prerelease comparat numeric, deci `0.5.0-alpha.1` ≥ `0.5.0`). Upstream nu respinge un SDK mai nou decât cel
  curent, deci nici această implementare nu o face.
- `Main` lipsă: apelul este sărit (`PluginBase::Main`), pluginul rămâne activ.
- Pluginul este inserat în lista activă înainte de `Main(Load)`, deci `getPlugin(handle)` funcționează în timpul `Main`.
- La descărcare, `Main(Unload)` este apelat cât timp pluginul este încă în lista activă (stare `unloading`), ca în
  `PluginSystem::Unload`; `getPlugin` și `requireHandle` îl găsesc în timpul `Main(Unload)`. Abia apoi este scos din
  listă. Un `unloadAll()` reintrat din `Main(Unload)` este ignorat pentru pluginul deja în curs de descărcare.
- `getPlugin` cu mâner necunoscut întoarce `null` și scrie un singur avertisment „Could not find a plugin with handle X”.
- După `Main(Load)` al tuturor pluginurilor, `core.js` rulează apelurile RTTI de înregistrare, apoi pe cele
  post-înregistrare (`sdk.rttiSystem`, vezi [RTTI-REGISTRY](RTTI-REGISTRY.md)), ca motorul upstream care le rulează
  la inițializarea RTTI, după încărcarea pluginurilor.

## Adaptări (documentate, nu paritate falsă)

- `PluginInfo` este un obiect JS, nu un pointer la structură C. `Query` primește un *draft* sigilat (semantica de completare
  a `PluginInfo*`); scrierea unui câmp necunoscut aruncă `TypeError`, indiferent de modul strict. `Query` poate și să
  întoarcă un obiect, caz în care se folosește acel obiect.
- Câmpurile rezultatului `Query` sunt citite o singură dată într-un obiect simplu (inclusiv elementele din
  `dependencies`), apoi validate și stocate din această copie; un getter nu poate întoarce o valoare la validare și alta
  la stocare.
- Câmpuri MP suplimentare: `id` (obligatoriu), `dependencies`, `side`, `requiresCapabilities`, `minRuntimeVersion`.
- Compatibilitate MP: `Supports` lipsă (contractul publicat `sdk/red4ext-mp.d.ts` declară `Supports?()`) → modulul
  cu `Query` este tratat ca API 1 (`RED4EXT_API_VERSION_1`), cu avertismentul `does not export Supports; assuming
  RED4EXT_API_VERSION_1`. Upstream tratează un DLL fără `Supports` ca dependență, nu ca plugin; un modul fără
  `Supports` și fără `Query` rămâne „not a plugin”. `name` lipsă → id-ul (upstream respinge); `author` lipsă → acceptat cu avertisment (upstream
  respinge); `sdk` lipsă → SDK-ul curent cu avertismentul `PluginInfo.sdk missing; assuming current`; `runtime` lipsă →
  `INDEPENDENT` cu avertisment. Toate pluginurile existente (fără aceste câmpuri) continuă să se încarce.
- `version` și `sdk` sunt păstrate ca șiruri SemVer canonice (`"1.2.3-rc.1"`), pentru compatibilitate cu diagnosticul
  existent; `runtime` este un obiect `FileVer` înghețat.
- `plugins.ignored` se potrivește după id, nu după numele fișierului DLL; la descoperirea din build se potrivește după
  numele directorului (echivalentul „stem”-ului). **Atenție:** upstream verifică stem-ul înainte de `LoadLibrary`, deci
  codul unui plugin ignorat nu rulează. Aici id-ul este cunoscut abia după `Query`, așa că `Supports` și `Query` ale
  unui plugin ignorat **rulează totuși**; un plugin ignorat al cărui `Query` aruncă apare ca „incompatible”, nu
  „ignored”. Două remedii: ignorarea la build (`discover-plugins`, după fișier) sau un export static `id` pe modul
  (`{id:"x", Supports, Query, Main}`), verificat înainte de `Supports`; dacă `Query` întoarce alt id, modulul este respins
  (`static id does not match Query id`).
- O eroare la pornire: upstream afișează o casetă de mesaj și închide jocul; aici `createRuntime`/`start()` aruncă,
  runtime-ul se oprește (pluginurile deja încărcate primesc `Main(Unload)`), iar intrarea serverului închide bridge-ul
  și logurile înainte să arunce mai departe.
- **Momentul verificării runtime-ului:** pe CyberMP versiunea jocului este cunoscută abia după încărcarea lumii
  (`onGameLoaded`). Pluginurile cu `runtime` diferit de `INDEPENDENT` pentru care verificarea întoarce „necunoscut”
  sunt încărcate pe client cu `runtimePending: true`, iar `deferRuntimeCheck(evaluate)` le descarcă târziu dacă se
  dovedesc incompatibile (dependenții activi sunt descărcați primii). Pe server nu există versiune de joc: un plugin cu
  runtime specific este respins (faza Runtime) dacă `runtimeCheck` nu confirmă explicit compatibilitatea; folosiți
  `"independent"` pentru pluginurile de server.
- **Momentul verificării capabilităților:** CyberMP leagă `mp.game.TweakDB` la `onTweak`, iar clasele și funcțiile globale
  ale jocului la `onInit`, după ce pluginurile au fost încărcate. O capabilitate cerută care depinde de ele nu poate fi
  decisă la pornirea resursei. Opțiunea `capabilityStage(nume)` spune încărcătorului la ce etapă devine decisă o
  capabilitate (sau `null`, dacă este decisă deja); `core.js` o dă pentru `tweakDB` (`onTweak`) și pentru
  `scriptGameInstance`, `physicsTrace`, `engineFacade`, `engineTerminate`, `gameSystemFacade`, `pauseEvents`, `savingLock`
  (`onInit`). Pluginul este încărcat cu `capabilitiesPending`, iar `deferCapabilityCheck(etape)` îl descarcă târziu dacă
  la etapa respectivă capabilitatea este tot `false` (dependenții activi sunt descărcați primii). Un plugin înregistrat
  înaintea etapei, dar încărcat abia după ea, este decis de `loadAll()`: dacă îi lipsește capabilitatea, este omis înainte
  de `Main` (faza Capabilities). Fără `capabilityStage`, pe server și pentru capabilitățile care nu depind de o etapă,
  cerința se verifică la înregistrare, ca până acum.
- **Loturi:** `order()` rezolvă dependențele și față de pluginurile înregistrate prin apeluri `register()` anterioare
  (stare `registered`, `loading` sau `active`); `loadAll()` cere în continuare ca dependența să fie activă, deci
  loturile anterioare trebuie încărcate primele.

## Schimbări față de v0.1.x

`createRuntime` din v0.1 arunca o excepție la primul plugin invalid și, dacă un `Main(Load)` eșua, oprea tot runtime-ul. În v0.2.0 `createRuntime` folosește acest încărcător și are opțiunea `isolatePlugins`:

- **`isolatePlugins: true`** (folosit de `server-entry.js` și `client-entry.js`, deci de resursa livrată): **izolare per plugin** ca upstream. Doar pluginul defect (și dependenții lui) este omis sau descărcat; celelalte continuă. Ciclurile, dependențele lipsă, duplicatele și nepotrivirile de capabilități apar în `diagnostics().incompatible` / `diagnostics().rejected`.
- **`isolatePlugins: false`** (implicit pentru apelurile directe ale `createRuntime`, păstrat pentru compatibilitate): orice respingere aruncă din `createRuntime`, iar un `Main(Load)` eșuat descarcă tot și aruncă (`Plugin load failed`), ca în v0.1. Mesajele loaderului nu sunt afișate în acest mod.

În ambele moduri: `Main` lipsă nu mai face modulul invalid; `Supports` lipsă este acceptat (API 1 presupus, cu avertisment); pluginurile API 0 (`Supports() === 0`, `RED4EXT_API_VERSION_1_COMPAT_0`) sunt acceptate. **Schimbare incompatibilă pe server:** un plugin cu `runtime` specific (diferit de `independent`/lipsă) este respins pe server.

## Stadiul integrării (v0.2.0)

Încărcătorul este integrat: `tools/build.cjs` îl include în ambele pachete, `createRuntime` îl folosește pentru înregistrare, ordonare, încărcare și descărcare, iar build-ul folosește `tools/discover-plugins.cjs` (intrările din `plugins.json` au prioritate, apoi scanarea `plugins/` la adâncime 1). Pe client, pluginurile cu `runtime` specific rămân „în așteptare” până la `onGameLoaded`, când `core.js` încearcă să rezolve versiunea jocului (`natives.gameVersion.resolve()`) și apelează `deferRuntimeCheck`. Resursa livrată nu are sondă de versiune: singura cale cunoscută începe cu getter-ul Codeware `ScriptGameInstance.GetSystemRequestsHandler`, nedocumentat de CyberMP și refuzat, iar un integrator poate da sonde proprii prin `createRuntime({gameVersionProbes})`. Fără sondă, versiunea nu poate fi citită, deci pluginurile rămân încărcate și în așteptare (nu se presupune nimic), iar `sdk.runtimeVersion` și `sdk.runtimeFileVer` rămân `null`. `sdk.runtime` păstrează contractul v0.1 (`"CyberMP"`, ca `sdk.host`). Echivalentul `Sdk::runtime` din upstream (`const SemVer*`) este `sdk.runtimeVersion`: versiunea de produs a jocului după rezolvare (2.50 → 2.5.0), altfel `null` (și pentru hotfixuri, a căror versiune de produs nu este documentată). `FileVer`-ul jocului, cu care se compară `PluginInfo.runtime`, este în extensia MP `sdk.runtimeFileVer`.

## Tabela `Sdk` v1

`makeSdkTable({runtime, logger, hooking, gameStates, scripts, extras})` construiește un obiect înghețat cu exact membrii
v1 (`runtime`, `logger`, `hooking`, `gameStates`, `scripts`), urmați de extensiile MP. Dacă `runtime` este o funcție,
devine accesor, deci poate deveni non-null după ce versiunea jocului este rezolvată. O extensie care ar suprascrie un
membru v1 este refuzată. `core.js` îi transmite ca `runtime` șirul `"CyberMP"` (contractul v0.1, neschimbat), iar
SemVer-ul versiunii de produs (`natives.gameVersion.sdkRuntimeSemVer()`), echivalentul lui `Sdk::runtime` din upstream,
este expus ca extensia MP accesor `runtimeVersion`.

## Descoperirea la build (`tools/discover-plugins.cjs`)

`discoverPlugins({fs, path, root, manifest, ignored})` întoarce `{server, client, skipped}` și nu execută, nu cere
(`require`) și nu evaluează niciun fișier descoperit. Reguli adaptate după `PluginSystem::Startup` (regulile 2 și 3 conțin
abateri deliberate, mai stricte decât upstream):

1. Se scanează `<root>/plugins` cu adâncime maximă 1: `plugins/<id>/server.js` și `plugins/<id>/client.js`. La adâncime 0
   sunt acceptate și fișierele `plugins/<id>.server.js` / `plugins/<id>.client.js`. Subdirectoarele de la adâncimea 2
   nu sunt parcurse (`depth limit exceeded`).
2. **Abatere deliberată:** toate legăturile simbolice sunt sărite (`symlink skipped`); upstream urmează legăturile
   funcționale către directoare (`follow_directory_symlink`) și sare doar legăturile rupte. Intrările ilizibile sunt
   sărite (`unreadable entry`).
3. Numele directoarelor trebuie să respecte `/^[a-z][a-z0-9_-]{0,63}$/` (`invalid plugin directory name`); alte fișiere
   `.js` de la rădăcina `plugins/` sunt sărite (`unrecognized plugin file name`). **Abatere deliberată:** într-un director de
   plugin doar `server.js` și `client.js` sunt fișiere de intrare; celelalte fișiere `.js` apar în `skipped` cu motivul
   `not a plugin entry file`. Upstream acceptă orice `.dll` la adâncimea 0–1.
4. Numele (stem-urile) din `ignored` și din cheia de nivel superior `ignored` din `plugins.json` sunt sărite (`ignored`).
5. Intrările din `plugins.json` au prioritate (inclusiv configurația lor); cele cu `enabled:false` sunt sărite
   (`disabled in plugins.json`) și nu mai sunt readăugate de scanare.
6. Aceleași verificări de siguranță a căii ca în `tools/build.cjs`: fără segmente `..`/`.`, `realpath` sub `plugins/`,
   fișier obișnuit. O intrare din manifest nesigură oprește build-ul cu eroare.

Interfața CLI: `node tools/discover-plugins.cjs [root]` afișează rezultatul ca JSON. Activarea pluginurilor la rulare
(`plugins.enabled`) și lista `plugins.ignored` vin din configurația încărcătorului, fără rebuild. Nu se încarcă cod de pe
disc sau din rețea la rulare.
