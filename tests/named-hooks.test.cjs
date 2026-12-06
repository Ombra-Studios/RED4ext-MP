const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const project = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(project,'src',name),'utf8');
const core = vm.runInNewContext(require('../tools/build.cjs').runtimeSources('client').map(source).join('\n') + '\nRED4extMP', {console});
const quiet = {info(){}, debug(){}, warn(){}, error(){}, log(){}};
const target = {className:'HudLabel', methodName:'Format;String', mode:'override'};

function host() {
  const handles = new Map(), registrations = [], exported = {};
  const on = (name, fn) => { if (!handles.has(name)) handles.set(name, []); handles.get(name).push(fn); };
  const emit = name => { for (const f of handles.get(name) || []) f(); };
  const game = {};
  for (const stage of ['onTweak','onInit','onGameLoaded']) game[stage] = fn => on(stage, fn);
  for (const mode of ['override','observeBefore','observeAfter']) {
    game[mode] = (cls, method, fn) => registrations.push({mode, cls, method, fn});
  }
  const mp = {game, events:{on, onServer:on}, exports:(name,f) => {exported[name] = f;}};
  return {mp, game, emit, registrations, exported};
}

function runtime(t, env = host()) {
  const sdk = {};
  const plugins = ['alpha','beta'].map(id => ({
    Query:() => ({id, version:'1.0.0'}), Main(h, reason, api) { if (reason === 0) sdk[h] = api; }
  }));
  const rt = core.createRuntime({side:'client', mp:env.mp, plugins, log:quiet});
  rt.start();
  t.after(() => rt.stop());
  return {...env, rt, alpha:sdk.alpha.hooking, beta:sdk.beta.hooking};
}

test('rebinds an installed override without registering again, preserving values and out parameters', t => {
  const h = runtime(t);
  const self = {}, event = {}, expected = [17, {label:'updated'}];
  let originalCalls = 0;
  function next(arg) { assert.equal(arguments.length,1); assert.equal(arg,event); originalCalls++; return expected; }
  h.emit('onInit');
  const first = h.alpha.Attach('alpha',target, (receiver,arg,wrapped) => {
    assert.equal(receiver,self);
    return wrapped(arg);
  });
  const call = () => h.registrations[0].fn(self,event,next);
  assert.equal(call(), expected);
  assert.throws(() => h.beta.Override(target.className,target.methodName,() => 5), /already registered/);
  assert.equal(h.beta.Detach('beta',first),false);
  assert.throws(() => h.beta.Detach('alpha',first),/handle/);
  assert.equal(h.alpha.Detach('alpha',first),true);
  assert.equal(call(),expected);
  const second = h.beta.Override(target.className,target.methodName,() => 0);
  assert.equal(h.alpha.Detach('alpha',first),false);
  assert.equal(h.alpha.Detach('alpha',second),false);
  assert.equal(call(),0);
  assert.equal(h.beta.Detach('beta',second),true);
  assert.equal(call(),expected);
  assert.equal(originalCalls,3);
  assert.equal(h.registrations.length,1);
});

test('detaching before initialization cancels installation and reservations for both modes', t => {
  const h = runtime(t);
  const observe = {...target, mode:'before'};
  for (let i=0; i<100; i++) {
    for (const descriptor of [target, observe]) {
      const token = h.alpha.Attach('alpha',descriptor,() => assert.fail('inactive'));
      assert.equal(h.alpha.Detach('alpha',token),true);
    }
  }
  h.beta.Attach('beta',target,() => 'b');
  assert.equal(h.registrations.length,0);
  h.emit('onInit');
  assert.deepEqual(h.registrations.map(r => r.mode),['override']);
  assert.equal(h.registrations[0].fn(), 'b');
});

test('target identity preserves punctuation and distinguishes overloads and methods', t => {
  const h = runtime(t);
  const pairs = [['A.B','C'],['A','B.C'],['A','B.C;String'],['A','B.C;Int32']];
  pairs.forEach(([cls,method], i) => h.alpha.Override(cls,method,() => i));
  h.emit('onInit');
  assert.deepEqual(h.registrations.map(r => [r.cls,r.method]),pairs);
  assert.deepEqual(h.registrations.map(r => r.fn()),[0,1,2,3]);
});

test('an override can release its own token and install the next handler during a call', t => {
  const h = runtime(t);
  h.emit('onInit');
  let first;
  first = h.alpha.Attach('alpha',target, (_self,arg,wrapped) => {
    assert.ok(h.alpha.Detach('alpha',first));
    h.beta.Attach('beta',target,() => 'next');
    return wrapped(arg);
  });
  const [registered] = h.registrations;
  assert.equal(registered.fn({},3,n => n*2),6);
  assert.equal(registered.fn({},4,n => n*2),'next');
  assert.equal(h.registrations.length,1);
});

