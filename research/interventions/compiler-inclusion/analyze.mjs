import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { binaries, probe, versions } from './probe.mjs';
import { cases, project } from './projects.mjs';
import plan from './trials/one-pass/plan.json' with { type: 'json' };

const read = file => readFileSync(new URL(file, import.meta.url));
const { planHash } = assignments(plan);
assert.equal(planHash, 'ed86be8398b41f7978cbf877d2492f5431a2b8ff3d50ad6641e33563f711d0a8');
assert.deepEqual(plan.tasks, Object.keys(cases));
assert.deepEqual(plan.models, versions.map(v => 'offline/typescript-' + v));
for (const [file, hash] of Object.entries(plan.hashes)) {
  assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
}
const saved = process.argv.includes('--replay') ? null : JSON.parse(read('trials/one-pass/result.json'));
const bins = saved ? null : binaries();
const outcomes = [], byModel = {}, measurements = {};
const arms = Object.keys(plan.arms);
for (const [i, model] of plan.models.entries()) {
  const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, approvedWrongly: 0 }]));
  const rows = measurements[model] = [];
  const times = [0,0,0,0];
  let losses = 0;
  for (const [index, task] of plan.tasks.entries()) {
    const r = saved ? saved.measurements[model][index] : probe(bins[i], project(cases[task]), index % 2 === 1);
    for (const pair of [r.reference, r.reached]) assert(pair.length === 2 && pair.every(v => typeof v === 'boolean'));
    assert.equal(r.challenge, r.reached.every(Boolean));
    assert.equal(r.ms.length, times.length);
    r.ms.forEach((time, k) => { assert(Number.isFinite(time) && time > 0); times[k] += time; });
    assert(r.bytes > 0);
    rows.push(r);
    const expected = r.reference.every(Boolean);
    if (r.stock === expected && r.lines !== expected) losses++;
    for (const arm of arms) {
      assert.equal(typeof r[arm], 'boolean');
      const correct = r[arm] === expected;
      totals[arm].correct += Number(correct);
      totals[arm].approvedWrongly += Number(!correct && r[arm]);
      outcomes.push({ model, arm, task, repeat: 1, usd: 0, mark: correct ? 'P' : 'F' });
    }
    if (!saved) console.error(task, expected, r.lines);
  }
  const n = totals.lines.correct, gain = n - totals.stock.correct;
  const better = arms.every(arm => ['lines','challenge'].includes(arm) || n > totals[arm].correct);
  const advance = !losses && gain >= 3 && better && n >= totals.challenge.correct &&
    rows.every(r => r.agrees) && times[1] < 0.8 * (times[0] + times[3]);
  const decision = gain <= 0 || totals.lines.approvedWrongly ? 'retire' : advance ? 'advance' : 'hold';
  byModel[model] = { decision, totals };
  console.error(model, decision, totals, times, { losses });
}
const report = score(plan, { outcomes, planHash, date: saved?.date ?? '2026-12-27' });
if (!saved) console.log(JSON.stringify({ ...report, byModel, measurements }));
else {
  assert.deepEqual(report.scores, saved.scores);
  for (const model of plan.models) {
    const { decision, totals } = saved.byModel[model];
    assert.deepEqual({ decision, totals }, byModel[model]);
  }
  summarize(plan, saved);
}
