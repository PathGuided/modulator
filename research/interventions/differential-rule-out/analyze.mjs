// Deterministic offline analyzer and decision engine for differential-rule-out.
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
    bandAidTraps: count(rows, r => r.bandAidTrap === true),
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
    const rootCauseCot = summarizeArm(armRows('root-cause-cot'));
    const diffRuleOut = summarizeArm(armRows('differential-rule-out'));

    const vsRootCauseCot = pairedContrast(armRows('differential-rule-out'), armRows('root-cause-cot'));
    const vsDirectFix = pairedContrast(armRows('differential-rule-out'), armRows('direct-fix'));

    const meetsCriteria =
      vsRootCauseCot.netValidGains >= c.minNetGains &&
      vsRootCauseCot.improvedTasks >= c.minImprovedTasks &&
      vsRootCauseCot.losses <= c.maxLosses &&
      vsRootCauseCot.costRatio !== null &&
      vsRootCauseCot.costRatio <= c.maxCostPerPassRatio &&
      diffRuleOut.passes >= directFix.passes;

    const shouldRetire =
      vsRootCauseCot.netValidGains <= -2 &&
      diffRuleOut.passes <= directFix.passes;

    const decision = meetsCriteria ? 'advance' : (shouldRetire ? 'retire' : 'hold');
    verdicts.push({ model, decision, directFix, rootCauseCot, diffRuleOut, vsRootCauseCot });

    byModel[model] = {
      directFix,
      rootCauseCot,
      differentialRuleOut: diffRuleOut,
      vsRootCauseCot,
      vsDirectFix,
      decision,
      finding:
        `Full-contract passes out of ${plan.tasks.length} (direct-fix / root-cause-cot / differential-rule-out): ` +
        `${directFix.passes}, ${rootCauseCot.passes}, ${diffRuleOut.passes}; ` +
        `symptomatic band-aid traps: ${directFix.bandAidTraps}, ${rootCauseCot.bandAidTraps}, ${diffRuleOut.bandAidTraps} ` +
        `(vs root-cause-cot: +${vsRootCauseCot.validGains}/-${vsRootCauseCot.losses}).`,
      next:
        decision === 'advance'
          ? 'Validate differential disconfirmation inside multi-turn Pi repair sessions after a failing test run.'
          : decision === 'retire'
            ? 'Do not inject differential rule-out matrices on this route; keep lighter repair prompts.'
            : 'Hold default adoption on this route; test selective triggering only after an initial patch fails hidden or invariant checks.',
    };
  }

  const totalDirect = verdicts.reduce((s, v) => s + v.directFix.passes, 0);
  const totalCot = verdicts.reduce((s, v) => s + v.rootCauseCot.passes, 0);
  const totalDiff = verdicts.reduce((s, v) => s + v.diffRuleOut.passes, 0);
  const trapsDirect = verdicts.reduce((s, v) => s + v.directFix.bandAidTraps, 0);
  const trapsCot = verdicts.reduce((s, v) => s + v.rootCauseCot.bandAidTraps, 0);
  const trapsDiff = verdicts.reduce((s, v) => s + v.diffRuleOut.bandAidTraps, 0);
  const advancedCount = verdicts.filter(v => v.decision === 'advance').length;

  const result = {
    ...card,
    byModel,
    finding:
      `Across 40 model-task pairs per arm, full-contract passes rose from ${totalDirect}/40 (direct-fix) and ${totalCot}/40 (root-cause-cot) to ${totalDiff}/40 (differential-rule-out), ` +
      `while visible-only symptomatic band-aid traps shifted from ${trapsDirect}/40 and ${trapsCot}/40 to ${trapsDiff}/40 (${advancedCount}/4 routes met advancement criteria).`,
    next:
      'Test conditional activation in multi-turn coding sessions when a localized repair touches a shared stateful invariant.',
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
