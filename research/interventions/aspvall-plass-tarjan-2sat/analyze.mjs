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
    callStackOverflowsOnImplicationChains: count(rows, r => r.failureKind === 'call_stack_overflow_on_implication_chain'),
    quadraticMutexOrBacktrackTimeouts: count(rows, r => r.failureKind === 'quadratic_mutex_or_backtrack_timeout'),
    falseSatisfiabilityOrOptimumVerdicts: count(rows, r => r.failureKind === 'false_satisfiability_or_optimum_verdict'),
    sccPolarityOrConstraintViolations: count(rows, r => r.failureKind === 'scc_polarity_or_constraint_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'implication-scc-and-atmostone-configuration') {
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
    const adviceArm = summarizeArm(armRows('boolean-constraint-propagation-advice'));
    const aptArm = summarizeArm(armRows('apt-iterative-implication-scc'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('boolean-constraint-propagation-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('apt-iterative-implication-scc'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('apt-iterative-implication-scc'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('apt-iterative-implication-scc'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('apt-iterative-implication-scc'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && aptArm.perPass !== null)
      ? (aptArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && aptArm.perPass !== null)
      ? (aptArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (aptArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = aptArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && aptArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'boolean-constraint-propagation-advice': adviceArm,
      'apt-iterative-implication-scc': {
        ...aptArm,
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
      finding: `2-SAT implication & Sinz atMostOne passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (boolean-constraint-propagation-advice), and ${aptArm.passes} (apt-iterative-implication-scc), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject Aspvall-Plass-Tarjan contrapositive literal encoding, Sinz O(k) sequential-counter prefix auxiliaries, and stack-safe iterative Tarjan sink-first polarity on coupled binary configuration, scheduling, and mutex tasks.'
        : decision === 'retire'
          ? 'Do not apply apt-iterative-implication-scc guidance on this route.'
          : 'Retain apt-iterative-implication-scc selectively where large k-way atMostOne groups, 12,000-deep implication chains, or SCC polarity inversions defeat unguided generation.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['boolean-constraint-propagation-advice'].passes, 0);
  const totApt = plan.models.reduce((s, m) => s + byModel[m]['apt-iterative-implication-scc'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} coupled 2-SAT configuration, dual-slot scheduling, bottleneck min-max threshold, and large k-way atMostOne evaluations, Aspvall-Plass-Tarjan iterative SCC + Sinz O(k) prefix guidance scored ${totApt}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on boolean-constraint-propagation-advice.`,
    next: 'Apply Aspvall-Plass-Tarjan contrapositive implication graphs with Sinz O(k) atMostOne prefix chains and iterative Tarjan SCC on binary 2-CNF + atMostOne systems; route k >= 3 disjunctive clauses (atLeastOne of size >= 3, 3-coloring, general k-SAT) to CDCL SAT or CP-SAT solvers.',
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
