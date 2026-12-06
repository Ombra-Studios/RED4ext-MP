# Cataloage: clase native, layout-uri ale motorului, valori implicite TweakDB

Acoperă trei elemente din inventar, fiecare împărțit într-o parte adaptată și una blocată (tabelul [Acoperire](#acoperire)):

| Element | Fișiere | În SDK |
|---|---|---|
| `sdk.generated.Classes` | `tools/gen-native-classes.cjs` → `src/native-classes.js` (generat) | global `RED4extMPNativeClasses`, `sdk.nativeClasses` și căderea `sdk.rttiSystem` pe clasele motorului, **doar într-un build opt-in** (`RED4EXT_MP_NATIVE_CLASSES=1`) |
| `sdk.native.EngineLayouts` | `src/engine-layouts.js` | `sdk.engineLayouts` (ambele părți) |
| `sdk.tweakdb.FlatValues` | `src/engine-layouts.js` (`FlatValues`) | `sdk.engineLayouts.FlatValues` și `sdk.natives.TweakDB.GetDefaultFlatValue` |

Niciun element nu atinge memoria procesului. Tot ce produc aceste module este invizibil pentru motor. Singurele apeluri către gazdă sunt cele patru funcții globale de localizare din `Localization` (doar pe client, vezi mai jos).

## `sdk.generated.Classes`: catalogul claselor native

### Sursa și generatorul
`tools/gen-native-classes.cjs` citește ca **text** cele 10.189 de headere din `include/RED4ext/Scripting/Natives/Generated/**` ale RED4ext.SDK (MIT, vezi `docs/UPSTREAM-RED4ext-LICENSE.txt`). Nu compilează, nu execută și nu evaluează nimic din SDK. Este construit după modelul `tools/gen-native-enums.cjs` și reia de acolo `readCommit` și `writeAtomic`.

Headerele sunt scrise de `include/RED4ext/Dump/Reflection-inl.hpp`. Parserul inversează acel scriitor linie cu linie și **eșuează închis** (`fișier:linie: mesaj`, cod `NATIVE_CLASS_PARSE`) la orice linie pe care nu o recunoaște:

- **clasă**: `struct [__declspec(align(0x10)) ]Nume[ : Părinte]`, constantele `NAME` și `ALIAS`, câte o linie pe proprietate `<tip> <nume>; // <offset hex>[ -- <nume original>]` și `RED4EXT_ASSERT_SIZE(Nume, 0x..)` după corp;
- liniile de umplutură `uint8_t unkXX[0xSFÂRȘIT - 0xSTART]; // XX` nu sunt proprietăți reflectate și se sar (cu verificarea offsetului);
- când generatorul SDK a trebuit să facă un identificator valid, numele original din comentariul `-- <nume>` este cel păstrat (de exemplu `Min offset`);
- **bitfield**: `struct` fără `NAME`, cu linii `uintN_t <bit> : 1; // <index>`. Biții fără nume sunt scriși de SDK ca `b<index>` (`BitfieldFileDescriptor`) și devin `null`;
- **suprascrieri**: 82 de headere păstrează declarația generată într-un comentariu bloc, pentru că un tip scris de mână o înlocuiește (`Scripting/Natives/*.hpp`, de exemplu `Vector4`, `AICAgent`). Declarația comentată este cea analizată, iar dimensiunea ei trebuie să coincidă cu `RED4EXT_ASSERT_SIZE` din partea activă a headerului. Intrarea primește `override: true`;
- headerele cu `enum class` (1.098) aparțin lui `gen-native-enums.cjs` și sunt sărite. Un header care amestecă un enum cu un `struct` oprește generarea.

Numele motorului: pentru clase este constanta `NAME`, verificată față de regula `QualifiedType` a scriitorului (namespace-urile concatenate, de exemplu `game::ui::X` → `gameuiX`). Aceeași regulă dă numele tipurilor referite în proprietăți, împreună cu inversul tabelei `s_typeMap` din `TypeToString` (`float` → `Float`, `CString` → `String`, `ItemID` → `gameItemID` etc.).

Containerele folosesc grafia registrului local `sdk.rttiSystem` (`src/rtti-registry.js`): `array:T`, `handle:T`, `whandle:T`, `rRef:T`, `raRef:T`, `static:N,T`, `native:N,T`. `LegacySingleChannelCurve` devine `curveData:T`. Cele două locuri `RT_FixedArray` pe care SDK-ul nu le tratează păstrează numele motorului: `[3]inkTextureSlot` și `[5][6]Uint16`.

**Atenție:** `curveData:T` (și formele care îl conțin, de exemplu `native:16,curveData:HDRColor`), `[3]inkTextureSlot` și `[5][6]Uint16` sunt grafii ale motorului pe care registrul local **nu le recunoaște** încă: tiparele `COMPOUND`/`FIXED` din `src/rtti-registry.js` știu doar `array`, `handle`, `whandle`, `rRef`, `raRef`, `script_ref`, `static` și `native`. Până când registrul învață aceste grafii (pasul rămas, vezi mai jos), aceste nume de tip ale câmpurilor nu se rezolvă prin `sdk.rttiSystem`. Ele apar în 10 intrări din tabelul `T` (un test le numără).

Regenerare (verificată de test: rezultatul este identic octet cu octet cu fișierul din depozit):
```
node tools/gen-native-classes.cjs <cale-către-RED4ext.SDK> [--out src/native-classes.js]
```
Pentru commitul `1f1db1d73d1a809c959008273ad7738eacf9c1c5` (același ca la `native-enums.js`): 9.091 de tipuri (9.066 de clase, 25 de bitfield-uri), 19.064 de proprietăți, 2.966 de nume de tip distincte, 82 de suprascrieri.

### Formatul compact
Catalogul este un tabel leneș. Fiecare tip este un singur șir `nume|alias|părinte|dimensiune|flaguri|corp`, decodat abia la primul `get` și păstrat apoi în cache:

- numele sunt sortate și codate cu prefix comun (primul caracter, în baza 36, spune câte caractere se iau din numele anterior);
- aliasul de script este de obicei numele fără prefixul de namespace și se scrie atunci `=k` (aliasul este `nume.slice(k)`);
- părintele din catalog este un index (`~<baza 36>`). Un părinte din afara catalogului rămâne scris ca nume. Sunt doar patru asemenea părinți, toți tipuri de bază scrise de mână: `ISerializable`, `IScriptable`, `CGameEngine`, `BaseGameEngine`. Ierarhia lor este un tabel mic `X`, luat din headerele scrise de mână ale SDK-ului: `IScriptable : ISerializable` (`Scripting/IScriptable.hpp`), `ISerializable` rădăcină (`ISerializable.hpp`), `CGameEngine : BaseGameEngine : CBaseEngine`, `CBaseEngine` rădăcină (`GameEngine.hpp`). Generatorul se oprește dacă un părinte nu este nici în catalog, nici în `X`, sau dacă un nume din `X` apare și ca tip generat;
- tipurile proprietăților sunt indici într-un tabel comun `T`, ordonat după frecvență. `T` și `X` sunt înghețate (`Object.freeze`): catalogul este un singur obiect global, comun tuturor pluginurilor, iar rândurile se decodează leneș din `T`, deci un plugin nu trebuie să poată schimba tipurile văzute de celelalte.

Prima căutare decodează numele (aproximativ 18 ms în Node pentru 9.091 de rânduri). Încărcarea fișierului durează aproximativ 8 ms.

### API (global `RED4extMPNativeClasses`, `sdk.nativeClasses`)
- `count` și `source` (`{sdk, license, commit, headers, generator}`).
- `get(nume)`: întoarce un obiect înghețat `{name, kind: "class"|"bitfield", alias, parent, size, alignment, override, IsEngine: true, fields | bits}` sau `null`. Caută întâi numele motorului, apoi aliasul de script (`GameObject` → `gameObject`). Un nume care nu este șir aruncă `TypeError`.
  - `fields`: `{name, type, offset}`, doar proprietățile proprii, în ordinea offseturilor;
  - `bits`: 8 × `size` intrări, `null` pentru biții fără nume.
- `has(nume)` și `names()` (listă sortată, înghețată).
- `chain(nume)` întoarce lanțul de părinți, începând cu tipul însuși. Se oprește la primul părinte din afara catalogului.
- `isA(nume, bază)` acceptă și aliasuri. După ultimul părinte din catalog urmează tabelul `X` al bazelor scrise de mână, deci `isA("gamePuppet", "ISerializable")` este `true`, iar `isA(<clasă derivată din CGameEngine>, "CBaseEngine")` este `true`. Un `nume` necunoscut întoarce `false`. Un lanț stricat (ciclu, părinte extern absent din `X`) aruncă `Corrupt native class ...` în loc să răspundă `false`.
- `derived(nume)` întoarce copiii direcți.
- `fields(nume, inherited = true)` întoarce proprietățile moștenite urmate de cele proprii, ca `CClass::GetProperties` pe lanțul de părinți.
- `TypeOf(nume)` întoarce o vedere înghețată în forma `IType`/`CClass` a registrului local: `GetName`, `GetType` (2 = `Class`, 13 = `BitField`, din `RTTI/ERTTIType.hpp`), `GetTypeName` (`RT_Class`/`RT_BitField`), `GetComputedName`, `GetSize`, `GetAlignment`, `GetParent`, `IsA`, `GetProperty`, `GetProperties`, `IsEngine: true`. Bitfield-urile au în plus `GetBitName` și `GetBitByName`.
  - `Construct`, `Destruct`, `FromString`, `Unserialize`, `CreateInstance`, `ConstructCls`, `DestructCls` și, pe proprietăți, `GetValue`, `SetValue`, `GetValuePtr` **aruncă** `... unavailable: engine class metadata only (no process memory)`. Nu există instanțe ale motorului și nici succes fals.
- `types()` întoarce tabelul de nume de tip (pentru diagnostic). Tabelul este înghețat: o scriere aruncă `TypeError` în modul strict și este ignorată altfel, iar rândurile încă nedecodate rămân corecte.
- Tot ce întoarce API-ul este înghețat: obiectul catalogului, `names()`, `types()`, intrările `get`, câmpurile lor, listele `chain`/`derived`/`fields` și vederile `TypeOf`.

### Ce este informativ și ce lipsește
- Dimensiunea (`RED4EXT_ASSERT_SIZE`), alinierea (doar `0x10` este marcată de SDK, altfel `null`) și offseturile provin din build-ul jocului pe care a rulat dumperul SDK. Sunt **informative**: nu se verifică față de jocul care rulează și nu pot fi folosite pentru acces la memorie.
- Nu există flaguri RTTI, funcții, proprietăți scriptate sau proprietăți `inValueHolder`. Dumperul le omite.
- Dumperul mută uneori proprietăți în clasa părinte abstractă (`Reflection-inl.hpp`, a doua trecere). Catalogul păstrează datele exact cum le-a scris dumperul.
- Două proprietăți au un tip `Simple` al cărui nume conține `:` (`curves: ChannelCurve:Float` în `CEvaluatorColorMultiCurve` și în `CEvaluatorVectorMultiCurve`). Scriitorul a tăiat un prefix care nu era namespace cunoscut, deci numele motorului nu se poate reconstitui fără să fie ghicit. Aceste câmpuri au `type: null` și `headerType: "ChannelCurve:Float"`.
- Câteva nume originale de proprietăți conțin spații sau puncte (de exemplu `lookAtData.m_yawRef`). Ele sunt păstrate ca atare și nu ar trece de validarea numelor de membri a registrului local.

### Integrarea în v0.3.0

- `tools/build.cjs` include `native-classes.js` **doar** când build-ul rulează cu `RED4EXT_MP_NATIVE_CLASSES=1` (altă valoare decât `0`/`1` oprește build-ul), imediat după `native-enums.js`, în ambele bundle-uri. `runtimeSources(side, {nativeClasses: true})` dă aceeași listă pentru teste.
- `core.js`: `nativeClasses = typeof RED4extMPNativeClasses !== "undefined" ? RED4extMPNativeClasses : null`, transmis ca `createRttiRegistry({hashing, engineEnums, engineClasses: nativeClasses})`. Pluginurile primesc `sdk.nativeClasses` (sau `null`), iar `sdk.capabilities.nativeClasses` spune dacă este prezent.
- `sdk.rttiSystem` (`src/rtti-registry.js`) cade pe catalog doar în citiri: `GetType(nume)` după tipurile locale, `GetClass(nume)` (vederi cu `GetType() === 2`), `GetBitfield(nume)` (`GetType() === 13`) și `GetClassByScriptName(alias)`. Doar numele exacte ale motorului; `GetClass("GameObject")` rămâne `null`. Vederile au `IsEngine: true` și sunt doar pentru citire. `RegisterType` refuză numele unei clase a motorului (`Engine type name`), ca la enumerări.
- Clasele motorului **nu** participă la tipurile compuse: `GetType("handle:gameObject")` rămâne `null`, iar o proprietate locală nu poate avea tipul unei clase a motorului. Enumerarea `GetClasses` nu include clasele motorului.
- **Pas rămas:** registrul nu învață încă grafiile `curveData:T` (inclusiv `native:N,curveData:T`) și numele `RT_FixedArray` `[3]inkTextureSlot` / `[5][6]Uint16`. `GetProperty(...).GetType()` le întoarce ca text, dar o căutare a acestui text în `sdk.rttiSystem` întoarce `null`.
- În bundle-ul implicit (fără comutator), comportamentul este cel din v0.2.0: căutările de clase ale motorului întorc `null` ([RTTI-REGISTRY](RTTI-REGISTRY.md)).

### Dimensiune și bundle
| Fișier | Octeți | gzip -9 |
|---|---|---|
| `src/native-classes.js` (opt-in) | 757.615 | 236.782 |
| `src/engine-layouts.js` (mereu) | 19.345 | 6.323 |

Catalogul rămâne sub pragul de 1,5 MiB (un test verifică asta), dar ar dubla bundle-ul clientului. De aceea `native-classes.js` este opt-in: `native-classes.js` stă în `SHARED`, deci un build cu `RED4EXT_MP_NATIVE_CLASSES=1` mărește ambele bundle-uri: `client.js` are 1.479.356 de octeți (≈ 1,47 MB, ≈ 441 KB cu gzip -9), iar `server.js` 1.475.242 de octeți (≈ 1,47 MB), față de 721.741 și 717.627 de octeți (≈ 205 KB și ≈ 204 KB cu gzip -9) fără el. `engine-layouts.js` este mic și intră mereu în `SHARED`, înainte de `game-natives.js`.

## `sdk.native.EngineLayouts`: porturi de valori

`createEngineLayouts({hashing, side, mp, requireStage})` întoarce un obiect înghețat cu `capabilities`, tipurile de mai jos, `FlatValues`, `docs` și `forPlugin(entry, requireActive)`. Valorile pe 64 de biți sunt șiruri zecimale canonice, la fel ca în `sdk-values.js`. Pe client, `requireStage` este obligatoriu (`Invalid engine layouts wiring`).

| Tip (NativeTypes.hpp) | Port | Diferențe |
|---|---|---|
| `gamedataLocKeyWrapper` (`LocKey`) | `Create()` → `{primaryKey:"0"}`; un număr sau un bigint este cheie primară; un șir este cheie secundară → `FNV1a64` din `src/hashing.js` (NativeTypes-inl.hpp:101-114); `FromPrimaryKey`, `FromSecondaryKey`, `Equals` | un șir de cifre este tot cheie secundară, la fel ca supraîncărcarea `const char*`. Fără `FNV1a64`, cheile secundare aruncă `Hashing unavailable: FNV1a64` (`capabilities.secondaryLocKeys: false`) |
| `LocalizationString` | `{unk00: int64, unk08: șir}`: `Fields`, `Create`, `Equals` | sensul câmpurilor este necunoscut și upstream. Textul localizat se obține prin `Localization` |
| `MessageResourcePath`, `RuntimeEntityRef` | opace `{unk00: int64}`: `Fields`, `Create`, `Equals` | — |
| `CurvePoint`, `CurveBuffer`, `CurveData` | peste `ArrayBuffer` little-endian: antet de 0x10 (`size`, `alignment`, `pointsOffset`, `valuesOffset`), punctele `float` la 0x10, valorile la `AlignUp(0x10 + n·4, alignof(T))` | vezi mai jos |
| `ScriptRef<T>` | forma `{innerType, ref, hash}`; `ref` este o referință JS, niciodată un pointer | doar formă și `Equals` |
| `BlobSpan`, `BlobView` | `{data: Uint8Array \| null, size}`, vederi fără copiere peste octeți JS; `Bytes(blob)` | `size` ≤ lungimea datelor, ≤ 2^32−1 |

### `CurveData<T>`
- Tipurile valorilor sunt cele folosite de `CurveData<T>` în headerele generate: `Float`, `Vector2`, `Vector3`, `Vector4` (aliniere 4: tipurile scrise de mână nu au `__declspec(align)`) și `HDRColor` (aliniere 16). Altul aruncă `Unsupported curve value type`.
- `Resize(n)` urmează `CurveData::Resize`: punctele rămân, valorile se mută la noul offset, sloturile noi primesc `float()` / `T()`. Un `n < 1` este ignorat upstream; portul întoarce `false`.
- Limită a portului (upstream nu are): `n` este cel mult `CurveData.MaxPoints` = 1.048.576 (`0x100000`) de puncte. Un singur `Resize` alocă astfel cel mult `0x10 + n·(4 + 16)` octeți, adică aproximativ 20 MiB pentru `HDRColor`. Peste limită sau pentru un `n` care nu este întreg, `Resize` aruncă `Invalid curve size (at most 1048576 points)` și nu alocă nimic.
- `GetPoint(i)` în afara intervalului întoarce `{point: +Infinity, value: T()}`, exact ca upstream. `SetPoint` în afara intervalului este ignorat upstream (`void`); portul întoarce `false` în loc să ascundă situația.
- `GetCurve()` întoarce `null` pentru o curbă goală. Altfel întoarce antetul validat, `GetPoints()` (un `Float32Array` viu, ca `float*`) și `GetValues()` (copii înghețate).
- `CurveBuffer.Read(ab, tip)` învelește un buffer existent fără să-l copieze. `CurveData.FromBuffer(tip, ab, opts)` îl copiază. Ambele validează antetul (alinierea, offseturile și limitele) înainte de orice citire. Un buffer stricat după creare este respins la următorul acces.
- Câmpurile `name` (text CName), `interpolationType` și `linkType` (`int8`, `curve::EInterpolationType` / `ESegmentsLinkType`) se validează la scriere. `valueType` este doar pentru citire.
- Adaptare: un `ArrayBuffer` nou este plin de zerouri, pe când `RawBuffer::Initialize` lasă memoria neinițializată.

### `Localization`, prin `forPlugin(...)`
Funcțiile globale vanilla sunt apelate prin accesul generic documentat la nativele jocului: `mp.game.<Global>(...)` (https://docs.cyber.mp/reference/client/api/global/mpgame/, https://docs.cyber.mp/reference/client/working-with-game-natives/). Semnăturile sunt cele ale nativelor vanilla, așa cum le tipizează `@cybermp/client-types@2.7.1` în `out/game.d.ts` (`MpGlobals`, licență MIT; folosit doar ca referință, nu se generează nimic din el):

| Port | Funcția globală vanilla |
|---|---|
| `GetLocalizedText(key)` | `GetLocalizedText(textKey: script_ref<String>) -> String` |
| `GetLocalizedTextByKey(cname)` | `GetLocalizedTextByKey(hashKey: CName) -> String` |
| `GetLocalizedTextGenderDependent(key, isFemale)` | `GetLocalizedTextGanderDepened(...)` (grafia jocului) |
| `GetLocalizedTextGenderDependentByKey(cname, isFemale)` | `GetLocalizedTextGanderDepenedByKey(...)` |

- Fiecare apel verifică, în ordine: pluginul este activ (`requireActive`), partea este client (`Game natives are client-only`), etapa `onGameLoaded` a fost atinsă (aceeași poartă ca `ExecuteGlobalFunction`) și argumentele sunt valide (șir nevid de cel mult 512 caractere, `boolean`). Abia apoi este atinsă gazda.
- O funcție lipsă aruncă `CyberMP API unavailable: <nume>`, cu `docUrl`. Un rezultat care nu este șir aruncă `Unexpected result from <nume>`, iar un Promise aruncă `Async native result not supported`.
- `capabilities.localizedText` este `true` doar dacă toate cele patru funcții există pe client.
- Partea pură (`LocKey`, `CurveData`, `FlatValues` etc.) funcționează și pe server. În vederea pluginului, fiecare funcție cere un plugin activ. Modulul nu înregistrează nimic la gazdă, deci nu are curățări la descărcare.

### Partea care rămâne blocată
`BitSetDynamicBase` (nu are metode upstream; un port ar fi doar o formă goală) și `rend::RenderProxyTransform` (cere un port `WorldTransform`, care nu există încă).

## `sdk.tweakdb.FlatValues`

- **`GetDefaultFlatValue(numeTip)`, adaptat.** Motorul păstrează câte o valoare implicită pentru fiecare tip (`TweakDB::defaultValues`). Fără memoria procesului, portul răspunde dintr-un tabel static. Tabelul conține cele 13 tipuri acceptate de `AllocateFlatValue` (`TweakDB-inl.hpp`, `RED4EXT_TDB_FLAT_CASE`): `TweakDBID`, `Quaternion`, `EulerAngles`, `Vector3`, `Vector2`, `Color`, `gamedataLocKeyWrapper`, `raRef:CResource`, `CName`, `Bool`, `String`, `Float`, `Int32`, plus formele lor `array:` (26 de nume în `FlatValues.Types`).
  - Valorile sunt cele ale constructorilor impliciți din SDK: `Quaternion()` = `{i:0, j:0, k:0, r:1}` (`Scripting/Natives/Quaternion.hpp`), `Vector2/3()` = 0, `TweakDBID()` / `CName()` / `gamedataLocKeyWrapper()` / `ResourcePath()` = 0. `Color` și `EulerAngles` nu au constructor și sunt inițializate prin valoare (zerouri). Tablourile sunt goale.
  - Rezultatul este `{type, value}`, o copie nouă la fiecare apel. Un tip necunoscut întoarce `null`, ca `nullptr` upstream. Un argument care nu este șir aruncă `TypeError`.
  - Diferență: valorile reale din `defaultValues` ale jocului nu pot fi citite. Tabelul conține **valorile constructorilor din SDK, nu valorile din joc**. Nu există dovezi că harta motorului are exact aceste 26 de tipuri (de exemplu fiecare formă `array:`) și exact aceste valori; dacă jocul folosește alte tipuri sau alte valori implicite, tabelul nu le vede. „Adaptat” înseamnă aici un echivalent documentat, nu o paritate cu motorul.
- **`CreateFlatValue`, blocat.** Cere bufferul viu de flat-uri TweakDB (offset `tdb` în memoria procesului) și aruncă `TweakDB.CreateFlatValue unavailable: needs the live TweakDB flat buffer (process memory)`.

Integrare (v0.3.0): `core.js` transmite `FlatValues` la `createGameNatives({flatValues})`, deci `sdk.natives.TweakDB.GetDefaultFlatValue` folosește același tabel (pur, disponibil și pe server). `CreateFlatValue` rămâne blocat în ambele locuri.

## Acoperire

Elementele din [inventarul SDK](sdk-inventory.json) documentate aici (verificate de `tests/sdk-inventory.test.cjs`).

| Id | Clasificare | Observație |
|---|---|---|
| `sdk.native.EngineLayouts` | adaptat | `LocalizationString`, `gamedataLocKeyWrapper`, `MessageResourcePath`, `RuntimeEntityRef`, `CurvePoint`, `CurveBuffer`, `CurveData`, `ScriptRef`, `BlobSpan`, `BlobView`: porturi de valori fără pointeri ai motorului |
| `sdk.native.EngineLayouts.Unported` | blocat | `BitSetDynamicBase` (fără metode upstream), `RenderProxyTransform` (cere un port `WorldTransform`) |
| `sdk.generated.Classes` | adaptat | 9.091 de tipuri, doar metadate; dimensiuni și offseturi informative; opțional la build (`RED4EXT_MP_NATIVE_CLASSES=1`), altfel capabilitatea `nativeClasses` este falsă |
| `sdk.generated.Classes.Instances` | blocat | structurile C++ compilate cer memoria procesului; `Construct`/`CreateInstance`/`GetValue` aruncă |
| `sdk.tweakdb.FlatValues` | adaptat | `GetDefaultFlatValue`: valori ale constructorilor impliciți din SDK pentru 26 de tipuri, nu valorile din joc |
| `sdk.tweakdb.FlatValues.Create` | blocat | `CreateFlatValue` cere bufferul viu de flat-uri TweakDB |

## Teste
- `tests/native-classes.test.cjs`: formele de header (clasă, bitfield, suprascriere), inversul `TypeToString`, cazurile negative cu `fișier:linie`, generarea pe un SDK de test (duplicate, headere mixte, rânduri corupte), codarea compactă, tabelul din depozit (numere, verificări punctuale, părinți externi și tabelul `X`, câmpuri `type: null`), `isA` dincolo de primul părinte extern, înghețarea lui `types()` (o încercare de modificare eșuează și rândurile rămân corecte), reproducerea din clona upstream, încărcarea în bundle fără conflicte de nume și CLI-ul. Reproducerea folosește `RED4EXT_SDK_PATH` sau, altfel, o clonă `../RED4ext.SDK` lângă depozit; fără niciuna, testul este sărit.
- `tests/engine-layouts.test.cjs`: `LocKey` (vectori FNV-1a 64), tipurile opace, aranjamentul și regulile `CurveData`/`CurveBuffer` (inclusiv limita `MaxPoints`), `ScriptRef`/`Blob*`, tabelul `FlatValues`, `forPlugin` (plugin inactiv, server) și `Localization` cu gazdă simulată (etapă, argumente, rezultate greșite, funcții lipsă).
