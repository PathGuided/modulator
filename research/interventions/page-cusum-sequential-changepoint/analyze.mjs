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
    stationaryFalseAlarmHazards: count(
      rows,
      (r) => r.failureKind === 'stationary_false_alarm_hazard',
    ),
    transientSpikeHazards: count(
      rows,
      (r) => r.failureKind === 'transient_spike_false_alarm_hazard',
    ),
    missedOrLaggingShiftHazards: count(
      rows,
      (r) => r.failureKind === 'missed_or_lagging_shift_detection',
    ),
    onsetOrContractHazards: count(
      rows,
      (r) => r.failureKind === 'changepoint_onset_or_contract_error',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'stationary_false_alarm_hazard',
          'transient_spike_false_alarm_hazard',
          'missed_or_lagging_shift_detection',
          'changepoint_onset_or_contract_error',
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

export function analyze(log, trialId = 'winsorized-cusum-spike-vs-shift-detection') {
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
    const adviceArm = summarizeArm(armRows('spike-resistant-drift-advice'));
    const cusumArm = summarizeArm(armRows('page-winsorized-cusum'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('spike-resistant-drift-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('page-winsorized-cusum'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('page-winsorized-cusum'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('page-winsorized-cusum'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('page-winsorized-cusum'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('page-winsorized-cusum'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && cusumArm.perPass !== null
        ? cusumArm.perPass / directArm.perPass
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
        : cusumArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'spike-resistant-drift-advice': adviceArm,
      'page-winsorized-cusum': {
        ...cusumArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Sequential changepoint passes out of 10 (4 statistical gates each: 10k-20k stationary ARL_0 immunity, 1-to-2-tick +-14-sigma spike immunity, +-1.15-1.35 sigma shift detection delay, onset localization) were ${directArm.passes} (direct), ${adviceArm.passes} (spike-resistant-drift-advice), and ${cusumArm.passes} (page-winsorized-cusum), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Page Winsorized Two-Sided CUSUM (capZ = 2.5, k = 0.55, h = 11.0) and zero-departure onset tracking on sequential drift and canary changepoint monitors.'
          : decision === 'retire'
            ? 'Do not apply Page Winsorized CUSUM guidance on this route.'
            : 'Hold Page Winsorized CUSUM guidance pending holdout verification or non-zero baseline cost-ratio calibration.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Page (1954) + Huber (1964) + Siegmund (1985) Winsorized Two-Sided CUSUM and zero-departure onset estimation against direct synthesis and matched spike-resistant drift reminders across 10 sequential changepoint monitors.',
    next: 'Scope Winsorized CUSUM guidance to sustained regime-shift and canary drift detection, suppressing on single-packet/single-tick point-anomaly intrusion detectors.',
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
