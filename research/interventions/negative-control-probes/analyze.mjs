// Deterministic offline analyzer and decision engine for negative-control-probes.
import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, readTrialJson } from './cases.mjs';

const isPass = r => r.mark === 'P';
const count = (rows, pred) => rows.filter(pred).length;

function summarizeArm(rows) {
  const passes = count(rows, isPass);
  const usd = sumUsd(rows);
  const totalOut = rows.reduce((s, r) => s + (r.call?.output ?? 0), 0);
  return {
    passes,
    size: rows.length,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    clearedBug: count(rows, r => r.clearedBug === true),
    passedVisible: count(rows, r => r.passedVisible === true),
    passedPosGen: count(rows, r => r.passedPosGen === true),
    collateralShifts: count(rows, r => r.collateralShift === true),
    invalid: count(rows, r => r.mark === 'I'),
    cutoffs: count(rows, r => r.mark === 'C'),
    meanOutTokens: rows.length ? Math.round(totalOut / rows.length) : 0,
  };
}

function pairedContrast(testRows, baseRows) {
  const baseByKey = new Map(baseRows.map(r => [`${r.repeat}:${r.task}`, r]));
  let gains = 0, validGains = 0, losses = 0;
  const taskNet = new Map();
  for (const r of testRows) {
    const b = baseByKey.get(`${r.repeat}:${r.task}`);
    assert.ok(b, `Missing paired control row for ${r.task}`);
    if (!isPass(b) && isPass(r)) gains++;
    if (b.mark === 'F' && isPass(r)) {
      validGains++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) + 1);
    }
    if (isPass(b) && !isPass(r)) {
      losses++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) - 1);
    }
  }
  const improvedTasks = [...taskNet.values()].filter(v => v > 0).length;
  const tCost = summarizeArm(testRows).perPass;
  const bCost = summarizeArm(baseRows).perPass;
  const costRatio = tCost !== null && bCost !== null ? tCost / bCost : null;
  return { gains, validGains, losses, netValidGains: validGains - losses, improvedTasks, costRatio };
}

export function analyze(log) {
  const plan = readTrialJson('plan');
  const card = score(plan, log);
  const c = plan.criteria;
  const byModel = {};

  const verdicts = [];
  for (const model of plan.models) {
    const [expectedModel, expectedPin, expectedProvider] = ROUTES[model];
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.rawReply, undefined, 'observations.json must never contain raw model prose');
      assert.deepEqual(
        [r.call.model, r.call.pin, r.call.provider, r.call.usd],
        [expectedModel, expectedPin, expectedProvider, r.usd]
      );
      assert.ok(r.usd > 0, `Expected positive billed USD for ${model}`);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const directFix = summarizeArm(armRows('direct-fix'));
    const posRepro = summarizeArm(armRows('positive-repro-trace'));
    const negCtrl = summarizeArm(armRows('negative-control-pair'));

    const vsPosRepro = pairedContrast(armRows('negative-control-pair'), armRows('positive-repro-trace'));
    const vsDirectFix = pairedContrast(armRows('negative-control-pair'), armRows('direct-fix'));

    const meetsCriteria =
      vsPosRepro.netValidGains >= c.minNetGains &&
      vsPosRepro.improvedTasks >= c.minImprovedTasks &&
      vsPosRepro.losses <= c.maxLosses &&
      vsPosRepro.costRatio !== null &&
      vsPosRepro.costRatio <= c.maxCostPerPassRatio &&
      negCtrl.passes >= directFix.passes;

    const shouldRetire =
      vsPosRepro.netValidGains <= -2 &&
      negCtrl.passes <= directFix.passes;

    const decision = meetsCriteria ? 'advance' : (shouldRetire ? 'retire' : 'hold');
    verdicts.push({ model, decision, directFix, posRepro, negCtrl, vsPosRepro });

    byModel[model] = {
      directFix,
      positiveReproTrace: posRepro,
      negativeControlPair: negCtrl,
      vsPositiveReproTrace: vsPosRepro,
      vsDirectFix,
      decision,
      finding:
        `Full-contract passes out of ${plan.tasks.length} (direct-fix / positive-repro-trace / negative-control-pair): ` +
        `${directFix.passes}, ${posRepro.passes}, ${negCtrl.passes}; ` +
        `over-broad collateral shifts: ${directFix.collateralShifts}, ${posRepro.collateralShifts}, ${negCtrl.collateralShifts} ` +
        `(vs positive-repro-trace: +${vsPosRepro.validGains}/-${vsPosRepro.losses}).`,
      next:
        decision === 'advance'
          ? 'Test paired negative-control probe generation inside build-stage guard and policy repairs.'
          : decision === 'retire'
            ? 'Retire negative-control prompting on this route in favor of direct or executable test checks.'
            : 'Hold default adoption on this route; evaluate converting generated negative-control inputs into executable unit tests.',
    };
  }

  const totalDirect = verdicts.reduce((s, v) => s + v.directFix.passes, 0);
  const totalPos = verdicts.reduce((s, v) => s + v.posRepro.passes, 0);
  const totalNeg = verdicts.reduce((s, v) => s + v.negCtrl.passes, 0);
  const shiftsDirect = verdicts.reduce((s, v) => s + v.directFix.collateralShifts, 0);
  const shiftsPos = verdicts.reduce((s, v) => s + v.posRepro.collateralShifts, 0);
  const shiftsNeg = verdicts.reduce((s, v) => s + v.negCtrl.collateralShifts, 0);
  const advancedCount = verdicts.filter(v => v.decision === 'advance').length;

  const result = {
    ...card,
    byModel,
    finding:
      `Across 40 model-task pairs per arm, full-contract passes shifted from ${totalDirect}/40 (direct-fix) and ${totalPos}/40 (positive-repro-trace) to ${totalNeg}/40 (negative-control-pair), ` +
      `while over-broad collateral regressions shifted from ${shiftsDirect}/40 and ${shiftsPos}/40 to ${shiftsNeg}/40 (${advancedCount}/4 routes met advancement criteria).`,
    next:
      'Test executing agent-authored negative-control probes as permanent regression assertions in multi-turn repository builds.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  assert.deepEqual(result, readTrialJson('result'));
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
