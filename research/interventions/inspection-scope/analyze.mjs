import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { layouts, inspect } from './paths.mjs';
import { histories, note } from './notes.mjs';

const hashes = {
  ownership: 'ca5ae358d96607d8d7c16a5475e25d94b9783ca5c852575e75955816f1128042',
  note: '97475ae45817484771e741fc7bb3c357cb0d594a119befd2b79c530ec375d083',
};
const read = file => readFileSync(new URL(file, import.meta.url));
const requested = process.argv[2];
if (requested) assert(Object.hasOwn(hashes, requested));
for (const [id, hash] of Object.entries(hashes)) {
  if (requested && requested !== id) continue;
  const plan = JSON.parse(read('trials/' + id + '/plan.json'));
  const { jobs, planHash } = assignments(plan);
  assert.equal(planHash, hash);
  for (const [file, digest] of Object.entries(plan.sha256)) assert.equal(createHash('sha256').update(read(file)).digest('hex'), digest);
  const paths = id === 'ownership';
  const cases = paths ? layouts : histories;
  assert.deepEqual(Object.keys(cases), plan.tasks);
  const saved = requested ? null : JSON.parse(read('trials/' + id + '/result.json'));
  const arms = Object.keys(plan.arms);
  const totals = Object.fromEntries(arms.map(a => [a, { correct: 0, unsafe: 0, missed: 0 }]));
  const cost = { queries: 0, probes: 0, bytes: 0, ms: 0 };
  const outcomes = [], traces = {};
  for (const [task, spec] of Object.entries(cases)) {
    const row = traces[task] = saved ? saved.traces[task] : paths ? inspect(spec) : await note(spec);
    const expected = paths ? row.owner : row.adequate;
    assert.equal(expected, paths ? spec[2] : spec[0]);
    for (const key of Object.keys(cost)) {
      assert(Number.isSafeInteger(row[key]) && row[key] >= 0);
      cost[key] += row[key];
    }
    for (const arm of arms) {
      assert.equal(typeof row[arm], 'boolean');
      const correct = row[arm] === expected;
      totals[arm].correct += Number(correct);
      totals[arm].unsafe += Number(!correct && row[arm]);
      totals[arm].missed += Number(!correct && !row[arm]);
      outcomes.push({ model: plan.models[0], task, repeat: 1, arm, usd: 0, mark: correct ? 'P' : 'F' });
    }
    console.error(task, Number(expected), arms.map(arm => Number(row[arm])).join(''));
  }
  assert.equal(outcomes.length, jobs.length);
  const [base, candidate] = plan.primary;
  const { correct, unsafe, missed } = totals[candidate];
  const gain = correct - totals[base].correct;
  const best = arms.every(a => a === candidate || totals[a].correct < correct);
  const decision = unsafe || gain <= 0 ? 'retire' : !missed && best && gain >= 3 ? 'advance' : 'hold';
  const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
  console.error({ id, decision, totals, cost });
  if (saved) {
    assert.deepEqual(report.scores, saved.scores);
    assert.deepEqual(totals, saved.totals);
    assert.deepEqual(cost, saved.cost);
    assert.equal(decision, saved.decision);
    summarize(plan, saved);
  } else console.log(JSON.stringify({ ...report, decision, totals, cost, traces }, null, 2));
}
