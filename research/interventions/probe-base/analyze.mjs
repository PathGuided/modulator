import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, observe } from './fixture.mjs';
import { grade } from './grade.mjs';
import plan from './trials/refresh/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '75fdc3624c621d0fd7a0d4327593cc80f34e8c97097eb9d95a737ad83a92f8aa');
const [mode, path] = process.argv.slice(2);
const fresh = mode === '--measure';
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/refresh/result.json', import.meta.url)));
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
  const n = cases[task][0];
  const expected = arm === 'stock' ? n : task === 'committed' ? 2 : 1;
  assert.equal(row.fetched, expected);
  assert.equal(row.hits, n - expected);
  const mark = grade(task, row);
  observed.push(fresh ? row : saved.observed[i]);
  outcomes.push({ ...job, mark, usd: 0, elapsedMs: observed[i].elapsedMs });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0,10) });
report.observed = observed;
const byArm = arm => outcomes.filter(r => r.arm === arm);
const triples = r => cases[r.task][0] === 3;
const baseline = byArm('stock');
assert(baseline.every(r => r.mark === 'P'));
const candidate = byArm('base');
const ratios = candidate.filter(triples).map(r => r.elapsedMs /
  baseline.find(b => b.task === r.task && b.repeat === r.repeat).elapsedMs).sort((a, b) => a - b);
const middle = ratios.length / 2;
report.medianRatio = (ratios[middle - 1] + ratios[middle]) / 2;
const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
const totals = rows => [1, 2].map(i => sum(rows.filter(r => triples(r) && r.repeat === i), 'elapsedMs'));
for (const row of report.scores) {
  const samples = observed.filter((_, i) => order[i].arm === row.arm);
  row.fetches = sum(samples, 'fetched');
  row.hits = sum(samples, 'hits');
  row.tripleMs = totals(byArm(row.arm));
}
const [stock, base] = report.scores;
report.decision = candidate.some(r => r.mark === 'F') ? 'retire' :
  base.fetches * 2 <= stock.fetches && report.medianRatio <= 0.85 &&
    base.tripleMs.every((v, i) => v < stock.tripleMs[i]) ? 'advance' : 'hold';
if (fresh) console.log(JSON.stringify(report));
else {
  const { finding, next, ...expected } = saved;
  assert.deepEqual(report, expected);
  summarize(plan, saved);
  for (const row of report.scores) console.log(row.arm, row.marks, row.elapsedMs);
  console.log(report.decision, report.medianRatio);
}
