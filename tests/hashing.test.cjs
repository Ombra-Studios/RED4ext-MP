const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),zlib=require('node:zlib');
const src=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
// Empty context: proves no TextEncoder/Buffer/console dependency.
const H=vm.runInNewContext(src('hashing.js')+'\nRED4extMPHashing',{});
const hex=n=>BigInt(n).toString();
const plain=o=>JSON.parse(JSON.stringify(o));
// Errors come from another realm (vm context), so match by name.
const TE={name:'TypeError'},RE={name:'RangeError'};

test('module shape: frozen, single global, capabilities',()=>{
  assert.ok(Object.isFrozen(H));assert.ok(Object.isFrozen(H.CName));assert.ok(Object.isFrozen(H.TweakDBID));
  assert.equal(H.capabilities.bigint,true);
  const ctx={};vm.runInNewContext(src('hashing.js'),ctx);
  for(const name of ['RED4extMP','RED4extMPBridge','createNamedHookRegistry','formatLogMessage'])assert.equal(ctx[name],undefined);
});

// Vectors: FNV reference test suite by Landon Curt Noll (isthe.com/chongo/tech/comp/fnv).
test('FNV-1a 32/64 published vectors',()=>{
  assert.equal(H.FNV1a32(''),0x811c9dc5);assert.equal(H.FNV1a32('a'),0xe40c292c);assert.equal(H.FNV1a32('foobar'),0xbf9cf968);
  assert.equal(H.FNV1a64(''),hex(0xcbf29ce484222325n));assert.equal(H.FNV1a64('a'),hex(0xaf63dc4c8601ec8cn));
  assert.equal(H.FNV1a64('foobar'),hex(0x85944171f73967e8n));assert.equal(H.FNV1a64Big('foobar'),0x85944171f73967e8n);
  assert.equal(H.FNV1a32([0x66,0x6f,0x6f,0x62,0x61,0x72]),0xbf9cf968);
  assert.equal(H.FNV1a32(new Uint8Array([0x61])),0xe40c292c);
  // Seed is the running state: hashing 'bar' seeded with hash('foo') equals hash('foobar').
  assert.equal(H.FNV1a32('bar',H.FNV1a32('foo')),H.FNV1a32('foobar'));
  assert.equal(H.FNV1a64('bar',H.FNV1a64('foo')),H.FNV1a64('foobar'));
  assert.equal(H.FNV1a64('bar',H.FNV1a64Big('foo')),H.FNV1a64('foobar'));
});

test('FNV signed-char mode reproduces MSVC const char* sign extension',()=>{
  // hash ^= (char)0xC5 promotes to int -1..; uint32 sees 0xFFFFFFC5.
  const ref32=bytes=>{let h=0x811c9dc5;for(const b of bytes)h=Math.imul(h^(b>=0x80?(0xFFFFFF00|b):b),0x01000193)>>>0;return h;};
  const ref64=bytes=>{let h=0xcbf29ce484222325n;for(const b of bytes){h^=b>=0x80?(0xFFFFFFFFFFFFFF00n|BigInt(b)):BigInt(b);h=(h*0x100000001b3n)&0xFFFFFFFFFFFFFFFFn;}return h;};
  assert.equal(H.FNV1a32('ž',undefined,{signedChar:true}),ref32([0xC5,0xBE]));
  assert.notEqual(H.FNV1a32('ž',undefined,{signedChar:true}),H.FNV1a32('ž'));
  assert.equal(H.FNV1a64Big('ž',undefined,{signedChar:true}),ref64([0xC5,0xBE]));
  assert.equal(H.FNV1a64('abc',undefined,{signedChar:true}),H.FNV1a64('abc'));
});

// Vectors: CRC-32/ISO-HDLC check value (reveng catalogue) and the 'quick brown fox' value; cross-checked with zlib.crc32.
test('CRC32 vectors, chaining and zlib cross-check',()=>{
  assert.equal(H.CRC32('123456789'),0xCBF43926);
  assert.equal(H.CRC32('The quick brown fox jumps over the lazy dog'),0x414FA339);
  assert.equal(H.CRC32(''),0);assert.equal(H.CRC32('',0x1234),0x1234);
  assert.equal(H.CRC32('6789',H.CRC32('12345')),0xCBF43926);
  for(const s of ['','a','Items.','Items.money','żółw',`x${'y'.repeat(300)}`]){
    assert.equal(H.CRC32(s),zlib.crc32(Buffer.from(s,'utf8')));
    assert.equal(H.CRC32('tail',H.CRC32(s)),H.CRC32(s+'tail'));
  }
  assert.throws(()=>H.CRC32('a',-1),/uint32/);assert.throws(()=>H.CRC32('a',2**32),/uint32/);
});

