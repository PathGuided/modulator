// node --test --test-name-pattern='Codd|Hoare' research/interventions/hoare-shared-mutable-export-guard/workspace.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFixture } from '../weinberg-inspect-diff-anomaly-gate/workspace.mjs';
import { runBw1WorkspaceCommand, stepBw1JsonActions } from '../codd-schema-query-coupling-guard/runtime.mjs';
import { runBw2WorkspaceCommand, stepBw2JsonActions } from './runtime.mjs';

for (const [name, step, run] of [
  ['Codd', stepBw1JsonActions, runBw1WorkspaceCommand],
  ['Hoare', stepBw2JsonActions, runBw2WorkspaceCommand],
]) {
  test(`${name} rejects writes outside the workspace and unsafe command inputs`, () => {
    const filesMap = copyFixture(new Map([['test.mjs', '']]));
    const { editCalls } = step({
      arm: 'stock-edit-hook',
      filesMap,
      actionCalls: [{ action: 'write_file', path: '../outside.mjs', content: '' }],
    });
    assert.equal(editCalls, 0);
    assert.deepEqual([...filesMap.keys()], ['test.mjs']);
    assert.equal(run(filesMap, 'node --version').exitCode, 1);
    filesMap.set('/outside.mjs', '');
    assert.match(run(filesMap, 'node test.mjs').output, /workspace paths/);
  });

  test(`${name} requires isolation for probes and changes to a trusted fixture`, t => {
    const previous = process.env.MODULATOR_STUDY_SANDBOX;
    t.after(() => {
      if (previous === undefined) delete process.env.MODULATOR_STUDY_SANDBOX;
      else process.env.MODULATOR_STUDY_SANDBOX = previous;
    });
    delete process.env.MODULATOR_STUDY_SANDBOX;
    const filesMap = copyFixture(new Map([
      ['test.mjs', "import './module.mjs';"],
      ['module.mjs', 'export const value = 1;'],
    ]));
    assert.match(run(filesMap, 'node -e "console.log(1)"').output, /sandbox/);
    filesMap.set('module.mjs', 'export const value = 2;');
    assert.match(run(filesMap, 'node test.mjs').output, /sandbox/);
  });
}
