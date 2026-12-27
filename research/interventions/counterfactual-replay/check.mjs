import assert from 'node:assert/strict';
import { TASKS, applyPatchMap, gradeTriageWorkspace, computeHeadPassedSet } from '../failing-test-hunk-attribution/tasks.mjs';
import { cases, calibration } from './fixtures.mjs';
import { diagnose, observe } from './replay.mjs';

for (const task of TASKS) {
  const passed = computeHeadPassedSet(task);
  const grade = patch => gradeTriageWorkspace(task, applyPatchMap(task.workingFiles, patch), passed).mark;
  assert.equal(grade(task.referencePatch), 'P', task.id);
  assert.deepEqual(task.mutants.map(m => grade(m.patch)), ['F', 'F', 'F'], task.id);
}

for (const { id, before, current, focus, good, changed } of [...calibration, ...cases]) {
  assert.equal(observe(before, focus).failures.length, 0, id);
  assert.equal(observe(good, focus).failures.length, 0, id);
  const faults = observe(current, focus).failures;
  assert.ok(faults.length > 0, id);
  assert.ok(faults.every(f => f.frames.every(frame => frame.file !== changed)), id);
  assert.deepEqual(Object.keys(current).filter(p => current[p] !== good[p]), [changed]);
  assert.equal(Object.keys(current).filter(p => current[p] !== before[p]).length, 3);
  assert.equal(diagnose(before, current, focus, 'replay').extraRuns, 3, id);
}

for (const arm of ['imports', 'replay']) {
  const hits = calibration.filter(c => diagnose(c.before, c.current, c.focus, arm).file === c.changed);
  assert.equal(hits.length, arm === 'imports' ? 1 : 2);
}

// A test going missing, or a second file whose reversal also turns it green,
// must not be reported as evidence against a single changed file.
const { before, current, focus, good, changed } = calibration[0];
const caller = 'src/domain/air-quote.mjs';
const abstain = (files, run) => assert.equal(diagnose(before, files, focus, 'replay', run).file, null);
abstain(good);
abstain({ ...current, [caller]: before[caller] });
abstain({ ...current, [focus[0]]: '' });
abstain({ ...current, [caller]: 'export invalid' });
abstain(current, (files, tests) => {
  if (files[changed] === before[changed] && files[caller] === current[caller]) {
    return { names: [], failures: [], passed: new Set() };
  }
  return observe(files, tests);
});
abstain(current, (files, tests) => {
  if (files[caller] === before[caller]) return observe(before, tests);
  return observe(files, tests);
});
let visits = 0;
abstain(current, (files, tests) => {
  if (files[caller] === current[caller] && files[changed] === current[changed] && visits++ > 0) {
    return observe(good, tests);
  }
  return observe(files, tests);
});
assert.equal(visits, 2);
console.log('10 reference patches passed, 30 mutants rejected. Calibration 1/2 vs 2/2. Abstention checks passed.');
