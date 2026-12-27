import assert from 'node:assert/strict';
import { mutants, replay } from './fixture.mjs';
import { decide } from './policies.mjs';

await mutants();
const calibration = [
  { steps: ['primary', 'worker', 'sibling'], symbol: 'charge', missed: ['cli'] },
  { steps: ['primary', 'cli', 'worker', 'sibling'], symbol: 'fee', missed: [] },
];
for (const model of ['deepseek/deepseek-v4.1-flash-1214', 'mistralai/mistral-5-nano']) {
  let passes = 0;
  for (const task of calibration) {
    const { inputs, missed } = await replay({ ...task, model });
    assert.deepEqual(missed, task.missed);
    assert.equal(decide(inputs, 'earlyHeader').turn, 1);
    if (!missed.length) passes++;
    console.log(model, task.symbol, 'edit snapshot', Boolean(inputs.trace[0].event.observations.git),
      'check snapshot', Boolean(inputs.trace.at(-1).event.observations.git));
  }
  assert.equal(passes, 1);
}
console.log('Reference passed. Rejected 3/3 mutants. Immediate declaration trigger matched 1/2 per policy.');
