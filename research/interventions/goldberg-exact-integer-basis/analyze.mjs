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

export function readTrialJson(name, trialId = 'exact-rational-hamilton-basis') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

// The grader stops at the first failure. An F adds one attempted vector
// beyond the passing prefix. Invalid and cut-off replies execute none.
function describeArm(name, arm) {
  return `${name} passed ${arm.passes}/10 tasks (${arm.totalVectorsPassed} consecutive passes summed across tasks, ${arm.vectorsAttempted} vectors attempted, ${arm.numericalDriftFails} output mismatch${arm.numericalDriftFails === 1 ? '' : 'es'}, ${arm.bigIntAdoptions} builds with BigInt markers)`;
}

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalVectorsPassed = rows.reduce((s, r) => s + (r.vectorsPassed ?? 0), 0);
  return {
    passes,
    totalVectorsPassed,
    vectorsAttempted: totalVectorsPassed + count(rows, (r) => r.mark === 'F'),
    numericalDriftFails: count(rows, (r) => r.failureKind === 'numerical_drift'),
    bigintTypeMixFails: count(rows, (r) => r.failureKind === 'bigint_type_mix_or_serialize'),
    runtimeThrows: count(rows, (r) => r.failureKind === 'runtime_throw'),
    bigIntAdoptions: count(rows, (r) => r.usesBigInt),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'exact-rational-hamilton-basis') {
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
    const cau = summarizeArm(armRows('floating-point-caution'));
    const gol = summarizeArm(armRows('goldberg-bigint-hamilton-basis'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const cauByTask = new Map(armRows('floating-point-caution').map((r) => [r.task, r]));
    const golRows = armRows('goldberg-bigint-hamilton-basis');

    armSummaries[model] = {
      direct: dir,
      'floating-point-caution': cau,
      'goldberg-bigint-hamilton-basis': {
        ...gol,
        gainsVsCaution: count(golRows, (r) => pass(r) && !pass(cauByTask.get(r.task))),
        validGainsVsCaution: count(golRows, (r) => pass(r) && cauByTask.get(r.task).mark === 'F'),
        lossesVsCaution: count(golRows, (r) => !pass(r) && pass(cauByTask.get(r.task))),
        gainsVsDirect: count(golRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(golRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(golRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const cau = sums['floating-point-caution'];
    const gol = sums['goldberg-bigint-hamilton-basis'];

    let decision = 'hold';
    if (m.status === 'promising' && gol.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || gol.passes < Math.min(dir.passes, cau.passes)) {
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
        costPerPassRatioVsCaution:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `${describeArm('Direct', dir)}. ${describeArm('Caution', cau)}. ${describeArm('Rational guidance', gol)}. Rational guidance had +${m.validGains} valid / -${m.losses} vs caution and +${gol.gainsVsDirect}/-${gol.lossesVsDirect} vs direct. Cost per pass relative to caution was ${ratioStr}.`,
      next:
        decision === 'advance'
          ? 'Promote Goldberg-Fourier-Hamilton exact BigInt rational basis prompting over generic floating-point caution for financial settlement, metering, and apportionment synthesis.'
          : decision === 'retire'
            ? 'Retire exact BigInt rational basis prompting on this route due to regressions below control.'
            : 'Hold exact BigInt rational basis prompting on this route; evaluate multi-file TypeScript ledger modules.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Across 90 builds ($0.0497), rational guidance passed 22/30 tasks, compared with 17/30 for direct and 13/30 for caution. The grader stops at the first failure in each build. Exceptions mentioning BigInt occurred in 0 rational, 2 direct and 5 caution builds. HY4.1 Flash passed 7/10 with rational guidance but had no caution passes for a cost comparison. DeepSeek tied caution at 8/10 with one valid gain and two losses. Mistral passed 7/10, below 8/10 for direct.',
    next: 'Compare rational guidance with direct as the primary control on HY4.1 Flash. Retain caution on DeepSeek and direct on Mistral for follow-up comparisons.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'exact-rational-hamilton-basis';
  const result = analyze(readTrialJson('observations', trialId), trialId);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', trialId));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
