import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, TASK_BY_ID, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const passRows = rows.filter(pass);
  const defectiveRows = rows.filter((r) => TASK_BY_ID.get(r.task).groundTruth === 'defective');
  const cleanRows = rows.filter((r) => TASK_BY_ID.get(r.task).groundTruth === 'clean');
  return {
    passes,
    defectiveRecallPasses: count(defectiveRows, pass),
    cleanSpecificityPasses: count(cleanRows, pass),
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanTurns: Number((rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length).toFixed(2)),
    meanTurnsOnPass:
      passRows.length > 0
        ? Number((passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length).toFixed(2))
        : null,
    totalGrepCalls: rows.reduce((s, r) => s + (r.grepCalls ?? 0), 0),
    totalReadCalls: rows.reduce((s, r) => s + (r.readCalls ?? 0), 0),
    falseNegativeMissedBugs: count(
      rows,
      (r) => r.failureKind === 'false_negative_missed_boundary_bug',
    ),
    falsePositiveOnCleanDiffs: count(
      rows,
      (r) => r.failureKind === 'false_positive_on_clean_diff',
    ),
    wrongFileOrNoisyClaims: count(
      rows,
      (r) => r.failureKind === 'wrong_file_or_noisy_blocking_claim',
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'multifile-isolated-review-boundary-caller-brief') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats,
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter((r) => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1);
      for (const subCall of r.calls) {
        assert.equal(subCall.model, model);
        assert.equal(subCall.pin, pin);
        assert.equal(subCall.provider, provider);
      }
      assert.ok(r.usd > 0 && Math.abs(r.usd - r.call.usd) < 1e-12);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const baseArm = summarizeArm(armRows('stock-numstat-review-brief'));
    const proseArm = summarizeArm(armRows('caller-audit-emphasis-brief'));
    const stampArm = summarizeArm(armRows('stamp-interface-delta-brief'));

    const baseByTask = new Map(armRows('stock-numstat-review-brief').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('caller-audit-emphasis-brief').map((r) => [r.task, r]));

    const validGainsVsBase = count(
      armRows('stamp-interface-delta-brief'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('stamp-interface-delta-brief'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('stamp-interface-delta-brief'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsProse = count(
      armRows('stamp-interface-delta-brief'),
      (r) => pass(r) && proseByTask.get(r.task).mark === 'F',
    );
    const lossesVsProse = count(
      armRows('stamp-interface-delta-brief'),
      (r) => !pass(r) && pass(proseByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (stampArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (stampArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && stampArm.perPass !== null
        ? stampArm.perPass / baseArm.perPass
        : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      stampArm.passes >= proseArm.passes;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-numstat-review-brief': baseArm,
      'caller-audit-emphasis-brief': proseArm,
      'stamp-interface-delta-brief': {
        ...stampArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsProse,
        lossesVsProse,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Isolated multi-turn review accuracy out of 10 (7 cross-boundary defective diffs + 3 clean diffs across 14-file ESM repos) was ${baseArm.passes} (stock-numstat-review-brief: ${baseArm.defectiveRecallPasses}/7 defective, ${baseArm.cleanSpecificityPasses}/3 clean), ${proseArm.passes} (caller-audit-emphasis-brief: ${proseArm.defectiveRecallPasses}/7 defective, ${proseArm.cleanSpecificityPasses}/3 clean), and ${stampArm.passes} (stamp-interface-delta-brief: ${stampArm.defectiveRecallPasses}/7 defective, ${stampArm.cleanSpecificityPasses}/3 clean), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM STAMP Cross-Boundary Interface Delta Map into src/adapters/review-brief.mjs (readChange / buildReviewBrief).'
          : decision === 'retire'
            ? 'Do not enable STAMP interface delta summaries on this review route.'
            : 'Hold STAMP interface delta summaries pending multi-language review evaluation.',
    };
  }

  const passes = (arm) => count(log.outcomes, (r) => r.arm === arm && pass(r));
  const finalResult = {
    ...card,
    byModel,
    finding:
      `STAMP scored ${passes('stamp-interface-delta-brief')}/30 versus ${passes('stock-numstat-review-brief')}/30 for stock and ${passes('caller-audit-emphasis-brief')}/30 for prose under a grader that could credit the SVG path alone. The 90 recorded reviews cannot be regraded from the saved marks.`,
    next: 'Keep STAMP disabled. Hold on DeepSeek and HY pending further evaluation with the corrected grader and retire on Mistral.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising status for ${a.model}, got ${a.status}`);
    }
  }
  return finalResult;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  const saved = readTrialJson('result');
  assert.ok(isDeepStrictEqual(result, saved), 'analyze() output does not match saved result.json');
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
