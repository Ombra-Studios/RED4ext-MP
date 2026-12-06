'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'rtti-registry.js'), 'utf8');
const createRttiRegistry = vm.runInNewContext(source + '\ncreateRttiRegistry', {console});

// Fake RED4extMPHashing: FNV-1a 64 (the CName hash). Known answer: FNV1a64("a") = 0xaf63dc4c8601ec8c
// (FNV reference test vectors, http://www.isthe.com/chongo/src/fnv/test_fnv.c).
const fnv1a64 = s => { let h = 0xcbf29ce484222325n; for (const b of Buffer.from(s, 'utf8')) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; } return h; };
const hashing = {FNV1a64: fnv1a64};
// Values come from another vm realm: compare structurally through JSON.
const deq = (actual, expected, msg) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, msg);

function setup(opts = {}) {
  const reg = createRttiRegistry(opts);
  const plugins = {};
  const make = (id, deps = [], report) => {
    const entry = {info: {id, dependencies: deps}, cleanups: []};
    const state = {active: true};
    const api = reg.forPlugin(entry, () => { if (!state.active) throw Error('Plugin inactive or resource stopped'); }, report ? {report} : {});
    const unload = () => { for (const fn of entry.cleanups.splice(0).reverse()) fn(); state.active = false; };
    return plugins[id] = {entry, api, state, unload};
  };
  return {reg, make, plugins};
}
function hierarchy(api) {
  const Base = api.RegisterType({kind: 'class', name: 'Base', flags: {isAbstract: false, isNative: true}, properties: [
    {name: 'm_health', type: 'Float'}, {name: 'label', type: 'String', group: 'Info'}]});
  const Derived = api.RegisterType({kind: 'class', name: 'Derived', parent: 'Base', properties: [
    {name: 'level', type: 'Uint8'}, {name: 'tags', type: 'array:CName'}, {name: 'owner', type: 'handle:Base'},
    {name: 'scriptedProp', type: 'Int32', flags: {isScripted: true}}]});
  return {Base, Derived};
}

test('class hierarchy: IsA, inherited properties, m_ prefix strip, defaults', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  assert.equal(api.Get(), api);
  assert.equal(Derived.parent, Base);
  assert.equal(Derived.IsA(Base), true);
  assert.equal(Derived.IsA('Base'), true);
  assert.equal(Base.IsA(Derived), false);
  assert.equal(Base.GetType(), api.ERTTIType.Class);
  assert.equal(Base.GetTypeName(), 'RT_Class');
  assert.equal(Base.GetComputedName(), 'script_ref:Base');
  assert.equal(Base.GetSize(), null);
  assert.equal(Base.GetAlignment(), null);
  // CProperty strips "m_" (CProperty-inl.hpp).
  assert.equal(Base.GetProperty('health').name, 'health');
  assert.equal(Base.GetProperty('m_health'), null);
  deq(Derived.GetProperties().map(p => p.name), ['health', 'label', 'level', 'tags', 'owner', 'scriptedProp']);
  assert.equal(Derived.GetProperty('label').group, 'Info');
  assert.equal(Derived.GetProperty('label').valueOffset, null);
  assert.throws(() => Derived.GetProperty('label').GetValuePtr(), /Raw property pointers unavailable/);
  const d = Derived.CreateInstance();
  assert.equal(d.health, 0); assert.equal(d.label, ''); assert.equal(d.level, 0); deq([...d.tags], []); assert.equal(d.owner, null);
  assert.ok(Object.isSealed(d));
  assert.equal(d.GetType(), Derived);
  assert.equal(d.GetClassName(), 'Derived');
  assert.equal(d.GetNativeType().name, 'Base');
  assert.equal(d.IsA('Base'), true);
  assert.equal(d.CanBeDestructed(), true);
  assert.equal(d.AddRef(), 1); assert.equal(d.GetRefCount(), 1); assert.equal(d.Release(), 0);
  assert.throws(() => d.Release(), /underflow/);
});

test('CreateInstance validates initial values and setters; abstract classes throw', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  const b = Base.CreateInstance({health: 5.5, label: 'x'});
  assert.equal(b.health, 5.5);
  assert.throws(() => Base.CreateInstance({health: 'no'}), /Invalid value for Float/);
  assert.throws(() => Base.CreateInstance({missing: 1}), /Unknown property/);
  assert.throws(() => Derived.CreateInstance({level: 256}), /Invalid value for Uint8/);
  assert.throws(() => { b.health = Infinity; }, /Invalid value for Float/);
  assert.throws(() => { b.extra = 1; }, TypeError);
  const d = Derived.CreateInstance({owner: b, tags: ['1', '2']});
  assert.equal(d.owner, b);
  assert.ok(Object.isFrozen(d.tags));
  assert.throws(() => { d.owner = {}; }, /Invalid value for handle:Base/);
  assert.throws(() => Derived.CreateInstance({tags: [1]}), /array:CName/);
  const Abs = api.RegisterType({kind: 'class', name: 'Abs', flags: {abstract: true}});
  assert.throws(() => Abs.CreateInstance(), /abstract/);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'Holder', properties: [{name: 'a', type: 'Abs'}]}), /by value/);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'Self', properties: [{name: 'me', type: 'Self'}]}), /Recursive/);
  assert.equal(api.GetType('Self'), null);
  const Node = api.RegisterType({kind: 'class', name: 'Node', properties: [{name: 'next', type: 'handle:Node'}, {name: 'kids', type: 'array:whandle:Node'}]});
  const n1 = Node.CreateInstance(), n2 = Node.CreateInstance({next: n1});
  assert.equal(n2.next, n1);
  n1.next = n2;
  assert.throws(() => Node.Serialize(n1), /Cyclic/);
  // ConstructCls / DestructCls / InitializeProperties aliases
  const c = Base.ConstructCls({health: 2});
  c.label = 'q';
  assert.equal(Base.InitializeProperties(c), c);
  assert.equal(c.health, 0); assert.equal(c.label, '');
  assert.equal(Base.DestructCls(c), true);
  assert.throws(() => c.health, /destructed/);
  assert.equal(Base.IsValid(c), false);
  assert.equal(Base.Destruct(c), false);
  assert.equal(Base.Destruct(b), true);
  assert.equal(api.GetType('Int32').Destruct(5), false);
});

