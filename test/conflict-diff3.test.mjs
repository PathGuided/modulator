import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildStage1ConflictNote } from '../src/adapters/pi/conflict-diff3.mjs';

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('buildStage1ConflictNote decomposes a real 3-way Git merge conflict into Stage-1 base and branch deltas', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-diff3-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'merge.conflictStyle', 'merge');

  writeFileSync(join(root, 'policy.mjs'), 'export const RULES = [\n  "strict_tls",\n  "legacy_insecure_auth",\n];\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');

  git(root, 'checkout', '-qb', 'incoming');
  writeFileSync(
    join(root, 'policy.mjs'),
    'export const RULES = [\n  "strict_tls",\n  "legacy_insecure_auth",\n  "rate_limit_v2",\n];\n',
  );
  git(root, 'commit', '-qam', 'add rate_limit_v2');

  git(root, 'checkout', '-q', 'main');
  writeFileSync(join(root, 'policy.mjs'), 'export const RULES = [\n  "strict_tls",\n];\n');
  git(root, 'commit', '-qam', 'remove legacy_insecure_auth');

  let merged = true;
  try {
    git(root, 'merge', 'incoming');
  } catch {
    merged = false;
  }
  assert.equal(merged, false, 'expected merge conflict');

  const conflictBody = readFileSync(join(root, 'policy.mjs'), 'utf8');
  const hit = buildStage1ConflictNote(root, 'policy.mjs', conflictBody);
  assert.ok(hit, 'expected Stage-1 diff3 conflict note');
  assert.match(hit.text, /\[diff3-stage1-slice\]/);
  assert.match(hit.text, /- "legacy_insecure_auth",  \[INTENTIONALLY REMOVED ON HEAD/);
  assert.match(hit.text, /\+ "rate_limit_v2",  \[ADDED\/UPDATED ON INCOMING\]/);

  // Non-conflict read must return null
  assert.equal(buildStage1ConflictNote(root, 'policy.mjs', 'export const ok = true;\n'), null);
});
