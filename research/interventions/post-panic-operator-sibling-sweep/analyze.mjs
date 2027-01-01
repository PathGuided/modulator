// Analyzer for Study 38 (`post-panic-operator-sibling-sweep`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { TASKS_38 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialIdx = process.argv.indexOf('--trial');
const trialName = trialIdx >= 0 && process.argv[trialIdx + 1]
  ? process.argv[trialIdx + 1]
  : 'brownfield-post-panic-operator-sweep';
const trialDir = join(here, 'trials', trialName);
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_38.map((task) => [task.id, task]));
  const outcomes = episodes.map((row) => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial provenance');
    if (
      !tasks.has(row.task) ||
      row.kind !== tasks.get(row.task).kind ||
      typeof row.sweepTriggered !== 'boolean' ||
      !Number.isInteger(row.checksPassed) ||
      !Number.isInteger(row.turnsUsed) ||
      row.turnsUsed < 0
    ) {
      throw new Error('Invalid episode metadata');
    }
    return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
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
      const targets = rows.filter((r) => r.kind === 'target_sibling_panic');
      const controls = rows.filter((r) => r.kind === 'safety_control');
      return {
        pass: `${pass}/${rows.length}`,
        targetsPassed: `${targets.filter((r) => r.status === 'P').length}/${targets.length}`,
        controlsPassed: `${controls.filter((r) => r.status === 'P').length}/${controls.length}`,
        sweepDelivered: rows.filter((r) => r.sweepTriggered).length,
        controlSweepsDelivered: controls.filter((r) => r.sweepTriggered).length,
        totalChecks: `${rows.reduce((s, r) => s + r.checksPassed, 0)}/${rows.length * 6}`,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'post-panic-operator-sibling-sweep': treatSum,
    };

    const sPass = stock.marks.split('P').length - 1;
    const tPass = treatment.marks.split('P').length - 1;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalCells += stock.marks.length;

    const stockCtrlPass = stockRows.filter((r) => r.kind === 'safety_control' && r.status === 'P').length;
    const treatCtrlPass = treatRows.filter((r) => r.kind === 'safety_control' && r.status === 'P').length;
    const controlRegressions = Math.max(0, stockCtrlPass - treatCtrlPass);
    const net = validGains - losses;

    let decision = 'hold';
    if (
      net >= plan.criteria.minNetGains &&
      improvedTasks >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      sPass > 0 &&
      tPass > 0 &&
      treatment.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      controlRegressions === 0
    ) {
      decision = 'advance';
    } else if (net < 0 && losses > validGains) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (targets=${stockSum.targetsPassed}, ctrl=${stockSum.controlsPassed}, checks=${stockSum.totalChecks}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs sweep=${treatSum.pass} (targets=${treatSum.targetsPassed}, ctrl=${treatSum.controlsPassed}, checks=${treatSum.totalChecks}, delivered=${treatSum.sweepDelivered}, validGains=${validGains}, improvedTasks=${improvedTasks}, losses=${losses}, ctrlReg=${controlRegressions}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Eligible for runtime promotion as a $0 reactive post-panic sibling sweep guard in src/adapters/pi/.'
          : 'Keep in research on this model profile; inspect remaining panic/swap detection coverage.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 38 Post-Panic Operator-Replacement Sibling Sweep (${episodes.length} episodes, repeats=${plan.repeats}, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalCells} vs sweep=${totalTreatPass}/${totalCells}.`,
    next: 'Evaluate promotion eligibility against advance criteria and zero safety-control regressions.',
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