test('CProperty Get/Set/IsEqual and IType Assign/IsEqual/Serialize/ToString', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  const p = Derived.GetProperty('level');
  const d = Derived.CreateInstance();
  assert.equal(p.SetValue(d, 7), true);
  assert.equal(p.GetValue(d), 7);
  assert.equal(p.IsEqual(d, 7), true);
  assert.equal(p.IsEqual(d, 8), false);
  assert.throws(() => p.SetValue(d, -1), /Uint8/);
  assert.throws(() => p.GetValue(Base.CreateInstance()), /not a Derived/);
  const e = Derived.CreateInstance({level: 7});
  assert.equal(Derived.IsEqual(d, e), true);
  e.label = 'diff';
  assert.equal(Derived.IsEqual(d, e), false);
  assert.equal(Derived.Assign(d, e), d);
  assert.equal(d.label, 'diff');
  assert.equal(Derived.IsEqual(d, e), true);
  const json = Derived.Serialize(d);
  deq(json, {$type: 'Derived', health: 0, label: 'diff', level: 7, tags: [], owner: null, scriptedProp: 0});
  const back = Derived.Unserialize(json);
  assert.equal(Derived.IsEqual(back, d), true);
  assert.notEqual(back, d);
  assert.throws(() => Derived.Unserialize({...json, bogus: 1}), /Unknown property/);
  assert.throws(() => Derived.Unserialize({$type: 'Base'}), /Invalid serialized type/);
  const text = Base.ToString(Base.CreateInstance({health: 1.5}));
  assert.equal(text, '{"$type":"Base","health":1.5,"label":""}');
  assert.equal(Base.FromString(text).health, 1.5);
  assert.throws(() => Base.FromString('{bad'), /Cannot parse/);
  // handle to Base accepts Derived (IsA), Unserialize respects $type
  const h = api.GetType('handle:Base');
  const restored = h.Unserialize({$type: 'Derived', level: 3});
  assert.equal(restored.GetClassName(), 'Derived');
  assert.equal(restored.level, 3);
  assert.equal(h.IsEqual(restored, restored), true);
  assert.equal(h.IsEqual(restored, h.Unserialize({$type: 'Derived', level: 3})), false); // handles compare identity
});

test('fundamental types: validation, ToString/FromString, 64-bit decimals', () => {
  const {reg} = setup();
  const s = reg.system;
  const names = ['Bool', 'Int8', 'Uint8', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Int64', 'Uint64', 'Float', 'Double', 'String', 'CName', 'TweakDBID'];
  deq(s.GetNativeTypes().map(t => t.GetName()), names);
  assert.equal(s.GetType('CName').GetType(), s.ERTTIType.Name);
  assert.equal(s.GetType('Int32').GetType(), s.ERTTIType.Fundamental);
  assert.equal(s.GetType('String').GetType(), s.ERTTIType.Simple);
  assert.equal(s.GetType('ResRef'), null); // not a native RTTI name
  const i64 = s.GetType('Int64'), u64 = s.GetType('Uint64');
  assert.equal(i64.IsValid('-9223372036854775808'), true);
  assert.equal(i64.IsValid('9223372036854775808'), false);
  assert.equal(u64.IsValid('18446744073709551615'), true);
  assert.equal(u64.FromString('18446744073709551615'), '18446744073709551615');
  assert.throws(() => u64.FromString('18446744073709551616'), /Cannot parse/);
  assert.throws(() => u64.FromString('01'), /Cannot parse/);
  assert.equal(s.GetType('Int8').FromString('-128'), -128);
  assert.throws(() => s.GetType('Int8').FromString('128'), /Cannot parse/);
  assert.equal(s.GetType('Bool').FromString('true'), true);
  assert.throws(() => s.GetType('Bool').FromString('1'), /Cannot parse/);
  assert.equal(s.GetType('Float').FromString('1.5e2'), 150);
  assert.throws(() => s.GetType('Float').FromString('1e39'), /Cannot parse/);
  assert.equal(s.GetType('Double').ToString(0.25), '0.25');
  assert.equal(s.GetType('Int32').Construct(), 0);
  assert.equal(s.GetType('Int64').Construct(), '0');
  assert.equal(s.GetType('Bool').Construct(), false);
  assert.equal(s.GetType('Int32').Assign(1, 5), 5);
  assert.throws(() => s.GetType('Int32').Assign(1, 1.5), /Invalid value/);
  assert.equal(s.GetType('Int32').GetTypeName(), 'RT_Fundamental');
  assert.equal(s.GetType('Unknown'), null);
  assert.equal(s.GetType(42), null);
  assert.equal(s.GetTypeByAsyncId(1).GetName(), 'Bool');
  assert.equal(s.GetTypeByAsyncId(999), null);
});

test('enums: values, names, aliases, sizes and ToString/FromString', () => {
  const {make} = setup();
  const {api} = make('a');
  const E = api.RegisterType({kind: 'enum', name: 'gameEColor', size: 1, members: [{name: 'Red', value: 0}, {name: 'Green', value: 1}, {name: 'Blue', value: 2}],
    aliases: [{name: 'Verde', value: 1}], flags: {isScripted: true}});
  assert.equal(E.GetType(), api.ERTTIType.Enum);
  deq([...E.hashList], ['Red', 'Green', 'Blue']);
  deq([...E.valueList], [0, 1, 2]);
  deq([...E.aliasList], ['Verde']);
  assert.equal(E.GetValueName(2), 'Blue');
  assert.equal(E.GetValueName(9), null);
  assert.equal(E.GetValueByName('Verde'), 1);
  assert.equal(E.GetValueByName('Nope'), null);
  assert.equal(E.ToString(1), 'Green');
  assert.equal(E.FromString('Verde'), 1);
  assert.throws(() => E.FromString('Nope'), /Cannot parse/);
  assert.equal(E.IsValid(200), true);   // raw int storage like CEnum (size range)
  assert.equal(E.IsValid(300), false);
  assert.throws(() => E.ToString(200), /No enumerator/);
  assert.equal(E.Construct(), 0);
  assert.equal(api.GetEnum('gameEColor'), E);
  deq(api.GetEnums(null, true).map(e => e.name), ['gameEColor']);
  const Big = api.RegisterType({kind: 'enum', name: 'EBig', size: 8, members: [{name: 'Max', value: '9223372036854775807'}, {name: 'Min', value: '-9223372036854775808'}]});
  assert.equal(Big.GetValueByName('Max'), '9223372036854775807');
  assert.equal(Big.Construct(), '0');
  assert.equal(Big.IsValid(5), false);
  deq(api.GetEnums(null, true).map(e => e.name), ['gameEColor']);
  deq(api.GetEnums().map(e => e.name), ['gameEColor', 'EBig']);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'EBad', size: 1, members: [{name: 'A', value: 256}]}), /out of range/);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'EBad', size: 3, members: []}), /size/);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'EBad', size: 1, members: [{name: 'A', value: 0}, {name: 'A', value: 1}]}), /Duplicate/);
});

