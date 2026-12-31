import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { isolateGitEnv } from '../src/adapters/env.mjs';
import * as dsh from '../src/adapters/dsh/observations.mjs';
import * as opencode from '../src/adapters/opencode/observations.mjs';
import * as pi from '../src/adapters/pi/observations.mjs';
import { computePackDigest, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { recordTestRun } from '../src/detectors/helpers.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import { buildNonVacuousTestNote } from '../src/adapters/pi/nonvacuous-test-guard.mjs';
import { classifyVerifiedTestsFromCommand } from '../src/adapters/pi/rothermel-verify.mjs';
import { exitCodeProves, extractTestFileTargets, powerShellToPosix, readPowerShellResult, testCheckKey } from '../src/shell-command.mjs';

const { analyzeVerificationCommand, extractTestRunObservation, findRetiredScratchTestChecks } = pi;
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
    ['go test ./... | tail', 'FAIL\tx/a\t0.002s\nok  \tx/b\t0.184s', false],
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

// node --test --test-name-pattern='launchers of pytest' test/test-runs.test.mjs
test('launchers of pytest count as test runs, with and without a pipe', () => {
  const read = (command, outputText, exitCode = 0) => extractTestRunObservation({ command, outputText, exitCode, isError: exitCode > 0 })?.passed;
  for (const command of [
    'python -m pytest', 'python3.12 -m pytest -q', '.venv/bin/python -m pytest tests', 'python -X dev -W error -m pytest', 'python -Bum pytest',
    'uv run pytest', 'uv run --frozen pytest', 'uv run --with x pytest', 'uv --quiet run --python 3.12 -- pytest', 'uv run -m pytest',
    'uv run --extra=dev python -m pytest', 'poetry run pytest', 'poetry -C api run pytest', 'pdm run -p api pytest', 'pipenv run python -m pytest',
    'cd api && PYTHONPATH=. timeout 60 uv run pytest',
  ]) {
    assert.equal(read(command, ''), true, command);
    assert.equal(read(command, '', 1), false, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, '===== 5 passed in 0.12s ====='), true, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, '1 failed, 5 passed in 0.12s'), false, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, ''), null, command);
  }
  for (const command of [
    'uv pip install pytest', 'python -m pip install pytest', 'uv add --dev pytest', 'uv run --with pytest python app.py', 'uv run ruff check pytest',
    'python pytest', 'python -c pytest', 'python app.py -m pytest', 'python -V -m pytest', 'uv run --help pytest', 'poetry add pytest', 'uv run',
  ]) assert.equal(read(command, '5 passed in 0.12s'), undefined, command);
});

// node --test --test-name-pattern='launchers of python -m unittest' test/test-runs.test.mjs
test('launchers of python -m unittest count as test runs, with and without a pipe', () => {
  const read = (command, outputText, exitCode = 0) => extractTestRunObservation({ command, outputText, exitCode, isError: exitCode > 0 })?.passed;
  for (const command of [
    'python -m unittest', 'python3 -m unittest discover -s tests', '.venv/bin/python -m unittest tests/test_a.py',
    'uv run python -m unittest discover -s tests', 'uv run -m unittest', 'poetry run python -m unittest',
    'pdm run python3 -m unittest', 'pipenv run python -m unittest -v',
  ]) {
    assert.equal(read(command, ''), true, command);
    assert.equal(read(command, '', 1), false, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, 'Ran 5 tests in 0.002s\n\nOK'), true, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, 'Ran 5 tests in 0.002s\n\nOK (skipped=1)'), true, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, 'Ran 0 tests in 0.000s\n\nOK'), null, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, 'Ran 5 tests in 0.002s\n\nFAILED (failures=1)'), false, command);
    assert.equal(read(`${command} 2>&1 | tail -5`, ''), null, command);
  }
  for (const command of [
    'unittest', 'python unittest', 'python -c unittest', 'echo python3 -m unittest',
    'uv run unittest', 'poetry run unittest', 'python -m unittest --help', 'python -m unittest discover -h',
    'pipenv run python -m unittest -h', 'uv run -m unittest discover --help', 'python -m unittest -vh',
  ]) assert.equal(read(command, 'Ran 5 tests in 0.002s\n\nOK'), undefined, command);
});

test('rothermel-verify and nonvacuous-test-guard recognize python -m unittest runs and vacuous 0-test outputs', () => {
  assert.deepEqual(classifyVerifiedTestsFromCommand('python3 -m unittest'), {
    isTestRun: true,
    isFullSuite: true,
    fullSuites: ['unittest'],
    testPaths: [],
  });
  assert.deepEqual(classifyVerifiedTestsFromCommand('uv run python -m unittest tests/test_alpha.py'), {
    isTestRun: true,
    isFullSuite: false,
    testPaths: ['tests/test_alpha.py'],
  });
  assert.deepEqual(classifyVerifiedTestsFromCommand('python -m unittest test_alpha.py'), {
    isTestRun: true, isFullSuite: false, testPaths: ['test_alpha.py'],
  });
  for (const selector of ['tests.test_alpha', 'discover -s tests', 'discover --pattern=test_alpha.py', '-kalpha']) {
    assert.equal(classifyVerifiedTestsFromCommand('python -m unittest ' + selector).isFullSuite, false, selector);
  }
  assert.equal(classifyVerifiedTestsFromCommand('python -m unittest discover -v').isFullSuite, true);
  assert.equal(classifyVerifiedTestsFromCommand('python -m unittest --help').isTestRun, false);
  assert.equal(classifyVerifiedTestsFromCommand('uv run unittest').isTestRun, false);

  const vacuous = buildNonVacuousTestNote('python3 -m unittest', 'Ran 0 tests in 0.000s\n\nOK');
  assert.match(vacuous?.text ?? '', /0 tests executed/i);
  assert.equal(buildNonVacuousTestNote('python3 -m unittest', 'Ran 4 tests in 0.003s\n\nOK'), null);
});

// node --test --test-name-pattern='empty unittest' test/test-runs.test.mjs
test('an empty unittest run cannot clear an affected downstream test', async t => {
  const cwd = repo(t);
  writeFileSync(join(cwd, 'app.mjs'), 'export const value = 2;\n');
  writeFileSync(join(cwd, 'app.test.mjs'), "import { value } from './app.mjs';\n");
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, registry, allowReviewCalls: false });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities() });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
  await controller.onSessionStart({ model: 'deepseek/deepseek-v4.1-flash' }, { cwd });
  await controller.onToolResult({ toolName: 'edit', input: { path: 'app.mjs' }, isError: false, content: [] });
  await controller.onToolResult({
    toolName: 'bash', input: { command: 'python -m unittest' }, isError: false,
    exitCode: 0, content: [{ type: 'text', text: 'Ran 0 tests in 0.000s\n\nOK' }],
  });
  const result = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(result.refused, true);
  assert.match(result.reason, /app\.test\.mjs/);
});

// node --test --test-name-pattern='Node suite' test/test-runs.test.mjs
test('a full Node suite leaves affected Python tests pending until pytest runs', async t => {
  const cwd = repo(t);
  writeFileSync(join(cwd, 'parser.py'), 'value = 2\n');
  writeFileSync(join(cwd, 'test_parser.py'), 'from parser import value\ndef test_value(): assert value == 2\n');
  execFileSync('git', ['add', 'parser.py', 'test_parser.py'], { cwd });
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, registry, allowReviewCalls: false });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities() });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
  const finishAfter = async command => {
    await controller.onSessionStart({ model: 'deepseek/deepseek-v4.1-flash' }, { cwd });
    await controller.onToolResult({ toolName: 'edit', input: { path: 'parser.py' }, isError: false, content: [] });
    await controller.onToolResult({
      toolName: 'bash', input: { command }, isError: false, exitCode: 0,
      content: [{ type: 'text', text: PASSED + (command.includes('pytest') ? '\n1 passed in 0.01s' : '') }],
    });
    return controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  };
  const pending = await finishAfter('node --test');
  assert.equal(pending.refused, true);
  assert.match(pending.reason, /test_parser\.py/);
  assert.equal((await finishAfter('node --test && pytest')).accepted, true);
  assert.equal((await finishAfter('node --test && pytest test_parser.py')).accepted, true);
});

