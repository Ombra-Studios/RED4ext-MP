# RTTI local, tipuri și Entity Bridge — v0.1.4

SDK-ul oferă un registru JS pentru portarea logicii de tip/reflection între pluginuri. Nu creează
CClass, CBaseFunction sau handle-uri REDengine reale. Capabilitatea engineTypeRegistration
rămâne false. Nu se expune execuția de funcții locale prin RPC în mod automat.

## Tipuri de transport
- Bool, Int8, Uint8, Int16, Uint16, Int32, Uint32, Int64, Uint64, Float, Double, String
- CName, TweakDBID, ResRef (reprezentări zecimale uint64)
- EntityKind (player, vehicle, ped, object)
- Vector2 (x,y), Vector3 (x,y,z), Vector4 (x,y,z,w)
- Quaternion (i,j,k,r), EulerAngles (roll,pitch,yaw)
- NetworkEntityRef (kind, netId)
- Array-uri cu sufix [] (un singur nivel direct); tipurile structurilor pot include array-uri.

Int64/Uint64/hash sunt șiruri zecimale canonice, nu Number sau BigInt la transport.
Float verifică număr finit reprezentabil ca float32 finit, nu îl rotunjește automat.
Vectorii sunt valori transportabile, nu transform-uri care au fost validate de motor.
Structurile acceptă exact câmpurile declarate, fără getters, simboluri sau instanțe native.
Maximum 64 elemente/array sau câmpuri/structură, 8 niveluri de adâncime, 1024 noduri,
4096 caractere/string și 16384 total. RPC mai aplică limitele proprii asupra întregului
plic, deci valorile apropiate de limită pot necesita reducere.

## Registrul local

```js
const item = sdk.rtti.RegisterStruct("ItemStack", {
  item: "TweakDBID",
  quantity: "Uint16"
});
const name = sdk.rtti.RegisterFunction("Quantity", {
  args: [item],
  returns: "Uint16"
}, stack => stack.quantity);
const result = sdk.rtti.Execute(name, {
  item: "18446744073709551615",
  quantity: 2
});
```

Numele sunt prefixate cu ID-ul pluginului; un consumator trebuie să declare
dependența directă de pluginul furnizor. Tipurile la care se referă o schemă trebuie
înregistrate înainte. Maximum 256 structuri custom și 256 funcții per runtime.
Funcțiile sunt sincrone, cu cel mult 16 argumente. Datele trec prin validare/copiere.
Schema, argumentele și rezultatele nu implică conversie automată la valori native.
GetType și ListTypes inspectează metadata autorizată. Validate returnează boolean;
Encode/Decode și Execute aruncă erori la valori invalide. La unload registrul este curățat.

## Codec și rețea

```js
const wire = sdk.rtti.Encode("Vector3", {x: 3, y: 4, z: 0});
// {type:"Vector3",value:{x:3,y:4,z:0}}
const decoded = sdk.rtti.Decode("Vector3", wire);
```

Tipul așteptat trebuie cunoscut de handler, nu ales din plicul venit din rețea.
Definiția unei structuri custom trebuie să existe identic pe ambele părți,
cu același nume calificat. Schimbările incompatibile cer o schemă nouă, de
exemplu ItemStackV2. RPC existent rămâne obligatoriu explicit, cu validator,
autorizare server-side și limite. Demo face calcul matematic public read-only.

## Adaptorul de entități

```js
// Client, în onGameLoaded sau mai târziu:
const ref = sdk.entities.FromGameId("vehicle", gameId);
if (ref !== null) {
  const wire = sdk.rtti.Encode("NetworkEntityRef", ref);
  // Folosește wire în RPC explicit dacă este necesar.
  const localId = sdk.entities.ToGameId(ref);
}

// Server, după Decode și verificare autoritativă:
const entity = sdk.entities.ResolveServer(ref);
```

Ref(kind, netId) doar validează forma. ToGameId și FromGameId consultă mp.network
la fiecare apel; nu folosesc cache și verifică ambele sensuri ale conversiei.
Returnează null pentru răspuns lipsă/invalid/neinversabil. gameId trebuie să fie
Number întreg pozitiv exact; ID-urile mai mari decât MAX_SAFE_INTEGER sunt respinse,
nu rotunjite. netId este tratat conservator ca uint32. GetLocalPlayerRef consultă
getLocalPlayerId. Pe server, ResolveServer folosește exists/at în pool-ul corect.
Dacă SDK-ul nativ aruncă o eroare, aceasta se propagă; nu se garantează că un ID
rămâne valabil după lookup. Pickup nu este suportat de adaptorul de conversie.
Identificatorii sunt valabili pe durata sesiunii/streamingului, nu identificatori
persistenți; reutilizarea ID-urilor rămâne posibilă. Verifică proprietar,
dimensiune, stare și permisiuni pe server înainte de orice mutație. Nu transmite
gameId local sau pointeri prin rețea.

## Verificări
npm run build, npm run verify, npm test.
Toate testele sunt offline, cu mock CyberMP: nu atestă integrarea într-un joc real.

Referințe API:
- https://docs.cyber.mp/guides/client/network-ids/
- https://docs.cyber.mp/reference/client/api/global/mpnetwork/
- https://docs.cyber.mp/reference/server/api/entities/mpentities/
- https://docs.cyber.mp/reference/client/working-with-game-natives/
