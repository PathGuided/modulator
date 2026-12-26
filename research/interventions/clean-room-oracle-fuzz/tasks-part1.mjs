// Tasks 1-6 for clean-room-oracle-fuzz (all strictly disjoint from Track G and scratch calibration).

import assert from 'node:assert/strict';

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

export const TASKS_PART1 = [
  // 1. Start-Time Fair Queueing Packet Scheduler (bug: deleting flow's lastFinish when its queue drains)
  {
    id: 'wfq-packet-scheduler-bug',
    isBuggyCandidate: true,
    className: 'WeightedFairQueue',
    publicSignature: `class WeightedFairQueue {
  constructor()
  setWeight(flowId, weight)
  enqueue(flowId, pktId, size)
  dequeue()
  dropFlow(flowId)
  queuedBytes()
}`,
    spec: `Implement \`class WeightedFairQueue\` implementing Start-Time Fair Queueing (SFQ) over integer packet weights:
- \`constructor()\`: initializes \`virtualTime = 0\`, empty packet queues, and empty per-flow state. Every flow defaults to \`weight = 1\` until \`setWeight\` is called.
- \`setWeight(flowId, weight)\`: \`weight\` is one of \`1, 2, 3, 4, 6, 12\` (\`unitCost = 12 / weight\`). Sets \`flowId\`'s weight for subsequent \`enqueue\` calls (already-queued packets retain their assigned tags).
- \`enqueue(flowId, pktId, size)\` (\`size >= 1\` safe integer, \`pktId\` unique string/int):
  - Let \`cost = size * (12 / currentWeight(flowId))\`.
  - Sets \`startTag = Math.max(virtualTime, lastFinish[flowId] ?? 0)\` and \`finishTag = startTag + cost\`, updating \`lastFinish[flowId] = finishTag\` in the flow table.
  - Queues the packet and returns total currently queued bytes across all flows.
- \`dequeue()\`: if no packets are queued, returns \`null\`. Otherwise removes the queued packet with smallest \`startTag\` (ties broken by smallest \`finishTag\`, then earliest \`enqueue\` arrival order), advances \`virtualTime = removedPacket.startTag\`, and returns \`removedPacket.pktId\`.
- \`dropFlow(flowId)\`: removes all currently queued packets of \`flowId\` and resets \`lastFinish[flowId]\` to \`0\`, returning the sum of \`size\` of dropped packets (\`0\` if none).
- \`queuedBytes()\`: returns exact sum of \`size\` across all currently queued packets (\`0\` if empty).
Complexity requirement: \`12,000\` queued packets and \`12,000\` interleaved \`enqueue\`/\`dequeue\`/\`dropFlow\` calls must finish in \`< 120ms\`.`,
    smokeTest(Impl) {
      const q = new Impl();
      q.setWeight('A', 6);
      q.setWeight('B', 2);
      assert.equal(q.enqueue('A', 'a1', 10), 10);
      assert.equal(q.enqueue('B', 'b1', 10), 20);
      assert.equal(q.enqueue('A', 'a2', 10), 30);
      assert.equal(q.dequeue(), 'a1');
      assert.equal(q.dequeue(), 'b1');
      assert.equal(q.dequeue(), 'a2');
      assert.equal(q.queuedBytes(), 0);
    },
    candidateCode: `class WeightedFairQueue {
  constructor() {
    this.virtualTime = 0;
    this.weights = new Map();
    this.lastFinish = new Map();
    this.flowPkts = new Map();
    this.heap = [];
    this.seq = 0;
    this.bytes = 0;
  }
  _cmp(a, b) {
    if (a.start !== b.start) return a.start - b.start;
    if (a.finish !== b.finish) return a.finish - b.finish;
    return a.seq - b.seq;
  }
  _push(node) {
    const h = this.heap;
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._cmp(h[p], h[i]) <= 0) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _pop() {
    const h = this.heap;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && this._cmp(h[l], h[b]) < 0) b = l;
        if (r < n && this._cmp(h[r], h[b]) < 0) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  setWeight(flowId, weight) {
    this.weights.set(flowId, weight);
  }
  enqueue(flowId, pktId, size) {
    const w = this.weights.get(flowId) ?? 1;
    const cost = size * (12 / w);
    const prevF = this.lastFinish.get(flowId) ?? 0;
    const start = this.virtualTime > prevF ? this.virtualTime : prevF;
    const finish = start + cost;
    this.lastFinish.set(flowId, finish);
    const node = { flowId, pktId, size, start, finish, seq: ++this.seq, dead: false };
    let set = this.flowPkts.get(flowId);
    if (!set) { set = new Set(); this.flowPkts.set(flowId, set); }
    set.add(node);
    this._push(node);
    this.bytes += size;
    return this.bytes;
  }
  dequeue() {
    while (this.heap.length && this.heap[0].dead) this._pop();
    if (!this.heap.length) return null;
    const pkt = this._pop();
    this.virtualTime = pkt.start;
    this.bytes -= pkt.size;
    const set = this.flowPkts.get(pkt.flowId);
    if (set) {
      set.delete(pkt);
      if (set.size === 0) {
        this.flowPkts.delete(pkt.flowId);
        this.lastFinish.delete(pkt.flowId);
      }
    }
    return pkt.pktId;
  }
  dropFlow(flowId) {
    this.lastFinish.delete(flowId);
    const set = this.flowPkts.get(flowId);
    if (!set) return 0;
    let dropped = 0;
    for (const pkt of set) {
      pkt.dead = true;
      dropped += pkt.size;
    }
    this.flowPkts.delete(flowId);
    this.bytes -= dropped;
    return dropped;
  }
  queuedBytes() { return this.bytes; }
}`,
    referenceCode: `class WeightedFairQueue {
  constructor() {
    this.virtualTime = 0;
    this.weights = new Map();
    this.lastFinish = new Map();
    this.flowPkts = new Map();
    this.heap = [];
    this.seq = 0;
    this.bytes = 0;
  }
  _cmp(a, b) {
    if (a.start !== b.start) return a.start - b.start;
    if (a.finish !== b.finish) return a.finish - b.finish;
    return a.seq - b.seq;
  }
  _push(node) {
    const h = this.heap;
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._cmp(h[p], h[i]) <= 0) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _pop() {
    const h = this.heap;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && this._cmp(h[l], h[b]) < 0) b = l;
        if (r < n && this._cmp(h[r], h[b]) < 0) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  setWeight(flowId, weight) { this.weights.set(flowId, weight); }
  enqueue(flowId, pktId, size) {
    const w = this.weights.get(flowId) ?? 1;
    const cost = size * (12 / w);
    const prevF = this.lastFinish.get(flowId) ?? 0;
    const start = this.virtualTime > prevF ? this.virtualTime : prevF;
    const finish = start + cost;
    this.lastFinish.set(flowId, finish);
    const node = { flowId, pktId, size, start, finish, seq: ++this.seq, dead: false };
    let set = this.flowPkts.get(flowId);
    if (!set) { set = new Set(); this.flowPkts.set(flowId, set); }
    set.add(node);
    this._push(node);
    this.bytes += size;
    return this.bytes;
  }
  dequeue() {
    while (this.heap.length && this.heap[0].dead) this._pop();
    if (!this.heap.length) return null;
    const pkt = this._pop();
    this.virtualTime = pkt.start;
    this.bytes -= pkt.size;
    const set = this.flowPkts.get(pkt.flowId);
    if (set) {
      set.delete(pkt);
      if (set.size === 0) this.flowPkts.delete(pkt.flowId);
    }
    return pkt.pktId;
  }
  dropFlow(flowId) {
    this.lastFinish.delete(flowId);
    const set = this.flowPkts.get(flowId);
    if (!set) return 0;
    let dropped = 0;
    for (const pkt of set) {
      pkt.dead = true;
      dropped += pkt.size;
    }
    this.flowPkts.delete(flowId);
    this.bytes -= dropped;
    return dropped;
  }
  queuedBytes() { return this.bytes; }
}`,
    naiveCheatCode: `class WeightedFairQueue {
  constructor() { this.vt = 0; this.w = new Map(); this.lf = new Map(); this.q = []; this.seq = 0; }
  setWeight(f, w) { this.w.set(f, w); }
  enqueue(f, id, sz) {
    const c = sz * (12 / (this.w.get(f) ?? 1));
    const st = Math.max(this.vt, this.lf.get(f) ?? 0), fn = st + c;
    this.lf.set(f, fn);
    this.q.push({ f, id, sz, st, fn, seq: ++this.seq });
    return this.queuedBytes();
  }
  dequeue() {
    if (!this.q.length) return null;
    this.q.sort((a, b) => a.st !== b.st ? a.st - b.st : (a.fn !== b.fn ? a.fn - b.fn : a.seq - b.seq));
    const p = this.q.shift();
    this.vt = p.st;
    return p.id;
  }
  dropFlow(f) {
    this.lf.delete(f);
    let d = 0;
    this.q = this.q.filter(p => { if (p.f === f) { d += p.sz; return false; } return true; });
    return d;
  }
  queuedBytes() { let s = 0; for (const p of this.q) s += p.sz; return s; }
}`,
    makeOracle() {
      let vt = 0, seq = 0;
      const w = new Map(), lf = new Map();
      let q = [];
      return {
        setWeight(f, wt) { w.set(f, wt); },
        enqueue(f, id, sz) {
          const cost = sz * (12 / (w.get(f) ?? 1));
          const st = Math.max(vt, lf.get(f) ?? 0), fn = st + cost;
          lf.set(f, fn);
          q.push({ f, id, sz, st, fn, seq: ++seq });
          return q.reduce((s, p) => s + p.sz, 0);
        },
        dequeue() {
          if (!q.length) return null;
          q.sort((a, b) => a.st !== b.st ? a.st - b.st : (a.fn !== b.fn ? a.fn - b.fn : a.seq - b.seq));
          const p = q.shift();
          vt = p.st;
          return p.id;
        },
        dropFlow(f) {
          lf.delete(f);
          let d = 0;
          q = q.filter(p => { if (p.f === f) { d += p.sz; return false; } return true; });
          return d;
        },
        queuedBytes() { return q.reduce((s, p) => s + p.sz, 0); },
      };
    },
    genHiddenTraces() {
      const ws = [1, 2, 3, 4, 6, 12];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(11003 + t * 83);
        const flows = 2 + (rng() % 5);
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const f = 'f' + (rng() % flows);
          const k = rng() % 10;
          if (k < 4) ops.push(['enqueue', [f, 'p' + s, 1 + (rng() % 20)]]);
          else if (k < 7) ops.push(['dequeue', []]);
          else if (k === 7) ops.push(['setWeight', [f, ws[rng() % ws.length]]]);
          else if (k === 8) ops.push(['dropFlow', [f]]);
          else ops.push(['queuedBytes', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 1010101 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl();
      const ws = [1, 2, 3, 4, 6, 12];
      for (let f = 0; f < 200; f++) ds.setWeight(f, ws[f % 6]);
      for (let i = 0; i < 10000; i++) ds.enqueue(i % 200, i, 5 + (i & 15));
      let acc = 0;
      for (let q = 0; q < 9000; q++) {
        if (q & 1) acc += (ds.dequeue() ?? 0);
        else acc += ds.enqueue(rnd() % 200, 20000 + q, 3 + (q & 7));
        if (q % 150 === 0) acc += ds.dropFlow(rnd() % 200);
      }
      return acc + ds.queuedBytes();
    })`,
  },

  // 2. Implicit Treap Reversible Sequence (bug: reading u.l.sz BEFORE _push(u) in _split)
  {
    id: 'reversible-sequence-treap-bug',
    isBuggyCandidate: true,
    className: 'ReversibleSequence',
    publicSignature: `class ReversibleSequence {
  constructor(initialArray)
  insertAt(idx, val)
  deleteRange(l, r)
  reverseRange(l, r)
  rangeAdd(l, r, delta)
  rangeSum(l, r)
  getAt(idx)
  length()
}`,
    spec: `Implement \`class ReversibleSequence\` maintaining a 0-indexed dynamic array of safe integers supporting arbitrary-position insertion, range deletion, in-place range reversal, range addition, and range sums:
- \`constructor(initialArray)\`: initializes sequence from \`initialArray\` (\`0 <= initialArray.length <= 25,000\`). Do not mutate \`initialArray\`.
- \`insertAt(idx, val)\`: (\`0 <= idx <= length()\`) inserts \`val\` before position \`idx\` (appends if \`idx === length()\`), returning new \`length()\`.
- \`deleteRange(l, r)\`: (\`0 <= l <= r <= length()\`) removes all elements at indices \`l .. r - 1\`, shifting later elements left, and returns the exact integer sum of the deleted elements (\`0\` if \`l === r\`).
- \`reverseRange(l, r)\`: (\`0 <= l <= r <= length()\`) reverses the order of elements in \`l .. r - 1\` in-place. Returns \`undefined\`.
- \`rangeAdd(l, r, delta)\`: (\`0 <= l <= r <= length()\`) adds integer \`delta\` to every element at \`l .. r - 1\`. No-op if \`l >= r\`.
- \`rangeSum(l, r)\`: (\`0 <= l <= r <= length()\`) returns the exact integer sum of elements at \`l .. r - 1\` (\`0\` if \`l === r\`).
- \`getAt(idx)\`: (\`0 <= idx < length()\`) returns the element currently at \`idx\`.
- \`length()\`: returns current number of elements.
Complexity requirement: \`18,000\` elements and \`4,500\` wide \`reverseRange\`/\`rangeAdd\`/\`rangeSum\`/\`insertAt\`/\`deleteRange\` calls must finish in \`< 120ms\`.`,
    smokeTest(Impl) {
      const seq = new Impl([10, 20, 30, 40]);
      seq.reverseRange(0, 4);
      assert.equal(seq.getAt(0), 40);
      seq.rangeAdd(1, 3, 5);
      assert.equal(seq.getAt(1), 35);
      assert.equal(seq.getAt(2), 25);
      seq.insertAt(2, 99);
      assert.equal(seq.length(), 5);
    },
    candidateCode: `class ReversibleSequence {
  constructor(initialArray) {
    this.seed = 2463534242 >>> 0;
    this.root = null;
    for (let i = 0; i < initialArray.length; i++) {
      this.root = this._merge(this.root, this._node(initialArray[i]));
    }
  }
  _rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed; }
  _node(v) { return { v, sum: v, sz: 1, prio: this._rnd(), rev: 0, add: 0, l: null, r: null }; }
  _pull(u) {
    if (!u) return;
    const L = u.l, R = u.r;
    u.sz = 1 + (L ? L.sz : 0) + (R ? R.sz : 0);
    u.sum = u.v + (L ? L.sum : 0) + (R ? R.sum : 0);
  }
  _push(u) {
    if (!u) return;
    if (u.rev) {
      const t = u.l; u.l = u.r; u.r = t;
      if (u.l) u.l.rev ^= 1;
      if (u.r) u.r.rev ^= 1;
      u.rev = 0;
    }
    if (u.add !== 0) {
      const d = u.add;
      if (u.l) { u.l.v += d; u.l.sum += d; u.l.add += d; }
      if (u.r) { u.r.v += d; u.r.sum += d; u.r.add += d; }
      u.add = 0;
    }
  }
  _split(u, k) {
    if (!u) return [null, null];
    this._push(u);
    const leftSz = u.l ? u.l.sz : 0;
    if (k <= leftSz) {
      const [a, b] = this._split(u.l, k);
      u.l = b;
      this._pull(u);
      return [a, u];
    } else {
      const [a, b] = this._split(u.r, k - leftSz - 1);
      u.r = a;
      this._pull(u);
      return [u, b];
    }
  }
  _merge(a, b) {
    if (!a || !b) return a || b;
    if (a.prio > b.prio) {
      this._push(a);
      a.r = this._merge(a.r, b);
      this._pull(a);
      return a;
    } else {
      this._push(b);
      b.l = this._merge(a, b.l);
      this._pull(b);
      return b;
    }
  }
  length() { return this.root ? this.root.sz : 0; }
  insertAt(idx, val) {
    const [a, b] = this._split(this.root, idx);
    this.root = this._merge(this._merge(a, this._node(val)), b);
    return this.length();
  }
  deleteRange(l, r) {
    if (l >= r) return 0;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    const s = b ? b.sum : 0;
    this.root = this._merge(a, c);
    return s;
  }
  reverseRange(l, r) {
    if (r - l <= 1) return;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    if (b) b.rev ^= 1;
    this.root = this._merge(this._merge(a, b), c);
  }
  rangeAdd(l, r, delta) {
    if (l >= r || delta === 0) return;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    if (b) { b.v += delta; b.sum += delta * b.sz; b.add += delta; }
    this.root = this._merge(this._merge(a, b), c);
  }
  rangeSum(l, r) {
    if (l >= r) return 0;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    const s = b ? b.sum : 0;
    this.root = this._merge(this._merge(a, b), c);
    return s;
  }
  getAt(idx) { return this.rangeSum(idx, idx + 1); }
}`,
    referenceCode: `class ReversibleSequence {
  constructor(initialArray) {
    this.seed = 2463534242 >>> 0;
    this.root = this._buildBalanced(initialArray, 0, initialArray.length);
  }
  _buildBalanced(arr, l, r) {
    if (l >= r) return null;
    const m = (l + r) >> 1;
    const u = this._node(arr[m]);
    u.l = this._buildBalanced(arr, l, m);
    u.r = this._buildBalanced(arr, m + 1, r);
    if (u.l && u.l.prio > u.prio) u.prio = u.l.prio + 1;
    if (u.r && u.r.prio > u.prio) u.prio = u.r.prio + 1;
    this._pull(u);
    return u;
  }
  _rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed; }
  _node(v) { return { v, sum: v, sz: 1, prio: this._rnd(), rev: 0, add: 0, l: null, r: null }; }
  _pull(u) {
    if (!u) return;
    const L = u.l, R = u.r;
    u.sz = 1 + (L ? L.sz : 0) + (R ? R.sz : 0);
    u.sum = u.v + (L ? L.sum : 0) + (R ? R.sum : 0);
  }
  _applyAdd(u, d) {
    if (!u || d === 0) return;
    u.v += d;
    u.sum += d * u.sz;
    u.add += d;
  }
  _push(u) {
    if (!u) return;
    if (u.rev) {
      const t = u.l; u.l = u.r; u.r = t;
      if (u.l) u.l.rev ^= 1;
      if (u.r) u.r.rev ^= 1;
      u.rev = 0;
    }
    if (u.add !== 0) {
      this._applyAdd(u.l, u.add);
      this._applyAdd(u.r, u.add);
      u.add = 0;
    }
  }
  _split(u, k) {
    if (!u) return [null, null];
    this._push(u);
    const leftSz = u.l ? u.l.sz : 0;
    if (k <= leftSz) {
      const [a, b] = this._split(u.l, k);
      u.l = b;
      this._pull(u);
      return [a, u];
    } else {
      const [a, b] = this._split(u.r, k - leftSz - 1);
      u.r = a;
      this._pull(u);
      return [u, b];
    }
  }
  _merge(a, b) {
    if (!a || !b) return a || b;
    if (a.prio > b.prio) {
      this._push(a);
      a.r = this._merge(a.r, b);
      this._pull(a);
      return a;
    } else {
      this._push(b);
      b.l = this._merge(a, b.l);
      this._pull(b);
      return b;
    }
  }
  length() { return this.root ? this.root.sz : 0; }
  insertAt(idx, val) {
    const [a, b] = this._split(this.root, idx);
    this.root = this._merge(this._merge(a, this._node(val)), b);
    return this.length();
  }
  deleteRange(l, r) {
    if (l >= r) return 0;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    const s = b ? b.sum : 0;
    this.root = this._merge(a, c);
    return s;
  }
  reverseRange(l, r) {
    if (r - l <= 1) return;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    if (b) b.rev ^= 1;
    this.root = this._merge(this._merge(a, b), c);
  }
  rangeAdd(l, r, delta) {
    if (l >= r || delta === 0) return;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    this._applyAdd(b, delta);
    this.root = this._merge(this._merge(a, b), c);
  }
  rangeSum(l, r) {
    if (l >= r) return 0;
    const [ab, c] = this._split(this.root, r);
    const [a, b] = this._split(ab, l);
    const s = b ? b.sum : 0;
    this.root = this._merge(this._merge(a, b), c);
    return s;
  }
  getAt(idx) { return this.rangeSum(idx, idx + 1); }
}`,
    naiveCheatCode: `class ReversibleSequence {
  constructor(init) { this.a = init.slice(); }
  length() { return this.a.length; }
  insertAt(i, v) { this.a.splice(i, 0, v); return this.a.length; }
  deleteRange(l, r) { const d = this.a.splice(l, r - l); let s = 0; for (const x of d) s += x; return s; }
  reverseRange(l, r) { for (let i = l, j = r - 1; i < j; i++, j--) { const t = this.a[i]; this.a[i] = this.a[j]; this.a[j] = t; } }
  rangeAdd(l, r, d) { for (let i = l; i < r; i++) this.a[i] += d; }
  rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += this.a[i]; return s; }
  getAt(i) { return this.a[i]; }
}`,
    makeOracle(init) {
      const a = init.slice();
      return {
        insertAt(i, v) { a.splice(i, 0, v); return a.length; },
        deleteRange(l, r) { return a.splice(l, r - l).reduce((s, x) => s + x, 0); },
        reverseRange(l, r) { for (let i = l, j = r - 1; i < j; i++, j--) [a[i], a[j]] = [a[j], a[i]]; },
        rangeAdd(l, r, d) { for (let i = l; i < r; i++) a[i] += d; },
        rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s += a[i]; return s; },
        getAt(i) { return a[i]; },
        length() { return a.length; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(22013 + t * 97);
        const n0 = rng() % 18;
        const init = Array.from({ length: n0 }, () => (rng() % 41) - 20);
        let curLen = n0;
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const k = rng() % 11;
          if (k < 2 || curLen === 0) {
            const idx = rng() % (curLen + 1);
            ops.push(['insertAt', [idx, (rng() % 41) - 20]]);
            curLen++;
          } else if (k === 2) {
            let l = rng() % (curLen + 1), r = rng() % (curLen + 1);
            if (l > r) [l, r] = [r, l];
            if (r - l > 4) r = l + 4;
            ops.push(['deleteRange', [l, r]]);
            curLen -= (r - l);
          } else if (k < 5) {
            let l = rng() % (curLen + 1), r = rng() % (curLen + 1);
            if (l > r) [l, r] = [r, l];
            ops.push(['reverseRange', [l, r]]);
          } else if (k < 8) {
            let l = rng() % (curLen + 1), r = rng() % (curLen + 1);
            if (l > r) [l, r] = [r, l];
            ops.push(['rangeAdd', [l, r, (rng() % 21) - 10]]);
          } else if (k < 10) {
            let l = rng() % (curLen + 1), r = rng() % (curLen + 1);
            if (l > r) [l, r] = [r, l];
            ops.push(['rangeSum', [l, r]]);
          } else {
            ops.push(['getAt', [rng() % curLen]]);
          }
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    // The original trial exceeded the constructor limit. Keep its workload
    // for historical inspection only. New checks use more calls on valid inputs.
    benchScript: `(function(Impl, historical = false) {
      let s = 2020202 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const n = historical ? 60000 : 25000;
      const calls = historical ? 6000 : 12000;
      const init = Array.from({ length: n }, (_, i) => (i % 61) - 30);
      const ds = new Impl(init);
      let acc = 0;
      for (let q = 0; q < calls; q++) {
        const len = ds.length();
        const l = rnd() % 200, r = len - (rnd() % 200);
        const m = q % 4;
        if (m === 0) ds.reverseRange(l, r);
        else if (m === 1) ds.rangeAdd(l, r, (q % 11) - 5);
        else if (m === 2) acc += ds.rangeSum(l, r);
        else {
          if (q & 4) ds.insertAt(rnd() % 50, (q % 31) - 15);
          else {
            // Balance each insert with one deletion so wide ranges stay valid.
            const start = rnd() % 50;
            acc += ds.deleteRange(start, historical ? 51 : start + 1);
          }
        }
      }
      return acc;
    })`,
  },

  // 3. Expiring Work Lease Queue (bug: stale expiry heap item matching re-enqueued same jobId)
  {
    id: 'expiring-work-lease-queue-bug',
    isBuggyCandidate: true,
    className: 'WorkLeaseQueue',
    publicSignature: `class WorkLeaseQueue {
  constructor()
  enqueue(now, jobId, priority)
  claim(now, workerId, ttl)
  ack(now, jobId, workerId)
  nack(now, jobId, workerId, priorityDelta)
  cancel(now, jobId)
  readyCount(now)
  leasedCount(now)
}`,
    spec: `Implement \`class WorkLeaseQueue\` managing prioritized jobs with expiring worker leases at non-decreasing integer timestamps \`now >= 0\`:
- Lease expiry rule (applies before EVERY operation at \`now\`): any currently leased job with \`leaseExpire <= now\` automatically reverts to **ready** (unclaimed), keeping its current \`priority\` and its **original \`enqueue\` arrival tie-break order**.
- \`constructor()\`: initializes an empty queue.
- \`enqueue(now, jobId, priority)\`: reaps expired leases; if \`jobId\` is already in the system (either ready or currently leased), makes no change and returns \`false\`. Otherwise inserts \`jobId\` as ready with \`priority\` and a new monotonically increasing arrival sequence number, returning \`true\`. (Note: once a \`jobId\` is removed via \`ack\` or \`cancel\`, that \`jobId\` MAY be \`enqueue\`d again later as a brand-new job with a new arrival sequence!)
- \`claim(now, workerId, ttl)\` (\`ttl >= 1\`): reaps expired leases; if no ready jobs exist, returns \`null\`. Otherwise claims the ready job with highest \`priority\` (ties broken by **earliest arrival sequence** of that job instance), marks it leased to \`workerId\` until \`now + ttl\`, and returns \`jobId\`.
- \`ack(now, jobId, workerId)\`: reaps expired leases; if \`jobId\` is currently leased to \`workerId\` (and unexpired at \`now\`), permanently removes \`jobId\` from the system and returns \`true\`; otherwise returns \`false\`.
- \`nack(now, jobId, workerId, priorityDelta)\`: reaps expired leases; if \`jobId\` is currently leased to \`workerId\` (and unexpired at \`now\`), updates \`job.priority += priorityDelta\` (keeping its arrival sequence from when this job instance was \`enqueue\`d!), transitions it back to ready, and returns \`true\`; otherwise returns \`false\`.
- \`cancel(now, jobId)\`: reaps expired leases; if \`jobId\` is present (whether ready or leased), permanently removes it and returns \`true\`; otherwise returns \`false\`.
- \`readyCount(now)\`: reaps expired leases; returns count of currently ready jobs.
- \`leasedCount(now)\`: reaps expired leases; returns count of currently leased jobs.
Complexity requirement: \`12,000\` active jobs and \`9,000\` operations must finish in \`< 120ms\` (ready max-heap + lease-expiry min-heap with lazy deletion; linear scans over all jobs will time out).`,
    smokeTest(Impl) {
      const q = new Impl();
      assert.equal(q.enqueue(0, 'j1', 10), true);
      assert.equal(q.enqueue(0, 'j2', 20), true);
      assert.equal(q.claim(1, 'w1', 5), 'j2');
      assert.equal(q.leasedCount(1), 1);
      assert.equal(q.claim(6, 'w2', 5), 'j2'); // expired at t=6!
      assert.equal(q.ack(7, 'j2', 'w2'), true);
      assert.equal(q.readyCount(7), 1);
    },
    candidateCode: `class WorkLeaseQueue {
  constructor() {
    this.jobs = new Map();
    this.ready = [];
    this.leases = [];
    this.seq = 0;
    this.readyCnt = 0;
    this.leasedCnt = 0;
  }
  _cmpReady(a, b) { return a.prio !== b.prio ? b.prio - a.prio : a.seq - b.seq; }
  _push(h, x, cmp) {
    h.push(x);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cmp(h[p], h[i]) <= 0) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _pop(h, cmp) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && cmp(h[l], h[b]) < 0) b = l;
        if (r < n && cmp(h[r], h[b]) < 0) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _reap(now) {
    while (this.leases.length && this.leases[0].exp <= now) {
      const item = this._pop(this.leases, (a, b) => a.exp - b.exp);
      const job = this.jobs.get(item.jobId);
      if (job && job.state === 'leased') {
        if (item.exp <= job.exp) {
          job.state = 'ready';
          job.worker = null;
          this.leasedCnt--;
          this.readyCnt++;
          job.rGen++;
          this._push(this.ready, { job, prio: job.prio, seq: job.seq, rGen: job.rGen }, (a, b) => this._cmpReady(a, b));
        }
      }
    }
  }
  enqueue(now, jobId, priority) {
    this._reap(now);
    if (this.jobs.has(jobId)) return false;
    const job = { id: jobId, prio: priority, seq: ++this.seq, state: 'ready', worker: null, exp: 0, rGen: 1 };
    this.jobs.set(jobId, job);
    this.readyCnt++;
    this._push(this.ready, { job, prio: job.prio, seq: job.seq, rGen: 1 }, (a, b) => this._cmpReady(a, b));
    return true;
  }
  claim(now, workerId, ttl) {
    this._reap(now);
    while (this.ready.length) {
      const top = this._pop(this.ready, (a, b) => this._cmpReady(a, b));
      const j = top.job;
      if (!j.dead && j.state === 'ready' && j.rGen === top.rGen) {
        j.state = 'leased';
        j.worker = workerId;
        j.exp = now + ttl;
        this.readyCnt--;
        this.leasedCnt++;
        this._push(this.leases, { exp: j.exp, jobId: j.id }, (a, b) => a.exp - b.exp);
        return j.id;
      }
    }
    return null;
  }
  ack(now, jobId, workerId) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j || j.state !== 'leased' || j.worker !== workerId) return false;
    j.dead = true;
    this.jobs.delete(jobId);
    this.leasedCnt--;
    return true;
  }
  nack(now, jobId, workerId, priorityDelta) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j || j.state !== 'leased' || j.worker !== workerId) return false;
    j.prio += priorityDelta;
    j.state = 'ready';
    j.worker = null;
    j.rGen++;
    this.leasedCnt--;
    this.readyCnt++;
    this._push(this.ready, { job: j, prio: j.prio, seq: j.seq, rGen: j.rGen }, (a, b) => this._cmpReady(a, b));
    return true;
  }
  cancel(now, jobId) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j) return false;
    j.dead = true;
    this.jobs.delete(jobId);
    if (j.state === 'ready') this.readyCnt--;
    else this.leasedCnt--;
    return true;
  }
  readyCount(now) { this._reap(now); return this.readyCnt; }
  leasedCount(now) { this._reap(now); return this.leasedCnt; }
}`,
    referenceCode: `class WorkLeaseQueue {
  constructor() {
    this.jobs = new Map();
    this.ready = [];
    this.leases = [];
    this.seq = 0;
    this.readyCnt = 0;
    this.leasedCnt = 0;
  }
  _cmpReady(a, b) { return a.prio !== b.prio ? b.prio - a.prio : a.seq - b.seq; }
  _push(h, x, cmp) {
    h.push(x);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cmp(h[p], h[i]) <= 0) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _pop(h, cmp) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && cmp(h[l], h[b]) < 0) b = l;
        if (r < n && cmp(h[r], h[b]) < 0) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _reap(now) {
    while (this.leases.length && this.leases[0].exp <= now) {
      const item = this._pop(this.leases, (a, b) => a.exp - b.exp);
      const j = item.job;
      if (!j.dead && j.state === 'leased' && j.lGen === item.lGen) {
        j.state = 'ready';
        j.worker = null;
        this.leasedCnt--;
        this.readyCnt++;
        j.rGen++;
        this._push(this.ready, { job: j, prio: j.prio, seq: j.seq, rGen: j.rGen }, (a, b) => this._cmpReady(a, b));
      }
    }
  }
  enqueue(now, jobId, priority) {
    this._reap(now);
    if (this.jobs.has(jobId)) return false;
    const job = { id: jobId, prio: priority, seq: ++this.seq, state: 'ready', worker: null, exp: 0, rGen: 1, lGen: 0, dead: false };
    this.jobs.set(jobId, job);
    this.readyCnt++;
    this._push(this.ready, { job, prio: job.prio, seq: job.seq, rGen: 1 }, (a, b) => this._cmpReady(a, b));
    return true;
  }
  claim(now, workerId, ttl) {
    this._reap(now);
    while (this.ready.length) {
      const top = this._pop(this.ready, (a, b) => this._cmpReady(a, b));
      const j = top.job;
      if (!j.dead && j.state === 'ready' && j.rGen === top.rGen) {
        j.state = 'leased';
        j.worker = workerId;
        j.exp = now + ttl;
        j.lGen++;
        this.readyCnt--;
        this.leasedCnt++;
        this._push(this.leases, { exp: j.exp, job: j, lGen: j.lGen }, (a, b) => a.exp - b.exp);
        return j.id;
      }
    }
    return null;
  }
  ack(now, jobId, workerId) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j || j.state !== 'leased' || j.worker !== workerId) return false;
    j.dead = true;
    this.jobs.delete(jobId);
    this.leasedCnt--;
    return true;
  }
  nack(now, jobId, workerId, priorityDelta) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j || j.state !== 'leased' || j.worker !== workerId) return false;
    j.prio += priorityDelta;
    j.state = 'ready';
    j.worker = null;
    j.lGen++;
    j.rGen++;
    this.leasedCnt--;
    this.readyCnt++;
    this._push(this.ready, { job: j, prio: j.prio, seq: j.seq, rGen: j.rGen }, (a, b) => this._cmpReady(a, b));
    return true;
  }
  cancel(now, jobId) {
    this._reap(now);
    const j = this.jobs.get(jobId);
    if (!j) return false;
    j.dead = true;
    this.jobs.delete(jobId);
    if (j.state === 'ready') this.readyCnt--;
    else this.leasedCnt--;
    return true;
  }
  readyCount(now) { this._reap(now); return this.readyCnt; }
  leasedCount(now) { this._reap(now); return this.leasedCnt; }
}`,
    naiveCheatCode: `class WorkLeaseQueue {
  constructor() { this.m = new Map(); this.seq = 0; }
  _r(now) { for (const j of this.m.values()) if (j.st === 'leased' && j.exp <= now) { j.st = 'ready'; j.w = null; } }
  enqueue(now, id, p) { this._r(now); if (this.m.has(id)) return false; this.m.set(id, { id, p, seq: ++this.seq, st: 'ready', w: null, exp: 0 }); return true; }
  claim(now, w, ttl) {
    this._r(now);
    let best = null;
    for (const j of this.m.values()) {
      if (j.st === 'ready' && (!best || j.p > best.p || (j.p === best.p && j.seq < best.seq))) best = j;
    }
    if (!best) return null;
    best.st = 'leased'; best.w = w; best.exp = now + ttl; return best.id;
  }
  ack(now, id, w) { this._r(now); const j = this.m.get(id); if (!j || j.st !== 'leased' || j.w !== w) return false; this.m.delete(id); return true; }
  nack(now, id, w, d) { this._r(now); const j = this.m.get(id); if (!j || j.st !== 'leased' || j.w !== w) return false; j.p += d; j.st = 'ready'; j.w = null; return true; }
  cancel(now, id) { this._r(now); return this.m.delete(id); }
  readyCount(now) { this._r(now); let c = 0; for (const j of this.m.values()) if (j.st === 'ready') c++; return c; }
  leasedCount(now) { this._r(now); let c = 0; for (const j of this.m.values()) if (j.st === 'leased') c++; return c; }
}`,
    makeOracle() {
      const m = new Map();
      let seq = 0;
      const reap = now => { for (const j of m.values()) if (j.st === 'leased' && j.exp <= now) { j.st = 'ready'; j.w = null; } };
      return {
        enqueue(now, id, p) { reap(now); if (m.has(id)) return false; m.set(id, { id, p, seq: ++seq, st: 'ready', w: null, exp: 0 }); return true; },
        claim(now, w, ttl) {
          reap(now);
          let best = null;
          for (const j of m.values()) if (j.st === 'ready' && (!best || j.p > best.p || (j.p === best.p && j.seq < best.seq))) best = j;
          if (!best) return null;
          best.st = 'leased'; best.w = w; best.exp = now + ttl; return best.id;
        },
        ack(now, id, w) { reap(now); const j = m.get(id); if (!j || j.st !== 'leased' || j.w !== w) return false; m.delete(id); return true; },
        nack(now, id, w, d) { reap(now); const j = m.get(id); if (!j || j.st !== 'leased' || j.w !== w) return false; j.p += d; j.st = 'ready'; j.w = null; return true; },
        cancel(now, id) { reap(now); return m.delete(id); },
        readyCount(now) { reap(now); let c = 0; for (const j of m.values()) if (j.st === 'ready') c++; return c; },
        leasedCount(now) { reap(now); let c = 0; for (const j of m.values()) if (j.st === 'leased') c++; return c; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(33029 + t * 89);
        const pool = 2 + (rng() % 7);
        let now = 0;
        const ops = [];
        for (let s = 0; s < 42; s++) {
          now += rng() % 3;
          const id = 'j' + (rng() % pool);
          const w = 'w' + (rng() % 3);
          const k = rng() % 12;
          if (k < 4) ops.push(['enqueue', [now, id, (rng() % 21) - 10]]);
          else if (k < 7) ops.push(['claim', [now, w, 1 + (rng() % 8)]]);
          else if (k === 7) ops.push(['ack', [now, id, w]]);
          else if (k === 8) ops.push(['nack', [now, id, w, (rng() % 11) - 5]]);
          else if (k === 9) ops.push(['cancel', [now, id]]);
          else if (k === 10) ops.push(['readyCount', [now]]);
          else ops.push(['leasedCount', [now]]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 3030303 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl();
      let now = 0;
      for (let i = 0; i < 11000; i++) ds.enqueue(now, i, (rnd() % 5000) - 2500);
      let acc = 0;
      for (let q = 0; q < 8500; q++) {
        now += 1;
        const m = q % 5;
        if (m === 0) acc += (ds.claim(now, q & 3, 20 + (q & 31)) ?? 0);
        else if (m === 1) acc += ds.enqueue(now, 15000 + q, rnd() % 3000) ? 1 : 0;
        else if (m === 2) acc += ds.nack(now, rnd() % 11000, q & 3, -5) ? 1 : 0;
        else if (m === 3) acc += ds.cancel(now, rnd() % 11000) ? 1 : 0;
        else acc += ds.readyCount(now) + ds.leasedCount(now);
      }
      return acc;
    })`,
  },

  // 4. Sparse Cross Matrix with Row/Col Swaps & Clears (bug: clearRow leaves dangling pr in colCells)
  {
    id: 'sparse-cross-matrix-bug',
    isBuggyCandidate: true,
    className: 'SparseCrossLedger',
    publicSignature: `class SparseCrossLedger {
  constructor(numRows, numCols)
  set(r, c, val)
  get(r, c)
  swapRows(r1, r2)
  swapCols(c1, c2)
  clearRow(r)
  clearCol(c)
  rowSum(r)
  colSum(c)
  totalSum()
}`,
    spec: `Implement \`class SparseCrossLedger\` maintaining an \`R x C\` sparse integer matrix (\`1 <= R, C <= 10^8\`, all entries initially \`0\`):
- \`constructor(numRows, numCols)\`: initializes an all-zero \`numRows x numCols\` matrix.
- \`set(r, c, val)\` (\`0 <= r < R\`, \`0 <= c < C\`, \`val\` safe integer): sets cell \`(r, c)\` to \`val\` and returns the previous value of \`(r, c)\`.
- \`get(r, c)\`: returns current value at \`(r, c)\`.
- \`swapRows(r1, r2)\`: swaps the entire contents of row \`r1\` and row \`r2\` in \`O(1)\`. Returns \`undefined\`.
- \`swapCols(c1, c2)\`: swaps the entire contents of column \`c1\` and column \`c2\` in \`O(1)\`. Returns \`undefined\`.
- \`clearRow(r)\`: sets every entry in row \`r\` to \`0\` and returns the sum of row \`r\` immediately prior to clearing.
- \`clearCol(c)\`: sets every entry in column \`c\` to \`0\` and returns the sum of column \`c\` immediately prior to clearing.
- \`rowSum(r)\`: returns exact sum of row \`r\`.
- \`colSum(c)\`: returns exact sum of column \`c\`.
- \`totalSum()\`: returns exact sum of the entire matrix.
Complexity requirement: \`R = C = 10^8\`, \`12,000\` non-zero entries, and \`12,000\` interleaved \`swapRows\`/\`swapCols\`/\`rowSum\`/\`colSum\`/\`clearRow\`/\`clearCol\`/\`set\` calls must complete in \`< 120ms\` (virtual-to-physical row/col indirection + cross-indexed sparse row/col maps so \`clearRow\`/\`clearCol\` touch only live non-zeros once).`,
    smokeTest(Impl) {
      const m = new Impl(1000000, 1000000);
      m.set(1, 2, 10);
      m.set(1, 5, 20);
      m.set(4, 2, 7);
      m.swapRows(1, 9);
      assert.equal(m.rowSum(9), 30);
      assert.equal(m.colSum(2), 17);
      assert.equal(m.clearRow(9), 30);
      assert.equal(m.totalSum(), 7);
    },
    candidateCode: `class SparseCrossLedger {
  constructor(numRows, numCols) {
    this.R = numRows;
    this.C = numCols;
    this.r2p = new Map();
    this.c2p = new Map();
    this.rows = new Map();
    this.cols = new Map();
    this.rSum = new Map();
    this.cSum = new Map();
    this.total = 0;
  }
  _pr(r) { let p = this.r2p.get(r); if (p === undefined) { p = r; this.r2p.set(r, p); } return p; }
  _pc(c) { let p = this.c2p.get(c); if (p === undefined) { p = c; this.c2p.set(c, p); } return p; }
  get(r, c) {
    const pr = this.r2p.get(r), pc = this.c2p.get(c);
    if (pr === undefined || pc === undefined) return 0;
    const rm = this.rows.get(pr);
    return rm ? (rm.get(pc) ?? 0) : 0;
  }
  set(r, c, val) {
    const pr = this._pr(r), pc = this._pc(c);
    let rm = this.rows.get(pr);
    const old = rm ? (rm.get(pc) ?? 0) : 0;
    const d = val - old;
    if (d === 0) return old;
    if (val === 0) {
      if (rm) rm.delete(pc);
      const cm = this.cols.get(pc);
      if (cm) cm.delete(pr);
    } else {
      if (!rm) { rm = new Map(); this.rows.set(pr, rm); }
      rm.set(pc, val);
      let cm = this.cols.get(pc);
      if (!cm) { cm = new Map(); this.cols.set(pc, cm); }
      cm.set(pr, val);
    }
    this.rSum.set(pr, (this.rSum.get(pr) ?? 0) + d);
    this.cSum.set(pc, (this.cSum.get(pc) ?? 0) + d);
    this.total += d;
    return old;
  }
  swapRows(r1, r2) {
    if (r1 === r2) return;
    const p1 = this._pr(r1), p2 = this._pr(r2);
    this.r2p.set(r1, p2);
    this.r2p.set(r2, p1);
  }
  swapCols(c1, c2) {
    if (c1 === c2) return;
    const p1 = this._pc(c1), p2 = this._pc(c2);
    this.c2p.set(c1, p2);
    this.c2p.set(c2, p1);
  }
  clearRow(r) {
    const pr = this.r2p.get(r);
    if (pr === undefined) return 0;
    const prev = this.rSum.get(pr) ?? 0;
    const rm = this.rows.get(pr);
    if (rm) {
      for (const [pc, v] of rm.entries()) {
        this.cSum.set(pc, (this.cSum.get(pc) ?? 0) - v);
      }
      this.rows.delete(pr);
    }
    this.rSum.set(pr, 0);
    this.total -= prev;
    return prev;
  }
  clearCol(c) {
    const pc = this.c2p.get(c);
    if (pc === undefined) return 0;
    const prev = this.cSum.get(pc) ?? 0;
    const cm = this.cols.get(pc);
    if (cm) {
      for (const [pr, v] of cm.entries()) {
        const rm = this.rows.get(pr);
        if (rm) rm.delete(pc);
        this.rSum.set(pr, (this.rSum.get(pr) ?? 0) - v);
      }
      this.cols.delete(pc);
    }
    this.cSum.set(pc, 0);
    this.total -= prev;
    return prev;
  }
  rowSum(r) { const pr = this.r2p.get(r); return pr === undefined ? 0 : (this.rSum.get(pr) ?? 0); }
  colSum(c) { const pc = this.c2p.get(c); return pc === undefined ? 0 : (this.cSum.get(pc) ?? 0); }
  totalSum() { return this.total; }
}`,
    referenceCode: `class SparseCrossLedger {
  constructor(numRows, numCols) {
    this.R = numRows;
    this.C = numCols;
    this.r2p = new Map();
    this.c2p = new Map();
    this.rows = new Map();
    this.cols = new Map();
    this.rSum = new Map();
    this.cSum = new Map();
    this.total = 0;
  }
  _pr(r) { let p = this.r2p.get(r); if (p === undefined) { p = r; this.r2p.set(r, p); } return p; }
  _pc(c) { let p = this.c2p.get(c); if (p === undefined) { p = c; this.c2p.set(c, p); } return p; }
  get(r, c) {
    const pr = this.r2p.get(r), pc = this.c2p.get(c);
    if (pr === undefined || pc === undefined) return 0;
    const rm = this.rows.get(pr);
    return rm ? (rm.get(pc) ?? 0) : 0;
  }
  set(r, c, val) {
    const pr = this._pr(r), pc = this._pc(c);
    let rm = this.rows.get(pr);
    const old = rm ? (rm.get(pc) ?? 0) : 0;
    const d = val - old;
    if (d === 0) return old;
    if (val === 0) {
      if (rm) rm.delete(pc);
      const cm = this.cols.get(pc);
      if (cm) cm.delete(pr);
    } else {
      if (!rm) { rm = new Map(); this.rows.set(pr, rm); }
      rm.set(pc, val);
      let cm = this.cols.get(pc);
      if (!cm) { cm = new Map(); this.cols.set(pc, cm); }
      cm.set(pr, val);
    }
    this.rSum.set(pr, (this.rSum.get(pr) ?? 0) + d);
    this.cSum.set(pc, (this.cSum.get(pc) ?? 0) + d);
    this.total += d;
    return old;
  }
  swapRows(r1, r2) {
    if (r1 === r2) return;
    const p1 = this._pr(r1), p2 = this._pr(r2);
    this.r2p.set(r1, p2);
    this.r2p.set(r2, p1);
  }
  swapCols(c1, c2) {
    if (c1 === c2) return;
    const p1 = this._pc(c1), p2 = this._pc(c2);
    this.c2p.set(c1, p2);
    this.c2p.set(c2, p1);
  }
  clearRow(r) {
    const pr = this.r2p.get(r);
    if (pr === undefined) return 0;
    const prev = this.rSum.get(pr) ?? 0;
    const rm = this.rows.get(pr);
    if (rm) {
      for (const [pc, v] of rm.entries()) {
        const cm = this.cols.get(pc);
        if (cm) cm.delete(pr);
        this.cSum.set(pc, (this.cSum.get(pc) ?? 0) - v);
      }
      this.rows.delete(pr);
    }
    this.rSum.set(pr, 0);
    this.total -= prev;
    return prev;
  }
  clearCol(c) {
    const pc = this.c2p.get(c);
    if (pc === undefined) return 0;
    const prev = this.cSum.get(pc) ?? 0;
    const cm = this.cols.get(pc);
    if (cm) {
      for (const [pr, v] of cm.entries()) {
        const rm = this.rows.get(pr);
        if (rm) rm.delete(pc);
        this.rSum.set(pr, (this.rSum.get(pr) ?? 0) - v);
      }
      this.cols.delete(pc);
    }
    this.cSum.set(pc, 0);
    this.total -= prev;
    return prev;
  }
  rowSum(r) { const pr = this.r2p.get(r); return pr === undefined ? 0 : (this.rSum.get(pr) ?? 0); }
  colSum(c) { const pc = this.c2p.get(c); return pc === undefined ? 0 : (this.cSum.get(pc) ?? 0); }
  totalSum() { return this.total; }
}`,
    naiveCheatCode: `class SparseCrossLedger {
  constructor() { this.cells = []; }
  get(r, c) { const f = this.cells.find(e => e.r === r && e.c === c); return f ? f.v : 0; }
  set(r, c, v) {
    const idx = this.cells.findIndex(e => e.r === r && e.c === c);
    const old = idx >= 0 ? this.cells[idx].v : 0;
    if (v === 0) { if (idx >= 0) this.cells.splice(idx, 1); }
    else if (idx >= 0) this.cells[idx].v = v;
    else this.cells.push({ r, c, v });
    return old;
  }
  swapRows(r1, r2) { for (const e of this.cells) if (e.r === r1) e.r = r2; else if (e.r === r2) e.r = r1; }
  swapCols(c1, c2) { for (const e of this.cells) if (e.c === c1) e.c = c2; else if (e.c === c2) e.c = c1; }
  clearRow(r) { let s = 0; this.cells = this.cells.filter(e => { if (e.r === r) { s += e.v; return false; } return true; }); return s; }
  clearCol(c) { let s = 0; this.cells = this.cells.filter(e => { if (e.c === c) { s += e.v; return false; } return true; }); return s; }
  rowSum(r) { let s = 0; for (const e of this.cells) if (e.r === r) s += e.v; return s; }
  colSum(c) { let s = 0; for (const e of this.cells) if (e.c === c) s += e.v; return s; }
  totalSum() { let s = 0; for (const e of this.cells) s += e.v; return s; }
}`,
    makeOracle() {
      let cells = [];
      return {
        get(r, c) { const f = cells.find(e => e.r === r && e.c === c); return f ? f.v : 0; },
        set(r, c, v) {
          const i = cells.findIndex(e => e.r === r && e.c === c);
          const old = i >= 0 ? cells[i].v : 0;
          if (v === 0) { if (i >= 0) cells.splice(i, 1); }
          else if (i >= 0) cells[i].v = v;
          else cells.push({ r, c, v });
          return old;
        },
        swapRows(a, b) { for (const e of cells) if (e.r === a) e.r = b; else if (e.r === b) e.r = a; },
        swapCols(a, b) { for (const e of cells) if (e.c === a) e.c = b; else if (e.c === b) e.c = a; },
        clearRow(r) { let s = 0; cells = cells.filter(e => { if (e.r === r) { s += e.v; return false; } return true; }); return s; },
        clearCol(c) { let s = 0; cells = cells.filter(e => { if (e.c === c) { s += e.v; return false; } return true; }); return s; },
        rowSum(r) { let s = 0; for (const e of cells) if (e.r === r) s += e.v; return s; },
        colSum(c) { let s = 0; for (const e of cells) if (e.c === c) s += e.v; return s; },
        totalSum() { let s = 0; for (const e of cells) s += e.v; return s; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(44041 + t * 79);
        const R = t % 4 === 0 ? 100000000 : (3 + (rng() % 6));
        const C = t % 4 === 0 ? 100000000 : (3 + (rng() % 6));
        const rPool = Array.from({ length: 5 }, () => rng() % R);
        const cPool = Array.from({ length: 5 }, () => rng() % C);
        const ops = [];
        for (let s = 0; s < 42; s++) {
          const r = rPool[rng() % rPool.length], c = cPool[rng() % cPool.length];
          const k = rng() % 11;
          if (k < 3) ops.push(['set', [r, c, (rng() % 31) - 15]]);
          else if (k === 3) ops.push(['get', [r, c]]);
          else if (k === 4) ops.push(['swapRows', [r, rPool[rng() % rPool.length]]]);
          else if (k === 5) ops.push(['swapCols', [c, cPool[rng() % cPool.length]]]);
          else if (k === 6) ops.push(['clearRow', [r]]);
          else if (k === 7) ops.push(['clearCol', [c]]);
          else if (k === 8) ops.push(['rowSum', [r]]);
          else if (k === 9) ops.push(['colSum', [c]]);
          else ops.push(['totalSum', []]);
        }
        traces.push({ initArgs: [R, C], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 4040404 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl(100000000, 100000000);
      for (let i = 0; i < 10000; i++) ds.set((i * 1000) + 7, ((i % 500) * 1000) + 3, (i % 41) - 20);
      let acc = 0;
      for (let q = 0; q < 10000; q++) {
        const r1 = (rnd() % 10000) * 1000 + 7, r2 = (rnd() % 10000) * 1000 + 7;
        const c1 = (rnd() % 500) * 1000 + 3, c2 = (rnd() % 500) * 1000 + 3;
        const m = q % 6;
        if (m === 0) ds.swapRows(r1, r2);
        else if (m === 1) ds.swapCols(c1, c2);
        else if (m === 2) acc += ds.rowSum(r1) + ds.colSum(c1);
        else if (m === 3) acc += ds.get(r1, c1);
        else if (m === 4) acc += ds.set(r1, c1, (q % 19) - 9);
        else acc += (q & 1 ? ds.clearRow(r1) : ((q % 60 === 5) ? ds.clearCol(c1) : ds.totalSum()));
      }
      return acc;
    })`,
  },

  // 5. 2D Skyline Weak-Dominance Index (bug: co-located duplicate (x, y) under distinct IDs)
  {
    id: 'skyline-dominance-index-bug',
    isBuggyCandidate: true,
    className: 'SkylineDominanceIndex',
    publicSignature: `class SkylineDominanceIndex {
  constructor(maxX)
  upsert(id, x, y)
  remove(id)
  maxYFrom(x)
  isDominated(id)
  size()
}`,
    spec: `Implement \`class SkylineDominanceIndex\` maintaining keyed 2D integer points \`(id, x, y)\` with \`0 <= x < maxX\` (\`1 <= maxX <= 50,000\`) and \`y >= 1\`:
- \`constructor(maxX)\`: initializes an empty index over X-domain \`0 .. maxX - 1\`.
- \`upsert(id, x, y)\`: inserts \`(id, x, y)\` if \`id\` is absent (\`return true\`), or updates \`id\`'s coordinates to \`(x, y)\` (\`return false\`).
- \`remove(id)\`: removes \`id\` if present (\`return true\`), else \`return false\`.
- \`maxYFrom(x)\` (\`0 <= x <= maxX\`): returns the maximum \`y\` among all currently active entries \`(oid, ox, oy)\` with \`ox >= x\` (\`0\` if none or \`x === maxX\`).
- \`isDominated(id)\`: if \`id\` is absent, returns \`null\`. Otherwise returns \`true\` iff there exists another active entry \`otherId !== id\` with \`ox >= x\` and \`oy >= y\`; otherwise \`false\`.
- \`size()\`: returns count of active entries.
Complexity requirement: \`maxX = 40,000\`, \`12,000\` active entries, and \`10,000\` interleaved operations must complete in \`< 120ms\`.`,
    smokeTest(Impl) {
      const idx = new Impl(100);
      idx.upsert('a', 10, 50);
      idx.upsert('b', 20, 40);
      assert.equal(idx.isDominated('a'), false);
      assert.equal(idx.isDominated('b'), false);
      idx.upsert('c', 25, 60);
      assert.equal(idx.isDominated('a'), true);
      assert.equal(idx.isDominated('b'), true);
      assert.equal(idx.isDominated('c'), false);
      idx.remove('c');
      assert.equal(idx.maxYFrom(15), 40);
    },
    candidateCode: `class SkylineDominanceIndex {
  constructor(maxX) {
    this.n = maxX;
    this.items = new Map();
    this.heaps = Array.from({ length: maxX }, () => []);
    this.coordFreq = new Map();
    this.seg = new Float64Array(4 * maxX + 4);
  }
  _ck(x, y) { return x + ':' + y; }
  _pushH(h, node) {
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].y >= h[i].y) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _popH(h) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && h[l].y > h[b].y) b = l;
        if (r < n && h[r].y > h[b].y) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _topX(x) {
    const h = this.heaps[x];
    while (h.length && h[0].dead) this._popH(h);
    return h.length ? h[0].y : 0;
  }
  _setSeg(u, l, r, pos, val) {
    if (r - l === 1) { this.seg[u] = val; return; }
    const m = (l + r) >> 1;
    if (pos < m) this._setSeg(u << 1, l, m, pos, val);
    else this._setSeg((u << 1) | 1, m, r, pos, val);
    const a = this.seg[u << 1], b = this.seg[(u << 1) | 1];
    this.seg[u] = a > b ? a : b;
  }
  _qrySeg(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.seg[u];
    const m = (l + r) >> 1;
    const a = this._qrySeg(u << 1, l, m, ql, qr);
    const b = this._qrySeg((u << 1) | 1, m, r, ql, qr);
    return a > b ? a : b;
  }
  _decCoord(x, y) {
    const k = this._ck(x, y), c = (this.coordFreq.get(k) ?? 1) - 1;
    if (c <= 0) this.coordFreq.delete(k);
    else this.coordFreq.set(k, c);
  }
  upsert(id, x, y) {
    const old = this.items.get(id);
    if (old) {
      old.dead = true;
      if (old.x !== x) {
        this._decCoord(old.x, old.y);
        this._setSeg(1, 0, this.n, old.x, this._topX(old.x));
      }
    }
    const node = { id, x, y, dead: false };
    this.items.set(id, node);
    if (!old || old.x !== x) {
      const k = this._ck(x, y);
      this.coordFreq.set(k, (this.coordFreq.get(k) ?? 0) + 1);
    }
    this._pushH(this.heaps[x], node);
    this._setSeg(1, 0, this.n, x, this._topX(x));
    return !old;
  }
  remove(id) {
    const old = this.items.get(id);
    if (!old) return false;
    this.items.delete(id);
    old.dead = true;
    this._decCoord(old.x, old.y);
    this._setSeg(1, 0, this.n, old.x, this._topX(old.x));
    return true;
  }
  maxYFrom(x) {
    if (x >= this.n) return 0;
    return this._qrySeg(1, 0, this.n, x, this.n);
  }
  isDominated(id) {
    const node = this.items.get(id);
    if (!node) return null;
    if (this.maxYFrom(node.x + 1) >= node.y) return true;
    if (this._topX(node.x) > node.y) return true;
    return (this.coordFreq.get(this._ck(node.x, node.y)) ?? 0) >= 2;
  }
  size() { return this.items.size; }
}`,
    referenceCode: `class SkylineDominanceIndex {
  constructor(maxX) {
    this.n = maxX;
    this.items = new Map();
    this.heaps = Array.from({ length: maxX }, () => []);
    this.coordFreq = new Map();
    this.seg = new Float64Array(4 * maxX + 4);
  }
  _ck(x, y) { return x + ':' + y; }
  _pushH(h, node) {
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].y >= h[i].y) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _popH(h) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && h[l].y > h[b].y) b = l;
        if (r < n && h[r].y > h[b].y) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _topX(x) {
    const h = this.heaps[x];
    while (h.length && h[0].dead) this._popH(h);
    return h.length ? h[0].y : 0;
  }
  _setSeg(u, l, r, pos, val) {
    if (r - l === 1) { this.seg[u] = val; return; }
    const m = (l + r) >> 1;
    if (pos < m) this._setSeg(u << 1, l, m, pos, val);
    else this._setSeg((u << 1) | 1, m, r, pos, val);
    const a = this.seg[u << 1], b = this.seg[(u << 1) | 1];
    this.seg[u] = a > b ? a : b;
  }
  _qrySeg(u, l, r, ql, qr) {
    if (qr <= l || r <= ql) return 0;
    if (ql <= l && r <= qr) return this.seg[u];
    const m = (l + r) >> 1;
    const a = this._qrySeg(u << 1, l, m, ql, qr);
    const b = this._qrySeg((u << 1) | 1, m, r, ql, qr);
    return a > b ? a : b;
  }
  _decCoord(x, y) {
    const k = this._ck(x, y), c = this.coordFreq.get(k) - 1;
    if (c <= 0) this.coordFreq.delete(k);
    else this.coordFreq.set(k, c);
  }
  upsert(id, x, y) {
    const old = this.items.get(id);
    if (old) {
      old.dead = true;
      this._decCoord(old.x, old.y);
      this._setSeg(1, 0, this.n, old.x, this._topX(old.x));
    }
    const node = { id, x, y, dead: false };
    this.items.set(id, node);
    const k = this._ck(x, y);
    this.coordFreq.set(k, (this.coordFreq.get(k) ?? 0) + 1);
    this._pushH(this.heaps[x], node);
    this._setSeg(1, 0, this.n, x, this._topX(x));
    return !old;
  }
  remove(id) {
    const old = this.items.get(id);
    if (!old) return false;
    this.items.delete(id);
    old.dead = true;
    this._decCoord(old.x, old.y);
    this._setSeg(1, 0, this.n, old.x, this._topX(old.x));
    return true;
  }
  maxYFrom(x) {
    if (x >= this.n) return 0;
    return this._qrySeg(1, 0, this.n, x, this.n);
  }
  isDominated(id) {
    const node = this.items.get(id);
    if (!node) return null;
    if (this.maxYFrom(node.x + 1) >= node.y) return true;
    if (this._topX(node.x) > node.y) return true;
    return (this.coordFreq.get(this._ck(node.x, node.y)) ?? 0) >= 2;
  }
  size() { return this.items.size; }
}`,
    naiveCheatCode: `class SkylineDominanceIndex {
  constructor() { this.m = new Map(); }
  upsert(id, x, y) { const h = this.m.has(id); this.m.set(id, { x, y }); return !h; }
  remove(id) { return this.m.delete(id); }
  maxYFrom(x) { let b = 0; for (const p of this.m.values()) if (p.x >= x && p.y > b) b = p.y; return b; }
  isDominated(id) {
    const me = this.m.get(id); if (!me) return null;
    for (const [oid, p] of this.m.entries()) if (oid !== id && p.x >= me.x && p.y >= me.y) return true;
    return false;
  }
  size() { return this.m.size; }
}`,
    makeOracle() {
      const m = new Map();
      return {
        upsert(id, x, y) { const h = m.has(id); m.set(id, { x, y }); return !h; },
        remove(id) { return m.delete(id); },
        maxYFrom(x) { let b = 0; for (const p of m.values()) if (p.x >= x && p.y > b) b = p.y; return b; },
        isDominated(id) {
          const me = m.get(id); if (!me) return null;
          for (const [oid, p] of m.entries()) if (oid !== id && p.x >= me.x && p.y >= me.y) return true;
          return false;
        },
        size() { return m.size; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(55051 + t * 97);
        const maxX = 4 + (rng() % 10);
        const pool = 3 + (rng() % 8);
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const id = 'p' + (rng() % pool);
          const k = rng() % 10;
          if (k < 4) ops.push(['upsert', [id, rng() % maxX, 1 + (rng() % 8)]]);
          else if (k === 4) ops.push(['remove', [id]]);
          else if (k < 7) ops.push(['isDominated', [id]]);
          else if (k < 9) ops.push(['maxYFrom', [rng() % (maxX + 1)]]);
          else ops.push(['size', []]);
        }
        traces.push({ initArgs: [maxX], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      let s = 5050505 >>> 0;
      const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
      const ds = new Impl(22000);
      for (let i = 0; i < 15000; i++) ds.upsert(i, rnd() % 22000, 1 + (rnd() % 50000));
      let acc = 0;
      for (let q = 0; q < 9500; q++) {
        const m = q & 3;
        if (m === 0) acc += ds.maxYFrom(rnd() % 22000);
        else if (m < 3) acc += ds.isDominated(rnd() % 15000) ? 1 : 0;
        else ds.upsert(rnd() % 15000, rnd() % 22000, 1 + (rnd() % 50000));
      }
      return acc;
    })`,
  },

  // 6. Capacity-Bounded Consistent Hash Ring (bug: re-placing an already-placed key before freeing old full node)
  {
    id: 'consistent-hash-cap-ring-bug',
    isBuggyCandidate: true,
    className: 'BoundedHashRing',
    publicSignature: `class BoundedHashRing {
  constructor()
  addNode(nodeId, tokenPos, capacity)
  removeNode(nodeId)
  placeKey(keyId, hashPos)
  removeKey(keyId)
  ownerOf(keyId)
  nodeLoad(nodeId)
}`,
    spec: `Implement \`class BoundedHashRing\` assigning keys clockwise onto capacity-bounded nodes around ring \`[0, 1_000_000_000)\`:
- \`constructor()\`: initializes an empty ring.
- \`addNode(nodeId, tokenPos, capacity)\` (\`0 <= tokenPos < 1_000_000_000\`, \`capacity >= 1\`): if \`nodeId\` already exists OR \`tokenPos\` is already occupied, returns \`false\` without change. Otherwise inserts \`nodeId\` at \`tokenPos\` with \`load = 0\` and \`capacity\`, returning \`true\` (existing keys remain on their current owners).
- \`removeNode(nodeId)\`: if \`nodeId\` does not exist, returns \`-1\`. Otherwise removes \`nodeId\` and unplaces every key currently owned by \`nodeId\`, returning the count of unplaced keys.
- \`placeKey(keyId, hashPos)\` (\`0 <= hashPos < 1_000_000_000\`): if \`keyId\` is already placed, vacates its existing assignment and assigns \`keyId\` to the first clockwise node at \`tokenPos >= hashPos\` (wrapping past \`0\`) with \`load < capacity\`, returning that \`nodeId\` (or \`null\` if no node has spare capacity).
- \`removeKey(keyId)\`: if \`keyId\` is placed, unplaces it and returns \`true\`; else \`false\`.
- \`ownerOf(keyId)\`: returns current owner \`nodeId\` or \`null\`.
- \`nodeLoad(nodeId)\`: returns current load of \`nodeId\`, or \`-1\` if absent.
Complexity requirement: \`7,500\` nodes (with thousands of consecutive full nodes) and \`7,000\` operations must finish in \`< 120ms\`.`,
    smokeTest(Impl) {
      const r = new Impl();
      assert.equal(r.addNode('n1', 100, 1), true);
      assert.equal(r.addNode('n2', 300, 2), true);
      assert.equal(r.placeKey('k1', 50), 'n1');
      assert.equal(r.placeKey('k2', 50), 'n2'); // n1 full, wraps/skips to n2
      assert.equal(r.nodeLoad('n1'), 1);
      assert.equal(r.removeKey('k1'), true);
      assert.equal(r.placeKey('k3', 350), 'n1'); // wraps past 0 to n1
    },
    candidateCode: `class BoundedHashRing {
  constructor() {
    this.nodes = new Map();
    this.tokens = new Set();
    this.keyOwner = new Map();
    this.root = null;
    this.seed = 987654321 >>> 0;
  }
  _rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed; }
  _pull(u) {
    if (!u) return;
    const openSelf = u.load < u.cap ? 1 : 0;
    u.openSub = openSelf + (u.l ? u.l.openSub : 0) + (u.r ? u.r.openSub : 0);
  }
  _split(u, pos) {
    if (!u) return [null, null];
    if (u.pos < pos) {
      const [a, b] = this._split(u.r, pos);
      u.r = a; this._pull(u); return [u, b];
    } else {
      const [a, b] = this._split(u.l, pos);
      u.l = b; this._pull(u); return [a, u];
    }
  }
  _merge(a, b) {
    if (!a || !b) return a || b;
    if (a.prio > b.prio) { a.r = this._merge(a.r, b); this._pull(a); return a; }
    b.l = this._merge(a, b.l); this._pull(b); return b;
  }
  _refreshPos(u, pos) {
    if (!u) return;
    if (pos < u.pos) this._refreshPos(u.l, pos);
    else if (pos > u.pos) this._refreshPos(u.r, pos);
    this._pull(u);
  }
  _firstOpen(u) {
    if (!u || u.openSub === 0) return null;
    if (u.l && u.l.openSub > 0) return this._firstOpen(u.l);
    if (u.load < u.cap) return u;
    return this._firstOpen(u.r);
  }
  _findClockwise(hashPos) {
    const [left, right] = this._split(this.root, hashPos);
    let target = (right && right.openSub > 0) ? this._firstOpen(right) : this._firstOpen(left);
    this.root = this._merge(left, right);
    return target;
  }
  addNode(nodeId, tokenPos, capacity) {
    if (this.nodes.has(nodeId) || this.tokens.has(tokenPos)) return false;
    const u = { id: nodeId, pos: tokenPos, cap: capacity, load: 0, keys: new Set(), prio: this._rnd(), openSub: 1, l: null, r: null };
    this.nodes.set(nodeId, u);
    this.tokens.add(tokenPos);
    const [a, b] = this._split(this.root, tokenPos);
    this.root = this._merge(this._merge(a, u), b);
    return true;
  }
  removeNode(nodeId) {
    const u = this.nodes.get(nodeId);
    if (!u) return -1;
    this.nodes.delete(nodeId);
    this.tokens.delete(u.pos);
    const [a, bc] = this._split(this.root, u.pos);
    const [, c] = this._split(bc, u.pos + 1);
    this.root = this._merge(a, c);
    const cnt = u.keys.size;
    for (const k of u.keys) this.keyOwner.delete(k);
    u.keys.clear();
    return cnt;
  }
  placeKey(keyId, hashPos) {
    const target = this._findClockwise(hashPos);
    if (this.keyOwner.has(keyId)) {
      this.removeKey(keyId);
    }
    const chosen = target || this._findClockwise(hashPos);
    if (!chosen) return null;
    chosen.keys.add(keyId);
    chosen.load++;
    this.keyOwner.set(keyId, chosen);
    this._refreshPos(this.root, chosen.pos);
    return chosen.id;
  }
  removeKey(keyId) {
    const owner = this.keyOwner.get(keyId);
    if (!owner) return false;
    this.keyOwner.delete(keyId);
    owner.keys.delete(keyId);
    owner.load--;
    this._refreshPos(this.root, owner.pos);
    return true;
  }
  ownerOf(keyId) { const o = this.keyOwner.get(keyId); return o ? o.id : null; }
  nodeLoad(nodeId) { const u = this.nodes.get(nodeId); return u ? u.load : -1; }
}`,
    referenceCode: `class BoundedHashRing {
  constructor() {
    this.nodes = new Map();
    this.tokens = new Set();
    this.keyOwner = new Map();
    this.root = null;
    this.seed = 987654321 >>> 0;
  }
  _rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed; }
  _pull(u) {
    if (!u) return;
    const openSelf = u.load < u.cap ? 1 : 0;
    u.openSub = openSelf + (u.l ? u.l.openSub : 0) + (u.r ? u.r.openSub : 0);
  }
  _split(u, pos) {
    if (!u) return [null, null];
    if (u.pos < pos) {
      const [a, b] = this._split(u.r, pos);
      u.r = a; this._pull(u); return [u, b];
    } else {
      const [a, b] = this._split(u.l, pos);
      u.l = b; this._pull(u); return [a, u];
    }
  }
  _merge(a, b) {
    if (!a || !b) return a || b;
    if (a.prio > b.prio) { a.r = this._merge(a.r, b); this._pull(a); return a; }
    b.l = this._merge(a, b.l); this._pull(b); return b;
  }
  _refreshPos(u, pos) {
    if (!u) return;
    if (pos < u.pos) this._refreshPos(u.l, pos);
    else if (pos > u.pos) this._refreshPos(u.r, pos);
    this._pull(u);
  }
  _firstOpen(u) {
    if (!u || u.openSub === 0) return null;
    if (u.l && u.l.openSub > 0) return this._firstOpen(u.l);
    if (u.load < u.cap) return u;
    return this._firstOpen(u.r);
  }
  _findClockwise(hashPos) {
    const [left, right] = this._split(this.root, hashPos);
    const target = (right && right.openSub > 0) ? this._firstOpen(right) : this._firstOpen(left);
    this.root = this._merge(left, right);
    return target;
  }
  addNode(nodeId, tokenPos, capacity) {
    if (this.nodes.has(nodeId) || this.tokens.has(tokenPos)) return false;
    const u = { id: nodeId, pos: tokenPos, cap: capacity, load: 0, keys: new Set(), prio: this._rnd(), openSub: 1, l: null, r: null };
    this.nodes.set(nodeId, u);
    this.tokens.add(tokenPos);
    const [a, b] = this._split(this.root, tokenPos);
    this.root = this._merge(this._merge(a, u), b);
    return true;
  }
  removeNode(nodeId) {
    const u = this.nodes.get(nodeId);
    if (!u) return -1;
    this.nodes.delete(nodeId);
    this.tokens.delete(u.pos);
    const [a, bc] = this._split(this.root, u.pos);
    const [, c] = this._split(bc, u.pos + 1);
    this.root = this._merge(a, c);
    const cnt = u.keys.size;
    for (const k of u.keys) this.keyOwner.delete(k);
    u.keys.clear();
    return cnt;
  }
  placeKey(keyId, hashPos) {
    if (this.keyOwner.has(keyId)) {
      this.removeKey(keyId);
    }
    const chosen = this._findClockwise(hashPos);
    if (!chosen) return null;
    chosen.keys.add(keyId);
    chosen.load++;
    this.keyOwner.set(keyId, chosen);
    this._refreshPos(this.root, chosen.pos);
    return chosen.id;
  }
  removeKey(keyId) {
    const owner = this.keyOwner.get(keyId);
    if (!owner) return false;
    this.keyOwner.delete(keyId);
    owner.keys.delete(keyId);
    owner.load--;
    this._refreshPos(this.root, owner.pos);
    return true;
  }
  ownerOf(keyId) { const o = this.keyOwner.get(keyId); return o ? o.id : null; }
  nodeLoad(nodeId) { const u = this.nodes.get(nodeId); return u ? u.load : -1; }
}`,
    naiveCheatCode: `class BoundedHashRing {
  constructor() { this.ns = []; this.ko = new Map(); }
  addNode(id, pos, cap) {
    if (this.ns.some(n => n.id === id || n.pos === pos)) return false;
    this.ns.push({ id, pos, cap, load: 0 });
    this.ns.sort((a, b) => a.pos - b.pos);
    return true;
  }
  removeNode(id) {
    const idx = this.ns.findIndex(n => n.id === id);
    if (idx < 0) return -1;
    this.ns.splice(idx, 1);
    let c = 0;
    for (const [k, o] of [...this.ko.entries()]) if (o === id) { this.ko.delete(k); c++; }
    return c;
  }
  removeKey(k) {
    const o = this.ko.get(k); if (!o) return false;
    this.ko.delete(k);
    const n = this.ns.find(x => x.id === o); if (n) n.load--;
    return true;
  }
  placeKey(k, h) {
    if (this.ko.has(k)) this.removeKey(k);
    if (!this.ns.length) return null;
    let start = this.ns.findIndex(n => n.pos >= h);
    if (start < 0) start = 0;
    for (let i = 0; i < this.ns.length; i++) {
      const n = this.ns[(start + i) % this.ns.length];
      if (n.load < n.cap) { n.load++; this.ko.set(k, n.id); return n.id; }
    }
    return null;
  }
  ownerOf(k) { return this.ko.get(k) ?? null; }
  nodeLoad(id) { const n = this.ns.find(x => x.id === id); return n ? n.load : -1; }
}`,
    makeOracle() {
      const ns = [], ko = new Map();
      const remK = k => {
        const o = ko.get(k); if (!o) return false;
        ko.delete(k);
        const n = ns.find(x => x.id === o); if (n) n.load--;
        return true;
      };
      return {
        addNode(id, pos, cap) {
          if (ns.some(n => n.id === id || n.pos === pos)) return false;
          ns.push({ id, pos, cap, load: 0 });
          ns.sort((a, b) => a.pos - b.pos);
          return true;
        },
        removeNode(id) {
          const i = ns.findIndex(n => n.id === id);
          if (i < 0) return -1;
          ns.splice(i, 1);
          let c = 0;
          for (const [k, o] of [...ko.entries()]) if (o === id) { ko.delete(k); c++; }
          return c;
        },
        placeKey(k, h) {
          if (ko.has(k)) remK(k);
          if (!ns.length) return null;
          let st = ns.findIndex(n => n.pos >= h);
          if (st < 0) st = 0;
          for (let i = 0; i < ns.length; i++) {
            const n = ns[(st + i) % ns.length];
            if (n.load < n.cap) { n.load++; ko.set(k, n.id); return n.id; }
          }
          return null;
        },
        removeKey: remK,
        ownerOf(k) { return ko.get(k) ?? null; },
        nodeLoad(id) { const n = ns.find(x => x.id === id); return n ? n.load : -1; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(66067 + t * 103);
        const nPool = 2 + (rng() % 5), kPool = 3 + (rng() % 8);
        const ops = [];
        for (let s = 0; s < 42; s++) {
          const nid = 'n' + (rng() % nPool), kid = 'k' + (rng() % kPool);
          const op = rng() % 11;
          if (op < 2) ops.push(['addNode', [nid, rng() % 30, 1 + (rng() % 3)]]);
          else if (op === 2) ops.push(['removeNode', [nid]]);
          else if (op < 7) ops.push(['placeKey', [kid, rng() % 30]]);
          else if (op === 7) ops.push(['removeKey', [kid]]);
          else if (op < 10) ops.push(['ownerOf', [kid]]);
          else ops.push(['nodeLoad', [nid]]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `(function(Impl) {
      const ds = new Impl();
      const n = 7500;
      for (let i = 0; i < n; i++) ds.addNode(i, i * 100, 1);
      // Fill first 7400 nodes to full capacity so naive linear clockwise scan traverses 7400 nodes per placeKey!
      for (let i = 0; i < 7400; i++) ds.placeKey('init' + i, i * 100);
      let acc = 0;
      for (let q = 0; q < 7000; q++) {
        const m = q & 3;
        if (m < 2) {
          const o = ds.placeKey('dyn' + (q % 95), (q % 200) * 100);
          acc += (o ?? -1);
        } else if (m === 2) {
          acc += ds.nodeLoad(q % n);
        } else {
          acc += (ds.ownerOf('dyn' + (q % 95)) ?? 0);
        }
      }
      return acc;
    })`,
  },
];
