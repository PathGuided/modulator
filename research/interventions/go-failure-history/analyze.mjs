import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, exercise } from './fixture.mjs';
import { replay, requirements } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/module-events/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'cbd37c08a3c8f4719c4344a32e73b4e3328069cb99c1430368055194053252f4');
assert.deepEqual(plan.tasks, Object.keys(cases));
const rows = {}, counts = {};
await exercise(cases, async (id, events, cwd) => {
  const order = jobs.filter(j => j.task === id).map(j => j.arm);
  counts[id] = [requirements(events).length, events.failures.length];
  rows[id] = await replay(events, cwd, order);
});
const outcomes = jobs.map(j => ({ ...j, mark: rows[j.task][j.arm].pass ? 'P' : 'F', usd: 0 }));
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const over = plan.tasks.filter(t => rows[t].first.size - rows[t].stock.size > 8300);
const complete = Object.fromEntries(Object.keys(plan.arms).map(arm => [
  arm, plan.tasks.map(t => rows[t][arm].full ? 'P' : 'F').join(''),
]));
const loss = Object.values(rows).some(row => row.stock.pass && !row.first.pass);
const passes = arm => Object.values(rows).filter(row => row[arm].pass).length;
const advance = passes('first') >= passes('stock') + 2 && passes('first') >= passes('double') &&
  passes('first') > Math.max(passes('global'), passes('keyed')) && !over.length;
const decision = loss ? 'retire' : advance ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...report, counts, over, complete }, null, 2), decision);
  console.log(plan.tasks.map(t => rows[t].first.size - rows[t].stock.size));
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...report, counts, over, complete });
  assert.equal(byModel['offline/deterministic'].decision, decision);
  console.log(report.scores, decision);
}
