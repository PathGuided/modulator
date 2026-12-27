import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { fixtures, observe } from './fixture.mjs';
import { grade } from './grade.mjs';
import plan from './trials/replay/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '826cbdfcaae1971d4c39d486ee178f8d93a909d32eaa0c3d071b8ff529eacac8');
const [mode, path] = process.argv.slice(2);
const fresh = mode === '--measure';
const saved = fresh ? null : JSON.parse(readFileSync(new URL('./trials/replay/result.json', import.meta.url)));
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
  if (mode === '--replay') assert.deepEqual({ ...row, elapsedMs: saved.observed[i].elapsedMs }, saved.observed[i]);
  assert(row.elapsedMs > 0 && Number.isFinite(row.elapsedMs));
  const n = fixtures[task][1];
  assert.equal(row.builds, arm === 'stock' ? n : 1);
  assert.equal(row.copies, arm === 'template' ? n - 1 : 0);
  assert.equal(row.distinct, arm === 'shared' ? 1 : n);
  const mark = grade(task, row);
  observed.push(fresh ? row : saved.observed[i]);
  outcomes.push({ ...job, mark, usd: 0, elapsedMs: observed[i].elapsedMs });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0,10) });
report.observed = observed;
const byArm = arm => outcomes.filter(r => r.arm === arm);
const stable = r => r.task !== 'change';
const triples = r => stable(r) && fixtures[r.task][1] === 3;
const baseline = byArm('stock');
assert(baseline.every(r => r.mark === 'P'));
const candidate = byArm('template');
const ratios = candidate.filter(triples).map(r => r.elapsedMs /
  baseline.find(b => b.task === r.task && b.repeat === r.repeat).elapsedMs).sort((a, b) => a - b);
const middle = ratios.length / 2;
report.medianRatio = (ratios[middle - 1] + ratios[middle]) / 2;
report.decision = candidate.filter(stable).some(r => r.mark === 'F') ? 'retire' :
  candidate.every(r => r.mark === 'P') && report.medianRatio <= 0.8 ? 'advance' : 'hold';
if (fresh) console.log(JSON.stringify(report));
else {
  const { finding, next, ...expected } = saved;
  assert.deepEqual(report, expected);
  summarize(plan, saved);
  for (const row of report.scores) console.log(row.arm, row.marks, row.elapsedMs);
  console.log(report.decision, report.medianRatio);
}
