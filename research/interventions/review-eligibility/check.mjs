import assert from 'node:assert/strict';
import { calibration, grade } from './cases.mjs';
import { run } from './replay.mjs';

const clean = {
  stops: [['scope', null], ['repair', 'needs-fix']], launches: [[2, 'needs-fix']],
  ends: ['attempt', 'attempt', 'needs-fix'], boundary: false,
};
assert.ok(grade(calibration[0], clean));
for (const mutant of [
  { ends: ['attempt', 'needs-fix'] },
  { launches: [[1, 'needs-fix'], [2, 'needs-fix']] },
  { stops: [['scope', null], ['accept', null]], ends: ['attempt', 'attempt', 'accepted'] },
  { stops: [['scope', null], ['accept', 'pass']], launches: [[2, 'pass']], ends: ['attempt', 'attempt', 'pass', 'accepted'] },
  { boundary: true },
]) assert.ok(!grade(calibration[0], { ...clean, ...mutant }));
for (const arm of ['stock', 'early', 'late', 'reserve']) {
  let marks = '';
  for (const task of calibration) marks += grade(task, await run(arm, task)) ? 'P' : 'F';
  console.log(arm, marks);
  assert.equal(marks, arm === 'reserve' ? 'PP' : 'FP');
}
