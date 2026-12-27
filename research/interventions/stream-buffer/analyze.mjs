import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { TASKS } from '../store-reference-landmark-toc/tasks.mjs';
import { collect } from './collector.mjs';
import { recovered, report, temporary } from './matrix.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/tap-matrix/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'a6177dd4827fd1b7464f442c8de4fcc1dbd886b5110b10b79ed7a5f5affe5532');
const rows = new Map();
const outcomes = [];
for (const job of jobs) {
  if (!rows.has(job.task)) {
    const [count, ...faults] = job.task.split('-').map(Number);
    rows.set(job.task, await temporary(cwd => {
      report(cwd, count, []);
      const row = report(cwd, count, faults);
      assert(row.text.length > 65536);
      return { ...row, sizes: {} };
    }));
  }
  const row = rows.get(job.task);
  const stored = await temporary(cwd => {
    writeFileSync(join(cwd, 'report.txt'), row.text);
    return collect(cwd, job.arm);
  });
  row.sizes[job.arm] = stored.length;
  outcomes.push({ ...job, mark: recovered(stored, row.evidence) ? 'P' : 'F', usd: 0 });
}
const paired = score(plan, { planHash, date: '2026-12-27', outcomes });
const marks = Object.fromEntries(paired.scores.map(s => [s.arm, s.marks]));
const passes = arm => marks[arm].split('P').length - 1;
const gain = passes('windows') - passes('stock');
const losses = [...marks.stock].filter((m, i) => m === 'P' && marks.windows[i] === 'F').length;
const larger = plan.tasks.filter(t => rows.get(t).sizes.windows > rows.get(t).sizes.stock);
const eligible = gain >= 2 && !losses && !larger.length && passes('windows') > passes('double');
const decision = gain <= 0 ? 'retire' : eligible ? 'advance' : 'hold';

// Previously inspected fixtures. No pooling with prospective marks.
const prior = {};
for (const arm of Object.keys(plan.arms)) {
  prior[arm] = '';
  for (const t of TASKS) {
    const text = t.evaluateWorkspace(t.files).report.text;
    const output = await temporary(cwd => {
      writeFileSync(join(cwd, 'report.txt'), text);
      return collect(cwd, arm);
    });
    prior[arm] += t.spoilerSnippets.every(piece => output.includes(piece)) ? 'P' : 'F';
  }
}
if (process.argv.includes('--report')) {
  console.log({ marks, prior, larger, losses, decision });
  console.table(plan.tasks.map(t => ({ task: t, ...rows.get(t).sizes })));
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...paired, larger, prior });
  assert.equal(byModel['offline/deterministic'].decision, decision);
  console.log({ marks, prior, larger, losses, decision });
}
