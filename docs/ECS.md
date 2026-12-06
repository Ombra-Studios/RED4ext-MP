# Componente pentru entitățile serverului

Un plugin poate asocia date tipizate unei entități CyberMP. SDK-ul oferă această facilitate
prin `sdk.ecs` pe server, atunci când runtime-ul furnizează `mp.events.on` și `off`.
Pe client, valoarea este `null`. Fiecare tip de entitate folosește metoda `exists` a
colecției sale. Sunt acceptate `player`, `vehicle`, `ped` și `object`.

## Exemplu pentru un plugin de flotă

Înregistrează componentele în Main la Load. Un eveniment de intrare în vehicul poate apoi să actualizeze contorul.

```js
if (reason === 0 && sdk.ecs) {
  const ecs = sdk.ecs;
  const entries = ecs.Define("entries", "Uint32");
  const board = (_playerId, vehicleId) => {
    const vehicle = ecs.Track({kind:"vehicle", netId:vehicleId});
    if (vehicle) {
      const current = ecs.Get(vehicle, entries) ?? 0;
      ecs.Set(vehicle, entries, Math.min(0xffffffff, current + 1));
    }
  };
  mp.events.on("playerEnterVehicle", board);
  sdk.onDispose(() => mp.events.off("playerEnterVehicle", board));
}
```

Pluginul demo inclus implementează acest mecanism. Un alt plugin de server care declară
dependența `demo_server` poate apela `sdk.services.call("demo_server","boardings",vehicleId)`.
Rezultatul este numărul intrărilor observate în timpul rulării, zero pentru un vehicul
existent fără intrări observate sau null pentru un vehicul absent din colecție.

## Durata de viață

`Track` întoarce o referință locală înghețată sau null pentru o entitate absentă.
Apelurile repetate pentru aceeași instanță întorc aceeași referință.
La primirea unui eveniment de spawn sau despawn, runtime-ul elimină toate componentele
asociate perechii (tip, ID). Următorul Track creează o referință cu generație nouă.
Accesarea componentelor printr-o referință expirată produce o eroare. IsAlive permite
verificarea ei. Validitatea se bazează pe evenimentele livrate de server și pe
rezultatul actual al metodei exists. O referință serializată pierde identitatea locală.

La oprirea resursei se eliberează registrul și listenerii. Datele trăiesc în memoria
resursei. Pentru date persistente despre un vehicul între sesiuni, pluginul are nevoie
de o cheie stabilă proprie și de stocare separată.

## Citire și procesare

Define întoarce un ID de forma `plugin:componenta`. Tipul poate fi unul din registrul
RTTI local, inclusiv o structură definită de plugin. Set validează și copiază valoarea
înainte de înlocuire. Get întoarce o copie sau undefined dacă acea componentă lipsește.
Remove întoarce true dacă a eliminat o valoare existentă.

Scrierea și ștergerea aparțin pluginului care a definit componenta. Alte pluginuri o
pot citi dacă declară dependența directă de furnizor. Un sistem procesează intersecția
componentelor cerute.

```js
const vehicles = sdk.ecs.Query(["demo_server:boardings"]);
const processed = sdk.ecs.ForEach(["demo_server:boardings"], (entity, count) => {
  sdk.logger.Info(handle, "Vehicul " + entity.netId + ", intrări " + count);
});
```

ForEach rulează sincron la apel. Alcătuiește lista inițială și reverifică existența
entității și a componentelor înainte de fiecare callback. O excepție a callback-ului se
propagă. Modificările deja efectuate se păstrează. Registrul permite 128 de definiții,
4096 de entități urmărite simultan și 1–16 componente per interogare.

## Verificare în joc

Cu pluginul demo activ, două intrări în același vehicul ar trebui să producă valoarea 2.
După despawn, verifică valoarea null cât timp vehiculul lipsește. Dacă serverul atribuie
același ID unui vehicul nou, valoarea așteptată înainte de prima intrare este 0.

API-urile platformei sunt documentate în [EntitiesEvents](https://docs.cyber.mp/reference/server/api/events/entities/entitiesevents/),
[EntityType](https://docs.cyber.mp/reference/server/api/entities/entitytype/) și
[Working with Vehicles](https://docs.cyber.mp/guides/server/vehicles/).
