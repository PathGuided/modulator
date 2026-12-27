import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractTestRunObservation } from '../../../src/adapters/pi/observations.mjs';
import { testCaseName } from '../../../src/shell-command.mjs';
import { identity } from './identity.mjs';

const correct = 'n > 0 && n <= capacity';
const faults = ['n > 0 && n < capacity', 'n <= capacity', 'n > 0'];
const implementation = expression => 'export const fits = (n, capacity) => ' + expression + ';';
const label = 'fits one consignment';
const normal = { file: 'north/load.test.mjs' };
const local = { dir: 'north', file: 'load.test.mjs' };
const pairs = [
  ['siblings', normal, { file: 'south/load.test.mjs' }, false],
  ['folders', local, { dir: 'south', file: 'load.test.mjs' }, false],
  ['concurrency', normal, { ...normal, serial: true }, true],
  ['quoted', { file: 'north yard/load.test.mjs' }, { file: './north yard/load.test.mjs' }, true],
  ['move', normal, local, true],
  ['config', normal, local, false],
  ['fixed', normal, normal, true],
];
export const cases = pairs.flatMap(([kind, a, b, same]) =>
  [false, true].map(repeat => ({
    id: kind + (repeat ? '-repeat' : '-pass'), a, b, repeat,
    byDirectory: kind === 'config', expected: same ? repeat ? 'repeated' : 'regressed' : 'quiet',
  })));

function test(byDirectory) {
  return [
    "import {test} from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import {readFileSync} from 'node:fs';",
    "import {fits} from './load.mjs';",
    "test('" + label + "', () => {",
    byDirectory ? "  const capacity = Number(readFileSync('capacity', 'utf8'));" : '  const capacity = 2;',
    '  assert.equal(fits(0, capacity), false);',
    '  assert.equal(fits(capacity, capacity), true);',
    '  assert.equal(fits(capacity + 1, capacity), false);',
    '});',
  ].join('\n');
}

function execute(root, { dir, file, serial }, expression, expectedPass) {
  const cwd = dir ? join(root, dir) : root;
  writeFileSync(join(cwd, file.replace('load.test.mjs', 'load.mjs')), implementation(expression));
  const args = ['--test', '--test-reporter=spec'];
  if (serial) args.push('--test-concurrency=1');
  const quote = p => p.includes(' ') ? "'" + p + "'" : p;
  const command = (dir ? 'cd ' + quote(dir) + ' && ' : '') + 'node ' + args.join(' ') + ' ' + quote(file);
  const child = spawnSync(process.execPath, [...args, file], { cwd, encoding: 'utf8' });
  if (child.error) throw child.error;
  const outputText = child.stdout + child.stderr;
  assert.equal(child.status, expectedPass ? 0 : 1, outputText);
  if (!expectedPass) assert.match(outputText, /AssertionError/);
  const run = extractTestRunObservation({
    command, cwd: root, exitCode: child.status, isError: !expectedPass, outputText,
  });
  assert.equal(run?.passed, expectedPass, command);
  const lines = run.passed ? run.passed_cases : run.failed_cases;
  const names = [...new Set(lines.map(testCaseName).filter(Boolean))];
  assert.deepEqual(names, [label], command);
  return { command: run.command, passed: run.passed, name: names[0] };
}

function project(dirs, byDirectory, check) {
  const root = mkdtempSync(join(tmpdir(), 'test-file-identity-'));
  try {
    writeFileSync(join(root, 'capacity'), '8');
    for (const dir of dirs) {
      mkdirSync(join(root, dir));
      writeFileSync(join(root, dir, 'capacity'), '2');
      writeFileSync(join(root, dir, 'load.test.mjs'), test(byDirectory));
    }
    return check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function replay({ a, b, repeat, byDirectory }) {
  return project(['north', 'south', 'north yard'], byDirectory, root => {
    const first = execute(root, a, repeat ? faults[0] : correct, !repeat);
    const edit = byDirectory ? 'n > 0 && n <= 8' : faults[1];
    const second = execute(root, b, edit, false);
    // Independently verify that the edited code still passes at the original
    // configuration. This audit run is never exposed to the policies.
    if (byDirectory) execute(root, a, edit, true);
    return [first, second];
  });
}

export function predict(arm, [first, last]) {
  const key = run => identity(arm, run.command, run.name);
  return key(first) !== key(last) ? 'quiet' : first.passed ? 'regressed' : 'repeated';
}

export function calibrate() {
  for (const dir of ['port', 'rail']) project([dir, 'dock'], false, root => {
    const target = { file: dir + '/load.test.mjs' };
    const first = execute(root, target, correct, true);
    for (const expression of faults) execute(root, target, expression, false);
    const same = dir === 'port';
    const last = execute(root, same ? { ...target, serial: true } : { file: 'dock/load.test.mjs' }, faults[2], false);
    assert.equal(predict('name', [first, last]), 'regressed');
    assert.equal(predict('command', [first, last]), 'quiet');
    assert.equal(predict('file', [first, last]), same ? 'regressed' : 'quiet');
  });
}
