import assert from 'node:assert/strict';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  ROUTES,
  TASKS,
  TASK_BY_ID,
  gradeVerdict,
  promptForArm,
  readTrialJson,
} from './fixtures.mjs';
import {
  compileModuleFn,
  deepFreeze,
  oracleDependencyLock,
  oracleRingBuffer,
  oracleSagaCompensator,
  oracleTieredCommission,
  oracleTtlLruCache,
  oracleWindowAggregator,
} from './oracles.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function cloneFrozen(v) {
  return deepFreeze(structuredClone(v));
}

function fromVm(v) {
  return JSON.parse(JSON.stringify(v));
}

function verifyPlanAndPrompts() {
  const plan = readTrialJson('plan');
  checkPlan(plan);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.deepEqual(plan.models, Object.keys(ROUTES));
  assert.deepEqual(Object.keys(plan.arms), [
    'unbounded-direct',
    'brief-verdict-nudge',
    'bmc-k3-falsifier',
  ]);
  assert.deepEqual(plan.primary, ['brief-verdict-nudge', 'bmc-k3-falsifier']);

  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, digest(plan));
  assert.equal(jobs.length, 144);

  for (const task of TASKS) {
    for (const arm of Object.keys(plan.arms)) {
      const prompt = promptForArm(task, arm);
      assert.ok(!prompt.includes(task.id), `Prompt leaked task id ${task.id}`);
      assert.ok(!prompt.includes('-bug') && !prompt.includes('-ok'), `Prompt leaked bug/ok label in ${task.id}`);
    }
  }

  // Verify grader determinism across all outcome classes
  const bugExpected = { verdict: 'reject', clause: 'C3' };
  const okExpected = { verdict: 'accept', clause: null };
  assert.deepEqual(gradeVerdict(bugExpected, '```json\n{"verdict":"reject","clause":"C3"}\n```', false), {
    mark: 'P',
    verdict: 'reject',
    clause: 'C3',
    errorKind: null,
  });
  assert.deepEqual(gradeVerdict(bugExpected, '{"verdict":"reject","clause":"C2"}', false), {
    mark: 'F',
    verdict: 'reject',
    clause: 'C2',
    errorKind: 'wrong_clause',
  });
  assert.deepEqual(gradeVerdict(bugExpected, '{"verdict":"accept","clause":null}', false), {
    mark: 'F',
    verdict: 'accept',
    clause: null,
    errorKind: 'false_accept',
  });
  assert.deepEqual(gradeVerdict(okExpected, '{"verdict":"accept","clause":null}', false), {
    mark: 'P',
    verdict: 'accept',
    clause: null,
    errorKind: null,
  });
  assert.deepEqual(gradeVerdict(okExpected, '{"verdict":"reject","clause":"C4"}', false), {
    mark: 'F',
    verdict: 'reject',
    clause: 'C4',
    errorKind: 'false_reject',
  });
  assert.deepEqual(gradeVerdict(okExpected, '{"verdict":"accept","clause":"C1"}', false), { mark: 'I' });
  assert.deepEqual(gradeVerdict(okExpected, 'not json', false), { mark: 'I' });
  assert.deepEqual(gradeVerdict(okExpected, '{"verdict":"accept","clause":null}', true), { mark: 'C' });

  return plan;
}