// node --test --test-name-pattern='pytest project aliases' test/test-runs.test.mjs
test('pytest project aliases share history without combining different projects', () => {
  for (const [short, long, other] of [
    ['poetry -C api run pytest', 'poetry --directory api run pytest', 'poetry --directory web run pytest'],
    ['poetry -P api run pytest', 'poetry --project=api run pytest', 'poetry --project=web run pytest'],
    ['pdm run -p api pytest', 'pdm run --project api pytest', 'pdm run --project web pytest'],
  ]) {
    assert.equal(testCheckKey(short), testCheckKey(long), short);
    assert.notEqual(testCheckKey(short), testCheckKey(other), short);
  }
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
    'test:projects': 'tsc -p a && tsc -p b && node --test',
  });
  for (const [script, expected] of [
    ['test', null], ['test:last', true], ['test:wrapped', true], ['test:other', null],
    ['test:post', null], ['test:nested', null], ['test:typed', true], ['test:projects', true],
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
  const [{ pack: { digest, ...pack } }] = loadBundledPacks({ registry }).packs;
  // The rule is off by default.
  const packs = [{ ...pack, rules: pack.rules.map((rule) => rule.id === 'inspect-diff' ? { ...rule, enabled: true } : rule) }];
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

const regressionDetector = createDefaultRegistry().getDetector('tests_regressed_twice');

// Each run is [output, command]. Runs whose output includes a failure exit with 1.
function regressed(...runs) {
  const history = runs.map(([outputText, command = 'npm test'], seq) => {
    const exitCode = /^\s*(?:\x1b\[\d+m)*(?:✖|✕|×|not ok|FAIL)/m.test(outputText) ? 1 : 0;
    return {
      type: 'tool_result', tool: 'bash', seq,
      observations: { test_runs: [extractTestRunObservation({ command, outputText, exitCode, isError: exitCode > 0 })] },
    };
  });
  const result = regressionDetector.run(history.at(-1), { history });
  return result.facts?.regressed ?? result.matched;
}

// node --test --test-name-pattern='same test' test/test-runs.test.mjs
test('recognizes the same test in every run and separates it from a new failing test', () => {
  for (const [runner, passed, broken, added, name = 'login'] of [
    [
      'node:test',
      '▶ auth\n  ✔ login (1.1ms)\n✔ auth (2ms)',
      '▶ auth\n  ✖ login (1.3ms)\n✖ auth (2.5ms)\n\n✖ failing tests:\n\n✖ login (1.3ms)',
      '▶ auth\n  ✖ logout (1ms)\n  ✔ login (1ms)\n✖ auth (3ms)\n\n✖ failing tests:\n\n✖ logout (1ms)',
    ],
    [
      'TAP', // numbers move when a test is added
      '# Subtest: auth\n    ok 1 - login\n    1..1\nok 1 - auth',
      '# Subtest: auth\n    ok 1 - logout\n    not ok 2 - login\n    1..2\nnot ok 1 - auth',
      '# Subtest: auth\n    not ok 1 - logout\n    ok 2 - login\n    1..2\nnot ok 1 - auth',
    ],
    [
      'skip and todo', // `ok` there does not mean that the test passed
      'ok 1 - login\nok 2 - logout # SKIP\nok 3 - signup # TODO',
      'not ok 1 - login\nok 2 - logout # SKIP',
      'ok 1 - login\nnot ok 2 - logout\nnot ok 3 - signup # TODO',
    ],
    [
      'Jest',
      'PASS src/a.test.js\n  ✓ login (2 ms)',
      'FAIL src/a.test.js (5.2 s)\n  ✕ login (1 s)',
      'FAIL src/a.test.js\n  ✓ login\n  ✕ logout (1 ms)',
    ],
    ['Jest files', 'PASS src/a.test.js', 'FAIL src/a.test.js', 'FAIL src/a.test.js', false], // could be a new test
    ['unnamed TAP', 'ok 1 -\nok 2 -', 'ok 1 -\nnot ok 2 -', 'ok 1 -\nok 2 -\nnot ok 3 -', false],
    [
      'Vitest',
      ' \x1b[32m✓\x1b[39m a.test.js\x1b[2m > \x1b[22mlogin\x1b[32m 5\x1b[2mms\x1b[22m\x1b[39m',
      ' \x1b[31m×\x1b[39m a.test.js\x1b[2m > \x1b[22mlogin\x1b[32m 12\x1b[2mms\x1b[22m\x1b[39m\n FAIL  a.test.js > login',
      ' ✓ a.test.js > login 4ms\n × a.test.js > logout 1ms\n FAIL  a.test.js > logout',
      'a.test.js > login',
    ],
  ]) {
    assert.equal(regressed([passed], [broken]), false, `${runner}: one failing run`);
    assert.equal(regressed([passed], [broken], [broken]), name, `${runner}: regression`);
    assert.equal(regressed([passed], [added], [added]), false, `${runner}: new test`);
  }
  const literal = ['✖ rejects # TODO marker (2ms)'];
  assert.equal(regressed(['✔ rejects # TODO marker (1ms)'], literal, literal), 'rejects # TODO marker');
  assert.equal(regressed(['✔ login (1ms) # TODO'], ['✖ login (2ms)'], ['✖ login (2ms)']), false);
  const newTap = ['not ok 1 - waits (3 s)'];
  assert.equal(regressed(['ok 1 - waits (2 s)'], newTap, newTap), false);
  assert.equal(regressed(['ok 1 - waits (3 s) # time=12ms'], newTap, newTap), 'waits (3 s)');
  // Only the last duration on the line comes from the runner.
  assert.equal(regressed(['✔ waits (2 s) (1ms)'], ['✖ waits (3 s) (1ms)'], ['✖ waits (3 s) (1ms)']), false);
});

// node --test --test-name-pattern='shared test name' test/test-runs.test.mjs
test('a shared test name in another file does not count as a regression', () => {
  const green = ['✔ rejects empty input (1ms)'];
  const both = ['✔ rejects empty input (1ms)\n✖ rejects empty input (1ms)'];
  const failed = '✖ rejects empty input (1ms)';
  assert.equal(regressed(green, both, both), false);
  assert.equal(regressed(green, both, [failed], [failed]), false);
  assert.equal(regressed(green, [failed, 'node --test new.test.mjs'], [failed, 'node --test new.test.mjs']), false);
});

// node --test --test-name-pattern='large suite' test/test-runs.test.mjs
test('a large suite keeps enough cases to tell a regression from a new test', () => {
  const lines = (count) => Array.from({ length: count }, (_, i) => `✔ case ${i} (1ms)`).join('\n');
  const broken = [`${lines(99)}\n✖ case 99 (2ms)`];
  assert.equal(regressed([lines(100)], broken, broken), 'case 99');
  const shared = [`${lines(400)}\n✔ login (1ms)\n✖ login (2ms)`];
  assert.equal(regressed(['✔ login (1ms)'], shared, shared), false);
  // The exit code alone would report a regression if the failing line was not read.
  const added = [`${lines(500)}\n✖ new (2ms)`];
  assert.equal(regressed([lines(500)], added, added), false);
});

// node --test --test-name-pattern='green-checkpoint' test/test-runs.test.mjs
test('green-checkpoint refuses to finish until a regressed test passes', async (t) => {
  const cwd = repo(t, { test: 'node --test' });
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
  const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  const controller = createPiHookController({ adapter, engine, role: 'build' });
  const observe = (text, exitCode, command = 'npm test') => controller.onToolResult({
    toolName: 'bash', input: { command }, exitCode, isError: exitCode > 0, content: [{ type: 'text', text }],
  });
  const refusedBy = async () => (await controller.onFinishAttempt({ finish_kind: 'completion_tool' })).ruleIds ?? [];
  await observe('✔ login (1.1ms)', 0);
  await observe('✖ login (1.3ms)', 1);
  await observe('✖ login (1.4ms)', 1);
  assert.ok((await refusedBy()).includes('green-checkpoint'));
  // The exit code is missing when another extension replaced the output.
  const open = () => engine.getOpenObligations(controller.getEmittedEvents()[0].session_id)
    .some(({ rule_id }) => rule_id === 'green-checkpoint');
  await observe('✔ login (1.2ms)', undefined, 'npm test | tail -3');
  assert.equal(open(), true);
  await observe('✔ login (1.2ms)');
  assert.equal(open(), false);
  assert.equal((await refusedBy()).includes('green-checkpoint'), false);
});

// node --test --test-name-pattern='named regression' test/test-runs.test.mjs
test('a named regression clears only when that test passes in the same check', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const [pass, fail] = ['✔ login (1ms)', '✖ login (1ms)'];
  const both = '✖ login (1ms)\n✖ logout (1ms)';
  const fileTotals = ' ✓ a.test.js (2 tests) 5ms\n   ✓ slow 400ms\n Test Files  1 passed (1)';
  const regression = [[pass, 0], [fail, 1], [fail, 1]];
  const twoRegressions = [[`${pass}\n✔ logout (1ms)`, 0], [both, 1], [both, 1]];
  for (const [name, runs, expected] of [
    ['the test passes', [...regression, [pass, 0]], 'within_window'],
    ['the test passes in filtered output', [...regression, [`${pass}\nℹ pass 2\nℹ fail 0`, 0, 'node --test | tail -3']], 'within_window'],
    ['another test passes', [...regression, ['✔ logout (1ms)', 0]], 'open'],
    ['the test is skipped', [...regression, ['﹣ login (0.1ms) # SKIP\nℹ pass 0\nℹ fail 0', 0]], 'open'],
    ['the test becomes a todo', [...regression, ['✔ login (1ms) # TODO\n✔ logout (1ms)', 0]], 'open'],
    ['one of two tests passes', [...twoRegressions, [pass, 0]], 'open'],
    ['a partial fix on an older revision does not clear a missing case', [...twoRegressions,
      [`${pass}\n✖ logout (1ms)`, 1], ['✔ logout (1ms)', 0, 'node --test', 'b']], 'open'],
    ['a completed recovery does not add cases to the next regression', [...twoRegressions,
      [`${pass}\n✔ logout (1ms)`, 0], [fail, 1], [fail, 1], [pass, 0]], 'within_window'],
    ['a test disappears before the other one passes', [...twoRegressions, ['✖ logout (1ms)', 1], ['✔ logout (1ms)', 0]], 'open'],
    ['both tests pass', [...twoRegressions, ['✖ logout (1ms)', 1], [`${pass}\n✔ logout (1ms)`, 0]], 'within_window'],
    ['the name begins with a result word', [['✔ fail closed (1ms)', 0], ['✖ fail closed (1ms)', 1], ['✖ fail closed (1ms)', 1],
      ['✔ fail closed (1ms)', 0]], 'within_window'],
    // The check passed. Its output cannot show whether the regressed test ran.
    ['a filter removes names', [...regression, ['✔ logout (1ms)\nℹ pass 2\nℹ fail 0', 0, 'node --test | tail -3']], 'unknown'],
    ['a filter keeps every line', [...regression, ['✔ logout (1ms)\nℹ pass 1\nℹ fail 0', 0, 'node --test | tail -n 20']], 'open'],
    ['more passing tests than are kept', [...regression,
      [Array.from({ length: 401 }, (_, i) => `✔ case ${i} (1ms)`).join('\n'), 0]], 'unknown'],
    ['passing output names only files', [...regression, [fileTotals, 0]], 'unknown'],
    ['passing output names nothing', [...regression, ['', 0]], 'unknown'],
  ]) {
    const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
    for (const [seq, [outputText, exitCode, command = 'node --test', rev = 'a']] of runs.entries()) {
      const revision = `sha256:${rev.repeat(64)}`;
      const isError = exitCode > 0;
      engine.evaluate({
        schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', type: 'tool_result',
        tool: 'bash', call_id: `c${seq}`, turn: seq + 1, seq, command, is_error: isError, exit_code: exitCode,
        observations: {
          git: { diff_sha256: revision },
          test_runs: [extractTestRunObservation({ command, outputText, exitCode, isError, revisionSha256: revision })],
        },
      });
    }
    const open = engine.getOpenObligations('s').some(({ rule_id }) => rule_id === 'green-checkpoint');
    const { response } = engine.getRecords().findLast(({ opportunity }) => opportunity.rule_id === 'green-checkpoint');
    assert.equal(open ? 'open' : response.status, expected, name);
    assert.equal(response.cleared_finish_gate, expected === 'within_window', name);
  }
});

// node --test --test-name-pattern='long build' test/test-runs.test.mjs
test('a long build keeps the last passing check', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const [pass, fail] = ['✔ login (1ms)', '✖ login (1ms)'];
  for (const mode of ['active', 'replay']) {
    for (const [name, first, later, expected] of [
      ['the same case', [pass, 0], [[fail, 1], [fail, 1]], ['✖ login (1ms)']],
      ['one failure', [pass, 0], [[fail, 1]], undefined],
      ['a new case', ['✔ logout (1ms)', 0], [[fail, 1], [fail, 1]], undefined],
      ['another check', [pass, 0, 'node --test a.test.js'], [[fail, 1], [fail, 1]], undefined],
      ['a shared name', [`${pass}\n${fail}`, 1], [[fail, 1], [fail, 1]], undefined],
      ['an unverified pass', [pass, 0, 'node --test | tail -3'], [[fail, 1], [fail, 1]], undefined],
    ]) {
      const engine = createEngine({ packs, registry, capabilities, mode });
      let seq = 0;
      const emit = (fields) => engine.evaluate({
        schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', type: 'tool_result',
        turn: Math.ceil(++seq / 2), seq, ...fields,
      });
      const check = ([outputText, exitCode, command = 'node --test']) => emit({
        tool: 'bash', call_id: `c${seq}`, command, is_error: exitCode > 0, exit_code: exitCode,
        observations: { test_runs: [extractTestRunObservation({ command, outputText, exitCode, isError: exitCode > 0 })] },
      });
      check(first);
      for (let i = 0; i < 100; i++) {
        emit({ type: 'tool_call', tool: 'read', call_id: `r${i}`, path: 'a.mjs' });
        emit({ tool: 'read', call_id: `r${i}`, path: 'a.mjs', is_error: false });
      }
      later.forEach(check);
      const open = engine.getOpenObligations('s').find(({ rule_id }) => rule_id === 'green-checkpoint');
      assert.deepEqual(open?.origin.regressed_cases, expected, `${mode}: ${name}`);
    }
  }
});

// node --test --test-name-pattern='bounded test history' test/test-runs.test.mjs
test('a bounded test history drops the least recently run check and case', () => {
  const checks = new Map();
  const pass = (command, ...names) => recordTestRun(checks, { command, passed: true, passed_cases: names.map((name) => `✔ ${name} (1ms)`) });
  pass('node --test old');
  pass('node --test kept', 'login');
  for (let i = 0; i < 600; i++) {
    pass(`node --test ${i}`);
    pass('node --test kept', `case ${i}`, ...(i % 100 ? [] : ['login']));
  }
  assert.equal(checks.size, 200);
  assert.equal(checks.has(testCheckKey('node --test old')), false);
  const { cases } = checks.get(testCheckKey('node --test kept'));
  assert.equal(cases.size, 500);
  assert.deepEqual([cases.has('login'), cases.has('case 599'), cases.has('case 0')], [true, true, false]);
  // A dropped case looks new, so its failures are not a regression.
  const failed = { command: 'node --test kept', passed: false, failed_cases: ['✖ case 0 (1ms)'] };
  recordTestRun(checks, failed);
  recordTestRun(checks, failed);
  assert.equal(checks.get(testCheckKey('node --test kept')).cases.has('case 0'), false);
});

// node --test --test-name-pattern='renamed test' test/test-runs.test.mjs
test('a renamed test holds the finish only up to the retry limit', async (t) => {
  const { controller } = controllerFor(repo(t, { test: 'node --test' }));
  for (const [text, exitCode] of [['✔ login (1ms)', 0], ['✖ login (1ms)', 1], ['✖ login (1ms)', 1], ['✔ signs in (1ms)', 0]]) {
    await controller.onToolResult({
      toolName: 'bash', input: { command: 'npm test' }, exitCode, isError: exitCode > 0, content: [{ type: 'text', text }],
    });
  }
  const finish = () => controller.onFinishAttempt({ finish_kind: 'completion_tool' });
  assert.ok((await finish()).ruleIds.includes('green-checkpoint'));
  assert.equal((await finish()).accepted, true);
});

// node --test --test-name-pattern='two commands' test/test-runs.test.mjs
test('regressions in two commands each hold the finish until that command recovers', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const git = { diff_sha256: `sha256:${'a'.repeat(64)}` };
  for (const [first, last] of [['unit', 'api'], ['api', 'unit']]) {
    const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
    let turn = 0;
    const emit = (fields) => engine.evaluate({
      schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', turn: ++turn, seq: turn, ...fields,
    });
    const check = (name, exitCode) => {
      const command = `node --test ${name}.test.js`;
      const outputText = `${exitCode ? '✖' : '✔'} ${name} login (1ms)`;
      emit({
        type: 'tool_result', tool: 'bash', call_id: `c${turn}`, command, is_error: exitCode > 0, exit_code: exitCode,
        observations: { git, test_runs: [
          extractTestRunObservation({ command, outputText, exitCode, isError: exitCode > 0, revisionSha256: git.diff_sha256 }),
        ] },
      });
    };
    const finish = () => {
      const decision = emit({ type: 'finish', finish_status: 'attempt', finish_kind: 'completion_tool', observations: { git } });
      const refusal = decision.actions.find(({ action_type }) => action_type === 'refuse');
      return { decision, refusal, named: ['unit', 'api'].filter((name) => refusal?.message.includes(`node --test ${name}.test.js`)) };
    };
    for (const name of ['unit', 'api']) for (const exitCode of [0, 1, 1]) check(name, exitCode);

    const both = finish();
    assert.deepEqual(both.named, ['unit', 'api']);
    assert.match(both.refusal.message, /unit login[^]*api login/);
    assert.equal(both.refusal.combined_rule_ids, undefined);
    // The second regression does not allow another refusal of the same state.
    const again = finish();
    assert.equal(again.refusal, undefined);
    assert.equal(again.decision.remaining_gaps.filter(({ rule_id }) => rule_id === 'green-checkpoint').length, 2);

    check(first, 0);
    assert.deepEqual(finish().named, [last]);
    check(last, 0);
    const closed = engine.getRecords().filter(({ opportunity }) =>
      opportunity.rule_id === 'green-checkpoint' && opportunity.event_type === 'tool_result');
    assert.deepEqual(closed.map(({ response }) => response.status), ['within_window', 'within_window']);
  }
});

// node --test --test-name-pattern='failed only once' test/test-runs.test.mjs
test('a check that passed and then failed only once holds the finish, but not a session at work', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const pass = '✔ login (1ms)\n✔ logout (1ms)';
  const fail = '✖ login (1ms)\n✔ logout (1ms)';
  const narrow = 'node --test a.test.mjs';
  // Each run is [revision, output, command]. The last item is the revision at the finish.
  for (const [name, runs, finalRevision, held] of [
    ['one regressed test', [['a', pass], ['b', fail]], 'b', ['Regressed: login.']],
    ['a fix that was not checked', [['a', pass], ['b', fail]], 'c', ['Regressed: login.']],
    ['a rerun that passes', [['a', pass], ['b', fail], ['c', pass]], 'c', []],
    ['output without test names', [['a', '5 passed in 0.1s', 'pytest -q'], ['b', 'FAILED a.py::test_x', 'pytest -q']], 'b', ['pytest -q']],
    ['pytest as a module', [['a', '5 passed in 0.1s', 'python -m pytest -q'], ['b', 'FAILED a.py::test_x', 'python -m pytest -q']], 'b', ['python -m pytest -q']],
    ['the same suite through another launcher', [['a', '5 passed in 0.1s', 'pytest -q'], ['b', 'FAILED a.py::test_x', '.venv/bin/pytest -q'],
      ['c', '5 passed in 0.1s', 'uv run --frozen pytest -q']], 'c', []],
    ['the suite of another folder', [['a', '5 passed in 0.1s', 'uv run --directory api pytest'], ['b', 'FAILED a.py::test_x', 'uv run --directory=api pytest'],
      ['c', '5 passed in 0.1s', 'uv run --directory web pytest']], 'c', ['uv run --directory=api pytest']],
    ['a launcher that has no pytest', [['a', '5 passed in 0.1s', 'uv run pytest'], ['b', '/usr/bin/python3: No module named pytest', 'python3 -m pytest']], 'b', []],
    ['a file that no longer loads', [['a', pass], ['b', '✖ a.test.mjs (9ms)']], 'b', ['node --test']],
    ['two commands', [['a', pass], ['a', '', 'npm run lint'], ['b', fail], ['b', 'Error', 'npm run lint']], 'b', ['login', 'npm run lint']],
    ['a second failure', [['a', pass], ['b', fail], ['b', fail]], 'b', ['login']],
    ['a new failing test', [['a', pass], ['b', `${pass}\n✖ signup (1ms)`]], 'b', []],
    ['a check that never passed', [['b', fail]], 'b', []],
    ['tests trade failures without a green run', [['a', '✔ login (1ms)\n✖ logout (1ms)'], ['b', fail]], 'b', []],
    ['a failure without an edit', [['a', pass], ['a', fail]], 'a', []],
    ['a trial change that was undone', [['a', pass], ['b', fail]], 'a', []],
    ['a whole suite that names the narrow tests', [['a', pass, narrow], ['b', fail, narrow], ['c', `✔ signup (1ms)\n${pass}`]], 'c', []],
    ['a pass inside a longer command', [['a', 'ok  \tx/b\t0.1s', 'cd /w && go test ./b'], ['b', 'FAILED TestB', 'cd /w && go test ./b | grep FAIL'],
      ['c', 'ok  \tx/b\t0.1s', 'cd /w && go test ./a && go test ./b']], 'c', []],
    ['a longer command in another folder', [['a', 'ok  \tx/b\t0.1s', 'cd /w && go test ./b'], ['b', 'FAILED TestB', 'cd /w && go test ./b'],
      ['c', 'ok  \tx/b\t0.1s', 'cd /w && cd sub && go test ./b']], 'c', ['cd /w && go test ./b']],
    ['a longer command without the check', [['a', 'ok  \tx/b\t0.1s', 'cd /w && go test ./b'], ['b', 'FAILED TestB', 'cd /w && go test ./b'],
      ['c', 'ok  \tx/b\t0.1s', 'cd /w && go test ./a && go test ./c']], 'c', ['cd /w && go test ./b']],
    ['a longer command that can skip the check', [['a', 'ok  \tx/b\t0.1s', 'cd /w && go test ./b'], ['b', 'FAILED TestB', 'cd /w && go test ./b'],
      ['c', 'ok  \tx/b\t0.1s', 'cd /w && go test ./a || go test ./b']], 'c', ['cd /w && go test ./b']],
    ['a whole suite that lacks a narrow test', [['a', pass, narrow], ['b', fail, narrow], ['c', '✔ login (1ms)']], 'c', [narrow]],
  ]) {
    const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
    let turn = 0;
    const emit = (revision, fields) => engine.evaluate({
      schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', turn: ++turn, seq: turn, ...fields,
      observations: { git: { diff_sha256: `sha256:${revision.repeat(64)}` }, ...fields.observations },
    });
    for (const [revision, outputText, command = 'node --test'] of runs) {
      const exitCode = /✖|FAILED|^Error|No module/m.test(outputText) ? 1 : 0;
      const isError = exitCode > 0;
      emit(revision, {
        type: 'tool_result', tool: 'bash', call_id: `c${turn}`, command, is_error: isError, exit_code: exitCode,
        observations: { test_runs: [
          extractTestRunObservation({ command, outputText, exitCode, isError, revisionSha256: `sha256:${revision.repeat(64)}` }),
        ].filter(Boolean) },
      });
    }
    const told = engine.getRecords().filter(({ opportunity }) => opportunity.rule_id === 'green-checkpoint').length;
    assert.equal(told, name === 'a second failure' ? 1 : 0, `${name}: before the finish`);
    const finish = () => emit(finalRevision, { type: 'finish', finish_status: 'attempt', finish_kind: 'completion_tool' });
    const message = finish().actions.find(({ action_type }) => action_type === 'refuse')?.message ?? '';
    assert.equal(message.match(/This check passed earlier/g)?.length ?? 0, held.length, name);
    for (const expected of held) assert.ok(message.includes(expected), `${name}: ${message}`);
    const second = finish();
    assert.equal(second.actions.some(({ action_type }) => action_type === 'refuse'), false, `${name}: one refusal for each state`);
    assert.equal(second.remaining_gaps?.length ?? 0, held.length, name);
  }
});

