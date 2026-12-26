import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { ROUTES, readTrialJson } from './services.mjs';

const plan = readTrialJson('plan');
const observations = readTrialJson('observations');

const pass = r => r.mark === 'P';
const count = (rows, fn) => rows.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = rows.reduce((s, r) => s + r.usd, 0);
  return {
    passes,
    total: rows.length,
    usd: usd.toFixed(6),
    perPass: passes ? (usd / passes).toFixed(6) : 'N/A',
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + (r.call?.input || 0), 0),
    outputTokens: rows.reduce((s, r) => s + (r.call?.output || 0), 0),
  };
}

function contrastArms(candidateRows, baseRows) {
  const byTask = new Map(baseRows.map(r => [`${r.repeat}:${r.task}`, r]));
  let gains = 0, validGains = 0, losses = 0;
  const taskNet = new Map();
  for (const r of candidateRows) {
    const b = byTask.get(`${r.repeat}:${r.task}`);
    if (!b) continue;
    if (pass(r) && !pass(b)) {
      gains++;
      if (b.mark === 'F') validGains++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) + 1);
    } else if (!pass(r) && pass(b)) {
      losses++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) - 1);
    }
  }
  const improvedTasks = [...taskNet.values()].filter(v => v > 0).length;
  return { gains, validGains, losses, improvedTasks, taskNet: Object.fromEntries(taskNet) };
}

const byModelArm = new Map();
for (const row of observations.outcomes) {
  const key = `${row.model}::${row.arm}`;
  if (!byModelArm.has(key)) byModelArm.set(key, []);
  byModelArm.get(key).push(row);
}

console.log('\n=== SCC Rule Interaction Grouping Trial ===\n');
console.log(`Plan hash: ${observations.planHash}`);
console.log(`Date: ${observations.date}`);
console.log(`Total calls: ${observations.outcomes.length}`);
console.log(`Total spend: $${observations.outcomes.reduce((s, r) => s + r.usd, 0).toFixed(6)}\n`);

const models = [...new Set(observations.outcomes.map(r => r.model))];
const arms = ['flat-rules', 'scc-grouped'];

for (const model of models) {
  console.log(`\n--- ${model} ---`);
  const summaries = {};
  for (const arm of arms) {
    const rows = byModelArm.get(`${model}::${arm}`) || [];
    summaries[arm] = summarizeArm(rows);
    console.log(`  ${arm.padEnd(15)} passes=${summaries[arm].passes}/${summaries[arm].total}  usd=$${summaries[arm].usd}  perPass=$${summaries[arm].perPass}  cutoffs=${summaries[arm].cutoffs}  invalid=${summaries[arm].invalid}`);
  }

  const candRows = byModelArm.get(`${model}::scc-grouped`) || [];
  const baseRows = byModelArm.get(`${model}::flat-rules`) || [];
  if (candRows.length && baseRows.length) {
    const c = contrastArms(candRows, baseRows);
    console.log(`  Contrast (scc vs flat): +${c.gains} gains (${c.validGains} valid) / -${c.losses} losses / ${c.improvedTasks} improved tasks`);
  }
}

console.log('\n=== Per-Task Breakdown ===');
for (const task of plan.tasks) {
  console.log(`\n  ${task}:`);
  for (const model of models) {
    const parts = [];
    for (const arm of arms) {
      const row = observations.outcomes.find(r => r.model === model && r.task === task && r.arm === arm);
      if (row) {
        const tag = row.mark === 'P' ? 'PASS' : row.mark === 'F' ? 'fail' : row.mark === 'C' ? 'CUT' : 'INV';
        parts.push(`${arm}=${tag}`);
      }
    }
    console.log(`    ${model.split('/')[1].padEnd(30)} ${parts.join('  ')}`);
  }
}

// Print scores for manual result.json curation
const scores = [];
for (const model of models) {
  for (const arm of arms) {
    const rows = byModelArm.get(`${model}::${arm}`) || [];
    if (rows.length === 0) continue;
    const marks = rows
      .sort((a, b) => plan.tasks.indexOf(a.task) - plan.tasks.indexOf(b.task))
      .map(r => r.mark)
      .join('');
    scores.push({
      model,
      arm,
      usd: rows.reduce((s, r) => s + r.usd, 0),
      marks,
    });
  }
}
console.log('\n=== Score rows for result.json ===');
console.log(JSON.stringify(scores, null, 2));