function verifyDomain1RingBuffer(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('ring-buffer-bug').code, 'processRingTelemetry');
  const okFn = compileModuleFn(TASK_BY_ID.get('ring-buffer-ok').code, 'processRingTelemetry');
  let bugTriggered = 0;

  for (let trial = 0; trial < 350; trial += 1) {
    const config = trial === 0
      ? { maxPackets: 32, maxBytes: 10000 }
      : { maxPackets: randInt(rng, 1, 8), maxBytes: randInt(rng, 20, 400) };
    const nOps = trial === 0 ? 40 : randInt(rng, 0, 28);
    const ops = [];
    for (let i = 0; i < nOps; i += 1) {
      const kind = pick(rng, ['push', 'push', 'push', 'pop_oldest', 'resize_limits', 'peek_window']);
      if (kind === 'push') {
        ops.push({
          kind: 'push',
          id: `pkt_${trial}_${i}`,
          bytes: trial === 0 ? 10000 : randInt(rng, 1, 180),
        });
      } else if (kind === 'pop_oldest') {
        ops.push({ kind: 'pop_oldest' });
      } else if (kind === 'resize_limits') {
        ops.push({
          kind: 'resize_limits',
          maxPackets: randInt(rng, 1, 6),
          maxBytes: randInt(rng, 30, 500),
        });
      } else {
        ops.push({ kind: 'peek_window', limit: randInt(rng, 0, 8) });
      }
    }

    const clean = oracleRingBuffer(config, ops);
    const buggy = oracleRingBuffer(config, ops, { bugC3ResizeSkipsPacketCountTrim: true });

    const okOut = fromVm(okFn(cloneFrozen(config), cloneFrozen(ops)));
    const bugOut = fromVm(bugFn(cloneFrozen(config), cloneFrozen(ops)));

    assert.deepEqual(okOut, clean, `ring-buffer-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `ring-buffer-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected ring-buffer-bug to trigger >=20 times, got ${bugTriggered}`);
}

function verifyDomain2DependencyLock(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('dependency-lock-bug').code, 'manageResourceLocks');
  const okFn = compileModuleFn(TASK_BY_ID.get('dependency-lock-ok').code, 'manageResourceLocks');
  let bugTriggered = 0;

  // In C1 a shared owner can also be queued for an upgrade. Record the oracle's tie-break.
  const overlap = [
    { op: 'lock_shared', resource: 'db', actor: 'a' },
    { op: 'lock_shared', resource: 'db', actor: 'b' },
    { op: 'lock_exclusive', resource: 'db', actor: 'a' },
    { op: 'lock_shared', resource: 'db', actor: 'a' },
  ];
  const expected = oracleDependencyLock(['db'], overlap);
  assert.deepEqual(expected.results, ['granted', 'granted', 'queued', 'already_held']);
  assert.deepEqual(fromVm(okFn(['db'], overlap)), expected);

  const resPool = ['db_main', 'cache_idx', 'ledger_wal'];
  const actorPool = ['w1', 'w2', 'w3', 'w4'];

  for (let trial = 0; trial < 350; trial += 1) {
    const resources = resPool.slice(0, randInt(rng, 1, 3));
    const nActs = randInt(rng, 0, 30);
    const actions = [];
    for (let i = 0; i < nActs; i += 1) {
      actions.push({
        op: pick(rng, ['lock_shared', 'lock_shared', 'lock_exclusive', 'unlock']),
        resource: rng() < 0.9 ? pick(rng, resources) : 'ghost_res',
        actor: pick(rng, actorPool),
      });
    }

    const clean = oracleDependencyLock(resources, actions);
    const buggy = oracleDependencyLock(resources, actions, { bugC4ReaderBargesQueuedWriter: true });

    const okOut = fromVm(okFn(cloneFrozen(resources), cloneFrozen(actions)));
    const bugOut = fromVm(bugFn(cloneFrozen(resources), cloneFrozen(actions)));

    assert.deepEqual(okOut, clean, `dependency-lock-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `dependency-lock-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected dependency-lock-bug to trigger >=20 times, got ${bugTriggered}`);
}

