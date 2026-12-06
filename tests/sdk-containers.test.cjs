const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'src', 'sdk-containers.js'), 'utf8');
// Same-realm load (function wrapper keeps the declaration out of the global scope) so arrays, typed arrays
// and errors share prototypes with node:assert; shadowed parameters simulate hosts without WeakRef/BigInt.
const load = (shadow = '') => vm.runInThisContext('(function(' + shadow + '){' + source +
  '\nreturn RED4extMPContainers;})', {filename: 'sdk-containers.js'})();
const C = load();
vm.runInNewContext(source + '\nRED4extMPContainers.DynArray([1]).Size()', {}); // also evaluates in a bare context
const bytes = value => Array.from(value);

// Fake scheduler: queued callbacks run only when the test flushes them.
function fakeScheduler() {
  const queued = new Map();
  let next = 1;
  return {
    queued,
    schedule(fn) { const id = next++; queued.set(id, fn); return id; },
    cancel(id) { queued.delete(id); },
    flush() {
      let runs = 0;
      while (queued.size) {
        const [id, fn] = queued.entries().next().value;
        queued.delete(id); fn();
        if (++runs > 1000) throw Error('scheduler loop');
      }
    }
  };
}

test('module is frozen and exposes capabilities', () => {
  assert.ok(Object.isFrozen(C));
  assert.equal(C.capabilities.weakRefs, true);
  assert.equal(C.capabilities.bigInt, true);
  assert.equal(C.capabilities.threads, false);
  assert.equal(C.capabilities.engineIO, false);
  assert.equal(C.limits.bytes, 16 * 1024 * 1024);
  for (const api of [C.DynArray(), C.HashMap(), C.CString('x'), C.SpinLock(), C.Handle(null)]) assert.ok(Object.isFrozen(api));
});

test('DynArray operations, bounds and errors', () => {
  const a = C.DynArray([1, 2, 3]);
  a.PushBack(4); a.Insert(0, 0); a.Insert(5, 5);
  assert.deepEqual(a.ToArray(), [0, 1, 2, 3, 4, 5]);
  assert.equal(a.Remove(3), true); assert.equal(a.Remove(42), false);
  assert.equal(a.RemoveAt(0), true); assert.equal(a.RemoveAt(99), false);
  assert.throws(() => a.RemoveAt(1.5), RangeError);
  assert.deepEqual([...a], [1, 2, 4, 5]);
  assert.equal(a.Contains(4), true); assert.equal(a.IndexOf(5), 3);
  assert.equal(a.Front(), 1); assert.equal(a.Back(), 5);
  assert.equal(a.Get(2), 4); a.Set(2, 40); assert.equal(a.Get(2), 40);
  assert.throws(() => a.Get(4), RangeError); assert.throws(() => a.Get(-1), RangeError);
  assert.throws(() => a.Set(9, 1), RangeError); assert.throws(() => a.Insert(9, 1), /Insert: index 9/);
  a.Resize(6, 'x'); assert.deepEqual(a.ToArray(), [1, 2, 40, 5, 'x', 'x']);
  a.Resize(2); assert.deepEqual(a.ToArray(), [1, 2]);
  const copy = a.ToArray(); copy.push(9); assert.equal(a.Size(), 2);
  a.Clear(); assert.equal(a.IsEmpty(), true);
  assert.throws(() => a.Front(), /empty/); assert.throws(() => a.Back(), /empty/);
  assert.throws(() => a.Resize(1000001), RangeError);
  assert.throws(() => a.Reserve(1000001), RangeError);
  assert.throws(() => C.DynArray('abc'), TypeError);
  const nan = C.DynArray([NaN]); assert.equal(nan.Remove(NaN), true); // SameValueZero
  const made = C.DynArray([], {make: (x, y) => ({x, y})});
  assert.deepEqual({...made.EmplaceBack(1, 2)}, {x: 1, y: 2});
  assert.equal(C.DynArray().EmplaceBack(7, 8), 7);
  assert.throws(() => C.DynArray([], {make: async () => 1}), /synchronous/);
});

test('DynArray capacity follows upstream CalculateGrowth max(n, cap + cap/2)', () => {
  // Vector computed from DynArray.hpp CalculateGrowth + Reserve(size + 1) in Emplace.
  const a = C.DynArray(), caps = [];
  for (let i = 0; i < 10; i++) { a.PushBack(i); caps.push(a.GetCapacity()); }
  assert.deepEqual(caps, [1, 2, 3, 4, 6, 6, 9, 9, 9, 13]);
  a.Reserve(5); assert.equal(a.GetCapacity(), 13);
  a.Reserve(14); assert.equal(a.GetCapacity(), 19); // max(14, 13 + 6)
  a.Clear(); assert.equal(a.GetCapacity(), 19);
  a.PushBack(1); a.ShrinkToFit(); assert.equal(a.GetCapacity(), 1);
  assert.equal(C.DynArray([1, 2, 3]).GetCapacity(), 3);
});

test('StaticArray enforces fixed capacity', () => {
  const s = C.StaticArray(3, [1]);
  s.PushBack(2); s.EmplaceBack(3);
  assert.equal(s.IsFull(), true); assert.equal(s.MaxSize(), 3);
  assert.throws(() => s.PushBack(4), /StaticArray capacity exceeded/);
  assert.throws(() => s.Insert(0, 4), RangeError);
  assert.throws(() => s.Resize(4), /capacity exceeded/);
  assert.deepEqual(s.ToArray(), [1, 2, 3]);
  s.Resize(1); assert.deepEqual([...s], [1]);
  assert.throws(() => C.StaticArray(2, [1, 2, 3]), /capacity exceeded/);
  assert.throws(() => C.StaticArray(0), RangeError);
  assert.throws(() => C.StaticArray(1.5), RangeError);
});

