import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { assignments } from '../../trials/paired.mjs';
import {
  TASKS,
  TASK_BY_ID,
  VALID_CLAUSES,
  readTrialJson,
  directPrompt,
  doubleDirectCall1Prompt,
  doubleDirectCall2Prompt,
  backTranslateCall1Prompt,
  backTranslateCall2Prompt,
  sanitizeAuditDraft,
  sanitizeBackTranslation,
  gradeVerdict,
} from './fixtures.mjs';
import {
  compileModuleFn,
  deepFreeze,
  oracleLeasePool,
  oracleRateWindow,
  oracleConfigCascade,
  oracleOrderBook,
  oracleEventDedup,
  oracleRollupTree,
} from './oracles.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const normJson = (v) => JSON.parse(JSON.stringify(v));

// 1. Validate plan & schedule
const plan = readTrialJson('plan');
checkPlan(plan);
const schedule = assignments(plan);
assert.equal(schedule.planHash, digest(plan));
assert.equal(schedule.jobs.length, 4 * 12 * 3);
assert.deepEqual(
  TASKS.map((t) => t.id),
  plan.tasks
);
assert.equal(TASKS.filter((t) => t.expected.verdict === 'accept').length, 6);
assert.equal(TASKS.filter((t) => t.expected.verdict === 'reject').length, 6);

// 2. Verify epistemic blinding of backTranslateCall1Prompt and label hygiene of all prompts
for (const task of TASKS) {
  const blindPrompt = backTranslateCall1Prompt(task);
  assert.ok(blindPrompt.includes(task.code), `Blind prompt missing code for ${task.id}`);
  assert.ok(!blindPrompt.includes('Behavioral contract clauses'), `Blind prompt leaked spec section for ${task.id}`);
  assert.ok(!blindPrompt.includes('Input domain guarantees'), `Blind prompt leaked domain section for ${task.id}`);
  for (const c of VALID_CLAUSES) {
    assert.ok(!new RegExp(`\\b${c}\\b`).test(blindPrompt), `Blind prompt leaked clause label ${c} on ${task.id}`);
  }

  const allPrompts = [
    directPrompt(task),
    doubleDirectCall1Prompt(task),
    doubleDirectCall2Prompt(task, sanitizeAuditDraft({ verdict: 'accept', clause: null })),
    blindPrompt,
    backTranslateCall2Prompt(task, sanitizeBackTranslation({ entryFunction: task.entryFn })),
  ];
  for (const p of allPrompts) {
    assert.ok(!p.includes(task.id), `Prompt leaked task ID ${task.id}`);
  }
}

// 3. Verify gradeVerdict semantics
assert.deepEqual(gradeVerdict({ verdict: 'accept', clause: null }, '{"verdict":"accept","clause":null}', false), {
  mark: 'P',
  verdict: 'accept',
  clause: null,
  errorKind: null,
});
assert.deepEqual(gradeVerdict({ verdict: 'accept', clause: null }, '{"verdict":"reject","clause":"C3"}', false), {
  mark: 'F',
  verdict: 'reject',
  clause: 'C3',
  errorKind: 'false_reject',
});
assert.deepEqual(gradeVerdict({ verdict: 'reject', clause: 'C3' }, '{"verdict":"accept","clause":null}', false), {
  mark: 'F',
  verdict: 'accept',
  clause: null,
  errorKind: 'false_accept',
});
assert.deepEqual(gradeVerdict({ verdict: 'reject', clause: 'C3' }, '{"verdict":"reject","clause":"C4"}', false), {
  mark: 'F',
  verdict: 'reject',
  clause: 'C4',
  errorKind: 'wrong_clause',
});
assert.deepEqual(gradeVerdict({ verdict: 'reject', clause: 'C3' }, '{"verdict":"reject","clause":"C3"}', false), {
  mark: 'P',
  verdict: 'reject',
  clause: 'C3',
  errorKind: null,
});
assert.equal(gradeVerdict({ verdict: 'accept', clause: null }, '{"verdict":"accept","clause":"C1"}', false).mark, 'I');
assert.equal(gradeVerdict({ verdict: 'accept', clause: null }, '{"verdict":"reject","clause":null}', false).mark, 'I');
assert.equal(gradeVerdict({ verdict: 'accept', clause: null }, 'not-json', false).mark, 'I');
assert.equal(gradeVerdict({ verdict: 'accept', clause: null }, '{"verdict":"accept","clause":null}', true).mark, 'C');

