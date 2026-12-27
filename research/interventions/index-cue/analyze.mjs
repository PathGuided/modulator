import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './index.mjs';
import { observe, grade } from './history.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/locations/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'b6f7dc9fbef74cf7894d89541e147bb8dea2d4b6f52d6ed7e12ddb86804f82a4');
assert.deepEqual(arms, Object.keys(plan.arms));
assert.equal(plan.tasks.length, plan.cases.length);
const observations = {}, outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  const row = observations[task] ??= await observe(plan.cases[plan.tasks.indexOf(task)]);
  outcomes.push({ ...job, mark: grade(row.observed[arm], row.expected), usd: 0 });
}
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
report.available = plan.tasks.filter(task => observations[task].expected);
for (const row of report.scores) {
  row.correct = [];
  row.wrong = [];
  row.wrongBytes = [];
  row.missed = [];
  for (const [i, task] of plan.tasks.entries()) {
    const { observed, matchesBytes } = observations[task];
    if (observed[row.arm]) {
      (row.marks[i] === 'P' ? row.correct : row.wrong).push(task);
      if (!matchesBytes[row.arm]) row.wrongBytes.push(task);
    } else if (row.marks[i] === 'F') row.missed.push(task);
  }
}
const { adjacent, file } = Object.fromEntries(report.scores.map(row => [row.arm, row]));
const decision = adjacent.wrong.length ? 'retire' : adjacent.correct.length >= report.available.length * 0.8 &&
  adjacent.correct.length >= file.correct.length + 2 ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify(report, null, 2));
else {
  const result = read('result');
  summarize(plan, result);
  const { finding, next, decision: saved, ...expected } = result;
  assert.equal(saved, decision);
  assert.deepEqual(report, expected);
  console.log(decision, report.available.length, 'available out of', plan.tasks.length);
}
