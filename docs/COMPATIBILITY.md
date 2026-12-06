# Matrice de compatibilitate v0.1.10
| RED4ext v1 | RED4ext-MP | Status |
|---|---|---|
| Query, Supports, Main | contract JS, validare versiuni/dependențe/capabilități | adaptat |
| SemVer, FileVer | sdk.versions: create, parse, compare | port value-only |
| Sdk.runtime / PluginInfo.runtime | sdk.runtime este identificator CyberMP, nu versiunea jocului | parțial; versiunea executabilului nu este verificată |
| Logger | 24/24 metode, formatare comună pe server și client | subset `printf` pentru valori JavaScript |
| GameStates.Add | intrare, actualizare și ieșire în toate cele patru stări | sincronizare cu etapele observate ale clientului CyberMP |
| Hooking.Attach/Detach | metodă identificată prin clasă și nume, token per atașare | override înlocuibil în timpul sesiunii |
| Hooking bazat pe adresă | niciun apel echivalent | blocat |
| Scripts.Add | inventar build-time, fișiere și directoare declarate cu scripturi compilate | adaptat; nu compilator |
| Scripts.RegisterNeverRefType/MixedRefType | adnotări JS per plugin, interogabile | parțial; nu engine RTTI |
| TweakDB | toate cele 9 metode documentate JS | implementat în adaptor |
| RTTI lookup / Variant / hashes | GetSingleton, ToVariant, FromVariant și 6 hash helpers | subset |
| RTTI registru extensibil | sdk.rtti: structuri, funcții și metadata JS locale | adaptare locală; nu în motor |
| Serializarea valorilor | codec JSON tipizat, hash-uri 64-bit zecimale | implementat pentru subset |
| EntityID / netId | sdk.entities, adaptor mp.network și colecții server | implementat în adaptor; depinde de streaming |
| C++ RTTI extensibil / pointers / allocator | niciun apel echivalent la nivel de motor | blocat |
| DLL loader / binar C++ | plugin JS portat | incompatibil |
| Asset pipeline | manifest CyberMP generat la build | implementat |
| Diagnostic local | capabilități detectate, etape și erori | implementat |
| Verificare build | inventar SHA-256 | implementat |
| Scan mod | raport JSON offline | euristică |
| Componente entități | sdk.ecs pe server, durată de viață legată de spawn și despawn | extensie MP |
| Stare persistentă | canale de server cu persist: true, snapshot JSON local și restaurare la restart | extensie MP |
| Plugin State Replication | sdk.state: server authoritative, snapshot/delta prin RPC | extensie MP |
| Local Typed Events | sdk.events, dependențe explicite | extensie MP |
| Migration CLI | raport și scaffold JS dezactivat | asistat, nu conversie automată |

Bridge: status și RPC explicit înregistrate în ambele direcții, limită 5 solicitări/s/client, pending limit, timeout și verificarea player.id. Nicio funcție native nu este expusă prin rețea.

Modulele sunt construite static din plugins.json; serviciile locale și RPC-urile personalizate nu reproduc ABI-ul C++.

SemVer: CompareSemVer păstrează ordinea numerică a enumului RED4ext (NONE=0, ALPHA=1, BETA=2, RC=3), iar CompareRelease folosește precedența convențională în care release stabil este după prerelease; intervalele de dependențe folosesc CompareRelease. Sunt acceptate doar alpha/beta/rc.N, în limitele câmpurilor RED4ext. FileVer este un tip valoare, nu citește versiunea executabilului.

## Formatarea mesajelor de log

Cele șase niveluri sunt `Trace`, `Debug`, `Info`, `Warn`, `Error` și `Critical`. Variantele simple și `W` scriu mesajul literal. Variantele `F` și `WF` acceptă următoarele formate.

| Valoare | Formate | Comportament |
|---|---|---|
| Întreg | `d i u o x X` | Lățimi Windows pe 64 de biți. `hh` folosește 8 biți, `h` 16, implicit și `l/I32` folosesc 32, iar `ll/I64/j/z/t/I` folosesc 64. |
| Număr real | `f F e E g G` | Valoare JS `Number`, separator zecimal punct, rotunjire la cel mai apropiat rezultat cu ultima cifră pară în caz de egalitate. Precizia implicită este 6. |
| Text | `s S c C` | Șir JS sau, pentru caractere, un punct de cod Unicode. Lățimea și precizia șirurilor se măsoară în unități UTF-16. |
| Procent literal | `%%` | Scrie un singur semn procent. |

Sunt disponibile steagurile `-`, `+`, spațiu, `0` și `#`, lățimea câmpului, precizia și parametrii dinamici `*`. O lățime negativă aliniază la stânga. O precizie dinamică negativă folosește valoarea implicită. Limita pe câmp este 4096 pentru lățime și precizia textului sau a întregilor, respectiv 100 pentru precizia numerelor reale.

Pentru valori întregi, adaptorul acceptă un `Number` întreg sigur, un `BigInt` sau un șir zecimal de cel mult 20 de cifre. Tipurile și dimensiunile invalide produc o eroare înainte de emiterea mesajului. La upgrade de la v0.1.7, folosește `%s` pentru text arbitrar și `%.0f` pentru valori reale rotunjite la întreg.