test('SortedArray keeps order with lower_bound insertion; unique rejects duplicates', () => {
  const s = C.SortedArray();
  for (const v of [5, 1, 4, 1, 3]) assert.equal(s.Insert(v), true);
  assert.deepEqual(s.ToArray(), [1, 1, 3, 4, 5]);
  assert.equal(s.Find(4), 3); assert.equal(s.Find(2), -1);
  assert.equal(s.Remove(1), true); assert.deepEqual([...s], [1, 3, 4, 5]);
  assert.equal(s.RemoveAt(10), false); assert.equal(s.RemoveAt(0), true);
  assert.throws(() => s.Insert('x'), TypeError); assert.throws(() => s.Insert(NaN), TypeError);
  // Equal keys: std::lower_bound inserts the newcomer before existing equals (SortedArray.hpp Emplace_INTERNAL).
  const byKey = C.SortedArray((a, b) => a.k - b.k);
  byKey.Insert({k: 1, id: 'a'}); byKey.Insert({k: 1, id: 'b'}); byKey.Insert({k: 0, id: 'z'});
  assert.deepEqual(byKey.ToArray().map(x => x.id), ['z', 'b', 'a']);
  const u = C.SortedUniqueArray();
  assert.equal(u.Insert('b'), true); assert.equal(u.Insert('a'), true); assert.equal(u.Insert('b'), false);
  assert.deepEqual(u.ToArray(), ['a', 'b']);
  const objs = C.SortedUniqueArray((a, b) => a.k - b.k);
  objs.Insert({k: 1, v: 'old'});
  assert.equal(objs.InsertOrAssign({k: 1, v: 'new'}), false); assert.equal(objs.Get(0).v, 'new');
  assert.equal(objs.Insert({k: 1, v: 'x'}), false); assert.equal(objs.Get(0).v, 'new');
  const big = C.SortedArray(); big.Insert(10n); big.Insert(2n); assert.deepEqual(big.ToArray(), [2n, 10n]);
  assert.throws(() => C.SortedArray(() => 'x').Insert(1), /return a number/);
  assert.throws(() => C.SortedArray(async () => 0), /synchronous/);
  assert.throws(() => C.SortedArray(function* () {}), /synchronous/);
});

test('Span is a non-owning window that reflects later writes', () => {
  const backing = [0, 1, 2, 3, 4, 5];
  const span = C.Span(backing, 1, 4);
  assert.equal(span.Size(), 3); assert.deepEqual(span.ToArray(), [1, 2, 3]);
  backing[2] = 20; assert.equal(span.Get(1), 20);
  span.Set(0, 10); assert.equal(backing[1], 10);
  const sub = span.Subspan(1); assert.deepEqual([...sub], [20, 3]);
  assert.deepEqual(span.Subspan(1, 1).ToArray(), [20]);
  assert.throws(() => span.Get(3), RangeError);
  assert.throws(() => span.Subspan(2, 5), RangeError);
  assert.throws(() => C.Span(backing, 4, 2), RangeError);
  assert.throws(() => C.Span(backing, 0, 7), RangeError);
  assert.throws(() => C.Span({length: 2}), TypeError);
  const typed = new Uint16Array([7, 8, 9]);
  assert.deepEqual(C.Span(typed, 1).ToArray(), [8, 9]);
  backing.length = 2; assert.throws(() => span.Get(2), /shrank/);
});

test('HashMap insert semantics, u64 normalization and upstream capacity growth', () => {
  const m = C.HashMap({key: 'u64'});
  assert.equal(m.Insert('18', 'a'), true);
  assert.equal(m.Insert(18, 'b'), false); assert.equal(m.Get(18n), 'a');
  assert.throws(() => m.Insert('0018', 'x'), /Invalid u64/);
  assert.throws(() => m.Get('-1'), /Invalid u64/);
  assert.throws(() => m.Get('18446744073709551616'), /Invalid u64/);
  assert.throws(() => m.Get(1.5), /Invalid u64/);
  assert.throws(() => m.Get(2 ** 53), /Invalid u64/);
  assert.equal(m.Insert('18446744073709551615', 'max'), true);
  assert.equal(m.Get(18446744073709551615n), 'max');
  assert.equal(m.InsertOrAssign('18', 'c'), false); assert.equal(m.Get('18'), 'c');
  assert.equal(m.Emplace('0', 'zero'), true);
  const seen = []; m.ForEach((k, v) => { seen.push(k + '=' + v); m.Remove(k); });
  assert.deepEqual(seen, ['18=c', '18446744073709551615=max', '0=zero']);
  assert.equal(m.Size(), 0); assert.equal(m.Remove('18'), false);
  assert.throws(() => m.ForEach(async () => {}), /synchronous/);
  // Capacity vector from HashMap.hpp Emplace: if size + 1 > capacity -> max(4, size + size / 2).
  const h = C.HashMap(), caps = [];
  for (let i = 0; i < 10; i++) { h.Insert('k' + i, i); caps.push(h.GetCapacity()); }
  assert.deepEqual(caps, [4, 4, 4, 4, 6, 6, 9, 9, 9, 13]);
  h.Clear(); assert.equal(h.GetCapacity(), 13); assert.equal(h.IsEmpty(), true);
  const n = C.HashMap({key: 'number'});
  n.Insert(-0, 'z'); assert.equal(n.Get(0), 'z'); assert.deepEqual(n.Keys(), [0]);
  assert.throws(() => n.Insert(NaN, 1), TypeError);
  const c = C.HashMap({key: 'cname'});
  assert.equal(c.Insert('gameObject', 1), true); assert.throws(() => c.Insert('', 1), /cname/);
  assert.throws(() => C.HashMap({key: 'pointer'}), TypeError);
  assert.throws(() => C.HashMap({key: 'toString'}), TypeError);
});

