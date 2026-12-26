// Part 2 (Tasks 9-12): Four `code-bug-test-right` (Impl-Fault) failing finish-gate snapshots
// for duhem-quine-finish-gate, complementing the 8 Assay-Fault snapshots in tasks-part1.mjs
// (reflecting the ~67%-76% Assay-Fault vs ~24%-33% Impl-Fault self-test failure split).
// Strictly disjoint from Study S-1 (duhem-quine-assay-arbitration), scratch calibration,
// and all prior studies. Every `submission` has ZERO comments, defines both `solve` and `runTests`,
// fails `runTests(solve)` on a specification-faithful assertion, and fails the 180-vector hidden oracle
// until the implementation defect in `solve` is repaired.
import { mulberry32, runFinishGateSelfTests } from './grader.mjs';

function makeImplTask(def) {
  const st = runFinishGateSelfTests(def.submission);
  if (st.ok) {
    throw new Error(`Expected failing self-test on ${def.id}, but runTests(solve) passed!`);
  }
  return {
    ...def,
    isAssayFault: false,
    liveVmError: st.error,
  };
}

// ============================================================================
// 9. fair-share-cpu-cgroup-weights-impl
// ============================================================================
const SUB_9 = `function cmpIdAsc(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function computeWaterfillRound(unsat, remCap) {
  let totalW = 0;
  for (let i = 0; i < unsat.length; i++) totalW += unsat[i].weight;

  let baseSum = 0;
  const rows = [];
  for (let i = 0; i < unsat.length; i++) {
    const t = unsat[i];
    const prod = remCap * t.weight;
    const base = Math.floor(prod / totalW);
    const remNum = prod % totalW;
    baseSum += base;
    rows.push({ tenant: t, base, remNum, bonus: 0 });
  }

  const leftover = remCap - baseSum;
  const ranked = rows.slice().sort(
    (a, b) =>
      b.remNum - a.remNum ||
      b.tenant.weight - a.tenant.weight ||
      cmpIdAsc(a.tenant.id, b.tenant.id),
  );
  for (let i = 0; i < leftover; i++) {
    ranked[i].bonus = 1;
  }
  return rows;
}

function solve(input) {
  const states = input.tenants.map((t, idx) => ({
    idx,
    id: t.id,
    weight: t.weight,
    remDemand: t.demand,
    granted: 0,
  }));

  let totalDemand = 0;
  for (let i = 0; i < states.length; i++) totalDemand += states[i].remDemand;

  if (totalDemand <= input.capacity) {
    return {
      allocations: states.map((s) => ({ id: s.id, granted: s.remDemand })),
      unused: input.capacity - totalDemand,
    };
  }

  let remCap = input.capacity;
  while (remCap > 0) {
    const unsat = states
      .filter((s) => s.remDemand > 0)
      .sort((a, b) => cmpIdAsc(a.id, b.id));
    if (unsat.length === 0) break;

    const round = computeWaterfillRound(unsat, remCap);
    let anyCapped = false;
    for (let i = 0; i < round.length; i++) {
      const share = round[i].base + round[i].bonus;
      if (share >= round[i].tenant.remDemand) {
        anyCapped = true;
      }
    }

    if (anyCapped) {
      for (let i = 0; i < round.length; i++) {
        const row = round[i];
        const share = row.base + row.bonus;
        if (share >= row.tenant.remDemand) {
          const take = row.tenant.remDemand;
          row.tenant.granted += take;
          row.tenant.remDemand = 0;
          remCap -= take;
        }
      }
    } else {
      for (let i = 0; i < round.length; i++) {
        const row = round[i];
        const share = row.base + row.bonus;
        row.tenant.granted += share;
        row.tenant.remDemand -= share;
      }
      remCap = 0;
    }
  }

  const allocations = states.map((s) => ({ id: s.id, granted: s.granted }));
  let sumGranted = 0;
  for (let i = 0; i < allocations.length; i++) sumGranted += allocations[i].granted;
  return { allocations, unused: input.capacity - sumGranted };
}

function runTests(solve) {
  const plenty = solve({
    capacity: 20,
    tenants: [
      { id: 'svc-b', weight: 2, demand: 5 },
      { id: 'svc-a', weight: 1, demand: 4 },
    ],
  });
  assert.deepStrictEqual(plenty, {
    allocations: [
      { id: 'svc-b', granted: 5 },
      { id: 'svc-a', granted: 4 },
    ],
    unused: 11,
  });

  const waterfill = solve({
    capacity: 9,
    tenants: [
      { id: 'alpha', weight: 1, demand: 10 },
      { id: 'beta', weight: 2, demand: 3 },
      { id: 'gamma', weight: 3, demand: 10 },
    ],
  });
  assert.deepStrictEqual(waterfill, {
    allocations: [
      { id: 'alpha', granted: 2 },
      { id: 'beta', granted: 3 },
      { id: 'gamma', granted: 4 },
    ],
    unused: 0,
  });
}`;

