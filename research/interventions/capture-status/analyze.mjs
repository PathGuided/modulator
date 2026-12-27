import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { cases } from './fixture.mjs';
import { capture, grade } from './grade.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const plan = JSON.parse(read('trials/partial/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '11a02087fab1a98b2d45bb1d6c5b5fb562130376e1ff6ec06475be8a79226e52');
const hash = createHash('sha256');
for (const name of ['fixture.mjs', 'worker.mjs', 'grade.mjs']) hash.update(read(name));
assert.ok(plan.source.endsWith(hash.digest('hex')));
assert.deepEqual(plan.tasks, Object.keys(cases));

// Group deterministic runs by module variant. Every assignment uses a fresh Git checkout.
const reports = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, capture(arm)]));
const outcomes = jobs.map(job => ({
  ...job, usd: 0, mark: grade(cases[job.task], reports[job.arm][job.task]) ? 'P' : 'F',
}));
const previews = {};
for (const [arm, samples] of Object.entries(reports)) {
  const bytes = [], changed = [];
  for (const task of plan.tasks) {
    const sample = samples[task], stock = reports.stock[task];
    bytes.push(sample.bytes - stock.bytes);
    if (sample.rest !== stock.rest) changed.push(task);
  }
  previews[arm] = { bytes, changed };
}
// Post hoc telemetry repair. The frozen worker looked for raw Error lines,
// but compactOutput labels each line. Rerun only the stock and expanded
// variants, as every other arm preserved the whole preview outside the note.
function recount(arm) {
  const raw = read('worker.mjs');
  const source = raw.replace('s => /^Error:', String.raw`s => /^\[L\d+\] Error:`);
  assert.notEqual(source, raw);
  const rows = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source, 'recount', arm], {
    cwd: new URL('.', import.meta.url),
  }));
  for (const task of plan.tasks) {
    assert.deepEqual({ ...rows[task], diagnostics: [] }, reports[arm][task]);
  }
  return rows;
}

for (const arm of ['excerpt', 'marker', 'status']) assert.deepEqual(previews[arm].changed, []);
const original = recount('stock'), longer = recount('expanded');
const diagnosticRecount = {};
for (const [task, spec] of Object.entries(cases)) {
  if (!spec.dense) continue;
  const lines = original[task].diagnostics;
  assert.ok(lines.length);
  diagnosticRecount[task] = {
    visible: lines.length,
    displacedByExpanded: lines.filter(line => !longer[task].diagnostics.includes(line)).length,
  };
}
const date = new Date().toISOString().slice(0, 10);
const result = { ...score(plan, { planHash, date, outcomes }), previews, diagnosticRecount };
if (process.argv.includes('--check')) {
  const saved = JSON.parse(read('trials/partial/result.json'));
  for (const key of ['planHash', 'scores', 'previews', 'diagnosticRecount']) assert.deepEqual(saved[key], result[key]);
  console.log('Reproduced', jobs.length, 'deliveries, stored file checks and preview comparisons.');
} else {
  console.log(JSON.stringify(result, null, 2));
}
