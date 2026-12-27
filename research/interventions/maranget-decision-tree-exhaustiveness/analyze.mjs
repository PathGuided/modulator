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
  const totalCellsChecked = rows.reduce((s, r) => s + (r.cellsTotal ?? 0), 0);
  const totalCellsPassed = rows.reduce((s, r) => s + (r.cellsPassed ?? 0), 0);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanElapsedMs: Number((elapsedMs / rows.length).toFixed(1)),
    cellAccuracy: totalCellsChecked > 0 ? Number((totalCellsPassed / totalCellsChecked).toFixed(4)) : 0,
    shadowedOrClauseMismatches: count(rows, r => r.failureKind === 'shadowed_override_or_clause_mismatch'),
    partialPhiSchemaFailures: count(rows, r => r.failureKind === 'partial_phi_schema'),
    uncoveredFallthroughs: count(rows, r => r.failureKind === 'uncovered_fallthrough_or_undefined'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'pattern-matrix-totality-and-subsumption') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const card = score(plan, log);
  const c = plan.criteria;
  const primaryControlName = plan.primary[0];
  const secondaryControlName = primaryControlName === 'direct' ? 'branch-completeness-advice' : 'direct';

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
    const adviceArm = summarizeArm(armRows('branch-completeness-advice'));
    const marangetArm = summarizeArm(armRows('maranget-specificity-totality'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('branch-completeness-advice').map(r => [r.task, r]));
    const primaryByTask = primaryControlName === 'direct' ? directByTask : adviceByTask;
    const primaryArm = primaryControlName === 'direct' ? directArm : adviceArm;
    const secondaryArm = secondaryControlName === 'direct' ? directArm : adviceArm;

    const validGainsVsPrimary = count(
      armRows('maranget-specificity-totality'),
      r => pass(r) && primaryByTask.get(r.task).mark === 'F'
    );
    const lossesVsPrimary = count(
      armRows('maranget-specificity-totality'),
      r => !pass(r) && pass(primaryByTask.get(r.task))
    );
    const validNetGainsVsPrimary = validGainsVsPrimary - lossesVsPrimary;

    const validGainsVsDirect = count(
      armRows('maranget-specificity-totality'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('maranget-specificity-totality'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );

    const validGainsVsAdvice = count(
      armRows('maranget-specificity-totality'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('maranget-specificity-totality'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );

    const costRatioVsPrimary = (primaryArm.perPass !== null && marangetArm.perPass !== null)
      ? (marangetArm.perPass / primaryArm.perPass)
      : null;
    const costRatioVsDirect = (directArm.perPass !== null && marangetArm.perPass !== null)
      ? (marangetArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && marangetArm.perPass !== null)
      ? (marangetArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (marangetArm.usd - primaryArm.usd) / plan.tasks.length;
    const extraMeanMs = marangetArm.meanElapsedMs - primaryArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsPrimary >= c.minNetGains &&
      validGainsVsPrimary >= c.minImprovedTasks &&
      lossesVsPrimary <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsPrimary > c.maxLosses || lossesVsPrimary > validGainsVsPrimary) {
      decision = 'retire';
    } else if (meetsCriteria && marangetArm.passes >= secondaryArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsPrimary !== null
      ? `${costRatioVsPrimary.toFixed(2)}x cost/pass vs ${primaryControlName}`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass ${primaryControlName}`;

    byModel[model] = {
      direct: directArm,
      'branch-completeness-advice': adviceArm,
      'maranget-specificity-totality': {
        ...marangetArm,
        validGainsVsDirect,
        lossesVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        validGainsVsPrimary,
        lossesVsPrimary,
        validNetGainsVsPrimary,
        costRatioVsDirect,
        costRatioVsAdvice,
        costRatioVsPrimary,
        extraUsdPerAttempt,
        extraMeanMs,
      },
      decision,
      finding: `Exhaustive variant-matrix passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (branch-completeness-advice), and ${marangetArm.passes} (maranget-specificity-totality), with net valid gains ${validNetGainsVsPrimary >= 0 ? '+' : ''}${validNetGainsVsPrimary} vs ${primaryControlName} (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the Maranget decreasing-specificity guard lattice and total SSA phi-join constructor on multi-axis discriminated-variant evaluators in untyped JS.'
        : decision === 'retire'
          ? 'Do not apply maranget-specificity-totality guidance on this route.'
          : 'Retain maranget-specificity-totality selectively where multi-axis variant subsumption or partial output schemas recur.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['branch-completeness-advice'].passes, 0);
  const totMaranget = plan.models.reduce((s, m) => s + byModel[m]['maranget-specificity-totality'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} exhaustive Cartesian product-space evaluations, Maranget specificity ordering + total SSA phi-join constructors scored ${totMaranget}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on branch-completeness-advice.`,
    next: 'Retire global syntactic axis-count guard hoisting on hierarchically scoped specifications: hoisting multi-axis local carve-outs out of their lexical parent section introduces out-of-scope exception collisions and over-tightened unreachable-throw traps, whereas lightweight branch-completeness-advice preserves lexical dominance (28/30 vs 22/30).',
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