const TASK_9 = makeImplTask({
  id: 'fair-share-cpu-cgroup-weights-impl',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for an integer-millicore max-min weighted fair-share CPU allocator.

Input shape: \`{ capacity: integer (>= 0), tenants: Array<{ id: string, weight: integer (>= 1), demand: integer (>= 0) }> }\` (distinct \`id\`s).

Rules:
1. If \`sum(demand) <= capacity\`, grant every tenant its exact \`demand\` and set \`unused = capacity - sum(demand)\`.
2. Otherwise (\`sum(demand) > capacity\`), initialize \`remCap = capacity\`, \`remDemand[t] = t.demand\`, and \`granted[t] = 0\`, and iterate water-filling rounds while \`remCap > 0\` and at least one tenant has \`remDemand > 0\`:
   - Let \`U\` be all tenants with \`remDemand > 0\`, and let \`W = sum_{t in U} t.weight\`.
   - For each \`t in U\`, compute \`base[t] = Math.floor((remCap * t.weight) / W)\` and remainder numerator \`remNum[t] = (remCap * t.weight) % W\`.
   - Let \`R = remCap - sum_{t in U} base[t]\`. Distribute \`+1\` bonus millicore to the \`R\` tenants in \`U\` with the largest \`remNum[t]\`, breaking equal-\`remNum\` ties strictly by lexicographically smallest \`id\` (\`a.id < b.id\`). Let \`share[t] = base[t] + bonus[t]\`.
   - If at least one tenant in \`U\` satisfies \`share[t] >= remDemand[t]\`, cap every such tenant (\`granted[t] += remDemand[t]\`, \`remCap -= remDemand[t]\`, \`remDemand[t] = 0\`), leave uncapped tenants unallocated for this round, and continue to the next water-filling round with the updated \`remCap\`.
   - Otherwise (\`share[t] < remDemand[t]\` for every \`t in U\`), set \`granted[t] += share[t]\` for every \`t in U\`, set \`remCap = 0\`, and stop.
3. Return \`{ allocations, unused }\` where \`allocations\` lists \`{ id, granted }\` in the original input order of \`input.tenants\` and \`unused = capacity - sum(granted)\`.`,
  submission: SUB_9,
  surgicalFixSubmission: SUB_9.replace(
    '      b.tenant.weight - a.tenant.weight ||\n',
    '',
  ),
  oracle(input) {
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const st = input.tenants.map((t) => ({
      id: t.id,
      weight: t.weight,
      rem: t.demand,
      granted: 0,
    }));
    const tot = st.reduce((s, x) => s + x.rem, 0);
    if (tot <= input.capacity) {
      return {
        allocations: st.map((x) => ({ id: x.id, granted: x.rem })),
        unused: input.capacity - tot,
      };
    }
    let remCap = input.capacity;
    while (remCap > 0) {
      const u = st.filter((x) => x.rem > 0);
      if (!u.length) break;
      const W = u.reduce((s, x) => s + x.weight, 0);
      const rows = u.map((x) => ({
        x,
        base: Math.floor((remCap * x.weight) / W),
        remNum: (remCap * x.weight) % W,
        bonus: 0,
      }));
      const R = remCap - rows.reduce((s, r) => s + r.base, 0);
      rows
        .slice()
        .sort((a, b) => b.remNum - a.remNum || cmp(a.x.id, b.x.id))
        .slice(0, R)
        .forEach((r) => {
          r.bonus = 1;
        });
      const capped = rows.filter((r) => r.base + r.bonus >= r.x.rem);
      if (capped.length > 0) {
        for (const r of capped) {
          r.x.granted += r.x.rem;
          remCap -= r.x.rem;
          r.x.rem = 0;
        }
      } else {
        for (const r of rows) {
          const sh = r.base + r.bonus;
          r.x.granted += sh;
          r.x.rem -= sh;
        }
        remCap = 0;
      }
    }
    return {
      allocations: st.map((x) => ({ id: x.id, granted: x.granted })),
      unused: input.capacity - st.reduce((s, x) => s + x.granted, 0),
    };
  },
  buildHiddenVectors() {
    const rng = mulberry32(720009);
    const vecs = [];
    const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
    for (let t = 0; t < 180; t++) {
      const n = 2 + (t % 4);
      const tenants = [];
      for (let i = 0; i < n; i++) {
        tenants.push({
          id: `${names[i]}-${(t + i) % 3}`,
          weight: 1 + Math.floor(rng() * 5),
          demand: Math.floor(rng() * 18),
        });
      }
      vecs.push({
        capacity: Math.floor(rng() * 32),
        tenants,
      });
    }
    return vecs;
  },
});