// 4. Exhaustive Node vm execution verification for all 6 domains (12 modules)
function verifyLeasePool() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('lease-pool-bug').code, 'manageLeasePool');
  const fnOk = compileModuleFn(TASK_BY_ID.get('lease-pool-ok').code, 'manageLeasePool');
  const rand = makeRng(1001);
  const groups = ['alpha', '  ALPHA ', 'beta', ' Beta '];
  const owners = ['w1', ' W1 ', 'w2', 'w3', 'w4'];
  let hits = 0;

  for (let t = 0; t < 300; t += 1) {
    const cfg = { maxSlots: 1 + Math.floor(rand() * 3) };
    let at = 0;
    const cmds = Array.from({ length: 18 }, () => {
      at += Math.floor(rand() * 15);
      const group = groups[Math.floor(rand() * groups.length)];
      const owner = owners[Math.floor(rand() * owners.length)];
      const r = rand();
      if (r < 0.58) return { op: 'acquire', group, owner, at, ttlMs: 5 + Math.floor(rand() * 40) };
      if (r < 0.78) return { op: 'release', group, owner, at };
      if (r < 0.90) return { op: 'drain_group', group, at };
      return { op: 'reopen_group', group, at };
    });

    const clean = oracleLeasePool(cfg, cmds, { bugC3CapacityBeforeOwnerCheck: false });
    const buggy = oracleLeasePool(cfg, cmds, { bugC3CapacityBeforeOwnerCheck: true });
    const frozenCfg = deepFreeze( structuredClone(cfg) );
    const frozenCmds = deepFreeze( structuredClone(cmds) );

    const outOk = normJson(fnOk(frozenCfg, frozenCmds));
    const outBug = normJson(fnBug(frozenCfg, frozenCmds));
    assert.deepEqual(outOk, clean, `lease-pool-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `lease-pool-bug deviated from C3 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 40, `Expected lease-pool C3 bug hits, got ${hits}`);
}

function verifyRateWindow() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('rate-window-bug').code, 'evaluateRateBatch');
  const fnOk = compileModuleFn(TASK_BY_ID.get('rate-window-ok').code, 'evaluateRateBatch');
  const rand = makeRng(2002);
  const tenants = ['acme', ' ACME ', 'globex'];
  let hits = 0;

  for (let t = 0; t < 300; t += 1) {
    const policy = {
      windowMs: 15 + Math.floor(rand() * 40),
      maxWeight: 50 + Math.floor(rand() * 150),
      burstLimit: 30 + Math.floor(rand() * 100),
    };
    let at = 0;
    let txSeq = 1;
    const seenTxs = ['unknown_tx'];
    const events = Array.from({ length: 22 }, () => {
      at += Math.floor(rand() * 18);
      const tenant = tenants[Math.floor(rand() * tenants.length)];
      const r = rand();
      if (r < 0.55) {
        const txId = `tx_${t}_${txSeq}`;
        txSeq += 1;
        seenTxs.push(txId);
        return { op: 'charge', tenant, txId, weight: 5 + Math.floor(rand() * 70), at };
      }
      if (r < 0.88) {
        const txId = seenTxs[Math.floor(rand() * seenTxs.length)];
        return { op: 'refund', tenant, txId, weight: 5 + Math.floor(rand() * 50), at };
      }
      return { op: 'peek', tenant, at };
    });

    const clean = oracleRateWindow(policy, events, { bugC4DeleteAgedTxFromIndex: false });
    const buggy = oracleRateWindow(policy, events, { bugC4DeleteAgedTxFromIndex: true });
    const frozenPolicy = deepFreeze(structuredClone(policy));
    const frozenEvents = deepFreeze(structuredClone(events));

    const outOk = normJson(fnOk(frozenPolicy, frozenEvents));
    const outBug = normJson(fnBug(frozenPolicy, frozenEvents));
    assert.deepEqual(outOk, clean, `rate-window-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `rate-window-bug deviated from C4 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 40, `Expected rate-window C4 bug hits, got ${hits}`);
}

