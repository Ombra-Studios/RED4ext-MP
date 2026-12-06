// sdk.resource.Depot: ResourceDepot / Archive / ArchiveGroup (RED4ext.SDK ResourceDepot.hpp) over the
// build-time index of this resource's .archive files (tools/archive-index.cjs). It is NOT the live engine
// depot: base game archives, other resources and mods are not visible, so a hash outside the index is
// unknown, never false. ResourceExists keeps the upstream bool contract only where it can: true inside the
// index, a throw outside it (never a truthy or falsy guess); ResourceStatus answers "indexed" | "unknown".
// RequestResource and GetAllocator stay unavailable.
// Host API: mp.resources.loadFile(resourceName, path) and mp.resources.getCurrentName()
// (https://docs.cyber.mp/reference/client/api/global/mpresources/). Archives reach the game through
// resource.toml file[] (https://docs.cyber.mp/guides/resources/adding-resource-files/).
function createResourceDepot({side, mp, hashing = null, assets = null, limits} = {}) {
  if (side !== "client" && side !== "server") throw Error("Invalid resource depot side");
  const lim = {archives: 256, entries: 2000000, textChars: 64 * 1024 * 1024};
  if (limits !== undefined) {
    if (!limits || typeof limits !== "object") throw Error("Invalid depot limits");
    for (const k of Object.keys(limits)) {
      if (!Object.prototype.hasOwnProperty.call(lim, k) || !Number.isSafeInteger(limits[k]) || limits[k] < 1) throw Error("Invalid depot limit: " + k);
      lim[k] = Math.min(lim[k], limits[k]);
    }
  }
  const client = side === "client";
  const has = (o, n) => typeof o?.[n] === "function";
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const declared = Array.isArray(assets) ? new Set(assets.filter(a => typeof a === "string")) : null;
  // ArchiveScope (ResourceDepot.hpp), values copied exactly.
  const ArchiveScope = Object.freeze({Invalid: 0, Content: 1, DLC: 2, Patch: 3, Mod: 6});
  const capabilities = Object.freeze({
    // https://docs.cyber.mp/reference/client/api/global/mpresources/ (loadFile, getCurrentName)
    indexFile: client && has(mp?.resources, "loadFile") && has(mp?.resources, "getCurrentName"),
    pathLookup: has(hashing?.ResourcePath, "HashSanitized"),
    liveDepot: false, requestResource: false
  });
  const U64 = /^(0|[1-9][0-9]{0,19})$/;
  const U64_MAX = "18446744073709551615";
  const isU64 = s => typeof s === "string" && U64.test(s) && (s.length < 20 || s <= U64_MAX);
  const count = v => v === null || (Number.isSafeInteger(v) && v >= 0);
  const plainObject = (v, what) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Invalid archive index: " + what);
    const p = Object.getPrototypeOf(v);
    if (p !== null && Object.getPrototypeOf(p) !== null) throw Error("Invalid archive index: " + what);
    return v;
  };

  // Validates the tools/archive-index.cjs format and returns a frozen lookup model.
  function compile(index) {
    plainObject(index, "root");
    for (const k of Object.keys(index)) if (!["format", "kind", "hash", "archives", "entries", "names"].includes(k)) throw Error("Invalid archive index: unknown field " + k);
    if (index.format !== 1 || index.kind !== "red4ext-mp-archive-index") throw Error("Invalid archive index: format");
    if (!Array.isArray(index.archives) || index.archives.length > lim.archives) throw Error("Invalid archive index: archives");
    if (!Array.isArray(index.entries) || index.entries.length > lim.entries) throw Error("Invalid archive index: entries");
    const archives = index.archives.map((a, i) => {
      plainObject(a, "archive " + i);
      if (typeof a.path !== "string" || !a.path.startsWith("assets/") || !/\.archive$/i.test(a.path) || a.path.includes("\\") ||
        a.path.split("/").some(s => !s || s === "." || s === "..")) throw Error("Invalid archive index: archive path " + i);
      if (!Number.isSafeInteger(a.version) || !Number.isSafeInteger(a.files) || a.files < 0) throw Error("Invalid archive index: archive " + a.path);
      if (declared === null) throw Error("Packaged asset list unavailable: cannot check " + a.path);
      if (!declared.has(a.path)) throw Error("Index archive not declared in assets.json: " + a.path);
      return Object.freeze({path: a.path, version: a.version, files: a.files, sha256: typeof a.sha256 === "string" ? a.sha256 : null});
    });
    if (new Set(archives.map(a => a.path)).size !== archives.length) throw Error("Invalid archive index: duplicate archive");
    const byHash = new Map(), perArchive = archives.map(() => 0);
    for (const e of index.entries) {
      if (!Array.isArray(e) || e.length !== 4 || !isU64(e[0]) || !Number.isInteger(e[1]) || e[1] < 0 || e[1] >= archives.length || !count(e[2]) || !count(e[3])) {
        throw Error("Invalid archive index: entry");
      }
      let list = byHash.get(e[0]);
      if (!list) byHash.set(e[0], list = []);
      if (list.some(x => x.archive === e[1])) throw Error("Invalid archive index: duplicate entry " + e[0]);
      list.push(Object.freeze({archive: e[1], size: e[2], zsize: e[3]}));
      perArchive[e[1]]++;
    }
    archives.forEach((a, i) => { if (perArchive[i] !== a.files) throw Error("Invalid archive index: entry count of " + a.path); });
    const names = new Map();
    if (index.names !== undefined) {
      plainObject(index.names, "names");
      for (const [h, p] of Object.entries(index.names)) {
        if (!isU64(h) || typeof p !== "string" || !p.length || p.length > 512 || !byHash.has(h)) throw Error("Invalid archive index: name " + h);
        names.set(h, p);
      }
    }
    return {archives, byHash, names};
  }

  function forPlugin(entry, requireActive) {
    if (!entry || !entry.info || typeof entry.info.id !== "string") throw Error("Invalid plugin entry");
    if (typeof requireActive !== "function") throw Error("Invalid requireActive");
    const id = entry.info.id;
    const state = {live: true, index: null};
    if (!Array.isArray(entry.cleanups)) throw Error("Invalid plugin entry");
    entry.cleanups.push(() => { state.live = false; state.index = null; });
    // Methods that change plugin state take the plugin handle (strict); lookups do not, like upstream.
    const check = (handle, strict = false) => {
      if (!client) throw Error("Resource depot is client-only");
      requireActive();
      if (!state.live) throw Error("Plugin inactive or resource stopped");
      if ((strict || handle !== undefined) && handle !== id) throw Error("Invalid plugin handle");
    };
    const loaded = () => { if (!state.index) throw Error("Archive index not loaded"); return state.index; };
    const hashOf = path => {
      if (typeof path !== "string" || path.includes("\0") || path.length > 4096) throw Error("Invalid resource path");
      if (!capabilities.pathLookup) throw Error("ResourcePath hashing unavailable");
      return hashing.ResourcePath.HashSanitized(path); // ResourcePath.hpp HashSanitized port (src/hashing.js)
    };
    const normHash = hash => {
      if (typeof hash === "bigint") hash = hash.toString();
      if (!isU64(hash)) throw Error("Resource hash must be a canonical uint64 decimal string");
      return hash;
    };
    const status = hash => (loaded().byHash.has(hash) ? "indexed" : "unknown");
    const exists = hash => {
      if (status(hash) === "indexed") return true;
      throw Error("ResourceExists outside the resource index is unknown: " + hash + " (use ResourceStatus)");
    };
    const entriesOf = hash => {
      const ix = loaded();
      return (ix.byHash.get(hash) || []).map(e => Object.freeze({hash, path: ix.names.get(hash) ?? null, archive: ix.archives[e.archive].path, size: e.size, zsize: e.zsize}));
    };
    const unavailable = what => () => { check(); throw Error(what + " unavailable: CyberMP documents no live ResourceDepot API"); };
    const depotView = () => {
      const ix = loaded();
      const archives = Object.freeze(ix.archives.map(a => Object.freeze({instance: null, asyncHandle: null, path: a.path})));
      return Object.freeze({
        // One group: the archives of this resource. scope is null: docs.cyber.mp does not document how
        // resource.toml file[] archives are mounted, so no ArchiveScope value is claimed.
        groups: Object.freeze(archives.length ? [Object.freeze({archives, basePath: null, scope: null})] : []),
        rootPath: null, hasModArchives: archives.length > 0,
        ResourceExists: path => { check(); return exists(hashOf(path)); },
        ResourceExistsByHash: hash => { check(); return exists(normHash(hash)); },
        ResourceStatus: path => { check(); return status(hashOf(path)); },
        ResourceStatusByHash: hash => { check(); return status(normHash(hash)); },
        RequestResource: unavailable("RequestResource"),
        GetAllocator: unavailable("GetAllocator")
      });
    };
    return Object.freeze({
      capabilities, ArchiveScope,
      // Reads the JSON index shipped inside the resource: mp.resources.loadFile(resourceName, path).
      LoadIndex(handle, options = {}) {
        check(handle, true);
        if (!options || typeof options !== "object") throw Error("Invalid LoadIndex options");
        if (!capabilities.indexFile) throw Error("CyberMP API unavailable: mp.resources.loadFile");
        const resource = options.resource ?? mp.resources.getCurrentName();
        const path = options.path ?? "archive-index.json";
        if (typeof resource !== "string" || !resource.length) throw Error("Invalid resource name");
        if (typeof path !== "string" || !path.length || path.includes("\\") || path.split("/").some(s => !s || s === "." || s === "..")) throw Error("Invalid index path");
        const text = mp.resources.loadFile(resource, path);
        if (typeof text !== "string" || !text.length) throw Error("Archive index file empty or unreadable: " + path);
        if (text.length > lim.textChars) throw Error("Archive index file too large"); // UTF-16 code units
        let parsed;
        try { parsed = JSON.parse(text); } catch (error) { throw Error("Archive index is not JSON: " + String(error.message || error)); }
        state.index = compile(parsed);
        return state.index.archives.length;
      },
      // Uses an index object passed directly (for example from the plugin configuration).
      UseIndex(handle, index) { check(handle, true); state.index = compile(index); return state.index.archives.length; },
      IsLoaded() { check(); return state.index !== null; },
      Get() { check(); return depotView(); },
      ResourceExists(path) { check(); return exists(hashOf(path)); },
      ResourceExistsByHash(hash) { check(); return exists(normHash(hash)); },
      ResourceStatus(path) { check(); return status(hashOf(path)); },
      ResourceStatusByHash(hash) { check(); return status(normHash(hash)); },
      FindEntries(path) { check(); return entriesOf(hashOf(path)); },
      FindEntriesByHash(hash) { check(); return entriesOf(normHash(hash)); },
      ListArchives() { check(); return loaded().archives.map(a => ({...a})); }
    });
  }
  return Object.freeze({capabilities, ArchiveScope, forPlugin, validateIndex: index => { compile(index); return true; }});
}