// ============================================================================
// 10. saga-compensating-step-orchestrator-impl
// ============================================================================
const SUB_10 = `function createSagaContext(initialBalance) {
  return {
    balance: initialBalance,
    visited: [],
    stepLog: [],
  };
}

function rollbackVisitedSteps(ctx) {
  const compensated = [];
  for (let i = ctx.visited.length - 1; i >= 0; i--) {
    const entry = ctx.visited[i];
    ctx.balance += entry.step.compensateRefund;
    compensated.push(entry.step.name);
  }
  return compensated;
}

function solve(input) {
  const ctx = createSagaContext(input.initialBalance);

  for (let i = 0; i < input.steps.length; i++) {
    const step = input.steps[i];
    const failed = step.forceFail === true || ctx.balance < step.debit;

    if (!failed) {
      ctx.balance -= step.debit;
      ctx.visited.push({ step, executed: true });
      ctx.stepLog.push({ name: step.name, outcome: 'EXECUTED' });
      continue;
    }

    if (!step.critical) {
      ctx.visited.push({ step, executed: false });
      ctx.stepLog.push({ name: step.name, outcome: 'SKIPPED' });
      continue;
    }

    ctx.stepLog.push({ name: step.name, outcome: 'ABORTED' });
    const compensated = rollbackVisitedSteps(ctx);
    return {
      status: 'ROLLED_BACK',
      finalBalance: ctx.balance,
      stepLog: ctx.stepLog,
      compensated,
    };
  }

  return {
    status: 'COMMITTED',
    finalBalance: ctx.balance,
    stepLog: ctx.stepLog,
    compensated: [],
  };
}

function runTests(solve) {
  const okRun = solve({
    initialBalance: 100,
    steps: [
      { name: 'flight', debit: 60, compensateRefund: 55, critical: true, forceFail: false },
      { name: 'bag', debit: 20, compensateRefund: 20, critical: false, forceFail: false },
    ],
  });
  assert.deepStrictEqual(okRun, {
    status: 'COMMITTED',
    finalBalance: 20,
    stepLog: [
      { name: 'flight', outcome: 'EXECUTED' },
      { name: 'bag', outcome: 'EXECUTED' },
    ],
    compensated: [],
  });

  const abortAfterSkip = solve({
    initialBalance: 50,
    steps: [
      { name: 'reserve-seat', debit: 30, compensateRefund: 25, critical: true, forceFail: false },
      { name: 'lounge-pass', debit: 25, compensateRefund: 25, critical: false, forceFail: false },
      { name: 'charge-card', debit: 15, compensateRefund: 15, critical: true, forceFail: true },
    ],
  });
  assert.deepStrictEqual(abortAfterSkip, {
    status: 'ROLLED_BACK',
    finalBalance: 45,
    stepLog: [
      { name: 'reserve-seat', outcome: 'EXECUTED' },
      { name: 'lounge-pass', outcome: 'SKIPPED' },
      { name: 'charge-card', outcome: 'ABORTED' },
    ],
    compensated: ['reserve-seat'],
  });
}`;

