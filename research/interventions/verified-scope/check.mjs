import assert from 'node:assert/strict';
import { arms, grade, replay } from './replay.mjs';
const file = 'test/receipt.test.mjs';
const hit = await replay({ id: 'billing', command: 'node --test ' + file, file, broken: false });
const miss = await replay({ id: 'refund', command: 'npm test', script: 'node --test test/status.test.mjs', file, broken: true });
assert(hit.exercised && !hit.failed);
assert(!miss.exercised && miss.failed);
const marks = arms.map((_, i) => grade(hit.decisions[i], file, true) + grade(miss.decisions[i], file, false));
assert.equal(marks[0], 'PF');
assert.equal(marks.at(-1), 'PP');
const reference = miss.decisions[2];
assert.equal(grade(reference, file, false), 'P');
assert.equal(grade(null, file, true), 'P');
for (const [decision, exercised] of [
  [null, false], [reference, true], [reference.replace(file, 'test/status.test.mjs'), false],
  ['Run the relevant tests.', false],
]) assert.equal(grade(decision, file, exercised), 'F');
console.log('Calibration passed.', marks, 'Four rejected mutants.');
