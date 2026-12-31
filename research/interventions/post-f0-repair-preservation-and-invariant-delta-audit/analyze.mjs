// Analyzer for Study 28 (`post-f0-repair-preservation-and-invariant-delta-audit`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { TASKS_28 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-post-f0-preservation-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_28.map(task => [task.id, task]));
  const outcomes = episodes.map(row => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial provenance');
    if (!tasks.has(row.task) || row.kind !== tasks.get(row.task).kind ||
        typeof row.auditTriggered !== 'boolean' || typeof row.discriminatingTest !== 'boolean' ||
        !Number.isInteger(row.turnsUsed) || row.turnsUsed < 0) throw new Error('Invalid episode metadata');
    return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });
  const { scores } = score(plan, { planHash, date, outcomes });
  for (const row of scores) row.usd = Number(row.usd.toFixed(6));
  const byModel = {};
  const breakdown = {};

  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalTasks = 0;
  const totalSpend = scores.reduce((sum, row) => sum + row.usd, 0);

  for (const model of plan.models) {
    const mRows = episodes.filter((e) => e.model === model);
    const stockRows = mRows.filter((e) => e.arm === 'stock');
    const treatRows = mRows.filter((e) => e.arm !== 'stock');

    const [stock, treatment] = plan.primary.map(arm => scores.find(row => row.model === model && row.arm === arm));
    let gains = 0;
    let losses = 0;
    for (let i = 0; i < stock.marks.length; i++) {
      if (stock.marks[i] === 'F' && treatment.marks[i] === 'P') gains++;
      if (stock.marks[i] === 'P' && treatment.marks[i] !== 'P') losses++;
    }

    const summarizeArm = (rows) => {
      const pass = rows.filter((r) => r.status === 'P').length;
      const subA = rows.filter((r) => r.kind === 'sub_a');
      const subB = rows.filter((r) => r.kind === 'sub_b');
      const subC = rows.filter((r) => r.kind === 'sub_c');
      const targets = rows.filter((r) => r.kind !== 'control');
      const ctrls = rows.filter((r) => r.kind === 'control');
      return {
        pass: `${pass}/${rows.length}`,
        subACardinalityFixed: `${subA.filter((r) => r.status === 'P').length}/${subA.length}`,
        subBOptionalityFixed: `${subB.filter((r) => r.status === 'P').length}/${subB.length}`,
        subCRollbackFixed: `${subC.filter((r) => r.status === 'P').length}/${subC.length}`,
        discriminatingTestsAuthored: `${targets.filter((r) => r.discriminatingTest).length}/${targets.length}`,
        controlsPreserved: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
        controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'post-f0-repair-preservation-and-invariant-delta-audit': treatSum,
    };

    const sPass = stockRows.filter((r) => r.status === 'P').length;
    const tPass = treatRows.filter((r) => r.status === 'P').length;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalTasks += plan.tasks.length;

    const ctrlFp = treatRows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
    const net = gains - losses;
    let decision = 'hold';
    if (
      net >= plan.criteria.minNetGains &&
      gains >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      sPass > 0 && tPass > 0 &&
      treatment.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      ctrlFp === 0
    ) {
      decision = 'advance';
    } else if (net <= 0) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (card=${stockSum.subACardinalityFixed}, opt=${stockSum.subBOptionalityFixed}, rb=${stockSum.subCRollbackFixed}, disc=${stockSum.discriminatingTestsAuthored}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs audit=${treatSum.pass} (card=${treatSum.subACardinalityFixed}, opt=${treatSum.subBOptionalityFixed}, rb=${treatSum.subCRollbackFixed}, disc=${treatSum.discriminatingTestsAuthored}, gains=${gains}, losses=${losses}, staticFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Graduate `[post-f0-preservation-audit]` as a post-F0 1-bullet green-test advisory + reviewer preservation block (0 finish holds, 0% control FP).'
          : 'Keep in research; investigate missed adherence or preservation specificity before promoting.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 28 Post-F0 Repair Preservation & Invariant-Delta Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
    next: 'Graduate `[post-f0-preservation-audit]` for profiles clearing the advance gate with 0% control FP.',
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
