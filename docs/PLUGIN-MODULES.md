# Module, servicii și RPC v0.1.3

## Organizare
```text
plugins/
  demo/
    server.js
    client.js
plugins.json
assets.json
src/
resources/red4ext_mp/
sdk/
```

Un modul este o expresie JS care returnează obiectul Query / Supports / Main, ca în demo. Nu adăuga semicolon după expresia exterioară. Nu sunt suportate importuri dinamice sau încărcarea pluginurilor la cererea clientului. Adaugă manifestul și rulează npm run build.

```json
{
  "server": [
    {"path":"plugins/demo/server.js","config":{"message":"Hello"}}
  ],
  "client": [
    {"path":"plugins/demo/client.js","config":{}}
  ]
}
```

Poți dezactiva o intrare cu "enabled": false. Configurația serverului nu este inclusă în bundle-ul clientului; nu pune secrete în configurația clientului. Configurarea pluginurilor este statică la build. Nu este sandbox: pluginurile sunt cod de încredere instalat de dezvoltator, nu upload-uri publice.

## Services (local, același runtime)
Provider: `sdk.services.register("info", () => ({version:"1.0"}))`.
Consumer: declară ID-ul providerului în Query.dependencies, apoi `sdk.services.call("provider", "info")`.
Serviciile nu sunt accesibile din rețea. Sunt curățate la unload.

## RPC
Provider server:
```js
sdk.rpc.register("hello", {
  validate: payload => payload === null,
  authorize: ({player}) => Number.isInteger(player.id),
  handler: () => ({message:"Hello"})
});
```
Client: `await sdk.rpc.call("demo_server:hello", null)`.
Pentru server -> client: `await sdk.rpc.call("demo_client:foo", data, player)`, cu providerul în plugin client.
Numele metodelor sunt prefixate cu ID-ul pluginului; fiecare handler este înregistrat explicit. Validarea payload-ului trebuie să returneze true sincron; autorizarea poate fi asincronă. Pentru procedurile de server care schimbă starea jocului, authorize trebuie să verifice drepturile/datele autoritare, nu doar că player.id există. Demo expune un mesaj public și nu schimbă date.

Răspunsurile și cererile sunt valori JSON simple: fără pointeri, BigInt, funcții, cicluri sau chei prototype. Maxim 8 niveluri, 1024 noduri, 128 elemente/array, 64 chei/obiect, 4096 caractere/string, 16384 caractere totale în valori string. Limita este structurală, nu o limită exactă de pachet. 5 cereri/s/jucător pe server și maximum 64 operații concurente per direcție. Timeout implicit 5s. Timeout-ul/deconectarea nu anulează un handler deja pornit: implementează operațiile privilegiate tranzacțional și revalidează autoritatea înaintea unui efect întârziat. Nu folosi răspunsuri client pentru decizii autoritare.

## Resource exports
Din altă resursă, după pornirea red4ext_mp:
```js
const version = mp.exports.red4ext_mp.getVersion();
const plugins = mp.exports.red4ext_mp.listPlugins();
```
Exporturile sunt în runtime-ul local (client sau server), nu RPC. Nu expun nativi, pointeri sau acces arbitrar la servicii.

## Teste
Testele validează bundle-urile cu API simulat și logul demo. Verificarea într-un client CyberMP real, inclusiv reconnect/restart, rămâne obligatorie.

## Metadate și versiuni (v0.1.3)
```js
Query: () => ({
  id: "example", version: "1.0.0", side: "server",
  minRuntimeVersion: "0.1.3",
  dependencies: [{id: "mp_core", minVersion: "0.1.3", maxVersionExclusive: "0.2.0"}],
  requiresCapabilities: ["services", "rpc"]
})
```
Dependențele string din versiunile vechi rămân suportate. O limită minimă este inclusivă, o limită maximă este exclusivă. Incompatibilitatea oprește inițializarea întregii resurse înainte de Main. Nu se descarcă dependențe automat. Versiunile sunt major.minor.patch (limitele tipurilor RED4ext) cu prerelease opțional -alpha.N, -beta.N, -rc.N. Nu sunt implementate expresii de tip npm caret sau wildcard.

```js
sdk.versions.CompareRelease("1.2.0", "1.2.0-rc.1"); // 1
sdk.versions.CompareSemVer("1.2.0", "1.2.0-rc.1"); // -1, ordinea enumului RED4ext
sdk.versions.CompareFileVer(
  sdk.versions.CreateFileVer(2, 1, 0, 0),
  sdk.versions.CreateFileVer(2, 1, 0, 1)
); // -1
```
FileVer nu înseamnă detectarea build-ului jocului. Verificarea versiunii runtime MP nu substituie verificarea compatibilității cu jocul.

Capabilitățile grupate sunt true numai dacă toate metodele relevante există la creare. Un API parțial disponibil poate fi folosit direct prin adaptor, dar nu satisface o cerință pentru întregul grup. Disponibilitatea metodei nu garantează compatibilitatea nativului cu versiunea jocului.

```js
const caps = mp.exports.red4ext_mp.getCapabilities();
const report = mp.exports.red4ext_mp.getDiagnostics();
```
Raportul local include versiune MP, side, stări plugin, etape și până la 100 de erori. Nu este publicat prin RPC. Erorile pot conține date ale pluginului; nu publica raportul fără verificare.

Pentru distribuție: `npm run build` și `npm run verify`. Un eșec de validare nu scrie bundle-urile; erorile I/O pot lăsa build parțial, de aceea verifică înainte de instalare. Inventarul nu autentifică proveniența fișierelor.
