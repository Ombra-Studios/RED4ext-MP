// Port of RED4ext StateSystem (src/dll/Systems/StateSystem.cpp) and the game state hooks
// (src/dll/States/*.cpp). Upstream semantics and where the port adapts them:
//  - StateSystem::Run walks a list: a callback returning true is erased, false is kept and makes the
//    pass result false. On an exception upstream logs a warning but never advances the iterator, so the
//    same callback is re-invoked at once (a callback that always throws loops forever). ADAPTED here: the
//    callback is kept, the pass moves on and its result is unchanged. Repeated failures of one callback
//    are reported once until it completes without throwing (no per-frame error spam).
//  - Unload: upstream keeps a failed plugin's StateItems alive through a shared_ptr. ADAPTED here: the
//    plugin's callbacks are removed by its unload cleanup (removeEntry), and Add refuses removed entries.
//  - OnEnter and OnExit run ONE pass each time the engine enters/leaves the state; their pass result
//    is ignored (States::*::OnEnter/OnExit return the engine's own result). False-returning callbacks
//    stay in the list but the state is not entered again, so they do not run again.
//  - OnUpdate: BaseInitialization, Initialization and Shutdown keep the engine in the state while the
//    pass result is false (status = Initialized) and call OnUpdate again next frame. Running ignores the
//    result but the engine calls OnUpdate every frame, so the list keeps running until it is empty.
// CyberMP adaptation: CGameApplication* is replaced by a frozen context and the engine frame loop by a
// documented tick source. CyberMP lifecycle stages cannot be held back, so a pending update does not
// delay the next stage: leaving the state stops its updates and runs OnExit.
//  - client ticks: mp.setTick / mp.clearTick https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
//  - client stages: mp.game.onTweak/onInit/onGameLoaded https://docs.cyber.mp/guides/client/lifecycle/ (via onStage)
//  - server ticks: setTimeout chains https://docs.cyber.mp/guides/recipes/hotreload/
const gameStateClientStages = Object.freeze(['onTweak', 'onInit', 'onGameLoaded']);

function createServerTicks(set = typeof setTimeout === 'function' ? setTimeout : null,
                           clear = typeof clearTimeout === 'function' ? clearTimeout : null) {
  if (typeof set !== 'function') return null;
  return Object.freeze({
    set(fn) {
      const id = {timer:null, live:true};
      const loop = () => {
        if (!id.live) return;
        id.timer = set(() => { id.timer = null; if (!id.live) return; try { fn(); } finally { loop(); } }, 16);
      };
      loop();
      return id;
    },
    clear(id) {
      if (!id || !id.live) return;
      id.live = false;
      if (id.timer !== null && typeof clear === 'function') clear(id.timer);
      id.timer = null;
    }
  });
}

function createClientTicks(mp) {
  if (typeof mp?.setTick !== 'function' || typeof mp?.clearTick !== 'function') return null;
  return Object.freeze({
    set: fn => mp.setTick(fn),      // https://docs.cyber.mp/reference/client/api/global/mpclient/#settick
    clear: id => mp.clearTick(id)   // https://docs.cyber.mp/reference/client/api/global/mpclient/#cleartick
  });
}

