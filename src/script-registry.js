// Adaptation of RED4ext ScriptCompilationSystem (src/dll/Systems/ScriptCompilationSystem.cpp) and
// v1::Scripts (src/dll/v1/Funcs.cpp). Upstream collects .reds paths per plugin and passes them, with the
// neverRef/mixedRef type lists, to the redscript compiler at game start. CyberMP has no script compiler:
// redscripts must be compiled beforehand and shipped as .redscripts files streamed through resource.toml
// file[] (https://docs.cyber.mp/guides/resources/adding-resource-files/). This registry therefore only
// attributes precompiled blobs declared in assets.json to plugins and records ref-type annotations for
// diagnostics and tools/script-report.cjs. Nothing here is passed to a compiler.
const SCRIPT_REGISTRY_LIMIT = 1024, SCRIPT_REF_TYPE_LIMIT = 4096;

function createScriptRegistry({assets = [], report, logWarn = null}) {
  if (typeof report !== 'function') throw Error('Invalid script registry options');
  const assetSet = new Set(Array.from(assets, String));
  const scripts = []; // {plugin, path}; the same path may be attributed to several plugins, like upstream
  const neverRef = [], mixedRef = []; // registration order, global (no plugin handle), like upstream
  const kinds = new Map(); // name -> Set(kind)
  const views = new Map(); // plugin id -> Set({live}) of forPlugin views
  const compiled = p => /\.redscripts?$/i.test(p);
  const warn = (phase, message) => {
    if (typeof logWarn === 'function') { try { logWarn('[RED4ext-MP] ' + phase + ': ' + message); } catch (_) {} }
  };

  function normalize(path) {
    if (typeof path !== 'string' || !path.length || path.length > 512 || path.includes('\0')) return null;
    return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  }

  // requireActive (optional) throws once the plugin is unloaded; removePlugin(id) also closes every view.
  function forPlugin(entry, requireActive = null) {
    if (!entry || !entry.info || typeof entry.info.id !== 'string') throw Error('Invalid plugin entry');
    if (requireActive !== null && typeof requireActive !== 'function') throw Error('Invalid requireActive');
    const id = entry.info.id;
    const view = {live:true};
    if (!views.has(id)) views.set(id, new Set());
    views.get(id).add(view);
    return Object.freeze({
      // v1 Scripts::Add(handle, path) -> bool. Upstream: false when the path cannot be resolved.
      Add(handle, path) {
        if (!view.live) { report(entry, 'Scripts.Add', 'Plugin inactive'); return false; }
        if (requireActive) {
          try { requireActive(); } catch (error) { report(entry, 'Scripts.Add', error); return false; }
        }
        if (handle !== id) { report(entry, 'Scripts.Add', 'Invalid plugin handle'); return false; }
        const key = normalize(path);
        if (key === null) { report(entry, 'Scripts.Add', 'Expected a compiled script path'); return false; }
        if (/\.reds$/i.test(key)) {
          report(entry, 'Scripts.Add', 'Compile .reds offline first; CyberMP has no script compiler: ' + key);
          return false;
        }
        if (!key.startsWith('assets/') || key.split('/').some(s => !s || s === '.' || s === '..')) {
          report(entry, 'Scripts.Add', 'Invalid compiled script path: ' + key);
          return false;
        }
        const declared = compiled(key)
          ? assetSet.has(key)
          : [...assetSet].some(p => p.startsWith(key + '/') && compiled(p));
        if (!declared) {
          report(entry, 'Scripts.Add', 'Compiled script not declared in assets.json: ' + key);
          return false;
        }
        if (!scripts.some(s => s.plugin === id && s.path === key)) {
          if (scripts.length >= SCRIPT_REGISTRY_LIMIT) { report(entry, 'Scripts.Add', 'Script registry limit'); return false; }
          scripts.push(Object.freeze({plugin:id, path:key}));
        }
        return true;
      }
    });
  }

  // Upstream appends to a vector and returns true; it does not check conflicts. A name registered as
  // both kinds is kept in both lists (as upstream would pass it to the compiler), returned as
  // 'conflict' by GetRefType and flagged by the build-time script report.
  function registerRef(kind, list, name) {
    if (typeof name !== 'string' || !name.length || name.length > 256 || !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) {
      warn('Scripts.Register' + (kind === 'neverRef' ? 'NeverRef' : 'MixedRef') + 'Type', 'Invalid type name');
      return false;
    }
    let set = kinds.get(name);
    if (!set) {
      if (kinds.size >= SCRIPT_REF_TYPE_LIMIT) { warn('Scripts.RegisterRefType', 'Ref type limit'); return false; }
      kinds.set(name, set = new Set());
    }
    if (!set.has(kind)) {
      set.add(kind);
      list.push(name);
      if (set.size > 1) warn('Scripts.RegisterRefType', name + ' is registered as both neverRef and mixedRef');
    }
    return true;
  }

  const snapshotScripts = () => scripts.map(s => ({plugin:s.plugin, path:s.path}));
  return Object.freeze({
    forPlugin,
    RegisterNeverRefType: name => registerRef('neverRef', neverRef, name),
    RegisterMixedRefType: name => registerRef('mixedRef', mixedRef, name),
    GetRefType(name) {
      const set = kinds.get(name);
      if (!set) return undefined;
      return set.size > 1 ? 'conflict' : [...set][0];
    },
    List: snapshotScripts,
    ListByPlugin: id => snapshotScripts().filter(s => s.plugin === id),
    Snapshot() {
      return {
        format:1,
        scripts:snapshotScripts(),
        neverRef:[...neverRef],
        mixedRef:[...mixedRef],
        conflicts:[...kinds].filter(([, set]) => set.size > 1).map(([name]) => name)
      };
    },
    // Unload cleanup: drops the plugin's scripts and closes the views handed out so far. A later
    // forPlugin call for the same id (a reload with a fresh entry) gets a new, live view.
    removePlugin(id) {
      for (const view of views.get(id) || []) view.live = false;
      views.delete(id);
      let removed = 0;
      for (let i = scripts.length - 1; i >= 0; i--) if (scripts[i].plugin === id) { scripts.splice(i, 1); removed++; }
      return removed;
    }
  });
}
