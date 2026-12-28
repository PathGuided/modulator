import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeTestCommandMasking,
  buildNonVacuousTestNote,
} from '../src/adapters/pi/nonvacuous-test-guard.mjs';

test('buildNonVacuousTestNote flags masked test exit codes and allows pipefail or plain test runs', () => {
  assert.equal(analyzeTestCommandMasking('node --test | tail -n 10').masked, true);
  assert.equal(analyzeTestCommandMasking('npm test || true').masked, true);
  assert.equal(analyzeTestCommandMasking('mix test; echo done').masked, true);
  assert.equal(analyzeTestCommandMasking('set -o pipefail && node --test | tail -n 10').masked, false);
  assert.equal(analyzeTestCommandMasking('node --test test/app.test.mjs').masked, false);
  assert.equal(analyzeTestCommandMasking('cd packages/api; node --test test/app.test.mjs').masked, false);
  assert.equal(
    analyzeTestCommandMasking("node --test test/app.test.mjs && node --input-type=module <<'EOF'\nconst x = 1; console.log(x);\nEOF").masked,
    false,
  );
  assert.equal(
    analyzeTestCommandMasking('node --test test/app.test.mjs && for f in src/*.mjs; do node --check "$f" || exit 1; done').masked,
    false,
  );
  assert.equal(
    analyzeTestCommandMasking("python3 - <<'PY'\nprint('node --test; ok')\nPY").isTestCommand,
    false,
  );

  const maskedHit = buildNonVacuousTestNote('node --test 2>&1 | head -n 5', 'TAP version 13\n');
  assert.ok(maskedHit);
  assert.match(maskedHit.text, /\[modulator: masked-test-exit-code\]/);

  assert.equal(
    buildNonVacuousTestNote('node --test test/app.test.mjs', '✔ works\nℹ tests 1\nℹ pass 1\nℹ fail 0\n'),
    null,
  );
});

// node --test --test-name-pattern='saved in a variable' test/nonvacuous-test-guard.test.mjs
test('a test status saved in a variable is masked only if the command never reports it', () => {
  const masked = (command) => analyzeTestCommandMasking(command).masked;
  assert.equal(masked('node --test > /tmp/t.log 2>&1; code=$?; tail -80 /tmp/t.log; echo EXIT:$code'), false);
  assert.equal(masked('go test ./... > t.log; rc=$?; cat t.log | tail -5; exit "${rc}"'), false);
  assert.equal(masked('cd app;node --test; rc=$?; printf "status=%s" "$rc"'), false);
  assert.equal(masked('npm test\nrc=$?\necho rc=$rc'), false);
  assert.equal(masked('npm test; code=$?; echo done'), true);
  assert.equal(masked('npm test; code=$?; echo $code_dir'), true);
  assert.equal(masked('npm test | tail -5; code=$?; echo $code'), true); // The status of `tail`.
  assert.equal(masked('npm test; echo done; code=$?; echo $code'), true); // The status of `echo`.
});

// node --test --test-name-pattern='immediate status' test/nonvacuous-test-guard.test.mjs
test('an immediate status report must print the runner exit code', () => {
  const masked = (command) => analyzeTestCommandMasking(command).masked;
  assert.equal(masked('node --test > /tmp/t.log 2>&1; echo "EXIT=$?"; tail -12 /tmp/t.log'), false);
  assert.equal(masked('npm test; echo EXIT:$?'), false);
  assert.equal(masked(`npm test; printf 'exit => %s\\n' "$?"`), false);
  assert.equal(masked('npm test | tail -5; echo EXIT:$?'), true); // The status of `tail`.
  assert.equal(masked("npm test; echo 'EXIT=$?'"), true);
  assert.equal(masked('npm test; echo done; echo $?'), true); // The status of `echo`.
  assert.equal(masked('npm test >t.log 2>&1; echo "$?" >status.txt; tail -12 t.log'), true);
  assert.equal(masked('npm test; printf -v status "%s" "$?"'), true);
  assert.equal(masked('npm test; printf "done" "$?"'), true);
});

// node --test --test-name-pattern='wrong or literal' test/nonvacuous-test-guard.test.mjs
test('reporting a wrong or literal status still warns about a masked test failure', () => {
  for (const command of [
    'npm test || true; rc=$?; echo "$rc"',
    'npm test | tee test.log; rc=$?; echo "$rc"',
    'npm test; rc=$?; tail test.log; rc=$?; exit "$rc"',
    "npm test; rc=$?; echo '$rc'",
    'npm test; rc=$?; echo done # exit $rc',
    'npm test; rc=$?; echo done && cat $rc',
    'npm test\nrc=$?\necho done',
  ]) {
    assert.equal(analyzeTestCommandMasking(command).masked, true, command);
  }
});

test('buildNonVacuousTestNote flags explicit vacuous 0-test runs across runners without false positives', () => {
  const nodeZero = buildNonVacuousTestNote(
    'node --test --test-name-pattern="nonexistent"',
    'ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\n',
  );
  assert.ok(nodeZero);
  assert.match(nodeZero.text, /\[modulator: vacuous-test-run \(0 tests executed\)\]/);

  const mixZero = buildNonVacuousTestNote('mix test test/foo_test.exs', '0 tests, 0 failures\n');
  assert.ok(mixZero);
  assert.match(mixZero.text, /vacuous-test-run/);

  const cargoZero = buildNonVacuousTestNote('cargo test foo', 'running 0 tests\ntest result: ok. 0 passed;\n');
  assert.ok(cargoZero);

  // Mixed workspace where one crate has 0 tests and another runs 5 tests must NOT false-trigger
  const cargoMixed = buildNonVacuousTestNote(
    'cargo test',
    'running 0 tests\nrunning 5 tests\ntest a ... ok\n',
  );
  assert.equal(cargoMixed, null);
});

test('go test counts as empty only if no package ran a test', () => {
  const note = (output) => buildNonVacuousTestNote('go test ./...', output);
  const noFiles = '?   \texample.com/app/types\t[no test files]\n';
  assert.equal(note(`ok  \texample.com/app\t4.724s\n${noFiles}`), null);
  assert.equal(note(`${noFiles}ok  \texample.com/app\t(cached)\n`), null);
  assert.ok(note(noFiles));
  assert.ok(note(`ok  \texample.com/app\t0.003s [no tests to run]\n${noFiles}`));
});

// node --test --test-name-pattern='Go filter' test/nonvacuous-test-guard.test.mjs
test('a Go filter warns when no package matches, even if every package has test files', () => {
  const note = (output) => buildNonVacuousTestNote('go test -run TestParse ./...', output);
  const noMatch = 'ok  \texample.com/app\t0.003s [no tests to run]\n';
  assert.match(note(noMatch)?.text ?? '', /vacuous-test-run/);
  assert.ok(note(`${noMatch}ok  \texample.com/lib\t(cached) [no tests to run]\n`));
  assert.equal(note(`ok  \texample.com/lib\t0.002s\n${noMatch}`), null);
});
