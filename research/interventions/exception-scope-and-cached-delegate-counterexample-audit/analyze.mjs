// Analyzer for Study 25 (`exception-scope-and-cached-delegate-counterexample-audit`)
// Computes paired per-model gains, losses, sub-check breakdown, control false prompts, and advance/hold/retire verdicts.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-exception-and-cached-delegate-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const scores = [];
const byModel = {};
const breakdown = {};

let totalStockPass = 0;
let totalTreatPass = 0;
let totalTasks = 0;
let totalSpend = 0;

for (const model of plan.models) {
  const mRows = episodes.filter((e) => e.model === model);
  const stockRows = mRows.filter((e) => e.arm === 'stock');
  const treatRows = mRows.filter((e) => e.arm !== 'stock');

  const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
  const treatByTask = new Map(treatRows.map((r) => [r.task, r]));

  for (const arm of Object.keys(plan.arms)) {
    const armRows = arm === 'stock' ? stockRows : treatRows;
    const byTask = arm === 'stock' ? stockByTask : treatByTask;
    const marks = plan.tasks.map((t) => byTask.get(t)?.status ?? 'I').join('');
    const usd = Number(armRows.reduce((s, r) => s + Number(r.costUsd || 0), 0).toFixed(6));
    const elapsedMs = armRows.reduce((s, r) => s + Number(r.durationMs || 0), 0);
    scores.push({ model, arm, marks, usd, elapsedMs });
    totalSpend += usd;
  }

  let gains = 0;
  let losses = 0;
  for (const t of plan.tasks) {
    const sp = stockByTask.get(t)?.status === 'P';
    const tp = treatByTask.get(t)?.status === 'P';
    if (!sp && tp) gains += 1;
    if (sp && !tp) losses += 1;
  }

  const summarizeArm = (rows) => {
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
      usd: Number(rows.reduce((s, r) => s + Number(r.costUsd || 0), 0).toFixed(6)),
    };
  };

  const stockSum = summarizeArm(stockRows);
  const treatSum = summarizeArm(treatRows);
  breakdown[model] = {
    stock: stockSum,
    'exception-scope-and-cached-delegate-counterexample-audit': treatSum,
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
    ctrlFp === 0
  ) {
    decision = 'advance';
  } else if (net <= 0 || losses > 0) {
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
  date: new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  breakdown,
  finding: `Study 25 Exception-Scope, Enforcement-Option Parity & Cached-Delegate Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
  next: 'Graduate `[exception-and-cached-delegate-audit]` for profiles clearing the advance gate with 0% control FP.',
};

writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
