import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    cutOrDisjointSoundnessHazards: count(
      rows,
      (r) => r.failureKind === 'basic_disjointness_or_cut_soundness_error',
    ),
    greedyBridgeTrapHazards: count(
      rows,
      (r) => r.failureKind === 'greedy_bridge_trap_false_unreachability',
    ),
    suboptimalOrSplitHazards: count(
      rows,
      (r) => r.failureKind === 'suboptimal_greedy_pair_or_node_split_leak',
    ),
    scaleOrTimeoutHazards: count(
      rows,
      (r) =>
        r.failureKind === 'high_scale_timeout_or_large_graph_drift' ||
        r.failureKind === 'infinite_loop_or_timeout',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'basic_disjointness_or_cut_soundness_error',
          'greedy_bridge_trap_false_unreachability',
          'suboptimal_greedy_pair_or_node_split_leak',
          'high_scale_timeout_or_large_graph_drift',
          'infinite_loop_or_timeout',
        ].includes(r.failureKind),
    ),
    meanGatesPassed: Number(
      (rows.reduce((s, r) => s + (r.gatesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'reduced-cost-survivable-disjoint-routing') {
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
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('disjoint-backup-routing-advice'));
    const suurballeArm = summarizeArm(armRows('suurballe-reduced-cost-augmentation'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('disjoint-backup-routing-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('suurballe-reduced-cost-augmentation'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('suurballe-reduced-cost-augmentation'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('suurballe-reduced-cost-augmentation'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('suurballe-reduced-cost-augmentation'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('suurballe-reduced-cost-augmentation'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && suurballeArm.perPass !== null
        ? suurballeArm.perPass / directArm.perPass
        : null;

    const netGainsAll = allGainsVsDirect - lossesVsDirect;
    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      netGainsAll >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      costRatioVsDirect !== null &&
      costRatioVsDirect <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const ratioTxt =
      costRatioVsDirect !== null
        ? `${costRatioVsDirect.toFixed(2)}x`
        : suurballeArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'disjoint-backup-routing-advice': adviceArm,
      'suurballe-reduced-cost-augmentation': {
        ...suurballeArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Survivable disjoint shortest-path passes out of 10 (4 gates each: cut soundness, Suurballe bridge-trap rescue, interlacing residual optimality, 2.4k-3.6k node scale throughput) were ${directArm.passes} (direct), ${adviceArm.passes} (disjoint-backup-routing-advice), and ${suurballeArm.passes} (suurballe-reduced-cost-augmentation), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Suurballe reduced-cost residual augmentation and opposite-arc cancellation guidance on edge-disjoint and node-disjoint survivable routing tasks.'
          : decision === 'retire'
            ? 'Do not apply Suurballe reduced-cost augmentation guidance on this route.'
            : 'Hold Suurballe reduced-cost augmentation guidance pending holdout verification or lower-baseline route scoping.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Suurballe (1974) + Suurballe-Tarjan (1984) non-negative reduced-cost residual augmentation and opposite-arc cancellation against direct synthesis and 1-sentence residual-routing advice across 10 survivable network routing tasks.',
    next: 'Scope Suurballe reduced-cost augmentation to polynomial edge-disjoint and node-split survivable path-pair problems, excluding NP-complete non-local SRLG and min-max-delay disjoint path problems.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}, got ${a.status}`);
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
