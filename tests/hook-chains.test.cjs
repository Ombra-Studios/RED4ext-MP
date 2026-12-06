const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'hook-chains.js'), 'utf8');
const lib = vm.runInNewContext(source + '\n({createHookChains, createV1Hooking})', {console});

function fakeGame() {
  const registrations = [];
  const game = {};
  for (const mode of ['override', 'observeBefore', 'observeAfter']) {
    game[mode] = (cls, method, fn) => registrations.push({mode, cls, method, fn});
  }
  return {game, registrations};
}
const plain = x => JSON.parse(JSON.stringify(x));
const entry = id => ({info:{id}, cleanups:[]});
const now = install => { install(); return null; };

function setup() {
  const {game, registrations} = fakeGame();
  const errors = [];
  const chains = lib.createHookChains(game, (e, phase, error) => errors.push([e.info.id, phase, String(error.message ?? error)]));
  return {game, registrations, errors, chains, a:entry('alpha'), b:entry('beta'), c:entry('gamma')};
}

test('two plugins overriding one method share one host registration, last attached runs first', () => {
  const h = setup(), order = [];
  h.chains.attach(h.a, 'override', 'Hud', 'Format', (self, text, next) => { order.push('a'); return next(text + '-a'); }, now);
  h.chains.attach(h.b, 'override', 'Hud', 'Format', (self, text, next) => { order.push('b'); return next(text + '-b'); }, now);
  assert.equal(h.registrations.length, 1);
  const self = {};
  const result = h.registrations[0].fn(self, 'x', text => { order.push('orig'); return text + '!'; });
  // Detours semantics: the newest detour (beta) runs first, its trampoline reaches alpha, then the game.
  assert.deepEqual(order, ['b', 'a', 'orig']);
  assert.equal(result, 'x-b-a!');
  assert.deepEqual(plain(h.chains.counts()), {targets:1, installed:1, bindings:2});
});

test('a detour that does not call next blocks the rest of the chain', () => {
  const h = setup();
  let reached = 0;
  h.chains.attach(h.a, 'override', 'Hud', 'Format', () => { reached++; return 'a'; }, now);
  h.chains.attach(h.b, 'override', 'Hud', 'Format', () => 'blocked', now);
  assert.equal(h.registrations[0].fn({}, 1, () => { reached++; }), 'blocked');
  assert.equal(reached, 0);
});

test('a throwing detour is reported and falls through with the arguments it received', () => {
  const h = setup();
  h.chains.attach(h.a, 'override', 'Hud', 'Format', (s, n, next) => next(n * 10), now);
  h.chains.attach(h.b, 'override', 'Hud', 'Format', () => { throw Error('broken'); }, now);
  assert.equal(h.registrations[0].fn({}, 2, n => n + 1), 21);
  assert.deepEqual(h.errors, [['beta', 'Hook.override', 'broken']]);
});

test('a detour that throws after calling next does not replay the continuation', () => {
  const h = setup();
  let originals = 0;
  h.chains.attach(h.a, 'override', 'C', 'M', (s, next) => { next(); throw Error('late'); }, now);
  assert.equal(h.registrations[0].fn({}, () => { originals++; return 5; }), 5);
  assert.equal(originals, 1);
  assert.equal(h.errors.length, 1);
});

test('async override results are rejected, reported and the chain falls through', async () => {
  const h = setup();
  h.chains.attach(h.a, 'override', 'C', 'M', () => Promise.reject(Error('later')), now);
  assert.equal(h.registrations[0].fn({}, 3, n => n), 3);
  await new Promise(r => setImmediate(r));
  assert.match(h.errors[0][2], /Async override/);
  assert.throws(() => h.chains.attach(h.a, 'override', 'C', 'M', async () => 1, now), /synchronous/);
  assert.throws(() => h.chains.attach(h.a, 'override', 'C', 'M', function* () {}, now), /synchronous/);
});

test('observers run in attach order, isolate failures and reject async results', async () => {
  const h = setup(), seen = [];
  h.chains.attach(h.a, 'before', 'Hud', 'Paint', (self, x) => seen.push(['a', x]), now);
  h.chains.attach(h.b, 'before', 'Hud', 'Paint', () => { throw Error('b fails'); }, now);
  h.chains.attach(h.c, 'before', 'Hud', 'Paint', () => Promise.resolve(1), now);
  h.chains.attach(h.c, 'observeBefore', 'Hud', 'Paint', (self, x) => seen.push(['c', x]), now);
  h.chains.attach(h.a, 'after', 'Hud', 'Paint', () => seen.push(['after']), now);
  assert.deepEqual(h.registrations.map(r => r.mode), ['observeBefore', 'observeAfter']);
  assert.equal(h.registrations[0].fn({}, 7), undefined);
  h.registrations[1].fn({});
  await new Promise(r => setImmediate(r));
  assert.deepEqual(seen, [['a', 7], ['c', 7], ['after']]);
  assert.deepEqual(h.errors.map(e => e[0]), ['beta', 'gamma']);
});