test('SortedMap mirrors Map.hpp (sorted keys, Emplace keeps existing value)', () => {
  const m = C.SortedMap();
  assert.equal(m.Insert(3, 'c'), true); assert.equal(m.Insert(1, 'a'), true); assert.equal(m.Insert(2, 'b'), true);
  assert.equal(m.Insert(2, 'B'), false); assert.equal(m.Get(2), 'b');
  assert.equal(m.InsertOrAssign(2, 'B'), false); assert.equal(m.Get(2), 'B');
  assert.equal(m.Emplace(0, 'z', 'ignored'), true);
  const order = []; m.ForEach((k, v) => order.push(k + v));
  assert.deepEqual(order, ['0z', '1a', '2B', '3c']);
  assert.deepEqual(m.Keys(), [0, 1, 2, 3]); assert.deepEqual(m.Values(), ['z', 'a', 'B', 'c']);
  assert.equal(m.Remove(1), true); assert.equal(m.Remove(1), false);
  assert.equal(m.RemoveAt(5), false); assert.equal(m.RemoveAt(0), true);
  assert.equal(m.Get(9), undefined); assert.equal(m.Has(3), true);
  assert.equal(m.GetCapacity(), 4);
  assert.throws(() => m.Insert('k', 1), TypeError);
  const s = C.SortedMap(); s.Insert('b', 2); s.Insert('a', 1); assert.deepEqual(s.Keys(), ['a', 'b']);
});

test('CString and StringView report UTF-8 byte length and strcmp order', () => {
  assert.equal(C.CString('ăîșțâ').Length(), 10);
  assert.equal(C.CString('abc').Length(), 3);
  assert.equal(C.CString('€').Length(), 3);
  assert.equal(C.CString('😀').Length(), 4);
  assert.equal(C.CString('\ud800').Length(), 3); // lone surrogate -> U+FFFD
  assert.deepEqual(bytes(C.CString('ș€😀').ToBytes()), [...Buffer.from('ș€😀', 'utf8')]);
  const s = C.CString('Ștefan');
  assert.equal(s.c_str(), 'Ștefan'); assert.equal(String(s), 'Ștefan'); assert.equal(s.ToString(), 'Ștefan');
  assert.equal(s.Equals('Ștefan'), true); assert.equal(s.Equals(C.StringView('Ștefan')), true);
  assert.equal(C.CString().IsEmpty(), true);
  assert.equal(C.CString('a').Compare('b'), -1); assert.equal(C.CString('b').Compare('a'), 1);
  assert.equal(C.CString('ab').Compare('a'), 1); assert.equal(C.CString('a').Compare(C.CString('a')), 0);
  // UTF-16 order puts U+FFFF after U+1F600; UTF-8 byte order (strcmp) puts it before.
  assert.equal(C.CString('\uffff').Compare('😀'), -1);
  const v = C.StringView(s);
  assert.equal(v.Data(), 'Ștefan'); assert.equal(v.Length(), 7); assert.equal(v.c_str, undefined);
  assert.throws(() => C.CString(5), TypeError); assert.throws(() => s.Equals({}), TypeError);
});

test('Raw, Data and Shared buffers; DeferredDataBuffer is honestly unavailable', () => {
  const raw = C.RawBuffer(4);
  assert.deepEqual(bytes(raw.ToBytes()), [0, 0, 0, 0]); assert.equal(raw.GetAlignment(), 8);
  raw.Set(0, 255); raw.Resize(6); assert.deepEqual(bytes(raw.ToBytes()), [255, 0, 0, 0, 0, 0]);
  assert.throws(() => raw.Set(0, 256), TypeError); assert.throws(() => raw.Get(6), RangeError);
  const other = C.RawBuffer([1, 2]); raw.Swap(other);
  assert.deepEqual(bytes(raw.ToBytes()), [1, 2]); assert.equal(other.Size(), 6);
  raw.Clear(); assert.equal(raw.IsValid(), false);
  assert.throws(() => C.RawBuffer(NaN), RangeError); assert.throws(() => C.RawBuffer(4, 3), RangeError);
  assert.throws(() => C.RawBuffer(16 * 1024 * 1024 + 1), RangeError);
  assert.throws(() => C.RawBuffer([256]), TypeError);
  const src = new Uint8Array([9, 8]); const data = C.DataBuffer(src); src[0] = 0;
  assert.equal(data.Front(), 9); assert.equal(data.Back(), 8);
  assert.throws(() => C.DataBuffer().Front(), RangeError);
  const shared = C.SharedDataBuffer([1, 2, 3]), twin = shared.Share(), alias = C.SharedDataBuffer(shared);
  twin.Set(1, 42);
  assert.equal(shared.Get(1), 42); assert.equal(alias.Get(1), 42);
  assert.equal(shared.SharesWith(twin), true); assert.equal(shared.SharesWith(C.SharedDataBuffer([1])), false);
  const deferred = C.DeferredDataBuffer('base\\gameplay\\x.mesh');
  assert.equal(deferred.GetState(), 'Unloaded');
  for (const m of ['Load', 'LoadAsync', 'LoadCopyAsync']) {
    assert.throws(() => deferred[m](), /DeferredDataBuffer unavailable: CyberMP has no documented engine IO/);
  }
});

