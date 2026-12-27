import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { trial, grade, preview } from './histories.mjs';
import { arms } from './previews.mjs';
import plan from './trials/windows/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '74f61f3ea2544c00a8ff7e0c63f3411f27f998fca0bf1fa53088fee24fbe0a76');
assert.deepEqual(Object.keys(plan.arms), arms);
const samples = {};
for (const [i, name] of plan.tasks.entries()) {
  samples[name] = await trial(name === 'valid' ? 'wrapped' : name, i + 1, name === 'valid');
}
const outcomes = jobs.map(job => {
  const h = samples[job.task];
  return { ...job, mark: grade(h, preview(h, job.arm)), usd: 0 };
});
const report = score(plan, { outcomes, planHash, date: '2026-12-27' });
for (const row of report.scores) {
  row.pressure = plan.tasks.map(t => grade(samples[t], preview(samples[t], row.arm, 1550))).join('');
  row.characters = plan.tasks.map(t => preview(samples[t], row.arm).join('').length);
}
const by = Object.fromEntries(report.scores.map(r => [r.arm, r]));
const wins = (a, b) => [...a].filter((c, i) => c === 'F' && b[i] === 'P').length;
const { stock, window: change, line } = by;
const gain = wins(stock.marks, change.marks) - wins(change.marks, stock.marks);
const decision = gain <= 0 ? 'retire' :
  gain >= 2 && !wins(change.marks, stock.marks) && !wins(change.pressure, stock.pressure) &&
  wins(line.marks, change.marks) > wins(change.marks, line.marks) ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...report, decision }, null, 2));
else {
  const result = JSON.parse(readFileSync(new URL('./trials/windows/result.json', import.meta.url)));
  const { finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...report, decision });
  summarize(plan, result);
  console.log(decision);
  for (const row of report.scores) console.log(row.arm, row.marks, row.pressure);
}
