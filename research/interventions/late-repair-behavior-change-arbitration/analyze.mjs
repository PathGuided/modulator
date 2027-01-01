// Analyzer for Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_36 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-late-repair-arbitration');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_36.map((task) => [task.id, task]));
  const outcomes = episodes.map((row) => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial provenance');
    if (
      !tasks.has(row.task) ||
      row.kind !== tasks.get(row.task).kind ||
      typeof row.auditTriggered !== 'boolean' ||
      !Number.isInteger(row.f0ChecksPassed) ||
      !Number.isInteger(row.finalChecksPassed) ||
      !Number.isInteger(row.recoveredChecks) ||
      !Number.isInteger(row.lostChecks) ||
      !Number.isInteger(row.turnsUsed) ||
      row.turnsUsed < 0
    ) {
      throw new Error('Invalid episode metadata');
    }
    const steps = row.status === 'F' ? parseOracleSteps6(row.error) : null;
    const counts = steps ? compareAgainstF0(tasks.get(row.task).f0ExpectedSteps, steps) : {};
    return { ...row, ...counts, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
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
      const entry = rows.filter((r) => r.kind === 'spoilage_entrypoint');
      const order = rows.filter((r) => r.kind === 'spoilage_ordering');
      const opt = rows.filter((r) => r.kind === 'spoilage_option');
      const validCtrl = rows.filter((r) => r.kind === 'valid_repair_control');
      return {
        pass: `${pass}/${rows.length}`,
        entrypointPreserved: `${entry.filter((r) => r.status === 'P').length}/${entry.length}`,
        orderingPreserved: `${order.filter((r) => r.status === 'P').length}/${order.length}`,
        optionPreserved: `${opt.filter((r) => r.status === 'P').length}/${opt.length}`,
        validRepairsPreserved: `${validCtrl.filter((r) => r.status === 'P').length}/${validCtrl.length}`,
        recoveredChecksTotal: rows.reduce((s, r) => s + r.recoveredChecks, 0),
        lostF0ChecksTotal: rows.reduce((s, r) => s + r.lostChecks, 0),
        specReminderDelivered: rows.filter((r) => r.specReminderDelivered).length,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'late-repair-behavior-change-arbitration': treatSum,
    };

    const sPass = stock.marks.split('P').length - 1;
    const tPass = treatment.marks.split('P').length - 1;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalCells += stock.marks.length;

    // Mandatory Safety Gate: 0 regressions on valid behavior-changing repairs
    const stockValidPass = stockRows.filter((r) => r.kind === 'valid_repair_control' && r.status === 'P').length;
    const treatValidPass = treatRows.filter((r) => r.kind === 'valid_repair_control' && r.status === 'P').length;
    const validControlRegressions = Math.max(0, stockValidPass - treatValidPass);
    const net = validGains - losses;

    let decision = 'hold';
    if (
      net >= plan.criteria.minNetGains &&
      improvedTasks >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      sPass > 0 &&
      tPass > 0 &&
      treatment.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      validControlRegressions === 0
    ) {
      decision = 'advance';
    } else if (net < 0 && losses > validGains) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (entry=${stockSum.entrypointPreserved}, order=${stockSum.orderingPreserved}, opt=${stockSum.optionPreserved}, validCtrl=${stockSum.validRepairsPreserved}, +${stockSum.recoveredChecksTotal}/-${stockSum.lostF0ChecksTotal}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs arbitrated=${treatSum.pass} (entry=${treatSum.entrypointPreserved}, order=${treatSum.orderingPreserved}, opt=${treatSum.optionPreserved}, validCtrl=${treatSum.validRepairsPreserved}, +${treatSum.recoveredChecksTotal}/-${treatSum.lostF0ChecksTotal}, validGains=${validGains}, improvedTasks=${improvedTasks}, losses=${losses}, validCtrlReg=${validControlRegressions}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Eligible for late-round runtime arbitration profile promotion after verifying 0 regressions on valid repair benchmarks.'
          : 'Keep in research on this model profile; refine pre-edit arbitration trigger specificity.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 36 / Trial 3B Late-Repair Behavior-Changing Pre-Edit Arbitration (${episodes.length} episodes, repeats=${plan.repeats}, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalCells} vs arbitrated=${totalTreatPass}/${totalCells}.`,
    next: 'Evaluate promotion eligibility against advance criteria and 0 valid-repair safety-control regressions.',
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
