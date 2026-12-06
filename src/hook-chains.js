// Port of RED4ext HookingSystem (src/dll/Systems/HookingSystem.cpp) onto CyberMP named hooks.
// Upstream keeps a per-plugin multimap of Detours hooks keyed by target address. CyberMP has no
// address hooks, so a target is {className, methodName, mode} and every plugin hooking the same
// method shares ONE host registration that dispatches a chain:
//  - observeBefore / observeAfter: https://docs.cyber.mp/guides/client/observes/
//  - override:                     https://docs.cyber.mp/guides/client/overrides/
// Override order follows Detours: attaching a second detour on an already detoured function makes the
// new detour run first and its trampoline ("original") continue into the previous detour, ending at the
// real function. Here: the last attached override runs first, next() runs the previous one, and the
// last next() calls the host wrappedMethod.
const HOOK_CHAIN_KEY_LIMIT = 64, HOOK_CHAIN_TOTAL_LIMIT = 1024;
const hookChainModes = Object.freeze({before:'observeBefore', after:'observeAfter', override:'override',
  observeBefore:'observeBefore', observeAfter:'observeAfter'});
// Own-property lookup: 'constructor' / 'toString' are not hook modes.
const hookChainMode = (map, mode) => typeof mode === 'string' && Object.prototype.hasOwnProperty.call(map, mode) ? map[mode] : undefined;

// CyberMP retains the registered JS function, so it only sees the slot. With no live binding (or after
// pause) observers do nothing and overrides pass straight through to the original method.
function chainCallback(mode, slot, lifetime) {
  return (...args) => {
    if (lifetime.active && slot.bindings.length && slot.dispatch) return slot.dispatch(args);
    if (mode === 'override') {
      const wrappedMethod = args.pop();
      if (typeof wrappedMethod !== 'function') throw Error('Missing wrapped method');
      return wrappedMethod(...args.slice(1)); // CyberMP binds self to the continuation.
    }
  };
}

