import assert from 'node:assert/strict';
import { replay } from './replay.mjs';
import { calibration, grade, models } from './scenarios.mjs';

// replay asserts real exit codes, parsed observations and the correct
// suite's outcome before returning any note for grading.
for (const model of models) {
  const run = steps => replay({ steps, model, arm: 'shipped' });
  const clean = ['price', 'label', 'quota'];
  assert.deepEqual(await run(clean), []);
  for (const name of clean) {
    const notes = await run([...clean, '-' + name, name]);
    assert.equal(notes.length, 1);
    assert.ok(grade(notes, [{ at: 4, rows: [[name + '.mjs', name, name]] }]));
  }
  const [direct, interleaved] = calibration;
  const notes = await run(direct.steps);
  assert.ok(grade(notes, direct.expected));
  assert.ok(!grade([], direct.expected));
  assert.ok(!grade(notes.concat(notes), direct.expected));
  for (const at of [1, 3]) assert.ok(!grade([{ ...notes[0], at }], direct.expected));
  assert.ok(!grade([{ ...notes[0], note: notes[0].note.replace('quota.mjs', 'label.mjs') }], direct.expected));
  assert.ok(!grade(await run(interleaved.steps), interleaved.expected));
  console.log(model, 'clean + three mutations checked, shipped calibration 1/2');
}