// node --test --test-name-pattern='green-checkpoint chain' test/test-runs.test.mjs
test('green-checkpoint chain recovery distinguishes persistent shell changes from local assignments', () => {
  const check = 'go test ./b';
  for (const [prefix, held] of [
    ['CI=1 go test ./a', false],
    ['GOFLAGS=-run=TestOther', true],
    ['declare -x GOFLAGS=-run=TestOther', true],
    ['command cd sub', true],
    ['builtin exit 0', true],
    ['source .venv/bin/activate && go test ./a', true],
    ['printf -v GOFLAGS %s -run=TestOther && go test ./a', true],
  ]) {
    const checks = new Map();
    recordTestRun(checks, { command: check, passed: true });
    recordTestRun(checks, { command: check, passed: false });
    recordTestRun(checks, { command: `${prefix} && ${check}`, passed: true });
    assert.equal(checks.get(testCheckKey(check)).failing, held, prefix);
  }
});

// node --test --test-name-pattern='green-checkpoint retry' test/test-runs.test.mjs
test('a green-checkpoint retry accepts restored code or suite coverage only for a single failure', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  for (const [recovery, repeat, stillOpen] of [
    ['undo', false, false],
    ['undo', true, true],
    ['suite', false, false],
    ['suite', true, true],
  ]) {
    const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
    let seq = 0;
    const emit = (revision, fields) => engine.evaluate({
      schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', turn: ++seq, seq, ...fields,
      observations: { git: { diff_sha256: `sha256:${revision.repeat(64)}` }, ...fields.observations },
    });
    const run = (revision, passed, command = 'node --test a.test.mjs') => emit(revision, {
      type: 'tool_result', tool: 'bash', call_id: `c${seq}`, command, is_error: !passed, exit_code: passed ? 0 : 1,
      observations: { test_runs: [extractTestRunObservation({
        command, outputText: passed ? '✔ login (1ms)' : '✖ login (1ms)', exitCode: passed ? 0 : 1,
        isError: !passed, revisionSha256: `sha256:${revision.repeat(64)}`,
      })] },
    });
    const finish = (revision) => emit(revision, { type: 'finish', finish_status: 'attempt', finish_kind: 'completion_tool' });
    const open = () => engine.getOpenObligations('s').some(({ rule_id }) => rule_id === 'green-checkpoint');
    run('a', true);
    run('b', false);
    finish('b');
    assert.equal(open(), true);
    if (repeat) run('b', false);
    if (recovery === 'suite') run('c', true, 'node --test');
    finish(recovery === 'suite' ? 'c' : 'a');
    assert.equal(open(), stillOpen, `${recovery}, repeated failure: ${repeat}`);
  }
});

// The rule is off by default.
function packsWithVerifyAfterEdit(registry, stacks) {
  return loadBundledPacks({ registry, stacks }).packs.map(({ pack: { digest, ...pack } }) => ({
    ...pack, rules: pack.rules.map((rule) => rule.id === 'verify-after-edit' ? { ...rule, enabled: true } : rule),
  }));
}

// node --test --test-name-pattern='nothing checked' test/test-runs.test.mjs
test('verify-after-edit refuses once when nothing checked the last source edit', () => {
  const registry = createDefaultRegistry();
  const packs = packsWithVerifyAfterEdit(registry);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const edit = (path) => ({ tool: 'edit', path });
  const bash = (command) => ({ tool: 'bash', command });
  const checked = (command) => ({
    ...bash(command),
    observations: { test_runs: [extractTestRunObservation({ command, exitCode: 0, outputText: '1 passed in 0.01s' })] },
  });
  const change = { head_sha: 'a'.repeat(40), dirty: true, diff_sha256: `sha256:${'a'.repeat(64)}` };
  const git = { ...change, changed_files: ['src/a.py', 'README.md'], untracked_files: ['src/b.py'] };
  const committed = { head_sha: 'b'.repeat(40), dirty: false, changed_files: [], untracked_files: [] };
  for (const [name, steps, expected, atFinish = {}] of [
    ['an edit alone', [edit('src/a.py')], 'src/a.py'],
    ['an absolute path and a new file', [edit('/w/src/a.py'), { tool: 'write', path: 'src/b.py' }], 'src/a.py, src/b.py'],
    ['an edit after the check', [edit('src/a.py'), bash('pytest'), edit('src/a.py')], 'src/a.py'],
    ['only lookups and Git after the edit', [edit('src/a.py'), bash('git diff | head'), bash('cd src && ls'), bash('git commit -m "x\n\ny; z"')], 'src/a.py'],
    ['an edit through the shell', [bash('pytest'), bash("sed -i 's/1/2/' src/a.py")], 'src/a.py'],
    ['a new file from a heredoc that looks like a command', [bash('pytest'), bash("cat > src/b.py <<'EOF'\nnode = 1\nEOF")], 'src/b.py'],
    ['a quoted semicolon in the new content', [bash('pytest'), bash("printf 'a = 1; b = 2\\n' > src/a.py")], 'src/a.py'],
    ['committed work', [edit('src/a.py'), bash('git commit -qam x')], 'src/a.py', { git: { ...committed, review_sha256: `sha256:${'b'.repeat(64)}` } }],
    ['a check after the edit', [edit('src/a.py'), bash('pytest')], null],
    ['the program', [edit('src/a.py'), bash('cd src && python3 a.py')], null],
    ['a build tool that Modulator does not know', [edit('src/a.py'), bash('cd app && gradle build')], null],
    ['a recorded check before a rewrite', [checked("pytest && sed -i 's/1/2/' src/a.py")], 'src/a.py'],
    ['a recorded check after a rewrite', [checked("sed -i 's/1/2/' src/a.py && pytest")], null],
    ['an edit and a check in one command', [bash("sed -i 's/1/2/' src/a.py && python3 src/a.py")], null],
    ['documentation', [edit('README.md')], null],
    ['a file outside the change', [edit('/tmp/try.py')], null],
    ['an edit that failed', [{ ...edit('src/a.py'), is_error: true }], null],
    ['work that was undone', [edit('src/a.py')], null, { git: { ...committed, head_sha: change.head_sha } }],
    ['a session without a shell', [edit('src/a.py')], null, { facts: { has_shell: false } }],
  ]) {
    const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
    let turn = 0;
    const emit = (fields) => engine.evaluate({
      schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', turn: ++turn, seq: turn, ...fields,
    });
    for (const step of steps) {
      emit({ type: 'tool_result', call_id: `c${turn}`, is_error: false, ...step, observations: step.path ? { git } : {} });
    }
    const finish = () => emit({
      type: 'finish', finish_status: 'attempt', finish_kind: 'completion_tool', observations: { git, ...atFinish },
    }).actions;
    const refusal = finish().find(({ action_type }) => action_type === 'refuse');
    assert.equal(refusal?.message.match(/checks them: (.*?)\. Run/)[1] ?? null, expected, name);
    // The builder can say why no check applies. Nothing else then stands in the way of the review.
    if (expected) assert.deepEqual(finish().map(({ action_type }) => action_type), ['review'], name);
  }
});

// node --test --test-name-pattern='unchecked shell edit' test/test-runs.test.mjs
test('verify-after-edit remembers an unchecked shell edit after a Pi build commits it', async (t) => {
  const cwd = repo(t, {});
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd });
  writeFileSync(join(cwd, 'a.py'), 'a = 1\n');
  git('add', 'a.py', 'package.json');
  git('commit', '-qm', 'Add source file');

  const registry = createDefaultRegistry();
  const packs = packsWithVerifyAfterEdit(registry);
  const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
  const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
  await controller.onSessionStart({}, { cwd });
  const shell = (command) => controller.onToolResult({
    toolName: 'bash', input: { command }, exitCode: 0, isError: false, content: [],
  });
  writeFileSync(join(cwd, 'a.py'), 'a = 2\n');
  await shell("sed -i 's/1/2/' a.py");
  git('commit', '-qam', 'Update source file');
  await shell('git commit -qam "Update source file"');
  assert.deepEqual((await controller.onFinishAttempt({ finish_kind: 'completion_tool' })).ruleIds, ['verify-after-edit']);
});

// node --test --test-name-pattern='already holds' test/test-runs.test.mjs
test('verify-after-edit adds nothing when another check already holds the finish', async (t) => {
  const registry = createDefaultRegistry();
  const packs = packsWithVerifyAfterEdit(registry, ['typescript-node']);
  for (const [path, expected] of [
    ['a.ts', ['ts-typecheck-before-finish', 'diff-hygiene']],
    ['a.mjs', ['diff-hygiene', 'verify-after-edit']],
  ]) {
    const cwd = repo(t, { test: 'node --test', typecheck: 'tsc --noEmit' });
    writeFileSync(join(cwd, 'tsconfig.json'), '{ "include": ["*.ts"] }');
    const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
    const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
    const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
    await controller.onSessionStart({}, { cwd });
    const content = 'export const a = 1;\n<<<<<<< HEAD\n';
    writeFileSync(join(cwd, path), content);
    await controller.onToolResult({ toolName: 'write', input: { path, content }, content: [{ type: 'text', text: 'ok' }] });
    assert.deepEqual((await controller.onFinishAttempt({ finish_kind: 'completion_tool' })).ruleIds, expected, path);
  }
});

// node --test --test-name-pattern='finish right after' test/test-runs.test.mjs
test('a Pi build cannot finish right after a passing check fails', async (t) => {
  const cwd = repo(t, { test: 'node --test' });
  const { controller } = controllerFor(cwd);
  const observe = async (content, text, exitCode) => {
    writeFileSync(join(cwd, 'a.mjs'), content);
    await controller.onToolResult({
      toolName: 'bash', input: { command: 'npm test' }, exitCode, isError: exitCode > 0, content: [{ type: 'text', text }],
    });
  };
  const finish = () => controller.onFinishAttempt({ finish_kind: 'completion_tool' });
  await observe('1', '✔ login (1ms)', 0);
  await observe('2', '✖ login (1ms)', 1);
  assert.deepEqual((await finish()).ruleIds, ['green-checkpoint']);
  await observe('3', '✔ login (1ms)', 0);
  assert.equal((await finish()).accepted, true);
});

// node --test --test-name-pattern='regressed typecheck' test/test-runs.test.mjs
test('a regressed typecheck clears when the compiler passes again', async (t) => {
  const cwd = repo(t, { typecheck: 'tsc --noEmit' });
  writeFileSync(join(cwd, 'tsconfig.json'), '{ "include": ["*.ts"] }');
  const { controller, engine } = controllerFor(cwd, { stacks: ['typescript-node'] });
  const open = () => engine.getOpenObligations(controller.getEmittedEvents()[0].session_id)
    .some(({ rule_id }) => rule_id === 'green-checkpoint');
  let calls = 0;
  // A compiler run is recorded with the digest of the TypeScript inputs, not of the Git diff.
  for (const [content, exitCode, expected] of [['1', 0, false], ['2', 1, false], ['2', 1, true], ['3', 0, false]]) {
    writeFileSync(join(cwd, 'a.ts'), content);
    const call = { toolCallId: `c${++calls}`, toolName: 'bash', input: { command: 'npm run typecheck' } };
    await controller.onToolCall(call);
    await controller.onToolResult({
      ...call, exitCode, isError: exitCode > 0, content: [{ type: 'text', text: '' }],
    });
    assert.equal(open(), expected, `${content}: exit ${exitCode}`);
  }
});

// node --test --test-name-pattern='batched checks' test/test-runs.test.mjs
test('batched checks without an outer command recover independently', () => {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  const capabilities = createPiAdapter({ registry, reviewRunner: async () => ({}) }).getCapabilities();
  const engine = createEngine({ packs, registry, capabilities, mode: 'active' });
  const git = { diff_sha256: `sha256:${'a'.repeat(64)}` };
  let seq = 0;
  const emit = (fields) => engine.evaluate({
    schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's', phase: 'build', role: 'build', turn: ++seq, seq, ...fields,
  });
  const checks = (passed, ...commands) => emit({
    type: 'tool_result', tool: 'bash', call_id: `c${seq}`, is_error: !passed,
    observations: { git, test_runs: commands.map(command => ({ command, passed, revision_sha256: git.diff_sha256 })) },
  });
  const finish = () => emit({
    type: 'finish', finish_status: 'attempt', finish_kind: 'completion_tool', observations: { git },
  }).actions.find(action => action.action_type === 'refuse');

  for (const passed of [true, false, false]) checks(passed, 'node --test api', 'node --test unit');
  const open = engine.getOpenObligations('s').filter(o => o.rule_id === 'green-checkpoint');
  assert.equal(new Set(open.map(o => o.obligation_id)).size, 2);
  checks(true, 'node --test api');
  const refusal = finish();
  assert.match(refusal.message, /node --test unit/);
  assert.doesNotMatch(refusal.message, /node --test api/);
  checks(true, 'timeout 60 node --test unit');
  assert.equal(finish(), undefined);
  assert.equal(engine.getOpenObligations('s').some(o => o.rule_id === 'green-checkpoint'), false);
});

// node --test --test-name-pattern='every adapter marks' test/test-runs.test.mjs
test('every adapter marks a passing run whose output was cut', (t) => {
  const cwd = repo(t, { test: 'node --test' });
  for (const [name, adapter] of Object.entries({ pi, dsh, opencode })) {
    const omitted = (diffTruncated) => adapter.captureObservationsForEvent({
      cwd, command: 'npm test', tool: 'bash', eventType: 'tool_result', role: 'build', exitCode: 0, outputText: PASSED, diffTruncated,
    }).test_runs[0].cases_omitted;
    assert.equal(omitted(true), true, name);
    assert.equal(omitted(false), undefined, name);
  }
});

