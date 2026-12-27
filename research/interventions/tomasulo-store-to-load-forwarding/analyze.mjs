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
    uniqueGhostHazards: count(rows, (r) => r.failureKind === 'unique_constraint_ghost_hazard'),
    secondaryQueryHazards: count(rows, (r) => r.failureKind === 'secondary_query_forwarding_hazard'),
    aggregateDeltaHazards: count(rows, (r) => r.failureKind === 'aggregate_delta_incoherence'),
    savepointSquashHazards: count(rows, (r) => r.failureKind === 'savepoint_squash_hazard'),
    commitFlushHazards: count(rows, (r) => r.failureKind === 'commit_flush_mismatch'),
    otherMutationHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'unique_constraint_ghost_hazard',
          'secondary_query_forwarding_hazard',
          'aggregate_delta_incoherence',
          'savepoint_squash_hazard',
          'commit_flush_mismatch',
        ].includes(r.failureKind),
    ),
    meanTracesPassed: Number(
      (rows.reduce((s, r) => s + (r.tracesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'write-buffer-hazard-forwarding') {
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
    const adviceArm = summarizeArm(armRows('cache-coherence-advice'));
    const tomasuloArm = summarizeArm(armRows('tomasulo-forwarding-view'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(armRows('cache-coherence-advice').map((r) => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('tomasulo-forwarding-view'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('tomasulo-forwarding-view'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('tomasulo-forwarding-view'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('tomasulo-forwarding-view'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('tomasulo-forwarding-view'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && tomasuloArm.perPass !== null
        ? tomasuloArm.perPass / directArm.perPass
        : directArm.perPass === null && tomasuloArm.perPass !== null
          ? 0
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
      costRatioVsDirect !== null && costRatioVsDirect > 0
        ? `${costRatioVsDirect.toFixed(2)}x`
        : tomasuloArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'cache-coherence-advice': adviceArm,
      'tomasulo-forwarding-view': {
        ...tomasuloArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Buffered overlay passes out of 10 (80 x 36-op traces each) were ${directArm.passes} (direct), ${adviceArm.passes} (cache-coherence-advice), and ${tomasuloArm.passes} (tomasulo-forwarding-view), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Tomasulo store-buffer forwarding, tombstone shadowing, base-delta aggregate reconciliation, and per-savepoint undo-log squash guidance on buffered storage/overlay implementation steps.'
          : decision === 'retire'
            ? 'Do not apply Tomasulo store-buffer forwarding guidance on this route.'
            : 'Hold Tomasulo store-buffer forwarding guidance pending holdout verification or active-control disambiguation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated explicit Tomasulo (1967) store-buffer forwarding, tombstone shadowing, base-delta aggregate reconciliation, and per-savepoint undo-log squashing against direct synthesis and matched cache-coherence reminders across 10 indexed-backing-store overlay classes.',
    next: 'Scope store-buffer forwarding guidance to uncommitted read-your-writes transactional overlays and suppress on MVCC snapshot-isolation historical queries.',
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
