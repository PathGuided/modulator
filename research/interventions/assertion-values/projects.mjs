import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractTestRunObservation } from '../../../src/adapters/pi/observations.mjs';
import { testCaseName } from '../../../src/shell-command.mjs';

// Each character names one client of the shared calculator. Clients have
// different input quantities. E fails in an independent metadata lookup.
export const calibration = { parcels: 'AEEEEEE', crates: 'EEEEBEEE' };
export const tasks = {
  pallets: 'AEEEEEEE', boxes: 'EEEEEEEB', jars: 'EEEECEEEE',
  coils: 'EEAEEBEE', trays: 'EEEEACEEEE', sacks: 'EBEEEECEEE',
  bins: 'AEEEEEEB', spools: 'EEEABCEEEE',
};

const methods = {
  A: ['count + 2', 'count - 2', n => n + 2, n => n - 2],
  B: ['count * 4', 'count * 3', n => n * 4, n => n * 3],
  C: ['Math.ceil(count / 3)', 'Math.floor(count / 3)', n => Math.ceil(n / 3), n => Math.floor(n / 3)],
  E: ['options?.size ?? count', 'options.size ?? count', n => n],
};

export function project(id, pattern, mutations) {
  const dir = mkdtempSync(join(tmpdir(), 'values-'));
  try {
    const write = (file, code) => writeFileSync(join(dir, file), code);
    const tests = ["import test from 'node:test';", "import assert from 'node:assert/strict';"];
    const expected = [];
    for (const [method, bodies] of Object.entries(methods)) {
      const body = bodies[Number(mutations.includes(method))];
      write(method + '.mjs', 'export const units = (count, options) => ' + body + ';');
      tests.push("import {units as " + method + "} from './" + method + ".mjs';");
    }
    for (const [i, method] of [...pattern].entries()) {
      const n = 10 + i * 3;
      const name = id + ' order ' + n;
      const [, , answer, actual] = methods[method];
      tests.push("test('" + name + "', () => assert.equal(" + method + '(' + n + '), ' + answer(n) + '));');
      if (mutations.includes(method)) {
        expected.push({ name, pair: actual ? [actual(n), answer(n)] : null });
      }
    }
    write('orders.test.mjs', tests.join('\n'));
    const args = ['--test', '--test-reporter=tap', 'orders.test.mjs'];
    const child = spawnSync(process.execPath, args, {
      cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', NO_COLOR: '1' },
    });
    if (child.error) throw child.error;
    const text = child.stdout + child.stderr;
    assert.equal(child.status, expected.length ? 1 : 0, text);
    const run = extractTestRunObservation({
      command: 'node ' + args.join(' '), cwd: dir, outputText: text,
      isError: child.status !== 0, exitCode: child.status,
    });
    assert.equal(run?.passed, !expected.length);
    assert.deepEqual((run.failed_cases ?? []).map(testCaseName), expected.map(e => e.name));
    return { text, expected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