test('BufferView little-endian round trips and BufferIterator', () => {
  const buffer = C.RawBuffer(32), view = C.BufferView(buffer);
  view.WriteU8(0, 0xab); view.WriteI8(1, -2); view.WriteU16(2, 0xbeef); view.WriteI16(4, -1234);
  view.WriteU32(6, 0xdeadbeef); view.WriteI32(10, -123456789); view.WriteF32(14, 1.5); view.WriteF64(18, Math.PI);
  assert.equal(view.ReadU8(0), 0xab); assert.equal(view.ReadI8(1), -2);
  assert.equal(view.ReadU16(2), 0xbeef); assert.equal(view.ReadI16(4), -1234);
  assert.equal(view.ReadU32(6), 0xdeadbeef); assert.equal(view.ReadI32(10), -123456789);
  assert.equal(view.ReadF32(14), 1.5); assert.equal(view.ReadF64(18), Math.PI);
  assert.deepEqual(bytes(buffer.ToBytes()).slice(2, 4), [0xef, 0xbe]); // little-endian
  const wide = C.BufferView(new Uint8Array(16));
  wide.WriteU64(0, '18446744073709551615'); wide.WriteI64(8, '-9223372036854775808');
  assert.equal(wide.ReadU64(0), '18446744073709551615'); assert.equal(wide.ReadI64(8), '-9223372036854775808');
  wide.WriteU64(0, 258); assert.deepEqual(bytes(wide.ToBytes()).slice(0, 8), [2, 1, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => wide.WriteU64(0, '0018'), /u64/); assert.throws(() => wide.WriteI64(0, '9223372036854775808'), /range/);
  assert.throws(() => view.WriteU8(0, 256), TypeError); assert.throws(() => view.WriteI16(0, 1.5), TypeError);
  assert.throws(() => view.ReadU32(30), RangeError); assert.throws(() => view.ReadU8(-1), RangeError);
  const window = C.BufferView(buffer, 2, 2);
  assert.equal(window.ReadU16(0), 0xbeef); assert.throws(() => window.ReadU8(2), RangeError);
  assert.throws(() => C.BufferView(buffer, 30, 4), RangeError);
  buffer.Resize(1); assert.throws(() => window.ReadU8(0), /shrank/);
  const it = C.BufferIterator(new Uint8Array(7));
  it.WriteU8(1); it.WriteU16(0x0302); it.WriteU32(0x07060504);
  assert.equal(it.Position(), 7); assert.equal(it.Remaining(), 0);
  assert.throws(() => it.ReadU8(), RangeError);
  it.Seek(0); assert.equal(it.ReadU8(), 1); assert.equal(it.ReadU16(), 0x0302); assert.equal(it.ReadU32(), 0x07060504);
  assert.throws(() => it.Seek(8), RangeError);
  const fromView = C.BufferView(new Uint8Array([5, 6])).Iterator(1); assert.equal(fromView.ReadU8(), 6);
});

test('BigInt-dependent reads throw when BigInt is unavailable', () => {
  const NoBig = load('BigInt');
  assert.equal(NoBig.capabilities.bigInt, false);
  const view = NoBig.BufferView(new Uint8Array(8));
  assert.throws(() => view.ReadU64(0), /BigInt missing/);
  assert.throws(() => view.WriteU64(0, '1'), /BigInt missing/);
  assert.equal(view.ReadU32(0), 0);
});

test('Callback binds, invokes, resets and rejects async targets', () => {
  const cb = C.Callback();
  assert.equal(cb.IsBound(), false); assert.throws(() => cb.Invoke(), /not bound/);
  cb.Bind((a, b) => a + b); assert.equal(cb.Invoke(2, 3), 5);
  cb.Reset(); assert.equal(cb.IsBound(), false);
  assert.throws(() => cb.Bind(async () => 1), /synchronous/);
  assert.throws(() => C.Callback(42), TypeError);
});

test('locks detect misuse instead of blocking', () => {
  const lock = C.SpinLock();
  assert.equal(lock.TryLock(), true); assert.equal(lock.TryLock(), false);
  assert.throws(() => lock.Lock(), /Lock already held: single-threaded JS cannot block/);
  lock.Unlock(); assert.throws(() => lock.Unlock(), /not locked/);
  lock.Lock(); assert.equal(lock.IsLocked(), true); lock.Unlock();
  assert.equal(C.ScopedLock(lock, () => lock.IsLocked()), true); assert.equal(lock.IsLocked(), false);
  assert.throws(() => C.ScopedLock(lock, () => { throw Error('boom'); }), /boom/); assert.equal(lock.IsLocked(), false);
  assert.throws(() => C.ScopedLock({Lock() {}, Unlock() {}}, () => 1), TypeError);
  assert.throws(() => C.ScopedLock(lock, async () => 1), /synchronous/);
  const shared = C.SharedSpinLock();
  shared.LockShared(); shared.LockShared(); assert.equal(shared.GetReaderCount(), 2);
  assert.equal(shared.TryLock(), false); assert.throws(() => shared.Lock(), /already held/);
  shared.UnlockShared(); shared.UnlockShared(); assert.throws(() => shared.UnlockShared(), /no shared owners/);
  shared.Lock(); assert.equal(shared.TryLockShared(), false); assert.throws(() => shared.LockShared(), /already held/);
  assert.throws(() => shared.UnlockShared(), /no shared owners/);
  shared.Unlock(); assert.throws(() => shared.Unlock(), /not exclusively/);
  for (let i = 0; i < 127; i++) shared.LockShared();
  assert.equal(shared.TryLockShared(), false); assert.throws(() => shared.LockShared(), /reader limit/);
  assert.equal(C.ScopedSharedLock(C.SharedSpinLock(), () => 7), 7);
  assert.throws(() => C.ScopedSharedLock(lock, () => 1), TypeError);
  // Mutex = CRITICAL_SECTION: same-thread re-entry is allowed and counted.
  const mutex = C.Mutex();
  mutex.Lock(); mutex.Lock(); assert.equal(mutex.TryLock(), true); assert.equal(mutex.GetRecursionCount(), 3);
  mutex.Unlock(); mutex.Unlock(); mutex.Unlock(); assert.equal(mutex.IsLocked(), false);
  assert.throws(() => mutex.Unlock(), /not locked/);
});

test('Handle, WeakHandle, SharedPtr and UniquePtr ownership semantics', () => {
  const vehicle = {GetType: () => ({GetName: () => 'vehicleCarBaseObject'})};
  const h = C.MakeHandle(vehicle), empty = C.Handle(null);
  assert.equal(h.IsValid(), true); assert.equal(h.Get(), vehicle);
  assert.equal(h.Cast('vehicleCarBaseObject').Get(), vehicle);
  assert.equal(h.Cast('gamePuppet').IsValid(), false);
  assert.equal(h.Cast(o => o === vehicle).IsValid(), true);
  assert.throws(() => h.Cast(() => 1), /boolean/);
  assert.equal(C.Handle({}).Cast('x').IsValid(), false);
  h.Swap(empty); assert.equal(h.IsValid(), false); assert.equal(empty.Get(), vehicle);
  assert.equal(empty.Equals(C.Handle(vehicle)), true);
  empty.Reset(); assert.equal(empty.IsValid(), false);
  assert.throws(() => C.MakeHandle(null), TypeError); assert.throws(() => C.Handle(5), TypeError);
  const weak = C.WeakHandle(C.Handle(vehicle));
  assert.equal(weak.Expired(), false); assert.equal(weak.Lock().Get(), vehicle);
  weak.Reset(); assert.equal(weak.Expired(), true); assert.equal(weak.Lock().IsValid(), false);
  const NoWeak = load('WeakRef');
  assert.equal(NoWeak.capabilities.weakRefs, false);
  assert.throws(() => NoWeak.WeakHandle(NoWeak.Handle({})), /WeakHandle unavailable: WeakRef missing/);
  const obj = {}, a = C.SharedPtr(obj), b = a.Share();
  assert.equal(a.GetUseCount(), 2); assert.equal(b.Get(), obj);
  a.Reset(); assert.equal(a.Get(), null); assert.equal(a.GetUseCount(), 0); assert.equal(b.GetUseCount(), 1);
  assert.throws(() => a.Deref(), /empty/); assert.equal(a.Share().IsValid(), false);
  b.Reset(); assert.equal(b.IsValid(), false);
  const swapped = C.MakeShared({}); swapped.Swap(a); assert.equal(a.GetUseCount(), 1); assert.equal(swapped.IsValid(), false);
  const u = C.UniquePtr(obj);
  const moved = u.Move(); assert.equal(u.Get(), null); assert.equal(moved.Deref(), obj);
  assert.equal(moved.Release(), obj); assert.equal(moved.Get(), null); assert.equal(moved.Release(), null);
  assert.throws(() => moved.Deref(), /empty/);
  const u2 = C.MakeUnique({}); u2.Swap(moved); assert.equal(u2.IsValid(), false); assert.equal(moved.IsValid(), true);
});

test('JobQueue runs jobs on the scheduler in dependency and priority order', () => {
  const s = fakeScheduler(), q = C.createJobQueue(s), log = [];
  const external = C.JobHandle();
  const a = q.Dispatch(() => log.push('a'));
  const low = q.Dispatch(() => log.push('low'));
  const high = q.Dispatch(() => log.push('high'), {params: C.JobParamSet({priority: 5})});
  const b = q.Dispatch(() => log.push('b'), {dependsOn: [high, a]});
  assert.equal(log.length, 0); assert.equal(q.Pending(), 4); assert.equal(s.queued.size, 1);
  s.flush();
  assert.deepEqual(log, ['high', 'a', 'low', 'b']);
  for (const h of [a, low, high, b]) assert.equal(h.IsDone(), true);
  assert.equal(external.IsDone(), true);
  // Wait adds a waiting point for every job dispatched afterwards.
  const gate = C.createJobQueue(fakeScheduler()), gs = fakeScheduler();
  const q2 = C.createJobQueue(gs), order = [];
  const first = gate.Dispatch(() => order.push('gate'));
  q2.Wait(first);
  const after1 = q2.Dispatch(() => order.push('after1')), after2 = q2.Dispatch(() => order.push('after2'));
  gs.flush(); assert.deepEqual(order, []); assert.equal(after1.IsPending(), true);
  assert.equal(gate.SyncWait(first), 'done');
  gs.flush(); assert.deepEqual(order, ['gate', 'after1', 'after2']); assert.equal(after2.IsDone(), true);
  assert.throws(() => q.Dispatch(async () => {}), /synchronous/);
  assert.throws(() => q.Dispatch(() => {}, {dependsOn: [{}]}), TypeError);
  assert.throws(() => q.Dispatch(() => {}, {params: {priority: 1}}), TypeError);
  assert.throws(() => C.JobParamSet({priority: 256}), RangeError);
  assert.throws(() => C.createJobQueue({schedule: () => 1}), TypeError);
});

test('JobQueue failures propagate to dependents and report errors', () => {
  const s = fakeScheduler(), errors = [], ran = [];
  const q = C.createJobQueue({...s, report: e => errors.push(e.message)});
  const bad = q.Dispatch(() => { throw Error('kaput'); });
  const dependent = q.Dispatch(() => ran.push('dependent'), {dependsOn: [bad]});
  const grandchild = q.Dispatch(() => ran.push('grandchild'), {dependsOn: [dependent]});
  const fine = q.Dispatch(() => ran.push('fine'));
  const promise = q.Dispatch(() => Promise.resolve());
  s.flush();
  assert.deepEqual(errors, ['kaput', 'Job returned a Promise; jobs must be synchronous']);
  assert.deepEqual(ran, ['fine']);
  assert.equal(bad.IsFailed(), true); assert.equal(bad.GetError().message, 'kaput');
  assert.equal(dependent.IsFailed(), true); assert.equal(dependent.GetError().message, 'Dependency failed');
  assert.equal(grandchild.IsFailed(), true); assert.equal(promise.IsFailed(), true);
  const joint = C.JobHandle(); joint.Join(fine); joint.Join(bad);
  assert.equal(joint.IsFailed(), true); assert.equal(joint.GetError().message, 'kaput');
  const throwingReport = C.createJobQueue({...fakeScheduler(), report: () => { throw Error('ignored'); }});
  const h = throwingReport.Dispatch(() => { throw Error('x'); }); throwingReport.SyncWait(h); assert.equal(h.IsFailed(), true);
});

test('JobQueue SyncWait, Capture, Join cycles and Stop', () => {
  const s = fakeScheduler(), q = C.createJobQueue(s), log = [];
  const a = q.Dispatch(() => log.push('a'));
  const b = q.Dispatch(() => log.push('b'), {dependsOn: [a]});
  const c = q.Dispatch(() => log.push('c'));
  assert.equal(q.SyncWait(b), 'done');
  assert.deepEqual(log, ['a', 'b']); assert.equal(c.IsPending(), true);
  const joint = C.JobHandle(); joint.Join(c);
  assert.throws(() => c.Join(joint), /cycle/); assert.throws(() => joint.Join(joint), /cycle/);
  // Joining a later job into an earlier handle that it depends on is a cycle.
  const d = q.Dispatch(() => log.push('d'), {dependsOn: [c]});
  assert.throws(() => c.Join(d), /cycle/);
  const captured = q.Capture();
  assert.throws(() => q.Dispatch(() => {}), /already captured/);
  assert.equal(captured.IsPending(), true);
  s.flush(); assert.deepEqual(log, ['a', 'b', 'c', 'd']); assert.equal(captured.IsDone(), true);
  // SyncWait on a handle blocked by a foreign, never-run queue cannot complete.
  const foreign = C.createJobQueue(fakeScheduler()), mine = C.createJobQueue(fakeScheduler());
  const blocker = foreign.Dispatch(() => {});
  const blocked = mine.Dispatch(() => {}, {dependsOn: [blocker]});
  assert.throws(() => mine.SyncWait(blocked), /SyncWait cannot complete/);
  // Stop cancels the scheduled flush and drops pending jobs.
  const ss = fakeScheduler(), stopping = C.createJobQueue(ss), ran = [];
  const p1 = stopping.Dispatch(() => ran.push(1)), p2 = stopping.Dispatch(() => ran.push(2), {dependsOn: [p1]});
  assert.equal(ss.queued.size, 1);
  assert.equal(stopping.Stop(), true); assert.equal(stopping.Stop(), false);
  assert.equal(ss.queued.size, 0); ss.flush(); assert.deepEqual(ran, []);
  assert.equal(p1.IsCancelled(), true); assert.equal(p2.GetState(), 'cancelled');
  assert.equal(p1.GetError().message, 'JobQueue stopped');
  assert.throws(() => stopping.Dispatch(() => {}), /stopped/); assert.equal(stopping.Pending(), 0);
  // Stopping the foreign queue fails the job that waited on it.
  foreign.Stop(); assert.equal(mine.SyncWait(blocked), 'failed');
});

test('JobQueue limits and cross-queue wakeup', () => {
  const s1 = fakeScheduler(), s2 = fakeScheduler();
  const producer = C.createJobQueue(s1), consumer = C.createJobQueue(s2), log = [];
  const made = producer.Dispatch(() => log.push('made'));
  consumer.Dispatch(() => log.push('used'), {dependsOn: [made]});
  s2.flush(); assert.deepEqual(log, []); assert.equal(s2.queued.size, 0);
  s1.flush(); assert.equal(s2.queued.size, 1); // producer completion kicks the consumer
  s2.flush(); assert.deepEqual(log, ['made', 'used']);
  const full = C.createJobQueue(fakeScheduler());
  for (let i = 0; i < 10000; i++) full.Dispatch(() => {});
  assert.throws(() => full.Dispatch(() => {}), /pending job limit/);
  full.Stop();
});

test('JobGroup, JobFamily (FNV-1a 32) and JobParamSet', () => {
  // Published FNV-1a 32 test vectors (FNV reference suite): "" -> 0x811c9dc5, "a" -> 0xe40c292c, "foobar" -> 0xbf9cf968.
  assert.equal(C.JobFamily().GetHash(), 0x811c9dc5);
  assert.equal(C.JobFamily('a').GetHash(), 0xe40c292c);
  assert.equal(C.JobFamily('foobar').GetHash(), 0xbf9cf968);
  const family = C.JobFamily('physics');
  const group = C.JobGroup(C.JobParamSet({priority: 3}));
  const s = fakeScheduler(), q1 = C.createJobQueue({...s, group}), q2 = C.createJobQueue({...s, group});
  assert.equal(group.GetQueueCount(), 2); assert.equal(group.GetParams().priority, 3);
  let seenGroup;
  q1.Dispatch(g => { seenGroup = g; }, {family});
  q2.Dispatch(() => {}, {family});
  assert.equal(family.GetDispatchCount(), 2); assert.equal(family.GetName(), 'physics');
  const all = group.Capture(); assert.equal(all.IsPending(), true);
  s.flush(); assert.equal(all.IsDone(), true); assert.equal(seenGroup, group);
  assert.equal(q1.GetGroup(), group);
  assert.throws(() => q1.Dispatch(() => {}, {family: {}}), TypeError);
  assert.throws(() => C.createJobQueue({...s, group: {}}), TypeError);
  assert.equal(C.JobParamSet().priority, 0);
});

test('ParallelJobClosure splits batches exactly and runs the finisher last', () => {
  assert.deepEqual(C.ComputeParallelBatches(10, 3), [[0, 3], [3, 6], [6, 9], [9, 10]]);
  assert.deepEqual(C.ComputeParallelBatches(0, 4), []);
  assert.deepEqual(C.ComputeParallelBatches(5, 10), [[0, 5]]);
  assert.deepEqual(C.ComputeParallelBatches(40), [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 18], [18, 21],
    [21, 24], [24, 27], [27, 30], [30, 33], [33, 36], [36, 39], [39, 40]]);
  const s = fakeScheduler(), q = C.createJobQueue(s), hits = new Array(103).fill(0), log = [];
  const handle = C.ParallelJobClosure({queue: q, count: 103, batchSize: 10, fn: i => { hits[i]++; },
    finisher: n => log.push('finish:' + n + ':' + hits.every(x => x === 1))});
  assert.equal(q.Pending(), 12);
  s.flush();
  assert.ok(hits.every(x => x === 1)); assert.deepEqual(log, ['finish:103:true']); assert.equal(handle.IsDone(), true);
  const empty = q.DispatchParallel({count: 0, fn: () => {}, finisher: n => log.push('empty:' + n)});
  q.SyncWait(empty); assert.deepEqual(log.slice(1), ['empty:0']);
  const failing = q.DispatchParallel({count: 4, batchSize: 1, fn: i => { if (i === 2) throw Error('batch'); },
    finisher: () => log.push('never')});
  assert.equal(q.SyncWait(failing), 'failed'); assert.equal(log.includes('never'), false);
  assert.throws(() => C.ParallelJobClosure({queue: {}, count: 1, fn: () => {}}), TypeError);
  assert.throws(() => q.DispatchParallel({count: -1, fn: () => {}}), RangeError);
  assert.throws(() => q.DispatchParallel({count: 1, fn: async () => {}}), /synchronous/);
});

