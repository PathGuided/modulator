import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { classify } from './grade.mjs';
import { probe } from './probe.mjs';
import plan from './trials/copy/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'c43db74d569ded815de9d35c06e5c618513aa09f0869a2ff1c6aacd98aa68fa5');
const read = name => readFileSync(new URL(name, import.meta.url));
for (const [file, hash] of Object.entries(plan.sha256)) {
  assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
}
assert.deepEqual(Object.keys(cases), plan.tasks);
const saved = process.argv.includes('--run') ? null : JSON.parse(read('trials/copy/result.json'));
const [model] = plan.models;
const traces = {};
const outcomes = [];
const totals = Object.fromEntries(Object.keys(plan.arms).map(name => [name, { misses: 0, alarms: 0 }]));
for (const [task, spec] of Object.entries(cases)) {
  const row = traces[task] = saved ? saved.traces[task] : await probe(spec);
  for (const { arm, mark, miss, alarm } of classify(spec, row)) {
    totals[arm].misses += Number(miss);
    totals[arm].alarms += Number(alarm);
    outcomes.push({ task, model, arm, mark, repeat: 1, usd: 0 });
  }
  console.error(task, row.verdict, row.checks, row.changedAtRead ? 'read changed source' : 'read original');
}
assert.equal(outcomes.length, jobs.length);
const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
const { stock, during, final } = totals;
const advance = stock.misses - during.misses >= 4 && !during.misses && !during.alarms &&
  Object.values(totals).every(row => row === during || row.alarms + row.misses > 0);
const extra = final.misses - during.misses;
const decision = advance ? 'advance' : extra <= 0 || during.alarms - final.alarms > extra ? 'retire' : 'hold';
console.error(totals, decision);
if (saved) {
  assert.deepEqual(saved.scores, report.scores);
  assert.deepEqual(saved.totals, totals);
  assert.equal(saved.decision, decision);
  summarize(plan, saved);
} else console.log(JSON.stringify({ ...report, decision, totals, traces }, null, 2));