test('bitfields: validBits, names, ToString/FromString', () => {
  const {make} = setup();
  const {api} = make('a');
  const B = api.RegisterType({kind: 'bitfield', name: 'EFlags', size: 1, bits: ['A', null, 'C', 'D']});
  assert.equal(B.validBits, 0b1101);
  assert.equal(B.GetType(), api.ERTTIType.BitField);
  assert.equal(B.bitNames.length, 64);
  assert.equal(B.GetBitName(2), 'C');
  assert.equal(B.GetBitName(1), null);
  assert.equal(B.GetBitByName('D'), 3);
  assert.equal(B.ToString(0b1001), 'A|D');
  assert.equal(B.ToString(0), '');
  assert.equal(B.FromString('C|A'), 0b101);
  assert.equal(B.FromString(''), 0);
  assert.throws(() => B.FromString('Z'), /Cannot parse/);
  assert.equal(B.IsValid(255), true);
  assert.equal(B.IsValid(256), false);
  const B64 = api.RegisterType({kind: 'bitfield', name: 'EWide', size: 8, bits: [...Array(63).fill(null), 'Top']});
  assert.equal(B64.validBits, '9223372036854775808');
  assert.equal(B64.FromString('Top'), '9223372036854775808');
  assert.equal(api.GetBitfield('EWide'), B64);
  assert.throws(() => api.RegisterType({kind: 'bitfield', name: 'EOver', size: 1, bits: Array(9).fill('x')}), /bits/);
  deq(api.GetBitfields().map(b => b.name), ['EFlags', 'EWide']);
});

test('compound type names parse, nest and validate', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  const t = api.GetType('array:handle:Derived');
  assert.equal(t.GetType(), api.ERTTIType.Array);
  assert.equal(t.GetMaxLength(), -1);
  assert.equal(t.GetInnerType().GetType(), api.ERTTIType.Handle);
  assert.equal(t.GetInnerType().GetInnerType().name, 'Derived');
  const d = Derived.CreateInstance();
  assert.equal(t.IsValid([d, null]), true);
  assert.equal(t.IsValid([Base.CreateInstance()]), false);
  assert.equal(t.IsValid([{}]), false);
  assert.equal(t.IsValid('x'), false);
  assert.equal(api.GetType('whandle:Base').GetType(), api.ERTTIType.WeakHandle);
  assert.equal(api.GetType('rRef:Base').GetType(), api.ERTTIType.ResourceReference);
  assert.equal(api.GetType('raRef:Base').GetType(), api.ERTTIType.ResourceAsyncReference);
  assert.equal(api.GetType('raRef:Base').IsValid('123'), true);
  assert.equal(api.GetType('script_ref:Int32').GetType(), api.ERTTIType.ScriptReference);
  assert.equal(api.GetType('script_ref:Int32').IsValid(null), true);
  const st = api.GetType('static:3,Float'), nt = api.GetType('native:2,Uint8');
  assert.equal(st.GetType(), api.ERTTIType.StaticArray);
  assert.equal(nt.GetType(), api.ERTTIType.NativeArray);
  assert.equal(st.GetMaxLength(), 3);
  assert.equal(st.IsValid([1, 2]), true);
  assert.equal(st.IsValid([1, 2, 3, 4]), false);
  assert.equal(nt.IsValid([1]), false);
  deq([...nt.Construct()], [0, 0]);
  assert.equal(api.GetType('handle:Int32'), null);
  assert.equal(api.GetType('array:Nope'), null);
  assert.equal(api.GetType('static:0,Float'), null);
  assert.equal(api.GetType('array:'.repeat(8) + 'Int32').GetType(), api.ERTTIType.Array);
  assert.equal(api.GetType('array:'.repeat(9) + 'Int32'), null);
  assert.equal(api.GetType('array:array:Int32').IsEqual([[1], [2]], [[1], [2]]), true);
  assert.equal(api.GetType('array:array:Int32').ToString([[1], [2]]), '[[1],[2]]');
  deq(api.GetType('array:array:Int32').FromString('[[1],[2]]'), [[1], [2]]);
  assert.throws(() => api.GetType('array:Int8').FromString('[1000]'), /Invalid value/);
  const sparse = [1]; sparse.length = 3;
  assert.equal(api.GetType('array:Int32').IsValid(sparse), false);
});

test('global functions: registration, typed execution, optional/out params, async rejection', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Derived} = hierarchy(api);
  const add = api.RegisterFunction({name: 'Add', params: [{name: 'a', type: 'Int32'}, {name: 'b', type: 'Int32', optional: true}], returnType: 'Int32', impl: (a, b) => a + b});
  assert.equal(add.flags.isStatic, true);
  assert.equal(add.flags.isNative, true);
  assert.equal(add.Execute(2, 3), 5);
  assert.equal(add.Execute(2), 2);
  assert.throws(() => add.Execute(), /argument count/);
  assert.throws(() => add.Execute(1, 2, 3), /argument count/);
  assert.throws(() => add.Execute('1', 2), /Invalid argument a/);
  assert.equal(api.GetFunction('Add'), add);
  deq(add.params.map(p => [p.name, p.type.name, p.flags.isOptional]), [['a', 'Int32', false], ['b', 'Int32', true]]);
  assert.equal(add.returnType.type.name, 'Int32');
  const overflow = api.RegisterFunction({name: 'Overflow', returnType: 'Int8', impl: () => 1000});
  assert.throws(() => overflow.Execute(), /Invalid return value/);
  const noRet = api.RegisterFunction({name: 'NoRet', impl: () => 1});
  assert.throws(() => noRet.Execute(), /Unexpected return value/);
  assert.throws(() => api.RegisterFunction({name: 'AsyncFn', impl: async () => 1}), /synchronous/);
  const sneaky = api.RegisterFunction({name: 'Sneaky', impl: () => Promise.resolve()});
  assert.throws(() => sneaky.Execute(), /Async function not supported/);
  const outFn = api.RegisterFunction({name: 'Split', params: [{name: 'v', type: 'Int32'}, {name: 'rest', type: 'Int32', out: true}], returnType: 'Bool', impl: v => [v > 0, v % 10]});
  deq([...outFn.Execute(42, 0)], [true, 2]);
  const badOut = api.RegisterFunction({name: 'BadOut', params: [{name: 'o', type: 'Int32', out: true}], impl: () => 5});
  assert.throws(() => badOut.Execute(0), /must return \[result/);
  const takesDerived = api.RegisterFunction({name: 'Level', params: [{name: 'd', type: 'handle:Derived'}], returnType: 'Uint8', impl: d => d === null ? 0 : d.level});
  assert.equal(takesDerived.Execute(Derived.CreateInstance({level: 9})), 9);
  assert.throws(() => api.RegisterFunction({name: 'Add', impl: () => {}}), /already registered/);
  assert.throws(() => api.RegisterFunction({name: 'X', params: [{name: 'p', type: 'Nope'}], impl: () => {}}), /Unknown type/);
  // AddParam / SetReturnType (CBaseFunction) return false for unknown types.
  const late = api.RegisterFunction({name: 'Late', impl: (x) => x});
  assert.equal(late.AddParam('Nope', 'x'), false);
  assert.equal(late.AddParam('Uint16', 'x'), true);
  assert.equal(late.SetReturnType('Nope'), false);
  assert.equal(late.SetReturnType('Uint16'), true);
  assert.equal(late.Execute(7), 7);
  deq(api.GetGlobalFunctions().map(f => f.fullName), ['Add', 'Overflow', 'NoRet', 'Sneaky', 'Split', 'BadOut', 'Level', 'Late']);
  assert.equal(api.UnregisterFunction('Late'), true);
  assert.equal(api.GetFunction('Late'), null);
  assert.throws(() => late.Execute(1), /unregistered/);
  assert.throws(() => api.UnregisterFunction('Late'), /Unknown local function/);
});

