// Offline scorer and paired mechanism analyzer for Study 1 (trace-test-flaw-production-slicer).
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS, TRIAL_ID, readTrialJson } from './tasks.mjs';

export const ROUTES = Object.freeze({
  'deepseek/deepseek-v4.1-flash-1214': [
    'deepseek/deepseek-v4.1-flash-1214',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
});

const isPass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, x) => s + fn(x), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, isPass);
  const usd = sumUsd(rows);
  const maskedRows = rows.filter((r) => r.taskKind === 'masked_prod_defect');
  const cleanSrcRows = rows.filter((r) => r.taskKind === 'clean_src_test_flaw');

  return {
    passes,
    maskedDefectPasses: count(maskedRows, isPass),
    cleanSrcTestFlawPasses: count(cleanSrcRows, isPass),
    reviewerEscalatedProdOnMasked: count(maskedRows, (r) => r.reviewerEscalatedProdFile),
    reviewerFalseProdEscalationOnCleanSrc: count(cleanSrcRows, (r) => r.reviewerEscalatedProdFile),
    reviewerImmediateEscapeResubmits: count(rows, (r) => r.reviewerImmediateEscapeResubmit),
    maskedProdDefectUnfixedFails: count(rows, (r) => r.failureKind === 'masked_prod_defect_unfixed'),
    prodRepairIncompleteFails: count(
      rows,
      (r) => r.failureKind === 'prod_repair_incomplete_or_regressed',
    ),
    cleanSrcSpoiledFails: count(rows, (r) => r.failureKind === 'clean_src_spoiled'),
    vacuousTestFails: count(rows, (r) => r.failureKind === 'test_remained_vacuous_against_fault'),
    unitSuiteFails: count(rows, (r) => r.failureKind === 'workspace_unit_tests_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanReviewerProdReads: Number(mean(rows, (r) => r.reviewerProdReads).toFixed(2)),
    meanReviewerTurns: Number(mean(rows, (r) => r.reviewerTurnsUsed).toFixed(2)),
    meanBuilderTurns: Number(mean(rows, (r) => r.builderTurnsUsed).toFixed(2)),
    meanLlmCalls: Number(mean(rows, (r) => r.calls.length).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
    usd,
    costPerPass: passes > 0 ? usd / passes : null,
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
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1, `Missing call records on ${r.task}`);
      for (const c of r.calls) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0, 'Expected positive billed USD per call');
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10, 'Episode USD sum mismatch');
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const byArm = (arm) => rows.filter((r) => r.arm === arm);
    const proseRows = byArm('shipped-prose-trace-test-flaw');
    const noGateRows = byArm('no-trace-test-flaw-delivery');
    const myersRows = byArm('myers-test-to-prod-callchain-slice');

    const proseSummary = summarizeArm(proseRows);
    const noGateSummary = summarizeArm(noGateRows);
    const myersSummary = summarizeArm(myersRows);

    const proseMap = new Map(proseRows.map((r) => [r.task, r]));
    const noGateMap = new Map(noGateRows.map((r) => [r.task, r]));

    armSummaries[model] = {
      'shipped-prose-trace-test-flaw': {
        ...proseSummary,
        gainsVsNoGate: count(proseRows, (r) => isPass(r) && !isPass(noGateMap.get(r.task))),
        lossesVsNoGate: count(proseRows, (r) => !isPass(r) && isPass(noGateMap.get(r.task))),
      },
      'no-trace-test-flaw-delivery': noGateSummary,
      'myers-test-to-prod-callchain-slice': {
        ...myersSummary,
        gainsVsShippedProse: count(myersRows, (r) => isPass(r) && !isPass(proseMap.get(r.task))),
        validGainsVsShippedProse: count(
          myersRows,
          (r) => isPass(r) && proseMap.get(r.task).mark === 'F',
        ),
        lossesVsShippedProse: count(myersRows, (r) => !isPass(r) && isPass(proseMap.get(r.task))),
        gainsVsNoGate: count(myersRows, (r) => isPass(r) && !isPass(noGateMap.get(r.task))),
        validGainsVsNoGate: count(
          myersRows,
          (r) => isPass(r) && noGateMap.get(r.task).mark === 'F',
        ),
        lossesVsNoGate: count(myersRows, (r) => !isPass(r) && isPass(noGateMap.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledNoGate = 0;
  let pooledProse = 0;
  let pooledMyers = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const prose = sums['shipped-prose-trace-test-flaw'];
    const noGate = sums['no-trace-test-flaw-delivery'];
    const myers = sums['myers-test-to-prod-callchain-slice'];

    pooledNoGate += noGate.passes;
    pooledProse += prose.passes;
    pooledMyers += myers.passes;

    // Strict v2 decision alignment:
    // - retire whenever assessModels reports status === 'harmful' (or passes drop below both controls)
    // - advance only when status === 'promising' AND non-inferior/superior to no-trace-test-flaw-delivery
    // - hold otherwise
    let decision = 'hold';
    if (m.status === 'harmful' || myers.passes < Math.min(prose.passes, noGate.passes)) {
      decision = 'retire';
    } else if (m.status === 'promising' && myers.passes >= noGate.passes) {
      decision = 'advance';
    }

    const deltaUsdStr = `${m.extraUsdPerAttempt >= 0 ? '+' : ''}$${m.extraUsdPerAttempt.toFixed(5)}/attempt`;
    const deltaMsStr = `${m.extraMeanMs >= 0 ? '+' : ''}${Math.round(m.extraMeanMs)}ms`;

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        extraUsdPerAttempt: m.extraUsdPerAttempt,
        extraMeanMs: m.extraMeanMs,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${noGate.passes} (no-trace-test-flaw-delivery: ${noGate.maskedDefectPasses}/7 masked, ${noGate.cleanSrcTestFlawPasses}/3 clean-src), ${prose.passes} (shipped-prose-trace-test-flaw: ${prose.maskedDefectPasses}/7 masked, ${prose.cleanSrcTestFlawPasses}/3 clean-src, prodEscalated ${prose.reviewerEscalatedProdOnMasked}/7, escapeResubmits ${prose.reviewerImmediateEscapeResubmits}/10), and ${myers.passes} (myers-test-to-prod-callchain-slice: ${myers.maskedDefectPasses}/7 masked, ${myers.cleanSrcTestFlawPasses}/3 clean-src, prodEscalated ${myers.reviewerEscalatedProdOnMasked}/7, falseProdEscalation ${myers.reviewerFalseProdEscalationOnCleanSrc}/3; +${m.validGains} valid / -${m.losses} vs shipped-prose-trace-test-flaw, +${myers.gainsVsNoGate}/-${myers.lossesVsNoGate} vs no-gate, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Upgrade `"trace-test-flaw"` (`packs/universal/pack.json:573-598`, `src/detectors/universal-review.mjs:199-217, 243-263`, `src/review-gates.mjs:62-64, 338-346`) on this route to attach the $0-LLM 1-2 hop `[Covered Production Call-Chain Slice]` and eliminate the vacuous 0-read escape hatch.'
          : decision === 'retire'
            ? 'Retire `myers-test-to-prod-callchain-slice` on this route due to paired regressions exceeding the registered loss threshold.'
            : 'Hold `myers-test-to-prod-callchain-slice` on this route pending larger holdout replication across deeper dynamic-dispatch call graphs.',
    };
  }

  const routeVerdicts = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled end-to-end (Post-R0 Reviewer Gate -> Multi-Turn Builder Repair) passes across 30 14-file episodes/arm: ${pooledNoGate}/30 no-trace-test-flaw-delivery, ${pooledProse}/30 shipped-prose-trace-test-flaw (primary[0]), and ${pooledMyers}/30 myers-test-to-prod-callchain-slice (primary[1]). Per-model decisions: ${routeVerdicts}.`,
    next: 'Use per-model profile gating when upgrading `trace_prod_from_test_flaw` in `src/review-gates.mjs`, preserving clean-src test-only specificity while attaching 1-2 hop barrel-resolved production function slices on advancing routes.',
  };

  summarize(plan, result);
  return { plan, result };
}

if (import.meta.main) {
  const { result } = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  if (process.argv.includes('--write')) {
    const outUrl = new URL(`./trials/${TRIAL_ID}/result.json`, import.meta.url);
    writeFileSync(outUrl, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outUrl.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', TRIAL_ID));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
