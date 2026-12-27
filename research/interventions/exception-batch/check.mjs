import assert from 'node:assert/strict';
import { fixture, calibration } from './cases.mjs';
import { grade, oracle } from './grade.mjs';
import { replay } from './pi.mjs';

for (const mutant of ['old', 'typo', 'wrong']) {
  assert.deepEqual(await oracle('pilot1', mutant), [['pilot1/0/web.mjs:5']]);
}
for (const id of calibration) {
  const spec = fixture(id);
  const truth = await oracle(id);
  assert.equal(truth[0].length, id === 'pilot1' ? 0 : 2);
  const stock = await replay(spec, 'stock');
  const input = await replay(spec, 'harness');
  assert.ok(input[0].includes(stock[0].notes[0]));
  assert.equal(grade(truth, stock).mark, id === 'pilot1' ? 'F' : 'P');
  assert.equal(grade(truth, await replay(spec, 'defer')).mark, 'P');
  const parallel = await replay(spec, 'stock', false);
  console.log(id, 'stock and harness agree, deferred correct, parallel guarded',
    /Exception-Boundary Drift|Nullable->Throw/.test(parallel[0]));
  if (id === 'pilot2') {
    const text = stock[0].notes[0];
    for (const mutant of [text.replace('web.mjs:3', 'web.mjs:5'),
      text.replace('worker.mjs', 'unrelated.mjs'), text.slice(0, text.lastIndexOf('\n'))]) {
      assert.equal(grade(truth, [{ charged: 1, notes: [mutant] }]).mark, 'F');
    }
  }
}
