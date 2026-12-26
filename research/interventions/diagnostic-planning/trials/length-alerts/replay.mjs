// Exploratory replay. Completion length is observed only at the end of a turn.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { digest } from '../../../../trials/registry.mjs';

const counts = {};
for (const study of ['batch-edits', 'failure-groups', 'build-closure', 'product-catalog', 'unit-normalization']) {
  function load(phase) {
    const file = name => JSON.parse(readFileSync(
      new URL('../../../' + study + '/trials/' + phase + '/' + name + '.json', import.meta.url)));
    const plan = file('plan'), result = file('result'), charges = file('charges');
    assert.equal(charges.planHash, digest(plan));
    assert.equal(result.planHash, digest(plan));
    return charges.rows.map(({ model, arm, outputTokens }) => {
      const { marks } = result.scores.find(s => s.model === model && s.arm === arm);
      assert.equal(outputTokens.length, marks.length);
      assert.ok(outputTokens.every(Number.isFinite));
      return { model, arm, outputTokens, marks };
    });
  }
  const fresh = load('replication');
  for (const { model, arm, outputTokens: pilot } of load('pilot')) {
    const { outputTokens, marks } = fresh.find(r => r.model === model && r.arm === arm);
    const mean = pilot.reduce((a, b) => a + b, 0) / pilot.length;
    const sd = Math.sqrt(pilot.reduce((a, n) => a + (n - mean) ** 2, 0) / (pilot.length - 1));
    for (const [rule, limit] of Object.entries({ maximum: Math.max(...pilot), threeSigma: mean + 3 * sd })) {
      const key = model + '/' + rule;
      const totals = counts[key] ??= { cases: 0, misses: 0, flaggedMisses: 0, flaggedPasses: 0, cappedLimits: 0 };
      if (limit >= 8000) totals.cappedLimits++;
      outputTokens.forEach((n, i) => {
        totals.cases++;
        if (marks[i] !== 'P') totals.misses++;
        if (n > limit) totals[marks[i] === 'P' ? 'flaggedPasses' : 'flaggedMisses']++;
      });
    }
  }
}
console.log(JSON.stringify(counts, null, 2));
