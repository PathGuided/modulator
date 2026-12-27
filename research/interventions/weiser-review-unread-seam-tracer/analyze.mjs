import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
};

export const TRIAL_ID = 'multifile-weiser-unread-seam-review-repair';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const defectRows = rows.filter((r) => r.hasSeamDefect);
  const cleanRows = rows.filter((r) => !r.hasSeamDefect);
  return {
    passes,
    seamDefectPasses: count(defectRows, pass),
    cleanPrPasses: count(cleanRows, pass),
    reviewerRecallOnDefects: count(defectRows, (r) => r.verdict === 'needs-fix'),
    reviewerFalseApproveDefects: count(defectRows, (r) => r.verdict === 'pass'),
    reviewerFalseAlarmsOnClean: count(cleanRows, (r) => r.verdict === 'needs-fix'),
    cleanPrSpoiledByRepair: count(cleanRows, (r) => r.verdict === 'needs-fix' && r.mark !== 'P'),
    weiserSliceEmittedEpisodes: count(rows, (r) => r.weiserSliceEmitted),
    verdictHoldsUsed: count(rows, (r) => r.verdictHolds > 0),
    seamContractFails: count(rows, (r) => r.failureKind === 'cross_file_seam_contract_failed'),
    unitSuiteFails: count(rows, (r) => r.failureKind === 'changed_unit_suite_failed'),
    reviewTurnExhaustedFails: count(rows, (r) => r.failureKind === 'review_turn_exhausted'),
    repairTurnExhaustedFails: count(rows, (r) => r.failureKind === 'repair_turn_exhausted'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanSeamReads: Number(mean(rows, (r) => r.seamReads).toFixed(2)),
    meanOutsideDiffReads: Number(mean(rows, (r) => r.outsideDiffReads).toFixed(2)),
    meanReviewTurns: Number(mean(rows, (r) => r.reviewTurns).toFixed(2)),
    meanRepairTurns: Number(mean(rows, (r) => r.repairTurns).toFixed(2)),
    meanTotalLlmCalls: Number(mean(rows, (r) => r.calls.length).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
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
      assert.ok(
        Array.isArray(r.calls) && r.calls.length === r.reviewTurns + r.repairTurns && r.reviewTurns >= 1,
        `Invalid call accounting on ${r.task}/${r.arm}`,
      );
      for (const c of r.calls) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const stock = summarizeArm(armRows('stock-no-trace-callers'));
    const prose = summarizeArm(armRows('shipped-prose-trace-callers'));
    const weiser = summarizeArm(armRows('weiser-unread-seam-cone-tracer'));

    const stockByTask = new Map(armRows('stock-no-trace-callers').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('shipped-prose-trace-callers').map((r) => [r.task, r]));
    const proseRows = armRows('shipped-prose-trace-callers');
    const weiserRows = armRows('weiser-unread-seam-cone-tracer');

    armSummaries[model] = {
      'stock-no-trace-callers': stock,
      'shipped-prose-trace-callers': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'weiser-unread-seam-cone-tracer': {
        ...weiser,
        gainsVsProse: count(weiserRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(weiserRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(weiserRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
        gainsVsStock: count(weiserRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(weiserRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(weiserRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledStock = 0;
  let pooledProse = 0;
  let pooledWeiser = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-no-trace-callers'];
    const prose = sums['shipped-prose-trace-callers'];
    const weiser = sums['weiser-unread-seam-cone-tracer'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledWeiser += weiser.passes;

    let decision = 'hold';
    if (m.status === 'promising' && weiser.passes >= stock.passes) {
      decision = 'advance';
    } else if (m.status === 'harmful' || m.losses > m.validGains || weiser.passes < Math.min(stock.passes, prose.passes)) {
      decision = 'retire';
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
      finding: `Passes out of 10: ${stock.passes} (stock-no-trace-callers: defectRecall ${stock.reviewerRecallOnDefects}/7, falseAlarms ${stock.reviewerFalseAlarmsOnClean}/3, meanSeamReads ${stock.meanSeamReads}), ${prose.passes} (shipped-prose-trace-callers: defectRecall ${prose.reviewerRecallOnDefects}/7, falseAlarms ${prose.reviewerFalseAlarmsOnClean}/3, meanSeamReads ${prose.meanSeamReads}), and ${weiser.passes} (weiser-unread-seam-cone-tracer: defectRecall ${weiser.reviewerRecallOnDefects}/7, falseAlarms ${weiser.reviewerFalseAlarmsOnClean}/3, meanSeamReads ${weiser.meanSeamReads}; +${m.validGains} valid / -${m.losses} vs shipped-prose-trace-callers, +${weiser.gainsVsStock}/-${weiser.lossesVsStock} vs stock, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Upgrade shipped `"trace-callers"` (`packs/universal/pack.json:477-501`, `src/detectors/universal-review.mjs:68-86`, `src/review-gates.mjs:59-60, 252-261`) with $0-LLM Weiser 1-hop unread diff-seam coordinates (`path:L<line>`) subtracting already-read files.'
          : decision === 'retire'
            ? 'Retire Weiser unread seam cone tracer on this route due to regressions below shipped trace-callers.'
            : 'Hold Weiser unread seam cone tracer on this route pending larger-fanout holdout calibration.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 14-file two-stage (Isolated Review -> Builder Repair) passes across 30 episodes/arm: ${pooledStock}/30 stock-no-trace-callers, ${pooledProse}/30 shipped-prose-trace-callers (primary[0]), and ${pooledWeiser}/30 weiser-unread-seam-cone-tracer (primary[1]). Route decisions: ${decisionsSummary}.`,
    next: 'Replace generic `"trace-callers"` prose (`packs/universal/pack.json:477-501`) and `read_outside_diff` single-file satisficing (`src/detectors/universal-review.mjs:68-86`) with a $0-LLM static 1-hop import/barrel-reexport unread seam cone tracer (`<= 6` `path:L<line>` entries, silent once all 1-hop seams are read).',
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
