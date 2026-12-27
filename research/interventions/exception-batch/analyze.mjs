import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { assignments, score } from '../../trials/paired.mjs';
import { fixture } from './cases.mjs';
import { grade, oracle } from './grade.mjs';
import { replay } from './pi.mjs';
import plan from './trials/ordered-edits/plan.json' with { type: 'json' };

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '954d89645a797f1cd3846e5a9214d6c5c96b257463ed793f59f96ed6ccc0a3d0');
const date = new Date().toISOString().slice(0, 10);
const outcomes = [];
const results = {};
const checkpoint = mkdtempSync(join(tmpdir(), 'ordered-'));
const headers = /\[Modulator: (?:Uncaught Nullable->Throw Transition|Exception-Boundary Drift)\]/g;
for (const job of jobs) {
  const { task, arm } = job;
  const spec = fixture(task);
  const rounds = await replay(spec, arm);
  if (arm === 'stock') {
    const inputs = await replay(spec, 'harness');
    for (const [i, { notes }] of rounds.entries()) {
      assert.equal((inputs[i].match(headers) ?? []).length, notes.length, task);
      for (const note of notes) assert.ok(inputs[i].includes(note), task);
    }
  }
  const stats = grade(await oracle(task), rounds);
  outcomes.push({ ...job, mark: stats.mark, usd: 0 });
  (results[task] ??= {})[arm] = stats;
  appendFileSync(join(checkpoint, 'marks.jsonl'), JSON.stringify({ ...job, ...stats }) + '\n');
}
const result = score(plan, { date, planHash, outcomes });
console.log(JSON.stringify(result, null, 2));
const arms = Object.keys(plan.arms);
console.table(arms.map(arm => {
  const total = { arm };
  for (const task of plan.tasks) {
    for (const [key, value] of Object.entries(results[task][arm])) {
      if (key !== 'mark') total[key] = (total[key] ?? 0) + value;
    }
  }
  return total;
}));
console.table(plan.tasks.map(task => {
  const summary = { task };
  for (const arm of arms) {
    const { mark, charged, visible, staleNotes, suppressed } = results[task][arm];
    summary[arm] = [mark, charged, visible, staleNotes, suppressed].join(' ');
  }
  return summary;
}));
if (!process.argv.includes('--first')) {
  const file = new URL('./trials/ordered-edits/result.json', import.meta.url);
  const expected = JSON.parse(readFileSync(file));
  assert.deepEqual(result.scores, expected.scores);
  assert.equal(expected.planHash, planHash);
}
const parallel = [];
for (const task of ['parcel', 'freight', 'ticket', 'grant']) {
  const truth = await oracle(task);
  for (let i = 0; i < 3; i++) {
    const [message] = await replay(fixture(task), 'stock', false);
    const notes = message.match(headers) ? [message.slice(message.search(headers)).split('\n\n')[0]] : [];
    const { mark, staleNotes, missing } = grade(truth, [{ notes }]);
    parallel.push({ task, mark, alerts: notes.length, staleNotes, missing });
  }
}
console.table(parallel);
rmSync(checkpoint, { recursive: true, force: true });
