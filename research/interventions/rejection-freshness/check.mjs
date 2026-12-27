import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { broken, calibration } from './projects.mjs';
import { replay } from './replay.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'threshold-'));
try {
  const root = join(cwd, 'src');
  mkdirSync(root);
  for (const [expression, bad] of [
    ['count <= 6', false],
    ['count < 6', true],
    ['count <= 7', true],
    ['count === 6', true],
    ['true', true],
  ]) {
    writeFileSync(join(root, 'shipping.mjs'), `export const quote = count => ({ allowed: ${expression}, unit: 'items' });`);
    assert.equal(broken(cwd, 6), bad);
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

const results = [];
for (const id of calibration) results.push(await replay(id));
assert.deepEqual(results.map(r => r.broken), [true, false]);
assert.deepEqual(results.map(r => r.warnings), [
  { stock: false, revision: true, fragment: true, line: true },
  { stock: false, revision: true, fragment: false, line: false },
]);
console.log('Verified four faulty services and both calibration histories.');