// node --test --test-name-pattern='green-checkpoint ignores' test/test-runs.test.mjs
test('green-checkpoint ignores a late Mix result spanning an edit during npm recovery', async t => {
  const cwd = repo(t, { test: 'node --test' });
  writeFileSync(join(cwd, 'app.ex'), 'defmodule A do end');
  const { engine, controller } = controllerFor(cwd, { stacks: ['elixir'], observeElixir: true });
  await controller.onSessionStart({ role: 'build', mode: 'active' });
  const old = { toolName: 'powershell', toolCallId: 'old', input: { command: 'mix.bat compile' } };
  await controller.onToolCall(old);
  writeFileSync(join(cwd, 'app.ex'), 'defmodule B do end');
  const npm = exitCode => controller.onToolResult({
    toolName: 'bash', input: { command: 'npm test' }, exitCode, isError: exitCode > 0, content: [],
  });
  const open = () => engine.getOpenObligations(controller.getEmittedEvents()[0].session_id)
    .some(({ rule_id }) => rule_id === 'green-checkpoint');
  await npm(0);
  await npm(1);
  await npm(1);
  assert.equal(open(), true);
  await controller.onToolResult({ ...old, exitCode: 0, isError: false, content: [] });
  assert.equal(open(), true);
  await npm(0);
  assert.equal(open(), false);
});

// node --test --test-name-pattern='PowerShell Mix regression' test/test-runs.test.mjs
for (const elixir of [true, false]) {
  test(`PowerShell Mix regression clears on a verified batch rerun (Elixir pack: ${elixir})`, async t => {
    const cwd = repo(t, {});
    const { engine, controller } = controllerFor(cwd, { stacks: elixir ? ['elixir'] : [], observeElixir: elixir });
    await controller.onSessionStart({ role: 'build', mode: 'active' });
    let id = 0;
    const run = async (command, text = '') => {
      const event = { toolName: 'powershell', toolCallId: `mix-${++id}`, input: { command } };
      await controller.onToolCall(event);
      if (command === 'edit') writeFileSync(join(cwd, 'app.ex'), 'defmodule App do end');
      await controller.onToolResult({ ...event, exitCode: 0, isError: false, content: [{ type: 'text', text }] });
    };
    const open = () => engine.getOpenObligations(controller.getEmittedEvents()[0].session_id)
      .some(({ rule_id }) => rule_id === 'green-checkpoint');
    await run('edit');
    const batch = elixir ? 'mix.bat test' : 'mix.bat test --no-compile';
    await run(batch);
    for (let i = 0; i < 2; i++) {
      await run('echo "2 tests, 1 failure"; ' + batch, '2 tests, 1 failure\n2 tests, 0 failures');
      assert.equal(controller.getEmittedEvents().at(-1).observations.test_runs[0].passed, true);
    }
    assert.equal(open(), false);
    const command = elixir ? 'mix test' : 'echo y | mix.ps1 test --no-compile; Write-Host "--- done ---"';
    await run(command, '2 tests, 1 failure');
    await run(command, '2 tests, 1 failure');
    assert.equal(open(), true);
    await run(batch, 'FAIL webhook delivery, retrying\n2 tests, 0 failures');
    assert.equal(open(), false);
  });
}

function controllerFor(cwd, { stacks, observeElixir } = {}) {
  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry, stacks }).packs.map(({ pack }) => pack);
  const adapter = createPiAdapter({ cwd, registry, reviewRunner: async () => ({ verdict: 'pass', findings: [] }) });
  const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  return { engine, controller: createPiHookController({ adapter, engine, role: 'build', observeElixir }) };
}

// node --test --test-name-pattern='time limit by kind' test/test-runs.test.mjs
test('commands without a limit get a time limit by kind of command', async (t) => {
  const { controller } = controllerFor(repo(t, {
    test: 'node --test', deploy: 'prisma migrate deploy && node deploy.mjs', serve: 'node server.mjs &',
  }));
  for (const [input, timeout] of [
    [{ command: 'npm test' }, 600],
    [{ command: 'npm run build && npm test 2>&1 | tail' }, 600],
    // The runner's own limit applies to each test and does not stop a hanging process.
    [{ command: 'node --test --test-timeout=30000' }, 600],
    [{ command: 'npm test', timeout: 1200 }, 1200],
    [{ command: 'npm test -- --test-name-pattern timeout test/api.test.mjs' }, 600],
    [{ command: 'npm test -- --test-name-pattern bash' }, 600],
    // Pi reports an invalid limit to the model; replacing it would hide the mistake.
    [{ command: 'npm test', timeout: 0 }, 0],
    [{ command: 'timeout 1200 npm test && npm run lint' }, undefined],
    [{ command: 'node --input-type=module -e "\nimport x from \'./a.mjs\';\nawait x() && 1;\n"' }, 600],
    [{ command: "python3 - <<'EOF'\nimport a  # don't & stop\na.run()\nEOF" }, 600],
    [{ command: 'echo "x()" | node' }, 600],
    [{ command: 'npm run dev' }, 1800],
    [{ command: 'npm install && npm run build > build.log 2>&1' }, 1800],
    [{ command: 'node -r dotenv/config server.mjs' }, 1800],
    [{ command: 'curl "http://localhost/?a=1&b=2" # a & b' }, 1800],
    [{ command: 'npm run build', timeout: 5 }, 5],
    [{ command: 'cd app\ntimeout 1h make' }, undefined],
    // Some searches of the whole disk never finish.
    [{ command: 'find / -name "tsc" -type f 2>/dev/null | head -10' }, 120],
    [{ command: '2>/dev/null find / -name tsc | head' }, 120],
    [{ command: 'find / -name tsc 2>/dev/null | tee tsc-paths.log | head -1' }, 120],
    [{ command: 'find / -name tsc > "$out"' }, 120],
    [{ command: 'find / -name tsc > "`timeout 900 ./choose-output-path`"' }, undefined],
    [{ command: 'p=$(find / -type f -name npm 2>"$log" | head -1)' }, 120],
    [{ command: 'find / -name tsc > "$out" "$action" prisma migrate deploy {} +' }, undefined],
    [{ command: 'find / -print -quit; 2>/dev/null find . -exec prisma migrate deploy --schema {} \\;' }, undefined],
    [{ command: 'find / -print -quit; 2>/dev/null find . -exec timeout 900 make {} \\;' }, undefined],
    [{ command: '# locate compiler\nfind / -name tsc | head -10' }, 120],
    [{ command: 'cd app && find -L "/" -name tsc' }, 120],
    [{ command: 'which tsc || time sudo find /usr / -name tsc' }, 120],
    [{ command: 'P="$(find / -name tsc | head -1)"; echo "$P"' }, 120],
    [{ command: 'P=$(find / -name "tsc" | head -1)' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) || :' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) || exit $?' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) || return "$?"' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) || exit $(timeout 30 make)' }, undefined],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) && echo "$p"' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1); echo "find: $p"' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1); echo find: "$p"' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null); echo "$(./build.sh) $p"' }, 1800],
    [{ command: "find / -type f -regex '.*/bin/tsc$' | head -1" }, 120],
    [{ command: 'p=$(find / -name npm); echo "$(./build.sh) $p"' }, 1800],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1);' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1)\n' }, 120],
    [{ command: 'find / -name "$file" | head -10' }, 120],
    [{ command: 'find / -name "${file}"' }, 120],
    [{ command: "p=$(find / -name npm 2>/dev/null | grep '/bin/npm$' | head -1)" }, 120],
    [{ command: 'P="$(find / -name "tsc" | head -1)"' }, 120],
    [{ command: 'if [ -n "$(find / -name npm -print -quit)" ]; then echo found; else exit 1; fi' }, 120],
    [{ command: 'if [ "$(find / -name npm -print -quit)" != "" ]; then echo found; fi' }, 120],
    [{ command: 'echo "Found: $(find / -name tsc | head -1) & done"' }, 120],
    [{ command: 'find / -name tsc | head; echo "cwd: $(pwd)"' }, 120],
    [{ command: 'tsc --version\nfind / -name tsc | xargs -I {} ls -l {}' }, 120],
    [{ command: "p=$(find / -name npm 2>/dev/null | xargs -I '{}' ls -l '{}' | head -1)" }, 120],
    [{ command: 'find / -name package.json -print0 | xargs -0 grep -l node' }, 120],
    [{ command: 'find / -name tsc | tail -n 10' }, 120],
    [{ command: 'log=$(find / -name app.log -print -quit 2>/dev/null); tail -f "$log"' }, 1800],
    [{ command: 'find / -name tsc; tail --follow=name log' }, 1800],
    [{ command: 'find / -name migrate -type d' }, 120],
    [{ command: 'command -v node && node -v && find / -name node' }, 120],
    [{ command: 'command -v tsc || { find / -name tsc 2>/dev/null | head -1; }' }, 120],
    [{ command: 'npm_path=$(command -v npm || { find / -name npm 2>/dev/null | head -1; })' }, 120],
    [{ command: 'p=$(find / -name npm 2>/dev/null | head -1) || { echo missing; exit 1; }' }, 120],
    [{ command: 'find /; { npm test; }' }, 600],
    [{ command: 'find /; { timeout 900 make; }' }, undefined],
    [{ command: 'command find / -name tsc | head -10' }, 120],
    [{ command: 'env -i find / -name tsc' }, 120],
    [{ command: 'sudo -n find -- / -name tsc | head' }, 120],
    [{ command: '/usr/bin/find / -name tsc | /usr/bin/head -1' }, 120],
    [{ command: 'find / -name tsc', timeout: 900 }, 900],
    [{ command: 'timeout 900 find / -name tsc' }, undefined],
    [{ command: 'find / -name tsc > found.txt &' }, undefined],
    // The rest of the command may need longer than the search.
    [{ command: 'find / -name tsc; npm test' }, 600],
    [{ command: 'find / -name tsc; pytest -v' }, 600],
    [{ command: 'find /; ./build.sh -v' }, 1800],
    [{ command: 'find /; /workspace/myapp/bin/test' }, 1800],
    [{ command: 'find /; /workspace/myapp/bin/test migrate' }, undefined],
    [{ command: 'find /; command timeout 900 make' }, undefined],
    [{ command: 'find /; echo `timeout 900 make`' }, undefined],
    [{ command: 'find /; command prisma migrate deploy' }, undefined],
    [{ command: 'find / | head -1; cd Project\\ #1 && prisma migrate deploy' }, undefined],
    [{ command: 'find / | head -1; cd Project\\ #1 && echo "$(cd "$dir" && prisma migrate deploy)"' }, undefined],
    [{ command: "set -- schema.prisma -exec prisma migrate deploy --schema '{}' ';'; find / -name \"$@\"" }, undefined],
    [{ command: 'find / | xargs -I file prisma migrate deploy --schema file' }, undefined],
    [{ command: 'find / -type f -name migrate -print0 | xargs -0 -n 1 env' }, undefined],
    [{ command: 'find / -name migrate | xargs -n 1 sudo' }, undefined],
    [{ command: 'find / | xargs -I file timeout 900 make file' }, undefined],
    [{ command: 'find / | xargs -I file ./build.sh file' }, 1800],
    [{ command: 'find /; "$(pwd)/bin/migrate"' }, undefined],
    [{ command: 'find .; ssh host "timeout 3600 make -C $(pwd)"' }, undefined],
    [{ command: 'find /; result="$(cd "$dir" && prisma migrate deploy)"' }, undefined],
    [{ command: 'find /; result="$(echo $(pwd); cd "$dir" && prisma migrate deploy)"' }, undefined],
    [{ command: 'find /; echo "status: $(cd "$dir" && timeout 900 make)"' }, undefined],
    [{ command: 'find /; result="$(cd "$dir" && timeout 900 make)"' }, undefined],
    [{ command: 'find "/"; echo "$(cd "$dir" && timeout 900 make)"' }, undefined],
    [{ command: 'find /; result="$(cd "$dir" && node server.mjs &)"' }, undefined],
    [{ command: `find / | awk '{system("prisma migrate deploy")}'` }, undefined],
    [{ command: 'find /; rg --pre ./builder needle' }, 1800],
    [{ command: 'find / -name schema.prisma -exec prisma migrate deploy --schema {} \\;' }, undefined],
    [{ command: 'action=-exec; find / -name schema.prisma "$action" prisma migrate deploy --schema {} \\;' }, undefined],
    [{ command: 'find / "$action" prisma migrate deploy {} \\;' }, undefined],
    [{ command: 'find / 2>&1 "$action" prisma migrate deploy {} \\;' }, undefined],
    [{ command: "find / -name schema.prisma $'-exec' prisma migrate deploy --schema {} \\;" }, undefined],
    [{ command: "find / -name 'schema;*.prisma' \"$action\" prisma migrate deploy {} \\;" }, undefined],
    [{ command: 'find / \\( -name schema.prisma -o -name other.prisma \\) "$action" prisma migrate deploy {} \\;' }, undefined],
    [{ command: "find / | head -1; echo $'it\\'s ready'; prisma migrate deploy --schema 'schema.prisma'" }, undefined],
    [{ command: "find / -name package.json '-execdir' ./build.sh {} +" }, 1800],
    [{ command: 'find / -name tsc && ./build.sh' }, 1800],
    [{ command: 'find / -name tsc; npx prisma migrate deploy' }, undefined],
    // These do not start at the root.
    [{ command: 'find /usr -name tsc' }, 1800],
    [{ command: 'find . -path "/" -prune' }, 1800],
    [{ command: 'echo "$(find . -name npm)" "$(find . -name node)"' }, 1800],
    [{ command: "find . '-path' '/' -prune" }, 1800],
    [{ command: 'echo "find / -name tsc"; grep -r "find / " .' }, 1800],
    // At a limit Pi also stops background processes, which the model may want to keep.
    [{ command: 'npm test &' }, undefined],
    [{ command: 'npm run dev > dev.log 2>&1 &\nsleep 5; curl localhost' }, undefined],
    // A migration stopped part-way can leave the database half changed.
    [{ command: 'npm test --workspace api' }, undefined],
    [{ command: 'npm test --workspaces' }, undefined],
    [{ command: 'npm run db:test-rollback' }, undefined],
    [{ command: 'npx prisma migrate deploy && npm test' }, undefined],
    [{ command: 'bash -c "mix ecto.migrate"' }, undefined],
    [{ command: 'npm run deploy' }, undefined],
    [{ command: 'npm run serve' }, undefined],
    [{ command: "bash -c 'node server.mjs & wait'" }, undefined],
    [{ command: 'mix ecto.migrate && mix test' }, undefined],
    [{ command: 'npm test && npm run rollback' }, undefined],
    [{ command: 'node --test test/rollback.test.mjs' }, 600],
    [{ command: 'pytest -k rollback' }, 600],
    [{ command: 'uv run pytest -k rollback' }, 600],
    [{ command: 'uv run timeout 900 pytest' }, undefined],
    [{ command: 'uv run alembic upgrade head' }, undefined],
  ]) {
    const event = { toolName: 'bash', toolCallId: 'call', input: { ...input } };
    await controller.onToolCall(event);
    assert.deepEqual(event.input, timeout === undefined ? input : { ...input, timeout }, input.command);
  }
});

