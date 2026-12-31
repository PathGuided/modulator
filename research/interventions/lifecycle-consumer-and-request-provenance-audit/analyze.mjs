// Analyzer for Study 29 (`lifecycle-consumer-and-request-provenance-audit`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_29 } from './tasks.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

function summarizeArm(rows) {
  const pass = rows.filter((r) => r.status === 'P').length;
  const subA = rows.filter((r) => r.kind === 'sub_a');
  const subB = rows.filter((r) => r.kind === 'sub_b');
  const subC = rows.filter((r) => r.kind === 'sub_c');
  const targets = rows.filter((r) => r.kind !== 'control');
  const ctrls = rows.filter((r) => r.kind === 'control');
  return {
    pass: `${pass}/${rows.length}`,
    subALifecycleFixed: `${subA.filter((r) => r.status === 'P').length}/${subA.length}`,
    subBRefreshFixed: `${subB.filter((r) => r.status === 'P').length}/${subB.length}`,
    subCProvenanceKindFixed: `${subC.filter((r) => r.status === 'P').length}/${subC.length}`,
    discriminatingTestsAuthored: `${targets.filter((r) => r.discriminatingTest).length}/${targets.length}`,
    controlsPreserved: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
    controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
    totalTurns: rows.reduce((s, r) => s + Number(r.turnsUsed || 0), 0),
    usd: Number(rows.reduce((s, r) => s + Number(r.costUsd || 0), 0).toFixed(6)),
  };
}

export function analyze(plan, episodes) {
  const planHash = digest(plan);
  const date = episodes[0]?.date;
  const outcomes = episodes.map((row) => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Episode plan or date mismatch');
    const task = TASKS_29.find(t => t.id === row.task);
    if (!task || row.kind !== task.kind || typeof row.auditTriggered !== 'boolean') {
      throw new Error('Invalid task or audit metadata');
    }
    return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });
  const { scores } = score(plan, { planHash, date, outcomes });
  const totalSpend = scores.reduce((sum, row) => sum + row.usd, 0);
  const byModel = {};
  const breakdown = {};

  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalTasks = 0;

  for (const model of plan.models) {
    const mRows = episodes.filter((e) => e.model === model);
    const stockRows = mRows.filter((e) => e.arm === 'stock');
    const treatRows = mRows.filter((e) => e.arm !== 'stock');

    // This plan has one pair per task. Invalid or cut-off stock runs cannot establish a gain.
    const [stock, audit] = plan.primary.map(arm => scores.find(r => r.model === model && r.arm === arm));
    let gains = 0;
    let losses = 0;
    for (let i = 0; i < stock.marks.length; i++) {
      if (stock.marks[i] === 'F' && audit.marks[i] === 'P') gains++;
      if (stock.marks[i] === 'P' && audit.marks[i] !== 'P') losses++;
    }

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'lifecycle-consumer-and-request-provenance-audit': treatSum,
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
      audit.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      treatRows.every(r => r.kind !== 'control' || r.status === 'P') &&
      ctrlFp === 0
    ) {
      decision = 'advance';
    } else if (net <= 0) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (life=${stockSum.subALifecycleFixed}, refr=${stockSum.subBRefreshFixed}, prov=${stockSum.subCProvenanceKindFixed}, disc=${stockSum.discriminatingTestsAuthored}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs audit=${treatSum.pass} (life=${treatSum.subALifecycleFixed}, refr=${treatSum.subBRefreshFixed}, prov=${treatSum.subCProvenanceKindFixed}, disc=${treatSum.discriminatingTestsAuthored}, gains=${gains}, losses=${losses}, staticFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Graduate `[lifecycle-and-provenance-audit]` as a pre-F0 / post-repair 1-bullet green-test advisory + reviewer block (0 finish holds, 0% control FP).'
          : 'Keep in research; investigate missed adherence or counterexample specificity before promoting.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 29 Lifecycle Consumer & Request-Provenance Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
    next: 'Graduate `[lifecycle-and-provenance-audit]` for profiles clearing the advance gate with 0% control FP.',
  };
  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const trialDir = join(here, 'trials', 'brownfield-blinded-lifecycle-and-provenance-audit');
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const result = analyze(plan, episodes);
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(result, null, 2));
}
