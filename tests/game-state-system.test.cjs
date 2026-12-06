const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'game-state-system.js'), 'utf8');
const load = (context = {}) => vm.runInNewContext(source + '\n({createGameStateSystem, createServerTicks, createClientTicks})', {console, ...context});
const lib = load();
const values = Object.freeze({BaseInitialization:0, Initialization:1, Running:2, Shutdown:3});
const plain = x => JSON.parse(JSON.stringify(x));

function fakeTicks() {
  const live = new Map();
  let seq = 0;
  return {live, set(fn) { const id = ++seq; live.set(id, fn); return id; }, clear(id) { assert.ok(live.delete(id), 'clear a live tick once'); },
    frame() { for (const fn of [...live.values()]) fn(); }};
}

function client(opts = {}) {
  const stages = {}, errors = [], trace = [], dispatched = [...(opts.dispatched || [])];
  const ticks = opts.ticks === undefined ? fakeTicks() : opts.ticks;
  const onStage = (name, fn) => {
    if (dispatched.includes(name)) throw Error('Stage already dispatched: ' + name);
    (stages[name] ??= []).push(fn); return true;
  };
  const system = lib.createGameStateSystem({side:'client', report:(e, phase, error) => errors.push([e.info.id, phase, String(error?.message ?? error)]),
    onStage, ticks, values, deliver:opts.deliver});
  // Mirrors core.js dispatch: a stage dispatches once, closes the open state, then runs its callbacks.
  const emit = name => { if (dispatched.includes(name)) return; dispatched.push(name); system.leaveAll(); for (const fn of stages[name] || []) fn(); };
  return {system, ticks, errors, trace, emit, stages, log:v => trace.push(v)};
}
const plugin = id => ({info:{id}, cleanups:[]});
const P = plugin('probe');

test('OnUpdate: true erases, false repeats on later ticks until it returns true', () => {
  const h = client();
  let n = 0;
  assert.equal(h.system.add(P, 0, {OnUpdate() { h.log('a' + n); return ++n === 3; }}), true);
  assert.equal(h.system.add(P, 0, {OnUpdate() { h.log('b'); return true; }}), true);
  h.emit('onTweak');
  assert.deepEqual(h.trace, ['a0', 'b']);   // first pass runs on entry; b is erased
  h.ticks.frame(); h.ticks.frame();
  assert.deepEqual(h.trace, ['a0', 'b', 'a1', 'a2']);
  assert.equal(h.ticks.live.size, 0, 'pass result true ends the updates');
  h.ticks.frame();
  assert.equal(h.trace.length, 4);
});

test('OnEnter runs one pass; false keeps the callback but it is not retried (upstream States::*::OnEnter ignore the result)', () => {
  const h = client();
  h.system.add(P, 1, {OnEnter() { h.log('enter'); return false; }, OnUpdate() { h.log('update'); return false; }});
  h.emit('onInit');
  h.ticks.frame(); h.ticks.frame();
  assert.deepEqual(h.trace, ['enter', 'update', 'update', 'update']);
  assert.equal(plain(h.system.counts()).states[1].onEnter, 1, 'kept in the list, as StateSystem::Run does');
});

test('an exception keeps the callback, is reported, and does not make the pass false', () => {
  const h = client();
  let calls = 0;
  h.system.add(P, 0, {OnUpdate() { calls++; throw Error('boom'); }});
  h.system.add(plugin('other'), 0, {OnUpdate: () => true});
  h.emit('onTweak');
  // Pass result stays true (the other callback returned true): initialization states stop updating.
  assert.equal(h.ticks.live.size, 0);
  assert.equal(calls, 1);
  assert.deepEqual(h.errors, [['probe', 'BaseInitialization.OnUpdate', 'boom']]);
  assert.equal(plain(h.system.counts()).states[0].onUpdate, 1, 'throwing callback is kept');
});

test('Running keeps ticking while any callback remains, including a throwing one', () => {
  const h = client();
  let k = 0;
  h.system.add(P, 2, {OnUpdate() { h.log('r' + k); return ++k >= 2; }});
  h.system.add(P, 2, {OnUpdate() { throw Error('every frame'); }});
  h.emit('onGameLoaded');
  assert.deepEqual(h.trace, [], 'Running updates on frames only');
  h.ticks.frame(); h.ticks.frame(); h.ticks.frame();
  assert.deepEqual(h.trace, ['r0', 'r1']);
  assert.equal(h.errors.length, 1, 'a repeatedly throwing callback is reported once until it succeeds');
  assert.equal(h.ticks.live.size, 1);
});