// node --test --test-name-pattern='wrapped and redirected' test/test-runs.test.mjs
test('wrapped and redirected commands retain explicit limits and package exemptions', (t) => {
  const cwd = repo(t, { deploy: 'prisma migrate deploy', build: 'node build.mjs', 'with-env': 'env', test: 'mocha' });
  const inline = 'console.log(`npm test`); setInterval(() => {}, 1000)';
  for (const [command, check, other] of [
    ["node --input-type=module -e '" + inline + "'", true, false],
    ["node <<'EOF'\n" + inline + '\nEOF', true, false],
    ['timeout 3600 make && npm test', false, false],
    ['set -e; npm test', false, true],
    ['set -e; node --test --test-timeout 5000', false, true],
    ['node --test --test-timeout 5000 > "$LOG"', false, true],
    ['set -e; timeout 3600 node --test', false, false],
    ['timeout "3600" make', false, false],
    ['timeout -k 5 0 make > log', false, true],
    ['sudo timeout 3600 make', false, false],
    ['env -u CI timeout 3600 make', false, false],
    ['exec timeout 3600 make', false, false],
    ['pnpm exec timeout 3600 make', false, false],
    ['echo data | exec timeout 3600 make', false, false],
    ['pnpm exec node server.mjs', false, true],
    ['corepack pnpm run deploy', false, false],
    ['corepack yarn run deploy', false, false],
    ['corepack pnpm@9 run build', false, true],
    ['corepack yarn tsc --noEmit', true, false],
    ['if [ -f package.json ]; then timeout 3600 npm test; fi', false, false],
    ['if [ -f package.json ]; then npm run deploy; fi', false, false],
    ['if [ -f package.json ]; then npm run build; fi', false, true],
    ['for task in a b; do timeout 3600 make; done', false, false],
    ['npm test -- --recursive', true, false],
    ['npm test -- --grep timeout --bail', true, false],
    ['npm test -- --grep npm', true, false],
    ['npm test -- -r ./setup.js', true, false],
    ['npm exec -- timeout 3600 make', false, false],
    ['npm run with-env -- timeout 3600 make', false, false],
    ['npm run with-env -- npm run deploy', false, false],
    ['npm run with-env -- make', false, true],
    ["npm exec -c 'timeout 3600 make'", false, false],
    ["npx --call='npm run deploy'", false, false],
    ["npm exec -c 'npm run build'", false, true],
    ["node <<EOF\nconsole.log('$(timeout 3600 make)')\nEOF", false, false],
    ["node <<EOF\nconsole.log('$(npm run deploy)')\nEOF", false, false],
    ["node <<'EOF'\nconsole.log('$(npm run deploy)')\nEOF", true, false],
    ['output="$(timeout 3600 make)"', false, false],
    ['output="$(npm run deploy)"', false, false],
    ['output="$(node server.mjs & wait)"', false, false],
    ["echo '$(npm run deploy)'", false, true],
    ['output="$(git status)"', false, true],
    ['env -u CI npm run deploy', false, false],
    ['env -u CI rollback', false, false],
    ['env -u CI node -e "run()"', true, false],
    ['env -u CI npm run build', false, true],
    ['cd .. && node server.mjs', false, true],
    ['cd .. && npm run build', false, false],
    ['pushd app && npm run build', false, false],
    ['popd && npm run build', false, false],
    ['timeout "$SECONDS_TO_WAIT" make', false, false],
    ['echo data | timeout "3600" make', false, false],
    ['npm run build\nnpm test', false, true],
    ['npm test &&\nnpm run lint', false, true],
    ['npm run build ||\n npm run deploy', false, false],
    ['npm test > "test results.log"', false, true],
    ['npm test > "$LOG" 2>&1', false, true],
    ['npm run deploy > "$LOG"', false, false],
    ['npm test > "$(timeout 3600 make)"', false, false],
    ['custom-wrapper timeout 3600 make', false, false],
    ['npm run deploy > "test results.log"', false, false],
    ['npm run -- deploy', false, false],
    ['npm run --silent -- deploy', false, false],
    ['npm run --if-present -- deploy', false, false],
    ['npm run --silent -- build', false, true],
    ['npm run -- build', false, true],
    ['pytest -k rollback > results.log', false, true],
    ['node --test test/rollback.test.mjs > results.tap', false, true],
    ['prisma migrate deploy > results.log', false, false],
    ['make build && \\\n  timeout 3600 make test', false, false],
    ['make build && \\\n  npm run deploy', false, false],
    ['npm run \\\n  build', false, true],
    ['bun <<EOF\nconsole.log(1)\nEOF', true, false],
    ['npm run --silent build --if-present', false, true],
    ['npm run deploy > deploy.log', false, false],
    ['npm run build || true', false, true],
    ['npm run deploy || true', false, false],
    ['npm run build || timeout 3600 make', false, false],
    ['echo yes | env npm run deploy', false, false],
    ['npm run --silent deploy', false, false],
    ['npm --loglevel warn run deploy', false, false],
    ['npm --loglevel warn run build', false, true],
    ['bun deploy', false, false],
    ['bun -e "run()"', true, false],
    ['pnpm -r run build', false, false],
    ['yarn workspace api run build', false, false],
    ['npm --prefix "$PWD/api" run build', false, false],
    ['npm run deploy --if-present', false, false],
  ]) {
    const { facts } = pi.captureObservationsForEvent({ cwd, tool: 'bash', eventType: 'tool_call', command });
    assert.deepEqual([facts.unlimited_test_run, facts.unlimited_command], [check, other], command);
  }
});

// node --test --test-name-pattern='package location' test/test-runs.test.mjs
test('an uncertain package location or unreadable manifest cannot authorize a timer', (t) => {
  const cwd = repo(t, { deploy: 'npm run migrate', build: 'node build.mjs' });
  const dir = join(cwd, 'app');
  mkdirSync(dir);
  const timed = command => {
    const { facts } = pi.captureObservationsForEvent({ cwd, tool: 'bash', eventType: 'tool_call', command });
    return facts.unlimited_command || facts.unlimited_test_run;
  };
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    scripts: { deploy: 'node deploy.mjs', prepack: 'timeout 3600 make' },
  }));
  assert.equal(timed('npm pack'), true);
  assert.equal(timed('npm pack ./app'), false);
  assert.equal(timed('npm publish ./app'), false);
  assert.equal(timed('cd app && npm run deploy'), true);
  assert.equal(timed('cd app || npm run deploy'), false);
  assert.equal(timed('cd app && npm install'), true);
  assert.equal(timed('pnpm install'), true);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { postinstall: 'prisma migrate deploy' } }));
  writeFileSync(join(cwd, 'pnpm-workspace.yaml'), 'packages: [app]\n');
  assert.equal(timed('pnpm install'), false);
  assert.equal(timed('corepack pnpm i'), false);
  assert.equal(timed('npm install'), true);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({
    workspaces: ['app'], scripts: { postinstall: 'prisma migrate deploy', deploy: 'node deploy.mjs' },
  }));
  assert.equal(timed('cd app && npm install'), false);
  assert.equal(timed('cd app && npm ci'), false);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'app', scripts: { deploy: 'prisma migrate deploy' } }));
  assert.equal(timed('npm_config_workspaces=true npm run deploy'), false);
  assert.equal(timed('NPM_CONFIG_WORKSPACE=app npm run deploy'), false);
  assert.equal(timed('CI=1 npm run deploy'), true);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    scripts: { build: 'prisma migrate deploy' }, padding: 'x'.repeat(1024 * 1024),
  }));
  assert.equal(timed('cd app && npm run build'), false);
});

// node --test --test-name-pattern='implicit npm' test/test-runs.test.mjs
test('implicit npm commands respect lifecycle migrations and deadlines', (t) => {
  const cwd = repo(t, {
    prestart: 'prisma migrate deploy', prepack: 'timeout 3600 make', postversion: 'npm run cleanup',
    cleanup: 'mix ecto.rollback', preenv: 'timeout 3600 make',
  });
  writeFileSync(join(cwd, 'server.js'), '');
  for (const command of ['npm run start', 'npm run restart', 'npm run env', 'npm pack', 'npm publish', 'npm version patch']) {
    const { facts } = pi.captureObservationsForEvent({ cwd, tool: 'bash', eventType: 'tool_call', command });
    assert.deepEqual([facts.unlimited_test_run, facts.unlimited_command], [false, false], command);
  }
});

// node --test --test-name-pattern='package script limits' test/test-runs.test.mjs
test('respects package script limits and migrations before timing the whole command', (t) => {
  const cwd = repo(t, {
    test: 'npm run suite', suite: 'timeout 1200 node --test',
    check: 'npm run migrate && node --test',
    'test:ci': 'cross-env CI=1 timeout 3600 node --test',
    tsc: 'timeout 3600 tsc --noEmit', 'vue-tsc': 'npm run setup-db',
    deploy: 'cross-env NODE_ENV=production npm run setup-db',
    build: 'cross-env-shell CI=1 "timeout 3600 make"',
    start: 'node server.mjs', prestart: 'npm run setup-db', postinstall: 'npm run setup-db',
    prelint: 'npm run setup-db', 'setup-db': 'npx prisma migrate deploy', lint: 'eslint .',
    'test:report': 'timeout 1200 node --test > results.tap',
    'pretest:log': 'npm run setup-db > setup.log', 'test:log': 'node --test',
    'test:db': 'node --test', 'posttest:db': 'npm run teardown', teardown: 'mix ecto.rollback',
    typecheck: 'tsc --noEmit',
  });
  for (const [command, expected] of [
    ['npm test', false], ['npm run check', false], ['npm run lint', false],
    ['corepack yarn tsc', false], ['yarn vue-tsc', false],
    ['npm run test:ci', false], ['npm run deploy', false], ['npm run build', false],
    ['npm start', false], ['npm ci', false], ['npm install', false], ['yarn', false],
    ['npm clean-install', false], ['npm ic', false], ['npm clean-install-test', false],
    ['npm run test:report', false], ['npm run test:log', false],
    ['npm run test:db', false], ['npm run typecheck', true],
  ]) {
    const { facts } = pi.captureObservationsForEvent({ cwd, tool: 'bash', eventType: 'tool_call', command });
    assert.equal(facts.unlimited_test_run, expected, command);
    assert.equal(facts.unlimited_command, false, command);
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

// Runs Pi's own `powershell` tool with the shell process replaced, so results have Pi's real shape.
async function powerShellFor(t) {
  const cwd = repo(t, { test: 'node --test', deploy: 'prisma migrate deploy', slow: 'timeout 3600 make' });
  const { piAgent } = await loadHostPi();
  const { engine, controller } = controllerFor(cwd);
  let call = 0;
  const run = async (command, { output = PASSED, exitCode = 0, timeout, stop = false } = {}) => {
    const event = { toolName: 'powershell', toolCallId: `ps-${++call}`, input: { command, ...(timeout && { timeout }) } };
    await controller.onToolCall(event);
    const tool = piAgent.createPowerShellToolDefinition(cwd, {
      operations: {
        async exec(_command, _cwd, options) {
          options.onData(Buffer.from(output));
          if (stop) throw new Error(`timeout:${options.timeout}`);
          return { exitCode };
        },
      },
    });
    const result = await tool.execute(event.toolCallId, event.input).catch((error) => ({
      content: [{ type: 'text', text: error.message }], isError: true,
    }));
    const changed = await controller.onToolResult({ ...event, isError: false, ...result });
    return {
      timeout: event.input.timeout,
      text: (changed ?? result).content.map((block) => block.text).join('\n'),
      event: controller.getEmittedEvents().findLast(({ type }) => type === 'tool_result'),
    };
  };
  return { engine, controller, run };
}

// node --test --test-name-pattern='Windows runners' test/test-runs.test.mjs
test('Windows runners share regression history without changing selectors', () => {
  const pass = ['✔ login (1ms)', 'npx jest -t npm'];
  const fail = ['✖ login (1ms)', 'npx.cmd jest.cmd -t npm'];
  const other = ['✖ login (1ms)', 'npx.cmd jest.cmd -t npm.cmd'];
  assert.equal(regressed(pass, fail, fail), 'login');
  assert.equal(regressed(pass, other, other), false);
  const upper = ['✖ login (1ms)', 'NPX.CMD JEST.CMD -t npm'];
  assert.equal(regressed(['✔ login (1ms)', 'NPX JEST -t npm'], upper, upper), 'login');
  assert.equal(regressed(['✔ login (1ms)', 'NPX JEST -t NPM'], upper, upper), false);
  const compiler = ['✖ build (1ms)', 'pnpm.cmd exec tsc.cmd --noEmit'];
  assert.equal(regressed(['✔ build (1ms)', 'pnpm exec tsc --noEmit'], compiler, compiler), 'build');
});

// node --test --test-name-pattern='Yarn and pnpm compiler' test/test-runs.test.mjs
test('Yarn and pnpm compiler shortcuts inspect a shadowing script before granting evidence', (t) => {
  const cwd = repo(t, { tsc: 'echo skipped', 'vue-tsc': 'vue-tsc.cmd --noEmit' });
  const checks = command => Boolean(analyzeVerificationCommand(command, { cwd })?.isTypecheck);
  assert.equal(checks('yarn.cmd tsc'), false);
  assert.equal(checks('yarn.cmd vue-tsc'), true);
  assert.equal(checks('pnpm tsc --noEmit'), false);
  assert.equal(checks('pnpm vue-tsc'), true);
  assert.equal(checks('OPT=--version && pnpm vue-tsc "$OPT"'), false);
  assert.equal(checks("OPTS='silent -r' && pnpm --reporter=$OPTS vue-tsc --noEmit"), false);
  assert.equal(checks('OPT=--version && npm run -s vue-tsc -- "$OPT"'), false);
  mkdirSync(join(cwd, 'app'));
  writeFileSync(join(cwd, 'app/package.json'), JSON.stringify({ scripts: { tsc: 'tsc --noEmit' } }));
  assert.equal(checks('npm --prefix app run -s tsc'), true);
  mkdirSync(join(cwd, '[app]'));
  writeFileSync(join(cwd, '[app]/package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }));
  assert.equal(checks("npm --prefix '[app]' run typecheck"), true);
  assert.equal(checks("pnpm -C '[app]' exec tsc --noEmit"), true);
  for (const command of [
    "pnpm -C '[app]' exec tsc --noEmit src/*.ts",
    "npm -s --prefix '[app]' run typecheck -- src/*.ts tests/*.ts tools/*.ts",
  ]) {
    assert.equal(checks(command), true, command);
    assert.equal(pi.captureObservationsForEvent({ cwd, command, tool: 'bash', eventType: 'tool_call' })
      .facts.unlimited_test_run, true, command);
  }
  assert.equal(checks('npm --prefix [app] run typecheck'), false);
  assert.equal(checks('pnpm -C [app] exec tsc --noEmit'), false);
  assert.equal(checks('pnpm -C [app] exec tsc --noEmit src/*.ts'), false);
  for (const dir of ['$app', '~shared', '${app}']) {
    mkdirSync(join(cwd, dir));
    writeFileSync(join(cwd, dir, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }));
  }
  assert.equal(checks("npm --prefix '$app' run typecheck"), true);
  assert.equal(checks("pnpm -C '$app' exec tsc --noEmit"), true);
  assert.equal(checks("npm --prefix '~shared' run typecheck"), true);
  assert.equal(checks('npm --prefix "$app" run typecheck'), false);
  assert.equal(checks("npm --prefix '${app}' run typecheck"), false);
  assert.equal(pi.captureObservationsForEvent({
    cwd, command: "cd '$app' && npm exec -- tsc --noEmit", tool: 'bash', eventType: 'tool_call',
  }).facts.unlimited_test_run, true);
  assert.equal(checks('DIR=app && cd ./$DIR && pnpm vue-tsc'), false);
  assert.equal(checks('cd app* && pnpm vue-tsc'), false);
  assert.equal(checks('pushd app && pnpm vue-tsc'), false);
  assert.equal(checks('popd && npm run -s vue-tsc'), false);
  assert.equal(checks("OPTS='ok echo' && env FLAG=$OPTS npm exec -- tsc --noEmit"), false);
  assert.equal(checks('DIR=app && cd ./$DIR && npm run -s vue-tsc'), false);
  assert.equal(checks('npm --prefix app --prefix . run -s tsc'), false);
  assert.equal(checks('npm --prefix app --prefix= run -s tsc'), false);
  for (const command of ['pnpm -r vue-tsc', 'pnpm -F=app vue-tsc', 'pnpm --dir=app vue-tsc']) {
    assert.equal(checks(command), false, command);
  }
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { tsc: 'yarn tsc' } }));
  assert.equal(checks('yarn tsc'), false);
  assert.equal(checks('yarn.cmd vue-tsc'), true);
  writeFileSync(join(cwd, 'app/package.json'), JSON.stringify({ scripts: { 'vue-tsc': 'echo skipped' }, pad: 'x'.repeat(1024 * 1024) }));
  assert.equal(checks('cd app && yarn.cmd vue-tsc'), false);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ bin: { tsc: './tools/noop' } }));
  assert.equal(checks('npm exec -- tsc --noEmit'), false);
  assert.equal(checks('npm exec -- vue-tsc --noEmit'), true);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ bin: { 'tools:tsc': './tools/noop' } }));
  assert.equal(checks('npm exec -- tsc --noEmit'), false);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: '@local/vue-tsc', bin: './tools/noop' }));
  assert.equal(checks('npm x -- vue-tsc --noEmit'), false);
  mkdirSync(join(cwd, 'web/packages/app'), { recursive: true });
  writeFileSync(join(cwd, 'web/packages/app/package.json'), '{}');
  writeFileSync(join(cwd, 'web/package.json'), JSON.stringify({
    workspaces: ['packages/*'], bin: { '@scope/tsc': './tools/noop' },
  }));
  assert.equal(checks('cd web/packages/app && npm exec -- tsc --noEmit'), false);
  writeFileSync(join(cwd, 'web/packages/app/package.json'), JSON.stringify({ workspaces: ['plugins/*'] }));
  assert.equal(checks('cd web/packages/app && npm exec -- tsc --noEmit'), false);
  writeFileSync(join(cwd, 'web/package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
  writeFileSync(join(cwd, 'web/packages/app/package.json'), JSON.stringify({ bin: { tsc: './noop' } }));
  assert.equal(checks('cd web && npm --prefix packages/app exec -- tsc --noEmit'), false);
});