test('MemoryStream implements BaseStream seek/read/write', () => {
  const w = C.MemoryStream();
  assert.equal(w.IsWriting(), true); assert.equal(w.GetFileName(), 'memory');
  assert.equal(w.ReadWrite(new Uint8Array([1, 2, 3, 4]), 4), 4);
  assert.equal(w.Seek(1), true); w.ReadWrite(new Uint8Array([9]), 1);
  assert.equal(w.Seek(0, 'end'), true); w.ReadWrite(new Uint8Array([5, 6]), 1);
  assert.deepEqual(bytes(w.ToBytes()), [1, 9, 3, 4, 5]); assert.equal(w.GetLength(), 5); assert.equal(w.Tell(), 5);
  assert.equal(w.Seek(1, 'end'), false); assert.equal(w.Seek(-6, 'current'), false); assert.equal(w.Tell(), 5);
  assert.throws(() => w.Seek(0, 'middle'), TypeError); assert.throws(() => w.Seek(0.5), TypeError);
  assert.equal(w.Flush(), true);
  const r = C.MemoryStream(w.ToBytes(), 'save.bin'), out = new Uint8Array(3);
  assert.equal(r.IsReading(), true); assert.equal(r.GetFileName(), 'save.bin');
  assert.equal(r.Seek(-3, 'end'), true); r.ReadWrite(out, 3);
  assert.deepEqual(bytes(out), [3, 4, 5]); assert.equal(r.GetPointerPosition(), 5);
  assert.throws(() => r.ReadWrite(out, 1), /past end/);
  assert.throws(() => r.ReadWrite(out, 4), RangeError); assert.throws(() => r.ReadWrite([1], 1), TypeError);
  r.Close(); assert.throws(() => r.Seek(0), /closed/); assert.equal(r.Close(), false);
  assert.throws(() => C.MemoryStream(null, 'x', 'append'), TypeError);
});

