// Server-local component storage. Handles identify one observed lifetime of a network entity.
function createEntityComponents(mp) {
  const pools = { player: "players", vehicle: "vehicles", ped: "peds", object: "objects" };
  const eventKinds = new Map([[1, "player"], [2, "vehicle"], [3, "object"], [4, "ped"]]);
  const rows = new Map();
  const definitions = new Map();
  const subscriptions = [];
  let generation = 0;
  let closed = false;

  function forget(kind, netId) {
    const key = kind + ":" + netId;
    const row = rows.get(key);
    if (!row) return;
    for (const component of row.components) component.values.delete(row.handle);
    rows.delete(key);
  }

  function boundary(netId, eventType) {
    const kind = eventKinds.get(eventType);
    if (!closed && kind && Number.isInteger(netId)) forget(kind, netId);
  }

  function start() {
    for (const name of ["entitySpawn", "entityDespawn"]) {
      mp.events.on(name, boundary);
      subscriptions.push(name);
    }
  }

  function stop() {
    closed = true;
    rows.clear();
    for (const definition of definitions.values()) definition.values.clear();
    definitions.clear();
    for (const name of subscriptions.splice(0)) mp.events.off(name, boundary);
  }

  function exists(kind, netId) {
    const pool = mp[pools[kind]];
    if (typeof pool?.exists !== "function") throw Error("CyberMP entity pool unavailable: " + kind);
    return pool.exists(netId) === true;
  }

  function lookup(handle) {
    const row = rows.get(handle?.kind + ":" + handle?.netId);
    if (!row || row.handle !== handle) return null;
    if (exists(handle.kind, handle.netId)) return row;
    forget(handle.kind, handle.netId);
    return null;
  }

  function forPlugin(entry, rtti, requireActive) {
    const owner = entry.info.id;
    function component(id, writing = false) {
      requireActive();
      const definition = definitions.get(id);
      if (!definition) throw Error("Unknown component: " + id);
      if (definition.owner !== owner && (writing || !entry.info.dependencies.includes(definition.owner))) {
        throw Error("Component access denied: " + id);
      }
      return definition;
    }

    function resolveQuery(componentIds) {
      requireActive();
      if (!Array.isArray(componentIds) || componentIds.length < 1 || componentIds.length > 16) {
        throw Error("Query requires 1 to 16 component IDs");
      }
      return Array.from(componentIds, id => component(id));
    }

    function matching(required) {
      const smallest = required.reduce((a, b) => a.values.size <= b.values.size ? a : b);
      return Array.from(smallest.values.keys()).filter(handle =>
        required.every(c => c.values.has(handle)) && lookup(handle) !== null
      );
    }

    return Object.freeze({
      Track(ref) {
        requireActive();
        const {kind, netId} = rtti.Encode("NetworkEntityRef", ref).value;
        const key = kind + ":" + netId;
        if (!exists(kind, netId)) {
          forget(kind, netId);
          return null;
        }
        const current = rows.get(key);
        if (current) return current.handle;
        if (rows.size >= 4096 || generation === Number.MAX_SAFE_INTEGER) throw Error("Entity registry limit");
        const handle = Object.freeze({kind, netId, generation: ++generation});
        rows.set(key, {handle, components: new Set()});
        return handle;
      },
      IsAlive(handle) {
        requireActive();
        return lookup(handle) !== null;
      },
      Define(name, type) {
        requireActive();
        if (typeof name !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(name)) throw Error("Invalid component name");
        rtti.GetType(type);
        const id = owner + ":" + name;
        if (definitions.has(id) || definitions.size >= 128) throw Error("Duplicate component or registry limit");
        const definition = {owner, values: new Map(), copy: value => rtti.Encode(type, value).value};
        definitions.set(id, definition);
        entry.cleanups.push(() => {
          for (const row of rows.values()) row.components.delete(definition);
          definition.values.clear();
          definitions.delete(id);
        });
        return id;
      },
      Set(handle, id, value) {
        const definition = component(id, true);
        const copy = definition.copy(value);
        const row = lookup(handle);
        if (!row) throw Error("Stale entity handle");
        definition.values.set(handle, copy);
        row.components.add(definition);
      },
      Get(handle, id) {
        const definition = component(id);
        if (!lookup(handle)) throw Error("Stale entity handle");
        if (!definition.values.has(handle)) return undefined;
        return definition.copy(definition.values.get(handle));
      },
      Remove(handle, id) {
        const definition = component(id, true);
        const row = lookup(handle);
        if (!row) throw Error("Stale entity handle");
        row.components.delete(definition);
        return definition.values.delete(handle);
      },
      Query(componentIds) {
        return matching(resolveQuery(componentIds));
      },
      ForEach(componentIds, callback) {
        if (typeof callback !== "function" || callback.constructor?.name === "AsyncFunction") {
          throw Error("Expected synchronous component system");
        }
        const required = resolveQuery(componentIds);
        let count = 0;
        for (const handle of matching(required)) {
          if (!lookup(handle) || !required.every(c => c.values.has(handle))) continue;
          const values = required.map(c => c.copy(c.values.get(handle)));
          const result = callback(handle, ...values);
          if (result && typeof result.then === "function") {
            Promise.resolve(result).catch(() => {});
            throw Error("Expected synchronous component system");
          }
          count++;
        }
        return count;
      }
    });
  }

  return {start, stop, forPlugin, counts: () => ({entities: rows.size, components: definitions.size})};
}