// node --test --test-name-pattern='local Windows' test/test-runs.test.mjs
test('local Windows launchers and shadowed package scripts cannot verify a project', (t) => {
  const cwd = repo(t, { typecheck: 'tsc --noEmit' });
  const app = join(cwd, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    scripts: { typecheck: 'echo skipped' }, pad: 'x'.repeat(1024 * 1024),
  }));
  const path = file => join(app, file).replaceAll('\\', '/');
  for (const command of [
    'npm.cmd run typecheck', `${path('tsc.cmd')} --noEmit`,
    `${path('env')} tsc.cmd --noEmit`, `npx.cmd ${path('tsc.cmd')} --noEmit`,
  ]) assert.notEqual(analyzeVerificationCommand(`cd app && ${command}`, { cwd })?.isTypecheck, true, command);
  assert.equal(pi.isMixCheck(`${path('mix.bat')} test`, app), false);
});

// node --test --test-name-pattern='Mix check can set' test/test-runs.test.mjs
test('a Mix check can set Mix options, merge stderr and follow another check', () => {
  for (const command of [
    'MIX_ENV=test MIX_OFFLINE=true mix test', 'MIX_OFFLINE=true MIX_ENV=test mix test 2>&1',
    'MIX_DEPS_PATH=/cache/deps MIX_BUILD_PATH=_build/test mix compile --no-deps-check',
    'mix compile --warnings-as-errors && MIX_ENV=test mix test 2>&1',
  ]) assert.equal(pi.isMixCheck(command), true, command);
  for (const command of [
    'MIX_EXS=other.exs mix test', 'PATH=/tmp mix test', 'MIX_ENV=test', 'mix compile; mix test',
    'mix compile && mix test | tail', 'mix compile || mix test', 'mix test & mix compile', 'mix test > out.log',
    'mix test && true', 'cd ../other && mix test', 'mix compile && mix test --no-compile', 'mix compile && ./mix test',
  ]) assert.equal(pi.isMixCheck(command), false, command);
});

// node --test --test-name-pattern='wrapped Mix' test/test-runs.test.mjs
test('a wrapped Mix launcher needs an unmasked exit status', () => {
  assert.equal(pi.isMixCheck('env MIX_ENV=test timeout 60 mix.bat test'), true);
  assert.equal(pi.isMixCheck('timeout --help 60 mix.bat test'), false);
  assert.equal(pi.isMixCheck('mix.bat test | tail'), false);
  assert.equal(pi.isMixCheck('mix.ps1 test'), false);
  const command = 'mix.bat test --no-compile';
  assert.equal(pi.isMixCheck(command), false);
  assert.equal(extractTestRunObservation({ command, exitCode: 1 })?.passed, false);
  assert.equal(pi.isMixCheck('./mix test'), false);
  assert.equal(pi.isMixCheck('./env mix.bat test'), false);
  assert.equal(pi.isMixCheck('./src/../timeout 60 mix test'), false);
  assert.equal(pi.isMixCheck('env MIX_ENV=test ./src/../mix.bat test'), false);
  for (const command of [
    'mix.bat compile --list', 'timeout 60 mix.bat compile --no-compile', 'mix.bat compile --return-errors',
    'mix.bat test --dry-run --no-compile', 'mix.bat test --profile-require time', 'mix.bat test --exit-status 0',
  ]) {
    assert.equal(pi.isMixCheck(command), false, command);
    assert.equal(extractTestRunObservation({ command, exitCode: 0 }), null, command);
  }
});

// node --test --test-name-pattern='compiler help' test/test-runs.test.mjs
test('Windows compiler help, dry runs and unread response files cannot verify a project', (t) => {
  const cwd = repo(t, { typecheck: 'tsc.cmd -b' });
  for (const command of [
    'npx.cmd tsc --all', 'tsc.cmd -?', 'tsc.cmd -help', 'tsc.cmd @args.txt', 'tsc --types @scope/test @args.txt',
    'tsc.cmd -b -d', 'npm.cmd run typecheck -- -d',
  ]) assert.notEqual(analyzeVerificationCommand(command, { cwd })?.isTypecheck, true, command);
  assert.equal(analyzeVerificationCommand('tsc.cmd -d', { cwd })?.isTypecheck, true);
  assert.equal(analyzeVerificationCommand('tsc --types @playwright/test', { cwd })?.isTypecheck, true);
  assert.equal(analyzeVerificationCommand('tsc -p @scope/app', { cwd })?.isTypecheck, true);
});

// node --test --test-name-pattern='empty compiler lists' test/test-runs.test.mjs
test('empty compiler lists preserve later flags and only the last project option takes effect', t => {
  const cwd = repo(t, { typecheck: 'tsc --types --showConfig', build: 'tsc -P .' });
  const read = command => analyzeVerificationCommand(command, { cwd });
  assert.equal(read('npm.cmd run typecheck')?.isTypecheck, false);
  assert.notEqual(read('tsc.cmd --typeRoots --noCheck')?.isTypecheck, true);
  for (const command of ['tsc.cmd --types -p packages/other', 'npm.cmd run build -- -p packages/other']) {
    assert.deepEqual(read(command).tsTypecheckSegments[0].projectArgs, ['packages/other']);
  }
  assert.deepEqual(read('tsc.cmd -b . packages/other').tsTypecheckSegments[0].projectArgs, ['.', 'packages/other']);
});

// node --test --test-name-pattern='forwarded Windows' test/test-runs.test.mjs
test('a forwarded Windows compiler is recognized only in the executable position', t => {
  const cwd = repo(t, { check: 'npx --no-install', build: 'pnpm exec' });
  for (const script of ['check', 'build']) {
    const read = args => analyzeVerificationCommand(`npm.cmd run ${script} -- ${args}`, { cwd })?.isTypecheck;
    assert.equal(read('tsc --noEmit'), true);
    assert.equal(read('tsc.cmd --noEmit'), true);
    assert.notEqual(read('./tsc.cmd --noEmit'), true);
    assert.notEqual(read('eslint tsc.cmd'), true);
  }
});

// node --test --test-name-pattern='recursive pnpm suites' test/test-runs.test.mjs
test('recursive pnpm suites retain failures without trusting root scripts or the last summary', t => {
  const cwd = repo(t, { test: 'tsc --noEmit', 'test:unit': 'vitest' });
  for (const command of [
    'pnpm -r test', 'pnpm --recursive run test', 'pnpm -r --no-bail test',
    'pnpm -r --parallel run test', 'pnpm --workspace-root run test', 'pnpm -r run test:unit',
  ]) {
    assert.equal(analyzeVerificationCommand(command, { cwd }).isTypecheck, false);
    assert.equal(extractTestRunObservation({ command, cwd, exitCode: 1 }).passed, false);
    assert.equal(extractTestRunObservation({ command: command + ' | tail', cwd, exitCode: 0, outputText: PASSED }).passed, null);
  }
});

// node --test --test-name-pattern='Windows package options' test/test-runs.test.mjs
test('Windows package options cannot give compiler credit for an unexecuted root script', t => {
  const cwd = repo(t, { typecheck: 'tsc -b', test: 'tsc --noEmit', deploy: 'echo skipped' });
  for (const command of [
    'npm --script-shell /bin/echo run typecheck', 'npm.cmd run typecheck --script-shell=/bin/echo',
    'npm.cmd --script-shel=/bin/echo test', 'npx.cmd --script-shel=/bin/echo tsc',
    'npm.cmd run typecheck --prefi=app',
    'npx.cmd --shell /bin/echo tsc', 'env.exe NPM_CONFIG_SCRIPT_SHELL=/bin/echo npx.cmd tsc',
    'npm.cmd --cache test run deploy', 'npm.cmd --unknown test run deploy',
    'npm -- exec tsc -p packages/other', 'npm -- x tsc -p packages/other',
    'npm exec --loglevel -- tsc -p packages/other', 'npm --loglevel -- exec tsc -p packages/other',
    'npm --prefix -- exec tsc -p packages/other', 'npm -C -- x tsc -p packages/other',
    'npm exec --loglevel --- tsc -p packages/other',
    'npm exec --loglevel=-- tsc -p packages/other', 'npm --loglevel=-- x tsc -p packages/other',
    'npm exec --yes=--usage -- tsc --noEmit',
    'OPT=--usage && npm exec tsc "$OPT" -- --noEmit',
    "npm exec -- tsc $'--version'", 'npm exec -- tsc $"--version"',
    'LEVEL=-- && npm exec --loglevel "$LEVEL" tsc -p packages/other',
    'npm exec --yes=noop -- tsc --noEmit', 'npm x --silent=noop -- tsc --noEmit',
    'npm --no-audit=noop exec -- tsc --noEmit',
    'DIR=app && npm --prefix "$DIR" run -s typecheck', 'DIR=app && pnpm -C "$DIR" run -s typecheck',
    'DIR=app && yarn --cwd "$DIR" run -s typecheck',
    'npx.cmd --logs-dir logs/tsc.cmd node -e "process.exit(0)"', 'npx.cmd --unknown tsc eslint .',
    'npx.cmd -H tsc', 'npx.cmd -? tsc', 'npm.cmd test -H',
    'npm.cmd --usage run typecheck', 'npm.cmd --versions run typecheck',
    'npm.cmd -usage=true test', 'npm.cmd --usag=true test',
    'npx.cmd --usage tsc', 'npx.cmd --versions tsc',
    'env.exe NPM_CONFIG_USAGE=true npm.cmd run typecheck', 'env.exe NPM_CONFIG_USAGE=true npx.cmd tsc',
    'npx.cmd --cache .cache/tsc eslint .', 'npx.cmd --userconfig configs/tsc.cmd eslint .',
  ]) {
    assert.equal(extractTestRunObservation({ command, cwd, exitCode: 0 }), null, command);
  }
  for (const command of ['npx.cmd jest -t --usage', 'npx.cmd jest -t --shell', 'npx.cmd --no -- jest']) {
    assert.equal(analyzeVerificationCommand(command, { cwd })?.isTestRun, true, command);
  }
  for (const command of [
    'env.exe npm_config_usage=false npx.cmd --cache .cache --userconfig .npmrc tsc.cmd --noEmit',
    'npx.cmd -y --logs-dir logs tsc --noEmit', 'npm.cmd --cache test run typecheck',
    'npx --no -- tsc --noEmit', 'npx.cmd --no -- tsc.cmd --noEmit',
  ]) assert.equal(analyzeVerificationCommand(command, { cwd })?.isTypecheck, true, command);
  const selected = powerShellToPosix('env.exe NPM_CONFIG_WORKSPACE=app npm.cmd run typecheck');
  assert.equal(analyzeVerificationCommand(selected, { cwd })?.isTypecheck, false);
  for (const command of [
    'env.exe NPM_CONFIG_WORKSPACE=false npm.cmd run typecheck',
    'npm.cmd run typecheck --no-workspaces=false',
    'npm.cmd --no-workspaces --workspace app run typecheck',
  ]) assert.notEqual(analyzeVerificationCommand(command, { cwd })?.isTypecheck, true, command);
  const forwarded = analyzeVerificationCommand('npm.cmd run typecheck -- --locale en packages/other --generateTrace .', { cwd });
  assert.deepEqual(forwarded.tsTypecheckSegments[0].projectArgs, ['packages/other']);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: {
    typecheck: 'tsc -b packages/other && echo done',
    other: 'tsc -b packages/other',
    trace: 'tsc -b packages/other --generateTrace',
    build: 'echo start && tsc -b',
  } }));
  for (const script of ['typecheck', 'trace']) {
    const run = analyzeVerificationCommand(`npm.cmd run ${script} -- .`, { cwd });
    assert.deepEqual(run.tsTypecheckSegments[0].projectArgs, ['packages/other']);
  }
  const targets = args => analyzeVerificationCommand(`npm.cmd run other ${args}`, { cwd })?.tsTypecheckSegments[0]?.projectArgs;
  assert.deepEqual(targets('--cache .'), ['packages/other']);
  assert.deepEqual(targets('-- .'), ['packages/other', '.']);
  assert.equal(targets('--unknown .'), undefined);
  const build = analyzeVerificationCommand('npm.cmd run build -- packages/other', { cwd });
  assert.deepEqual(build.tsTypecheckSegments[0].projectArgs, ['packages/other']);
});

