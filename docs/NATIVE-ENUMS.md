## Enumerări native generate (RED4ext.SDK)

`src/native-enums.js` conține valorile tuturor enumerărilor `enum class` din
`include/RED4ext/Scripting/Natives/Generated/**` ale RED4ext.SDK, ca date JS înghețate.
Fișierul este **generat**; nu se editează manual. Clasificare: `sdk.generated.Enums` — real
(valorile sunt constante statice din headerele SDK, reproduse exact).

### Ce se exportă și ce nu
- Se exportă doar enumerările: numele motorului (RTTI), tipul subiacent (dimensiune, semn),
  aliasurile `using` și membrii în ordinea declarării.
- Clasele și structurile generate sunt tratate separat, în [CATALOGS](CATALOGS.md): metadatele lor
  (nume, părinți, câmpuri, dimensiuni informative) sunt un catalog opt-in la build, iar instanțele și
  layout-ul în memorie rămân blocate (nu există acces la memoria procesului).
- Numele membrilor sunt identificatorii C++ din SDK (de ex. `_480x270`), care pot diferi de
  numele afișate de scripturi când generatorul SDK a trebuit să-i facă identificatori valizi.

### API (global `RED4extMPNativeEnums`)
- `count` — numărul de enumerări (1098 pentru commitul de mai jos).
- `get(name)` — obiect înghețat `{name, type, size, signed, aliases, members}` sau `null`.
  Caută întâi numele motorului, apoi aliasurile (de ex. `DMGPipelineType`). Membrii sunt
  decodați leneș la primul `get` și păstrați în cache.
- `has(name)`, `names()` (listă sortată, înghețată), `valueOf(enum, membru)`,
  `valueName(enum, valoare)` — întoarce primul membru declarat cu acea valoare.
- Valorile sunt `number`; valorile pe 64 de biți în afara intervalului sigur (2^53) ar fi
  șiruri zecimale. În SDK-ul actual tipurile folosite sunt doar `int8_t`, `int16_t`, `int32_t`.
- Un nume care nu este șir aruncă `TypeError`; un nume necunoscut întoarce `null`.
- `source` — `{sdk, license, commit, headers, generator}`.

### Regula numelui motorului
Headerele SDK pun tipurile în `RED4ext::<ns...>::<Nume>` și emit
`using <ns concatenate><Nume> = <ns...>::<Nume>;` (de ex. `AI::action::ParamsPackageTypes`
→ `AIactionParamsPackageTypes`, `game::DamageListenerPipelineType` →
`gameDamageListenerPipelineType`). Enumerările direct în `RED4ext` își păstrează numele.
Generatorul verifică regula pe fiecare header și eșuează dacă aliasul lipsește. Celelalte
linii `using` sunt aliasuri de script. O constantă `static constexpr const char* NAME` la
nivel de namespace ar avea prioritate; în SDK-ul actual nu există niciuna pentru enumerări.

### Regenerare
```
node tools/gen-native-enums.cjs <cale-către-RED4ext.SDK> [--out src/native-enums.js]
```
- Citește doar text (`.hpp`); nu compilează și nu execută nimic din SDK. Ignoră legăturile
  simbolice (lstat), maximum 20000 de fișiere și 2 MiB per fișier.
- Expresii acceptate: zecimal, hex, negativ, increment implicit, referințe la membri anteriori,
  `| & ^ << >> + - ~` și paranteze, evaluate cu BigInt fără `eval`/`Function`. Orice altceva
  oprește generatorul cu `fișier:linie`. Valorile în afara tipului subiacent sunt erori.
- Verifică inventarul: numărul de enumerări extrase trebuie să fie egal cu numărul de headere
  care conțin `enum class` (scanare separată pe text). La nepotrivire afișează fișierele și
  nu scrie nimic.
- Ieșirea este deterministă (sortată după nume) și scrisă prin fișier temporar + redenumire.
  Commitul upstream este citit din `.git/HEAD` ca text (fără a rula git).

### Rezultatul generării curente
- RED4ext.SDK commit `1f1db1d73d1a809c959008273ad7738eacf9c1c5`
- 10189 headere scanate, 1098 cu `enum class`, 1098 enumerări, 11184 membri
- `src/native-enums.js`: 217835 octeți (~213 KB), sub bugetul de 700 KB, deci codarea
  compactă de bază este suficientă: `[nume, tip, aliasuri|0, "A,B,C", valori]`, unde
  `valori` este un număr (secvență continuă de la acea valoare), un tablou cu prima valoare
  absolută urmată de diferențe, sau `["s", ...]` cu valori absolute (șiruri pentru 64 de biți).

### Integrare
Datele nu depind de partea client/server și nu apelează niciun API gazdă CyberMP. Fișierul
are o singură declarație de nivel superior și poate fi concatenat de `tools/build.cjs` în
pachetul client (cel mai probabil) sau în ambele, după buget.

### Licență și atribuire
Valorile provin din RED4ext.SDK, licență MIT, Copyright (c) 2020 - present Octavian Dima.
Textul licenței: `docs/UPSTREAM-RED4ext-LICENSE.txt`. Antetul fișierului generat păstrează
atribuirea și commitul sursă.

### Teste
`node --test tests/native-enums.test.cjs` — teste unitare ale generatorului pe headere fixture
(incrementări implicite, hex, negative, combinații OR/shift, 64 de biți, erori cu
`fișier:linie`, determinism, inventar, commit) și verificarea tabelului generat față de
valorile citite direct din headerele upstream (testul este omis cu mesaj dacă clona lipsește;
calea se poate da prin `RED4EXT_SDK_PATH`).

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.generated.Enums` | real | 1098 de enumerări |