// Vectors: MurmurHash3_x86_32 (SMHasher reference implementation outputs).
test('Murmur3_32 x86 vectors and default seed',()=>{
  assert.equal(H.Murmur3_32('',0),0);assert.equal(H.Murmur3_32('',1),0x514E28B7);assert.equal(H.Murmur3_32('',0xffffffff),0x81F16F39);
  assert.equal(H.Murmur3_32('hello',0),0x248BFA47);assert.equal(H.Murmur3_32('Hello, world!',1234),0xFAF6CDB3);
  assert.equal(H.Murmur3_32('The quick brown fox jumps over the lazy dog',0),0x2E4FF723);
  assert.equal(H.Murmur3_32([0x21,0x43,0x65,0x87],0),0xF55B516B);assert.equal(H.Murmur3_32([0x21,0x43,0x65],0),0x7E4A8634);
  assert.equal(H.Murmur3_32([0x21,0x43],0),0xA0F7B07A);assert.equal(H.Murmur3_32([0x21],0),0x72661CF4);
  assert.equal(H.Murmur3_32('abc'),H.Murmur3_32('abc',0x5EEDBA5E));
});

test('CStringHash h = c + 31*h with MSVC signed char',()=>{
  // Same polynomial as Java String.hashCode for ASCII: 'abc' -> 96354.
  assert.equal(H.CStringHash('abc'),96354);assert.equal(H.CStringHash(''),0);
  const ref=(bytes,signed)=>{let h=0;for(const b of bytes)h=((signed&&b>=0x80?(0xFFFFFF00|b)>>>0:b)+Math.imul(31,h))>>>0;return h;};
  assert.equal(H.CStringHash('ž'),ref([0xC5,0xBE],true));
  assert.equal(H.CStringHash('ž',{signedChar:false}),ref([0xC5,0xBE],false));
  assert.notEqual(H.CStringHash('ž'),H.CStringHash('ž',{signedChar:false}));
  assert.equal(H.CStringHash('a'.repeat(50)),ref(Array(50).fill(97),true));
});

test('UTF-8 encoding without TextEncoder',()=>{
  for(const s of ['','abc','ž','€','😀','a\u0000b'])assert.deepEqual(plain(H.Utf8(s)),[...Buffer.from(s,'utf8')]);
  assert.deepEqual(plain(H.Utf8('\uD800')),[0xEF,0xBF,0xBD]);assert.deepEqual(plain(H.Utf8('\uDC00x')),[0xEF,0xBF,0xBD,0x78]);
  assert.deepEqual(plain(H.Utf8('\uD800x')),[0xEF,0xBF,0xBD,0x78]);
  assert.equal(H.CName.Hash('ž'),H.FNV1a64([0xC5,0xBE]));
});

test('input validation',()=>{
  for(const bad of [null,undefined,42,{},[256],[-1],[1.5],['a']])assert.throws(()=>H.FNV1a32(bad),TE);
  assert.throws(()=>H.FNV1a64('a','-1'),TE);assert.throws(()=>H.FNV1a64('a','01'),TE);
  assert.throws(()=>H.FNV1a64('a','18446744073709551616'),RE);assert.throws(()=>H.FNV1a64('a',2n**64n),RE);
  assert.equal(H.FNV1a64('','18446744073709551615'),'18446744073709551615');
  assert.throws(()=>H.FNV1a32('a',undefined,'x'),TE);
});

test('ToHex and uint64 normalization',()=>{
  assert.equal(H.ToHex('0'),'0000000000000000');assert.equal(H.ToHex(0xcbf29ce484222325n),'cbf29ce484222325');
  assert.equal(H.ToHex('18446744073709551615'),'ffffffffffffffff');assert.equal(H.ToHex(4294967296),'0000000100000000');
  assert.throws(()=>H.ToHex('abc'),TE);assert.throws(()=>H.ToHex(-1),RE);
});