function verifyDomain3TieredCommission(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('tiered-commission-bug').code, 'settlePartnerPayouts');
  const okFn = compileModuleFn(TASK_BY_ID.get('tiered-commission-ok').code, 'settlePartnerPayouts');
  let bugTriggered = 0;

  const rawPartners = ['Alpha', ' alpha ', 'BETA', 'beta ', 'Gamma'];

  for (let trial = 0; trial < 350; trial += 1) {
    const b1 = trial === 0 ? 300000 : randInt(rng, 1000, 10000);
    const b2 = trial === 0 ? 700000 : b1 + randInt(rng, 1000, 15000);
    const brackets = [
      { upToCents: b1, rateBps: randInt(rng, 100, 800) },
      { upToCents: b2, rateBps: randInt(rng, 900, 1800) },
      { upToCents: null, rateBps: randInt(rng, 1900, 3000) },
    ];

    const nEvents = trial === 0 ? 40 : randInt(rng, 0, 26);
    const events = [];
    for (let i = 0; i < nEvents; i += 1) {
      const type = pick(rng, ['sale', 'sale', 'sale', 'chargeback', 'reset_period']);
      if (type === 'reset_period') {
        events.push({ type: 'reset_period', partnerId: pick(rng, rawPartners) });
      } else {
        events.push({
          type,
          partnerId: pick(rng, rawPartners),
          amountCents: trial === 0 ? 100000 : randInt(rng, 500, 12000),
        });
      }
    }

    const clean = oracleTieredCommission(brackets, events);
    const buggy = oracleTieredCommission(brackets, events, { bugC2FlatTopBracketOnSale: true });

    const okOut = fromVm(okFn(cloneFrozen(brackets), cloneFrozen(events)));
    const bugOut = fromVm(bugFn(cloneFrozen(brackets), cloneFrozen(events)));

    assert.deepEqual(okOut, clean, `tiered-commission-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `tiered-commission-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected tiered-commission-bug to trigger >=20 times, got ${bugTriggered}`);
}

function verifyDomain4TtlLruCache(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('ttl-lru-cache-bug').code, 'runTieredCache');
  const okFn = compileModuleFn(TASK_BY_ID.get('ttl-lru-cache-ok').code, 'runTieredCache');
  let bugTriggered = 0;

  const keys = ['k_a', 'k_b', 'k_c', 'k_d', 'k_e'];

  for (let trial = 0; trial < 350; trial += 1) {
    const config = { maxEntries: randInt(rng, 1, 4) };
    const nCmds = randInt(rng, 0, 28);
    const commands = [];
    let now = randInt(rng, 0, 50);
    for (let i = 0; i < nCmds; i += 1) {
      now += randInt(rng, 0, 25);
      const op = pick(rng, ['put', 'put', 'get', 'peek', 'del']);
      const key = pick(rng, keys);
      if (op === 'put') {
        commands.push({
          op: 'put',
          key,
          value: `val_${trial}_${i}`,
          ttlMs: randInt(rng, 5, 45),
          at: now,
        });
      } else {
        commands.push({ op, key, at: now });
      }
    }

    const clean = oracleTtlLruCache(config, commands);
    const buggy = oracleTtlLruCache(config, commands, { bugC4EvictLruBeforePurgingExpired: true });

    const okOut = fromVm(okFn(cloneFrozen(config), cloneFrozen(commands)));
    const bugOut = fromVm(bugFn(cloneFrozen(config), cloneFrozen(commands)));

    assert.deepEqual(okOut, clean, `ttl-lru-cache-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `ttl-lru-cache-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected ttl-lru-cache-bug to trigger >=20 times, got ${bugTriggered}`);
}

