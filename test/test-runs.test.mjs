import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import * as dsh from '../src/adapters/dsh/observations.mjs';
import * as opencode from '../src/adapters/opencode/observations.mjs';
import * as pi from '../src/adapters/pi/observations.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const { analyzeVerificationCommand, extractTestRunObservation } = pi;
const PASSED = '✔ a (1ms)\nℹ pass 1\nℹ fail 0\nℹ cancelled 0';

function repo(t, scripts) {
  const cwd = mkdtempSync(join(tmpdir(), 'test-runs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }));
  execFileSync('git', ['init', '-q'], { cwd });
  return cwd;
}

// node --test --test-name-pattern='common wrappers' test/test-runs.test.mjs
test('every adapter recognizes test commands inside common wrappers', (t) => {
  const cwd = repo(t, { test: 'node --test' });
  for (const [name, adapter] of Object.entries({ pi, dsh, opencode })) {
    for (const command of [
      'npm test', 'npm test 2>&1', 'CI=1 npm test', 'cd src && npm test', 'timeout 120 npm test',
      'time npm test', 'npm test | tail -20', 'npm test 2>/dev/null', 'gtimeout 1.5m npm test',
      'timeout -k 5 120 npm test', 'timeout --signal=KILL 2m npm test', 'time -p npm test',
      'env A=1 npm test', 'npm test 2>&1 | tee out.log | tail -n 20', 'npm test > /dev/null 2>&1',
      'set -o pipefail; npm test | grep ok', 'cd src && npm test |& tail', 'npm test; echo done',
    ]) {
      const run = adapter.extractTestRunObservation({ command, exitCode: 0, outputText: PASSED });
      assert.equal(run?.passed, true, `${name}: ${command}`);
    }
    const [run] = adapter.captureObservationsForEvent({
      cwd, command: 'timeout 60 npm test | tee out.log', tool: 'bash', eventType: 'tool_result', role: 'build',
      // The totals sit beyond the bounded excerpt stored with the event.
      exitCode: 0, outputExcerpt: '✔ a (1ms)', outputText: PASSED,
    }).test_runs;
    assert.equal(run.passed, true, name);
    assert.match(run.revision_sha256, /^sha256:/, name);
    for (const command of [
      'echo "npm test"', 'echo npm test | tail', 'timeout 5 echo npm test', 'npm test || true', 'npm test &',
      'timeout --help 60 tsc', 'timeout --version 60 npm test', 'gtimeout --invalid 60 npm test',
      'git commit -m "npm test"', 'cat <<EOF npm test', 'npm test > out.txt', '(npm test)', 'timeout npm test',
    ]) {
      assert.equal(adapter.extractTestRunObservation({ command, exitCode: 0, outputText: PASSED }), null, `${name}: ${command}`);
    }
  }
});

// node --test --test-name-pattern='masked exit code' test/test-runs.test.mjs
test('a masked exit code needs runner totals at the end of the output', () => {
  const result = (command, outputText, extra) =>
    extractTestRunObservation({ command, outputText, exitCode: 0, ...extra }).passed;
  for (const [command, output, expected] of [
    ['npm test | tail', '', null],
    ['npm test | tail', '✔ a\n✔ b', null],
    ['npm test | tail', 'ℹ pass 1\nℹ fail 1', false],
    ['npm test | tail', '# fail 0\n# cancelled 1', false],
    ['npm test | grep pass', PASSED, null], // may hide failures
    ['npm test | head', PASSED, null],
    ['npm test | grep -i fail', 'not ok 1 - a', false],
    ['node --test >/dev/null; cat old.log', PASSED, null],
    ['cat old.log && node --test | tail', PASSED, null],
    ['node --test | cat 123', PASSED, null],
    ['node --test | tail 123', PASSED, null],
    ['node --test | tail -n 20 123', PASSED, null],
    ['node --test | cat -', PASSED, true],
    ['npm test | tail -5 old.log', PASSED, null],
    ['npm test | tail; npm run check | tail', PASSED, null], // totals of one run only
    ['npx jest | tail', 'Test Suites: 2 passed, 2 total\nTests:       5 passed, 5 total', true],
    ['npx jest | tail', 'Test Suites: 1 failed, 1 passed, 2 total\nTests:       5 passed, 5 total', false],
    ['npx jest | tail -4', 'Tests:       5 passed, 5 total', null], // a suite may have failed to load
    ['npx vitest | tail', '\u001b[2m Test Files \u001b[22m 2 passed (2)\n Tests  5 passed (5)', true],
    ['npx vitest | tail', ' Test Files  2 passed (2)\n      Tests  5 passed (5)\n     Errors  1 error', false],
    ['pytest | tail', '===== 5 passed, 1 skipped in 0.12s =====', true],
    ['pytest | tail', '1 failed, 5 passed in 0.12s', false],
    ['pytest | tail', '5 passed, 1 error in 0.12s', false],
    ['mix test | tail', '1 doctest, 5 tests, 0 failures', true],
    ['mix test | tail', '5 tests, 1 failure', false],
    ['cargo test | tail', 'test result: ok. 5 passed; 0 failed; 0 ignored', true],
    ['cargo test --no-fail-fast | tail', 'test result: ok. 5 passed; 0 failed; 0 ignored', null],
    ['go test ./... | tail', 'ok  \tx/b\t0.184s', true],
    ['go test ./... | tail', 'ok  \tx/b\t0.184s\nFAIL', false],
  ]) assert.equal(result(command, output), expected, `${command}: ${output}`);

  const failed = { isError: true, exitCode: 1 };
  assert.equal(result('npm test | grep -i fail', '', failed), null); // grep found nothing
  assert.equal(result('set -o pipefail; npm test | grep -i fail', '', failed), null);
  assert.equal(result('set -o pipefail; npm test | tail', '', failed), false);
  assert.equal(result('timeout 5 npm test', '', failed), false);
  assert.equal(result('timeout 5 npm test', '', { ...failed, exitCode: 124 }), null); // time limit reached
  assert.equal(result('timeout 5 npm test', '', { ...failed, exitCode: 127 }), null); // `timeout` not installed
  assert.equal(extractTestRunObservation({ command: 'npm test | head', exitCode: 0, outputText: PASSED }).passed_cases, undefined);
});

// ESLint prints the same totals for `--max-warnings`, which fails on warnings.
// node --test --test-name-pattern='lint totals' test/test-runs.test.mjs
test('lint totals fail a run only when they count errors', () => {
  const warnings = '/x/a.js\n  1:7  warning  Unused  no-unused-vars\n\n✖ 1 problem (0 errors, 1 warning)';
  const errors = '✖ 2 problems (1 error, 1 warning)';
  const tooMany = `${warnings}\n\nESLint found too many warnings (maximum: 0).`;
  for (const [command, exitCode, outputText, expected] of [
    ['npm run lint', 0, warnings, true],
    ['npm run lint', 1, tooMany, false],
    ['npm run check', 0, tooMany, false], // a wrapper can hide the lint exit code
    ['npm run check', 0, 'warning\n'.repeat(396) + tooMany, false],
    ['npm run check', 0, 'warning\n'.repeat(410) + errors, false],
    ['npm run lint', 1, errors, false],
    ['npm run lint | tail', 0, warnings, null],
    ['npm run lint | tail', 0, tooMany, false],
    ['npm run lint | tail', 0, errors, false],
    ['npm run check', 0, `${warnings}\n✖ rejects empty slug (1ms)`, false],
    ['npm test', 0, '✖ 1 problem (0 errors, 1 warning) (2ms)', false], // a test with that name
  ]) {
    const run = extractTestRunObservation({ command, exitCode, outputText });
    assert.equal(run.passed, expected, `${command}: ${outputText}`);
    if (command.includes('lint')) assert.equal(run.failed_cases, undefined, 'totals are not a test case');
  }
});

// Lines printed by Node 22 to 26. Node 26 marks the `todo` test with `⚠` but keeps the heading.
// node --test --test-name-pattern='failing todo' test/test-runs.test.mjs
test('a failing todo test does not fail the run', () => {
  const observe = (command, exitCode, outputText) => {
    const { passed, failed_cases } = extractTestRunObservation({ command, exitCode, outputText });
    return { passed, failed: failed_cases };
  };
  const totals = '\nℹ fail 0\n\n✖ failing tests:\n\n';
  for (const line of ['✖ later (0.3ms) # TODO', '✖ later (0.3ms) # needs a (slow) server', '⚠ later (0.3ms) # TODO']) {
    const output = line + totals + line;
    assert.deepEqual(observe('npm test', 0, output), { passed: true, failed: undefined }, line);
    assert.deepEqual(observe('npm test | tail', 0, output), { passed: true, failed: undefined }, line);
    assert.equal(observe('npm test | tail', 0, line).passed, null, line);
  }
  assert.equal(observe('npm test', 0, 'not ok 1 - later # TODO needs a server\n# fail 0').passed, true);

  for (const line of [
    '✖ rejects # TODO marker (0.3ms)', '✖ retries (2ms) # TODO (0.3ms)', '✖ known bug (0.3ms) # EXPECTED FAILURE',
    'not ok 1 - rejects \\# TODO marker', 'not ok 1 - known bug # EXPECTED FAILURE',
  ]) {
    assert.deepEqual(observe('npm test | grep -v ok', 0, `✖ later (0.3ms) # TODO\n${line}`), { passed: false, failed: [line] });
  }
});

// npm 11 prints no error when a script's last command fails and the output is piped.
// node --test --test-name-pattern='last thing' test/test-runs.test.mjs
test('totals from a package script count only when the runner is the last thing it runs', (t) => {
  const cwd = repo(t, {
    test: 'node --test && node check.js', 'test:last': 'node build.js && node --test',
    'test:wrapped': 'c8 node --test', 'test:other': 'node test.js',
    'test:post': 'node --test', 'posttest:post': 'node check.js', 'test:nested': 'npm test', 'test:typed': 'tsc && node --test',
  });
  for (const [script, expected] of [
    ['test', null], ['test:last', true], ['test:wrapped', true], ['test:other', null],
    ['test:post', null], ['test:nested', null], ['test:typed', true],
  ]) {
    const observe = (command) => extractTestRunObservation({ command, cwd, exitCode: 0, outputText: PASSED }).passed;
    assert.equal(observe(`npm run ${script} | tail`), expected, script);
    assert.equal(observe(`npm run ${script}`), true, script);
  }
});

// node --test --test-name-pattern='pipeline inside' test/test-runs.test.mjs
test('a pipeline inside a package script can hide the test exit status', t => {
  const cwd = repo(t, { test: 'node --test | tail -20', 'test:nested': 'npm test', 'test:coverage': 'c8 node --test | tail -20' });
  for (const command of ['timeout 60 npm test', 'npm run test:nested', 'npm run test:coverage']) {
    const observe = outputText => extractTestRunObservation({ command, cwd, exitCode: 0, outputText }).passed;
    assert.equal(observe(PASSED.replace('fail 0', 'fail 1')), false);
    assert.equal(observe('no totals'), null);
    assert.equal(observe(PASSED), true);
  }
});

// node --test --test-name-pattern='umbrella' test/test-runs.test.mjs
test('the last totals of an Elixir umbrella project do not prove a pass', (t) => {
  const cwd = repo(t, {});
  const observe = () => extractTestRunObservation({
    command: 'mix test | tail', cwd, exitCode: 0, outputText: '2 tests, 0 failures',
  }).passed;
  assert.equal(observe(), true);
  mkdirSync(join(cwd, 'apps'));
  assert.equal(observe(), null);
});

// node --test --test-name-pattern='time limit' test/test-runs.test.mjs
test('reports a time limit only when it covers every check in the command', () => {
  for (const [command, expected] of [
    ['npm test', false], ['timeout 60 npm test 2>&1 | tail', true], ['CI=1 timeout 60 npm test', true],
    ['timeout 0 npm test', false], ['timeout 60 npm test && npm run lint', false], ['echo timeout 60 npm test', undefined],
  ]) assert.equal(analyzeVerificationCommand(command)?.timeLimited, expected, command);
});

// node --test --test-name-pattern='inspect-diff' test/test-runs.test.mjs
test('a piped run triggers inspect-diff only when its output shows a pass', async (t) => {
  const cwd = repo(t, { test: 'node --test' });
  writeFileSync(join(cwd, 'a.mjs'), 'export {};\n'.repeat(60));
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
  const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  const controller = createPiHookController({ adapter, engine, role: 'build' });
  const triggers = async (text) => {
    await controller.onToolResult({
      toolName: 'bash', input: { command: 'npm test 2>&1 | tail -20' }, exitCode: 0, content: [{ type: 'text', text }],
    });
    return engine.getRecords().some((record) => record.opportunity.rule_id === 'inspect-diff');
  };
  assert.equal(await triggers(''), false);
  assert.equal(controller.getEmittedEvents().at(-1).observations.test_runs[0].passed, null);
  assert.equal(await triggers(PASSED), true);
});

function controllerFor(cwd) {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
  const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  return { engine, controller: createPiHookController({ adapter, engine, role: 'build' }) };
}

// node --test --test-name-pattern='limits only test commands' test/test-runs.test.mjs
test('limits only test commands that have no time limit', async (t) => {
  const { controller } = controllerFor(repo(t, { test: 'node --test' }));
  for (const [input, timeout] of [
    [{ command: 'npm test' }, 600],
    [{ command: 'npm run build && npm test 2>&1 | tail' }, 600],
    // The runner's own limit applies to each test and does not stop a hanging process.
    [{ command: 'node --test --test-timeout=30000' }, 600],
    [{ command: 'npm test', timeout: 1200 }, 1200],
    // Pi reports an invalid limit to the model; replacing it would hide the mistake.
    [{ command: 'npm test', timeout: 0 }, 0],
    [{ command: 'timeout 1200 npm test && npm run lint' }, undefined],
    [{ command: 'npm run dev' }, undefined],
    [{ command: 'npm test &' }, undefined],
    [{ command: 'npm run db:test-rollback' }, undefined],
  ]) {
    const event = { toolName: 'bash', toolCallId: 'call', input: { ...input } };
    await controller.onToolCall(event);
    assert.deepEqual(event.input, timeout === undefined ? input : { ...input, timeout }, input.command);
  }
});

// node --test --test-name-pattern='stopped at its time limit' test/test-runs.test.mjs
test('a test run stopped at its time limit is neither a pass nor a regression', async (t) => {
  const { engine, controller } = controllerFor(repo(t, { test: 'node --test' }));
  const run = async (isError, text) => {
    await controller.onToolResult({
      toolName: 'bash', input: { command: 'npm test' }, isError, ...(isError ? {} : { exitCode: 0 }), content: [{ type: 'text', text }],
    });
    return controller.getEmittedEvents().findLast((event) => event.type === 'tool_result');
  };
  await run(false, PASSED);
  for (let i = 0; i < 3; i += 1) {
    const event = await run(true, 'partial output\n\nCommand timed out after 600 seconds');
    assert.equal(event.timed_out, true);
    assert.equal(event.observations.test_runs[0].passed, false);
  }
  assert.equal(engine.getRecords().some((record) => record.opportunity.rule_id === 'green-checkpoint'), false);
  // A failing test that only prints the sentence still counts as a failure.
  assert.equal((await run(true, 'Command timed out after 5 seconds\n1 failed\n\nCommand exited with code 1')).timed_out, undefined);
});
