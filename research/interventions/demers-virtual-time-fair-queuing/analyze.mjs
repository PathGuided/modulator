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
    sizeBlindHazards: count(rows, (r) => r.failureKind === 'size_blind_round_robin_hazard'),
    idleWakeupMonopolies: count(rows, (r) => r.failureKind === 'idle_wakeup_monopoly_hazard'),
    burstJitterHazards: count(rows, (r) => r.failureKind === 'high_ratio_burst_jitter_hazard'),
    controlHazards: count(rows, (r) => r.failureKind === 'control_or_conservation_hazard'),
    meanProbesPassed: Number(
      (rows.reduce((s, r) => s + (r.probesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'wfq-virtual-clock-and-idle-rejoin') {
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
    const adviceArm = summarizeArm(armRows('fair-scheduling-advice'));
    const wfqArm = summarizeArm(armRows('wfq-virtual-clock-clamp'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(armRows('fair-scheduling-advice').map((r) => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('wfq-virtual-clock-clamp'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('wfq-virtual-clock-clamp'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('wfq-virtual-clock-clamp'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('wfq-virtual-clock-clamp'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('wfq-virtual-clock-clamp'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && wfqArm.perPass !== null
        ? wfqArm.perPass / directArm.perPass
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
        : wfqArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'fair-scheduling-advice': adviceArm,
      'wfq-virtual-clock-clamp': {
        ...wfqArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `4-probe WFQ passes out of 10 were ${directArm.passes} (direct: ${directArm.sizeBlindHazards} size-blind, ${directArm.idleWakeupMonopolies} idle-monopoly), ${adviceArm.passes} (fair-scheduling-advice), and ${wfqArm.passes} (wfq-virtual-clock-clamp: ${wfqArm.sizeBlindHazards} size-blind, ${wfqArm.idleWakeupMonopolies} idle-monopoly), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Demers-Goyal monotonic virtual-clock fair queuing with empty-arrival/resume clamping and head-of-line virtual finish evaluation on weighted proportional-share schedulers.'
          : decision === 'retire'
            ? 'Do not apply Demers-Goyal virtual-time fair queuing guidance on this route.'
            : 'Hold Demers-Goyal virtual-time fair queuing guidance pending holdout verification.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Demers-Keshav-Shenker (1989) / Goyal SFQ (1996) monotonic virtual-clock fair queuing with empty-arrival/resume clamping and dynamic head-of-line virtual finish selection across 10 multi-tenant proportional-share schedulers.',
    next: 'Scope virtual-time WFQ guidance to weighted proportional-share multiplexers and suppress on hard real-time Earliest-Deadline-First (EDF) deadline schedulers.',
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
