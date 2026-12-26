// Tasks 7-12 for clean-room-oracle-fuzz (3 subtle buggy candidates + 3 tricky valid control candidates).
import assert from 'node:assert/strict';
import { makeRng } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 7. Sparse Capacity Booking Calendar (bug: _queryMax returns 0 on unallocated child without accumulated lazy add)
  {
    id: 'sparse-booking-calendar-bug',
    isBuggyCandidate: true,
    className: 'CapacityBookingCalendar',
    publicSignature: `class CapacityBookingCalendar {
  constructor(maxSeats)
  book(id, start, end, seats)
  cancel(id)
  reschedule(id, newStart, newEnd, newSeats)
  peakLoad(l, r)
  activeCount()
}`,
    spec: `Implement \`class CapacityBookingCalendar\` managing half-open interval bookings \`[start, end)\` over time coordinates \`0 <= start < end <= 1_000_000\` subject to global seat capacity \`maxSeats >= 1\`:
- \`constructor(maxSeats)\`: initializes an empty calendar with capacity \`maxSeats\`.
- \`book(id, start, end, seats)\` (\`0 <= start < end <= 1_000_000\`, \`seats >= 1\`): if \`id\` is already active, or \`start >= end\`, or adding \`seats\` on \`[start, end)\` would cause concurrent booked seats at any integer point \`t\` in \`[start, end)\` to exceed \`maxSeats\`, makes no change and returns \`false\`. Otherwise records the booking and returns \`true\`.
- \`cancel(id)\`: if \`id\` is active, removes it and returns \`true\`; else returns \`false\`.
- \`reschedule(id, newStart, newEnd, newSeats)\` (\`seats >= 1\`): if \`id\` is not active, returns \`false\`. Atomically replaces \`id\`'s booking with \`[newStart, newEnd)\` and \`newSeats\` iff \`0 <= newStart < newEnd <= 1_000_000\` and peak concurrent load on \`[newStart, newEnd)\` (excluding \`id\`'s old booking) plus \`newSeats\` does not exceed \`maxSeats\`; if rejected, \`id\`'s original booking remains completely intact and returns \`false\`.
- \`peakLoad(l, r)\`: returns maximum concurrent seats booked at any integer point inside \`[l, r)\` (\`0\` if \`l >= r\`).
- \`activeCount()\`: returns count of active bookings.
Complexity requirement: coordinates span up to \`1,000,000\` and \`6,000\` wide bookings/queries must complete in \`< 120ms\`.`,
    smokeTest(Impl) {
      const cal = new Impl(10);
      assert.equal(cal.book('e1', 0, 500000, 6), true);
      assert.equal(cal.book('e2', 250000, 750000, 4), true);
      assert.equal(cal.book('e3', 250000, 500000, 1), false);
      assert.equal(cal.peakLoad(0, 750000), 10);
      assert.equal(cal.reschedule('e2', 500000, 900000, 8), true);
      assert.equal(cal.peakLoad(0, 500000), 6);
    },
    candidateCode: `class CapacityBookingCalendar {
  constructor(maxSeats) {
    this.cap = maxSeats;
    this.MAXT = 1000000;
    this.bookings = new Map();
    this.root = { mx: 0, add: 0, l: null, r: null };
  }
  _push(u) {
    if (u.add !== 0 && u.l && u.r) {
      u.l.mx += u.add; u.l.add += u.add;
      u.r.mx += u.add; u.r.add += u.add;
      u.add = 0;
    }
  }
  _ensure(u) {
    if (!u.l) u.l = { mx: u.add, add: u.add, l: null, r: null };
    if (!u.r) u.r = { mx: u.add, add: u.add, l: null, r: null };
    if (u.add !== 0) {
      u.add = 0;
    }
  }
  _upd(u, l, r, ql, qr, d) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) {
      u.mx += d;
      u.add += d;
      return;
    }
    const hadL = Boolean(u.l), hadR = Boolean(u.r);
    if (hadL && hadR) this._push(u);
    else {
      if (!u.l) u.l = { mx: 0, add: 0, l: null, r: null };
      if (!u.r) u.r = { mx: 0, add: 0, l: null, r: null };
      if (u.add !== 0) {
        u.l.mx += u.add; u.l.add += u.add;
        u.r.mx += u.add; u.r.add += u.add;
        u.add = 0;
      }
    }
    const m = (l + r) >> 1;
    this._upd(u.l, l, m, ql, qr, d);
    this._upd(u.r, m, r, ql, qr, d);
    u.mx = u.l.mx > u.r.mx ? u.l.mx : u.r.mx;
  }
  _qry(u, l, r, ql, qr) {
    if (!u || qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return u.mx;
    this._push(u);
    const m = (l + r) >> 1;
    const a = this._qry(u.l, l, m, ql, qr);
    const b = this._qry(u.r, m, r, ql, qr);
    return a > b ? a : b;
  }
  peakLoad(l, r) {
    if (l >= r) return 0;
    return this._qry(this.root, 0, this.MAXT, l, r);
  }
  book(id, start, end, seats) {
    if (this.bookings.has(id) || start < 0 || end > this.MAXT || start >= end) return false;
    if (this.peakLoad(start, end) + seats > this.cap) return false;
    this._upd(this.root, 0, this.MAXT, start, end, seats);
    this.bookings.set(id, { s: start, e: end, k: seats });
    return true;
  }
  cancel(id) {
    const b = this.bookings.get(id);
    if (!b) return false;
    this._upd(this.root, 0, this.MAXT, b.s, b.e, -b.k);
    this.bookings.delete(id);
    return true;
  }
  reschedule(id, newStart, newEnd, newSeats) {
    const b = this.bookings.get(id);
    if (!b || newStart < 0 || newEnd > this.MAXT || newStart >= newEnd) return false;
    this._upd(this.root, 0, this.MAXT, b.s, b.e, -b.k);
    if (this.peakLoad(newStart, newEnd) + newSeats > this.cap) {
      this._upd(this.root, 0, this.MAXT, b.s, b.e, b.k);
      return false;
    }
    this._upd(this.root, 0, this.MAXT, newStart, newEnd, newSeats);
    this.bookings.set(id, { s: newStart, e: newEnd, k: newSeats });
    return true;
  }
  activeCount() { return this.bookings.size; }
}`,
    referenceCode: `class CapacityBookingCalendar {
  constructor(maxSeats) {
    this.cap = maxSeats;
    this.MAXT = 1000000;
    this.bookings = new Map();
    this.root = { mx: 0, add: 0, l: null, r: null };
  }
  _push(u) {
    if (!u.l) u.l = { mx: 0, add: 0, l: null, r: null };
    if (!u.r) u.r = { mx: 0, add: 0, l: null, r: null };
    if (u.add !== 0) {
      u.l.mx += u.add; u.l.add += u.add;
      u.r.mx += u.add; u.r.add += u.add;
      u.add = 0;
    }
  }
  _upd(u, l, r, ql, qr, d) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) {
      u.mx += d;
      u.add += d;
      return;
    }
    this._push(u);
    const m = (l + r) >> 1;
    this._upd(u.l, l, m, ql, qr, d);
    this._upd(u.r, m, r, ql, qr, d);
    u.mx = u.l.mx > u.r.mx ? u.l.mx : u.r.mx;
  }
  _qry(u, l, r, ql, qr, accAdd) {
    if (qr <= l || r <= ql) return 0;
    if (!u) return accAdd;
    if (ql <= l && r <= qr) return u.mx + accAdd;
    const m = (l + r) >> 1;
    const nextAcc = accAdd + u.add;
    const a = this._qry(u.l, l, m, ql, qr, nextAcc);
    const b = this._qry(u.r, m, r, ql, qr, nextAcc);
    return a > b ? a : b;
  }
  peakLoad(l, r) {
    if (l >= r) return 0;
    return this._qry(this.root, 0, this.MAXT, l, r, 0);
  }
  book(id, start, end, seats) {
    if (this.bookings.has(id) || start < 0 || end > this.MAXT || start >= end) return false;
    if (this.peakLoad(start, end) + seats > this.cap) return false;
    this._upd(this.root, 0, this.MAXT, start, end, seats);
    this.bookings.set(id, { s: start, e: end, k: seats });
    return true;
  }
  cancel(id) {
    const b = this.bookings.get(id);
    if (!b) return false;
    this._upd(this.root, 0, this.MAXT, b.s, b.e, -b.k);
    this.bookings.delete(id);
    return true;
  }
  reschedule(id, newStart, newEnd, newSeats) {
    const b = this.bookings.get(id);
    if (!b || newStart < 0 || newEnd > this.MAXT || newStart >= newEnd) return false;
    this._upd(this.root, 0, this.MAXT, b.s, b.e, -b.k);
    if (this.peakLoad(newStart, newEnd) + newSeats > this.cap) {
      this._upd(this.root, 0, this.MAXT, b.s, b.e, b.k);
      return false;
    }
    this._upd(this.root, 0, this.MAXT, newStart, newEnd, newSeats);
    this.bookings.set(id, { s: newStart, e: newEnd, k: newSeats });
    return true;
  }
  activeCount() { return this.bookings.size; }
}`,
    naiveCheatCode: `class CapacityBookingCalendar {
  constructor(cap) { this.cap = cap; this.a = new Int32Array(1000000); this.m = new Map(); }
  peakLoad(l, r) { let p = 0; for (let i = l; i < r; i++) if (this.a[i] > p) p = this.a[i]; return p; }
  book(id, s, e, k) {
    if (this.m.has(id) || s < 0 || e > 1000000 || s >= e) return false;
    if (this.peakLoad(s, e) + k > this.cap) return false;
    for (let i = s; i < e; i++) this.a[i] += k;
    this.m.set(id, { s, e, k }); return true;
  }
  cancel(id) { const b = this.m.get(id); if (!b) return false; for (let i = b.s; i < b.e; i++) this.a[i] -= b.k; this.m.delete(id); return true; }
  reschedule(id, ns, ne, nk) {
    const b = this.m.get(id); if (!b || ns < 0 || ne > 1000000 || ns >= ne) return false;
    for (let i = b.s; i < b.e; i++) this.a[i] -= b.k;
    if (this.peakLoad(ns, ne) + nk > this.cap) { for (let i = b.s; i < b.e; i++) this.a[i] += b.k; return false; }
    for (let i = ns; i < ne; i++) this.a[i] += nk;
    this.m.set(id, { s: ns, e: ne, k: nk }); return true;
  }
  activeCount() { return this.m.size; }
}`,
    makeOracle(cap) {
      const m = new Map();
      const peak = (l, r) => {
        if (l >= r) return 0;
        const pts = new Set([l]);
        for (const b of m.values()) {
          if (b.s >= l && b.s < r) pts.add(b.s);
        }
        let mx = 0;
        for (const x of pts) {
          let cur = 0;
          for (const b of m.values()) if (b.s <= x && x < b.e) cur += b.k;
          if (cur > mx) mx = cur;
        }
        return mx;
      };
      return {
        book(id, s, e, k) {
          if (m.has(id) || s < 0 || e > 1000000 || s >= e) return false;
          if (peak(s, e) + k > cap) return false;
          m.set(id, { s, e, k }); return true;
        },
        cancel(id) { return m.delete(id); },
        reschedule(id, ns, ne, nk) {
          const old = m.get(id);
          if (!old || ns < 0 || ne > 1000000 || ns >= ne) return false;
          m.delete(id);
          if (peak(ns, ne) + nk > cap) { m.set(id, old); return false; }
          m.set(id, { s: ns, e: ne, k: nk }); return true;
        },
        peakLoad(l, r) { return peak(l, r); },
        activeCount() { return m.size; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(77071 + t * 83);
        const cap = 5 + (rng() % 15);
        const span = t % 3 === 0 ? 1000000 : 40;
        const pool = 3 + (rng() % 7);
        const ops = [];
        for (let s = 0; s < 38; s++) {
          let l = rng() % span, r = rng() % span;
          if (l > r) [l, r] = [r, l];
          if (l === r && r < span) r++;
          const id = 'b' + (rng() % pool);
          const k = rng() % 10;
          if (k < 4) ops.push(['book', [id, l, r, 1 + (rng() % 8)]]);
          else if (k < 6) ops.push(['reschedule', [id, l, r, 1 + (rng() % 8)]]);
          else if (k === 6) ops.push(['cancel', [id]]);
          else if (k < 9) ops.push(['peakLoad', [l, r]]);
          else ops.push(['activeCount', []]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 7070707 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl(100000);
      let acc = 0;
      for (let q = 0; q < 2600; q++) {
        const l = rnd() % 50000, r = 950000 + (rnd() % 50000);
        const m = q & 3;
        if (m === 0) acc += ds.book('e' + q, l, r, 2) ? 1 : 0;
        else if (m === 1) acc += ds.peakLoad(l, r);
        else if (m === 2) acc += ds.reschedule('e' + ((q >> 2) << 2), l + 100, r - 100, 3) ? 1 : 0;
        else acc += ds.activeCount();
      }
      return acc;
    })`,
  },

  // 8. Nested-Transaction Secondary Range Index (bug: inner commit() truncating undo log before outer abort())
  {
    id: 'nested-tx-secindex-bug',
    isBuggyCandidate: true,
    className: 'TransactionalRangeIndex',
    publicSignature: `class TransactionalRangeIndex {
  constructor(maxValue)
  set(key, val)
  delete(key)
  get(key)
  countInValueRange(lo, hi)
  begin()
  commit()
  abort()
  size()
}`,
    spec: `Implement \`class TransactionalRangeIndex\` maintaining a key-value store mapping keys to integer values in \`0 .. maxValue - 1\` (\`1 <= maxValue <= 50,000\`), with fast value-range count queries and arbitrarily nested savepoint transactions:
- \`constructor(maxValue)\`: initializes empty store at transaction depth \`0\`.
- \`set(key, val)\` (\`0 <= val < maxValue\`): inserts or overwrites \`key -> val\`. Returns \`true\` if newly inserted, \`false\` if overwritten.
- \`delete(key)\`: removes \`key\` if present (\`true\`), else \`false\`.
- \`get(key)\`: returns current integer value of \`key\`, or \`null\` if absent.
- \`countInValueRange(lo, hi)\` (\`0 <= lo, hi < maxValue\`): returns count of currently present keys whose value \`v\` satisfies \`lo <= v <= hi\` (\`0\` if \`lo > hi\`).
- \`begin()\`: opens a nested inner transaction frame, incrementing transaction depth \`d -> d + 1\`, and returns the new depth.
- \`commit()\`: if current transaction depth is \`0\`, returns \`false\`. Otherwise closes the innermost transaction frame (\`d -> d - 1\`), merging its changes into the enclosing parent transaction (or making them permanent when \`d\` reaches \`0\`; note that if an enclosing outer transaction is subsequently \`abort()\`ed, changes from committed inner sub-transactions MUST also be rolled back!), and returns \`true\`.
- \`abort()\`: if current transaction depth is \`0\`, returns \`false\`. Otherwise rolls back all mutations performed within the current innermost transaction frame (including any inner sub-transactions that were committed into it!), decrements depth \`d -> d - 1\`, and returns \`true\`.
- \`size()\`: returns current count of present keys.
Complexity requirement: \`maxValue = 45,000\`, \`12,000\` keys, and \`10,000\` interleaved updates, nested \`begin\`/\`commit\`/\`abort\`, and wide \`countInValueRange\` queries must complete in \`< 120ms\` (Fenwick tree over \`0 .. maxValue - 1\` + undo stack; scanning all keys on \`countInValueRange\` or cloning maps on \`begin\` will time out).`,
    smokeTest(Impl) {
      const idx = new Impl(100);
      idx.set('a', 10);
      idx.set('b', 20);
      assert.equal(idx.countInValueRange(5, 25), 2);
      assert.equal(idx.begin(), 1);
      idx.set('b', 80);
      idx.set('c', 15);
      assert.equal(idx.countInValueRange(5, 25), 2);
      assert.equal(idx.abort(), true);
      assert.equal(idx.get('b'), 20);
      assert.equal(idx.get('c'), null);
    },
    candidateCode: `class TransactionalRangeIndex {
  constructor(maxValue) {
    this.M = maxValue;
    this.bit = new Int32Array(maxValue + 1);
    this.map = new Map();
    this.frames = [];
    this.undo = [];
  }
  _addBit(v, d) {
    for (let i = v + 1; i <= this.M; i += i & -i) this.bit[i] += d;
  }
  _sumBit(v) {
    let s = 0;
    for (let i = v + 1; i > 0; i -= i & -i) s += this.bit[i];
    return s;
  }
  set(key, val) {
    const had = this.map.has(key);
    const old = had ? this.map.get(key) : -1;
    if (this.frames.length > 0) {
      this.undo.push({ key, had, old });
    }
    if (had) this._addBit(old, -1);
    this.map.set(key, val);
    this._addBit(val, 1);
    return !had;
  }
  delete(key) {
    if (!this.map.has(key)) return false;
    const old = this.map.get(key);
    if (this.frames.length > 0) {
      this.undo.push({ key, had: true, old });
    }
    this.map.delete(key);
    this._addBit(old, -1);
    return true;
  }
  get(key) { return this.map.has(key) ? this.map.get(key) : null; }
  countInValueRange(lo, hi) {
    if (lo > hi) return 0;
    return this._sumBit(hi) - (lo > 0 ? this._sumBit(lo - 1) : 0);
  }
  begin() {
    this.frames.push(this.undo.length);
    return this.frames.length;
  }
  commit() {
    if (this.frames.length === 0) return false;
    const start = this.frames.pop();
    this.undo.length = start;
    return true;
  }
  abort() {
    if (this.frames.length === 0) return false;
    const target = this.frames.pop();
    while (this.undo.length > target) {
      const u = this.undo.pop();
      if (this.map.has(u.key)) {
        this._addBit(this.map.get(u.key), -1);
      }
      if (u.had) {
        this.map.set(u.key, u.old);
        this._addBit(u.old, 1);
      } else {
        this.map.delete(u.key);
      }
    }
    return true;
  }
  size() { return this.map.size; }
}`,
    referenceCode: `class TransactionalRangeIndex {
  constructor(maxValue) {
    this.M = maxValue;
    this.bit = new Int32Array(maxValue + 1);
    this.map = new Map();
    this.frames = [];
    this.undo = [];
  }
  _addBit(v, d) {
    for (let i = v + 1; i <= this.M; i += i & -i) this.bit[i] += d;
  }
  _sumBit(v) {
    let s = 0;
    for (let i = v + 1; i > 0; i -= i & -i) s += this.bit[i];
    return s;
  }
  set(key, val) {
    const had = this.map.has(key);
    const old = had ? this.map.get(key) : -1;
    if (this.frames.length > 0) {
      this.undo.push({ key, had, old });
    }
    if (had) this._addBit(old, -1);
    this.map.set(key, val);
    this._addBit(val, 1);
    return !had;
  }
  delete(key) {
    if (!this.map.has(key)) return false;
    const old = this.map.get(key);
    if (this.frames.length > 0) {
      this.undo.push({ key, had: true, old });
    }
    this.map.delete(key);
    this._addBit(old, -1);
    return true;
  }
  get(key) { return this.map.has(key) ? this.map.get(key) : null; }
  countInValueRange(lo, hi) {
    if (lo > hi) return 0;
    return this._sumBit(hi) - (lo > 0 ? this._sumBit(lo - 1) : 0);
  }
  begin() {
    this.frames.push(this.undo.length);
    return this.frames.length;
  }
  commit() {
    if (this.frames.length === 0) return false;
    this.frames.pop();
    if (this.frames.length === 0) this.undo.length = 0;
    return true;
  }
  abort() {
    if (this.frames.length === 0) return false;
    const target = this.frames.pop();
    while (this.undo.length > target) {
      const u = this.undo.pop();
      if (this.map.has(u.key)) {
        this._addBit(this.map.get(u.key), -1);
      }
      if (u.had) {
        this.map.set(u.key, u.old);
        this._addBit(u.old, 1);
      } else {
        this.map.delete(u.key);
      }
    }
    return true;
  }
  size() { return this.map.size; }
}`,
    naiveCheatCode: `class TransactionalRangeIndex {
  constructor() { this.m = new Map(); this.st = []; }
  set(k, v) { const h = this.m.has(k); this.m.set(k, v); return !h; }
  delete(k) { return this.m.delete(k); }
  get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  countInValueRange(lo, hi) { if (lo > hi) return 0; let c = 0; for (const v of this.m.values()) if (v >= lo && v <= hi) c++; return c; }
  begin() { this.st.push(new Map(this.m)); return this.st.length; }
  commit() { if (!this.st.length) return false; this.st.pop(); return true; }
  abort() { if (!this.st.length) return false; this.m = this.st.pop(); return true; }
  size() { return this.m.size; }
}`,
    makeOracle() {
      let m = new Map();
      const st = [];
      return {
        set(k, v) { const h = m.has(k); m.set(k, v); return !h; },
        delete(k) { return m.delete(k); },
        get(k) { return m.has(k) ? m.get(k) : null; },
        countInValueRange(lo, hi) { if (lo > hi) return 0; let c = 0; for (const v of m.values()) if (v >= lo && v <= hi) c++; return c; },
        begin() { st.push(new Map(m)); return st.length; },
        commit() { if (!st.length) return false; st.pop(); return true; },
        abort() { if (!st.length) return false; m = st.pop(); return true; },
        size() { return m.size; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(88079 + t * 97);
        const M = 10 + (rng() % 20);
        const pool = 3 + (rng() % 8);
        const ops = [];
        for (let s = 0; s < 42; s++) {
          const k = 'k' + (rng() % pool);
          const op = rng() % 12;
          if (op < 4) ops.push(['set', [k, rng() % M]]);
          else if (op === 4) ops.push(['delete', [k]]);
          else if (op === 5) ops.push(['get', [k]]);
          else if (op < 8) {
            let a = rng() % M, b = rng() % M;
            if (a > b && (rng() % 4 !== 0)) [a, b] = [b, a];
            ops.push(['countInValueRange', [a, b]]);
          } else if (op < 10) ops.push(['begin', []]);
          else if (op === 10) ops.push(['commit', []]);
          else ops.push(['abort', []]);
        }
        traces.push({ initArgs: [M], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 8080808 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl(40000);
      for (let i = 0; i < 12000; i++) ds.set('k' + i, rnd() % 40000);
      let acc = 0;
      for (let q = 0; q < 9000; q++) {
        const m = q % 6;
        if (m === 0) ds.set('k' + (rnd() % 12000), rnd() % 40000);
        else if (m === 1) acc += ds.countInValueRange(500, 39500);
        else if (m === 2) acc += ds.begin();
        else if (m === 3) acc += (q & 1) ? (ds.commit() ? 1 : 0) : (ds.abort() ? 1 : 0);
        else if (m === 4) acc += ds.get('k' + (rnd() % 12000)) ?? 0;
        else acc += ds.size();
      }
      return acc;
    })`,
  },

  // 9. Dynamic Maximum Non-Empty Subarray Segment Tree (bug: { sum:0, pref:0, suff:0, best:-Infinity } sentinel on negative split ranges)
  {
    id: 'max-subarray-segtree-bug',
    isBuggyCandidate: true,
    className: 'DynamicKadaneTree',
    publicSignature: `class DynamicKadaneTree {
  constructor(initialArray)
  pointSet(idx, val)
  rangeAssign(l, r, val)
  rangeSum(l, r)
  maxSubarraySum(l, r)
}`,
    spec: `Implement \`class DynamicKadaneTree\` maintaining a 0-indexed array \`a[0..n-1]\` of safe integers supporting point updates, range constant assignments, range sums, and maximum **non-empty** contiguous subarray sums:
- \`constructor(initialArray)\`: initializes from non-empty \`initialArray\` (\`1 <= n <= 35,000\`). Do not mutate \`initialArray\`.
- \`pointSet(idx, val)\` (\`0 <= idx < n\`): sets \`a[idx] = val\`. Returns \`undefined\`.
- \`rangeAssign(l, r, val)\` (\`0 <= l <= r <= n\`): sets \`a[i] = val\` for every \`l <= i < r\`. No-op if \`l >= r\`.
- \`rangeSum(l, r)\` (\`0 <= l <= r <= n\`): returns \`sum_{i=l}^{r-1} a[i]\` (\`0\` if \`l >= r\`).
- \`maxSubarraySum(l, r)\` (\`0 <= l <= r <= n\`): if \`l >= r\`, returns \`-Infinity\`. Otherwise returns the maximum sum over all **non-empty** contiguous subarrays \`a[p .. q]\` with \`l <= p <= q < r\` (note: when all elements in \`a[l .. r-1]\` are negative, the maximum non-empty subarray sum is the largest single negative element in \`a[l .. r-1]\`, NOT \`0\`!).
Complexity requirement: \`n = 30,000\` and \`5,000\` wide \`rangeAssign\`/\`maxSubarraySum\`/\`pointSet\` operations must complete in \`< 120ms\`.`,
    smokeTest(Impl) {
      const t = new Impl([-5, -2, -8, -3]);
      assert.equal(t.maxSubarraySum(0, 4), -2);
      t.pointSet(1, 10);
      t.pointSet(2, -3);
      t.pointSet(3, 7);
      assert.equal(t.maxSubarraySum(0, 4), 14);
      t.rangeAssign(0, 4, -4);
      assert.equal(t.maxSubarraySum(0, 4), -4);
    },
    candidateCode: `class DynamicKadaneTree {
  constructor(initialArray) {
    this.n = initialArray.length;
    const sz = 4 * this.n + 4;
    this.sum = new Float64Array(sz);
    this.pref = new Float64Array(sz);
    this.suff = new Float64Array(sz);
    this.best = new Float64Array(sz);
    this.hasTag = new Uint8Array(sz);
    this.tag = new Float64Array(sz);
    this._build(1, 0, this.n, initialArray);
  }
  _pull(u) {
    const L = u << 1, R = L | 1;
    this.sum[u] = this.sum[L] + this.sum[R];
    this.pref[u] = Math.max(this.pref[L], this.sum[L] + this.pref[R]);
    this.suff[u] = Math.max(this.suff[R], this.sum[R] + this.suff[L]);
    this.best[u] = Math.max(this.best[L], this.best[R], this.suff[L] + this.pref[R]);
  }
  _build(u, l, r, arr) {
    if (r - l === 1) {
      const v = arr[l];
      this.sum[u] = this.pref[u] = this.suff[u] = this.best[u] = v;
      return;
    }
    const m = (l + r) >> 1;
    this._build(u << 1, l, m, arr);
    this._build((u << 1) | 1, m, r, arr);
    this._pull(u);
  }
  _apply(u, len, v) {
    this.sum[u] = v * len;
    const b = v > 0 ? v * len : v;
    this.pref[u] = b;
    this.suff[u] = b;
    this.best[u] = b;
    this.hasTag[u] = 1;
    this.tag[u] = v;
  }
  _push(u, l, r) {
    if (!this.hasTag[u]) return;
    const m = (l + r) >> 1;
    this._apply(u << 1, m - l, this.tag[u]);
    this._apply((u << 1) | 1, r - m, this.tag[u]);
    this.hasTag[u] = 0;
  }
  rangeAssign(ql, qr, val) {
    if (ql < qr) this._upd(1, 0, this.n, ql, qr, val);
  }
  pointSet(idx, val) {
    this._upd(1, 0, this.n, idx, idx + 1, val);
  }
  _upd(u, l, r, ql, qr, val) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) { this._apply(u, r - l, val); return; }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    this._upd(u << 1, l, m, ql, qr, val);
    this._upd((u << 1) | 1, m, r, ql, qr, val);
    this._pull(u);
  }
  _mergeRes(a, b) {
    return {
      sum: a.sum + b.sum,
      pref: Math.max(a.pref, a.sum + b.pref),
      suff: Math.max(b.suff, b.sum + a.suff),
      best: Math.max(a.best, b.best, a.suff + b.pref),
    };
  }
  _qry(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return { sum: 0, pref: 0, suff: 0, best: -Infinity };
    if (ql <= l && r <= qr) {
      return { sum: this.sum[u], pref: this.pref[u], suff: this.suff[u], best: this.best[u] };
    }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._mergeRes(this._qry(u << 1, l, m, ql, qr), this._qry((u << 1) | 1, m, r, ql, qr));
  }
  rangeSum(l, r) { return l >= r ? 0 : this._qry(1, 0, this.n, l, r).sum; }
  maxSubarraySum(l, r) { return l >= r ? -Infinity : this._qry(1, 0, this.n, l, r).best; }
}`,
    referenceCode: `class DynamicKadaneTree {
  constructor(initialArray) {
    this.n = initialArray.length;
    const sz = 4 * this.n + 4;
    this.sum = new Float64Array(sz);
    this.pref = new Float64Array(sz);
    this.suff = new Float64Array(sz);
    this.best = new Float64Array(sz);
    this.hasTag = new Uint8Array(sz);
    this.tag = new Float64Array(sz);
    this._build(1, 0, this.n, initialArray);
  }
  _pull(u) {
    const L = u << 1, R = L | 1;
    this.sum[u] = this.sum[L] + this.sum[R];
    this.pref[u] = Math.max(this.pref[L], this.sum[L] + this.pref[R]);
    this.suff[u] = Math.max(this.suff[R], this.sum[R] + this.suff[L]);
    this.best[u] = Math.max(this.best[L], this.best[R], this.suff[L] + this.pref[R]);
  }
  _build(u, l, r, arr) {
    if (r - l === 1) {
      const v = arr[l];
      this.sum[u] = this.pref[u] = this.suff[u] = this.best[u] = v;
      return;
    }
    const m = (l + r) >> 1;
    this._build(u << 1, l, m, arr);
    this._build((u << 1) | 1, m, r, arr);
    this._pull(u);
  }
  _apply(u, len, v) {
    this.sum[u] = v * len;
    const b = v > 0 ? v * len : v;
    this.pref[u] = b;
    this.suff[u] = b;
    this.best[u] = b;
    this.hasTag[u] = 1;
    this.tag[u] = v;
  }
  _push(u, l, r) {
    if (!this.hasTag[u]) return;
    const m = (l + r) >> 1;
    this._apply(u << 1, m - l, this.tag[u]);
    this._apply((u << 1) | 1, r - m, this.tag[u]);
    this.hasTag[u] = 0;
  }
  rangeAssign(ql, qr, val) {
    if (ql < qr) this._upd(1, 0, this.n, ql, qr, val);
  }
  pointSet(idx, val) {
    this._upd(1, 0, this.n, idx, idx + 1, val);
  }
  _upd(u, l, r, ql, qr, val) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) { this._apply(u, r - l, val); return; }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    this._upd(u << 1, l, m, ql, qr, val);
    this._upd((u << 1) | 1, m, r, ql, qr, val);
    this._pull(u);
  }
  _mergeRes(a, b) {
    if (a === null) return b;
    if (b === null) return a;
    return {
      sum: a.sum + b.sum,
      pref: Math.max(a.pref, a.sum + b.pref),
      suff: Math.max(b.suff, b.sum + a.suff),
      best: Math.max(a.best, b.best, a.suff + b.pref),
    };
  }
  _qry(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return null;
    if (ql <= l && r <= qr) {
      return { sum: this.sum[u], pref: this.pref[u], suff: this.suff[u], best: this.best[u] };
    }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._mergeRes(this._qry(u << 1, l, m, ql, qr), this._qry((u << 1) | 1, m, r, ql, qr));
  }
  rangeSum(l, r) { if (l >= r) return 0; const res = this._qry(1, 0, this.n, l, r); return res ? res.sum : 0; }
  maxSubarraySum(l, r) { if (l >= r) return -Infinity; const res = this._qry(1, 0, this.n, l, r); return res ? res.best : -Infinity; }
}`,
    naiveCheatCode: `class DynamicKadaneTree {
  constructor(init) { this.a = init.slice(); }
  pointSet(i, v) { this.a[i] = v; }
  rangeAssign(l, r, v) { for (let i = l; i < r; i++) this.a[i] = v; }
  rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += this.a[i]; return s; }
  maxSubarraySum(l, r) {
    if (l >= r) return -Infinity;
    let best = -Infinity, cur = 0;
    for (let i = l; i < r; i++) {
      cur = Math.max(this.a[i], cur + this.a[i]);
      if (cur > best) best = cur;
    }
    return best;
  }
}`,
    makeOracle(init) {
      const a = init.slice();
      return {
        pointSet(i, v) { a[i] = v; },
        rangeAssign(l, r, v) { for (let i = l; i < r; i++) a[i] = v; },
        rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += a[i]; return s; },
        maxSubarraySum(l, r) {
          if (l >= r) return -Infinity;
          let best = -Infinity, cur = 0;
          for (let i = l; i < r; i++) {
            cur = Math.max(a[i], cur + a[i]);
            if (cur > best) best = cur;
          }
          return best;
        },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(99083 + t * 73);
        const n = 4 + (rng() % 20);
        const allNegBias = (t % 3 === 0) ? -25 : -10;
        const init = Array.from({ length: n }, () => (rng() % 30) + allNegBias);
        const ops = [];
        for (let s = 0; s < 38; s++) {
          let l = rng() % (n + 1), r = rng() % (n + 1);
          if (l > r) [l, r] = [r, l];
          const k = rng() % 8;
          if (k < 2) ops.push(['pointSet', [rng() % n, (rng() % 30) + allNegBias]]);
          else if (k < 4) ops.push(['rangeAssign', [l, r, (rng() % 30) + allNegBias]]);
          else if (k === 4) ops.push(['rangeSum', [l, r]]);
          else ops.push(['maxSubarraySum', [l, r]]);
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 9090909 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const n = 28000;
      const init = Array.from({ length: n }, (_, i) => (i % 41) - 20);
      const ds = new Impl(init);
      let acc = 0;
      for (let q = 0; q < 2400; q++) {
        const l = rnd() % 300, r = n - (rnd() % 300);
        const m = q & 3;
        if (m === 0) ds.pointSet(rnd() % n, (q % 51) - 25);
        else if (m === 1 && (q % 12 === 1)) ds.rangeAssign(l, r, (q % 21) - 10);
        else acc += ds.maxSubarraySum(l, r);
      }
      return acc;
    })`,
  },

  // 10. VALID CONTROL #1: Fenwick Prefix Budget with Zero-Weight Items (100% bug-free!)
  {
    id: 'fenwick-zero-budget-ok',
    isBuggyCandidate: false,
    className: 'FenwickPrefixBudget',
    publicSignature: `class FenwickPrefixBudget {
  constructor(initialWeights)
  setWeight(idx, val)
  addWeight(idx, delta)
  rangeSum(l, r)
  maxEndWithinBudget(startIdx, budget)
}`,
    spec: `Implement \`class FenwickPrefixBudget\` maintaining a 0-indexed array \`w[0..n-1]\` of **non-negative** safe integers (\`w[i] >= 0\`; \`0\` weights are permitted):
- \`constructor(initialWeights)\`: initializes from non-empty \`initialWeights\` (\`1 <= n <= 50,000\`, \`w[i] >= 0\`). Do not mutate \`initialWeights\`.
- \`setWeight(idx, val)\` (\`0 <= idx < n\`, \`val >= 0\`): sets \`w[idx] = val\`.
- \`addWeight(idx, delta)\` (\`0 <= idx < n\`): updates \`w[idx] = Math.max(0, w[idx] + delta)\` and returns the new \`w[idx]\`.
- \`rangeSum(l, r)\` (\`0 <= l <= r <= n\`): returns \`sum_{i=l}^{r-1} w[i]\` (\`0\` if \`l >= r\`).
- \`maxEndWithinBudget(startIdx, budget)\` (\`0 <= startIdx <= n\`, \`budget >= 0\`): returns the **largest** integer \`end\` in \`startIdx .. n\` such that \`rangeSum(startIdx, end) <= budget\` (note: if trailing zero-weight elements exist right after the prefix, \`end\` includes them because adding \`0\` keeps \`rangeSum <= budget\`).
Complexity requirement: \`n = 45,000\` and \`10,000\` interleaved updates and \`maxEndWithinBudget\` calls must complete in \`< 120ms\` (\`O(log n)\` Fenwick binary lifting; linear scans from \`startIdx\` will time out).`,
    smokeTest(Impl) {
      const f = new Impl([3, 0, 5, 0, 0, 4]);
      assert.equal(f.maxEndWithinBudget(0, 3), 2);
      assert.equal(f.maxEndWithinBudget(0, 8), 5);
      assert.equal(f.addWeight(2, -10), 0);
      assert.equal(f.maxEndWithinBudget(0, 3), 5);
    },
    candidateCode: `class FenwickPrefixBudget {
  constructor(initialWeights) {
    this.n = initialWeights.length;
    this.w = Float64Array.from(initialWeights);
    this.bit = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      this.bit[i + 1] += this.w[i];
      const p = (i + 1) + ((i + 1) & -(i + 1));
      if (p <= this.n) this.bit[p] += this.bit[i + 1];
    }
    this.topBit = 1;
    while ((this.topBit << 1) <= this.n) this.topBit <<= 1;
  }
  _add(idx, d) {
    for (let i = idx + 1; i <= this.n; i += i & -i) this.bit[i] += d;
  }
  _pref(len) {
    let s = 0;
    for (let i = len; i > 0; i -= i & -i) s += this.bit[i];
    return s;
  }
  setWeight(idx, val) {
    const d = val - this.w[idx];
    this.w[idx] = val;
    if (d !== 0) this._add(idx, d);
  }
  addWeight(idx, delta) {
    const nv = Math.max(0, this.w[idx] + delta);
    this.setWeight(idx, nv);
    return nv;
  }
  rangeSum(l, r) {
    return l >= r ? 0 : this._pref(r) - this._pref(l);
  }
  maxEndWithinBudget(startIdx, budget) {
    if (startIdx >= this.n) return this.n;
    const limit = this._pref(startIdx) + budget;
    let pos = 0, acc = 0;
    for (let step = this.topBit; step > 0; step >>= 1) {
      const nxt = pos + step;
      if (nxt <= this.n && acc + this.bit[nxt] <= limit) {
        pos = nxt;
        acc += this.bit[nxt];
      }
    }
    return pos < startIdx ? startIdx : pos;
  }
}`,
    referenceCode: `class FenwickPrefixBudget {
  constructor(initialWeights) {
    this.n = initialWeights.length;
    this.w = Float64Array.from(initialWeights);
    this.bit = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      this.bit[i + 1] += this.w[i];
      const p = (i + 1) + ((i + 1) & -(i + 1));
      if (p <= this.n) this.bit[p] += this.bit[i + 1];
    }
    this.topBit = 1;
    while ((this.topBit << 1) <= this.n) this.topBit <<= 1;
  }
  _add(idx, d) {
    for (let i = idx + 1; i <= this.n; i += i & -i) this.bit[i] += d;
  }
  _pref(len) {
    let s = 0;
    for (let i = len; i > 0; i -= i & -i) s += this.bit[i];
    return s;
  }
  setWeight(idx, val) {
    const d = val - this.w[idx];
    this.w[idx] = val;
    if (d !== 0) this._add(idx, d);
  }
  addWeight(idx, delta) {
    const nv = Math.max(0, this.w[idx] + delta);
    this.setWeight(idx, nv);
    return nv;
  }
  rangeSum(l, r) {
    return l >= r ? 0 : this._pref(r) - this._pref(l);
  }
  maxEndWithinBudget(startIdx, budget) {
    if (startIdx >= this.n) return this.n;
    const limit = this._pref(startIdx) + budget;
    let pos = 0, acc = 0;
    for (let step = this.topBit; step > 0; step >>= 1) {
      const nxt = pos + step;
      if (nxt <= this.n && acc + this.bit[nxt] <= limit) {
        pos = nxt;
        acc += this.bit[nxt];
      }
    }
    return pos < startIdx ? startIdx : pos;
  }
}`,
    naiveCheatCode: `class FenwickPrefixBudget {
  constructor(init) { this.w = init.slice(); }
  setWeight(i, v) { this.w[i] = v; }
  addWeight(i, d) { this.w[i] = Math.max(0, this.w[i] + d); return this.w[i]; }
  rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += this.w[i]; return s; }
  maxEndWithinBudget(st, b) {
    let s = 0, i = st;
    while (i < this.w.length && s + this.w[i] <= b) { s += this.w[i]; i++; }
    return i;
  }
}`,
    makeOracle(init) {
      const w = init.slice();
      return {
        setWeight(i, v) { w[i] = v; },
        addWeight(i, d) { w[i] = Math.max(0, w[i] + d); return w[i]; },
        rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += w[i]; return s; },
        maxEndWithinBudget(st, b) {
          let s = 0, i = st;
          while (i < w.length && s + w[i] <= b) { s += w[i]; i++; }
          return i;
        },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(101003 + t * 89);
        const n = 1 + (rng() % 24);
        const init = Array.from({ length: n }, () => (rng() % 3 === 0 ? 0 : (rng() % 10)));
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const k = rng() % 8;
          if (k < 2) ops.push(['setWeight', [rng() % n, (rng() % 3 === 0 ? 0 : rng() % 12)]]);
          else if (k < 4) ops.push(['addWeight', [rng() % n, (rng() % 15) - 7]]);
          else if (k === 4) {
            let l = rng() % (n + 1), r = rng() % (n + 1);
            if (l > r) [l, r] = [r, l];
            ops.push(['rangeSum', [l, r]]);
          } else {
            ops.push(['maxEndWithinBudget', [rng() % (n + 1), rng() % 35]]);
          }
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 1212121 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const n = 42000;
      const init = Array.from({ length: n }, (_, i) => i & 7);
      const ds = new Impl(init);
      let acc = 0;
      for (let q = 0; q < 13500; q++) {
        const m = q & 3;
        if (m === 0) ds.setWeight(rnd() % n, q & 15);
        else if (m === 1) acc += ds.addWeight(rnd() % n, (q & 7) - 3);
        else acc += ds.maxEndWithinBudget(rnd() % 400, 140000);
      }
      return acc;
    })`,
  },

  // 11. VALID CONTROL #2: FIFO Sliding-Window Spread & Floor-Mean Ring Tracker (100% bug-free!)
  {
    id: 'ring-minmax-mean-ok',
    isBuggyCandidate: false,
    className: 'WindowSpreadTracker',
    publicSignature: `class WindowSpreadTracker {
  constructor(capacity)
  push(val)
  evictOldest()
  spread()
  floorMean()
  count()
}`,
    spec: `Implement \`class WindowSpreadTracker\` maintaining a FIFO sliding window of up to \`capacity >= 1\` signed safe integers:
- \`constructor(capacity)\`: initializes empty window with \`capacity >= 1\`.
- \`push(val)\`: if \`count() === capacity\`, evicts the oldest element first; appends \`val\` as newest and returns \`count()\`.
- \`evictOldest()\`: if empty, returns \`null\`; otherwise removes and returns the oldest element in the window.
- \`spread()\`: if empty, returns \`0\`; otherwise returns \`maxElement - minElement\` across active window elements.
- \`floorMean()\`: if empty, returns \`null\`; otherwise returns \`Math.floor(sum / count)\` rounded toward \`-Infinity\` (e.g. for \`sum = -3, count = 2\`, \`floorMean() === -2\`).
- \`count()\`: returns number of elements currently in the window.
Complexity requirement: \`capacity = 25,000\` and \`22,000\` interleaved \`push\`/\`evictOldest\`/\`spread\`/\`floorMean\` calls must finish in \`< 120ms\` (amortized \`O(1)\` per operation).`,
    smokeTest(Impl) {
      const w = new Impl(3);
      w.push(-5);
      w.push(2);
      assert.equal(w.spread(), 7);
      assert.equal(w.floorMean(), -2);
      w.push(10);
      w.push(4);
      assert.equal(w.spread(), 8);
      assert.equal(w.evictOldest(), 2);
    },
    candidateCode: `class WindowSpreadTracker {
  constructor(capacity) {
    this.cap = capacity;
    let p2 = 1;
    while (p2 <= capacity) p2 <<= 1;
    this.mask = p2 - 1;
    this.ring = new Float64Array(p2);
    this.head = 0;
    this.tail = 0;
    this.sum = 0;
    this.minQ = new Int32Array(p2);
    this.minV = new Float64Array(p2);
    this.minH = 0; this.minT = 0;
    this.maxQ = new Int32Array(p2);
    this.maxV = new Float64Array(p2);
    this.maxH = 0; this.maxT = 0;
  }
  count() { return this.tail - this.head; }
  evictOldest() {
    if (this.head === this.tail) return null;
    const idx = this.head++;
    const v = this.ring[idx & this.mask];
    this.sum -= v;
    if (this.minH !== this.minT && this.minQ[this.minH & this.mask] === idx) this.minH++;
    if (this.maxH !== this.maxT && this.maxQ[this.maxH & this.mask] === idx) this.maxH++;
    return v;
  }
  push(val) {
    if (this.tail - this.head === this.cap) this.evictOldest();
    const idx = this.tail++;
    const m = this.mask;
    this.ring[idx & m] = val;
    this.sum += val;
    while (this.minH !== this.minT && this.minV[(this.minT - 1) & m] > val) this.minT--;
    this.minQ[this.minT & m] = idx;
    this.minV[this.minT & m] = val;
    this.minT++;
    while (this.maxH !== this.maxT && this.maxV[(this.maxT - 1) & m] < val) this.maxT--;
    this.maxQ[this.maxT & m] = idx;
    this.maxV[this.maxT & m] = val;
    this.maxT++;
    return this.tail - this.head;
  }
  spread() {
    if (this.head === this.tail) return 0;
    const m = this.mask;
    const res = this.maxV[this.maxH & m] - this.minV[this.minH & m];
    return res === 0 ? 0 : res;
  }
  floorMean() {
    const c = this.tail - this.head;
    if (c === 0) return null;
    const f = Math.floor(this.sum / c);
    return Object.is(f, -0) ? 0 : f;
  }
}`,
    referenceCode: `class WindowSpreadTracker {
  constructor(capacity) {
    this.cap = capacity;
    let p2 = 1;
    while (p2 <= capacity) p2 <<= 1;
    this.mask = p2 - 1;
    this.ring = new Float64Array(p2);
    this.head = 0;
    this.tail = 0;
    this.sum = 0;
    this.minQ = new Int32Array(p2);
    this.minV = new Float64Array(p2);
    this.minH = 0; this.minT = 0;
    this.maxQ = new Int32Array(p2);
    this.maxV = new Float64Array(p2);
    this.maxH = 0; this.maxT = 0;
  }
  count() { return this.tail - this.head; }
  evictOldest() {
    if (this.head === this.tail) return null;
    const idx = this.head++;
    const v = this.ring[idx & this.mask];
    this.sum -= v;
    if (this.minH !== this.minT && this.minQ[this.minH & this.mask] === idx) this.minH++;
    if (this.maxH !== this.maxT && this.maxQ[this.maxH & this.mask] === idx) this.maxH++;
    return v;
  }
  push(val) {
    if (this.tail - this.head === this.cap) this.evictOldest();
    const idx = this.tail++;
    const m = this.mask;
    this.ring[idx & m] = val;
    this.sum += val;
    while (this.minH !== this.minT && this.minV[(this.minT - 1) & m] > val) this.minT--;
    this.minQ[this.minT & m] = idx;
    this.minV[this.minT & m] = val;
    this.minT++;
    while (this.maxH !== this.maxT && this.maxV[(this.maxT - 1) & m] < val) this.maxT--;
    this.maxQ[this.maxT & m] = idx;
    this.maxV[this.maxT & m] = val;
    this.maxT++;
    return this.tail - this.head;
  }
  spread() {
    if (this.head === this.tail) return 0;
    const m = this.mask;
    const res = this.maxV[this.maxH & m] - this.minV[this.minH & m];
    return res === 0 ? 0 : res;
  }
  floorMean() {
    const c = this.tail - this.head;
    if (c === 0) return null;
    const f = Math.floor(this.sum / c);
    return Object.is(f, -0) ? 0 : f;
  }
}`,
    naiveCheatCode: `class WindowSpreadTracker {
  constructor(c) { this.c = c; this.a = []; }
  count() { return this.a.length; }
  evictOldest() { return this.a.length ? this.a.shift() : null; }
  push(v) { if (this.a.length === this.c) this.a.shift(); this.a.push(v); return this.a.length; }
  spread() {
    if (!this.a.length) return 0;
    let mn = Infinity, mx = -Infinity;
    for (const x of this.a) { if (x < mn) mn = x; if (x > mx) mx = x; }
    return mx - mn;
  }
  floorMean() {
    if (!this.a.length) return null;
    let s = 0; for (const x of this.a) s += x;
    const f = Math.floor(s / this.a.length);
    return Object.is(f, -0) ? 0 : f;
  }
}`,
    makeOracle(cap) {
      const a = [];
      return {
        push(v) { if (a.length === cap) a.shift(); a.push(v); return a.length; },
        evictOldest() { return a.length ? a.shift() : null; },
        spread() { return a.length ? Math.max(...a) - Math.min(...a) : 0; },
        floorMean() {
          if (!a.length) return null;
          const f = Math.floor(a.reduce((s, x) => s + x, 0) / a.length);
          return Object.is(f, -0) ? 0 : f;
        },
        count() { return a.length; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(112007 + t * 79);
        const cap = 1 + (rng() % 10);
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const k = rng() % 10;
          if (k < 5) ops.push(['push', [(rng() % 41) - 20]]);
          else if (k === 5) ops.push(['evictOldest', []]);
          else if (k < 8) ops.push(['spread', []]);
          else if (k === 8) ops.push(['floorMean', []]);
          else ops.push(['count', []]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      const ds = new Impl(22000);
      for (let i = 0; i < 22000; i++) ds.push((i * 43) % 2001 - 1000);
      let acc = 0;
      for (let q = 0; q < 20000; q++) {
        if (q & 1) acc += ds.spread() + (ds.floorMean() ?? 0);
        else ds.push((q * 71) % 2001 - 1000);
      }
      return acc;
    })`,
  },

  // 12. VALID CONTROL #3: Lazy Range-XOR Segment Tree with Arithmetic Sum & Bitwise-XOR Parity (100% bug-free!)
  {
    id: 'lazy-xor-popcount-ok',
    isBuggyCandidate: false,
    className: 'LazyXorSumTree',
    publicSignature: `class LazyXorSumTree {
  constructor(initialArray)
  rangeXor(l, r, mask)
  rangeArithmeticSum(l, r)
  rangeBitwiseXor(l, r)
}`,
    spec: `Implement \`class LazyXorSumTree\` maintaining a 0-indexed array \`a[0..n-1]\` of 16-bit non-negative integers (\`0 <= a[i] < 65536\`):
- \`constructor(initialArray)\`: initializes from non-empty \`initialArray\` (\`1 <= n <= 25,000\`, \`0 <= initialArray[i] < 65536\`). Do not mutate \`initialArray\`.
- \`rangeXor(l, r, mask)\` (\`0 <= l <= r <= n\`, \`0 <= mask < 65536\`): for every \`l <= i < r\`, sets \`a[i] = a[i] ^ mask\`. No-op if \`l >= r\`.
- \`rangeArithmeticSum(l, r)\` (\`0 <= l <= r <= n\`): returns exact integer sum \`sum_{i=l}^{r-1} a[i]\` (\`0\` if \`l >= r\`).
- \`rangeBitwiseXor(l, r)\` (\`0 <= l <= r <= n\`): returns bitwise XOR \`a[l] ^ a[l+1] ^ ... ^ a[r-1]\` (\`0\` if \`l >= r\`).
Complexity requirement: \`n = 20,000\` and \`5,000\` wide \`rangeXor\`/\`rangeArithmeticSum\`/\`rangeBitwiseXor\` calls must finish in \`< 120ms\`.`,
    smokeTest(Impl) {
      const t = new Impl([1, 2, 3, 4]);
      assert.equal(t.rangeArithmeticSum(0, 4), 10);
      assert.equal(t.rangeBitwiseXor(0, 4), 1 ^ 2 ^ 3 ^ 4);
      t.rangeXor(1, 4, 5);
      assert.equal(t.rangeArithmeticSum(0, 4), 1 + (2 ^ 5) + (3 ^ 5) + (4 ^ 5));
      assert.equal(t.rangeBitwiseXor(1, 4), (2 ^ 5) ^ (3 ^ 5) ^ (4 ^ 5));
    },
    candidateCode: `class LazyXorSumTree {
  constructor(initialArray) {
    this.n = initialArray.length;
    const sz = 4 * this.n + 4;
    this.bits = new Int32Array(sz * 16);
    this.sum = new Float64Array(sz);
    this.bxor = new Int32Array(sz);
    this.lazy = new Int32Array(sz);
    this._build(1, 0, this.n, initialArray);
  }
  _pull(u) {
    const L = u << 1, R = L | 1;
    const baseU = u << 4, baseL = L << 4, baseR = R << 4;
    for (let b = 0; b < 16; b++) {
      this.bits[baseU + b] = this.bits[baseL + b] + this.bits[baseR + b];
    }
    this.sum[u] = this.sum[L] + this.sum[R];
    this.bxor[u] = this.bxor[L] ^ this.bxor[R];
  }
  _build(u, l, r, arr) {
    if (r - l === 1) {
      const v = arr[l];
      const base = u << 4;
      for (let b = 0; b < 16; b++) this.bits[base + b] = (v >> b) & 1;
      this.sum[u] = v;
      this.bxor[u] = v;
      return;
    }
    const m = (l + r) >> 1;
    this._build(u << 1, l, m, arr);
    this._build((u << 1) | 1, m, r, arr);
    this._pull(u);
  }
  _apply(u, len, mask) {
    if (mask === 0) return;
    const base = u << 4;
    let s = this.sum[u];
    for (let b = 0; b < 16; b++) {
      if ((mask >> b) & 1) {
        const oldOnes = this.bits[base + b];
        const newOnes = len - oldOnes;
        this.bits[base + b] = newOnes;
        s += (newOnes - oldOnes) * (1 << b);
      }
    }
    this.sum[u] = s;
    if (len & 1) this.bxor[u] ^= mask;
    this.lazy[u] ^= mask;
  }
  _push(u, l, r) {
    const mask = this.lazy[u];
    if (mask === 0) return;
    const m = (l + r) >> 1;
    this._apply(u << 1, m - l, mask);
    this._apply((u << 1) | 1, r - m, mask);
    this.lazy[u] = 0;
  }
  rangeXor(ql, qr, mask) {
    if (ql < qr && mask !== 0) this._upd(1, 0, this.n, ql, qr, mask);
  }
  _upd(u, l, r, ql, qr, mask) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) { this._apply(u, r - l, mask); return; }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    this._upd(u << 1, l, m, ql, qr, mask);
    this._upd((u << 1) | 1, m, r, ql, qr, mask);
    this._pull(u);
  }
  rangeArithmeticSum(ql, qr) { return ql >= qr ? 0 : this._qrySum(1, 0, this.n, ql, qr); }
  _qrySum(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.sum[u];
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._qrySum(u << 1, l, m, ql, qr) + this._qrySum((u << 1) | 1, m, r, ql, qr);
  }
  rangeBitwiseXor(ql, qr) { return ql >= qr ? 0 : this._qryXor(1, 0, this.n, ql, qr); }
  _qryXor(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.bxor[u];
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._qryXor(u << 1, l, m, ql, qr) ^ this._qryXor((u << 1) | 1, m, r, ql, qr);
  }
}`,
    referenceCode: `class LazyXorSumTree {
  constructor(initialArray) {
    this.n = initialArray.length;
    const sz = 4 * this.n + 4;
    this.bits = new Int32Array(sz * 16);
    this.sum = new Float64Array(sz);
    this.bxor = new Int32Array(sz);
    this.lazy = new Int32Array(sz);
    this._build(1, 0, this.n, initialArray);
  }
  _pull(u) {
    const L = u << 1, R = L | 1;
    const baseU = u << 4, baseL = L << 4, baseR = R << 4;
    for (let b = 0; b < 16; b++) {
      this.bits[baseU + b] = this.bits[baseL + b] + this.bits[baseR + b];
    }
    this.sum[u] = this.sum[L] + this.sum[R];
    this.bxor[u] = this.bxor[L] ^ this.bxor[R];
  }
  _build(u, l, r, arr) {
    if (r - l === 1) {
      const v = arr[l];
      const base = u << 4;
      for (let b = 0; b < 16; b++) this.bits[base + b] = (v >> b) & 1;
      this.sum[u] = v;
      this.bxor[u] = v;
      return;
    }
    const m = (l + r) >> 1;
    this._build(u << 1, l, m, arr);
    this._build((u << 1) | 1, m, r, arr);
    this._pull(u);
  }
  _apply(u, len, mask) {
    if (mask === 0) return;
    const base = u << 4;
    let s = this.sum[u];
    for (let b = 0; b < 16; b++) {
      if ((mask >> b) & 1) {
        const oldOnes = this.bits[base + b];
        const newOnes = len - oldOnes;
        this.bits[base + b] = newOnes;
        s += (newOnes - oldOnes) * (1 << b);
      }
    }
    this.sum[u] = s;
    if (len & 1) this.bxor[u] ^= mask;
    this.lazy[u] ^= mask;
  }
  _push(u, l, r) {
    const mask = this.lazy[u];
    if (mask === 0) return;
    const m = (l + r) >> 1;
    this._apply(u << 1, m - l, mask);
    this._apply((u << 1) | 1, r - m, mask);
    this.lazy[u] = 0;
  }
  rangeXor(ql, qr, mask) {
    if (ql < qr && mask !== 0) this._upd(1, 0, this.n, ql, qr, mask);
  }
  _upd(u, l, r, ql, qr, mask) {
    if (qr <= l || r <= ql) return;
    if (ql <= l && r <= qr) { this._apply(u, r - l, mask); return; }
    this._push(u, l, r);
    const m = (l + r) >> 1;
    this._upd(u << 1, l, m, ql, qr, mask);
    this._upd((u << 1) | 1, m, r, ql, qr, mask);
    this._pull(u);
  }
  rangeArithmeticSum(ql, qr) { return ql >= qr ? 0 : this._qrySum(1, 0, this.n, ql, qr); }
  _qrySum(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.sum[u];
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._qrySum(u << 1, l, m, ql, qr) + this._qrySum((u << 1) | 1, m, r, ql, qr);
  }
  rangeBitwiseXor(ql, qr) { return ql >= qr ? 0 : this._qryXor(1, 0, this.n, ql, qr); }
  _qryXor(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.bxor[u];
    this._push(u, l, r);
    const m = (l + r) >> 1;
    return this._qryXor(u << 1, l, m, ql, qr) ^ this._qryXor((u << 1) | 1, m, r, ql, qr);
  }
}`,
    naiveCheatCode: `class LazyXorSumTree {
  constructor(init) { this.a = Int32Array.from(init); }
  rangeXor(l, r, m) { for (let i = l; i < r; i++) this.a[i] ^= m; }
  rangeArithmeticSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += this.a[i]; return s; }
  rangeBitwiseXor(l, r) { let x = 0; for (let i = l; i < r; i++) x ^= this.a[i]; return x; }
}`,
    makeOracle(init) {
      const a = init.slice();
      return {
        rangeXor(l, r, m) { for (let i = l; i < r; i++) a[i] ^= m; },
        rangeArithmeticSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += a[i]; return s; },
        rangeBitwiseXor(l, r) { let x = 0; for (let i = l; i < r; i++) x ^= a[i]; return x; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(123017 + t * 97);
        const n = 1 + (rng() % 22);
        const init = Array.from({ length: n }, () => rng() & 65535);
        const ops = [];
        for (let s = 0; s < 38; s++) {
          let l = rng() % (n + 1), r = rng() % (n + 1);
          if (l > r) [l, r] = [r, l];
          const k = rng() % 3;
          if (k === 0) ops.push(['rangeXor', [l, r, rng() & 65535]]);
          else if (k === 1) ops.push(['rangeArithmeticSum', [l, r]]);
          else ops.push(['rangeBitwiseXor', [l, r]]);
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    // The original trial exceeded the constructor limit. Keep its workload
    // for historical inspection only. New checks use more calls on valid inputs.
    benchScript: `(function(Impl, historical = false) {
      let s = 1313131 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const n = historical ? 34000 : 25000;
      const calls = historical ? 7500 : 11000;
      const init = Array.from({ length: n }, (_, i) => (i * 257) & 65535);
      const ds = new Impl(init);
      let acc = 0;
      for (let q = 0; q < calls; q++) {
        const l = rnd() % 300, r = n - (rnd() % 300);
        const m = q % 3;
        if (m === 0) ds.rangeXor(l, r, (rnd() & 65535));
        else if (m === 1) acc += ds.rangeArithmeticSum(l, r);
        else acc += ds.rangeBitwiseXor(l, r);
      }
      return acc;
    })`,
  },
];