test('file stream factory confines names to the root and writes atomically', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-streams-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const factory = C.createFileStreamFactory(fs, path, root, 'demo'), dir = path.join(root, 'demo');
  assert.equal(factory.GetRoot(), dir);
  for (const bad of ['../x', '..', 'a/b', 'a\\b', '/etc/passwd', 'C:\\x', '.hidden', 'con', 'NUL.txt', 'a..b', 'x.',
    'a'.repeat(65), '', 7]) {
    assert.throws(() => factory.Open(bad, 'write'), /Invalid stream file name/, String(bad));
  }
  assert.throws(() => factory.Open('ok.bin', 'append'), TypeError);
  assert.throws(() => factory.Open('missing.bin', 'read'), /not found/);
  const target = path.join(dir, 'save.bin');
  const w = factory.Open('save.bin', 'write');
  w.ReadWrite(new Uint8Array([1, 2, 3]), 3);
  assert.equal(fs.existsSync(target), false); // nothing visible before Flush
  assert.equal(w.Flush(), true);
  assert.deepEqual([...fs.readFileSync(target)], [1, 2, 3]);
  w.ReadWrite(new Uint8Array([4]), 1); assert.equal(w.Close(), true);
  assert.deepEqual([...fs.readFileSync(target)], [1, 2, 3, 4]);
  assert.deepEqual(fs.readdirSync(dir), ['save.bin']); // temp files renamed away
  const r = factory.Open('save.bin', 'read'), out = new Uint8Array(4);
  r.ReadWrite(out, 4); assert.deepEqual(bytes(out), [1, 2, 3, 4]); assert.equal(r.GetFileName(), 'save.bin');
  fs.mkdirSync(path.join(dir, 'dir.bin'));
  assert.throws(() => factory.Open('dir.bin', 'read'), /Invalid stream file/);
  assert.throws(() => factory.Open('dir.bin', 'write'), /not a regular file/);
  let linked = false;
  try { fs.symlinkSync(target, path.join(dir, 'link.bin')); linked = true; } catch (_) { /* no symlink privilege */ }
  if (linked) {
    assert.throws(() => factory.Open('link.bin', 'read'), /Invalid stream file/);
    assert.throws(() => factory.Open('link.bin', 'write'), /not a regular file/);
  }
  const big = factory.Open('big.bin', 'write');
  assert.throws(() => big.ReadWrite(new Uint8Array(16 * 1024 * 1024 + 1), 16 * 1024 * 1024 + 1), /16 MiB/);
  assert.throws(() => C.createFileStreamFactory(fs, path, '', 'demo'), TypeError);
  for (const id of [undefined, '', 'Demo', '../x', 'a/b', 'con', 'NUL', 'x'.repeat(65)]) {
    assert.throws(() => C.createFileStreamFactory(fs, path, root, id), /valid plugin id/, String(id));
  }
});

