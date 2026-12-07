## Hashing și tipuri de identificatori (`sdk.hashing`)

Modulul `src/hashing.js` definește o singură declarație globală, `RED4extMPHashing`, cu porturi JS exacte ale algoritmilor de hashing din RED4ext.SDK și ale tipurilor de valori construite pe ei. Codul este pur și funcționează pe ambele părți (client și server). Singurele apeluri către gazdă sunt căutarea inversă opțională din `createNamePool` și verificarea opțională `VerifyHostParity`.

În v0.2.0 modulul este inclus în ambele pachete și expus ca `sdk.hashing`, cu un `namePool` propriu fiecărui plugin (client: `hostHashes.fromCname` prin `mp.game.hashes` după `onTweak`; server: fără căutare la gazdă). Fiecare pool are cota lui (4096 de nume), `Clear` golește doar numele pluginului apelant, metodele aruncă `Plugin inactive or resource stopped` după descărcare, iar pool-ul este golit la descărcarea pluginului. Un plugin nu poate șterge și nici umple numele altui plugin.

**Caractere non-ASCII.** `NodeRef.Hash`, `ResourcePath.HashSanitized` și `CName.Hash` folosesc implicit octeți UTF-8 fără semn (ca supraîncărcările `uint8_t`/`string_view` upstream). Supraîncărcările upstream `const char*` extind semnul pe MSVC pentru octeți ≥ 0x80; pentru `NodeRef`/`ResourcePath` folosiți `{signedChar: true}`. `CName.Hash` nu are această opțiune și diferă de `CName(const char*)` pentru intrări non-ASCII; pentru căile ASCII rezultatele sunt identice. Verificați cu `VerifyHostParity` pe un eșantion non-ASCII înainte de a vă baza pe ele.

### Convenții

- **UTF-8.** Upstream calculează hash-ul peste octeții unui `const char*`. În JS, șirurile sunt mai întâi codate în UTF-8 de un codor manual (fără `TextEncoder` sau `Buffer`). Perechile surogat devin 4 octeți, iar surogatele izolate devin `EF BF BD`. Orice funcție de hash acceptă și un `Uint8Array` sau un tablou de octeți 0..255, care este validat.
- **`char` cu semn.** Pe MSVC, `char` are semn. Supraîncărcările upstream care primesc `const char*` (`FNV1a32/64(const char*)`, `NodeRef::Hash`, `ResourcePath::HashSanitized`) extind semnul octeților ≥ 0x80. Variantele care primesc `const uint8_t*` sau `std::string_view` (`CName(const char*, size_t)`, `TweakDBID(std::string_view)`) nu fac asta. Implicit, portul folosește octeți fără semn. Opțiunea `{signedChar:true}` reproduce exact comportamentul MSVC, iar pentru căile ASCII cele două variante dau același rezultat. Excepție: `CStringHash` are implicit `signedChar:true`, pentru că upstream are o singură formă (`static_cast<uint32_t>(char)`).
- **Valori pe 64 de biți.** Rezultatele pe 64 de biți sunt șiruri zecimale canonice fără semn, aceeași convenție ca tipurile scalare `CName`, `TweakDBID` și `ResRef` din `core.js`. Variantele `*Big` întorc `BigInt`, iar `ToHex(v)` întoarce 16 cifre hex mici, fără prefix. Intrările pe 64 de biți acceptă `BigInt`, un șir zecimal canonic (≤ 2^64−1, fără semn, fără zerouri la început) sau un întreg sigur nenegativ.
- **Fără `BigInt`.** `capabilities.bigint` este `false`, iar funcțiile pe 64 de biți aruncă `BigInt unavailable: 64-bit hashing requires BigInt`. Funcțiile pe 32 de biți, `TweakDBID` (aritmetică pe jumătăți de 32 de biți) și `ToHex` funcționează în continuare.
- **Nume sau hash.** Unde se acceptă „nume sau hash” (`TagList`, `GlobalNodeRef`, `ResourceReference`), un șir format doar din cifre zecimale este tratat ca hash. Un nume format doar din cifre trebuie trecut mai întâi prin `CName.Hash` sau `ResourcePath.Hash`.
- **NUL.** `NodeRef` și `ResourcePath` resping octeții NUL, pentru că upstream primește un șir C.

### Funcții