// node --test --test-name-pattern='Windows file names' test/test-runs.test.mjs
test('Windows file names of known tools read like the plain names', (t) => {
  const cwd = repo(t, { typecheck: 'tsc --noEmit', test: 'node --test', build: 'node build.mjs', deploy: 'prisma migrate deploy' });
  mkdirSync(join(cwd, 'npm.cmd'));
  const read = (command) => {
    const analysis = pi.analyzeVerificationCommand(command, { cwd });
    const { facts } = pi.captureObservationsForEvent({ cwd, tool: 'bash', eventType: 'tool_call', command });
    const limit = facts.unlimited_test_run ? 600 : facts.unlimited_command ? 1800 : null;
    return [analysis?.isTypecheck ? 'types' : analysis ? 'test' : null, limit];
  };
  for (const [command, check, limit] of [
    ['npm.cmd run typecheck', 'types', 600],
    ['NPM.CMD run typecheck', 'types', 600],
    ['npx.ps1 tsc --noEmit', 'types', 600],
    ['CI=1 LOG_DIR="$PWD/logs" npx tsc --noEmit', 'types', 600],
    ['env LOG_DIR="$PWD/logs" npx tsc --noEmit', 'types', 600],
    ['time env LOG_DIR="$PWD/logs" npx tsc --noEmit', 'types', 600],
    ['timeout 600 env LOG_DIR="$PWD/logs" npx tsc --noEmit', 'types', null],
    ['npx tsc --noEmit src/*.ts', 'types', 600],
    ['npx tsc --noEmit -p "$PWD"', 'types', 600],
    ['npx tsc --noEmit "$PWD/src/validate.ts"', 'types', 600],
    ['npx tsc -b "$PWD"', 'types', 600],
    ['npx tsc --noEmit --typeRoots "$PWD/node_modules/@types"', 'types', 600],
    ['node_modules/.bin/tsc.cmd --noEmit', 'types', 600],
    ['node_modules/.bin/tsc.exe --noEmit', 'types', 600],
    ["tsc --noEmit 'src/routes/[id]/page.ts'", 'types', 600],
    ["tsc --noEmit 'src/routes/$id.ts'", 'types', 600],
    ['tsc --noEmit src/routes/\\$id.ts', 'types', 600],
    ["tsc -p 'packages/[admin]'", 'types', 600],
    ['pnpm.cmd exec tsc.cmd --noEmit', 'types', 600],
    ['pnpm tsc --noEmit', 'types', 600],
    ['pnpm -s vue-tsc --noEmit', 'types', 600],
    ['pnpm --reporter=append-only test', 'test', 600],
    ['pnpm --reporter=silent exec tsc --noEmit', 'types', 600],
    ['pnpm --store-dir=.pnpm-store exec tsc --noEmit', 'types', 600],
    ['pnpm --store-dir="./cache dir" exec tsc --noEmit', 'types', 600],
    ['pnpm --store-dir="$HOME/.pnpm-store" exec tsc --noEmit', 'types', 600],
    ['pnpm --store-dir "$HOME/.pnpm-store" exec tsc --noEmit', 'types', 600],
    ['pnpm --store-dir $OPTS exec tsc --noEmit', null, null],
    ['pnpm --store-dir="$HOME/.pnpm-store" exec tsc --noEmit "$PWD/src/validate.ts"', 'types', 600],
    ['pnpm --store-dir "$HOME/.pnpm-store" exec tsc --noEmit "$PWD/src/validate.ts"', 'types', 600],
    ['pnpm --store-dir=$OPTS exec tsc --noEmit', null, null],
    ['pnpm --store-dir .pnpm-store exec tsc --noEmit', 'types', 600],
    ['pnpm --registry=https://registry.npmjs.org/ exec tsc --noEmit', 'types', 600],
    ['pnpm --registry https://registry.npmjs.org/ exec tsc --noEmit', 'types', 600],
    ['pnpm --cache .cache exec tsc --noEmit', 'types', 600],
    ['pnpm --cache=.cache exec tsc --noEmit', 'types', 600],
    ['pnpm --registry=https://registry.npmjs.org/ --recursive exec tsc --noEmit', null, null],
    ['pnpm --offline=true exec tsc --noEmit', 'types', 600],
    ['pnpm --ignore-scripts=true exec tsc --noEmit', 'types', 600],
    ['pnpm --offline=false -r exec tsc --noEmit', null, null],
    ['pnpm --color=always exec tsc --noEmit', 'types', 600],
    ['pnpm --loglevel=warn exec tsc --noEmit', 'types', 600],
    ['pnpm --loglevel warn --no-color exec tsc --noEmit', 'types', 600],
    ['npm --cwd=. run -s typecheck', null, null],
    ['npm exec -- tsc --noEmit', 'types', 600],
    ['npm --prefix exec exec -- tsc --noEmit', 'types', 600],
    ['npm -C x x -- tsc --noEmit', 'types', 600],
    ['npm exec tsc -- --noEmit', 'types', 600],
    ['npm x -- vue-tsc --noEmit', 'types', 600],
    ['npm run -s typecheck', 'types', 600],
    ['npm run -s typecheck -- "$PWD/src/validate.ts"', 'types', 600],
    ['pnpm run typecheck -- "$PWD/src/validate.ts"', 'types', 600],
    ['pnpm run --silent typecheck', 'types', 600],
    ['npm run -s deploy', null, null],
    // These print information, run in other packages or hide the result.
    ['pnpm tsc --help', null, null],
    ['pnpm tsc -b -d', null, 1800],
    ['pnpm -r tsc --noEmit', null, null],
    ['pnpm -r run -s typecheck', 'test', null],
    ['pnpm --recursive exec tsc', null, null],
    ['pnpm --filter app tsc --noEmit', null, null],
    ['pnpm tsc --noEmit || true', null, 1800],
    ['pnpm tsc --noEmit; true', 'test', 600],
    ['npm exec -- tsc --version', null, null],
    ['npm exec -w app -- tsc --noEmit', null, null],
    ['npm exec -- @scope/tsc', null, 1800],
    ['npm x -- ./tools/vue-tsc', null, 1800],
    // Without `--`, npm keeps the compiler's options and tsc reads the path as a source file.
    ['npm exec tsc --noEmit -p tsconfig.json', null, 1800],
    ['env CI=1 npm.cmd test', 'test', 600],
    ['env.exe CI=1 npm.cmd test', 'test', 600],
    ['timeout.exe 60 npm.cmd test', null, null],
    ['timeout 60 npm.cmd test', 'test', null],
    ['mix.bat test', 'test', 600],
    ['mix test --no-compile', 'test', 600],
    ['pytest.exe', 'test', 600],
    ['node.exe -e "run()"', null, 600],
    ['npm.cmd run build', null, 1800],
    // The script runs a migration.
    ['npm.cmd run deploy', null, null],
    ['npm.cmd --yes null run deploy', null, null],
    ['npm.cmd --no-install true run deploy', null, null],
    ['npm.cmd --no-workspaces null run deploy', null, null],
    ['npm.cmd --color always run deploy', null, null],
    ['npm.cmd --prefer-offline true run deploy', null, null],
    ['npm --prefer-online false run deploy', null, null],
    ['npm.cmd --prefer-offline run typecheck', 'types', 600],
    ['npm.cmd --offline false run typecheck', 'types', 600],
    ['npm --no-color run typecheck', 'types', 600],
    ['npm.cmd run typecheck --no-color', 'types', 600],
    ['npm.cmd --no-progress test', 'test', 600],
    ['npm -f test', 'test', 600],
    ['npm --local test', 'test', 600],
    ['npm.cmd --no-global run typecheck', 'types', 600],
    ['npm run typecheck --no-workspaces', 'types', 600],
    ['npm.cmd --workspaces=false run typecheck', 'types', 600],
    ['env.exe NPM_CONFIG_WORKSPACES=false npm.cmd run typecheck', 'types', 600],
    ['npm.cmd --prefi=app run deploy', null, null],
    ['npm.cmd --no-color run build --prefi app', null, null],
    ['npm --include=dev run typecheck', 'types', 600],
    ['npm.cmd ci --omit=dev', null, 1800],
    ['npm ci --strict-peer-deps', null, 1800],
    ['npm.cmd run typecheck --strict-peer-deps', 'types', 600],
    ['npm.cmd --no-bin-links --install-links ci', null, 1800],
    ['npm.cmd --cache=.cache run typecheck', 'types', 600],
    ['npx.cmd --package=typescript tsc.cmd', 'types', 600],
    ['npm.cmd -l -p --no-save run typecheck', 'types', 600],
    ['npx -f tsc --noEmit', 'types', 600],
    ['npx.cmd -f -p typescript tsc.cmd --noEmit', 'types', 600],
    ['npx --no-color -- tsc --noEmit', 'types', 600],
    ['echo yes | npm.cmd run deploy', null, null],
    ['cross-env CI=1 npm.cmd run deploy', null, null],
    ['out=$(npm.cmd run deploy)', null, null],
    ['out=`npm.cmd run deploy`', null, null],
    ['out=`pwsh.exe -File deploy.ps1`', null, null],
    ['timeout.exe 3600 make', null, null],
    ['cross-env CI=1 timeout.exe 3600 make', null, null],
    ['custom-wrapper timeout.exe 3600 make', null, null],
    // These shells run commands that Modulator does not read.
    ['cmd /c "npm run deploy"', null, null],
    ['cmd.exe //c start node server.js', null, null],
    ['pwsh -Command "npm run deploy"', null, null],
    ['out=$(powershell.exe -File deploy.ps1)', null, null],
    // Not a tool: a project script, a folder or an argument.
    ['./build.cmd', null, 1800],
    ['./go.bat test', null, 1800],
    ['./npm.bat test', null, 1800],
    ['./tsc.cmd --noEmit', null, 1800],
    ['././tsc.cmd --noEmit', null, 1800],
    ['./src/../tsc.cmd --noEmit', null, 1800],
    // This launcher hides a failure: it does not return the exit code of `mix`.
    ['mix.ps1 test', null, 1800],
    ['./rollback.cmd', null, null],
    ['cd npm.cmd && npm test', 'test', 600],
    ['npm.cmd/run.sh test', null, 1800],
    ['go build ./cmd', null, 1800],
  ]) assert.deepEqual(read(command), [check, limit], command);
});

// node --test --test-name-pattern='PowerShell command counts' test/test-runs.test.mjs
test('a PowerShell command counts as a passing check only when its result is certain', () => {
  const passed = (command, exitCode = 0) => {
    const readable = powerShellToPosix(command);
    return readable && extractTestRunObservation({ command: readable, exitCode, isError: exitCode > 0 })?.passed;
  };
  for (const command of [
    'npm test', 'npm test 2>&1', 'cd src; npm test', 'cd src && npm test', 'Start-Sleep 1; npm test',
    'env.exe CI=1 tsc.cmd --noEmit',
    String.raw`.\node_modules\.bin\jest`, String.raw`npx vitest run src\a.test.ts`,
  ]) {
    assert.equal(passed(command), true, command);
    assert.equal(passed(command, 1), false, command);
  }
  for (const command of [
    // The exit code belongs to another command.
    'npm test | Select-Object -Last 3', 'npm test | Out-Null', 'npm test; Write-Host done',
    String.raw`npm test -- C:\; echo done`, String.raw`npm test -- "src\"; echo "done"`, 'npm test -- "a”; echo "b"',
    'Exit 0; npm test', 'RETURN; npm test', 'Break; npm test', 'Continue; npm test',
    'cd -Path ..; npm test', 'cd -LiteralPath ..; npx tsc --noEmit', 'cd ..; npm test',
    'cd src*; npm test', 'cd -; npm test', 'cd C:/other; npm test', 'cd src/../../other; npm test',
    'D:; npm test', 'HKLM:; npm test', 'cd../src; npm test', String.raw`Microsoft.PowerShell.Management\Set-Location ..; npm test`,
    String.raw`Get-Item . | Microsoft.PowerShell.Management\Set-Location; npm test`,
    'Get-Item . | Set-Location; npm test', 'Get-Item . | cd; npm test',
    // PowerShell has no `pipefail`, and `set` is Set-Variable.
    'set -o pipefail; npm test | grep ok',
    'npm test; exit $LASTEXITCODE', 'npm test; if ($?) { echo ok }', 'npm test -and $true', 'npm test `; echo ok',
    // A quoted command is only a string, and Start-Process does not wait.
    '"jest"', String.raw`'.\node_modules\.bin\jest'`, 'Start-Process npm test', 'npm test &',
    // The check runs in another directory.
    String.raw`Set-Location ..\other && npm test`, String.raw`CD ..\other && npm test`, 'cd.. && npm test',
    "$env:CI='1'; npm test", 'CI=1 npm test', 'timeout 60 npm test', 'npm test --% | x',
  ]) {
    assert.notEqual(passed(command), true, command);
  }
});

// node --test --test-name-pattern='hides a failure' test/test-runs.test.mjs
test('exit code 0 of plain mix in PowerShell hides a failure', () => {
  const read = (command, exitCode = 0, output = '') => readPowerShellResult(powerShellToPosix(command), exitCode, output);
  for (const command of [
    'mix test', 'MIX test', String.raw`C:\elixir\bin\mix test`, 'env.exe MIX_ENV=test mix test',
    'cd app; mix test', 'mix test mix.bat', 'mix.bat compile && mix test | Select-Object -Last 10',
    'echo y | mix test', 'mix test | tail', 'mix test; echo done', 'mix.ps1 test', 'mix test 2>&1',
    'mix test; echo "done"', 'mix test; Write-Host done', 'mix.ps1 test; Write-Host "--- done ---"',
    'mix.bat test | Select-Object -Last 10', 'mix.bat test; echo done',
    'mix.ps1 test "test/app_test.exs";', 'env.exe MIX_ENV="mix.bat" mix test',
  ]) {
    assert.equal(read(command).command, null, command);
    assert.deepEqual(read(command, 1), { command: powerShellToPosix(command), exitCode: 1 }, command);
    assert.equal(read(command, 0, '\x1b[31m2 tests, 1 failure\x1b[0m\r\n').exitCode, 1, command);
  }
  for (const command of [
    'mix.bat test', String.raw`C:\elixir\bin\MIX.BAT test`, 'env.exe MIX_ENV=test mix.bat test',
    'npm test', 'npm run mix', 'mix format; npm test', 'echo y | mix.bat test', 'env.exe NAME="mix" mix.bat test',
    'mix.bat test && echo done',
  ]) assert.deepEqual(read(command), { command: powerShellToPosix(command), exitCode: 0 }, command);
  assert.equal(read('mix test', 0, 'FAILED to connect, retrying\n2 tests, 0 failures').command, null);
  assert.equal(read('mix test', 0, '1 doctest, 3 tests, 1 failure, 1 skipped\n2 tests, 0 failures').exitCode, 1);
  // Only totals attributable to a Mix check can establish a failure.
  for (const command of [
    'mix ecto.migrate', 'mix run -e \'IO.puts("2 tests, 1 failure")\'',
    'echo "2 tests, 1 failure"; mix compile', 'mix format && npm test',
    'mix test; Write-Host "2 tests," "1 failure"', 'mix test; Write-Output done "2 tests, 1 failure"',
    "mix compile; Write-Output 'done','2 tests, 1 failure'",
    'mix run -e \'IO.puts("2 tests, 1 failure")\'; mix compile',
  ]) {
    assert.equal(read(command).command, null);
    assert.deepEqual(read(command, 0, '2 tests, 1 failure'), { command: null, exitCode: 0 });
    assert.deepEqual(read(command, 1), { command, exitCode: 1 });
  }
  assert.deepEqual(read('mix.ps1 test', null, '2 tests, 1 failure'), { command: 'mix.ps1 test', exitCode: 1 });
  assert.deepEqual(read('mix.ps1 test', null), { command: null, exitCode: null });
  assert.deepEqual(readPowerShellResult('mix.ps1 test', null, '', true), { command: 'mix.ps1 test', exitCode: null });
});

// node --test --test-name-pattern='shell rules apply' test/test-runs.test.mjs
test('shell rules apply to commands run through the powershell tool', async (t) => {
  const { engine, controller, run } = await powerShellFor(t);
  const timeoutFor = async (command, timeout) => (await run(command, { timeout })).timeout;
  assert.equal(await timeoutFor('npm test'), 600);
  assert.equal(await timeoutFor('npm test', 1200), 1200);
  assert.equal(await timeoutFor('npm run build'), 1800);
  assert.equal(await timeoutFor('npm.cmd run build'), 1800);
  assert.equal(await timeoutFor('npm.cmd test'), 600);
  assert.equal(await timeoutFor('mix test'), 600);
  assert.equal(await timeoutFor('mix ecto.migrate'), undefined);
  assert.equal(await timeoutFor('npm.cmd run deploy'), undefined);
  assert.equal(await timeoutFor('npm.cmd run slow'), undefined);
  for (const command of [
    String.raw`npx prisma migrate deploy; npm test`, 'npm test; Start-Process node server.js',
    'Start-Job { npm start }; npm test', 'npm test &',
    // Bash limits these two, but Modulator cannot read their PowerShell form.
    'npm run build > build.log', 'npm run build || echo failed',
  ]) assert.equal(await timeoutFor(command), undefined, command);

  const long = await run('npm run build', {
    output: Array.from({ length: 200 }, (_, i) => (i === 100 ? 'Foo.cs(12,5): error CS1002: ; expected' : `step ${i}`)).join('\n'),
    exitCode: 1,
  });
  assert.ok(long.text.split('\n').length < 150, 'long output is shortened');
  assert.match(long.text, /error CS1002/);

  const stopped = await run('npm test', { output: '✔ a', stop: true });
  assert.equal(stopped.event.timed_out, true);

  const command = String.raw`npx jest src\login.test.js`;
  await run(command, { output: '✔ login (1ms)' });
  // `npx.cmd` runs the same check, so its failures count against the earlier pass.
  for (let i = 0; i < 2; i += 1) await run(command.replace('npx', 'npx.cmd'), { output: '✖ login (1ms)', exitCode: 1 });
  const refusedBy = async () => (await controller.onFinishAttempt({ finish_kind: 'completion_tool' })).ruleIds ?? [];
  assert.ok((await refusedBy()).includes('green-checkpoint'));
  await run(command, { output: '✔ login (1ms)' });
  assert.equal((await refusedBy()).includes('green-checkpoint'), false);
  assert.ok(engine.getRecords().some(({ opportunity }) => opportunity.rule_id === 'shell-output-compact'));
});

