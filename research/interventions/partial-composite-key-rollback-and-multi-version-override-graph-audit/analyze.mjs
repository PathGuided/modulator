// Analyzer for Study 31 (`partial-composite-key-rollback-and-multi-version-override-graph-audit`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { TASKS_31 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-composite-rollback-and-override-graph-audit');

export function analyze(plan, episodes) {
  const planHash = digest(plan);
  const date = episodes[0]?.date;
  const outcomes = episodes.map(row => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Episode plan or date mismatch');
    const task = TASKS_31.find(t => t.id === row.task);
    if (!task || row.kind !== task.kind || typeof row.auditTriggered !== 'boolean') {
      throw new Error('Invalid task or control evidence');
    }
    return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });
  const { scores } = score(plan, { planHash, date, outcomes });
  // The registry needs an interpretation before it can assess the paired scores.
  const draft = {
    planHash, date, scores, finding: 'pending', next: 'pending',
    byModel: Object.fromEntries(plan.models.map(model => [model, { decision: 'hold', finding: 'pending', next: 'pending' }])),
  };
  const assessments = assessModels(plan, draft, summarize(plan, draft));
  const totalSpend = sumUsd(scores);
  const byModel = {};
  const breakdown = {};

  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalTasks = 0;

  for (const model of plan.models) {
    const mRows = episodes.filter((e) => e.model === model);
    const stockRows = mRows.filter((e) => e.arm === 'stock');
    const treatRows = mRows.filter((e) => e.arm !== 'stock');

    const { validGains: gains, losses, status } = assessments.find(row => row.model === model);

    const summarizeArm = (rows) => {
      const pass = rows.filter((r) => r.status === 'P').length;
      const subA = rows.filter((r) => r.kind === 'sub_a');
      const subB = rows.filter((r) => r.kind === 'sub_b');
      const subC = rows.filter((r) => r.kind === 'sub_c');
      const targets = rows.filter((r) => r.kind !== 'control');
      const ctrls = rows.filter((r) => r.kind === 'control');
      return {
        pass: `${pass}/${rows.length}`,
        subACompositeRollbackFixed: `${subA.filter((r) => r.status === 'P').length}/${subA.length}`,
        subBOverrideGraphFixed: `${subB.filter((r) => r.status === 'P').length}/${subB.length}`,
        subCDepthTxFixed: `${subC.filter((r) => r.status === 'P').length}/${subC.length}`,
        discriminatingTestsAuthored: `${targets.filter((r) => r.discriminatingTest).length}/${targets.length}`,
        controlsPreserved: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
        controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
        totalTurns: rows.reduce((s, r) => s + Number(r.turnsUsed || 0), 0),
        usd: Number(rows.reduce((s, r) => s + Number(r.costUsd || 0), 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'partial-composite-key-rollback-and-multi-version-override-graph-audit': treatSum,
    };

    const sPass = stockRows.filter((r) => r.status === 'P').length;
    const tPass = treatRows.filter((r) => r.status === 'P').length;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalTasks += stockRows.length;

    const ctrlFp = treatRows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
    const net = gains - losses;
    let decision = 'hold';
    if (status === 'promising' && ctrlFp === 0) {
      decision = 'advance';
    } else if (net <= 0) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (comp=${stockSum.subACompositeRollbackFixed}, ovr=${stockSum.subBOverrideGraphFixed}, dtx=${stockSum.subCDepthTxFixed}, disc=${stockSum.discriminatingTestsAuthored}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs audit=${treatSum.pass} (comp=${treatSum.subACompositeRollbackFixed}, ovr=${treatSum.subBOverrideGraphFixed}, dtx=${treatSum.subCDepthTxFixed}, disc=${treatSum.discriminatingTestsAuthored}, gains=${gains}, losses=${losses}, staticFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Graduate `[composite-rollback-and-override-graph-audit]` as a pre-F0 / post-repair 1-bullet green-test advisory + reviewer block (0 finish holds, 0% control FP).'
          : 'Keep in research; investigate missed adherence or counterexample specificity before promoting.',
    };
  }

  return {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 31 Partial Composite-Key Rollback & Multi-Version Override Graph Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
    next: 'Graduate `[composite-rollback-and-override-graph-audit]` for profiles clearing the advance gate with 0% control FP.',
  };
}

if (import.meta.main) {
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const result = analyze(plan, episodes);
  summarize(plan, result);
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(result, null, 2));
}