function verifyConfigCascade() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('config-cascade-bug').code, 'resolveScopedConfigs');
  const fnOk = compileModuleFn(TASK_BY_ID.get('config-cascade-ok').code, 'resolveScopedConfigs');
  const rand = makeRng(3003);
  const tiers = ['base', 'region', 'service', 'instance'];
  const targets = { region: ['us', 'eu'], service: ['auth', 'pay'], instance: ['i1', 'i2'] };
  const keys = ['host', 'port', 'tls', 'endpoint', 'fallback'];
  const vals = [80, 443, true, false, 'api.local', 'ref:host', 'ref:endpoint', 'ref:missing', null];
  let hits = 0;

  for (let t = 0; t < 300; t += 1) {
    const layers = Array.from({ length: 10 }, () => {
      const tier = tiers[Math.floor(rand() * tiers.length)];
      const target = tier === 'base' ? null : targets[tier][Math.floor(rand() * 2)];
      const entries = {};
      for (const k of keys) {
        if (rand() < 0.45) entries[k] = vals[Math.floor(rand() * vals.length)];
      }
      const lockedKeys = keys.filter(() => rand() < 0.25);
      return { tier, target, entries, lockedKeys };
    });

    const queries = Array.from({ length: 4 }, (_, qIdx) => ({
      queryId: `q_${qIdx}`,
      region: targets.region[Math.floor(rand() * 2)],
      service: targets.service[Math.floor(rand() * 2)],
      instance: targets.instance[Math.floor(rand() * 2)],
    }));

    const clean = oracleConfigCascade(layers, queries, { bugC3TombstoneBypassesLock: false });
    const buggy = oracleConfigCascade(layers, queries, { bugC3TombstoneBypassesLock: true });
    const frozenLayers = deepFreeze(structuredClone(layers));
    const frozenQueries = deepFreeze(structuredClone(queries));

    const outOk = normJson(fnOk(frozenLayers, frozenQueries));
    const outBug = normJson(fnBug(frozenLayers, frozenQueries));
    assert.deepEqual(outOk, clean, `config-cascade-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `config-cascade-bug deviated from C3 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 40, `Expected config-cascade C3 bug hits, got ${hits}`);
}

function verifyOrderBook() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('order-book-bug').code, 'matchOrderStream');
  const fnOk = compileModuleFn(TASK_BY_ID.get('order-book-ok').code, 'matchOrderStream');
  const rand = makeRng(4004);
  let hits = 0;

  // Max-price & max-qty stress check
  const maxCmds = [
    { op: 'submit', orderId: 'ask_hi', side: 'sell', price: 10000, totalQty: 5000, displayQty: 1000 },
    { op: 'submit', orderId: 'bid_lo', side: 'buy', price: 1, totalQty: 5000, displayQty: 1000 },
    { op: 'submit', orderId: 'bid_cross', side: 'buy', price: 10000, totalQty: 2500, displayQty: 500 },
  ];
  assert.deepEqual(normJson(fnOk(deepFreeze(structuredClone(maxCmds)))), oracleOrderBook(maxCmds));

  for (let t = 0; t < 300; t += 1) {
    let seq = 1;
    const known = ['ghost_ord'];
    const cmds = Array.from({ length: 22 }, () => {
      const r = rand();
      if (r < 0.62 || known.length <= 1) {
        const orderId = `ord_${seq}`;
        seq += 1;
        known.push(orderId);
        return {
          op: 'submit',
          orderId,
          side: rand() < 0.5 ? 'buy' : 'sell',
          price: 98 + Math.floor(rand() * 5),
          totalQty: 5 + Math.floor(rand() * 40),
          displayQty: 5 + Math.floor(rand() * 15),
        };
      }
      if (r < 0.86) {
        return {
          op: 'amend',
          orderId: known[Math.floor(rand() * known.length)],
          newVisibleQty: 5 + Math.floor(rand() * 15),
          newHiddenQty: Math.floor(rand() * 40),
        };
      }
      return {
        op: 'cancel',
        orderId: known[Math.floor(rand() * known.length)],
      };
    });

    const clean = oracleOrderBook(cmds, { bugC4TotalQtyReset: false });
    const buggy = oracleOrderBook(cmds, { bugC4TotalQtyReset: true });
    const frozenCmds = deepFreeze(structuredClone(cmds));

    const outOk = normJson(fnOk(frozenCmds));
    const outBug = normJson(fnBug(frozenCmds));
    assert.deepEqual(outOk, clean, `order-book-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `order-book-bug deviated from C4 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 15, `Expected order-book C4 bug hits, got ${hits}`);
}

