# Unelte la build: `ScriptReport`, `CreateScripted`, `Depot`

Acest document tratează trei elemente din RED4ext.SDK care nu pot fi alimentate de motor pe CyberMP. `ScriptReport` și `Depot` primesc o parte reală, calculată la build sau peste date împachetate, iar partea care rămâne blocată este numită explicit. `CreateScripted` rămâne **blocat**: generatorul de stub-uri este doar o unealtă de autor și nu se contează ca acoperire.

| Fișier | Rol |
|---|---|
| `src/script-report-model.js` | `RED4extMPScriptModel`: portul `ScriptReport` și intrările de runtime pentru `CreateScripted` (care aruncă excepție); în SDK ca `sdk.scripting.ScriptReport` și `sdk.scripting.Scripted` |
| `src/resource-depot.js` | `createResourceDepot`: fațada `ResourceDepot` peste indexul arhivelor resursei; în SDK ca `sdk.resourceDepot` (doar client) |
| `tools/gen-scripted-types.cjs` | unealtă de autor: stub-uri `.reds` și compilarea locală opțională cu redscript (nu este acoperire) |
| `tools/archive-index.cjs` | cititorul clean-room al indexului RDAR, care produce indexul JSON |
| `tools/safe-write.cjs` | scriere fără urmarea legăturilor, folosită de `gen-scripted-types.cjs`, `archive-index.cjs` și `gen-mpclasses-catalog.cjs` (vezi mai jos) |

Modulele din `src/` sunt declarații simple la nivel de fișier, ca restul pachetului. Nu fac apeluri către gazdă la încărcare.

## `sdk.scripting.ScriptReport` (adaptat)

Este port exact după `Scripting/ScriptReport.hpp` și `ScriptReport-inl.hpp` (MIT).

```js
const {ScriptReport} = RED4extMPScriptModel;
const r = ScriptReport.Create();             // ScriptReport(): errors = unk10
const s = ScriptReport.Create(lista, 10);    // ScriptReport(DynArray&, maxErrors)
r.AddValidationError("Missing %s in %s", "Foo", "Bar");
r.AddBindingError("Missing native global function %s", "Baz");
r.HasErrors();   // true
r.ToString();    // "Missing Foo in Bar\nMissing native global function Baz"
```

- Câmpurile `fillErrors`, `unk10`, `errors` și `maxErrors` au aceleași valori inițiale ca în upstream: `true`, listă proprie, `&unk10` sau lista primită, `0` sau valoarea primită. Obiectul este sigilat, iar câmpurile se pot modifica, ca la structura C++.
- `AddValidationError` și `AddBindingError` adaugă doar când `errors` nu este `null` și `fillErrors` este `true`.
- `maxErrors` se păstrează, dar **nu se aplică**, exact ca în upstream.
- `ToString()` întoarce `""` când nu există erori. Altfel întoarce erorile unite cu `"\n"`.
- `Format(format, args)` reproduce `vsnprintf` într-un buffer de 4096 de octeți: rezultatul are cel mult 4095 de octeți UTF-8. Este acceptat subsetul printf cu indicatorii `-+ 0#`, lățime și precizie (inclusiv `*`), modificatorii `hh h l ll j z t L I32 I64` și conversiile `d i u o x X c s f F e E g G %`. Ca în UCRT, la valorile exact la jumătate rotunjirea se face spre par (`%.0f` pentru 2.5 dă `2`). „Exact la jumătate” se decide pe cifrele zecimale exacte ale valorii double (mantisa × 5^k cu `BigInt`), nu pe o redare la 100 de cifre, care este ea însăși rotunjită: `%.99f` pentru `5e-100` dă `0.000…01`, ca în C. Fără `BigInt`, corecția se aplică doar când redarea la 100 de zecimale este exactă (cel mult 100 de biți fracționari). Rezultatele au fost verificate față de formatarea printf a lui Python. Un octet NUL termină șirul, la fel ca în C.
- Diferențe impuse de JavaScript, toate cu eroare, fără ghicire: valorile JS nu au tip C, deci un întreg în afara intervalului conversiei (de exemplu 128 la `%hhd` sau -1 la `%u`) aruncă `RangeError`. Upstream ar trunchia valoarea. Un argument lipsă, `%n`, `%p`, `%a`, conversiile wide și precizia peste 100 la numere reale aruncă și ele. Trunchierea la 4095 de octeți păstrează doar puncte de cod întregi, pentru că un șir JS nu poate ține o secvență UTF-8 tăiată.

