// Part 2 of 2: Remaining 5 Hoare/Lamport representation-gap data-structure tasks for heterotic-oracle-witness.
import assert from 'node:assert/strict';
import { mulberry32 } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  {
    id: 'range-xor-lock-segtree',
    className: 'LockedXorAccumulator',
    spec: `Implement \`class LockedXorAccumulator\` maintaining an array of \`n\` unsigned 20-bit integers (\`0 <= arr[i] < 1048576\`, indices \`0 .. n - 1\`) where individual positions can be locked against bulk \`rangeXor\` updates while still participating in \`setValue\` and \`rangeSum\`:

- \`constructor(values)\` (non-empty array of \`n >= 1\` integers, each \`0 <= values[i] < 1048576\`): initializes \`arr\` from \`values\` (defensively copied) with every index **unlocked** (\`locked = false\`).
- \`rangeXor(left, right, mask)\` (\`0 <= left <= right < n\`, integer \`0 <= mask < 1048576\`):
  - Applies \`arr[i] = arr[i] ^ mask\` to every **currently unlocked** index \`i\` in \`[left, right]\`.
  - Currently **locked** indices in \`[left, right]\` are **not modified**.
  - Returns the count of unlocked indices in \`[left, right]\`.
- \`setLock(index, locked)\` (\`0 <= index < n\`, boolean \`locked\`):
  - Sets \`index\`'s lock state to \`Boolean(locked)\` **preserving \`arr[index]\`'s exact current value** (unlocking an index does NOT retroactively apply \`rangeXor\` masks that occurred while it was locked, and locking an index preserves all \`rangeXor\` masks applied while it was unlocked).
  - Returns \`arr[index]\`'s current value.
- \`setValue(index, value)\` (\`0 <= index < n\`, integer \`0 <= value < 1048576\`):
  - Directly sets \`arr[index] = value\` **whether \`index\` is currently locked or unlocked** (retaining \`index\`'s current lock state).
  - Returns \`arr[index]\`'s previous value.
- \`rangeSum(left, right)\` (\`0 <= left <= right < n\`):
  - Returns the exact integer sum of \`arr[i]\` across **ALL** indices \`i\` in \`[left, right]\` (**both locked and unlocked**).

Complexity requirement: \`n = 50,000\` elements with \`36,000\` interleaved \`rangeXor\`, \`setLock\`, \`setValue\`, and \`rangeSum\` calls must complete in under \`400ms\`.`,
    makeOracle(values) {
      const a = values.slice();
      const lk = new Array(a.length).fill(false);
      return {
        rangeXor(l, r, mask) {
          let c = 0;
          for (let i = l; i <= r; i++) {
            if (!lk[i]) {
              a[i] ^= mask;
              c += 1;
            }
          }
          return c;
        },
        setLock(i, locked) {
          lk[i] = Boolean(locked);
          return a[i];
        },
        setValue(i, val) {
          const p = a[i];
          a[i] = val;
          return p;
        },
        rangeSum(l, r) {
          let s = 0;
          for (let i = l; i <= r; i++) s += a[i];
          return s;
        },
      };
    },
    runSmoke(Impl) {
      const acc = new Impl([5, 10, 3, 12]);
      assert.equal(acc.setLock(1, true), 10);
      assert.equal(acc.rangeXor(0, 2, 7), 2);
      assert.equal(acc.rangeSum(0, 3), (5 ^ 7) + 10 + (3 ^ 7) + 12);
      assert.equal(acc.setLock(1, false), 10);
      assert.equal(acc.setValue(0, 100), 2);
      assert.equal(acc.rangeSum(0, 1), 110);
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a06);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const n = 4 + Math.floor(rng() * 8);
        const init = Array.from({ length: n }, () => Math.floor(rng() * 1024));
        const ops = [];
        for (let s = 0; s < 36; s++) {
          const p = rng();
          const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
          const l = Math.min(a, b), r = Math.max(a, b);
          if (p < 0.36) ops.push(['rangeXor', [l, r, Math.floor(rng() * 1048576)]]);
          else if (p < 0.56) ops.push(['setLock', [a, rng() < 0.5]]);
          else if (p < 0.72) ops.push(['setValue', [a, Math.floor(rng() * 1048576)]]);
          else ops.push(['rangeSum', [l, r]]);
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const n = 50000, init = new Array(n);
        for (let i = 0; i < n; i++) init[i] = (i * 73) & 0xfffff;
        const seg = new Impl(init);
        let acc = 0;
        for (let step = 0; step < 36000; step++) {
          const m = step & 3;
          const l = step % 600, r = n - 1 - (step % 600), idx = (step * 97) % n;
          if (m === 0) acc += seg.rangeXor(l, r, (step * 12345) & 0xfffff);
          else if (m === 1) acc += seg.setLock(idx, (step & 1) === 0);
          else if (m === 2) acc += seg.rangeSum(l, r);
          else acc += seg.setValue(idx, (step * 313) & 0xfffff);
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class LockedXorAccumulator {
  constructor(values) {
    this.n = values.length;
    const sz = 4 * this.n;
    this.lockedSum = new Float64Array(sz);
    this.unlockedSum = new Float64Array(sz);
    this.unlockedCnt = new Int32Array(sz);
    this.lazy = new Int32Array(sz);
    this.ones = new Int32Array(sz * 20);
    this.leafLocked = new Uint8Array(this.n);
    this._build(1, 0, this.n - 1, values);
  }
  _build(v, tl, tr, values) {
    if (tl === tr) {
      const val = values[tl];
      this.unlockedCnt[v] = 1;
      this.unlockedSum[v] = val;
      const base = v * 20;
      for (let b = 0; b < 20; b++) if ((val >> b) & 1) this.ones[base + b] = 1;
      return;
    }
    const tm = (tl + tr) >> 1;
    this._build(v << 1, tl, tm, values);
    this._build((v << 1) | 1, tm + 1, tr, values);
    this._pull(v);
  }
  _applyXor(v, mask) {
    if (mask === 0 || this.unlockedCnt[v] === 0) return;
    const cnt = this.unlockedCnt[v], base = v * 20;
    let usum = 0;
    for (let b = 0; b < 20; b++) {
      let c = this.ones[base + b];
      if ((mask >> b) & 1) {
        c = cnt - c;
        this.ones[base + b] = c;
      }
      usum += c * (1 << b);
    }
    this.unlockedSum[v] = usum;
    this.lazy[v] ^= mask;
  }
  _push(v) {
    const lz = this.lazy[v];
    if (lz !== 0) {
      this._applyXor(v << 1, lz);
      this._applyXor((v << 1) | 1, lz);
      this.lazy[v] = 0;
    }
  }
  _pull(v) {
    const L = v << 1, R = L | 1;
    this.lockedSum[v] = this.lockedSum[L] + this.lockedSum[R];
    this.unlockedSum[v] = this.unlockedSum[L] + this.unlockedSum[R];
    this.unlockedCnt[v] = this.unlockedCnt[L] + this.unlockedCnt[R];
    const bV = v * 20, bL = L * 20, bR = R * 20;
    for (let b = 0; b < 20; b++) this.ones[bV + b] = this.ones[bL + b] + this.ones[bR + b];
  }
  _setLeaf(v, idx, val, locked) {
    const base = v * 20;
    this.leafLocked[idx] = locked ? 1 : 0;
    this.lazy[v] = 0;
    if (locked) {
      this.lockedSum[v] = val;
      this.unlockedSum[v] = 0;
      this.unlockedCnt[v] = 0;
      for (let b = 0; b < 20; b++) this.ones[base + b] = 0;
    } else {
      this.lockedSum[v] = 0;
      this.unlockedSum[v] = val;
      this.unlockedCnt[v] = 1;
      for (let b = 0; b < 20; b++) this.ones[base + b] = (val >> b) & 1;
    }
  }
  rangeXor(left, right, mask) {
    return this._rx(1, 0, this.n - 1, left, right, mask);
  }
  _rx(v, tl, tr, l, r, mask) {
    if (l > r) return 0;
    if (l === tl && r === tr) {
      this._applyXor(v, mask);
      return this.unlockedCnt[v];
    }
    this._push(v);
    const tm = (tl + tr) >> 1;
    const c =
      this._rx(v << 1, tl, tm, l, Math.min(r, tm), mask) +
      this._rx((v << 1) | 1, tm + 1, tr, Math.max(l, tm + 1), r, mask);
    this._pull(v);
    return c;
  }
  setLock(index, locked) {
    return this._mutLeaf(1, 0, this.n - 1, index, locked ? 1 : 0, -1);
  }
  setValue(index, value) {
    return this._mutLeaf(1, 0, this.n - 1, index, -1, value);
  }
  _mutLeaf(v, tl, tr, idx, newLock, newVal) {
    if (tl === tr) {
      const curVal = this.leafLocked[idx] ? this.lockedSum[v] : this.unlockedSum[v];
      const lk = newLock === -1 ? Boolean(this.leafLocked[idx]) : Boolean(newLock);
      const val = newVal === -1 ? curVal : newVal;
      this._setLeaf(v, idx, val, lk);
      return newVal === -1 ? val : curVal;
    }
    this._push(v);
    const tm = (tl + tr) >> 1;
    const res =
      idx <= tm
        ? this._mutLeaf(v << 1, tl, tm, idx, newLock, newVal)
        : this._mutLeaf((v << 1) | 1, tm + 1, tr, idx, newLock, newVal);
    this._pull(v);
    return res;
  }
  rangeSum(left, right) {
    return this._rs(1, 0, this.n - 1, left, right);
  }
  _rs(v, tl, tr, l, r) {
    if (l > r) return 0;
    if (l === tl && r === tr) return this.lockedSum[v] + this.unlockedSum[v];
    this._push(v);
    const tm = (tl + tr) >> 1;
    return (
      this._rs(v << 1, tl, tm, l, Math.min(r, tm)) +
      this._rs((v << 1) | 1, tm + 1, tr, Math.max(l, tm + 1), r)
    );
  }
}
`,
    naiveCheatCode: `
class LockedXorAccumulator {
  constructor(v) { this.a = v.slice(); this.lk = new Uint8Array(v.length); }
  rangeXor(l, r, m) { let c = 0; for (let i = l; i <= r; i++) if (!this.lk[i]) { this.a[i] ^= m; c++; } return c; }
  setLock(i, f) { this.lk[i] = f ? 1 : 0; return this.a[i]; }
  setValue(i, v) { const p = this.a[i]; this.a[i] = v; return p; }
  rangeSum(l, r) { let s = 0; for (let i = l; i <= r; i++) s += this.a[i]; return s; }
}
`,
  },

  {
    id: 'expiring-hold-capture-pool',
    className: 'ExpiringHoldAllocator',
    spec: `Implement \`class ExpiringHoldAllocator\` managing a capacity-bounded integer resource pool (\`capacity >= 1\`) with expiring temporary holds, mutable hold deadlines, partial capture into permanent allocations, and committed unit releases:

- Clock & expiry rule: \`constructor(capacity)\` starts at \`nowMs = 0\`. Every method takes non-decreasing integer \`nowMs\` and **first expires** all active holds with \`expiresAt <= nowMs\` (freeing their units and IDs immediately; a hold is active iff uncaptured, uncancelled, and \`expiresAt > nowMs\`).
- \`placeHold(nowMs, holdId, units, ttlMs)\` (non-empty string \`holdId\`, integers \`units >= 1\`, \`ttlMs >= 1\`):
  - After expiring holds at \`nowMs\`:
  - If \`holdId\` is currently an active hold OR currently an active committed allocation (\`committedUnits > 0\`), returns \`{ ok: false, reason: "DUPLICATE_ID", freeUnits }\`.
  - Else if \`units > freeUnits\`, returns \`{ ok: false, reason: "INSUFFICIENT_CAPACITY", freeUnits }\`.
  - Else creates active hold \`holdId\` for \`units\` with \`expiresAt = nowMs + ttlMs\` and returns \`{ ok: true, expiresAt: nowMs + ttlMs, freeUnits }\` (\`freeUnits\` reflecting the newly placed hold).
- \`updateHoldExpiry(nowMs, holdId, newExpiresAt)\` (integer \`newExpiresAt\`):
  - After expiring holds at \`nowMs\`: if \`holdId\` is not an active hold, returns \`false\`.
  - If \`newExpiresAt <= nowMs\`, immediately cancels/expires \`holdId\` (freeing its held units and ID) and returns \`true\`.
  - Otherwise updates \`holdId\`'s deadline to \`newExpiresAt\` (which may be earlier or later than its old \`expiresAt\`) and returns \`true\`.
- \`captureHold(nowMs, holdId, captureUnits)\` (integer \`captureUnits >= 0\`):
  - After expiring holds at \`nowMs\`: if \`holdId\` is not an active hold, returns \`{ ok: false, reason: "NOT_FOUND" }\`.
  - If \`captureUnits > heldUnits\`, returns \`{ ok: false, reason: "EXCEEDS_HOLD" }\` (**leaving the active hold intact**).
  - Otherwise removes the active hold, frees \`releasedRemainder = heldUnits - captureUnits\`, and **iff \`captureUnits > 0\`** records \`holdId\` as an active committed allocation of \`captureUnits\` units (if \`captureUnits === 0\`, \`holdId\` is NOT added to committed allocations and can be reused immediately). Returns \`{ ok: true, captured: captureUnits, releasedRemainder, freeUnits }\`.
- \`releaseCommitted(nowMs, holdId, releaseUnits)\` (integer \`releaseUnits >= 1\`):
  - After expiring holds at \`nowMs\`: if \`holdId\` is not an active committed allocation or \`releaseUnits > committedForId\`, returns \`false\` (no mutation).
  - Subtracts \`releaseUnits\` from \`holdId\`'s committed allocation (deleting \`holdId\` from active committed allocations when its remaining committed units reach \`0\`) and returns \`true\`.
- \`freeUnitsAt(nowMs)\`: expires holds at \`nowMs\` and returns \`capacity - totalCommittedUnits - totalActiveHeldUnits\`.
- \`nextExpiryAt(nowMs)\`: expires holds at \`nowMs\` and returns the minimum \`expiresAt\` across all currently active holds, or \`null\` if none exist.

Complexity requirement: \`20,000\` concurrent active holds with \`40,000\` interleaved \`placeHold\`, \`updateHoldExpiry\`, \`captureHold\`, \`releaseCommitted\`, \`freeUnitsAt\`, and \`nextExpiryAt\` calls must complete in under \`400ms\`.`,
    makeOracle(capacity) {
      const holds = new Map();
      const committed = new Map();
      const sweep = nowMs => {
        for (const [id, h] of holds.entries()) {
          if (h.expiresAt <= nowMs) holds.delete(id);
        }
      };
      const freeNow = () => {
        let used = 0;
        for (const h of holds.values()) used += h.units;
        for (const c of committed.values()) used += c;
        return capacity - used;
      };
      return {
        placeHold(nowMs, holdId, units, ttlMs) {
          sweep(nowMs);
          const f = freeNow();
          if (holds.has(holdId) || committed.has(holdId)) return { ok: false, reason: 'DUPLICATE_ID', freeUnits: f };
          if (units > f) return { ok: false, reason: 'INSUFFICIENT_CAPACITY', freeUnits: f };
          const exp = nowMs + ttlMs;
          holds.set(holdId, { units, expiresAt: exp });
          return { ok: true, expiresAt: exp, freeUnits: f - units };
        },
        updateHoldExpiry(nowMs, holdId, newExpiresAt) {
          sweep(nowMs);
          const h = holds.get(holdId);
          if (!h) return false;
          if (newExpiresAt <= nowMs) holds.delete(holdId);
          else h.expiresAt = newExpiresAt;
          return true;
        },
        captureHold(nowMs, holdId, captureUnits) {
          sweep(nowMs);
          const h = holds.get(holdId);
          if (!h) return { ok: false, reason: 'NOT_FOUND' };
          if (captureUnits > h.units) return { ok: false, reason: 'EXCEEDS_HOLD' };
          holds.delete(holdId);
          if (captureUnits > 0) committed.set(holdId, captureUnits);
          return {
            ok: true,
            captured: captureUnits,
            releasedRemainder: h.units - captureUnits,
            freeUnits: freeNow(),
          };
        },
        releaseCommitted(nowMs, holdId, releaseUnits) {
          sweep(nowMs);
          const cur = committed.get(holdId);
          if (cur === undefined || releaseUnits > cur) return false;
          if (releaseUnits === cur) committed.delete(holdId);
          else committed.set(holdId, cur - releaseUnits);
          return true;
        },
        freeUnitsAt(nowMs) {
          sweep(nowMs);
          return freeNow();
        },
        nextExpiryAt(nowMs) {
          sweep(nowMs);
          let best = null;
          for (const h of holds.values()) if (best === null || h.expiresAt < best) best = h.expiresAt;
          return best;
        },
      };
    },
    runSmoke(Impl) {
      const p = new Impl(100);
      assert.deepStrictEqual(p.placeHold(10, 'h1', 40, 50), { ok: true, expiresAt: 60, freeUnits: 60 });
      assert.deepStrictEqual(p.captureHold(20, 'h1', 50), { ok: false, reason: 'EXCEEDS_HOLD' });
      assert.equal(p.updateHoldExpiry(25, 'h1', 40), true);
      assert.equal(p.nextExpiryAt(25), 40);
      assert.deepStrictEqual(p.captureHold(30, 'h1', 25), {
        ok: true,
        captured: 25,
        releasedRemainder: 15,
        freeUnits: 75,
      });
      assert.deepStrictEqual(p.placeHold(35, 'h1', 10, 10), { ok: false, reason: 'DUPLICATE_ID', freeUnits: 75 });
      assert.equal(p.releaseCommitted(35, 'h1', 25), true);
      assert.deepStrictEqual(p.placeHold(35, 'h1', 10, 10), { ok: true, expiresAt: 45, freeUnits: 90 });
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a07);
      const ids = ['h0', 'h1', 'h2', 'h3', 'h4', 'h5'];
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const cap = 15 + Math.floor(rng() * 25);
        let now = 0;
        const ops = [];
        for (let s = 0; s < 38; s++) {
          now += Math.floor(rng() * 6);
          const id = ids[Math.floor(rng() * ids.length)];
          const p = rng();
          if (p < 0.32) ops.push(['placeHold', [now, id, 1 + Math.floor(rng() * 12), 1 + Math.floor(rng() * 20)]]);
          else if (p < 0.50) ops.push(['updateHoldExpiry', [now, id, now + Math.floor(rng() * 25) - 5]]);
          else if (p < 0.68) ops.push(['captureHold', [now, id, Math.floor(rng() * 14)]]);
          else if (p < 0.82) ops.push(['releaseCommitted', [now, id, 1 + Math.floor(rng() * 10)]]);
          else if (p < 0.91) ops.push(['freeUnitsAt', [now]]);
          else ops.push(['nextExpiryAt', [now]]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const N = 20000, pool = new Impl(1000000);
        for (let i = 0; i < N; i++) pool.placeHold(0, 'h_' + i, 5, 1000 + (i % 5000));
        let acc = 0, now = 1;
        for (let step = 0; step < 40000; step++) {
          if ((step & 7) === 0) now += 1;
          const id = 'h_' + (step % (N + 5000)), m = step % 6;
          if (m === 0) { const r = pool.placeHold(now, id, 3, 500 + (step % 2000)); if (r.ok) acc += 1; }
          else if (m === 1) { if (pool.updateHoldExpiry(now, 'h_' + ((step * 7) % N), now + (step % 1500) - 50)) acc += 1; }
          else if (m === 2) { const r = pool.captureHold(now, 'h_' + ((step * 11) % N), step % 6); if (r.ok) acc += r.captured; }
          else if (m === 3) { if (pool.releaseCommitted(now, 'h_' + ((step * 11) % N), 1)) acc += 1; }
          else if (m === 4) acc += pool.freeUnitsAt(now);
          else { const nx = pool.nextExpiryAt(now); if (nx !== null) acc += nx & 15; }
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class ExpiringHoldAllocator {
  constructor(capacity) {
    this.cap = capacity;
    this.holds = new Map();
    this.committed = new Map();
    this.heldTotal = 0;
    this.committedTotal = 0;
    this.genSeq = 0;
    this.heap = [];
  }
  _pushHeap(node) {
    const h = this.heap;
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[i].exp < h[p].exp) { const t = h[i]; h[i] = h[p]; h[p] = t; i = p; }
      else break;
    }
  }
  _popHeap() {
    const h = this.heap;
    if (!h.length) return null;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      while (true) {
        let b = i, l = 2 * i + 1, r = l + 1;
        if (l < h.length && h[l].exp < h[b].exp) b = l;
        if (r < h.length && h[r].exp < h[b].exp) b = r;
        if (b !== i) { const t = h[i]; h[i] = h[b]; h[b] = t; i = b; }
        else break;
      }
    }
    return top;
  }
  _sweep(nowMs) {
    while (this.heap.length > 0) {
      const top = this.heap[0];
      const cur = this.holds.get(top.id);
      if (!cur || cur.gen !== top.gen) {
        this._popHeap();
        continue;
      }
      if (top.exp <= nowMs) {
        this._popHeap();
        this.holds.delete(top.id);
        this.heldTotal -= cur.units;
      } else {
        break;
      }
    }
  }
  _free() {
    return this.cap - this.heldTotal - this.committedTotal;
  }
  placeHold(nowMs, holdId, units, ttlMs) {
    this._sweep(nowMs);
    const free = this._free();
    if (this.holds.has(holdId) || this.committed.has(holdId)) {
      return { ok: false, reason: 'DUPLICATE_ID', freeUnits: free };
    }
    if (units > free) {
      return { ok: false, reason: 'INSUFFICIENT_CAPACITY', freeUnits: free };
    }
    const exp = nowMs + ttlMs;
    const gen = ++this.genSeq;
    this.holds.set(holdId, { units, exp, gen });
    this.heldTotal += units;
    this._pushHeap({ id: holdId, exp, gen });
    return { ok: true, expiresAt: exp, freeUnits: free - units };
  }
  updateHoldExpiry(nowMs, holdId, newExpiresAt) {
    this._sweep(nowMs);
    const cur = this.holds.get(holdId);
    if (!cur) return false;
    if (newExpiresAt <= nowMs) {
      this.holds.delete(holdId);
      this.heldTotal -= cur.units;
      return true;
    }
    cur.exp = newExpiresAt;
    cur.gen = ++this.genSeq;
    this._pushHeap({ id: holdId, exp: newExpiresAt, gen: cur.gen });
    return true;
  }
  captureHold(nowMs, holdId, captureUnits) {
    this._sweep(nowMs);
    const cur = this.holds.get(holdId);
    if (!cur) return { ok: false, reason: 'NOT_FOUND' };
    if (captureUnits > cur.units) return { ok: false, reason: 'EXCEEDS_HOLD' };
    this.holds.delete(holdId);
    this.heldTotal -= cur.units;
    if (captureUnits > 0) {
      this.committed.set(holdId, captureUnits);
      this.committedTotal += captureUnits;
    }
    return {
      ok: true,
      captured: captureUnits,
      releasedRemainder: cur.units - captureUnits,
      freeUnits: this._free(),
    };
  }
  releaseCommitted(nowMs, holdId, releaseUnits) {
    this._sweep(nowMs);
    const cur = this.committed.get(holdId);
    if (cur === undefined || releaseUnits > cur) return false;
    this.committedTotal -= releaseUnits;
    if (releaseUnits === cur) this.committed.delete(holdId);
    else this.committed.set(holdId, cur - releaseUnits);
    return true;
  }
  freeUnitsAt(nowMs) {
    this._sweep(nowMs);
    return this._free();
  }
  nextExpiryAt(nowMs) {
    this._sweep(nowMs);
    return this.heap.length > 0 ? this.heap[0].exp : null;
  }
}
`,
    naiveCheatCode: `
class ExpiringHoldAllocator {
  constructor(c) { this.c = c; this.h = new Map(); this.cm = new Map(); }
  _sw(t) { for (const [k, v] of this.h.entries()) if (v.exp <= t) this.h.delete(k); }
  _fr() { let u = 0; for (const v of this.h.values()) u += v.u; for (const v of this.cm.values()) u += v; return this.c - u; }
  placeHold(t, id, u, ttl) { this._sw(t); const f = this._fr(); if (this.h.has(id) || this.cm.has(id)) return { ok: false, reason: 'DUPLICATE_ID', freeUnits: f }; if (u > f) return { ok: false, reason: 'INSUFFICIENT_CAPACITY', freeUnits: f }; this.h.set(id, { u, exp: t + ttl }); return { ok: true, expiresAt: t + ttl, freeUnits: f - u }; }
  updateHoldExpiry(t, id, ne) { this._sw(t); const v = this.h.get(id); if (!v) return false; if (ne <= t) this.h.delete(id); else v.exp = ne; return true; }
  captureHold(t, id, cu) { this._sw(t); const v = this.h.get(id); if (!v) return { ok: false, reason: 'NOT_FOUND' }; if (cu > v.u) return { ok: false, reason: 'EXCEEDS_HOLD' }; this.h.delete(id); if (cu > 0) this.cm.set(id, cu); return { ok: true, captured: cu, releasedRemainder: v.u - cu, freeUnits: this._fr() }; }
  releaseCommitted(t, id, ru) { this._sw(t); const v = this.cm.get(id); if (v === undefined || ru > v) return false; if (ru === v) this.cm.delete(id); else this.cm.set(id, v - ru); return true; }
  freeUnitsAt(t) { this._sw(t); return this._fr(); }
  nextExpiryAt(t) { this._sw(t); let b = null; for (const v of this.h.values()) if (b === null || v.exp < b) b = v.exp; return b; }
}
`,
  },

  {
    id: 'euler-subtree-mute-tree',
    className: 'SubtreeMaskAccumulator',
    spec: `Implement \`class SubtreeMaskAccumulator\` maintaining a static rooted tree on \`n\` nodes (\`0 .. n - 1\`, rooted at node \`0\`) where individual nodes can be muted to freeze their value and exclude them from subtree bulk additions and subtree sum queries:

- \`constructor(n, edges, initialValues)\` (integer \`n >= 1\`, \`edges\` array of \`n - 1\` undirected pairs \`[u, v]\`, \`initialValues\` array of \`n\` safe integers):
  - Roots the tree at node \`0\`; every node \`u\` starts **unmuted** (\`muted = false\`) with stored value \`initialValues[u]\`.
- \`addSubtree(u, delta)\` (\`0 <= u < n\`, safe integer \`delta\`):
  - Adds \`delta\` to the stored value of every **currently unmuted** node inside \`u\`'s subtree (including \`u\` itself iff \`u\` is currently unmuted).
  - Currently **muted** nodes inside \`u\`'s subtree are **not modified** (note: muting a node \`x\` affects ONLY node \`x\` itself, NOT \`x\`'s unmuted descendants!).
  - Returns the count of unmuted nodes in \`u\`'s subtree.
- \`setMuted(u, muted)\` (\`0 <= u < n\`, boolean \`muted\`):
  - Sets node \`u\`'s individual mute flag to \`Boolean(muted)\` **preserving \`u\`'s exact current stored value** (unmuting \`u\` does NOT retroactively apply \`addSubtree\` deltas that occurred while \`u\` was muted, and muting \`u\` preserves all deltas applied while \`u\` was unmuted).
  - Returns \`u\`'s current stored value.
- \`getNodeValue(u)\` (\`0 <= u < n\`): returns node \`u\`'s current stored value (whether \`u\` is muted or unmuted).
- \`querySubtreeSum(u)\` (\`0 <= u < n\`): returns the exact integer sum of stored values over all **currently unmuted** nodes in \`u\`'s subtree (\`0\` if every node in \`u\`'s subtree is muted).

Complexity requirement: \`n = 35,000\` tree nodes with \`45,000\` interleaved \`addSubtree\`, \`setMuted\`, \`getNodeValue\`, and \`querySubtreeSum\` calls must complete in under \`400ms\`.`,
    makeOracle(n, edges, initialValues) {
      const adj = Array.from({ length: n }, () => []);
      for (const [u, v] of edges) {
        adj[u].push(v);
        adj[v].push(u);
      }
      const children = Array.from({ length: n }, () => []);
      const q = [0], seen = new Uint8Array(n);
      seen[0] = 1;
      for (let h = 0; h < q.length; h++) {
        const u = q[h];
        for (const v of adj[u]) {
          if (!seen[v]) {
            seen[v] = 1;
            children[u].push(v);
            q.push(v);
          }
        }
      }
      const val = initialValues.slice();
      const muted = new Array(n).fill(false);
      const subNodes = root => {
        const res = [root];
        for (let i = 0; i < res.length; i++) {
          for (const c of children[res[i]]) res.push(c);
        }
        return res;
      };
      return {
        addSubtree(u, delta) {
          let c = 0;
          for (const x of subNodes(u)) {
            if (!muted[x]) {
              val[x] += delta;
              c += 1;
            }
          }
          return c;
        },
        setMuted(u, m) {
          muted[u] = Boolean(m);
          return val[u];
        },
        getNodeValue(u) {
          return val[u];
        },
        querySubtreeSum(u) {
          let s = 0;
          for (const x of subNodes(u)) if (!muted[x]) s += val[x];
          return s;
        },
      };
    },
    runSmoke(Impl) {
      const t = new Impl(4, [[0, 1], [1, 2], [1, 3]], [10, 20, 30, 40]);
      assert.equal(t.setMuted(1, true), 20);
      assert.equal(t.addSubtree(0, 5), 3);
      assert.equal(t.getNodeValue(1), 20);
      assert.equal(t.getNodeValue(2), 35);
      assert.equal(t.querySubtreeSum(1), 35 + 45);
      assert.equal(t.setMuted(1, false), 20);
      assert.equal(t.querySubtreeSum(1), 100);
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a08);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const n = 4 + Math.floor(rng() * 8);
        const edges = [];
        for (let i = 1; i < n; i++) {
          const p = Math.floor(rng() * i);
          edges.push(rng() < 0.5 ? [p, i] : [i, p]);
        }
        const init = Array.from({ length: n }, () => Math.floor(rng() * 31) - 15);
        const ops = [];
        for (let s = 0; s < 36; s++) {
          const p = rng(), u = Math.floor(rng() * n);
          if (p < 0.34) ops.push(['addSubtree', [u, Math.floor(rng() * 21) - 10]]);
          else if (p < 0.56) ops.push(['setMuted', [u, rng() < 0.5]]);
          else if (p < 0.74) ops.push(['getNodeValue', [u]]);
          else ops.push(['querySubtreeSum', [u]]);
        }
        traces.push({ initArgs: [n, edges, init], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const n = 35000, edges = new Array(n - 1), init = new Array(n);
        init[0] = 5;
        for (let i = 1; i < n; i++) {
          edges[i - 1] = [Math.floor((i - 1) / 3), i];
          init[i] = (i % 19) - 9;
        }
        const tree = new Impl(n, edges, init);
        let acc = 0;
        for (let step = 0; step < 45000; step++) {
          const u = step % 16, leaf = (step * 53) % n, m = step & 3;
          if (m === 0) acc += tree.addSubtree(u, (step % 11) - 5);
          else if (m === 1) acc += tree.setMuted(leaf, (step & 1) === 0);
          else if (m === 2) acc += tree.getNodeValue(leaf);
          else acc += tree.querySubtreeSum(u);
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class SubtreeMaskAccumulator {
  constructor(n, edges, initialValues) {
    this.n = n;
    const adj = Array.from({ length: n }, () => []);
    for (let i = 0; i < edges.length; i++) {
      const u = edges[i][0], v = edges[i][1];
      adj[u].push(v);
      adj[v].push(u);
    }
    this.tin = new Int32Array(n);
    this.tout = new Int32Array(n);
    const order = new Int32Array(n);
    const parent = new Int32Array(n).fill(-1);
    const ptr = new Int32Array(n);
    const stk = [0];
    parent[0] = -2;
    let timer = 0;
    while (stk.length > 0) {
      const u = stk[stk.length - 1];
      if (ptr[u] === 0) {
        this.tin[u] = timer;
        order[timer] = u;
        timer += 1;
      }
      const nb = adj[u];
      while (ptr[u] < nb.length && nb[ptr[u]] === parent[u]) ptr[u] += 1;
      if (ptr[u] < nb.length) {
        const v = nb[ptr[u]++];
        parent[v] = u;
        stk.push(v);
      } else {
        this.tout[u] = timer - 1;
        stk.pop();
      }
    }
    const sz = 4 * n;
    this.sum = new Float64Array(sz);
    this.cnt = new Int32Array(sz);
    this.lazy = new Float64Array(sz);
    this.frozenVal = new Float64Array(n);
    this.isMuted = new Uint8Array(n);
    this._build(1, 0, n - 1, order, initialValues);
  }
  _build(v, tl, tr, order, init) {
    if (tl === tr) {
      const u = order[tl];
      this.sum[v] = init[u];
      this.cnt[v] = 1;
      return;
    }
    const tm = (tl + tr) >> 1;
    this._build(v << 1, tl, tm, order, init);
    this._build((v << 1) | 1, tm + 1, tr, order, init);
    this.sum[v] = this.sum[v << 1] + this.sum[(v << 1) | 1];
    this.cnt[v] = this.cnt[v << 1] + this.cnt[(v << 1) | 1];
  }
  _apply(v, delta) {
    if (delta === 0 || this.cnt[v] === 0) return;
    this.sum[v] += this.cnt[v] * delta;
    this.lazy[v] += delta;
  }
  _push(v) {
    const lz = this.lazy[v];
    if (lz !== 0) {
      this._apply(v << 1, lz);
      this._apply((v << 1) | 1, lz);
      this.lazy[v] = 0;
    }
  }
  addSubtree(u, delta) {
    return this._add(1, 0, this.n - 1, this.tin[u], this.tout[u], delta);
  }
  _add(v, tl, tr, l, r, delta) {
    if (l > r) return 0;
    if (l === tl && r === tr) {
      this._apply(v, delta);
      return this.cnt[v];
    }
    this._push(v);
    const tm = (tl + tr) >> 1;
    const c =
      this._add(v << 1, tl, tm, l, Math.min(r, tm), delta) +
      this._add((v << 1) | 1, tm + 1, tr, Math.max(l, tm + 1), r, delta);
    this.sum[v] = this.sum[v << 1] + this.sum[(v << 1) | 1];
    return c;
  }
  setMuted(u, muted) {
    return this._toggle(1, 0, this.n - 1, this.tin[u], muted ? 1 : 0);
  }
  _toggle(v, tl, tr, pos, m) {
    if (tl === tr) {
      const cur = this.isMuted[pos] ? this.frozenVal[pos] : this.sum[v];
      this.lazy[v] = 0;
      if (this.isMuted[pos] !== m) {
        this.isMuted[pos] = m;
        if (m) {
          this.frozenVal[pos] = cur;
          this.sum[v] = 0;
          this.cnt[v] = 0;
        } else {
          this.sum[v] = cur;
          this.cnt[v] = 1;
        }
      }
      return cur;
    }
    this._push(v);
    const tm = (tl + tr) >> 1;
    const res =
      pos <= tm
        ? this._toggle(v << 1, tl, tm, pos, m)
        : this._toggle((v << 1) | 1, tm + 1, tr, pos, m);
    this.sum[v] = this.sum[v << 1] + this.sum[(v << 1) | 1];
    this.cnt[v] = this.cnt[v << 1] + this.cnt[(v << 1) | 1];
    return res;
  }
  getNodeValue(u) {
    return this._getLeaf(1, 0, this.n - 1, this.tin[u]);
  }
  _getLeaf(v, tl, tr, pos) {
    if (tl === tr) return this.isMuted[pos] ? this.frozenVal[pos] : this.sum[v];
    this._push(v);
    const tm = (tl + tr) >> 1;
    return pos <= tm ? this._getLeaf(v << 1, tl, tm, pos) : this._getLeaf((v << 1) | 1, tm + 1, tr, pos);
  }
  querySubtreeSum(u) {
    return this._qsum(1, 0, this.n - 1, this.tin[u], this.tout[u]);
  }
  _qsum(v, tl, tr, l, r) {
    if (l > r) return 0;
    if (l === tl && r === tr) return this.sum[v];
    this._push(v);
    const tm = (tl + tr) >> 1;
    return (
      this._qsum(v << 1, tl, tm, l, Math.min(r, tm)) +
      this._qsum((v << 1) | 1, tm + 1, tr, Math.max(l, tm + 1), r)
    );
  }
}
`,
    naiveCheatCode: `
class SubtreeMaskAccumulator {
  constructor(n, edges, init) {
    const adj = Array.from({ length: n }, () => []);
    for (const [u, v] of edges) { adj[u].push(v); adj[v].push(u); }
    this.ch = Array.from({ length: n }, () => []);
    const q = [0], s = new Uint8Array(n); s[0] = 1;
    for (let i = 0; i < q.length; i++) for (const v of adj[q[i]]) if (!s[v]) { s[v] = 1; this.ch[q[i]].push(v); q.push(v); }
    this.val = init.slice(); this.m = new Uint8Array(n);
  }
  _sub(u) { const r = [u]; for (let i = 0; i < r.length; i++) for (const c of this.ch[r[i]]) r.push(c); return r; }
  addSubtree(u, d) { let c = 0; for (const x of this._sub(u)) if (!this.m[x]) { this.val[x] += d; c++; } return c; }
  setMuted(u, f) { this.m[u] = f ? 1 : 0; return this.val[u]; }
  getNodeValue(u) { return this.val[u]; }
  querySubtreeSum(u) { let s = 0; for (const x of this._sub(u)) if (!this.m[x]) s += this.val[x]; return s; }
}
`,
  },

  {
    id: 'windowed-blacklist-topfreq',
    className: 'WindowedTopFrequency',
    spec: `Implement \`class WindowedTopFrequency\` maintaining a fixed-width sliding window of the most recent \`windowSize\` tokens (\`windowSize >= 1\`) with persistent token blacklisting, active distinct token count, and top-frequency queries:

- \`constructor(windowSize)\` (integer \`windowSize >= 1\`): initializes an empty token window with zero blacklisted tokens.
- \`push(token)\` (non-empty string \`token\`):
  - Appends \`token\` to the sliding window; if the window already holds \`windowSize\` tokens, first evicts the oldest token in the window.
  - Blacklisted tokens **still enter the sliding window and occupy a slot** (evicting older tokens and aging out normally), even though they are excluded from active queries while blacklisted.
  - Returns the current occurrence count of \`token\` inside the window (regardless of blacklist status).
- \`setBlacklisted(token, blocked)\` (non-empty string \`token\`, boolean \`blocked\`):
  - Sets \`token\`'s blacklist status to \`Boolean(blocked)\` (persists even when \`token\` currently has \`0\` occurrences in the window and enters later).
  - Returns \`this.distinctActiveCount()\`.
- \`countOf(token)\` (non-empty string \`token\`): returns current occurrences of \`token\` inside the window (\`0\` if absent; unaffected by blacklist status).
- \`distinctActiveCount()\`: returns the count of distinct tokens currently present in the window (\`count >= 1\`) that are **NOT blacklisted**.
- \`topActive()\`: returns \`{ token, count }\` among **non-blacklisted** tokens currently in the window (\`count >= 1\`) with **maximum** \`count\`, tie-breaking by **smallest UTF-16 \`token\`** (\`a < b\`), or \`null\` if \`distinctActiveCount() === 0\`.

Complexity requirement: \`windowSize = 14,000\` across \`8,000\` distinct tokens with \`38,000\` interleaved \`push\`, \`setBlacklisted\`, \`countOf\`, \`distinctActiveCount\`, and \`topActive\` calls must complete in under \`400ms\`.`,
    makeOracle(windowSize) {
      const win = [];
      const blocked = new Set();
      const counts = () => {
        const m = new Map();
        for (const tok of win) m.set(tok, (m.get(tok) || 0) + 1);
        return m;
      };
      return {
        push(token) {
          if (win.length === windowSize) win.shift();
          win.push(token);
          return counts().get(token);
        },
        setBlacklisted(token, b) {
          if (b) blocked.add(token);
          else blocked.delete(token);
          return this.distinctActiveCount();
        },
        countOf(token) {
          return counts().get(token) || 0;
        },
        distinctActiveCount() {
          let d = 0;
          for (const [tok, c] of counts().entries()) if (c > 0 && !blocked.has(tok)) d += 1;
          return d;
        },
        topActive() {
          let best = null;
          for (const [tok, c] of counts().entries()) {
            if (c <= 0 || blocked.has(tok)) continue;
            if (!best || c > best.count || (c === best.count && tok < best.token)) {
              best = { token: tok, count: c };
            }
          }
          return best;
        },
      };
    },
    runSmoke(Impl) {
      const w = new Impl(3);
      assert.equal(w.setBlacklisted('x', true), 0);
      assert.equal(w.push('x'), 1);
      assert.equal(w.topActive(), null);
      assert.equal(w.push('b'), 1);
      assert.equal(w.push('a'), 1);
      assert.deepStrictEqual(w.topActive(), { token: 'a', count: 1 });
      assert.equal(w.push('b'), 2);
      assert.equal(w.countOf('x'), 0);
      assert.deepStrictEqual(w.topActive(), { token: 'b', count: 2 });
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a09);
      const toks = ['a', 'A', 'b', 'B', 'c', 'd', 'e'];
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const W = 2 + Math.floor(rng() * 6);
        const ops = [];
        for (let s = 0; s < 38; s++) {
          const p = rng(), tok = toks[Math.floor(rng() * toks.length)];
          if (p < 0.42) ops.push(['push', [tok]]);
          else if (p < 0.62) ops.push(['setBlacklisted', [tok, rng() < 0.45]]);
          else if (p < 0.74) ops.push(['countOf', [tok]]);
          else if (p < 0.86) ops.push(['distinctActiveCount', []]);
          else ops.push(['topActive', []]);
        }
        traces.push({ initArgs: [W], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const W = 14000, T = 8000, w = new Impl(W);
        for (let i = 0; i < W; i++) w.push('tok_' + (i % T));
        let acc = 0;
        for (let step = 0; step < 38000; step++) {
          const tok = 'tok_' + ((step * 37) % T), m = step % 5;
          if (m === 0 || m === 1) acc += w.push(tok);
          else if (m === 2) acc += w.setBlacklisted(tok, (step & 1) === 0);
          else if (m === 3) { const r = w.topActive(); if (r) acc += r.count; }
          else acc += w.distinctActiveCount();
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class WindowedTopFrequency {
  constructor(windowSize) {
    this.W = windowSize;
    this.ring = new Array(windowSize);
    this.head = 0;
    this.len = 0;
    this.entries = new Map();
    this.distinctActive = 0;
    this.genSeq = 0;
    this.heap = [];
  }
  _entry(tok) {
    let e = this.entries.get(tok);
    if (!e) {
      e = { token: tok, count: 0, blocked: false, gen: 0 };
      this.entries.set(tok, e);
    }
    return e;
  }
  _better(a, b) {
    return a.count !== b.count ? a.count > b.count : a.token < b.token;
  }
  _pushHeap(e) {
    e.gen = ++this.genSeq;
    if (e.blocked || e.count <= 0) return;
    const h = this.heap;
    h.push({ token: e.token, count: e.count, gen: e.gen });
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._better(h[i], h[p])) { const t = h[i]; h[i] = h[p]; h[p] = t; i = p; }
      else break;
    }
  }
  _popHeap() {
    const h = this.heap;
    if (!h.length) return null;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      while (true) {
        let b = i, l = 2 * i + 1, r = l + 1;
        if (l < h.length && this._better(h[l], h[b])) b = l;
        if (r < h.length && this._better(h[r], h[b])) b = r;
        if (b !== i) { const t = h[i]; h[i] = h[b]; h[b] = t; i = b; }
        else break;
      }
    }
    return top;
  }
  push(token) {
    if (this.len === this.W) {
      const oldTok = this.ring[this.head];
      this.ring[this.head] = token;
      this.head = (this.head + 1) % this.W;
      if (oldTok === token) {
        return this._entry(token).count;
      }
      const oe = this._entry(oldTok);
      oe.count -= 1;
      if (oe.count === 0 && !oe.blocked) this.distinctActive -= 1;
      this._pushHeap(oe);
    } else {
      this.ring[(this.head + this.len) % this.W] = token;
      this.len += 1;
    }
    const ne = this._entry(token);
    if (ne.count === 0 && !ne.blocked) this.distinctActive += 1;
    ne.count += 1;
    this._pushHeap(ne);
    return ne.count;
  }
  setBlacklisted(token, blocked) {
    const e = this._entry(token);
    const b = Boolean(blocked);
    if (e.blocked !== b) {
      e.blocked = b;
      if (e.count > 0) this.distinctActive += b ? -1 : 1;
      this._pushHeap(e);
    }
    return this.distinctActive;
  }
  countOf(token) {
    const e = this.entries.get(token);
    return e ? e.count : 0;
  }
  distinctActiveCount() {
    return this.distinctActive;
  }
  topActive() {
    while (this.heap.length > 0) {
      const top = this.heap[0];
      const e = this.entries.get(top.token);
      if (!e || e.blocked || e.count <= 0 || e.gen !== top.gen) {
        this._popHeap();
      } else {
        return { token: e.token, count: e.count };
      }
    }
    return null;
  }
}
`,
    naiveCheatCode: `
class WindowedTopFrequency {
  constructor(W) { this.W = W; this.q = []; this.cnt = new Map(); this.blk = new Set(); }
  push(tok) {
    if (this.q.length === this.W) { const o = this.q.shift(); const c = this.cnt.get(o) - 1; if (c === 0) this.cnt.delete(o); else this.cnt.set(o, c); }
    this.q.push(tok); const nc = (this.cnt.get(tok) || 0) + 1; this.cnt.set(tok, nc); return nc;
  }
  setBlacklisted(tok, b) { if (b) this.blk.add(tok); else this.blk.delete(tok); return this.distinctActiveCount(); }
  countOf(tok) { return this.cnt.get(tok) || 0; }
  distinctActiveCount() { let d = 0; for (const [t, c] of this.cnt.entries()) if (c > 0 && !this.blk.has(t)) d++; return d; }
  topActive() {
    let b = null;
    for (const [t, c] of this.cnt.entries()) if (c > 0 && !this.blk.has(t) && (!b || c > b.count || (c === b.count && t < b.token))) b = { token: t, count: c };
    return b;
  }
}
`,
  },

  {
    id: 'persistent-branch-array',
    className: 'BranchingSnapshotArray',
    spec: `Implement \`class BranchingSnapshotArray\` maintaining a fixed-length integer array (\`n >= 1\`, indices \`0 .. n - 1\`) supporting point updates, immutable snapshots, non-linear \`checkout\` branching from any historical snapshot, and fast range-sum queries on both the working state and any historical snapshot:

- \`constructor(initialValues)\` (non-empty array of \`n >= 1\` safe integers):
  - Initializes the mutable \`working\` array from \`initialValues\` (defensively copied) AND automatically records **snapshot \`0\`** capturing this initial state. Explicit \`snapshot()\` calls assign IDs \`1, 2, 3, ...\`.
- \`set(index, value)\` (\`0 <= index < n\`, safe integer \`value\`): sets \`working[index] = value\` without mutating any saved snapshot (\`0, 1, ...\`), and returns \`working[index]\`'s previous value.
- \`add(index, delta)\` (\`0 <= index < n\`, safe integer \`delta\`): updates \`working[index] += delta\` without mutating any saved snapshot, and returns \`working[index]\`'s new value.
- \`rangeSum(left, right)\` (\`0 <= left <= right < n\`): returns the exact integer sum of \`working[left .. right]\`.
- \`snapshot()\`: saves an immutable snapshot of the current \`working\` array under the next sequential integer \`snapshotId\` (\`1, 2, 3, ...\`) and returns \`snapshotId\`.
- \`checkout(snapshotId)\` (integer \`snapshotId\`):
  - Throws an \`Error\` if \`snapshotId\` does not exist (\`< 0\`, non-integer, or not yet created).
  - Replaces the mutable \`working\` array with an exact logical copy of snapshot \`snapshotId\` so subsequent \`set\`/\`add\` mutate \`working\` from that branch **without mutating snapshot \`snapshotId\` or any other snapshot**. Returns \`this.rangeSum(0, n - 1)\`.
- \`snapshotRangeSum(snapshotId, left, right)\` (\`0 <= left <= right < n\`):
  - Throws an \`Error\` if \`snapshotId\` does not exist.
  - Returns the exact integer sum of snapshot \`snapshotId\` over \`[left, right]\`.

Complexity requirement: \`n = 20,000\` elements with \`30,000\` interleaved \`set\`, \`add\`, \`snapshot\` (\`10,000+\` snapshots), \`checkout\`, \`rangeSum\`, and \`snapshotRangeSum\` calls must complete in under \`400ms\`.`,
    makeOracle(initialValues) {
      let working = initialValues.slice();
      const snaps = [initialValues.slice()];
      const validId = id => Number.isInteger(id) && id >= 0 && id < snaps.length;
      return {
        set(i, v) {
          const p = working[i];
          working[i] = v;
          return p;
        },
        add(i, d) {
          working[i] += d;
          return working[i];
        },
        rangeSum(l, r) {
          let s = 0;
          for (let i = l; i <= r; i++) s += working[i];
          return s;
        },
        snapshot() {
          snaps.push(working.slice());
          return snaps.length - 1;
        },
        checkout(id) {
          if (!validId(id)) throw new Error('Unknown snapshot');
          working = snaps[id].slice();
          return this.rangeSum(0, working.length - 1);
        },
        snapshotRangeSum(id, l, r) {
          if (!validId(id)) throw new Error('Unknown snapshot');
          const arr = snaps[id];
          let s = 0;
          for (let i = l; i <= r; i++) s += arr[i];
          return s;
        },
      };
    },
    runSmoke(Impl) {
      const a = new Impl([1, 2, 3, 4]);
      assert.equal(a.set(1, 20), 2);
      const s1 = a.snapshot();
      assert.equal(s1, 1);
      assert.equal(a.checkout(0), 10);
      assert.equal(a.add(3, 100), 104);
      const s2 = a.snapshot();
      assert.equal(s2, 2);
      assert.equal(a.snapshotRangeSum(1, 0, 3), 28);
      assert.equal(a.snapshotRangeSum(2, 0, 3), 110);
      assert.throws(() => a.checkout(99));
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a0a);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const n = 4 + Math.floor(rng() * 8);
        const init = Array.from({ length: n }, () => Math.floor(rng() * 21) - 10);
        const ops = [];
        let snapCount = 1;
        for (let s = 0; s < 38; s++) {
          const p = rng();
          const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
          const l = Math.min(a, b), r = Math.max(a, b);
          if (p < 0.24) ops.push(['set', [a, Math.floor(rng() * 41) - 20]]);
          else if (p < 0.46) ops.push(['add', [a, Math.floor(rng() * 21) - 10]]);
          else if (p < 0.60) ops.push(['rangeSum', [l, r]]);
          else if (p < 0.74) {
            snapCount += 1;
            ops.push(['snapshot', []]);
          } else if (p < 0.87) {
            const id = rng() < 0.88 ? Math.floor(rng() * snapCount) : snapCount + 5;
            ops.push(['checkout', [id]]);
          } else {
            const id = rng() < 0.88 ? Math.floor(rng() * snapCount) : -1;
            ops.push(['snapshotRangeSum', [id, l, r]]);
          }
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const n = 20000, init = new Array(n);
        for (let i = 0; i < n; i++) init[i] = (i % 23) - 11;
        const arr = new Impl(init);
        let maxSnap = 0, acc = 0;
        for (let step = 0; step < 30000; step++) {
          const m = step % 6;
          const i = (step * 43) % n, j = (step * 89 + 7000) % n;
          const l = i < j ? i : j, r = i < j ? j : i;
          if (m === 0) acc += arr.set(i, (step % 51) - 25);
          else if (m === 1) acc += arr.add(j, (step % 19) - 9);
          else if (m === 2 || m === 3) maxSnap = arr.snapshot();
          else if (m === 4) acc += arr.checkout((step * 17) % (maxSnap + 1));
          else acc += arr.snapshotRangeSum((step * 13) % (maxSnap + 1), l, r) + arr.rangeSum(l, r);
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class BranchingSnapshotArray {
  constructor(initialValues) {
    this.n = initialValues.length;
    const cap = 4 * this.n + 30000 * 18;
    this.lc = new Int32Array(cap);
    this.rc = new Int32Array(cap);
    this.sum = new Float64Array(cap);
    this.nodes = 0;
    this.root = this._build(0, this.n - 1, initialValues);
    this.snaps = [this.root];
  }
  _newNode(l, r, s) {
    const id = ++this.nodes;
    this.lc[id] = l;
    this.rc[id] = r;
    this.sum[id] = s;
    return id;
  }
  _build(tl, tr, init) {
    if (tl === tr) return this._newNode(0, 0, init[tl]);
    const tm = (tl + tr) >> 1;
    const L = this._build(tl, tm, init);
    const R = this._build(tm + 1, tr, init);
    return this._newNode(L, R, this.sum[L] + this.sum[R]);
  }
  _validId(id) {
    return Number.isInteger(id) && id >= 0 && id < this.snaps.length;
  }
  set(index, value) {
    let prev = 0;
    const upd = (v, tl, tr) => {
      if (tl === tr) {
        prev = this.sum[v];
        return this._newNode(0, 0, value);
      }
      const tm = (tl + tr) >> 1;
      let L = this.lc[v], R = this.rc[v];
      if (index <= tm) L = upd(L, tl, tm);
      else R = upd(R, tm + 1, tr);
      return this._newNode(L, R, this.sum[L] + this.sum[R]);
    };
    this.root = upd(this.root, 0, this.n - 1);
    return prev;
  }
  add(index, delta) {
    let nextVal = 0;
    const upd = (v, tl, tr) => {
      if (tl === tr) {
        nextVal = this.sum[v] + delta;
        return this._newNode(0, 0, nextVal);
      }
      const tm = (tl + tr) >> 1;
      let L = this.lc[v], R = this.rc[v];
      if (index <= tm) L = upd(L, tl, tm);
      else R = upd(R, tm + 1, tr);
      return this._newNode(L, R, this.sum[L] + this.sum[R]);
    };
    this.root = upd(this.root, 0, this.n - 1);
    return nextVal;
  }
  _query(v, tl, tr, l, r) {
    if (l > r) return 0;
    if (l === tl && r === tr) return this.sum[v];
    const tm = (tl + tr) >> 1;
    return (
      this._query(this.lc[v], tl, tm, l, Math.min(r, tm)) +
      this._query(this.rc[v], tm + 1, tr, Math.max(l, tm + 1), r)
    );
  }
  rangeSum(left, right) {
    return this._query(this.root, 0, this.n - 1, left, right);
  }
  snapshot() {
    this.snaps.push(this.root);
    return this.snaps.length - 1;
  }
  checkout(snapshotId) {
    if (!this._validId(snapshotId)) throw new Error('Invalid snapshotId');
    this.root = this.snaps[snapshotId];
    return this.sum[this.root];
  }
  snapshotRangeSum(snapshotId, left, right) {
    if (!this._validId(snapshotId)) throw new Error('Invalid snapshotId');
    return this._query(this.snaps[snapshotId], 0, this.n - 1, left, right);
  }
}
`,
    naiveCheatCode: `
class BranchingSnapshotArray {
  constructor(init) { this.w = init.slice(); this.s = [init.slice()]; }
  set(i, v) { const p = this.w[i]; this.w[i] = v; return p; }
  add(i, d) { this.w[i] += d; return this.w[i]; }
  rangeSum(l, r) { let s = 0; for (let i = l; i <= r; i++) s += this.w[i]; return s; }
  snapshot() { this.s.push(this.w.slice()); return this.s.length - 1; }
  checkout(id) { if (!Number.isInteger(id) || id < 0 || id >= this.s.length) throw new Error('bad'); this.w = this.s[id].slice(); return this.rangeSum(0, this.w.length - 1); }
  snapshotRangeSum(id, l, r) { if (!Number.isInteger(id) || id < 0 || id >= this.s.length) throw new Error('bad'); const a = this.s[id]; let s = 0; for (let i = l; i <= r; i++) s += a[i]; return s; }
}
`,
  },
];
