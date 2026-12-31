// Analyzer for Study 25 (`exception-scope-and-cached-delegate-counterexample-audit`)
// Computes paired per-model gains, losses, sub-check breakdown, control false prompts, and advance/hold/retire verdicts.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { TASKS_25 } from './tasks.mjs';

function summarizeArm(rows) {
  const pass = rows.filter((r) => r.status === 'P').length;
  const subAStub = rows.filter((r) => r.kind === 'sub_a_stub');
  const subAParity = rows.filter((r) => r.kind === 'sub_a_parity');
  const subBCache = rows.filter((r) => r.kind === 'sub_b_cache');
  const targets = rows.filter((r) => r.kind !== 'control');
  const ctrls = rows.filter((r) => r.kind === 'control');
  return {
    pass: `${pass}/${rows.length}`,
    subAStubFixed: `${subAStub.filter((r) => r.status === 'P').length}/${subAStub.length}`,
    subAParityFixed: `${subAParity.filter((r) => r.status === 'P').length}/${subAParity.length}`,
    subBCacheFixed: `${subBCache.filter((r) => r.status === 'P').length}/${subBCache.length}`,
    discriminatingTestsAuthored: `${targets.filter((r) => r.discriminatingTest).length}/${targets.length}`,
    controlsPreserved: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
    controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
    totalTurns: rows.reduce((s, r) => s + Number(r.turnsUsed || 0), 0),
    usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
  };
}

export function analyze(plan, episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_25.map(task => [task.id, task]));
  const outcomes = episodes.map(row => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial dates or plans');
    if (row.kind !== tasks.get(row.task)?.kind || typeof row.auditTriggered !== 'boolean') {
      throw new Error('Invalid task or audit data for ' + row.task);
    }
    return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });
  const { scores } = score(plan, { planHash, date, outcomes });
  for (const row of scores) row.usd = Number(row.usd.toFixed(6));

  const comparisons = scores.map(row => {
    const base = scores.find(s => s.model === row.model && s.arm === plan.primary[0]).marks;
    const marks = [...row.marks];
    return {
      ...row, size: marks.length,
      passes: marks.filter(mark => mark === 'P').length,
      gains: marks.filter((mark, i) => base[i] === 'F' && mark === 'P').length,
      losses: marks.filter((mark, i) => base[i] === 'P' && mark !== 'P').length,
      cutoffs: marks.filter(mark => mark === 'C').length,
      invalid: marks.filter(mark => mark === 'I').length,
    };
  });
  const byModel = {};
  const breakdown = {};
  const totalSpend = sumUsd(scores);
  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalTasks = 0;

  for (const { model, validGains: gains, losses, status, pairs, controlPasses, passes } of assessModels(plan, { scores }, comparisons)) {
    const [stockRows, treatRows] = plan.primary.map(arm =>
      episodes.filter(r => r.model === model && r.arm === arm));
    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = { stock: stockSum, [plan.primary[1]]: treatSum };
    totalStockPass += controlPasses;
    totalTreatPass += passes;
    totalTasks += pairs;

    const controls = treatRows.filter(r => r.kind === 'control');
    const ctrlFp = controls.filter(r => r.auditTriggered).length;
    let decision = 'hold';
    if (status === 'promising' && ctrlFp === 0 && controls.every(r => r.status === 'P')) {
      decision = 'advance';
    } else if (gains <= losses || losses > 0) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (stub=${stockSum.subAStubFixed}, parity=${stockSum.subAParityFixed}, cache=${stockSum.subBCacheFixed}, disc=${stockSum.discriminatingTestsAuthored}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs audit=${treatSum.pass} (stub=${treatSum.subAStubFixed}, parity=${treatSum.subAParityFixed}, cache=${treatSum.subBCacheFixed}, disc=${treatSum.discriminatingTestsAuthored}, gains=${gains}, losses=${losses}, staticFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Graduate `[exception-and-cached-delegate-audit]` as a pre-F0 / post-repair 1-bullet green-test advisory + reviewer counter-derivation audit block (0 finish holds, 0% control FP).'
          : 'Keep in research; investigate missed adherence or counterexample specificity before promoting.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 25 Exception-Scope, Enforcement-Option Parity & Cached-Delegate Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
    next: 'Graduate `[exception-and-cached-delegate-audit]` for profiles clearing the advance gate with 0% control FP.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const trialDir = join(here, 'trials', 'brownfield-blinded-exception-and-cached-delegate-audit');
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
