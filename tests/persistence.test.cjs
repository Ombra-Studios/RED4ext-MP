const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const project = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(project, 'src', name), 'utf8');
const core = vm.runInNewContext(require('../tools/build.cjs').runtimeSources('server').map(source).join('\n') + '\nRED4extMP', {console});
const fileStore = vm.runInNewContext(source('channel-files.js') + '\ncreateChannelFileStore');
const id = 'garage:ledger';
const uint64 = '18446744073709551615';

function folder(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'red4-channel-'));
  t.after(() => fs.rmSync(temp, {recursive:true, force:true}));
  return temp;
}

function instance(store, overrides = {}) {
  let route, channel;
  const opts = {persist:true, version:'1', schema:{amount:'Uint32',hash:'Uint64'},
    initial:{amount:4,hash:uint64}, authorize:() => true, ...overrides};
  const bridge = {register(_name, callbacks) {route=callbacks; return () => {route=null;};}};
  const plugin = {
    Query:() => ({id:'garage', version:'1.0.0'}),
    Main(_id, reason, sdk) {if (reason === 0) channel=sdk.state.Define('ledger', opts);}
  };
  const runtime = core.createRuntime({side:'server', mp:{}, plugins:[plugin], bridge, channelStore:store});
  runtime.start();
  return {runtime, channel, snapshot(read={}) {
    return route.handler({channel:id,version:'1',epoch:null,revision:-1,...read}, {player:{id:5}});
  }};
}

test('restart restores typed values and revision, with a new epoch for existing clients', t => {
  const dir=folder(t), first=instance(fileStore(fs,path,dir));
  first.channel.Patch({amount:9});
  const old=first.snapshot();
  first.runtime.stop();
  const second=instance(fileStore(fs,path,dir), {initial:{amount:2,hash:'0'}});
  t.after(() => second.runtime.stop());
  const restored=second.snapshot({epoch:old.epoch,revision:old.revision});
  assert.equal(restored.full,true);
  assert.notEqual(restored.epoch,old.epoch);
  assert.equal(restored.revision,1);
  assert.equal(restored.fields.hash,uint64);
  assert.equal(restored.fields.amount,9);
  assert.equal(second.channel.Patch({amount:10}),2);
});

test('failed atomic replacement preserves memory, disk and revision; retry commits once', t => {
  const dir=folder(t);
  let fail=false, replacements=0;
  const io=Object.create(fs);
  io.renameSync=(from,to) => {
    if (fail) throw Object.assign(Error('simulated disk failure'), {code:'ENOSPC'});
    replacements++;
    fs.renameSync(from,to);
  };
  const adapter=fileStore(io,path,dir), running=instance(adapter);
  t.after(() => running.runtime.stop());
  running.channel.Patch({amount:8});
  const before=running.snapshot();
  fail=true;
  assert.equal(running.channel.Patch({amount:8}),1); // no-op never touches disk
  assert.throws(() => running.channel.Patch({amount:12}), /disk failure/);
  assert.equal(running.channel.Get().amount,8);
  assert.equal(running.snapshot().revision,before.revision);
  assert.equal(adapter.read(id).value.amount,8);
  assert.equal(fs.readdirSync(dir).length,1);
  fail=false;
  assert.equal(running.channel.Patch({amount:12}),2);
  assert.equal(adapter.read(id).revision,2);
  assert.equal(replacements,3);
});

test('incompatible and malformed saved data cannot be silently reinitialized', t => {
  const dir=folder(t), adapter=fileStore(fs,path,dir), original=instance(adapter);
  original.runtime.stop();
  const snapshot=adapter.read(id);
  const filename=path.join(dir,fs.readdirSync(dir)[0]);
  const invalidRecords=[
    '{',
    JSON.stringify(null),
    JSON.stringify({...snapshot,version:'2'}),
    JSON.stringify({...snapshot,id:'other:ledger'}),
    JSON.stringify({...snapshot,revision:-1}),
    JSON.stringify({...snapshot,schema:{amount:'Double',hash:'Uint64'}}),
    JSON.stringify({...snapshot,value:{amount:-4,hash:'0'}}),
    ' '.repeat(65537)
  ];
  for (const raw of invalidRecords) {
    fs.writeFileSync(filename,raw);
    assert.throws(() => instance(adapter));
    assert.equal(fs.readFileSync(filename,'utf8'),raw);
  }
  assert.throws(() => adapter.read('../ledger'),/Invalid persistent channel/);
});

test('disk access is opt-in and persistent registration reports missing storage', t => {
  const dir=path.join(folder(t),'absent');
  const volatile=instance(fileStore(fs,path,dir),{persist:false});
  volatile.channel.Patch({amount:7});
  assert.equal(fs.existsSync(dir),false);
  assert.equal(volatile.runtime.diagnostics().replication.persistentChannels,0);
  volatile.runtime.stop();
  assert.throws(() => instance(null),/Persistent storage unavailable/);
  assert.throws(() => instance(null,{persist:'true'}),/boolean/);
  const broken={read:()=>undefined,write(){throw Error('initial write failed');}};
  assert.throws(()=>instance(broken),/initial write failed/);
});

test('packaged server restores the demo counter across two independent Node processes', t => {
  const dir=folder(t);
  for (const name of ['src','tools','plugins','assets']) {
    fs.cpSync(path.join(project,name),path.join(dir,name),{recursive:true});
  }
  for (const name of ['assets.json','package.json','plugins.json']) {
    fs.copyFileSync(path.join(project,name),path.join(dir,name));
  }
  const manifestPath=path.join(dir,'plugins.json');
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  manifest.server.find(plugin=>plugin.path==='plugins/demo/server.js').config.persistStarts=true;
  fs.writeFileSync(manifestPath,JSON.stringify(manifest));
  execFileSync(process.execPath,['tools/build.cjs'],{cwd:dir});
  const client=fs.readFileSync(path.join(dir,'resources/red4ext_mp/client.js'),'utf8');
  assert.ok(!client.includes('createChannelFileStore'));
  const boot=`
    global.mp={events:{on(){},onClient(){}},exports(){}};
    require('./resources/red4ext_mp/server.js');
  `;
  for (const count of [1,2]) {
    const output=execFileSync(process.execPath,['-e',boot],{cwd:dir,encoding:'utf8'});
    assert.ok(output.includes('Persistent starts: '+count));
    const store=fileStore(fs,path,path.join(dir,'data/red4ext_mp'));
    assert.equal(store.read('demo_server:starts').value.count,count);
  }
});

test('interrupted process leaves previous snapshot readable before atomic rename', t => {
  const dir=folder(t), adapter=fileStore(fs,path,dir);
  const old=instance(adapter);
  old.channel.Patch({amount:14});
  old.runtime.stop();
  const child=`
    const fs=require('node:fs'),path=require('node:path');
    const io=Object.create(fs);
    io.renameSync=()=>process.exit(23);
    const store=createChannelFileStore(io,path,process.argv[1]);
    const snapshot=store.read("garage:ledger");
    snapshot.value.amount=777;
    store.write("garage:ledger",snapshot);
  `;
  const result=require('node:child_process').spawnSync(process.execPath,['-e',source('channel-files.js')+child,dir]);
  assert.equal(result.status,23);
  const restarted=instance(adapter);
  t.after(()=>restarted.runtime.stop());
  assert.equal(restarted.channel.Get().amount,14);
  assert.equal(restarted.snapshot().revision,1);
});