test('CName hash, None, equality, conversions',()=>{
  assert.equal(H.CName.Hash('None'),'0');assert.equal(H.CName.Hash(''),'0');
  assert.equal(H.CName.Hash('a'),H.FNV1a64('a'));assert.equal(H.CName.HashBig('a'),H.FNV1a64Big('a'));
  assert.equal(H.CName.Hash('none'),H.FNV1a64('none'));
  assert.equal(H.CName.IsNone('0'),true);assert.equal(H.CName.IsNone(0n),true);assert.equal(H.CName.IsNone(H.CName.Hash('x')),false);
  assert.equal(H.CName.Equals(H.CName.Hash('x'),H.CName.HashBig('x')),true);assert.equal(H.CName.Equals('1','2'),false);
  assert.equal(H.CName.ToU64(H.CName.HashBig('x')),H.CName.Hash('x'));assert.equal(H.CName.ToU64({hash:'5'}),'5');
  const h=H.CName.HashBig('PlayerPuppet');assert.equal(H.CName.MapHash(h),Number((h&0xFFFFFFFFn)^(h>>32n)));
  assert.equal(H.CName.Hash('x'.repeat(512)),H.FNV1a64('x'.repeat(512)));
  assert.throws(()=>H.CName.Hash('x'.repeat(513)),/512/);assert.throws(()=>H.CName.Hash('ž'.repeat(257)),/512/);
  assert.throws(()=>H.CName.IsNone('Name'),TE);
});

test('NamePool local pool, collisions, limit',()=>{
  const pool=H.createNamePool();
  assert.equal(pool.capabilities.hostReverseLookup,false);
  const h=pool.Add('PlayerPuppet');assert.equal(h,H.CName.Hash('PlayerPuppet'));
  assert.equal(pool.Get(h),'PlayerPuppet');assert.equal(pool.Get(BigInt(h)),'PlayerPuppet');assert.equal(pool.Has(h),true);
  assert.equal(pool.Add('PlayerPuppet'),h);assert.equal(pool.Size(),1);
  assert.equal(pool.Add('None'),'0');assert.equal(pool.Add(''),'0');assert.equal(pool.Size(),1);assert.equal(pool.Get('0'),'None');
  assert.equal(pool.Get(H.CName.Hash('unknown')),null);
  pool.Clear();assert.equal(pool.Size(),0);assert.equal(pool.Get(h),null);
  const small=H.createNamePool({limit:1});small.Add('a');assert.throws(()=>small.Add('b'),/full/);
  assert.throws(()=>H.createNamePool({limit:0}),RE);assert.throws(()=>H.createNamePool({hostHashes:5}),TE);
  assert.throws(()=>pool.Add(5),TE);
});

test('NamePool host reverse lookup is verified and cached',()=>{
  const calls=[];const target=H.CName.Hash('Items.money');
  const good={fromCname:v=>{calls.push(v);return v===target?'Items.money':'';}};
  const pool=H.createNamePool({hostHashes:good});
  assert.equal(pool.capabilities.hostReverseLookup,true);
  assert.equal(pool.Get(target),'Items.money');assert.equal(pool.Get(target),'Items.money');
  assert.deepEqual(calls,[target]);assert.equal(pool.Has(target),true);
  assert.equal(pool.Get(H.CName.Hash('other')),null);
  const liar=H.createNamePool({hostHashes:{fromCname:()=>'WrongName'}});
  assert.equal(liar.Get(target),null);assert.equal(liar.Size(),0);
  const thrower=H.createNamePool({hostHashes:{fromCname:()=>{throw Error('x');}}});assert.equal(thrower.Get(target),null);
  const numeric=H.createNamePool({hostHashes:{fromCname:()=>42}});assert.equal(numeric.Get(target),null);
  const missing=H.createNamePool({hostHashes:{}});assert.equal(missing.capabilities.hostReverseLookup,false);assert.equal(missing.Get(target),null);
});

