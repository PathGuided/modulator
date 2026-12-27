import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { job, cases } from './jobs.mjs';
import { binaries, probe, versions } from './probe.mjs';
import plan from './trials/reach/plan.json' with { type: 'json' };

const { planHash } = assignments(plan);
assert.equal(planHash, 'e81a6dcea812688784697ee8f9793af72d7e956a49dd5c0105deb05d04711563');
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.deepEqual(versions.map(v => 'offline/typescript-' + v), plan.models);
assert.equal(createHash('sha256').update(readFileSync(new URL('./jobs.mjs', import.meta.url))).digest('hex'), plan.casesSha256);
const replay = process.argv.includes('--replay');
const saved = replay ? null : JSON.parse(readFileSync(new URL('./trials/reach/result.json', import.meta.url)));
const bins = replay ? binaries() : [];
const outcomes = [], byModel = {}, measurements = {};
for (const [index, model] of plan.models.entries()) {
  const rows = measurements[model] = [];
  const totals = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, { passed: 0, refused: 0, incorrect: 0 }]));
  let lost = 0, extra = 0, original = 0;
  for (const [i, task] of plan.tasks.entries()) {
    const r = replay ? probe(bins[index], job(task)) : saved.measurements[model][i];
    assert.equal(r.challenge, r.reached.every(Boolean));
    for (const pair of [r.reached, r.reference]) assert(pair.length === 2 && pair.every(b => typeof b === 'boolean'));
    assert(r.extraMs >= 0 && r.originalMs > 0);
    extra += r.extraMs;
    original += r.originalMs;
    rows.push(r);
    const expected = r.reference.every(Boolean);
    const arms = { stock: r.stock, stripped: r.stripped, rescue: r.stock || r.challenge, challenge: r.challenge };
    if (r.stock === expected && r.challenge !== expected) lost++;
    for (const [arm, prediction] of Object.entries(arms)) {
      const pass = prediction === expected;
      totals[arm][pass ? 'passed' : prediction ? 'incorrect' : 'refused']++;
      outcomes.push({ model, arm, task, repeat: 1, usd: 0, mark: pass ? 'P' : 'F' });
    }
    if (replay) console.error(model, task, r.reference, r.stock, r.challenge);
  }
  const c = totals.challenge;
  const gain = c.passed - totals.stock.passed;
  const better = c.passed > totals.stripped.passed && c.passed > totals.rescue.passed;
  const decision = c.incorrect || gain <= 0 ? 'retire' :
    !lost && gain >= 3 && better && extra <= 2 * original ? 'advance' : 'hold';
  console.error(model, decision, totals, { extra, original, lost });
  byModel[model] = { totals, decision };
}
const result = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
if (replay) console.log(JSON.stringify({ ...result, measurements, byModel }, null, 2));
else {
  assert.deepEqual(result.scores, saved.scores);
  for (const model of plan.models) {
    const { decision, totals } = saved.byModel[model];
    assert.deepEqual(byModel[model], { decision, totals });
  }
  summarize(plan, saved);
}