| Funcție | Header upstream | Clasificare | Note |
|---|---|---|---|
| `FNV1a32(input, seed=0x811C9DC5, {signedChar})` | `Hashing/FNV1a.hpp` | real | `Math.imul`, exact pe biți |
| `FNV1a64` / `FNV1a64Big(input, seed?, {signedChar})` | `Hashing/FNV1a.hpp` | real | `BigInt` mascat la 2^64 |
| `CRC32(input, seed=0)` | `Hashing/CRC.hpp` | real | tabel generat din 0xEDB88320 și verificat la inițializare; `~seed` la intrare, `~crc` la ieșire, deci `CRC32(b, CRC32(a)) === CRC32(a+b)` |
| `Murmur3_32(input, seed=0x5EEDBA5E)` | `Hashing/Murmur3-inl.hpp` | real | x86_32, blocuri little-endian, coadă și `fmix` identice |
| `CStringHash(input, {signedChar=true})` | `CString.hpp` (`HashMapHash<CString>`) | real | `h = c + 31*h` |
| `CName.Hash` / `HashBig` / `IsNone` / `Equals` / `ToU64` / `MapHash` | `CName.hpp` | real | `''` și `'None'` → `'0'`; maximum 512 octeți UTF-8 |
| `createNamePool({hostHashes, limit=4096})` → `Add` | `CNamePool.hpp` | adaptat | vezi mai jos |
| `createNamePool(...)` → `Get` | `CNamePool.hpp` | controlat de gazdă | vezi mai jos |
| `TweakDBID.FromName` | `NativeTypes.hpp` | real | `CRC32(name, 0)`, `length = len & 0xFF` (numele > 255 octeți sunt acceptate, iar lungimea se reduce modulo 256) |
| `TweakDBID.Append(base, suffix)` | `NativeTypes-inl.hpp` (`operator+`) | real | `CRC32(suffix, base.hash)`; offset-ul este șters |
| `TweakDBID.FromU64` / `ToU64` / `ToU64Big` / `HasTDBOffset` / `ToTDBOffset` / `SetTDBOffset` | `NativeTypes.hpp`, `NativeTypes-inl.hpp` | real | octeții 0..3 = hash, octetul 4 = lungime, octeții 5..7 = offset big-endian pe 24 de biți |
| `TweakDBID.IsValid` / `Compare` / `Equals` | `NativeTypes-inl.hpp` | real | ordonare după hash, apoi după lungime; offset-ul este ignorat, ca în upstream |
| `NodeRef.Hash`, `GlobalRoot`, `RelativeRoot` | `NodeRef.hpp` | real | sare peste `#` și peste segmentele `;alias` până la `/`; rezultat == seed → `'0'` |
| `NodeRef.GlobalNodeRef` / `GlobalNodeID` | `NodeRef.hpp` (`world::GlobalNodeRef`) | real | obiect înghețat `{hash, IsValid, IsEmpty, Equals}` |
| `ResourcePath.Sanitize` / `HashSanitized` / `Hash` | `ResourcePath.hpp` | real | elimină ghilimeaua de la început și separatoarele de la început, comprimă separatoarele repetate, `/`→`\`, transformă A–Z în litere mici, se oprește la prima ghilimea și trunchiază la 216 octeți (nu respinge); `''` → `'0'`; constructorul `ResourcePath(const char*)` apelează `HashSanitized`, deci `Hash` este un alias |
| `ResourceReference(path, {async})` | `ResourceReference.hpp` | adaptat | păstrează hash-ul exact al căii; `Load`, `LoadAsync`, `Fetch`, `Get` și `Resolve` aruncă eroarea `ResourceLoader unavailable on CyberMP` |
| `TagList(initial?)` | `Scripting/Natives/redTagList-inl.hpp` | real | mulțime ordonată de hash-uri CName: `Add`, `Contains` (toate elementele, pentru tablouri și liste), `Remove`, `Clear`, `IsEmpty`, `Size`, `ToArray` |
| `VerifyHostParity(host, samples)` | — | controlat de gazdă | compară hash-urile locale cu cele ale gazdei |

### CNamePool

Pool-ul global al motorului nu este accesibil pe CyberMP. `createNamePool` păstrează o hartă locală hash → nume (`sdk.hashing.namePool`: una pentru fiecare plugin): **pool-ul este local, nu este partajat cu jocul**. `Add` întoarce hash-ul zecimal. Dacă un hash existent primește un nume diferit, `Add` aruncă `CName collision`, iar peste `limit` aruncă `NamePool full`. `Get('0')` întoarce `'None'`.

Pe client, `core.js` trece `mp.game.hashes.fromCname` (după stadiul permis de `core.js`). La o căutare ratată local, `Get` apelează `hostHashes.fromCname(hash)` ([docs](https://docs.cyber.mp/reference/client/api/natives/mpgamehashes/)), acceptă doar un șir nevid al cărui `CName.Hash` este exact hash-ul cerut și îl păstrează în cache. Altfel întoarce `null`. Funcția nu inventează niciodată un nume. Pe server se trece `null`, pentru că `mp.hashes` nu are căutare inversă ([docs](https://docs.cyber.mp/reference/server/api/global/mphashes/)). `capabilities.hostReverseLookup` arată dacă această cale există.

### Încărcarea resurselor

CyberMP nu documentează niciun API pentru încărcarea resurselor din arhive. `ResourceReference` și `ResourceAsyncReference` (`{async:true}`) păstrează doar `path`. Spre deosebire de upstream, constructorul nu pornește `LoadAsync`, iar orice încercare de încărcare aruncă o eroare clară, „unavailable”.

### VerifyHostParity

`host` poate fi forma de server `{cname, tweakdbid, resref}` (`mp.hashes`) sau forma de client `{toCname, toTweakdbid, toResref}` (`mp.game.hashes`). `samples` este fie `[{kind, input}]`, fie `{cname:[...], tweakdbid:[...], resref:[...]}`. Dacă lipsește o funcție necesară, rezultatul este `{available:false, missing}`. Altfel, rezultatul este `{available:true, checked, mismatches:[{kind,input,local,host}]}`, cu valorile gazdei normalizate prin `String()`. Funcția nu aruncă la nepotriviri sau la erori ale gazdei, ci le raportează (`host:null`, `error`).

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.hashing.FNV1a32` | real | — |
| `sdk.hashing.FNV1a64` | real | — |
| `sdk.hashing.CRC32` | real | — |
| `sdk.hashing.Murmur3` | real | — |
| `sdk.hashing.CStringHash` | real | — |
| `sdk.hashing.CName` | real | — |
| `sdk.hashing.CNamePool.Add` | adaptat | pool local per plugin, nu cel al motorului |
| `sdk.hashing.CNamePool.Get` | controlat de gazdă | căutarea inversă la gazdă prin mp.game.hashes.fromCname (client); client real: confirmat |
| `sdk.hashing.TweakDBID` | real | construcția din nume (CRC32) |
| `sdk.hashing.NodeRef` | real | — |
| `sdk.hashing.ResourcePath` | real | — |
| `sdk.hashing.ResourceReference` | adaptat | păstrează doar calea; încărcarea este sdk.resource.LoadAsync (blocat) |
| `sdk.hashing.TagList` | real | — |
