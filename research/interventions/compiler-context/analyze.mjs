import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, project } from './projects.mjs';
import { compilers, predict, versions } from './context.mjs';
import { probe } from './probe.mjs';
import plan from './trials/slots/plan.json' with { type: 'json' };

const read = file => readFileSync(new URL(file, import.meta.url));
const { planHash } = assignments(plan);
assert.equal(planHash, 'd1af17bdda09aec690ce8ada4de10f50358329f2aed2fda954fe7ac7f3cc083f');
assert.deepEqual(plan.tasks, Object.keys(cases));
assert.deepEqual(plan.models, versions.map(v => 'offline/typescript-' + v));
for (const [file, hash] of Object.entries(plan.hashes)) {
  assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
}
const saved = process.argv.includes('--replay') ? null : JSON.parse(read('trials/slots/result.json'));
const toolchains = saved ? null : await compilers();
const byModel = {}, measurements = {}, outcomes = [];
const arms = Object.keys(plan.arms);
for (const [i, model] of plan.models.entries()) {
  const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, falseCredit: 0 }]));
  const runs = measurements[model] = [], ms = [0,0,0];
  let losses = 0;
  for (const [j, task] of plan.tasks.entries()) {
    const row = saved ? saved.measurements[model][j] : probe(toolchains[i], project(cases[task]));
    runs.push(row);
    assert.equal(row.ms.length, ms.length);
    row.ms.forEach((n, k) => { assert(Number.isFinite(n) && n > 0); ms[k] += n; });
    assert.equal(row.rows.length, 2);
    assert.equal(row.oracle.length, 2);
    for (const pair of row.oracle) assert(pair.length === 2 && pair.every(v => typeof v === 'boolean'));
    const expected = row.oracle.flat().every(Boolean);
    const predictions = predict(row.stock, row.rows);
    assert.deepEqual(Object.keys(predictions), arms);
    for (const [arm, guess] of Object.entries(predictions)) {
      assert.equal(typeof guess, 'boolean');
      const ok = guess === expected;
      totals[arm].correct += Number(ok);
      totals[arm].falseCredit += Number(!ok && guess);
      outcomes.push({ model, arm, task, repeat: 1, usd: 0, mark: ok ? 'P' : 'F' });
    }
    losses += Number(row.stock === expected && predictions.stable !== expected);
    if (!saved) console.error(model, task, row.rows[1].target, row.oracle[1], predictions.stable);
  }
  const stable = totals.stable;
  const gain = stable.correct - totals.stock.correct;
  const better = ['syntax','typed','nonTop','number'].every(k => totals[k].correct < stable.correct);
  const advance = gain >= 4 && losses <= 1 && better &&
    stable.falseCredit <= totals.context.falseCredit && ms[1] * 2 < ms[2];
  const decision = gain <= 0 || stable.falseCredit ? 'retire' : advance ? 'advance' : 'hold';
  byModel[model] = { decision, totals };
  console.error(model, decision, totals, ms, { losses });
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
