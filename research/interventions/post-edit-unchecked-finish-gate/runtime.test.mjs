// Run individual cases with node --test --test-name-pattern='<name>' research/interventions/post-edit-unchecked-finish-gate/runtime.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { runWorkspaceCommand, stepCodegenJsonActions } from '../dolstra-codegen-provenance-guard/runtime.mjs';
import { runVerifyWorkspaceCommand, stepVerifyEditJsonActions } from './runtime.mjs';

for (const [study, step, run] of [
  ['codegen', stepCodegenJsonActions, runWorkspaceCommand],
  ['post-edit', stepVerifyEditJsonActions, runVerifyWorkspaceCommand],
]) {
  test(`${study} rejects writes outside the workspace before staging or running commands`, () => {
    const filesMap = new Map([['check.mjs', '']]);
    const actionCalls = ['../outside.mjs', '/abs.mjs', 'C:\\outside.mjs'].map(path =>
      ({ action: 'write_file', path, content: '' }));
    const { results } = JSON.parse(step({ filesMap, actionCalls }).observationJson);
    assert.deepEqual(results.map(r => r.ok), [false, false, false]);
    assert.deepEqual([...filesMap.keys()], ['check.mjs']);
    filesMap.set('..', '');
    assert.equal(run(filesMap, 'node check.mjs').exitCode, 1);
  });

  test(`${study} restricts Node options in package scripts and runs local suites without subprocess access`, () => {
    const files = new Map([
      ['package.json', JSON.stringify({ scripts: { test: 'node --version' } })],
      ['test/a.test.mjs', `import assert from 'node:assert/strict';
        import { resolve } from 'node:path';
        assert.equal(process.permission.has('child'), false);
        assert.equal(process.permission.has('fs.read', resolve('..')), false);
        assert.equal(process.permission.has('fs.write', resolve('package.json')), false);`],
      ['test/b.test.mjs', 'console.log("second suite ran")'],
    ]);
    assert.equal(run(files, 'npm test').exitCode, 1);
    const result = run(files, 'node --test test/a.test.mjs test/b.test.mjs');
    assert.equal(result.exitCode, 0, result.output);
    assert.match(result.output, /second suite ran/);
  });
}

test('finish only bypasses checks for cosmetic edits, preserving literal spaces and return newlines', () => {
  const path = 'src/core/label.mjs';
  const source = body => `export function label() { ${body} }`;
  const before = source("return 'a b';");
  function finish(content) {
    const filesMap = new Map([[path, before]]);
    return stepVerifyEditJsonActions({
      arm: 'rothermel-scoped-verify-after-edit',
      filesMap,
      state: { uncheckedFiles: new Set(), lastCheckedSnapshot: new Map(filesMap), uncheckedFinishAttempts: 0, refusalsUsed: 0 },
      actionCalls: [{ action: 'write_file', path, content }, { action: 'finish' }],
    });
  }
  assert.equal(finish('/** Label */\n' + before).commentOnlyBypass, true);
  assert.equal(finish(source("return 'a  b';")).finishRefused, true);
  assert.equal(finish(source("return\n'a b';")).finishRefused, true);
});