function createHookChains(game, report) {
  const slots = new Map(), tokens = new Map();
  const lifetime = {active:true};
  const generation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const armed = new WeakSet(); // entries whose unload cleanup already detaches their hooks
  let serial = 0, total = 0, cleared = false;
  const syncOnly = fn => typeof fn === 'function' &&
    !['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'].includes(fn.constructor?.name);
  const thenable = v => v !== null && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';

  function observe(slot, args) {
    for (const b of slot.bindings.slice()) {
      if (b.dead || !lifetime.active) continue;
      try {
        const value = b.fn(...args);
        if (thenable(value)) {
          Promise.resolve(value).catch(() => {});
          throw Error('Async observer not supported');
        }
      } catch (error) {
        report(b.owner, 'Hook.' + slot.mode, error);
      }
    }
  }

  function override(slot, args) {
    const wrappedMethod = args.pop();
    if (typeof wrappedMethod !== 'function') throw Error('Missing wrapped method');
    const self = args[0];
    // Last attached runs first (Detours). The chain is fixed for this call; detached links are skipped.
    const chain = slot.bindings.slice().reverse();
    function step(index, params) {
      for (let i = index; i < chain.length; i++) {
        const b = chain[i];
        if (b.dead || !lifetime.active) continue;
        let called = false, last, passing = false, passed;
        // An error raised below next() (a later detour's rethrow or the host wrappedMethod) belongs to the
        // game, not to this plugin: it is marked here and rethrown unchanged, like a Detours trampoline.
        const next = (...nextParams) => {
          called = true;
          try { last = step(i + 1, nextParams); } catch (error) { passing = true; passed = error; throw error; }
          return last;
        };
        try {
          const value = b.fn(self, ...params, next);
          if (thenable(value)) {
            Promise.resolve(value).catch(() => {});
            throw Error('Async override not supported');
          }
          return value; // A detour that never calls next blocks the rest of the chain, like Detours.
        } catch (error) {
          if (passing && error === passed) throw error;
          report(b.owner, 'Hook.' + slot.mode, error);
          // Keep the game stable: a failed detour is skipped with the arguments it received.
          // If it already ran its continuation, do not replay it; return that result instead.
          if (called) return last;
        }
      }
      return wrappedMethod(...params);
    }
    return step(0, args.slice(1));
  }

  function release(b) {
    if (b.dead) return false;
    b.dead = true;
    tokens.delete(b.token);
    const slot = b.slot, i = slot.bindings.indexOf(b);
    if (i >= 0) slot.bindings.splice(i, 1);
    total--;
    b.fn = null; // Drop the plugin closure even if a stale reference to the binding survives.
    if (typeof b.onRelease === 'function') { try { b.onRelease(); } catch (_) {} }
    if (!slot.bindings.length && slot.status === 'pending') {
      if (slot.cancelPending) { try { slot.cancelPending(); } catch (_) {} }
      slot.cancelPending = null;
      if (slots.get(slot.key) === slot) slots.delete(slot.key);
    }
    return true;
  }

  function attach(entry, mode, cls, method, fn, schedule, onRelease) {
    if (cleared) throw Error('Hook chains stopped');
    if (!entry || !entry.info || typeof entry.info.id !== 'string') throw Error('Invalid plugin entry');
    const hostMode = hookChainMode(hookChainModes, mode);
    if (!hostMode) throw Error('Invalid hook mode: ' + String(mode));
    if (typeof cls !== 'string' || !cls.length || typeof method !== 'string' || !method.length) {
      throw Error('Expected nonempty native name');
    }
    if (!syncOnly(fn)) throw Error('Invalid synchronous hook');
    if (typeof schedule !== 'function') throw Error('Invalid hook scheduler');
    // Host gate up front, so a deferred install never hands out a binding for a missing host function.
    // https://docs.cyber.mp/guides/client/observes/ https://docs.cyber.mp/guides/client/overrides/
    if (typeof game?.[hostMode] !== 'function') throw Error('CyberMP API unavailable: ' + hostMode);
    const key = JSON.stringify([hostMode, cls, method]);
    let slot = slots.get(key);
    if (slot && slot.bindings.length >= HOOK_CHAIN_KEY_LIMIT) throw Error('Hook chain limit reached: ' + cls + '.' + method);
    if (total >= HOOK_CHAIN_TOTAL_LIMIT) throw Error('Hook limit reached');
    const fresh = !slot;
    if (fresh) {
      slot = {key, mode:hostMode, cls, method, status:'pending', bindings:[], cancelPending:null, dispatch:null};
      slot.dispatch = hostMode === 'override' ? args => override(slot, args) : args => observe(slot, args);
      slots.set(key, slot);
    }
    const token = entry.info.id + ':' + generation + ':' + (++serial);
    const b = {owner:entry, token, fn, slot, dead:false, onRelease};
    slot.bindings.push(b);
    tokens.set(token, b);
    total++;
    if (Array.isArray(entry.cleanups) && !armed.has(entry)) {
      armed.add(entry);
      entry.cleanups.push(() => { armed.delete(entry); detachAll(entry); });
    }
    if (!fresh) return token;

    function install() {
      slot.cancelPending = null;
      if (!slot.bindings.length || !lifetime.active || slots.get(key) !== slot) return;
      slot.status = 'installing';
      try {
        if (typeof game?.[hostMode] !== 'function') throw Error('CyberMP API unavailable: ' + hostMode);
        // https://docs.cyber.mp/guides/client/observes/ (observeBefore/observeAfter)
        // https://docs.cyber.mp/guides/client/overrides/ (override)
        game[hostMode](cls, method, chainCallback(hostMode, slot, lifetime));
        slot.status = 'installed';
      } catch (error) {
        // A host that retained the callback before throwing now sees an empty, inert slot.
        slot.status = 'failed';
        for (const x of slot.bindings.slice()) release(x);
        if (slots.get(key) === slot) slots.delete(key);
        throw error;
      }
    }
    try {
      slot.cancelPending = schedule(install) || null;
    } catch (error) {
      slot.status = 'failed';
      for (const x of slot.bindings.slice()) release(x);
      if (slots.get(key) === slot) slots.delete(key);
      throw error;
    }
    return token;
  }

  function detachToken(entry, token) {
    const b = typeof token === 'string' ? tokens.get(token) : undefined;
    if (!b || b.owner !== entry) return false;
    return release(b);
  }

  // Upstream HookingSystem::Detach(plugin, target): every hook of that plugin at that target; count > 0.
  function detachTarget(entry, target) {
    if (!target || typeof target !== 'object') return 0;
    const {className, methodName, mode} = target;
    const wanted = mode === undefined ? null : hookChainMode(hookChainModes, mode);
    if (mode !== undefined && !wanted) return 0;
    let count = 0;
    for (const b of [...tokens.values()]) {
      if (b.owner === entry && b.slot.cls === className && b.slot.method === methodName &&
          (wanted === null || b.slot.mode === wanted) && release(b)) count++;
    }
    return count;
  }

  function detachAll(entry) {
    let count = 0;
    for (const b of [...tokens.values()]) if (b.owner === entry && release(b)) count++;
    return count;
  }

  return Object.freeze({
    attach, detachToken, detachTarget, detachAll,
    pause() { lifetime.active = false; },
    clear() {
      lifetime.active = false;
      cleared = true;
      for (const b of [...tokens.values()]) release(b);
      for (const slot of slots.values()) {
        if (slot.cancelPending) { try { slot.cancelPending(); } catch (_) {} }
        slot.cancelPending = null;
        slot.dispatch = null;
      }
      slots.clear();
    },
    counts() {
      let installed = 0;
      for (const slot of slots.values()) if (slot.status === 'installed') installed++;
      return {targets:slots.size, installed, bindings:total};
    }
  });
}

