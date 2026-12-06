# Containere, șiruri, buffere, handle-uri, sincronizare, stream-uri și JobQueue

Modulul `src/sdk-containers.js` declară `RED4extMPContainers`, un obiect înghețat cu adaptările JavaScript ale tipurilor din RED4ext.SDK. Se încarcă pe ambele părți (client și server) și nu apelează nicio funcție a gazdei CyberMP. Excepție face fabrica de stream-uri pe fișiere, care rulează doar pe server și primește `fs`/`path` prin injecție, ca `createChannelFileStore`.

**Stare de integrare (v0.2.0): integrat.** `tools/build.cjs` include `sdk-containers.js` în ambele pachete, înainte de `core.js`. Pluginul primește:

- `sdk.containers`: obiectul înghețat, fără `createJobQueue` și `createFileStreamFactory` (acestea sunt expuse doar prin adaptoarele de mai jos);
- `sdk.jobs.CreateQueue(handle, {group?, params?})`: verifică handle-ul și `requireActive`, folosește planificatorul documentat (client: `mp.setTick`/`mp.clearTick` într-un singur cadru, [docs](https://docs.cyber.mp/reference/client/api/global/mpclient/#settick); server: `setTimeout(fn, 0)`/`clearTimeout`, [docs](https://docs.cyber.mp/guides/recipes/hotreload/)), trimite erorile la jurnalul pluginului și oprește (`Stop()`) fiecare coadă la descărcarea pluginului; cel mult 32 de cozi per plugin;
- `sdk.fileStreams` (doar server, cu `fs`/`path` injectate de `server-entry.js`): câte o fabrică per plugin, cu rădăcina `data/red4ext_mp/streams/<id>`; `null` pe client sau fără sistem de fișiere. Fabrica verifică dacă pluginul este activ la fiecare `Open` și din nou înaintea fiecărei scrieri (`Flush`/`Close`). O fabrică sau un stream de scriere păstrat după un `Main(Load)` eșuat, după descărcare sau după `resourceStop` aruncă `Plugin inactive or resource stopped` și nu mai creează și nu mai suprascrie fișiere (`Close` închide totuși stream-ul și eliberează locul de scriere).

Capabilitățile `containers`, `weakRefs`, `jobs` și `fileStreams` din `sdk.capabilities` arată ce este disponibil.

Reguli comune:

- Numele metodelor sunt cele din upstream, în PascalCase (`PushBack`, `RemoveAt`, `InsertOrAssign` etc.).
- Fiecare fabrică întoarce un obiect înghețat. Starea internă este închisă în closure și nu există câmpuri publice modificabile.
- Limitele sunt fixe: cel mult 1.000.000 de elemente pe container, 16 MiB pe buffer, șir sau stream și 10.000 de joburi în așteptare pe coadă.
- O eroare de index aruncă `RangeError` cu un mesaj clar, acolo unde upstream folosește `assert`. Unde upstream întoarce `bool` (de exemplu `RemoveAt` sau `Remove`), se întoarce tot `bool`.
- Callback-urile trebuie să fie sincrone. `AsyncFunction`, `GeneratorFunction` și `AsyncGeneratorFunction` sunt respinse, la fel ca în `core.js`.
- Nu există alocator, aritmetică de pointeri sau fire de execuție. Memoria este gestionată de colectorul de gunoi (GC).

`capabilities` raportează ce poate face modulul în runtime-ul curent:

- `weakRefs`: dacă există `WeakRef`.
- `bigInt`: dacă există `BigInt` și `DataView.getBigUint64`.
- `threads`: mereu `false`.
- `engineIO`: mereu `false`.

## Containere

| Tip | Clasificare | Ce este identic | Ce este adaptat |
|---|---|---|---|
| `DynArray(initial, {make})` | adaptat | Setul de operații, regulile de limită, `Remove` (prima potrivire, SameValueZero), `RemoveAt` care întoarce `false` în afara intervalului, `Clear` care păstrează capacitatea și regula de creștere `max(n, cap + cap/2)` din `CalculateGrowth` | Stocarea este un `Array` JS. Capacitatea este doar contabilitate, fără realocare. `EmplaceBack(...args)` construiește prin `make`, dacă este dat, altfel adaugă `args[0]` |
| `StaticArray(capacity, initial)` | adaptat | Capacitate fixă N și contor de mărime: `PushBack` sau `Insert` peste N aruncă `RangeError('StaticArray capacity exceeded')`, iar `Resize` peste N aruncă tot `RangeError` | Structură de date JS locală, fără layout de motor și fără interoperare. Stocarea este un `Array` JS. Unde upstream folosește `assert`, aici se aruncă `RangeError` |
| `SortedArray(compare)` / `SortedUniqueArray(compare)` | adaptat | Inserare la `lower_bound`: un element nou se pune înaintea celor egale. `Find` folosește căutare binară. Varianta unică refuză duplicatele (`Insert` întoarce `false`), iar `InsertOrAssign` înlocuiește valoarea. Capacitatea crește înaintea verificării de unicitate, ca în `Emplace_INTERNAL`: un duplicat respins într-un tablou plin tot mărește capacitatea (1 → 2) | Structură de date JS locală, fără layout de motor. Egalitatea se verifică cu `compare(a, b) === 0`, nu cu `operator==`. Comparatorul implicit acceptă doar numere (fără `NaN`), șiruri sau BigInt de același tip. Capacitatea este doar contabilitate. Valoarea este validată de comparator înainte de creștere |
| `Span(array, begin, end)` | adaptat | Vedere care nu deține datele: `Size`, `Get`, `Subspan`. Scrierile ulterioare în tabloul de bază se văd prin Span | Nu există pointeri. Span-ul este o fereastră de indecși peste un `Array` sau un tablou tipizat. Dacă tabloul se micșorează sub fereastră, accesul aruncă `RangeError` |
| `HashMap({key})` | adaptat | `Insert` întoarce `false` dacă cheia există și nu suprascrie. `InsertOrAssign`, `Emplace`, `Get`, `Remove` și `ForEach` urmează aceeași semantică. Capacitatea crește după regula din `Emplace`: `max(4, size + size/2)` | Stocarea este un `Map` JS. Ordinea în `ForEach` este ordinea inserării, nu ordinea bucket-urilor din upstream. Cheile `u64` se normalizează la șir zecimal canonic (`'18'` este acceptat, `'0018'` este respins, maximul este 18446744073709551615). Cheile `number` normalizează `-0` la `0`. Cheile `cname` sunt nume, nu hash-uri |
| `SortedMap(compare)` (`RED4ext::Map`) | adaptat | Chei și valori în tablouri sortate, cu căutare binară. `Emplace` păstrează valoarea existentă. `ForEach` parcurge în ordinea cheilor. Creșterea capacității este cea a `DynArray` | Structură de date JS locală, fără layout de motor. Egalitatea cheilor se verifică prin comparator, iar comparatorul implicit are aceleași restricții ca la `SortedArray`. Capacitatea este doar contabilitate |

## Șiruri

| Tip | Clasificare | Ce este identic | Ce este adaptat |
|---|---|---|---|
| `CString(str)` | adaptat | `Length()` întoarce lungimea în octeți UTF-8, ca în motor: `CString('ăîșțâ').Length() === 10`. `Compare` urmează ordinea `strcmp` pe octeți UTF-8. `Equals` compară conținutul | Șirul este un `string` JS, iar `c_str()` îl întoarce. Stocarea inline (small-string) nu se aplică. Encoderul UTF-8 este scris manual, fără `TextEncoder`. Surogatele izolate devin U+FFFD (3 octeți) |
| `StringView(str)` | adaptat | Vedere doar pentru citire, cu aceeași semantică de lungime în octeți | Folosește `Data()` în loc de `c_str()` |

## Buffere

| Tip | Clasificare | Ce este identic | Ce este adaptat |
|---|---|---|---|
| `RawBuffer(sizeOrBytes, alignment)` | adaptat | `Resize` păstrează prefixul, iar `Clear` și `Swap` se comportă la fel | Stocarea este un `Uint8Array`. Alinierea este doar contabilitate (o putere a lui 2, cel mult 4096) |
| `DataBuffer(bytes)` | adaptat | Acces pe octeți, `Front` și `Back` | Ține o copie proprie a datelor |
| `SharedDataBuffer(bytes)` | adaptat | Semantică de referință comună: `Share()` și `SharedDataBuffer(alt)` dau handle-uri care văd aceiași octeți | Nu există numărare atomică de referințe |
| `DeferredDataBuffer(path)` | blocat | `GetState()` întoarce mereu `'Unloaded'` | `Load`, `LoadAsync` și `LoadCopyAsync` aruncă `Error('DeferredDataBuffer unavailable: CyberMP has no documented engine IO')` |
| `BufferView(buffer, offset, length)` / `BufferIterator` | adaptat | Citiri și scrieri little-endian: `U8`, `I8`, `U16`, `I16`, `U32`, `I32`, `F32` și `F64` | Se folosește `DataView` peste un `RawBuffer`, `DataBuffer`, `SharedDataBuffer`, `Uint8Array` sau `ArrayBuffer`. `ReadU64` și `ReadI64` întorc șiruri zecimale prin BigInt. O valoare invalidă la `WriteU64` dă eroarea `Invalid u64 value for WriteU64`, nu una despre chei de hartă. Fără BigInt, aruncă `'U64 unavailable: BigInt missing'`. Valorile scrise sunt validate pe interval. Dacă buffer-ul de bază se micșorează, accesul aruncă `RangeError` |

## Callback și sincronizare

| Tip | Clasificare | Comportament |
|---|---|---|
| `Callback(fn)` | adaptat | Oferă `IsBound`, `Bind`, `Reset` și `Invoke`. Invocarea unui callback nelegat aruncă `'Callback is not bound'`. Stocarea small-buffer nu se aplică |
| `SpinLock()` | adaptat | JavaScript rulează pe un singur fir, deci un lock nu poate bloca. `Lock` pe un lock deja ținut aruncă `'Lock already held: single-threaded JS cannot block'`, `TryLock` întoarce `false` cât timp lock-ul este ținut, iar `Unlock` fără `Lock` aruncă eroare. Lock-ul detectează folosirea greșită (reintrare, deblocare dublă) în loc să blocheze. Nu este niciodată un no-op tăcut |
| `SharedSpinLock()` | adaptat | `LockShared` și `UnlockShared` numără cititorii. `Lock` exclusiv eșuează cât timp există cititori, iar `LockShared` eșuează cât timp există un deținător exclusiv. Limita este de 127 de cititori, ca starea pe 8 biți cu semn din upstream. Peste limită, `TryLockShared` întoarce `false` și `LockShared` aruncă `RangeError` |
| `Mutex()` | adaptat | În upstream, `Mutex` este un `CRITICAL_SECTION` Windows, pe care firul care îl deține îl poate re-intra. Tot codul JS rulează pe un singur fir, deci `Lock` se poate imbrica și ține un contor de recursivitate (`GetRecursionCount`), exact ca `EnterCriticalSection` apelat pe același fir. `Unlock` fără `Lock` aruncă eroare |
| `ScopedLock(lock, fn)` / `ScopedSharedLock(lock, fn)` | adaptat | Echivalentul lui `std::lock_guard`: deblocarea se face în `finally`, chiar dacă `fn` aruncă |

## Handle-uri și pointeri inteligenți

| Tip | Clasificare | Comportament |
|---|---|---|
| `Handle(obj)` / `MakeHandle(obj)` | adaptat | Referință puternică cu `Get`, `IsValid`, `Reset`, `Swap` și `Cast`. GC-ul înlocuiește numărarea referințelor. `Cast` primește un predicat sincron sau un nume de clasă. Numele se verifică prin `obj.GetType?.()?.GetName?.()` pe obiectul primit (duck typing). Modulul nu apelează nicio funcție a gazdei |
| `WeakHandle(handle)` | adaptat | Folosește `WeakRef`: `Lock()` întoarce un `Handle`, gol dacă obiectul a fost colectat, iar `Expired()` spune dacă obiectul a fost colectat. Fără `WeakRef`, fabrica aruncă `'WeakHandle unavailable: WeakRef missing'` și nu imită slăbiciunea referinței. `capabilities.weakRefs` raportează disponibilitatea |
| `SharedPtr(obj)` / `MakeShared` | adaptat | `Share()` creează o nouă copie care împarte același obiect. `GetUseCount()` numără ambalajele `SharedPtr` active, iar `Reset()` scade contorul. Contorul este doar contabilitate, nu gestionează memoria. După `Reset`, `Get()` întoarce `null` și `Deref()` aruncă eroare |
| `UniquePtr(obj)` / `MakeUnique` | adaptat | `Release()` transferă obiectul și golește pointerul, după care `Get()` întoarce `null`. `Move()` creează un nou `UniquePtr`. `Deref()` pe un pointer gol aruncă eroare |

## JobQueue

Clasificare: adaptat. Joburile nu rulează în paralel. Se execută secvențial, pe un planificator injectat:

```js
// client (core.js): fn => mp.setTick(...) / mp.clearTick — https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
// server (core.js): fn => setTimeout(fn, 0) / clearTimeout
const queue = RED4extMPContainers.createJobQueue({schedule, cancel, report});
```

Modulul nu se referă la `mp`. Adaptorul de planificare îl furnizează `core.js` prin `sdk.jobs.CreateQueue`.

Diferențe față de upstream, declarate ca adaptări:

- În upstream, `JobQueue::Dispatch` apelează `DispatchJob` și imediat `SyncWait()`, deci așteaptă sincron. Aici `Dispatch` doar pune jobul în coadă și întoarce un `JobHandle`. Execuția este amânată pe planificatorul injectat sau se face explicit prin `SyncWait(handle)`.
- `JobQueue.hpp` spune că joburile din aceeași coadă rulează strict secvențial, în ordinea adăugării. Portul păstrează ordinea adăugării doar când nu se folosesc priorități (`params`) și nici `dependsOn`. Prioritatea per dispecerizare și opțiunea `dependsOn`, care există doar în port, pot face ca un job adăugat mai târziu să ruleze înaintea unuia mai vechi din aceeași coadă. Această reordonare nu există în upstream.

- `Dispatch(fn, {dependsOn, params, family})` întoarce un `JobHandle`. Jobul rulează doar după ce toate dependențele sunt `done`. Între joburile gata de rulare, ordinea este dată de `JobParamSet.priority`, cea mai mare prima, iar la egalitate se păstrează ordinea FIFO. Fără priorități sau dependențe, joburile rulează în ordinea adăugării, ca în upstream. Funcția jobului primește `JobGroup`-ul cozii, la fel ca handler-ele upstream.
- `Wait(handle)` adaugă un punct de așteptare pentru toate joburile trimise după el (upstream: `unk10.Join(aJob)`, transmis la fiecare `DispatchJob`).
- `Capture()` întoarce un handle comun pentru toate joburile neterminate ale cozii. După `Capture`, coada nu mai acceptă `Dispatch` sau `Wait`, ca în upstream: „ultima acțiune”.
- `SyncWait(handle)` rulează sincron joburile acestei cozi în ordinea dependențelor, până când handle-ul se termină, și întoarce starea lui. Dacă handle-ul rămâne blocat, aruncă `'SyncWait cannot complete'`. Asta se întâmplă când depinde de un job din altă coadă, care nu poate fi rulat de aici.
- `Stop()` anulează flush-ul planificat. Joburile în așteptare sunt abandonate, iar handle-urile lor devin `cancelled`.
- Erorile din joburi sunt trimise la `report(error)`, iar handle-ul jobului devine `failed`. Un job care returnează un Promise este tratat ca eșuat. Joburile care depind de un job eșuat sau anulat nu mai rulează: devin `failed`, cu eroarea `'Dependency failed'`, iar `report` nu este apelat pentru ele.
- După fiecare rundă de execuție (flush sau `SyncWait`), celelalte cozi sunt anunțate o singură dată, nu după fiecare job. Ele replanifică un flush doar dacă au joburi devenite rulabile. Fiecare coadă își prinde propriile erori (de exemplu un `schedule` care aruncă) și le trimite la propriul `report`. O eroare din coada altui plugin nu ajunge niciodată la reporterul cozii care a anunțat.
- Starea handle-urilor se evaluează iterativ, cu memorare per apel: un graf cu subgrafuri comune (de exemplu un DAG „romb” cu 40 de niveluri) costă liniar în numărul de noduri și muchii, iar un lanț de 20.000 de handle-uri nu mai depășește stiva. Stările finale `failed` se păstrează pe înregistrare definitiv, iar `done` până la următorul `Join`. Adâncimea grafului este limitată la 100.000 de niveluri (`limits.jobGraphDepth`). Depășirea aruncă `RangeError` chiar la `Join` sau `Dispatch`, nu într-un callback al planificatorului.
- `JobHandle()` creează un handle comun independent. `Join(other)` îl face să se termine doar după `other`. Ciclurile sunt refuzate. Un `Join` repetat cu același handle nu are efect, iar dependențele duplicate din `dependsOn` și `Wait` sunt eliminate.
- `JobGroup(params)` grupează mai multe cozi, iar `Capture()` pe grup acoperă toate cozile din el. `JobFamily(name)` numără dispecerizările și calculează hash-ul FNV-1a 32 al numelui, exact ca `JobFamily::hash`: upstream face `hash ^= *aText` pe un `char` MSVC cu semn, deci octeții UTF-8 ≥ 0x80 sunt extinși cu semn (`'ă'` → `0x5105c130`). Upstream se oprește la primul NUL, așa că numele care conțin U+0000 sunt respinse cu `TypeError`. `JobParamSet({priority})` stochează prioritatea. Semnificația câmpurilor `unk00`–`unk02` din upstream este necunoscută, deci prioritatea este o adaptare.
- `ParallelJobClosure({queue, count, batchSize, fn, finisher})` (sau `queue.DispatchParallel`) împarte intervalul în loturi `[k·b, min((k+1)·b, count))`, rulează `fn(index)` pentru fiecare index, o singură dată, și apelează `finisher(count)` după toate loturile. Loturile goale sunt sărite, ca în `HandleBatch`. Upstream lasă calculul pentru `batchSize = 0` în seama dispecerului motorului, iar regula aceea nu există în SDK. Regula noastră pentru `batchSize = 0` este `ceil(count / 16)`. Execuția este secvențială, nu paralelă. Dacă un lot eșuează, finisher-ul nu rulează.

## Stream-uri

| Tip | Clasificare | Comportament |
|---|---|---|
| `MemoryStream(bytes, name, mode)` | adaptat | Implementează interfața `BaseStream`: `ReadWrite(buffer, length)`, `Seek(offset, 'begin' \| 'current' \| 'end')`, `GetPointerPosition`/`Tell`, `GetLength`, `Flush` și `GetFileName`. Direcția (`IsReading`/`IsWriting`) se stabilește la creare. Implicit, stream-ul este de citire dacă primește octeți și de scriere dacă nu. Citirea după sfârșitul datelor aruncă `RangeError`. Un `Seek` în afara intervalului întoarce `false`. `Flush` nu face nimic pentru memorie și întoarce `true` |
| `createFileStreamFactory(fs, path, root, pluginId, limits)` | adaptat (doar server) | `fs` și `path` sunt injectate din `server-entry.js`, fără `require`. Se creează câte o fabrică pentru fiecare plugin. Fișierele stau în `<root>/<pluginId>`, unde id-ul trebuie să respecte `/^[a-z][a-z0-9_-]{0,63}$/` și nu poate fi nume de dispozitiv Windows. Astfel un plugin nu poate citi sau suprascrie stream-urile altuia. Cotele implicite per plugin sunt: 256 de fișiere (`maxFiles`), 64 MiB în total (`maxTotalBytes`) și 16 stream-uri de scriere deschise simultan (`maxOpenWriters`). Depășirea aruncă `RangeError` la `Open` sau la scriere (`Flush`/`Close`). `Close` închide stream-ul și eliberează locul de scriere chiar dacă scrierea finală eșuează, iar eroarea ajunge la apelant. Citirea deschide întâi descriptorul (cu `O_NOFOLLOW` acolo unde platforma îl are), verifică cu `fstat` același descriptor și citește din el. Pe Windows nu există `O_NOFOLLOW`, deci rămâne doar verificarea `lstat` de dinainte. `Open(nume, 'read' \| 'write')` acceptă doar nume de forma `/^[a-z0-9][a-z0-9_.-]{0,63}$/i`. Respinge `..`, căile absolute, separatoarele de cale, numele care se termină cu punct, numele de dispozitive Windows (`CON`, `NUL` etc.), link-urile simbolice (verificate cu `lstat`) și fișierele mai mari de 16 MiB. Scrierea se face în memorie, iar la `Flush`/`Close` octeții ajung într-un fișier temporar care apoi este redenumit, atomic, ca în `channel-files.js`. Un stream deschis pentru scriere pornește gol (trunchiere) |

Modulul nu are IO de motor. Pentru `DeferredDataBuffer` nu există o funcție documentată a gazdei, deci acel tip rămâne blocat.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.containers.DynArray` | adaptat | — |
| `sdk.containers.StaticArray` | adaptat | — |
| `sdk.containers.SortedArray` | adaptat | — |
| `sdk.containers.Span` | adaptat | — |
| `sdk.containers.HashMap` | adaptat | — |
| `sdk.containers.Map` | adaptat | SortedMap |
| `sdk.string.CString` | adaptat | — |
| `sdk.string.StringView` | adaptat | — |
| `sdk.buffer.RawBuffer` | adaptat | — |
| `sdk.buffer.DataBuffer` | adaptat | — |
| `sdk.buffer.SharedDataBuffer` | adaptat | — |
| `sdk.buffer.DeferredDataBuffer` | blocat | CyberMP nu documentează IO de motor; Load/LoadAsync/LoadCopyAsync aruncă |
| `sdk.buffer.BufferView` | adaptat | — |
| `sdk.callback.Callback` | adaptat | — |
| `sdk.sync.SpinLock` | adaptat | — |
| `sdk.sync.SharedSpinLock` | adaptat | — |
| `sdk.sync.Mutex` | adaptat | — |
| `sdk.sync.ScopedLock` | adaptat | — |
| `sdk.handle.Handle` | adaptat | — |
| `sdk.handle.WeakHandle` | adaptat | — |
| `sdk.mem.SharedPtr` | adaptat | — |
| `sdk.mem.UniquePtr` | adaptat | — |
| `sdk.jobs.JobQueue` | adaptat | secvențial, pe planificatorul documentat |
| `sdk.jobs.Primitives` | adaptat | — |
| `sdk.jobs.ParallelJobClosure` | adaptat | fără paralelism real |
| `sdk.io.MemoryStream` | adaptat | — |
| `sdk.io.FileStream` | adaptat | doar server, per plugin, cu cote |