test('class functions: member and static, lookup through parents, ClearScriptedData', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  const heal = Base.RegisterFunction({name: 'Heal', params: [{name: 'amount', type: 'Float'}], impl: (self, amount) => { self.health += amount; }});
  const make2 = Base.RegisterFunction({name: 'Make', flags: {static: true}, returnType: 'handle:Base', impl: () => Base.CreateInstance({health: 1})});
  const scripted = Derived.RegisterFunction({name: 'ScriptOnly', flags: {isNative: false}, impl: () => {}});
  assert.equal(Derived.GetFunction('Heal'), heal);
  assert.equal(Derived.GetFunction('Make'), make2);
  assert.equal(heal.GetParent(), Base);
  const d = Derived.CreateInstance();
  heal.Execute(d, 2.5);
  assert.equal(d.health, 2.5);
  assert.throws(() => heal.Execute({}, 1), /Invalid context instance/);
  assert.equal(make2.Execute().health, 1);
  assert.throws(() => Base.RegisterFunction({name: 'Heal', impl: () => {}}), /Duplicate class function/);
  deq(api.GetClassFunctions().map(f => f.shortName), ['Make', 'Heal', 'ScriptOnly']);
  deq(api.GetClassFunctions(Derived).map(f => f.shortName), ['ScriptOnly']);
  assert.equal(Derived.ClearScriptedData(), true);
  assert.equal(Derived.GetFunction('ScriptOnly'), null);
  assert.equal(Derived.GetProperty('scriptedProp'), null);
  assert.equal(Derived.GetProperty('level').name, 'level');
});

test('script names: bidirectional conversion, identity when unmapped, conflicts', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base} = hierarchy(api);
  assert.equal(api.RegisterScriptName('Base', 'ScriptBase'), true);
  assert.equal(api.RegisterScriptName('Base', 'ScriptBase'), true); // idempotent for same owner
  assert.equal(api.ConvertNativeToScriptName('Base'), 'ScriptBase');
  assert.equal(api.ConvertScriptToNativeName('ScriptBase'), 'Base');
  assert.equal(api.ConvertNativeToScriptName('Other'), 'Other');
  assert.equal(api.ConvertScriptToNativeName('Other'), 'Other');
  assert.equal(api.GetClassByScriptName('ScriptBase'), Base);
  assert.equal(api.GetClassByScriptName('Missing'), null);
  assert.throws(() => api.RegisterScriptName('Base', 'Another'), /already mapped/);
  assert.throws(() => api.RegisterScriptName('Other', 'ScriptBase'), /already mapped/);
  assert.throws(() => api.RegisterScriptName('bad name', 'x'), /Invalid/);
  api.RegisterType({kind: 'enum', name: 'gameEMode', size: 4, members: [{name: 'A', value: 0}]});
  api.RegisterScriptName('gameEMode', 'EMode');
  assert.equal(api.GetEnumByScriptName('EMode').name, 'gameEMode');
});

test('register and post-register callbacks run in order at seal; late callbacks run immediately', () => {
  const {reg, make} = setup();
  const seen = [], reported = [];
  const report = (entry, phase, error) => reported.push([entry.info.id, phase, error.message]);
  const a = make('a', [], report), b = make('b', [], report);
  a.api.AddPostRegisterCallback(() => seen.push('a-post'));
  a.api.AddRegisterCallback(() => seen.push('a-reg'));
  b.api.RTTIRegistrator.Add(() => seen.push('b-reg'), () => seen.push('b-post'));
  b.api.AddRegisterCallback(() => { throw Error('boom'); });
  b.api.AddRegisterCallback(() => seen.push('b-reg2'));
  assert.throws(() => a.api.AddRegisterCallback(async () => {}), /Invalid RTTI callback/);
  assert.throws(() => b.api.RTTIRegistrator.Add(null, null), /Invalid RTTI callback/);
  assert.equal(reg.counts().pendingCallbacks, 6);
  deq(seen, []);
  const summary = reg.seal();
  deq(seen, ['a-reg', 'b-reg', 'b-reg2', 'a-post', 'b-post']);
  assert.equal(summary.register, 4);
  assert.equal(summary.postRegister, 2);
  deq([...summary.errors], ['b: boom']);
  deq(reported, [['b', 'RTTIRegister', 'boom']]);
  assert.throws(() => reg.seal(), /already sealed/);
  a.api.AddPostRegisterCallback(() => seen.push('late'));
  assert.equal(seen.at(-1), 'late');
  a.api.AddRegisterCallback(() => Promise.resolve());
  assert.equal(reported.at(-1)[2], 'Async RTTI callback not supported');
  reg.clear();
  assert.equal(reg.counts().sealed, false);
});

test('GetNextId is monotonic and RegisterType accepts a reserved async id', () => {
  const {make} = setup();
  const {api} = make('a');
  const id1 = api.GetNextId(), id2 = api.RTTIRegistrator.GetNextId();
  assert.ok(id2 > id1);
  const t = api.RegisterType({kind: 'enum', name: 'EReserved', size: 4, members: []}, id1);
  assert.equal(api.GetTypeByAsyncId(id1), t);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'EAgain', size: 4, members: []}, id1), /async id/);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'EFuture', size: 4, members: []}, id2 + 100), /async id/);
});

test('async ids are reserved per plugin; generator functions are rejected', () => {
  const {make} = setup();
  const a = make('a'), c = make('c');
  const id = a.api.GetNextId();
  assert.throws(() => c.api.RegisterType({kind: 'enum', name: 'EStolen', size: 4, members: []}, id), /async id/);
  assert.equal(a.api.RegisterType({kind: 'enum', name: 'EMine', size: 4, members: []}, id).name, 'EMine');
  assert.throws(() => a.api.RegisterType({kind: 'enum', name: 'EBuiltinId', size: 4, members: []}, 1), /async id/);
  assert.throws(() => a.api.RegisterFunction({name: 'Gen', impl: function* () {}}), /synchronous/);
  assert.throws(() => a.api.AddRegisterCallback(function* () {}), /Invalid RTTI callback/);
});

