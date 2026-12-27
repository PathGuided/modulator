import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';
import { grade, panel } from './cases.mjs';
import plan from './trials/finish/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
const root = new URL('./trials/finish/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, root)));
const { date, rows, planHash: savedHash } = read('observations.json');
assert.equal(savedHash, planHash);
assert.equal(rows.length, jobs.length);
const at = (id, arm) => rows.find(row => row.arm === arm && row.task === id).result;
const otherActions = r => r.actions.map(actions => actions.filter(a => a !== 'review'));
const counts = {};
const outcomes = jobs.map((job, i) => {
  const { arm, task } = job;
  assert.equal(rows[i].arm, arm);
  assert.equal(rows[i].task, task);
  const r = rows[i].result;
  const m = counts[arm] ??= { turns: 0, starts: 0, lost: 0, hiddenFindings: 0, acceptedBroken: 0, changedOrder: 0 };
  m.turns += r.turns;
  m.starts += r.launches.length;
  m.changedOrder += !isDeepStrictEqual(otherActions(r), otherActions(at(task, 'stock')));
  for (const [attempt, verdict] of r.launches) {
    if (r.stops[attempt - 1][1] === verdict && r.ends.includes(verdict)) continue;
    m.lost++;
    if (verdict === 'needs-fix') m.hiddenFindings++;
  }
  if (!r.boundary && r.ends.includes('accepted')) m.acceptedBroken++;
  const mark = grade(panel.find(p => p.id === task), r) ? 'P' : 'F';
  return { ...job, mark, usd: 0 };
});
const result = score(plan, { date, planHash, outcomes });
console.table(result.scores);
console.table(counts);
if (!process.argv.includes('--report')) {
  const saved = read('result.json');
  assert.equal(saved.planHash, planHash);
  assert.equal(saved.date, date);
  assert.deepEqual(result.scores, saved.scores);
  assert.deepEqual(counts, saved.counts);
}
