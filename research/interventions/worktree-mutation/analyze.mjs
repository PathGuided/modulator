import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { tasks } from './cases.mjs';
import { arms } from './probe.mjs';
import { grade, replay } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/first-change/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '46219416d049525959ef648e8c54c0db57b545acd4a9326430b6975566fcec95');
assert.deepEqual(plan.tasks, Object.keys(tasks));
assert.deepEqual(Object.keys(plan.arms), arms);
const rows = {};
for (const id of new Set(jobs.map(j => j.task))) {
  const order = jobs.filter(j => j.task === id).map(j => j.arm);
  rows[id] = await replay(tasks[id], order);
}
function marks(arm, target) {
  return plan.tasks.map(id => grade(rows[id].switched[arm], rows[id][target]) === 'pass' ? 'P' : 'F').join('');
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes: jobs.map(job => {
  const { switched, target } = rows[job.task];
  return { ...job, mark: grade(switched[job.arm], target) === 'pass' ? 'P' : 'F', usd: 0 };
}) });
result.visible = plan.tasks.map(id => rows[id].target);
result.authored = plan.tasks.map(id => rows[id].authored);
for (const row of result.scores) {
  assert.equal(row.marks, marks(row.arm, 'target'));
  row.authoredMarks = marks(row.arm, 'authored');
  row.turns = plan.tasks.map(id => rows[id].switched[row.arm]);
}
const [native, shell, status, , fingerprint] = result.scores;
const passes = row => row.marks.split('P').length - 1;
const lost = plan.tasks.filter((_, i) => native.authoredMarks[i] === 'P' && fingerprint.authoredMarks[i] !== 'P');
const all = passes(fingerprint) === plan.tasks.length;
const margin = Math.min(...[native, shell, status].map(row => passes(fingerprint) - passes(row)));
result.decision = passes(fingerprint) < Math.max(passes(native), passes(status)) ? 'retire'
  : all && margin >= 2 && !lost.length ? 'advance' : 'hold';
if (process.argv.includes('--collect')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...saved } = read('result');
  assert.deepEqual(result, saved);
  console.table(plan.tasks.map(id => ({ id, visible: rows[id].target, authored: rows[id].authored, ...rows[id].switched })));
  for (const r of result.scores) console.log(r.arm, passes(r), 'visible,', r.authoredMarks.split('P').length - 1, 'task');
  console.log(result.decision, 'losses against native on task edits', lost);
}
