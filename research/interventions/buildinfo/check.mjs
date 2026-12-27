import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { good, bad, grade, probe, compilers } from './probe.mjs';
import { observe, info } from './policy.mjs';

for (const binary of Object.values(compilers)) {
  const rows = [
    probe({ id: 'imports', original: { '.next/types/init.ts': good }, change: { '.next/types/init.ts': bad } }, binary),
    probe({ id: 'startup', original: { '.next/dev/types/base.ts': good }, change: { '.next/static/app.ts': bad } }, binary),
  ];
  assert.deepEqual(rows.map(r => r.broken), [true, false]);
  assert(rows.every(r => r.before && r.after));
  const marks = choose => rows.map(r => grade(choose(r), r.broken)).join('');
  assert.equal(marks(r => r.requests.stock), 'FP');
  assert.equal(marks(r => r.requests.combined), 'PP');
  for (const mutant of [r => r.requests.stock, r => r.requests.always, r => r.requests.siblings, r => !r.requests.listed]) {
    assert(marks(mutant).includes('F'));
  }
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'manifest-check-')));
try {
  const send = (name, version = '5.9.3') =>
    writeFileSync(join(root, info), JSON.stringify({ version, fileNames: [name] }));
  mkdirSync(join(root, 'source'));
  writeFileSync(join(root, 'source/a.ts'), '');
  symlinkSync('source', join(root, 'link'));
  symlinkSync('source/a.ts', join(root, 'alias.ts'));
  for (const path of ['./link/a.ts', './alias.ts', './source/../source/a.ts', '/absolute.ts', '../other.ts']) {
    send(path);
    assert.equal(observe(root), null);
  }
  send('./source/a.ts', 'unknown');
  assert.equal(observe(root), null);
  for (const body of ['{', ' '.repeat(2 * 1024 * 1024 + 1)]) {
    writeFileSync(join(root, info), body);
    assert.equal(observe(root), null);
  }
  rmSync(join(root, info));
  symlinkSync('source/a.ts', join(root, info));
  assert.equal(observe(root), null);
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('Both compilers passed calibration. Stock 1/2, combined 2/2. Four mutants and malformed or unsafe records rejected.');