test('TweakDBID FromName, Append, layout',()=>{
  const id=H.TweakDBID.FromName('Items.money');
  assert.ok(Object.isFrozen(id));assert.equal(id.length,11);assert.equal(id.hash,H.CRC32('Items.money'));assert.equal(id.tdbOffset,0);
  assert.equal(id.value,(BigInt(id.hash)|(11n<<32n)).toString());
  assert.deepEqual(plain(H.TweakDBID.Append(H.TweakDBID.FromName('Items'),'.money')),plain(id));
  assert.deepEqual(plain(H.TweakDBID.Append(H.TweakDBID.SetTDBOffset(H.TweakDBID.FromName('Items'),77),'.money')),plain(id));
  assert.equal(H.TweakDBID.FromName('').value,'0');assert.equal(H.TweakDBID.IsValid(H.TweakDBID.FromName('')),false);
  assert.equal(H.TweakDBID.IsValid(id),true);assert.equal(H.TweakDBID.IsValid({hash:5,length:0}),false);
  // length is uint8_t: 300 bytes wrap to 44; Append wraps too.
  assert.equal(H.TweakDBID.FromName('a'.repeat(300)).length,44);
  assert.equal(H.TweakDBID.Append({hash:1,length:250},'abcdefghij').length,4);
  assert.equal(H.TweakDBID.FromName('ž').length,2);
});

test('TweakDBID TDB offset bytes 5..7 big-endian',()=>{
  const id=H.TweakDBID.FromName('Items.money');
  const off=H.TweakDBID.SetTDBOffset(id,0x123456);
  assert.equal(H.TweakDBID.HasTDBOffset(off),true);assert.equal(H.TweakDBID.ToTDBOffset(off),0x123456);
  assert.equal(H.TweakDBID.HasTDBOffset(id),false);
  // Little-endian u64: byte5=0x12, byte6=0x34, byte7=0x56.
  assert.equal(H.ToHex(off.value),'5634120b'+id.hash.toString(16).padStart(8,'0'));
  const expected=(0x56n<<56n)|(0x34n<<48n)|(0x12n<<40n)|(11n<<32n)|BigInt(id.hash);
  assert.equal(off.value,expected.toString());assert.equal(H.TweakDBID.ToU64Big(off),expected);
  assert.deepEqual(plain(H.TweakDBID.FromU64(off.value)),plain(off));assert.deepEqual(plain(H.TweakDBID.FromU64(expected)),plain(off));
  assert.equal(H.TweakDBID.ToU64(H.TweakDBID.FromU64('18446744073709551615')),'18446744073709551615');
  const max=H.TweakDBID.FromU64('18446744073709551615');assert.equal(max.hash,0xFFFFFFFF);assert.equal(max.length,255);assert.equal(max.tdbOffset,0xFFFFFF);
  assert.throws(()=>H.TweakDBID.SetTDBOffset(id,0x1000000),RE);assert.throws(()=>H.TweakDBID.SetTDBOffset(id,-1),RE);
  assert.throws(()=>H.TweakDBID.FromU64('x'),TE);assert.throws(()=>H.TweakDBID.ToU64({hash:1,length:256}),TE);
  for(let i=0;i<50;i++){const v=BigInt.asUintN(64,BigInt(Math.floor(Math.random()*2**53))*7919n*BigInt(i+1));assert.equal(H.TweakDBID.ToU64(H.TweakDBID.FromU64(v)),v.toString());}
});

test('TweakDBID ordering and equality ignore offset',()=>{
  const T=H.TweakDBID;
  assert.equal(T.Compare({hash:1,length:5},{hash:2,length:1}),-1);assert.equal(T.Compare({hash:2,length:1},{hash:1,length:5}),1);
  assert.equal(T.Compare({hash:0xFFFFFFFF,length:1},{hash:1,length:1}),1);
  assert.equal(T.Compare({hash:3,length:1},{hash:3,length:2}),-1);
  assert.equal(T.Compare({hash:3,length:2,tdbOffset:9},{hash:3,length:2}),0);
  assert.equal(T.Equals(T.SetTDBOffset(T.FromName('a.b'),5),T.FromName('a.b')),true);
  const ids=['c','a','b'].map(T.FromName).sort(T.Compare);for(let i=1;i<ids.length;i++)assert.ok(ids[i-1].hash<=ids[i].hash);
});