test('detachTarget removes all of a plugin hooks at a target and leaves other plugins', () => {
  const h = setup(), seen = [];
  h.chains.attach(h.a, 'override', 'C', 'M', (s, next) => { seen.push('a1'); return next(); }, now);
  h.chains.attach(h.a, 'override', 'C', 'M', (s, next) => { seen.push('a2'); return next(); }, now);
  h.chains.attach(h.b, 'override', 'C', 'M', (s, next) => { seen.push('b'); return next(); }, now);
  h.chains.attach(h.a, 'before', 'C', 'M', () => seen.push('obs'), now);
  assert.equal(h.chains.detachTarget(h.a, {className:'C', methodName:'M', mode:'override'}), 2);
  assert.equal(h.chains.detachTarget(h.a, {className:'C', methodName:'M', mode:'override'}), 0);
  h.registrations[0].fn({}, () => seen.push('orig'));
  assert.deepEqual(seen, ['b', 'orig']);
  assert.equal(h.chains.detachTarget(h.a, {className:'C', methodName:'M'}), 1); // mode omitted: every mode
  assert.equal(h.chains.detachTarget(h.a, {className:'C', methodName:'M', mode:'sideways'}), 0);
  assert.equal(h.chains.detachTarget(h.a, null), 0);
  assert.equal(h.chains.counts().bindings, 1);
});

test('detachToken checks the owner and detachAll runs from the plugin unload cleanup', () => {
  const h = setup();
  const t1 = h.chains.attach(h.a, 'override', 'C', 'M', (s, next) => next() + 1, now);
  h.chains.attach(h.a, 'after', 'C', 'N', () => {}, now);
  assert.equal(h.chains.detachToken(h.b, t1), false);
  assert.equal(h.chains.detachToken(h.a, 'nope'), false);
  assert.equal(h.chains.detachToken(h.a, 42), false);
  assert.equal(h.a.cleanups.length, 1, 'one unload cleanup per plugin');
  for (const fn of h.a.cleanups.splice(0)) fn();
  assert.equal(h.chains.counts().bindings, 0);
  assert.equal(h.chains.detachToken(h.a, t1), false);
  // Every binding is gone: the retained override is a pass-through, observers are no-ops.
  assert.equal(h.registrations[0].fn({}, () => 9), 9);
  assert.equal(h.chains.detachAll(h.a), 0);
});

test('pause makes retained host callbacks inert immediately; clear drops everything', () => {
  const h = setup();
  let observed = 0;
  h.chains.attach(h.a, 'override', 'C', 'M', () => 'hooked', now);
  h.chains.attach(h.a, 'after', 'C', 'M', () => observed++, now);
  h.chains.pause();
  assert.equal(h.registrations[0].fn({}, 4, n => n * 2), 8);
  h.registrations[1].fn({});
  assert.equal(observed, 0);
  h.chains.clear();
  assert.equal(h.registrations[0].fn({}, 4, n => n * 2), 8);
  assert.deepEqual(plain(h.chains.counts()), {targets:0, installed:0, bindings:0});
  assert.throws(() => h.chains.attach(h.a, 'override', 'C', 'M', () => 1, now), /stopped/);
  assert.throws(() => h.registrations[0].fn({}, 1), /wrapped method/);
});

test('deferred install registers once, and detaching before install cancels it', () => {
  const h = setup();
  const queue = [];
  const later = install => { queue.push(install); return () => { queue.splice(queue.indexOf(install), 1); }; };
  const t = h.chains.attach(h.a, 'override', 'C', 'M', () => 1, later);
  assert.equal(h.chains.detachToken(h.a, t), true);
  assert.equal(queue.length, 0);
  h.chains.attach(h.a, 'override', 'C', 'M', () => 1, later);
  h.chains.attach(h.b, 'override', 'C', 'M', (s, next) => next(), later);
  assert.equal(queue.length, 1);
  assert.equal(h.registrations.length, 0);
  queue.shift()();
  assert.equal(h.registrations.length, 1);
  assert.equal(h.registrations[0].fn({}, () => 0), 1);
});

test('host rejection releases the bindings and rethrows; reuse after all detached keeps one registration', () => {
  const h = setup();
  const original = h.game.override;
  h.game.override = () => { throw Error('host rejected'); };
  assert.throws(() => h.chains.attach(h.a, 'override', 'C', 'M', () => 1, now), /host rejected/);
  assert.equal(h.chains.counts().bindings, 0);
  h.game.override = original;
  const t = h.chains.attach(h.a, 'override', 'C', 'M', () => 1, now);
  h.chains.detachToken(h.a, t);
  h.chains.attach(h.b, 'override', 'C', 'M', () => 2, now);
  assert.equal(h.registrations.length, 1);
  assert.equal(h.registrations[0].fn({}, () => 0), 2);
  const bare = lib.createHookChains({}, () => {});
  assert.throws(() => bare.attach(h.a, 'override', 'C', 'M', () => 1, now), /unavailable: override/);
});

