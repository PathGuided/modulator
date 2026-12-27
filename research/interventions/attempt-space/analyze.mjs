import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { trace, grade, observe } from './traces.mjs';
import { arms } from './formats.mjs';
import plan from './trials/allocation/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'bf1c80251181fc34f585fd0e3c76eef256a4cf41979ffd2fda01a7a32bcfd88f');
assert.deepEqual(Object.keys(plan.arms), arms);
assert.equal(plan.tasks.length, plan.cases.length);
const hits = {};
for (const [i, task] of plan.tasks.entries()) {
  const c = plan.cases[i];
  const t = await trace(c);
  hits[task] = {};
  let slices;
  for (const arm of arms) {
    const row = observe(t, arm, c.window);
    slices ??= row.slices;
    assert.deepEqual(row.slices, slices);
    const good = c.pass && row.attempts.some(s => s.startsWith('edited carrier' + (c.count - 1) + '.json '));
    hits[task][arm] = { ...grade(t.expected, row.attempts), chars: row.chars, spurious: good };
  }
}
const outcomes = jobs.map(job => ({ ...job, mark: hits[job.task][job.arm].mark, usd: 0 }));
const report = score(plan, { outcomes, planHash, date: '2026-12-27' });
for (const row of report.scores) {
  for (const key of ['complete', 'labels', 'latest', 'chars', 'spurious']) {
    row[key] = plan.tasks.map(t => hits[t][row.arm][key]);
  }
}
const sum = vs => vs.reduce((a, b) => a + Number(b), 0);
const { stock, brief, progressive: p } = Object.fromEntries(report.scores.map(r => [r.arm, r]));
const gain = (a, b) => [...a].filter((v, i) => v === 'F' && b[i] === 'P').length;
const lost = [stock, brief].some(r => r.latest.some((v, i) => v && !p.latest[i]));
const labels = sum(p.labels) - sum(brief.labels);
const decision = gain(stock.marks, p.marks) >= 2 && !gain(p.marks, stock.marks) && labels >= 2 &&
  !lost && !sum(p.spurious) ? 'advance' :
  sum(p.complete) < sum(brief.complete) && labels <= 0 ? 'retire' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...report, decision }, null, 2));
else {
  const result = JSON.parse(readFileSync(new URL('./trials/allocation/result.json', import.meta.url)));
  const { finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...report, decision });
  summarize(plan, result);
  console.log(decision);
  for (const r of report.scores) console.log(r.arm, r.marks, sum(r.complete), sum(r.labels), sum(r.latest), sum(r.spurious));
}
