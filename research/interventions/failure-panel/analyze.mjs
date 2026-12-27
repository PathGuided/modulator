import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { render } from './preview.mjs';
import { compare, covered, witnesses } from './measure.mjs';
import { runs, tasks } from './projects.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/paired-faults/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '1ab58952edcaae71c0b01ece99beca665904b69541784079a8dd6788e3ff3751');
assert.deepEqual(plan.tasks, Object.keys(tasks));
const data = runs(tasks);
const evidence = {};
const outcomes = jobs.map(job => {
  const { task, arm } = job;
  const row = evidence[task] ??= compare(tasks[task], data);
  return { ...job, mark: row[arm] === '11' ? 'P' : 'F', usd: 0 };
});
const result = { ...score(plan, { planHash, date: '2026-12-27', outcomes }), evidence };
const rows = Object.values(evidence);
const count = arm => rows.filter(r => r[arm] === '11').length;
const loss = arm => rows.some(r => r[arm] === '11' && r.diverse !== '11');
const displaced = arm => rows.some(r => [...r[arm]].some((bit, i) => bit === '1' && r.diverse[i] === '0'));
const gains = rows.filter(r => r.unique !== '11' && r.diverse === '11').length;
const advance = gains >= 2 && count('diverse') > Math.max(count('stock'), count('first')) &&
  !displaced('unique') && !displaced('stock') && !loss('stored');
const decision = !gains || loss('unique') ? 'retire' : advance ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify(result, null, 2));
  console.error(decision);
} else {
  const stored = read('result');
  summarize(plan, stored);
  const { byModel, finding, next, ...saved } = stored;
  assert.deepEqual(result, saved);
  assert.equal(byModel[plan.models[0]].decision, decision);
  console.log(result.scores, decision);
}

// Post hoc sensitivity. Could the ordinary preview show both diagnostic
// locations even if its corresponding terminal events were not printed?
for (const arm of ['stock', 'stored']) {
  const hits = Object.values(tasks).map(pair => {
    const lines = render(data[pair].stdout, arm).preview.split('\n');
    return witnesses(pair, data).filter(group => group.some(({ name, location }) =>
      lines.some(line => line.includes(JSON.stringify(name)) && line.includes(location + ':')))).length;
  });
  console.log('Post hoc without status requirement', arm, hits);
}

// Post hoc check of whether spacing alone explains the gains.
const ends = Object.values(tasks).map(pair => {
  const { preview } = render(data[pair].stdout, 'ends');
  assert.equal(Buffer.byteLength(preview), Buffer.byteLength(render(data[pair].stdout, 'unique').preview));
  return covered(preview, witnesses(pair, data)).every(Boolean) ? 'P' : 'F';
});
console.log('Post hoc first and last distinct tests', ends.join(''));
