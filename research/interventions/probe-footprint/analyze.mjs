import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { measure } from './probe.mjs';
import { checkObservation, contractFails, grade } from './grade.mjs';
import plan from './trials/selection/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '4f071bdc8763b3914e89fd9ab7561c8c51062a12ad3d6ccf686a68612be21631');
const fresh = process.argv.includes('--measure');
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/selection/result.json', import.meta.url)));
const observed = {};
for (const [i, task] of plan.tasks.entries()) {
  const row = saved && !process.argv.includes('--replay') ? saved.observed[task] : await measure(task, i);
  assert(checkObservation(task, row), task);
  if (saved) assert.deepEqual(row.decisions, saved.observed[task].decisions);
  observed[task] = saved ? saved.observed[task] : row;
}
const outcomes = jobs.map(job => {
  const row = observed[job.task];
  return { ...job, mark: grade(job.task, row, row.decisions[job.arm]), usd: 0 };
});
const report = score(plan, { outcomes, planHash, date: '2026-12-27' });
report.observed = observed;
for (const r of report.scores) {
  const traced = ['scripts', 'broad'].includes(r.arm);
  r.reruns = plan.tasks.filter(t => observed[t].decisions[r.arm]);
  r.missed = plan.tasks.filter((t, i) => contractFails(t) && r.marks[i] !== 'P');
  r.falseAlarms = plan.tasks.filter((t, i) => !contractFails(t) && r.marks[i] !== 'P');
  r.projectedMs = plan.tasks.reduce((sum, t) => {
    const row = observed[t];
    return sum + (traced ? row.tracedMs : row.initialMs) + (r.reruns.includes(t) ? row.extraMs : 0);
  }, 0);
}
const { broad, all } = Object.fromEntries(report.scores.map(r => [r.arm, r]));
const skipped = all.reruns.filter(t => !broad.reruns.includes(t));
report.audit = {
  expectedReruns: broad.reruns.length + skipped.length / 4,
  expectedMisses: broad.missed.length - skipped.filter(t => broad.missed.includes(t) && !all.missed.includes(t)).length / 4,
  projectedMs: broad.projectedMs + skipped.reduce((sum, t) => sum + observed[t].extraMs / 4, 0),
};
report.decision = broad.missed.length ? 'retire' :
  broad.falseAlarms.length <= all.falseAlarms.length && broad.reruns.length <= all.reruns.length * 0.75 &&
  broad.projectedMs < all.projectedMs ? 'advance' : 'hold';
if (fresh) console.log(JSON.stringify(report, null, 2));
else {
  const { finding, next, ...expected } = saved;
  assert.deepEqual(report, expected);
  summarize(plan, saved);
  console.log(report.decision, report.audit);
  for (const r of report.scores) console.log(r.arm, r.marks, r.reruns.length, r.missed, r.falseAlarms, r.projectedMs);
}
