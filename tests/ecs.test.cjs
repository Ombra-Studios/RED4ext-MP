const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(project, 'src', name), 'utf8');
const {runtime, factory} = vm.runInNewContext(require('../tools/build.cjs').runtimeSources('server').map(source).join('\n') +
  '\n({runtime: RED4extMP, factory: createEntityComponents})', {console});

function host() {
  const handlers = new Map(), vehicles = new Set([7, 8]), players = new Set([7]);
  const events = {
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
    },
    off(name, fn) { handlers.get(name)?.delete(fn); },
    emit(name, ...args) { for (const fn of handlers.get(name) || []) fn(...args); }
  };
  return {events, handlers, vehicles, mp: {events,
    vehicles:{exists:id=>vehicles.has(id)}, players:{exists:id=>players.has(id)}}};
}

function setup() {
  const h = host(), apis = {};
  const plugins = [['fleet',[]], ['reader',['fleet']], ['other',[]]].map(([id,dependencies]) => ({
    Query: () => ({id,version:'1.0.0',dependencies}),
    Main(_id, reason, sdk) { if (reason===0) apis[id] = sdk; }
  }));
  const rt = runtime.createRuntime({side:'server',mp:h.mp,plugins,ecsFactory:factory});
  rt.start();
  return {...h, rt, apis, ecs:apis.fleet.ecs};
}

test('despawn and spawn invalidate retained handles, with separate identities per kind', () => {
  const {events,ecs,rt} = setup();
  try {
    const vehicle = {kind:'vehicle',netId:7}, component = ecs.Define('label','String');
    const old = ecs.Track(vehicle), player = ecs.Track({kind:'player',netId:7});
    assert.equal(old, ecs.Track(vehicle));
    ecs.Set(old,component,'A'); ecs.Set(player,component,'P');
    events.emit('entityDespawn',7,2);
    assert.equal(ecs.IsAlive(old),false); assert.equal(ecs.Get(player,component),'P');
    events.emit('entitySpawn',7,2);
    const fresh = ecs.Track(vehicle);
    assert.ok(fresh.generation > old.generation);
    assert.equal(ecs.Get(fresh,component),undefined);
    assert.throws(()=>ecs.Set(old,component,'stale'),/Stale/);
    assert.equal(ecs.IsAlive({...fresh}),false);
    ecs.Set(fresh,component,'B'); events.emit('entitySpawn',7,2);
    assert.equal(ecs.IsAlive(fresh),false);
  } finally { rt.stop(); }
});

test('component values are isolated, typed and writable only by their provider', () => {
  const {ecs,apis,rt} = setup();
  try {
    const loc = ecs.Define('position','Vector3'), entity = ecs.Track({kind:'vehicle',netId:7});
    const v = {x:1,y:2,z:3}; ecs.Set(entity,loc,v); v.x=9;
    const returned = apis.reader.ecs.Get(entity,loc); assert.equal(returned.x,1); returned.x=50;
    assert.throws(()=>ecs.Set(entity,loc,{x:2}),/Invalid/);
    assert.equal(ecs.Get(entity,loc).x,1);
    assert.throws(()=>apis.reader.ecs.Remove(entity,loc),/access denied/);
    assert.throws(()=>apis.other.ecs.Query([loc]),/access denied/);
    assert.throws(()=>ecs.Define('position','Bool'),/Duplicate/);
    assert.equal(ecs.Remove(entity,loc),true); assert.equal(ecs.Remove(entity,loc),false);
  } finally { rt.stop(); }
});

test('systems query component intersections and skip entities removed during iteration', () => {
  const {ecs,rt,events,vehicles} = setup();
  try {
    const active = ecs.Define('active','Bool'), count = ecs.Define('count','Uint32');
    const a=ecs.Track({kind:'vehicle',netId:7}), b=ecs.Track({kind:'vehicle',netId:8});
    for(const handle of [a,b]) ecs.Set(handle,active,true);
    ecs.Set(a,count,1); assert.equal(ecs.Query([count,active]).length,1); ecs.Set(b,count,4);
    let total=0;
    assert.equal(ecs.ForEach([active,count],(handle,enabled,value)=>{
      assert.equal(handle,a); if(enabled) total+=value;
      events.emit('entityDespawn',8,2);
    }),1);
    assert.equal(total,1);
    vehicles.delete(7); assert.equal(ecs.Query([count]).length,0);
    assert.equal(ecs.Track({kind:'vehicle',netId:7}),null);
    assert.throws(()=>ecs.Query([]),/1 to 16/);
  } finally { rt.stop(); }
});

test('resource shutdown removes lifecycle listeners and blocks stale SDK use', () => {
  const {ecs,rt,handlers} = setup();
  ecs.Define('flag','Bool'); ecs.Track({kind:'vehicle',netId:7});
  rt.stop(); rt.stop();
  assert.equal(handlers.get('entityDespawn').size,0);
  assert.equal(handlers.get('entitySpawn').size,0);
  assert.equal(rt.diagnostics().ecs.entities,0);
  assert.throws(()=>ecs.Track({kind:'vehicle',netId:7}),/inactive/);
});

test('built resource records vehicle boardings and clears them after a respawn', () => {
  const h=host(), exported={};
  h.mp.events.onClient=()=>{}; h.mp.exports=(name,fn)=>{exported[name]=fn;};
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'red4ext-ecs-'));
  try {
    for (const dir of ['src','tools','plugins','assets']) {
      fs.cpSync(path.join(project,dir),path.join(temp,dir),{recursive:true});
    }
    for (const file of ['package.json','assets.json','plugins.json']) {
      fs.copyFileSync(path.join(project,file),path.join(temp,file));
    }
    const manifestPath = path.join(temp,'plugins.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    manifest.server.push({path:'plugins/check.js'});
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    fs.writeFileSync(path.join(temp,'plugins/check.js'), `({
      Query:()=>({id:"check",version:"0.1.0",dependencies:["demo_server"]}),
      Main(_id,reason,sdk) {
        if (reason===0) mp.exports("count",id=>sdk.services.call("demo_server","boardings",id));
      }
    })`);
    require('node:child_process').execFileSync(process.execPath,['tools/build.cjs'],{cwd:temp});
    const bundle=fs.readFileSync(path.join(temp,'resources/red4ext_mp/server.js'),'utf8');
    vm.runInNewContext(bundle,{mp:h.mp,console,setTimeout,clearTimeout});
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
  assert.equal(exported.getCapabilities().entityComponents,true);
  h.events.emit('playerEnterVehicle',3,7,0); h.events.emit('playerEnterVehicle',4,7,1);
  assert.equal(exported.count(7),2);
  h.events.emit('entityDespawn',7,2); h.events.emit('entitySpawn',7,2);
  assert.equal(exported.count(7),0);
  h.events.emit('resourceStop');
  assert.equal(h.handlers.get('playerEnterVehicle').size,0);
});