test('NodeRef hash per NodeRef.hpp skip rules',()=>{
  assert.equal(H.NodeRef.Hash('#a;alias/b'),H.NodeRef.Hash('a/b'));
  assert.equal(H.NodeRef.Hash('a/b'),H.FNV1a64('a/b'));
  assert.equal(H.NodeRef.Hash('$/x/#y'),H.FNV1a64('$/x/y'));
  assert.equal(H.NodeRef.Hash('$/a;alias'),H.FNV1a64('$/a'));                 // alias to end: loop breaks
  assert.equal(H.NodeRef.Hash('$/a;x;y/b'),H.FNV1a64('$/a/b'));
  assert.equal(H.NodeRef.Hash(''),'0');assert.equal(H.NodeRef.Hash('#'),'0');assert.equal(H.NodeRef.Hash(';abc'),'0');
  assert.equal(H.NodeRef.GlobalRoot,H.FNV1a64('$'));assert.equal(H.NodeRef.RelativeRoot,H.FNV1a64('~'));
  assert.equal(H.NodeRef.Hash('$'),H.NodeRef.GlobalRoot);
  const g=H.NodeRef.GlobalNodeRef('$/world/#node');assert.ok(Object.isFrozen(g));assert.equal(g.hash,H.NodeRef.Hash('$/world/node'));
  assert.equal(g.IsValid(),true);assert.equal(H.NodeRef.GlobalNodeID('').IsValid(),false);
  assert.equal(H.NodeRef.GlobalNodeRef(BigInt(g.hash)).hash,g.hash);assert.equal(g.Equals(g.hash),true);
  assert.throws(()=>H.NodeRef.Hash('a\u0000b'),/NUL/);
});

test('ResourcePath sanitize and hash per ResourcePath.hpp',()=>{
  const R=H.ResourcePath;
  assert.equal(R.Sanitize('"base/characters//x.ent"'),'base\\characters\\x.ent');
  assert.equal(R.Sanitize('//\\base/A.ENT'),'base\\a.ent');
  assert.equal(R.Sanitize("'base\\\\X.ent'"),'base\\x.ent');
  assert.equal(R.Sanitize('base/x"rest'),'base\\x');      // stops at the first quote
  assert.equal(R.Sanitize('base/x/'),'base\\x\\');
  assert.equal(R.Sanitize('ŽÁ/B'),'ŽÁ\\b');               // only ASCII A-Z lowered
  const long='a'.repeat(300);assert.equal(R.Sanitize(long),'a'.repeat(216));assert.equal(R.Hash(long),H.FNV1a64('a'.repeat(216)));
  assert.equal(R.Sanitize('abcdef',3),'abc');assert.equal(R.Sanitize('abcdef',0),'abcdef');
  assert.equal(R.HashSanitized(''),'0');assert.equal(R.Hash('""'),'0');assert.equal(R.Hash('///'),'0');
  assert.equal(R.Hash('"base/characters//X.ent"'),H.FNV1a64('base\\characters\\x.ent'));
  assert.equal(R.Hash('base\\x.ent'),R.HashSanitized('BASE/x.ent'));
  assert.equal(R.Equals('base/x.ent',R.HashSanitizedBig('base\\x.ent')),true);
  assert.throws(()=>R.Hash('a\u0000'),/NUL/);assert.throws(()=>R.Sanitize('a',-1),RE);
});

test('ResourceReference holds the path hash and refuses to load',()=>{
  const ref=H.ResourceReference('base\\x.ent');
  assert.ok(Object.isFrozen(ref));assert.equal(ref.path,H.ResourcePath.Hash('base\\x.ent'));assert.equal(ref.IsEmpty(),false);assert.equal(ref.async,false);
  for(const m of ['Load','LoadAsync','Fetch'])assert.throws(()=>ref[m](),/unavailable/);
  const empty=ref.Reset();assert.equal(empty.path,'0');assert.equal(empty.IsEmpty(),true);assert.equal(ref.path,H.ResourcePath.Hash('base\\x.ent'));
  const a=H.ResourceReference(ref.path,{async:true});assert.equal(a.async,true);assert.equal(a.Equals(ref),true);
  assert.equal(H.ResourceReference().IsEmpty(),true);assert.throws(()=>H.ResourceReference('x',{async:1}),TE);
});

