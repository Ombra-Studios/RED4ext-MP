// CyberMP retains the registered JS function. A detached slot must not retain its plugin.
function makeGameHookCallback(mode, slot, lifetime) {
  return (...args) => {
    const binding = slot.binding;
    if (lifetime.active && binding) return binding.invoke(args);
    if (mode === 'override') {
      const wrappedMethod = args.pop();
      if (typeof wrappedMethod !== 'function') throw Error('Missing wrapped method');
      return wrappedMethod(...args.slice(1)); // CyberMP binds self to the continuation.
    }
  };
}

function createNamedHookRegistry(game, report) {
  const overrides = new Map(), tokens = new Map();
  const lifetime = {active:true};
  const generation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  let serial = 0;

  function forget(slot) {
    if (slot.binding) tokens.delete(slot.binding.token);
    slot.binding = null;
    if (slot.cancelPending) slot.cancelPending();
    slot.cancelPending = null;
    if (slot.status === 'pending' && slot.key !== null && overrides.get(slot.key) === slot) {
      overrides.delete(slot.key);
    }
  }

  function attach(entry, mode, cls, method, fn, schedule) {
    if (typeof fn !== 'function' || ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'].includes(fn.constructor?.name)) {
      throw Error('Invalid synchronous hook');
    }
    const key = mode === 'override' ? JSON.stringify([cls, method]) : null;
    let slot = key === null ? undefined : overrides.get(key);
    if (slot?.binding) throw Error('Override already registered: ' + cls + '.' + method);
    const fresh = !slot;
    if (fresh) {
      slot = {key, status:'pending', binding:null, cancelPending:null};
      if (key !== null) overrides.set(key, slot);
    }

    const token = entry.info.id + ':' + generation + ':' + (++serial);
    slot.binding = {owner:entry, token, invoke(args) {
      try {
        const value = fn(...args);
        if (value && typeof value.then === 'function') {
          Promise.resolve(value).catch(() => {});
          throw Error(mode === 'override' ? 'Async override not supported' : 'Async observer not supported');
        }
        if (mode === 'override') return value;
      } catch (error) {
        report(entry, 'Hook.' + mode, error);
        // An override might already have invoked its continuation. Replaying could run it twice.
        if (mode === 'override') throw error;
      }
    }};
    tokens.set(token, slot);
    if (!fresh) return token;

    function install() {
      slot.cancelPending = null;
      if (!slot.binding || !lifetime.active) return;
      slot.status = 'installing';
      try {
        if (typeof game[mode] !== 'function') throw Error('CyberMP API unavailable: ' + mode);
        game[mode](cls, method, makeGameHookCallback(mode, slot, lifetime));
        slot.status = 'installed';
      } catch (error) {
        // Even a host that retained the callback before throwing now sees an inactive slot.
        slot.status = 'pending';
        forget(slot);
        throw error;
      }
    }
    try {
      slot.cancelPending = schedule(install);
    } catch (error) {
      forget(slot);
      throw error;
    }
    return token;
  }

  function detach(entry, token) {
    const slot = tokens.get(token);
    if (!slot || slot.binding.owner !== entry) return false;
    forget(slot);
    return true;
  }

  return {
    attach, detach,
    pause() { lifetime.active = false; },
    clear() {
      lifetime.active = false;
      for (const slot of tokens.values()) forget(slot);
      overrides.clear();
    }
  };
}
