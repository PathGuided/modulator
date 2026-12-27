import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { panel, observe, grade } from './fixture.mjs';
import plan from './trials/reflex/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '639a0d3917910905503a41a3177afabdcbdcbd8a838eb33c8c1da6a2ea287bac');
const [mode, path] = process.argv.slice(2);
const fresh = mode === '--measure';
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/reflex/result.json', import.meta.url)));
let file;
if (fresh) {
  file = join(realpathSync(dirname(resolve(path))), basename(path));
  assert(relative(realpathSync(resolve(import.meta.dirname, '../../..')), file).startsWith('..' + sep));
  writeFileSync(file, JSON.stringify({ planHash }) + '\n', { flag: 'wx', mode: 0o600 });
}
const observed = [];
const outcomes = [];
for (const [i, job] of jobs.entries()) {
  const { task, arm } = job;
  const row = fresh || mode === '--replay' ? observe(task, arm) : saved.observed[i];
  if (fresh) appendFileSync(file, JSON.stringify({ ...job, ...row }) + '\n');
  if (mode === '--replay') assert.deepEqual({ ...row, elapsedMs: saved.observed[i].elapsedMs }, saved.observed[i]);
  assert(row.elapsedMs > 0 && Number.isFinite(row.elapsedMs));

  assert(row.calls <= 2);
  observed.push(fresh ? row : saved.observed[i]);
  outcomes.push({ ...job, mark: grade(task, row), usd: 0, elapsedMs: observed[i].elapsedMs });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0,10) });
report.observed = observed;
const get = (task, arm) => observed[jobs.findIndex(j => j.task === task && j.arm === arm)];
function errors(task, arm) {
  const predicted = get(task, arm).syntax;
  const truth = panel[task][2].syntax ?? [];
  return [...truth.filter(p => !predicted.includes(p)).map(p => 'miss ' + p),
    ...predicted.filter(p => !truth.includes(p)).map(p => 'extra ' + p)];
}
function gains(arm, baseline) {
  return plan.tasks.filter(t => grade(t, get(t, arm)) === 'P' && grade(t, get(t, baseline)) === 'F').length;
}
for (const row of report.scores) {
  const arm = row.arm;
  const problems = plan.tasks.flatMap(t => errors(t, arm));
  row.extra = problems.filter(e => e.startsWith('extra')).length;
  row.missed = problems.length - row.extra;
  row.gains = gains(arm, 'stock');
  row.losses = gains('stock', arm);
  row.processes = plan.tasks.reduce((s,t) => s + get(t, arm).calls, 0);
  row.intact = plan.tasks.every(t => ['imports','tests'].every(k =>
    JSON.stringify(get(t, arm)[k]) === JSON.stringify(get(t, 'stock')[k])));
}
const qualifies = r => r.gains >= 3 && r.losses === 0 && r.intact && r.elapsedMs / plan.tasks.length < 100 &&
  plan.tasks.every(t => errors(t,r.arm).every(e => errors(t,'stock').includes(e)));
const [, confirm, , all] = report.scores;
report.prefer = qualifies(all) && (!qualifies(confirm) ||
  (gains('all','confirm') >= 2 && gains('confirm','all') === 0)) ? 'all' : qualifies(confirm) ? 'confirm' : null;
report.decision = report.prefer ? 'advance' : 'hold';
if (fresh) console.log(JSON.stringify(report));
else {
  const { finding, next, ...expected } = saved;
  assert.deepEqual(report, expected);
  summarize(plan, saved);
  for (const row of report.scores) console.log(row);
  console.log(report.decision, report.prefer);
}