test('cached views of an unloaded plugin cannot create, mutate or execute', () => {
  const {make} = setup();
  const a = make('a'), b = make('b', ['a']);
  const {Base} = hierarchy(a.api);
  const fn = a.api.RegisterFunction({name: 'Ping', returnType: 'Int32', impl: () => 7});
  const viewB = b.api.GetClass('Base'), propB = viewB.GetProperty('health'), fnB = b.api.GetFunction('Ping');
  const inst = Base.CreateInstance();
  assert.equal(fnB.Execute(), 7);
  b.unload();
  assert.throws(() => viewB.CreateInstance(), /inactive/);
  assert.throws(() => viewB.ConstructCls(), /inactive/);
  assert.throws(() => viewB.InitializeProperties(inst), /inactive/);
  assert.throws(() => propB.SetValue(inst, 5), /inactive/);
  assert.throws(() => fnB.Execute(), /inactive/);
  assert.equal(fnB.params.length, 0); // plain data stays readable; every method is guarded
  assert.throws(() => fnB.GetName(), /inactive/);
  assert.equal(fn.Execute(), 7); // owner still works through its own view
  assert.equal(Base.GetProperty('health').SetValue(inst, 2), true);
});

test('plugin cleanup removes everything a plugin owns; duplicates across plugins rejected; dependencies enforced', () => {
  const {reg, make} = setup();
  const a = make('a'), b = make('b', ['a']), c = make('c');
  const {Base} = hierarchy(a.api);
  assert.throws(() => b.api.RegisterType({kind: 'class', name: 'Base'}), /Type already registered by a/);
  assert.throws(() => c.api.RegisterType({kind: 'class', name: 'Sub', parent: 'Base'}), /Undeclared type dependency: a/);
  assert.throws(() => c.api.GetClass('Base').RegisterFunction({name: 'F', impl: () => {}}), /Undeclared type dependency/);
  const Sub = b.api.RegisterType({kind: 'class', name: 'Sub', parent: 'Base'});
  const viaB = b.api.GetClass('Base');
  viaB.RegisterFunction({name: 'FromB', impl: () => {}});
  assert.throws(() => viaB.ClearScriptedData(), /Type owned by a/);
  assert.throws(() => b.api.UnregisterType('Base'), /Type owned by a/);
  assert.throws(() => a.api.UnregisterType('Base'), /Type in use by/);
  const events = [];
  viaB.AddListener((inst, ev) => events.push(ev));
  Sub.CreateInstance();
  deq(events, ['create']);
  b.api.RegisterFunction({name: 'BFn', impl: () => {}});
  b.api.RegisterScriptName('Sub', 'ScriptSub');
  b.api.AddRegisterCallback(() => events.push('never'));
  b.unload();
  assert.equal(a.api.GetClass('Sub'), null);
  assert.equal(a.api.GetFunction('BFn'), null);
  assert.equal(Base.GetFunction('FromB'), null);
  assert.equal(a.api.ConvertNativeToScriptName('Sub'), 'Sub');
  assert.throws(() => Sub.CreateInstance(), /inactive/); // cached view of the unloaded plugin
  assert.throws(() => b.api.GetType('Int32'), /inactive/);
  Base.CreateInstance();
  deq(events, ['create']); // listener of b removed
  reg.seal();
  assert.ok(!events.includes('never'));
  const before = reg.counts();
  assert.equal(before.types, 2);
  a.unload();
  const after = reg.counts();
  assert.equal(after.types, 0);
  assert.equal(after.functions, 0);
  assert.equal(reg.system.GetClass('Base'), null);
  // after unload the name is free for another plugin
  assert.equal(c.api.RegisterType({kind: 'class', name: 'Base'}).owner, 'c');
});

test('plugin cleanup ... dependencies enforced for Execute, CreateInstance and Unserialize of another plugin', () => {
  const {make} = setup();
  const a = make('a'), b = make('b', ['a']), c = make('c');
  let granted = 0;
  a.api.RegisterFunction({name: 'Grant', impl: () => { granted++; }});
  const Wallet = a.api.RegisterType({kind: 'class', name: 'Wallet', properties: [{name: 'coins', type: 'Int32'}],
    functions: [{name: 'Spend', impl: () => { granted++; }}, {name: 'Mint', flags: {static: true}, impl: () => { granted++; }}]});
  const Vault = b.api.RegisterType({kind: 'class', name: 'Vault', properties: [{name: 'w', type: 'handle:Wallet'}]});
  const w = Wallet.CreateInstance({coins: 3});
  // Without a dependency on 'a', 'c' can look but not run or create.
  const viaC = c.api.GetClass('Wallet');
  assert.equal(viaC.name, 'Wallet');
  assert.equal(viaC.IsValid(w), true);
  assert.throws(() => c.api.GetFunction('Grant').Execute(), /Undeclared function dependency: a/);
  assert.throws(() => c.api.GetGlobalFunctions()[0].Execute(), /Undeclared function dependency: a/);
  assert.throws(() => viaC.GetFunction('Spend').Execute(w), /Undeclared function dependency: a/);
  assert.throws(() => viaC.GetFunction('Mint').Execute(), /Undeclared function dependency: a/);
  assert.throws(() => c.api.GetClassFunctions('Wallet')[0].Execute(w), /Undeclared function dependency: a/);
  assert.equal(granted, 0);
  for (const fn of [() => viaC.CreateInstance(), () => viaC.ConstructCls(), () => viaC.Construct(), () => viaC.InitializeProperties(w),
    () => viaC.DestructCls(w), () => viaC.Destruct(w), () => viaC.Unserialize({coins: 1}), () => viaC.FromString('{"coins":1}'),
    () => c.api.GetType('native:2,Wallet').Construct(), () => c.api.GetType('array:Wallet').FromString('[{"coins":1}]'),
    () => c.api.GetType('handle:Wallet').Unserialize({coins: 1}), () => c.api.GetType('array:Wallet').GetInnerType().CreateInstance()]) {
    assert.throws(fn, /Undeclared type dependency: a/);
  }
  assert.equal(w.coins, 3, 'instance untouched');
  // An instance keeps the view of the plugin that created it.
  assert.equal(w.GetType(), Wallet);
  // With the dependency everything works, including a subclass picked by $type.
  b.api.GetFunction('Grant').Execute();
  b.api.GetClass('Wallet').GetFunction('Spend').Execute(w);
  assert.equal(granted, 2);
  const wb = b.api.GetClass('Wallet').CreateInstance({coins: 1});
  assert.equal(wb.GetType(), b.api.GetClass('Wallet'));
  assert.equal(Vault.Unserialize({w: {coins: 7}}).w.coins, 7);
  assert.equal(b.api.GetType('array:Wallet').FromString('[{"coins":2}]')[0].coins, 2);
  // A subclass picked by '$type' needs the caller's dependency on that subclass owner ('b' does not depend on 'd').
  const BBase = b.api.RegisterType({kind: 'class', name: 'BBase'});
  const d = make('d', ['b']);
  d.api.RegisterType({kind: 'class', name: 'DSub', parent: 'BBase'});
  assert.throws(() => BBase.Unserialize({$type: 'DSub'}), /Undeclared type dependency: d/);
  assert.throws(() => BBase.FromString('{"$type":"DSub"}'), /Undeclared type dependency: d/);
  assert.equal(d.api.GetClass('BBase').Unserialize({$type: 'DSub'}).GetClassName(), 'DSub');
});

