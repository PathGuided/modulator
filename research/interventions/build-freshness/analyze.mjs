import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { trial, calibration } from './build.mjs';
import { arms } from './probe.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/objects/'+file+'.json',import.meta.url)));
const plan = read('plan');
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'cd546d0294bd2494815ffe01d13e97b305465dbd240950fb986a304c98f5d6d2');
assert.deepEqual(arms,Object.keys(plan.arms));
const all = [...calibration,...plan.cases,...plan.sentinels];
assert.equal(new Set(all.map(c => JSON.stringify(c))).size,all.length);
const rows = plan.cases.map(trial);
assert.ok(rows.every(r => r.bad.length));
const outcomes = jobs.map(job => {
  const r = rows[plan.tasks.indexOf(job.task)];
  const mark = r.signals[job.arm] === (r.after.length === 0) ? 'P' : 'F';
  return { ...job,mark,usd:0 };
});
const report = score(plan,{ planHash,date:'2026-12-27',outcomes });
for (const key of ['actual','verified','bad','after','pairs']) report[key] = rows.map(row => row[key]);
report.incremental = rows.map(r => r.incremental.compiled);
report.fresh = rows.map(r => r.rebuild.compiled);
report.timings = { incrementalMs: rows.map(r => r.incremental.ms), freshMs: rows.map(r => r.rebuild.ms) };
report.sentinels = plan.sentinels.map(spec => {
  const { bad,after,signals } = trial(spec);
  assert.deepEqual(bad,[]);
  assert.ok(!Object.values(signals).some(Boolean));
  return { bad,after };
});
const passes = r => [...r.marks].filter(m => m === 'P').length;
const sum = values => values.reduce((a,b) => a+b,0);
for (const score of report.scores) {
  const selected = rows.filter(r => r.signals[score.arm]);
  score.alerts = rows.map(r => Number(r.signals[score.arm])).join('');
  score.rescued = selected.filter(r => !r.after.length).length;
  score.missed = rows.filter(r => !r.after.length && !r.signals[score.arm]).length;
  score.falseRecommendations = selected.length - score.rescued;
  score.unhelpful = selected.filter(r => r.after.length >= r.bad.length).length;
  score.rebuilds = selected.length;
  score.extraCompiles = sum(selected.map(r => r.rebuild.compiled));
  console.error(score.arm,score.marks,passes(score),score.rescued,score.missed,
    score.falseRecommendations,score.unhelpful,score.extraCompiles);
}
const get = arm => report.scores.find(s => s.arm === arm);
const candidate = get('observed');
const best = report.scores.every(row => row === candidate || passes(row) < passes(candidate));
const verdict = passes(candidate) <= passes(get('stock')) || candidate.unhelpful > 2 ? 'retire' :
  best && candidate.rescued >= 4 && candidate.unhelpful <= 1 && candidate.falseRecommendations <= 2 &&
  candidate.rebuilds <= get('spread').rebuilds - 2 ? 'advance' : 'hold';
console.error(verdict,'incremental',sum(report.timings.incrementalMs),'fresh',sum(report.timings.freshMs));
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan,stored);
  const { decision,finding,next,timings,...evidence } = stored;
  assert.equal(decision,verdict);
  for (const data of [timings.incrementalMs,timings.freshMs]) {
    assert.ok(data.length === rows.length && data.every(n => Number.isSafeInteger(n) && n >= 0));
  }
  delete report.timings;
  assert.deepEqual(evidence,report);
}