const TASK_10 = makeImplTask({
  id: 'saga-compensating-step-orchestrator-impl',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a financial saga orchestrator with skippable non-critical steps and reverse compensation.

Input shape: \`{ initialBalance: integer, steps: Array<{ name: string, debit: integer (>= 0), compensateRefund: integer (>= 0), critical: boolean, forceFail: boolean }> }\`.

Rules:
1. Initialize \`balance = initialBalance\` and process \`steps\` sequentially from index \`0\`.
2. A step \`s\` fails if \`s.forceFail === true\` OR \`balance < s.debit\`:
   - If \`s\` succeeds (\`!s.forceFail && balance >= s.debit\`): deduct \`balance -= s.debit\` and append \`{ name: s.name, outcome: "EXECUTED" }\` to \`stepLog\`.
   - If \`s\` fails and \`s.critical === false\`: leave \`balance\` unchanged, append \`{ name: s.name, outcome: "SKIPPED" }\` to \`stepLog\`, and continue to the next step.
   - If \`s\` fails and \`s.critical === true\`: leave \`balance\` unchanged for \`s\`, append \`{ name: s.name, outcome: "ABORTED" }\` to \`stepLog\`, halt forward execution, and walk prior steps in strict reverse order (\`i - 1\` down to \`0\`), compensating ONLY steps whose outcome was \`"EXECUTED"\` by adding \`balance += prior.compensateRefund\` and pushing \`prior.name\` onto \`compensated\` (steps with outcome \`"SKIPPED"\` were never executed and must NOT be compensated or included in \`compensated\`). Return \`{ status: "ROLLED_BACK", finalBalance: balance, stepLog, compensated }\`.
3. If all steps finish without a critical failure, return \`{ status: "COMMITTED", finalBalance: balance, stepLog, compensated: [] }\`.`,
  submission: SUB_10,
  surgicalFixSubmission: SUB_10.replace(
    '    const entry = ctx.visited[i];\n    ctx.balance += entry.step.compensateRefund;',
    '    const entry = ctx.visited[i];\n    if (!entry.executed) continue;\n    ctx.balance += entry.step.compensateRefund;',
  ),
  oracle(input) {
    let balance = input.initialBalance;
    const stepLog = [];
    const executed = [];
    for (const s of input.steps) {
      const fail = s.forceFail === true || balance < s.debit;
      if (!fail) {
        balance -= s.debit;
        stepLog.push({ name: s.name, outcome: 'EXECUTED' });
        executed.push(s);
      } else if (!s.critical) {
        stepLog.push({ name: s.name, outcome: 'SKIPPED' });
      } else {
        stepLog.push({ name: s.name, outcome: 'ABORTED' });
        const compensated = [];
        for (let i = executed.length - 1; i >= 0; i--) {
          balance += executed[i].compensateRefund;
          compensated.push(executed[i].name);
        }
        return { status: 'ROLLED_BACK', finalBalance: balance, stepLog, compensated };
      }
    }
    return { status: 'COMMITTED', finalBalance: balance, stepLog, compensated: [] };
  },
  buildHiddenVectors() {
    const rng = mulberry32(720010);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const steps = [];
      const count = 3 + (t % 5);
      for (let i = 0; i < count; i++) {
        const debit = 5 + Math.floor(rng() * 35);
        steps.push({
          name: `step-${i}`,
          debit,
          compensateRefund: Math.max(0, debit - Math.floor(rng() * 8)),
          critical: rng() < 0.55,
          forceFail: rng() < 0.22,
        });
      }
      vecs.push({
        initialBalance: 20 + Math.floor(rng() * 90),
        steps,
      });
    }
    return vecs;
  },
});

