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
  return {
    passes,
    c0Passes: count(rows, r => r.c0OraclePass === true),
    gateCaught: count(rows, r => r.gateCaught === true),
    gateDeadlocked: count(rows, r => r.gateDeadlocked === true),
    repairInvoked: count(rows, r => r.repairInvoked === true),
    trueBugRepaired: count(rows, r => r.c0OraclePass === false && r.mark === 'P'),
    validC0Spoiled: count(rows, r => r.c0OraclePass === true && r.mark !== 'P'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    apiCalls: rows.reduce((s, r) => s + r.calls.length, 0),
    inputTokens: rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.input, 0), 0),
    outputTokens: rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.output, 0), 0),
    reasoningTokens: rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + (c.reasoningTokens ?? 0), 0), 0),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'chess-schedules') {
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
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1 && r.calls.length <= 3, 'Expected 1-3 calls per assignment');
      for (const cItem of r.calls) {
        assert.equal(cItem.model, model);
        assert.equal(cItem.pin, pin);
        assert.equal(cItem.provider, provider);
        assert.ok(Number.isFinite(cItem.usd) && cItem.usd > 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) <= 1e-12, 'Row usd must equal sumUsd(calls)');
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const fifoArm = summarizeArm(armRows('fifo-async-unit-gate'));
    const hazardArm = summarizeArm(armRows('static-await-hazard-gate'));
    const chessArm = summarizeArm(armRows('chess-deferred-schedule-gate'));

    const fifoByTask = new Map(armRows('fifo-async-unit-gate').map(r => [r.task, r]));
    const hazardByTask = new Map(armRows('static-await-hazard-gate').map(r => [r.task, r]));

    const validGainsVsHazard = count(
      armRows('chess-deferred-schedule-gate'),
      r => pass(r) && hazardByTask.get(r.task).mark === 'F'
    );
    const lossesVsHazard = count(
      armRows('chess-deferred-schedule-gate'),
      r => !pass(r) && pass(hazardByTask.get(r.task))
    );
    const validNetGainsVsHazard = validGainsVsHazard - lossesVsHazard;

    const validGainsVsFifo = count(
      armRows('chess-deferred-schedule-gate'),
      r => pass(r) && fifoByTask.get(r.task).mark === 'F'
    );
    const lossesVsFifo = count(
      armRows('chess-deferred-schedule-gate'),
      r => !pass(r) && pass(fifoByTask.get(r.task))
    );

    const costRatioVsHazard = (hazardArm.perPass !== null && chessArm.perPass !== null)
      ? (chessArm.perPass / hazardArm.perPass)
      : null;

    const meetsCriteria =
      validNetGainsVsHazard >= c.minNetGains &&
      validGainsVsHazard >= c.minImprovedTasks &&
      lossesVsHazard <= c.maxLosses &&
      costRatioVsHazard !== null &&
      costRatioVsHazard <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsHazard > c.maxLosses || lossesVsHazard > validGainsVsHazard) {
      decision = 'retire';
    } else if (meetsCriteria && chessArm.passes >= fifoArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsHazard !== null ? `${costRatioVsHazard.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      'fifo-async-unit-gate': fifoArm,
      'static-await-hazard-gate': hazardArm,
      'chess-deferred-schedule-gate': {
        ...chessArm,
        validGainsVsHazard,
        lossesVsHazard,
        validNetGainsVsHazard,
        validGainsVsFifo,
        lossesVsFifo,
        costRatioVsHazard,
      },
      decision,
      finding: `Passing async services out of 10 were ${fifoArm.passes} (fifo-async-unit-gate, C0=${fifoArm.c0Passes}), ${hazardArm.passes} (static-await-hazard-gate, C0=${hazardArm.c0Passes}, fixed=${hazardArm.trueBugRepaired}, spoiled=${hazardArm.validC0Spoiled}), and ${chessArm.passes} (chess-deferred-schedule-gate, C0=${chessArm.c0Passes}, fixed=${chessArm.trueBugRepaired}, spoiled=${chessArm.validC0Spoiled}), at ${ratioTxt} cost per pass vs static-await-hazard-gate.`,
      next: decision === 'advance'
        ? 'Supply a deterministic deferred-promise CHESS scheduler helper during decoupled post-build async concurrency verification.'
        : decision === 'retire'
          ? 'Do not attach CHESS deferred-schedule verification on this route.'
          : 'Pair CHESS schedule verification with oracle/spec admissibility checks to prevent over-strict verifier false alarms on valid builds.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'Microsoft CHESS-style controlled deferred-promise schedule exploration tests whether explicit LIFO, mid-await arrival, and transient-rejection schedules expose async races missed by FIFO async unit tests and static await-hazard audits.',
    next: 'Integrate createChessScheduler() as a zero-timer runtime test helper for async Node.js/TypeScript finish gates.',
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
