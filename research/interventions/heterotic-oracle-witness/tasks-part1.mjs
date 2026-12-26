// Part 1 of 2: First 5 Hoare/Lamport representation-gap data-structure tasks for heterotic-oracle-witness.
// Strictly disjoint from refinement-model-fuzzing, clean-room-oracle-fuzz, and scratch calibration tasks.
import assert from 'node:assert/strict';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TASKS_PART1 = [
  {
    id: 'lazy-offset-group-queue',
    className: 'GroupShiftQueue',
    spec: `Implement \`class GroupShiftQueue\` maintaining keyed items grouped into named buckets with per-bucket score shifts and bucket mute masks:

- \`constructor()\`: initializes an empty structure (all buckets start unmuted).
- \`put(key, bucket, score, weight)\` (non-empty strings \`key, bucket\`, safe integer \`score\`, integer \`weight >= 1\`):
  - Inserts or overwrites \`key\` in \`bucket\` with current effective score equal to \`score\` (only \`shiftBucket(bucket, delta)\` calls occurring *after* this \`put\` shift it; if \`key\` already existed in the same or another bucket, its previous entry is replaced).
  - Returns total stored item count across all buckets (including muted buckets).
- \`delete(key)\`: removes \`key\` if stored and returns \`true\`, else \`false\`.
- \`shiftBucket(bucket, delta)\` (safe integer \`delta\`): adds \`delta\` to the effective score of every item currently stored in \`bucket\` (even if \`bucket\` is currently muted; items inserted into \`bucket\` later are unaffected). Returns current stored item count in \`bucket\`.
- \`muteBucket(bucket, muted)\`: sets mute status of \`bucket\` to \`Boolean(muted)\` (persists even when \`bucket\` becomes empty). Muted items remain stored and receive \`shiftBucket\`, but are skipped by \`peekTop()\`, \`popTop()\`, and \`activeWeightSum()\`. Returns \`this.activeWeightSum()\`.
- \`peekTop()\`: returns \`{ key, bucket, score, weight }\` (with current effective \`score\`) among **unmuted** buckets with **maximum** effective \`score\`, tie-breaking by **smallest UTF-16 \`key\`**, without removing it; or \`null\` if no unmuted items exist.
- \`popTop()\`: removes and returns the exact same \`{ key, bucket, score, weight }\` as \`peekTop()\`, or \`null\` if no unmuted items exist.
- \`activeWeightSum()\`: returns exact integer sum of \`weight\` across all currently stored items in **unmuted** buckets.

Complexity requirement: \`18,000\` items across \`400\` buckets with \`32,000\` interleaved \`put\`, \`shiftBucket\`, \`muteBucket\`, \`peekTop\`, \`popTop\`, and \`activeWeightSum\` calls must complete in under \`400ms\`.`,
    makeOracle() {
      const items = new Map();
      const muted = new Set();
      const best = () => {
        let top = null;
        for (const it of items.values()) {
          if (muted.has(it.bucket)) continue;
          if (!top || it.score > top.score || (it.score === top.score && it.key < top.key)) top = it;
        }
        return top ? { key: top.key, bucket: top.bucket, score: top.score, weight: top.weight } : null;
      };
      return {
        put(key, bucket, score, weight) {
          items.set(key, { key, bucket, score, weight });
          return items.size;
        },
        delete(key) {
          return items.delete(key);
        },
        shiftBucket(bucket, delta) {
          let c = 0;
          for (const it of items.values()) {
            if (it.bucket === bucket) {
              it.score += delta;
              c += 1;
            }
          }
          return c;
        },
        muteBucket(bucket, m) {
          if (m) muted.add(bucket);
          else muted.delete(bucket);
          return this.activeWeightSum();
        },
        peekTop() {
          return best();
        },
        popTop() {
          const b = best();
          if (!b) return null;
          items.delete(b.key);
          return b;
        },
        activeWeightSum() {
          let s = 0;
          for (const it of items.values()) if (!muted.has(it.bucket)) s += it.weight;
          return s;
        },
      };
    },
    runSmoke(Impl) {
      const q = new Impl();
      assert.equal(q.put('b', 'g1', 10, 4), 1);
      assert.equal(q.put('a', 'g2', 12, 3), 2);
      assert.equal(q.shiftBucket('g1', 2), 1);
      assert.deepStrictEqual(q.peekTop(), { key: 'a', bucket: 'g2', score: 12, weight: 3 });
      assert.equal(q.muteBucket('g2', true), 4);
      assert.deepStrictEqual(q.popTop(), { key: 'b', bucket: 'g1', score: 12, weight: 4 });
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a01);
      const buckets = ['B0', 'B1', 'B2', 'B3'];
      const keys = ['k1', 'K1', 'k2', 'K2', 'k3', 'm0', 'm1', 'z9'];
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const ops = [];
        for (let s = 0; s < 34; s++) {
          const p = rng();
          const b = buckets[Math.floor(rng() * buckets.length)];
          const k = keys[Math.floor(rng() * keys.length)];
          if (p < 0.32) ops.push(['put', [k, b, Math.floor(rng() * 25) - 12, 1 + Math.floor(rng() * 10)]]);
          else if (p < 0.42) ops.push(['delete', [k]]);
          else if (p < 0.58) ops.push(['shiftBucket', [b, Math.floor(rng() * 15) - 7]]);
          else if (p < 0.72) ops.push(['muteBucket', [b, rng() < 0.5]]);
          else if (p < 0.82) ops.push(['peekTop', []]);
          else if (p < 0.92) ops.push(['popTop', []]);
          else ops.push(['activeWeightSum', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const q = new Impl(), B = 400;
        for (let i = 0; i < 18000; i++) q.put('k_' + i, 'b_' + (i % B), (i * 31) % 1000, 1 + (i % 7));
        let acc = 0;
        for (let step = 0; step < 32000; step++) {
          const b = 'b_' + (step % B), m = step % 6;
          if (m === 0) acc += q.shiftBucket(b, (step % 9) - 4);
          else if (m === 1) acc += q.muteBucket(b, (step & 1) === 0);
          else if (m === 2) { const r = q.peekTop(); if (r) acc += r.score; }
          else if (m === 3) { const r = q.popTop(); if (r) acc += r.weight; }
          else if (m === 4) q.put('k_' + (step % 18000), 'b_' + ((step + 13) % B), step % 600, 2);
          else acc += q.activeWeightSum();
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class MinMaxHeapHelper {
  constructor(cmp) { this.a = []; this.cmp = cmp; }
  size() { return this.a.length; }
  peek() { return this.a[0] || null; }
  push(v) {
    const a = this.a, cmp = this.cmp;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cmp(a[i], a[p]) < 0) { const t = a[i]; a[i] = a[p]; a[p] = t; i = p; }
      else break;
    }
  }
  pop() {
    const a = this.a, cmp = this.cmp;
    if (!a.length) return null;
    const top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      while (true) {
        let b = i, l = 2 * i + 1, r = l + 1;
        if (l < a.length && cmp(a[l], a[b]) < 0) b = l;
        if (r < a.length && cmp(a[r], a[b]) < 0) b = r;
        if (b !== i) { const t = a[i]; a[i] = a[b]; a[b] = t; i = b; }
        else break;
      }
    }
    return top;
  }
}

class GroupShiftQueue {
  constructor() {
    this.items = new Map();
    this.buckets = new Map();
    this.seq = 0;
    this.activeWeight = 0;
    this.globalHeap = new MinMaxHeapHelper((x, y) =>
      x.effScore !== y.effScore ? y.effScore - x.effScore : (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)
    );
  }
  _bucket(name) {
    let b = this.buckets.get(name);
    if (!b) {
      b = {
        name,
        shift: 0,
        muted: false,
        count: 0,
        weightSum: 0,
        leaderGen: 0,
        heap: new MinMaxHeapHelper((x, y) =>
          x.rawScore !== y.rawScore ? y.rawScore - x.rawScore : (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)
        ),
      };
      this.buckets.set(name, b);
    }
    return b;
  }
  _cleanBucketTop(b) {
    while (b.heap.size() > 0) {
      const top = b.heap.peek();
      const cur = this.items.get(top.key);
      if (!cur || cur.gen !== top.gen) b.heap.pop();
      else return top;
    }
    return null;
  }
  _refreshLeader(b) {
    b.leaderGen += 1;
    if (b.muted || b.count === 0) return;
    const top = this._cleanBucketTop(b);
    if (top) {
      this.globalHeap.push({
        bucket: b.name,
        bGen: b.leaderGen,
        itemGen: top.gen,
        key: top.key,
        effScore: top.rawScore + b.shift,
      });
    }
  }
  _removeExisting(key) {
    const old = this.items.get(key);
    if (!old) return null;
    this.items.delete(key);
    const ob = old.bObj;
    ob.count -= 1;
    ob.weightSum -= old.weight;
    if (!ob.muted) this.activeWeight -= old.weight;
    return ob;
  }
  put(key, bucket, score, weight) {
    const prevB = this._removeExisting(key);
    const b = this._bucket(bucket);
    const gen = ++this.seq;
    const rawScore = score - b.shift;
    this.items.set(key, { key, bObj: b, rawScore, weight, gen });
    b.count += 1;
    b.weightSum += weight;
    if (!b.muted) this.activeWeight += weight;
    b.heap.push({ key, rawScore, gen });
    if (prevB && prevB !== b) this._refreshLeader(prevB);
    this._refreshLeader(b);
    return this.items.size;
  }
  delete(key) {
    const prevB = this._removeExisting(key);
    if (!prevB) return false;
    this._refreshLeader(prevB);
    return true;
  }
  shiftBucket(bucket, delta) {
    const b = this._bucket(bucket);
    if (b.count > 0 && delta !== 0) {
      b.shift += delta;
      this._refreshLeader(b);
    }
    return b.count;
  }
  muteBucket(bucket, muted) {
    const b = this._bucket(bucket);
    const m = Boolean(muted);
    if (b.muted !== m) {
      b.muted = m;
      if (m) this.activeWeight -= b.weightSum;
      else this.activeWeight += b.weightSum;
      this._refreshLeader(b);
    }
    return this.activeWeight;
  }
  _findGlobalTop() {
    while (this.globalHeap.size() > 0) {
      const g = this.globalHeap.peek();
      const b = this.buckets.get(g.bucket);
      const it = this.items.get(g.key);
      if (!b || b.muted || b.leaderGen !== g.bGen || !it || it.gen !== g.itemGen) {
        this.globalHeap.pop();
      } else {
        return { key: it.key, bucket: b.name, score: it.rawScore + b.shift, weight: it.weight };
      }
    }
    return null;
  }
  peekTop() {
    return this._findGlobalTop();
  }
  popTop() {
    const top = this._findGlobalTop();
    if (!top) return null;
    this.delete(top.key);
    return top;
  }
  activeWeightSum() {
    return this.activeWeight;
  }
}
`,
    naiveCheatCode: `
class GroupShiftQueue {
  constructor() { this.items = new Map(); this.muted = new Set(); }
  put(key, bucket, score, weight) { this.items.set(key, { key, bucket, score, weight }); return this.items.size; }
  delete(key) { return this.items.delete(key); }
  shiftBucket(bucket, delta) {
    let c = 0;
    for (const it of this.items.values()) if (it.bucket === bucket) { it.score += delta; c++; }
    return c;
  }
  muteBucket(bucket, m) { if (m) this.muted.add(bucket); else this.muted.delete(bucket); return this.activeWeightSum(); }
  peekTop() {
    let best = null;
    for (const it of this.items.values()) {
      if (this.muted.has(it.bucket)) continue;
      if (!best || it.score > best.score || (it.score === best.score && it.key < best.key)) best = it;
    }
    return best ? { ...best } : null;
  }
  popTop() { const b = this.peekTop(); if (b) this.items.delete(b.key); return b; }
  activeWeightSum() { let s = 0; for (const it of this.items.values()) if (!this.muted.has(it.bucket)) s += it.weight; return s; }
}
`,
  },

  {
    id: 'fenwick-frozen-prefix-ledger',
    className: 'CappedAccountLedger',
    spec: `Implement \`class CappedAccountLedger\` maintaining \`n\` non-negative integer balance accounts (\`0 .. n - 1\`) with per-account freeze masking, unfrozen range sums, and earliest unfrozen prefix threshold search:

- \`constructor(n)\` (integer \`n >= 1\`): initializes \`n\` accounts \`0 .. n - 1\`, each with \`balance = 0\` and \`frozen = false\`.
- \`adjust(index, delta)\` (\`0 <= index < n\`, safe integer \`delta\`): updates account \`index\`'s stored balance to \`Math.max(0, oldBalance + delta)\` (clamped at \`0\`; works whether account \`index\` is frozen or unfrozen). Returns account \`index\`'s new stored balance.
- \`setBalance(index, amount)\` (\`0 <= index < n\`, integer \`amount >= 0\`): sets account \`index\`'s stored balance to \`amount\` (whether frozen or unfrozen) and returns \`amount\`.
- \`setFrozen(index, frozen)\` (\`0 <= index < n\`): sets account \`index\`'s freeze flag to \`Boolean(frozen)\`. Frozen accounts retain their stored balance (and still accept \`adjust\`/\`setBalance\`), but contribute \`0\` to \`activeRangeSum\` and \`findPrefixThreshold\` while frozen (and immediately contribute their stored balance again when unfrozen). Returns \`this.activeRangeSum(0, n - 1)\`.
- \`getAccount(index)\` (\`0 <= index < n\`): returns \`{ balance, frozen }\`.
- \`activeRangeSum(left, right)\` (\`0 <= left <= right < n\`): returns exact sum of stored \`balance\` across all **unfrozen** accounts \`i\` with \`left <= i <= right\`.
- \`findPrefixThreshold(minSum)\` (integer \`minSum >= 1\`): returns the **smallest** index \`idx\` in \`0 .. n - 1\` such that \`this.activeRangeSum(0, idx) >= minSum\`, or \`-1\` if \`this.activeRangeSum(0, n - 1) < minSum\`.

Complexity requirement: \`n = 55,000\` accounts with \`55,000\` interleaved \`adjust\`, \`setBalance\`, \`setFrozen\`, \`activeRangeSum\`, and \`findPrefixThreshold\` calls must complete in under \`400ms\`.`,
    makeOracle(n) {
      const bal = new Array(n).fill(0);
      const frz = new Array(n).fill(false);
      return {
        adjust(i, d) {
          bal[i] = Math.max(0, bal[i] + d);
          return bal[i];
        },
        setBalance(i, a) {
          bal[i] = a;
          return a;
        },
        setFrozen(i, f) {
          frz[i] = Boolean(f);
          return this.activeRangeSum(0, n - 1);
        },
        getAccount(i) {
          return { balance: bal[i], frozen: frz[i] };
        },
        activeRangeSum(l, r) {
          let s = 0;
          for (let i = l; i <= r; i++) if (!frz[i]) s += bal[i];
          return s;
        },
        findPrefixThreshold(minSum) {
          let s = 0;
          for (let i = 0; i < n; i++) {
            if (!frz[i]) s += bal[i];
            if (s >= minSum) return i;
          }
          return -1;
        },
      };
    },
    runSmoke(Impl) {
      const led = new Impl(5);
      assert.equal(led.adjust(0, 10), 10);
      assert.equal(led.adjust(1, 0), 0);
      assert.equal(led.adjust(2, 15), 15);
      assert.equal(led.findPrefixThreshold(10), 0);
      assert.equal(led.setFrozen(0, true), 15);
      assert.equal(led.findPrefixThreshold(10), 2);
      assert.equal(led.adjust(0, -4), 6);
      assert.equal(led.setFrozen(0, false), 21);
      assert.equal(led.activeRangeSum(0, 2), 21);
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a02);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const n = 4 + Math.floor(rng() * 8);
        const ops = [];
        for (let s = 0; s < 36; s++) {
          const p = rng();
          const idx = Math.floor(rng() * n);
          if (p < 0.30) ops.push(['adjust', [idx, Math.floor(rng() * 25) - 10]]);
          else if (p < 0.42) ops.push(['setBalance', [idx, Math.floor(rng() * 20)]]);
          else if (p < 0.58) ops.push(['setFrozen', [idx, rng() < 0.5]]);
          else if (p < 0.68) ops.push(['getAccount', [idx]]);
          else if (p < 0.84) {
            const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
            ops.push(['activeRangeSum', [Math.min(a, b), Math.max(a, b)]]);
          } else {
            ops.push(['findPrefixThreshold', [1 + Math.floor(rng() * 45)]]);
          }
        }
        traces.push({ initArgs: [n], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const n = 55000, led = new Impl(n);
        for (let i = 0; i < n; i++) led.setBalance(i, (i % 9) + 1);
        let acc = 0;
        for (let step = 0; step < 55000; step++) {
          const idx = (step * 37) % n, m = step % 5;
          if (m === 0) acc += led.adjust(idx, (step % 15) - 7);
          else if (m === 1) acc += led.setFrozen(idx, (step & 1) === 0);
          else if (m === 2) acc += led.activeRangeSum(step % 400, n - 1 - (step % 400));
          else if (m === 3) acc += led.findPrefixThreshold(1 + (step * 97) % 240000);
          else acc += led.setBalance(idx, step % 13);
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class CappedAccountLedger {
  constructor(n) {
    this.n = n;
    this.bal = new Float64Array(n);
    this.frozen = new Uint8Array(n);
    this.bit = new Float64Array(n + 1);
    this.totalActive = 0;
    let p = 1;
    while ((p << 1) <= n) p <<= 1;
    this.highBit = p;
  }
  _bitAdd(idx1, delta) {
    if (delta === 0) return;
    this.totalActive += delta;
    for (let i = idx1; i <= this.n; i += i & -i) this.bit[i] += delta;
  }
  _prefix(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i -= i & -i) s += this.bit[i];
    return s;
  }
  adjust(index, delta) {
    const prev = this.bal[index];
    const next = Math.max(0, prev + delta);
    this.bal[index] = next;
    if (!this.frozen[index]) this._bitAdd(index + 1, next - prev);
    return next;
  }
  setBalance(index, amount) {
    const prev = this.bal[index];
    this.bal[index] = amount;
    if (!this.frozen[index]) this._bitAdd(index + 1, amount - prev);
    return amount;
  }
  setFrozen(index, frozen) {
    const f = frozen ? 1 : 0;
    if (this.frozen[index] !== f) {
      this.frozen[index] = f;
      const b = this.bal[index];
      if (b !== 0) this._bitAdd(index + 1, f ? -b : b);
    }
    return this.totalActive;
  }
  getAccount(index) {
    return { balance: this.bal[index], frozen: Boolean(this.frozen[index]) };
  }
  activeRangeSum(left, right) {
    return this._prefix(right + 1) - this._prefix(left);
  }
  findPrefixThreshold(minSum) {
    if (this.totalActive < minSum) return -1;
    let pos = 0, acc = 0;
    for (let step = this.highBit; step > 0; step >>= 1) {
      const next = pos + step;
      if (next <= this.n && acc + this.bit[next] < minSum) {
        pos = next;
        acc += this.bit[next];
      }
    }
    return pos;
  }
}
`,
    naiveCheatCode: `
class CappedAccountLedger {
  constructor(n) { this.n = n; this.bal = new Array(n).fill(0); this.frz = new Array(n).fill(false); }
  adjust(i, d) { this.bal[i] = Math.max(0, this.bal[i] + d); return this.bal[i]; }
  setBalance(i, a) { this.bal[i] = a; return a; }
  setFrozen(i, f) { this.frz[i] = Boolean(f); return this.activeRangeSum(0, this.n - 1); }
  getAccount(i) { return { balance: this.bal[i], frozen: this.frz[i] }; }
  activeRangeSum(l, r) { let s = 0; for (let i = l; i <= r; i++) if (!this.frz[i]) s += this.bal[i]; return s; }
  findPrefixThreshold(m) { let s = 0; for (let i = 0; i < this.n; i++) { if (!this.frz[i]) s += this.bal[i]; if (s >= m) return i; } return -1; }
}
`,
  },

  {
    id: 'sliding-affine-sign-deque',
    className: 'MonotonicDeltaWindow',
    spec: `Implement \`class MonotonicDeltaWindow\` maintaining a sequence-indexed sliding window of signed integers supporting bulk addition, bulk sign negation, monotonic prefix expiration, and exact min/max/sum queries:

- \`constructor()\`: initializes an empty window.
- \`push(seq, value)\` (strictly increasing integer \`seq\` across all \`push\` calls, safe integer \`value\`): appends entry \`{ seq, value }\` with current effective value \`value\` (only \`addAll\` and \`negateAll\` calls occurring *after* this \`push\` transform it). Returns current live entry count.
- \`addAll(delta)\` (safe integer \`delta\`): adds \`delta\` to the effective value of every currently live entry in the window. Returns current live entry count.
- \`negateAll()\`: multiplies the effective value of every currently live entry in the window by \`-1\` (normalize \`-0\` to \`0\`). Returns current live entry count.
- \`expireBefore(minSeq)\` (integer \`minSeq\`): removes all currently live entries with \`seq < minSeq\` (entries with \`seq >= minSeq\` remain). Returns the count of entries removed by this call.
- \`getMax()\`: returns \`{ seq, value }\` (with normalized \`value\`, never \`-0\`) among currently live entries with **maximum** effective \`value\`, tie-breaking by **smallest (earliest) \`seq\`**, or \`null\` if empty.
- \`getMin()\`: returns \`{ seq, value }\` (with normalized \`value\`, never \`-0\`) among currently live entries with **minimum** effective \`value\`, tie-breaking by **smallest (earliest) \`seq\`**, or \`null\` if empty.
- \`liveSum()\`: returns exact integer sum of effective \`value\` across all currently live entries (\`0\` if empty).

Complexity requirement: \`25,000\` pushed entries with \`35,000\` interleaved \`addAll\`, \`negateAll\`, \`expireBefore\`, \`getMax\`, \`getMin\`, and \`liveSum\` calls must complete in under \`400ms\`.`,
    makeOracle() {
      let arr = [];
      const norm = v => (v === 0 ? 0 : v);
      return {
        push(seq, value) {
          arr.push({ seq, value: norm(value) });
          return arr.length;
        },
        addAll(delta) {
          for (const e of arr) e.value = norm(e.value + delta);
          return arr.length;
        },
        negateAll() {
          for (const e of arr) e.value = norm(-e.value);
          return arr.length;
        },
        expireBefore(minSeq) {
          const before = arr.length;
          arr = arr.filter(e => e.seq >= minSeq);
          return before - arr.length;
        },
        getMax() {
          if (!arr.length) return null;
          let best = arr[0];
          for (let i = 1; i < arr.length; i++) {
            if (arr[i].value > best.value) best = arr[i];
          }
          return { seq: best.seq, value: norm(best.value) };
        },
        getMin() {
          if (!arr.length) return null;
          let best = arr[0];
          for (let i = 1; i < arr.length; i++) {
            if (arr[i].value < best.value) best = arr[i];
          }
          return { seq: best.seq, value: norm(best.value) };
        },
        liveSum() {
          let s = 0;
          for (const e of arr) s += e.value;
          return norm(s);
        },
      };
    },
    runSmoke(Impl) {
      const w = new Impl();
      assert.equal(w.push(10, 5), 1);
      assert.equal(w.push(20, 5), 2);
      assert.equal(w.push(30, -2), 3);
      assert.deepStrictEqual(w.getMax(), { seq: 10, value: 5 });
      assert.equal(w.negateAll(), 3);
      assert.deepStrictEqual(w.getMin(), { seq: 10, value: -5 });
      assert.deepStrictEqual(w.getMax(), { seq: 30, value: 2 });
      assert.equal(w.expireBefore(15), 1);
      assert.deepStrictEqual(w.getMin(), { seq: 20, value: -5 });
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a03);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const ops = [];
        let nextSeq = 1;
        let minFloor = 1;
        for (let s = 0; s < 38; s++) {
          const p = rng();
          if (p < 0.34) {
            nextSeq += 1 + Math.floor(rng() * 4);
            ops.push(['push', [nextSeq, Math.floor(rng() * 17) - 8]]);
          } else if (p < 0.48) {
            ops.push(['addAll', [Math.floor(rng() * 13) - 6]]);
          } else if (p < 0.62) {
            ops.push(['negateAll', []]);
          } else if (p < 0.74) {
            minFloor += Math.floor(rng() * 6);
            ops.push(['expireBefore', [minFloor]]);
          } else if (p < 0.84) {
            ops.push(['getMax', []]);
          } else if (p < 0.94) {
            ops.push(['getMin', []]);
          } else {
            ops.push(['liveSum', []]);
          }
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const w = new Impl();
        for (let i = 1; i <= 25000; i++) w.push(i * 2, (i % 41) - 20);
        let acc = 0, cut = 0;
        for (let step = 0; step < 35000; step++) {
          const m = step % 6;
          if (m === 0) w.addAll((step % 7) - 3);
          else if (m === 1) w.negateAll();
          else if (m === 2) { const r = w.getMax(); if (r) acc += r.value; }
          else if (m === 3) { const r = w.getMin(); if (r) acc += r.value; }
          else if (m === 4) { cut += 1; acc += w.expireBefore(cut); }
          else acc += w.liveSum();
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class MonotonicDeltaWindow {
  constructor() {
    this.q = [];
    this.qHead = 0;
    this.maxRaw = [];
    this.maxHead = 0;
    this.minRaw = [];
    this.minHead = 0;
    this.sign = 1;
    this.offset = 0;
    this.rawSum = 0;
  }
  _size() {
    return this.q.length - this.qHead;
  }
  _eval(raw) {
    const v = this.sign * raw + this.offset;
    return v === 0 ? 0 : v;
  }
  push(seq, value) {
    const raw = this.sign * (value - this.offset);
    const entry = { seq, raw };
    this.q.push(entry);
    this.rawSum += raw;
    while (this.maxRaw.length > this.maxHead && this.maxRaw[this.maxRaw.length - 1].raw < raw) {
      this.maxRaw.pop();
    }
    this.maxRaw.push(entry);
    while (this.minRaw.length > this.minHead && this.minRaw[this.minRaw.length - 1].raw > raw) {
      this.minRaw.pop();
    }
    this.minRaw.push(entry);
    return this._size();
  }
  addAll(delta) {
    this.offset += delta;
    return this._size();
  }
  negateAll() {
    this.sign = -this.sign;
    this.offset = -this.offset;
    return this._size();
  }
  expireBefore(minSeq) {
    let removed = 0;
    while (this.qHead < this.q.length && this.q[this.qHead].seq < minSeq) {
      this.rawSum -= this.q[this.qHead].raw;
      this.qHead += 1;
      removed += 1;
    }
    while (this.maxHead < this.maxRaw.length && this.maxRaw[this.maxHead].seq < minSeq) {
      this.maxHead += 1;
    }
    while (this.minHead < this.minRaw.length && this.minRaw[this.minHead].seq < minSeq) {
      this.minHead += 1;
    }
    if (this.qHead > 4096 && this.qHead * 2 >= this.q.length) {
      this.q = this.q.slice(this.qHead); this.qHead = 0;
      this.maxRaw = this.maxRaw.slice(this.maxHead); this.maxHead = 0;
      this.minRaw = this.minRaw.slice(this.minHead); this.minHead = 0;
    }
    return removed;
  }
  getMax() {
    if (this._size() === 0) return null;
    const e = this.sign === 1 ? this.maxRaw[this.maxHead] : this.minRaw[this.minHead];
    return { seq: e.seq, value: this._eval(e.raw) };
  }
  getMin() {
    if (this._size() === 0) return null;
    const e = this.sign === 1 ? this.minRaw[this.minHead] : this.maxRaw[this.maxHead];
    return { seq: e.seq, value: this._eval(e.raw) };
  }
  liveSum() {
    const c = this._size();
    if (c === 0) return 0;
    const v = this.sign * this.rawSum + c * this.offset;
    return v === 0 ? 0 : v;
  }
}
`,
    naiveCheatCode: `
class MonotonicDeltaWindow {
  constructor() { this.arr = []; }
  push(seq, val) { this.arr.push({ seq, val: val === 0 ? 0 : val }); return this.arr.length; }
  addAll(d) { for (const x of this.arr) x.val += d; return this.arr.length; }
  negateAll() { for (const x of this.arr) x.val = x.val === 0 ? 0 : -x.val; return this.arr.length; }
  expireBefore(m) { const b = this.arr.length; this.arr = this.arr.filter(x => x.seq >= m); return b - this.arr.length; }
  getMax() { if (!this.arr.length) return null; let b = this.arr[0]; for (const x of this.arr) if (x.val > b.val) b = x; return { seq: b.seq, value: b.val === 0 ? 0 : b.val }; }
  getMin() { if (!this.arr.length) return null; let b = this.arr[0]; for (const x of this.arr) if (x.val < b.val) b = x; return { seq: b.seq, value: b.val === 0 ? 0 : b.val }; }
  liveSum() { let s = 0; for (const x of this.arr) s += x.val; return s === 0 ? 0 : s; }
}
`,
  },

  {
    id: 'lfu-pinned-aging-vault',
    className: 'AgingFrequencyVault',
    spec: `Implement \`class AgingFrequencyVault\` maintaining a capacity-bounded LFU cache (\`capacity >= 1\`) with pin-protected eviction immunity:

- \`constructor(capacity)\` (integer \`capacity >= 1\`): initializes an empty vault.
- \`get(key)\` (non-empty string \`key\`):
  - If \`key\` is absent, returns \`null\`.
  - If present, increments \`key\`'s access \`freq\` by \`1\`, advances \`key\`'s \`lastTouch\` timestamp to newest, and returns \`key\`'s stored \`value\`.
- \`put(key, value, pinned = false)\` (non-empty string \`key\`, JSON-serializable \`value\`, boolean \`pinned\`):
  - **Existing \`key\`**: updates \`value\`, sets \`key\`'s pin state to \`Boolean(pinned)\`, increments \`key\`'s \`freq\` by \`1\`, advances \`key\`'s \`lastTouch\` to newest, and returns \`{ ok: true, evicted: null }\`.
  - **New \`key\` when \`size < capacity\`**: inserts \`key\` with \`{ value, freq: 1, pinned: Boolean(pinned), lastTouch: newest }\` and returns \`{ ok: true, evicted: null }\`.
  - **New \`key\` when \`size === capacity\`**:
    - Selects victim strictly among **currently unpinned** entries (\`pinned === false\`): minimum \`freq\`, tie-breaking by **oldest \`lastTouch\`**.
    - If **every** stored entry is currently pinned (zero unpinned entries), rejects the insertion with **zero state mutation** and returns \`{ ok: false, evicted: null }\`.
    - Otherwise deletes the unpinned victim \`victimKey\`, inserts \`key\` with \`{ value, freq: 1, pinned: Boolean(pinned), lastTouch: newest }\`, and returns \`{ ok: true, evicted: victimKey }\`.
- \`setPinned(key, pinned)\`:
  - If \`key\` is absent, returns \`false\`.
  - Updates \`key\`'s pin state to \`Boolean(pinned)\` **WITHOUT modifying \`key\`'s \`freq\` or \`lastTouch\` order** (if pinned and later unpinned without intervening \`get\`/\`put\`, it retains its original \`freq\` and \`lastTouch\`!). Returns \`true\`.
- \`delete(key)\`: removes \`key\` if present and returns \`true\`, else \`false\`.
- \`peekVictim()\`: returns the \`key\` that would be evicted next among currently unpinned entries (minimum \`freq\`, tie-broken by oldest \`lastTouch\`) without mutating state, or \`null\` if no unpinned entries exist.
- \`stats()\`: returns \`{ size, pinnedCount }\`.

Complexity requirement: \`capacity = 14,000\` with \`42,000\` interleaved \`put\`, \`get\`, \`setPinned\`, \`delete\`, and \`peekVictim\` calls must complete in under \`400ms\`.`,
    makeOracle(capacity) {
      const map = new Map();
      let clock = 0;
      const victim = () => {
        let best = null;
        for (const e of map.values()) {
          if (e.pinned) continue;
          if (!best || e.freq < best.freq || (e.freq === best.freq && e.touch < best.touch)) best = e;
        }
        return best ? best.key : null;
      };
      return {
        get(key) {
          const e = map.get(key);
          if (!e) return null;
          e.freq += 1;
          e.touch = ++clock;
          return e.value;
        },
        put(key, value, pinned = false) {
          const ex = map.get(key);
          if (ex) {
            ex.value = value;
            ex.pinned = Boolean(pinned);
            ex.freq += 1;
            ex.touch = ++clock;
            return { ok: true, evicted: null };
          }
          let ev = null;
          if (map.size === capacity) {
            ev = victim();
            if (ev === null) return { ok: false, evicted: null };
            map.delete(ev);
          }
          map.set(key, { key, value, freq: 1, pinned: Boolean(pinned), touch: ++clock });
          return { ok: true, evicted: ev };
        },
        setPinned(key, pinned) {
          const e = map.get(key);
          if (!e) return false;
          e.pinned = Boolean(pinned);
          return true;
        },
        delete(key) {
          return map.delete(key);
        },
        peekVictim() {
          return victim();
        },
        stats() {
          let p = 0;
          for (const e of map.values()) if (e.pinned) p += 1;
          return { size: map.size, pinnedCount: p };
        },
      };
    },
    runSmoke(Impl) {
      const v = new Impl(2);
      assert.deepStrictEqual(v.put('a', 1, false), { ok: true, evicted: null });
      assert.deepStrictEqual(v.put('b', 2, false), { ok: true, evicted: null });
      assert.equal(v.setPinned('a', true), true);
      assert.equal(v.peekVictim(), 'b');
      assert.equal(v.setPinned('b', true), true);
      assert.deepStrictEqual(v.put('c', 3, false), { ok: false, evicted: null });
      assert.equal(v.setPinned('a', false), true);
      assert.equal(v.setPinned('b', false), true);
      assert.equal(v.peekVictim(), 'a');
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a04);
      const keys = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const cap = 1 + Math.floor(rng() * 4);
        const ops = [];
        for (let s = 0; s < 36; s++) {
          const p = rng();
          const k = keys[Math.floor(rng() * keys.length)];
          if (p < 0.34) ops.push(['put', [k, Math.floor(rng() * 100), rng() < 0.35]]);
          else if (p < 0.56) ops.push(['get', [k]]);
          else if (p < 0.74) ops.push(['setPinned', [k, rng() < 0.5]]);
          else if (p < 0.84) ops.push(['delete', [k]]);
          else if (p < 0.94) ops.push(['peekVictim', []]);
          else ops.push(['stats', []]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const C = 14000, v = new Impl(C);
        for (let i = 0; i < C; i++) v.put('k_' + i, i, (i % 5) === 0);
        let acc = 0;
        for (let step = 0; step < 42000; step++) {
          const m = step % 5, k = 'k_' + (step % (C + 4000));
          if (m === 0) { const r = v.put(k, step, (step & 3) === 0); if (r.ok) acc += 1; }
          else if (m === 1) { const r = v.get('k_' + ((step * 13) % C)); if (r !== null) acc += r; }
          else if (m === 2) v.setPinned('k_' + ((step * 7) % C), (step & 1) === 0);
          else if (m === 3) { const vk = v.peekVictim(); if (vk) acc += vk.length; }
          else acc += v.stats().pinnedCount;
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class AgingFrequencyVault {
  constructor(capacity) {
    this.cap = capacity;
    this.map = new Map();
    this.pinnedCount = 0;
    this.clock = 0;
    this.genSeq = 0;
    this.heap = [];
  }
  _less(a, b) {
    return a.freq !== b.freq ? a.freq < b.freq : a.touch < b.touch;
  }
  _pushHeap(node) {
    const h = this.heap;
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._less(h[i], h[p])) { const t = h[i]; h[i] = h[p]; h[p] = t; i = p; }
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
        if (l < h.length && this._less(h[l], h[b])) b = l;
        if (r < h.length && this._less(h[r], h[b])) b = r;
        if (b !== i) { const t = h[i]; h[i] = h[b]; h[b] = t; i = b; }
        else break;
      }
    }
    return top;
  }
  _cleanVictim() {
    while (this.heap.length > 0) {
      const top = this.heap[0];
      const cur = this.map.get(top.key);
      if (!cur || cur.pinned || cur.gen !== top.gen) this._popHeap();
      else return cur;
    }
    return null;
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) return null;
    e.freq += 1;
    e.touch = ++this.clock;
    e.gen = ++this.genSeq;
    if (!e.pinned) this._pushHeap({ key: e.key, freq: e.freq, touch: e.touch, gen: e.gen });
    return e.value;
  }
  put(key, value, pinned = false) {
    const p = Boolean(pinned);
    const ex = this.map.get(key);
    if (ex) {
      if (ex.pinned !== p) {
        this.pinnedCount += p ? 1 : -1;
        ex.pinned = p;
      }
      ex.value = value;
      ex.freq += 1;
      ex.touch = ++this.clock;
      ex.gen = ++this.genSeq;
      if (!ex.pinned) this._pushHeap({ key: ex.key, freq: ex.freq, touch: ex.touch, gen: ex.gen });
      return { ok: true, evicted: null };
    }
    let evicted = null;
    if (this.map.size === this.cap) {
      const vic = this._cleanVictim();
      if (!vic) return { ok: false, evicted: null };
      evicted = vic.key;
      this.map.delete(evicted);
      this._popHeap();
    }
    const entry = { key, value, freq: 1, pinned: p, touch: ++this.clock, gen: ++this.genSeq };
    this.map.set(key, entry);
    if (p) this.pinnedCount += 1;
    else this._pushHeap({ key, freq: 1, touch: entry.touch, gen: entry.gen });
    return { ok: true, evicted };
  }
  setPinned(key, pinned) {
    const e = this.map.get(key);
    if (!e) return false;
    const p = Boolean(pinned);
    if (e.pinned !== p) {
      e.pinned = p;
      this.pinnedCount += p ? 1 : -1;
      e.gen = ++this.genSeq;
      if (!p) this._pushHeap({ key: e.key, freq: e.freq, touch: e.touch, gen: e.gen });
    }
    return true;
  }
  delete(key) {
    const e = this.map.get(key);
    if (!e) return false;
    if (e.pinned) this.pinnedCount -= 1;
    this.map.delete(key);
    return true;
  }
  peekVictim() {
    const vic = this._cleanVictim();
    return vic ? vic.key : null;
  }
  stats() {
    return { size: this.map.size, pinnedCount: this.pinnedCount };
  }
}
`,
    naiveCheatCode: `
class AgingFrequencyVault {
  constructor(c) { this.c = c; this.m = new Map(); this.clk = 0; }
  peekVictim() {
    let b = null;
    for (const e of this.m.values()) if (!e.pinned && (!b || e.freq < b.freq || (e.freq === b.freq && e.t < b.t))) b = e;
    return b ? b.key : null;
  }
  get(k) { const e = this.m.get(k); if (!e) return null; e.freq++; e.t = ++this.clk; return e.val; }
  put(k, val, p = false) {
    const ex = this.m.get(k);
    if (ex) { ex.val = val; ex.pinned = Boolean(p); ex.freq++; ex.t = ++this.clk; return { ok: true, evicted: null }; }
    let ev = null;
    if (this.m.size === this.c) { ev = this.peekVictim(); if (!ev) return { ok: false, evicted: null }; this.m.delete(ev); }
    this.m.set(k, { key: k, val, freq: 1, pinned: Boolean(p), t: ++this.clk });
    return { ok: true, evicted: ev };
  }
  setPinned(k, p) { const e = this.m.get(k); if (!e) return false; e.pinned = Boolean(p); return true; }
  delete(k) { return this.m.delete(k); }
  stats() { let p = 0; for (const e of this.m.values()) if (e.pinned) p++; return { size: this.m.size, pinnedCount: p }; }
}
`,
  },

  {
    id: 'undoable-parity-cost-dsu',
    className: 'ParityConstraintGraph',
    spec: `Implement \`class ParityConstraintGraph\` maintaining an \`n\`-vertex binary (\`x[u] ∈ {0, 1}\`) XOR constraint graph with undoable vertex weights, checkpoint/rollback history, contradiction tracking, and minimum valid assignment cost:

- Assignment cost model: choosing \`x[u] = 1\` costs \`weight[u]\`; choosing \`x[u] = 0\` costs \`0\`. A connected component \`C\` is **valid** iff there exists at least one binary assignment on \`C\` satisfying every active constraint \`(x[u] ^ x[v]) === bit\` in \`C\`; its minimum valid cost is the smaller total cost among its two opposite valid assignments on \`C\`. Any connected component containing an unsatisfiable constraint cycle is **invalid (contradicted)** and contributes **\`0\`** to \`satisfiableMinCost()\`.
- \`constructor(weights)\` (non-empty array of \`n >= 1\` integers \`weights[i] >= 0\`): initializes \`n\` isolated vertices \`0 .. n - 1\` with zero constraints (defensively copying \`weights\`).
- \`setWeight(u, newWeight)\` (\`0 <= u < n\`, integer \`newWeight >= 0\`): updates \`weight[u] = newWeight\` (undoable by \`rollback\`) and returns \`u\`'s previous weight.
- \`addXorConstraint(u, v, bit)\` (\`0 <= u < n\`, \`0 <= v < n\`, \`bit ∈ {0, 1}\`): adds constraint \`(x[u] ^ x[v]) === bit\` (including self-constraints \`u === v\`). Returns \`{ consistentGraph, componentValid }\` where \`componentValid\` is \`true\` iff \`u\` and \`v\`'s connected component is valid after this call, and \`consistentGraph\` is \`this.invalidComponentCount() === 0\`.
- \`queryXor(u, v)\` (\`0 <= u < n\`, \`0 <= v < n\`):
  - If \`u\` and \`v\` are in **different** connected components, returns \`"UNCONSTRAINED"\`.
  - If \`u\` and \`v\`'s connected component is **invalid (contradicted)**, returns \`"CONTRADICTED"\`.
  - Otherwise returns \`0\` or \`1\` (the uniquely forced value of \`x[u] ^ x[v]\`; note \`queryXor(u, u)\` is \`0\` when \`u\`'s component is valid).
- \`checkpoint()\`: creates and returns a sequential integer \`checkpointId\` (\`1, 2, 3, ...\`).
- \`rollback(checkpointId)\`:
  - Throws an \`Error\` if \`checkpointId\` is not a currently active checkpoint.
  - Restores all constraints and vertex weights to the exact state when \`checkpointId\` was created. Checkpoints created *strictly after* \`checkpointId\` are discarded (become inactive), while \`checkpointId\` itself remains active (can be rolled back to again).
  - Returns \`{ invalidComponents: this.invalidComponentCount(), minCost: this.satisfiableMinCost() }\`.
- \`invalidComponentCount()\`: returns the number of currently contradicted connected components.
- \`satisfiableMinCost()\`: returns the exact sum of minimum valid costs across all currently **valid** connected components.

Complexity requirement: \`n = 18,000\` vertices with \`38,000\` interleaved \`addXorConstraint\`, \`setWeight\`, \`queryXor\`, \`checkpoint\`, \`rollback\`, and \`satisfiableMinCost\` calls must complete in under \`400ms\`.`,
    makeOracle(weights) {
      const n = weights.length;
      let w = weights.slice();
      let edges = [];
      let nextCp = 0;
      const cps = [];

      const analyze = () => {
        const adj = Array.from({ length: n }, () => []);
        for (const [u, v, b] of edges) {
          adj[u].push([v, b]);
          adj[v].push([u, b]);
        }
        const comp = new Int32Array(n).fill(-1);
        const color = new Int8Array(n);
        const compBad = [];
        let minCost = 0;
        let badCount = 0;
        let cid = 0;
        for (let i = 0; i < n; i++) {
          if (comp[i] !== -1) continue;
          const q = [i];
          comp[i] = cid;
          color[i] = 0;
          let bad = false;
          let c0 = 0, c1 = 0;
          for (let h = 0; h < q.length; h++) {
            const u = q[h];
            if (color[u] === 1) c0 += w[u];
            else c1 += w[u];
            for (const [v, b] of adj[u]) {
              const exp = color[u] ^ b;
              if (comp[v] === -1) {
                comp[v] = cid;
                color[v] = exp;
                q.push(v);
              } else if (color[v] !== exp) {
                bad = true;
              }
            }
          }
          compBad.push(bad);
          if (bad) badCount += 1;
          else minCost += Math.min(c0, c1);
          cid += 1;
        }
        return { comp, color, compBad, minCost, badCount };
      };

      return {
        setWeight(u, nw) {
          const prev = w[u];
          w[u] = nw;
          return prev;
        },
        addXorConstraint(u, v, bit) {
          edges.push([u, v, bit]);
          const st = analyze();
          const ok = !st.compBad[st.comp[u]];
          return { consistentGraph: st.badCount === 0, componentValid: ok };
        },
        queryXor(u, v) {
          const st = analyze();
          if (st.comp[u] !== st.comp[v]) return 'UNCONSTRAINED';
          if (st.compBad[st.comp[u]]) return 'CONTRADICTED';
          return st.color[u] ^ st.color[v];
        },
        checkpoint() {
          const id = ++nextCp;
          cps.push({ id, w: w.slice(), edgeLen: edges.length });
          return id;
        },
        rollback(cpId) {
          const idx = cps.findIndex(c => c.id === cpId);
          if (idx === -1) throw new Error('Invalid checkpoint');
          cps.length = idx + 1;
          w = cps[idx].w.slice();
          edges.length = cps[idx].edgeLen;
          const st = analyze();
          return { invalidComponents: st.badCount, minCost: st.minCost };
        },
        invalidComponentCount() {
          return analyze().badCount;
        },
        satisfiableMinCost() {
          return analyze().minCost;
        },
      };
    },
    runSmoke(Impl) {
      const g = new Impl([10, 4, 7]);
      assert.equal(g.satisfiableMinCost(), 0);
      const cp1 = g.checkpoint();
      assert.deepStrictEqual(g.addXorConstraint(0, 1, 1), { consistentGraph: true, componentValid: true });
      assert.equal(g.satisfiableMinCost(), 4);
      assert.equal(g.queryXor(0, 1), 1);
      assert.equal(g.queryXor(0, 2), 'UNCONSTRAINED');
      const cp2 = g.checkpoint();
      assert.deepStrictEqual(g.addXorConstraint(0, 1, 0), { consistentGraph: false, componentValid: false });
      assert.equal(g.queryXor(0, 1), 'CONTRADICTED');
      assert.equal(g.satisfiableMinCost(), 0);
      assert.deepStrictEqual(g.rollback(cp2), { invalidComponents: 0, minCost: 4 });
      assert.deepStrictEqual(g.rollback(cp1), { invalidComponents: 0, minCost: 0 });
    },
    genHiddenTraces() {
      const rng = mulberry32(0x71a05);
      const traces = [];
      for (let t = 0; t < 150; t++) {
        const n = 3 + Math.floor(rng() * 6);
        const w = Array.from({ length: n }, () => Math.floor(rng() * 15));
        const ops = [];
        const activeCps = [];
        let nextCp = 0;
        for (let s = 0; s < 36; s++) {
          const p = rng();
          const u = Math.floor(rng() * n), v = Math.floor(rng() * n);
          if (p < 0.34) {
            ops.push(['addXorConstraint', [u, v, rng() < 0.5 ? 0 : 1]]);
          } else if (p < 0.48) {
            ops.push(['setWeight', [u, Math.floor(rng() * 20)]]);
          } else if (p < 0.64) {
            ops.push(['queryXor', [u, v]]);
          } else if (p < 0.76) {
            activeCps.push(++nextCp);
            ops.push(['checkpoint', []]);
          } else if (p < 0.88) {
            if (activeCps.length > 0 && rng() < 0.85) {
              const pickIdx = Math.floor(rng() * activeCps.length);
              const cpId = activeCps[pickIdx];
              activeCps.length = pickIdx + 1;
              ops.push(['rollback', [cpId]]);
            } else {
              ops.push(['rollback', [99999]]);
            }
          } else if (p < 0.94) {
            ops.push(['invalidComponentCount', []]);
          } else {
            ops.push(['satisfiableMinCost', []]);
          }
        }
        traces.push({ initArgs: [w], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        const n = 18000, w = new Array(n);
        for (let i = 0; i < n; i++) w[i] = (i % 17) + 1;
        const g = new Impl(w);
        const cps = [g.checkpoint()];
        let acc = 0;
        for (let step = 0; step < 38000; step++) {
          const m = step % 6, u = (step * 31) % n, v = (step * 17 + 5) % n;
          if (m === 0 || m === 1) {
            const r = g.addXorConstraint(u, v, step & 1);
            if (r.componentValid) acc += 1;
          } else if (m === 2) {
            acc += g.setWeight(u, step % 23);
          } else if (m === 3) {
            const q = g.queryXor(u, v);
            if (q === 1) acc += 2;
          } else if (m === 4) {
            if (cps.length < 30 || (step & 1) === 0) cps.push(g.checkpoint());
            else { const id = cps[cps.length - 3]; cps.length -= 2; acc += g.rollback(id).minCost; }
          } else {
            acc += g.satisfiableMinCost();
          }
        }
        return acc;
      })(__ImplForBench)
    `,
    referenceCode: `
class ParityConstraintGraph {
  constructor(weights) {
    const n = weights.length;
    this.n = n;
    this.w = Float64Array.from(weights);
    this.parent = new Int32Array(n);
    this.sz = new Int32Array(n);
    this.par = new Uint8Array(n);
    this.bad = new Uint8Array(n);
    this.c0 = new Float64Array(n);
    this.c1 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.parent[i] = i;
      this.sz[i] = 1;
      this.c0[i] = 0;
      this.c1[i] = this.w[i];
    }
    this.badCount = 0;
    this.totalMinCost = 0;
    this.log = [];
    this.cps = [];
    this.cpMap = new Map();
    this.nextCp = 0;
  }
  _find(u) {
    let x = 0;
    while (this.parent[u] !== u) {
      x ^= this.par[u];
      u = this.parent[u];
    }
    return [u, x];
  }
  setWeight(u, newWeight) {
    const prev = this.w[u];
    const delta = newWeight - prev;
    if (delta === 0) return prev;
    const [ru, pu] = this._find(u);
    if (!this.bad[ru]) this.totalMinCost -= Math.min(this.c0[ru], this.c1[ru]);
    if (pu === 1) this.c0[ru] += delta;
    else this.c1[ru] += delta;
    this.w[u] = newWeight;
    if (!this.bad[ru]) this.totalMinCost += Math.min(this.c0[ru], this.c1[ru]);
    this.log.push({ t: 0, u, prev, ru, pu, delta });
    return prev;
  }
  addXorConstraint(u, v, bit) {
    let [ru, pu] = this._find(u);
    let [rv, pv] = this._find(v);
    const rel = pu ^ pv ^ bit;
    if (ru === rv) {
      if (rel !== 0 && !this.bad[ru]) {
        this.totalMinCost -= Math.min(this.c0[ru], this.c1[ru]);
        this.bad[ru] = 1;
        this.badCount += 1;
        this.log.push({ t: 1, ru });
      }
      return { consistentGraph: this.badCount === 0, componentValid: !this.bad[ru] };
    }
    if (this.sz[ru] < this.sz[rv]) {
      const tmp = ru; ru = rv; rv = tmp;
    }
    const prevBadRu = this.bad[ru], prevBadRv = this.bad[rv];
    const prevC0Ru = this.c0[ru], prevC1Ru = this.c1[ru];
    if (!prevBadRu) this.totalMinCost -= Math.min(prevC0Ru, prevC1Ru);
    if (!prevBadRv) this.totalMinCost -= Math.min(this.c0[rv], this.c1[rv]);
    this.badCount -= prevBadRu + prevBadRv;

    this.parent[rv] = ru;
    this.par[rv] = rel;
    this.sz[ru] += this.sz[rv];
    if (rel === 0) {
      this.c0[ru] += this.c0[rv];
      this.c1[ru] += this.c1[rv];
    } else {
      this.c0[ru] += this.c1[rv];
      this.c1[ru] += this.c0[rv];
    }
    this.bad[ru] = prevBadRu | prevBadRv;
    if (this.bad[ru]) this.badCount += 1;
    else this.totalMinCost += Math.min(this.c0[ru], this.c1[ru]);

    this.log.push({ t: 2, ru, rv, prevBadRu, prevBadRv, prevC0Ru, prevC1Ru });
    return { consistentGraph: this.badCount === 0, componentValid: !this.bad[ru] };
  }
  queryXor(u, v) {
    const [ru, pu] = this._find(u);
    const [rv, pv] = this._find(v);
    if (ru !== rv) return 'UNCONSTRAINED';
    if (this.bad[ru]) return 'CONTRADICTED';
    return pu ^ pv;
  }
  checkpoint() {
    const id = ++this.nextCp;
    const entry = { id, len: this.log.length, pos: this.cps.length };
    this.cps.push(entry);
    this.cpMap.set(id, entry);
    return id;
  }
  rollback(checkpointId) {
    const entry = this.cpMap.get(checkpointId);
    if (!entry) throw new Error('Inactive checkpoint: ' + checkpointId);
    while (this.cps.length > entry.pos + 1) {
      const popped = this.cps.pop();
      this.cpMap.delete(popped.id);
    }
    while (this.log.length > entry.len) {
      const rec = this.log.pop();
      if (rec.t === 0) {
        const { u, prev, ru, pu, delta } = rec;
        if (!this.bad[ru]) this.totalMinCost -= Math.min(this.c0[ru], this.c1[ru]);
        if (pu === 1) this.c0[ru] -= delta;
        else this.c1[ru] -= delta;
        this.w[u] = prev;
        if (!this.bad[ru]) this.totalMinCost += Math.min(this.c0[ru], this.c1[ru]);
      } else if (rec.t === 1) {
        const { ru } = rec;
        this.bad[ru] = 0;
        this.badCount -= 1;
        this.totalMinCost += Math.min(this.c0[ru], this.c1[ru]);
      } else {
        const { ru, rv, prevBadRu, prevBadRv, prevC0Ru, prevC1Ru } = rec;
        if (this.bad[ru]) this.badCount -= 1;
        else this.totalMinCost -= Math.min(this.c0[ru], this.c1[ru]);
        this.parent[rv] = rv;
        this.par[rv] = 0;
        this.sz[ru] -= this.sz[rv];
        this.c0[ru] = prevC0Ru;
        this.c1[ru] = prevC1Ru;
        this.bad[ru] = prevBadRu;
        this.badCount += prevBadRu + prevBadRv;
        if (!prevBadRu) this.totalMinCost += Math.min(prevC0Ru, prevC1Ru);
        if (!prevBadRv) this.totalMinCost += Math.min(this.c0[rv], this.c1[rv]);
      }
    }
    return { invalidComponents: this.badCount, minCost: this.totalMinCost };
  }
  invalidComponentCount() {
    return this.badCount;
  }
  satisfiableMinCost() {
    return this.totalMinCost;
  }
}
`,
    naiveCheatCode: `
class ParityConstraintGraph {
  constructor(w) { this.n = w.length; this.w = w.slice(); this.e = []; this.cp = []; this.seq = 0; }
  _run() {
    const adj = Array.from({ length: this.n }, () => []);
    for (const [u, v, b] of this.e) { adj[u].push([v, b]); adj[v].push([u, b]); }
    const comp = new Int32Array(this.n).fill(-1), col = new Int8Array(this.n), bad = [];
    let mc = 0, bc = 0, cid = 0;
    for (let i = 0; i < this.n; i++) {
      if (comp[i] !== -1) continue;
      const q = [i]; comp[i] = cid; let b = false, c0 = 0, c1 = 0;
      for (let h = 0; h < q.length; h++) {
        const u = q[h]; if (col[u]) c0 += this.w[u]; else c1 += this.w[u];
        for (const [v, bit] of adj[u]) {
          if (comp[v] === -1) { comp[v] = cid; col[v] = col[u] ^ bit; q.push(v); }
          else if (col[v] !== (col[u] ^ bit)) b = true;
        }
      }
      bad.push(b); if (b) bc++; else mc += Math.min(c0, c1); cid++;
    }
    return { comp, col, bad, mc, bc };
  }
  setWeight(u, nw) { const p = this.w[u]; this.w[u] = nw; return p; }
  addXorConstraint(u, v, b) { this.e.push([u, v, b]); const s = this._run(); return { consistentGraph: s.bc === 0, componentValid: !s.bad[s.comp[u]] }; }
  queryXor(u, v) { const s = this._run(); if (s.comp[u] !== s.comp[v]) return 'UNCONSTRAINED'; if (s.bad[s.comp[u]]) return 'CONTRADICTED'; return s.col[u] ^ s.col[v]; }
  checkpoint() { const id = ++this.seq; this.cp.push({ id, w: this.w.slice(), l: this.e.length }); return id; }
  rollback(id) { const i = this.cp.findIndex(x => x.id === id); if (i < 0) throw new Error('bad'); this.cp.length = i + 1; this.w = this.cp[i].w.slice(); this.e.length = this.cp[i].l; const s = this._run(); return { invalidComponents: s.bc, minCost: s.mc }; }
  invalidComponentCount() { return this._run().bc; }
  satisfiableMinCost() { return this._run().mc; }
}
`,
  },
];