test('a detour may detach itself and attach a replacement during a call', () => {
  const h = setup();
  let first;
  first = h.chains.attach(h.a, 'override', 'C', 'M', (s, n, next) => {
    h.chains.detachToken(h.a, first);
    h.chains.attach(h.b, 'override', 'C', 'M', () => 'replacement', now);
    return next(n);
  }, now);
  assert.equal(h.registrations[0].fn({}, 3, n => n * 2), 6);
  assert.equal(h.registrations[0].fn({}, 3, n => n * 2), 'replacement');
});

test('limits: 64 bindings per target and 1024 in total', () => {
  const h = setup();
  for (let i = 0; i < 64; i++) h.chains.attach(h.a, 'after', 'C', 'M', () => {}, now);
  assert.throws(() => h.chains.attach(h.a, 'after', 'C', 'M', () => {}, now), /chain limit/);
  for (let i = 64; i < 1024; i++) h.chains.attach(h.a, 'after', 'C', 'M' + Math.floor(i / 64), () => {}, now);
  assert.throws(() => h.chains.attach(h.a, 'after', 'D', 'M', () => {}, now), /Hook limit/);
  assert.equal(h.chains.counts().bindings, 1024);
});

test('invalid arguments are rejected', () => {
  const h = setup();
  assert.throws(() => h.chains.attach(h.a, 'sideways', 'C', 'M', () => {}, now), /mode/);
  assert.throws(() => h.chains.attach(h.a, 'before', '', 'M', () => {}, now), /nonempty/);
  assert.throws(() => h.chains.attach({}, 'before', 'C', 'M', () => {}, now), /entry/);
  assert.throws(() => h.chains.attach(h.a, 'before', 'C', 'M', () => {}, null), /scheduler/);
  assert.ok(Object.isFrozen(h.chains));
});

function facade() {
  const h = setup();
  const entries = {alpha:h.a, beta:h.b};
  const warnings = [];
  const v1 = lib.createV1Hooking({chains:h.chains, getEntry:id => entries[id] || null,
    requireClient:() => {}, logWarn:m => warnings.push(m), schedule:() => now});
  return {...h, v1, warnings};
}
const T = {className:'Hud', methodName:'Format', mode:'override'};

test('v1 Attach returns false for unknown handles, null targets and non-function detours', () => {
  const f = facade();
  assert.equal(f.v1.Attach('ghost', T, () => {}), false);
  assert.equal(f.v1.Attach('alpha', null, () => {}), false);
  assert.equal(f.v1.Attach('alpha', undefined, () => {}), false);
  assert.equal(f.v1.Attach('alpha', T, null), false);
  assert.equal(f.v1.Attach('alpha', {className:'Hud', methodName:'Format', mode:'x'}, () => {}), false);
  assert.equal(f.v1.Attach('alpha', T, () => {}, 'not-an-object'), false);
  assert.equal(f.v1.Attach('alpha', T, async () => {}), false);
  assert.throws(() => f.v1.Attach('alpha', 0x140AD5F70, () => {}), /Address-based Attach unavailable/);
  assert.throws(() => f.v1.Attach('alpha', 10n, () => {}), /unavailable/);
  assert.ok(f.warnings.length >= 6);
  assert.equal(f.registrations.length, 0);
});

test('v1 original.call is only callable during the hooked call and is nulled on Detach', () => {
  const f = facade();
  const original = {};
  assert.equal(f.v1.Attach('alpha', T, (self, text) => original.call(text) + '?', original), true);
  assert.throws(() => original.call('x'), /only callable during the hooked call/);
  assert.equal(f.registrations[0].fn({}, 'hi', t => t + '!'), 'hi!?');
  assert.equal(f.v1.Detach('alpha', T), true);
  assert.equal(original.call, null); // upstream sets *aOriginal = nullptr on detach
  assert.equal(f.v1.Detach('alpha', T), false);
  assert.equal(f.registrations[0].fn({}, 'hi', t => t), 'hi');
});

test('v1 original.call is reentrancy safe and chains across plugins', () => {
  const f = facade();
  const oa = {}, ob = {};
  let depth = 0;
  f.v1.Attach('alpha', T, (self, n) => oa.call(n + 1), oa);
  f.v1.Attach('beta', T, (self, n) => {
    if (depth++ === 0) f.registrations[0].fn({}, 100, x => x); // nested call of the same hooked method
    return ob.call(n * 2);
  }, ob);
  assert.equal(f.registrations[0].fn({}, 1, x => x), 3);
});