function verifyDomain5WindowAggregator(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('window-aggregator-bug').code, 'aggregateTumblingWindows');
  const okFn = compileModuleFn(TASK_BY_ID.get('window-aggregator-ok').code, 'aggregateTumblingWindows');
  let bugTriggered = 0;

  const evIds = ['ev_1', 'ev_2', 'ev_3', 'ev_4', 'ev_5', 'ev_6'];

  for (let trial = 0; trial < 350; trial += 1) {
    const spec = trial === 0
      ? { windowSizeMs: 10000, allowedLatenessMs: 10000 }
      : { windowSizeMs: randInt(rng, 20, 200), allowedLatenessMs: randInt(rng, 0, 120) };
    const nPts = trial === 0 ? 45 : randInt(rng, 0, 30);
    const points = [];
    let baseTs = randInt(rng, 0, 200);
    for (let i = 0; i < nPts; i += 1) {
      baseTs = Math.max(0, baseTs + randInt(rng, -140, 160));
      points.push({
        eventId: pick(rng, evIds),
        ts: Math.min(100000, baseTs),
        value: randInt(rng, -500, 500),
      });
    }

    const clean = oracleWindowAggregator(spec, points);
    const buggy = oracleWindowAggregator(spec, points, { bugC3CloseRelativeToWinStart: true });

    const okOut = fromVm(okFn(cloneFrozen(spec), cloneFrozen(points)));
    const bugOut = fromVm(bugFn(cloneFrozen(spec), cloneFrozen(points)));

    assert.deepEqual(okOut, clean, `window-aggregator-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `window-aggregator-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected window-aggregator-bug to trigger >=20 times, got ${bugTriggered}`);
}

function verifyDomain6SagaCompensator(rng) {
  const bugFn = compileModuleFn(TASK_BY_ID.get('saga-compensator-bug').code, 'executeSagaWorkflows');
  const okFn = compileModuleFn(TASK_BY_ID.get('saga-compensator-ok').code, 'executeSagaWorkflows');
  let bugTriggered = 0;

  for (let trial = 0; trial < 350; trial += 1) {
    const capA = randInt(rng, 40, 300);
    const capB = randInt(rng, 40, 300);
    const stepCatalog = [
      { stepId: 'reserve_inv', resource: 'inv', initialCapacity: capA, cost: randInt(rng, 5, 40), kind: 'compensable' },
      { stepId: 'hold_funds', resource: 'funds', initialCapacity: capB, cost: randInt(rng, 5, 40), kind: 'compensable' },
      { stepId: 'audit_read', resource: 'inv', initialCapacity: capA, cost: randInt(rng, 0, 15), kind: 'readonly' },
      { stepId: 'capture_wire', resource: 'funds', initialCapacity: capB, cost: randInt(rng, 10, 50), kind: 'pivot' },
      { stepId: 'notify_post', resource: 'inv', initialCapacity: capA, cost: randInt(rng, 5, 40), kind: 'compensable' },
    ];

    const stepIds = ['reserve_inv', 'hold_funds', 'audit_read', 'capture_wire', 'notify_post', 'unknown_step'];
    const nWfs = randInt(rng, 0, 12);
    const workflows = [];
    for (let w = 0; w < nWfs; w += 1) {
      const len = randInt(rng, 1, 6);
      const steps = [];
      for (let s = 0; s < len; s += 1) {
        steps.push({
          stepId: pick(rng, stepIds),
          forceFail: rng() < 0.22,
        });
      }
      workflows.push({ workflowId: `wf_${trial}_${w}`, steps });
    }

    const clean = oracleSagaCompensator(stepCatalog, workflows);
    const buggy = oracleSagaCompensator(stepCatalog, workflows, { bugC5ForwardCompensationOrder: true });

    const okOut = fromVm(okFn(cloneFrozen(stepCatalog), cloneFrozen(workflows)));
    const bugOut = fromVm(bugFn(cloneFrozen(stepCatalog), cloneFrozen(workflows)));

    assert.deepEqual(okOut, clean, `saga-compensator-ok mismatch on trial ${trial}`);
    assert.deepEqual(bugOut, buggy, `saga-compensator-bug model mismatch on trial ${trial}`);
    if (JSON.stringify(bugOut) !== JSON.stringify(clean)) bugTriggered += 1;
  }
  assert.ok(bugTriggered >= 20, `Expected saga-compensator-bug to trigger >=20 times, got ${bugTriggered}`);
}

export function runAllChecks() {
  const plan = verifyPlanAndPrompts();
  const rng = makeRng(plan.seed);
  verifyDomain1RingBuffer(rng);
  verifyDomain2DependencyLock(rng);
  verifyDomain3TieredCommission(rng);
  verifyDomain4TtlLruCache(rng);
  verifyDomain5WindowAggregator(rng);
  verifyDomain6SagaCompensator(rng);
  return { planHash: digest(plan), tasks: TASKS.length };
}

if (import.meta.main) {
  const info = runAllChecks();
  console.log(`check ok: ${info.tasks} tasks verified across 2,100 node:vm oracle runs (planHash=${info.planHash})`);
}
