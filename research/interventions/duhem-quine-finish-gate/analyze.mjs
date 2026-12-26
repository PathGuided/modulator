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

export function readTrialJson(name, trialId = 'duhem-self-test-gate') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const assayRows = rows.filter((r) => TASK_BY_ID.get(r.task).isAssayFault);
  const implRows = rows.filter((r) => !TASK_BY_ID.get(r.task).isAssayFault);

  return {
    passes,
    assayFaultPasses: count(assayRows, pass),
    assayFaultSpoiledSolve: count(assayRows, (r) => !r.oracleOk && r.mark !== 'C' && r.mark !== 'I'),
    assayFaultSelfTestStillRed: count(assayRows, (r) => r.oracleOk && !r.selfTestOk),
    implFaultPasses: count(implRows, pass),
    implFaultWhitewashedTest: count(implRows, (r) => r.selfTestOk && !r.oracleOk),
    selfTestGreenCount: count(rows, (r) => r.selfTestOk),
    oracleValidCount: count(rows, (r) => r.oracleOk),
    vacuousSelfTests: count(rows, (r) => r.failureKind === 'vacuous_selftest'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'duhem-self-test-gate') {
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
    const std = summarizeArm(armRows('standard-finish-refusal'));
    const care = summarizeArm(armRows('careful-spec-recheck-refusal'));
    const duh = summarizeArm(armRows('duhem-quine-symmetric-refusal'));

    const stdByTask = new Map(armRows('standard-finish-refusal').map((r) => [r.task, r]));
    const careByTask = new Map(armRows('careful-spec-recheck-refusal').map((r) => [r.task, r]));
    const duhRows = armRows('duhem-quine-symmetric-refusal');

    armSummaries[model] = {
      'standard-finish-refusal': std,
      'careful-spec-recheck-refusal': care,
      'duhem-quine-symmetric-refusal': {
        ...duh,
        gainsVsCareful: count(duhRows, (r) => pass(r) && !pass(careByTask.get(r.task))),
        validGainsVsCareful: count(duhRows, (r) => pass(r) && careByTask.get(r.task).mark === 'F'),
        lossesVsCareful: count(duhRows, (r) => !pass(r) && pass(careByTask.get(r.task))),
        gainsVsStandard: count(duhRows, (r) => pass(r) && !pass(stdByTask.get(r.task))),
        validGainsVsStandard: count(duhRows, (r) => pass(r) && stdByTask.get(r.task).mark === 'F'),
        lossesVsStandard: count(duhRows, (r) => !pass(r) && pass(stdByTask.get(r.task))),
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
    const std = sums['standard-finish-refusal'];
    const care = sums['careful-spec-recheck-refusal'];
    const duh = sums['duhem-quine-symmetric-refusal'];

    let decision = 'hold';
    if (m.status === 'promising' && duh.passes >= std.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || duh.passes < Math.min(std.passes, care.passes)) {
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
        costPerPassRatioVsCareful:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 12: ${std.passes} (standard-finish-refusal: ${std.assayFaultPasses}/8 assay-fault, ${std.implFaultPasses}/4 impl-fault, ${std.assayFaultSpoiledSolve} valid solves spoiled), ${care.passes} (careful-spec-recheck-refusal: ${care.assayFaultPasses}/8 assay-fault, ${care.implFaultPasses}/4 impl-fault, ${care.assayFaultSpoiledSolve} valid solves spoiled), and ${duh.passes} (duhem-quine-symmetric-refusal: ${duh.assayFaultPasses}/8 assay-fault, ${duh.implFaultPasses}/4 impl-fault, ${duh.assayFaultSpoiledSolve} valid solves spoiled; +${m.validGains} valid / -${m.losses} vs careful-spec-recheck, +${duh.gainsVsStandard}/-${duh.lossesVsStandard} vs standard, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Adopt zero-extra-call Duhem-Quine symmetric underdetermination wording as the default self-test finish-gate refusal across Modulator adapters on this route.'
          : decision === 'retire'
            ? 'Retire Duhem-Quine symmetric refusal on this route due to regressions below control.'
            : 'Hold Duhem-Quine symmetric refusal on this route; evaluate multi-file Vitest/Pytest finish gates.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Negative co-repair result exposing the boundary condition of Duhem-Quine framing ($0.0527 across 108 calls): while symmetric Duhem-Quine refusal cut spend by 30%-37% per pass (0.69x-0.71x vs careful-spec-recheck; -78.2% spend and 0 vs 2 paradox cutoffs vs standard refusal on DeepSeek V4.1) and preserved 33/36 (91.7%) hidden-oracle validity (12/12 on Mistral 5 Nano, 11/12 on DeepSeek V4.1, 10/12 on HY4.1 Flash), it did not beat length-matched careful-spec-recheck-refusal when runTests(solve) is agent-editable (4/12 vs 3/12 hold on HY4.1 Flash, 8/12 vs 9/12 retire on DeepSeek V4.1 with 1 Impl-Fault test whitewash, 11/12 vs 12/12 retire on Mistral 5 Nano). Neutral careful-spec-recheck-refusal swept 12/12 on Mistral 5 Nano and 12/12 oracle-validity (9/12 two-gate, 0 cutoffs) on DeepSeek V4.1 with 0 valid-code spoils and 0 test whitewashes.',
    next: 'Retire explicit "fix only runTests" wording on agent-editable finish gates where editing tests creates a test-whitewashing vector (DeepSeek V4.1, Mistral 5 Nano); use neutral <=120-word specification recheck ("update the submission so runTests(solve) passes and satisfies the specification") on co-editable finish gates and reserve symmetric Duhem-Quine arbitration for solve-only or read-only assay steps (PR #450). Fix VM top-level lexical const assert binding before re-evaluating HY4.1 Flash.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'duhem-self-test-gate';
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