// v1 Hooking facade (RED4ext.SDK include/RED4ext/Api/v1/Hooking.hpp; RED4ext src/dll/v1/Funcs.cpp).
// Attach(handle, target, detour, original) -> bool; Detach(handle, target) -> bool.
// schedule(entry) returns the install scheduler (core.js defers installs to onInit); default installs now.
function createV1Hooking({chains, getEntry, requireClient, logWarn, schedule = () => install => { install(); return null; }}) {
  const warn = (msg) => { try { logWarn(msg); } catch (_) {} };
  const modes = {before:'observeBefore', after:'observeAfter', override:'override'};
  const holders = new WeakMap(); // original holder -> live binding token
  function Attach(handle, target, detour, original) {
    const entry = getEntry(handle);
    if (!entry) { warn('Attach: unknown plugin handle'); return false; }
    if (typeof target === 'number' || typeof target === 'bigint') {
      throw Error('Address-based Attach unavailable; specify {className,methodName,mode}');
    }
    if (target === null || target === undefined || typeof detour !== 'function') {
      warn('One of the required parameters for attaching hook is NULL');
      return false;
    }
    if (typeof target !== 'object' || !hookChainMode(modes, target.mode) || typeof target.className !== 'string' ||
        !target.className.length || typeof target.methodName !== 'string' || !target.methodName.length) {
      warn('Attach: target must be {className, methodName, mode:"before"|"after"|"override"}');
      return false;
    }
    if (original !== undefined && original !== null && (typeof original !== 'object' || Object.isFrozen(original))) {
      warn('Attach: original must be a writable object holder');
      return false;
    }
    if (['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'].includes(detour.constructor?.name)) {
      warn('Attach: detour must be synchronous (https://docs.cyber.mp/guides/client/overrides/)');
      return false;
    }
    requireClient(entry);
    const mode = hookChainMode(modes, target.mode);
    const stack = []; // continuations of the calls currently executing this detour (reentrancy safe)
    const fn = mode === 'override'
      ? (...args) => {
          stack.push(args[args.length - 1]);
          try { return detour(...args); } finally { stack.pop(); }
        }
      : detour;
    let token;
    try {
      token = chains.attach(entry, mode, target.className, target.methodName, fn, schedule(entry),
        original ? () => { if (holders.get(original) === token) { original.call = null; holders.delete(original); } } : undefined);
    } catch (error) {
      warn('The hook requested at ' + target.className + '.' + target.methodName + ' could not be attached: ' + String(error));
      return false;
    }
    if (original) {
      holders.set(original, token);
      original.call = (...args) => {
        if (mode !== 'override') throw Error('original is only available for override hooks');
        if (!stack.length) throw Error('original is only callable during the hooked call');
        return stack[stack.length - 1](...args);
      };
    }
    return true;
  }
  function Detach(handle, target) {
    const entry = getEntry(handle);
    if (!entry) { warn('Detach: unknown plugin handle'); return false; }
    if (typeof target === 'number' || typeof target === 'bigint') {
      throw Error('Address-based Detach unavailable; specify {className,methodName,mode?} or a hook token');
    }
    if (target === null || target === undefined) {
      warn('One of the required parameters for detaching hook is NULL');
      return false;
    }
    if (typeof target === 'string') return chains.detachToken(entry, target);
    if (typeof target === 'object') {
      const count = chains.detachTarget(entry, target);
      if (!count) warn('No hooks attached at ' + target.className + '.' + target.methodName + ' were found');
      return count > 0;
    }
    warn('Detach: target must be {className, methodName, mode?} or a hook token');
    return false;
  }
  return Object.freeze({Attach, Detach});
}