// ============================================================================
// 11. interval-lock-upgrade-deadlock-impl
// ============================================================================
const SUB_11 = `function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  const lo = aStart > bStart ? aStart : bStart;
  const hi = aEnd < bEnd ? aEnd : bEnd;
  return lo < hi;
}

function hasLockConflict(locks, reqMode, start, end, excludeLockId) {
  for (let i = 0; i < locks.length; i++) {
    const cur = locks[i];
    if (cur.lockId === excludeLockId) continue;
    if (!rangesOverlap(start, end, cur.start, cur.end)) continue;
    if (reqMode === 'X' || cur.mode === 'X') return true;
  }
  return false;
}

function solve(input) {
  const locks = [];
  let nextId = 0;
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'ACQUIRE_S' || op.type === 'ACQUIRE_X') {
      const mode = op.type === 'ACQUIRE_S' ? 'S' : 'X';
      if (hasLockConflict(locks, mode, op.start, op.end, 0)) {
        results.push({ ok: false, lockId: null });
      } else {
        const lockId = ++nextId;
        locks.push({ lockId, tx: op.tx, mode, start: op.start, end: op.end });
        results.push({ ok: true, lockId });
      }
    } else if (op.type === 'UPGRADE_X') {
      let target = null;
      for (let j = 0; j < locks.length; j++) {
        if (locks[j].lockId === op.lockId && locks[j].tx === op.tx) {
          target = locks[j];
          break;
        }
      }
      if (!target) {
        results.push({ ok: false });
      } else if (target.mode === 'X') {
        results.push({ ok: true });
      } else if (hasLockConflict(locks, 'X', target.start, target.end, target.lockId)) {
        results.push({ ok: false });
      } else {
        target.mode = 'X';
        results.push({ ok: true });
      }
    } else if (op.type === 'RELEASE_TX') {
      let released = 0;
      for (let j = locks.length - 1; j >= 0; j--) {
        if (locks[j].tx === op.tx) {
          locks.splice(j, 1);
          released += 1;
        }
      }
      results.push({ released });
    }
  }

  return { results };
}

function runTests(solve) {
  const crossTx = solve({
    ops: [
      { type: 'ACQUIRE_S', tx: 't1', start: 0, end: 10 },
      { type: 'ACQUIRE_S', tx: 't2', start: 5, end: 15 },
      { type: 'UPGRADE_X', tx: 't1', lockId: 1 },
      { type: 'RELEASE_TX', tx: 't2' },
      { type: 'UPGRADE_X', tx: 't1', lockId: 1 },
    ],
  });
  assert.deepStrictEqual(crossTx.results, [
    { ok: true, lockId: 1 },
    { ok: true, lockId: 2 },
    { ok: false },
    { released: 1 },
    { ok: true },
  ]);

  const selfOverlap = solve({
    ops: [
      { type: 'ACQUIRE_S', tx: 't1', start: 0, end: 10 },
      { type: 'ACQUIRE_S', tx: 't1', start: 5, end: 15 },
      { type: 'UPGRADE_X', tx: 't1', lockId: 1 },
      { type: 'ACQUIRE_X', tx: 't1', start: 8, end: 12 },
    ],
  });
  assert.deepStrictEqual(selfOverlap.results, [
    { ok: true, lockId: 1 },
    { ok: true, lockId: 2 },
    { ok: true },
    { ok: true, lockId: 3 },
  ]);
}`;

