# Configurația loaderului, jurnalizare, consola de dezvoltare și jurnalul de defecte

Surse: `src/loader-config.js`, `src/plugin-logs.js`, `src/fault-journal.js`. Port al fișierelor upstream
`RED4ext/src/dll/Config.cpp`, `Paths.cpp`, `Utils.cpp` (`CreateLogger`), `Systems/LoggerSystem.cpp`,
`DevConsole.cpp`, `App.cpp` (liniile cu configurația efectivă) și, adaptat, `Hooks/AssertionFailed.cpp` și
`Hooks/gsmState_SessionActive.cpp`.

## Fișierul de configurare

| | Upstream (RED4ext) | RED4ext-MP |
|---|---|---|
| Locație | `<joc>/red4ext/config.ini` (format TOML) | doar server: `data/red4ext_mp/config.toml`; clientul nu citește niciun fișier de configurare (valori implicite) |
| Lipsește | se scrie fișierul implicit | server: se scrie fișierul implicit (cu `flag:"wx"`); client: nu se aplică |
| Parser | toml11 complet | subset TOML propriu, fără dependențe |
| Fișier invalid / versiune nesuportată | casetă de mesaj și închiderea jocului | avertisment și valori implicite (o resursă nu poate opri gazda) |

Subsetul TOML acceptă: comentarii `#`, tabele `[a]` și `[a.b]`, chei simple, între ghilimele și cu puncte,
șiruri de bază (cu escape-urile `\b \t \n \f \r \" \\ \uXXXX \UXXXXXXXX`) și literale, întregi zecimali
(semn, `_` între cifre), booleene, liste de scalari pe una sau mai multe linii. Nu acceptă: tabele inline,
liste de tabele, liste imbricate, șiruri pe mai multe linii, numere reale, date, întregi hex/octal/binar.
Limite: 64 KiB de intrare, 512 chei. Erorile au forma `config.toml:<linie>: <mesaj>`.

Regula TOML 1.0 „un tabel se definește o singură dată” este aplicată: un antet `[a.b]` nu poate redeschide
un tabel creat deja prin chei cu puncte (`[a]` + `b.c = 1` + `[a.b]` este respins, la fel `a.b = 1` + `[a]`),
iar cheile cu puncte nu pot extinde un tabel creat de un antet, explicit sau implicit (`[a.b]` + `[a]` +
`b.y = 2` este respins). Sunt permise, ca în specificație, un subtabel cu antet sub un tabel cu chei cu puncte
(`[fruit]` + `apple.color = …` + `[fruit.apple.texture]`) și un supratabel definit după subtabelul lui.
Un document acceptat de subset este citit la fel ca de un parser TOML 1.0 complet; documentele care folosesc
funcții din afara subsetului sunt respinse, nu interpretate altfel.

### Referința cheilor (versiunea 0)

| Cheie | Tip | Implicit | Upstream | CyberMP |
|---|---|---|---|---|
| `version` | întreg | `0` | lipsă sau ≠ 0 → oprire | lipsă sau ≠ 0 → avertisment, tot fișierul ignorat |
| `logging.level` | șir | `"info"` | `spdlog::level::from_str`; nume greșit → rămâne implicit (verificarea „off”) | aceleași nume (`trace`, `debug`, `info`, `warn`/`warning`, `err`/`error`, `critical`, `off`); nume greșit → avertisment și implicit; șir gol → implicit fără avertisment |
| `logging.flush_on` | șir | `"info"` | `off` nu este permis | identic, cu avertisment |
| `logging.max_files` | întreg | `5` | `< 1` → 5 | `< 1` sau `> 10000` → avertisment și 5 |
| `logging.max_file_size` | întreg (MB) | `10` | `< 1` → 10 | `< 1` sau `> 4096` → avertisment și 10 |
| `plugins.enabled` | boolean | `true` | dezactivează toate pluginurile | identic (aplicat de `src/plugin-loader.js`) |
| `plugins.ignored` | listă de șiruri | `[]` | nume de fișiere DLL | ID-uri de plugin (`^[a-z][a-z0-9_-]{0,63}$`); intrările invalide sunt ignorate cu avertisment, duplicatele eliminate |
| `dev.console` | boolean | `false` | consolă Windows separată (sink stdout pe același logger, respectă nivelul) | comanda `red4ext`; consola CyberMP primește deja mesajele, cu același filtru de nivel ca fișierele |
| `dev.wait_for_debugger` | boolean | `false` | așteaptă un depanator | **nesuportat**: avertisment „dev.wait_for_debugger nu este suportat pe CyberMP: nu există API documentat pentru depanator”, execuția continuă |

