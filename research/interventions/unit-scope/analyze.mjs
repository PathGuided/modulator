import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './fixtures.mjs';
import { arms } from './policy.mjs';
import { replay, violations } from './replay.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const plan = JSON.parse(read('trials/partitions/plan.json'));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '75f08233e9b45f460b4f8146fd0c7e5c98569f1babf573692577f3b5f37b67a6');
const digest = createHash('sha256');
for (const file of ['fixtures', 'policy', 'replay']) digest.update(read(file + '.mjs'));
assert(plan.source.endsWith(digest.digest('hex')));
assert.deepEqual(plan.tasks, Object.keys(cases));
assert.deepEqual(arms, Object.keys(plan.arms));
assert.equal(new Set(Object.values(cases).map(([op]) => op)).size, 8);

function additionalMismatches([operation, , , , scope], { excess, mismatches }) {
  // In the registered oracle, input 1 split into two parts is the scored
  // probe. Inputs 2 and 3 contain nonmatches, and cap 0 means unlimited.
  const other = violations(operation, scope === 'page').filter(([input, parts, cap]) =>
    !(input === 1 && parts === 2 && excess.includes(cap)));
  assert.equal(other.length + excess.length, mismatches);
  return {
    split: other.filter(([, parts]) => parts > 1).length,
    unsplit: other.filter(([, parts]) => parts === 1).length,
    unlimited: other.filter(([, , cap]) => cap === 0).length,
    sparse: other.filter(([input]) => input === 2 || input === 3).length,
  };
}

function collect() {
  const rows = {};
  for (const task of new Set(jobs.map(job => job.task))) rows[task] = replay(cases[task]);
  const outcomes = jobs.map(job => {
    const { bytes, excess } = rows[job.task];
    const correct = (bytes[job.arm] > 0) === (excess.length > 0);
    return { ...job, mark: correct ? 'P' : 'F', usd: 0 };
  });
  const report = score(plan, { planHash, outcomes, date: '2026-12-27' });
  report.excess = plan.tasks.map(task => rows[task].excess);
  report.mismatches = plan.tasks.map(task => rows[task].mismatches);
  report.additionalMismatches = Object.fromEntries(plan.tasks.map(task =>
    [task, additionalMismatches(cases[task], rows[task])]));
  for (const row of report.scores) row.bytes = plan.tasks.map(task => rows[task].bytes[row.arm]);
  return report;
}

const fresh = process.argv.includes('--collect');
const result = fresh ? collect() : JSON.parse(read('trials/partitions/result.json'));
if (!fresh) {
  summarize(plan, result);
  if (process.argv.includes('--replay')) {
    const observed = collect();
    for (const field of Object.keys(observed)) assert.deepEqual(result[field], observed[field]);
  }
}
assert.equal(result.excess.length, plan.tasks.length);
assert.equal(result.mismatches.length, plan.tasks.length);
const good = {};
const extras = {};
for (const { arm, marks, bytes } of result.scores) {
  const extra = [];
  const missed = [];
  assert.equal(bytes.length, plan.tasks.length);
  for (const [i, task] of plan.tasks.entries()) {
    assert(Number.isSafeInteger(bytes[i]) && bytes[i] >= 0 && bytes[i] <= 180);
    assert([0, 1, 2, 12].includes(Number(result.excess[i].join(''))));
    assert(result.mismatches[i] >= result.excess[i].length && result.mismatches[i] <= 24);
    const required = result.excess[i].length > 0;
    const offered = bytes[i] > 0;
    if (offered && !required) extra.push(task);
    if (!offered && required) missed.push(task);
    assert.equal(marks[i], required === offered ? 'P' : 'F');
  }
  good[arm] = marks.split('P').length - 1;
  extras[arm] = extra.length;
  console.error(arm, good[arm], 'correct, extra', extra, 'missed', missed,
    'added bytes', bytes.reduce((a, b) => a + b));
}
const decision = good.joint <= good.stock ? 'retire' :
  good.joint >= good.stock + 3 && good.joint > Math.max(good.examples, good.loop) &&
  extras.joint <= 1 ? 'advance' : 'hold';
if (fresh) console.log(JSON.stringify({ ...result, decision }, null, 2));
else assert.equal(decision, result.decision);
console.error('Decision', decision);
