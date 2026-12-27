import assert from 'node:assert/strict';
import { calibration, expected, workspace } from './fixtures.mjs';
import { execute } from './host.mjs';
import { arms, candidates, observe } from './owners.mjs';
import { grade } from './grade.mjs';
import { tasks } from '../stack-repairs/pnpm.mjs';

const target = ['apps/a/package.json', 'apps/b/package.json'];
assert.equal(grade(target, target.toReversed()).mark, 'P');
for (const mutant of [[], target.slice(1), [target[0], 'package.json'], [...target, 'package.json'],
  [...target, target[1]]]) assert.equal(grade(target, mutant).mark, 'F');

for (const [i, spec] of calibration.entries()) {
  const { observation } = await execute(workspace(spec));
  assert.deepEqual(candidates(observation, 'joined'), expected(spec[4]));
  assert.equal(grade(expected(spec[4]), candidates(observation, 'stock')).mark, i === 0 ? 'F' : 'P');
}
assert.equal((await execute(workspace(calibration[0]), [])).reminder, false);
const failure = { tool: 'bash', command: 'pnpm add pdf-lib@1.17.1', exit_code: 1, output_excerpt: 'ERR_PNPM_ADDING_TO_ROOT' };
for (const invalid of [{ exit_code: 0 }, { tool: 'read' }, { output_excerpt: 'Not found' },
  { command: 'pnpm add pdf-lib@1.17.1 && false' }, { command: 'node example.js' }]) {
  assert.equal(observe({ ...failure, ...invalid }, () => assert.fail('unnecessary inventory')), null);
}

// The historical task inputs contain a scripted failure, not a pnpm run.
for (const task of tasks) {
  const observation = observe(task.failure, () => task.files);
  const labels = task.editable.filter(path => {
    if (!task.reference[path]) return false;
    const before = JSON.parse(task.files[path]), after = JSON.parse(task.reference[path]);
    return ['dependencies','devDependencies'].some(scope => before[scope]?.[task.dep] !== after[scope]?.[task.dep]);
  });
  const marks = arms.map(arm => grade(labels, candidates(observation, arm)).mark);
  console.log(task.id, marks.join(''));
  if (task.id === 'label-preview') {
    assert.deepEqual(candidates(observation, 'joined'), ['packages/labels/package.json']);
    assert.deepEqual(observation.declarations, [{ path: 'packages/forms/package.json', scope: 'devDependencies', version: '1.17.1' }]);
  }
}