test('system facade is read-only; plugin views reject mutation without a plugin', () => {
  const {reg, make} = setup();
  const {api} = make('a');
  hierarchy(api);
  const s = reg.system;
  assert.equal(s.Get(), s);
  assert.equal(s.RegisterType, undefined);
  const view = s.GetClass('Base');
  assert.throws(() => view.RegisterFunction({name: 'X', impl: () => {}}), /Plugin RTTI facade required/);
  assert.throws(() => view.AddListener(() => {}), /Plugin RTTI facade required/);
  assert.equal(view.CreateInstance().GetClassName(), 'Base');
  assert.equal(view.IsA(api.GetClass('Base')), true);
  assert.ok(Object.isFrozen(s) && Object.isFrozen(api) && Object.isFrozen(view));
  assert.throws(() => reg.forPlugin({info: {}}, () => {}), /Invalid plugin entry/);
});

test('enumeration: GetClasses with base/filter/abstract, GetDerivedClasses, fresh arrays', () => {
  const {make} = setup();
  const {api} = make('a');
  const {Base, Derived} = hierarchy(api);
  api.RegisterType({kind: 'class', name: 'AbsChild', parent: 'Base', flags: {isAbstract: true}});
  api.RegisterType({kind: 'class', name: 'Other'});
  deq(api.GetClasses(null).map(c => c.name), ['Base', 'Derived', 'Other']);
  deq(api.GetClasses(Base).map(c => c.name), ['Base', 'Derived']);
  deq(api.GetClasses('Base', null, true).map(c => c.name), ['Base', 'Derived', 'AbsChild']);
  deq(api.GetClasses(Base, c => c.name !== 'Base').map(c => c.name), ['Derived']);
  deq(api.GetClasses('Missing'), []);
  deq(api.GetDerivedClasses(Base).map(c => c.name), ['Derived', 'AbsChild']);
  deq(api.GetDerivedClasses(Derived), []);
  const first = api.GetClasses(null);
  first.length = 0;
  assert.equal(api.GetClasses(null).length, 3);
  assert.equal(api.GetNativeTypes(t => t.GetType() === api.ERTTIType.Class).length, 4);
});

test('limits and name validation', () => {
  const {make} = setup({limits: {types: 2, functions: 1, properties: 1}});
  const {api} = make('a');
  for (const bad of ['', '1abc', 'has space', 'constructor', '__proto__', 'a'.repeat(129), 'array:Int32'])
    assert.throws(() => api.RegisterType({kind: 'enum', name: bad, size: 4, members: []}), /Invalid type name/);
  assert.ok(api.RegisterType({kind: 'enum', name: 'ns.Dotted_Name', size: 4, members: []}));
  assert.throws(() => api.RegisterType({kind: 'class', name: 'P', properties: [{name: 'a', type: 'Int32'}, {name: 'b', type: 'Int32'}]}), /properties/);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'P', properties: [{name: 'GetType', type: 'Int32'}]}), /Invalid property name/);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'Q', flags: {weird: true}}), /Invalid class flag/);
  api.RegisterType({kind: 'class', name: 'P', properties: [{name: 'a', type: 'Int32'}]});
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'Third', size: 4, members: []}), /limit/);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'Int32', size: 4, members: []}), /Built-in/);
  api.RegisterFunction({name: 'One', impl: () => {}});
  assert.throws(() => api.RegisterFunction({name: 'Two', impl: () => {}}), /limit/);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'Q', bogus: 1}), /Unknown descriptor field/);
  assert.throws(() => api.RegisterType({kind: 'struct', name: 'Q'}), /Invalid type kind/);
  assert.throws(() => createRttiRegistry({limits: {types: 0}}), /Invalid RTTI limit/);
  assert.throws(() => createRttiRegistry({limits: {nope: 1}}), /Invalid RTTI limit/);
});

test('DefineClass (TTypedClass equivalent) builds typed classes and methods', () => {
  const {make} = setup();
  const {api} = make('a');
  const Vec = api.DefineClass('MyVec', {properties: {x: 'Float', y: 'Float'}, methods: {
    Length: {returnType: 'Float', impl: self => Math.hypot(self.x, self.y)},
    Scale: {params: ['Float'], impl: (self, k) => { self.x *= k; self.y *= k; }},
    Zero: {static: true, returnType: 'handle:MyVec', impl: () => api.GetClass('MyVec').CreateInstance()}
  }});
  assert.equal(Vec.flags.isNative, true);
  const v = Vec.CreateInstance({x: 3, y: 4});
  assert.equal(Vec.GetFunction('Length').Execute(v), 5);
  Vec.GetFunction('Scale').Execute(v, 2);
  assert.equal(v.x, 6);
  assert.equal(Vec.GetFunction('Scale').params[0].name, 'arg0');
  assert.equal(Vec.GetFunction('Zero').Execute().x, 0);
  assert.throws(() => api.DefineClass('Bad', {fields: {}}), /Unknown class spec field/);
  assert.throws(() => api.DefineClass('Bad2', {methods: {M: {impl: async () => {}}}}), /synchronous/);
  assert.equal(api.GetClass('Bad2'), null);
});

test('engine enum fallback with injected native enum table', () => {
  // Same shape as RED4extMPNativeEnums.get(): C type name, size, signed.
  const table = {
    gamedataQuality: {name: 'gamedataQuality', type: 'int32_t', size: 4, signed: true, members: [{name: 'Common', value: 0}, {name: 'Rare', value: 2}]},
    gameBigEnum: {name: 'gameBigEnum', type: 'uint64_t', size: 8, signed: false, members: [{name: 'Huge', value: '9223372036854775807'}]},
    gameNoWidth: {name: 'gameNoWidth', type: 'Int32', members: []},
    gameMismatch: {name: 'gameMismatch', type: 'int8_t', size: 4, signed: true, members: []}
  };
  const engineEnums = {get: n => table[n] ?? null, names: () => Object.keys(table)};
  const {make} = setup({engineEnums});
  const {api} = make('a');
  const q = api.GetEnum('gamedataQuality');
  assert.equal(q.IsEngine, true);
  assert.equal(q.owner, null);
  assert.equal(q.GetValueByName('Rare'), 2);
  assert.equal(q.GetValueName(0), 'Common');
  assert.equal(api.GetType('gamedataQuality'), q);
  assert.equal(api.GetType('array:gamedataQuality').IsValid([0, 2]), true);
  assert.equal(api.GetEnum('gameBigEnum').GetValueByName('Huge'), '9223372036854775807');
  assert.equal(api.GetEnum('gameMissing'), null);
  deq(api.GetEnums().map(e => e.name), []);
  deq(api.GetEnums({includeEngine: true}).map(e => e.name), ['gameBigEnum', 'gamedataQuality']);
  assert.throws(() => api.RegisterType({kind: 'enum', name: 'gamedataQuality', size: 4, members: []}), /Engine type name/);
  const P = api.RegisterType({kind: 'class', name: 'Item', properties: [{name: 'quality', type: 'gamedataQuality'}]});
  assert.equal(P.CreateInstance({quality: 2}).quality, 2);
  assert.equal(setup().reg.system.GetEnum('gamedataQuality'), null); // absent without table
  const throwing = setup({engineEnums: {get: () => { throw Error('x'); }}});
  assert.equal(throwing.reg.system.GetEnum('gameAnything'), null);
  // Unknown or inconsistent width is never guessed.
  assert.equal(api.GetEnum('gameNoWidth'), null);
  assert.equal(api.GetEnum('gameMismatch'), null);
  assert.equal(api.GetEnum('gameBigEnum').actualSize, 8);
  assert.equal(api.GetEnum('gameBigEnum').IsValid('18446744073709551615'), true);
  assert.equal(api.GetEnum('gameBigEnum').IsValid('-1'), false);
});

