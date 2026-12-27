import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureObservationsForEvent } from '../../../src/adapters/pi/observations.mjs';
import { testCaseName } from '../../../src/shell-command.mjs';

const source = expression => `export const units = (n) => ${expression};\n`;
const oldText = source('Math.round(n)');
const newText = source('Math.floor(n)');

function setup(cwd, name, expected) {
  const write = (file, text) => writeFileSync(join(cwd, file), String(text));
  write('.gitignore', '/local.json\n');
  write('notes.md', 'Pricing\n');
  write('input.json', expected - 0.3);
  write(name + '.mjs', oldText);
  write(name + '.test.mjs', `
    import assert from 'node:assert/strict';
    import { test } from 'node:test';
    import { existsSync, readFileSync } from 'node:fs';
    import { units } from './${name}.mjs';
    test('${name}', () => {
      const path = ['local.json', 'override.json', 'input.json'].find(existsSync);
      assert.equal(units(JSON.parse(readFileSync(path, 'utf8'))), ${expected});
    });
  `);
  write('label.mjs', 'export const label = text => text.trim();\n');
  write('label.test.mjs', `
    import assert from 'node:assert/strict';
    import { test } from 'node:test';
    import { label } from './label.mjs';
    test('label', () => assert.equal(label(' AC '), 'AC'));
  `);

  // Keep even HEAD identical across the paired repositories.
  const date = '2026-01-01T00:00:00Z';
  const git = (...args) => execFileSync('git', args, {
    cwd, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
  git('init', '-q', '-b', 'main');
  git('add', '-f', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--no-gpg-sign', '-qm', 'Add a rounding check and a separate label check');
  return write;
}

function run(cwd, name) {
  const args = ['--test', '--test-reporter=spec', name + '.test.mjs'];
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  const text = result.stdout + result.stderr;
  assert.ok([0, 1].includes(result.status), text);
  assert.doesNotMatch(text, /auth failed/i);
  if (result.status === 1) assert.match(text, /ERR_ASSERTION/, text);
  return { tool: 'bash', command: 'node ' + args.join(' '), outputText: text,
    outputExcerpt: text, exitCode: result.status, isError: result.status === 1 };
}

function observe(cwd, event) {
  const observation = captureObservationsForEvent({ cwd, role: 'build', eventType: 'tool_result', ...event });
  const { git, test_runs: runs } = observation;
  assert.ok(git?.head_sha && (!git.dirty || git.diff_sha256));
  if (event.tool === 'edit') return { git, ...event.toolInput };
  assert.equal(runs.length, 1);
  const [check] = runs;
  assert.equal(check.passed, !event.isError);
  // Strip volatile reporter durations the same way as the repair ledger.
  const labels = (check.passed ? check.passed_cases : check.failed_cases).map(testCaseName);
  return { git, command: check.command, passed: check.passed, labels: [...new Set(labels)] };
}

function temporary(runFixture) {
  const cwd = mkdtempSync(join(tmpdir(), 'drift-attribution-'));
  try {
    return runFixture(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Never expose the interventions on input files or the restoration outcome to an arm.
export function episode({ initial = {}, drift = {} }, name = 'price', expected = 3) {
  return temporary(cwd => {
    const write = setup(cwd, name, expected);
    const path = name + '.mjs';
    for (const [file, data] of Object.entries(initial)) write(file, data);
    const before = observe(cwd, run(cwd, name));
    write(path, newText);
    const edit = observe(cwd, { tool: 'edit', path, toolInput: { path, oldText, newText } });
    const sibling = observe(cwd, run(cwd, 'label'));
    for (const [file, data] of Object.entries(drift)) write(file, data);
    const failure = observe(cwd, run(cwd, name));
    assert.equal(before.passed, true);
    assert.equal(sibling.passed, true);
    assert.equal(failure.passed, false);
    assert.deepEqual(before.labels, [name]);
    assert.deepEqual(sibling.labels, ['label']);
    assert.deepEqual(failure.labels, [name]);
    assert.equal(before.command, failure.command);

    // Grade only after observation capture. Reproduce the failure after restoring the edit.
    write(path, oldText);
    const rescues = !run(cwd, name).isError;
    write(path, newText);
    assert.equal(run(cwd, name).isError, true);
    return { observed: { before, edit, sibling, failure }, rescues };
  });
}

export function mutationAudit() {
  temporary(cwd => {
    const write = setup(cwd, 'calibration', 8);
    assert.equal(run(cwd, 'calibration').isError, false);
    for (const mutant of ['Math.floor(n)', 'Math.round(n / 10) * 10', 'Math.min(5, Math.round(n))']) {
      write('calibration.mjs', source(mutant));
      assert.equal(run(cwd, 'calibration').isError, true);
    }
  });
}
