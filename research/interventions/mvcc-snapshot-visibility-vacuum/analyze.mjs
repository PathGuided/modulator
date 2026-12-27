import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TRIAL_ID = 'postgresql-xmin-xmax-visibility-and-horizon-vacuum';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    snapshotVisOk: count(rows, (r) => r.snapshotVisOk),
    writeConflictOk: count(rows, (r) => r.writeConflictOk),
    halloweenOk: count(rows, (r) => r.halloweenOk),
    vacuumHorizonOk: count(rows, (r) => r.vacuumHorizonOk),
    snapshotVisFails: count(rows, (r) => r.failureKind === 'snapshot_visibility_leak'),
    writeConflictFails: count(rows, (r) => r.failureKind === 'write_conflict_error'),
    halloweenFails: count(rows, (r) => r.failureKind === 'halloween_self_update_bug'),
    vacuumHorizonFails: count(rows, (r) => r.failureKind === 'premature_or_incomplete_vacuum'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASK_IDS);

  const card = score(plan, log);
  const armSummaries = {};

  for (const model of plan.models) {
    const [, pin, provider] = ROUTES[model];
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.ok(TASK_BY_ID.has(r.task), `Unknown task ${r.task}`);
      assert.ok(r.call && typeof r.call === 'object');
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.call.usd > 0);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);
      assert.ok(Math.abs(r.usd - r.call.usd) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const dir = summarizeArm(armRows('direct'));
    const adv = summarizeArm(armRows('mvcc-snapshot-isolation-advice'));
    const pg = summarizeArm(armRows('pg-tuple-visibility-horizon'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('mvcc-snapshot-isolation-advice').map((r) => [r.task, r]));
    const advRows = armRows('mvcc-snapshot-isolation-advice');
    const pgRows = armRows('pg-tuple-visibility-horizon');

    armSummaries[model] = {
      direct: dir,
      'mvcc-snapshot-isolation-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'pg-tuple-visibility-horizon': {
        ...pg,
        gainsVsDirect: count(pgRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(pgRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(pgRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(pgRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(pgRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(pgRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledDir = 0;
  let pooledAdv = 0;
  let pooledPg = 0;
  let pooledDirW = 0;
  let pooledAdvW = 0;
  let pooledPgW = 0;
  let pooledDirV = 0;
  let pooledAdvV = 0;
  let pooledPgV = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['mvcc-snapshot-isolation-advice'];
    const pg = sums['pg-tuple-visibility-horizon'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledPg += pg.passes;
    pooledDirW += dir.writeConflictOk;
    pooledAdvW += adv.writeConflictOk;
    pooledPgW += pg.writeConflictOk;
    pooledDirV += dir.vacuumHorizonOk;
    pooledAdvV += adv.vacuumHorizonOk;
    pooledPgV += pg.vacuumHorizonOk;

    let decision = 'hold';
    if (m.status === 'promising' && pg.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || pg.passes < Math.min(dir.passes, adv.passes)) {
      decision = 'retire';
    }

    const ratioStr =
      m.costPerPass !== null && m.controlCost !== null
        ? `${(m.costPerPass / m.controlCost).toFixed(2)}x`
        : 'n/a';

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        costPerPassRatioVsDirect:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: vis ${dir.snapshotVisOk}, wc ${dir.writeConflictOk}, hal ${dir.halloweenOk}, vac ${dir.vacuumHorizonOk}), ${adv.passes} (mvcc-snapshot-isolation-advice: vis ${adv.snapshotVisOk}, wc ${adv.writeConflictOk}, hal ${adv.halloweenOk}, vac ${adv.vacuumHorizonOk}), and ${pg.passes} (pg-tuple-visibility-horizon: vis ${pg.snapshotVisOk}, wc ${pg.writeConflictOk}, hal ${pg.halloweenOk}, vac ${pg.vacuumHorizonOk}; +${m.validGains} valid / -${m.losses} vs direct, +${pg.gainsVsAdvice}/-${pg.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance PostgreSQL HeapTupleSatisfiesMVCC and OldestXmin VACUUM horizon prompting to multi-version transactional storage builds on this route.'
          : decision === 'retire'
            ? 'Retire explicit PostgreSQL MVCC tuple-header prompting on this route due to regressions below control.'
            : 'Hold PostgreSQL MVCC tuple-header prompting on this route; evaluate multi-index transactional engines.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate MVCC storage passes across 30 cells/arm: ${pooledDir}/30 direct (write-conflict ${pooledDirW}/30, vacuum ${pooledDirV}/30), ${pooledAdv}/30 mvcc-snapshot-isolation-advice (write-conflict ${pooledAdvW}/30, vacuum ${pooledAdvV}/30), and ${pooledPg}/30 pg-tuple-visibility-horizon (write-conflict ${pooledPgW}/30, vacuum ${pooledPgV}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope PostgreSQL HeapTupleSatisfiesMVCC and OldestXmin VACUUM prompting to Snapshot Isolation (Repeatable Read) versioned stores (augmenting with SIREAD predicate locks when full Serializable Snapshot Isolation against disjoint-key write skew is required).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${TRIAL_ID}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', TRIAL_ID));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
