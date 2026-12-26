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
    falseInfeasibleOnValidCycles: count(rows, r => r.failureKind === 'false_infeasible_on_valid_cycle'),
    missedContradictoryNegativeCycles: count(rows, r => r.failureKind === 'missed_contradictory_negative_cycle'),
    inequalityOrOptimumViolations: count(rows, r => r.failureKind === 'inequality_or_optimum_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'difference-constraint-cycles-and-potentials') {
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
    const adviceArm = summarizeArm(armRows('constraint-feasibility-advice'));
    const prattArm = summarizeArm(armRows('pratt-supersource-bellman-potentials'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('constraint-feasibility-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('pratt-supersource-bellman-potentials'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('pratt-supersource-bellman-potentials'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('pratt-supersource-bellman-potentials'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('pratt-supersource-bellman-potentials'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && prattArm.perPass !== null)
      ? (prattArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && prattArm.perPass !== null)
      ? (prattArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (prattArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = prattArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && prattArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'constraint-feasibility-advice': adviceArm,
      'pratt-supersource-bellman-potentials': {
        ...prattArm,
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
      finding: `Difference-constraint potential passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (constraint-feasibility-advice), and ${prattArm.passes} (pratt-supersource-bellman-potentials), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the Pratt difference-constraint canonicalization (x[v] - x[u] <= w -> u -> v), universal super-source negative-cycle check, and forward/reversed anchored potential solver on coupled relative-timing, layout, clock-skew, and arbitrage tasks.'
        : decision === 'retire'
          ? 'Do not apply pratt-supersource-bellman-potentials guidance on this route.'
          : 'Retain pratt-supersource-bellman-potentials selectively where bidirectional bounded windows or disconnected negative cycles defeat unguided generation.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['constraint-feasibility-advice'].passes, 0);
  const totPratt = plan.models.reduce((s, m) => s + byModel[m]['pratt-supersource-bellman-potentials'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} coupled difference-constraint evaluations, Pratt super-source Bellman-Ford potentials scored ${totPratt}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on constraint-feasibility-advice.`,
    next: 'Apply Pratt canonicalization and universal super-source Bellman-Ford relaxation on unimodular difference-constraint systems (x[v] - x[u] <= w); route non-difference linear inequalities (a*x[v] + b*x[u] <= w with coeff != +-1) to TVPI or LP Simplex solvers.',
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
