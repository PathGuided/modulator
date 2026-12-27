import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { changedFiles, worktreeHunks } from '../src/harness/compaction.mjs';

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('changedFiles anchors bounded diff -U1 hunks, untouched sibling exports, and untracked new module contracts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-hunk-anchor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.com');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'src/service.mjs'),
    [
      'export function createOrder(n) {',
      '  return { count: n };',
      '}',
      '',
      'export function cancelOrder(id) {',
      '  return { cancelled: id };',
      '}',
    ].join('\n') + '\n',
  );
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'init');

  // Partially migrate createOrder while leaving cancelOrder untouched, and create a new helper module
  writeFileSync(
    join(root, 'src/service.mjs'),
    [
      'export function createOrder(n) {',
      '  return { count: n, version: 2 };',
      '}',
      '',
      'export function cancelOrder(id) {',
      '  return { cancelled: id };',
      '}',
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(root, 'src/format.mjs'),
    [
      'export function formatReceipt(order) {',
      '  return {',
      '    label: String(order.count),',
      '    v: order.version,',
      '  };',
      '}',
    ].join('\n') + '\n',
  );

  const stat = changedFiles(root, 'HEAD');
  assert.match(stat ?? '', /src\/service\.mjs/);
  const summary = worktreeHunks(root, 'HEAD');
  assert.ok(summary && summary.length <= 2600);
  assert.match(summary, /\[harness\] Worktree diff hunks & untracked module contracts:/);
  assert.match(summary, /\+  return \{ count: n, version: 2 \};/);
  assert.match(summary, /\[untouched exports in src\/service\.mjs: cancelOrder\]/);
  assert.match(summary, /Untracked \(new\) module contracts:/);
  assert.match(summary, /src\/format\.mjs \(new exports & return shape\):/);
  assert.match(summary, /export function formatReceipt\(order\)/);
});
