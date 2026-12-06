# Sistem RTTI local (`sdk.rttiSystem`)

`src/rtti-registry.js` oferă o fațadă cu forma `CRTTISystem` din RED4ext.SDK. Este un registru
JavaScript **local**, păstrat în memoria runtime-ului RED4ext-MP. Este **invizibil pentru motor**:
nimic din ce se înregistrează aici nu ajunge în RTTI-ul REDengine, în Redscript sau în CET.
Modulul nu face niciun apel către gazda CyberMP și nu citește memoria procesului.

Registrul este diferit de `sdk.rtti` (registrul de valori de transport din `core.js`, documentat
în `docs/TYPED-RTTI.md`). `sdk.rtti` rămâne neschimbat. `core.js` creează un singur registru per
runtime și îl expune fiecărui plugin ca `sdk.rttiSystem`.

## De ce căutările de tipuri ale motorului întorc `null`

`CRTTISystem::Get()` din upstream întoarce singletonul motorului, citit prin relocări de adrese.
RED4ext-MP nu are ABI binar și nu are acces la memorie, deci singletonul nu poate fi atins. Aici
`Get()` întoarce fațada locală. Tipurile motorului (de exemplu `gameObject` sau `PlayerPuppet`)
nu pot fi enumerate, iar `GetType`, `GetClass` și `GetFunction` întorc `null` pentru ele, la fel
cum upstream întoarce `nullptr` pentru un nume necunoscut. Singura excepție sunt enumerările
motorului, din tabelul generat (`engineEnums`, injectat de `core.js` din `RED4extMPNativeEnums`). Ele sunt doar
pentru citire (`IsEngine: true`), iar valorile lor sunt exacte: `actualSize` este lățimea reală
(`size` din tabel, de exemplu 1 pentru `int8_t`), iar `signed` impune intervalul exact al tipului C.
Un enum `int8_t` respinge deci 200 sau 1000. O intrare cu lățime necunoscută sau contradictorie
nu este ghicită: `GetEnum` întoarce `null` pentru ea.

Din v0.3.0 există o a doua excepție, **doar într-un build opt-in** (`RED4EXT_MP_NATIVE_CLASSES=1`, vezi
[CATALOGS](CATALOGS.md)): metadatele claselor și bitfield-urilor generate (`engineClasses`, din
`RED4extMPNativeClasses`). `GetType`, `GetClass`, `GetBitfield` și `GetClassByScriptName` (după alias)
întorc atunci vederi înghețate cu `IsEngine: true`; `Construct`, `CreateInstance` și `GetValue` aruncă.
Clasele motorului nu intră în tipurile compuse (`handle:gameObject` rămâne `null`) și nu pot fi
înregistrate local (`Engine type name`). În bundle-ul implicit, căutările claselor motorului întorc `null`, ca înainte.

