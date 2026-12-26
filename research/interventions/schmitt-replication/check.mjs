import assert from 'node:assert/strict';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { readTrialJson } from './services.mjs';

const original = readTrialJson('original-plan');
const plan = readTrialJson('plan');
const result = readTrialJson('result');
const { date, results, totalUsd } = readTrialJson('observations');
assert.equal(digest(original), plan.originalPlanHash);
for (const key of ['tasks', 'primary', 'arms', 'models', 'criteria']) {
  assert.deepEqual(plan[key], original[key]);
}
assert.deepEqual(plan.temperatures, [0, 0.7]);
assert.equal(plan.repeats, plan.temperatures.length);
assert.equal(date, result.date);
assert.equal(results.length, plan.tasks.length * plan.repeats * plan.primary.length);
const comparisons = summarize(plan, result);
const spent = rows => sumUsd(rows.map(row => ({ usd: row.totalUsd })));
const close = (actual, expected, tolerance = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
close(spent(results), totalUsd);

for (const [index, policy] of plan.primary.entries()) {
  const ordered = [];
  for (const temperature of plan.temperatures) {
    const block = plan.tasks.map(task => {
      const rows = results.filter(r => r.task === task && r.temperature === temperature && r.policy === policy);
      assert.equal(rows.length, 1, `${policy} at ${temperature} on ${task}`);
      const [row] = rows;
      assert.equal(typeof row.passed, 'boolean');
      assert.ok(Number.isInteger(row.attempts) && row.attempts >= 1 && row.attempts <= 3);
      if (!row.passed) assert.equal(row.attempts, 3);
      assert.ok(Number.isFinite(row.totalUsd) && row.totalUsd >= 0);
      return row;
    });
    ordered.push(...block);
    const cell = result.temperatureInteraction[`temp${temperature}`][index === 0 ? 'immediate' : 'hysteresis'];
    const passed = block.filter(r => r.passed).length;
    assert.equal(cell.passed, passed);
    assert.equal(cell.total, block.length);
    close(cell.costPerPass, spent(block) / passed, 5.1e-11);
    console.log(temperature, policy, passed, 'passes,', block.reduce((n, r) => n + r.attempts, 0), 'attempts, USD', spent(block).toFixed(10));
  }
  const score = result.scores.find(row => row.arm === policy);
  assert.equal(score.marks, ordered.map(r => r.passed ? 'P' : 'F').join(''));
  close(score.usd, spent(ordered));
}
const ratio = cell => cell.hysteresis.costPerPass / cell.immediate.costPerPass;
const zero = result.temperatureInteraction.temp0;
const higher = result.temperatureInteraction['temp0.7'];
assert.equal(zero.costMultiplier, Number(ratio(zero).toFixed(2)));
assert.equal(higher.savings, ((1 - ratio(higher)) * 100).toFixed(1) + '%');
const candidate = comparisons.find(row => row.arm === plan.primary[1]);
assert.equal(candidate.gains, 0);
assert.equal(candidate.losses, 1);
