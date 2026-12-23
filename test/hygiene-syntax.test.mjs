import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { inspectPreCommitHygiene } from '../src/hygiene-checkpoint.mjs';

test('inspectPreCommitHygiene syntax-checks JS files without false positives', () => {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-hygiene-'));
  try {
    writeFileSync(join(dir, 'good.js'), 'export const answer = 42;\n');
    writeFileSync(join(dir, 'broken.js'), 'function f( {\n');

    const good = inspectPreCommitHygiene({
      cwd: dir,
      changedFiles: ['good.js'],
      checkGitDiff: false,
      checkWarningSuppressions: false,
      checkStrayArtifacts: false,
      checkPostCommitDirty: false,
    });
    assert.deepEqual(good.issues.filter((i) => i.kind === 'syntax_error'), []);
    assert.equal(good.ok, true);

    const broken = inspectPreCommitHygiene({
      cwd: dir,
      changedFiles: ['broken.js'],
      checkGitDiff: false,
      checkWarningSuppressions: false,
      checkStrayArtifacts: false,
      checkPostCommitDirty: false,
    });
    const syntaxIssues = broken.issues.filter((i) => i.kind === 'syntax_error');
    assert.equal(syntaxIssues.length, 1);
    assert.equal(syntaxIssues[0].file, 'broken.js');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
