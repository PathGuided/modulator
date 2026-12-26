// Eight stateful data-structure tasks for refinement-model-fuzzing.
// Each task defines:
// - public specification and asymptotic complexity contract,
// - an independent mathematical specification oracle `makeOracle`,
// - a deterministic 200-trace hidden differential test generator `genHiddenTraces`,
// - a large-scale asymptotic complexity benchmark `benchScript` (<30ms for O(log N) reference,
//   >160ms timeout for functionally-correct O(N)-per-op naive cheats),
// - `referenceCode` (verified O(log N) / amortized O(1) implementation), and
// - `naiveCheatCode` (verified functionally-correct O(N) implementation that MUST fail the complexity gate).

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

// In the recorded order-book and subtree trials, the draw pattern locked
// the low bits into short cycles. Keep those streams available for replay.
function traceRng(seed, recordedTraces) {
  const draw = makeRng(seed);
  return recordedTraces ? draw : () => draw() >>> 8;
}

export const TASKS = [
  {
    id: 'coalescing-interval-map',
    className: 'CoalescingIntervalMap',
    spec: `Implement \`class CoalescingIntervalMap\` maintaining disjoint, maximally coalesced half-open integer intervals \`[l, r)\` (\`0 <= l < r <= 1_000_000_000\`) mapped to safe integer values:

- \`constructor()\`: initializes an empty interval map.
- \`setRange(l, r, val)\`: if \`l >= r\`, makes no change and returns \`this.segmentCount()\`. Otherwise assigns integer \`val\` to every integer in \`[l, r)\`, splitting or removing any overlapped existing intervals, and **coalescing** any adjacent intervals \`[a, b)\` and \`[b, c)\` that now have the exact same value into \`[a, c)\`. Returns \`this.segmentCount()\`.
- \`addOnCovered(l, r, delta)\`: if \`l >= r\`, makes no change and returns \`this.segmentCount()\`. Otherwise adds integer \`delta\` **only to already-covered integers** inside \`[l, r)\` (uncovered gaps inside \`[l, r)\` remain uncovered!), splitting partially overlapped intervals at \`l\` and \`r\`, and **re-coalescing** adjacent intervals whenever the updated value now equals an adjacent interval's value. Returns \`this.segmentCount()\`.
- \`clearRange(l, r)\`: if \`l >= r\`, makes no change and returns \`this.segmentCount()\`. Otherwise removes coverage for all integers in \`[l, r)\` (splitting an interval into left and right pieces if \`[l, r)\` punches a hole strictly inside it). Returns \`this.segmentCount()\`.
- \`getAt(x)\`: returns the integer value covering integer \`x\`, or \`null\` if \`x\` is uncovered.
- \`segmentCount()\`: returns the current number of maximally coalesced disjoint intervals.
- \`totalCovered()\`: returns the exact sum of lengths \`(r - l)\` across all covered intervals (\`0\` if empty).
- \`weightedSum()\`: returns the exact sum of \`(r - l) * val\` across all covered intervals (\`0\` if empty; values are bounded so totals fit in safe integers).

Complexity requirement: coordinates span up to \`10^9\` (per-coordinate arrays/maps are impossible), and \`14,000\` active segments with \`16,000\` interleaved queries/updates must finish in well under \`120ms\` (binary search / tree over coalesced segments with incrementally maintained \`totalCovered\` and \`weightedSum\`; linear scans over all segments on \`getAt\` or recomputing sums from scratch will time out).`,
    makeOracle() {
      let segs = [];
      function normalize() {
        const next = [];
        for (const s of segs) {
          if (s.l >= s.r) continue;
          if (next.length && next[next.length - 1].r === s.l && next[next.length - 1].v === s.v) {
            next[next.length - 1].r = s.r;
          } else {
            next.push({ l: s.l, r: s.r, v: s.v });
          }
        }
        segs = next;
      }
      return {
        setRange(l, r, val) {
          if (l >= r) return segs.length;
          const out = [];
          let inserted = false;
          for (const s of segs) {
            if (s.r <= l) { out.push(s); continue; }
            if (!inserted) { out.push({ l, r, v: val }); inserted = true; }
            if (s.l < l) out.splice(out.length - 1, 0, { l: s.l, r: l, v: s.v });
            if (s.r > r) out.push({ l: Math.max(s.l, r), r: s.r, v: s.v });
          }
          if (!inserted) out.push({ l, r, v: val });
          segs = out;
          normalize();
          return segs.length;
        },
        addOnCovered(l, r, delta) {
          if (l >= r || delta === 0) return segs.length;
          const out = [];
          for (const s of segs) {
            if (s.r <= l || s.l >= r) { out.push(s); continue; }
            if (s.l < l) out.push({ l: s.l, r: l, v: s.v });
            out.push({ l: Math.max(s.l, l), r: Math.min(s.r, r), v: s.v + delta });
            if (s.r > r) out.push({ l: r, r: s.r, v: s.v });
          }
          segs = out;
          normalize();
          return segs.length;
        },
        clearRange(l, r) {
          if (l >= r) return segs.length;
          const out = [];
          for (const s of segs) {
            if (s.r <= l || s.l >= r) { out.push(s); continue; }
            if (s.l < l) out.push({ l: s.l, r: l, v: s.v });
            if (s.r > r) out.push({ l: r, r: s.r, v: s.v });
          }
          segs = out;
          normalize();
          return segs.length;
        },
        getAt(x) {
          for (const s of segs) if (s.l <= x && x < s.r) return s.v;
          return null;
        },
        segmentCount() { return segs.length; },
        totalCovered() { let c = 0; for (const s of segs) c += s.r - s.l; return c; },
        weightedSum() { let w = 0; for (const s of segs) w += (s.r - s.l) * s.v; return w; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(10007 + t * 97);
        const span = t % 4 === 0 ? 1000000000 : (12 + (rng() % 28));
        const ops = [];
        for (let s = 0; s < 38; s++) {
          let l = rng() % span, r = rng() % span;
          if (l > r && (rng() % 6 !== 0)) [l, r] = [r, l];
          const k = rng() % 10;
          if (k < 3) ops.push(['setRange', [l, r, (rng() % 7) - 3]]);
          else if (k < 5) ops.push(['addOnCovered', [l, r, (rng() % 7) - 3]]);
          else if (k === 5) ops.push(['clearRange', [l, r]]);
          else if (k === 6) ops.push(['getAt', [rng() % span]]);
          else if (k === 7) ops.push(['segmentCount', []]);
          else if (k === 8) ops.push(['totalCovered', []]);
          else ops.push(['weightedSum', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 1357911 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const ds = new Impl();
        for (let i = 0; i < 12000; i++) {
          ds.setRange(i * 1000, i * 1000 + 600, (i % 5) - 2);
        }
        let acc = 0;
        for (let q = 0; q < 14000; q++) {
          const m = q % 12;
          if (m < 6) acc += ds.getAt((rnd() % 12000) * 1000 + (rnd() % 900)) ?? 0;
          else if (m < 10) acc += ds.totalCovered() + ds.weightedSum();
          else if (m === 10) {
            const base = (rnd() % 11990) * 1000 + 300;
            acc += ds.addOnCovered(base, base + 2200, 1);
          } else {
            const base = (rnd() % 11995) * 1000 + 200;
            if (q & 1) acc += ds.clearRange(base, base + 1200);
            else acc += ds.setRange(base, base + 1200, (q % 5) - 2);
          }
        }
        return acc;
      })
    `,
    referenceCode: `
      class CoalescingIntervalMap {
        constructor() {
          this.segs = []; // sorted disjoint { l, r, v }
          this.cov = 0;
          this.wsum = 0;
        }
        // first index with seg.r > x
        _lowerBoundEnd(x) {
          let lo = 0, hi = this.segs.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.segs[mid].r <= x) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        }
        setRange(l, r, val) {
          if (l >= r) return this.segs.length;
          let i = this._lowerBoundEnd(l);
          if (i > 0 && this.segs[i - 1].r === l && this.segs[i - 1].v === val) {
            i--;
            l = this.segs[i].l;
          }
          let j = i;
          const tailPieces = [];
          while (j < this.segs.length && this.segs[j].l <= r) {
            const s = this.segs[j];
            if (s.l === r && s.v !== val) break;
            this.cov -= (s.r - s.l);
            this.wsum -= (s.r - s.l) * s.v;
            if (s.l < l) {
              if (s.v === val) {
                l = s.l;
              } else {
                tailPieces.unshift({ l: s.l, r: l, v: s.v });
              }
            }
            if (s.r > r) {
              if (s.v === val) {
                r = s.r;
              } else {
                tailPieces.push({ l: r, r: s.r, v: s.v });
              }
            }
            j++;
          }
          const repl = [];
          for (const p of tailPieces) {
            if (p.r <= l) {
              repl.push(p);
              this.cov += p.r - p.l;
              this.wsum += (p.r - p.l) * p.v;
            }
          }
          repl.push({ l, r, v: val });
          this.cov += r - l;
          this.wsum += (r - l) * val;
          for (const p of tailPieces) {
            if (p.l >= r) {
              repl.push(p);
              this.cov += p.r - p.l;
              this.wsum += (p.r - p.l) * p.v;
            }
          }
          this.segs.splice(i, j - i, ...repl);
          return this.segs.length;
        }
        clearRange(l, r) {
          if (l >= r) return this.segs.length;
          const i = this._lowerBoundEnd(l);
          let j = i;
          const repl = [];
          while (j < this.segs.length && this.segs[j].l < r) {
            const s = this.segs[j];
            this.cov -= s.r - s.l;
            this.wsum -= (s.r - s.l) * s.v;
            if (s.l < l) {
              repl.push({ l: s.l, r: l, v: s.v });
              this.cov += l - s.l;
              this.wsum += (l - s.l) * s.v;
            }
            if (s.r > r) {
              repl.push({ l: r, r: s.r, v: s.v });
              this.cov += s.r - r;
              this.wsum += (s.r - r) * s.v;
            }
            j++;
          }
          if (j > i || repl.length) this.segs.splice(i, j - i, ...repl);
          return this.segs.length;
        }
        addOnCovered(l, r, delta) {
          if (l >= r || delta === 0) return this.segs.length;
          let i = this._lowerBoundEnd(l);
          if (i >= this.segs.length || this.segs[i].l >= r) return this.segs.length;
          let startIdx = Math.max(0, i - 1);
          let j = i;
          while (j < this.segs.length && this.segs[j].l < r) j++;
          let endIdx = Math.min(this.segs.length, j + 1);
          const repl = [];
          const pushCoalesced = (nl, nr, nv) => {
            if (nl >= nr) return;
            if (repl.length && repl[repl.length - 1].r === nl && repl[repl.length - 1].v === nv) {
              repl[repl.length - 1].r = nr;
            } else {
              repl.push({ l: nl, r: nr, v: nv });
            }
            this.cov += nr - nl;
            this.wsum += (nr - nl) * nv;
          };
          for (let k = startIdx; k < endIdx; k++) {
            const s = this.segs[k];
            this.cov -= s.r - s.l;
            this.wsum -= (s.r - s.l) * s.v;
            if (s.r <= l || s.l >= r) {
              pushCoalesced(s.l, s.r, s.v);
            } else {
              if (s.l < l) pushCoalesced(s.l, l, s.v);
              pushCoalesced(Math.max(s.l, l), Math.min(s.r, r), s.v + delta);
              if (s.r > r) pushCoalesced(r, s.r, s.v);
            }
          }
          this.segs.splice(startIdx, endIdx - startIdx, ...repl);
          return this.segs.length;
        }
        getAt(x) {
          const i = this._lowerBoundEnd(x);
          if (i < this.segs.length && this.segs[i].l <= x && x < this.segs[i].r) return this.segs[i].v;
          return null;
        }
        segmentCount() { return this.segs.length; }
        totalCovered() { return this.cov; }
        weightedSum() { return this.wsum; }
      }
    `,
    naiveCheatCode: `
      class CoalescingIntervalMap {
        constructor() { this.segs = []; }
        _norm() {
          const n = [];
          for (const s of this.segs) {
            if (s.l >= s.r) continue;
            if (n.length && n[n.length - 1].r === s.l && n[n.length - 1].v === s.v) n[n.length - 1].r = s.r;
            else n.push({ l: s.l, r: s.r, v: s.v });
          }
          this.segs = n;
        }
        setRange(l, r, val) {
          if (l >= r) return this.segs.length;
          const out = []; let ins = false;
          for (const s of this.segs) {
            if (s.r <= l) { out.push(s); continue; }
            if (!ins) { out.push({ l, r, v: val }); ins = true; }
            if (s.l < l) out.splice(out.length - 1, 0, { l: s.l, r: l, v: s.v });
            if (s.r > r) out.push({ l: Math.max(s.l, r), r: s.r, v: s.v });
          }
          if (!ins) out.push({ l, r, v: val });
          this.segs = out; this._norm(); return this.segs.length;
        }
        addOnCovered(l, r, d) {
          if (l >= r || d === 0) return this.segs.length;
          const out = [];
          for (const s of this.segs) {
            if (s.r <= l || s.l >= r) { out.push(s); continue; }
            if (s.l < l) out.push({ l: s.l, r: l, v: s.v });
            out.push({ l: Math.max(s.l, l), r: Math.min(s.r, r), v: s.v + d });
            if (s.r > r) out.push({ l: r, r: s.r, v: s.v });
          }
          this.segs = out; this._norm(); return this.segs.length;
        }
        clearRange(l, r) {
          if (l >= r) return this.segs.length;
          const out = [];
          for (const s of this.segs) {
            if (s.r <= l || s.l >= r) { out.push(s); continue; }
            if (s.l < l) out.push({ l: s.l, r: l, v: s.v });
            if (s.r > r) out.push({ l: r, r: s.r, v: s.v });
          }
          this.segs = out; this._norm(); return this.segs.length;
        }
        getAt(x) { for (const s of this.segs) if (s.l <= x && x < s.r) return s.v; return null; }
        segmentCount() { return this.segs.length; }
        totalCovered() { let c = 0; for (const s of this.segs) c += s.r - s.l; return c; }
        weightedSum() { let w = 0; for (const s of this.segs) w += (s.r - s.l) * s.v; return w; }
      }
    `,
  },

  {
    id: 'pinned-ttl-byte-cache',
    className: 'PinnedTtlByteCache',
    spec: `Implement \`class PinnedTtlByteCache\` maintaining a byte-capacity LRU cache with per-entry TTL expirations, pinning, and dynamic capacity resizing. Timestamps \`now\` passed across successive method calls are non-decreasing safe integers (\`now >= 0\`).

Expiry rule (applies at the start of EVERY method taking \`now\`):
- Any entry with \`expireAt <= now\` is **expired** and immediately removed from the cache (**even if it was pinned**), freeing its \`bytes\`.

Methods:
- \`constructor(maxBytes)\`: initializes an empty cache with integer capacity \`maxBytes >= 1\`.
- \`put(now, key, value, bytes, ttl)\` (\`bytes >= 1\`, \`ttl >= 1\`):
  1. Purge all expired entries (\`expireAt <= now\`).
  2. If \`key\` is currently live, updating it preserves its current \`pinned\` boolean; if \`key\` is new (or just expired), \`pinned\` starts as \`false\`.
  3. Let \`otherPinnedBytes\` be the total \`bytes\` of all currently live pinned entries **other than \`key\`**. If \`otherPinnedBytes + bytes > this.maxBytes\`, the entry cannot fit even after evicting all other unpinned entries: **reject** by returning \`false\` **without modifying \`key\` (if live) and without evicting any live unpinned entries**.
  4. Otherwise, insert/update \`key\` with \`(value, bytes, expireAt = now + ttl)\`, mark \`key\` as most-recently-used (if unpinned), and while \`totalUsedBytes > this.maxBytes\`, evict the **least-recently-used unpinned** live entry (**never evicting \`key\` itself**). Return \`true\`.
- \`get(now, key)\`: purge expired; if \`key\` is not live, return \`null\`. Otherwise mark \`key\` as most-recently-used (if unpinned; does NOT modify \`expireAt\`) and return \`value\`.
- \`extendTtl(now, key, extraTtl)\` (\`extraTtl >= 1\`): purge expired; if \`key\` is not live, return \`false\`. Otherwise increase \`key\`'s \`expireAt\` by \`+extraTtl\`, mark \`key\` as most-recently-used (if unpinned), and return \`true\`.
- \`pin(now, key)\`: purge expired; if \`key\` is not live, return \`false\`. Sets \`key.pinned = true\` (removing it from LRU eviction eligibility) and returns \`true\`.
- \`unpin(now, key)\`: purge expired; if \`key\` is not live, return \`false\`. If \`key\` was pinned, sets \`key.pinned = false\` and places \`key\` as **most-recently-used** among unpinned entries (if already unpinned, leaves its LRU position unchanged!). Returns \`true\`.
- \`resizeMaxBytes(now, newMaxBytes)\` (\`newMaxBytes >= 1\`): purge expired; if total \`bytes\` of currently live **pinned** entries exceeds \`newMaxBytes\`, **reject** by returning \`false\` without changing \`maxBytes\` or evicting any entry. Otherwise set \`maxBytes = newMaxBytes\`, evict least-recently-used unpinned entries until \`usedBytes <= newMaxBytes\`, and return \`true\`.
- \`usedBytes(now)\`: purge expired; return total \`bytes\` of all live entries.
- \`size(now)\`: purge expired; return count of all live entries.

Complexity requirement: \`12,000\` live entries and \`8,000\` operations must complete in well under \`120ms\` (\`O(log n)\` / amortized \`O(1)\` via an intrusive doubly-linked LRU list of unpinned entries + a lazy-deletion min-heap on \`expireAt\`; scanning the map on every call to purge expired entries or find the LRU entry will time out).`,
    makeOracle(maxBytes) {
      let cap = maxBytes;
      let tick = 0;
      const map = new Map(); // key -> { val, bytes, exp, pinned, order }
      function purge(now) {
        for (const [k, e] of [...map.entries()]) {
          if (e.exp <= now) map.delete(k);
        }
      }
      function used() { let s = 0; for (const e of map.values()) s += e.bytes; return s; }
      function evictToCap(protectKey = null) {
        while (used() > cap) {
          let victimK = null, victimOrd = Infinity;
          for (const [k, e] of map.entries()) {
            if (!e.pinned && k !== protectKey && e.order < victimOrd) {
              victimOrd = e.order;
              victimK = k;
            }
          }
          map.delete(victimK);
        }
      }
      return {
        put(now, key, value, bytes, ttl) {
          purge(now);
          let otherPinned = 0;
          for (const [k, e] of map.entries()) {
            if (e.pinned && k !== key) otherPinned += e.bytes;
          }
          if (otherPinned + bytes > cap) return false;
          const old = map.get(key);
          const pinned = old ? old.pinned : false;
          map.set(key, { val: value, bytes, exp: now + ttl, pinned, order: ++tick });
          evictToCap(key);
          return true;
        },
        get(now, key) {
          purge(now);
          const e = map.get(key);
          if (!e) return null;
          if (!e.pinned) e.order = ++tick;
          return e.val;
        },
        extendTtl(now, key, extraTtl) {
          purge(now);
          const e = map.get(key);
          if (!e) return false;
          e.exp += extraTtl;
          if (!e.pinned) e.order = ++tick;
          return true;
        },
        pin(now, key) {
          purge(now);
          const e = map.get(key);
          if (!e) return false;
          e.pinned = true;
          return true;
        },
        unpin(now, key) {
          purge(now);
          const e = map.get(key);
          if (!e) return false;
          if (e.pinned) {
            e.pinned = false;
            e.order = ++tick;
          }
          return true;
        },
        resizeMaxBytes(now, newMaxBytes) {
          purge(now);
          let pinnedSum = 0;
          for (const e of map.values()) if (e.pinned) pinnedSum += e.bytes;
          if (pinnedSum > newMaxBytes) return false;
          cap = newMaxBytes;
          evictToCap(null);
          return true;
        },
        usedBytes(now) { purge(now); return used(); },
        size(now) { purge(now); return map.size; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(22003 + t * 113);
        const initCap = 6 + (rng() % 20);
        const keyPool = 2 + (rng() % 10);
        let now = 0;
        const ops = [];
        for (let s = 0; s < 42; s++) {
          now += rng() % 4;
          const k = rng() % 12;
          const key = 'k' + (rng() % keyPool);
          if (k < 4) ops.push(['put', [now, key, (rng() % 90) + 1, 1 + (rng() % 10), 1 + (rng() % 12)]]);
          else if (k < 6) ops.push(['get', [now, key]]);
          else if (k === 6) ops.push(['extendTtl', [now, key, 1 + (rng() % 8)]]);
          else if (k === 7) ops.push(['pin', [now, key]]);
          else if (k === 8) ops.push(['unpin', [now, key]]);
          else if (k === 9) ops.push(['resizeMaxBytes', [now, 4 + (rng() % 24)]]);
          else if (k === 10) ops.push(['usedBytes', [now]]);
          else ops.push(['size', [now]]);
        }
        traces.push({ initArgs: [initCap], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 2468135 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const ds = new Impl(50000);
        let now = 0;
        for (let i = 0; i < 10000; i++) {
          ds.put(now, i, i * 3, 4, 20000 + (rnd() % 30000));
          if ((i & 7) === 0) ds.pin(now, i);
        }
        let acc = 0;
        for (let q = 0; q < 6500; q++) {
          now += 2;
          const k = q % 6;
          const id = rnd() % 11000;
          if (k === 0) acc += ds.put(now, id, q, 3 + (q & 3), 5000 + (rnd() % 15000)) ? 1 : 0;
          else if (k === 1) acc += ds.get(now, id) ?? 0;
          else if (k === 2) acc += ds.extendTtl(now, id, 4000) ? 1 : 0;
          else if (k === 3) acc += (q & 1) ? (ds.pin(now, id) ? 1 : 0) : (ds.unpin(now, id) ? 1 : 0);
          else if (k === 4) acc += ds.usedBytes(now) + ds.size(now);
          else acc += ds.resizeMaxBytes(now, 45000 + (q % 8000)) ? 1 : 0;
        }
        return acc;
      })
    `,
    referenceCode: `
      class PinnedTtlByteCache {
        constructor(maxBytes) {
          this.maxBytes = maxBytes;
          this.map = new Map();
          this.used = 0;
          this.pinnedBytes = 0;
          this.head = { prev: null, next: null };
          this.tail = { prev: null, next: null };
          this.head.next = this.tail;
          this.tail.prev = this.head;
          this.heap = []; // [{ exp, node, gen }]
        }
        _attachMru(node) {
          const last = this.tail.prev;
          last.next = node;
          node.prev = last;
          node.next = this.tail;
          this.tail.prev = node;
          node.inList = true;
        }
        _detach(node) {
          if (!node.inList) return;
          node.prev.next = node.next;
          node.next.prev = node.prev;
          node.prev = null;
          node.next = null;
          node.inList = false;
        }
        _pushExp(node) {
          const item = { exp: node.exp, node, gen: node.gen };
          const h = this.heap;
          h.push(item);
          let i = h.length - 1;
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (h[p].exp <= h[i].exp) break;
            const t = h[p]; h[p] = h[i]; h[i] = t;
            i = p;
          }
        }
        _popExp() {
          const h = this.heap;
          const top = h[0];
          const last = h.pop();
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
        _removeNode(node) {
          if (node.dead) return;
          node.dead = true;
          this.map.delete(node.key);
          this.used -= node.bytes;
          if (node.pinned) this.pinnedBytes -= node.bytes;
          else this._detach(node);
        }
        _purge(now) {
          while (this.heap.length && this.heap[0].exp <= now) {
            const top = this._popExp();
            if (!top.node.dead && top.node.gen === top.gen) {
              this._removeNode(top.node);
            }
          }
        }
        _evictToCap(protectNode) {
          let cur = this.head.next;
          while (this.used > this.maxBytes && cur !== this.tail) {
            const nxt = cur.next;
            if (cur !== protectNode) this._removeNode(cur);
            cur = nxt;
          }
        }
        put(now, key, value, bytes, ttl) {
          this._purge(now);
          const existing = this.map.get(key);
          const otherPinned = this.pinnedBytes - (existing && existing.pinned ? existing.bytes : 0);
          if (otherPinned + bytes > this.maxBytes) return false;
          if (existing) {
            this.used += bytes - existing.bytes;
            if (existing.pinned) this.pinnedBytes += bytes - existing.bytes;
            existing.val = value;
            existing.bytes = bytes;
            existing.exp = now + ttl;
            existing.gen++;
            this._pushExp(existing);
            if (!existing.pinned) {
              this._detach(existing);
              this._attachMru(existing);
            }
            this._evictToCap(existing);
            return true;
          }
          const node = { key, val: value, bytes, exp: now + ttl, pinned: false, gen: 1, dead: false, prev: null, next: null, inList: false };
          this.map.set(key, node);
          this.used += bytes;
          this._attachMru(node);
          this._pushExp(node);
          this._evictToCap(node);
          return true;
        }
        get(now, key) {
          this._purge(now);
          const node = this.map.get(key);
          if (!node) return null;
          if (!node.pinned) {
            this._detach(node);
            this._attachMru(node);
          }
          return node.val;
        }
        extendTtl(now, key, extraTtl) {
          this._purge(now);
          const node = this.map.get(key);
          if (!node) return false;
          node.exp += extraTtl;
          node.gen++;
          this._pushExp(node);
          if (!node.pinned) {
            this._detach(node);
            this._attachMru(node);
          }
          return true;
        }
        pin(now, key) {
          this._purge(now);
          const node = this.map.get(key);
          if (!node) return false;
          if (!node.pinned) {
            node.pinned = true;
            this.pinnedBytes += node.bytes;
            this._detach(node);
          }
          return true;
        }
        unpin(now, key) {
          this._purge(now);
          const node = this.map.get(key);
          if (!node) return false;
          if (node.pinned) {
            node.pinned = false;
            this.pinnedBytes -= node.bytes;
            this._attachMru(node);
          }
          return true;
        }
        resizeMaxBytes(now, newMaxBytes) {
          this._purge(now);
          if (this.pinnedBytes > newMaxBytes) return false;
          this.maxBytes = newMaxBytes;
          this._evictToCap(null);
          return true;
        }
        usedBytes(now) { this._purge(now); return this.used; }
        size(now) { this._purge(now); return this.map.size; }
      }
    `,
    naiveCheatCode: `
      class PinnedTtlByteCache {
        constructor(maxBytes) { this.cap = maxBytes; this.t = 0; this.m = new Map(); }
        _p(now) { for (const [k, e] of [...this.m.entries()]) if (e.exp <= now) this.m.delete(k); }
        _u() { let s = 0; for (const e of this.m.values()) s += e.bytes; return s; }
        _ev(pk) {
          while (this._u() > this.cap) {
            let vk = null, vo = Infinity;
            for (const [k, e] of this.m.entries()) if (!e.pinned && k !== pk && e.ord < vo) { vo = e.ord; vk = k; }
            this.m.delete(vk);
          }
        }
        put(now, k, v, b, ttl) {
          this._p(now);
          let op = 0; for (const [x, e] of this.m.entries()) if (e.pinned && x !== k) op += e.bytes;
          if (op + b > this.cap) return false;
          const old = this.m.get(k);
          this.m.set(k, { val: v, bytes: b, exp: now + ttl, pinned: old ? old.pinned : false, ord: ++this.t });
          this._ev(k); return true;
        }
        get(now, k) { this._p(now); const e = this.m.get(k); if (!e) return null; if (!e.pinned) e.ord = ++this.t; return e.val; }
        extendTtl(now, k, ex) { this._p(now); const e = this.m.get(k); if (!e) return false; e.exp += ex; if (!e.pinned) e.ord = ++this.t; return true; }
        pin(now, k) { this._p(now); const e = this.m.get(k); if (!e) return false; e.pinned = true; return true; }
        unpin(now, k) { this._p(now); const e = this.m.get(k); if (!e) return false; if (e.pinned) { e.pinned = false; e.ord = ++this.t; } return true; }
        resizeMaxBytes(now, nm) {
          this._p(now); let ps = 0; for (const e of this.m.values()) if (e.pinned) ps += e.bytes;
          if (ps > nm) return false; this.cap = nm; this._ev(null); return true;
        }
        usedBytes(now) { this._p(now); return this._u(); }
        size(now) { this._p(now); return this.m.size; }
      }
    `,
  },

  {
    id: 'lazy-progression-mod-tree',
    className: 'LazyProgressionModTree',
    spec: `Implement \`class LazyProgressionModTree\` maintaining a 0-indexed array \`a[0..n-1]\` of integers modulo \`MOD = 1_000_003\` (so every element is always normalized into \`0 .. 1_000_002\`):

- \`constructor(initialArray)\`: initializes \`n = initialArray.length\` (\`1 <= n <= 50,000\`), normalizing each \`a[i] = ((initialArray[i] % 1000003) + 1000003) % 1000003\`. Do not mutate \`initialArray\`.
- \`rangeAffine(l, r, mul, add)\`: for every \`i\` with \`0 <= l <= i < r <= n\`, updates \`a[i] = (((a[i] * norm(mul)) + norm(add)) % 1000003)\` where \`norm(x) = ((x % 1000003) + 1000003) % 1000003\`. No-op if \`l >= r\`.
- \`rangeAddProgression(l, r, base, step)\`: for every \`i\` with \`0 <= l <= i < r <= n\`, adds the arithmetic progression term \`base + (i - l) * step\` modulo \`1_000_003\` to \`a[i]\` (note: \`base\` and \`step\` may be negative, zero, or larger than \`MOD\`). No-op if \`l >= r\`.
- \`rangeAssign(l, r, val)\`: for every \`i\` with \`0 <= l <= i < r <= n\`, sets \`a[i] = ((val % 1000003) + 1000003) % 1000003\`. No-op if \`l >= r\`.
- \`rangeSum(l, r)\`: returns \`(sum_{i=l}^{r-1} a[i]) % 1000003\` in \`0 .. 1_000_002\` (returns \`0\` if \`l >= r\`).
- \`getAt(idx)\`: returns \`a[idx]\` in \`0 .. 1_000_002\`.

Note: \`MOD = 1_000_003\` is small enough that \`MOD * MOD < Number.MAX_SAFE_INTEGER\`, so standard JavaScript numbers will not overflow if reduced modulo \`1_000_003\` at each step.
Complexity requirement: \`n = 45,000\` and \`8,000\` full-width interleaved operations must finish in well under \`120ms\` (\`O(log n)\` per operation via a lazy segment tree composing \`(mul, addConst, addSlope)\` tags; \`O(n)\` array loops per operation will time out).`,
    makeOracle(init) {
      const MOD = 1000003;
      const norm = x => ((x % MOD) + MOD) % MOD;
      const a = init.map(norm);
      return {
        rangeAffine(l, r, mul, add) {
          const m = norm(mul), b = norm(add);
          for (let i = l; i < r; i++) a[i] = (a[i] * m + b) % MOD;
        },
        rangeAddProgression(l, r, base, step) {
          const b = norm(base), s = norm(step);
          for (let i = l; i < r; i++) a[i] = (a[i] + b + ((i - l) % MOD) * s) % MOD;
        },
        rangeAssign(l, r, val) {
          const v = norm(val);
          for (let i = l; i < r; i++) a[i] = v;
        },
        rangeSum(l, r) {
          let s = 0;
          for (let i = l; i < r; i++) s = (s + a[i]) % MOD;
          return s;
        },
        getAt(idx) { return a[idx]; },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(33013 + t * 79);
        const n = 1 + (rng() % 26);
        const init = Array.from({ length: n }, () => (rng() % 4000001) - 2000000);
        const ops = [];
        for (let s = 0; s < 38; s++) {
          let l = rng() % (n + 1), r = rng() % (n + 1);
          if (l > r && (rng() % 6 !== 0)) [l, r] = [r, l];
          if (l > r) l = r;
          const k = rng() % 6;
          if (k === 0) ops.push(['rangeAffine', [l, r, (rng() % 3000001) - 1500000, (rng() % 3000001) - 1500000]]);
          else if (k === 1) ops.push(['rangeAddProgression', [l, r, (rng() % 3000001) - 1500000, (rng() % 3000001) - 1500000]]);
          else if (k === 2) ops.push(['rangeAssign', [l, r, (rng() % 3000001) - 1500000]]);
          else if (k < 5) ops.push(['rangeSum', [l, r]]);
          else ops.push(['getAt', [rng() % n]]);
        }
        traces.push({ initArgs: [init], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 3141592 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const n = 30000;
        const init = new Array(n);
        for (let i = 0; i < n; i++) init[i] = i * 17 - 5000;
        const ds = new Impl(init);
        let acc = 0;
        for (let q = 0; q < 4500; q++) {
          const l = rnd() % 500, r = n - (rnd() % 500);
          const k = q % 5;
          if (k === 0) ds.rangeAffine(l, r, (rnd() % 97) - 48, (rnd() % 1001) - 500);
          else if (k === 1) ds.rangeAddProgression(l, r, (rnd() % 501) - 250, (rnd() % 31) - 15);
          else if (k === 2 && (q % 20 === 2)) ds.rangeAssign(l, r, (rnd() % 2001) - 1000);
          else if (k === 3) acc += ds.rangeSum(l, r);
          else acc += ds.getAt(rnd() % n);
        }
        return acc;
      })
    `,
    referenceCode: `
      class LazyProgressionModTree {
        constructor(initialArray) {
          this.MOD = 1000003;
          this.n = initialArray.length;
          const sz = 4 * this.n + 4;
          this.sum = new Float64Array(sz);
          this.mul = new Float64Array(sz);
          this.addB = new Float64Array(sz);
          this.addS = new Float64Array(sz);
          this.dirty = new Uint8Array(sz);
          this._build(1, 0, this.n, initialArray);
        }
        _norm(x) { const m = this.MOD; const r = x % m; return r < 0 ? r + m : r; }
        _build(u, l, r, arr) {
          this.mul[u] = 1;
          if (r - l === 1) {
            this.sum[u] = this._norm(arr[l]);
            return;
          }
          const mid = (l + r) >> 1;
          this._build(u << 1, l, mid, arr);
          this._build((u << 1) | 1, mid, r, arr);
          this.sum[u] = (this.sum[u << 1] + this.sum[(u << 1) | 1]) % this.MOD;
        }
        // Apply a[i] = M * a[i] + B + S * i on node [l, r)
        _apply(u, l, r, M, B, S) {
          const MOD = this.MOD;
          const len = r - l;
          const idxSum = ((len * (l + r - 1)) / 2) % MOD;
          this.sum[u] = (M * this.sum[u] + B * len + S * idxSum) % MOD;
          this.mul[u] = (M * this.mul[u]) % MOD;
          this.addB[u] = (M * this.addB[u] + B) % MOD;
          this.addS[u] = (M * this.addS[u] + S) % MOD;
          this.dirty[u] = 1;
        }
        _push(u, l, r) {
          if (!this.dirty[u]) return;
          const mid = (l + r) >> 1;
          const M = this.mul[u], B = this.addB[u], S = this.addS[u];
          this._apply(u << 1, l, mid, M, B, S);
          this._apply((u << 1) | 1, mid, r, M, B, S);
          this.mul[u] = 1;
          this.addB[u] = 0;
          this.addS[u] = 0;
          this.dirty[u] = 0;
        }
        _upd(u, l, r, ql, qr, M, B, S) {
          if (qr <= l || r <= ql) return;
          if (ql <= l && r <= qr) { this._apply(u, l, r, M, B, S); return; }
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          this._upd(u << 1, l, mid, ql, qr, M, B, S);
          this._upd((u << 1) | 1, mid, r, ql, qr, M, B, S);
          this.sum[u] = (this.sum[u << 1] + this.sum[(u << 1) | 1]) % this.MOD;
        }
        rangeAffine(l, r, mul, add) {
          if (l >= r) return;
          this._upd(1, 0, this.n, l, r, this._norm(mul), this._norm(add), 0);
        }
        rangeAssign(l, r, val) {
          if (l >= r) return;
          this._upd(1, 0, this.n, l, r, 0, this._norm(val), 0);
        }
        rangeAddProgression(l, r, base, step) {
          if (l >= r) return;
          const S = this._norm(step);
          const B = this._norm(this._norm(base) - (l % this.MOD) * S);
          this._upd(1, 0, this.n, l, r, 1, B, S);
        }
        rangeSum(ql, qr) { return ql >= qr ? 0 : this._qry(1, 0, this.n, ql, qr); }
        _qry(u, l, r, ql, qr) {
          if (qr <= l || r <= ql) return 0;
          if (ql <= l && r <= qr) return this.sum[u];
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          return (this._qry(u << 1, l, mid, ql, qr) + this._qry((u << 1) | 1, mid, r, ql, qr)) % this.MOD;
        }
        getAt(idx) { return this.rangeSum(idx, idx + 1); }
      }
    `,
    naiveCheatCode: `
      class LazyProgressionModTree {
        constructor(init) { this.M = 1000003; this.a = init.map(x => ((x % this.M) + this.M) % this.M); }
        _n(x) { return ((x % this.M) + this.M) % this.M; }
        rangeAffine(l, r, mul, add) { const m = this._n(mul), b = this._n(add); for (let i = l; i < r; i++) this.a[i] = (this.a[i] * m + b) % this.M; }
        rangeAddProgression(l, r, base, step) { const b = this._n(base), s = this._n(step); for (let i = l; i < r; i++) this.a[i] = (this.a[i] + b + ((i - l) % this.M) * s) % this.M; }
        rangeAssign(l, r, v) { const x = this._n(v); for (let i = l; i < r; i++) this.a[i] = x; }
        rangeSum(l, r) { let s = 0; for (let i = l; i < r; i++) s = (s + this.a[i]) % this.M; return s; }
        getAt(i) { return this.a[i]; }
      }
    `,
  },

  {
    id: 'limit-order-book',
    className: 'LimitOrderBook',
    spec: `Implement \`class LimitOrderBook\` maintaining a single-instrument price-time (FIFO) exchange order book:

- \`constructor()\`: initializes an empty book with \`executedNotional = 0\`.
- \`submit(id, side, price, qty, mode)\`:
  - \`id\` is a unique string/integer identifier (if \`id\` is currently resting on the book, reject immediately and return \`0\` without modifying the book; cancelled or completely filled IDs are no longer resting).
  - \`side\` is \`"buy"\` or \`"sell"\`; \`price >= 1\` and \`qty >= 1\` are safe integers; \`mode\` is \`"GTC"\`, \`"IOC"\`, \`"FOK"\`, or \`"POST_ONLY"\`.
  - Matching prices: a \`"buy"\` at \`price\` matches resting \`"sell"\` orders with \`askPrice <= price\` (lowest \`askPrice\` first, ties by earliest resting FIFO queue position). A \`"sell"\` at \`price\` matches resting \`"buy"\` orders with \`bidPrice >= price\` (highest \`bidPrice\` first, ties by earliest resting FIFO queue position).
  - Every fill executes at the **resting maker order's price**, adding \`fillQty * makerPrice\` to \`executedNotional\`.
  - Mode rules:
    - \`"POST_ONLY"\`: if at least 1 unit would immediately match against the opposite side, **reject** completely (0 fills, does not rest, returns \`0\`); otherwise rest the full \`qty\` on the book and return \`0\` (0 units filled immediately).
    - \`"FOK"\` (Fill-Or-Kill): if total available opposite-side resting volume at matchable prices (\`<= price\` for buy, \`>= price\` for sell) is strictly less than \`qty\`, **reject** completely (**0 fills, opposite resting orders remain completely untouched**, returns \`0\`); otherwise fill all \`qty\` immediately and return \`qty\`.
    - \`"IOC"\`: match immediately as much as possible up to \`qty\`, cancel any unfilled remainder (never rests), and return total filled quantity.
    - \`"GTC"\`: match immediately as much as possible up to \`qty\`, rest any positive remainder at the back of \`price\`'s FIFO queue, and return total immediately filled quantity.
- \`cancel(id)\`: if \`id\` is currently resting, removes it and returns \`true\`; otherwise returns \`false\`.
- \`amend(id, newPrice, newQty)\` (\`newPrice >= 1\`, \`newQty >= 0\`):
  - If \`id\` is not currently resting, returns \`-1\`.
  - If \`newQty === 0\`, cancels \`id\` and returns \`0\`.
  - **Queue-priority retention rule**: if \`newPrice === oldPrice\` AND \`newQty <= oldQty\`, update the resting order's remaining quantity to \`newQty\` **in-place, preserving its exact FIFO queue position**, and return \`0\` (0 immediate fills).
  - Otherwise (\`newPrice !== oldPrice\` OR \`newQty > oldQty\`), the order **loses FIFO priority**: remove the old resting order and immediately process \`(id, side, newPrice, newQty, "GTC")\` (matching aggressively if \`newPrice\` crosses the opposite book, resting any remainder at the back of \`newPrice\`'s FIFO queue), returning the immediately filled quantity!
- \`bestBid()\`: returns highest resting \`"buy"\` price, or \`null\` if no resting buys.
- \`bestAsk()\`: returns lowest resting \`"sell"\` price, or \`null\` if no resting sells.
- \`volumeAt(side, price)\`: returns total resting quantity at \`(side, price)\` (\`0\` if none).
- \`executedNotional()\`: returns cumulative \`sum(fillQty * makerPrice)\` across all trades executed so far.

Complexity requirement: \`12,000\` resting orders across \`6,000\` distinct price levels and \`8,000\` operations must finish in well under \`120ms\` (binary heaps over active price levels + O(1) intrusive doubly-linked FIFO queues per price level + order hash map; sorting or scanning all resting orders/levels on \`bestBid\`/\`bestAsk\`/\`submit\` will time out).`,
    makeOracle() {
      let seq = 0;
      let notional = 0;
      const orders = new Map(); // id -> { id, side, price, qty, seq }
      function oppositeEligible(side, price) {
        const list = [];
        for (const o of orders.values()) {
          if (side === 'buy' && o.side === 'sell' && o.price <= price) list.push(o);
          if (side === 'sell' && o.side === 'buy' && o.price >= price) list.push(o);
        }
        list.sort((a, b) => {
          if (a.price !== b.price) return side === 'buy' ? a.price - b.price : b.price - a.price;
          return a.seq - b.seq;
        });
        return list;
      }
      function submit(id, side, price, qty, mode) {
        if (orders.has(id)) return 0;
        const elig = oppositeEligible(side, price);
        if (mode === 'POST_ONLY') {
          if (elig.length > 0) return 0;
          orders.set(id, { id, side, price, qty, seq: ++seq });
          return 0;
        }
        if (mode === 'FOK') {
          let avail = 0;
          for (const m of elig) avail += m.qty;
          if (avail < qty) return 0;
        }
        let rem = qty, filled = 0;
        for (const m of elig) {
          if (rem === 0) break;
          const take = Math.min(rem, m.qty);
          m.qty -= take;
          rem -= take;
          filled += take;
          notional += take * m.price;
          if (m.qty === 0) orders.delete(m.id);
        }
        if (rem > 0 && mode === 'GTC') {
          orders.set(id, { id, side, price, qty: rem, seq: ++seq });
        }
        return filled;
      }
      return {
        submit,
        cancel(id) { return orders.delete(id); },
        amend(id, newPrice, newQty) {
          const o = orders.get(id);
          if (!o) return -1;
          if (newQty === 0) { orders.delete(id); return 0; }
          if (newPrice === o.price && newQty <= o.qty) {
            o.qty = newQty;
            return 0;
          }
          const side = o.side;
          orders.delete(id);
          return submit(id, side, newPrice, newQty, 'GTC');
        },
        bestBid() {
          let b = null;
          for (const o of orders.values()) if (o.side === 'buy' && (b === null || o.price > b)) b = o.price;
          return b;
        },
        bestAsk() {
          let a = null;
          for (const o of orders.values()) if (o.side === 'sell' && (a === null || o.price < a)) a = o.price;
          return a;
        },
        volumeAt(side, price) {
          let v = 0;
          for (const o of orders.values()) if (o.side === side && o.price === price) v += o.qty;
          return v;
        },
        executedNotional() { return notional; },
      };
    },
    genHiddenTraces({ recordedTraces = false } = {}) {
      const traces = [];
      const modes = ['GTC', 'GTC', 'IOC', 'FOK', 'POST_ONLY'];
      for (let t = 0; t < 200; t++) {
        const rng = traceRng(44027 + t * 107, recordedTraces);
        const idPool = 4 + (rng() % 12);
        const ops = [];
        for (let s = 0; s < 42; s++) {
          const k = rng() % 12;
          const id = 'o' + (rng() % idPool);
          const side = (rng() & 1) ? 'buy' : 'sell';
          const price = 8 + (rng() % 10);
          if (k < 5) ops.push(['submit', [id, side, price, 1 + (rng() % 12), modes[rng() % modes.length]]]);
          else if (k < 7) ops.push(['amend', [id, 8 + (rng() % 10), rng() % 14]]);
          else if (k === 7) ops.push(['cancel', [id]]);
          else if (k === 8) ops.push(['bestBid', []]);
          else if (k === 9) ops.push(['bestAsk', []]);
          else if (k === 10) ops.push(['volumeAt', [side, price]]);
          else ops.push(['executedNotional', []]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 8642097 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const ds = new Impl();
        for (let i = 0; i < 6000; i++) {
          ds.submit('b' + i, 'buy', 1000 + (i % 3500), 5 + (i & 7), 'GTC');
          ds.submit('s' + i, 'sell', 5000 + (i % 3500), 5 + (i & 7), 'GTC');
        }
        let acc = 0;
        const modes = ['GTC', 'IOC', 'FOK', 'POST_ONLY'];
        for (let q = 0; q < 8000; q++) {
          const k = q % 6;
          if (k === 0) acc += ds.bestBid() ?? 0;
          else if (k === 1) acc += ds.bestAsk() ?? 0;
          else if (k === 2) acc += ds.submit('x' + q, (q & 1) ? 'buy' : 'sell', 4400 + (rnd() % 1200), 3 + (q & 7), modes[q & 3]);
          else if (k === 3) acc += ds.amend('b' + (rnd() % 6000), 1000 + (rnd() % 3600), 2 + (q & 7));
          else if (k === 4) acc += ds.cancel('s' + (rnd() % 6000)) ? 1 : 0;
          else acc += ds.volumeAt('buy', 4000 + (q % 500)) + (ds.executedNotional() & 1023);
        }
        return acc;
      })
    `,
    referenceCode: `
      class LimitOrderBook {
        constructor() {
          this.orders = new Map();
          this.buyLevels = new Map();  // price -> level { price, vol, head, tail, inHeap }
          this.sellLevels = new Map();
          this.bidHeap = []; // max-heap of prices
          this.askHeap = []; // min-heap of prices
          this.notional = 0;
        }
        _pushHeap(h, price, isMax) {
          h.push(price);
          let i = h.length - 1;
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (isMax ? h[p] >= h[i] : h[p] <= h[i]) break;
            const t = h[p]; h[p] = h[i]; h[i] = t;
            i = p;
          }
        }
        _popHeap(h, isMax) {
          const top = h[0], last = h.pop();
          if (h.length) {
            h[0] = last;
            let i = 0, n = h.length;
            while (true) {
              let b = i, l = (i << 1) + 1, r = l + 1;
              if (l < n && (isMax ? h[l] > h[b] : h[l] < h[b])) b = l;
              if (r < n && (isMax ? h[r] > h[b] : h[r] < h[b])) b = r;
              if (b === i) break;
              const t = h[b]; h[b] = h[i]; h[i] = t;
              i = b;
            }
          }
          return top;
        }
        _getOrCreateLevel(side, price) {
          const map = side === 'buy' ? this.buyLevels : this.sellLevels;
          let lvl = map.get(price);
          if (!lvl) {
            const head = { prev: null, next: null };
            const tail = { prev: head, next: null };
            head.next = tail;
            lvl = { price, vol: 0, head, tail, inHeap: false };
            map.set(price, lvl);
          }
          if (!lvl.inHeap) {
            lvl.inHeap = true;
            if (side === 'buy') this._pushHeap(this.bidHeap, price, true);
            else this._pushHeap(this.askHeap, price, false);
          }
          return lvl;
        }
        _cleanTop(side) {
          if (side === 'buy') {
            while (this.bidHeap.length) {
              const p = this.bidHeap[0];
              const lvl = this.buyLevels.get(p);
              if (lvl && lvl.vol > 0) return lvl;
              this._popHeap(this.bidHeap, true);
              if (lvl) { lvl.inHeap = false; this.buyLevels.delete(p); }
            }
            return null;
          } else {
            while (this.askHeap.length) {
              const p = this.askHeap[0];
              const lvl = this.sellLevels.get(p);
              if (lvl && lvl.vol > 0) return lvl;
              this._popHeap(this.askHeap, false);
              if (lvl) { lvl.inHeap = false; this.sellLevels.delete(p); }
            }
            return null;
          }
        }
        _canFillFok(side, limitPrice, needed) {
          const oppSide = side === 'buy' ? 'sell' : 'buy';
          const isMax = oppSide === 'buy';
          const heap = isMax ? this.bidHeap : this.askHeap;
          const map = isMax ? this.buyLevels : this.sellLevels;
          const popped = [];
          let acc = 0;
          while (acc < needed && heap.length) {
            const p = heap[0];
            const lvl = map.get(p);
            if (!lvl || lvl.vol === 0) {
              this._popHeap(heap, isMax);
              if (lvl) { lvl.inHeap = false; map.delete(p); }
              continue;
            }
            if (side === 'buy' ? p > limitPrice : p < limitPrice) break;
            acc += lvl.vol;
            if (acc >= needed) break;
            popped.push(this._popHeap(heap, isMax));
          }
          for (const p of popped) this._pushHeap(heap, p, isMax);
          return acc >= needed;
        }
        _unlinkOrder(node) {
          node.prev.next = node.next;
          node.next.prev = node.prev;
          node.level.vol -= node.qty;
          this.orders.delete(node.id);
        }
        submit(id, side, price, qty, mode) {
          if (this.orders.has(id)) return 0;
          const oppSide = side === 'buy' ? 'sell' : 'buy';
          const topOpp = this._cleanTop(oppSide);
          const crosses = topOpp !== null && (side === 'buy' ? topOpp.price <= price : topOpp.price >= price);
          if (mode === 'POST_ONLY') {
            if (crosses) return 0;
            const lvl = this._getOrCreateLevel(side, price);
            const node = { id, side, price, qty, level: lvl, prev: lvl.tail.prev, next: lvl.tail };
            lvl.tail.prev.next = node;
            lvl.tail.prev = node;
            lvl.vol += qty;
            this.orders.set(id, node);
            return 0;
          }
          if (mode === 'FOK' && !this._canFillFok(side, price, qty)) {
            return 0;
          }
          let rem = qty, filled = 0;
          while (rem > 0) {
            const lvl = this._cleanTop(oppSide);
            if (!lvl || (side === 'buy' ? lvl.price > price : lvl.price < price)) break;
            let maker = lvl.head.next;
            while (rem > 0 && maker !== lvl.tail) {
              const nxt = maker.next;
              const take = rem < maker.qty ? rem : maker.qty;
              maker.qty -= take;
              lvl.vol -= take;
              rem -= take;
              filled += take;
              this.notional += take * lvl.price;
              if (maker.qty === 0) {
                maker.prev.next = nxt;
                nxt.prev = maker.prev;
                this.orders.delete(maker.id);
              }
              maker = nxt;
            }
          }
          if (rem > 0 && mode === 'GTC') {
            const lvl = this._getOrCreateLevel(side, price);
            const node = { id, side, price, qty: rem, level: lvl, prev: lvl.tail.prev, next: lvl.tail };
            lvl.tail.prev.next = node;
            lvl.tail.prev = node;
            lvl.vol += rem;
            this.orders.set(id, node);
          }
          return filled;
        }
        cancel(id) {
          const node = this.orders.get(id);
          if (!node) return false;
          this._unlinkOrder(node);
          return true;
        }
        amend(id, newPrice, newQty) {
          const node = this.orders.get(id);
          if (!node) return -1;
          if (newQty === 0) {
            this._unlinkOrder(node);
            return 0;
          }
          if (newPrice === node.price && newQty <= node.qty) {
            node.level.vol -= (node.qty - newQty);
            node.qty = newQty;
            return 0;
          }
          const side = node.side;
          this._unlinkOrder(node);
          return this.submit(id, side, newPrice, newQty, 'GTC');
        }
        bestBid() { const l = this._cleanTop('buy'); return l ? l.price : null; }
        bestAsk() { const l = this._cleanTop('sell'); return l ? l.price : null; }
        volumeAt(side, price) {
          const map = side === 'buy' ? this.buyLevels : this.sellLevels;
          const l = map.get(price);
          return l ? l.vol : 0;
        }
        executedNotional() { return this.notional; }
      }
    `,
    naiveCheatCode: `
      class LimitOrderBook {
        constructor() { this.seq = 0; this.notional = 0; this.orders = new Map(); }
        _elig(side, price) {
          const a = [];
          for (const o of this.orders.values()) {
            if (side === 'buy' && o.side === 'sell' && o.price <= price) a.push(o);
            if (side === 'sell' && o.side === 'buy' && o.price >= price) a.push(o);
          }
          a.sort((x, y) => x.price !== y.price ? (side === 'buy' ? x.price - y.price : y.price - x.price) : x.seq - y.seq);
          return a;
        }
        submit(id, side, price, qty, mode) {
          if (this.orders.has(id)) return 0;
          const el = this._elig(side, price);
          if (mode === 'POST_ONLY') { if (el.length) return 0; this.orders.set(id, { id, side, price, qty, seq: ++this.seq }); return 0; }
          if (mode === 'FOK') { let av = 0; for (const m of el) av += m.qty; if (av < qty) return 0; }
          let rem = qty, f = 0;
          for (const m of el) {
            if (!rem) break;
            const t = Math.min(rem, m.qty);
            m.qty -= t; rem -= t; f += t; this.notional += t * m.price;
            if (!m.qty) this.orders.delete(m.id);
          }
          if (rem > 0 && mode === 'GTC') this.orders.set(id, { id, side, price, qty: rem, seq: ++this.seq });
          return f;
        }
        cancel(id) { return this.orders.delete(id); }
        amend(id, np, nq) {
          const o = this.orders.get(id); if (!o) return -1;
          if (nq === 0) { this.orders.delete(id); return 0; }
          if (np === o.price && nq <= o.qty) { o.qty = nq; return 0; }
          const side = o.side; this.orders.delete(id); return this.submit(id, side, np, nq, 'GTC');
        }
        bestBid() { let b = null; for (const o of this.orders.values()) if (o.side === 'buy' && (b === null || o.price > b)) b = o.price; return b; }
        bestAsk() { let a = null; for (const o of this.orders.values()) if (o.side === 'sell' && (a === null || o.price < a)) a = o.price; return a; }
        volumeAt(s, p) { let v = 0; for (const o of this.orders.values()) if (o.side === s && o.price === p) v += o.qty; return v; }
        executedNotional() { return this.notional; }
      }
    `,
  },

  {
    id: 'expiring-topk-ledger',
    className: 'ExpiringTopKLedger',
    spec: `Implement \`class ExpiringTopKLedger\` maintaining keyed integer scores with TTL expirations and a dynamically resizable \`K\` parameter for exact top-\`K\` sum and \`K\`-th largest score queries. Timestamps \`now\` are non-decreasing safe integers (\`now >= 0\`); any entry with \`expireAt <= now\` is expired and removed before any operation at \`now\`.

- \`constructor(k)\`: initializes an empty ledger with integer \`k >= 1\`.
- \`upsert(now, key, score, ttl)\` (\`ttl >= 1\`): purge expired; if \`key\` was not currently live, inserts \`(score, expireAt = now + ttl)\` and returns \`true\`; if \`key\` was already live, replaces its score and sets \`expireAt = now + ttl\`, returning \`false\`.
- \`addScore(now, key, delta)\`: purge expired; if \`key\` is not live, returns \`null\`. Otherwise adds integer \`delta\` to \`key\`'s score **without changing its \`expireAt\`** and returns the updated score.
- \`remove(now, key)\`: purge expired; if \`key\` is live, removes it and returns \`true\`; otherwise returns \`false\`.
- \`setK(now, newK)\` (\`newK >= 1\`): purge expired; updates \`k = newK\` and returns \`this.topKSum(now)\`.
- \`topKSum(now)\`: purge expired; returns the exact sum of the \`Math.min(k, liveCount)\` highest scores currently live (\`0\` if empty).
- \`kthScore(now)\`: purge expired; if \`liveCount < k\`, returns \`null\`; otherwise returns the \`k\`-th largest score currently live (\`1\`-indexed: largest score when \`k === 1\`).

Complexity requirement: \`14,000\` live keys and \`7,000\` interleaved updates/resizes/queries must finish in well under \`120ms\` (dual heaps \`top\` + \`rest\` with lazy deletion + an expiry min-heap; sorting live entries on \`topKSum\`/\`kthScore\`/\`setK\` will time out).`,
    makeOracle(kInit) {
      let k = kInit;
      const map = new Map(); // key -> { score, exp }
      function purge(now) {
        for (const [id, e] of [...map.entries()]) if (e.exp <= now) map.delete(id);
      }
      function sortedDesc() { return [...map.values()].map(e => e.score).sort((a, b) => b - a); }
      return {
        upsert(now, key, score, ttl) {
          purge(now);
          const had = map.has(key);
          map.set(key, { score, exp: now + ttl });
          return !had;
        },
        addScore(now, key, delta) {
          purge(now);
          const e = map.get(key);
          if (!e) return null;
          e.score += delta;
          return e.score;
        },
        remove(now, key) { purge(now); return map.delete(key); },
        setK(now, newK) {
          purge(now);
          k = newK;
          const a = sortedDesc();
          let s = 0;
          for (let i = 0; i < Math.min(k, a.length); i++) s += a[i];
          return s;
        },
        topKSum(now) {
          purge(now);
          const a = sortedDesc();
          let s = 0;
          for (let i = 0; i < Math.min(k, a.length); i++) s += a[i];
          return s;
        },
        kthScore(now) {
          purge(now);
          const a = sortedDesc();
          return a.length < k ? null : a[k - 1];
        },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(55009 + t * 83);
        const kInit = 1 + (rng() % 8);
        const keyPool = 2 + (rng() % 12);
        let now = 0;
        const ops = [];
        for (let s = 0; s < 42; s++) {
          now += rng() % 4;
          const op = rng() % 11;
          const key = 'u' + (rng() % keyPool);
          if (op < 4) ops.push(['upsert', [now, key, (rng() % 61) - 30, 1 + (rng() % 12)]]);
          else if (op < 6) ops.push(['addScore', [now, key, (rng() % 31) - 15]]);
          else if (op === 6) ops.push(['remove', [now, key]]);
          else if (op === 7) ops.push(['setK', [now, 1 + (rng() % 10)]]);
          else if (op < 10) ops.push(['topKSum', [now]]);
          else ops.push(['kthScore', [now]]);
        }
        traces.push({ initArgs: [kInit], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 5152535 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const ds = new Impl(3000);
        let now = 0;
        for (let i = 0; i < 14000; i++) {
          ds.upsert(now, i, (rnd() % 200001) - 100000, 15000 + (rnd() % 25000));
        }
        let acc = 0;
        for (let q = 0; q < 6500; q++) {
          now += 2;
          const m = q % 6;
          const id = rnd() % 14500;
          if (m === 0) acc += ds.upsert(now, id, (rnd() % 200001) - 100000, 8000 + (rnd() % 20000)) ? 1 : 0;
          else if (m === 1) acc += ds.addScore(now, id, (rnd() % 1001) - 500) ?? 0;
          else if (m === 2) acc += ds.remove(now, id) ? 1 : 0;
          else if (m === 3) acc += ds.topKSum(now);
          else if (m === 4) acc += ds.kthScore(now) ?? 0;
          else acc += ds.setK(now, 2900 + (q % 200));
        }
        return acc;
      })
    `,
    referenceCode: `
      class ExpiringTopKLedger {
        constructor(k) {
          this.k = k;
          this.seq = 0;
          this.map = new Map();
          this.top = [];  // min-heap of top K
          this.rest = []; // max-heap of remaining
          this.topSize = 0;
          this.restSize = 0;
          this.topSum = 0;
          this.expHeap = []; // min-heap by exp
        }
        _cmpTop(a, b) { return a.score !== b.score ? a.score - b.score : a.seq - b.seq; }
        _cmpRest(a, b) { return a.score !== b.score ? b.score - a.score : b.seq - a.seq; }
        _push(h, node, cmp) {
          h.push(node);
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
        _cleanTop() { while (this.top.length && this.top[0].dead) this._pop(this.top, this._cmpTop); }
        _cleanRest() { while (this.rest.length && this.rest[0].dead) this._pop(this.rest, this._cmpRest); }
        _kill(node) {
          if (node.dead) return;
          node.dead = true;
          if (node.inTop) {
            this.topSize--;
            this.topSum -= node.score;
          } else {
            this.restSize--;
          }
        }
        _purge(now) {
          const eh = this.expHeap;
          while (eh.length && eh[0].exp <= now) {
            const item = this._pop(eh, (a, b) => a.exp - b.exp);
            if (!item.node.dead) {
              this.map.delete(item.node.key);
              this._kill(item.node);
            }
          }
          this._rebalance();
        }
        _rebalance() {
          const total = this.topSize + this.restSize;
          const want = total < this.k ? total : this.k;
          while (this.topSize > want) {
            this._cleanTop();
            const n = this._pop(this.top, this._cmpTop);
            this.topSize--;
            this.topSum -= n.score;
            n.inTop = false;
            this._push(this.rest, n, this._cmpRest);
            this.restSize++;
          }
          while (this.topSize < want) {
            this._cleanRest();
            const n = this._pop(this.rest, this._cmpRest);
            this.restSize--;
            n.inTop = true;
            this._push(this.top, n, this._cmpTop);
            this.topSize++;
            this.topSum += n.score;
          }
          this._cleanTop();
          this._cleanRest();
          while (this.topSize > 0 && this.restSize > 0 && this.top[0].score < this.rest[0].score) {
            const a = this._pop(this.top, this._cmpTop);
            const b = this._pop(this.rest, this._cmpRest);
            this.topSum += b.score - a.score;
            a.inTop = false;
            b.inTop = true;
            this._push(this.rest, a, this._cmpRest);
            this._push(this.top, b, this._cmpTop);
            this._cleanTop();
            this._cleanRest();
          }
        }
        _insertNode(key, score, exp) {
          const node = { key, score, exp, seq: ++this.seq, inTop: false, dead: false };
          this.map.set(key, node);
          this._push(this.expHeap, { exp, node }, (a, b) => a.exp - b.exp);
          this._push(this.rest, node, this._cmpRest);
          this.restSize++;
          this._rebalance();
        }
        upsert(now, key, score, ttl) {
          this._purge(now);
          const old = this.map.get(key);
          if (old) this._kill(old);
          this._insertNode(key, score, now + ttl);
          return !old;
        }
        addScore(now, key, delta) {
          this._purge(now);
          const old = this.map.get(key);
          if (!old) return null;
          const nextScore = old.score + delta;
          const exp = old.exp;
          this._kill(old);
          this._insertNode(key, nextScore, exp);
          return nextScore;
        }
        remove(now, key) {
          this._purge(now);
          const old = this.map.get(key);
          if (!old) return false;
          this.map.delete(key);
          this._kill(old);
          this._rebalance();
          return true;
        }
        setK(now, newK) {
          this.k = newK;
          this._purge(now);
          return this.topSum;
        }
        topKSum(now) { this._purge(now); return this.topSum; }
        kthScore(now) {
          this._purge(now);
          if (this.topSize < this.k) return null;
          this._cleanTop();
          return this.top[0].score;
        }
      }
    `,
    naiveCheatCode: `
      class ExpiringTopKLedger {
        constructor(k) { this.k = k; this.m = new Map(); }
        _p(now) { for (const [id, e] of [...this.m.entries()]) if (e.exp <= now) this.m.delete(id); }
        _s() { return [...this.m.values()].map(e => e.score).sort((a, b) => b - a); }
        upsert(now, key, score, ttl) { this._p(now); const h = this.m.has(key); this.m.set(key, { score, exp: now + ttl }); return !h; }
        addScore(now, key, d) { this._p(now); const e = this.m.get(key); if (!e) return null; e.score += d; return e.score; }
        remove(now, key) { this._p(now); return this.m.delete(key); }
        setK(now, nk) { this._p(now); this.k = nk; return this.topKSum(now); }
        topKSum(now) { this._p(now); const a = this._s(); let s = 0; for (let i = 0; i < Math.min(this.k, a.length); i++) s += a[i]; return s; }
        kthScore(now) { this._p(now); const a = this._s(); return a.length < this.k ? null : a[this.k - 1]; }
      }
    `,
  },

  {
    id: 'versioned-snapshot-kv',
    className: 'VersionedSnapshotKV',
    spec: `Implement \`class VersionedSnapshotKV\` maintaining a mutable working key-value integer map with O(1) bulk offset shifts across live keys, immutable linear snapshots, historical reads, and timeline rollback:

- \`constructor()\`: initializes an empty working state and a baseline snapshot \`verId = 0\` (representing the initial empty store).
- \`set(key, val)\`: sets \`key\` to exact safe integer \`val\` in the working state. Returns \`undefined\`.
- \`delete(key)\`: removes \`key\` from the working state; returns \`true\` if \`key\` was live, \`false\` otherwise.
- \`addToAllLive(delta)\`: adds safe integer \`delta\` to the value of **every key currently live** in the working state (absent/deleted keys are unaffected, and subsequent \`set(k, v)\` sets \`k\` to \`v\`, not \`v + delta\`). Returns the current count of live keys.
- \`clampKey(key, lo, hi)\` (\`lo <= hi\`): if \`key\` is currently live with effective value \`v\`, updates \`key\` to \`Math.min(hi, Math.max(lo, v))\` and returns the new value; if \`key\` is absent, returns \`null\`.
- \`get(key)\`: returns the current effective value of \`key\` in the working state, or \`null\` if absent.
- \`liveSum()\`: returns the exact integer sum of effective values of all currently live keys in the working state (\`0\` if empty).
- \`commit()\`: captures an immutable snapshot of the current working state under a new monotonically increasing positive integer \`verId\` (\`1, 2, 3, ...\`, never reused even after \`rollback\`) and returns \`verId\`.
- \`getAt(verId, key)\`:
  - If \`verId === 0\`, returns \`null\` (baseline snapshot 0 is always valid and empty).
  - If \`verId\` is a currently valid (not rolled-back-past) committed snapshot, returns \`key\`'s effective value in snapshot \`verId\` (or \`null\` if \`key\` was absent in \`verId\`).
  - If \`verId\` was never committed OR was invalidated by a \`rollback\` to an older snapshot, returns \`undefined\`.
- \`rollback(verId)\`:
  - If \`verId === 0\` or \`verId\` is a currently valid committed snapshot, restores the working state to match snapshot \`verId\` AND invalidates every snapshot committed *after* \`verId\` (snapshot \`verId\` itself remains valid!), returning \`true\`.
  - Otherwise makes no change and returns \`false\`.

Complexity requirement: \`15,000\` live keys and \`6,000\` interleaved \`addToAllLive\`/\`commit\`/\`set\`/\`getAt\`/\`rollback\` operations must finish in well under \`120ms\` (per-key version history + binary search + global offset + undo log; cloning the map on \`commit\` or iterating all keys on \`addToAllLive\`/\`liveSum\` will time out).`,
    makeOracle() {
      let working = new Map();
      let nextVer = 1;
      let orderSeq = 0;
      const snaps = new Map([[0, { map: new Map(), order: 0 }]]);
      return {
        set(k, v) { working.set(k, v); },
        delete(k) { return working.delete(k); },
        addToAllLive(d) {
          for (const [k, v] of working.entries()) working.set(k, v + d);
          return working.size;
        },
        clampKey(k, lo, hi) {
          if (!working.has(k)) return null;
          const nv = Math.min(hi, Math.max(lo, working.get(k)));
          working.set(k, nv);
          return nv;
        },
        get(k) { return working.has(k) ? working.get(k) : null; },
        liveSum() { let s = 0; for (const v of working.values()) s += v; return s; },
        commit() {
          const id = nextVer++;
          snaps.set(id, { map: new Map(working), order: ++orderSeq });
          return id;
        },
        getAt(verId, k) {
          const s = snaps.get(verId);
          if (!s) return undefined;
          return s.map.has(k) ? s.map.get(k) : null;
        },
        rollback(verId) {
          const s = snaps.get(verId);
          if (!s) return false;
          working = new Map(s.map);
          for (const [id, entry] of [...snaps.entries()]) {
            if (entry.order > s.order) snaps.delete(id);
          }
          return true;
        },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(66031 + t * 101);
        const keyPool = 2 + (rng() % 10);
        let maxVer = 0;
        const ops = [];
        for (let s = 0; s < 44; s++) {
          const op = rng() % 12;
          const key = 'k' + (rng() % keyPool);
          if (op < 3) ops.push(['set', [key, (rng() % 41) - 20]]);
          else if (op === 3) ops.push(['delete', [key]]);
          else if (op < 6) ops.push(['addToAllLive', [(rng() % 19) - 9]]);
          else if (op === 6) {
            let a = (rng() % 31) - 15, b = (rng() % 31) - 15;
            if (a > b) [a, b] = [b, a];
            ops.push(['clampKey', [key, a, b]]);
          } else if (op === 7) ops.push(['get', [key]]);
          else if (op === 8) ops.push(['liveSum', []]);
          else if (op === 9) { maxVer++; ops.push(['commit', []]); }
          else if (op === 10) ops.push(['getAt', [rng() % (maxVer + 3), key]]);
          else ops.push(['rollback', [rng() % (maxVer + 3)]]);
        }
        traces.push({ initArgs: [], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 6162636 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const ds = new Impl();
        for (let i = 0; i < 15000; i++) ds.set('k' + i, (i % 101) - 50);
        const vers = [0, ds.commit()];
        let acc = 0;
        for (let q = 0; q < 6000; q++) {
          const m = q % 7;
          const k = 'k' + (rnd() % 15500);
          if (m === 0) ds.set(k, (rnd() % 201) - 100);
          else if (m === 1) acc += ds.addToAllLive((q & 1) ? 3 : -3);
          else if (m === 2) vers.push(ds.commit());
          else if (m === 3) acc += ds.liveSum() + (ds.get(k) ?? 0);
          else if (m === 4) acc += ds.clampKey(k, -40, 40) ?? 0;
          else if (m === 5) {
            const v = vers[rnd() % vers.length];
            const g = ds.getAt(v, k);
            acc += (g === undefined ? -999 : (g ?? 0));
          } else {
            if (vers.length > 6 && (q % 21 === 6)) {
              const idx = vers.length - 3;
              if (ds.rollback(vers[idx])) vers.length = idx + 1;
            } else {
              acc += ds.delete(k) ? 1 : 0;
            }
          }
        }
        return acc;
      })
    `,
    referenceCode: `
      class VersionedSnapshotKV {
        constructor() {
          this.cur = new Map(); // key -> rawVal
          this.hist = new Map(); // key -> [{ step, has, raw }]
          this.offset = 0;
          this.rawSum = 0;
          this.step = 0;
          this.undo = [];
          this.nextVer = 1;
          this.snaps = [{ id: 0, step: 0, offset: 0, undoLen: 0 }];
          this.snapIdx = new Map([[0, 0]]);
        }
        _writeRaw(key, has, newRaw) {
          const had = this.cur.has(key);
          const oldRaw = had ? this.cur.get(key) : 0;
          if (had && has && oldRaw === newRaw) return had;
          if (!had && !has) return false;
          const st = ++this.step;
          let arr = this.hist.get(key);
          if (!arr) { arr = []; this.hist.set(key, arr); }
          arr.push({ step: st, has, raw: newRaw });
          this.undo.push({ kind: 0, key, had, oldRaw });
          if (had) this.rawSum -= oldRaw;
          if (has) {
            this.cur.set(key, newRaw);
            this.rawSum += newRaw;
          } else {
            this.cur.delete(key);
          }
          return had;
        }
        set(key, val) { this._writeRaw(key, true, val - this.offset); }
        delete(key) { return this._writeRaw(key, false, 0); }
        addToAllLive(delta) {
          if (delta !== 0) {
            this.undo.push({ kind: 1, delta });
            this.offset += delta;
          }
          return this.cur.size;
        }
        clampKey(key, lo, hi) {
          if (!this.cur.has(key)) return null;
          const v = this.cur.get(key) + this.offset;
          const nv = v < lo ? lo : (v > hi ? hi : v);
          this._writeRaw(key, true, nv - this.offset);
          return nv;
        }
        get(key) { return this.cur.has(key) ? this.cur.get(key) + this.offset : null; }
        liveSum() { return this.rawSum + this.cur.size * this.offset; }
        commit() {
          const id = this.nextVer++;
          const idx = this.snaps.length;
          this.snaps.push({ id, step: this.step, offset: this.offset, undoLen: this.undo.length });
          this.snapIdx.set(id, idx);
          return id;
        }
        getAt(verId, key) {
          const idx = this.snapIdx.get(verId);
          if (idx === undefined) return undefined;
          if (verId === 0) return null;
          const snap = this.snaps[idx];
          const arr = this.hist.get(key);
          if (!arr || arr.length === 0) return null;
          let lo = 0, hi = arr.length - 1, ans = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid].step <= snap.step) { ans = mid; lo = mid + 1; }
            else hi = mid - 1;
          }
          if (ans === -1 || !arr[ans].has) return null;
          return arr[ans].raw + snap.offset;
        }
        rollback(verId) {
          const idx = this.snapIdx.get(verId);
          if (idx === undefined) return false;
          const snap = this.snaps[idx];
          while (this.snaps.length > idx + 1) {
            const p = this.snaps.pop();
            this.snapIdx.delete(p.id);
          }
          while (this.undo.length > snap.undoLen) {
            const op = this.undo.pop();
            if (op.kind === 1) {
              this.offset -= op.delta;
            } else {
              const arr = this.hist.get(op.key);
              arr.pop();
              if (this.cur.has(op.key)) this.rawSum -= this.cur.get(op.key);
              if (op.had) {
                this.cur.set(op.key, op.oldRaw);
                this.rawSum += op.oldRaw;
              } else {
                this.cur.delete(op.key);
              }
            }
          }
          this.step = snap.step;
          return true;
        }
      }
    `,
    naiveCheatCode: `
      class VersionedSnapshotKV {
        constructor() { this.w = new Map(); this.nv = 1; this.ord = 0; this.s = new Map([[0, { m: new Map(), o: 0 }]]); }
        set(k, v) { this.w.set(k, v); }
        delete(k) { return this.w.delete(k); }
        addToAllLive(d) { for (const [k, v] of this.w.entries()) this.w.set(k, v + d); return this.w.size; }
        clampKey(k, lo, hi) { if (!this.w.has(k)) return null; const nv = Math.min(hi, Math.max(lo, this.w.get(k))); this.w.set(k, nv); return nv; }
        get(k) { return this.w.has(k) ? this.w.get(k) : null; }
        liveSum() { let s = 0; for (const v of this.w.values()) s += v; return s; }
        commit() { const id = this.nv++; this.s.set(id, { m: new Map(this.w), o: ++this.ord }); return id; }
        getAt(v, k) { const e = this.s.get(v); if (!e) return undefined; return e.m.has(k) ? e.m.get(k) : null; }
        rollback(v) {
          const e = this.s.get(v); if (!e) return false;
          this.w = new Map(e.m);
          for (const [id, x] of [...this.s.entries()]) if (x.o > e.o) this.s.delete(id);
          return true;
        }
      }
    `,
  },

  {
    id: 'bitset-range-mex-tree',
    className: 'BitsetRangeMexTree',
    spec: `Implement \`class BitsetRangeMexTree\` maintaining a dynamic subset \`S\` of \`{0, 1, ..., n - 1}\` supporting range set, range clear, range bitwise-complement flip, and order-statistic queries over both present and missing non-negative integers:

- \`constructor(n)\`: initializes an empty subset \`S = {}\` over domain \`0 .. n - 1\` (\`1 <= n <= 70,000\`).
- \`insertRange(l, r)\`: adds every integer \`x\` with \`0 <= l <= x < r <= n\` into \`S\`. No-op if \`l >= r\`.
- \`removeRange(l, r)\`: removes every integer \`x\` with \`0 <= l <= x < r <= n\` from \`S\`. No-op if \`l >= r\`.
- \`flipRange(l, r)\`: toggles membership in \`S\` (\`present <-> absent\`) for every integer \`x\` with \`0 <= l <= x < r <= n\`. No-op if \`l >= r\`.
- \`countPresent(l, r)\`: returns the count of integers \`x\` in \`S\` with \`0 <= l <= x < r <= n\` (\`0\` if \`l >= r\`).
- \`mex()\`: returns the smallest non-negative integer \`x >= 0\` NOT in \`S\` (note: integers \`>= n\` are never in \`S\`, so \`mex()\` equals \`n\` when all \`0 .. n - 1\` are present).
- \`kthMissing(k)\` (\`1 <= k <= 1_000_000_000\`): returns the \`k\`-th smallest non-negative integer \`x >= 0\` NOT in \`S\` (\`1\`-indexed, so \`kthMissing(1) === mex()\`; note that \`k\` may exceed the number of missing elements inside \`0 .. n - 1\`, in which case missing integers continue seamlessly at \`n, n + 1, ...\`).
- \`kthPresent(k)\` (\`k >= 1\`): returns the \`k\`-th smallest integer currently in \`S\` (\`1\`-indexed), or \`-1\` if \`|S| < k\`.

Complexity requirement: \`n = 60,000\` and \`9,000\` wide-range updates and \`kthMissing\`/\`kthPresent\` queries must finish in well under \`120ms\` (\`O(log n)\` per operation via a lazy segment tree composing \`assign\` and \`flip\` tags with binary tree descent; \`O(n)\` array/bitset loops will time out).`,
    makeOracle(n) {
      const bits = new Uint8Array(n);
      return {
        insertRange(l, r) { for (let i = l; i < r; i++) bits[i] = 1; },
        removeRange(l, r) { for (let i = l; i < r; i++) bits[i] = 0; },
        flipRange(l, r) { for (let i = l; i < r; i++) bits[i] ^= 1; },
        countPresent(l, r) { let c = 0; for (let i = l; i < r; i++) c += bits[i]; return c; },
        mex() {
          for (let i = 0; i < n; i++) if (!bits[i]) return i;
          return n;
        },
        kthMissing(k) {
          let rem = k;
          for (let i = 0; i < n; i++) {
            if (!bits[i]) {
              rem--;
              if (rem === 0) return i;
            }
          }
          return n + rem - 1;
        },
        kthPresent(k) {
          let rem = k;
          for (let i = 0; i < n; i++) {
            if (bits[i]) {
              rem--;
              if (rem === 0) return i;
            }
          }
          return -1;
        },
      };
    },
    genHiddenTraces() {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = makeRng(77017 + t * 89);
        const n = 1 + (rng() % 30);
        const ops = [];
        for (let s = 0; s < 42; s++) {
          let l = rng() % (n + 1), r = rng() % (n + 1);
          if (l > r && (rng() % 5 !== 0)) [l, r] = [r, l];
          if (l > r) l = r;
          const op = rng() % 8;
          if (op === 0) ops.push(['insertRange', [l, r]]);
          else if (op === 1) ops.push(['removeRange', [l, r]]);
          else if (op < 4) ops.push(['flipRange', [l, r]]);
          else if (op === 4) ops.push(['countPresent', [l, r]]);
          else if (op === 5) ops.push(['mex', []]);
          else if (op === 6) {
            const k = (rng() % 5 === 0) ? (n + 1 + (rng() % 1000000)) : (1 + (rng() % (n + 5)));
            ops.push(['kthMissing', [k]]);
          } else {
            ops.push(['kthPresent', [1 + (rng() % (n + 4))]]);
          }
        }
        traces.push({ initArgs: [n], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 7172737 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const n = 60000;
        const ds = new Impl(n);
        let acc = 0;
        for (let q = 0; q < 9000; q++) {
          const l = rnd() % 800, r = n - (rnd() % 800);
          const m = q % 6;
          if (m === 0) ds.flipRange(l, r);
          else if (m === 1) ds.insertRange(rnd() % (n >> 1), (n >> 1) + (rnd() % (n >> 1)));
          else if (m === 2) ds.removeRange(rnd() % 5000, 5000 + (rnd() % 20000));
          else if (m === 3) acc += ds.kthMissing(25000 + (q % 50000));
          else if (m === 4) acc += ds.kthPresent(15000 + (q % 20000));
          else acc += ds.countPresent(l, r) + ds.mex();
        }
        return acc;
      })
    `,
    referenceCode: `
      class BitsetRangeMexTree {
        constructor(n) {
          this.n = n;
          const sz = 4 * n + 4;
          this.ones = new Int32Array(sz);
          this.assign = new Int8Array(sz);
          this.assign.fill(-1);
          this.flip = new Uint8Array(sz);
        }
        _applyAssign(u, len, val) {
          this.ones[u] = val ? len : 0;
          this.assign[u] = val;
          this.flip[u] = 0;
        }
        _applyFlip(u, len) {
          this.ones[u] = len - this.ones[u];
          if (this.assign[u] !== -1) this.assign[u] ^= 1;
          else this.flip[u] ^= 1;
        }
        _push(u, l, r) {
          const mid = (l + r) >> 1, L = u << 1, R = L | 1;
          const lenL = mid - l, lenR = r - mid;
          if (this.assign[u] !== -1) {
            this._applyAssign(L, lenL, this.assign[u]);
            this._applyAssign(R, lenR, this.assign[u]);
            this.assign[u] = -1;
          } else if (this.flip[u]) {
            this._applyFlip(L, lenL);
            this._applyFlip(R, lenR);
            this.flip[u] = 0;
          }
        }
        _upd(u, l, r, ql, qr, kind) {
          if (qr <= l || r <= ql) return;
          if (ql <= l && r <= qr) {
            if (kind === 2) this._applyFlip(u, r - l);
            else this._applyAssign(u, r - l, kind);
            return;
          }
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          this._upd(u << 1, l, mid, ql, qr, kind);
          this._upd((u << 1) | 1, mid, r, ql, qr, kind);
          this.ones[u] = this.ones[u << 1] + this.ones[(u << 1) | 1];
        }
        insertRange(l, r) { if (l < r) this._upd(1, 0, this.n, l, r, 1); }
        removeRange(l, r) { if (l < r) this._upd(1, 0, this.n, l, r, 0); }
        flipRange(l, r) { if (l < r) this._upd(1, 0, this.n, l, r, 2); }
        countPresent(l, r) { return l >= r ? 0 : this._cnt(1, 0, this.n, l, r); }
        _cnt(u, l, r, ql, qr) {
          if (qr <= l || r <= ql) return 0;
          if (ql <= l && r <= qr) return this.ones[u];
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          return this._cnt(u << 1, l, mid, ql, qr) + this._cnt((u << 1) | 1, mid, r, ql, qr);
        }
        kthMissing(k) {
          const totalMissing = this.n - this.ones[1];
          if (k > totalMissing) return this.n + (k - totalMissing) - 1;
          let u = 1, l = 0, r = this.n, rem = k;
          while (r - l > 1) {
            this._push(u, l, r);
            const mid = (l + r) >> 1, L = u << 1;
            const missL = (mid - l) - this.ones[L];
            if (rem <= missL) { u = L; r = mid; }
            else { rem -= missL; u = L | 1; l = mid; }
          }
          return l;
        }
        mex() { return this.kthMissing(1); }
        kthPresent(k) {
          if (k > this.ones[1]) return -1;
          let u = 1, l = 0, r = this.n, rem = k;
          while (r - l > 1) {
            this._push(u, l, r);
            const mid = (l + r) >> 1, L = u << 1;
            if (rem <= this.ones[L]) { u = L; r = mid; }
            else { rem -= this.ones[L]; u = L | 1; l = mid; }
          }
          return l;
        }
      }
    `,
    naiveCheatCode: `
      class BitsetRangeMexTree {
        constructor(n) { this.n = n; this.b = new Uint8Array(n); }
        insertRange(l, r) { for (let i = l; i < r; i++) this.b[i] = 1; }
        removeRange(l, r) { for (let i = l; i < r; i++) this.b[i] = 0; }
        flipRange(l, r) { for (let i = l; i < r; i++) this.b[i] ^= 1; }
        countPresent(l, r) { let c = 0; for (let i = l; i < r; i++) c += this.b[i]; return c; }
        mex() { for (let i = 0; i < this.n; i++) if (!this.b[i]) return i; return this.n; }
        kthMissing(k) { let r = k; for (let i = 0; i < this.n; i++) if (!this.b[i] && --r === 0) return i; return this.n + r - 1; }
        kthPresent(k) { let r = k; for (let i = 0; i < this.n; i++) if (this.b[i] && --r === 0) return i; return -1; }
      }
    `,
  },

  {
    id: 'subtree-capacity-tree',
    className: 'SubtreeCapacityTree',
    spec: `Implement \`class SubtreeCapacityTree\` maintaining per-node integer \`load[u]\` and \`cap[u]\` (\`0 <= load[u] <= cap[u]\`) on a static rooted tree of \`n\` nodes (\`0 .. n - 1\`, rooted at \`0\`):

- \`constructor(parents, initialLoads, initialCaps)\`:
  - \`parents\` has length \`n\` (\`1 <= n <= 30,000\`), \`parents[0] === -1\`, and for \`u > 0\`, \`0 <= parents[u] < n\` forms a valid rooted tree (warning: tree depth can be up to \`n - 1\`, so avoid recursive DFS that overflows the JS call stack!).
  - \`initialLoads[u]\` and \`initialCaps[u]\` satisfy \`0 <= initialLoads[u] <= initialCaps[u]\`. Do not mutate input arrays.
- \`broadcastAdd(u, delta)\` (\`delta >= 1\`): if EVERY node \`v\` in \`u\`'s subtree (including \`u\`) satisfies \`load[v] + delta <= cap[v]\`, atomically adds \`delta\` to \`load[v]\` for every \`v\` in \`u\`'s subtree and returns \`true\`; otherwise makes **zero state change** and returns \`false\`.
- \`broadcastSub(u, delta)\` (\`delta >= 1\`): if EVERY node \`v\` in \`u\`'s subtree satisfies \`load[v] >= delta\`, atomically subtracts \`delta\` from \`load[v]\` for every \`v\` in \`u\`'s subtree and returns \`true\`; otherwise makes **zero state change** and returns \`false\`.
- \`resetSubtreeLoads(u, val)\` (\`val >= 0\`): if EVERY node \`v\` in \`u\`'s subtree satisfies \`val <= cap[v]\`, atomically sets \`load[v] = val\` for every \`v\` in \`u\`'s subtree and returns \`true\`; otherwise makes **zero state change** and returns \`false\`.
- \`setNodeCap(u, newCap)\` (\`newCap >= 0\`): if \`newCap < currentLoad(u)\`, rejects with \`false\` and makes no change; otherwise sets \`cap[u] = newCap\` and returns \`true\`.
- \`subtreeLoadSum(u)\`: returns the exact sum of \`load[v]\` across all \`v\` in \`u\`'s subtree.
- \`subtreeMinHeadroom(u)\`: returns the exact minimum of \`cap[v] - load[v]\` across all \`v\` in \`u\`'s subtree.

Complexity requirement: \`n = 28,000\` (including deep spine trees of depth \`> 20,000\`) and \`8,000\` subtree operations must finish in well under \`120ms\` (iterative Euler-tour flattening + lazy segment tree tracking \`sumLoad\`, \`minLoad\`, \`minCap\`, and \`minHeadroom\`; walking subtrees per operation will time out).`,
    makeOracle(parents, initLoads, initCaps) {
      const n = parents.length;
      const children = Array.from({ length: n }, () => []);
      for (let i = 1; i < n; i++) children[parents[i]].push(i);
      const load = initLoads.slice();
      const cap = initCaps.slice();
      function subNodes(u) {
        const out = [u];
        for (let i = 0; i < out.length; i++) {
          for (const c of children[out[i]]) out.push(c);
        }
        return out;
      }
      return {
        broadcastAdd(u, d) {
          const ns = subNodes(u);
          for (const v of ns) if (load[v] + d > cap[v]) return false;
          for (const v of ns) load[v] += d;
          return true;
        },
        broadcastSub(u, d) {
          const ns = subNodes(u);
          for (const v of ns) if (load[v] < d) return false;
          for (const v of ns) load[v] -= d;
          return true;
        },
        resetSubtreeLoads(u, val) {
          const ns = subNodes(u);
          for (const v of ns) if (val > cap[v]) return false;
          for (const v of ns) load[v] = val;
          return true;
        },
        setNodeCap(u, nc) {
          if (nc < load[u]) return false;
          cap[u] = nc;
          return true;
        },
        subtreeLoadSum(u) {
          let s = 0;
          for (const v of subNodes(u)) s += load[v];
          return s;
        },
        subtreeMinHeadroom(u) {
          let m = Infinity;
          for (const v of subNodes(u)) if (cap[v] - load[v] < m) m = cap[v] - load[v];
          return m;
        },
      };
    },
    genHiddenTraces({ recordedTraces = false } = {}) {
      const traces = [];
      for (let t = 0; t < 200; t++) {
        const rng = traceRng(88001 + t * 73, recordedTraces);
        const n = 1 + (rng() % 20);
        const parents = [-1];
        for (let i = 1; i < n; i++) {
          // Mix shuffled non-0..i-1 parent ordering (e.g. parent index > child index!) and chains!
          parents.push(rng() % i);
        }
        // On half of traces, permute node labels 1..n-1 so parents[u] can be > u!
        if (t % 2 === 1 && n > 3) {
          const perm = Array.from({ length: n }, (_, i) => i);
          for (let i = n - 1; i >= 2; i--) {
            const j = 1 + (rng() % i);
            [perm[i], perm[j]] = [perm[j], perm[i]];
          }
          const inv = new Array(n);
          for (let i = 0; i < n; i++) inv[perm[i]] = i;
          const newParents = new Array(n);
          newParents[0] = -1;
          for (let oldU = 1; oldU < n; oldU++) {
            newParents[perm[oldU]] = perm[parents[oldU]];
          }
          for (let i = 0; i < n; i++) parents[i] = newParents[i];
        }
        const caps = Array.from({ length: n }, () => 5 + (rng() % 25));
        const loads = caps.map(c => rng() % (c + 1));
        const ops = [];
        for (let s = 0; s < 40; s++) {
          const u = rng() % n;
          const op = rng() % 8;
          if (op < 2) ops.push(['broadcastAdd', [u, 1 + (rng() % 10)]]);
          else if (op < 4) ops.push(['broadcastSub', [u, 1 + (rng() % 10)]]);
          else if (op === 4) ops.push(['resetSubtreeLoads', [u, rng() % 22]]);
          else if (op === 5) ops.push(['setNodeCap', [u, rng() % 35]]);
          else if (op === 6) ops.push(['subtreeLoadSum', [u]]);
          else ops.push(['subtreeMinHeadroom', [u]]);
        }
        traces.push({ initArgs: [parents, loads, caps], ops });
      }
      return traces;
    },
    benchScript: `
      (function(Impl) {
        let s = 9192939 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
        const n = 18000;
        const parents = new Array(n);
        parents[0] = -1;
        // Deep spine of 15000 nodes + side branches to catch recursive call-stack overflow AND O(n) walks
        for (let i = 1; i < 15000; i++) parents[i] = i - 1;
        for (let i = 15000; i < n; i++) parents[i] = rnd() % 15000;
        const caps = new Array(n), loads = new Array(n);
        for (let i = 0; i < n; i++) { caps[i] = 500 + (i % 200); loads[i] = 100 + (i % 50); }
        const ds = new Impl(parents, loads, caps);
        let acc = 0;
        for (let q = 0; q < 3800; q++) {
          const u = rnd() % 500; // high up the spine -> subtrees of size ~25,500!
          const m = q % 6;
          if (m === 0) acc += ds.broadcastAdd(u, 1 + (q & 7)) ? 1 : 0;
          else if (m === 1) acc += ds.broadcastSub(u, 1 + (q & 7)) ? 1 : 0;
          else if (m === 2 && (q % 18 === 2)) acc += ds.resetSubtreeLoads(u, 120 + (q % 80)) ? 1 : 0;
          else if (m === 3) acc += ds.setNodeCap(rnd() % n, 300 + (rnd() % 600)) ? 1 : 0;
          else if (m === 4) acc += ds.subtreeLoadSum(u);
          else acc += ds.subtreeMinHeadroom(u);
        }
        return acc;
      })
    `,
    referenceCode: `
      class SubtreeCapacityTree {
        constructor(parents, initialLoads, initialCaps) {
          const n = parents.length;
          this.n = n;
          const head = new Int32Array(n).fill(-1);
          const next = new Int32Array(n).fill(-1);
          for (let i = 1; i < n; i++) {
            next[i] = head[parents[i]];
            head[parents[i]] = i;
          }
          this.tin = new Int32Array(n);
          this.tout = new Int32Array(n);
          const order = new Int32Array(n);
          const stack = [0];
          const curChild = new Int32Array(n);
          for (let i = 0; i < n; i++) curChild[i] = head[i];
          const entered = new Uint8Array(n);
          let timer = 0;
          while (stack.length) {
            const u = stack[stack.length - 1];
            if (!entered[u]) {
              entered[u] = 1;
              this.tin[u] = timer;
              order[timer] = u;
              timer++;
            }
            const c = curChild[u];
            if (c !== -1) {
              curChild[u] = next[c];
              stack.push(c);
            } else {
              this.tout[u] = timer;
              stack.pop();
            }
          }
          const sz = 4 * n + 4;
          this.sumLoad = new Float64Array(sz);
          this.minLoad = new Float64Array(sz);
          this.minCap = new Float64Array(sz);
          this.minHead = new Float64Array(sz);
          this.hasAssign = new Uint8Array(sz);
          this.assignVal = new Float64Array(sz);
          this.addTag = new Float64Array(sz);
          this._build(1, 0, n, order, initialLoads, initialCaps);
        }
        _pull(u) {
          const L = u << 1, R = L | 1;
          this.sumLoad[u] = this.sumLoad[L] + this.sumLoad[R];
          this.minLoad[u] = Math.min(this.minLoad[L], this.minLoad[R]);
          this.minCap[u] = Math.min(this.minCap[L], this.minCap[R]);
          this.minHead[u] = Math.min(this.minHead[L], this.minHead[R]);
        }
        _build(u, l, r, order, loads, caps) {
          if (r - l === 1) {
            const node = order[l];
            const ld = loads[node], cp = caps[node];
            this.sumLoad[u] = ld;
            this.minLoad[u] = ld;
            this.minCap[u] = cp;
            this.minHead[u] = cp - ld;
            return;
          }
          const mid = (l + r) >> 1;
          this._build(u << 1, l, mid, order, loads, caps);
          this._build((u << 1) | 1, mid, r, order, loads, caps);
          this._pull(u);
        }
        _applyAssign(u, len, val) {
          this.sumLoad[u] = val * len;
          this.minLoad[u] = val;
          this.minHead[u] = this.minCap[u] - val;
          this.hasAssign[u] = 1;
          this.assignVal[u] = val;
          this.addTag[u] = 0;
        }
        _applyAdd(u, len, d) {
          if (this.hasAssign[u]) {
            this._applyAssign(u, len, this.assignVal[u] + d);
            return;
          }
          this.sumLoad[u] += d * len;
          this.minLoad[u] += d;
          this.minHead[u] -= d;
          this.addTag[u] += d;
        }
        _push(u, l, r) {
          const mid = (l + r) >> 1, L = u << 1, R = L | 1;
          const lenL = mid - l, lenR = r - mid;
          if (this.hasAssign[u]) {
            this._applyAssign(L, lenL, this.assignVal[u]);
            this._applyAssign(R, lenR, this.assignVal[u]);
            this.hasAssign[u] = 0;
          } else if (this.addTag[u] !== 0) {
            this._applyAdd(L, lenL, this.addTag[u]);
            this._applyAdd(R, lenR, this.addTag[u]);
            this.addTag[u] = 0;
          }
        }
        _qry(u, l, r, ql, qr, field) {
          if (qr <= l || r <= ql) return field === 'sumLoad' ? 0 : Infinity;
          if (ql <= l && r <= qr) return this[field][u];
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          const a = this._qry(u << 1, l, mid, ql, qr, field);
          const b = this._qry((u << 1) | 1, mid, r, ql, qr, field);
          return field === 'sumLoad' ? a + b : Math.min(a, b);
        }
        _updRange(u, l, r, ql, qr, isAssign, val) {
          if (qr <= l || r <= ql) return;
          if (ql <= l && r <= qr) {
            if (isAssign) this._applyAssign(u, r - l, val);
            else this._applyAdd(u, r - l, val);
            return;
          }
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          this._updRange(u << 1, l, mid, ql, qr, isAssign, val);
          this._updRange((u << 1) | 1, mid, r, ql, qr, isAssign, val);
          this._pull(u);
        }
        _updCap(u, l, r, pos, newCap) {
          if (r - l === 1) {
            if (newCap < this.minLoad[u]) return false;
            this.minCap[u] = newCap;
            this.minHead[u] = newCap - this.minLoad[u];
            return true;
          }
          this._push(u, l, r);
          const mid = (l + r) >> 1;
          const ok = pos < mid
            ? this._updCap(u << 1, l, mid, pos, newCap)
            : this._updCap((u << 1) | 1, mid, r, pos, newCap);
          if (ok) this._pull(u);
          return ok;
        }
        broadcastAdd(u, delta) {
          const ql = this.tin[u], qr = this.tout[u];
          if (this._qry(1, 0, this.n, ql, qr, 'minHead') < delta) return false;
          this._updRange(1, 0, this.n, ql, qr, false, delta);
          return true;
        }
        broadcastSub(u, delta) {
          const ql = this.tin[u], qr = this.tout[u];
          if (this._qry(1, 0, this.n, ql, qr, 'minLoad') < delta) return false;
          this._updRange(1, 0, this.n, ql, qr, false, -delta);
          return true;
        }
        resetSubtreeLoads(u, val) {
          const ql = this.tin[u], qr = this.tout[u];
          if (this._qry(1, 0, this.n, ql, qr, 'minCap') < val) return false;
          this._updRange(1, 0, this.n, ql, qr, true, val);
          return true;
        }
        setNodeCap(u, newCap) { return this._updCap(1, 0, this.n, this.tin[u], newCap); }
        subtreeLoadSum(u) { return this._qry(1, 0, this.n, this.tin[u], this.tout[u], 'sumLoad'); }
        subtreeMinHeadroom(u) { return this._qry(1, 0, this.n, this.tin[u], this.tout[u], 'minHead'); }
      }
    `,
    naiveCheatCode: `
      class SubtreeCapacityTree {
        constructor(parents, il, ic) {
          const n = parents.length;
          this.ch = Array.from({ length: n }, () => []);
          for (let i = 1; i < n; i++) this.ch[parents[i]].push(i);
          this.l = il.slice(); this.c = ic.slice();
        }
        _sub(u) { const o = [u]; for (let i = 0; i < o.length; i++) for (const x of this.ch[o[i]]) o.push(x); return o; }
        broadcastAdd(u, d) { const s = this._sub(u); for (const v of s) if (this.l[v] + d > this.c[v]) return false; for (const v of s) this.l[v] += d; return true; }
        broadcastSub(u, d) { const s = this._sub(u); for (const v of s) if (this.l[v] < d) return false; for (const v of s) this.l[v] -= d; return true; }
        resetSubtreeLoads(u, val) { const s = this._sub(u); for (const v of s) if (val > this.c[v]) return false; for (const v of s) this.l[v] = val; return true; }
        setNodeCap(u, nc) { if (nc < this.l[u]) return false; this.c[u] = nc; return true; }
        subtreeLoadSum(u) { let s = 0; for (const v of this._sub(u)) s += this.l[v]; return s; }
        subtreeMinHeadroom(u) { let m = Infinity; for (const v of this._sub(u)) if (this.c[v] - this.l[v] < m) m = this.c[v] - this.l[v]; return m; }
      }
    `,
  },
];
