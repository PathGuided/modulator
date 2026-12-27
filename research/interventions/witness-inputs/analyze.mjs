import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, observe } from './fixture.mjs';
import { grade } from './grade.mjs';
import plan from './trials/copies/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '54a2132d84164b1995db319e60073917f04a1034ca6d1befa9841024759dc176');
const [mode, path] = process.argv.slice(2);
const fresh = mode === '--measure';
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/copies/result.json', import.meta.url)));
const first = jobs.filter(j => j.repeat === 1);
const block = [...new Set(first.map(j => j.task))].flatMap(t => first.filter(j => j.task === t));
const order = [...block, ...block.toReversed().map(j => ({ ...j, repeat: 2 }))];
let file;
if (fresh) {
  file = join(realpathSync(dirname(resolve(path))), basename(path));
  assert(relative(realpathSync(resolve(import.meta.dirname, '../../..')), file).startsWith('..' + sep));
  writeFileSync(file, JSON.stringify({ planHash }) + '\n', { flag: 'wx', mode: 0o600 });
}
const observed = [];
const outcomes = [];
for (const [i, job] of order.entries()) {
  const { task, arm } = job;
  const row = fresh || mode === '--replay' ? await observe(task, arm) : saved.observed[i];
  if (fresh) appendFileSync(file, JSON.stringify({ ...job, ...row }) + '\n');
  if (mode === '--replay') assert.deepEqual({ ...row, elapsedMs: saved.observed[i].elapsedMs, updateMs: saved.observed[i].updateMs }, saved.observed[i]);
  assert(row.elapsedMs > 0 && Number.isFinite(row.elapsedMs));
  const n = cases[task];
  const expected = ['stock','project'].includes(arm) ? n : task === 'commit' ? 2 : 1;
  assert.equal(row.fetched, expected);
  assert.equal(row.hits, n - expected);
  // Stock omits its observation diff on clean inputs, including after the builder commits.
  const clean = ['pin','commit'].includes(task) ? n - 1 : Number(task === 'clean');
  assert.equal(row.queries, ['stock','base'].includes(arm) ? n * 7 - clean : n * 2);
  const mark = grade(task, row);
  observed.push(fresh ? row : saved.observed[i]);
  outcomes.push({ ...job, mark, usd: 0, elapsedMs: observed[i].elapsedMs });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0,10) });
report.observed = observed;
const byArm = arm => outcomes.filter(r => r.arm === arm);
const triples = r => cases[r.task] === 3;
const baseline = byArm('stock');
assert(baseline.every(r => r.mark === 'P'));
function median(a,b) {
  const ratios = byArm(a).filter(triples).map(r => r.elapsedMs /
    byArm(b).find(s => s.task === r.task && s.repeat === r.repeat).elapsedMs).sort((a,b) => a-b);
  const i = ratios.length / 2;
  return (ratios[i-1] + ratios[i])/2;
}
const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
const totals = rows => [1, 2].map(i => sum(rows.filter(r => triples(r) && r.repeat === i), 'elapsedMs'));
for (const row of report.scores) {
  const samples = observed.filter((_, i) => order[i].arm === row.arm);
  row.fetches = sum(samples, 'fetched');
  row.queries = sum(samples, 'queries');
  row.tripleMs = totals(byArm(row.arm));
}
const [stock, project, base, both] = report.scores;
report.ratios = {
  project:median('project','stock'), base:median('base','stock'),
  both:median('both','stock'), incremental:median('both','project'),
};
const valid = row => !row.marks.includes('F');
const meets = row => valid(row) && row.queries * 2 <= stock.queries && report.ratios[row.arm] <= 0.85 &&
  row.tripleMs.every((v,i) => v < stock.tripleMs[i]);
report.prefer = meets(both) && valid(project) && report.ratios.incremental <= 0.90 ? 'both' :
  meets(project) ? 'project' : null;
report.decision = report.prefer ? 'advance' : !valid(project) && !valid(both) ? 'retire' : 'hold';
if (fresh) console.log(JSON.stringify(report));
else {
  const { finding, next, ...expected } = saved;
  assert.deepEqual(report, expected);
  summarize(plan, saved);
  for (const row of report.scores) console.log(row.arm, row.marks, row.elapsedMs);
  console.log(report.decision, report.prefer, report.ratios);
}