test('v1 Detach by target, by token string and invalid targets', () => {
  const f = facade();
  f.v1.Attach('alpha', T, (s, t, next) => next(t), {});
  f.v1.Attach('alpha', {...T, mode:'after'}, () => {});
  assert.equal(f.v1.Detach('beta', T), false);
  assert.equal(f.v1.Detach('ghost', T), false);
  assert.equal(f.v1.Detach('alpha', null), false);
  assert.throws(() => f.v1.Detach('alpha', 123), /Address-based Detach unavailable/);
  assert.throws(() => f.v1.Detach('alpha', 5n), /Address-based Detach unavailable/);
  assert.equal(f.v1.Detach('alpha', true), false);
  assert.equal(f.v1.Detach('alpha', {className:'Hud', methodName:'Format', mode:'constructor'}), false);
  assert.equal(f.v1.Detach('alpha', {className:'Hud', methodName:'Format'}), true);
  assert.equal(f.chains.counts().bindings, 0);
  const token = f.chains.attach(f.a, 'override', 'Hud', 'Format', () => 1, now);
  assert.equal(f.v1.Detach('beta', token), false);
  assert.equal(f.v1.Detach('alpha', token), true);
});

test('a missing host function fails Attach up front, even with a deferred install', () => {
  const queue = [];
  const later = install => { queue.push(install); return () => queue.splice(queue.indexOf(install), 1); };
  const chains = lib.createHookChains({observeBefore() {}}, () => {});
  const a = entry('alpha'), warnings = [];
  const v1 = lib.createV1Hooking({chains, getEntry:id => id === 'alpha' ? a : null, requireClient:() => {},
    logWarn:m => warnings.push(m), schedule:() => later});
  assert.equal(v1.Attach('alpha', {className:'X', methodName:'Y', mode:'override'}, () => {}, {}), false);
  assert.equal(v1.Attach('alpha', {className:'X', methodName:'Y', mode:'after'}, () => {}), false);
  assert.match(warnings[0], /CyberMP API unavailable: override/);
  assert.equal(queue.length, 0, 'nothing scheduled');
  assert.deepEqual(plain(chains.counts()), {targets:0, installed:0, bindings:0});
  assert.equal(a.cleanups.length, 0, 'no binding, no cleanup');
  assert.throws(() => chains.attach(a, 'override', 'X', 'Y', () => 1, later), /unavailable: override/);
  assert.equal(v1.Attach('alpha', {className:'X', methodName:'Y', mode:'before'}, () => {}), true, 'documented host function present');
  assert.equal(queue.length, 1);
});

test('a host function lost before the deferred install still fails the install', () => {
  const h = setup();
  const queue = [];
  h.chains.attach(h.a, 'override', 'C', 'M', () => 1, install => { queue.push(install); return null; });
  delete h.game.override;
  assert.throws(() => queue.shift()(), /unavailable: override/);
  assert.equal(h.chains.counts().bindings, 0);
});

test('errors from the wrapped method propagate unchanged and are not blamed on the detours', () => {
  const h = setup();
  const boom = Error('host boom');
  h.chains.attach(h.a, 'override', 'C', 'M', (s, next) => next(), now);
  h.chains.attach(h.b, 'override', 'C', 'M', (s, next) => next(), now);
  assert.throws(() => h.registrations[0].fn({}, () => { throw boom; }), e => e === boom);
  assert.deepEqual(h.errors, []);
  // A detour that catches the game error and throws its own is still reported, without replaying next.
  h.chains.attach(h.c, 'override', 'C', 'M', (s, next) => { try { return next(); } catch (_) { throw Error('mine'); } }, now);
  let calls = 0;
  assert.equal(h.registrations[0].fn({}, () => { calls++; throw boom; }), undefined);
  assert.equal(calls, 1);
  assert.deepEqual(h.errors, [['gamma', 'Hook.override', 'mine']]);
});

test('prototype names are not hook modes', () => {
  const f = facade();
  for (const mode of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(f.v1.Attach('alpha', {className:'C', methodName:'M', mode}, () => {}), false);
    assert.throws(() => f.chains.attach(f.a, mode, 'C', 'M', () => {}, now), /Invalid hook mode/);
  }
  assert.equal(f.registrations.length, 0);
});

test('v1 original.call on an observer hook throws a clear error', () => {
  const f = facade();
  const holder = {};
  let caught;
  f.v1.Attach('alpha', {...T, mode:'before'}, () => { try { holder.call(); } catch (e) { caught = e; } }, holder);
  f.registrations[0].fn({});
  assert.match(caught.message, /only available for override/);
});