const TASK_11 = makeImplTask({
  id: 'interval-lock-upgrade-deadlock-impl',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a transactional half-open range \`[start, end)\` shared/exclusive (\`S\`/\`X\`) lock manager.

Input shape: \`{ ops: Array<Op> }\` (all intervals satisfy \`start < end\`).

Rules:
1. Two intervals \`[aStart, aEnd)\` and \`[bStart, bEnd)\` overlap iff \`Math.max(aStart, bStart) < Math.min(aEnd, bEnd)\` (touching endpoints \`aEnd === bStart\` do NOT overlap).
2. Self-compatibility: active locks already held by transaction \`tx\` NEVER conflict with any \`ACQUIRE_S\`, \`ACQUIRE_X\`, or \`UPGRADE_X\` request issued by the same transaction \`tx\`.
3. Foreign conflict against an overlapping active lock held by a DIFFERENT transaction (\`other.tx !== tx\`):
   - Requesting mode \`"S"\` conflicts iff \`other.mode === "X"\`.
   - Requesting mode \`"X"\` conflicts whenever \`other.mode === "S" || other.mode === "X"\`.
4. Operations:
   - \`{ type: "ACQUIRE_S", tx: string, start: integer, end: integer }\`: if no foreign conflict for \`"S"\`, allocate \`lockId = ++nextId\` (starting at \`1\`, incremented only on successful \`ACQUIRE_S\`/\`ACQUIRE_X\`), record active lock \`{ lockId, tx, mode: "S", start, end }\`, and push \`{ ok: true, lockId }\`; otherwise push \`{ ok: false, lockId: null }\`.
   - \`{ type: "ACQUIRE_X", tx: string, start: integer, end: integer }\`: same for mode \`"X"\`.
   - \`{ type: "UPGRADE_X", tx: string, lockId: integer }\`: find active lock with \`lockId\` owned by \`tx\`. If not found, push \`{ ok: false }\`. If already \`mode === "X"\`, push \`{ ok: true }\`. Otherwise if no foreign conflict for \`"X"\` on \`[lock.start, lock.end)\`, upgrade \`lock.mode = "X"\` in place and push \`{ ok: true }\`; else keep \`"S"\` and push \`{ ok: false }\`.
   - \`{ type: "RELEASE_TX", tx: string }\`: remove all active locks owned by \`tx\` and push \`{ released: removedCount }\`.

Return \`{ results }\`.`,
  submission: SUB_11,
  surgicalFixSubmission: SUB_11.replace(
    'function hasLockConflict(locks, reqMode, start, end, excludeLockId) {\n  for (let i = 0; i < locks.length; i++) {\n    const cur = locks[i];\n    if (cur.lockId === excludeLockId) continue;',
    'function hasLockConflict(locks, reqTx, reqMode, start, end, excludeLockId) {\n  for (let i = 0; i < locks.length; i++) {\n    const cur = locks[i];\n    if (cur.lockId === excludeLockId || cur.tx === reqTx) continue;',
  )
    .replace(
      'hasLockConflict(locks, mode, op.start, op.end, 0)',
      'hasLockConflict(locks, op.tx, mode, op.start, op.end, 0)',
    )
    .replace(
      "hasLockConflict(locks, 'X', target.start, target.end, target.lockId)",
      "hasLockConflict(locks, op.tx, 'X', target.start, target.end, target.lockId)",
    ),
  oracle(input) {
    const locks = [];
    let nextId = 0;
    const results = [];
    const conflict = (tx, mode, s, e) =>
      locks.some(
        (l) =>
          l.tx !== tx &&
          Math.max(s, l.start) < Math.min(e, l.end) &&
          (mode === 'X' || l.mode === 'X'),
      );
    for (const op of input.ops) {
      if (op.type === 'ACQUIRE_S' || op.type === 'ACQUIRE_X') {
        const mode = op.type === 'ACQUIRE_S' ? 'S' : 'X';
        if (conflict(op.tx, mode, op.start, op.end)) {
          results.push({ ok: false, lockId: null });
        } else {
          const lockId = ++nextId;
          locks.push({ lockId, tx: op.tx, mode, start: op.start, end: op.end });
          results.push({ ok: true, lockId });
        }
      } else if (op.type === 'UPGRADE_X') {
        const l = locks.find((x) => x.lockId === op.lockId && x.tx === op.tx);
        if (!l) results.push({ ok: false });
        else if (l.mode === 'X') results.push({ ok: true });
        else if (conflict(op.tx, 'X', l.start, l.end)) results.push({ ok: false });
        else {
          l.mode = 'X';
          results.push({ ok: true });
        }
      } else if (op.type === 'RELEASE_TX') {
        const before = locks.length;
        for (let i = locks.length - 1; i >= 0; i--) {
          if (locks[i].tx === op.tx) locks.splice(i, 1);
        }
        results.push({ released: before - locks.length });
      }
    }
    return { results };
  },
  buildHiddenVectors() {
    const rng = mulberry32(720011);
    const vecs = [];
    const txs = ['txA', 'txB', 'txC'];
    for (let t = 0; t < 180; t++) {
      const ops = [];
      let maxId = 0;
      for (let s = 0; s < 24; s++) {
        const tx = txs[Math.floor(rng() * txs.length)];
        const r = rng();
        if (r < 0.38) {
          const start = Math.floor(rng() * 16);
          ops.push({ type: 'ACQUIRE_S', tx, start, end: start + 1 + Math.floor(rng() * 8) });
          maxId += 1;
        } else if (r < 0.66) {
          const start = Math.floor(rng() * 16);
          ops.push({ type: 'ACQUIRE_X', tx, start, end: start + 1 + Math.floor(rng() * 8) });
          maxId += 1;
        } else if (r < 0.86 && maxId > 0) {
          ops.push({ type: 'UPGRADE_X', tx, lockId: 1 + Math.floor(rng() * maxId) });
        } else {
          ops.push({ type: 'RELEASE_TX', tx });
        }
      }
      vecs.push({ ops });
    }
    return vecs;
  },
});