test('a failing callback is reported again after it recovers and fails anew', () => {
  const h = client();
  const plan = ['throw', 'throw', 'ok', 'throw'];
  h.system.add(P, 2, {OnUpdate() { const step = plan.shift(); if (step === 'throw') throw Error('x'); return plan.length ? false : true; }});
  h.emit('onGameLoaded');
  for (let i = 0; i < 4; i++) h.ticks.frame();
  assert.equal(h.errors.length, 2);
});

test('unload cleanup removes the plugin callbacks, stops ticking and refuses later Add', () => {
  const h = client();
  const dead = plugin('dead'), live = plugin('live');
  let deadRuns = 0;
  assert.equal(h.system.add(dead, 2, {OnUpdate() { deadRuns++; return false; }, OnExit() { deadRuns++; }}), true);
  assert.equal(h.system.add(dead, 1, {OnEnter() { deadRuns++; }}), true);
  assert.equal(dead.cleanups.length, 1, 'one unload cleanup per plugin');
  h.system.add(live, 2, {OnExit() { h.log('live exit'); }});
  h.emit('onGameLoaded');
  h.ticks.frame();
  assert.equal(deadRuns, 1);
  assert.equal(h.ticks.live.size, 1);
  for (const fn of dead.cleanups.splice(0)) fn();
  assert.equal(h.ticks.live.size, 0, 'nothing left to update: the tick is cancelled');
  h.ticks.frame(); h.ticks.frame();
  assert.equal(deadRuns, 1);
  assert.equal(h.system.add(dead, 2, {OnUpdate: () => false}), false);
  assert.deepEqual(h.errors, [['dead', 'GameStates.Add', 'Plugin inactive']]);
  h.system.shutdown();
  assert.deepEqual(h.trace, ['live exit']);
  assert.equal(h.system.removeEntry(null), 0);
});

test('removing one plugin keeps the tick alive for the others', () => {
  const h = client();
  const a = plugin('a'), b = plugin('b');
  let bRuns = 0;
  h.system.add(a, 2, {OnUpdate: () => false});
  h.system.add(b, 2, {OnUpdate() { bRuns++; return false; }});
  h.emit('onGameLoaded');
  assert.equal(h.system.removeEntry(a), 1);
  h.ticks.frame(); h.ticks.frame();
  assert.equal(bRuns, 2);
  assert.equal(h.ticks.live.size, 1);
});

test('context object is frozen, describes the state and the frame increments per tick', () => {
  const h = client();
  const seen = [];
  h.system.add(P, 1, {
    OnEnter(ctx) { seen.push(ctx); },
    OnUpdate(ctx) { seen.push(ctx); return seen.length >= 4; },
    OnExit(ctx) { seen.push(ctx); }
  });
  h.emit('onInit'); h.ticks.frame(); h.ticks.frame(); h.emit('onGameLoaded');
  assert.ok(seen.every(c => Object.isFrozen(c)));
  assert.deepEqual(plain(seen.map(c => [c.state, c.stateName, c.side, c.stage, c.frame])), [
    [1, 'Initialization', 'client', 'onInit', 0], [1, 'Initialization', 'client', 'onInit', 1],
    [1, 'Initialization', 'client', 'onInit', 2], [1, 'Initialization', 'client', 'onInit', 3],
    [1, 'Initialization', 'client', 'onInit', 3]
  ]);
  assert.throws(() => { 'use strict'; seen[0].frame = 9; });
});

test('handlers keep their this binding and OnExit runs once on the next stage', () => {
  const h = client();
  const state = {name:'mine', OnEnter() { h.log(this.name); }, OnExit() { h.log('exit ' + this.name); return false; }};
  h.system.add(P, 0, state);
  h.emit('onTweak'); h.emit('onInit'); h.emit('onGameLoaded');
  assert.deepEqual(h.trace, ['mine', 'exit mine']);
});

