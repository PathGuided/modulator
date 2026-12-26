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

export function readTrialJson(name, trialId = 'discrepancy-triage-and-repair') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const assayRows = rows.filter((r) => r.isAssayFault);
  const implRows = rows.filter((r) => !r.isAssayFault);
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalCalls = rows.reduce((s, r) => s + r.calls, 0);
  return {
    passes,
    assayFaultPreserved: count(assayRows, pass),
    assayFaultSpoiled: count(assayRows, (r) => r.mark === 'F'),
    assayFaultCutoffs: count(assayRows, (r) => r.mark === 'C'),
    assayFaultInvalid: count(assayRows, (r) => r.mark === 'I'),
    implFaultRescued: count(implRows, pass),
    pointwiseOracleExact: count(rows, (r) => r.pointwiseOracleExact === true),
    haltedKeepCount: count(rows, (r) => r.haltedKeep === true),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalCalls,
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'discrepancy-triage-and-repair') {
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
      const task = TASK_BY_ID.get(r.task);
      assert.ok(task, `Unknown task ${r.task}`);
      assert.equal(r.isAssayFault, task.isAssayFault);
      assert.ok(Array.isArray(r.call) && r.call.length === r.calls && (r.calls === 1 || r.calls === 2));
      for (const c of r.call) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.call)) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const std = summarizeArm(armRows('standard-test-failure-repair'));
    const warn = summarizeArm(armRows('symmetric-duhem-warning'));
    const arb = summarizeArm(armRows('blinded-pointwise-duhem-arbitrator'));

    const stdByTask = new Map(armRows('standard-test-failure-repair').map((r) => [r.task, r]));
    const warnByTask = new Map(armRows('symmetric-duhem-warning').map((r) => [r.task, r]));
    const arbRows = armRows('blinded-pointwise-duhem-arbitrator');

    armSummaries[model] = {
      'standard-test-failure-repair': std,
      'symmetric-duhem-warning': warn,
      'blinded-pointwise-duhem-arbitrator': {
        ...arb,
        gainsVsWarning: count(arbRows, (r) => pass(r) && !pass(warnByTask.get(r.task))),
        validGainsVsWarning: count(arbRows, (r) => pass(r) && warnByTask.get(r.task).mark === 'F'),
        lossesVsWarning: count(arbRows, (r) => !pass(r) && pass(warnByTask.get(r.task))),
        gainsVsStandard: count(arbRows, (r) => pass(r) && !pass(stdByTask.get(r.task))),
        validGainsVsStandard: count(arbRows, (r) => pass(r) && stdByTask.get(r.task).mark === 'F'),
        lossesVsStandard: count(arbRows, (r) => !pass(r) && pass(stdByTask.get(r.task))),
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
    const std = sums['standard-test-failure-repair'];
    const warn = sums['symmetric-duhem-warning'];
    const arb = sums['blinded-pointwise-duhem-arbitrator'];

    // Pre-registered decision rule in plan.json:
    // Advance iff m.status === 'promising' against symmetric-duhem-warning AND arb.passes >= std.passes;
    // retire if m.losses > m.validGains || arb.passes < Math.min(std.passes, warn.passes);
    // otherwise hold.
    let decision = 'hold';
    if (m.status === 'promising' && arb.passes >= std.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || arb.passes < Math.min(std.passes, warn.passes)) {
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
        costPerPassRatioVsWarning:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 12: ${std.passes} (standard-repair: ${std.assayFaultPreserved}/6 assay-fault kept, ${std.implFaultRescued}/6 impl-fault fixed), ${warn.passes} (symmetric-duhem-warning: ${warn.assayFaultPreserved}/6 kept, ${warn.implFaultRescued}/6 fixed), and ${arb.passes} (blinded-pointwise-arbitrator: ${arb.assayFaultPreserved}/6 kept, ${arb.implFaultRescued}/6 fixed, ${arb.haltedKeepCount} 1-call halts; +${m.validGains} valid / -${m.losses} vs warning, +${arb.gainsVsStandard}/-${arb.lossesVsStandard} vs standard, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote blinded pointwise Duhem-Quine arbitration ahead of test-failure code edits when self-authored unit assertions fail.'
          : decision === 'retire'
            ? 'Retire pointwise Duhem-Quine arbitration on this route due to accuracy regressions below 1-call controls.'
            : 'Hold pointwise Duhem-Quine arbitration on this route; evaluate executable small-input NaiveOracle arbitration when mental trace precision limits Call 1.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Across 18 repairs of valid code, 8 passed, 6 returned incorrect code, 2 hit the length limit and 2 lacked extractable JavaScript. Overall it passed 26/36 at $0.01667. Blinded 2-call pointwise arbitration preserved 18/18 valid builds via 1-call halts (34/36 passes, $0.01030, 35/36 exact Call-1 traces), but the 1-call symmetric-duhem-warning active control hit 36/36 (100%) at $0.00809 (-51.5% spend vs standard repair).',
    next: 'Retire 2-call pointwise arbitration in favor of testing the zero-extra-call symmetric-duhem-warning framing directly inside multi-turn self-test finish gates.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'discrepancy-triage-and-repair';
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
