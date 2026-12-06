const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(project, 'src', name), 'utf8');
const core = vm.runInNewContext(require('../tools/build.cjs').runtimeSources('client').map(source).join('\n') + '\nRED4extMP', {console});
const silent = {log(){}, info(){}, debug(){}, warn(){}, error(){}};

function host() {
  const handlers = {}, ticks = new Map(), exports = {};
  let sequence = 0;
  function on(event, fn) { (handlers[event] ??= []).push(fn); }
  const game = Object.fromEntries(['onTweak','onInit','onGameLoaded'].map(event => [event, fn => on(event, fn)]));
  const emit = event => (handlers[event] || []).slice().forEach(fn => fn());
  const mp = {
    game, events:{on, onServer:on, emitServer(){}}, exports:(name, fn) => { exports[name] = fn; },
    setTick(fn) { const id = sequence++; ticks.set(id, fn); return id; },
    clearTick(id) { assert.ok(ticks.delete(id), 'clear a live tick exactly once'); }
  };
  return {mp, exports, ticks, emit, frame() { for (const fn of [...ticks.values()]) fn(); }};
}

function runtime(t, install, env = host()) {
  const trace = [], log = value => { trace.push(value); };
  let sdk;
  const plugin = {
    Query:() => ({id:'probe', version:'1.0.0'}),
    Main(handle, reason, api) {
      if (reason === 0) {
        sdk = api;
        install((type, handlers) => api.gameStates.Add(handle, type, handlers), log, rt);
      } else log('unload');
    }
  };
  const rt = core.createRuntime({side:'client', mp:env.mp, plugins:[plugin], log:silent});
  rt.start();
  t.after(() => rt.stop());
  return {...env, rt, trace, sdk};
}

test('initialization updates complete independently, and exits precede the next entry', t => {
  let count = 0;
  const h = runtime(t, (add, log) => {
    add(0, {OnEnter:() => log('base'), OnUpdate() { log('step'); return ++count === 3; }, OnExit:() => log('exit A')});
    add(0, {OnUpdate:() => {log('once');}, OnExit:() => log('exit B')});
    add(1, {OnEnter:() => log('init'), OnUpdate:() => true, OnExit:() => log('exit init')});
  });
  h.emit('onTweak');
  const stale = [...h.ticks.values()][0];
  assert.deepEqual(h.trace, ['base','step','once']);
  h.frame(); h.frame(); stale();
  assert.equal(h.ticks.size, 0);
  assert.deepEqual(h.trace, ['base','step','once','step','step']);
  h.emit('onInit'); h.emit('onInit'); h.emit('onGameLoaded');
  assert.deepEqual(h.trace.slice(-4), ['exit A','exit B','init','exit init']);
});

test('a later stage cancels unfinished work and Running keeps both true and false results', t => {
  let flag = false;
  const h = runtime(t, (add, log) => {
    add(1, {OnUpdate() { log('init'); return false; }, OnExit:() => log('exit init')});
    add(2, {OnEnter:() => log('running'), OnUpdate() { log('frame'); return flag = !flag; }, OnExit:() => log('exit running')});
  });
  h.emit('onInit');
  const old = [...h.ticks.values()][0];
  h.emit('onGameLoaded'); old(); h.emit('onGameLoaded');
  const current = [...h.ticks.values()][0];
  h.frame(); h.frame(); h.rt.stop(); current(); h.rt.stop();
  assert.equal(h.ticks.size, 0);
  assert.deepEqual(h.trace, ['init','exit init','running','frame','frame','exit running','unload']);
});

test('hot reload skips unobserved stages and rejects late registration there', t => {
  const h = runtime(t, (add, log) => {
    for (const id of [0,1,2]) add(id, {OnEnter:() => log(id), OnExit:() => log('exit '+id)});
  });
  h.emit('onInit'); h.emit('onGameLoaded'); h.emit('onTweak');
  assert.deepEqual(h.trace, [1,'exit 1',2]);
  assert.deepEqual(Array.from(h.rt.diagnostics().stages), ['onInit','onGameLoaded']);
  assert.throws(() => h.sdk.gameStates.Add('probe', 0, {}), /already dispatched/);
});

test('stop inside OnEnter finishes the callback, then exits before Shutdown and unload', t => {
  const h = runtime(t, (add, log, rt) => {
    add(2, {OnEnter() { log('enter'); rt.stop(); log('returned'); }, OnUpdate:() => log('unwanted'), OnExit:() => log('exit')});
    add(2, {OnEnter:() => log('late')});
    add(3, {OnEnter:() => log('shutdown'), OnUpdate() { log('last update'); return false; }, OnExit:() => log('closed')});
  });
  h.emit('onGameLoaded'); h.emit('onGameLoaded'); h.rt.stop();
  assert.deepEqual(h.trace, ['enter','returned','exit','shutdown','last update','closed','unload']);
  assert.equal(h.ticks.size, 0);
  assert.equal(h.rt.diagnostics().errors[0].phase, 'Shutdown.OnUpdate');
});

test('stage change from inside an update runs after the update returns', t => {
  let count = 0;
  const h = runtime(t, (add, log, rt) => {
    add(0, {OnUpdate() {
      if (++count === 2) { log('before'); rt.dispatch('onInit'); log('after'); }
      return false;
    }, OnExit:() => log('exit')});
    add(1, {OnEnter:() => log('init')});
  });
  h.emit('onTweak'); h.frame(); h.frame();
  assert.deepEqual(h.trace, ['before','after','exit','init']);
  assert.equal(h.ticks.size, 0);
});