test('failed registrations release the target and leave any retained callback transparent', t => {
  for (const delayed of [false,true]) {
    const h = runtime(t);
    const install = h.game.override;
    h.game.override = (...args) => { install(...args); throw Error('host rejected registration'); };
    const register = () => h.alpha.Attach('alpha',target,() => assert.fail('rejected callback'));
    if (delayed) {
      const token = register();
      h.emit('onInit');
      assert.equal(h.rt.diagnostics().errors[0].plugin,'alpha');
      assert.equal(h.alpha.Detach('alpha',token),false);
    } else {
      h.emit('onInit');
      assert.throws(register,/host rejected/);
    }
    h.game.override = install;
    h.beta.Attach('beta',target,(_self,arg,next) => next(arg+5));
    const [inactive,current] = h.registrations;
    let calls = 0;
    assert.equal(inactive.fn({},1,n => current.fn({},n,x => {calls++;return x;})),6);
    assert.equal(calls,1);
  }
});

test('a synchronous host invocation during install cannot install the same override twice', t => {
  const h = runtime(t);
  const install = h.game.override;
  let token;
  h.game.override = (cls,method,fn) => { install(cls,method,fn); fn({},() => 2); };
  token = h.alpha.Attach('alpha',target, () => {
    assert.ok(h.alpha.Detach('alpha',token));
    h.beta.Attach('beta',target,() => 7);
  });
  h.emit('onInit');
  assert.equal(h.registrations.length,1);
  assert.equal(h.registrations[0].fn(),7);
  assert.equal(h.rt.diagnostics().errors.length,0);
});

test('stale observer callbacks stay silent and preserve host delivery order across plugins', t => {
  const h = runtime(t), seen = [];
  h.emit('onInit');
  const before = h.alpha.ObserveBefore('Hud','Paint',() => seen.push('alpha'));
  h.game.observeBefore('Hud','Paint',() => seen.push('external'));
  h.beta.ObserveBefore('Hud','Paint',() => seen.push('beta'));
  const emit = () => { for (const r of h.registrations) r.fn(); };
  emit();
  assert.ok(h.alpha.Detach('alpha',before));
  h.alpha.ObserveBefore('Hud','Paint',() => seen.push('replacement'));
  emit(); h.rt.stop(); emit();
  assert.deepEqual(seen,['alpha','external','beta','external','beta','replacement','external']);
});

test('failed or asynchronous overrides do not replay the continuation', async t => {
  const h = runtime(t);
  h.emit('onInit');
  let calls = 0;
  const next = () => {calls++;};
  const first = h.alpha.Attach('alpha',target,(_self,wrapped) => {wrapped();throw Error('format failed');});
  const run = h.registrations[0].fn;
  assert.throws(() => run({},next),/format failed/);
  h.alpha.Detach('alpha',first);
  h.beta.Attach('beta',target,(_self,wrapped) => {wrapped();return Promise.reject(Error('deferred'));});
  assert.throws(() => run({},next),/Async override/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,2);
  assert.deepEqual(Array.from(h.rt.diagnostics().errors,e => [e.plugin,e.phase]),[['alpha','Hook.override'],['beta','Hook.override']]);
});

test('stopping an instance makes retained overrides pass through and old tokens cannot detach from a new instance', t => {
  const env = host();
  const first = runtime(t,env);
  first.emit('onInit');
  const old = first.alpha.Attach('alpha',target,() => 1);
  first.rt.stop();
  const second = runtime(t,env);
  second.emit('onInit');
  const fresh = second.alpha.Attach('alpha',target,() => 2);
  assert.notEqual(old,fresh);
  assert.equal(second.alpha.Detach('alpha',old),false);
  const [prior,current] = env.registrations;
  assert.equal(prior.fn({},() => current.fn({},() => 0)),2);
  second.rt.stop();
  assert.equal(prior.fn({},() => current.fn({},() => 0)),0);
});

test('packaged client replaces a named override through its normal plugin API', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'red4ext-hook-bundle-'));
  t.after(() => fs.rmSync(temp,{recursive:true,force:true}));
  for (const item of ['tools','src','package.json','assets.json']) {
    fs.cpSync(path.join(project,item),path.join(temp,item),{recursive:true});
  }
  fs.mkdirSync(path.join(temp,'plugins'));
  fs.writeFileSync(path.join(temp,'plugins.json'),JSON.stringify({client:[{path:'plugins/probe.js'}]}));
  fs.writeFileSync(path.join(temp,'plugins/probe.js'), `({
    Query:()=>({id:'probe',version:'1.0.0'}),
    Main(h, reason, sdk){
      if(reason) return;
      let token;
      mp.exports('setSuffix',suffix=>{
        if(token) sdk.hooking.Detach(h,token);
        token = sdk.hooking.Override('HudLabel','Format',(_self,text,next)=>next(text)+suffix);
      });
    }
  })`);
  execFileSync(process.execPath,['tools/build.cjs'],{cwd:temp});
  const resource = name => fs.readFileSync(path.join(temp,'resources/red4ext_mp',name+'.js'),'utf8');
  assert.ok(!resource('server').includes('function createNamedHookRegistry('));
  const env = host();
  vm.runInNewContext(resource('client'),{mp:env.mp, console:quiet, setTimeout, clearTimeout});
  env.exported.setSuffix('!'); env.emit('onInit');
  const render = () => env.registrations[0].fn({},'Ombra',text => text);
  assert.equal(render(),'Ombra!');
  for (let i=0; i<100; i++) env.exported.setSuffix(' '+i);
  assert.equal(render(),'Ombra 99');
  assert.equal(env.registrations.length,1);
  env.emit('resourceStop');
  assert.equal(render(),'Ombra');
});