### Adaptorul pentru `tools/script-report.cjs`

```js
const {analyzeScripts} = require("./tools/script-report.cjs");
const result = analyzeScripts({fs, path, root});
const report = ScriptReport.FromAnalysis(result);                 // CONFLICT + ERROR
const complet = ScriptReport.FromAnalysis(result, {warnings: true, errors: [], maxErrors: 0});
```

- Fiecare constatare blocantă devine `AddValidationError("[%s] %s: %s%s", severitate, cod, mesaj, referințe)`, cu referințe de forma ` at fișier:linie (plugin)`, ca în jurnalul upstream din `ValidateScripts.cpp`.
- Avertismentele intră doar cu `warnings: true`. `NATIVE_FUNC` devine eroare de legare (`AddBindingError`), echivalentul mesajului upstream „Missing native global function”.
- Mesajele sunt transmise ca argumente, niciodată ca șir de format, deci un `%` din mesaj nu este interpretat.
- Rezultatul este validat (format 1, severități cunoscute, referințe cu `file` și `line`). Orice abatere aruncă `TypeError`.

Motorul nu completează niciodată aceste rapoarte pe CyberMP (`capabilities.engineReports: false`). Raportul este alimentat la build.

## `sdk.rtti.CreateScripted` (blocat; generatorul este doar unealtă de autor)