Tipurile greșite (de exemplu `console = 1`) se comportă ca `toml::find_or`: se păstrează valoarea implicită,
dar RED4ext-MP emite un avertisment. Cheile și tabelele necunoscute sunt ignorate cu avertisment. O eroare de
sintaxă face ca întregul fișier să fie ignorat (nu există valori parțiale dintr-un fișier nevalid).

`describe(cfg)` produce aceleași linii ca `App.cpp` („Using the following configuration:”, `version`,
`dev.console`, `logging.*`, `plugins.enabled`, `plugins.ignored`). Exemplu complet:
`examples/red4ext_mp.config.toml`.

## Căi

| Cale | Server | Client |
|---|---|---|
| rădăcină | `path.resolve("data/red4ext_mp")` | numele resursei (doar etichetă) |
| loguri | `<rădăcină>/logs` | — (consolă) |
| rapoarte de eroare | `<rădăcină>/crash` | — |
| configurare | `<rădăcină>/config.toml` | — (nu se citește; valori implicite) |

Nu se folosesc căi de instalare a jocului; pe CyberMP nu există un echivalent documentat. Ramura client a
`createLoaderPaths` întoarce doar nume virtuale; `client-entry.js` nu citește și nu scrie niciun fișier.

## Fișiere de log și rotire

- Doar pe server, prin `fs`/`path` injectate din `server-entry.js` (modelul `createChannelFileStore`). Clientul
  nu are sistem de fișiere documentat: scrie doar în consolă, cu același filtru de nivel.
- Fișier per plugin, creat leneș la primul mesaj: `logs/<id>-<AAAA-LL-ZZ-HH-MM-SS>.log` (ora locală, ca
  `Utils::FormatCurrentTimestamp`). Loaderul scrie în `logs/red4ext_mp.loader-<marcaj>.log`, cu numele de
  logger `RED4ext-MP` (upstream: `RED4ext`). Rădăcina conține `.`, pe care niciun ID de plugin nu îl poate
  conține, deci un plugin cu ID-ul `red4ext_mp` are propriul fișier `red4ext_mp-<marcaj>.log` și nu rotește
  și nu amestecă logul loaderului (nici pe sisteme de fișiere care nu țin cont de majuscule).
- Format linie, după modelul spdlog `[%Y-%m-%d %H:%M:%S.%e] [%-8l] [%n] %v`:
  `[2026-12-06 10:20:30.045] [info    ] [probe] mesaj`. Câmpul de fir de execuție `[%6t]` lipsește (JS nu are fire).
  Numele nivelurilor în fișier sunt cele spdlog (`warning`, `error`).
- Golire: liniile stau în buffer și se scriu cu `fs.appendFileSync` când nivelul ≥ `flush_on`, când bufferul
  depășește 64 KiB, la `flushAll()` și la `close()`.
- Rotire după dimensiune ca `rotating_file_sink(max_file_size MB, max_files, rotate_on_open=true)`:
  `nume.log` → `nume.1.log` → … → `nume.<max_files>.log` (cel mai vechi este înlocuit). Un fișier existent
  nevid cu același nume este rotit la deschidere.
- `rotateAll(ids)` (echivalentul `LoggerSystem::RotateLogs`): pentru loader și fiecare ID, fișierele care
  respectă exact modelul `<id>-<marcaj>[.N].log` din `logs/` sunt sortate descrescător după nume (marcajul se
  sortează cronologic, ca upstream) și se șterg cele de după primele `max_files`. Diferență față de upstream:
  fișierele pluginurilor eliminate și orice alt fișier NU sunt șterse; legăturile simbolice și directoarele
  (verificate cu `lstat`) nu sunt atinse niciodată.
- Directorul se creează cu `mkdir` recursiv, mod `0o700`; fișierele cu mod `0o600`.
- Erori de fișier: raportate o singură dată în consolă, apoi ieșirea în fișier a acelui plugin se dezactivează
  (echivalentul handlerului de erori spdlog); consola continuă.
- Text: `\r` eliminat, maximum 8 KiB per mesaj. În fișier, fiecare mesaj ocupă o singură linie: `\n` este
  scris ca `\\n`, iar separatorii U+000B, U+000C, U+0085, U+2028 și U+2029 ca `\\uXXXX`. Un mesaj care conține
  text de la jucători (chat, nume) nu poate falsifica linii ale altui plugin sau ale loaderului (de exemplu
  `[critical] [RED4ext-MP] ...`). Consola primește textul neschimbat.

### Ieșirea în consolă

Prefixul rămâne cel din `core.js`: `[RED4ext-MP/<parte>/<id>] `. `trace`/`debug` → `console.debug`
(`trace` cu eticheta `[trace] `), `info` → `console.info`, `warn` → `console.warn`, `error`/`critical` →
`console.error` (`critical` cu eticheta `[critical] `). Nivelul `trace` are acum propriul nivel (nu mai este
tratat ca `debug`). Consola și fișierul folosesc același filtru de nivel, ca sink-urile upstream de pe același
logger spdlog. Diferență față de upstream: upstream scrie în consolă doar cu `dev.console = true`; pe CyberMP
consola există mereu, iar mesajele care trec filtrul ajung acolo indiferent de `dev.console`.

