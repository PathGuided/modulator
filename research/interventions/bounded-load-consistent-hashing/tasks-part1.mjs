const SHARED_HRW_MIX = `
  function mix01(key, id) {
    const s = String(key).length + ':' + key + '|' + id;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h = (h ^ (h >>> 16)) >>> 0;
    return (h + 0.5) / 4294967296;
  }
`;

export const TASKS_PART1 = [
  // 1. Multi-Metro CDN Edge POP Object Router
  {
    id: 'cdn-edge-pop-object-router',
    className: 'CdnEdgePopRouter',
    spec: `Implement \`class CdnEdgePopRouter\` in plain JavaScript routing cacheable asset requests across weighted multi-metro CDN edge POPs with strict consistent-hashing monotonicity, metro-disjoint origin-shield chains, and bounded-load burst spillover:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor initializing an empty POP registry.
- \`upsertPop(popId, metro, bandwidthGbps)\`: registers or updates \`popId\` (non-empty string) in \`metro\` (non-empty string) with positive number \`bandwidthGbps > 0\` (throw an \`Error\` if \`bandwidthGbps <= 0\`).
- \`removePop(popId)\`: removes \`popId\` (no-op if absent).
- \`routeAsset(assetKey)\`: returns the winning \`popId\` for \`assetKey\` (or \`null\` if no POPs are registered):
  1. **Strict Monotonicity:** Adding a POP never moves any \`assetKey\` between two previously registered POPs; removing a POP never moves any \`assetKey\` between two surviving POPs; increasing an existing POP's \`bandwidthGbps\` via \`upsertPop\` never moves any \`assetKey\` away from that POP or between untouched POPs.
  2. **Exact Weight Proportionality:** Across uniform distinct \`assetKey\`s, each POP receives \`bandwidthGbps_i / totalBandwidth\` within \`±3.5%\` across 4,000 keys (even under asymmetric ratios like \`5 : 3 : 1\`).
- \`metroDiverseShields(assetKey, count)\`: returns up to \`count\` (\`[]\` if \`count <= 0\` or cluster is empty) \`popId\`s in descending preference order for \`assetKey\` such that **no two returned POPs share the same \`metro\`** (starting with \`routeAsset(assetKey)\` when \`count >= 1\`).
- \`routeBurstWithCap(assetKeys, slackEps)\`: \`assetKeys\` is an array of strings and \`slackEps >= 0\` (\`[]\` if \`assetKeys.length === 0\`; throw an \`Error\` if \`assetKeys.length > 0\` and cluster is empty):
  - Each POP \`i\` has burst capacity \`cap_i = Math.ceil((1 + slackEps) * assetKeys.length * (bandwidthGbps_i / totalBandwidth))\`.
  - Process \`assetKeys\` sequentially from index \`0\`, assigning each \`assetKey\` to the highest-preference POP in \`assetKey\`'s consistent ranking whose assigned count so far in this burst is strictly \`< cap_i\`.
  - Returns \`string[]\` of assigned \`popId\`s parallel to \`assetKeys\`.`,
    oracleSource: `class CdnEdgePopRouter {
  constructor() { this.pops = new Map(); }
  upsertPop(popId, metro, bandwidthGbps) {
    if (!(bandwidthGbps > 0)) throw new Error('Bad weight');
    this.pops.set(popId, { id: popId, metro, w: bandwidthGbps });
  }
  removePop(popId) { this.pops.delete(popId); }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const p of this.pops.values()) {
      arr.push({ p, s: -p.w / Math.log(mix01(key, p.id)) });
    }
    arr.sort((a, b) => (b.s - a.s) || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
    return arr;
  }
  routeAsset(assetKey) {
    if (this.pops.size === 0) return null;
    return this._rank(assetKey)[0].p.id;
  }
  metroDiverseShields(assetKey, count) {
    if (!(count > 0) || this.pops.size === 0) return [];
    const out = [];
    const seen = new Set();
    for (const { p } of this._rank(assetKey)) {
      if (seen.has(p.metro)) continue;
      seen.add(p.metro);
      out.push(p.id);
      if (out.length === count) break;
    }
    return out;
  }
  routeBurstWithCap(assetKeys, slackEps) {
    if (assetKeys.length === 0) return [];
    if (this.pops.size === 0) throw new Error('Empty cluster');
    let totW = 0;
    for (const p of this.pops.values()) totW += p.w;
    const cap = new Map();
    const load = new Map();
    for (const p of this.pops.values()) {
      cap.set(p.id, Math.ceil((1 + slackEps) * assetKeys.length * (p.w / totW)));
      load.set(p.id, 0);
    }
    const res = [];
    for (const k of assetKeys) {
      for (const { p } of this._rank(k)) {
        const cur = load.get(p.id);
        if (cur < cap.get(p.id)) {
          load.set(p.id, cur + 1);
          res.push(p.id);
          break;
        }
      }
    }
    return res;
  }
}`,
    naiveDecoySource: `class CdnEdgePopRouter {
  constructor() { this.pops = []; }
  upsertPop(id, metro, w) { this.pops.push({ id, metro, w }); }
  removePop(id) { this.pops = this.pops.filter((x) => x.id !== id); }
  routeAsset(k) { return this.pops.length ? this.pops[k.length % this.pops.length].id : null; }
  metroDiverseShields() { return []; }
  routeBurstWithCap(ks) { return ks.map((k) => this.routeAsset(k)); }
}`,
    gate1Script: `
      const r = new __CandidateClass();
      if (r.routeAsset('a') !== null) return 'empty_not_null';
      r.upsertPop('p1', 'nyc', 4);
      r.upsertPop('p2', 'nyc', 2);
      r.upsertPop('p3', 'fra', 2);
      const N = 3000;
      const pre = [];
      for (let i = 0; i < N; i++) pre.push(r.routeAsset('obj-' + i));
      r.upsertPop('p4', 'tyo', 4);
      let moved = 0;
      for (let i = 0; i < N; i++) {
        const cur = r.routeAsset('obj-' + i);
        if (cur !== pre[i]) {
          if (cur !== 'p4') return 'non_monotonic_add: ' + pre[i] + ' -> ' + cur;
          moved++;
        }
      }
      if (Math.abs(moved / N - 4 / 12) > 0.045) return 'add_disruption_' + (moved / N).toFixed(3);
      // Weight-increase monotonicity
      const preScale = [];
      for (let i = 0; i < 1500; i++) preScale.push(r.routeAsset('obj-' + i));
      r.upsertPop('p3', 'fra', 6);
      for (let i = 0; i < 1500; i++) {
        const cur = r.routeAsset('obj-' + i);
        if (cur !== preScale[i] && cur !== 'p3') return 'scale_non_monotonic: ' + preScale[i] + ' -> ' + cur;
      }
      // Remove monotonicity
      const preRem = [];
      for (let i = 0; i < 1500; i++) preRem.push(r.routeAsset('obj-' + i));
      r.removePop('p2');
      for (let i = 0; i < 1500; i++) {
        const cur = r.routeAsset('obj-' + i);
        if (preRem[i] !== 'p2' && cur !== preRem[i]) return 'rem_non_monotonic';
      }
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass();
      r.upsertPop('heavy', 'm1', 5);
      r.upsertPop('mid', 'm2', 3);
      r.upsertPop('light', 'm3', 1);
      const N = 4000;
      const cnt = { heavy: 0, mid: 0, light: 0 };
      for (let i = 0; i < N; i++) cnt[r.routeAsset('asset/v1/' + i)]++;
      if (Math.abs(cnt.heavy / N - 5 / 9) > 0.035 || Math.abs(cnt.mid / N - 3 / 9) > 0.035 || Math.abs(cnt.light / N - 1 / 9) > 0.035) {
        return 'weight_skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass();
      let threw = false;
      try { r.upsertPop('bad', 'nyc', 0); } catch { threw = true; }
      if (!threw) return 'zero_weight_accepted';
      r.upsertPop('p1', 'nyc', 10);
      r.upsertPop('p2', 'nyc', 9);
      r.upsertPop('p3', 'lax', 2);
      r.upsertPop('p4', 'lon', 1);
      const metro = { p1: 'nyc', p2: 'nyc', p3: 'lax', p4: 'lon' };
      for (let i = 0; i < 40; i++) {
        const s2 = r.metroDiverseShields('k' + i, 2);
        if (s2.length !== 2 || s2[0] !== r.routeAsset('k' + i) || metro[s2[0]] === metro[s2[1]]) return 'shield2_collision';
        const s9 = r.metroDiverseShields('k' + i, 9);
        if (s9.length !== 3 || new Set(s9.map((x) => metro[x])).size !== 3) return 'shield9_len';
      }
      if (r.metroDiverseShields('k0', 0).length !== 0) return 'count0_nonempty';
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass();
      r.upsertPop('p1', 'nyc', 5);
      r.upsertPop('p2', 'lax', 3);
      r.upsertPop('p3', 'lon', 2);
      // 800 viral identical hot keys + 200 distinct cold keys = 1000, slackEps = 0.125 (exact binary float 1.125!)
      // caps: p1 = 563, p2 = 338, p3 = 225
      const reqs = [...new Array(800).fill('VIRAL_MP4'), ...Array.from({ length: 200 }, (_, i) => 'cold-' + i)];
      const expected = __expectedBatch(reqs, { p1: 563, p2: 338, p3: 225 },
        key => r.routeAsset(key), (key, n) => r.metroDiverseShields(key, n));
      const out = r.routeBurstWithCap(reqs, 0.125);
      if (!__deepEqual(out, expected.assigned)) return 'incorrect_ranked_spillover';
      if (!__deepEqual(expected.assigned, r.routeBurstWithCap(reqs, 0.125))) return 'nondeterministic';
      return 'ok';
    `,
  },

  // 2. Distributed KV Storage Rack-Aware Replica Placer
  {
    id: 'distributed-kv-rack-placer',
    className: 'KvRackShardPlacer',
    spec: `Implement \`class KvRackShardPlacer\` in plain JavaScript placing key-value storage partitions across disk-capacity-weighted servers in distinct data-center racks with bounded-load write batch placement:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`addNode(nodeId, rackId, diskTiB)\`: registers new \`nodeId\` in \`rackId\` with \`diskTiB > 0\` (throw Error if \`diskTiB <= 0\` or if \`nodeId\` already exists).
- \`evictNode(nodeId)\`: removes \`nodeId\` (no-op if absent).
- \`resizeNode(nodeId, newDiskTiB)\`: updates existing \`nodeId\`'s weight to \`newDiskTiB > 0\` (throw Error if \`nodeId\` is absent or \`newDiskTiB <= 0\`), preserving weight-increase monotonicity (\`0\` keys move away from \`nodeId\` when \`newDiskTiB\` increases, and \`0\` keys move between untouched nodes).
- \`primaryNode(partitionKey)\`: returns top-ranked \`nodeId\` for \`partitionKey\` (\`null\` if cluster is empty), with strict consistent-hashing monotonicity on \`addNode\`/\`evictNode\` and exact weight proportionality (\`diskTiB_i / totalTiB\` within \`±3.5%\` across 4,000 keys on \`6 : 2 : 1\`).
- \`rackDisjointReplicas(partitionKey, rf)\`: returns up to \`rf\` (\`[]\` if \`rf <= 0\` or empty cluster) \`nodeId\`s in preference order for \`partitionKey\` across **distinct \`rackId\`s**.
- \`placeWriteBatchBounded(partitionKeys, slackEps)\`: (\`{}\` if \`partitionKeys.length === 0\`; throw Error if \`partitionKeys.length > 0\` and cluster is empty) assigns each key sequentially to the highest-ranked node in \`partitionKey\`'s preference order whose current batch count is strictly \`< Math.ceil((1 + slackEps) * partitionKeys.length * (diskTiB_i / totalTiB))\`, returning \`Record<string, number>\` mapping each active \`nodeId\` with \`> 0\` assigned writes to its integer write count.`,
    oracleSource: `class KvRackShardPlacer {
  constructor() { this.nodes = new Map(); }
  addNode(nodeId, rackId, diskTiB) {
    if (!(diskTiB > 0) || this.nodes.has(nodeId)) throw new Error('Invalid addNode');
    this.nodes.set(nodeId, { id: nodeId, rack: rackId, w: diskTiB });
  }
  evictNode(nodeId) { this.nodes.delete(nodeId); }
  resizeNode(nodeId, newDiskTiB) {
    const n = this.nodes.get(nodeId);
    if (!n || !(newDiskTiB > 0)) throw new Error('Invalid resize');
    n.w = newDiskTiB;
  }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const n of this.nodes.values()) arr.push({ n, s: -n.w / Math.log(mix01(key, n.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.n.id < b.n.id ? -1 : a.n.id > b.n.id ? 1 : 0));
    return arr;
  }
  primaryNode(partitionKey) {
    if (this.nodes.size === 0) return null;
    return this._rank(partitionKey)[0].n.id;
  }
  rackDisjointReplicas(partitionKey, rf) {
    if (!(rf > 0) || this.nodes.size === 0) return [];
    const out = [], seen = new Set();
    for (const { n } of this._rank(partitionKey)) {
      if (seen.has(n.rack)) continue;
      seen.add(n.rack);
      out.push(n.id);
      if (out.length === rf) break;
    }
    return out;
  }
  placeWriteBatchBounded(partitionKeys, slackEps) {
    if (partitionKeys.length === 0) return {};
    if (this.nodes.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const n of this.nodes.values()) tot += n.w;
    const cap = new Map(), load = new Map();
    for (const n of this.nodes.values()) {
      cap.set(n.id, Math.ceil((1 + slackEps) * partitionKeys.length * (n.w / tot)));
      load.set(n.id, 0);
    }
    for (const k of partitionKeys) {
      for (const { n } of this._rank(k)) {
        if (load.get(n.id) < cap.get(n.id)) {
          load.set(n.id, load.get(n.id) + 1);
          break;
        }
      }
    }
    const out = {};
    for (const [id, c] of load.entries()) if (c > 0) out[id] = c;
    return out;
  }
}`,
    naiveDecoySource: `class KvRackShardPlacer {
  constructor() { this.nodes = new Map(); }
  addNode(id, rack, w) { this.nodes.set(id, { id, rack, w }); }
  evictNode(id) { this.nodes.delete(id); }
  resizeNode(id, w) { this.nodes.get(id).w = w; }
  primaryNode(k) {
    ${SHARED_HRW_MIX}
    let best = null, bs = -1;
    for (const n of this.nodes.values()) {
      const s = n.w * mix01(k, n.id); // Linear w*u bias decoy!
      if (s > bs) { bs = s; best = n.id; }
    }
    return best;
  }
  rackDisjointReplicas() { return []; }
  placeWriteBatchBounded() { return {}; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      p.addNode('n1', 'rA', 4);
      p.addNode('n2', 'rB', 4);
      p.addNode('n3', 'rC', 2);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => p.primaryNode('pk:' + i));
      p.addNode('n4', 'rD', 2);
      for (let i = 0; i < N; i++) {
        const cur = p.primaryNode('pk:' + i);
        if (cur !== pre[i] && cur !== 'n4') return 'add_churn_' + pre[i] + '_' + cur;
      }
      const preUp = Array.from({ length: 1500 }, (_, i) => p.primaryNode('pk:' + i));
      p.resizeNode('n3', 6);
      for (let i = 0; i < 1500; i++) {
        const cur = p.primaryNode('pk:' + i);
        if (cur !== preUp[i] && cur !== 'n3') return 'resize_churn';
      }
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      p.addNode('a', 'r1', 6);
      p.addNode('b', 'r2', 2);
      p.addNode('c', 'r3', 1);
      const N = 4000;
      const cnt = { a: 0, b: 0, c: 0 };
      for (let i = 0; i < N; i++) cnt[p.primaryNode('row#' + i)]++;
      if (Math.abs(cnt.a / N - 6 / 9) > 0.035 || Math.abs(cnt.b / N - 2 / 9) > 0.035 || Math.abs(cnt.c / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      p.addNode('n1', 'rack1', 8);
      let dupThrew = false;
      try { p.addNode('n1', 'rack1', 4); } catch { dupThrew = true; }
      if (!dupThrew) return 'dup_node_accepted';
      p.addNode('n2', 'rack1', 7);
      p.addNode('n3', 'rack2', 1);
      const rack = { n1: 'rack1', n2: 'rack1', n3: 'rack2' };
      for (let i = 0; i < 30; i++) {
        const rep = p.rackDisjointReplicas('k' + i, 3);
        if (rep.length !== 2 || rack[rep[0]] === rack[rep[1]]) return 'rack_collision';
      }
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      p.addNode('n1', 'r1', 5);
      p.addNode('n2', 'r2', 3);
      p.addNode('n3', 'r3', 2);
      const batch = new Array(800).fill('HOT_TENANT');
      // slackEps = 0.125 => 1.125 * 800 = 900 => caps: n1=450, n2=270, n3=180 (exact in all float orders!)
      const expected = __expectedBatch(batch, { n1: 450, n2: 270, n3: 180 },
        key => p.primaryNode(key), (key, n) => p.rackDisjointReplicas(key, n));
      const dist = p.placeWriteBatchBounded(batch, 0.125);
      if (!__deepEqual(dist, expected.loads)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 3. Weighted Stream Partition Consumer Assigner
  {
    id: 'kafka-partition-consumer-assigner',
    className: 'StreamConsumerAssigner',
    spec: `Implement \`class StreamConsumerAssigner\` in plain JavaScript assigning streaming topic-partitions across CPU-weighted worker instances across host failure groups with bounded-load rebalancing:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`joinWorker(workerId, hostGroup, cpuShares)\`: adds or updates \`workerId\` in \`hostGroup\` with \`cpuShares > 0\` (throw Error if \`cpuShares <= 0\`).
- \`leaveWorker(workerId)\`: removes \`workerId\` (no-op if absent).
- \`scaleWorker(workerId, newCpuShares)\`: updates existing \`workerId\` to \`newCpuShares > 0\` (throw Error if absent or \`<= 0\`), preserving strict weight-change monotonicity (\`0\` keys move between untouched workers).
- \`ownerOf(topicPartition)\`: returns winning \`workerId\` for string \`topicPartition\` (\`null\` if no workers), satisfying strict add/leave monotonicity (\`0\` peer-to-peer churn) and exact weight proportionality (\`cpuShares_i / totalShares\` within \`±3.5%\` across 4,000 partitions on \`5 : 3 : 1\`).
- \`standbyChainAcrossHosts(topicPartition, chainLen)\`: returns up to \`chainLen\` (\`[]\` if \`chainLen <= 0\` or no workers) \`workerId\`s in preference order across **distinct \`hostGroup\`s** (beginning with \`ownerOf(topicPartition)\`).
- \`rebalanceBounded(topicPartitions, slackEps)\`: (\`[]\` if \`topicPartitions.length === 0\`; throw Error if \`topicPartitions.length > 0\` and no workers) assigns each \`topicPartition\` sequentially to the highest-preference worker in \`topicPartition\`'s consistent ranking with current assigned count \`< Math.ceil((1 + slackEps) * topicPartitions.length * (cpuShares_i / totalShares))\`, returning \`string[]\` of assigned \`workerId\`s.`,
    oracleSource: `class StreamConsumerAssigner {
  constructor() { this.workers = new Map(); }
  joinWorker(workerId, hostGroup, cpuShares) {
    if (!(cpuShares > 0)) throw new Error('Bad shares');
    this.workers.set(workerId, { id: workerId, host: hostGroup, w: cpuShares });
  }
  leaveWorker(workerId) { this.workers.delete(workerId); }
  scaleWorker(workerId, newCpuShares) {
    const w = this.workers.get(workerId);
    if (!w || !(newCpuShares > 0)) throw new Error('Invalid scale');
    w.w = newCpuShares;
  }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const w of this.workers.values()) arr.push({ w, s: -w.w / Math.log(mix01(key, w.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.w.id < b.w.id ? -1 : a.w.id > b.w.id ? 1 : 0));
    return arr;
  }
  ownerOf(tp) {
    if (this.workers.size === 0) return null;
    return this._rank(tp)[0].w.id;
  }
  standbyChainAcrossHosts(tp, chainLen) {
    if (!(chainLen > 0) || this.workers.size === 0) return [];
    const out = [], seen = new Set();
    for (const { w } of this._rank(tp)) {
      if (seen.has(w.host)) continue;
      seen.add(w.host);
      out.push(w.id);
      if (out.length === chainLen) break;
    }
    return out;
  }
  rebalanceBounded(tps, slackEps) {
    if (tps.length === 0) return [];
    if (this.workers.size === 0) throw new Error('No workers');
    let tot = 0;
    for (const w of this.workers.values()) tot += w.w;
    const cap = new Map(), load = new Map();
    for (const w of this.workers.values()) {
      cap.set(w.id, Math.ceil((1 + slackEps) * tps.length * (w.w / tot)));
      load.set(w.id, 0);
    }
    return tps.map((tp) => {
      for (const { w } of this._rank(tp)) {
        if (load.get(w.id) < cap.get(w.id)) {
          load.set(w.id, load.get(w.id) + 1);
          return w.id;
        }
      }
      throw new Error('No capacity');
    });
  }
}`,
    naiveDecoySource: `class StreamConsumerAssigner {
  constructor() { this.w = []; }
  joinWorker(id, h, s) { this.w.push(id); }
  leaveWorker() {}
  scaleWorker() {}
  ownerOf() { return this.w[0] || null; }
  standbyChainAcrossHosts() { return []; }
  rebalanceBounded() { return []; }
}`,
    gate1Script: `
      const a = new __CandidateClass();
      a.joinWorker('w1', 'h1', 3);
      a.joinWorker('w2', 'h2', 3);
      a.joinWorker('w3', 'h3', 3);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => a.ownerOf('orders-' + i));
      a.joinWorker('w4', 'h4', 3);
      for (let i = 0; i < N; i++) {
        const cur = a.ownerOf('orders-' + i);
        if (cur !== pre[i] && cur !== 'w4') return 'join_churn';
      }
      a.leaveWorker('w4');
      for (let i = 0; i < N; i++) {
        if (a.ownerOf('orders-' + i) !== pre[i]) return 'leave_not_restored';
      }
      return 'ok';
    `,
    gate2Script: `
      const a = new __CandidateClass();
      a.joinWorker('w1', 'h1', 5);
      a.joinWorker('w2', 'h2', 3);
      a.joinWorker('w3', 'h3', 1);
      const N = 4000;
      const cnt = { w1: 0, w2: 0, w3: 0 };
      for (let i = 0; i < N; i++) cnt[a.ownerOf('tp:' + i)]++;
      if (Math.abs(cnt.w1 / N - 5 / 9) > 0.035 || Math.abs(cnt.w2 / N - 3 / 9) > 0.035 || Math.abs(cnt.w3 / N - 1 / 9) > 0.035) {
        return 'weight_skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const a = new __CandidateClass();
      a.joinWorker('w1', 'hostA', 10);
      a.joinWorker('w2', 'hostA', 9);
      a.joinWorker('w3', 'hostB', 2);
      const host = { w1: 'hostA', w2: 'hostA', w3: 'hostB' };
      for (let i = 0; i < 30; i++) {
        const ch = a.standbyChainAcrossHosts('tp-' + i, 2);
        if (ch.length !== 2 || host[ch[0]] === host[ch[1]]) return 'host_collision';
      }
      return 'ok';
    `,
    gate4Script: `
      const a = new __CandidateClass();
      a.joinWorker('w1', 'h1', 4);
      a.joinWorker('w2', 'h2', 4);
      a.joinWorker('w3', 'h3', 2);
      const reqs = new Array(800).fill('HOT_TOPIC_0');
      // slackEps = 0.125 => 1.125 * 800 = 900 => caps: w1=360, w2=360, w3=180 (exact!)
      const expected = __expectedBatch(reqs, { w1: 360, w2: 360, w3: 180 },
        key => a.ownerOf(key), (key, n) => a.standbyChainAcrossHosts(key, n));
      const res = a.rebalanceBounded(reqs, 0.125);
      if (!__deepEqual(res, expected.assigned)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 4. Sticky LoRA-Adapter KV-Cache GPU Pool Router
  {
    id: 'gpu-inference-lora-adapter-router',
    className: 'LoraAdapterPoolRouter',
    spec: `Implement \`class LoraAdapterPoolRouter\` in plain JavaScript routing LLM LoRA-adapter inference requests across VRAM-weighted GPUs organized into NVLink pods, maximizing sticky KV-cache locality while spilling viral hot-adapter bursts down each adapter's consistent preference order:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`registerGpu(gpuId, nvlinkPod, vramWeight)\`: registers or updates \`gpuId\` in \`nvlinkPod\` with \`vramWeight > 0\` (throw Error if \`vramWeight <= 0\`).
- \`drainGpu(gpuId)\`: removes \`gpuId\` from active routing (no-op if absent).
- \`routeAdapter(adapterKey)\`: returns primary \`gpuId\` for \`adapterKey\` (\`null\` if pool is empty), guaranteeing strict consistent monotonicity (\`0\` peer-to-peer churn on \`registerGpu\`/\`drainGpu\`) and exact weight proportionality (\`vramWeight_i / totalVram\` within \`±3.5%\` across 4,000 adapter keys on \`5 : 3 : 1\`).
- \`podDiverseFallbacks(adapterKey, k)\`: returns up to \`k\` (\`[]\` if \`k <= 0\` or empty pool) \`gpuId\`s in preference order across **distinct \`nvlinkPod\`s**.
- \`scheduleEpochBounded(adapterKeys, slackEps)\`: (\`[]\` if \`adapterKeys.length === 0\`; throw Error if \`adapterKeys.length > 0\` and pool is empty) assigns each request in \`adapterKeys\` sequentially to the highest-preference GPU in \`adapterKey\`'s consistent ranking with epoch load \`< Math.ceil((1 + slackEps) * adapterKeys.length * (vramWeight_i / totalVram))\`, returning \`string[]\` of assigned \`gpuId\`s.`,
    oracleSource: `class LoraAdapterPoolRouter {
  constructor() { this.gpus = new Map(); }
  registerGpu(gpuId, nvlinkPod, vramWeight) {
    if (!(vramWeight > 0)) throw new Error('Bad weight');
    this.gpus.set(gpuId, { id: gpuId, pod: nvlinkPod, w: vramWeight });
  }
  drainGpu(gpuId) { this.gpus.delete(gpuId); }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const g of this.gpus.values()) arr.push({ g, s: -g.w / Math.log(mix01(key, g.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.g.id < b.g.id ? -1 : a.g.id > b.g.id ? 1 : 0));
    return arr;
  }
  routeAdapter(adapterKey) {
    if (this.gpus.size === 0) return null;
    return this._rank(adapterKey)[0].g.id;
  }
  podDiverseFallbacks(adapterKey, k) {
    if (!(k > 0) || this.gpus.size === 0) return [];
    const out = [], seen = new Set();
    for (const { g } of this._rank(adapterKey)) {
      if (seen.has(g.pod)) continue;
      seen.add(g.pod);
      out.push(g.id);
      if (out.length === k) break;
    }
    return out;
  }
  scheduleEpochBounded(adapterKeys, slackEps) {
    if (adapterKeys.length === 0) return [];
    if (this.gpus.size === 0) throw new Error('Empty pool');
    let tot = 0;
    for (const g of this.gpus.values()) tot += g.w;
    const cap = new Map(), load = new Map();
    for (const g of this.gpus.values()) {
      cap.set(g.id, Math.ceil((1 + slackEps) * adapterKeys.length * (g.w / tot)));
      load.set(g.id, 0);
    }
    return adapterKeys.map((k) => {
      for (const { g } of this._rank(k)) {
        if (load.get(g.id) < cap.get(g.id)) {
          load.set(g.id, load.get(g.id) + 1);
          return g.id;
        }
      }
      throw new Error('Cap');
    });
  }
}`,
    naiveDecoySource: `class LoraAdapterPoolRouter {
  constructor() {}
  registerGpu() {}
  drainGpu() {}
  routeAdapter() { return null; }
  podDiverseFallbacks() { return []; }
  scheduleEpochBounded() { return []; }
}`,
    gate1Script: `
      const r = new __CandidateClass();
      r.registerGpu('g1', 'podA', 80);
      r.registerGpu('g2', 'podB', 80);
      r.registerGpu('g3', 'podC', 40);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => r.routeAdapter('lora-' + i));
      r.registerGpu('g4', 'podD', 80);
      for (let i = 0; i < N; i++) {
        const cur = r.routeAdapter('lora-' + i);
        if (cur !== pre[i] && cur !== 'g4') return 'non_monotonic_add';
      }
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass();
      r.registerGpu('h100', 'p1', 5);
      r.registerGpu('a100', 'p2', 3);
      r.registerGpu('l40s', 'p3', 1);
      const N = 4000;
      const cnt = { h100: 0, a100: 0, l40s: 0 };
      for (let i = 0; i < N; i++) cnt[r.routeAdapter('tenant-lora-' + i)]++;
      if (Math.abs(cnt.h100 / N - 5 / 9) > 0.035 || Math.abs(cnt.a100 / N - 3 / 9) > 0.035 || Math.abs(cnt.l40s / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass();
      r.registerGpu('g1', 'pod1', 8);
      r.registerGpu('g2', 'pod1', 7);
      r.registerGpu('g3', 'pod2', 2);
      r.registerGpu('g4', 'pod3', 1);
      const pod = { g1: 'pod1', g2: 'pod1', g3: 'pod2', g4: 'pod3' };
      for (let i = 0; i < 30; i++) {
        const fb = r.podDiverseFallbacks('a' + i, 3);
        if (fb.length !== 3 || new Set(fb.map((x) => pod[x])).size !== 3 || fb[0] !== r.routeAdapter('a' + i)) return 'pod_collision';
      }
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass();
      r.registerGpu('g1', 'p1', 5);
      r.registerGpu('g2', 'p2', 3);
      r.registerGpu('g3', 'p3', 2);
      const batch = new Array(800).fill('HOT_LORA');
      // slackEps = 0.125 => 1.125 * 800 = 900 => caps: g1=450, g2=270, g3=180 (exact!)
      const expected = __expectedBatch(batch, { g1: 450, g2: 270, g3: 180 },
        key => r.routeAdapter(key), (key, n) => r.podDiverseFallbacks(key, n));
      const out = r.scheduleEpochBounded(batch, 0.125);
      if (!__deepEqual(out, expected.assigned)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 5. Multi-AZ Metrics Time-Series Ingester Ring
  {
    id: 'timeseries-ingester-az-ring',
    className: 'MetricsIngesterRing',
    spec: `Implement \`class MetricsIngesterRing\` in plain JavaScript routing Prometheus/Cortex time-series fingerprints across weighted multi-AZ ingesters with zone-diverse replication sets and spillover-counted bounded-load batch ingestion:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`addIngester(id, zone, weight)\`: adds or updates ingester \`id\` in \`zone\` with \`weight > 0\` (throw Error if \`weight <= 0\`).
- \`removeIngester(id)\`: removes \`id\` (no-op if absent).
- \`updateWeight(id, weight)\`: updates existing \`id\` to \`weight > 0\` (throw Error if absent or \`<= 0\`), preserving strict monotonicity.
- \`ingesterForSeries(seriesFingerprint)\`: returns primary ingester \`id\` (\`null\` if ring is empty), satisfying strict consistent monotonicity (\`0\` peer-to-peer churn) and exact weight proportionality (\`weight_i / totalWeight\` within \`±3.5%\` across 4,000 series on \`6 : 2 : 1\`).
- \`zoneAwareReplicationSet(seriesFingerprint, replicationFactor)\`: returns up to \`replicationFactor\` (\`[]\` if \`<= 0\` or empty) ingester \`id\`s in preference order across **distinct \`zone\`s**.
- \`ingestBatchBounded(seriesFingerprints, slackEps)\`: (\`{ assigned: [], spilledCount: 0 }\` if \`seriesFingerprints.length === 0\`; throw Error if \`seriesFingerprints.length > 0\` and ring is empty):
  - Capacity of ingester \`i\` is \`cap_i = Math.ceil((1 + slackEps) * seriesFingerprints.length * (weight_i / totalWeight))\`.
  - Assigns each series sequentially to the first ingester in its consistent preference ranking with current batch load \`< cap_i\`.
  - Returns \`{ assigned: string[], spilledCount: number }\`, where \`spilledCount\` is the number of items in \`seriesFingerprints\` whose assigned ingester differed from their unconstrained primary \`ingesterForSeries(fp)\`.`,
    oracleSource: `class MetricsIngesterRing {
  constructor() { this.ing = new Map(); }
  addIngester(id, zone, weight) {
    if (!(weight > 0)) throw new Error('Bad weight');
    this.ing.set(id, { id, zone, w: weight });
  }
  removeIngester(id) { this.ing.delete(id); }
  updateWeight(id, weight) {
    const x = this.ing.get(id);
    if (!x || !(weight > 0)) throw new Error('Invalid update');
    x.w = weight;
  }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const x of this.ing.values()) arr.push({ x, s: -x.w / Math.log(mix01(key, x.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.x.id < b.x.id ? -1 : a.x.id > b.x.id ? 1 : 0));
    return arr;
  }
  ingesterForSeries(fp) {
    if (this.ing.size === 0) return null;
    return this._rank(fp)[0].x.id;
  }
  zoneAwareReplicationSet(fp, rf) {
    if (!(rf > 0) || this.ing.size === 0) return [];
    const out = [], seen = new Set();
    for (const { x } of this._rank(fp)) {
      if (seen.has(x.zone)) continue;
      seen.add(x.zone);
      out.push(x.id);
      if (out.length === rf) break;
    }
    return out;
  }
  ingestBatchBounded(fps, slackEps) {
    if (fps.length === 0) return { assigned: [], spilledCount: 0 };
    if (this.ing.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const x of this.ing.values()) tot += x.w;
    const cap = new Map(), load = new Map();
    for (const x of this.ing.values()) {
      cap.set(x.id, Math.ceil((1 + slackEps) * fps.length * (x.w / tot)));
      load.set(x.id, 0);
    }
    const assigned = [];
    let spilledCount = 0;
    for (const fp of fps) {
      const ranked = this._rank(fp);
      const primary = ranked[0].x.id;
      for (const { x } of ranked) {
        if (load.get(x.id) < cap.get(x.id)) {
          load.set(x.id, load.get(x.id) + 1);
          assigned.push(x.id);
          if (x.id !== primary) spilledCount++;
          break;
        }
      }
    }
    return { assigned, spilledCount };
  }
}`,
    naiveDecoySource: `class MetricsIngesterRing {
  constructor() {}
  addIngester() {}
  removeIngester() {}
  updateWeight() {}
  ingesterForSeries() { return null; }
  zoneAwareReplicationSet() { return []; }
  ingestBatchBounded() { return { assigned: [], spilledCount: 0 }; }
}`,
    gate1Script: `
      const r = new __CandidateClass();
      r.addIngester('i1', 'z1', 2);
      r.addIngester('i2', 'z2', 2);
      r.addIngester('i3', 'z3', 2);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => r.ingesterForSeries('m:' + i));
      r.addIngester('i4', 'z1', 2);
      for (let i = 0; i < N; i++) {
        const cur = r.ingesterForSeries('m:' + i);
        if (cur !== pre[i] && cur !== 'i4') return 'add_churn';
      }
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass();
      r.addIngester('i1', 'z1', 6);
      r.addIngester('i2', 'z2', 2);
      r.addIngester('i3', 'z3', 1);
      const N = 4000;
      const cnt = { i1: 0, i2: 0, i3: 0 };
      for (let i = 0; i < N; i++) cnt[r.ingesterForSeries('ts_' + i)]++;
      if (Math.abs(cnt.i1 / N - 6 / 9) > 0.035 || Math.abs(cnt.i2 / N - 2 / 9) > 0.035 || Math.abs(cnt.i3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass();
      r.addIngester('i1', 'azA', 9);
      r.addIngester('i2', 'azA', 8);
      r.addIngester('i3', 'azB', 1);
      const az = { i1: 'azA', i2: 'azA', i3: 'azB' };
      for (let i = 0; i < 30; i++) {
        const s = r.zoneAwareReplicationSet('s' + i, 2);
        if (s.length !== 2 || az[s[0]] === az[s[1]]) return 'az_collision';
      }
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass();
      r.addIngester('i1', 'z1', 5);
      r.addIngester('i2', 'z2', 5);
      const batch = new Array(400).fill('HOT_METRIC');
      // slackEps = 0.125 => 1.125 * 400 * 0.5 = 225 exact -> 225 stay on primary, 175 spill!
      const expected = __expectedBatch(batch, { i1: 225, i2: 225 },
        key => r.ingesterForSeries(key), (key, n) => r.zoneAwareReplicationSet(key, n));
      const res = r.ingestBatchBounded(batch, 0.125);
      if (!__deepEqual(res, { assigned: expected.assigned, spilledCount: 175 })) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },
];
