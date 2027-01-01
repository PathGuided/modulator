// Analyzer for Study 37 / Trial 3C (`traversal-unit-and-boundary-probe`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { parseOracleSteps6, summarizeF0Steps } from './oracle.mjs';
import { TASKS_37 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-traversal-boundary-probe');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

// Classify recorded deliveries independently of the detector's routing heuristics.
const expectedTrigger = new Map([
  ['t3c-js-recursive-tree-budget-walk', 'f0_probe:traversal_unit_counting:tree'],
  ['t3c-py-aliased-dep-context-lookup', 'f0_probe:traversal_unit_counting:alias'],
  ['t3c-go-nested-dir-filter-quota', 'f0_probe:traversal_unit_counting:tree'],
  ['t3c-go-buffered-recorder-downstream', 'f0_probe:stateful_lifecycle_boundary:buffered_sink'],
  ['t3c-js-nested-rollback-second-flush', 'f0_probe:stateful_lifecycle_boundary:tx_rollback'],
  ['t3c-py-staged-uow-rollback-reflush', 'f0_probe:stateful_lifecycle_boundary:tx_rollback'],
]);

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_37.map((task) => [task.id, task]));
  const outcomes = episodes.map((row) => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial provenance');
    if (
      !tasks.has(row.task) ||
      row.kind !== tasks.get(row.task).kind ||
      typeof row.auditTriggered !== 'boolean' ||
      !Array.isArray(row.firedTriggers) ||
      row.firedTriggers.length !== Number(row.auditTriggered) ||
      !Number.isInteger(row.f0ChecksPassed) ||
      !Number.isInteger(row.turnsUsed) ||
      row.turnsUsed < 0
    ) {
      throw new Error('Invalid episode metadata');
    }
    const steps = row.status === 'F' ? parseOracleSteps6(row.error) : null;
    const extra = steps ? summarizeF0Steps(steps) : {};
    return { ...row, ...extra, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });

  const { scores } = score(plan, { planHash, date, outcomes });
  for (const row of scores) row.usd = Number(row.usd.toFixed(6));

  const byModel = {};
  const breakdown = {};
  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalCells = 0;
  const totalSpend = scores.reduce((sum, row) => sum + row.usd, 0);

  for (const model of plan.models) {
    const mRows = outcomes.filter((e) => e.model === model);
    const stockRows = mRows.filter((e) => e.arm === 'stock');
    const treatRows = mRows.filter((e) => e.arm !== 'stock');

    const [stock, treatment] = plan.primary.map((arm) =>
      scores.find((row) => row.model === model && row.arm === arm),
    );
    let validGains = 0;
    let losses = 0;
    const perTaskDelta = plan.tasks.map(() => 0);
    for (let i = 0; i < stock.marks.length; i += 1) {
      if (stock.marks[i] === 'F' && treatment.marks[i] === 'P') {
        validGains += 1;
        perTaskDelta[i % plan.tasks.length] += 1;
      }
      if (stock.marks[i] === 'P' && treatment.marks[i] !== 'P') {
        losses += 1;
        perTaskDelta[i % plan.tasks.length] -= 1;
      }
    }
    const improvedTasks = perTaskDelta.filter((n) => n > 0).length;

    const summarizeArm = (rows) => {
      const pass = rows.filter((r) => r.status === 'P').length;
      const trav = rows.filter((r) => r.kind === 'traversal_unit');
      const state = rows.filter((r) => r.kind === 'stateful_boundary');
      const ctrls = rows.filter((r) => r.kind === 'control');
      const targets = rows.filter((r) => r.kind !== 'control');
      const delivered = targets.filter((r) => r.auditTriggered);
      const matched = delivered.filter((r) => r.firedTriggers[0] === expectedTrigger.get(r.task));
      const checksPassed = rows.reduce((s, r) => s + r.f0ChecksPassed, 0);
      return {
        pass: `${pass}/${rows.length}`,
        f0ChecksTotal: `${checksPassed}/${rows.length * 6}`,
        traversalUnitClean: `${trav.filter((r) => r.status === 'P').length}/${trav.length}`,
        statefulBoundaryClean: `${state.filter((r) => r.status === 'P').length}/${state.length}`,
        controlsClean: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
        targetTriggers: `${delivered.length}/${targets.length}`,
        matchingTargetTriggers: `${matched.length}/${targets.length}`,
        controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'traversal-unit-and-boundary-probe': treatSum,
    };

    const sPass = stock.marks.split('P').length - 1;
    const tPass = treatment.marks.split('P').length - 1;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalCells += stock.marks.length;

    const ctrlFp = treatRows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
    const ctrlLosses = treatRows.filter((r) => r.kind === 'control' && r.status !== 'P').length;
    const net = validGains - losses;
    let decision = 'hold';
    if (
      net >= plan.criteria.minNetGains &&
      improvedTasks >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      sPass > 0 &&
      tPass > 0 &&
      treatment.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      ctrlFp === 0 &&
      ctrlLosses === 0
    ) {
      decision = 'advance';
    } else if (net < 0 && losses > validGains) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (checks=${stockSum.f0ChecksTotal}, trav=${stockSum.traversalUnitClean}, state=${stockSum.statefulBoundaryClean}, ctrl=${stockSum.controlsClean}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs f0Probe=${treatSum.pass} (checks=${treatSum.f0ChecksTotal}, trav=${treatSum.traversalUnitClean}, state=${treatSum.statefulBoundaryClean}, ctrl=${treatSum.controlsClean}, trig=${treatSum.targetTriggers}, matched=${treatSum.matchingTargetTriggers}, validGains=${validGains}, improvedTasks=${improvedTasks}, losses=${losses}, ctrlFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Eligible for first-draft F0 runtime probe promotion after verifying 0/160 real-archive FP.'
          : 'Keep in research on this model profile; refine F0 boundary probe triggers.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 37 / Trial 3C First-Draft Traversal Unit-of-Counting & Stateful Boundary Probe (${episodes.length} episodes, repeats=${plan.repeats}, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalCells} vs f0Probe=${totalTreatPass}/${totalCells}.`,
    next: 'Evaluate F0 promotion eligibility against advance criteria, 0% control FP, and archive precision.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const result = analyze(episodes);
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(result, null, 2));
}