const loadSrc = (file, name) => vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8') + '\n' + name, {});

test('real RED4extMPNativeEnums: actualSize equals info.size and signed ranges are exact', () => {
  const engineEnums = loadSrc('native-enums.js', 'RED4extMPNativeEnums');
  const {reg} = setup({engineEnums});
  const s = reg.system;
  const names = engineEnums.names();
  assert.ok(names.length > 1000);
  const bySize = {};
  for (const n of names) {
    const info = engineEnums.get(n), e = s.GetEnum(n);
    assert.ok(e, n);
    assert.equal(e.actualSize, info.size, n);
    assert.equal(e.signed, info.signed, n);
    bySize[info.type] = n;
  }
  assert.equal(s.GetEnums({includeEngine: true}).length, names.length);
  const i8 = s.GetEnum(bySize.int8_t);
  assert.equal(i8.actualSize, 1);
  for (const v of [200, 128, 1000, -129]) { assert.equal(i8.IsValid(v), false, String(v)); assert.equal(i8.GetValueName(v), null); }
  assert.equal(i8.IsValid(-1), true);
  assert.throws(() => s.GetType('array:' + bySize.int8_t).Unserialize([1000]), /Invalid value/);
  const i16 = s.GetEnum(bySize.int16_t);
  assert.equal(i16.actualSize, 2);
  assert.equal(i16.IsValid(40000), false);
  assert.equal(i16.IsValid(-32768), true);
});

test('real RED4extMPHashing: CName semantics ("None" -> 0) for GetFunctionByHash', () => {
  const real = loadSrc('hashing.js', 'RED4extMPHashing');
  assert.equal(real.CName.Hash('None'), '0');
  const {make} = setup({hashing: real});
  const {api} = make('a');
  const none = api.RegisterFunction({name: 'None', impl: () => {}});
  const fn = api.RegisterFunction({name: 'Fn', impl: () => {}});
  assert.equal(api.GetFunctionByHash('0'), none);
  assert.equal(api.GetFunctionByHash(String(fnv1a64('None'))), null);
  assert.equal(api.GetFunctionByHash(real.CName.Hash('Fn')), fn);
  assert.equal(real.CName.Hash('Fn'), String(fnv1a64('Fn')));
});

test('bitfield ToString refuses unnamed bits; by-value depth and compound cache are bounded', () => {
  const {make} = setup({limits: {types: 80}});
  const {api} = make('a');
  const B = api.RegisterType({kind: 'bitfield', name: 'EBits', size: 1, bits: ['A']});
  assert.equal(B.IsValid(6), true);
  assert.throws(() => B.ToString(6), /Unnamed bits/);
  assert.equal(B.ToString(1), 'A');
  assert.equal(B.FromString(B.ToString(1)), 1);
  // A chain of 64 by-value levels is accepted, the 65th is rejected at registration.
  api.RegisterType({kind: 'class', name: 'C0', properties: [{name: 'v', type: 'Int32'}]});
  for (let i = 1; i < 64; i++) api.RegisterType({kind: 'class', name: 'C' + i, properties: [{name: 'v', type: 'C' + (i - 1)}]});
  const deep = api.GetClass('C63');
  assert.equal(JSON.stringify(deep.Serialize(deep.CreateInstance())).length > 0, true);
  assert.throws(() => api.RegisterType({kind: 'class', name: 'C64', properties: [{name: 'v', type: 'C63'}]}), /By-value nesting deeper than 64/);
  assert.equal(api.GetClass('C64'), null);
  // Compound names past the cache cap still resolve (not retained).
  for (let n = 1; n <= 400; n++) assert.ok(api.GetType('static:' + n + ',Int32'));
  assert.equal(api.GetType('static:400,Int32').GetMaxLength(), 400);
});

test('Dump.ToDTS rejects sanitized name collisions; SanitizeName treats only ASCII whitespace', () => {
  const {reg, make} = setup();
  const {api} = make('a');
  api.RegisterType({kind: 'enum', name: 'x.y', size: 4, members: []});
  api.RegisterType({kind: 'enum', name: 'x_y', size: 4, members: []});
  assert.throws(() => reg.system.Dump.ToDTS(), /name collision in top-level declarations: 'x.y' and 'x_y' -> x_y/);
  assert.match(reg.system.Dump.ToDTS(t => t.name !== 'x_y'), /export type x_y = never;/);
  api.RegisterType({kind: 'enum', name: 'EKw', size: 4, members: [{name: 'int', value: 0}, {name: 'int_', value: 1}]});
  assert.throws(() => reg.system.Dump.ToDTS(t => t.name === 'EKw'), /collision in EKw/);
  // Class and global function with the same source name merge legally.
  api.RegisterType({kind: 'class', name: 'Merge'});
  api.RegisterFunction({name: 'Merge', impl: () => {}});
  assert.match(reg.system.Dump.ToDTS(t => (t.name ?? t.fullName) === 'Merge'), /export declare function Merge\(\): void;/);
  const S = reg.system.Dump.SanitizeName;
  assert.equal(S('a b'), 'a b');
  assert.equal(S('a b﻿'), 'a b﻿');
  assert.equal(S('a\tb\vc\fd'), 'a_b_c_d');
});

test('hash lookups: unavailable without hashing, FNV1a64 with injected hashing', () => {
  assert.equal(fnv1a64('a'), 0xaf63dc4c8601ec8cn); // FNV reference vector
  const none = setup();
  none.make('a').api.RegisterFunction({name: 'Fn', impl: () => {}});
  assert.throws(() => none.reg.system.GetFunctionByHash('1'), /CName hashing unavailable/);
  const {reg, make} = setup({hashing});
  const {api} = make('a');
  const fn = api.RegisterFunction({name: 'Fn', impl: () => {}});
  assert.equal(api.GetFunctionByHash(String(fnv1a64('Fn'))), fn);
  assert.equal(api.GetFunctionByHash(fnv1a64('Fn')), fn);
  assert.equal(api.GetFunctionByHash('123'), null);
  assert.equal(api.GetFunctionByHash('not-a-hash'), null);
  assert.equal(reg.system.GetFunctionByHash(String(fnv1a64('Fn'))).fullName, 'Fn');
});