// node --test --test-name-pattern='belongs to the expected command' test/test-runs.test.mjs
test('exit code 0 counts only when it belongs to the expected command', () => {
  for (const [pattern, command] of [
    ['make docs', 'make docs'], ['CI=1 npm test', 'CI=1 npm test'], ['cd app && npm test', 'cd app && npm test'],
    ['npm test*', 'npm test && echo ok'], ['*npm test', 'cd app; npm test'], ['make docs*', 'make docs;'],
    ['*npm test*', 'npm ci || exit 1; npm test'], ['*make docs*', 'server & make docs'],
    ['*make docs*', 'set -o pipefail; make docs | tee log'],
    ['*make docs', 'printf x | make docs'],
    ['cd app && ! make docs', 'cd app && ! make docs'], ['*make docs', '! false && make docs'],
    ['*make docs*', 'set -euo pipefail && make docs | tee log'],
    // The pattern itself contains the operator.
    ['make a && make b*', 'make a && make b -j4'], ['make docs | tee *', 'make docs | tee log'],
    ['npm test || true', 'npm test || true'], ['make a\nmake b', 'make a\nmake b'],
    ['npm test*;', 'npm test;'], [' npm test* && echo ok', ' npm test --all && echo ok'],
    // Operators inside a quoted text, heredoc or substitution do not end the command.
    ['psql *', 'psql <<SQL\nSELECT 1; SELECT 2;\nSQL'], ['make docs*', 'make docs > out.log 2>&1'],
    ['git commit*', 'git commit -m "$(cat <<\'EOF\'\nfix: a; b | c (it\'s)\nEOF\n)"'],
    ['*make docs*', 'cd "$(git rev-parse --show-toplevel || pwd)" && make docs'],
    ['make docs*', 'make docs # all; of them'],
  ]) assert.equal(exitCodeProves(pattern, command), true, command);

  for (const [pattern, command] of [
    ['npm test*', 'npm test || true'], ['npm test*', 'npm test & wait'], ['npm test*', 'npm test &'],
    ['npm test*', 'npm test; true'], ['npm test*', 'npm test\necho done'], ['npm test*', 'npm test | tail -3'],
    ['npm test*', 'npm test > log 2>&1; tail log'], ['npm test*', 'npm test && echo ok || echo failed'],
    ['*npm test*', 'true || npm test'], ['npm run lint*npm test*', 'npm run lint; npm test'],
    ['cd app && npm test*', 'cd app && npm test || true'], ['make a && make b*', 'make a && make b || true'],
    ['make docs | tee *', 'make docs | tee log; true'],
    ['*make docs', 'true || printf x | make docs'], ['*make docs', '! make docs'],
    ['*make docs', '! printf x | make docs'],
    ['*make docs*', 'set -o pipefail; set +o pipefail; make docs | tee log'],
    ['*make docs*', 'true || set -o pipefail; make docs | tee log'],
    ['*make docs*', 'set -o pipefail | cat; make docs | tee log'],
    ['npm test* && echo ok', 'npm test & wait && echo ok'],
    ['npm test* && echo "x;y"', 'npm test; true && echo "x;y"'],
    ['npm test*;', 'npm test || true;'], [' npm test*', ' npm test || true'],
    ['npm test* || echo *', 'npm test || true || echo failed'],
    ['cd app && *make docs', 'cd app && ! make docs'],
    ['*make docs', 'exit 0; make docs'], ['*make docs', 'exec true; make docs'],
    ['*make docs', 'return 0; make docs'], ['cd app*make docs', 'cd app && exit 0 && make docs'],
    ['*npm test*', 'cd "$(git rev-parse --show-toplevel)" && npm test; true'],
    ['*npm test*', '(cd app && npm test) || true'], ['npm test*', 'npm test $(flags) || true'],
    ['psql *', 'psql <<SQL || true\nSELECT 1;\nSQL'], ['psql *', 'psql <<SQL\nSELECT 1;\nSQL\necho done'],
    ['*npm test*', `npm test${'; echo x'.repeat(4000)}`],
  ]) assert.equal(exitCodeProves(pattern, command), false, command.slice(0, 80));
});

// node --test --test-name-pattern='replaced the output' test/test-runs.test.mjs
test('a Pi command satisfies its rule after another extension replaced the output', async (t) => {
  const pack = {
    schema_version: 'pathguided-modulator-rule-pack/v2', pack_id: 'docs-check', layer: 'universal', version: '1.0.0', owner: 'test',
    rules: [{
      id: 'build-docs', pack: 'universal', when: { event: 'tool_result', tool: ['edit'] }, do: { tell: 'Build the docs.' },
      expect: { command: 'make docs*' }, if_ignored: { refuse: 'Build the docs before finishing.' },
    }],
  };
  pack.digest = computePackDigest(pack);
  const cwd = repo(t, {});
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, registry, allowReviewCalls: false });
  const engine = createEngine({ packs: [pack], registry, capabilities: adapter.getCapabilities(), mode: 'active' });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
  // Pi drops `structuredContent`, which holds the exit code, when an extension returns new `content`.
  const bash = (command, text = 'shortened', isError = false) => controller.onToolResult({
    toolName: 'bash', input: { command }, content: [{ type: 'text', text }], details: {}, isError,
  });
  const open = () => engine.getOpenObligations(controller.getEmittedEvents()[0].session_id).length;

  await controller.onToolResult({ toolName: 'edit', input: { path: 'a.md' }, content: [], isError: false });
  await bash('make docs', 'Command exited with code 2', true);
  await bash('make docs', 'Command timed out after 5 seconds', true);
  await bash('make docs || true');
  // A passing test observation for the whole command only verifies the final test.
  await bash('make docs; npm test');
  assert.equal(controller.getEmittedEvents().at(-1).observations.test_runs.at(-1).passed, true);
  assert.equal(open(), 1);
  await bash('make docs');
  assert.equal(open(), 0);
});

// node --test --test-name-pattern='extractTestFileTargets|green-checkpoint' test/test-runs.test.mjs
test('extractTestFileTargets parses explicit file targets and rejects whole-suite or mixed commands', () => {
  assert.deepEqual(extractTestFileTargets('node --test tmp.test.mjs'), ['tmp.test.mjs']);
  assert.deepEqual(extractTestFileTargets('node --test --test-name-pattern=foo test/tmp.test.mjs'), ['test/tmp.test.mjs']);
  assert.deepEqual(extractTestFileTargets('pytest tests/tmp_test.py::test_case'), ['tests/tmp_test.py']);
  assert.deepEqual(extractTestFileTargets('uv run pytest -k foo tests/tmp_test.py'), ['tests/tmp_test.py']);
  assert.deepEqual(extractTestFileTargets('uv run --directory sub pytest tmp_test.py'), ['sub/tmp_test.py']);
  assert.deepEqual(extractTestFileTargets('uv run --project sub pytest tmp_test.py'), ['tmp_test.py']);
  assert.deepEqual(extractTestFileTargets('jest --runTestsByPath tmp.test.js'), ['tmp.test.js']);
  assert.deepEqual(extractTestFileTargets('go test -run TestFoo ./pkg/tmp_test.go'), ['pkg/tmp_test.go']);
  assert.deepEqual(extractTestFileTargets('npx vitest run -c vitest.config.ts src/tmp.test.ts'), ['src/tmp.test.ts']);
  assert.deepEqual(extractTestFileTargets('mix test test/tmp_test.exs:12'), ['test/tmp_test.exs']);
  assert.deepEqual(extractTestFileTargets('cd app && pytest test_tmp.py'), ['app/test_tmp.py']);

  // Whole-suite, directory, package, or mixed commands must return [] (fail closed).
  for (const cmd of [
    'npm test',
    'node --test',
    'pytest',
    'pytest -k foo',
    'pytest tests/',
    'pytest tests/ tmp_test.py',
    'go test ./...',
    'go test ./pkg',
    'cargo test',
    'mix test',
    'node --test test/*.test.mjs',
    'node --test "$DIR/tracked.test.mjs"',
    'node --test scratch.test.mjs | mix test',
    'npm test -- scratch.test.mjs',
    'pnpm run jest scratch.test.js',
    'jest login.test.js',
  ]) {
    assert.deepEqual(extractTestFileTargets(cmd), [], cmd);
  }
});

// node --test --test-name-pattern='green-checkpoint protects' test/test-runs.test.mjs
test('green-checkpoint protects tests tracked at either end of a build in an isolated Git environment', t => {
  const cwd = repo(t, {});
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  writeFileSync(join(cwd, 'old.test.mjs'), '');
  git('add', '.');
  git('commit', '-qm', 'initial');
  const baseRef = git('rev-parse', 'HEAD');
  rmSync(join(cwd, 'old.test.mjs'));
  writeFileSync(join(cwd, 'new.test.mjs'), '');
  git('add', '-A');
  git('commit', '-qm', 'replace test');
  rmSync(join(cwd, 'new.test.mjs'));
  t.after(isolateGitEnv(cwd, { ...process.env }));
  const scratch = 'node --test scratch.test.mjs';
  const commands = ['node --test old.test.mjs', 'node --test new.test.mjs', scratch, scratch + ' new.test.mjs'];
  assert.deepEqual(findRetiredScratchTestChecks({ cwd, commands, baseRef }), [testCheckKey(scratch)]);
  assert.deepEqual(findRetiredScratchTestChecks({ cwd, commands, baseRef: 'missing-ref' }), []);
});

// node --test --test-name-pattern='green-checkpoint retires' test/test-runs.test.mjs
test('green-checkpoint retires deleted ephemeral scratch tests but keeps deleted tracked tests held', async (t) => {
  const cwd = repo(t, { test: 'node --test' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  writeFileSync(join(cwd, 'src.mjs'), 'export const x = 1;\n');
  writeFileSync(join(cwd, 'tracked.test.mjs'), "import test from 'node:test';\ntest('tracked', () => {});\n");
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });

  // Unit check of findRetiredScratchTestChecks before/after deletion.
  writeFileSync(join(cwd, 'scratch.test.mjs'), "import test from 'node:test';\ntest('scratch', () => {});\n");
  assert.deepEqual(
    findRetiredScratchTestChecks({ cwd, commands: ['node --test scratch.test.mjs', 'node --test tracked.test.mjs'] }),
    [],
    'existing files are never retired',
  );
  rmSync(join(cwd, 'scratch.test.mjs'));
  rmSync(join(cwd, 'tracked.test.mjs'));
  assert.deepEqual(
    findRetiredScratchTestChecks({ cwd, commands: ['node --test scratch.test.mjs', 'node --test tracked.test.mjs', 'node --test'] }),
    [testCheckKey('node --test scratch.test.mjs')],
    'only the deleted untracked scratch test is retired, never a tracked HEAD test or whole suite',
  );

  // Restore tracked.test.mjs and verify full green-checkpoint lifecycle through createPiHookController.
  execFileSync('git', ['checkout', '--', 'tracked.test.mjs'], { cwd });

  const registry = createDefaultRegistry();
  const packs = loadBundledPacks({ registry }).packs.map(({ pack }) => pack);
  let revision = 1;
  const runScenario = async ({ fileName, failCount, deleteFile, command = `node --test ${fileName}` }) => {
    const adapter = createPiAdapter({
      cwd,
      registry,
      allowReviewCalls: false,
      reviewRunner: async () => ({ verdict: 'pass', findings: [], summary: 'ok' }),
      mode: 'active',
    });
    const engine = createEngine({ packs, registry, capabilities: adapter.getCapabilities(), mode: 'active' });
    const controller = createPiHookController({ adapter, engine, cwd, role: 'build', disabledRules: ['rothermel-verify'] });
    await controller.onSessionStart({ session_id: `s-${fileName}-${failCount}`, role: 'build', mode: 'active', model: 'deepseek/deepseek-v4.1-flash' }, { cwd });

    let seq = 0;
    const bash = async (passed) => {
      const event = { toolCallId: `c${++seq}`, toolName: 'bash', input: { command } };
      await controller.onToolCall(event);
      await controller.onToolResult({
        ...event,
        isError: !passed,
        details: { exitCode: passed ? 0 : 1 },
        content: [{ type: 'text', text: passed ? '✔ case1 (1ms)\nℹ pass 1\nℹ fail 0' : '✖ case1 (1ms)\nℹ pass 0\nℹ fail 1' }],
      });
    };

    await bash(true);
    // Modify production file so failure is on a new revision.
    writeFileSync(join(cwd, 'src.mjs'), `export const x = ${++revision};\n`);
    for (let i = 0; i < failCount; i += 1) await bash(false);
    if (deleteFile) rmSync(join(cwd, fileName), { force: true });

    const finish = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
    return finish;
  };

  // 1) Ephemeral scratch test fails once, then is deleted -> green-checkpoint retires it (no refusal!).
  writeFileSync(join(cwd, 'tmp_repro.test.mjs'), "import test from 'node:test';\ntest('case1', () => {});\n");
  const singleFailScratch = await runScenario({ fileName: 'tmp_repro.test.mjs', failCount: 1, deleteFile: true });
  assert.equal(singleFailScratch.refused, false, singleFailScratch.reason);

  // 2) Ephemeral scratch test fails twice (arming an open obligation), then is deleted -> retired cleanly!
  writeFileSync(join(cwd, 'tmp_repro2.test.mjs'), "import test from 'node:test';\ntest('case1', () => {});\n");
  const doubleFailScratch = await runScenario({ fileName: 'tmp_repro2.test.mjs', failCount: 2, deleteFile: true });
  assert.equal(doubleFailScratch.refused, false, doubleFailScratch.reason);

  // A filename filter can match a tracked test even when no literal target exists,
  // or when a scratch file with the same name is also selected.
  mkdirSync(join(cwd, 'tests'));
  writeFileSync(join(cwd, 'tests', 'login.test.ts'), '');
  execFileSync('git', ['add', 'tests/login.test.ts'], { cwd });
  execFileSync('git', ['commit', '-qm', 'add login test'], { cwd });
  for (const deleteFile of [false, true]) {
    if (deleteFile) writeFileSync(join(cwd, 'login.test.ts'), '');
    const filtered = await runScenario({
      fileName: 'login.test.ts', command: 'npx vitest run login.test.ts', failCount: 2, deleteFile,
    });
    assert.ok(filtered.ruleIds.includes('green-checkpoint'), filtered.reason);
  }

  // 3) Pre-existing tracked test from HEAD fails, then is deleted -> MUST STILL REFUSE!
  const deletedTracked = await runScenario({ fileName: 'tracked.test.mjs', failCount: 1, deleteFile: true });
  assert.equal(deletedTracked.refused, true, 'deleting a tracked test must never bypass green-checkpoint');
  assert.match(deletedTracked.reason, /tracked\.test\.mjs/);
});
