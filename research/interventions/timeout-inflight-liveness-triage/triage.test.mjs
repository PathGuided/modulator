import assert from 'node:assert/strict';
import test from 'node:test';
import { TASKS } from './tasks.mjs';
import { computeTransitiveImportCone, formatTestOutputForArm } from './triage.mjs';

// Run one case with node --test --test-name-pattern='barrel' research/interventions/timeout-inflight-liveness-triage/triage.test.mjs
test('a built-in import before a named barrel import does not pull in unrelated exports', () => {
  const cron = TASKS.find(task => task.id.startsWith('bi2-01-'));
  const cone = computeTransitiveImportCone(cron.initialFiles, [cron.expectedHungTestFile]);
  assert.ok(cone.has('src/schedule/expand-range.mjs'));
  assert.ok(!cone.has('src/planner/next-tick.mjs'));
});

// Use --test-name-pattern='buffered' or 'unrecognized' with the command above.
for (const [name, testBody] of [
  ['buffered output', "log('ok 1 - first')"],
  ['an unrecognized test declaration', 'runTest()'],
]) {
  test(`${name} leaves the span unknown and searches both test files`, () => {
    const currentFiles = {
      'test/run-all.mjs': "import './a.test.mjs'; import './b.test.mjs';",
      'test/a.test.mjs': testBody,
      'test/b.test.mjs': "import { scan } from '../src/scan.mjs';",
      'src/scan.mjs': 'export function scan() { while (true) {} }',
    };
    const { attributedSpan, suspectHunks } = formatTestOutputForArm({
      arm: 'inflight-span-liveness-hunk-triage',
      runResult: { timedOut: true, output: 'Command timed out after 1.5 seconds' },
      headFiles: { 'src/scan.mjs': 'export function scan() {}' },
      currentFiles,
    });
    assert.equal(attributedSpan.kind, 'unknown-span');
    assert.equal(attributedSpan.hungTestFile, null);
    assert.deepEqual(attributedSpan.seedTestFiles, ['test/a.test.mjs', 'test/b.test.mjs']);
    assert.deepEqual(suspectHunks.map(h => h.path), ['src/scan.mjs']);
  });
}
