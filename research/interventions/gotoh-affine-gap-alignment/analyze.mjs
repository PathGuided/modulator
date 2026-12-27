import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const elapsedMs = rows.reduce((s, r) => s + r.elapsedMs, 0);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanElapsedMs: Number((elapsedMs / rows.length).toFixed(1)),
    cubicGapScanTimeouts: count(rows, r => r.failureKind === 'cubic_gap_scan_timeout'),
    bellmanCrossoverOrSuboptimalScores: count(rows, r => r.failureKind === 'bellman_crossover_or_suboptimal_score'),
    stateJumpingTracebackMismatches: count(rows, r => r.failureKind === 'state_jumping_traceback_mismatch'),
    sequenceReconstructionOrBandViolations: count(rows, r => r.failureKind === 'sequence_reconstruction_or_band_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'three-state-affine-gap-sequence-alignment') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('affine-gap-dp-advice'));
    const gotohArm = summarizeArm(armRows('gotoh-three-matrix-state-machine'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('affine-gap-dp-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('gotoh-three-matrix-state-machine'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('gotoh-three-matrix-state-machine'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('gotoh-three-matrix-state-machine'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('gotoh-three-matrix-state-machine'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && gotohArm.perPass !== null)
      ? (gotohArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && gotohArm.perPass !== null)
      ? (gotohArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (gotohArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = gotohArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && gotohArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'affine-gap-dp-advice': adviceArm,
      'gotoh-three-matrix-state-machine': {
        ...gotohArm,
        validGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        validNetGainsVsAdvice,
        costRatioVsDirect,
        costRatioVsAdvice,
        extraUsdPerAttempt,
        extraMeanMs,
      },
      decision,
      finding: `Affine-gap sequence alignment passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (affine-gap-dp-advice), and ${gotohArm.passes} (gotoh-three-matrix-state-machine), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject Gotoh multi-state (`M`, `D`, `I`) flat typed-array tables, `-Infinity` boundary & adjacent-indel (`I <-> D`) transitions, and state-locked `(i, j, st)` traceback on affine-gap sequence and trace alignment tasks.'
        : decision === 'retire'
          ? 'Do not apply gotoh-three-matrix-state-machine guidance on this route.'
          : 'Retain gotoh-three-matrix-state-machine selectively where 1-matrix `prevOp` Bellman violations, adjacent `I <-> D` switches, or state-jumping tracebacks defeat unguided generation.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['affine-gap-dp-advice'].passes, 0);
  const totGotoh = plan.models.reduce((s, m) => s + byModel[m]['gotoh-three-matrix-state-machine'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} global, local, dovetail, glocal, banded, asymmetric, spliced-intron, quality-weighted, and piecewise-concave affine-gap alignment evaluations, Gotoh three-matrix state-machine + state-locked traceback guidance scored ${totGotoh}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on affine-gap-dp-advice.`,
    next: 'Apply Gotoh multi-state DP (`M`, `D`, `I` + state-locked traceback) on linear/affine and piecewise-concave gap objectives; route arbitrary non-piecewise logarithmic/convex gap penalties (`g(L) = a + b * log(L)`) to Miller-Myers (1988) O(NM log(N+M)) concave-minima candidate lists.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}, got ${a.status} (${a.reasons.join(', ')})`);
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
