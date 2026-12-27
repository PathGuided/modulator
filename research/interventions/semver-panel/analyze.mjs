import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { preview } from './preview.mjs';
import { measure, witnesses } from './coverage.mjs';
import { runs, tasks } from './projects.mjs';

const read = key => JSON.parse(readFileSync(new URL('./trials/transfer/' + key + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cabdd225a19cd0c604f3e3ddd9b463db7ddd2399406fd06e6cd2d2d020013b95');
assert.deepEqual(plan.tasks, Object.keys(tasks));
const reports = runs(tasks);
const evidence = {};
const outcomes = jobs.map(job => {
  const { task, arm } = job;
  const visible = evidence[task] ??= measure(tasks[task], reports);
  return { ...job, mark: visible[arm] === '11' ? 'P' : 'F', usd: 0 };
});
const result = { ...score(plan, { planHash, date: '2026-12-27', outcomes }), evidence };
const rows = Object.values(evidence);
const passes = arm => rows.filter(r => r[arm] === '11').length;
const lostReport = arm => rows.some(r => r[arm] === '11' && r.diverse !== '11');
const lostFault = arm => rows.some(r => [...r[arm]].some((v, i) => v === '1' && r.diverse[i] !== '1'));
const net = passes('diverse') - passes('ends');
const advance = net >= 2 && passes('diverse') > passes('unique') && !['unique','ends','stock'].some(lostFault);
const retire = net <= 0 || lostReport('unique') || lostReport('ends');
const decision = retire ? 'retire' : advance ? 'advance' : 'hold';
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

// Post hoc sensitivity to the strict terminal-status requirement.
const withoutStatus = Object.values(tasks).map(pair => {
  const lines = preview(reports[pair].stdout, 'stock').shown.split('\n');
  return witnesses(pair, reports).filter(group => group.some(({ test, where }) =>
    lines.some(line => line.includes(JSON.stringify(test)) && line.includes(where + ':')))).length;
});
console.log('Stock locations without terminal status', withoutStatus);

// Go also prints a human-readable failure marker before the terminal event.
// Keep the frozen scoring above and assess how often this alternative matters.
for (const arm of Object.keys(plan.arms)) {
  const marks = Object.values(tasks).map(pair => {
    const lines = preview(reports[pair].stdout, arm).shown.split('\n');
    const visible = witnesses(pair, reports).every(group => group.some(({ pkg, test, where }) => {
      const row = 'Failed ' + test + ' | ' + pkg + '/' + where + ' | ';
      const labeled = lines.filter(line => line.includes('"Test":' + JSON.stringify(test)));
      return lines.some(line => line.startsWith(row)) ||
        (labeled.some(line => line.includes(where + ':')) && labeled.some(line =>
          line.includes('"Action":"fail"') || line.includes('--- FAIL: ' + test + ' (')));
    }));
    return visible ? 'P' : 'F';
  });
  console.log('Post hoc including Go failure markers', arm, marks.join(''));
}