// ---- Regression tests for review findings ----

test('JobFamily hash sign-extends non-ASCII bytes like MSVC char and refuses NUL', () => {
  // FNV1a32(const char*): `hash ^= *aText` with signed char. 'ă' = C4 83 -> 0x5105c130 (unsigned bytes would give 0x74901130).
  assert.equal(C.JobFamily('ă').GetHash(), 0x5105c130);
  // Cross-check against the repo's independent hashing.js FNV1a32 with {signedChar: true}.
  const hashing = vm.runInThisContext('(function(){' + fs.readFileSync(path.join(project, 'src', 'hashing.js'), 'utf8') +
    '\nreturn RED4extMPHashing;})')();
  for (const name of ['Ștefan', 'mașină', '€😀', 'physics']) {
    assert.equal(C.JobFamily(name).GetHash(), hashing.FNV1a32(Buffer.from(name, 'utf8'), undefined, {signedChar: true}), name);
  }
  assert.throws(() => C.JobFamily('job\u0000x'), /U\+0000/);
});

test('job state evaluation is linear on shared subgraphs (diamond DAG of depth 40)', () => {
  const s = fakeScheduler(), q = C.createJobQueue(s);
  const base = q.Dispatch(() => {});
  let top = C.JobHandle(); top.Join(base);
  for (let layer = 0; layer < 40; layer++) {
    const left = C.JobHandle(), right = C.JobHandle(), next = C.JobHandle();
    left.Join(top); right.Join(top); left.Join(top); // duplicate joins are deduplicated
    next.Join(left); next.Join(right); next.Join(right);
    top = next;
  }
  const started = Date.now();
  for (let i = 0; i < 100; i++) assert.equal(top.IsPending(), true);
  s.flush();
  assert.equal(top.IsDone(), true); assert.equal(top.GetError(), undefined);
  assert.ok(Date.now() - started < 1000, 'diamond evaluation must not be exponential');
  // Joining the same handle again is a no-op, so it never consumes the join limit.
  const joint = C.JobHandle(), one = C.JobHandle();
  for (let i = 0; i < 10005; i++) joint.Join(one);
  assert.equal(joint.IsDone(), true);
});

