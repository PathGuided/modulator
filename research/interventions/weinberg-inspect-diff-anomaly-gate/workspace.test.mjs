// node --test --test-name-pattern="workspace" research/interventions/weinberg-inspect-diff-anomaly-gate/workspace.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFixture, withOracle } from './workspace.mjs';
import { runBr1WorkspaceCommand } from './runtime.mjs';
import { runBr2WorkspaceCommand, stepBuilderRepairJsonActions } from '../weiser-review-unread-seam-tracer/runtime.mjs';

function fixture() {
  return copyFixture(new Map([
    ['package.json', JSON.stringify({ scripts: { test: 'node test/run.mjs' } })],
    ['test/run.mjs', "import '../src/lib.mjs';"],
    ['src/lib.mjs', "console.log('fixture');"],
  ]));
}

test('workspace rejects parent-relative builder writes before storing them', () => {
  const filesMap = fixture();
  const { editCalls } = stepBuilderRepairJsonActions({
    filesMap, actionCalls: [{ action: 'write_file', path: '../outside.mjs', content: '' }],
  });
  assert.equal(editCalls, 0);
  assert.equal(filesMap.has('../outside.mjs'), false);
});

test('workspace rejects unsafe map keys and Node options before launch', () => {
  const files = fixture();
  assert.equal(runBr1WorkspaceCommand(files, 'node --version').exitCode, 1);
  assert.equal(runBr2WorkspaceCommand(files, 'node --version').exitCode, 1);
  files.set('/outside.mjs', '');
  for (const run of [runBr1WorkspaceCommand, runBr2WorkspaceCommand]) {
    assert.match(run(files, 'npm test').output, /workspace paths/);
  }
});

test('workspace requires external isolation for inline probes and edits to imported code', t => {
  const previous = process.env.MODULATOR_STUDY_SANDBOX;
  t.after(() => {
    if (previous === undefined) delete process.env.MODULATOR_STUDY_SANDBOX;
    else process.env.MODULATOR_STUDY_SANDBOX = previous;
  });
  delete process.env.MODULATOR_STUDY_SANDBOX;
  const files = fixture();
  assert.equal(runBr1WorkspaceCommand(files, 'npm test', { captureRawStdout: true }).stdout, 'fixture\n');
  assert.match(runBr2WorkspaceCommand(files, 'node -e "console.log(1)"').output, /sandbox/);
  files.set('src/lib.mjs', "console.log('edited');");
  assert.match(runBr1WorkspaceCommand(files, 'npm test').output, /sandbox/);
  const graded = withOracle(files, 'test/oracle.mjs', "import '../src/lib.mjs';");
  assert.match(runBr2WorkspaceCommand(graded, 'node test/oracle.mjs').output, /sandbox/);
});