În upstream, `IRTTISystem::CreateScriptedClass/Enum/Bitfield` (`RTTISystem.hpp`) creează un tip **la runtime**. CyberMP nu documentează înregistrarea de tipuri de script la runtime: accesul generic la natives (https://docs.cyber.mp/reference/client/working-with-game-natives/) apelează doar tipuri existente. Nu există nicio cale documentată și redistribuibilă prin care tipuri noi să ajungă la clienți: `file[]` din `resource.toml` nu primește `.reds`, iar un `.redscripts` compilat conține bytecode CDPR, deci nu poate fi declarat în `assets.json` și nici încărcat cu `scripts.Add`. De aceea elementul rămâne **blocat** în inventar:

- **La runtime**, `Scripted.CreateScripted`, `CreateScriptedClass`, `CreateScriptedEnum` și `CreateScriptedBitfield` aruncă o eroare cu textul `CreateScripted unavailable: CyberMP has no runtime script type registration...`, iar `capabilities.createScripted` este `false`.
- **Ca unealtă de autor**, `tools/gen-scripted-types.cjs` citește `plugins/<id>/types.json` și scrie stub-uri `.reds`. Ele servesc la scrierea și verificarea locală a declarațiilor, nu ajung în jocul niciunui jucător și **nu se contează ca acoperire** (ca la `sdk.world.Nodes`, unde generatorul de autor nu este numărat).

```json
{
  "module": "Ombra.Types",
  "externalTypes": ["gameObject", "Vector4"],
  "types": [
    {"kind": "enum", "name": "EOmbraMode", "members": [{"name": "Off", "value": 0}, {"name": "On", "value": 1}]},
    {"kind": "class", "name": "OmbraStats", "flags": {"isScriptedStruct": true},
     "properties": [{"name": "health", "type": "Int32"}, {"name": "pos", "type": "Vector4"}]},
    {"kind": "class", "name": "OmbraBridge", "properties": [{"name": "owner", "type": "whandle:gameObject"}],
     "functions": [{"name": "Send", "params": [{"name": "payload", "type": "String"}], "returnType": "Bool"}]}
  ],
  "functions": [{"name": "OmbraVersion", "returnType": "Int64"}]
}
```

```sh
node tools/gen-scripted-types.cjs                    # scrie build/scripted-types/<id>.reds
node tools/gen-scripted-types.cjs --dry-run --json   # doar afișează
node tools/gen-scripted-types.cjs --out-dir <dir> --compile \
  --redscript <redscript-cli.exe> --bundle <joc>/r6/cache/final.redscripts.bk --output <director-în-afara-proiectului>/final.redscripts
```

- Descriptorii au forma celor din `sdk.rttiSystem.RegisterType` (`kind`, `name`, `parent`, `flags`, `properties`, `functions`, `members`).
- Corespondența tipurilor: tipurile fundamentale și `String`, `CName`, `TweakDBID` rămân la fel; `array:T` devine `array<T>`, `handle:C` devine `ref<C>`, `whandle:C` devine `wref<C>`, `script_ref:T` devine `script_ref<T>`.
- Un nume care nu este declarat în fișier trebuie listat în `externalTypes`, altfel apare eroarea `Unknown type`. Generatorul nu ghicește tipuri ale motorului.
- Sunt refuzate, cu eroare clară: bitfield-urile (redscript nu le poate declara), `static:`, `native:`, `rRef:`, `raRef:`, clasele folosite prin valoare (se cere `handle:`), `native func` și clasele `native` (ar cere implementare în motor, vezi `NATIVE_FUNC` în raportul de scripturi), funcțiile de structură nestatice, structurile recursive, ciclurile de moștenire, cuvintele rezervate redscript, duplicatele (inclusiv între pluginuri în același modul) și câmpurile necunoscute.
- Corpurile stub-urilor întorc valoarea implicită a tipului (`let r: T; return r;`). Pe un client CyberMP obișnuit aceste tipuri nu există la runtime, deci `mp.game.override` nu are ce suprascrie. Un override pe ele este posibil doar într-o configurație locală de test, cu un bundle compilat local, care nu poate fi redistribuit.
- Fișierul `types.json` are cel mult 256 KiB, iar fiecare fișier are cel mult 512 declarații. Legăturile simbolice și joncțiunile nu sunt urmate, nici la citire, nici la scriere (vezi „Ieșiri fără legături” mai jos).

### Compilarea locală și licența bytecode-ului

`--compile` rulează `redscript-cli compile -s <stub-uri> -b <bundle> -o <ieșire>` (https://github.com/jac3km4/redscript, MIT). Executabilul îl instalează utilizatorul. Rularea se face fără shell, cu timp limită, iar erorile compilatorului sunt afișate și întorc cod de ieșire 1.

**Un `.redscripts` compilat conține bytecode-ul CDPR din bundle-ul de bază al jocului.** De aceea unealta:

- refuză orice cale de ieșire din interiorul proiectului (inclusiv `assets/`) și refuză suprascrierea bundle-ului de bază;
- nu adaugă nimic în `assets.json` și nu împachetează rezultatul;
- nu este rulată de teste: testele folosesc un `spawnSync` simulat și fișiere false.

Rezultatul compilării rămâne pe mașina utilizatorului, doar pentru probe locale. Încărcarea unui astfel de bundle prin `file[]` pe client este comportament nedocumentat, iar redistribuirea lui nu este permisă. Antetul fiecărui fișier `.reds` generat spune explicit același lucru. Stub-urile `.reds` sunt cod sursă al pluginului și pot fi păstrate în depozit.

## `sdk.resource.Depot` (index adaptat; depozitul viu blocat)

### Indexul la build

```sh
npm run archive-index                                                       # -> build/archive-index.json
node tools/archive-index.cjs --names caile-mele.txt --out build/archive-index.json
npm run build                                                               # împachetează indexul în resursă
```

- Unealta citește doar arhivele `.archive` declarate în `assets.json` (cele care ajung în `resource.toml file[]`, https://docs.cyber.mp/guides/resources/adding-resource-files/). Validează căile la fel ca `tools/build.cjs` și nu urmează legături.
- Cititorul este scris clean-room, numai după descrierea publică de pe https://wiki.redmodding.org/cyberpunk-2077-modding/developers/file-formats. Nu folosește cod WolvenKit.
- Unealta citește antetul de 44 de octeți (magic `RDAR`, versiune, `IndexPosition`, `IndexSize`) și lista de fișiere: antet de 28 de octeți, înregistrări de 56 de octeți cu `NameHash64` (FNV-1a 64), segmente de 16 octeți și dependențe `uint64`. Conținutul fișierelor nu este citit și nici decomprimat.
- Se acceptă doar versiunea 12. Sunt respinse, cu mesaj ce include calea arhivei: magic greșit, `FileTableOffset` diferit de 8, contoare care depășesc `IndexSize`, segmente sau liste în afara fișierului, intervale de segmente sau dependențe invalide, hash-uri duplicate și valori peste `Number.MAX_SAFE_INTEGER`.
- Wiki-ul descrie `SegmentsEnd` ca „indexul ultimului segment”, fără să spună dacă limita este inclusă. Intervalul brut este păstrat, iar `size`/`zsize` provin doar din primul segment (bufferul principal).
- `--names` primește căi de depozit, câte una pe linie. Fiecare cale este hash-uită cu portul `ResourcePath::HashSanitized` din `src/hashing.js` și este păstrată doar dacă hash-ul există în arhive.

Formatul indexului (JSON pe o singură linie):

```json
{"format":1,"kind":"red4ext-mp-archive-index","hash":"ResourcePath.HashSanitized (FNV-1a 64)",
 "archives":[{"path":"assets/ombra.archive","version":12,"bytes":1024,"files":2,"segments":3,"dependencies":0,"sha256":"…"}],
 "entries":[["123…",0,40,4]],
 "names":{"123…":"base\\ombra\\a.mesh"}}
```

O intrare ocupă aproximativ 30–50 de octeți. Indexul nu face parte din bundle: este date separate, încărcate la cerere. Dacă `build/archive-index.json` există, `npm run build` îl validează (format 1, `kind`), îl copiază la rădăcina resursei ca `archive-index.json` și îl declară în `file[]` din `resource.toml`, pentru că `mp.resources.loadFile` citește doar fișiere declarate de resursă. Fără el, nu se împachetează niciun index (iar un index rămas de la un build anterior este șters).

### Cititorul la runtime (client)

```js
const depot = createResourceDepot({side, mp, hashing: RED4extMPHashing, assets: packagedAssets});
const api = depot.forPlugin(entry, requireActive);
api.LoadIndex(handle);                               // mp.resources.loadFile(getCurrentName(), "archive-index.json")
api.UseIndex(handle, config.archiveIndex);           // sau un obiect primit direct
api.ResourceExists("base\\ombra\\a.mesh");           // true; în afara indexului aruncă excepție
api.ResourceStatus("base\\ombra\\b.mesh");           // "indexed" sau "unknown", niciodată un boolean
api.Get().groups[0].archives;                        // Archive {instance:null, asyncHandle:null, path}
```

- `LoadIndex` folosește `mp.resources.loadFile(resourceName, path)` și `mp.resources.getCurrentName()` (https://docs.cyber.mp/reference/client/api/global/mpresources/). Când una dintre ele lipsește, `capabilities.indexFile` este `false` și apelul aruncă `CyberMP API unavailable: mp.resources.loadFile`.
- `capabilities.indexFile` (`sdk.capabilities.archiveIndex`) înseamnă doar că funcțiile gazdei există, nu că fișierul indexului este în resursă. Fără `npm run archive-index` înainte de build, `LoadIndex()` cu calea implicită aruncă `Archive index file empty or unreadable`; se poate folosi `UseIndex` cu indexul primit prin configurația pluginului.
- `ResourceExists(path)` și `ResourceExistsByHash(hash)` păstrează contractul boolean din upstream (`bool ResourceExists(ResourcePath)`) doar acolo unde răspunsul este cunoscut: întorc `true` pentru un hash din index și **aruncă** `ResourceExists outside the resource index is unknown` în rest. Nu întorc niciodată `false` și nicio valoare adevărată de tip șir, ca un cod portat de forma `if (!depot.ResourceExists(p))` să nu primească un răspuns ghicit.
- `ResourceStatus(path)` și `ResourceStatusByHash(hash)` dau răspunsul explicit, care nu este boolean: `"indexed"` sau `"unknown"`. Arhivele jocului de bază, ale altor resurse și ale modurilor nu sunt vizibile, de aceea nu există starea „lipsește”.
- `FindEntries` întoarce `{hash, path, archive, size, zsize}`. `path` este `null` dacă numele nu a fost dat la build.
- `Get()` întoarce fațada `ResourceDepot`: un singur `ArchiveGroup` cu `scope: null`, `rootPath: null` și `hasModArchives`. docs.cyber.mp nu documentează cum sunt montate arhivele din `file[]`, deci nu se afirmă nicio valoare `ArchiveScope`. Enumerarea `ArchiveScope` este exportată cu valorile copiate din `ResourceDepot.hpp`. Fațada are și `ResourceStatus`/`ResourceStatusByHash`. `RequestResource` și `GetAllocator` aruncă excepție (`capabilities.liveDepot` și `requestResource` sunt `false`).
- Validarea este strictă. Un index cu câmpuri necunoscute, o arhivă nedeclarată în `assets.json`, contoare care nu se potrivesc, intrări duplicate sau hash-uri necanonice duce la eroare. La o încărcare eșuată, indexul anterior rămâne în vigoare. Fără lista de asset-uri împachetate, niciun index nu este acceptat.
- Doar clientul poate folosi aceste API-uri: pe server, toate apelurile aruncă `Resource depot is client-only`. `LoadIndex`/`UseIndex` cer handle-ul pluginului. Fiecare apel verifică `requireActive`. `forPlugin` cere `entry.cleanups` ca listă și aruncă `Invalid plugin entry` altfel. La descărcarea pluginului, indexul lui este eliberat prin `entry.cleanups`, iar vederile păstrate aruncă eroare. Fiecare plugin are propriul index.
- Limita `textChars` (implicit 64 Mi) se măsoară în unități UTF-16 ale șirului primit de la gazdă, nu în octeți. Limitele date la creare pot doar coborî valorile implicite.
- Fără `hashing`, `ResourceExists(path)` aruncă `ResourcePath hashing unavailable`, iar `ResourceExistsByHash` funcționează în continuare.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.rtti.CreateScripted` | blocat | crearea tipurilor la runtime nu este documentată de CyberMP; tipurile noi nu pot ajunge la clienți în mod documentat și redistribuibil. `tools/gen-scripted-types.cjs` este o unealtă de autor și nu se contează ca acoperire |
| `sdk.scripting.ScriptReport` | adaptat | port exact al structurii, alimentat la build din raportul de scripturi, nu de motor |
| `sdk.resource.Depot.Index` | adaptat | `Archive`, `ArchiveGroup`, `ResourceExists` (adevărat sau excepție) și `ResourceStatus` peste indexul arhivelor resursei |
| `sdk.resource.Depot.Live` | blocat | depozitul viu al motorului: `RequestResource`, `GetAllocator`, arhivele jocului și ale modurilor |

## Integrare (v0.3.0) și dimensiunea bundle-ului

- `src/resource-depot.js` este doar în bundle-ul clientului (`SIDE_FIRST.client` din `tools/build.cjs`). `core.js` creează `createResourceDepot({side, mp, hashing, assets: packagedAssets})` doar pe client; pe server `sdk.resourceDepot` este `null`.
- `src/script-report-model.js` este JS pur, fără apeluri către gazdă, și stă în `SHARED`. `sdk.scripting.ScriptReport` și `sdk.scripting.Scripted` vin din `RED4extMPScriptModel.forPlugin(requireActive)`; `sdk.capabilities.scriptReport` este `true` când modulul este în bundle.
- Scripturi npm: `npm run archive-index` (index → `build/archive-index.json`) și `npm run gen:scripted-types` (stub-uri `.reds` de autor).
- Dimensiune (gzip -9): `resource-depot.js` are 11.171 B (3.550 B gzip), `script-report-model.js` are 18.166 B (6.227 B gzip). Indexul arhivelor nu intră în bundle.

### Ieșiri fără legături (`tools/safe-write.cjs`)

`writeStubs` din `gen-scripted-types.cjs`, `--out` din `archive-index.cjs` și `--out` din `gen-mpclasses-catalog.cjs` (deci ieșirile implicite ale `npm run gen:scripted-types`, `npm run archive-index` și `npm run gen:mpclasses`, sub `build/`) scriu prin `writeFileSafe`, cu aceeași disciplină ca `checkedPath()` din `tools/build.cjs`:
- în interiorul proiectului, fiecare componentă a căii, de la rădăcina proiectului până la fișierul țintă, este verificată cu `lstat`; o legătură simbolică sau o joncțiune (Node le raportează la fel) este refuzată cu `Refusing to write through a symbolic link or junction`, iar folderele lipsă sunt create pe rând și verificate după creare;
- un fișier țintă care este el însuși o legătură este refuzat, iar unul care nu este fișier obișnuit aruncă `Not a regular file`;
- datele se scriu într-un fișier temporar din folderul verificat, apoi acesta este redenumit peste țintă, deci o legătură apărută după verificare este înlocuită, nu urmată;
- în afara proiectului folderul este ales de utilizator: sunt verificate doar folderele create acum, folderul final și fișierul țintă.

`tests/safe-write.test.cjs` verifică un `build/` care este joncțiune și un fișier de ieșire care este legătură simbolică, pentru toate cele trei unelte.

## Teste

`tests/script-report-model.test.cjs`, `tests/gen-scripted-types.test.cjs`, `tests/archive-index.test.cjs` și `tests/resource-depot.test.cjs` încarcă modulele prin `vm`, ca `tests/port.test.cjs`. Testele folosesc arhive RDAR sintetice construite în test și un hash FNV-1a 64 de referință independent. Gazda `mp.resources` și `spawnSync` sunt simulate. Nu este nevoie de joc sau de compilatorul redscript.