test('a 20000-long join chain schedules its dependent without stack overflow', () => {
  const so = fakeScheduler(), sq = fakeScheduler(), errors = [];
  const other = C.createJobQueue({...so, report: e => errors.push(e)});
  const q = C.createJobQueue({...sq, report: e => errors.push(e)}), log = [];
  const root = other.Dispatch(() => log.push('root'));
  let chain = C.JobHandle(); chain.Join(root);
  for (let i = 0; i < 20000; i++) { const next = C.JobHandle(); next.Join(chain); chain = next; }
  const dependent = q.Dispatch(() => log.push('dependent'), {dependsOn: [chain]});
  assert.equal(chain.IsPending(), true); assert.equal(sq.queued.size, 0);
  so.flush(); assert.equal(other.Pending(), 0); assert.equal(sq.queued.size, 1);
  sq.flush();
  assert.equal(q.Pending(), 0); assert.equal(dependent.IsDone(), true);
  assert.deepEqual(log, ['root', 'dependent']); assert.deepEqual(errors, []);
  // Failure deep in the chain propagates with its error, iteratively.
  const failing = C.createJobQueue(fakeScheduler());
  const bad = failing.Dispatch(() => { throw Error('deep'); });
  let deep = C.JobHandle(); deep.Join(bad);
  for (let i = 0; i < 20000; i++) { const next = C.JobHandle(); next.Join(deep); deep = next; }
  failing.SyncWait(bad);
  assert.equal(deep.IsFailed(), true); assert.equal(deep.GetError().message, 'deep');
});

test('job graph depth is bounded at Join/Dispatch time with a RangeError', () => {
  assert.equal(C.limits.jobGraphDepth, 100000);
  let chain = C.JobHandle();
  for (let i = 0; i < 100000; i++) { const next = C.JobHandle(); next.Join(chain); chain = next; }
  const over = C.JobHandle();
  assert.throws(() => over.Join(chain), /deeper than 100000/);
  const q = C.createJobQueue(fakeScheduler());
  assert.throws(() => q.Dispatch(() => {}, {dependsOn: [chain]}), RangeError);
  assert.equal(q.Pending(), 0); q.Stop();
});

test('errors from another queue are reported to that queue, not to the notifier', () => {
  const sa = fakeScheduler(), errorsA = [], errorsB = [];
  const a = C.createJobQueue({...sa, report: e => errorsA.push(e.message)});
  const b = C.createJobQueue({schedule: () => { throw Error('b schedule broke'); }, cancel() {},
    report: e => errorsB.push(e.message)});
  const made = a.Dispatch(() => {});
  b.Dispatch(() => {}, {dependsOn: [made]}); // blocked: no schedule call yet
  sa.flush();
  assert.equal(made.IsDone(), true);
  assert.deepEqual(errorsA, []); assert.deepEqual(errorsB, ['b schedule broke']);
  a.Stop(); b.Stop();
});

test('SortedUniqueArray grows capacity before the uniqueness check, like Emplace_INTERNAL', () => {
  const u = C.SortedUniqueArray();
  assert.equal(u.Insert(1), true); assert.equal(u.GetCapacity(), 1);
  assert.equal(u.Insert(1), false); assert.equal(u.GetCapacity(), 2); assert.equal(u.Size(), 1);
  assert.equal(u.InsertOrAssign(1), false); assert.equal(u.GetCapacity(), 2); // size + 1 = 2 fits
});

test('WriteU64 errors name the write, not a map key', () => {
  const view = C.BufferView(new Uint8Array(8));
  assert.throws(() => view.WriteU64(0, '-1'), /Invalid u64 value for WriteU64/);
  assert.throws(() => C.HashMap({key: 'u64'}).Get('x'), /Invalid u64 key/);
});

test('file stream factories are per plugin and enforce file, byte and writer quotas', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red4ext-quota-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const alpha = C.createFileStreamFactory(fs, path, root, 'alpha', {maxFiles: 2, maxTotalBytes: 10, maxOpenWriters: 1});
  const beta = C.createFileStreamFactory(fs, path, root, 'beta');
  assert.notEqual(alpha.GetRoot(), beta.GetRoot());
  assert.deepEqual({...alpha.GetLimits()}, {maxFiles: 2, maxTotalBytes: 10, maxOpenWriters: 1});
  const w = alpha.Open('a.bin', 'write');
  assert.throws(() => alpha.Open('b.bin', 'write'), /Too many open stream writers/);
  assert.equal(alpha.GetOpenWriterCount(), 1);
  w.ReadWrite(new Uint8Array(6), 6); w.Close();
  assert.equal(alpha.GetOpenWriterCount(), 0);
  assert.throws(() => beta.Open('a.bin', 'read'), /not found/); // no cross-plugin access
  const over = alpha.Open('b.bin', 'write');
  over.ReadWrite(new Uint8Array(5), 5);
  assert.throws(() => over.Flush(), /bytes for alpha/);
  assert.throws(() => over.Close(), /quota exceeded/); assert.equal(over.IsClosed(), true); // slot released anyway
  const rewrite = alpha.Open('a.bin', 'write'); // replacing a file does not count it twice
  rewrite.ReadWrite(new Uint8Array(9), 9); assert.equal(rewrite.Close(), true);
  const b = alpha.Open('b.bin', 'write'); b.ReadWrite(new Uint8Array(1), 1); b.Close();
  const c = alpha.Open('c.bin', 'write');
  assert.throws(() => c.Close(), /more than 2 files/);
  assert.deepEqual(fs.readdirSync(alpha.GetRoot()).sort(), ['a.bin', 'b.bin']);
  assert.throws(() => C.createFileStreamFactory(fs, path, root, 'x', {maxFiles: 0}), RangeError);
  assert.throws(() => C.createFileStreamFactory(fs, path, root, 'x', null), TypeError);
});
