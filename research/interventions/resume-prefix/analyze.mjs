import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, observe, grade } from './fixture.mjs';
import plan from './trials/binding/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '75be25f67888551d8d4e7983db11fff95c3c233a3baeb7bdd9c979946490ebd9');
const [mode, path] = process.argv.slice(2);
const fresh = mode === '--measure';
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/binding/result.json', import.meta.url)));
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
  const row = fresh || mode === '--replay' ? await observe(task, arm) : saved.observed[i];
  if (fresh) appendFileSync(file, JSON.stringify({ ...job, ...row }) + '\n');
  if (mode === '--replay') assert.deepEqual(row,saved.observed[i]);
  if (fresh) console.error(i,task,arm,row.shared,row.bytes,grade(row));
  observed.push(row);
  outcomes.push({ ...job, mark: grade(row), usd: 0 });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0,10) });
report.observed = observed;
const get = (task, arm) => observed[jobs.findIndex(j => j.task === task && j.arm === arm)];
assert.deepEqual(plan.tasks,Object.keys(cases));
for (const row of report.scores) {
  const results = plan.tasks.map(t=>get(t,row.arm));
  row.gains = results.filter((r,i)=>r.prefix && !get(plan.tasks[i],'stock').prefix).length;
  row.losses = results.filter((r,i)=>!r.prefix && get(plan.tasks[i],'stock').prefix).length;
  row.sumBytes = results.reduce((s,r)=>s+r.bytes,0);
  row.sumShared = results.reduce((s,r)=>s+r.shared,0);
  row.leaks = results.filter(r=>!r.clean).length;
  row.matches = results.filter(r=>r.prefix).length;
}
const eligible = report.scores.filter(r=>r.gains>=6 && !r.losses && /^P+$/.test(r.marks));
report.decision = eligible.length ? 'advance' : 'hold';
report.eligible = eligible.map(r=>r.arm);
if (fresh) console.log(JSON.stringify(report,null,2));
else {
  const { finding,next,...expected } = saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  for (const row of report.scores) console.log(row.arm,row.marks,row.matches,row.leaks);
}