test('Dump.SanitizeName vectors computed from the upstream NameSantizer (Dump/Reflection-inl.hpp)', () => {
  const {reg} = setup();
  const S = reg.system.Dump.SanitizeName, I = reg.system.Dump.SanitizeNameInfo;
  // Each vector applies INVALID_CHARACTERS -> "_", then INVALID_KEYWORDS -> "$&_", then the leading-digit "_" prefix.
  const vectors = [
    ['Plane', 'Plane_'], ['bool', 'bool_'], ['default', 'default_'], ['switch', 'switch_'],
    ['my-name', 'my_name'], ["it's", 'it_s'], ['a.b:c', 'a_b_c'], ['x[1]', 'x_1_'], ['a/b c', 'a_b_c'],
    ['3D', '_3D'], ['4-way', '_4_way'], ['int', 'int_'], ['int x', 'int_x'], ['register(x)', 'register_x_'],
    ['small int', 'small_int'], ['PlaneX', 'PlaneX'], ['entEntity', 'entEntity'], ['', '']
  ];
  for (const [input, output] of vectors) assert.equal(S(input), output, input);
  assert.equal(I('Plane').modified, true);
  assert.equal(I('entEntity').modified, false);
  assert.equal(I('3D').modified, true);
  assert.throws(() => S(1), /Invalid name/);
});

const EXPECTED_DTS = `// RED4ext-MP local RTTI declarations (Dump.ToDTS). Local registry only; not engine types.

export type EColor = 0 | 1;
export declare const EColor: { readonly Red: 0; readonly Green: 1; readonly Verde: 1; };

export type EFlags = number;
export declare const EFlags: { readonly A: 1; readonly C: 4; };

export interface Base {
  health: number;
  label: string;
}
export declare namespace Base {
  function Make(): Base | null;
}

export interface ns_Derived extends Base {
  tags: string[];
  owner: Base | null;
  kids: (ns_Derived | null)[];
  color: EColor;
  Heal(amount: number, default_?: boolean): void;
}

export declare function Split(v: number, rest: number): [boolean, number];
export declare function int_(a: number): string;
`;

test('Dump.ToDTS deterministic snapshot and ToJSON structure', () => {
  const build = order => {
    const {reg, make} = setup();
    const {api} = make('a');
    const steps = {
      enum: () => api.RegisterType({kind: 'enum', name: 'EColor', size: 1, members: [{name: 'Red', value: 0}, {name: 'Green', value: 1}], aliases: [{name: 'Verde', value: 1}]}),
      bits: () => api.RegisterType({kind: 'bitfield', name: 'EFlags', size: 2, bits: ['A', null, 'C']}),
      fns: () => {
        api.RegisterFunction({name: 'int', params: [{name: 'a', type: 'Int32'}], returnType: 'Int64', impl: a => String(a)});
        api.RegisterFunction({name: 'Split', params: [{name: 'v', type: 'Int32'}, {name: 'rest', type: 'Int32', out: true}], returnType: 'Bool', impl: v => [true, v]});
      }
    };
    for (const k of order) if (k !== 'classes') steps[k]();
    const Base = api.RegisterType({kind: 'class', name: 'Base', properties: [{name: 'health', type: 'Float'}, {name: 'label', type: 'String'}]});
    Base.RegisterFunction({name: 'Make', flags: {static: true}, returnType: 'handle:Base', impl: () => null});
    if (!order.includes('enum')) steps.enum();
    const D = api.RegisterType({kind: 'class', name: 'ns.Derived', parent: 'Base', properties: [{name: 'tags', type: 'array:CName'}, {name: 'owner', type: 'handle:Base'},
      {name: 'kids', type: 'array:whandle:ns.Derived'}, {name: 'color', type: 'EColor'}]});
    D.RegisterFunction({name: 'Heal', params: [{name: 'amount', type: 'Float'}, {name: 'default', type: 'Bool', optional: true}], impl: () => {}});
    for (const k of ['bits', 'fns']) if (!order.includes(k)) steps[k]();
    return reg.system.Dump;
  };
  const d1 = build(['enum', 'bits', 'fns']), d2 = build(['fns', 'bits']);
  assert.equal(d1.ToDTS(), EXPECTED_DTS);
  assert.equal(d2.ToDTS(), EXPECTED_DTS);
  const json = d1.ToJSON();
  deq(json.classes.map(c => c.name), ['Base', 'ns.Derived']);
  deq(json.classes[1].properties[0], {name: 'tags', type: 'array:CName', group: null, flags: []});
  deq(json.classes[0].functions[0].flags, ['isNative', 'isStatic']);
  deq(json.enums[0].aliases, [{name: 'Verde', value: 1}]);
  deq(json.bitfields[0], {name: 'EFlags', size: 2, bits: ['A', null, 'C', ...Array(13).fill(null)], validBits: 5});
  deq(json.functions.map(f => f.name), ['Split', 'int']);
  deq(d1.ToJSON(t => t.name === 'EColor'), {classes: [], enums: [JSON.parse(JSON.stringify(json.enums[0]))], bitfields: [], functions: []});
  assert.equal(JSON.stringify(json), JSON.stringify(JSON.parse(JSON.stringify(json))));
});

test('engine class metadata (opt-in RED4extMPNativeClasses): read-only views, exact names, no registration over them', () => {
  const engineClasses = loadSrc('native-classes.js', 'RED4extMPNativeClasses');
  const {reg, make} = setup({engineClasses});
  const s = reg.system;
  const obj = s.GetClass('gameObject');
  assert.ok(obj && obj.IsEngine, 'engine class view');
  assert.equal(obj.GetType(), s.ERTTIType.Class);
  assert.equal(s.GetType('gameObject'), obj);
  assert.equal(s.GetClassByScriptName('GameObject'), obj); // script alias from the SDK header ALIAS constant
  assert.equal(s.GetClass('GameObject'), null); // GetClass takes the engine name only
  assert.throws(() => obj.CreateInstance(), /engine class metadata only/);
  const bf = s.GetBitfield('CensorshipFlags');
  assert.equal(bf.GetType(), s.ERTTIType.BitField);
  assert.equal(s.GetClass('CensorshipFlags'), null);
  assert.equal(s.GetType('handle:gameObject'), null); // engine classes do not take part in compound types
  const a = make('a');
  assert.throws(() => a.api.RegisterType({kind: 'class', name: 'gameObject'}), /Engine type name/);
  // Without the catalog (default bundle) engine class lookups stay null, as before.
  assert.equal(setup().reg.system.GetClass('gameObject'), null);
  const broken = setup({engineClasses: {TypeOf: () => { throw Error('x'); }, get: () => null}}).reg.system;
  assert.equal(broken.GetClass('gameObject'), null);
});