function createGameStateSystem({side, mp = null, report, deliver = fn => fn(), onStage = null, ticks, values}) {
  if (side !== 'client' && side !== 'server') throw Error('Invalid runtime side');
  if (!values || typeof values !== 'object') throw Error('Missing EGameStateType');
  if (typeof report !== 'function' || typeof deliver !== 'function') throw Error('Invalid state system options');
  const names = [];
  for (const [name, value] of Object.entries(values)) names[value] = name;
  const SHUTDOWN = values.Shutdown, RUNNING = values.Running;
  if (ticks === undefined) ticks = side === 'client' ? createClientTicks(mp) : createServerTicks();
  const lists = names.map(() => ({OnEnter:[], OnUpdate:[], OnExit:[]}));
  const hooked = new Set();
  const armed = new WeakSet(), removed = new WeakSet(); // entries with an unload cleanup / already unloaded
  let current = -1, highest = -1, stage = null, frame = 0, stopped = false, shutdownDone = false;
  let tick = null, tickGeneration = 0;
  const staleTicks = [];
  const badFn = fn => typeof fn !== 'function' ||
    ['AsyncFunction','GeneratorFunction','AsyncGeneratorFunction'].includes(fn.constructor?.name);
  const thenable = v => v !== null && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';

  function context(type) {
    return Object.freeze({state:type, stateName:names[type], side, stage, frame});
  }

  // StateSystem::Run. Returns the pass result: false if any callback returned false.
  function run(type, key) {
    const list = lists[type][key], ctx = context(type);
    let result = true;
    for (const item of list.slice()) {
      if (!list.includes(item)) continue;
      try {
        const value = item.fn.call(item.handlers, ctx);
        if (thenable(value)) {
          Promise.resolve(value).catch(() => {});
          throw Error('Game state callbacks must be synchronous');
        }
        // Anything but false counts as true (JS callbacks may omit the return; upstream returns bool).
        item.failing = false;
        if (value === false) result = false;
        else list.splice(list.indexOf(item), 1);
      } catch (error) {
        // Upstream warns and re-invokes at once; here the callback is kept and the pass moves on.
        if (!item.failing) report(item.entry, names[type] + '.' + key, error);
        item.failing = true;
      }
    }
    return result;
  }

  let tickType = -1;
  function cancelTick() {
    tickGeneration++;
    if (tick === null) return;
    const id = tick, type = tickType;
    tick = null;
    try { ticks.clear(id); } catch (error) {
      staleTicks.push(id);
      reportState(type, names[type] + '.clearTick', error);
    }
  }
  // Tick problems are reported to every plugin that still waits for an update of that state.
  function reportState(type, phase, error) {
    const owners = new Set(lists[type]?.OnUpdate.map(item => item.entry));
    for (const owner of owners) report(owner, phase, error);
  }

  function update(type) {
    frame++;
    const done = run(type, 'OnUpdate');
    return type === RUNNING ? lists[type].OnUpdate.length === 0 : done;
  }

  function startTicking(type) {
    if (tick !== null || stopped || !lists[type].OnUpdate.length) return;
    if (!ticks) { reportState(type, names[type] + '.OnUpdate', side === 'server' ? 'server tick unavailable' : 'CyberMP tick API unavailable'); return; }
    const token = ++tickGeneration;
    const onTick = () => {
      if (token !== tickGeneration) return;
      deliver(() => {
        if (token !== tickGeneration || stopped || current !== type) return;
        if (update(type)) cancelTick();
      });
    };
    try { tick = ticks.set(onTick); tickType = type; } catch (error) {
      tick = null;
      reportState(type, names[type] + '.setTick', error);
    }
  }

  function leave() {
    if (current < 0) return;
    const type = current;
    cancelTick();
    current = -1;
    run(type, 'OnExit'); // One pass; result ignored like States::*::OnExit.
  }

  function enterNow(type) {
    if (stopped || type <= highest) return;
    leave();
    if (stopped) return;
    if (type === SHUTDOWN) { runShutdown(); return; }
    highest = type;
    current = type;
    run(type, 'OnEnter'); // One pass; result ignored like States::*::OnEnter.
    if (stopped || current !== type) return;
    // Initialization-like states get their first update immediately; Running updates on frames.
    if (type !== RUNNING && lists[type].OnUpdate.length && update(type)) return;
    if (current === type) startTicking(type);
  }

  function runShutdown() {
    if (shutdownDone) return;
    shutdownDone = true;
    leave();
    highest = current = SHUTDOWN;
    run(SHUTDOWN, 'OnEnter');
    frame++;
    // No frame follows resourceStop: one OnUpdate pass only (upstream would repeat until true).
    if (lists[SHUTDOWN].OnUpdate.length && !run(SHUTDOWN, 'OnUpdate')) {
      for (const item of lists[SHUTDOWN].OnUpdate) {
        report(item.entry, 'Shutdown.OnUpdate', 'No further tick is available during shutdown');
      }
    }
    run(SHUTDOWN, 'OnExit');
    current = -1;
  }

  // Unload cleanup: drop every callback of the entry, stop ticking when nothing is left to update.
  function removeEntry(entry) {
    if (!entry || typeof entry !== 'object') return 0;
    removed.add(entry);
    armed.delete(entry);
    let count = 0;
    for (const l of lists) {
      for (const key of ['OnEnter', 'OnUpdate', 'OnExit']) {
        const list = l[key];
        for (let i = list.length - 1; i >= 0; i--) if (list[i].entry === entry) { list.splice(i, 1); count++; }
      }
    }
    if (current >= 0 && tick !== null && !lists[current].OnUpdate.length) cancelTick();
    return count;
  }

  function add(entry, type, state) {
    if (!entry || !entry.info) throw Error('Invalid plugin entry');
    if (removed.has(entry)) {
      report(entry, 'GameStates.Add', 'Plugin inactive');
      return false;
    }
    if (!Number.isInteger(type) || !names[type]) {
      report(entry, 'GameStates.Add', 'State with type ' + String(type) + ' is not handled');
      return false;
    }
    if (!state || typeof state !== 'object') {
      report(entry, 'GameStates.Add', "The state's address is NULL");
      return false;
    }
    const picked = {};
    for (const key of ['OnEnter', 'OnUpdate', 'OnExit']) {
      const fn = state[key];
      if (fn === undefined || fn === null) continue;
      if (badFn(fn)) throw Error('Invalid game state callback: ' + key + ' must be synchronous');
      picked[key] = fn;
    }
    const stateName = names[type];
    if (stopped || shutdownDone || type < highest || (type === highest && type !== current)) {
      report(entry, stateName + '.Add', 'State already ended; callbacks would never run');
      return false;
    }
    if (picked.OnUpdate && type !== SHUTDOWN && !ticks) {
      report(entry, stateName + '.Add', side === 'server' ? 'server tick unavailable' : 'CyberMP tick API unavailable');
      return false;
    }
    if (side === 'client' && type !== SHUTDOWN && !hooked.has(type) && type !== current) {
      if (typeof onStage !== 'function') {
        report(entry, stateName + '.Add', 'CyberMP lifecycle API unavailable');
        return false;
      }
      try {
        onStage(gameStateClientStages[type], () => { stage = gameStateClientStages[type]; enter(type); });
      } catch (error) {
        report(entry, stateName + '.Add', error);
        return false;
      }
      hooked.add(type);
    }
    for (const key of Object.keys(picked)) {
      lists[type][key].push({entry, handlers:state, fn:picked[key], failing:false});
    }
    if (Array.isArray(entry.cleanups) && !armed.has(entry)) {
      armed.add(entry);
      entry.cleanups.push(() => removeEntry(entry));
    }
    if (picked.OnUpdate && current === type) startTicking(type);
    return true;
  }

  function enter(type) {
    if (!Number.isInteger(type) || !names[type]) throw Error('Invalid game state: ' + type);
    deliver(() => enterNow(type));
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    cancelTick();
    for (const id of staleTicks.splice(0)) { try { ticks.clear(id); } catch (_) {} }
  }

  return Object.freeze({
    add, enter, removeEntry,
    // A stage change or stop closes the open state (runs its OnExit once).
    leaveAll() { leave(); },
    // resourceStop: close the open state, run Shutdown once, then clear every list (StateSystem::Shutdown).
    shutdown(nextStage = 'resourceStop') {
      stage = nextStage;
      cancelTick();
      try { runShutdown(); } finally {
        stop();
        for (const l of lists) { l.OnEnter.length = 0; l.OnUpdate.length = 0; l.OnExit.length = 0; }
      }
    },
    setStage(name) { stage = typeof name === 'string' ? name : null; },
    counts() {
      return {current, currentName:names[current] ?? null, frame, ticking:tick !== null, stopped,
        states:names.map((name, i) => ({name, onEnter:lists[i].OnEnter.length, onUpdate:lists[i].OnUpdate.length, onExit:lists[i].OnExit.length}))};
    },
    stop
  });
}
