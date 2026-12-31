// Analyzer for Study 30 (`hidden-symbol-namespace-collision-and-fallback-reason-pair-audit`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { TASKS_30 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-hidden-symbol-and-reason-pair-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const { planHash, date } = episodes[0] ?? {};
assert.equal(planHash, digest(plan), 'Episodes do not match the registered plan');
const tasks = new Map(TASKS_30.map(task => [task.id, task]));
const outcomes = episodes.map(row => {
  assert.equal(row.planHash, planHash, 'Mixed plans');
  assert.equal(row.date, date, 'Mixed trial dates');
  assert.equal(row.kind, tasks.get(row.task)?.kind, 'Unexpected task kind');
  assert.equal(typeof row.auditTriggered, 'boolean');
  assert.equal(typeof row.discriminatingTest, 'boolean');
  return { ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
});

// The paired scorer requires exactly one outcome for every scheduled assignment.
const run = score(plan, { planHash, date, outcomes });
const scores = run.scores.map(row => ({ ...row, usd: Number(row.usd.toFixed(6)) }));
const pending = { planHash, date, scores, finding: 'Pending', next: 'Assess registered criteria',
  byModel: Object.fromEntries(plan.models.map(model => [model, {
    decision: 'hold', finding: 'Pending', next: 'Assess registered criteria',
  }])) };
const assessments = assessModels(plan, pending, summarize(plan, pending));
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
      subAStubCollisionFixed: `${subA.filter((r) => r.status === 'P').length}/${subA.length}`,
      subBReasonPairFixed: `${subB.filter((r) => r.status === 'P').length}/${subB.length}`,
      subCPolarityManifestFixed: `${subC.filter((r) => r.status === 'P').length}/${subC.length}`,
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
    'hidden-symbol-namespace-collision-and-fallback-reason-pair-audit': treatSum,
  };

  const sPass = stockRows.filter((r) => r.status === 'P').length;
  const tPass = treatRows.filter((r) => r.status === 'P').length;
  totalStockPass += sPass;
  totalTreatPass += tPass;
  totalTasks += plan.tasks.length;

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
    finding: `${model}: stock=${stockSum.pass} (stub=${stockSum.subAStubCollisionFixed}, reason=${stockSum.subBReasonPairFixed}, pol=${stockSum.subCPolarityManifestFixed}, disc=${stockSum.discriminatingTestsAuthored}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs audit=${treatSum.pass} (stub=${treatSum.subAStubCollisionFixed}, reason=${treatSum.subBReasonPairFixed}, pol=${treatSum.subCPolarityManifestFixed}, disc=${treatSum.discriminatingTestsAuthored}, gains=${gains}, losses=${losses}, staticFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
    next:
      decision === 'advance'
        ? 'Graduate `[hidden-symbol-and-reason-pair-audit]` as a pre-F0 / post-repair 1-bullet green-test advisory + reviewer block (0 finish holds, 0% control FP).'
        : 'Keep in research; investigate missed adherence or counterexample specificity before promoting.',
  };
}

const result = {
  planHash,
  date,
  scores,
  byModel,
  breakdown,
  finding: `Study 30 Hidden-Symbol Visibility, Fallback-Reason Pair & Manifest/Polarity Audit (${episodes.length} episodes, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalTasks} vs audit=${totalTreatPass}/${totalTasks}.`,
  next: 'Graduate `[hidden-symbol-and-reason-pair-audit]` for profiles clearing the advance gate with 0% control FP.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