test('Shutdown runs a single pass of OnEnter, OnUpdate and OnExit and reports a pending update', () => {
  const h = client();
  h.system.add(P, 2, {OnUpdate: () => false, OnExit: () => h.log('exit running')});
  h.system.add(P, 3, {OnEnter: () => h.log('shutdown'), OnUpdate() { h.log('last'); return false; }, OnExit: () => h.log('closed')});
  h.emit('onGameLoaded'); h.ticks.frame();
  h.system.shutdown();
  h.system.shutdown();
  assert.deepEqual(h.trace, ['exit running', 'shutdown', 'last', 'closed']);
  assert.equal(h.ticks.live.size, 0);
  assert.deepEqual(h.errors.map(e => e[1]), ['Shutdown.OnUpdate']);
  assert.equal(h.system.add(P, 3, {}), false, 'no registration after shutdown');
});

test('shutdown before any stage runs only Shutdown', () => {
  const h = client();
  h.system.add(P, 0, {OnExit: () => h.log('unexpected')});
  h.system.add(P, 3, {OnEnter: () => h.log('begin'), OnUpdate: () => { h.log('final'); return true; }, OnExit: () => h.log('end')});
  h.system.shutdown(); h.emit('onTweak');
  assert.deepEqual(h.trace, ['begin', 'final', 'end']);
  assert.equal(h.errors.length, 0);
});

test('async and generator callbacks are rejected with a synchronous message', () => {
  const h = client();
  assert.throws(() => h.system.add(P, 1, {OnUpdate: async () => true}), /synchronous/);
  assert.throws(() => h.system.add(P, 1, {OnEnter: function* () {}}), /synchronous/);
});

test('a returned promise is reported and the callback kept', async () => {
  const h = client();
  h.system.add(P, 1, {OnEnter: () => Promise.reject(Error('later'))});
  h.emit('onInit');
  await new Promise(r => setImmediate(r));
  assert.match(h.errors[0][2], /synchronous/);
});

test('invalid type, missing state, late and tickless registrations return false and report', () => {
  const h = client({dispatched:['onTweak']});
  assert.equal(h.system.add(P, 7, {}), false);
  assert.equal(h.system.add(P, 1.5, {}), false);
  assert.equal(h.system.add(P, 1, null), false);
  assert.equal(h.system.add(P, 0, {OnEnter(){}}), false, 'stage already dispatched');
  h.system.add(P, 1, {OnEnter(){}});
  h.emit('onInit');
  assert.equal(h.system.add(P, 1, {OnUpdate: () => { h.log('late'); return true; }}), true, 'the current state still accepts updates');
  assert.equal(h.system.add(P, 2, {}), true);
  h.ticks.frame();
  assert.deepEqual(h.trace, ['late']);
  h.emit('onGameLoaded');
  assert.equal(h.system.add(P, 1, {}), false, 'a past state can never run');
  const unhooked = client();
  unhooked.emit('onTweak');
  assert.equal(unhooked.system.add(P, 0, {}), false, 'stage passed without a registration');
  assert.equal(h.errors.length, 5);
  const tickless = client({ticks:null});
  assert.equal(tickless.system.add(P, 2, {OnUpdate: () => true}), false);
  assert.match(tickless.errors[0][2], /tick API unavailable/);
  assert.equal(tickless.system.add(P, 3, {OnUpdate: () => true}), true, 'Shutdown needs no tick');
  assert.throws(() => h.system.add(null, 1, {}), /entry/);
});

test('tick failures are reported, the state stays closable, stale ticks are inert', () => {
  const ticks = fakeTicks();
  let fail = true;
  const set = ticks.set;
  ticks.set = fn => { if (fail) { fail = false; throw Error('set'); } return set.call(ticks, fn); };
  const h = client({ticks});
  h.system.add(P, 0, {OnUpdate: () => false, OnExit: () => h.log('exit')});
  h.emit('onTweak');
  assert.equal(ticks.live.size, 0);
  h.emit('onInit');
  assert.deepEqual(h.trace, ['exit']);
  assert.deepEqual(h.errors.map(e => e[1]), ['BaseInitialization.setTick']);
  const g = client();
  g.system.add(P, 1, {OnUpdate: () => { g.log('u'); return false; }});
  g.emit('onInit');
  const stale = [...g.ticks.live.values()][0];
  g.emit('onGameLoaded'); stale();
  assert.deepEqual(g.trace, ['u']);
});

