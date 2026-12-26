// Tasks 1-6 (six buggy optimized candidates) for greybox-oracle-witness.
// Strictly disjoint from clean-room-oracle-fuzz, refinement-model-fuzzing, and scratch calibrations.
import assert from 'node:assert/strict';

export function makeXorShift(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  return (n) => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % n;
  };
}

export const TASKS_PART1 = [
  // 1. FencedSlotLeasePool: extendClientTtl mutates expiresAt without pushing updated expiry node onto lazy min-heap
  {
    id: 'fenced-slot-lease-pool-bug',
    isBuggyCandidate: true,
    className: 'FencedSlotLeasePool',
    publicSignature: `class FencedSlotLeasePool {
  constructor(capacity)
  acquire(clientId, ttlMs, nowMs)
  renew(slotId, fence, extraMs, nowMs)
  extendClientTtl(clientId, extraMs, nowMs)
  release(slotId, fence, nowMs)
  ownerOf(slotId, nowMs)
  activeCount(nowMs)
}`,
    spec: `Implement \`class FencedSlotLeasePool\` managing \`capacity\` numbered slots (\`0 .. capacity - 1\`, \`1 <= capacity <= 12000\`) with monotonic fence tokens and lazy TTL expiration (non-decreasing \`nowMs >= 0\`, \`ttlMs >= 1\`, \`extraMs >= 1\`, up to \`40,000\` operations):
- \`constructor(capacity)\`: all slots \`0 .. capacity - 1\` start free, and the pool-wide fence counter starts at \`nextFence = 1\`.
- Expiration rule (evaluated at \`nowMs\` at the start of every method): any currently held slot with \`expiresAt <= nowMs\` automatically becomes free before the method acts.
- \`acquire(clientId, ttlMs, nowMs)\`: if all slots are currently held at \`nowMs\`, returns \`null\`. Otherwise allocates the **smallest-index** currently free \`slotId\`, assigns \`fence = nextFence++\` and \`expiresAt = nowMs + ttlMs\`, and returns \`{ slotId, fence }\`.
- \`renew(slotId, fence, extraMs, nowMs)\`: if \`slotId\` is in \`0 .. capacity - 1\` and currently held at \`nowMs\` with matching \`fence\`, extends \`expiresAt = expiresAt + extraMs\` (keeping the same \`fence\`) and returns \`true\`; otherwise returns \`false\`.
- \`extendClientTtl(clientId, extraMs, nowMs)\`: extends \`expiresAt = expiresAt + extraMs\` (keeping each slot's existing \`fence\`) for every slot currently held by \`clientId\` at \`nowMs\`, returning the integer count of extended slots (\`0\` if none).
- \`release(slotId, fence, nowMs)\`: if \`slotId\` is in \`0 .. capacity - 1\` and currently held at \`nowMs\` with matching \`fence\`, frees \`slotId\` immediately and returns \`true\`; otherwise returns \`false\`.
- \`ownerOf(slotId, nowMs)\`: returns current \`clientId\` holding \`slotId\` at \`nowMs\`, or \`null\` if free or out of range.
- \`activeCount(nowMs)\`: returns exact count of slots currently held at \`nowMs\`.

Complexity requirement: \`acquire\`, \`renew\`, \`release\`, \`ownerOf\`, and \`activeCount\` must run in \`O(log capacity)\` amortized time (completing \`capacity = 12,000\` and \`40,000\` operations in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const p = new Impl(3);
      assert.deepEqual(JSON.parse(JSON.stringify(p.acquire('c1', 100, 10))), { slotId: 0, fence: 1 });
      assert.deepEqual(JSON.parse(JSON.stringify(p.acquire('c2', 50, 10))), { slotId: 1, fence: 2 });
      assert.equal(p.activeCount(10), 2);
      assert.equal(p.renew(0, 1, 80, 40), true);
      assert.equal(p.activeCount(70), 1);
      assert.equal(p.ownerOf(1, 70), null);
      assert.equal(p.release(0, 1, 80), true);
      assert.equal(p.activeCount(80), 0);
    },
    candidateCode: `class FencedSlotLeasePool {
  constructor(capacity) {
    this.cap = capacity;
    this.nextFence = 1;
    this.slots = Array.from({ length: capacity }, (_, i) => ({
      id: i,
      holder: null,
      expiresAt: 0,
      fence: 0,
    }));
    this.clientSlots = new Map();
    this.freeHeap = [];
    for (let i = 0; i < capacity; i++) this._pushFree(i);
    this.expHeap = [];
    this.live = 0;
  }
  _pushFree(id) {
    const h = this.freeHeap;
    h.push(id);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p] <= h[i]) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _popFree() {
    const h = this.freeHeap;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && h[l] < h[b]) b = l;
        if (r < n && h[r] < h[b]) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _pushExp(exp, slotId, fence) {
    const h = this.expHeap;
    h.push({ exp, slotId, fence });
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].exp <= h[i].exp) break;
      const t = h[p]; h[p] = h[i]; h[i] = t;
      i = p;
    }
  }
  _popExp() {
    const h = this.expHeap;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0, n = h.length;
      while (true) {
        let b = i, l = (i << 1) + 1, r = l + 1;
        if (l < n && h[l].exp < h[b].exp) b = l;
        if (r < n && h[r].exp < h[b].exp) b = r;
        if (b === i) break;
        const t = h[b]; h[b] = h[i]; h[i] = t;
        i = b;
      }
    }
    return top;
  }
  _freeSlotInternal(s) {
    const set = this.clientSlots.get(s.holder);
    if (set) {
      set.delete(s.id);
      if (set.size === 0) this.clientSlots.delete(s.holder);
    }
    s.holder = null;
    s.expiresAt = 0;
    this.live--;
    this._pushFree(s.id);
  }
  _sweep(nowMs) {
    while (this.expHeap.length && this.expHeap[0].exp <= nowMs) {
      const top = this._popExp();
      const s = this.slots[top.slotId];
      if (s.holder !== null && s.fence === top.fence && s.expiresAt <= nowMs) {
        this._freeSlotInternal(s);
      }
    }
  }
  acquire(clientId, ttlMs, nowMs) {
    this._sweep(nowMs);
    if (this.freeHeap.length === 0) return null;
    const slotId = this._popFree();
    const s = this.slots[slotId];
    s.holder = clientId;
    s.expiresAt = nowMs + ttlMs;
    s.fence = this.nextFence++;
    let set = this.clientSlots.get(clientId);
    if (!set) { set = new Set(); this.clientSlots.set(clientId, set); }
    set.add(slotId);
    this.live++;
    this._pushExp(s.expiresAt, slotId, s.fence);
    return { slotId, fence: s.fence };
  }
  renew(slotId, fence, extraMs, nowMs) {
    this._sweep(nowMs);
    if (slotId < 0 || slotId >= this.cap) return false;
    const s = this.slots[slotId];
    if (s.holder === null || s.fence !== fence) return false;
    s.expiresAt += extraMs;
    this._pushExp(s.expiresAt, slotId, s.fence);
    return true;
  }
  extendClientTtl(clientId, extraMs, nowMs) {
    this._sweep(nowMs);
    const set = this.clientSlots.get(clientId);
    if (!set || set.size === 0) return 0;
    let count = 0;
    for (const slotId of set) {
      const s = this.slots[slotId];
      s.expiresAt += extraMs;
      count++;
    }
    return count;
  }
  release(slotId, fence, nowMs) {
    this._sweep(nowMs);
    if (slotId < 0 || slotId >= this.cap) return false;
    const s = this.slots[slotId];
    if (s.holder === null || s.fence !== fence) return false;
    this._freeSlotInternal(s);
    return true;
  }
  ownerOf(slotId, nowMs) {
    this._sweep(nowMs);
    if (slotId < 0 || slotId >= this.cap) return null;
    return this.slots[slotId].holder;
  }
  activeCount(nowMs) {
    this._sweep(nowMs);
    return this.live;
  }
}`,
    makeOracle(capacity) {
      let nextFence = 1;
      const slots = Array.from({ length: capacity }, () => ({ holder: null, exp: 0, fence: 0 }));
      const sweep = (now) => {
        for (const s of slots) {
          if (s.holder !== null && s.exp <= now) {
            s.holder = null;
            s.exp = 0;
          }
        }
      };
      return {
        acquire(c, ttl, now) {
          sweep(now);
          for (let i = 0; i < capacity; i++) {
            if (slots[i].holder === null) {
              slots[i] = { holder: c, exp: now + ttl, fence: nextFence++ };
              return { slotId: i, fence: slots[i].fence };
            }
          }
          return null;
        },
        renew(id, f, ex, now) {
          sweep(now);
          if (id < 0 || id >= capacity || slots[id].holder === null || slots[id].fence !== f) return false;
          slots[id].exp += ex;
          return true;
        },
        extendClientTtl(c, ex, now) {
          sweep(now);
          let cnt = 0;
          for (const s of slots) {
            if (s.holder === c) {
              s.exp += ex;
              cnt++;
            }
          }
          return cnt;
        },
        release(id, f, now) {
          sweep(now);
          if (id < 0 || id >= capacity || slots[id].holder === null || slots[id].fence !== f) return false;
          slots[id].holder = null;
          slots[id].exp = 0;
          return true;
        },
        ownerOf(id, now) {
          sweep(now);
          return id >= 0 && id < capacity ? slots[id].holder : null;
        },
        activeCount(now) {
          sweep(now);
          return slots.filter((s) => s.holder !== null).length;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x4129b7e1);
      const clients = ['c0', 'c1', 'c2', 'c3'];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const cap = 2 + rnd(6);
        let now = 0;
        let fenceGuess = 1;
        const ops = [];
        for (let s = 0; s < 28; s++) {
          now += rnd(25);
          const r = rnd(100);
          const c = clients[rnd(clients.length)];
          if (r < 34) {
            ops.push(['acquire', [c, 10 + rnd(50), now]]);
            fenceGuess++;
          } else if (r < 50) {
            ops.push(['extendClientTtl', [c, 10 + rnd(40), now]]);
          } else if (r < 64) {
            ops.push(['renew', [rnd(cap), 1 + rnd(Math.max(1, fenceGuess)), 10 + rnd(35), now]]);
          } else if (r < 78) {
            ops.push(['release', [rnd(cap), 1 + rnd(Math.max(1, fenceGuess)), now]]);
          } else if (r < 90) {
            ops.push(['ownerOf', [rnd(cap), now]]);
          } else {
            ops.push(['activeCount', [now]]);
          }
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const p = new Impl(12000);
      let now = 0;
      let acc = 0;
      for (let i = 0; i < 40000; i++) {
        if ((i & 7) === 0) now += 3;
        const c = 'c' + (i & 63);
        const m = i & 7;
        if (m < 3) {
          const g = p.acquire(c, 40 + (i % 90), now);
          if (g) acc += g.slotId;
        } else if (m === 3) {
          acc += p.extendClientTtl(c, 25, now);
        } else if (m === 4) {
          acc += p.activeCount(now);
        } else if (m === 5) {
          if (p.ownerOf(i % 12000, now)) acc++;
        } else {
          p.release(i % 12000, 1 + (i >> 1), now);
        }
      }
      return acc;
    }`,
  },

  // 2. HierarchicalRateLimiter: upsertGroup overwrites g.rate/g.cap before crystallizing accrued lazy refill
  {
    id: 'lazy-rate-token-tree-bug',
    isBuggyCandidate: true,
    className: 'HierarchicalRateLimiter',
    publicSignature: `class HierarchicalRateLimiter {
  constructor(rootCap, rootRatePerSec)
  upsertGroup(groupId, cap, ratePerSec, nowSec)
  tryConsume(groupId, units, nowSec)
  refund(groupId, units, nowSec)
  available(groupId, nowSec)
  rootBalance(nowSec)
}`,
    spec: `Implement \`class HierarchicalRateLimiter\` enforcing two-level lazy token-bucket rate limits across a shared root bucket and per-group child buckets (integer timestamps \`nowSec >= 0\` in non-decreasing order across all calls, up to \`20,000\` groups and \`50,000\` operations):
- \`constructor(rootCap, rootRatePerSec)\` (\`1 <= rootCap <= 10000000\`, \`0 <= rootRatePerSec <= 100000\`): initializes root bucket full (\`rootTokens = rootCap\`) at \`nowSec = 0\`.
- Refill semantics: advancing from \`lastSec\` to \`nowSec\` adds \`(nowSec - lastSec) * ratePerSec\` tokens to a bucket, capped at that bucket's \`cap\`.
- \`upsertGroup(groupId, cap, ratePerSec, nowSec)\` (\`1 <= cap <= 10000000\`, \`0 <= ratePerSec <= 100000\`):
  - If \`groupId\` does not exist yet, creates it at \`nowSec\` initially full (\`tokens = cap\`) with \`ratePerSec\`, returning \`cap\`.
  - If \`groupId\` already exists, **first** refills \`groupId\` up to \`nowSec\` using its **previous** \`(cap, ratePerSec)\`, then clamps \`tokens = Math.min(tokens, cap)\` and updates its configuration to \`(cap, ratePerSec)\` for subsequent time intervals, returning the updated \`tokens\`.
- \`tryConsume(groupId, units, nowSec)\` (\`units >= 1\`): if \`groupId\` is unknown, returns \`false\`. Otherwise refills both \`root\` and \`groupId\` to \`nowSec\`; if \`groupTokens >= units\` AND \`rootTokens >= units\`, deducts \`units\` from **both** and returns \`true\`, else deducts nothing and returns \`false\`.
- \`refund(groupId, units, nowSec)\` (\`units >= 1\`): if \`groupId\` is unknown, returns \`false\`. Otherwise refills both \`root\` and \`groupId\` to \`nowSec\`, adds \`units\` back to \`groupId\` (capped at \`group.cap\`) and \`units\` back to \`root\` (capped at \`rootCap\`), and returns \`true\`.
- \`available(groupId, nowSec)\`: if \`groupId\` is unknown, returns \`0\`; otherwise refills \`root\` and \`groupId\` to \`nowSec\` and returns \`Math.min(groupTokens, rootTokens)\`.
- \`rootBalance(nowSec)\`: refills \`root\` to \`nowSec\` and returns \`rootTokens\`.

Complexity requirement: Every operation must run in \`O(1)\` time (completing \`20,000\` groups and \`50,000\` operations in \`<= 160ms\`; scanning all groups on time advance will time out).`,
    smokeTest(Impl) {
      const rl = new Impl(100, 10);
      assert.equal(rl.upsertGroup('g1', 50, 5, 0), 50);
      assert.equal(rl.tryConsume('g1', 40, 0), true);
      assert.equal(rl.available('g1', 2), 20);
      assert.equal(rl.rootBalance(2), 80);
      assert.equal(rl.refund('g1', 15, 2), true);
      assert.equal(rl.available('g1', 2), 35);
    },
    candidateCode: `class HierarchicalRateLimiter {
  constructor(rootCap, rootRatePerSec) {
    this.rootCap = rootCap;
    this.rootRate = rootRatePerSec;
    this.rootTokens = rootCap;
    this.rootLastSec = 0;
    this.groups = new Map();
  }
  _syncRoot(nowSec) {
    if (nowSec > this.rootLastSec) {
      const added = (nowSec - this.rootLastSec) * this.rootRate;
      const next = this.rootTokens + added;
      this.rootTokens = next > this.rootCap ? this.rootCap : next;
      this.rootLastSec = nowSec;
    }
  }
  _syncGroup(g, nowSec) {
    if (nowSec > g.lastSec) {
      const added = (nowSec - g.lastSec) * g.rate;
      const next = g.tokens + added;
      g.tokens = next > g.cap ? g.cap : next;
      g.lastSec = nowSec;
    }
  }
  upsertGroup(groupId, cap, ratePerSec, nowSec) {
    this._syncRoot(nowSec);
    let g = this.groups.get(groupId);
    if (!g) {
      g = { cap, rate: ratePerSec, tokens: cap, lastSec: nowSec };
      this.groups.set(groupId, g);
      return g.tokens;
    }
    g.rate = ratePerSec;
    g.cap = cap;
    this._syncGroup(g, nowSec);
    if (g.tokens > cap) g.tokens = cap;
    return g.tokens;
  }
  tryConsume(groupId, units, nowSec) {
    this._syncRoot(nowSec);
    const g = this.groups.get(groupId);
    if (!g) return false;
    this._syncGroup(g, nowSec);
    if (g.tokens < units || this.rootTokens < units) return false;
    g.tokens -= units;
    this.rootTokens -= units;
    return true;
  }
  refund(groupId, units, nowSec) {
    this._syncRoot(nowSec);
    const g = this.groups.get(groupId);
    if (!g) return false;
    this._syncGroup(g, nowSec);
    const nextG = g.tokens + units;
    g.tokens = nextG > g.cap ? g.cap : nextG;
    const nextR = this.rootTokens + units;
    this.rootTokens = nextR > this.rootCap ? this.rootCap : nextR;
    return true;
  }
  available(groupId, nowSec) {
    this._syncRoot(nowSec);
    const g = this.groups.get(groupId);
    if (!g) return 0;
    this._syncGroup(g, nowSec);
    return g.tokens < this.rootTokens ? g.tokens : this.rootTokens;
  }
  rootBalance(nowSec) {
    this._syncRoot(nowSec);
    return this.rootTokens;
  }
}`,
    makeOracle(rootCap, rootRatePerSec) {
      let rootTok = rootCap;
      let curSec = 0;
      const groups = new Map();
      const stepTo = (nowSec) => {
        const dt = nowSec - curSec;
        if (dt > 0) {
          rootTok = Math.min(rootCap, rootTok + dt * rootRatePerSec);
          for (const g of groups.values()) {
            g.tokens = Math.min(g.cap, g.tokens + dt * g.rate);
          }
          curSec = nowSec;
        }
      };
      return {
        upsertGroup(id, cap, rate, now) {
          stepTo(now);
          let g = groups.get(id);
          if (!g) {
            g = { cap, rate, tokens: cap };
            groups.set(id, g);
          } else {
            g.cap = cap;
            g.rate = rate;
            g.tokens = Math.min(g.tokens, cap);
          }
          return g.tokens;
        },
        tryConsume(id, u, now) {
          stepTo(now);
          const g = groups.get(id);
          if (!g || g.tokens < u || rootTok < u) return false;
          g.tokens -= u;
          rootTok -= u;
          return true;
        },
        refund(id, u, now) {
          stepTo(now);
          const g = groups.get(id);
          if (!g) return false;
          g.tokens = Math.min(g.cap, g.tokens + u);
          rootTok = Math.min(rootCap, rootTok + u);
          return true;
        },
        available(id, now) {
          stepTo(now);
          const g = groups.get(id);
          return g ? Math.min(g.tokens, rootTok) : 0;
        },
        rootBalance(now) {
          stepTo(now);
          return rootTok;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x52c87109);
      const gids = ['g0', 'g1', 'g2', 'g3'];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rCap = 50 + rnd(200);
        const rRate = rnd(30);
        let now = 0;
        const ops = [];
        for (let s = 0; s < 26; s++) {
          now += rnd(8);
          const g = gids[rnd(gids.length)];
          const p = rnd(100);
          if (p < 28) ops.push(['upsertGroup', [g, 20 + rnd(120), rnd(25), now]]);
          else if (p < 60) ops.push(['tryConsume', [g, 1 + rnd(60), now]]);
          else if (p < 75) ops.push(['refund', [g, 1 + rnd(40), now]]);
          else if (p < 90) ops.push(['available', [g, now]]);
          else ops.push(['rootBalance', [now]]);
        }
        traces.push({ initArgs: [rCap, rRate], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const rl = new Impl(5000000, 1000);
      for (let i = 0; i < 20000; i++) rl.upsertGroup('g' + i, 500, 10, 0);
      let now = 0;
      let acc = 0;
      // 20,000 setup calls plus 6,000 groups of five calls.
      for (let i = 0; i < 24000; i++) {
        if ((i & 3) === 0) now += 1;
        const g = 'g' + (i % 20000);
        if ((i & 3) === 0) acc += rl.tryConsume(g, 20, now) ? 1 : 0;
        else if ((i & 3) === 1) acc += rl.available(g, now);
        else if ((i & 3) === 2) acc += rl.upsertGroup(g, 400 + (i % 200), 5 + (i % 15), now);
        else { rl.refund(g, 10, now); acc += rl.rootBalance(now) & 15; }
      }
      return acc;
    }`,
  },

  // 3. BoostableLfuCache: boost(key, bonusFreq) jumps minFreq to oldFreq + bonusFreq over intermediate buckets
  {
    id: 'minfreq-jump-lfu-cache-bug',
    isBuggyCandidate: true,
    className: 'BoostableLfuCache',
    publicSignature: `class BoostableLfuCache {
  constructor(capacity)
  get(key)
  put(key, value)
  boost(key, bonusFreq)
  remove(key)
  minFrequency()
  size()
}`,
    spec: `Implement \`class BoostableLfuCache\` implementing a capacity-bounded Least-Frequently-Used cache with multi-step frequency boosting (\`1 <= capacity <= 15000\`, up to \`45,000\` operations):
- \`constructor(capacity)\`: initializes empty cache with maximum entry count \`capacity\`.
- \`get(key)\`: if \`key\` is absent, returns \`-1\`. Otherwise increments \`key\`'s frequency by \`1\`, marks \`key\` as most-recently-used within its new frequency tier, and returns its value.
- \`put(key, value)\` (\`value\` non-negative integer):
  - If \`key\` is already present, updates its value, increments its frequency by \`1\`, marks it most-recently-used within its new frequency tier, and returns \`null\` (no eviction).
  - If \`key\` is absent: if \`size() === capacity\`, evicts the entry with the **strictly lowest frequency**, breaking ties by **least-recently-used** within that lowest frequency tier (recording \`evictedKey\`, or \`null\` if no eviction occurred), inserts \`key\` with \`value\` and \`freq = 1\` (as most-recently-used in tier \`1\`), and returns \`evictedKey\`.
- \`boost(key, bonusFreq)\` (\`bonusFreq\` integer in \`1 .. 25\`): if \`key\` is absent, returns \`-1\`. Otherwise increases \`key\`'s frequency by \`bonusFreq\`, marks \`key\` as most-recently-used within its new frequency tier, and returns its new frequency.
- \`remove(key)\`: deletes \`key\` if present and returns \`true\`; otherwise returns \`false\`.
- \`minFrequency()\`: returns the minimum frequency across all currently stored entries, or \`0\` if empty.
- \`size()\`: returns current number of stored entries.

Complexity requirement: \`get\`, \`put\`, \`boost\`, \`remove\`, \`minFrequency\`, and \`size\` must run in \`O(1)\` / \`O(bonusFreq)\` amortized time (completing \`capacity = 12,000\` and \`45,000\` operations in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const c = new Impl(2);
      assert.equal(c.put('a', 10), null);
      assert.equal(c.put('b', 20), null);
      assert.equal(c.get('a'), 10);
      assert.equal(c.put('c', 30), 'b');
      assert.equal(c.get('b'), -1);
      assert.equal(c.minFrequency(), 1);
    },
    candidateCode: `class BoostableLfuCache {
  constructor(capacity) {
    this.cap = capacity;
    this.items = new Map();
    this.tiers = new Map();
    this.minFreq = 0;
  }
  _addToTier(freq, key) {
    let set = this.tiers.get(freq);
    if (!set) {
      set = new Set();
      this.tiers.set(freq, set);
    }
    set.add(key);
  }
  _advanceMinFrom(startFreq) {
    if (this.items.size === 0) {
      this.minFreq = 0;
      return;
    }
    let f = startFreq;
    while (true) {
      const s = this.tiers.get(f);
      if (s && s.size > 0) {
        this.minFreq = f;
        return;
      }
      f++;
    }
  }
  get(key) {
    const rec = this.items.get(key);
    if (!rec) return -1;
    const oldF = rec.freq;
    const set = this.tiers.get(oldF);
    set.delete(key);
    if (set.size === 0) this.tiers.delete(oldF);
    rec.freq = oldF + 1;
    this._addToTier(rec.freq, key);
    if (oldF === this.minFreq && !this.tiers.has(oldF)) {
      this.minFreq = rec.freq;
    }
    return rec.val;
  }
  put(key, value) {
    const existing = this.items.get(key);
    if (existing) {
      existing.val = value;
      this.get(key);
      return null;
    }
    let evictedKey = null;
    if (this.items.size >= this.cap) {
      const minSet = this.tiers.get(this.minFreq);
      evictedKey = minSet.values().next().value;
      minSet.delete(evictedKey);
      if (minSet.size === 0) this.tiers.delete(this.minFreq);
      this.items.delete(evictedKey);
    }
    this.items.set(key, { val: value, freq: 1 });
    this._addToTier(1, key);
    this.minFreq = 1;
    return evictedKey;
  }
  boost(key, bonusFreq) {
    const rec = this.items.get(key);
    if (!rec) return -1;
    const oldF = rec.freq;
    const set = this.tiers.get(oldF);
    set.delete(key);
    if (set.size === 0) this.tiers.delete(oldF);
    const nextF = oldF + bonusFreq;
    rec.freq = nextF;
    this._addToTier(nextF, key);
    if (oldF === this.minFreq && !this.tiers.has(oldF)) {
      this.minFreq = nextF;
    }
    return nextF;
  }
  remove(key) {
    const rec = this.items.get(key);
    if (!rec) return false;
    const f = rec.freq;
    const set = this.tiers.get(f);
    set.delete(key);
    if (set.size === 0) this.tiers.delete(f);
    this.items.delete(key);
    if (this.items.size === 0) {
      this.minFreq = 0;
    } else if (f === this.minFreq && !this.tiers.has(f)) {
      this._advanceMinFrom(f + 1);
    }
    return true;
  }
  minFrequency() {
    return this.items.size === 0 ? 0 : this.minFreq;
  }
  size() {
    return this.items.size;
  }
}`,
    makeOracle(capacity) {
      const map = new Map();
      let tick = 1;
      return {
        get(k) {
          const r = map.get(k);
          if (!r) return -1;
          r.freq += 1;
          r.stamp = tick++;
          return r.val;
        },
        put(k, v) {
          const r = map.get(k);
          if (r) {
            r.val = v;
            r.freq += 1;
            r.stamp = tick++;
            return null;
          }
          let ev = null;
          if (map.size >= capacity) {
            let bestK = null, bestF = Infinity, bestS = Infinity;
            for (const [ck, cr] of map) {
              if (cr.freq < bestF || (cr.freq === bestF && cr.stamp < bestS)) {
                bestF = cr.freq;
                bestS = cr.stamp;
                bestK = ck;
              }
            }
            ev = bestK;
            map.delete(bestK);
          }
          map.set(k, { val: v, freq: 1, stamp: tick++ });
          return ev;
        },
        boost(k, b) {
          const r = map.get(k);
          if (!r) return -1;
          r.freq += b;
          r.stamp = tick++;
          return r.freq;
        },
        remove(k) {
          return map.delete(k);
        },
        minFrequency() {
          if (map.size === 0) return 0;
          let mf = Infinity;
          for (const r of map.values()) if (r.freq < mf) mf = r.freq;
          return mf;
        },
        size() {
          return map.size;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x631a994d);
      const keys = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5'];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const cap = 2 + rnd(4);
        const ops = [];
        for (let s = 0; s < 28; s++) {
          const k = keys[rnd(keys.length)];
          const p = rnd(100);
          if (p < 34) ops.push(['put', [k, rnd(1000)]]);
          else if (p < 58) ops.push(['get', [k]]);
          else if (p < 78) ops.push(['boost', [k, 1 + rnd(6)]]);
          else if (p < 88) ops.push(['remove', [k]]);
          else if (p < 95) ops.push(['minFrequency', []]);
          else ops.push(['size', []]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const c = new Impl(10000);
      let acc = 0;
      for (let i = 0; i < 45000; i++) {
        const k = 'k' + (i % 14000);
        const m = i & 7;
        if (m < 3) { if (c.put(k, i) !== null) acc++; }
        else if (m < 5) acc += c.get(k);
        else if (m === 5) acc += c.boost(k, 1 + (i % 5));
        else if (m === 6) acc += c.minFrequency();
        else if (c.remove('k' + ((i * 7) % 14000))) acc++;
      }
      return acc;
    }`,
  },

  // 4. TaggedByteIntervalMap: erase(lo, hi) strictly inside [seg.lo, seg.hi) undercounts remaining right fragment in bytesByTag
  {
    id: 'interior-split-byte-map-bug',
    isBuggyCandidate: true,
    className: 'TaggedByteIntervalMap',
    publicSignature: `class TaggedByteIntervalMap {
  constructor()
  paint(lo, hi, tag)
  erase(lo, hi)
  tagAt(pos)
  tagBytes(tag)
  segmentCount()
}`,
    spec: `Implement \`class TaggedByteIntervalMap\` maintaining disjoint coalesced half-open integer intervals \`[lo, hi) -> tag\` (\`0 <= lo <= hi <= 1000000\`, \`tag\` non-empty string, up to \`25,000\` operations):
- \`constructor()\`: initializes empty interval map.
- \`paint(lo, hi, tag)\`: if \`lo >= hi\`, does nothing and returns \`segmentCount()\`. Otherwise assigns \`tag\` to every integer position in \`[lo, hi)\` (overwriting any overlapping portions of existing intervals), merges any touching or overlapping intervals that share the exact same \`tag\` into maximal disjoint intervals, and returns the new \`segmentCount()\`.
- \`erase(lo, hi)\`: if \`lo >= hi\`, does nothing and returns \`segmentCount()\`. Otherwise clears all tags from \`[lo, hi)\` (truncating or splitting any straddling interval) and returns the new \`segmentCount()\`.
- \`tagAt(pos)\` (\`0 <= pos < 1000000\`): returns the \`tag\` covering \`pos\`, or \`null\` if uncovered.
- \`tagBytes(tag)\`: returns the exact total integer length \`sum(hi - lo)\` currently covered by \`tag\` (\`0\` if none).
- \`segmentCount()\`: returns the number of maximal disjoint coalesced intervals currently stored.

Complexity requirement: \`tagAt\` and \`tagBytes\` must run in \`O(log K)\` / \`O(1)\` time, and \`paint\`/\`erase\` in \`O(log K + touched)\` amortized time (completing \`25,000\` operations over \`[0, 1000000)\` in \`<= 160ms\`; byte-by-byte arrays of size 1,000,000 scanned per query will time out).`,
    smokeTest(Impl) {
      const m = new Impl();
      assert.equal(m.paint(10, 30, 'red'), 1);
      assert.equal(m.paint(30, 50, 'red'), 1);
      assert.equal(m.tagBytes('red'), 40);
      assert.equal(m.paint(20, 40, 'blue'), 3);
      assert.equal(m.tagAt(25), 'blue');
      assert.equal(m.tagBytes('red'), 20);
      assert.equal(m.erase(0, 15), 3);
      assert.equal(m.tagBytes('red'), 15);
    },
    candidateCode: `class TaggedByteIntervalMap {
  constructor() {
    this.segs = [];
    this.bytes = new Map();
  }
  _addBytes(tag, delta) {
    const cur = (this.bytes.get(tag) ?? 0) + delta;
    if (cur <= 0) this.bytes.delete(tag);
    else this.bytes.set(tag, cur);
  }
  _lowerBoundEnd(pos) {
    let lo = 0, hi = this.segs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.segs[mid].hi < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  paint(lo, hi, tag) {
    if (lo >= hi) return this.segs.length;
    let idx = this._lowerBoundEnd(lo);
    let newLo = lo;
    let newHi = hi;
    const insertItems = [];
    let startIdx = idx;
    while (idx < this.segs.length && this.segs[idx].lo <= hi) {
      const s = this.segs[idx];
      if (s.hi === lo && s.tag !== tag) {
        idx++;
        startIdx = idx;
        continue;
      }
      if (s.lo === hi && s.tag !== tag) {
        break;
      }
      this._addBytes(s.tag, -(s.hi - s.lo));
      if (s.tag === tag) {
        if (s.lo < newLo) newLo = s.lo;
        if (s.hi > newHi) newHi = s.hi;
      } else {
        if (s.lo < lo) {
          insertItems.push({ lo: s.lo, hi: lo, tag: s.tag });
          this._addBytes(s.tag, lo - s.lo);
        }
        if (s.hi > hi) {
          insertItems.push({ lo: hi, hi: s.hi, tag: s.tag });
          this._addBytes(s.tag, s.hi - hi);
        }
      }
      idx++;
    }
    insertItems.push({ lo: newLo, hi: newHi, tag });
    this._addBytes(tag, newHi - newLo);
    insertItems.sort((a, b) => a.lo - b.lo);
    this.segs.splice(startIdx, idx - startIdx, ...insertItems);
    return this.segs.length;
  }
  erase(lo, hi) {
    if (lo >= hi) return this.segs.length;
    let idx = this._lowerBoundEnd(lo + 1);
    const startIdx = idx;
    const repl = [];
    while (idx < this.segs.length && this.segs[idx].lo < hi) {
      const s = this.segs[idx];
      if (s.lo < lo && s.hi > hi) {
        this._addBytes(s.tag, -(s.hi - lo));
        repl.push({ lo: s.lo, hi: lo, tag: s.tag });
        repl.push({ lo: hi, hi: s.hi, tag: s.tag });
      } else if (s.lo < lo) {
        this._addBytes(s.tag, -(s.hi - lo));
        repl.push({ lo: s.lo, hi: lo, tag: s.tag });
      } else if (s.hi > hi) {
        this._addBytes(s.tag, -(hi - s.lo));
        repl.push({ lo: hi, hi: s.hi, tag: s.tag });
      } else {
        this._addBytes(s.tag, -(s.hi - s.lo));
      }
      idx++;
    }
    this.segs.splice(startIdx, idx - startIdx, ...repl);
    return this.segs.length;
  }
  tagAt(pos) {
    let lo = 0, hi = this.segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = this.segs[mid];
      if (pos < s.lo) hi = mid - 1;
      else if (pos >= s.hi) lo = mid + 1;
      else return s.tag;
    }
    return null;
  }
  tagBytes(tag) {
    return this.bytes.get(tag) ?? 0;
  }
  segmentCount() {
    return this.segs.length;
  }
}`,
    makeOracle() {
      const arr = new Array(80).fill(null);
      const countSegs = () => {
        let c = 0, i = 0;
        while (i < arr.length) {
          if (arr[i] === null) { i++; continue; }
          c++;
          const t = arr[i];
          while (i < arr.length && arr[i] === t) i++;
        }
        return c;
      };
      return {
        paint(lo, hi, tag) {
          for (let i = lo; i < hi; i++) arr[i] = tag;
          return countSegs();
        },
        erase(lo, hi) {
          for (let i = lo; i < hi; i++) arr[i] = null;
          return countSegs();
        },
        tagAt(pos) {
          return arr[pos] ?? null;
        },
        tagBytes(tag) {
          let c = 0;
          for (let i = 0; i < arr.length; i++) if (arr[i] === tag) c++;
          return c;
        },
        segmentCount: countSegs,
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x7841de23);
      const tags = ['tA', 'tB', 'tC'];
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const ops = [];
        for (let s = 0; s < 28; s++) {
          let a = rnd(65), b = rnd(65);
          if (a > b) [a, b] = [b, a];
          const tag = tags[rnd(tags.length)];
          const p = rnd(100);
          if (p < 42) ops.push(['paint', [a, b, tag]]);
          else if (p < 68) ops.push(['erase', [a, b]]);
          else if (p < 82) ops.push(['tagBytes', [tag]]);
          else if (p < 93) ops.push(['tagAt', [rnd(65)]]);
          else ops.push(['segmentCount', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const m = new Impl();
      let acc = 0;
      for (let i = 0; i < 25000; i++) {
        const base = (i * 397) % 990000;
        const len = 20 + (i % 400);
        const tag = 't' + (i & 7);
        if ((i & 3) === 0) acc += m.paint(base, base + len, tag);
        else if ((i & 3) === 1) acc += m.erase(base + 5, base + len - 3);
        else if ((i & 3) === 2) acc += m.tagBytes(tag);
        else if (m.tagAt(base + 7)) acc++;
      }
      return acc;
    }`,
  },

  // 5. SlidingWindowOrderStats: circular buffer wrap omission inside resizeLimit(newMaxLen)
  {
    id: 'wrapped-ring-quantile-bug',
    isBuggyCandidate: true,
    className: 'SlidingWindowOrderStats',
    publicSignature: `class SlidingWindowOrderStats {
  constructor(maxLen)
  push(val)
  popOldest()
  resizeLimit(newMaxLen)
  kthSmallest(k)
  windowSum()
  size()
}`,
    spec: `Implement \`class SlidingWindowOrderStats\` maintaining a bounded FIFO sliding window of up to \`maxLen\` integers in \`0 .. 2047\` (\`1 <= maxLen <= 25000\`) with dynamic window resizing and \`O(log 2048)\` order-statistic queries (up to \`45,000\` operations):
- \`constructor(maxLen)\`: initializes empty window with capacity \`maxLen\`.
- \`push(val)\` (\`val\` integer in \`0 .. 2047\`): if \`size() === maxLen\`, first evicts the oldest element in the window; appends \`val\` as newest and returns the new \`size()\`.
- \`popOldest()\`: if empty, returns \`null\`; otherwise removes and returns the oldest element.
- \`resizeLimit(newMaxLen)\` (\`1 <= newMaxLen <= 25000\`): updates \`maxLen = newMaxLen\`. If \`size() > newMaxLen\`, immediately evicts the \`size() - newMaxLen\` oldest elements in FIFO order. Returns the number of elements evicted (\`0\` if none).
- \`kthSmallest(k)\` (\`1 <= k <= size()\`, or returns \`null\` if \`k < 1 || k > size()\`): returns the \`k\`-th smallest value currently in the window (\`k = 1\` is minimum, \`k = size()\` is maximum).
- \`windowSum()\`: returns the exact integer sum of elements currently in the window.
- \`size()\`: returns current element count.

Complexity requirement: \`push\`, \`popOldest\`, \`kthSmallest\`, \`windowSum\`, and \`size\` must run in \`O(log 2048)\` / \`O(1)\` amortized time (completing \`maxLen = 20,000\` and \`45,000\` operations in \`<= 160ms\`; sorting the window on \`kthSmallest\` will time out).`,
    smokeTest(Impl) {
      const w = new Impl(4);
      w.push(30);
      w.push(10);
      w.push(50);
      w.push(20);
      assert.equal(w.kthSmallest(2), 20);
      assert.equal(w.windowSum(), 110);
      w.push(40);
      assert.equal(w.kthSmallest(1), 10);
      assert.equal(w.resizeLimit(2), 2);
      assert.equal(w.windowSum(), 60);
    },
    candidateCode: `class SlidingWindowOrderStats {
  constructor(maxLen) {
    this.maxLen = maxLen;
    this.MAXV = 2048;
    this.bit = new Int32Array(this.MAXV + 1);
    this.ring = new Int32Array(16);
    this.head = 0;
    this.count = 0;
    this.sum = 0;
  }
  _bitAdd(val, delta) {
    for (let i = val + 1; i <= this.MAXV; i += i & -i) {
      this.bit[i] += delta;
    }
  }
  _grow() {
    const oldLen = this.ring.length;
    const next = new Int32Array(oldLen * 2);
    for (let i = 0; i < this.count; i++) {
      next[i] = this.ring[(this.head + i) % oldLen];
    }
    this.ring = next;
    this.head = 0;
  }
  push(val) {
    if (this.count === this.maxLen) {
      this.popOldest();
    }
    if (this.count === this.ring.length) {
      this._grow();
    }
    const tail = (this.head + this.count) % this.ring.length;
    this.ring[tail] = val;
    this.count++;
    this.sum += val;
    this._bitAdd(val, 1);
    return this.count;
  }
  popOldest() {
    if (this.count === 0) return null;
    const v = this.ring[this.head];
    this.head = (this.head + 1) % this.ring.length;
    this.count--;
    this.sum -= v;
    this._bitAdd(v, -1);
    return v;
  }
  resizeLimit(newMaxLen) {
    this.maxLen = newMaxLen;
    if (this.count <= newMaxLen) return 0;
    const drop = this.count - newMaxLen;
    for (let i = 0; i < drop; i++) {
      const v = this.ring[this.head + i];
      this.sum -= v;
      this._bitAdd(v, -1);
    }
    this.head = (this.head + drop) % this.ring.length;
    this.count = newMaxLen;
    return drop;
  }
  kthSmallest(k) {
    if (k < 1 || k > this.count) return null;
    let idx = 0;
    let rem = k;
    for (let step = 1024; step > 0; step >>= 1) {
      const next = idx + step;
      if (next <= this.MAXV && this.bit[next] < rem) {
        idx = next;
        rem -= this.bit[next];
      }
    }
    return idx;
  }
  windowSum() {
    return this.sum;
  }
  size() {
    return this.count;
  }
}`,
    makeOracle(maxLen) {
      let cap = maxLen;
      const arr = [];
      return {
        push(v) {
          if (arr.length === cap) arr.shift();
          arr.push(v);
          return arr.length;
        },
        popOldest() {
          return arr.length ? arr.shift() : null;
        },
        resizeLimit(nCap) {
          cap = nCap;
          let d = 0;
          while (arr.length > cap) {
            arr.shift();
            d++;
          }
          return d;
        },
        kthSmallest(k) {
          if (k < 1 || k > arr.length) return null;
          return [...arr].sort((a, b) => a - b)[k - 1];
        },
        windowSum() {
          let s = 0;
          for (const x of arr) s += x;
          return s;
        },
        size() {
          return arr.length;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x194e7c03);
      const traces = [
        {
          initArgs: [16],
          ops: [
            ...Array.from({ length: 14 }, (_, i) => ['push', [10 + i * 7]]),
            ...Array.from({ length: 12 }, () => ['popOldest', []]),
            ...Array.from({ length: 10 }, (_, i) => ['push', [25 + i * 11]]),
            ['resizeLimit', [3]],
            ['windowSum', []],
            ['kthSmallest', [1]],
            ['kthSmallest', [3]],
            ['size', []],
          ],
        },
      ];
      for (let t = 1; t < 200; t++) {
        const cap = 4 + rnd(18);
        const ops = [];
        for (let s = 0; s < 36; s++) {
          const p = rnd(100);
          if (p < 48) ops.push(['push', [1 + rnd(500)]]);
          else if (p < 62) ops.push(['popOldest', []]);
          else if (p < 76) ops.push(['resizeLimit', [2 + rnd(20)]]);
          else if (p < 90) ops.push(['kthSmallest', [1 + rnd(12)]]);
          else if (p < 96) ops.push(['windowSum', []]);
          else ops.push(['size', []]);
        }
        traces.push({ initArgs: [cap], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const w = new Impl(20000);
      for (let i = 0; i < 20000; i++) w.push((i * 73) & 2047);
      let acc = 0;
      for (let i = 0; i < 25000; i++) {
        const m = i & 3;
        if (m === 0) w.push((i * 41 + 9) & 2047);
        else if (m === 1) acc += w.kthSmallest(1 + (i % 19500));
        else if (m === 2) acc += w.windowSum();
        else if ((i & 63) === 3) w.resizeLimit(19500);
        else if ((i & 63) === 7) w.resizeLimit(20000);
        else acc += w.size();
      }
      return acc;
    }`,
  },

  // 6. DiscreteCallAuction: partial fill in runCross leaves stale orderRec.qty used by later cancel/modifyQty
  {
    id: 'partial-fill-auction-book-bug',
    isBuggyCandidate: true,
    className: 'DiscreteCallAuction',
    publicSignature: `class DiscreteCallAuction {
  constructor()
  submit(orderId, side, price, qty)
  modifyQty(orderId, newQty)
  cancel(orderId)
  previewCross()
  runCross()
  openVolume(side)
}`,
    spec: `Implement \`class DiscreteCallAuction\` managing a discrete-price call-auction order book over integer prices \`1 .. 200\` (up to \`35,000\` operations):
- \`constructor()\`: initializes empty \`"BUY"\` and \`"SELL"\` books.
- \`submit(orderId, side, price, qty)\` (\`side\` in \`"BUY" | "SELL"\`, \`1 <= price <= 200\`, \`qty >= 1\`): if \`orderId\` already exists (open), returns \`false\`. Otherwise places \`orderId\` at the back of \`(side, price)\`'s FIFO queue and returns \`true\`.
- \`modifyQty(orderId, newQty)\` (\`newQty >= 1\`): if \`orderId\` is not currently open, returns \`false\`. If \`newQty <= currentRemainingQty\`, updates remaining quantity to \`newQty\` **preserving** its FIFO position; if \`newQty > currentRemainingQty\`, updates remaining quantity to \`newQty\` and moves \`orderId\` to the **back** of its price level's FIFO queue. Returns \`true\`.
- \`cancel(orderId)\`: if \`orderId\` is currently open, removes it and returns its remaining quantity; otherwise returns \`0\`.
- \`previewCross()\`: for each candidate integer clearing price \`p\` in \`1 .. 200\`, let \`B(p)\` be total open \`"BUY"\` quantity at \`price >= p\` and \`S(p)\` be total open \`"SELL"\` quantity at \`price <= p\`, with crossable \`vol(p) = Math.min(B(p), S(p))\`. If \`max_p vol(p) === 0\`, returns \`{ price: null, volume: 0 }\`. Otherwise selects \`p\` maximizing \`vol(p)\`, breaking ties by smallest imbalance \`Math.abs(B(p) - S(p))\`, then smallest \`p\`, and returns \`{ price: p, volume: vol(p) }\`.
- \`runCross()\`: computes \`{ price, volume } = previewCross()\`. If \`volume === 0\`, returns \`0\`. Otherwise matches \`volume\` units:
  - Consumes eligible \`"BUY"\` levels from **highest price down to \`price\`** (FIFO within each price level), and eligible \`"SELL"\` levels from **lowest price up to \`price\`** (FIFO within each price level).
  - Fully filled orders are removed from open orders; a partially filled order remains at the front of its price level with its reduced remaining quantity. Returns \`volume\`.
- \`openVolume(side)\`: returns total remaining open quantity on \`side\` (\`"BUY"\` or \`"SELL"\`).

Complexity requirement: \`submit\`, \`modifyQty\`, \`cancel\`, and \`openVolume\` must run in \`O(1)\` time and \`previewCross\`/\`runCross\` in \`O(200 + filledOrders)\` time (completing \`35,000\` operations in \`<= 160ms\`).`,
    smokeTest(Impl) {
      const ob = new Impl();
      assert.equal(ob.submit('b1', 'BUY', 105, 10), true);
      assert.equal(ob.submit('s1', 'SELL', 100, 6), true);
      assert.deepEqual(JSON.parse(JSON.stringify(ob.previewCross())), { price: 100, volume: 6 });
      assert.equal(ob.runCross(), 6);
      assert.equal(ob.openVolume('BUY'), 4);
      assert.equal(ob.openVolume('SELL'), 0);
    },
    candidateCode: `class DiscreteCallAuction {
  constructor() {
    this.MAXP = 200;
    this.buyVol = new Int32Array(202);
    this.sellVol = new Int32Array(202);
    this.buyQ = Array.from({ length: 202 }, () => []);
    this.sellQ = Array.from({ length: 202 }, () => []);
    this.buyHead = new Int32Array(202);
    this.sellHead = new Int32Array(202);
    this.orders = new Map();
    this.totalBuy = 0;
    this.totalSell = 0;
  }
  _addVol(side, price, delta) {
    if (side === 'BUY') {
      this.buyVol[price] += delta;
      this.totalBuy += delta;
    } else {
      this.sellVol[price] += delta;
      this.totalSell += delta;
    }
  }
  submit(orderId, side, price, qty) {
    if (this.orders.has(orderId)) return false;
    const node = { orderId, qty, dead: false };
    const rec = { orderId, side, price, qty, node };
    this.orders.set(orderId, rec);
    if (side === 'BUY') this.buyQ[price].push(node);
    else this.sellQ[price].push(node);
    this._addVol(side, price, qty);
    return true;
  }
  modifyQty(orderId, newQty) {
    const rec = this.orders.get(orderId);
    if (!rec) return false;
    const delta = newQty - rec.qty;
    this._addVol(rec.side, rec.price, delta);
    if (newQty <= rec.qty) {
      rec.qty = newQty;
      rec.node.qty = newQty;
    } else {
      rec.node.dead = true;
      const nextNode = { orderId, qty: newQty, dead: false };
      rec.qty = newQty;
      rec.node = nextNode;
      if (rec.side === 'BUY') this.buyQ[rec.price].push(nextNode);
      else this.sellQ[rec.price].push(nextNode);
    }
    return true;
  }
  cancel(orderId) {
    const rec = this.orders.get(orderId);
    if (!rec) return 0;
    const rem = rec.qty;
    rec.node.dead = true;
    this.orders.delete(orderId);
    this._addVol(rec.side, rec.price, -rem);
    return rem;
  }
  previewCross() {
    if (this.totalBuy === 0 || this.totalSell === 0) return { price: null, volume: 0 };
    const cumBuy = new Int32Array(202);
    let bAcc = 0;
    for (let p = this.MAXP; p >= 1; p--) {
      bAcc += this.buyVol[p];
      cumBuy[p] = bAcc;
    }
    let sAcc = 0;
    let bestP = null;
    let bestVol = 0;
    let bestImb = Infinity;
    for (let p = 1; p <= this.MAXP; p++) {
      sAcc += this.sellVol[p];
      const b = cumBuy[p];
      const v = b < sAcc ? b : sAcc;
      if (v > 0) {
        const imb = Math.abs(b - sAcc);
        if (v > bestVol || (v === bestVol && imb < bestImb)) {
          bestVol = v;
          bestImb = imb;
          bestP = p;
        }
      }
    }
    return bestVol === 0 ? { price: null, volume: 0 } : { price: bestP, volume: bestVol };
  }
  _drainSide(isBuy, startP, endP, stepP, targetVol) {
    let need = targetVol;
    const qArr = isBuy ? this.buyQ : this.sellQ;
    const hArr = isBuy ? this.buyHead : this.sellHead;
    const side = isBuy ? 'BUY' : 'SELL';
    for (let p = startP; isBuy ? p >= endP : p <= endP; p += stepP) {
      if (need <= 0) break;
      const q = qArr[p];
      let h = hArr[p];
      while (h < q.length && need > 0) {
        const node = q[h];
        if (node.dead) {
          h++;
          continue;
        }
        if (node.qty <= need) {
          need -= node.qty;
          this._addVol(side, p, -node.qty);
          node.dead = true;
          this.orders.delete(node.orderId);
          h++;
        } else {
          node.qty -= need;
          this._addVol(side, p, -need);
          need = 0;
        }
      }
      if (h > 32 && h * 2 >= q.length) {
        qArr[p] = q.slice(h);
        hArr[p] = 0;
      } else {
        hArr[p] = h;
      }
    }
  }
  runCross() {
    const { price, volume } = this.previewCross();
    if (volume === 0 || price === null) return 0;
    this._drainSide(true, this.MAXP, price, -1, volume);
    this._drainSide(false, 1, price, 1, volume);
    return volume;
  }
  openVolume(side) {
    return side === 'BUY' ? this.totalBuy : this.totalSell;
  }
}`,
    makeOracle() {
      const orders = new Map();
      let seq = 1;
      return {
        submit(id, side, price, qty) {
          if (orders.has(id)) return false;
          orders.set(id, { id, side, price, qty, prio: seq++ });
          return true;
        },
        modifyQty(id, nq) {
          const o = orders.get(id);
          if (!o) return false;
          if (nq > o.qty) o.prio = seq++;
          o.qty = nq;
          return true;
        },
        cancel(id) {
          const o = orders.get(id);
          if (!o) return 0;
          orders.delete(id);
          return o.qty;
        },
        previewCross() {
          let bestP = null, bestV = 0, bestImb = Infinity;
          for (let p = 1; p <= 200; p++) {
            let b = 0, s = 0;
            for (const o of orders.values()) {
              if (o.side === 'BUY' && o.price >= p) b += o.qty;
              if (o.side === 'SELL' && o.price <= p) s += o.qty;
            }
            const v = Math.min(b, s);
            if (v > 0) {
              const imb = Math.abs(b - s);
              if (v > bestV || (v === bestV && imb < bestImb)) {
                bestV = v;
                bestImb = imb;
                bestP = p;
              }
            }
          }
          return bestV === 0 ? { price: null, volume: 0 } : { price: bestP, volume: bestV };
        },
        runCross() {
          const { price, volume } = this.previewCross();
          if (volume === 0) return 0;
          const buys = [...orders.values()]
            .filter((o) => o.side === 'BUY' && o.price >= price)
            .sort((a, b) => b.price - a.price || a.prio - b.prio);
          const sells = [...orders.values()]
            .filter((o) => o.side === 'SELL' && o.price <= price)
            .sort((a, b) => a.price - b.price || a.prio - b.prio);
          for (const list of [buys, sells]) {
            let need = volume;
            for (const o of list) {
              if (need <= 0) break;
              const take = Math.min(o.qty, need);
              o.qty -= take;
              need -= take;
              if (o.qty === 0) orders.delete(o.id);
            }
          }
          return volume;
        },
        openVolume(side) {
          let v = 0;
          for (const o of orders.values()) if (o.side === side) v += o.qty;
          return v;
        },
      };
    },
    genHiddenTraces() {
      const rnd = makeXorShift(0x8831a5f2);
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const ops = [];
        const ids = [];
        for (let s = 0; s < 26; s++) {
          const p = rnd(100);
          if (p < 42 || ids.length === 0) {
            const id = `o${s}`;
            ids.push(id);
            ops.push(['submit', [id, rnd(2) === 0 ? 'BUY' : 'SELL', 90 + rnd(20), 1 + rnd(30)]]);
          } else if (p < 58) {
            ops.push(['modifyQty', [ids[rnd(ids.length)], 1 + rnd(35)]]);
          } else if (p < 72) {
            ops.push(['cancel', [ids[rnd(ids.length)]]]);
          } else if (p < 84) {
            ops.push(['previewCross', []]);
          } else if (p < 94) {
            ops.push(['runCross', []]);
          } else {
            ops.push(['openVolume', [rnd(2) === 0 ? 'BUY' : 'SELL']]);
          }
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `function bench(Impl) {
      const ob = new Impl();
      let acc = 0;
      for (let i = 0; i < 35000; i++) {
        const m = i & 7;
        if (m < 4) ob.submit('o' + i, (i & 1) ? 'BUY' : 'SELL', 1 + ((i * 37) % 200), 5 + (i % 40));
        else if (m === 4) ob.modifyQty('o' + (i >> 1), 10 + (i % 50));
        else if (m === 5) acc += ob.cancel('o' + (i - 3));
        else if (m === 6) acc += ob.runCross();
        else acc += ob.openVolume('BUY');
      }
      return acc;
    }`,
  },
];
