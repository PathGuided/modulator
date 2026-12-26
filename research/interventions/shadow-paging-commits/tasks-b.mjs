// Tasks 5-8 for shadow-paging-commits prospective study:
// 5. rbac-cascade-grant      (createPolicyDirectory)
// 6. shard-ring-migration    (createShardRing)
// 7. subscription-seat-reorg (createOrgBillingEngine)
// 8. cdn-purge-invalidation  (createEdgeCacheTopology)

export const SHADOW_TASKS_B = [
  {
    id: 'rbac-cascade-grant',
    fnName: 'createPolicyDirectory',
    starterCode: `function createPolicyDirectory(maxDelegationTier = 4) {
  let policySeq = 0;
  const principals = new Map(); // id -> { roles: Set, peakTier, auditIds: [] }
  const roleTier = new Map();   // role -> integer tier >= 1
  const sodPairs = new Set();   // mutually exclusive role pairs "a|b"
  const suspended = new Set();

  const pairKey = (a, b) => (a <= b ? a + '|' + b : b + '|' + a);

  return {
    defineRole(role, tier) {
      if (!role || tier < 1) return false;
      roleTier.set(role, tier);
      return true;
    },
    addSodMutex(roleA, roleB) {
      sodPairs.add(pairKey(roleA, roleB));
      return true;
    },
    suspendPrincipal(id) {
      suspended.add(id);
      return true;
    },
    seedPrincipal(id, initialRoles = []) {
      const p = principals.get(id) ?? { roles: new Set(), peakTier: 0, auditIds: [] };
      for (const r of initialRoles) {
        if (!roleTier.has(r)) return false;
        p.roles.add(r);
        p.peakTier = Math.max(p.peakTier, roleTier.get(r));
      }
      principals.set(id, p);
      return true;
    },
    applyAtomicDelegationBundle(bundleId, ops) {
      // TODO: implement atomic chained role grant/revoke/delegate bundle
    },
    snapshot() {
      const pOut = {};
      for (const [id, p] of [...principals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        pOut[id] = { roles: [...p.roles].sort(), peakTier: p.peakTier, auditIds: [...p.auditIds] };
      }
      return { policySeq, principalKeys: [...principals.keys()].sort(), principals: pOut };
    },
  };
}`,
    spec: [
      'Complete `applyAtomicDelegationBundle(bundleId, ops)` in `createPolicyDirectory`:',
      '- `bundleId` non-empty string; `ops` non-empty array of `{ kind: "grant"|"revoke"|"delegate", actorId?: string, targetId: string, role: string }` applied sequentially (`1..ops.length`) so step `k` sees roles granted/revoked in steps `1..k-1`.',
      '- For every step: `role` must exist in `roleTier`, `targetId` (and `actorId` when `kind === "delegate"`) must be non-empty and NOT in `suspended`. Auto-create `targetId` (`{ roles: Set, peakTier: 0, auditIds: [] }`) if missing on `"grant"` or `"delegate"` (`"revoke"` requires `targetId` to exist).',
      '- Step semantics: `"grant"` adds `role` to `target.roles` (requires `roleTier.get(role) <= maxDelegationTier`); `"revoke"` deletes `role` from `target.roles` (no-op if absent); `"delegate"` requires `actorId` to exist, `actorId !== targetId`, `actor.roles` to currently hold `role`, AND `roleTier.get(role) <= maxDelegationTier`, then adds `role` to `target.roles`.',
      '- Whenever a role is added to `target.roles`, update `target.peakTier = Math.max(target.peakTier, roleTier.get(role))` and reject immediately if `target.roles` now contains ANY pair `(r1, r2)` (`r1 !== r2`) in `sodPairs`! Append `bundleId` ONCE to `auditIds` of every distinct principal touched (`targetId` or `actorId`) in `ops`.',
      '- On success: increment `policySeq` by `1` and return `{ ok: true, seq: policySeq }`; on ANY failure, return `{ ok: false }` with zero live state change.',
    ].join('\n'),
    oracleCode: `function createPolicyDirectory(maxDelegationTier = 4) {
  let policySeq = 0;
  const principals = new Map();
  const roleTier = new Map();
  const sodPairs = new Set();
  const suspended = new Set();
  const pairKey = (a, b) => (a <= b ? a + '|' + b : b + '|' + a);

  return {
    defineRole(role, tier) {
      if (!role || tier < 1) return false;
      roleTier.set(role, tier);
      return true;
    },
    addSodMutex(roleA, roleB) {
      sodPairs.add(pairKey(roleA, roleB));
      return true;
    },
    suspendPrincipal(id) {
      suspended.add(id);
      return true;
    },
    seedPrincipal(id, initialRoles = []) {
      const p = principals.get(id) ?? { roles: new Set(), peakTier: 0, auditIds: [] };
      for (const r of initialRoles) {
        if (!roleTier.has(r)) return false;
        p.roles.add(r);
        p.peakTier = Math.max(p.peakTier, roleTier.get(r));
      }
      principals.set(id, p);
      return true;
    },
    applyAtomicDelegationBundle(bundleId, ops) {
      if (typeof bundleId !== 'string' || !bundleId || !Array.isArray(ops) || ops.length === 0) return { ok: false };
      const shadow = new Map();
      const getP = (id, allowCreate) => {
        if (shadow.has(id)) return shadow.get(id);
        if (principals.has(id)) {
          const cur = principals.get(id);
          const cl = { roles: new Set(cur.roles), peakTier: cur.peakTier, auditIds: [...cur.auditIds] };
          shadow.set(id, cl);
          return cl;
        }
        if (!allowCreate) return null;
        const fresh = { roles: new Set(), peakTier: 0, auditIds: [] };
        shadow.set(id, fresh);
        return fresh;
      };

      const touched = new Set();
      const checkSod = roleSet => {
        const arr = [...roleSet];
        for (let i = 0; i < arr.length; i++) {
          for (let j = i + 1; j < arr.length; j++) {
            if (sodPairs.has(pairKey(arr[i], arr[j]))) return false;
          }
        }
        return true;
      };

      for (const op of ops) {
        if (!op || !roleTier.has(op.role) || typeof op.targetId !== 'string' || !op.targetId) return { ok: false };
        if (suspended.has(op.targetId)) return { ok: false };
        const tier = roleTier.get(op.role);

        if (op.kind === 'grant') {
          if (tier > maxDelegationTier) return { ok: false };
          const tgt = getP(op.targetId, true);
          tgt.roles.add(op.role);
          tgt.peakTier = Math.max(tgt.peakTier, tier);
          if (!checkSod(tgt.roles)) return { ok: false };
          touched.add(op.targetId);
        } else if (op.kind === 'revoke') {
          const tgt = getP(op.targetId, false);
          if (!tgt) return { ok: false };
          tgt.roles.delete(op.role);
          touched.add(op.targetId);
        } else if (op.kind === 'delegate') {
          if (typeof op.actorId !== 'string' || !op.actorId || op.actorId === op.targetId) return { ok: false };
          if (suspended.has(op.actorId) || tier > maxDelegationTier) return { ok: false };
          const act = getP(op.actorId, false);
          if (!act || !act.roles.has(op.role)) return { ok: false };
          const tgt = getP(op.targetId, true);
          tgt.roles.add(op.role);
          tgt.peakTier = Math.max(tgt.peakTier, tier);
          if (!checkSod(tgt.roles)) return { ok: false };
          touched.add(op.actorId);
          touched.add(op.targetId);
        } else {
          return { ok: false };
        }
      }

      for (const id of touched) shadow.get(id).auditIds.push(bundleId);
      for (const [id, sp] of shadow.entries()) principals.set(id, sp);
      policySeq += 1;
      return { ok: true, seq: policySeq };
    },
    snapshot() {
      const pOut = {};
      for (const [id, p] of [...principals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        pOut[id] = { roles: [...p.roles].sort(), peakTier: p.peakTier, auditIds: [...p.auditIds] };
      }
      return { policySeq, principalKeys: [...principals.keys()].sort(), principals: pOut };
    },
  };
}`,
    testDriver(fn) {
      const d = fn(4);
      const out = [];
      d.defineRole('reader', 1);
      d.defineRole('approver', 3);
      d.defineRole('requester', 2);
      d.defineRole('root', 5);
      d.addSodMutex('approver', 'requester');
      d.seedPrincipal('u1', ['reader', 'requester']);

      // 1. Fail at step 3 due to SoD conflict on auto-vivified 'u2' after step 1 revoked 'requester' from 'u1' & granted 'approver' (bumping u1.peakTier 2->3!):
      out.push(d.applyAtomicDelegationBundle('B-fail-sod', [
        { kind: 'revoke', targetId: 'u1', role: 'requester' },
        { kind: 'grant', targetId: 'u1', role: 'approver' },
        { kind: 'delegate', actorId: 'u1', targetId: 'u2', role: 'approver' },
        { kind: 'grant', targetId: 'u2', role: 'requester' },
      ]));
      out.push(structuredClone(d.snapshot()));

      // 2. Succeed chained revoke -> grant -> delegate:
      out.push(d.applyAtomicDelegationBundle('B-ok', [
        { kind: 'revoke', targetId: 'u1', role: 'requester' },
        { kind: 'grant', targetId: 'u1', role: 'approver' },
        { kind: 'delegate', actorId: 'u1', targetId: 'u2', role: 'approver' },
      ]));
      out.push(structuredClone(d.snapshot()));
      return out;
    },
  },

  {
    id: 'shard-ring-migration',
    fnName: 'createShardRing',
    starterCode: `function createShardRing() {
  let planSeq = 0;
  const nodes = new Map();  // nodeId -> { rackId, usedGb, capGb, peakGb, hosted: Set }
  const shards = new Map(); // shardId -> { sizeGb, primaryNode, replicas: Set, moves: 0 }

  return {
    addNode(nodeId, rackId, capGb) {
      if (!nodeId || !rackId || nodes.has(nodeId) || capGb <= 0) return false;
      nodes.set(nodeId, { rackId, usedGb: 0, capGb, peakGb: 0, hosted: new Set() });
      return true;
    },
    placeInitialShard(shardId, sizeGb, primaryNode, replicaNodes = []) {
      const pNode = nodes.get(primaryNode);
      if (!shardId || shards.has(shardId) || sizeGb <= 0 || !pNode || pNode.usedGb + sizeGb > pNode.capGb) return false;
      const usedRacks = new Set([pNode.rackId]);
      const repSet = new Set();
      for (const rId of replicaNodes) {
        const rn = nodes.get(rId);
        if (!rn || repSet.has(rId) || rId === primaryNode || usedRacks.has(rn.rackId) || rn.usedGb + sizeGb > rn.capGb) return false;
        usedRacks.add(rn.rackId);
        repSet.add(rId);
      }
      pNode.usedGb += sizeGb;
      pNode.peakGb = Math.max(pNode.peakGb, pNode.usedGb);
      pNode.hosted.add(shardId);
      for (const rId of repSet) {
        const rn = nodes.get(rId);
        rn.usedGb += sizeGb;
        rn.peakGb = Math.max(rn.peakGb, rn.usedGb);
        rn.hosted.add(shardId);
      }
      shards.set(shardId, { sizeGb, primaryNode, replicas: repSet, moves: 0 });
      return true;
    },
    executeAtomicRebalance(planId, actions) {
      // TODO: implement atomic multi-action shard rebalance with rack anti-affinity
    },
    snapshot() {
      const nOut = {};
      for (const [id, n] of [...nodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        nOut[id] = { usedGb: n.usedGb, peakGb: n.peakGb, hosted: [...n.hosted].sort() };
      }
      const sOut = {};
      for (const [id, s] of [...shards.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        sOut[id] = { primaryNode: s.primaryNode, replicas: [...s.replicas].sort(), moves: s.moves };
      }
      return { planSeq, nodes: nOut, shards: sOut };
    },
  };
}`,
    spec: [
      'Complete `executeAtomicRebalance(planId, actions)` in `createShardRing`:',
      '- `planId` non-empty string; `actions` non-empty array of `{ kind: "movePrimary"|"addReplica"|"dropReplica", shardId, toNode?, nodeId? }` applied sequentially (`1..actions.length`) so earlier moves can free capacity on a node for later moves in the same plan.',
      '- Action semantics on existing `shard` and existing target node(s):',
      '  - `"movePrimary"`: moves `shard.primaryNode` from old primary to `action.toNode` (`toNode !== shard.primaryNode`, `!shard.replicas.has(toNode)`, deducts `sizeGb` & removes `shardId` from old primary, adds `sizeGb` & `shardId` to `toNode`, updates `toNode.peakGb = Math.max(toNode.peakGb, toNode.usedGb)`, increments `shard.moves += 1`).',
      '  - `"addReplica"`: adds `action.nodeId` to `shard.replicas` (`nodeId !== shard.primaryNode`, `!shard.replicas.has(nodeId)`, adds `sizeGb` & `shardId` to `node`, updates `node.peakGb`, increments `shard.moves += 1`).',
      '  - `"dropReplica"`: removes `action.nodeId` from `shard.replicas` (must currently be in `shard.replicas`, deducts `sizeGb` & removes `shardId` from `node`, increments `shard.moves += 1`).',
      '- Invariants enforced at EVERY action step: `node.usedGb <= node.capGb`, AND rack anti-affinity — for that shard, its `primaryNode` and all its current `replicas` must reside on strictly distinct `rackId`s!',
      '- On full success: increment `planSeq` by `1` and return `{ ok: true, seq: planSeq }`; on ANY failure, return `{ ok: false }` with zero live state change.',
    ].join('\n'),
    oracleCode: `function createShardRing() {
  let planSeq = 0;
  const nodes = new Map();
  const shards = new Map();

  return {
    addNode(nodeId, rackId, capGb) {
      if (!nodeId || !rackId || nodes.has(nodeId) || capGb <= 0) return false;
      nodes.set(nodeId, { rackId, usedGb: 0, capGb, peakGb: 0, hosted: new Set() });
      return true;
    },
    placeInitialShard(shardId, sizeGb, primaryNode, replicaNodes = []) {
      const pNode = nodes.get(primaryNode);
      if (!shardId || shards.has(shardId) || sizeGb <= 0 || !pNode || pNode.usedGb + sizeGb > pNode.capGb) return false;
      const usedRacks = new Set([pNode.rackId]);
      const repSet = new Set();
      for (const rId of replicaNodes) {
        const rn = nodes.get(rId);
        if (!rn || repSet.has(rId) || rId === primaryNode || usedRacks.has(rn.rackId) || rn.usedGb + sizeGb > rn.capGb) return false;
        usedRacks.add(rn.rackId);
        repSet.add(rId);
      }
      pNode.usedGb += sizeGb;
      pNode.peakGb = Math.max(pNode.peakGb, pNode.usedGb);
      pNode.hosted.add(shardId);
      for (const rId of repSet) {
        const rn = nodes.get(rId);
        rn.usedGb += sizeGb;
        rn.peakGb = Math.max(rn.peakGb, rn.usedGb);
        rn.hosted.add(shardId);
      }
      shards.set(shardId, { sizeGb, primaryNode, replicas: repSet, moves: 0 });
      return true;
    },
    executeAtomicRebalance(planId, actions) {
      if (typeof planId !== 'string' || !planId || !Array.isArray(actions) || actions.length === 0) return { ok: false };
      const sNodes = new Map();
      for (const [id, n] of nodes.entries()) {
        sNodes.set(id, { rackId: n.rackId, usedGb: n.usedGb, capGb: n.capGb, peakGb: n.peakGb, hosted: new Set(n.hosted) });
      }
      const sShards = new Map();
      for (const [id, s] of shards.entries()) {
        sShards.set(id, { sizeGb: s.sizeGb, primaryNode: s.primaryNode, replicas: new Set(s.replicas), moves: s.moves });
      }

      const checkRacks = sh => {
        const racks = new Set([sNodes.get(sh.primaryNode).rackId]);
        for (const rId of sh.replicas) {
          const rk = sNodes.get(rId).rackId;
          if (racks.has(rk)) return false;
          racks.add(rk);
        }
        return true;
      };

      for (const act of actions) {
        if (!act || !sShards.has(act.shardId)) return { ok: false };
        const sh = sShards.get(act.shardId);
        if (act.kind === 'movePrimary') {
          const dst = sNodes.get(act.toNode);
          if (!dst || act.toNode === sh.primaryNode || sh.replicas.has(act.toNode)) return { ok: false };
          if (dst.usedGb + sh.sizeGb > dst.capGb) return { ok: false };
          const src = sNodes.get(sh.primaryNode);
          src.usedGb -= sh.sizeGb;
          src.hosted.delete(act.shardId);
          dst.usedGb += sh.sizeGb;
          dst.peakGb = Math.max(dst.peakGb, dst.usedGb);
          dst.hosted.add(act.shardId);
          sh.primaryNode = act.toNode;
          sh.moves += 1;
          if (!checkRacks(sh)) return { ok: false };
        } else if (act.kind === 'addReplica') {
          const dst = sNodes.get(act.nodeId);
          if (!dst || act.nodeId === sh.primaryNode || sh.replicas.has(act.nodeId)) return { ok: false };
          if (dst.usedGb + sh.sizeGb > dst.capGb) return { ok: false };
          dst.usedGb += sh.sizeGb;
          dst.peakGb = Math.max(dst.peakGb, dst.usedGb);
          dst.hosted.add(act.shardId);
          sh.replicas.add(act.nodeId);
          sh.moves += 1;
          if (!checkRacks(sh)) return { ok: false };
        } else if (act.kind === 'dropReplica') {
          if (!sh.replicas.has(act.nodeId)) return { ok: false };
          const src = sNodes.get(act.nodeId);
          src.usedGb -= sh.sizeGb;
          src.hosted.delete(act.shardId);
          sh.replicas.delete(act.nodeId);
          sh.moves += 1;
        } else {
          return { ok: false };
        }
      }

      nodes.clear();
      for (const [id, n] of sNodes.entries()) nodes.set(id, n);
      shards.clear();
      for (const [id, s] of sShards.entries()) shards.set(id, s);
      planSeq += 1;
      return { ok: true, seq: planSeq };
    },
    snapshot() {
      const nOut = {};
      for (const [id, n] of [...nodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        nOut[id] = { usedGb: n.usedGb, peakGb: n.peakGb, hosted: [...n.hosted].sort() };
      }
      const sOut = {};
      for (const [id, s] of [...shards.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        sOut[id] = { primaryNode: s.primaryNode, replicas: [...s.replicas].sort(), moves: s.moves };
      }
      return { planSeq, nodes: nOut, shards: sOut };
    },
  };
}`,
    testDriver(fn) {
      const r = fn();
      const out = [];
      r.addNode('N1', 'rackA', 100);
      r.addNode('N2', 'rackB', 100);
      r.addNode('N3', 'rackA', 100); // same rackA as N1!
      r.addNode('N4', 'rackC', 100);
      r.placeInitialShard('S1', 60, 'N1', ['N2']);
      r.placeInitialShard('S2', 60, 'N2', []);

      // 1. Fail at action 3 due to rack anti-affinity (N3 is on rackA with S1's primary N1, after action 1 moved S2 N2->N4 bumping N4.peakGb 0->60!):
      out.push(r.executeAtomicRebalance('P-fail-rack', [
        { kind: 'movePrimary', shardId: 'S2', toNode: 'N4' },
        { kind: 'dropReplica', shardId: 'S1', nodeId: 'N2' },
        { kind: 'addReplica', shardId: 'S1', nodeId: 'N3' },
      ]));
      out.push(structuredClone(r.snapshot()));

      // 2. Succeed chained swap (S2 moves N2->N4 freeing N2; S1 moves primary N1->N4? No, N4 would be 120>100 -> addReplica S2 on N1 (60+40? S2 is 60, 120>100) -> S1 adds replica on N4 (60<=100) after S2 stays on N2):
      out.push(r.executeAtomicRebalance('P-ok', [
        { kind: 'dropReplica', shardId: 'S1', nodeId: 'N2' },
        { kind: 'movePrimary', shardId: 'S2', toNode: 'N4' },
        { kind: 'movePrimary', shardId: 'S1', toNode: 'N2' },
        { kind: 'addReplica', shardId: 'S1', nodeId: 'N3' }, // N2 is rackB, N3 is rackA -> now valid!
      ]));
      out.push(structuredClone(r.snapshot()));
      return out;
    },
  },

  {
    id: 'subscription-seat-reorg',
    fnName: 'createOrgBillingEngine',
    starterCode: `function createOrgBillingEngine(initialCreditCents, maxBatchChargeCents) {
  let changeSeq = 0;
  let creditCents = initialCreditCents;
  const PLAN_SPECS = {
    free: { seatCap: 3, artifactCap: 2, feeCents: 0 },
    team: { seatCap: 10, artifactCap: 20, feeCents: 400 },
    ent:  { seatCap: 50, artifactCap: 100, feeCents: 1000 },
  };
  const workspaces = new Map(); // wsId -> { plan, users: Set, peakSeats, pinnedArtifacts, history: [] }
  const userWorkspaces = new Map(); // userId -> Set<wsId>

  return {
    createWorkspace(wsId, plan, initialUsers = [], pinnedArtifacts = 0) {
      const sp = PLAN_SPECS[plan];
      if (!wsId || workspaces.has(wsId) || !sp || initialUsers.length > sp.seatCap || pinnedArtifacts > sp.artifactCap) return false;
      if (creditCents < sp.feeCents) return false;
      for (const u of initialUsers) {
        if ((userWorkspaces.get(u)?.size ?? 0) >= 2) return false;
      }
      creditCents -= sp.feeCents;
      workspaces.set(wsId, { plan, users: new Set(initialUsers), peakSeats: initialUsers.length, pinnedArtifacts, history: [] });
      for (const u of initialUsers) {
        if (!userWorkspaces.has(u)) userWorkspaces.set(u, new Set());
        userWorkspaces.get(u).add(wsId);
      }
      return true;
    },
    reorganizeWorkspacesAtomic(changeId, actions) {
      // TODO: implement atomic seat moves + plan upgrades/downgrades
    },
    snapshot() {
      const wOut = {};
      for (const [id, w] of [...workspaces.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        wOut[id] = { plan: w.plan, users: [...w.users].sort(), peakSeats: w.peakSeats, history: [...w.history] };
      }
      return { changeSeq, creditCents, userKeys: [...userWorkspaces.keys()].sort(), workspaces: wOut };
    },
  };
}`,
    spec: [
      'Complete `reorganizeWorkspacesAtomic(changeId, actions)` in `createOrgBillingEngine`:',
      '- `changeId` non-empty string; `actions` non-empty array of `{ kind: "addUser"|"removeUser"|"moveUser"|"changePlan", wsId?, fromWs?, toWs?, userId?, nextPlan? }` applied sequentially (`1..actions.length`).',
      '- Semantics: `"addUser"` adds `userId` to `wsId` (`users.size <= seatCap`, user\'s active workspace count across org `<= 2`, updates `ws.peakSeats = Math.max(ws.peakSeats, ws.users.size)`); `"removeUser"` removes `userId` from `wsId` (`userId` must currently be in `wsId.users`; if user\'s active workspace Set in `userWorkspaces` becomes empty, delete `userId` from `userWorkspaces`!); `"moveUser"` removes `userId` from `fromWs` (`fromWs !== toWs`, must be in `fromWs`) and adds to `toWs` (enforcing `toWs` seatCap, `<= 2` workspaces/user, updating `toWs.peakSeats`); `"changePlan"` changes `wsId.plan` to `nextPlan` (`nextPlan !== ws.plan`, `ws.users.size <= newSpec.seatCap`, `ws.pinnedArtifacts <= newSpec.artifactCap`, adding `delta = newSpec.feeCents - oldSpec.feeCents` to `netCharge`, where downgrades yield negative `delta` crediting `creditCents`!).',
      '- Post-batch budget guard: `netCharge <= maxBatchChargeCents` AND `creditCents - netCharge >= 0` (net credits when `netCharge < 0` increase `creditCents`). Append `changeId` ONCE to `history` of every distinct workspace touched in `actions`.',
      '- On success: apply `creditCents -= netCharge`, increment `changeSeq` by `1`, and return `{ ok: true, seq: changeSeq, netCharge }`; on ANY failure, return `{ ok: false }` with zero live state change.',
    ].join('\n'),
    oracleCode: `function createOrgBillingEngine(initialCreditCents, maxBatchChargeCents) {
  let changeSeq = 0;
  let creditCents = initialCreditCents;
  const PLAN_SPECS = {
    free: { seatCap: 3, artifactCap: 2, feeCents: 0 },
    team: { seatCap: 10, artifactCap: 20, feeCents: 400 },
    ent:  { seatCap: 50, artifactCap: 100, feeCents: 1000 },
  };
  const workspaces = new Map();
  const userWorkspaces = new Map();

  return {
    createWorkspace(wsId, plan, initialUsers = [], pinnedArtifacts = 0) {
      const sp = PLAN_SPECS[plan];
      if (!wsId || workspaces.has(wsId) || !sp || initialUsers.length > sp.seatCap || pinnedArtifacts > sp.artifactCap) return false;
      if (creditCents < sp.feeCents) return false;
      for (const u of initialUsers) {
        if ((userWorkspaces.get(u)?.size ?? 0) >= 2) return false;
      }
      creditCents -= sp.feeCents;
      workspaces.set(wsId, { plan, users: new Set(initialUsers), peakSeats: initialUsers.length, pinnedArtifacts, history: [] });
      for (const u of initialUsers) {
        if (!userWorkspaces.has(u)) userWorkspaces.set(u, new Set());
        userWorkspaces.get(u).add(wsId);
      }
      return true;
    },
    reorganizeWorkspacesAtomic(changeId, actions) {
      if (typeof changeId !== 'string' || !changeId || !Array.isArray(actions) || actions.length === 0) return { ok: false };
      const sWs = new Map();
      for (const [id, w] of workspaces.entries()) {
        sWs.set(id, { plan: w.plan, users: new Set(w.users), peakSeats: w.peakSeats, pinnedArtifacts: w.pinnedArtifacts, history: [...w.history] });
      }
      const sUsers = new Map();
      for (const [u, set] of userWorkspaces.entries()) sUsers.set(u, new Set(set));

      const touchedWs = new Set();
      let netCharge = 0;

      const linkUser = (u, wsId) => {
        const ws = sWs.get(wsId);
        if (!ws || typeof u !== 'string' || !u) return false;
        if (!ws.users.has(u)) {
          if (ws.users.size + 1 > PLAN_SPECS[ws.plan].seatCap) return false;
          const uSet = sUsers.get(u) ?? new Set();
          if (uSet.size + 1 > 2) return false;
          uSet.add(wsId);
          sUsers.set(u, uSet);
          ws.users.add(u);
          ws.peakSeats = Math.max(ws.peakSeats, ws.users.size);
        }
        return true;
      };

      const unlinkUser = (u, wsId) => {
        const ws = sWs.get(wsId);
        if (!ws || !ws.users.has(u)) return false;
        ws.users.delete(u);
        const uSet = sUsers.get(u);
        if (uSet) {
          uSet.delete(wsId);
          if (uSet.size === 0) sUsers.delete(u);
        }
        return true;
      };

      for (const act of actions) {
        if (!act) return { ok: false };
        if (act.kind === 'addUser') {
          if (!linkUser(act.userId, act.wsId)) return { ok: false };
          touchedWs.add(act.wsId);
        } else if (act.kind === 'removeUser') {
          if (!unlinkUser(act.userId, act.wsId)) return { ok: false };
          touchedWs.add(act.wsId);
        } else if (act.kind === 'moveUser') {
          if (!act.fromWs || !act.toWs || act.fromWs === act.toWs || !sWs.has(act.toWs)) return { ok: false };
          if (!unlinkUser(act.userId, act.fromWs)) return { ok: false };
          if (!linkUser(act.userId, act.toWs)) return { ok: false };
          touchedWs.add(act.fromWs);
          touchedWs.add(act.toWs);
        } else if (act.kind === 'changePlan') {
          const ws = sWs.get(act.wsId);
          const nextSp = PLAN_SPECS[act.nextPlan];
          if (!ws || !nextSp || ws.plan === act.nextPlan) return { ok: false };
          if (ws.users.size > nextSp.seatCap || ws.pinnedArtifacts > nextSp.artifactCap) return { ok: false };
          netCharge += (nextSp.feeCents - PLAN_SPECS[ws.plan].feeCents);
          ws.plan = act.nextPlan;
          touchedWs.add(act.wsId);
        } else {
          return { ok: false };
        }
      }

      if (netCharge > maxBatchChargeCents || creditCents - netCharge < 0) return { ok: false };
      for (const id of touchedWs) sWs.get(id).history.push(changeId);

      workspaces.clear();
      for (const [id, w] of sWs.entries()) workspaces.set(id, w);
      userWorkspaces.clear();
      for (const [u, set] of sUsers.entries()) userWorkspaces.set(u, set);
      creditCents -= netCharge;
      changeSeq += 1;
      return { ok: true, seq: changeSeq, netCharge };
    },
    snapshot() {
      const wOut = {};
      for (const [id, w] of [...workspaces.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        wOut[id] = { plan: w.plan, users: [...w.users].sort(), peakSeats: w.peakSeats, history: [...w.history] };
      }
      return { changeSeq, creditCents, userKeys: [...userWorkspaces.keys()].sort(), workspaces: wOut };
    },
  };
}`,
    testDriver(fn) {
      const b = fn(1200, 500);
      const out = [];
      b.createWorkspace('W1', 'team', ['u1', 'u2', 'u3', 'u4'], 5); // pinnedArtifacts=5 > free.artifactCap(2)!
      b.createWorkspace('W2', 'free', ['u1'], 1);                   // creditCents left = 800

      // 1. Fail at action 3 (`changePlan` W1 -> free fails because pinnedArtifacts=5 > 2!) AFTER moving u4 to W2 (bumping W2.peakSeats 1->2) and adding new 'u9' to W2!
      out.push(b.reorganizeWorkspacesAtomic('C-fail-art', [
        { kind: 'moveUser', fromWs: 'W1', toWs: 'W2', userId: 'u4' },
        { kind: 'addUser', wsId: 'W2', userId: 'u9' },
        { kind: 'changePlan', wsId: 'W1', nextPlan: 'free' },
      ]));
      out.push(structuredClone(b.snapshot()));

      // 2. Fail post-batch maxBatchChargeCents (W2 free->ent = +1000 > 500, unless offset by a downgrade!):
      out.push(b.reorganizeWorkspacesAtomic('C-fail-budget', [
        { kind: 'changePlan', wsId: 'W2', nextPlan: 'ent' },
      ]));
      out.push(structuredClone(b.snapshot()));

      // 3. Succeed when W1 upgrades team->ent (+600) AND we first have W3 team->free (-400) so netCharge = +200 <= 500:
      b.createWorkspace('W3', 'team', ['u5'], 1);
      out.push(b.reorganizeWorkspacesAtomic('C-ok', [
        { kind: 'removeUser', wsId: 'W3', userId: 'u5' }, // u5 deleted from userKeys!
        { kind: 'changePlan', wsId: 'W3', nextPlan: 'free' },
        { kind: 'changePlan', wsId: 'W1', nextPlan: 'ent' },
      ]));
      out.push(structuredClone(b.snapshot()));
      return out;
    },
  },

  {
    id: 'cdn-purge-invalidation',
    fnName: 'createEdgeCacheTopology',
    starterCode: `function createEdgeCacheTopology() {
  let releaseSeq = 0;
  const edges = new Map(); // edgeId -> { usedMb, capMb, peakMb, lru: Array<key>, sizes: Map<key, mb>, pinned: Set, tags: Set }
  const quarantinedKeys = new Set();

  return {
    addEdge(edgeId, capMb, seedTags = []) {
      if (!edgeId || edges.has(edgeId) || capMb <= 0) return false;
      edges.set(edgeId, { usedMb: 0, capMb, peakMb: 0, lru: [], sizes: new Map(), pinned: new Set(), tags: new Set(seedTags) });
      return true;
    },
    quarantineAsset(key) {
      quarantinedKeys.add(key);
      return true;
    },
    seedAsset(edgeId, key, sizeMb, pin = false) {
      const e = edges.get(edgeId);
      if (!e || e.sizes.has(key) || sizeMb <= 0 || e.usedMb + sizeMb > e.capMb || quarantinedKeys.has(key)) return false;
      e.usedMb += sizeMb;
      e.peakMb = Math.max(e.peakMb, e.usedMb);
      e.sizes.set(key, sizeMb);
      e.lru.push(key);
      if (pin) e.pinned.add(key);
      return true;
    },
    publishAtomicReleaseManifest(releaseId, ops) {
      // TODO: implement atomic multi-edge stage/unpin/purge release manifest
    },
    snapshot() {
      const eOut = {};
      for (const [id, e] of [...edges.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        eOut[id] = {
          usedMb: e.usedMb,
          peakMb: e.peakMb,
          lru: [...e.lru],
          pinned: [...e.pinned].sort(),
          tags: [...e.tags].sort(),
        };
      }
      return { releaseSeq, edges: eOut };
    },
  };
}`,
    spec: [
      'Complete `publishAtomicReleaseManifest(releaseId, ops)` in `createEdgeCacheTopology`:',
      '- `releaseId` non-empty string; `ops` non-empty array of `{ kind: "stage"|"unpin"|"purge", edgeId, key, sizeMb?, pin?, releaseTag? }` applied sequentially (`1..ops.length`).',
      '- Every step requires existing `edgeId` and non-empty `key`:',
      '  - `"unpin"`: `key` must currently exist in `edge.sizes`; removes `key` from `edge.pinned` (no-op if already unpinned).',
      '  - `"purge"`: if `key` exists in `edge.sizes`, removes `key` from `sizes`, `lru`, and `pinned`, and subtracts its `sizeMb` from `edge.usedMb` (fails if `key` is NOT in `edge.sizes`!).',
      '  - `"stage"`: fails if `quarantinedKeys.has(key)`, `!Number.isFinite(sizeMb)`, `sizeMb <= 0`, or `sizeMb > edge.capMb`. If `key` already exists on `edge`, remove its old size/lru/pin entry first. Then, while `edge.usedMb + sizeMb > edge.capMb`, evict the oldest unpinned entry from `edge.lru` (scanning `lru` front-to-back for the first key NOT in `edge.pinned`; fail if no unpinned key remains!). Insert `key` at the tail of `edge.lru`, set `sizes.set(key, sizeMb)`, add `sizeMb` to `usedMb`, update `peakMb = Math.max(peakMb, usedMb)`, add `key` to `pinned` if `pin === true`, and add `releaseTag` (if non-empty string) to `edge.tags`.',
      '- On full success: increment `releaseSeq` by `1` and return `{ ok: true, seq: releaseSeq }`; on ANY failure, return `{ ok: false }` with zero live state change (`lru` order, `pinned`, `tags`, and `peakMb` untouched!).',
    ].join('\n'),
    oracleCode: `function createEdgeCacheTopology() {
  let releaseSeq = 0;
  const edges = new Map();
  const quarantinedKeys = new Set();

  return {
    addEdge(edgeId, capMb, seedTags = []) {
      if (!edgeId || edges.has(edgeId) || capMb <= 0) return false;
      edges.set(edgeId, { usedMb: 0, capMb, peakMb: 0, lru: [], sizes: new Map(), pinned: new Set(), tags: new Set(seedTags) });
      return true;
    },
    quarantineAsset(key) {
      quarantinedKeys.add(key);
      return true;
    },
    seedAsset(edgeId, key, sizeMb, pin = false) {
      const e = edges.get(edgeId);
      if (!e || e.sizes.has(key) || sizeMb <= 0 || e.usedMb + sizeMb > e.capMb || quarantinedKeys.has(key)) return false;
      e.usedMb += sizeMb;
      e.peakMb = Math.max(e.peakMb, e.usedMb);
      e.sizes.set(key, sizeMb);
      e.lru.push(key);
      if (pin) e.pinned.add(key);
      return true;
    },
    publishAtomicReleaseManifest(releaseId, ops) {
      if (typeof releaseId !== 'string' || !releaseId || !Array.isArray(ops) || ops.length === 0) return { ok: false };
      const sEdges = new Map();
      const getE = id => {
        if (sEdges.has(id)) return sEdges.get(id);
        const live = edges.get(id);
        if (!live) return null;
        const cl = {
          usedMb: live.usedMb,
          capMb: live.capMb,
          peakMb: live.peakMb,
          lru: [...live.lru],
          sizes: new Map(live.sizes),
          pinned: new Set(live.pinned),
          tags: new Set(live.tags),
        };
        sEdges.set(id, cl);
        return cl;
      };

      for (const op of ops) {
        if (!op || typeof op.key !== 'string' || !op.key) return { ok: false };
        const e = getE(op.edgeId);
        if (!e) return { ok: false };

        if (op.kind === 'unpin') {
          if (!e.sizes.has(op.key)) return { ok: false };
          e.pinned.delete(op.key);
        } else if (op.kind === 'purge') {
          if (!e.sizes.has(op.key)) return { ok: false };
          e.usedMb -= e.sizes.get(op.key);
          e.sizes.delete(op.key);
          e.pinned.delete(op.key);
          const idx = e.lru.indexOf(op.key);
          if (idx !== -1) e.lru.splice(idx, 1);
        } else if (op.kind === 'stage') {
          if (quarantinedKeys.has(op.key) || !Number.isFinite(op.sizeMb) || op.sizeMb <= 0 || op.sizeMb > e.capMb) {
            return { ok: false };
          }
          if (e.sizes.has(op.key)) {
            e.usedMb -= e.sizes.get(op.key);
            e.sizes.delete(op.key);
            e.pinned.delete(op.key);
            const idx = e.lru.indexOf(op.key);
            if (idx !== -1) e.lru.splice(idx, 1);
          }
          while (e.usedMb + op.sizeMb > e.capMb) {
            const evIdx = e.lru.findIndex(k => !e.pinned.has(k));
            if (evIdx === -1) return { ok: false };
            const victim = e.lru.splice(evIdx, 1)[0];
            e.usedMb -= e.sizes.get(victim);
            e.sizes.delete(victim);
          }
          e.usedMb += op.sizeMb;
          e.peakMb = Math.max(e.peakMb, e.usedMb);
          e.sizes.set(op.key, op.sizeMb);
          e.lru.push(op.key);
          if (op.pin === true) e.pinned.add(op.key);
          if (typeof op.releaseTag === 'string' && op.releaseTag) e.tags.add(op.releaseTag);
        } else {
          return { ok: false };
        }
      }

      for (const [id, se] of sEdges.entries()) edges.set(id, se);
      releaseSeq += 1;
      return { ok: true, seq: releaseSeq };
    },
    snapshot() {
      const eOut = {};
      for (const [id, e] of [...edges.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        eOut[id] = {
          usedMb: e.usedMb,
          peakMb: e.peakMb,
          lru: [...e.lru],
          pinned: [...e.pinned].sort(),
          tags: [...e.tags].sort(),
        };
      }
      return { releaseSeq, edges: eOut };
    },
  };
}`,
    testDriver(fn) {
      const c = fn();
      const out = [];
      c.addEdge('E1', 100, ['v1']);
      c.addEdge('E2', 100, ['v1']);
      c.quarantineAsset('bad.wasm');
      c.seedAsset('E1', 'a.js', 40, true);
      c.seedAsset('E1', 'b.js', 35, false);
      c.seedAsset('E2', 'a.js', 50, true);

      // 1. Fail at step 3 (quarantined 'bad.wasm') AFTER step 1 unpinned 'a.js' and step 2 staged 'c.js' (50MB, evicting 'b.js' from E1.lru, bumping E1.peakMb 75->90, and re-adding 'v1' + 'v2' to tags!):
      out.push(c.publishAtomicReleaseManifest('R-fail', [
        { kind: 'unpin', edgeId: 'E1', key: 'a.js' },
        { kind: 'stage', edgeId: 'E1', key: 'c.js', sizeMb: 50, pin: true, releaseTag: 'v2' },
        { kind: 'stage', edgeId: 'E2', key: 'bad.wasm', sizeMb: 20, pin: false, releaseTag: 'v2' },
      ]));
      out.push(structuredClone(c.snapshot()));

      // 2. Succeed chained unpin -> stage with eviction:
      out.push(c.publishAtomicReleaseManifest('R-ok', [
        { kind: 'unpin', edgeId: 'E1', key: 'a.js' },
        { kind: 'stage', edgeId: 'E1', key: 'c.js', sizeMb: 70, pin: true, releaseTag: 'v2' }, // evicts a.js(40) + b.js(35)
        { kind: 'stage', edgeId: 'E2', key: 'c.js', sizeMb: 50, pin: true, releaseTag: 'v2' },
      ]));
      out.push(structuredClone(c.snapshot()));
      return out;
    },
  },
];
