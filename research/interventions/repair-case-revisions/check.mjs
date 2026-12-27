import assert from 'node:assert/strict';
import { calibration as extra } from './mixed.mjs';
import { fixture, replay } from './replay.mjs';
import { calibration, grade, mutants, rows } from './cases.mjs';
import { models } from '../interleaved-checks/scenarios.mjs';

for (const model of models) {
  const shipped = sample => replay({ arm: 'shipped', model }, fixture(sample));
  const [direct, sibling] = calibration;
  for (const [i, sample] of extra.entries()) assert.equal(grade(await shipped(sample), sample.expected), i === 0);
  const good = await shipped(direct);
  assert.ok(grade(good, direct.expected), JSON.stringify(rows(good)));
  assert.ok(!grade(await shipped(sibling), sibling.expected));
  for (const steps of mutants) {
    // The fixture asserts success on the reference, then a real assertion failure.
    assert.ok(grade(await shipped({ steps }), direct.expected));
  }
  for (const wrong of [[], good.concat(good), [{ ...good[0], turn: 2 }],
    [{ ...good[0], note: good[0].note.replace('rail/take.mjs', 'sea/take.mjs') }],
    [{ ...good[0], note: good[0].note.replace('REGRESSED', 'REPEATED') }]]) {
    assert.ok(!grade(wrong, direct.expected));
  }
  console.log(model, 'both calibrations 1/2, reference and three mutants checked, five bad deliveries rejected');
}