Directivele necunoscute, inclusiv `%a`, `%p`, `%n` și formele poziționale precum `%2$d`, rămân în mesaj ca text și nu consumă argumente. Dacă lipsesc argumente, directiva incompletă rămâne literală. Variantele `W` și `WF` folosesc șirurile Unicode din JavaScript.

## Stările jocului pe client

Într-un plugin, folosește constantele din `sdk.gameStates.Type`. Înregistrează stările în `Main` la încărcare. Pluginurile care cer actualizări în timpul inițializării sau în `Running` au nevoie de capabilitatea `runningTicks`. Toate callback-urile din `GameStates.Add` sunt sincrone și primesc zero argumente.

| Stare | Intrare | Cum rulează `OnUpdate` | Ieșire |
|---|---|---|---|
| `BaseInitialization` (0) | `onTweak` | O dată la intrare. Dacă întoarce `false`, continuă la fiecare tick cât timp starea este activă. | La următoarea etapă observată sau la oprire. |
| `Initialization` (1) | `onInit` | Aceleași reguli. `true` sau lipsa unui rezultat încheie actualizările pentru înregistrarea respectivă. | La `onGameLoaded` sau la oprire. |
| `Running` (2) | Prima notificare `onGameLoaded` din viața resursei | La fiecare tick. Valoarea returnată este ignorată. | La oprirea resursei. |
| `Shutdown` (3) | La oprire, după ieșirea din stările active | Un singur apel. Dacă întoarce `false`, apare un diagnostic pentru `Shutdown.OnUpdate`. | Imediat, înainte de descărcarea pluginurilor. |

La restart cu lumea deja încărcată, adaptorul livrează doar etapele anunțate de CyberMP. Notificările duplicate sau mai vechi decât etapa curentă sunt ignorate. O inițializare care cere încă un tick se încheie la următoarea etapă transmisă de gazdă. Callback-urile nu pot amâna pornirea motorului.

La upgrade de la v0.1.8, mută în `OnEnter` și operațiile care trebuie executate imediat după inițializarea timpurie. `OnExit` se execută acum la trecerea dintre etape. La oprire, toate stările active primesc `OnExit`, urmează `Shutdown`, apoi `Main(Unload)`. În timpul opririi poți scrie loguri și elibera resurse păstrate de plugin. Apelurile SDK care cer un plugin activ se închid la începutul opririi. Erorile apar în exportul `getDiagnostics().errors`, cu ID-ul pluginului și numele callback-ului.

[Etapele clientului CyberMP](https://docs.cyber.mp/guides/client/lifecycle/) · [Contractul GameState din RED4ext](https://github.com/WopsS/RED4ext.SDK/blob/master/include/RED4ext/Api/v1/GameState.hpp).

## Înlocuirea unui override

Fiecare pereche clasă–metodă acceptă un singur override activ al adaptorului. Numele complet al metodei include sufixul de semnătură pentru o supraîncărcare. Pluginul care a primit tokenul poate elibera metoda, apoi orice plugin de client o poate prelua.

Următorul fragment se execută în `Main`, la încărcare. Un alt cod din același plugin poate apela ulterior `seteazaJurnalizarea(true)` sau `seteazaJurnalizarea(false)` în timpul sesiunii.

```js
let token;
function seteazaJurnalizarea(activa) {
  if (token) {
    sdk.hooking.Detach(handle, token);
    token = undefined;
  }
  if (activa) {
    token = sdk.hooking.Override("PlayerPuppet", "OnDeath", (_self, event, next) => {
      sdk.logger.Info(handle, "PlayerPuppet.OnDeath");
      return next(event);
    });
  }
}
seteazaJurnalizarea(true);
```

- Înainte de `onInit`, `Detach` anulează înregistrarea în așteptare. După instalare, înregistrarea CyberMP continuă să trimită apelurile la următorul override sau la metoda jocului când locul este liber. O reatașare folosește aceeași înregistrare și păstrează poziția ei în lanț.
- Semnătura documentată pentru o metodă de instanță este `(self, ...argumente, wrappedMethod)`. Continuarea primește argumentele metodei, iar CyberMP păstrează instanța. Rezultatele și valorile `out` sunt transmise așa cum le returnează continuarea.
- Tokenul este opac și aparține pluginului și instanței curente a resursei. Un token expirat sau al altui plugin produce `false` la `Detach`. La oprirea resursei, adaptorul dezactivează toate callback-urile.
- Observatorii `before` și `after` păstrează ordinea individuală de înregistrare la CyberMP. După instalare, un observator detașat rămâne inactiv la gazdă. Refolosirea aceleiași înregistrări se aplică override-urilor.
- Un override este sincron. Dacă aruncă o excepție după ce a apelat continuarea, eroarea ajunge în diagnostic și se propagă către gazdă. Adaptorul nu repetă apelul.

[Ghid CyberMP pentru override-uri](https://docs.cyber.mp/guides/client/overrides/) · [Semnătura JavaScript](https://docs.cyber.mp/reference/client/api/global/overridefunction/).
