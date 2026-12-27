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
  const failureTaxonomy = {};
  for (const r of rows) {
    if (r.failureKind) {
      failureTaxonomy[r.failureKind] = (failureTaxonomy[r.failureKind] ?? 0) + 1;
    }
  }
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    failureTaxonomy,
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'state-based-join-semilattice-convergence') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const card = score(plan, log);
  const c = plan.criteria;
  const [primaryControlName, treatmentName] = plan.primary;
  assert.equal(treatmentName, 'cvrdt-join-semilattice');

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
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('eventual-consistency-advice'));
    const cvrdtArm = summarizeArm(armRows('cvrdt-join-semilattice'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('eventual-consistency-advice').map(r => [r.task, r]));
    const primaryByTask = primaryControlName === 'direct' ? directByTask : adviceByTask;
    const primaryControlArm = primaryControlName === 'direct' ? directArm : adviceArm;

    const validGainsVsPrimary = count(
      armRows('cvrdt-join-semilattice'),
      r => pass(r) && primaryByTask.get(r.task).mark === 'F'
    );
    const lossesVsPrimary = count(
      armRows('cvrdt-join-semilattice'),
      r => !pass(r) && pass(primaryByTask.get(r.task))
    );
    const validNetGainsVsPrimary = validGainsVsPrimary - lossesVsPrimary;

    const validGainsVsDirect = count(
      armRows('cvrdt-join-semilattice'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('cvrdt-join-semilattice'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );

    const validGainsVsAdvice = count(
      armRows('cvrdt-join-semilattice'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('cvrdt-join-semilattice'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );

    const costRatioVsPrimary = (primaryControlArm.perPass !== null && cvrdtArm.perPass !== null)
      ? (cvrdtArm.perPass / primaryControlArm.perPass)
      : null;

    const meetsCriteria =
      validNetGainsVsPrimary >= c.minNetGains &&
      validGainsVsPrimary >= c.minImprovedTasks &&
      lossesVsPrimary <= c.maxLosses &&
      costRatioVsPrimary !== null &&
      costRatioVsPrimary <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsPrimary > c.maxLosses || lossesVsPrimary > validGainsVsPrimary) {
      decision = 'retire';
    } else if (meetsCriteria && cvrdtArm.passes >= directArm.passes && cvrdtArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsPrimary !== null ? `${costRatioVsPrimary.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      direct: directArm,
      'eventual-consistency-advice': adviceArm,
      'cvrdt-join-semilattice': {
        ...cvrdtArm,
        validGainsVsPrimary,
        lossesVsPrimary,
        validNetGainsVsPrimary,
        validGainsVsDirect,
        lossesVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsPrimary,
      },
      decision,
      finding: `Passing 4-replica CvRDT stores out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (eventual-consistency-advice), and ${cvrdtArm.passes} (cvrdt-join-semilattice), at ${ratioTxt} cost per pass vs ${primaryControlName}.`,
      next: decision === 'advance'
        ? 'Prescribe Shapiro et al. (2011) product join-semilattice decomposition on monotonic offline-first and gossip synchronization tasks, gated off on non-monotonic CALM-violating escrow invariants.'
        : decision === 'retire'
          ? 'Do not apply CvRDT join-semilattice prompt rules on this route.'
          : 'Replicate on multi-file sync stores or delta-state CRDT compaction workloads.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'State-based CvRDT product join-semilattice decomposition (Shapiro et al. 2011) tests whether explicit monotonic atoms (G/PN-Counter, tagged OR-Set tombstones, and total-order LWW registers) eliminate zombie resurrections, non-idempotent counter drift, and tie-break divergence across 24-permutation 4-replica gossip schedules.',
    next: 'Scope CvRDT join-semilattice guidance to CALM-monotonic replicated state stores while excluding serializable non-negative balance invariants.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}`);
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
