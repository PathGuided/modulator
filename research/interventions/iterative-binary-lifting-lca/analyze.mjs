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
    callStackOverflowsOnDeepTrees: count(rows, r => r.failureKind === 'call_stack_overflow_on_deep_tree'),
    linearClimbOrRerootTimeouts: count(rows, r => r.failureKind === 'linear_climb_or_reroot_timeout'),
    pathMonoidOrLcaOffByOnes: count(rows, r => r.failureKind === 'path_monoid_or_lca_off_by_one'),
    rerootedOrSteinerIdentityBugs: count(rows, r => r.failureKind === 'rerooted_or_steiner_identity_bug'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'stack-safe-deep-tree-lca-and-path-monoids') {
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
    const adviceArm = summarizeArm(armRows('deep-tree-logarithmic-advice'));
    const lcaArm = summarizeArm(armRows('iterative-bfs-binary-lifting'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('deep-tree-logarithmic-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('iterative-bfs-binary-lifting'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('iterative-bfs-binary-lifting'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('iterative-bfs-binary-lifting'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('iterative-bfs-binary-lifting'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && lcaArm.perPass !== null)
      ? (lcaArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && lcaArm.perPass !== null)
      ? (lcaArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (lcaArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = lcaArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && lcaArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'deep-tree-logarithmic-advice': adviceArm,
      'iterative-bfs-binary-lifting': {
        ...lcaArm,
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
      finding: `Deep-tree LCA & path-monoid passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (deep-tree-logarithmic-advice), and ${lcaArm.passes} (iterative-bfs-binary-lifting), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject iterative queue-BFS rooting, Int32Array binary-lifting ancestor/monoid jump tables, LCA vertex-inclusion rules, and 3-LCA/4-LCA unrooted identities on deep hierarchical tree query engines.'
        : decision === 'retire'
          ? 'Do not apply iterative-bfs-binary-lifting guidance on this route.'
          : 'Retain iterative-bfs-binary-lifting selectively where V8 recursive DFS stack overflow, asymmetric path monoids, or unrooted virtual-root/Steiner queries defeat unguided generation.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['deep-tree-logarithmic-advice'].passes, 0);
  const totLca = plan.models.reduce((s, m) => s + byModel[m]['iterative-bfs-binary-lifting'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} deep-tree LCA, vertex/edge path-monoid, asymmetric corridor, and dynamic virtual-root/Steiner evaluations, stack-safe iterative BFS + binary-lifting guidance scored ${totLca}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on deep-tree-logarithmic-advice.`,
    next: 'Apply iterative queue-BFS rooting and Int32Array binary-lifting jump tables (`LOG = 16`) on static deep hierarchical trees (`N <= 30,000`); route dynamic edge-mutating forest topologies (`link` / `cut` interleaved with path queries) to Sleator-Tarjan (1983) Dynamic Link-Cut Trees.',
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