test('stop from OnExit cancels the incoming stage and closes all entered states once', t => {
  const h = runtime(t, (add, log, rt) => {
    add(0, {OnExit() { log('exit one'); rt.stop(); }});
    add(0, {OnExit:() => log('exit two')});
    add(1, {OnEnter:() => log('late')});
    add(3, {OnEnter:() => log('shutdown')});
  });
  h.emit('onTweak'); h.emit('onInit'); h.rt.stop();
  assert.deepEqual(h.trace, ['exit one','exit two','shutdown','unload']);
});

test('errors and rejected promises are attributed to their callback and isolated', async t => {
  const h = runtime(t, (add, log) => {
    add(1, {OnEnter(){throw Error('setup');}, OnUpdate:() => log('late'), OnExit:() => log('cleanup')});
    add(1, {OnUpdate:() => Promise.reject(Error('async callback')), OnExit(){throw Error('exit');}});
    add(1, {OnUpdate() { log('good'); return true; }});
    add(3, {OnEnter(){throw Error('shutdown setup');}, OnExit:() => log('shutdown exit')});
  });
  assert.throws(() => h.sdk.gameStates.Add('probe', 1, {OnUpdate:async () => true}), /synchronous/);
  h.emit('onInit'); h.rt.stop();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.trace, ['good','cleanup','shutdown exit','unload']);
  assert.deepEqual(Array.from(h.rt.diagnostics().errors, e => e.phase), [
    'Initialization.OnEnter','Initialization.OnUpdate','Initialization.OnExit','Shutdown.OnEnter'
  ]);
});

test('tick registration failures leave the state closable and a failed clear is retried at unload', t => {
  const env = host();
  const arm = env.mp.setTick, disarm = env.mp.clearTick;
  let armCount = 0, disarmCount = 0;
  env.mp.setTick = fn => { if (++armCount === 1) throw Error('set'); return arm(fn); };
  env.mp.clearTick = id => { if (++disarmCount === 1) throw Error('clear'); disarm(id); };
  const h = runtime(t, (add, log) => {
    add(0, {OnUpdate:() => false, OnExit:() => log('exit one')});
    add(0, {OnUpdate:() => {log('step'); return false;}, OnExit:() => log('exit two')});
  }, env);
  h.emit('onTweak'); const stale = [...h.ticks.values()][0];
  h.emit('onInit'); stale(); h.rt.stop();
  assert.equal(h.ticks.size, 0);
  assert.deepEqual(h.trace, ['step','exit one','exit two','unload']);
  assert.deepEqual(Array.from(h.rt.diagnostics().errors, e => e.phase), ['BaseInitialization.setTick','BaseInitialization.clearTick']);
});

test('a resource stopping before its first stage only runs Shutdown once', t => {
  const h = runtime(t, (add, log) => {
    add(0, {OnExit:() => log('unexpected')});
    add(3, {OnEnter:() => log('begin'), OnUpdate:() => {log('final'); return true;}, OnExit:() => log('end')});
  });
  h.rt.stop(); h.rt.stop(); h.emit('onTweak');
  assert.deepEqual(h.trace, ['begin','final','end','unload']);
  assert.equal(h.rt.diagnostics().errors.length, 0);
});

test('packaged client orders transitions across a cold start and a resource restart', t => {
  const os = require('node:os');
  const {execFileSync} = require('node:child_process');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-stage-bundle-'));
  t.after(() => fs.rmSync(temp, {recursive:true, force:true}));
  for (const item of ['tools','src','package.json','assets.json']) {
    fs.cpSync(path.join(project, item), path.join(temp, item), {recursive:true});
  }
  fs.mkdirSync(path.join(temp,'plugins'));
  fs.writeFileSync(path.join(temp,'plugins.json'), JSON.stringify({client:[{path:'plugins/probe.js'}]}));
  fs.writeFileSync(path.join(temp,'plugins/probe.js'), `({
    Query:()=>({id:'probe',version:'1.0.0'}),
    Main(h,reason,sdk){
      if(reason) return;
      const trace=[];
      mp.exports('trace',()=>trace.join('|'));
      for(const type of [0,1,2,3]) sdk.gameStates.Add(h,type,{
        OnEnter(){trace.push('E'+type);}, OnUpdate(){trace.push('U'+type);return type!==0;},
        OnExit(){trace.push('X'+type);}
      });
    }
  })`);
  execFileSync(process.execPath,['tools/build.cjs'],{cwd:temp});
  const resource = fs.readFileSync(path.join(temp,'resources/red4ext_mp/client.js'),'utf8');
  function boot() {
    const env = host();
    env.mp.game.GetPlayer = () => null;
    vm.runInNewContext(resource, {mp:env.mp, console:silent, setTimeout, clearTimeout});
    return env;
  }
  const cold = boot();
  cold.emit('onTweak'); cold.frame(); cold.emit('onInit'); cold.emit('onGameLoaded'); cold.frame();
  const stale = [...cold.ticks.values()][0];
  cold.emit('resourceStop'); stale(); cold.emit('resourceStop');
  assert.equal(cold.exports.trace(),'E0|U0|U0|X0|E1|U1|X1|E2|U2|X2|E3|U3|X3');
  assert.equal(cold.ticks.size,0);
  const hot = boot();
  hot.emit('onInit'); hot.emit('onGameLoaded'); hot.emit('resourceStop');
  assert.equal(hot.exports.trace(),'E1|U1|X1|E2|X2|E3|U3|X3');
  assert.equal(hot.exports.getDiagnostics().errors.length,0);
});
