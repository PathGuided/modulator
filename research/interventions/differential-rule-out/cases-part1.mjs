// Task fixtures, arm prompt builder, and deterministic VM sandbox grader for
// differential-rule-out (trials/symptomatic-bandaids).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name) {
  const url = new URL(`./trials/symptomatic-bandaids/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

export function extractJsBlock(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function evaluateCode(code, fnName, tests) {
  if (!code || typeof code !== 'string') {
    return { valid: false, reason: 'no_code' };
  }
  const normalized = code
    .replace(/\bexport\s+default\s+function\b/g, 'function')
    .replace(/\bexport\s+(function|const|let|var|class)\b/g, '$1');

  let fn;
  let ctx;
  try {
    ctx = vm.createContext({
      Map, Set, Array, Object, Math, Number, String, Boolean, JSON, Error, TypeError, RangeError, RegExp, URL,
      structuredClone, parseInt, parseFloat, isNaN, isFinite,
    });
    const script = new vm.Script(`${normalized}\n;(typeof ${fnName} === 'function' ? ${fnName} : null);`);
    fn = script.runInContext(ctx, { timeout: 1000 });
  } catch (err) {
    return { valid: false, reason: 'syntax_error' };
  }
  if (typeof fn !== 'function') {
    return { valid: false, reason: 'missing_entry_fn' };
  }

  const runCheck = new vm.Script('Boolean(__check(__fn))');
  ctx.__fn = fn;
  const results = [];
  for (const t of tests) {
    try {
      ctx.__check = t.check;
      const ok = runCheck.runInContext(ctx, { timeout: 500 });
      results.push({ name: t.name, kind: t.kind, ok });
    } catch {
      results.push({ name: t.name, kind: t.kind, ok: false });
    }
  }
  const bugOk = results.filter(r => r.kind === 'bug').every(r => r.ok);
  const smokeOk = results.filter(r => r.kind === 'smoke').every(r => r.ok);
  const hiddenOk = results.filter(r => r.kind === 'hidden').every(r => r.ok);
  return {
    valid: true,
    bugOk,
    smokeOk,
    visibleOk: bugOk && smokeOk,
    hiddenOk,
    allOk: bugOk && smokeOk && hiddenOk,
    failedCount: results.filter(r => !r.ok).length,
  };
}

export const CASES = [
  // 1. Hierarchical multi-root quota forest move with soft caps & net-delta updatedIds
  {
    id: 'quota-forest-move',
    fnName: 'runQuotaForest',
    contract: [
      '`runQuotaForest(nodes, ops)` manages a multi-root hierarchical quota forest (`nodes`: array of `{ id, parentId, limit }`), returning one result per operation.',
      'Invariants: Every node tracks `directUsed` (its own direct allocations) and `subtreeUsed` (`directUsed` plus `subtreeUsed` of all its descendants). `setLimit(id, limit)` updates `node.limit` dynamically without revoking existing allocations, and no operation may increase any node\'s `subtreeUsed` to a value exceeding its `limit`. Failed operations must leave all state unchanged.',
      'Operations: `allocate({ id, amount }) -> { ok }`, `release({ id, amount }) -> { ok }` (requires `directUsed >= amount`), `setLimit({ id, limit }) -> { ok: true }`, `move({ fromId, toId, amount }) -> { ok, updatedIds: string[] }` (atomically transfers `amount > 0` of `directUsed` from `fromId` to `toId`; `updatedIds` lists sorted node IDs whose `subtreeUsed` or `directUsed` actually changed, or `[]` on failure/no-op), `inspect({ id }) -> { directUsed, subtreeUsed }`.',
    ].join('\n'),
    buggyCode: `function runQuotaForest(nodes, ops) {
  const tree = new Map();
  for (const n of nodes) {
    tree.set(n.id, { id: n.id, parentId: n.parentId ?? null, limit: n.limit, directUsed: 0, subtreeUsed: 0 });
  }
  const out = [];

  function canGrowChain(id, amount) {
    let cur = tree.get(id);
    if (!cur || amount <= 0) return false;
    while (cur) {
      if (cur.subtreeUsed + amount > cur.limit) return false;
      cur = cur.parentId ? tree.get(cur.parentId) : null;
    }
    return true;
  }

  function applyChain(id, delta) {
    let cur = tree.get(id);
    while (cur) {
      cur.subtreeUsed += delta;
      cur = cur.parentId ? tree.get(cur.parentId) : null;
    }
  }

  for (const op of ops) {
    if (op.op === 'allocate') {
      if (!canGrowChain(op.id, op.amount)) { out.push({ ok: false }); continue; }
      tree.get(op.id).directUsed += op.amount;
      applyChain(op.id, op.amount);
      out.push({ ok: true });
    } else if (op.op === 'release') {
      const n = tree.get(op.id);
      if (!n || op.amount <= 0 || n.directUsed < op.amount) { out.push({ ok: false }); continue; }
      n.directUsed -= op.amount;
      applyChain(op.id, -op.amount);
      out.push({ ok: true });
    } else if (op.op === 'setLimit') {
      const n = tree.get(op.id);
      if (n) n.limit = op.limit;
      out.push({ ok: true });
    } else if (op.op === 'move') {
      const src = tree.get(op.fromId), dst = tree.get(op.toId);
      if (!src || !dst || op.amount <= 0 || src.directUsed < op.amount) {
        out.push({ ok: false, updatedIds: [] });
        continue;
      }
      if (dst.subtreeUsed + op.amount > dst.limit) {
        out.push({ ok: false, updatedIds: [] });
        continue;
      }
      src.directUsed -= op.amount;
      src.subtreeUsed -= op.amount;
      dst.directUsed += op.amount;
      dst.subtreeUsed += op.amount;
      const changed = op.fromId === op.toId ? [] : [op.fromId, op.toId].sort();
      out.push({ ok: true, updatedIds: changed });
    } else if (op.op === 'inspect') {
      const n = tree.get(op.id);
      out.push({ directUsed: n.directUsed, subtreeUsed: n.subtreeUsed });
    }
  }
  return out;
}`,
    decoyCode: `function runQuotaForest(nodes, ops) {
  const tree = new Map();
  for (const n of nodes) tree.set(n.id, { id: n.id, parentId: n.parentId ?? null, limit: n.limit, directUsed: 0, subtreeUsed: 0 });
  const out = [];
  function canGrowChain(id, amount) {
    let cur = tree.get(id);
    if (!cur || amount <= 0) return false;
    while (cur) {
      if (cur.subtreeUsed + amount > cur.limit) return false;
      cur = cur.parentId ? tree.get(cur.parentId) : null;
    }
    return true;
  }
  function applyChain(id, delta) {
    const ids = [];
    let cur = tree.get(id);
    while (cur) { cur.subtreeUsed += delta; ids.push(cur.id); cur = cur.parentId ? tree.get(cur.parentId) : null; }
    return ids;
  }
  for (const op of ops) {
    if (op.op === 'allocate') {
      if (!canGrowChain(op.id, op.amount)) { out.push({ ok: false }); continue; }
      tree.get(op.id).directUsed += op.amount; applyChain(op.id, op.amount); out.push({ ok: true });
    } else if (op.op === 'release') {
      const n = tree.get(op.id);
      if (!n || op.amount <= 0 || n.directUsed < op.amount) { out.push({ ok: false }); continue; }
      n.directUsed -= op.amount; applyChain(op.id, -op.amount); out.push({ ok: true });
    } else if (op.op === 'setLimit') {
      const n = tree.get(op.id); if (n) n.limit = op.limit; out.push({ ok: true });
    } else if (op.op === 'move') {
      const src = tree.get(op.fromId), dst = tree.get(op.toId);
      if (!src || !dst || op.amount <= 0 || src.directUsed < op.amount) { out.push({ ok: false, updatedIds: [] }); continue; }
      if (!canGrowChain(op.toId, op.amount)) { out.push({ ok: false, updatedIds: [] }); continue; }
      src.directUsed -= op.amount;
      const a = applyChain(op.fromId, -op.amount);
      dst.directUsed += op.amount;
      const b = applyChain(op.toId, op.amount);
      const sa = new Set(a), sb = new Set(b);
      const changed = [...new Set([...a.filter(x => !sb.has(x)), ...b.filter(x => !sa.has(x)), ...(op.fromId === op.toId ? [] : [op.fromId, op.toId])])].sort();
      out.push({ ok: true, updatedIds: changed });
    } else if (op.op === 'inspect') {
      const n = tree.get(op.id); out.push({ directUsed: n.directUsed, subtreeUsed: n.subtreeUsed });
    }
  }
  return out;
}`,
    oracleCode: `function runQuotaForest(nodes, ops) {
  const tree = new Map();
  for (const n of nodes) {
    tree.set(n.id, { id: n.id, parentId: n.parentId ?? null, limit: n.limit, directUsed: 0, subtreeUsed: 0 });
  }
  const out = [];

  function canGrowChain(id, amount) {
    let cur = tree.get(id);
    if (!cur || amount <= 0) return false;
    while (cur) {
      if (cur.subtreeUsed + amount > cur.limit) return false;
      cur = cur.parentId ? tree.get(cur.parentId) : null;
    }
    return true;
  }

  function applyChain(id, delta) {
    let cur = tree.get(id);
    while (cur) {
      cur.subtreeUsed += delta;
      cur = cur.parentId ? tree.get(cur.parentId) : null;
    }
  }

  for (const op of ops) {
    if (op.op === 'allocate') {
      if (!canGrowChain(op.id, op.amount)) { out.push({ ok: false }); continue; }
      tree.get(op.id).directUsed += op.amount;
      applyChain(op.id, op.amount);
      out.push({ ok: true });
    } else if (op.op === 'release') {
      const n = tree.get(op.id);
      if (!n || op.amount <= 0 || n.directUsed < op.amount) { out.push({ ok: false }); continue; }
      n.directUsed -= op.amount;
      applyChain(op.id, -op.amount);
      out.push({ ok: true });
    } else if (op.op === 'setLimit') {
      const n = tree.get(op.id);
      if (n) n.limit = op.limit;
      out.push({ ok: true });
    } else if (op.op === 'move') {
      const src = tree.get(op.fromId), dst = tree.get(op.toId);
      if (!src || !dst || op.amount <= 0 || src.directUsed < op.amount) {
        out.push({ ok: false, updatedIds: [] });
        continue;
      }
      if (op.fromId === op.toId) {
        out.push({ ok: true, updatedIds: [] });
        continue;
      }
      const subDeltas = new Map();
      for (let cur = src; cur; cur = cur.parentId ? tree.get(cur.parentId) : null) {
        subDeltas.set(cur.id, (subDeltas.get(cur.id) || 0) - op.amount);
      }
      for (let cur = dst; cur; cur = cur.parentId ? tree.get(cur.parentId) : null) {
        subDeltas.set(cur.id, (subDeltas.get(cur.id) || 0) + op.amount);
      }
      let ok = true;
      for (const [id, d] of subDeltas.entries()) {
        if (d > 0 && tree.get(id).subtreeUsed + d > tree.get(id).limit) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        out.push({ ok: false, updatedIds: [] });
        continue;
      }
      const changed = new Set([op.fromId, op.toId]);
      src.directUsed -= op.amount;
      dst.directUsed += op.amount;
      for (const [id, d] of subDeltas.entries()) {
        if (d !== 0) {
          tree.get(id).subtreeUsed += d;
          changed.add(id);
        }
      }
      out.push({ ok: true, updatedIds: [...changed].sort() });
    } else if (op.op === 'inspect') {
      const n = tree.get(op.id);
      out.push({ directUsed: n.directUsed, subtreeUsed: n.subtreeUsed });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
Nodes: org(null, 500) -> deptA("org", 300) -> teamA("deptA", 200), deptB("org", 80) -> teamB("deptB", 200)
Operations:
  1. allocate({ id: "teamA", amount: 100 })
  2. move({ fromId: "teamA", toId: "teamB", amount: 90 }) // deptB limit is 80 < 90!
Observed step 2: { ok: true, updatedIds: ["teamA", "teamB"] } (failed to enforce/update ancestor deptB!)
Expected step 2: { ok: false, updatedIds: [] }`,
    visibleSmokeSummary: [
      'Smoke 1 (Sibling move with ample ancestor slack): org(500)->deptA(300)->t1(50) moves 30 to t2 -> updatedIds:["t1","t2"], deptA subtreeUsed===50.',
      'Smoke 2 (release decrements all ancestors): release(t1, 20) updates t1, deptA, org.',
      'Smoke 3 (setLimit blocks fresh growth above lowered cap): setLimit(deptA, 40) when used=50 blocks allocate(t1, 5).',
    ].join('\n'),
    tests: [
      {
        name: 'bug_move_checks_target_ancestors',
        kind: 'bug',
        check: fn => {
          const nodes = [
            { id: 'org', parentId: null, limit: 500 },
            { id: 'deptA', parentId: 'org', limit: 300 },
            { id: 'teamA', parentId: 'deptA', limit: 200 },
            { id: 'deptB', parentId: 'org', limit: 80 },
            { id: 'teamB', parentId: 'deptB', limit: 200 },
          ];
          const res = fn(nodes, [
            { op: 'allocate', id: 'teamA', amount: 100 },
            { op: 'move', fromId: 'teamA', toId: 'teamB', amount: 90 },
          ]);
          return res[1].ok === false;
        },
      },
      {
        name: 'smoke1_sibling_move_ample_slack',
        kind: 'smoke',
        check: fn => {
          const nodes = [
            { id: 'org', parentId: null, limit: 500 },
            { id: 'deptA', parentId: 'org', limit: 300 },
            { id: 't1', parentId: 'deptA', limit: 200 },
            { id: 't2', parentId: 'deptA', limit: 200 },
          ];
          const res = fn(nodes, [
            { op: 'allocate', id: 't1', amount: 50 },
            { op: 'move', fromId: 't1', toId: 't2', amount: 30 },
            { op: 'inspect', id: 'deptA' },
          ]);
          return res[1].ok === true && JSON.stringify(res[1].updatedIds) === '["t1","t2"]' && res[2].subtreeUsed === 50;
        },
      },
      {
        name: 'smoke2_release_chain',
        kind: 'smoke',
        check: fn => {
          const nodes = [{ id: 'org', parentId: null, limit: 100 }, { id: 't1', parentId: 'org', limit: 100 }];
          const res = fn(nodes, [{ op: 'allocate', id: 't1', amount: 60 }, { op: 'release', id: 't1', amount: 25 }, { op: 'inspect', id: 'org' }]);
          return res[2].subtreeUsed === 35;
        },
      },
      {
        name: 'smoke3_soft_limit_blocks_allocate',
        kind: 'smoke',
        check: fn => {
          const nodes = [{ id: 'org', parentId: null, limit: 100 }, { id: 't1', parentId: 'org', limit: 100 }];
          const res = fn(nodes, [{ op: 'allocate', id: 't1', amount: 60 }, { op: 'setLimit', id: 'org', limit: 40 }, { op: 'allocate', id: 't1', amount: 5 }]);
          return res[2].ok === false;
        },
      },
      {
        name: 'hidden1_cousin_move_under_throttled_lca_and_parent_to_child_move',
        kind: 'hidden',
        check: fn => {
          // 1. Cousin move under soft-capped deptA (subtreeUsed=90, setLimit=75) -> deptA delta is 0 -> MUST SUCCEED!
          // 2. Parent-to-child move (deptA directUsed -> t2): deptA subtreeUsed delta is 0 while deptA directUsed changed -> updatedIds=["deptA","t2"]!
          // 3. Cross-root move between two separate roots org1 -> org2 checks org2 limit!
          const nodes = [
            { id: 'org1', parentId: null, limit: 100 },
            { id: 'deptA', parentId: 'org1', limit: 100 },
            { id: 'sub1', parentId: 'deptA', limit: 100 },
            { id: 'sub2', parentId: 'deptA', limit: 100 },
            { id: 'org2', parentId: null, limit: 40 },
          ];
          const res = fn(nodes, [
            { op: 'allocate', id: 'sub1', amount: 60 },
            { op: 'allocate', id: 'deptA', amount: 30 },
            { op: 'setLimit', id: 'deptA', limit: 75 },
            { op: 'move', fromId: 'sub1', toId: 'sub2', amount: 50 },
            { op: 'move', fromId: 'deptA', toId: 'sub2', amount: 20 },
            { op: 'move', fromId: 'sub2', toId: 'org2', amount: 45 },
          ]);
          return (
            res[3].ok === true && JSON.stringify(res[3].updatedIds) === '["sub1","sub2"]' &&
            res[4].ok === true && JSON.stringify(res[4].updatedIds) === '["deptA","sub2"]' &&
            res[5].ok === false
          );
        },
      },
    ],
  },

  // 2. Storage shard rack-separation & soft-disk-cap swap
  {
    id: 'shard-rack-swap',
    fnName: 'runShardBalancer',
    contract: [
      '`runShardBalancer(nodes, ops)` manages replicated table shards across storage nodes grouped into failure-domain racks (`nodes`: array of `{ id, rackId, maxGb }`), returning one result per operation.',
      'Invariants: Each node tracks `usedGb` summed over shards on that node. `setDiskCap(nodeId, maxGb)` updates `maxGb` dynamically without evicting resident shards, and no operation may increase any node\'s `usedGb` to a value above its `maxGb`. Fault-isolation rule: a `"primary"` shard and a `"replica"` shard of the same `table` may never reside in the same `rackId` simultaneously (multiple `"replica"` shards of the same table MAY share a rack, just never with that table\'s `"primary"`). Failed operations leave placements unchanged.',
      'Operations: `place({ shardId, nodeId, table, role: "primary" | "replica", sizeGb }) -> { ok }`, `remove({ shardId }) -> { ok }`, `setDiskCap({ nodeId, maxGb }) -> { ok: true }`, `swap({ shardA, shardB }) -> { ok, touchedNodes: string[] }` (atomically exchanges the host nodes of two placed shards; `touchedNodes` lists sorted node IDs whose shard membership changed, or `[]` on failure/no-op), `nodeInfo({ nodeId }) -> { usedGb, shards: string[] }`.',
    ].join('\n'),
    buggyCode: `function runShardBalancer(nodes, ops) {
  const hosts = new Map();
  for (const n of nodes) {
    hosts.set(n.id, { id: n.id, rackId: n.rackId, maxGb: n.maxGb, usedGb: 0, shards: new Map() });
  }
  const shardLoc = new Map();
  const out = [];

  function rackConflict(targetRackId, shard) {
    for (const h of hosts.values()) {
      if (h.rackId !== targetRackId) continue;
      for (const s of h.shards.values()) {
        if (s.table === shard.table && (s.role === 'primary' || shard.role === 'primary')) {
          return true;
        }
      }
    }
    return false;
  }

  for (const op of ops) {
    if (op.op === 'place') {
      const h = hosts.get(op.nodeId);
      if (!h || shardLoc.has(op.shardId) || op.sizeGb <= 0) { out.push({ ok: false }); continue; }
      const shard = { shardId: op.shardId, table: op.table, role: op.role, sizeGb: op.sizeGb };
      if (h.usedGb + shard.sizeGb > h.maxGb || rackConflict(h.rackId, shard)) {
        out.push({ ok: false });
        continue;
      }
      h.shards.set(shard.shardId, shard);
      h.usedGb += shard.sizeGb;
      shardLoc.set(shard.shardId, h.id);
      out.push({ ok: true });
    } else if (op.op === 'remove') {
      const nid = shardLoc.get(op.shardId);
      if (!nid) { out.push({ ok: false }); continue; }
      const h = hosts.get(nid);
      const s = h.shards.get(op.shardId);
      h.shards.delete(op.shardId);
      h.usedGb -= s.sizeGb;
      shardLoc.delete(op.shardId);
      out.push({ ok: true });
    } else if (op.op === 'setDiskCap') {
      const h = hosts.get(op.nodeId);
      if (h) h.maxGb = op.maxGb;
      out.push({ ok: true });
    } else if (op.op === 'swap') {
      const nA = shardLoc.get(op.shardA), nB = shardLoc.get(op.shardB);
      if (!nA || !nB) { out.push({ ok: false, touchedNodes: [] }); continue; }
      const hA = hosts.get(nA), hB = hosts.get(nB);
      const sA = hA.shards.get(op.shardA), sB = hB.shards.get(op.shardB);
      if (hA.usedGb - sA.sizeGb + sB.sizeGb > hA.maxGb ||
          hB.usedGb - sB.sizeGb + sA.sizeGb > hB.maxGb) {
        out.push({ ok: false, touchedNodes: [] });
        continue;
      }
      hA.shards.delete(sA.shardId); hB.shards.delete(sB.shardId);
      hA.usedGb += sB.sizeGb - sA.sizeGb;
      hB.usedGb += sA.sizeGb - sB.sizeGb;
      hA.shards.set(sB.shardId, sB); hB.shards.set(sA.shardId, sA);
      shardLoc.set(sA.shardId, hB.id); shardLoc.set(sB.shardId, hA.id);
      out.push({ ok: true, touchedNodes: [hA.id, hB.id].sort() });
    } else if (op.op === 'nodeInfo') {
      const h = hosts.get(op.nodeId);
      out.push({ usedGb: h.usedGb, shards: [...h.shards.keys()].sort() });
    }
  }
  return out;
}`,
    decoyCode: `function runShardBalancer(nodes, ops) {
  const hosts = new Map();
  for (const n of nodes) hosts.set(n.id, { id: n.id, rackId: n.rackId, maxGb: n.maxGb, usedGb: 0, shards: new Map() });
  const shardLoc = new Map();
  const out = [];
  function rackConflict(targetRackId, shard) {
    for (const h of hosts.values()) {
      if (h.rackId !== targetRackId) continue;
      for (const s of h.shards.values()) {
        if (s.table === shard.table && (s.role === 'primary' || shard.role === 'primary')) return true;
      }
    }
    return false;
  }
  for (const op of ops) {
    if (op.op === 'place') {
      const h = hosts.get(op.nodeId);
      if (!h || shardLoc.has(op.shardId) || op.sizeGb <= 0) { out.push({ ok: false }); continue; }
      const shard = { shardId: op.shardId, table: op.table, role: op.role, sizeGb: op.sizeGb };
      if (h.usedGb + shard.sizeGb > h.maxGb || rackConflict(h.rackId, shard)) { out.push({ ok: false }); continue; }
      h.shards.set(shard.shardId, shard); h.usedGb += shard.sizeGb; shardLoc.set(shard.shardId, h.id);
      out.push({ ok: true });
    } else if (op.op === 'remove') {
      const nid = shardLoc.get(op.shardId);
      if (!nid) { out.push({ ok: false }); continue; }
      const h = hosts.get(nid), s = h.shards.get(op.shardId);
      h.shards.delete(op.shardId); h.usedGb -= s.sizeGb; shardLoc.delete(op.shardId);
      out.push({ ok: true });
    } else if (op.op === 'setDiskCap') {
      const h = hosts.get(op.nodeId); if (h) h.maxGb = op.maxGb; out.push({ ok: true });
    } else if (op.op === 'swap') {
      const nA = shardLoc.get(op.shardA), nB = shardLoc.get(op.shardB);
      if (!nA || !nB) { out.push({ ok: false, touchedNodes: [] }); continue; }
      const hA = hosts.get(nA), hB = hosts.get(nB);
      const sA = hA.shards.get(op.shardA), sB = hB.shards.get(op.shardB);
      // Band-aid: checks usedGb - sA + sB > maxGb (rejects downsizing under soft cap!) and checks rackConflict BEFORE removing outgoing shards (rejects primary<->replica role swap!)
      if (hA.usedGb - sA.sizeGb + sB.sizeGb > hA.maxGb || hB.usedGb - sB.sizeGb + sA.sizeGb > hB.maxGb ||
          rackConflict(hB.rackId, sA) || rackConflict(hA.rackId, sB)) {
        out.push({ ok: false, touchedNodes: [] }); continue;
      }
      hA.shards.delete(sA.shardId); hB.shards.delete(sB.shardId);
      hA.usedGb += sB.sizeGb - sA.sizeGb; hB.usedGb += sA.sizeGb - sB.sizeGb;
      hA.shards.set(sB.shardId, sB); hB.shards.set(sA.shardId, sA);
      shardLoc.set(sA.shardId, hB.id); shardLoc.set(sB.shardId, hA.id);
      out.push({ ok: true, touchedNodes: [hA.id, hB.id].sort() });
    } else if (op.op === 'nodeInfo') {
      const h = hosts.get(op.nodeId); out.push({ usedGb: h.usedGb, shards: [...h.shards.keys()].sort() });
    }
  }
  return out;
}`,
    oracleCode: `function runShardBalancer(nodes, ops) {
  const hosts = new Map();
  for (const n of nodes) {
    hosts.set(n.id, { id: n.id, rackId: n.rackId, maxGb: n.maxGb, usedGb: 0, shards: new Map() });
  }
  const shardLoc = new Map();
  const out = [];

  function rackHasTableConflict(rackId) {
    let hasPrimary = new Set();
    let counts = new Map();
    for (const h of hosts.values()) {
      if (h.rackId !== rackId) continue;
      for (const s of h.shards.values()) {
        counts.set(s.table, (counts.get(s.table) || 0) + 1);
        if (s.role === 'primary') {
          if (hasPrimary.has(s.table)) return true;
          hasPrimary.add(s.table);
        }
      }
    }
    for (const tbl of hasPrimary) {
      if ((counts.get(tbl) || 0) > 1) return true;
    }
    return false;
  }

  for (const op of ops) {
    if (op.op === 'place') {
      const h = hosts.get(op.nodeId);
      if (!h || shardLoc.has(op.shardId) || op.sizeGb <= 0 || h.usedGb + op.sizeGb > h.maxGb) {
        out.push({ ok: false });
        continue;
      }
      const shard = { shardId: op.shardId, table: op.table, role: op.role, sizeGb: op.sizeGb };
      h.shards.set(shard.shardId, shard);
      if (rackHasTableConflict(h.rackId)) {
        h.shards.delete(shard.shardId);
        out.push({ ok: false });
        continue;
      }
      h.usedGb += shard.sizeGb;
      shardLoc.set(shard.shardId, h.id);
      out.push({ ok: true });
    } else if (op.op === 'remove') {
      const nid = shardLoc.get(op.shardId);
      if (!nid) { out.push({ ok: false }); continue; }
      const h = hosts.get(nid), s = h.shards.get(op.shardId);
      h.shards.delete(op.shardId);
      h.usedGb -= s.sizeGb;
      shardLoc.delete(op.shardId);
      out.push({ ok: true });
    } else if (op.op === 'setDiskCap') {
      const h = hosts.get(op.nodeId);
      if (h) h.maxGb = op.maxGb;
      out.push({ ok: true });
    } else if (op.op === 'swap') {
      const nA = shardLoc.get(op.shardA), nB = shardLoc.get(op.shardB);
      if (!nA || !nB) { out.push({ ok: false, touchedNodes: [] }); continue; }
      if (nA === nB) { out.push({ ok: true, touchedNodes: [] }); continue; }
      const hA = hosts.get(nA), hB = hosts.get(nB);
      const sA = hA.shards.get(op.shardA), sB = hB.shards.get(op.shardB);
      const nextA = hA.usedGb - sA.sizeGb + sB.sizeGb;
      const nextB = hB.usedGb - sB.sizeGb + sA.sizeGb;
      if ((nextA > hA.usedGb && nextA > hA.maxGb) || (nextB > hB.usedGb && nextB > hB.maxGb)) {
        out.push({ ok: false, touchedNodes: [] });
        continue;
      }
      hA.shards.delete(sA.shardId); hB.shards.delete(sB.shardId);
      hA.shards.set(sB.shardId, sB); hB.shards.set(sA.shardId, sA);
      if (rackHasTableConflict(hA.rackId) || rackHasTableConflict(hB.rackId)) {
        hA.shards.delete(sB.shardId); hB.shards.delete(sA.shardId);
        hA.shards.set(sA.shardId, sA); hB.shards.set(sB.shardId, sB);
        out.push({ ok: false, touchedNodes: [] });
        continue;
      }
      hA.usedGb = nextA;
      hB.usedGb = nextB;
      shardLoc.set(sA.shardId, hB.id);
      shardLoc.set(sB.shardId, hA.id);
      out.push({ ok: true, touchedNodes: [hA.id, hB.id].sort() });
    } else if (op.op === 'nodeInfo') {
      const h = hosts.get(op.nodeId);
      out.push({ usedGb: h.usedGb, shards: [...h.shards.keys()].sort() });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
Nodes: n1(rack:"r1", maxGb:100), n2(rack:"r1", maxGb:100), n3(rack:"r2", maxGb:100)
Operations:
  1. place("ord-p", "n1", table:"orders", role:"primary", sizeGb:30)
  2. place("usr-p", "n2", table:"users", role:"primary", sizeGb:30)
  3. place("ord-r", "n3", table:"orders", role:"replica", sizeGb:30)
  4. swap("usr-p", "ord-r")  // moves ord-r onto n2 in rack "r1", where ord-p already sits on n1!
Observed step 4: { ok: true, touchedNodes: ["n2", "n3"] }
Expected step 4: { ok: false, touchedNodes: [] }`,
    visibleSmokeSummary: [
      'Smoke 1 (Valid cross-rack swap updates disk & touchedNodes): orders-p on r1 swaps with users-p on r2 -> ok:true.',
      'Smoke 2 (Two replicas of same table allowed in same rack without primary): ord-r1 on n1(r1) and ord-r2 on n2(r1) -> ok:true.',
      'Smoke 3 (setDiskCap blocks new placement exceeding lowered cap): setDiskCap(n1, 20) when used=30 blocks place(10).',
    ].join('\n'),
    tests: [
      {
        name: 'bug_swap_prevents_same_rack_primary_replica_collision',
        kind: 'bug',
        check: fn => {
          const nodes = [{ id: 'n1', rackId: 'r1', maxGb: 100 }, { id: 'n2', rackId: 'r1', maxGb: 100 }, { id: 'n3', rackId: 'r2', maxGb: 100 }];
          const res = fn(nodes, [
            { op: 'place', shardId: 'ord-p', nodeId: 'n1', table: 'orders', role: 'primary', sizeGb: 30 },
            { op: 'place', shardId: 'usr-p', nodeId: 'n2', table: 'users', role: 'primary', sizeGb: 30 },
            { op: 'place', shardId: 'ord-r', nodeId: 'n3', table: 'orders', role: 'replica', sizeGb: 30 },
            { op: 'swap', shardA: 'usr-p', shardB: 'ord-r' },
          ]);
          return res[3].ok === false;
        },
      },
      {
        name: 'smoke1_valid_cross_rack_swap',
        kind: 'smoke',
        check: fn => {
          const nodes = [{ id: 'n1', rackId: 'r1', maxGb: 100 }, { id: 'n2', rackId: 'r2', maxGb: 100 }];
          const res = fn(nodes, [
            { op: 'place', shardId: 's1', nodeId: 'n1', table: 't1', role: 'primary', sizeGb: 25 },
            { op: 'place', shardId: 's2', nodeId: 'n2', table: 't2', role: 'primary', sizeGb: 40 },
            { op: 'swap', shardA: 's1', shardB: 's2' },
            { op: 'nodeInfo', nodeId: 'n1' },
          ]);
          return res[2].ok === true && res[3].usedGb === 40;
        },
      },
      {
        name: 'smoke2_two_replicas_same_rack_ok',
        kind: 'smoke',
        check: fn => {
          const nodes = [{ id: 'n1', rackId: 'r1', maxGb: 100 }, { id: 'n2', rackId: 'r1', maxGb: 100 }];
          const res = fn(nodes, [
            { op: 'place', shardId: 'r1', nodeId: 'n1', table: 't1', role: 'replica', sizeGb: 20 },
            { op: 'place', shardId: 'r2', nodeId: 'n2', table: 't1', role: 'replica', sizeGb: 20 },
          ]);
          return res[0].ok === true && res[1].ok === true;
        },
      },
      {
        name: 'smoke3_disk_cap_blocks_place',
        kind: 'smoke',
        check: fn => {
          const nodes = [{ id: 'n1', rackId: 'r1', maxGb: 100 }];
          const res = fn(nodes, [
            { op: 'place', shardId: 's1', nodeId: 'n1', table: 't1', role: 'primary', sizeGb: 50 },
            { op: 'setDiskCap', nodeId: 'n1', maxGb: 30 },
            { op: 'place', shardId: 's2', nodeId: 'n1', table: 't2', role: 'primary', sizeGb: 5 },
          ]);
          return res[2].ok === false;
        },
      },
      {
        name: 'hidden1_direct_primary_replica_exchange_under_soft_disk_cap_and_same_node_noop',
        kind: 'hidden',
        check: fn => {
          // Exchanging ord-p (n1/r1, 50GB) with ord-r (n2/r2, 40GB) while n1 has extra bg(30GB -> total 80GB) and soft cap setDiskCap(n1, 75GB)!
          // After swap: n1 drops from 80GB to 70GB (did NOT increase!), r1 only has ord-r, r2 only has ord-p -> MUST SUCCEED!
          // Same-node swap(ord-r, bg) on n1 -> touchedNodes: []!
          const nodes = [{ id: 'n1', rackId: 'r1', maxGb: 100 }, { id: 'n2', rackId: 'r2', maxGb: 100 }];
          const res = fn(nodes, [
            { op: 'place', shardId: 'ord-p', nodeId: 'n1', table: 'orders', role: 'primary', sizeGb: 50 },
            { op: 'place', shardId: 'bg', nodeId: 'n1', table: 'logs', role: 'primary', sizeGb: 30 },
            { op: 'place', shardId: 'ord-r', nodeId: 'n2', table: 'orders', role: 'replica', sizeGb: 40 },
            { op: 'setDiskCap', nodeId: 'n1', maxGb: 72 },
            { op: 'swap', shardA: 'ord-p', shardB: 'ord-r' },
            { op: 'swap', shardA: 'ord-r', shardB: 'bg' },
          ]);
          return res[4].ok === true && JSON.stringify(res[4].touchedNodes) === '["n1","n2"]' &&
            res[5].ok === true && res[5].touchedNodes.length === 0;
        },
      },
    ],
  },

  // 3. Build DAG critical-path SLA & replaceDep
  {
    id: 'build-dag-retarget',
    fnName: 'runBuildDag',
    contract: [
      '`runBuildDag(tasks, ops)` manages a build pipeline DAG (`tasks`: array of `{ id, durationMs, slaMs }`), returning one result per operation.',
      'Invariants: Dependencies must remain acyclic. A task\'s critical-path `finishMs` equals `durationMs + max(0, ...deps.map(finishMs))`. `setSla(id, slaMs)` updates a task\'s SLA ceiling dynamically without invalidating the existing graph, and no graph mutation (`addDep` or `replaceDep`) may increase any task\'s `finishMs` in the graph to a value above its `slaMs`. Failed mutations leave the graph unchanged.',
      'Operations: `addDep({ taskId, depId }) -> { ok }`, `setSla({ taskId, slaMs }) -> { ok: true }`, `replaceDep({ taskId, oldDepId, newDepId }) -> { ok, finishMs }` (atomically replaces `oldDepId` with `newDepId` in `taskId`\'s dependencies if `oldDepId` is currently a dependency of `taskId`; returns `taskId`\'s post-operation `finishMs`), `query({ taskId }) -> { finishMs }`.',
    ].join('\n'),
    buggyCode: `function runBuildDag(tasks, ops) {
  const dag = new Map();
  for (const t of tasks) {
    dag.set(t.id, { id: t.id, durationMs: t.durationMs, slaMs: t.slaMs, deps: new Set() });
  }
  const out = [];

  function hasPath(startId, goalId) {
    if (startId === goalId) return true;
    const seen = new Set([startId]);
    const q = [startId];
    while (q.length > 0) {
      const cur = dag.get(q.shift());
      for (const d of cur.deps) {
        if (d === goalId) return true;
        if (!seen.has(d)) { seen.add(d); q.push(d); }
      }
    }
    return false;
  }

  function finishTime(id, memo = new Map()) {
    if (memo.has(id)) return memo.get(id);
    const t = dag.get(id);
    let maxDep = 0;
    for (const d of t.deps) maxDep = Math.max(maxDep, finishTime(d, memo));
    const res = t.durationMs + maxDep;
    memo.set(id, res);
    return res;
  }

  for (const op of ops) {
    if (op.op === 'addDep') {
      const t = dag.get(op.taskId), d = dag.get(op.depId);
      if (!t || !d || hasPath(op.depId, op.taskId)) { out.push({ ok: false }); continue; }
      if (t.deps.has(op.depId)) { out.push({ ok: true }); continue; }
      const before = new Map();
      for (const k of dag.keys()) before.set(k, finishTime(k));
      t.deps.add(op.depId);
      const after = new Map();
      let ok = true;
      for (const [k, node] of dag.entries()) {
        const f = finishTime(k, after);
        if (f > before.get(k) && f > node.slaMs) { ok = false; break; }
      }
      if (!ok) { t.deps.delete(op.depId); out.push({ ok: false }); continue; }
      out.push({ ok: true });
    } else if (op.op === 'setSla') {
      const t = dag.get(op.taskId);
      if (t) t.slaMs = op.slaMs;
      out.push({ ok: true });
    } else if (op.op === 'replaceDep') {
      const t = dag.get(op.taskId), nd = dag.get(op.newDepId);
      if (!t || !nd || !t.deps.has(op.oldDepId)) {
        out.push({ ok: false, finishMs: t ? finishTime(op.taskId) : 0 });
        continue;
      }
      if (op.oldDepId !== op.newDepId && hasPath(op.newDepId, op.taskId)) {
        out.push({ ok: false, finishMs: finishTime(op.taskId) });
        continue;
      }
      t.deps.delete(op.oldDepId);
      t.deps.add(op.newDepId);
      if (finishTime(op.taskId) > t.slaMs) {
        t.deps.delete(op.newDepId);
        t.deps.add(op.oldDepId);
        out.push({ ok: false, finishMs: finishTime(op.taskId) });
        continue;
      }
      out.push({ ok: true, finishMs: finishTime(op.taskId) });
    } else if (op.op === 'query') {
      out.push({ finishMs: finishTime(op.taskId) });
    }
  }
  return out;
}`,
    decoyCode: `function runBuildDag(tasks, ops) {
  const dag = new Map();
  for (const t of tasks) dag.set(t.id, { id: t.id, durationMs: t.durationMs, slaMs: t.slaMs, deps: new Set() });
  const out = [];
  function hasPath(startId, goalId) {
    if (startId === goalId) return true;
    const seen = new Set([startId]), q = [startId];
    while (q.length > 0) {
      const cur = dag.get(q.shift());
      for (const d of cur.deps) { if (d === goalId) return true; if (!seen.has(d)) { seen.add(d); q.push(d); } }
    }
    return false;
  }
  function finishTime(id, memo = new Map()) {
    if (memo.has(id)) return memo.get(id);
    const t = dag.get(id);
    let maxDep = 0;
    for (const d of t.deps) maxDep = Math.max(maxDep, finishTime(d, memo));
    const res = t.durationMs + maxDep;
    memo.set(id, res);
    return res;
  }
  for (const op of ops) {
    if (op.op === 'addDep') {
      const t = dag.get(op.taskId), d = dag.get(op.depId);
      if (!t || !d || hasPath(op.depId, op.taskId)) { out.push({ ok: false }); continue; }
      if (t.deps.has(op.depId)) { out.push({ ok: true }); continue; }
      const before = new Map(); for (const k of dag.keys()) before.set(k, finishTime(k));
      t.deps.add(op.depId);
      const after = new Map(); let ok = true;
      for (const [k, node] of dag.entries()) { const f = finishTime(k, after); if (f > before.get(k) && f > node.slaMs) { ok = false; break; } }
      if (!ok) { t.deps.delete(op.depId); out.push({ ok: false }); continue; }
      out.push({ ok: true });
    } else if (op.op === 'setSla') {
      const t = dag.get(op.taskId); if (t) t.slaMs = op.slaMs; out.push({ ok: true });
    } else if (op.op === 'replaceDep') {
      const t = dag.get(op.taskId), nd = dag.get(op.newDepId);
      if (!t || !nd || !t.deps.has(op.oldDepId)) { out.push({ ok: false, finishMs: t ? finishTime(op.taskId) : 0 }); continue; }
      const hadNewAlready = t.deps.has(op.newDepId);
      t.deps.delete(op.oldDepId);
      t.deps.add(op.newDepId);
      // Band-aid: checks f > node.slaMs globally WITHOUT comparing f > before (rejects speedups under tightened setSla!), and rollback deletes newDepId even if newDepId was ALREADY in t.deps!
      let ok = !hasPath(op.newDepId, op.taskId);
      const memo = new Map();
      if (ok) {
        for (const [k, node] of dag.entries()) {
          if (finishTime(k, memo) > node.slaMs) { ok = false; break; }
        }
      }
      if (!ok) {
        if (!hadNewAlready) t.deps.delete(op.newDepId);
        t.deps.add(op.oldDepId);
        out.push({ ok: false, finishMs: finishTime(op.taskId) });
        continue;
      }
      out.push({ ok: true, finishMs: finishTime(op.taskId) });
    } else if (op.op === 'query') {
      out.push({ finishMs: finishTime(op.taskId) });
    }
  }
  return out;
}`,
    oracleCode: `function runBuildDag(tasks, ops) {
  const dag = new Map();
  for (const t of tasks) {
    dag.set(t.id, { id: t.id, durationMs: t.durationMs, slaMs: t.slaMs, deps: new Set() });
  }
  const out = [];

  function hasCycle() {
    const state = new Map();
    function dfs(id) {
      state.set(id, 1);
      for (const d of dag.get(id).deps) {
        const st = state.get(d) || 0;
        if (st === 1 || (st === 0 && dfs(d))) return true;
      }
      state.set(id, 2);
      return false;
    }
    for (const id of dag.keys()) {
      if ((state.get(id) || 0) === 0 && dfs(id)) return true;
    }
    return false;
  }

  function allFinishTimes() {
    const memo = new Map();
    function calc(id) {
      if (memo.has(id)) return memo.get(id);
      const t = dag.get(id);
      let maxDep = 0;
      for (const d of t.deps) maxDep = Math.max(maxDep, calc(d));
      const res = t.durationMs + maxDep;
      memo.set(id, res);
      return res;
    }
    for (const id of dag.keys()) calc(id);
    return memo;
  }

  for (const op of ops) {
    if (op.op === 'addDep') {
      const t = dag.get(op.taskId), d = dag.get(op.depId);
      if (!t || !d) { out.push({ ok: false }); continue; }
      if (t.deps.has(op.depId)) { out.push({ ok: true }); continue; }
      const before = allFinishTimes();
      t.deps.add(op.depId);
      if (hasCycle()) { t.deps.delete(op.depId); out.push({ ok: false }); continue; }
      const after = allFinishTimes();
      let ok = true;
      for (const [k, node] of dag.entries()) {
        if (after.get(k) > before.get(k) && after.get(k) > node.slaMs) { ok = false; break; }
      }
      if (!ok) { t.deps.delete(op.depId); out.push({ ok: false }); continue; }
      out.push({ ok: true });
    } else if (op.op === 'setSla') {
      const t = dag.get(op.taskId);
      if (t) t.slaMs = op.slaMs;
      out.push({ ok: true });
    } else if (op.op === 'replaceDep') {
      const t = dag.get(op.taskId), nd = dag.get(op.newDepId);
      const before = allFinishTimes();
      if (!t || !nd || !t.deps.has(op.oldDepId)) {
        out.push({ ok: false, finishMs: t ? before.get(op.taskId) : 0 });
        continue;
      }
      const snapshot = new Set(t.deps);
      t.deps.delete(op.oldDepId);
      t.deps.add(op.newDepId);
      if (hasCycle()) {
        t.deps = snapshot;
        out.push({ ok: false, finishMs: before.get(op.taskId) });
        continue;
      }
      const after = allFinishTimes();
      let ok = true;
      for (const [k, node] of dag.entries()) {
        if (after.get(k) > before.get(k) && after.get(k) > node.slaMs) { ok = false; break; }
      }
      if (!ok) {
        t.deps = snapshot;
        out.push({ ok: false, finishMs: before.get(op.taskId) });
        continue;
      }
      out.push({ ok: true, finishMs: after.get(op.taskId) });
    } else if (op.op === 'query') {
      out.push({ finishMs: allFinishTimes().get(op.taskId) });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
Tasks: fast(10, sla:100), slow(60, sla:100), compile(20, sla:100), deploy(30, sla:90)
Graph: deploy -> compile -> fast (deploy finishMs = 30 + 20 + 10 = 60 <= 90)
Operation: replaceDep({ taskId: "compile", oldDepId: "fast", newDepId: "slow" })
Observed: { ok: true, finishMs: 80 } (compile=80<=100, YET downstream deploy became 110 > deploy.slaMs=90!)
Expected: { ok: false, finishMs: 30 }`,
    visibleSmokeSummary: [
      'Smoke 1 (Valid replaceDep updates critical path): compile switches fast(10)->mid(30), deploy becomes 80<=90.',
      'Smoke 2 (Cycle rejected on replaceDep): replaceDep creating cycle returns ok:false.',
      'Smoke 3 (setSla blocks addDep that grows finishMs past lowered SLA): setSla(deploy, 50) blocks slower addDep.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_replaceDep_checks_downstream_dependents_sla',
        kind: 'bug',
        check: fn => {
          const tasks = [
            { id: 'fast', durationMs: 10, slaMs: 100 },
            { id: 'slow', durationMs: 60, slaMs: 100 },
            { id: 'compile', durationMs: 20, slaMs: 100 },
            { id: 'deploy', durationMs: 30, slaMs: 90 },
          ];
          const res = fn(tasks, [
            { op: 'addDep', taskId: 'compile', depId: 'fast' },
            { op: 'addDep', taskId: 'deploy', depId: 'compile' },
            { op: 'replaceDep', taskId: 'compile', oldDepId: 'fast', newDepId: 'slow' },
            { op: 'query', taskId: 'deploy' },
          ]);
          return res[2].ok === false && res[3].finishMs === 60;
        },
      },
      {
        name: 'smoke1_valid_replace',
        kind: 'smoke',
        check: fn => {
          const tasks = [
            { id: 'fast', durationMs: 10, slaMs: 100 },
            { id: 'mid', durationMs: 30, slaMs: 100 },
            { id: 'compile', durationMs: 20, slaMs: 100 },
          ];
          const res = fn(tasks, [
            { op: 'addDep', taskId: 'compile', depId: 'fast' },
            { op: 'replaceDep', taskId: 'compile', oldDepId: 'fast', newDepId: 'mid' },
          ]);
          return res[1].ok === true && res[1].finishMs === 50;
        },
      },
      {
        name: 'smoke2_cycle_rejected',
        kind: 'smoke',
        check: fn => {
          const tasks = [{ id: 'a', durationMs: 10, slaMs: 100 }, { id: 'b', durationMs: 10, slaMs: 100 }];
          const res = fn(tasks, [
            { op: 'addDep', taskId: 'a', depId: 'b' },
            { op: 'replaceDep', taskId: 'a', oldDepId: 'b', newDepId: 'a' },
          ]);
          return res[1].ok === false;
        },
      },
      {
        name: 'smoke3_tightened_sla_blocks_growth',
        kind: 'smoke',
        check: fn => {
          const tasks = [{ id: 'a', durationMs: 40, slaMs: 100 }, { id: 'b', durationMs: 30, slaMs: 100 }];
          const res = fn(tasks, [
            { op: 'setSla', taskId: 'a', slaMs: 30 },
            { op: 'addDep', taskId: 'a', depId: 'b' },
          ]);
          return res[1].ok === false;
        },
      },
      {
        name: 'hidden1_speedup_replaceDep_allowed_under_tightened_sla_and_cycle_checked_AFTER_removing_oldDep',
        kind: 'hidden',
        check: fn => {
          // 1. deploy -> compile -> slow(60) => deploy=110. setSla(deploy, 95) (soft SLA: 110 > 95!).
          //    replaceDep(compile, slow(60) -> mid(45)) REDUCES deploy from 110 to 95 ( wait: even to 100, 100 < 110 -> did NOT increase!) -> MUST SUCCEED!
          // 2. Also: what if a -> b, and we call replaceDep(a, oldDep: b, newDep: c) where b -> a did NOT exist, vs b depends on c? Even cooler:
          //    Suppose a -> b -> c -> d? Wait: if a -> b, and b has NO path to a, except through oldDepId! (e.g. replaceDep(a, oldDep: b, newDep: b) self-replace!)
          const tasks = [
            { id: 'slow', durationMs: 60, slaMs: 200 },
            { id: 'mid', durationMs: 50, slaMs: 200 },
            { id: 'compile', durationMs: 20, slaMs: 200 },
            { id: 'deploy', durationMs: 30, slaMs: 200 },
          ];
          const res = fn(tasks, [
            { op: 'addDep', taskId: 'compile', depId: 'slow' },
            { op: 'addDep', taskId: 'deploy', depId: 'compile' },
            { op: 'setSla', taskId: 'deploy', slaMs: 95 },
            { op: 'replaceDep', taskId: 'compile', oldDepId: 'slow', newDepId: 'mid' }, // deploy drops 110 -> 100 (still > 95, did NOT increase!)
            { op: 'replaceDep', taskId: 'compile', oldDepId: 'mid', newDepId: 'mid' },  // no-op self-replace -> delta 0!
            { op: 'query', taskId: 'deploy' },
          ]);
          return res[3].ok === true && res[4].ok === true && res[5].finishMs === 100;
        },
      },
    ],
  },

  // 4. Payment escrow hold capture with over-capture & soft credit floor
  {
    id: 'escrow-hold-capture',
    fnName: 'runEscrowWallet',
    contract: [
      '`runEscrowWallet(accounts, ops)` manages payment accounts with authorization holds and partial/overage captures (`accounts`: array of `{ id, balance, floor }`), returning one result per operation.',
      'Invariants: An account\'s `locked` balance is the sum of `remaining` across its open holds, and its `available` balance is `balance - locked - floor`. `setFloor(id, floor)` updates `floor` dynamically without cancelling existing holds, and no operation may decrease any account\'s `available` balance to a value below `0`.',
      'Operations: `authorize({ holdId, accountId, amount }) -> { ok }` (opens hold with `remaining = amount`), `capture({ holdId, toAccountId, amount, closeHold }) -> { ok }` (transfers `amount > 0` from the hold\'s account to `toAccountId`; consumes `Math.min(hold.remaining, amount)` of `hold.remaining`, and if `closeHold === true` releases any unconsumed remainder of `hold.remaining` and closes the hold, or closes automatically if `hold.remaining` reaches 0), `voidHold({ holdId }) -> { ok }`, `setFloor({ accountId, floor }) -> { ok: true }`, `summary({ accountId }) -> { balance, locked, available }`.',
    ].join('\n'),
    buggyCode: `function runEscrowWallet(accounts, ops) {
  const accts = new Map();
  for (const a of accounts) {
    accts.set(a.id, { id: a.id, balance: a.balance, floor: a.floor, locked: 0 });
  }
  const holds = new Map();
  const out = [];

  function availableOf(a) {
    return a.balance - a.locked - a.floor;
  }

  for (const op of ops) {
    if (op.op === 'authorize') {
      const a = accts.get(op.accountId);
      if (!a || holds.has(op.holdId) || op.amount <= 0 || availableOf(a) - op.amount < 0) {
        out.push({ ok: false });
        continue;
      }
      a.locked += op.amount;
      holds.set(op.holdId, { holdId: op.holdId, accountId: a.id, remaining: op.amount, open: true });
      out.push({ ok: true });
    } else if (op.op === 'capture') {
      const h = holds.get(op.holdId);
      const dst = accts.get(op.toAccountId);
      if (!h || !h.open || !dst || op.amount <= 0) {
        out.push({ ok: false });
        continue;
      }
      const src = accts.get(h.accountId);
      const usedHold = Math.min(h.remaining, op.amount);
      h.remaining -= usedHold;
      src.locked -= usedHold;
      if (op.closeHold || h.remaining === 0) {
        src.locked -= h.remaining;
        h.remaining = 0;
        h.open = false;
      }
      src.balance -= op.amount;
      dst.balance += op.amount;
      out.push({ ok: true });
    } else if (op.op === 'voidHold') {
      const h = holds.get(op.holdId);
      if (!h || !h.open) { out.push({ ok: false }); continue; }
      accts.get(h.accountId).locked -= h.remaining;
      h.remaining = 0;
      h.open = false;
      out.push({ ok: true });
    } else if (op.op === 'setFloor') {
      const a = accts.get(op.accountId);
      if (a) a.floor = op.floor;
      out.push({ ok: true });
    } else if (op.op === 'summary') {
      const a = accts.get(op.accountId);
      out.push({ balance: a.balance, locked: a.locked, available: availableOf(a) });
    }
  }
  return out;
}`,
    decoyCode: `function runEscrowWallet(accounts, ops) {
  const accts = new Map();
  for (const a of accounts) accts.set(a.id, { id: a.id, balance: a.balance, floor: a.floor, locked: 0 });
  const holds = new Map();
  const out = [];
  function availableOf(a) { return a.balance - a.locked - a.floor; }
  for (const op of ops) {
    if (op.op === 'authorize') {
      const a = accts.get(op.accountId);
      if (!a || holds.has(op.holdId) || op.amount <= 0 || availableOf(a) - op.amount < 0) { out.push({ ok: false }); continue; }
      a.locked += op.amount;
      holds.set(op.holdId, { holdId: op.holdId, accountId: a.id, remaining: op.amount, open: true });
      out.push({ ok: true });
    } else if (op.op === 'capture') {
      const h = holds.get(op.holdId), dst = accts.get(op.toAccountId);
      if (!h || !h.open || !dst || op.amount <= 0) { out.push({ ok: false }); continue; }
      const src = accts.get(h.accountId);
      const released = op.closeHold ? h.remaining : Math.min(h.remaining, op.amount);
      // Band-aid: requires post-capture available >= 0 unconditionally (blocks capturing an ALREADY-RESERVED hold after setFloor raised floor!)
      if (src.balance - op.amount - (src.locked - released) - src.floor < 0) {
        out.push({ ok: false });
        continue;
      }
      src.locked -= released;
      h.remaining -= Math.min(h.remaining, op.amount);
      if (op.closeHold || h.remaining === 0) { h.remaining = 0; h.open = false; }
      src.balance -= op.amount;
      dst.balance += op.amount;
      out.push({ ok: true });
    } else if (op.op === 'voidHold') {
      const h = holds.get(op.holdId);
      if (!h || !h.open) { out.push({ ok: false }); continue; }
      accts.get(h.accountId).locked -= h.remaining; h.remaining = 0; h.open = false; out.push({ ok: true });
    } else if (op.op === 'setFloor') {
      const a = accts.get(op.accountId); if (a) a.floor = op.floor; out.push({ ok: true });
    } else if (op.op === 'summary') {
      const a = accts.get(op.accountId); out.push({ balance: a.balance, locked: a.locked, available: availableOf(a) });
    }
  }
  return out;
}`,
    oracleCode: `function runEscrowWallet(accounts, ops) {
  const accts = new Map();
  for (const a of accounts) {
    accts.set(a.id, { id: a.id, balance: a.balance, floor: a.floor, locked: 0 });
  }
  const holds = new Map();
  const out = [];

  function availableOf(a) {
    return a.balance - a.locked - a.floor;
  }

  for (const op of ops) {
    if (op.op === 'authorize') {
      const a = accts.get(op.accountId);
      if (!a || holds.has(op.holdId) || op.amount <= 0) { out.push({ ok: false }); continue; }
      const before = availableOf(a);
      const after = before - op.amount;
      if (after < before && after < 0) { out.push({ ok: false }); continue; }
      a.locked += op.amount;
      holds.set(op.holdId, { holdId: op.holdId, accountId: a.id, remaining: op.amount, open: true });
      out.push({ ok: true });
    } else if (op.op === 'capture') {
      const h = holds.get(op.holdId);
      const dst = accts.get(op.toAccountId);
      if (!h || !h.open || !dst || op.amount <= 0) { out.push({ ok: false }); continue; }
      const src = accts.get(h.accountId);
      const beforeAvail = availableOf(src);
      const releasedLock = op.closeHold ? h.remaining : Math.min(h.remaining, op.amount);
      const sameAcct = src.id === dst.id;
      const nextBalance = sameAcct ? src.balance : src.balance - op.amount;
      const nextLocked = src.locked - releasedLock;
      const afterAvail = nextBalance - nextLocked - src.floor;
      if (afterAvail < beforeAvail && afterAvail < 0) {
        out.push({ ok: false });
        continue;
      }
      src.locked = nextLocked;
      if (!sameAcct) {
        src.balance -= op.amount;
        dst.balance += op.amount;
      }
      if (op.closeHold || op.amount >= h.remaining) {
        h.remaining = 0;
        h.open = false;
      } else {
        h.remaining -= op.amount;
      }
      out.push({ ok: true });
    } else if (op.op === 'voidHold') {
      const h = holds.get(op.holdId);
      if (!h || !h.open) { out.push({ ok: false }); continue; }
      accts.get(h.accountId).locked -= h.remaining;
      h.remaining = 0;
      h.open = false;
      out.push({ ok: true });
    } else if (op.op === 'setFloor') {
      const a = accts.get(op.accountId);
      if (a) a.floor = op.floor;
      out.push({ ok: true });
    } else if (op.op === 'summary') {
      const a = accts.get(op.accountId);
      out.push({ balance: a.balance, locked: a.locked, available: availableOf(a) });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
Accounts: buyer(balance:100, floor:0), merchant(balance:0, floor:0)
Operations:
  1. authorize({ holdId: "h1", accountId: "buyer", amount: 80 })
  2. capture({ holdId: "h1", toAccountId: "merchant", amount: 115, closeHold: true }) // over-capture exceeds buyer funds!
  3. summary({ accountId: "buyer" })
Observed step 2-3: [{ ok: true }, { balance: -15, locked: 0, available: -15 }]
Expected step 2-3: [{ ok: false }, { balance: 100, locked: 80, available: 20 }]`,
    visibleSmokeSummary: [
      'Smoke 1 (Partial capture keeps remaining hold open): hold 80, capture 30(closeHold:false) -> balance:70, locked:50, available:20.',
      'Smoke 2 (Final partial capture releases unused hold): hold 80, capture 50(closeHold:true) -> balance:50, locked:0, available:50.',
      'Smoke 3 (Valid tip over-capture within available funds): balance:100, hold 80, capture 95(closeHold:true) -> balance:5, available:5.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_overcapture_past_floor_rejected',
        kind: 'bug',
        check: fn => {
          const res = fn([{ id: 'buyer', balance: 100, floor: 0 }, { id: 'merchant', balance: 0, floor: 0 }], [
            { op: 'authorize', holdId: 'h1', accountId: 'buyer', amount: 80 },
            { op: 'capture', holdId: 'h1', toAccountId: 'merchant', amount: 115, closeHold: true },
            { op: 'summary', accountId: 'buyer' },
          ]);
          return res[1].ok === false && res[2].balance === 100 && res[2].locked === 80;
        },
      },
      {
        name: 'smoke1_partial_capture',
        kind: 'smoke',
        check: fn => {
          const res = fn([{ id: 'b', balance: 100, floor: 0 }, { id: 'm', balance: 0, floor: 0 }], [
            { op: 'authorize', holdId: 'h1', accountId: 'b', amount: 80 },
            { op: 'capture', holdId: 'h1', toAccountId: 'm', amount: 30, closeHold: false },
            { op: 'summary', accountId: 'b' },
          ]);
          return res[1].ok === true && res[2].balance === 70 && res[2].locked === 50;
        },
      },
      {
        name: 'smoke2_final_partial_releases_remainder',
        kind: 'smoke',
        check: fn => {
          const res = fn([{ id: 'b', balance: 100, floor: 0 }, { id: 'm', balance: 0, floor: 0 }], [
            { op: 'authorize', holdId: 'h1', accountId: 'b', amount: 80 },
            { op: 'capture', holdId: 'h1', toAccountId: 'm', amount: 50, closeHold: true },
            { op: 'summary', accountId: 'b' },
          ]);
          return res[1].ok === true && res[2].balance === 50 && res[2].locked === 0 && res[2].available === 50;
        },
      },
      {
        name: 'smoke3_valid_overcapture_within_available',
        kind: 'smoke',
        check: fn => {
          const res = fn([{ id: 'b', balance: 100, floor: 0 }, { id: 'm', balance: 0, floor: 0 }], [
            { op: 'authorize', holdId: 'h1', accountId: 'b', amount: 80 },
            { op: 'capture', holdId: 'h1', toAccountId: 'm', amount: 95, closeHold: true },
            { op: 'summary', accountId: 'b' },
          ]);
          return res[1].ok === true && res[2].balance === 5;
        },
      },
      {
        name: 'hidden1_capturing_already_reserved_hold_after_setFloor_freeze_does_not_decrease_available',
        kind: 'hidden',
        check: fn => {
          // buyer has 100, floor 0. authorize 80 (available=20).
          // Risk engine sets floor=50 -> available is now 100 - 80 - 50 = -30!
          // Capturing 60 (with closeHold:false) leaves balance=40, locked=20, available = 40 - 20 - 50 = -30 (unchanged, did NOT decrease!) -> MUST SUCCEED!
          // Capturing remaining 10 (with closeHold:true) releases extra 10 lock -> available improves from -30 to -20 -> MUST SUCCEED!
          const res = fn([{ id: 'b', balance: 100, floor: 0 }, { id: 'm', balance: 0, floor: 0 }], [
            { op: 'authorize', holdId: 'h1', accountId: 'b', amount: 80 },
            { op: 'setFloor', accountId: 'b', floor: 50 },
            { op: 'capture', holdId: 'h1', toAccountId: 'm', amount: 60, closeHold: false },
            { op: 'capture', holdId: 'h1', toAccountId: 'm', amount: 10, closeHold: true },
            { op: 'summary', accountId: 'b' },
          ]);
          return res[2].ok === true && res[3].ok === true && res[4].balance === 30 && res[4].locked === 0 && res[4].available === -20;
        },
      },
    ],
  },

  // 5. Bidirectional service-endpoint registry with force-takeover & group soft caps
  {
    id: 'bimap-endpoint-takeover',
    fnName: 'runEndpointRegistry',
    contract: [
      '`runEndpointRegistry(groupCaps, ops)` maintains a 1-to-1 bidirectional binding between `serviceId` and `endpoint` (`Record<groupId, number>` initial `groupCaps`), returning one result per operation.',
      'Invariants: Every bound service owns a unique `endpoint` and belongs to one `groupId`, and `service <-> endpoint` plus per-group service sets stay strictly symmetric. `setGroupCap(groupId, cap)` updates a group\'s ceiling dynamically without unbinding active services, and no operation may increase any group\'s bound service count to a value exceeding its `cap`.',
      'Operations: `bind({ serviceId, endpoint, groupId }) -> { ok }` (fails if `serviceId` or `endpoint` is already bound, `groupId` unknown, or group would exceed `cap`), `unbind({ serviceId }) -> { ok }`, `setGroupCap({ groupId, cap }) -> { ok: true }`, `migrate({ serviceId, endpoint, groupId, takeover }) -> { ok, displacedService: string | null }` (moves an already-bound `serviceId` to `endpoint` and `groupId`; if `endpoint` is held by another service, fails when `!takeover`, or atomically unbinds that other service when `takeover === true` and reports its ID in `displacedService`), `lookupEndpoint({ endpoint }) -> { serviceId: string | null }`, `groupCount({ groupId }) -> { count }`.',
    ].join('\n'),
    buggyCode: `function runEndpointRegistry(groupCaps, ops) {
  const groups = new Map();
  for (const [g, cap] of Object.entries(groupCaps)) {
    groups.set(g, { cap, services: new Set() });
  }
  const svcToRec = new Map();
  const epToSvc = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'bind') {
      const g = groups.get(op.groupId);
      if (!g || svcToRec.has(op.serviceId) || epToSvc.has(op.endpoint) || g.services.size + 1 > g.cap) {
        out.push({ ok: false });
        continue;
      }
      svcToRec.set(op.serviceId, { endpoint: op.endpoint, groupId: op.groupId });
      epToSvc.set(op.endpoint, op.serviceId);
      g.services.add(op.serviceId);
      out.push({ ok: true });
    } else if (op.op === 'unbind') {
      const rec = svcToRec.get(op.serviceId);
      if (!rec) { out.push({ ok: false }); continue; }
      svcToRec.delete(op.serviceId);
      epToSvc.delete(rec.endpoint);
      groups.get(rec.groupId).services.delete(op.serviceId);
      out.push({ ok: true });
    } else if (op.op === 'setGroupCap') {
      const g = groups.get(op.groupId);
      if (g) g.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'migrate') {
      const rec = svcToRec.get(op.serviceId);
      const targetGroup = groups.get(op.groupId);
      if (!rec || !targetGroup) { out.push({ ok: false, displacedService: null }); continue; }
      const holder = epToSvc.get(op.endpoint);
      if (holder && holder !== op.serviceId && !op.takeover) {
        out.push({ ok: false, displacedService: null });
        continue;
      }
      if (op.groupId !== rec.groupId && targetGroup.services.size + 1 > targetGroup.cap) {
        out.push({ ok: false, displacedService: null });
        continue;
      }
      epToSvc.delete(rec.endpoint);
      groups.get(rec.groupId).services.delete(op.serviceId);
      rec.endpoint = op.endpoint;
      rec.groupId = op.groupId;
      epToSvc.set(op.endpoint, op.serviceId);
      targetGroup.services.add(op.serviceId);
      out.push({ ok: true, displacedService: holder && holder !== op.serviceId ? holder : null });
    } else if (op.op === 'lookupEndpoint') {
      out.push({ serviceId: epToSvc.get(op.endpoint) ?? null });
    } else if (op.op === 'groupCount') {
      out.push({ count: groups.get(op.groupId).services.size });
    }
  }
  return out;
}`,
    decoyCode: `function runEndpointRegistry(groupCaps, ops) {
  const groups = new Map();
  for (const [g, cap] of Object.entries(groupCaps)) groups.set(g, { cap, services: new Set() });
  const svcToRec = new Map(), epToSvc = new Map(), out = [];
  for (const op of ops) {
    if (op.op === 'bind') {
      const g = groups.get(op.groupId);
      if (!g || svcToRec.has(op.serviceId) || epToSvc.has(op.endpoint) || g.services.size + 1 > g.cap) { out.push({ ok: false }); continue; }
      svcToRec.set(op.serviceId, { endpoint: op.endpoint, groupId: op.groupId });
      epToSvc.set(op.endpoint, op.serviceId); g.services.add(op.serviceId); out.push({ ok: true });
    } else if (op.op === 'unbind') {
      const rec = svcToRec.get(op.serviceId);
      if (!rec) { out.push({ ok: false }); continue; }
      svcToRec.delete(op.serviceId); epToSvc.delete(rec.endpoint); groups.get(rec.groupId).services.delete(op.serviceId);
      out.push({ ok: true });
    } else if (op.op === 'setGroupCap') {
      const g = groups.get(op.groupId); if (g) g.cap = op.cap; out.push({ ok: true });
    } else if (op.op === 'migrate') {
      const rec = svcToRec.get(op.serviceId), targetGroup = groups.get(op.groupId);
      if (!rec || !targetGroup) { out.push({ ok: false, displacedService: null }); continue; }
      const holder = epToSvc.get(op.endpoint);
      if (holder && holder !== op.serviceId && !op.takeover) { out.push({ ok: false, displacedService: null }); continue; }
      // Band-aid: checks targetGroup.services.size + 1 > targetGroup.cap when groupId !== rec.groupId WITHOUT subtracting displaced holder when holder WAS IN targetGroup!
      if (op.groupId !== rec.groupId && targetGroup.services.size + 1 > targetGroup.cap) {
        out.push({ ok: false, displacedService: null }); continue;
      }
      let displaced = null;
      if (holder && holder !== op.serviceId) {
        displaced = holder;
        const hRec = svcToRec.get(holder);
        svcToRec.delete(holder);
        groups.get(hRec.groupId).services.delete(holder);
      }
      epToSvc.delete(rec.endpoint);
      groups.get(rec.groupId).services.delete(op.serviceId);
      rec.endpoint = op.endpoint; rec.groupId = op.groupId;
      epToSvc.set(op.endpoint, op.serviceId);
      targetGroup.services.add(op.serviceId);
      out.push({ ok: true, displacedService: displaced });
    } else if (op.op === 'lookupEndpoint') {
      out.push({ serviceId: epToSvc.get(op.endpoint) ?? null });
    } else if (op.op === 'groupCount') {
      out.push({ count: groups.get(op.groupId).services.size });
    }
  }
  return out;
}`,
    oracleCode: `function runEndpointRegistry(groupCaps, ops) {
  const groups = new Map();
  for (const [g, cap] of Object.entries(groupCaps)) {
    groups.set(g, { cap, services: new Set() });
  }
  const svcToRec = new Map();
  const epToSvc = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'bind') {
      const g = groups.get(op.groupId);
      if (!g || svcToRec.has(op.serviceId) || epToSvc.has(op.endpoint) || g.services.size + 1 > g.cap) {
        out.push({ ok: false });
        continue;
      }
      svcToRec.set(op.serviceId, { endpoint: op.endpoint, groupId: op.groupId });
      epToSvc.set(op.endpoint, op.serviceId);
      g.services.add(op.serviceId);
      out.push({ ok: true });
    } else if (op.op === 'unbind') {
      const rec = svcToRec.get(op.serviceId);
      if (!rec) { out.push({ ok: false }); continue; }
      svcToRec.delete(op.serviceId);
      epToSvc.delete(rec.endpoint);
      groups.get(rec.groupId).services.delete(op.serviceId);
      out.push({ ok: true });
    } else if (op.op === 'setGroupCap') {
      const g = groups.get(op.groupId);
      if (g) g.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'migrate') {
      const rec = svcToRec.get(op.serviceId);
      const targetGroup = groups.get(op.groupId);
      if (!rec || !targetGroup) { out.push({ ok: false, displacedService: null }); continue; }
      const holder = epToSvc.get(op.endpoint);
      const displaced = holder && holder !== op.serviceId ? holder : null;
      if (displaced && !op.takeover) {
        out.push({ ok: false, displacedService: null });
        continue;
      }
      const displacedRec = displaced ? svcToRec.get(displaced) : null;
      let targetDelta = 0;
      if (rec.groupId !== op.groupId) targetDelta += 1;
      if (displacedRec && displacedRec.groupId === op.groupId) targetDelta -= 1;
      const nextTargetSize = targetGroup.services.size + targetDelta;
      if (targetDelta > 0 && nextTargetSize > targetGroup.cap) {
        out.push({ ok: false, displacedService: null });
        continue;
      }
      if (displaced) {
        svcToRec.delete(displaced);
        epToSvc.delete(displacedRec.endpoint);
        groups.get(displacedRec.groupId).services.delete(displaced);
      }
      epToSvc.delete(rec.endpoint);
      groups.get(rec.groupId).services.delete(op.serviceId);
      rec.endpoint = op.endpoint;
      rec.groupId = op.groupId;
      epToSvc.set(op.endpoint, op.serviceId);
      targetGroup.services.add(op.serviceId);
      out.push({ ok: true, displacedService: displaced });
    } else if (op.op === 'lookupEndpoint') {
      out.push({ serviceId: epToSvc.get(op.endpoint) ?? null });
    } else if (op.op === 'groupCount') {
      out.push({ count: groups.get(op.groupId).services.size });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
groupCaps = { core: 5 }
Operations:
  1. bind({ serviceId: "s1", endpoint: "10.0.0.1:80", groupId: "core" })
  2. bind({ serviceId: "s2", endpoint: "10.0.0.2:80", groupId: "core" })
  3. migrate({ serviceId: "s1", endpoint: "10.0.0.2:80", groupId: "core", takeover: true })
  4. groupCount({ groupId: "core" })
  5. unbind({ serviceId: "s2" })
Observed step 4-5: [{ count: 2 }, { ok: true }] (displaced "s2" remained ghost-registered in svcToRec and "core", and unbinding s2 then deleted s1's taken-over endpoint!)
Expected step 4-5: [{ count: 1 }, { ok: false }]`,
    visibleSmokeSummary: [
      'Smoke 1 (Takeover false prevents collision): migrate(s1 -> s2 endpoint, takeover:false) -> ok:false.',
      'Smoke 2 (Migrate to free endpoint frees old endpoint): s1 moves ep1->ep3, lookupEndpoint(ep1)===null.',
      'Smoke 3 (setGroupCap blocks net group growth): cap lowered below size blocks new bind.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_takeover_cleans_up_displaced_service_completely',
        kind: 'bug',
        check: fn => {
          const res = fn({ core: 5 }, [
            { op: 'bind', serviceId: 's1', endpoint: 'ep1', groupId: 'core' },
            { op: 'bind', serviceId: 's2', endpoint: 'ep2', groupId: 'core' },
            { op: 'migrate', serviceId: 's1', endpoint: 'ep2', groupId: 'core', takeover: true },
            { op: 'groupCount', groupId: 'core' },
            { op: 'unbind', serviceId: 's2' },
            { op: 'lookupEndpoint', endpoint: 'ep2' },
          ]);
          return res[2].ok === true && res[2].displacedService === 's2' &&
            res[3].count === 1 && res[4].ok === false && res[5].serviceId === 's1';
        },
      },
      {
        name: 'smoke1_no_takeover_blocks',
        kind: 'smoke',
        check: fn => {
          const res = fn({ core: 5 }, [
            { op: 'bind', serviceId: 's1', endpoint: 'ep1', groupId: 'core' },
            { op: 'bind', serviceId: 's2', endpoint: 'ep2', groupId: 'core' },
            { op: 'migrate', serviceId: 's1', endpoint: 'ep2', groupId: 'core', takeover: false },
          ]);
          return res[2].ok === false;
        },
      },
      {
        name: 'smoke2_migrate_frees_old',
        kind: 'smoke',
        check: fn => {
          const res = fn({ core: 5 }, [
            { op: 'bind', serviceId: 's1', endpoint: 'ep1', groupId: 'core' },
            { op: 'migrate', serviceId: 's1', endpoint: 'ep3', groupId: 'core', takeover: false },
            { op: 'lookupEndpoint', endpoint: 'ep1' },
          ]);
          return res[1].ok === true && res[2].serviceId === null;
        },
      },
      {
        name: 'smoke3_soft_cap_blocks_bind',
        kind: 'smoke',
        check: fn => {
          const res = fn({ core: 5 }, [
            { op: 'bind', serviceId: 's1', endpoint: 'ep1', groupId: 'core' },
            { op: 'setGroupCap', groupId: 'core', cap: 0 },
            { op: 'bind', serviceId: 's2', endpoint: 'ep2', groupId: 'core' },
          ]);
          return res[2].ok === false;
        },
      },
      {
        name: 'hidden1_cross_group_takeover_into_full_or_soft_capped_group_where_displaced_victim_frees_the_slot',
        kind: 'hidden',
        check: fn => {
          // edge has cap=1 (or soft-capped at 1 with s2+s3=2!), s1 in core takes over s2's endpoint AND moves into edge!
          // Net change in edge size is -1 (s2 leaves) + 1 (s1 enters) = 0 -> MUST SUCCEED!
          const res = fn({ core: 5, edge: 2 }, [
            { op: 'bind', serviceId: 's1', endpoint: 'ep1', groupId: 'core' },
            { op: 'bind', serviceId: 's2', endpoint: 'ep2', groupId: 'edge' },
            { op: 'bind', serviceId: 's3', endpoint: 'ep3', groupId: 'edge' },
            { op: 'setGroupCap', groupId: 'edge', cap: 1 },
            { op: 'migrate', serviceId: 's1', endpoint: 'ep2', groupId: 'edge', takeover: true },
            { op: 'groupCount', groupId: 'edge' },
          ]);
          return res[4].ok === true && res[4].displacedService === 's2' && res[5].count === 2;
        },
      },
    ],
  },
];