function verifyEventDedup() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('event-dedup-bug').code, 'ingestWebhookStream');
  const fnOk = compileModuleFn(TASK_BY_ID.get('event-dedup-ok').code, 'ingestWebhookStream');
  const rand = makeRng(5005);
  const sources = ['stripe', ' STRIPE ', 'github'];
  let hits = 0;

  for (let t = 0; t < 300; t += 1) {
    const cfg = { dedupWindowMs: 20 + Math.floor(rand() * 60) };
    let ts = 0;
    const deliveries = Array.from({ length: 24 }, () => {
      ts += Math.floor(rand() * 12);
      const eventId = `ev_${Math.floor(rand() * 10)}`;
      const flipOrder = rand() < 0.5;
      const v = Math.floor(rand() * 3);
      const payload = flipOrder
        ? { a: v, nested: { x: 1, y: [true, 'ok'] }, b: null }
        : { b: null, nested: { y: [true, 'ok'], x: 1 }, a: v };
      return {
        source: sources[Math.floor(rand() * sources.length)],
        eventId,
        seq: 1 + Math.floor(rand() * 7),
        receivedAt: ts,
        payload,
      };
    });

    const clean = oracleEventDedup(cfg, deliveries, { bugC5RegisterRejectedInDedup: false });
    const buggy = oracleEventDedup(cfg, deliveries, { bugC5RegisterRejectedInDedup: true });
    const frozenCfg = deepFreeze(structuredClone(cfg));
    const frozenDeliv = deepFreeze(structuredClone(deliveries));

    const outOk = normJson(fnOk(frozenCfg, frozenDeliv));
    const outBug = normJson(fnBug(frozenCfg, frozenDeliv));
    assert.deepEqual(outOk, clean, `event-dedup-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `event-dedup-bug deviated from C5 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 40, `Expected event-dedup C5 bug hits, got ${hits}`);
}

function verifyRollupTree() {
  const fnBug = compileModuleFn(TASK_BY_ID.get('rollup-tree-bug').code, 'reconcileBudgetTree');
  const fnOk = compileModuleFn(TASK_BY_ID.get('rollup-tree-ok').code, 'reconcileBudgetTree');
  const rand = makeRng(6006);
  let hits = 0;

  for (let t = 0; t < 300; t += 1) {
    const n = 5 + Math.floor(rand() * 5);
    const ids = Array.from({ length: n }, (_, i) => `cc_${i}`);
    const directSpends = ids.map(() => 10 + Math.floor(rand() * 30));
    const parentIds = ids.map((_, i) => (i === 0 ? null : (rand() < 0.2 ? null : ids[Math.floor(rand() * i)])));

    // Compute exact initial subtree spends so caps are tight-but-valid
    const initSub = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i -= 1) {
      initSub[i] += directSpends[i];
      if (parentIds[i] !== null) {
        const pIdx = ids.indexOf(parentIds[i]);
        initSub[pIdx] += initSub[i];
      }
    }
    const nodes = ids.map((id, i) => ({
      id,
      parentId: parentIds[i],
      cap: initSub[i] + Math.floor(rand() * 40),
      directSpend: directSpends[i],
    }));

    const allTargets = [...ids, 'missing_cc', null];
    const patches = Array.from({ length: 20 }, () => {
      const id = rand() < 0.08 ? 'missing_cc' : ids[Math.floor(rand() * n)];
      const r = rand();
      if (r < 0.45) {
        return {
          op: 'reparent',
          id,
          newParentId: allTargets[Math.floor(rand() * allTargets.length)],
        };
      }
      if (r < 0.78) {
        return {
          op: 'spend',
          id,
          delta: Math.floor(rand() * 60) - 25,
        };
      }
      return {
        op: 'set_cap',
        id,
        newCap: 10 + Math.floor(rand() * 250),
      };
    });

    const clean = oracleRollupTree(nodes, patches, { bugC3DoubleCountCommonAncestors: false });
    const buggy = oracleRollupTree(nodes, patches, { bugC3DoubleCountCommonAncestors: true });
    const frozenNodes = deepFreeze(structuredClone(nodes));
    const frozenPatches = deepFreeze(structuredClone(patches));

    const outOk = normJson(fnOk(frozenNodes, frozenPatches));
    const outBug = normJson(fnBug(frozenNodes, frozenPatches));
    assert.deepEqual(outOk, clean, `rollup-tree-ok failed on fuzz ${t}`);
    assert.deepEqual(outBug, buggy, `rollup-tree-bug deviated from C3 model on fuzz ${t}`);
    if (JSON.stringify(outBug) !== JSON.stringify(clean)) hits += 1;
  }
  assert.ok(hits >= 40, `Expected rollup-tree C3 bug hits, got ${hits}`);
}

verifyLeasePool();
verifyRateWindow();
verifyConfigCascade();
verifyOrderBook();
verifyEventDedup();
verifyRollupTree();

console.log(`back-translation check.mjs passed: 12 modules verified across 1,800+ randomized & boundary traces; planHash=${schedule.planHash}`);