test('updates go through deliver for reentrancy safety', () => {
  const queue = [];
  const h = client({deliver: fn => queue.push(fn)});
  h.system.add(P, 1, {OnEnter: () => h.log('enter'), OnUpdate: () => { h.log('u'); return false; }});
  h.emit('onInit');
  assert.deepEqual(h.trace, []);
  queue.shift()();
  assert.deepEqual(h.trace, ['enter', 'u']);
  h.ticks.frame();
  assert.deepEqual(h.trace, ['enter', 'u']);
  queue.shift()();
  assert.deepEqual(h.trace, ['enter', 'u', 'u']);
});

function fakeTimers() {
  const queue = [];
  return {queue, setTimeout(fn, ms) { assert.equal(ms, 16); const t = {fn}; queue.push(t); return t; },
    clearTimeout(t) { const i = queue.indexOf(t); if (i >= 0) queue.splice(i, 1); },
    advance() { for (const t of queue.splice(0)) t.fn(); }};
}

test('server mapping: states entered at runtime start, ticks on setTimeout(16) chains, Shutdown at resourceStop', () => {
  const timers = fakeTimers(), errors = [], trace = [];
  const server = load({setTimeout:timers.setTimeout, clearTimeout:timers.clearTimeout});
  const system = server.createGameStateSystem({side:'server', report:(e, p, x) => errors.push(p + ':' + x), values});
  let n = 0;
  for (const type of [0, 1, 2, 3]) {
    assert.equal(system.add(P, type, {OnEnter: c => trace.push('E' + type + '@' + c.side),
      OnUpdate: () => { trace.push('U' + type); return type === 2 ? ++n === 2 : true; }, OnExit: () => trace.push('X' + type)}), true);
  }
  system.enter(0); system.enter(1); system.enter(2);
  assert.deepEqual(trace, ['E0@server', 'U0', 'X0', 'E1@server', 'U1', 'X1', 'E2@server']);
  timers.advance(); timers.advance();
  assert.deepEqual(trace.slice(-2), ['U2', 'U2']);
  assert.equal(timers.queue.length, 0, 'Running stops when its list is empty');
  system.enter(1);
  system.shutdown();
  assert.deepEqual(trace.slice(-4), ['X2', 'E3@server', 'U3', 'X3']);
  assert.deepEqual(errors, []);
  assert.throws(() => system.enter(9), /Invalid game state/);
});

test('server without setTimeout refuses OnUpdate registrations', () => {
  const errors = [];
  const system = lib.createGameStateSystem({side:'server', report:(e, p, x) => errors.push(String(x)), values, ticks:null});
  assert.equal(system.add(P, 2, {OnUpdate: () => true}), false);
  assert.equal(system.add(P, 2, {OnEnter: () => true}), true);
  assert.deepEqual(errors, ['server tick unavailable']);
});

test('createServerTicks clears its pending timer and survives a throwing tick', () => {
  const timers = fakeTimers();
  const t = lib.createServerTicks(timers.setTimeout, timers.clearTimeout);
  let calls = 0;
  const id = t.set(() => { calls++; if (calls === 1) throw Error('x'); });
  assert.throws(() => timers.advance(), /x/);
  assert.equal(timers.queue.length, 1, 'the chain continues after a throwing tick');
  timers.advance();
  t.clear(id);
  assert.equal(timers.queue.length, 0);
  assert.equal(calls, 2);
  assert.equal(lib.createServerTicks(null), null);
});

test('createClientTicks uses the documented mp.setTick / mp.clearTick', () => {
  const calls = [];
  const t = lib.createClientTicks({setTick: fn => { calls.push('set'); return 5; }, clearTick: id => calls.push('clear' + id)});
  assert.equal(t.set(() => {}), 5); t.clear(5);
  assert.deepEqual(calls, ['set', 'clear5']);
  assert.equal(lib.createClientTicks({}), null);
});

test('invalid options are rejected', () => {
  assert.throws(() => lib.createGameStateSystem({side:'web', report(){}, values}), /side/);
  assert.throws(() => lib.createGameStateSystem({side:'client', report(){}}), /EGameStateType/);
  const h = client();
  assert.ok(Object.isFrozen(h.system));
});
