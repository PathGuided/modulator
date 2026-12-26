// Tasks 7-12 (2 buggy candidates + 4 valid <35ms optimized controls) for greybox-oracle-witness.
import assert from 'node:assert/strict';
import { makeXorShift } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 7. IncrementalTaskDag: removeDependency(u, v) deletes u->v before invalidating memo from u instead of v
  {
    id: 'dag-critical-path-memo-bug',
    isBuggyCandidate: true,
    className: 'IncrementalTaskDag',
    publicSignature: `class IncrementalTaskDag {
  constructor()
  upsertTask(taskId, duration)
  addDependency(beforeId, afterId)
  removeDependency(beforeId, afterId)
  earliestCompletion(taskId)
  projectMakespan()
}`,
    spec: `Implement \`class IncrementalTaskDag\` maintaining an acyclic directed task graph with memoized critical-path completion times (up to \`12,000\` tasks and \`35,000\` operations):
- \`constructor()\`: initializes empty DAG.
- \`upsertTask(taskId, duration)\` (\`duration\` integer in \`1 .. 100000\`): creates \`taskId\` with \`duration\` if absent, or updates \`taskId\`'s \`duration\` if present. Returns \`duration\`.
- \`addDependency(beforeId, afterId)\`: requires both tasks to exist, \`beforeId !== afterId\`, and adding edge \`beforeId -> afterId\` (\`afterId\` cannot start until \`beforeId\` finishes) must NOT create a directed cycle. If invalid or cyclic, leaves the graph unchanged and returns \`false\`; if the edge already exists, returns \`true\`; otherwise inserts the dependency and returns \`true\`.
- \`removeDependency(beforeId, afterId)\`: removes edge \`beforeId -> afterId\` if present and returns \`true\`; otherwise returns \`false\`.
- \`earliestCompletion(taskId)\`: if \`taskId\` does not exist, returns \`null\`. Otherwise returns \`duration(taskId) + max_{u -> taskId} earliestCompletion(u)\` (where \`max\` over an empty predecessor set is \`0\`).
- \`projectMakespan()\`: returns \`0\` if 0 tasks exist; otherwise \`max_{t} earliestCompletion(t)\` across all tasks.

Complexity requirement: Repeated \`earliestCompletion\` queries on unchanged subgraphs must use memoization/incremental maintenance so \`10,000\` tasks and \`30,000\` mixed queries/updates complete in \`<= 160ms\`.`,
    smokeTest(Impl) {
      const g = new Impl();
      g.upsertTask('A', 10);
      g.upsertTask('B', 20);
      g.upsertTask('C', 15);
      assert.equal(g.addDependency('A', 'B'), true);
      assert.equal(g.addDependency('B', 'C'), true);
      assert.equal(g.addDependency('C', 'A'), false);
      assert.equal(g.earliestCompletion('C'), 45);
      assert.equal(g.projectMakespan(), 45);
    },
    candidateCode: `class IncrementalTaskDag {
  constructor() {
    this.dur = new Map();
    this.outEdges = new Map();
    this.inEdges = new Map();
    this.memo = new Map();
    this.cachedMakespan = null;
  }
  _canReach(src, dst) {
    if (src === dst) return true;
    const q = [src];
    const seen = new Set([src]);
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      const outs = this.outEdges.get(u);
      if (!outs) continue;
      for (const v of outs) {
        if (v === dst) return true;
        if (!seen.has(v)) {
          seen.add(v);
          q.push(v);
        }
      }
    }
    return false;
  }
  _invalidateFrom(startId) {
    this.cachedMakespan = null;
    if (!this.memo.has(startId)) return;
    const q = [startId];
    this.memo.delete(startId);
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      const outs = this.outEdges.get(u);
      if (!outs) continue;
      for (const v of outs) {
        if (this.memo.has(v)) {
          this.memo.delete(v);
          q.push(v);
        }
      }
    }
  }
  upsertTask(taskId, duration) {
    const existed = this.dur.has(taskId);
    this.dur.set(taskId, duration);
    if (!existed) {
      this.outEdges.set(taskId, new Set());
      this.inEdges.set(taskId, new Set());
      this.cachedMakespan = null;
    } else {
      this._invalidateFrom(taskId);
    }
    return duration;
  }
  addDependency(beforeId, afterId) {
    if (!this.dur.has(beforeId) || !this.dur.has(afterId) || beforeId === afterId) {
      return false;
    }
    const outs = this.outEdges.get(beforeId);
    if (outs.has(afterId)) return true;
    if (this._canReach(afterId, beforeId)) return false;
    outs.add(afterId);
    this.inEdges.get(afterId).add(beforeId);
    this._invalidateFrom(afterId);
    return true;
  }
  removeDependency(beforeId, afterId) {
    const outs = this.outEdges.get(beforeId);
    if (!outs || !outs.has(afterId)) return false;
    outs.delete(afterId);
    this.inEdges.get(afterId).delete(beforeId);
    this._invalidateFrom(beforeId);
    return true;
  }
  earliestCompletion(taskId) {
    if (!this.dur.has(taskId)) return null;
    if (this.memo.has(taskId)) return this.memo.get(taskId);
    let bestPred = 0;
    for (const p of this.inEdges.get(taskId)) {
      const val = this.earliestCompletion(p);
      if (val > bestPred) bestPred = val;
    }
    const ans = this.dur.get(taskId) + bestPred;
    this.memo.set(taskId, ans);
    return ans;
  }
  projectMakespan() {
    if (this.dur.size === 0) return 0;
    if (this.cachedMakespan !== null) return this.cachedMakespan;
    let best = 0;
    for (const id of this.dur.keys()) {
      const v = this.earliestCompletion(id);
      if (v > best) best = v;
    }
    this.cachedMakespan = best;
    return best;
  }
}`,
    makeOracle() {
      const dur = new Map();
      const preds = new Map();
      const reaches = (src, dst) => {
        const q = [src], seen = new Set([src]);
        while (q.length) {
          const u = q.shift();
          if (u === dst) return true;
          for (const [node, ps] of preds) {
            if (ps.has(u) && !seen.has(node)) {
              seen.add(node);
              q.push(node);
            }
          }
        }
        return false;
      };
      const evalTask = (id) => {
        let best = 0;
        for (const p of preds.get(id)) best = Math.max(best, evalTask(p));
        return dur.get(id) + best;
      };
      return {
        upsertTask(id, d) {
          if (!dur.has(id)) preds.set(id, new Set());
          dur.set(id, d);
          return d;
        },
        addDependency(u, v) {
          if (!dur.has(u) || !dur.has(v) || u === v) return false;
          if (preds.get(v).has(u)) return true;
          if (reaches(v, u)) return false;
          preds.get(v).add(u);
          return true;
        },
        removeDependency(u, v) {
          if (!preds.has(v) || !preds.get(v).has(u)) return false;
          preds.get(v).delete(u);
          return true;
        },
        earliestCompletion(id) {
          return dur.has(id) ? evalTask(id) : null;
        },
        projectMakespan() {
          let m = 0;
          for (const id of dur.keys()) m = Math.max(m, evalTask(id));
          return m;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x3a91c04b);
      const tids = ['t0', 't1', 't2', 't3', 't4', 't5'];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const ops = [];
        for (let s = 0; s < 30; s++) {
          const a = tids[rnd(tids.length)];
          const b = tids[rnd(tids.length)];
          const p = rnd(100);
          if (p < 28 || s < 3) ops.push(['upsertTask', [a, 5 + rnd(95)]]);
          else if (p < 54) ops.push(['addDependency', [a, b]]);
          else if (p < 72) ops.push(['removeDependency', [a, b]]);
          else if (p < 88) ops.push(['earliestCompletion', [a]]);
          else ops.push(['projectMakespan', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const g = new Impl();
      for (let i = 0; i < 8000; i++) {
        g.upsertTask('t' + i, 10 + (i % 50));
        if (i > 0 && (i & 3) !== 0) g.addDependency('t' + (i - 1), 't' + i);
      }
      let acc = 0;
      // 14,000 setup operations and one final projectMakespan query.
      for (let i = 0; i < 20999; i++) {
        const idx = i % 8000;
        if ((i & 31) === 0) g.upsertTask('t' + idx, 15 + (i % 40));
        else if ((i & 63) === 1 && idx > 0) g.removeDependency('t' + (idx - 1), 't' + idx);
        else acc += g.earliestCompletion('t' + idx);
      }
      return acc + g.projectMakespan();
    }`,
  },

  // 8. FefoGrantWallet: refundSpend resurrects a revoked grant into spendable balance when expiresAt > nowMs
  {
    id: 'fefo-credit-revoke-refund-bug',
    isBuggyCandidate: true,
    className: 'FefoGrantWallet',
    publicSignature: `class FefoGrantWallet {
  constructor()
  issueGrant(grantId, amount, expiresAtMs, nowMs)
  revokeGrant(grantId, nowMs)
  spend(spendId, amount, nowMs)
  refundSpend(spendId, nowMs)
  availableBalance(nowMs)
}`,
    spec: `Implement \`class FefoGrantWallet\` managing expiring credit grants with First-Expiring-First-Out (FEFO) atomic spending, grant revocation, and spend refunds (non-decreasing \`nowMs >= 0\`, up to \`18,000\` grants and \`40,000\` operations):
- \`constructor()\`: initializes empty wallet.
- A grant is **live** at \`nowMs\` iff \`expiresAtMs > nowMs\`, \`revoked === false\`, and \`remaining > 0\`.
- \`issueGrant(grantId, amount, expiresAtMs, nowMs)\` (\`amount >= 1\`, \`expiresAtMs > nowMs\`): if \`grantId\` was ever issued before, returns \`false\`. Otherwise creates live grant with \`remaining = amount\` and returns \`true\`.
- \`revokeGrant(grantId, nowMs)\`: if \`grantId\` exists and is not yet revoked, marks \`revoked = true\`, forfeits its current unspent \`remaining\` (if \`expiresAtMs > nowMs\`, returns the integer unspent \`remaining\` forfeited; if already expired \`expiresAtMs <= nowMs\`, returns \`0\`), and permanently prevents \`grantId\` from ever supplying future spends. If unknown or already revoked, returns \`0\`.
- \`spend(spendId, amount, nowMs)\` (\`amount >= 1\`): if \`spendId\` was ever used before or \`availableBalance(nowMs) < amount\`, consumes nothing and returns \`false\`. Otherwise consumes \`amount\` across currently live grants ordered by **earliest \`expiresAtMs\`**, breaking ties by **\`grantId\` ascending UTF-16**, records the slices under \`spendId\`, and returns \`true\`.
- \`refundSpend(spendId, nowMs)\`: if \`spendId\` is unknown or already refunded, returns \`0\`. Otherwise marks \`spendId\` refunded and returns each consumed slice back to its source grant: if a source grant is **unrevoked AND \`expiresAtMs > nowMs\`**, its slice re-enters live spendable balance (returning the integer sum of restored **live** credits across all slices of \`spendId\`); slices belonging to grants that are already expired (\`expiresAtMs <= nowMs\`) or already \`revoked\` are NOT restored to live spendable balance (contributing \`0\` to the returned live refund total).
- \`availableBalance(nowMs)\`: returns exact sum of \`remaining\` across all grants currently live (\`!revoked && expiresAtMs > nowMs\`).

Complexity requirement: \`issueGrant\`, \`revokeGrant\`, \`availableBalance\`, and amortized \`spend\`/\`refundSpend\` must run in \`O(log N)\` time (completing \`15,000\` grants and \`35,000\` operations in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const w = new Impl();
      assert.equal(w.issueGrant('g1', 50, 100, 10), true);
      assert.equal(w.issueGrant('g2', 50, 200, 10), true);
      assert.equal(w.spend('s1', 60, 20), true);
      assert.equal(w.availableBalance(20), 40);
      assert.equal(w.refundSpend('s1', 150), 10);
      assert.equal(w.availableBalance(150), 50);
    },
    candidateCode: `class FefoGrantWallet {
  constructor() {
    this.grants = new Map();
    this.spends = new Map();
    this.heap = [];
    this.liveTotal = 0;
  }
  _cmp(a, b) {
    if (a.exp !== b.exp) return a.exp - b.exp;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  _push(g) {
    const h = this.heap;
    h.push(g);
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
  _sweep(nowMs) {
    while (this.heap.length) {
      const top = this.heap[0];
      if (top.revoked || top.rem === 0) {
        top.inHeap = false;
        this._pop();
        continue;
      }
      if (top.exp <= nowMs) {
        top.inHeap = false;
        this._pop();
        if (!top.countedExpired) {
          top.countedExpired = true;
          this.liveTotal -= top.rem;
          top.rem = 0;
        }
        continue;
      }
      break;
    }
  }
  issueGrant(grantId, amount, expiresAtMs, nowMs) {
    this._sweep(nowMs);
    if (this.grants.has(grantId)) return false;
    const g = {
      id: grantId,
      rem: amount,
      exp: expiresAtMs,
      revoked: false,
      inHeap: true,
      countedExpired: false,
    };
    this.grants.set(grantId, g);
    this.liveTotal += amount;
    this._push(g);
    return true;
  }
  revokeGrant(grantId, nowMs) {
    this._sweep(nowMs);
    const g = this.grants.get(grantId);
    if (!g || g.revoked) return 0;
    g.revoked = true;
    if (g.exp <= nowMs || g.rem === 0) {
      g.rem = 0;
      return 0;
    }
    const forfeited = g.rem;
    this.liveTotal -= forfeited;
    g.rem = 0;
    return forfeited;
  }
  spend(spendId, amount, nowMs) {
    this._sweep(nowMs);
    if (this.spends.has(spendId) || this.liveTotal < amount) return false;
    let need = amount;
    const slices = [];
    while (need > 0) {
      this._sweep(nowMs);
      const g = this.heap[0];
      const take = g.rem <= need ? g.rem : need;
      g.rem -= take;
      this.liveTotal -= take;
      need -= take;
      slices.push({ grant: g, taken: take });
      if (g.rem === 0) {
        g.inHeap = false;
        this._pop();
      }
    }
    this.spends.set(spendId, { refunded: false, slices });
    return true;
  }
  refundSpend(spendId, nowMs) {
    this._sweep(nowMs);
    const rec = this.spends.get(spendId);
    if (!rec || rec.refunded) return 0;
    rec.refunded = true;
    let restored = 0;
    for (let i = 0; i < rec.slices.length; i++) {
      const { grant, taken } = rec.slices[i];
      if (grant.exp > nowMs) {
        grant.rem += taken;
        this.liveTotal += taken;
        restored += taken;
        if (!grant.inHeap) {
          grant.inHeap = true;
          this._push(grant);
        }
      }
    }
    return restored;
  }
  availableBalance(nowMs) {
    this._sweep(nowMs);
    return this.liveTotal;
  }
}`,
    makeOracle() {
      const grants = new Map();
      const spends = new Map();
      return {
        issueGrant(id, amt, exp, now) {
          if (grants.has(id)) return false;
          grants.set(id, { id, rem: amt, exp, revoked: false });
          return true;
        },
        revokeGrant(id, now) {
          const g = grants.get(id);
          if (!g || g.revoked) return 0;
          g.revoked = true;
          const f = g.exp > now ? g.rem : 0;
          g.rem = 0;
          return f;
        },
        spend(sid, amt, now) {
          if (spends.has(sid)) return false;
          const live = [...grants.values()]
            .filter((g) => !g.revoked && g.exp > now && g.rem > 0)
            .sort((a, b) => a.exp - b.exp || (a.id < b.id ? -1 : 1));
          const tot = live.reduce((s, g) => s + g.rem, 0);
          if (tot < amt) return false;
          let need = amt;
          const slices = [];
          for (const g of live) {
            if (need <= 0) break;
            const t = Math.min(g.rem, need);
            g.rem -= t;
            need -= t;
            slices.push({ g, t });
          }
          spends.set(sid, { refunded: false, slices });
          return true;
        },
        refundSpend(sid, now) {
          const r = spends.get(sid);
          if (!r || r.refunded) return 0;
          r.refunded = true;
          let rest = 0;
          for (const { g, t } of r.slices) {
            if (!g.revoked && g.exp > now) {
              g.rem += t;
              rest += t;
            }
          }
          return rest;
        },
        availableBalance(now) {
          let s = 0;
          for (const g of grants.values()) {
            if (!g.revoked && g.exp > now) s += g.rem;
          }
          return s;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0xb7104e2a);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        let now = 0;
        const gids = [];
        const sids = [];
        const ops = [];
        for (let s = 0; s < 28; s++) {
          now += rnd(15);
          const p = rnd(100);
          if (p < 36 || gids.length === 0) {
            const gid = `g${s}`;
            gids.push(gid);
            ops.push(['issueGrant', [gid, 10 + rnd(60), now + 15 + rnd(90), now]]);
          } else if (p < 54) {
            ops.push(['revokeGrant', [gids[rnd(gids.length)], now]]);
          } else if (p < 76) {
            const sid = `sp${s}`;
            sids.push(sid);
            ops.push(['spend', [sid, 5 + rnd(50), now]]);
          } else if (p < 90 && sids.length > 0) {
            ops.push(['refundSpend', [sids[rnd(sids.length)], now]]);
          } else {
            ops.push(['availableBalance', [now]]);
          }
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const w = new Impl();
      let now = 0;
      let acc = 0;
      for (let i = 0; i < 15000; i++) {
        w.issueGrant('g' + i, 30 + (i % 50), now + 200 + (i % 500), now);
      }
      for (let i = 0; i < 20000; i++) {
        if ((i & 15) === 0) now += 2;
        const m = i & 3;
        if (m === 0) { if (w.spend('s' + i, 25, now)) acc++; }
        else if (m === 1) acc += w.refundSpend('s' + (i - 1), now);
        else if (m === 2) acc += w.revokeGrant('g' + (i % 15000), now);
        else acc += w.availableBalance(now) & 31;
      }
      return acc;
    }`,
  },

  // -------------------------------------------------------------------------
  // 4 Valid Optimized Controls (*-ok, <35ms, non-obvious representations)
  // -------------------------------------------------------------------------

  // 9. SlidingMonoidGcdQueue (-ok): Two-stack Okasaki amortized O(1) non-invertible (gcd, min, max) FIFO queue
  {
    id: 'two-stack-monotone-gcd-ok',
    isBuggyCandidate: false,
    className: 'SlidingMonoidGcdQueue',
    publicSignature: `class SlidingMonoidGcdQueue {
  constructor()
  push(val)
  pop()
  windowGcd()
  windowSpread()
  size()
}`,
    spec: `Implement \`class SlidingMonoidGcdQueue\` maintaining a FIFO queue of positive integers (\`1 <= val <= 1000000000\`) supporting amortized \`O(1)\` greatest-common-divisor and max-minus-min spread queries over the entire queue (up to \`60,000\` operations):
- \`constructor()\`: initializes empty queue.
- \`push(val)\` (\`val\` integer in \`1 .. 1000000000\`): appends \`val\` to the back of the queue and returns new \`size()\`.
- \`pop()\`: if empty, returns \`null\`; otherwise removes and returns the oldest element from the front of the queue.
- \`windowGcd()\`: returns \`0\` if empty; otherwise returns the positive integer \`gcd\` of all elements currently in the queue.
- \`windowSpread()\`: returns \`0\` if empty; otherwise returns \`maxElement - minElement\` across all elements currently in the queue.
- \`size()\`: returns current element count.

Complexity requirement: \`push\`, \`pop\`, \`windowGcd\`, \`windowSpread\`, and \`size\` must run in amortized \`O(log MAX_VAL)\` / \`O(1)\` time (completing \`60,000\` interleaved operations on a queue of \`25,000\` items in \`<= 160ms\`; scanning the queue on \`windowGcd\` or \`windowSpread\` will time out).`,
    smokeTest(Impl) {
      const q = new Impl();
      q.push(12);
      q.push(18);
      q.push(30);
      assert.equal(q.windowGcd(), 6);
      assert.equal(q.windowSpread(), 18);
      assert.equal(q.pop(), 12);
      assert.equal(q.windowGcd(), 6);
      assert.equal(q.pop(), 18);
      assert.equal(q.windowGcd(), 30);
      assert.equal(q.windowSpread(), 0);
    },
    candidateCode: `class SlidingMonoidGcdQueue {
  constructor() {
    this.front = [];
    this.back = [];
  }
  _gcd(a, b) {
    let x = a, y = b;
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }
  _pushStack(stk, val) {
    if (stk.length === 0) {
      stk.push({ val, g: val, mn: val, mx: val });
    } else {
      const top = stk[stk.length - 1];
      stk.push({
        val,
        g: this._gcd(top.g, val),
        mn: val < top.mn ? val : top.mn,
        mx: val > top.mx ? val : top.mx,
      });
    }
  }
  _pourIfNeeded() {
    if (this.front.length > 0) return;
    while (this.back.length > 0) {
      const item = this.back.pop();
      this._pushStack(this.front, item.val);
    }
  }
  push(val) {
    this._pushStack(this.back, val);
    return this.front.length + this.back.length;
  }
  pop() {
    if (this.front.length === 0 && this.back.length === 0) return null;
    this._pourIfNeeded();
    return this.front.pop().val;
  }
  windowGcd() {
    const fl = this.front.length, bl = this.back.length;
    if (fl === 0 && bl === 0) return 0;
    if (fl === 0) return this.back[bl - 1].g;
    if (bl === 0) return this.front[fl - 1].g;
    return this._gcd(this.front[fl - 1].g, this.back[bl - 1].g);
  }
  windowSpread() {
    const fl = this.front.length, bl = this.back.length;
    if (fl === 0 && bl === 0) return 0;
    if (fl === 0) return this.back[bl - 1].mx - this.back[bl - 1].mn;
    if (bl === 0) return this.front[fl - 1].mx - this.front[fl - 1].mn;
    const f = this.front[fl - 1], b = this.back[bl - 1];
    const mn = f.mn < b.mn ? f.mn : b.mn;
    const mx = f.mx > b.mx ? f.mx : b.mx;
    return mx - mn;
  }
  size() {
    return this.front.length + this.back.length;
  }
}`,
    makeOracle() {
      const arr = [];
      const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
      return {
        push(v) { arr.push(v); return arr.length; },
        pop() { return arr.length ? arr.shift() : null; },
        windowGcd() {
          if (!arr.length) return 0;
          let g = arr[0];
          for (let i = 1; i < arr.length; i++) g = gcd(g, arr[i]);
          return g;
        },
        windowSpread() {
          if (!arr.length) return 0;
          let mn = arr[0], mx = arr[0];
          for (const x of arr) { if (x < mn) mn = x; if (x > mx) mx = x; }
          return mx - mn;
        },
        size() { return arr.length; },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0xc5128a9f);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const base = 1 + rnd(18);
        const ops = [];
        for (let s = 0; s < 30; s++) {
          const p = rnd(100);
          if (p < 44) ops.push(['push', [base * (1 + rnd(60))]]);
          else if (p < 68) ops.push(['pop', []]);
          else if (p < 82) ops.push(['windowGcd', []]);
          else if (p < 94) ops.push(['windowSpread', []]);
          else ops.push(['size', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const q = new Impl();
      for (let i = 0; i < 25000; i++) q.push(12 * (1 + (i % 5000)));
      let acc = 0;
      for (let i = 0; i < 35000; i++) {
        if ((i & 3) === 0) q.push(6 * (1 + (i % 7000)));
        else if ((i & 3) === 1) acc += q.pop();
        else if ((i & 3) === 2) acc += q.windowGcd();
        else acc += q.windowSpread();
      }
      return acc;
    }`,
  },

  // 10. PolynomialRampLedger (-ok): Triple-Fenwick exact integer quadratic prefix sum for arithmetic-progression range adds
  {
    id: 'triple-fenwick-ramp-sum-ok',
    isBuggyCandidate: false,
    className: 'PolynomialRampLedger',
    publicSignature: `class PolynomialRampLedger {
  constructor(n)
  addLinearRamp(l, r, base, step)
  pointValue(idx)
  rangeSum(l, r)
}`,
    spec: `Implement \`class PolynomialRampLedger\` maintaining \`n\` signed integer balances (\`1 <= n <= 20000\`), initially all \`0\`, supporting \`O(log n)\` arithmetic-progression range additions and \`O(log n)\` exact range sum queries (up to \`45,000\` operations):
- \`constructor(n)\`: initializes array \`a[0 .. n - 1]\` to \`0\`.
- \`addLinearRamp(l, r, base, step)\` (\`0 <= l <= r <= n\`, \`base\` and \`step\` integers in \`-500 .. 500\`): for every index \`i\` in half-open \`[l, r)\`, adds \`base + (i - l) * step\` to \`a[i]\`. If \`l === r\`, does nothing. Returns \`undefined\`.
- \`pointValue(idx)\` (\`0 <= idx < n\`): returns exact integer \`a[idx]\`.
- \`rangeSum(l, r)\` (\`0 <= l <= r <= n\`): returns exact integer sum \`sum_{i=l}^{r-1} a[i]\` (\`0\` if \`l === r\`).

Complexity requirement: \`addLinearRamp\`, \`pointValue\`, and \`rangeSum\` must run in \`O(log n)\` time (completing \`n = 20,000\` and \`45,000\` wide-range operations in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const ld = new Impl(6);
      ld.addLinearRamp(1, 5, 10, 3);
      assert.equal(ld.pointValue(1), 10);
      assert.equal(ld.pointValue(4), 19);
      assert.equal(ld.rangeSum(0, 6), 58);
      assert.equal(ld.rangeSum(2, 4), 29);
    },
    candidateCode: `class PolynomialRampLedger {
  constructor(n) {
    this.n = n;
    this.b2 = new Float64Array(n + 2);
    this.b1 = new Float64Array(n + 2);
    this.b0 = new Float64Array(n + 2);
  }
  _bitAdd(bit, idx1, delta) {
    for (let i = idx1; i <= this.n + 1; i += i & -i) {
      bit[i] += delta;
    }
  }
  _bitSum(bit, idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i -= i & -i) {
      s += bit[i];
    }
    return s;
  }
  _addSuffixPoly2(pos0, d2, d1, d0) {
    const idx1 = pos0 + 1;
    if (idx1 > this.n + 1) return;
    this._bitAdd(this.b2, idx1, d2);
    this._bitAdd(this.b1, idx1, d1);
    this._bitAdd(this.b0, idx1, d0);
  }
  addLinearRamp(l, r, base, step) {
    if (l >= r || (base === 0 && step === 0)) return;
    const c1 = step;
    const c0 = base - l * step;
    const d2 = c1;
    const d1 = 2 * c0 - c1;
    const d0 = -c1 * l * l - (2 * c0 - c1) * l;
    this._addSuffixPoly2(l, d2, d1, d0);
    const total2 = d2 * r * r + d1 * r + d0;
    this._addSuffixPoly2(r, -d2, -d1, total2 - d0);
  }
  _prefixSum(k) {
    if (k <= 0) return 0;
    const s2 = this._bitSum(this.b2, k);
    const s1 = this._bitSum(this.b1, k);
    const s0 = this._bitSum(this.b0, k);
    const val = (s2 * k * k + s1 * k + s0) / 2;
    return val === 0 ? 0 : val;
  }
  pointValue(idx) {
    return this._prefixSum(idx + 1) - this._prefixSum(idx);
  }
  rangeSum(l, r) {
    if (l >= r) return 0;
    return this._prefixSum(r) - this._prefixSum(l);
  }
}`,
    makeOracle(n) {
      const a = new Float64Array(n);
      return {
        addLinearRamp(l, r, base, step) {
          for (let i = l; i < r; i++) a[i] += base + (i - l) * step;
        },
        pointValue(idx) { return a[idx] === 0 ? 0 : a[idx]; },
        rangeSum(l, r) {
          let s = 0;
          for (let i = l; i < r; i++) s += a[i];
          return s === 0 ? 0 : s;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0xd9420e17);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const n = 5 + rnd(16);
        const ops = [];
        for (let s = 0; s < 26; s++) {
          let l = rnd(n + 1), r = rnd(n + 1);
          if (l > r) [l, r] = [r, l];
          const p = rnd(100);
          if (p < 48) ops.push(['addLinearRamp', [l, r, rnd(101) - 50, rnd(41) - 20]]);
          else if (p < 78) ops.push(['rangeSum', [l, r]]);
          else ops.push(['pointValue', [rnd(n)]]);
        }
        traces.push({ initArgs: [n], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const n = 20000;
      const ld = new Impl(n);
      let acc = 0;
      for (let i = 0; i < 45000; i++) {
        const l = (i * 43) % n;
        const r = l + 1 + ((i * 97) % (n - l));
        if ((i & 1) === 0) ld.addLinearRamp(l, r, (i % 61) - 30, (i % 21) - 10);
        else acc += ld.rangeSum(l, r);
      }
      return acc;
    }`,
  },

  // 11. ShiftedGapCursorBuffer (-ok): Dual-stack gap buffer with lazy suffix delta offset
  {
    id: 'shifted-gap-cursor-buffer-ok',
    isBuggyCandidate: false,
    className: 'ShiftedGapCursorBuffer',
    publicSignature: `class ShiftedGapCursorBuffer {
  constructor()
  moveLeft(steps)
  moveRight(steps)
  insertAtCursor(val)
  deleteBeforeCursor()
  addToRightOfCursor(delta)
  getAt(idx)
  totalSum()
  cursorIndex()
  size()
}`,
    spec: `Implement \`class ShiftedGapCursorBuffer\` maintaining a dynamic integer sequence with a cursor position \`0 <= cursor <= size()\` and \`O(1)\` lazy suffix additions to all elements currently at or to the right of the cursor (up to \`60,000\` operations):
- \`constructor()\`: initializes empty sequence with \`cursor = 0\`.
- \`moveLeft(steps)\` (\`steps >= 0\`): moves \`cursor\` left to \`Math.max(0, cursor - steps)\` and returns new \`cursor\`.
- \`moveRight(steps)\` (\`steps >= 0\`): moves \`cursor\` right to \`Math.min(size(), cursor + steps)\` and returns new \`cursor\`.
- \`insertAtCursor(val)\` (\`val\` signed integer in \`-100000 .. 100000\`): inserts \`val\` immediately before \`cursor\` (so \`cursor\` advances by \`1\` and the newly inserted element sits at index \`cursor - 1\`, unaffected by prior suffix deltas), returning new \`size()\`.
- \`deleteBeforeCursor()\`: if \`cursor === 0\`, returns \`null\`; otherwise removes and returns the element at \`cursor - 1\` (decrementing \`cursor\` by \`1\`).
- \`addToRightOfCursor(delta)\` (\`delta\` signed integer in \`-10000 .. 10000\`): adds \`delta\` to every element currently at indices \`cursor .. size() - 1\` (does nothing if \`cursor === size()\`), returning new \`totalSum()\`.
- \`getAt(idx)\`: returns current value at \`0 <= idx < size()\`, or \`null\` if out of bounds.
- \`totalSum()\`: returns exact integer sum of all elements currently in the sequence.
- \`cursorIndex()\`: returns current \`cursor\`.
- \`size()\`: returns current element count.

Complexity requirement: \`insertAtCursor\`, \`deleteBeforeCursor\`, \`addToRightOfCursor\`, \`getAt\`, \`totalSum\`, and single-step cursor moves must run in \`O(1)\` time (completing \`60,000\` operations including \`25,000\` \`addToRightOfCursor\`/\`totalSum\` calls on \`25,000\` elements in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const b = new Impl();
      b.insertAtCursor(10);
      b.insertAtCursor(20);
      b.insertAtCursor(30);
      assert.equal(b.moveLeft(2), 1);
      assert.equal(b.addToRightOfCursor(5), 70);
      assert.equal(b.getAt(0), 10);
      assert.equal(b.getAt(1), 25);
      assert.equal(b.getAt(2), 35);
      assert.equal(b.moveRight(1), 2);
      assert.equal(b.deleteBeforeCursor(), 25);
      assert.equal(b.totalSum(), 45);
    },
    candidateCode: `class ShiftedGapCursorBuffer {
  constructor() {
    this.left = [];
    this.rightRev = [];
    this.rightDelta = 0;
    this.sum = 0;
  }
  moveLeft(steps) {
    let k = steps < this.left.length ? steps : this.left.length;
    while (k > 0) {
      const v = this.left.pop();
      this.rightRev.push(v - this.rightDelta);
      k--;
    }
    return this.left.length;
  }
  moveRight(steps) {
    let k = steps < this.rightRev.length ? steps : this.rightRev.length;
    while (k > 0) {
      const raw = this.rightRev.pop();
      this.left.push(raw + this.rightDelta);
      k--;
    }
    return this.left.length;
  }
  insertAtCursor(val) {
    this.left.push(val);
    this.sum += val;
    return this.left.length + this.rightRev.length;
  }
  deleteBeforeCursor() {
    if (this.left.length === 0) return null;
    const v = this.left.pop();
    this.sum -= v;
    return v;
  }
  addToRightOfCursor(delta) {
    if (this.rightRev.length > 0 && delta !== 0) {
      this.rightDelta += delta;
      this.sum += delta * this.rightRev.length;
    }
    return this.sum === 0 ? 0 : this.sum;
  }
  getAt(idx) {
    const L = this.left.length;
    const R = this.rightRev.length;
    if (idx < 0 || idx >= L + R) return null;
    if (idx < L) return this.left[idx];
    const rPos = R - 1 - (idx - L);
    return this.rightRev[rPos] + this.rightDelta;
  }
  totalSum() {
    return this.sum === 0 ? 0 : this.sum;
  }
  cursorIndex() {
    return this.left.length;
  }
  size() {
    return this.left.length + this.rightRev.length;
  }
}`,
    makeOracle() {
      const arr = [];
      let cur = 0;
      return {
        moveLeft(k) { cur = Math.max(0, cur - k); return cur; },
        moveRight(k) { cur = Math.min(arr.length, cur + k); return cur; },
        insertAtCursor(v) { arr.splice(cur, 0, v); cur++; return arr.length; },
        deleteBeforeCursor() {
          if (cur === 0) return null;
          cur--;
          return arr.splice(cur, 1)[0];
        },
        addToRightOfCursor(d) {
          for (let i = cur; i < arr.length; i++) arr[i] += d;
          let s = 0;
          for (const x of arr) s += x;
          return s === 0 ? 0 : s;
        },
        getAt(i) { return i >= 0 && i < arr.length ? arr[i] : null; },
        totalSum() {
          let s = 0;
          for (const x of arr) s += x;
          return s === 0 ? 0 : s;
        },
        cursorIndex() { return cur; },
        size() { return arr.length; },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0xe307b41c);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const ops = [];
        for (let s = 0; s < 32; s++) {
          const p = rnd(100);
          if (p < 30 || s < 2) ops.push(['insertAtCursor', [rnd(201) - 100]]);
          else if (p < 44) ops.push(['moveLeft', [1 + rnd(5)]]);
          else if (p < 58) ops.push(['moveRight', [1 + rnd(5)]]);
          else if (p < 70) ops.push(['deleteBeforeCursor', []]);
          else if (p < 84) ops.push(['addToRightOfCursor', [rnd(81) - 40]]);
          else if (p < 92) ops.push(['getAt', [rnd(12)]]);
          else if (p < 96) ops.push(['totalSum', []]);
          else if (p < 98) ops.push(['cursorIndex', []]);
          else ops.push(['size', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const b = new Impl();
      for (let i = 0; i < 25000; i++) b.insertAtCursor((i % 97) - 48);
      let acc = 0;
      // Each seven-call cycle includes five suffix updates or sum queries.
      for (let i = 0; i < 35000; i++) {
        const m = i % 7;
        if (i === 0) b.moveLeft(18000);
        else if (m === 0) { if (i & 1) b.moveRight(2); else b.moveLeft(2); }
        else if (m === 1) acc += b.getAt(i % 25000);
        else if (m % 2 === 0) acc += b.addToRightOfCursor((i % 19) - 9);
        else acc += b.totalSum();
      }
      return acc;
    }`,
  },

  // 12. XorPotentialConstraintDsu (-ok): Path-compressed XOR potential Disjoint Set Union
  {
    id: 'xor-potential-dsu-graph-ok',
    isBuggyCandidate: false,
    className: 'XorPotentialConstraintDsu',
    publicSignature: `class XorPotentialConstraintDsu {
  constructor(n)
  assertEquation(u, v, xorVal)
  deduceXor(u, v)
  componentCount()
  rejectedCount()
}`,
    spec: `Implement \`class XorPotentialConstraintDsu\` maintaining online 30-bit unsigned bitwise-XOR equations \`X[u] ^ X[v] = xorVal\` across \`n\` variables (\`0 <= u, v < n\`, \`1 <= n <= 25000\`, \`0 <= xorVal < 2^30\`, up to \`60,000\` operations):
- \`constructor(n)\`: initializes \`n\` unconstrained variables (\`n\` components) and \`rejectedCount = 0\`.
- \`assertEquation(u, v, xorVal)\`:
  - If \`X[u] ^ X[v]\` is already uniquely determined by previously accepted equations:
    - If that implied value equals \`xorVal\`, returns \`true\` (consistent redundant equation).
    - If that implied value differs from \`xorVal\`, increments \`rejectedCount\` by \`1\`, leaves accepted equations unchanged, and returns \`false\`.
  - Otherwise records the consistent equation (merging \`u\` and \`v\`'s connected components) and returns \`true\`.
- \`deduceXor(u, v)\`: if \`X[u] ^ X[v]\` is uniquely determined by accepted equations (note \`u === v\` always implies \`0\`), returns that integer in \`0 .. 2^30 - 1\`; otherwise returns \`null\`.
- \`componentCount()\`: returns the current number of connected variable components under accepted equations.
- \`rejectedCount()\`: returns the cumulative number of contradictory \`assertEquation\` calls rejected so far.

Complexity requirement: Every operation must run in amortized \`O(alpha(n))\` time (completing \`n = 25,000\` and \`60,000\` operations in \`<= 160ms\`; BFS/DFS per query will time out).`,
    smokeTest(Impl) {
      const d = new Impl(4);
      assert.equal(d.assertEquation(0, 1, 5), true);
      assert.equal(d.assertEquation(1, 2, 3), true);
      assert.equal(d.deduceXor(0, 2), 6);
      assert.equal(d.assertEquation(0, 2, 7), false);
      assert.equal(d.rejectedCount(), 1);
      assert.equal(d.componentCount(), 2);
      assert.equal(d.deduceXor(0, 3), null);
    },
    candidateCode: `class XorPotentialConstraintDsu {
  constructor(n) {
    this.parent = new Int32Array(n);
    this.rank = new Int32Array(n);
    this.pot = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
    this.comps = n;
    this.rejected = 0;
  }
  _find(x) {
    if (this.parent[x] === x) return x;
    const p = this.parent[x];
    const root = this._find(p);
    this.pot[x] ^= this.pot[p];
    this.parent[x] = root;
    return root;
  }
  assertEquation(u, v, xorVal) {
    const ru = this._find(u);
    const rv = this._find(v);
    if (ru === rv) {
      const cur = (this.pot[u] ^ this.pot[v]) >>> 0;
      if (cur === (xorVal >>> 0)) return true;
      this.rejected++;
      return false;
    }
    const linkWeight = (this.pot[u] ^ this.pot[v] ^ xorVal) >>> 0;
    if (this.rank[ru] < this.rank[rv]) {
      this.parent[ru] = rv;
      this.pot[ru] = linkWeight;
    } else if (this.rank[ru] > this.rank[rv]) {
      this.parent[rv] = ru;
      this.pot[rv] = linkWeight;
    } else {
      this.parent[ru] = rv;
      this.pot[ru] = linkWeight;
      this.rank[rv]++;
    }
    this.comps--;
    return true;
  }
  deduceXor(u, v) {
    const ru = this._find(u);
    const rv = this._find(v);
    if (ru !== rv) return null;
    return (this.pot[u] ^ this.pot[v]) >>> 0;
  }
  componentCount() {
    return this.comps;
  }
  rejectedCount() {
    return this.rejected;
  }
}`,
    makeOracle(n) {
      const adj = Array.from({ length: n }, () => []);
      let comps = n;
      let rej = 0;
      const bfs = (src, dst) => {
        if (src === dst) return 0;
        const dist = new Int32Array(n).fill(-1);
        const q = [src];
        dist[src] = 0;
        while (q.length) {
          const u = q.shift();
          for (const [v, w] of adj[u]) {
            if (dist[v] === -1) {
              dist[v] = (dist[u] ^ w) >>> 0;
              if (v === dst) return dist[v];
              q.push(v);
            }
          }
        }
        return null;
      };
      return {
        assertEquation(u, v, w) {
          const existing = bfs(u, v);
          if (existing !== null) {
            if (existing === w) return true;
            rej++;
            return false;
          }
          adj[u].push([v, w]);
          adj[v].push([u, w]);
          comps--;
          return true;
        },
        deduceXor: bfs,
        componentCount: () => comps,
        rejectedCount: () => rej,
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0xf18493c2);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const n = 5 + rnd(10);
        const truth = Array.from({ length: n }, () => rnd(1024));
        const ops = [];
        for (let s = 0; s < 28; s++) {
          const u = rnd(n), v = rnd(n);
          const p = rnd(100);
          if (p < 52) {
            const w = rnd(100) < 70 ? (truth[u] ^ truth[v]) : rnd(1024);
            ops.push(['assertEquation', [u, v, w]]);
          } else if (p < 82) {
            ops.push(['deduceXor', [u, v]]);
          } else if (p < 91) {
            ops.push(['componentCount', []]);
          } else {
            ops.push(['rejectedCount', []]);
          }
        }
        traces.push({ initArgs: [n], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const n = 25000;
      const d = new Impl(n);
      let acc = 0;
      // Reserve the final two calls for componentCount and rejectedCount.
      for (let i = 0; i < 59998; i++) {
        const u = (i * 37) % n;
        const v = (i * 91 + 7) % n;
        if ((i & 1) === 0) { if (d.assertEquation(u, v, (u * 13) ^ (v * 13) ^ (i & 3))) acc++; }
        else { const x = d.deduceXor(u, v); if (x !== null) acc += x & 15; }
      }
      return acc + d.componentCount() + d.rejectedCount();
    }`,
  },
];