test('TagList set semantics per redTagList-inl.hpp',()=>{
  const t=H.TagList();assert.equal(t.IsEmpty(),true);
  t.Add('Weapon');t.Add('Weapon');t.Add(H.CName.HashBig('Melee'));
  assert.equal(t.Size(),2);assert.deepEqual(plain(t.ToArray()),[H.CName.Hash('Weapon'),H.CName.Hash('Melee')]);
  assert.equal(t.Contains('Melee'),true);assert.equal(t.Contains(H.CName.Hash('Weapon')),true);assert.equal(t.Contains(['Weapon','Melee']),true);
  assert.equal(t.Contains(['Weapon','Gun']),false);assert.equal(t.Contains([]),true);
  const u=H.TagList(['Gun','Weapon']);t.Add(u);assert.equal(t.Size(),3);assert.equal(t.Contains(u),true);
  t.Remove('Weapon');assert.equal(t.Contains('Weapon'),false);t.Remove(['Gun','Missing']);assert.equal(t.Size(),1);
  t.Remove(u);assert.equal(t.Size(),1);t.Clear();assert.equal(t.Size(),0);
  t.Add('None');assert.deepEqual(plain(t.ToArray()),['0']);
  assert.throws(()=>t.Add(undefined),TE);assert.throws(()=>t.Add({}),TE);
  const arr=t.ToArray();arr.push('9');assert.equal(t.Size(),1);
});

test('VerifyHostParity with fake server/client hosts',()=>{
  const samples={cname:['PlayerPuppet','None'],tweakdbid:['Items.money'],resref:['base\\x.ent']};
  const server={cname:s=>BigInt(H.CName.Hash(s)),tweakdbid:s=>H.TweakDBID.FromName(s).value,resref:s=>H.ResourcePath.Hash(s)};
  assert.deepEqual(plain(H.VerifyHostParity(server,samples)),{available:true,checked:4,mismatches:[]});
  const client={toCname:s=>H.CName.Hash(s),toTweakdbid:s=>H.TweakDBID.FromName(s).value,toResref:()=>'1'};
  const r=H.VerifyHostParity(client,samples);
  assert.equal(r.available,true);assert.equal(r.mismatches.length,1);
  assert.deepEqual(plain(r.mismatches[0]),{kind:'resref',input:'base\\x.ent',local:H.ResourcePath.Hash('base\\x.ent'),host:'1'});
  const throwing=H.VerifyHostParity({cname:()=>{throw Error('boom');},tweakdbid:()=>0,resref:()=>0},[{kind:'cname',input:'a'}]);
  assert.equal(throwing.mismatches[0].error,'boom');assert.equal(throwing.mismatches[0].host,null);
  assert.equal(H.VerifyHostParity({cname:()=>0},samples).available,false);
  assert.deepEqual(plain(H.VerifyHostParity({},samples)),{available:false,missing:['toCname','toTweakdbid','toResref']});
  assert.equal(H.VerifyHostParity(null,samples).available,false);
  assert.equal(H.VerifyHostParity({cname:s=>H.CName.Hash(s)},[{kind:'cname',input:'x'}]).available,true);
  assert.throws(()=>H.VerifyHostParity(server,[{kind:'bogus',input:'x'}]),TE);
  assert.throws(()=>H.VerifyHostParity(server,'x'),TE);
});

test('BigInt-less context: 64-bit throws, 32-bit and TweakDBID keep working',()=>{
  const N=vm.runInNewContext('const BigInt=undefined;'+src('hashing.js')+'\nRED4extMPHashing',{});
  assert.equal(N.capabilities.bigint,false);
  for(const f of [()=>N.FNV1a64('a'),()=>N.FNV1a64Big('a'),()=>N.CName.Hash('a'),()=>N.NodeRef.Hash('a'),()=>N.NodeRef.GlobalRoot,
    ()=>N.ResourcePath.Hash('a'),()=>N.ResourceReference('a'),()=>N.TagList().Add('a'),()=>N.createNamePool().Add('a'),()=>N.TweakDBID.ToU64Big({hash:1,length:1})])
    assert.throws(f,/BigInt unavailable/);
  assert.equal(N.FNV1a32('foobar'),0xbf9cf968);assert.equal(N.CRC32('123456789'),0xCBF43926);
  assert.equal(N.Murmur3_32('hello',0),0x248BFA47);assert.equal(N.CStringHash('abc'),96354);
  assert.deepEqual(plain(N.TweakDBID.FromName('Items.money')),plain(H.TweakDBID.FromName('Items.money')));
  const off=H.TweakDBID.SetTDBOffset(H.TweakDBID.FromName('x'),0xABCDEF);
  assert.deepEqual(plain(N.TweakDBID.FromU64(off.value)),plain(off));assert.equal(N.ToHex(off.value),H.ToHex(off.value));
  assert.equal(N.ResourcePath.Sanitize('"A//b"'),'a\\b');
});