Expunerea unei funcții locale către Redscript nu se face aici. Ea trece prin pachetul
`game-natives` și prin suprascrierile documentate
(https://docs.cyber.mp/guides/client/overrides/).

## Creare și ciclu de viață

```js
// core.js (createRuntime / start):
const registry = createRttiRegistry({hashing, engineEnums});
const rtti = registry.forPlugin(entry, requireActive, {report});   // în makeSdk, pentru fiecare plugin
// ... loader.loadAll: Main(Load) pentru toate pluginurile ...
registry.seal();      // rulează apelurile de înregistrare, apoi pe cele post-înregistrare
// ... abia apoi stările de joc ale serverului / etapele CyberMP ale clientului ...
```

- `hashing` este obiectul `RED4extMPHashing`. Se folosește `CName.Hash(nume)`, cu semantica
  CName (`"None"` are hash-ul 0). Dacă lipsește, se folosește `FNV1a64(nume)`. Fără niciuna,
  `GetFunctionByHash` aruncă `CName hashing unavailable`.
- `engineEnums` este obiectul `RED4extMPNativeEnums`, cu `get(nume)` și opțional `names()`.
- Numele tipurilor sunt globale, ca în upstream. Al doilea plugin care încearcă același nume
  primește eroarea `Type already registered by <owner>`.
- Tot ce înregistrează un plugin se șterge la unload, prin `entry.cleanups`: tipuri, funcții,
  nume de script, listeneri și apeluri care nu au rulat încă.
- Un tip al altui plugin poate fi folosit ca părinte, ca tip de proprietate sau ca tip de
  parametru numai dacă pluginul a declarat dependența (`Undeclared type dependency`).
- Aceeași regulă se aplică la folosire, din partea apelantului: un plugin poate *vedea* tipurile
  și funcțiile altor pluginuri (`GetClass`, `GetFunction`, `GetGlobalFunctions` etc.), dar fără
  dependența declarată nu poate executa funcțiile lor (`Execute` aruncă
  `Undeclared function dependency: <owner>`) și nu poate crea, inițializa sau distruge instanțe ale
  claselor lor (`CreateInstance`, `ConstructCls`, `Construct`, `InitializeProperties`,
  `DestructCls`, `Destruct`, `FromString`, `Unserialize`, inclusiv prin tipuri compuse precum
  `array:T` sau `handle:T` și prin `GetInnerType()`), cu eroarea `Undeclared type dependency`.
  O subclasă aleasă prin câmpul `$type` la `Unserialize`/`FromString` cere și ea dependența
  apelantului de proprietarul subclasei. Este aceeași regulă ca la `services.call` din `core.js`.
- O instanță păstrează vederea pluginului care a creat-o: `GetType()` și `GetNativeType()` nu dau
  altui plugin o fațadă fără verificări.
- `registry.system` este fațada doar pentru citire, fără plugin. Metodele care modifică ceva
  aruncă `Plugin RTTI facade required`.
- Vederile obținute printr-un plugin (clase, proprietăți, funcții) verifică la fiecare apel că
  pluginul care apelează este încă activ. O vedere păstrată după unload aruncă eroarea
  `requireActive` și nu mai poate crea instanțe, scrie proprietăți sau executa funcții.

## Corespondența cu `CRTTISystem`

| Upstream (RED4ext.SDK) | RED4ext-MP | Observații |
|---|---|---|
| `CRTTISystem::Get()` | `Get()` | Întoarce fațada locală. |
| `GetType(CName)` | `GetType(nume)` | Include tipurile fundamentale, tipurile locale, tipurile compuse și enumerările motorului. |
| `GetTypeByAsyncId(id)` | `GetTypeByAsyncId(id)` | ID-ul async este ID-ul de înregistrare. Nu are nevoie de hashing. |
| `GetClass` / `GetClassByScriptName` | la fel | Doar clase locale. |
| `GetEnum` / `GetEnumByScriptName` / `GetBitfield` | la fel | Enumerările motorului sunt incluse dacă există tabelul. |
| `GetFunction` / `GetFunctionByHash` | la fel | Hash-ul este CName (FNV-1a 64), primit ca șir zecimal. |
| `GetNativeTypes`, `GetClasses`, `GetDerivedClasses` | la fel | Întorc array-uri noi. `GetDerivedClasses` întoarce toți descendenții, fără bază. |
| `GetEnums(..., scriptedOnly)`, `GetBitfields` | la fel | Cu `{includeEngine:true}`, `GetEnums` adaugă și enumerările motorului. |
| `GetGlobalFunctions`, `GetClassFunctions` | la fel | `GetClassFunctions(cls?)` poate filtra după o clasă. |
| `RegisterType(type, asyncId)` / `UnregisterType` | `RegisterType(descriptor, asyncId?)` | Primește un descriptor `class`, `enum` sau `bitfield`. |
| `RegisterFunction` / `UnregisterFunction` | la fel | Funcții globale locale, cu semnătură tipizată. |
| `AddRegisterCallback` / `AddPostRegisterCallback` | la fel | Rulează la `seal()`, în două faze, în ordinea înregistrării. |
| `RTTIRegistrator::Add` / `GetNextId` | `RTTIRegistrator.Add` / `GetNextId` | ID-urile cresc monoton și nu se refolosesc. Un ID rezervat poate fi folosit în `RegisterType` doar de pluginul care l-a rezervat. |
| `RegisterScriptName`, `Convert*Name` | la fel | Tabel de aliasuri în ambele sensuri. Un nume nemapat rămâne neschimbat. |
| `TTypedClass<T>` | `DefineClass(nume, spec)` | Clasă construită dintr-o schemă, cu metode tipizate. |
| `Dump::Reflection` | `Dump.ToJSON`, `Dump.ToDTS`, `Dump.SanitizeName` | Sanitizatorul este portat din `Dump/Reflection-inl.hpp`; ca în `std::regex` pe octeți, doar spațiile ASCII sunt înlocuite. `ToDTS` aruncă eroare dacă două nume diferite devin același identificator după sanitizare. |

## Tipuri

- **Fundamentale:** `Bool`, `Int8`, `Uint8`, `Int16`, `Uint16`, `Int32`, `Uint32`, `Int64`,
  `Uint64`, `Float`, `Double`.
- **Simple:** `String`, `TweakDBID`.
- **Nume:** `CName`.
- Valorile pe 64 de biți și hash-urile sunt șiruri zecimale canonice, ca în `sdk.rtti`.
- `ResRef`, `NodeRef` și `LocalizationString` nu sunt înregistrate. Numele lor nu sunt nume RTTI
  native.
- **Compuse:** se creează la cerere, după nume, și pot fi imbricate pe cel mult 8 niveluri:
  - `array:T`;
  - `static:N,T` (cel mult N elemente);
  - `native:N,T` (exact N elemente);
  - `handle:T` și `whandle:T` (doar pentru clase);
  - `rRef:T` și `raRef:T` (hash zecimal de resursă);
  - `script_ref:T` (valoare sau `null`).

  Prefixele `array:`, `raRef:` și `script_ref:` apar în sursele SDK. Celelalte urmează
  convenția de nume a motorului.
- `GetComputedName()` întoarce `"script_ref:" + nume`, ca în `rtti::IType::GetComputedName`.
- `GetSize()` și `GetAlignment()` întorc `null`, pentru că nu există un layout binar.
- `IsEqual` compară valorile în profunzime, după tip. Handle-urile se compară după identitate.
- `Assign` copiază proprietățile pentru clase. Pentru celelalte tipuri întoarce o copie
  validată.
- `ToString` și `FromString`:
  - pentru enumerări folosesc numele membrului;
  - pentru bitfield-uri folosesc numele biților, separate prin `|`. Dacă valoarea are biți
    setați fără nume, `ToString` aruncă `Unnamed bits set`, ca să nu piardă date;
  - pentru tipurile compuse și pentru clase folosesc JSON.
- `Serialize` și `Unserialize` produc și citesc valori sigure pentru JSON. Instanțele poartă
  câmpul `$type`.
- `Destruct(value)` distruge doar o instanță locală vie a acelui tip de clasă (sau a unei
  subclase) și întoarce `true`. Pentru orice altă valoare, sau apelat pe un tip care nu este
  clasă, nu face nimic și întoarce `false`.

## Clase, proprietăți și instanțe

- `CreateInstance(initial)` (alias `ConstructCls`) creează un obiect sigilat. Proprietățile
  pornesc de la `Construct()` al tipului lor, apoi primesc valorile din `initial`, care sunt
  validate.
- Orice atribuire (`inst.x = v`) este validată.
- Array-urile sunt copii înghețate. Pentru a schimba un array, atribuie un array nou.
- O clasă abstractă aruncă eroare la instanțiere.
- Instanțele au metodele `IScriptable`: `GetType`, `GetNativeType`, `GetClassName`, `IsA`,
  `CanBeDestructed`, `AddRef`, `Release` și `GetRefCount`. Numărarea referințelor este doar
  contabilă.
- `DestructCls` marchează instanța ca distrusă și anunță listenerii (`create` și `destroy`)
  clasei și ai claselor-părinte.
- `CProperty`:
  - accesul se face după nume, nu după offset, iar `valueOffset` este `null`;
  - `GetValuePtr` aruncă `Raw property pointers unavailable`;
  - un prefix `m_` din numele proprietății este eliminat, ca în constructorul upstream.
- `ClearScriptedData()` elimină proprietățile marcate `isScripted` și funcțiile care nu sunt
  native. Funcționează doar pentru pluginul proprietar.
- `CClass.GetFunction` caută întâi funcțiile statice, apoi pe cele membre, apoi în părinte, ca
  în `RTTITypes-inl.hpp`.

## Funcții

- Implementarea trebuie să fie sincronă. Funcțiile `async` și generatoarele sunt respinse la
  înregistrare.
  Dacă rezultatul este un Promise, apelul aruncă `Async function not supported`.
- `Execute` verifică numărul argumentelor și tipul fiecăruia.
- Parametrii opționali care lipsesc primesc valoarea implicită a tipului lor.
- Funcțiile cu parametri `out` întorc `[rezultat, out1, ...]`, aceeași convenție ca la
  suprascrierile documentate.
- Funcțiile membre primesc `(self, ...args)`.
- `AddParam` și `SetReturnType` întorc `false` pentru un tip necunoscut, ca în
  `Functions-inl.hpp`.

## Apeluri de înregistrare

`core.js` apelează `seal()` o singură dată în `start()`, după ce `Main(Load)` a rulat pentru toate
pluginurile și înainte de stările de joc ale serverului și de abonarea la etapele CyberMP ale
clientului (în upstream, motorul rulează aceste apeluri la inițializarea RTTI, după încărcarea
pluginurilor).

1. Rulează toate apelurile de înregistrare, în ordinea în care au fost adăugate.
2. Rulează toate apelurile post-înregistrare, în aceeași ordine.

Fiecare apel rulează exact o dată. Erorile sunt raportate prin `report` din `core.js` (fazele
`RTTIRegister` și `RTTIPostRegister`, vizibile în `diagnostics().errors` și în jurnalul de defecte)
și nu opresc celelalte apeluri. Apelurile unui plugin al cărui `Main(Load)` a eșuat sunt șterse la
descărcarea lui și nu rulează. Dacă `start()` eșuează în modul strict, `seal()` nu mai este apelat.
Un apel adăugat după `seal()` rulează imediat. Un al doilea `seal()` aruncă eroare, iar `clear()`
(la `resourceStop`) resetează starea.

## Limite

- Cel mult 2048 de tipuri locale și 2048 de funcții.
- Cel mult 256 de proprietăți pe clasă și 32 de parametri pe funcție.
- Cel mult 8 niveluri de tipuri compuse și 4096 de elemente pe array.
- Numele trebuie să respecte `^[A-Za-z_][A-Za-z0-9_.]{0,127}$`. Numele din `Object.prototype`
  sunt rezervate.
- O proprietate nu poate conține, după valoare, propria clasă sau o clasă abstractă.
- Imbricarea după valoare (clasă în clasă, array-uri) are cel mult 64 de niveluri, limita folosită
  de validare și de `Serialize`/`Unserialize`. O clasă mai adâncă este respinsă la înregistrare.
- Cache-ul de tipuri compuse păstrează cel mult `types × 4` intrări. Peste limită, tipul se
  construiește la fiecare căutare și nu este reținut.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.rtti.Get` | adaptat | fațada locală, nu singletonul motorului |
| `sdk.rtti.TypeLookup` | adaptat | tipurile motorului întorc null, cu excepția enumerărilor și, în build-ul opt-in, a vederilor de metadate ale claselor |
| `sdk.rtti.FunctionLookup` | adaptat | — |
| `sdk.rtti.Enumeration` | adaptat | — |
| `sdk.rtti.RegisterType` | adaptat | invizibil pentru motor |
| `sdk.rtti.RegisterFunction` | adaptat | — |
| `sdk.rtti.Callbacks` | adaptat | — |
| `sdk.rtti.RTTIRegistrator` | adaptat | — |
| `sdk.rtti.ScriptNames` | adaptat | — |
| `sdk.rtti.IType` | adaptat | fără layout binar |
| `sdk.rtti.CClass` | adaptat | — |
| `sdk.rtti.CEnum` | adaptat | — |
| `sdk.rtti.CBitfield` | adaptat | — |
| `sdk.rtti.CompoundTypes` | adaptat | — |
| `sdk.rtti.CProperty` | adaptat | acces după nume, fără pointeri |
| `sdk.rtti.CBaseFunction` | adaptat | — |
| `sdk.rtti.IScriptable` | adaptat | numărare de referințe doar contabilă |
| `sdk.rtti.TTypedClass` | adaptat | DefineClass |
| `sdk.rtti.Dump` | adaptat | ToJSON/ToDTS; sanitizatorul este portat exact |