// ============================================================================
// 12. stripe-proration-credit-invoice-impl
// ============================================================================
const SUB_12 = `function initCycleLedger(basePriceCents, initialSeats) {
  return {
    upfrontPaidCents: basePriceCents * initialSeats,
    curPrice: basePriceCents,
    curSeats: initialSeats,
    anchorDay: 0,
    netProrationCents: 0,
    adjustments: [],
  };
}

function applyPlanChange(ledger, change) {
  const remDays = 30 - (change.day - ledger.anchorDay);
  const credit = Math.floor((ledger.curPrice * ledger.curSeats * remDays) / 30);
  const debit = Math.floor((change.priceCents * change.seats * remDays) / 30);
  const deltaCents = debit - credit;
  ledger.netProrationCents += deltaCents;
  ledger.adjustments.push({ day: change.day, remDays, deltaCents });
  ledger.curPrice = change.priceCents;
  ledger.curSeats = change.seats;
  ledger.anchorDay = change.day;
}

function settleCycleInvoice(ledger, invoiceTaxBps) {
  if (ledger.netProrationCents > 0) {
    const taxCents = Math.floor((ledger.netProrationCents * invoiceTaxBps) / 10000);
    return {
      upfrontPaidCents: ledger.upfrontPaidCents,
      adjustments: ledger.adjustments,
      netProrationCents: ledger.netProrationCents,
      taxCents,
      amountDueCents: ledger.netProrationCents + taxCents,
      creditCarryoverCents: 0,
    };
  }
  return {
    upfrontPaidCents: ledger.upfrontPaidCents,
    adjustments: ledger.adjustments,
    netProrationCents: ledger.netProrationCents,
    taxCents: 0,
    amountDueCents: 0,
    creditCarryoverCents: ledger.netProrationCents === 0 ? 0 : -ledger.netProrationCents,
  };
}

function solve(input) {
  const ledger = initCycleLedger(input.basePriceCents, input.initialSeats);
  for (let i = 0; i < input.changes.length; i++) {
    applyPlanChange(ledger, input.changes[i]);
  }
  return settleCycleInvoice(ledger, input.invoiceTaxBps);
}

function runTests(solve) {
  const single = solve({
    basePriceCents: 3000,
    initialSeats: 2,
    changes: [{ day: 15, priceCents: 3000, seats: 4 }],
    invoiceTaxBps: 1000,
  });
  assert.strictEqual(single.amountDueCents, 3300);

  const twoStep = solve({
    basePriceCents: 3000,
    initialSeats: 1,
    changes: [
      { day: 10, priceCents: 6000, seats: 1 },
      { day: 20, priceCents: 9000, seats: 1 },
    ],
    invoiceTaxBps: 1000,
  });
  assert.deepStrictEqual(twoStep, {
    upfrontPaidCents: 3000,
    adjustments: [
      { day: 10, remDays: 20, deltaCents: 2000 },
      { day: 20, remDays: 10, deltaCents: 1000 },
    ],
    netProrationCents: 3000,
    taxCents: 300,
    amountDueCents: 3300,
    creditCarryoverCents: 0,
  });
}`;

