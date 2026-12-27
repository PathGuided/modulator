import assert from 'node:assert/strict';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { calibration } from './cases.mjs';
import { arms, sample } from './probe.mjs';
import { grade, replay, workspace } from './replay.mjs';

assert.equal(grade(2, 2), 'pass');
assert.equal(grade(null, null), 'pass');
for (const [mutant, target, failure] of [
  [1, 2, 'early'], [3, 2, 'late'], [null, 2, 'miss'], [1, null, 'early'],
]) assert.equal(grade(mutant, target), failure);
for (const [id, example] of Object.entries(calibration)) {
  const { switched, target } = await replay(example, arms);
  assert.equal(target, 2);
  assert.equal(switched.native, id === 'clock' ? 2 : null);
  for (const key of ['full', 'status', 'fingerprint']) assert.equal(switched[key], 2);
}
console.log('Two calibration runs, native 1/2. Early, late, missing and spurious switches rejected.');

// A hook can export the caller's index even when Git runs in a different directory.
await workspace(async ({ cwd }) => {
  const index = join(cwd, '.git', 'index');
  const before = readFileSync(index);
  try {
    process.env.GIT_INDEX_FILE = index;
    await assert.rejects(workspace(() => {}), /GIT_INDEX_FILE/);
    assert.deepEqual(readFileSync(index), before);
  } finally {
    delete process.env.GIT_INDEX_FILE;
  }
}, { fixture: 'clock' });

// Refuse partial observations. No budget case contributes to a trial mark.
await workspace(async ({ cwd, base }) => {
  const probe = () => sample('fingerprint', cwd, base, []);
  const path = join(cwd, 'new.js');
  writeFileSync(path, Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.equal(probe(), null);
  unlinkSync(path);
  symlinkSync('src/cart.js', path);
  assert.equal(probe(), null);
  unlinkSync(path);
  for (let i = 0; i < 257; i++) writeFileSync(path + i, '');
  assert.equal(probe(), null);
});
console.log('Oversize, symlink and excess path count each return unknown.');
