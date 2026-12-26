// Reconcile the paired charges with the registry and the separate efficiency rule.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarize, sumUsd } from '../../trials/registry.mjs';

function report(id) {
  const read = file => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + file + '.json', import.meta.url)));
  const plan = read('plan');
  const result = read('result');
  const evidence = read('efficiency');
  const rows = summarize(plan, result);
  assert.equal(evidence.planHash, result.planHash);
  assert.deepEqual(evidence.models.map(row => row.model), plan.models);
  const pilot = id === 'manifest-copy';
  assert.equal(plan.tasks.length, pilot ? 8 : 12);
  assert.equal(plan.repeats, 1);

  return evidence.models.map(({ model, usdByTask, outputTokens, cheaperJointPasses, costPerPassRatio, meetsEfficiencyRule }) => {
    const [control, test] = plan.primary.map(arm => {
      const row = rows.find(r => r.model === model && r.arm === arm);
      const marks = result.scores.find(r => r.model === model && r.arm === arm).marks;
      const charges = usdByTask[arm];
      assert.equal(charges.length, plan.tasks.length);
      assert(charges.every(n => Number.isFinite(n) && n >= 0));
      assert.equal(sumUsd(charges.map(usd => ({ usd }))), row.usd);
      const tokens = outputTokens[arm];
      assert.equal(tokens.length, plan.tasks.length);
      assert(tokens.every(n => Number.isSafeInteger(n) && n >= 0));
      return { ...row, charges, marks, tokens: tokens.reduce((a, b) => a + b, 0) };
    });

    const cheaper = plan.tasks.filter((_, i) => control.marks[i] === 'P' &&
      test.marks[i] === 'P' && test.charges[i] < control.charges[i]).length;
    const ratio = (test.usd / test.passes) / (control.usd / control.passes);
    const qualifies = test.passes >= (pilot ? 7 : 11) && test.losses === 0 &&
      ratio <= 0.75 && cheaper >= (pilot ? 6 : 10);
    assert.equal(cheaper, cheaperJointPasses);
    assert.equal(Number(ratio.toFixed(6)), costPerPassRatio);
    assert.equal(qualifies, meetsEfficiencyRule);

    // Sensitivity check for the replication, where every patch passed.
    // Drop the same task from both arms and keep the smallest saving.
    const minimum = test.passes === plan.tasks.length && control.passes === test.passes
      ? Math.min(...plan.tasks.map((_, i) => 1 - (test.usd - test.charges[i]) / (control.usd - control.charges[i])))
      : null;
    return { id, model, literal: control.passes, reference: test.passes, cheaper,
      savings: ((1 - ratio) * 100).toFixed(1) + '%', qualifies,
      minSavingWithoutOneTask: minimum === null ? null : (minimum * 100).toFixed(1) + '%',
      literalTokens: control.tokens, referenceTokens: test.tokens };
  });
}

if (import.meta.main) {
  console.table(['manifest-copy', 'project-copy', 'mixed-edits'].flatMap(report));
}