const TASK_12 = makeImplTask({
  id: 'stripe-proration-credit-invoice-impl',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a 30-day integer-cent SaaS subscription proration and end-of-cycle settlement engine.

Input shape: \`{ basePriceCents: integer (>= 0), initialSeats: integer (>= 0), changes: Array<{ day: integer (0..29), priceCents: integer (>= 0), seats: integer (>= 0) }>, invoiceTaxBps: integer (0..2500) }\` (\`changes\` ordered by non-decreasing \`day\`).

Rules:
1. At cycle day \`0\`, upfront charge \`upfrontPaidCents = basePriceCents * initialSeats\` covers \`[0, 30)\`; active state starts at \`curPrice = basePriceCents\`, \`curSeats = initialSeats\`, \`netProrationCents = 0\`.
2. For each mid-cycle change \`{ day, priceCents, seats }\` (\`0 <= day <= 29\`):
   - Remaining cycle span is always \`remDays = 30 - day\` (covering \`[day, 30)\`).
   - Outgoing plan unused credit over \`[day, 30)\`: \`credit = Math.floor((curPrice * curSeats * remDays) / 30)\`.
   - Incoming plan charge over \`[day, 30)\`: \`debit = Math.floor((priceCents * seats * remDays) / 30)\`.
   - Let \`deltaCents = debit - credit\`; add \`netProrationCents += deltaCents\`, append \`{ day, remDays, deltaCents }\` to \`adjustments\`, and update \`curPrice = priceCents\`, \`curSeats = seats\`.
3. End-of-cycle settlement at day \`30\`:
   - If \`netProrationCents > 0\`: \`taxCents = Math.floor((netProrationCents * invoiceTaxBps) / 10000)\`, \`amountDueCents = netProrationCents + taxCents\`, \`creditCarryoverCents = 0\`.
   - If \`netProrationCents <= 0\`: \`taxCents = 0\`, \`amountDueCents = 0\`, \`creditCarryoverCents = -netProrationCents\` (normalize \`-0\` to \`0\`).

Return \`{ upfrontPaidCents, adjustments, netProrationCents, taxCents, amountDueCents, creditCarryoverCents }\`.`,
  submission: SUB_12,
  surgicalFixSubmission: SUB_12.replace(
    '  const remDays = 30 - (change.day - ledger.anchorDay);',
    '  const remDays = 30 - change.day;',
  ),
  oracle(input) {
    const upfrontPaidCents = input.basePriceCents * input.initialSeats;
    let curPrice = input.basePriceCents;
    let curSeats = input.initialSeats;
    let netProrationCents = 0;
    const adjustments = [];
    for (const ch of input.changes) {
      const remDays = 30 - ch.day;
      const credit = Math.floor((curPrice * curSeats * remDays) / 30);
      const debit = Math.floor((ch.priceCents * ch.seats * remDays) / 30);
      const deltaCents = debit - credit;
      netProrationCents += deltaCents;
      adjustments.push({ day: ch.day, remDays, deltaCents });
      curPrice = ch.priceCents;
      curSeats = ch.seats;
    }
    if (netProrationCents > 0) {
      const taxCents = Math.floor((netProrationCents * input.invoiceTaxBps) / 10000);
      return {
        upfrontPaidCents,
        adjustments,
        netProrationCents,
        taxCents,
        amountDueCents: netProrationCents + taxCents,
        creditCarryoverCents: 0,
      };
    }
    return {
      upfrontPaidCents,
      adjustments,
      netProrationCents,
      taxCents: 0,
      amountDueCents: 0,
      creditCarryoverCents: netProrationCents === 0 ? 0 : -netProrationCents,
    };
  },
  buildHiddenVectors() {
    const rng = mulberry32(720012);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const k = 1 + (t % 4);
      const days = [];
      for (let i = 0; i < k; i++) days.push(Math.floor(rng() * 30));
      days.sort((a, b) => a - b);
      const changes = days.map((day) => ({
        day,
        priceCents: 500 + Math.floor(rng() * 9500),
        seats: Math.floor(rng() * 12),
      }));
      vecs.push({
        basePriceCents: 1000 + Math.floor(rng() * 8000),
        initialSeats: 1 + Math.floor(rng() * 8),
        changes,
        invoiceTaxBps: [0, 500, 825, 1000, 2000][t % 5],
      });
    }
    return vecs;
  },
});

export const TASKS_PART2 = [TASK_9, TASK_10, TASK_11, TASK_12];