## Consola de dezvoltare (`dev.console = true`)

- Nu schimbă filtrarea: nicio oglindire suplimentară, consola respectă nivelul configurat (ca upstream).
- Se înregistrează comanda `red4ext` prin `mp.commands.add` (server: `cb(player, args)`,
  https://docs.cyber.mp/reference/server/api/global/mpcommands/; client: `cb(id, args)`, consola F8,
  https://docs.cyber.mp/reference/client/api/global/mpcommands/). Funcția returnată apelează `commands.remove`.
- **Server: comanda este doar pentru citire.** Callback-ul serverului este apelat de jucători conectați, nu de
  operator (upstream are o consolă Windows locală, fără apelanți la distanță). De aceea `red4ext loglevel <nivel>`
  este refuzat pe server cu mesajul „Schimbarea nivelului de log nu este permisă prin comandă pe server;
  modificați logging.level în config.toml”, iar fiecare apel este scris în logul loaderului la nivel `warn`:
  „Comanda 'red4ext' invocată de jucătorul <id>: <argumente>”. Nivelul se schimbă pe server doar din
  `config.toml`.
- **Server: limită de 5 apeluri pe secundă pentru fiecare jucător** (aceeași fereastră ca bridge-ul RPC).
  Apelurile în plus sunt ignorate: nu rulează, nu scriu în consolă și nu forțează câte o scriere sincronă în
  fișier. Ele sunt numărate și raportate într-o singură linie `warn` când fereastra jucătorului expiră (sau la
  oprire): „Comanda 'red4ext': N invocări ignorate de la jucătorul <id> (limită 5/s)”. Sunt urmăriți cel mult
  1024 de jucători simultan.
- Client: consola F8 este locală, deci `loglevel <nivel>` schimbă nivelul în timpul rulării. **În v0.2.0 resursa
  livrată nu înregistrează comanda pe client**: `client-entry.js` nu citește configurația (deci nici `dev.console`)
  și nu creează sink-uri; ramura client a `createDevConsole` există doar pentru teste și nu este numărată ca
  funcționalitate livrată.

| Subcomandă | Efect |
|---|---|
| `red4ext status` | versiune, stare, număr de pluginuri și erori, nivel de log, erori de fișier |
| `red4ext plugins` | `id versiune [stare]` pentru fiecare plugin |
| `red4ext incompatible` | pluginuri incompatibile sau eșuate (`diagnostics().incompatible` sau `errors`) |
| `red4ext loglevel` | afișează nivelul de log curent (server și client) |
| `red4ext loglevel <nivel>` | doar client: schimbă nivelul în timpul rulării; pe server este refuzat |
| `red4ext config` | configurația efectivă (liniile `describe`) |

Pe server, răspunsul merge doar în consola serverului; nu se trimite nimic jucătorului (nu se folosește niciun
API de chat).

## Jurnalul de defecte

Înlocuiește adaptat cârligele upstream `AssertionFailed` și `gsmState_SessionActive`, care cer cârlige pe
adrese (indisponibile pe CyberMP). **Aserțiunile motorului și codurile de eroare ale sesiunii nu pot fi
capturate.**

- `record(plugin, fază, eroare)`: mesaj (max 1 KiB) și primul cadru `fișier:linie:coloană` din `error.stack`
  (doar șirul; nu se citește cod sursă). Ultimele `limit` (implicit 100) intrări; fiecare intrare este scrisă în
  log la nivel `error`. ID-ul pluginului este adus pe o singură linie (fără `\r`/`\n`) și limitat la 64 de caractere.
- `writeCrashReport(motiv)`: doar pe server cu `fs`; scrie `crash/crash-<marcaj>.log` (sufix `-1` … `-99` dacă
  există), atomic (fișier temporar `wx` + `fsync` + `rename`), maximum 256 KiB (se elimină întâi evenimentele
  vechi, apoi defectele vechi). Un raport existent nu este niciodată suprascris: dacă toate cele 100 de nume
  ale secundei sunt ocupate, scrierea eșuează cu „nu există un nume liber pentru raport în această secundă”.
  După scriere, `crash/` păstrează doar cele mai noi `maxReports` rapoarte (implicit 5; `server-entry.js` transmite
  `logging.max_files`), ordonate după marcaj și sufix; doar fișierele obișnuite (verificate cu `lstat`) cu
  numele exact `crash-<marcaj>[-N].log` sunt șterse. Returnează numele fișierului sau `null` (client, fără
  `fs`, eroare de scriere).
- `sessionEvent(nume, detaliu)`: maximum 200 de tranziții, scrise la nivel `info`. În v0.2.0, `core.js` le
  alimentează doar cu etapele CyberMP dispecerizate (`onTweak`, `onInit`, `onGameLoaded`, pe client;
  https://docs.cyber.mp/guides/client/lifecycle/) și cu `resourceStop`. Evenimentele
  `anyResourceStart`/`anyResourceStop` (https://docs.cyber.mp/reference/server/api/events/mpeventsmap/) nu sunt
  abonate. Tranzițiile ecranului de încărcare **nu sunt alimentate**: docs.cyber.mp documentează
  `LoadingScreenSystem.OnLoadingScreenStateChange`
  (https://docs.cyber.mp/reference/client/api/natives/loadingscreensystem/) doar ca metodă, fără mecanism de
  abonare.
- `loadingScreenState(n)`: nume din enumerarea documentată `ELoadingScreenState`
  (https://docs.cyber.mp/reference/client/api/enums/eloadingscreenstate/): 1 `Started`, 2 `Loading`,
  3 `PreEnded`, 4 `Hidden`; orice altă valoare este afișată numeric.

## Clasificare

| ID | Clasificare | Motiv |
|---|---|---|
| `loader.config` | adaptat | subset TOML în loc de toml11; fișier și cale diferite (`config.toml` în `data/red4ext_mp`, doar pe server; clientul folosește valorile implicite); avertisment și valori implicite în loc de casetă de mesaj și închidere la versiune lipsă/nesuportată sau eroare de sintaxă; limite suplimentare (`max_files` ≤ 10000, `max_file_size` ≤ 4096); ID-uri de plugin în loc de nume DLL în `plugins.ignored` |
| `api.logger.*` (24: `Trace`/`TraceF`/`TraceW`/`TraceWF` … `Critical…`) | adaptat | pe server, cu `fs` disponibil, fiecare plugin scrie prin `sinks.forPlugin(id)` în consolă și în fișierul rotit, filtrat de `logging.level`; pe client și fără `fs` rămâne ieșirea v0.1 în consolă (Trace/Debug → `console.debug`, Critical → `console.error`), fără filtru de nivel |

## Integrarea (v0.2.0)

- `tools/build.cjs` include `loader-config.js`, `plugin-logs.js` și `fault-journal.js` în ambele pachete, înainte de `core.js`.
- `server-entry.js` primește `fs`/`path` prin `require` în `try/catch` (ca stocarea canalelor), apoi: `createLoaderPaths({side:"server", root:"data/red4ext_mp"})`, `createLoaderConfig().load({read, write, warn})` (dacă fișierul lipsește, valorile implicite sunt scrise cu `flag:"wx"`), `createPluginLogs(...)`, `createFaultJournal({..., maxReports: logging.max_files})`. Liniile „Using the following configuration” ajung în logul loaderului. `plugins.enabled`/`plugins.ignored` sunt aplicate de încărcător. După pornire: `rotateAll(id-uri)` și, cu `dev.console = true`, comanda `red4ext` doar în citire prin [`mp.commands`](https://docs.cyber.mp/reference/server/api/global/mpcommands/).
- La `resourceStop`: runtime-ul se oprește, consola este eliberată, se scrie un raport `crash/` **doar** dacă în sesiune au fost înregistrate defecte de plugin, apoi `sinks.close()`.
- `core.js` trimite fiecare `report()` în jurnalul de defecte (`diagnostics().faults`) și înregistrează etapele dispecerizate și `resourceStop` ca evenimente de sesiune (`diagnostics().sessionEvents`). Fără jurnal injectat, `core.js` folosește unul doar în memorie. Cu jurnalul injectat de `server-entry.js` (al cărui sink este logul loaderului, consolă și fișier), un defect apare o singură dată în consolă, ca linie „Defect plugin <id> (<fază>): …”; `core.js` scrie linia proprie `[RED4ext-MP] <id> <fază>: …` doar când nu există un jurnal injectat sau când înregistrarea în jurnal a eșuat.
- Clientul **nu** citește `config.toml` în v0.2.0: nu există sistem de fișiere documentat pentru loguri, iar împachetarea fișierului ca fișier client ar cere schimbarea manifestului și a verificatorului. Clientul folosește valorile implicite (toate pluginurile active, niciunul ignorat), scrie în consolă prin `log` din `core.js` și nu înregistrează comanda `red4ext`. Ramurile client din `createLoaderPaths`, `createPluginLogs` și `createDevConsole` sunt acoperite de teste, dar nu sunt folosite de resursa livrată.
- Fluxul ecranului de încărcare (`loadingScreenState`) nu este alimentat: `LoadingScreenSystem.OnLoadingScreenStateChange` nu are mecanism de abonare documentat.
