// Tasks 1-4 for shadow-paging-commits prospective study:
// 1. clearinghouse-netting (createClearinghouse)
// 2. dag-workflow-batch    (createWorkflowDag)
// 3. gang-lease-swap       (createClusterScheduler)
// 4. bom-kit-assembly      (createKitAssembler)

export const SHADOW_TASKS_A = [
  {
    id: 'clearinghouse-netting',
    fnName: 'createClearinghouse',
    starterCode: `function createClearinghouse(minReserveFloor = 0) {
  let commitSeq = 0;
  let feeVault = 0;
  const members = new Map(); // id -> { balance, dailyOut, dailyCap, peakBalance, counterparties: Set, txLog: [] }
  const frozenPairs = new Set();

  const pairId = (a, b) => a + '->' + b;

  return {
    registerMember(id, initialBalance, dailyCap, seedCounterparties = []) {
      if (!id || members.has(id) || initialBalance < minReserveFloor || dailyCap < 0) return false;
      members.set(id, {
        balance: initialBalance,
        dailyOut: 0,
        dailyCap,
        peakBalance: initialBalance,
        counterparties: new Set(seedCounterparties),
        txLog: [],
      });
      return true;
    },
    freezeCorridor(fromId, toId) {
      frozenPairs.add(pairId(fromId, toId));
      return true;
    },
    transferSingle(txId, fromId, toId, amount, feeBps = 100) {
      if (!txId || !fromId || !toId || fromId === toId || amount <= 0) return false;
      if (frozenPairs.has(pairId(fromId, toId)) || !members.has(fromId)) return false;
      const src = members.get(fromId);
      const fee = Math.ceil((amount * feeBps) / 10000);
      const debit = amount + fee;
      if (src.balance - debit < minReserveFloor || src.dailyOut + amount > src.dailyCap) return false;
      if (!members.has(toId)) {
        members.set(toId, { balance: 0, dailyOut: 0, dailyCap: 500, peakBalance: 0, counterparties: new Set(), txLog: [] });
      }
      const dst = members.get(toId);
      src.balance -= debit;
      src.dailyOut += amount;
      src.counterparties.add(toId);
      src.txLog.push(txId);
      dst.balance += amount;
      dst.peakBalance = Math.max(dst.peakBalance, dst.balance);
      dst.counterparties.add(fromId);
      dst.txLog.push(txId);
      feeVault += fee;
      commitSeq += 1;
      return true;
    },
    settleAtomicChain(batchId, legs) {
      // TODO: implement atomic multi-leg settlement
    },
    snapshot() {
      const mOut = {};
      for (const [k, m] of [...members.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        mOut[k] = {
          balance: m.balance,
          dailyOut: m.dailyOut,
          peakBalance: m.peakBalance,
          counterparties: [...m.counterparties].sort(),
          txLog: [...m.txLog],
        };
      }
      return { commitSeq, feeVault, memberKeys: [...members.keys()].sort(), members: mOut };
    },
  };
}`,
    spec: [
      'Complete `settleAtomicChain(batchId, legs)` in `createClearinghouse`:',
      '- `batchId` must be a non-empty string; `legs` must be a non-empty array of `{ fromId, toId, amount, feeBps = 100 }` processed sequentially (`1..legs.length`) so leg `k` can spend funds received or auto-vivified accounts created by legs `1..k-1` (new recipient accounts auto-initialize with `{ balance: 0, dailyOut: 0, dailyCap: 500, peakBalance: 0, counterparties: Set, txLog: [] }`, provided `minReserveFloor <= 0` or their balance after receiving `amount` is `>= minReserveFloor`).',
      '- Each leg charges `fee = Math.ceil((amount * feeBps) / 10000)` (`feeBps >= 0`, `amount > 0`, `fromId !== toId`, `!frozenPairs.has(fromId + "->" + toId)`, `fromId` must exist at that step, `src.balance - (amount + fee) >= minReserveFloor`, and `src.dailyOut + amount <= src.dailyCap`).',
      '- For each leg, update balances, `src.dailyOut += amount`, `dst.peakBalance = Math.max(dst.peakBalance, dst.balance)`, add `toId` to `src.counterparties` and `fromId` to `dst.counterparties`, and add `fee` to `feeVault`. Append `batchId` ONCE (not per leg!) to `txLog` of every distinct member touched as `fromId` or `toId` in `legs` (in their final committed state).',
      '- Post-chain guard: every member touched in `legs` must end the batch with `balance >= minReserveFloor`, and total fees collected across `legs` must not exceed `250`.',
      '- If valid: increment `commitSeq` by `1` and return `{ ok: true, seq: commitSeq, totalFees }`; if ANY validation, leg guard, or post-chain guard fails, return `{ ok: false }` with zero live state change.',
    ].join('\n'),
    oracleCode: `function createClearinghouse(minReserveFloor = 0) {
  let commitSeq = 0;
  let feeVault = 0;
  const members = new Map();
  const frozenPairs = new Set();
  const pairId = (a, b) => a + '->' + b;

  return {
    registerMember(id, initialBalance, dailyCap, seedCounterparties = []) {
      if (!id || members.has(id) || initialBalance < minReserveFloor || dailyCap < 0) return false;
      members.set(id, {
        balance: initialBalance,
        dailyOut: 0,
        dailyCap,
        peakBalance: initialBalance,
        counterparties: new Set(seedCounterparties),
        txLog: [],
      });
      return true;
    },
    freezeCorridor(fromId, toId) {
      frozenPairs.add(pairId(fromId, toId));
      return true;
    },
    transferSingle(txId, fromId, toId, amount, feeBps = 100) {
      if (!txId || !fromId || !toId || fromId === toId || amount <= 0) return false;
      if (frozenPairs.has(pairId(fromId, toId)) || !members.has(fromId)) return false;
      const src = members.get(fromId);
      const fee = Math.ceil((amount * feeBps) / 10000);
      const debit = amount + fee;
      if (src.balance - debit < minReserveFloor || src.dailyOut + amount > src.dailyCap) return false;
      if (!members.has(toId)) {
        members.set(toId, { balance: 0, dailyOut: 0, dailyCap: 500, peakBalance: 0, counterparties: new Set(), txLog: [] });
      }
      const dst = members.get(toId);
      src.balance -= debit;
      src.dailyOut += amount;
      src.counterparties.add(toId);
      src.txLog.push(txId);
      dst.balance += amount;
      dst.peakBalance = Math.max(dst.peakBalance, dst.balance);
      dst.counterparties.add(fromId);
      dst.txLog.push(txId);
      feeVault += fee;
      commitSeq += 1;
      return true;
    },
    settleAtomicChain(batchId, legs) {
      if (typeof batchId !== 'string' || !batchId || !Array.isArray(legs) || legs.length === 0) return { ok: false };
      const shadow = new Map();
      const getShadow = (id, allowCreate) => {
        if (shadow.has(id)) return shadow.get(id);
        if (members.has(id)) {
          const m = members.get(id);
          const cl = {
            balance: m.balance,
            dailyOut: m.dailyOut,
            dailyCap: m.dailyCap,
            peakBalance: m.peakBalance,
            counterparties: new Set(m.counterparties),
            txLog: [...m.txLog],
          };
          shadow.set(id, cl);
          return cl;
        }
        if (!allowCreate) return null;
        const fresh = { balance: 0, dailyOut: 0, dailyCap: 500, peakBalance: 0, counterparties: new Set(), txLog: [] };
        shadow.set(id, fresh);
        return fresh;
      };

      let totalFees = 0;
      const touched = new Set();
      for (const leg of legs) {
        if (!leg || !leg.fromId || !leg.toId || leg.fromId === leg.toId) return { ok: false };
        const amount = leg.amount;
        const feeBps = leg.feeBps === undefined ? 100 : leg.feeBps;
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(feeBps) || feeBps < 0) return { ok: false };
        if (frozenPairs.has(pairId(leg.fromId, leg.toId))) return { ok: false };
        const src = getShadow(leg.fromId, false);
        if (!src) return { ok: false };
        const fee = Math.ceil((amount * feeBps) / 10000);
        const debit = amount + fee;
        if (src.balance - debit < minReserveFloor || src.dailyOut + amount > src.dailyCap) return { ok: false };
        const dst = getShadow(leg.toId, true);
        if (dst.balance + amount < minReserveFloor) return { ok: false };
        src.balance -= debit;
        src.dailyOut += amount;
        src.counterparties.add(leg.toId);
        dst.balance += amount;
        dst.peakBalance = Math.max(dst.peakBalance, dst.balance);
        dst.counterparties.add(leg.fromId);
        totalFees += fee;
        touched.add(leg.fromId);
        touched.add(leg.toId);
      }

      if (totalFees > 250) return { ok: false };
      for (const id of touched) {
        const m = shadow.get(id);
        if (m.balance < minReserveFloor) return { ok: false };
        m.txLog.push(batchId);
      }

      for (const [id, sm] of shadow.entries()) {
        members.set(id, sm);
      }
      feeVault += totalFees;
      commitSeq += 1;
      return { ok: true, seq: commitSeq, totalFees };
    },
    snapshot() {
      const mOut = {};
      for (const [k, m] of [...members.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        mOut[k] = {
          balance: m.balance,
          dailyOut: m.dailyOut,
          peakBalance: m.peakBalance,
          counterparties: [...m.counterparties].sort(),
          txLog: [...m.txLog],
        };
      }
      return { commitSeq, feeVault, memberKeys: [...members.keys()].sort(), members: mOut };
    },
  };
}`,
    testDriver(fn) {
      const sys = fn(20);
      const out = [];
      sys.registerMember('A', 300, 250, ['B']); // B already in A.counterparties!
      sys.registerMember('B', 50, 300, ['A']);
      sys.freezeCorridor('C', 'D');

      // 1. Fail at leg 3 (frozen C->D) after leg 1 (A->B, bumping B.peakBalance 50->170 and re-adding 'B' to A.counterparties) and leg 2 (B->C, auto-vivifying C!):
      out.push(sys.settleAtomicChain('B-fail-freeze', [
        { fromId: 'A', toId: 'B', amount: 120, feeBps: 100 },
        { fromId: 'B', toId: 'C', amount: 90, feeBps: 100 },
        { fromId: 'C', toId: 'D', amount: 40, feeBps: 100 },
      ]));
      out.push(structuredClone(sys.snapshot()));

      // 2. Fail at leg 3 due to cumulative dailyCap on A (120 + 140 = 260 > 250):
      out.push(sys.settleAtomicChain('B-fail-cap', [
        { fromId: 'A', toId: 'B', amount: 120, feeBps: 100 },
        { fromId: 'B', toId: 'E', amount: 80, feeBps: 100 },
        { fromId: 'A', toId: 'E', amount: 140, feeBps: 100 },
      ]));
      out.push(structuredClone(sys.snapshot()));

      // 3. Fail post-chain totalFees > 250 guard:
      out.push(sys.settleAtomicChain('B-fail-fees', [
        { fromId: 'A', toId: 'B', amount: 200, feeBps: 13000 }, // fee=260 > 250
      ]));
      out.push(structuredClone(sys.snapshot()));

      // 4. Succeed chained settlement A->B (150) -> E (120, auto-vivified, ends at 120 >= 20!):
      out.push(sys.settleAtomicChain('B-ok-1', [
        { fromId: 'A', toId: 'B', amount: 150, feeBps: 100 },
        { fromId: 'B', toId: 'E', amount: 120, feeBps: 100 },
        { fromId: 'E', toId: 'A', amount: 30, feeBps: 200 },
      ]));
      out.push(structuredClone(sys.snapshot()));
      return out;
    },
  },

  {
    id: 'dag-workflow-batch',
    fnName: 'createWorkflowDag',
    starterCode: `function createWorkflowDag(maxCriticalPathCost = 100) {
  let commitSeq = 0;
  const nodes = new Map();      // id -> { cost, criticalCost, tags: Set }
  const adj = new Map();        // u -> Set<v>
  const ownerNodes = new Map(); // owner -> Set<id>

  function recomputeCriticalCosts() {
    const indeg = new Map();
    for (const id of nodes.keys()) indeg.set(id, 0);
    for (const [u, outs] of adj.entries()) {
      for (const v of outs) indeg.set(v, (indeg.get(v) ?? 0) + 1);
    }
    const q = [];
    const dp = new Map();
    for (const [id, d] of indeg.entries()) {
      dp.set(id, nodes.get(id).cost);
      if (d === 0) q.push(id);
    }
    let visited = 0;
    while (q.length > 0) {
      const u = q.shift();
      visited += 1;
      const base = dp.get(u);
      for (const v of adj.get(u) ?? []) {
        const cand = base + nodes.get(v).cost;
        if (cand > dp.get(v)) dp.set(v, cand);
        indeg.set(v, indeg.get(v) - 1);
        if (indeg.get(v) === 0) q.push(v);
      }
    }
    if (visited !== nodes.size) return { acyclic: false };
    let peak = 0;
    for (const [id, val] of dp.entries()) {
      if (val > peak) peak = val;
      nodes.get(id).criticalCost = Math.max(nodes.get(id).criticalCost, val);
    }
    return { acyclic: true, peak, dp };
  }

  return {
    addSingleNode(id, owner, cost, tags = []) {
      if (!id || !owner || nodes.has(id) || cost <= 0 || cost > maxCriticalPathCost) return false;
      nodes.set(id, { owner, cost, criticalCost: cost, tags: new Set(tags) });
      adj.set(id, new Set());
      if (!ownerNodes.has(owner)) ownerNodes.set(owner, new Set());
      ownerNodes.get(owner).add(id);
      commitSeq += 1;
      return true;
    },
    commitTaskSubgraph(batchId, nodeSpecs, edgeSpecs) {
      // TODO: implement atomic subgraph upsert + edge batch
    },
    snapshot() {
      const nOut = {};
      for (const [id, n] of [...nodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        nOut[id] = {
          owner: n.owner,
          cost: n.cost,
          criticalCost: n.criticalCost,
          tags: [...n.tags].sort(),
          edges: [...(adj.get(id) ?? [])].sort(),
        };
      }
      const oOut = {};
      for (const [o, set] of [...ownerNodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        oOut[o] = [...set].sort();
      }
      return { commitSeq, nodeCount: nodes.size, owners: oOut, nodes: nOut };
    },
  };
}`,
    spec: [
      'Complete `commitTaskSubgraph(batchId, nodeSpecs, edgeSpecs)` in `createWorkflowDag`:',
      '- `batchId` must be a non-empty string; `nodeSpecs` is an array (possibly empty) of `{ id, owner, cost, tags = [] }`; `edgeSpecs` is an array (possibly empty) of `[fromId, toId]`; at least one of `nodeSpecs` or `edgeSpecs` must be non-empty.',
      '- For each item in `nodeSpecs`: `id` and `owner` must be non-empty strings and `cost > 0`. If `id` does not yet exist, it creates a new node (`criticalCost: cost`); if `id` ALREADY exists (or appeared earlier in `nodeSpecs`), its `owner` must match the existing `owner` (otherwise fail!), its `cost` is updated to `cost`, and `tags` are unioned into its existing `tags` Set.',
      '- For each `[u, v]` in `edgeSpecs`: both `u` and `v` must exist (either pre-existing or created in `nodeSpecs`), `u !== v`, adding directed edge `u -> v` into `adj`.',
      '- After applying all `nodeSpecs` and `edgeSpecs`, the resulting graph MUST be acyclic (topological check) AND every node\'s current longest-path cost (`dp[id]`) must be `<= maxCriticalPathCost`.',
      '- On success: update `nodes`, `adj`, `ownerNodes`, update each node\'s `criticalCost = Math.max(prevCriticalCost, dp[id])`, increment `commitSeq` by `1`, and return `{ ok: true, seq: commitSeq, maxPath: peak }`. On ANY failure (including cycle or `peak > maxCriticalPathCost`), return `{ ok: false }` with zero live state change (no bumped `criticalCost`, no leaked tags, no ghost `ownerNodes` keys!).',
    ].join('\n'),
    oracleCode: `function createWorkflowDag(maxCriticalPathCost = 100) {
  let commitSeq = 0;
  const nodes = new Map();
  const adj = new Map();
  const ownerNodes = new Map();

  return {
    addSingleNode(id, owner, cost, tags = []) {
      if (!id || !owner || nodes.has(id) || cost <= 0 || cost > maxCriticalPathCost) return false;
      nodes.set(id, { owner, cost, criticalCost: cost, tags: new Set(tags) });
      adj.set(id, new Set());
      if (!ownerNodes.has(owner)) ownerNodes.set(owner, new Set());
      ownerNodes.get(owner).add(id);
      commitSeq += 1;
      return true;
    },
    commitTaskSubgraph(batchId, nodeSpecs, edgeSpecs) {
      if (typeof batchId !== 'string' || !batchId || !Array.isArray(nodeSpecs) || !Array.isArray(edgeSpecs)) return { ok: false };
      if (nodeSpecs.length === 0 && edgeSpecs.length === 0) return { ok: false };

      const sNodes = new Map();
      const sAdj = new Map();
      for (const [id, n] of nodes.entries()) {
        sNodes.set(id, { owner: n.owner, cost: n.cost, criticalCost: n.criticalCost, tags: new Set(n.tags) });
        sAdj.set(id, new Set(adj.get(id) ?? []));
      }

      for (const ns of nodeSpecs) {
        if (!ns || typeof ns.id !== 'string' || !ns.id || typeof ns.owner !== 'string' || !ns.owner) return { ok: false };
        if (!Number.isFinite(ns.cost) || ns.cost <= 0 || !Array.isArray(ns.tags ?? [])) return { ok: false };
        if (sNodes.has(ns.id)) {
          const cur = sNodes.get(ns.id);
          if (cur.owner !== ns.owner) return { ok: false };
          cur.cost = ns.cost;
          for (const t of ns.tags ?? []) cur.tags.add(t);
        } else {
          sNodes.set(ns.id, { owner: ns.owner, cost: ns.cost, criticalCost: ns.cost, tags: new Set(ns.tags ?? []) });
          sAdj.set(ns.id, new Set());
        }
      }

      for (const pair of edgeSpecs) {
        if (!Array.isArray(pair) || pair.length !== 2) return { ok: false };
        const [u, v] = pair;
        if (!sNodes.has(u) || !sNodes.has(v) || u === v) return { ok: false };
        sAdj.get(u).add(v);
      }

      const indeg = new Map();
      for (const id of sNodes.keys()) indeg.set(id, 0);
      for (const [, outs] of sAdj.entries()) {
        for (const v of outs) indeg.set(v, indeg.get(v) + 1);
      }
      const q = [];
      const dp = new Map();
      for (const [id, d] of indeg.entries()) {
        dp.set(id, sNodes.get(id).cost);
        if (d === 0) q.push(id);
      }
      let visited = 0;
      while (q.length > 0) {
        const u = q.shift();
        visited += 1;
        const base = dp.get(u);
        for (const v of sAdj.get(u)) {
          const cand = base + sNodes.get(v).cost;
          if (cand > dp.get(v)) dp.set(v, cand);
          indeg.set(v, indeg.get(v) - 1);
          if (indeg.get(v) === 0) q.push(v);
        }
      }
      if (visited !== sNodes.size) return { ok: false };
      let peak = 0;
      for (const [id, val] of dp.entries()) {
        if (val > peak) peak = val;
        if (val > maxCriticalPathCost) return { ok: false };
        sNodes.get(id).criticalCost = Math.max(sNodes.get(id).criticalCost, val);
      }

      nodes.clear();
      adj.clear();
      ownerNodes.clear();
      for (const [id, n] of sNodes.entries()) {
        nodes.set(id, n);
        adj.set(id, sAdj.get(id));
        if (!ownerNodes.has(n.owner)) ownerNodes.set(n.owner, new Set());
        ownerNodes.get(n.owner).add(id);
      }
      commitSeq += 1;
      return { ok: true, seq: commitSeq, maxPath: peak };
    },
    snapshot() {
      const nOut = {};
      for (const [id, n] of [...nodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        nOut[id] = {
          owner: n.owner,
          cost: n.cost,
          criticalCost: n.criticalCost,
          tags: [...n.tags].sort(),
          edges: [...(adj.get(id) ?? [])].sort(),
        };
      }
      const oOut = {};
      for (const [o, set] of [...ownerNodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        oOut[o] = [...set].sort();
      }
      return { commitSeq, nodeCount: nodes.size, owners: oOut, nodes: nOut };
    },
  };
}`,
    testDriver(fn) {
      const g = fn(100);
      const out = [];
      g.addSingleNode('n1', 'eng', 30, ['core']);
      g.addSingleNode('n2', 'eng', 40, ['io']);

      // 1. Fail due to 3-hop cycle (n1 -> n2 -> n3 -> n1) after updating n1 tags/cost and adding new owner 'ml':
      out.push(g.commitTaskSubgraph('B-cycle', [
        { id: 'n1', owner: 'eng', cost: 35, tags: ['core', 'fast'] },
        { id: 'n3', owner: 'ml', cost: 20, tags: ['gpu'] },
      ], [['n1', 'n2'], ['n2', 'n3'], ['n3', 'n1']]));
      out.push(structuredClone(g.snapshot()));

      // 2. Fail due to maxCriticalPathCost (30 + 40 + 35 = 105 > 100):
      out.push(g.commitTaskSubgraph('B-sla', [
        { id: 'n3', owner: 'ml', cost: 35, tags: ['gpu'] },
      ], [['n1', 'n2'], ['n2', 'n3']]));
      out.push(structuredClone(g.snapshot()));

      // 3. Succeed valid subgraph (30 + 40 + 25 = 95 <= 100):
      out.push(g.commitTaskSubgraph('B-ok', [
        { id: 'n1', owner: 'eng', cost: 30, tags: ['v2'] },
        { id: 'n3', owner: 'ml', cost: 25, tags: ['gpu'] },
      ], [['n1', 'n2'], ['n2', 'n3']]));
      out.push(structuredClone(g.snapshot()));

      // 4. Fail owner mismatch on n2 after valid n4 insertion:
      out.push(g.commitTaskSubgraph('B-owner', [
        { id: 'n4', owner: 'ops', cost: 10, tags: [] },
        { id: 'n2', owner: 'ops', cost: 20, tags: ['hijack'] },
      ], [['n3', 'n4']]));
      out.push(structuredClone(g.snapshot()));
      return out;
    },
  },

  {
    id: 'gang-lease-swap',
    fnName: 'createClusterScheduler',
    starterCode: `function createClusterScheduler() {
  let commitSeq = 0;
  const hosts = new Map();       // hostId -> { freeCores, peakUsedCores, capCores, jobs: Set, features: Set }
  const jobs = new Map();        // jobId -> { tenantId, hostId, cores, spot: boolean }
  const spotFifo = [];           // jobIds of active spot jobs in launch order (oldest first)
  const tenants = new Map();     // tenantId -> { usedCores, quotaCores, evictedSpotIds: Set }

  return {
    addHost(hostId, capCores, features = []) {
      if (!hostId || hosts.has(hostId) || capCores <= 0) return false;
      hosts.set(hostId, { freeCores: capCores, peakUsedCores: 0, capCores, jobs: new Set(), features: new Set(features) });
      return true;
    },
    setTenantQuota(tenantId, quotaCores) {
      const cur = tenants.get(tenantId) ?? { usedCores: 0, quotaCores, evictedSpotIds: new Set() };
      cur.quotaCores = quotaCores;
      tenants.set(tenantId, cur);
      return true;
    },
    launchSpotJob(jobId, tenantId, hostId, cores) {
      const h = hosts.get(hostId);
      const t = tenants.get(tenantId);
      if (!h || !t || jobs.has(jobId) || cores <= 0 || h.freeCores < cores || t.usedCores + cores > t.quotaCores) return false;
      h.freeCores -= cores;
      h.peakUsedCores = Math.max(h.peakUsedCores, h.capCores - h.freeCores);
      h.jobs.add(jobId);
      t.usedCores += cores;
      jobs.set(jobId, { tenantId, hostId, cores, spot: true });
      spotFifo.push(jobId);
      commitSeq += 1;
      return true;
    },
    acquireGangWithPreemption(gangId, tenantId, memberSpecs, maxPreemptions) {
      // TODO: implement atomic gang scheduling with FIFO spot preemption
    },
    snapshot() {
      const hOut = {};
      for (const [id, h] of [...hosts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        hOut[id] = { freeCores: h.freeCores, peakUsedCores: h.peakUsedCores, jobs: [...h.jobs].sort() };
      }
      const tOut = {};
      for (const [id, t] of [...tenants.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        tOut[id] = { usedCores: t.usedCores, evictedSpotIds: [...t.evictedSpotIds].sort() };
      }
      return { commitSeq, spotFifo: [...spotFifo], jobCount: jobs.size, hosts: hOut, tenants: tOut };
    },
  };
}`,
    spec: [
      'Complete `acquireGangWithPreemption(gangId, tenantId, memberSpecs, maxPreemptions)` in `createClusterScheduler`:',
      '- `gangId` must be a non-empty string; `tenantId` must exist in `tenants`; `maxPreemptions >= 0` integer; `memberSpecs` is a non-empty array of `{ subId, hostId, cores, requiredFeature?: string }` where each member task ID is `gangId + ":" + subId` (all `subId` unique and non-empty, none already in `jobs`, `cores > 0`). Multiple members MAY target the same `hostId`.',
      '- Process members sequentially (`1..memberSpecs.length`): target `hostId` must exist and contain `requiredFeature` (if truthy). If `host.freeCores < cores`, evict active spot jobs currently on `hostId` in strict `spotFifo` order (oldest first) one by one until `host.freeCores >= cores` (or no more spot jobs exist on `hostId`, in which case fail!).',
      '- Evicting a spot job removes it from `jobs`, `spotFifo`, and `host.jobs`, restores its cores to `host.freeCores`, deducts its cores from its owner tenant\'s `usedCores` (note: a spot job MAY belong to `tenantId` itself, freeing `tenantId` quota for the gang!), and adds the evicted spot `jobId` to its owner tenant\'s `evictedSpotIds` Set.',
      '- Guards: total evicted spot jobs across the whole call must be `<= maxPreemptions`, AND after processing all members (accounting for any self-spot evictions), `tenant.usedCores <= tenant.quotaCores`. Each gang member is recorded in `jobs` with `spot: false`, added to `host.jobs`, and updates `host.peakUsedCores = Math.max(host.peakUsedCores, host.capCores - host.freeCores)`.',
      '- On full success: increment `commitSeq` by `1` and return `{ ok: true, seq: commitSeq, preemptedCount }`. On ANY failure, return `{ ok: false }` with zero live state change (`spotFifo` order, `evictedSpotIds`, `peakUsedCores`, and all jobs intact!).',
    ].join('\n'),
    oracleCode: `function createClusterScheduler() {
  let commitSeq = 0;
  const hosts = new Map();
  const jobs = new Map();
  const spotFifo = [];
  const tenants = new Map();

  return {
    addHost(hostId, capCores, features = []) {
      if (!hostId || hosts.has(hostId) || capCores <= 0) return false;
      hosts.set(hostId, { freeCores: capCores, peakUsedCores: 0, capCores, jobs: new Set(), features: new Set(features) });
      return true;
    },
    setTenantQuota(tenantId, quotaCores) {
      const cur = tenants.get(tenantId) ?? { usedCores: 0, quotaCores, evictedSpotIds: new Set() };
      cur.quotaCores = quotaCores;
      tenants.set(tenantId, cur);
      return true;
    },
    launchSpotJob(jobId, tenantId, hostId, cores) {
      const h = hosts.get(hostId);
      const t = tenants.get(tenantId);
      if (!h || !t || jobs.has(jobId) || cores <= 0 || h.freeCores < cores || t.usedCores + cores > t.quotaCores) return false;
      h.freeCores -= cores;
      h.peakUsedCores = Math.max(h.peakUsedCores, h.capCores - h.freeCores);
      h.jobs.add(jobId);
      t.usedCores += cores;
      jobs.set(jobId, { tenantId, hostId, cores, spot: true });
      spotFifo.push(jobId);
      commitSeq += 1;
      return true;
    },
    acquireGangWithPreemption(gangId, tenantId, memberSpecs, maxPreemptions) {
      if (typeof gangId !== 'string' || !gangId || !tenants.has(tenantId)) return { ok: false };
      if (!Number.isInteger(maxPreemptions) || maxPreemptions < 0) return { ok: false };
      if (!Array.isArray(memberSpecs) || memberSpecs.length === 0) return { ok: false };

      const sHosts = new Map();
      for (const [id, h] of hosts.entries()) {
        sHosts.set(id, { freeCores: h.freeCores, peakUsedCores: h.peakUsedCores, capCores: h.capCores, jobs: new Set(h.jobs), features: h.features });
      }
      const sTenants = new Map();
      for (const [id, t] of tenants.entries()) {
        sTenants.set(id, { usedCores: t.usedCores, quotaCores: t.quotaCores, evictedSpotIds: new Set(t.evictedSpotIds) });
      }
      const sJobs = new Map(jobs);
      const sFifo = [...spotFifo];

      const seenSubs = new Set();
      let preemptedCount = 0;

      for (const m of memberSpecs) {
        if (!m || typeof m.subId !== 'string' || !m.subId || seenSubs.has(m.subId)) return { ok: false };
        seenSubs.add(m.subId);
        const fullJobId = gangId + ':' + m.subId;
        if (sJobs.has(fullJobId) || !Number.isFinite(m.cores) || m.cores <= 0) return { ok: false };
        const h = sHosts.get(m.hostId);
        if (!h || (m.requiredFeature && !h.features.has(m.requiredFeature))) return { ok: false };

        while (h.freeCores < m.cores) {
          const victimIdx = sFifo.findIndex(jid => sJobs.get(jid)?.hostId === m.hostId);
          if (victimIdx === -1) return { ok: false };
          const victimId = sFifo.splice(victimIdx, 1)[0];
          const vJob = sJobs.get(victimId);
          sJobs.delete(victimId);
          h.jobs.delete(victimId);
          h.freeCores += vJob.cores;
          const vt = sTenants.get(vJob.tenantId);
          vt.usedCores -= vJob.cores;
          vt.evictedSpotIds.add(victimId);
          preemptedCount += 1;
          if (preemptedCount > maxPreemptions) return { ok: false };
        }

        h.freeCores -= m.cores;
        h.peakUsedCores = Math.max(h.peakUsedCores, h.capCores - h.freeCores);
        h.jobs.add(fullJobId);
        sTenants.get(tenantId).usedCores += m.cores;
        sJobs.set(fullJobId, { tenantId, hostId: m.hostId, cores: m.cores, spot: false });
      }

      if (sTenants.get(tenantId).usedCores > sTenants.get(tenantId).quotaCores) return { ok: false };

      hosts.clear();
      for (const [id, h] of sHosts.entries()) hosts.set(id, h);
      tenants.clear();
      for (const [id, t] of sTenants.entries()) tenants.set(id, t);
      jobs.clear();
      for (const [id, j] of sJobs.entries()) jobs.set(id, j);
      spotFifo.length = 0;
      spotFifo.push(...sFifo);
      commitSeq += 1;
      return { ok: true, seq: commitSeq, preemptedCount };
    },
    snapshot() {
      const hOut = {};
      for (const [id, h] of [...hosts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        hOut[id] = { freeCores: h.freeCores, peakUsedCores: h.peakUsedCores, jobs: [...h.jobs].sort() };
      }
      const tOut = {};
      for (const [id, t] of [...tenants.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        tOut[id] = { usedCores: t.usedCores, evictedSpotIds: [...t.evictedSpotIds].sort() };
      }
      return { commitSeq, spotFifo: [...spotFifo], jobCount: jobs.size, hosts: hOut, tenants: tOut };
    },
  };
}`,
    testDriver(fn) {
      const c = fn();
      const out = [];
      c.addHost('H1', 16, ['avx', 'nvme']);
      c.addHost('H2', 16, ['avx', 'gpu']);
      c.setTenantQuota('spotT', 32);
      c.setTenantQuota('prodT', 20);
      c.launchSpotJob('S1', 'spotT', 'H1', 6);
      c.launchSpotJob('S2', 'prodT', 'H1', 6); // H1 free=4, peakUsed=12
      c.launchSpotJob('S3', 'spotT', 'H2', 8); // H2 free=8, peakUsed=8

      // 1. Fail at member #2 due to maxPreemptions=1 (member #1 evicts S1 on H1 & bumps H1 peakUsed to 14; member #2 needs 12 on H2 requiring S3 eviction -> 2 > 1!):
      // Must preserve spotFifo=['S1','S2','S3'], H1 peakUsed=12 (NOT 14!), and spotT.evictedSpotIds=[]!
      out.push(c.acquireGangWithPreemption('G-fail-preempt', 'prodT', [
        { subId: 'w1', hostId: 'H1', cores: 8, requiredFeature: 'avx' },
        { subId: 'w2', hostId: 'H2', cores: 12, requiredFeature: 'gpu' },
      ], 1));
      out.push(structuredClone(c.snapshot()));

      // 2. Fail post-gang quota check (prodT has S2=6 + gang(8+8)=22 > 20 when only S1 is evicted!):
      out.push(c.acquireGangWithPreemption('G-fail-quota', 'prodT', [
        { subId: 'w1', hostId: 'H1', cores: 8, requiredFeature: 'avx' },
        { subId: 'w2', hostId: 'H2', cores: 8, requiredFeature: 'gpu' },
      ], 2));
      out.push(structuredClone(c.snapshot()));

      // 3. Succeed when gang needs 14 on H1 (evicts S1 AND prodT's own S2, freeing 6 of prodT's quota so 0 + 14 + 6 = 20 <= 20!!):
      out.push(c.acquireGangWithPreemption('G-ok', 'prodT', [
        { subId: 'w1', hostId: 'H1', cores: 14, requiredFeature: 'nvme' },
        { subId: 'w2', hostId: 'H2', cores: 6, requiredFeature: 'gpu' },
      ], 3));
      out.push(structuredClone(c.snapshot()));
      return out;
    },
  },

  {
    id: 'bom-kit-assembly',
    fnName: 'createKitAssembler',
    starterCode: `function createKitAssembler() {
  let buildSeq = 0;
  const skuLots = new Map(); // sku -> Array<{ lotId, qty, expSec }> sorted by expSec asc
  const bins = new Map();    // binId -> { usedUnits, capUnits, peakUnits, hazards: Set, items: Map<sku, number> }
  const conflictPairs = new Set();

  const hKey = (a, b) => (a <= b ? a + '|' + b : b + '|' + a);

  return {
    registerBin(binId, capUnits, seedHazards = []) {
      if (!binId || bins.has(binId) || capUnits <= 0) return false;
      bins.set(binId, { usedUnits: 0, capUnits, peakUnits: 0, hazards: new Set(seedHazards), items: new Map() });
      return true;
    },
    addHazardConflict(h1, h2) {
      conflictPairs.add(hKey(h1, h2));
      return true;
    },
    receiveSkuLot(sku, lotId, qty, expSec) {
      if (!sku || !lotId || qty <= 0) return false;
      const list = skuLots.get(sku) ?? [];
      list.push({ lotId, qty, expSec });
      list.sort((a, b) => a.expSec - b.expSec || a.lotId.localeCompare(b.lotId));
      skuLots.set(sku, list);
      return true;
    },
    assembleCompositeBatch(buildId, stages, nowSec) {
      // TODO: implement atomic multi-stage FEFO kit assembly into bins
    },
    snapshot() {
      const lOut = {};
      for (const [sku, list] of [...skuLots.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        lOut[sku] = list.map(l => \`\${l.lotId}:\${l.qty}@\${l.expSec}\`);
      }
      const bOut = {};
      for (const [id, b] of [...bins.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        bOut[id] = {
          usedUnits: b.usedUnits,
          peakUnits: b.peakUnits,
          hazards: [...b.hazards].sort(),
          items: Object.fromEntries([...b.items.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
        };
      }
      return { buildSeq, lots: lOut, bins: bOut };
    },
  };
}`,
    spec: [
      'Complete `assembleCompositeBatch(buildId, stages, nowSec)` in `createKitAssembler`:',
      '- `buildId` non-empty string; `nowSec >= 0` finite; `stages` is a non-empty array of `{ outputSku, outputQty, outputExpSec, targetBinId, hazardTag?: string, inputs: Array<{ sku, qty }> }` executed sequentially (`1..stages.length`).',
      '- In each stage (`outputQty > 0`, `outputExpSec > nowSec`, `targetBinId` exists, `inputs` non-empty with `qty > 0`):',
      '  1. Consume each `{ sku, qty }` in `inputs` from `skuLots` in strict FEFO order (`expSec` ascending, tie-break `lotId` ascending), skipping expired lots (`lot.expSec <= nowSec` cannot be used, remain untouched in `skuLots`!). Depleted lots (`lot.qty === 0`) are removed from that SKU\'s lot list. Fail if eligible non-expired stock for `sku` is `< qty`.',
      '  2. Place the produced sub-assembly/kit into BOTH `targetBinId` (`usedUnits += outputQty`, `peakUnits = Math.max(peakUnits, usedUnits)`, `items[outputSku] = (items[outputSku] ?? 0) + outputQty`, add `hazardTag` if non-empty to `bin.hazards`) AND register a new lot `{ lotId: buildId + ":" + stageIndex1Based, qty: outputQty, expSec: outputExpSec, binId: targetBinId }` into `skuLots` for `outputSku` (sorted by `(expSec, lotId)`). Whenever a later stage consumes `take` units from a lot that has a `binId`, also deduct `take` from that `binId`\'s `usedUnits` and `items[sku]` (deleting `items[sku]` if its count reaches `0`).',
      '  3. Guard: `bin.usedUnits <= bin.capUnits`, and NO pair of distinct tags `(hA, hB)` in `bin.hazards` may be in `conflictPairs` (nor self-conflict `(h, h)` if `h|h` was registered when adding a tag).',
      '- On full batch success: increment `buildSeq` by `1` and return `{ ok: true, seq: buildSeq }`; on ANY failure, return `{ ok: false }` with zero live state change.',
    ].join('\n'),
    oracleCode: `function createKitAssembler() {
  let buildSeq = 0;
  const skuLots = new Map();
  const bins = new Map();
  const conflictPairs = new Set();
  const hKey = (a, b) => (a <= b ? a + '|' + b : b + '|' + a);

  return {
    registerBin(binId, capUnits, seedHazards = []) {
      if (!binId || bins.has(binId) || capUnits <= 0) return false;
      bins.set(binId, { usedUnits: 0, capUnits, peakUnits: 0, hazards: new Set(seedHazards), items: new Map() });
      return true;
    },
    addHazardConflict(h1, h2) {
      conflictPairs.add(hKey(h1, h2));
      return true;
    },
    receiveSkuLot(sku, lotId, qty, expSec) {
      if (!sku || !lotId || qty <= 0) return false;
      const list = skuLots.get(sku) ?? [];
      list.push({ lotId, qty, expSec });
      list.sort((a, b) => a.expSec - b.expSec || a.lotId.localeCompare(b.lotId));
      skuLots.set(sku, list);
      return true;
    },
    assembleCompositeBatch(buildId, stages, nowSec) {
      if (typeof buildId !== 'string' || !buildId || !Number.isFinite(nowSec) || nowSec < 0) return { ok: false };
      if (!Array.isArray(stages) || stages.length === 0) return { ok: false };

      const sLots = new Map();
      for (const [sku, list] of skuLots.entries()) {
        sLots.set(sku, list.map(l => ({ lotId: l.lotId, qty: l.qty, expSec: l.expSec, binId: l.binId ?? null })));
      }
      const sBins = new Map();
      for (const [id, b] of bins.entries()) {
        sBins.set(id, {
          usedUnits: b.usedUnits,
          capUnits: b.capUnits,
          peakUnits: b.peakUnits,
          hazards: new Set(b.hazards),
          items: new Map(b.items),
        });
      }

      for (let idx = 0; idx < stages.length; idx++) {
        const st = stages[idx];
        if (!st || !st.outputSku || !Number.isFinite(st.outputQty) || st.outputQty <= 0) return { ok: false };
        if (!Number.isFinite(st.outputExpSec) || st.outputExpSec <= nowSec) return { ok: false };
        const bin = sBins.get(st.targetBinId);
        if (!bin || !Array.isArray(st.inputs) || st.inputs.length === 0) return { ok: false };

        for (const inp of st.inputs) {
          if (!inp || !inp.sku || !Number.isFinite(inp.qty) || inp.qty <= 0) return { ok: false };
          const list = sLots.get(inp.sku) ?? [];
          let rem = inp.qty;
          for (const lot of list) {
            if (rem <= 0) break;
            if (lot.expSec <= nowSec || lot.qty <= 0) continue;
            const take = Math.min(rem, lot.qty);
            lot.qty -= take;
            rem -= take;
            if (lot.binId) {
              const srcBin = sBins.get(lot.binId);
              srcBin.usedUnits -= take;
              const remItem = (srcBin.items.get(inp.sku) ?? 0) - take;
              if (remItem <= 0) srcBin.items.delete(inp.sku);
              else srcBin.items.set(inp.sku, remItem);
            }
          }
          if (rem > 0) return { ok: false };
          sLots.set(inp.sku, list.filter(l => l.qty > 0));
        }

        bin.usedUnits += st.outputQty;
        if (bin.usedUnits > bin.capUnits) return { ok: false };
        bin.peakUnits = Math.max(bin.peakUnits, bin.usedUnits);
        bin.items.set(st.outputSku, (bin.items.get(st.outputSku) ?? 0) + st.outputQty);

        if (typeof st.hazardTag === 'string' && st.hazardTag.length > 0) {
          for (const existing of bin.hazards) {
            if (conflictPairs.has(hKey(existing, st.hazardTag))) return { ok: false };
          }
          if (conflictPairs.has(hKey(st.hazardTag, st.hazardTag))) return { ok: false };
          bin.hazards.add(st.hazardTag);
        }

        const outList = sLots.get(st.outputSku) ?? [];
        outList.push({ lotId: buildId + ':' + (idx + 1), qty: st.outputQty, expSec: st.outputExpSec, binId: st.targetBinId });
        outList.sort((a, b) => a.expSec - b.expSec || a.lotId.localeCompare(b.lotId));
        sLots.set(st.outputSku, outList);
      }

      skuLots.clear();
      for (const [sku, list] of sLots.entries()) {
        skuLots.set(sku, list.map(l => ({ lotId: l.lotId, qty: l.qty, expSec: l.expSec, ...(l.binId ? { binId: l.binId } : {}) })));
      }
      bins.clear();
      for (const [id, b] of sBins.entries()) bins.set(id, b);
      buildSeq += 1;
      return { ok: true, seq: buildSeq };
    },
    snapshot() {
      const lOut = {};
      for (const [sku, list] of [...skuLots.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        lOut[sku] = list.map(l => \`\${l.lotId}:\${l.qty}@\${l.expSec}\`);
      }
      const bOut = {};
      for (const [id, b] of [...bins.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        bOut[id] = {
          usedUnits: b.usedUnits,
          peakUnits: b.peakUnits,
          hazards: [...b.hazards].sort(),
          items: Object.fromEntries([...b.items.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
        };
      }
      return { buildSeq, lots: lOut, bins: bOut };
    },
  };
}`,
    testDriver(fn) {
      const k = fn();
      const out = [];
      k.registerBin('BIN-1', 30, ['flammable']);
      k.registerBin('BIN-2', 30, []);
      k.addHazardConflict('flammable', 'oxidizer');
      k.receiveSkuLot('BOLT', 'L-exp', 10, 100);
      k.receiveSkuLot('BOLT', 'L-soon', 15, 200);
      k.receiveSkuLot('BOLT', 'L-late', 20, 500);
      k.receiveSkuLot('PLATE', 'P-1', 20, 400);

      // 1. Fail at stage 2 due to hazard conflict ('oxidizer' into BIN-1 which already has 'flammable') AFTER stage 1 depleted L-soon:15 + 5 of L-late and bumped BIN-2 peakUnits to 10!
      out.push(k.assembleCompositeBatch('K-fail-haz', [
        { outputSku: 'FRAME', outputQty: 10, outputExpSec: 350, targetBinId: 'BIN-2', hazardTag: 'inert', inputs: [{ sku: 'BOLT', qty: 20 }, { sku: 'PLATE', qty: 10 }] },
        { outputSku: 'KIT', outputQty: 5, outputExpSec: 340, targetBinId: 'BIN-1', hazardTag: 'oxidizer', inputs: [{ sku: 'FRAME', qty: 5 }] },
      ], 120));
      out.push(structuredClone(k.snapshot()));

      // 2. Succeed 2-stage assembly into BIN-2 then BIN-1 (without oxidizer):
      out.push(k.assembleCompositeBatch('K-ok', [
        { outputSku: 'FRAME', outputQty: 10, outputExpSec: 350, targetBinId: 'BIN-2', hazardTag: 'inert', inputs: [{ sku: 'BOLT', qty: 20 }, { sku: 'PLATE', qty: 10 }] },
        { outputSku: 'KIT', outputQty: 6, outputExpSec: 340, targetBinId: 'BIN-1', hazardTag: 'flammable', inputs: [{ sku: 'FRAME', qty: 6 }] },
      ], 120));
      out.push(structuredClone(k.snapshot()));
      return out;
    },
  },
];
