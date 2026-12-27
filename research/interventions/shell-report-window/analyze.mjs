import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { histories } from './reports.mjs';

export const read = file => JSON.parse(readFileSync(new URL('./trials/flag-window/' + file, import.meta.url)));
const plan = read('plan.json');
export const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '9484c97daa2f50f08f24373fcdf0a8dc87caf29d44e389bf90a6ffbfb7c1be5f');
assert.deepEqual(plan.tasks, Object.keys(histories));

export function analyze(rows) {
  const outcomes = jobs.map(job => ({
    ...job, usd: 0, mark: rows[job.task][job.arm].pass ? 'P' : 'F',
  }));
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  const metrics = {};
  for (const arm of Object.keys(plan.arms)) {
    const data = plan.tasks.map(t => rows[t][arm]);
    const pointers = data.map(r => Number(r.pointer)).join('');
    const bytes = data.map(r => r.bytes);
    const nested = arm === 'full' ? data.map(r => Number(r.nested)).join('') : undefined;
    metrics[arm] = { pointers, bytes, ...(nested && { nested }) };
  }
  const passes = arm => plan.tasks.filter(t => rows[t][arm].pass).length;
  const pointers = arm => plan.tasks.filter(t => rows[t][arm].pointer).length;
  const gains = plan.tasks.filter(t => rows[t].sized.pass && !rows[t].page.pass);
  const losses = plan.tasks.filter(t => rows[t].page.pass && !rows[t].sized.pass);
  const advance = gains.length >= 2 && !losses.length && pointers('sized') < pointers('page') &&
    passes('sized') > Math.max(passes('fixed'), passes('forward'));
  const decision = advance ? 'advance' : gains.length > losses.length ? 'hold' : 'retire';
  return { ...result, metrics, gains, losses, decision };
}

if (import.meta.main) {
  const { finding, next, ...saved } = read('result.json');
  const rows = {};
  for (const [i, task] of plan.tasks.entries()) {
    rows[task] = {};
    for (const { arm, marks } of saved.scores) {
      const m = saved.metrics[arm];
      rows[task][arm] = { pass: marks[i] === 'P', pointer: m.pointers[i] === '1',
        bytes: m.bytes[i], nested: m.nested?.[i] === '1' };
    }
  }
  assert.deepEqual(analyze(rows), saved);
  for (const { arm, marks } of saved.scores) {
    const { pointers, bytes } = saved.metrics[arm];
    console.log(arm, marks, pointers, bytes.reduce((s, x) => s + x, 0));
  }
  console.log(saved.decision, finding, next);
}
