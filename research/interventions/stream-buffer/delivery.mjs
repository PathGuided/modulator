import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { matrix } from './adapter.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/clustered-delivery/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'dc9eb706b9870c1eb12e05f247e3471a83e879e24bf80a892bccd132eac90451');
const rows = {};
for (const { task } of jobs) {
  rows[task] ??= await matrix(task, jobs.filter(j => j.task === task).map(j => j.arm));
}
const outcomes = jobs.map(j => ({ ...j, mark: rows[j.task][j.arm].pass ? 'P' : 'F', usd: 0 }));
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const missing = jobs.filter(j => !rows[j.task][j.arm].visible).map(j => [j.task, j.arm]);
const larger = plan.tasks.filter(t => rows[t].spaced.size > rows[t].stock.size);
const losses = Object.values(rows).some(r => (r.windows.pass || r.stock.pass) && !r.spaced.pass);
const passes = arm => Object.values(rows).filter(row => row[arm].pass).length;
const gain = passes('spaced') - passes('windows');
const eligible = gain >= 2 && !losses && passes('spaced') > passes('fixed') &&
  !missing.some(([, arm]) => arm === 'spaced') && !larger.length;
const decision = gain < 0 ? 'retire' : eligible ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...report, missing, larger }, null, 2), { losses, decision });
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, sensitivity, ...saved } = result;
  const native = process.argv.includes('--native');
  const target = native ? saved.scores : saved.scores.map(row => ({
    ...row, marks: sensitivity.marks[row.arm],
  }));
  assert.deepEqual({ ...saved, scores: target }, { ...report, missing, larger });
  assert.equal(native ? byModel['offline/deterministic'].decision : sensitivity.decision, decision);
  console.log(report.scores, decision);
}
