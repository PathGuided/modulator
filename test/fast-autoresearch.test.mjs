import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPrepackedReviewDiff, mergeParallelReviewResults } from '../src/adapters/pi/spawn-review.mjs';

test('buildPrepackedReviewDiff prioritizes tracked and untracked production files ahead of tests', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'prepack-rev-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'test'), { recursive: true });
    writeFileSync(join(dir, 'src/core.js'), 'export const x = 1;\n');
    writeFileSync(join(dir, 'test/core.test.js'), 'export const t = 1;\n');
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '--quiet', '-m', 'init'], { cwd: dir });

    writeFileSync(join(dir, 'src/core.js'), 'export const x = 2;\n');
    writeFileSync(join(dir, 'src/new-feature.js'), 'export function run() {\n  return 42;\n}\n');
    writeFileSync(join(dir, 'test/core.test.js'), `// ${'a'.repeat(4000)}\nexport const t = 2;\n`);

    const packed = await buildPrepackedReviewDiff(dir, { maxChars: 2000 });
    assert.match(packed, /src\/core\.js/);
    assert.match(packed, /\+\+\+ new-file: src\/new-feature\.js/);
    assert.match(packed, /2:   return 42;/);
    assert.ok(packed.indexOf('src/new-feature.js') < packed.indexOf('test/core.test.js') || !packed.includes('export const t = 2;'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mergeParallelReviewResults deduplicates overlapping findings, keeps highest severity, and combines parallel usage', () => {
  const resA = {
    verdict: 'needs-fix',
    findings: [
      { severity: 'minor', path: 'src/a.js', line: 40, summary: 'Missing null guard on parser input', evidence: 'line 40' },
      { severity: 'blocking', path: 'src/b.js', line: 12, summary: 'Unchecked object existence before status check', evidence: 'returns 1 instead of 2' },
    ],
    summary: 'Found parser and existence issues',
    injected_bytes: 120,
    usage: { input_tokens: 1000, output_tokens: 400, cache_read_tokens: 5000, cache_write_tokens: 0, spend_usd: 0.02, elapsed_ms: 42000 },
  };
  const resB = {
    verdict: 'needs-fix',
    findings: [
      { severity: 'blocking', path: 'src/a.js', line: 43, summary: 'Missing null guard on parser input', evidence: 'line 43 throws TypeError on empty input', detail: 'full trace' },
      { severity: 'blocking', path: 'src/c.js', line: 88, summary: 'Stale state after reused instance failure', evidence: 'cache not cleared' },
    ],
    summary: 'Found null guard and state reuse issues',
    injected_bytes: 120,
    usage: { input_tokens: 1200, output_tokens: 500, cache_read_tokens: 4000, cache_write_tokens: 0, spend_usd: 0.03, elapsed_ms: 55000 },
  };

  const merged = mergeParallelReviewResults([resA, resB]);
  assert.equal(merged.verdict, 'needs-fix');
  assert.equal(merged.findings.length, 3);
  const aFinding = merged.findings.find((f) => f.path === 'src/a.js');
  assert.equal(aFinding.severity, 'blocking');
  assert.match(aFinding.evidence, /TypeError/);
  assert.equal(merged.usage.input_tokens, 2200);
  assert.equal(merged.usage.output_tokens, 900);
  assert.equal(merged.usage.cache_read_tokens, 9000);
  assert.ok(Math.abs(merged.usage.spend_usd - 0.05) < 1e-9);
  assert.equal(merged.usage.elapsed_ms, 55000);
});

test('parallel review preserves distinct failures reported against nearby lines', () => {
  const first = { severity: 'blocking', path: 'src/store.js', line: 40, summary: 'The store rejects a valid update when a parent exists' };
  const second = { severity: 'blocking', path: 'src/store.js', line: 43, summary: 'The store accepts an invalid update when a sibling exists' };
  const result = mergeParallelReviewResults([
    { verdict: 'needs-fix', findings: [first] },
    { verdict: 'needs-fix', findings: [second] },
  ]);
  assert.deepEqual(result.findings, [first, second]);
});

test('one corroborating report cannot collapse two findings from a single reviewer', () => {
  const first = { severity: 'blocking', path: 'src/store.js', line: 40, summary: 'Missing guard', evidence: 'read path' };
  const second = { ...first, line: 43, evidence: 'write path' };
  const both = { verdict: 'needs-fix', findings: [first, second] };
  for (const finding of [first, second]) {
    const single = { verdict: 'needs-fix', findings: [finding] };
    assert.deepEqual(mergeParallelReviewResults([both, single]).findings, [first, second]);
    const other = finding === first ? second : first;
    assert.deepEqual(mergeParallelReviewResults([single, both]).findings, [finding, other]);
  }
});

test('parallel review prefers exact citations and retains ambiguous matches separately', () => {
  const item = line => ({ severity: 'minor', path: 'src/store.js', line, summary: 'Missing guard' });
  const pair = { verdict: 'needs-fix', findings: [item(10), item(14)] };
  const single = line => ({ verdict: 'needs-fix', findings: [{ ...item(line), severity: 'blocking' }] });
  const exact = mergeParallelReviewResults([pair, single(14)]);
  assert.deepEqual(exact.findings.map(f => f.severity), ['minor', 'blocking']);
  const ambiguous = single(12);
  assert.deepEqual(mergeParallelReviewResults([pair, ambiguous]).findings, [...pair.findings, ...ambiguous.findings]);
  assert.deepEqual(mergeParallelReviewResults([ambiguous, pair]).findings, [...ambiguous.findings, ...pair.findings]);
});

test('mergeParallelReviewResults passes when both reviewers pass and falls back gracefully if one fails', () => {
  const bothPass = mergeParallelReviewResults([
    { verdict: 'pass', findings: [], summary: 'Clean A', usage: { input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, spend_usd: 0.01, elapsed_ms: 1000 } },
    { verdict: 'pass', findings: [], summary: 'Clean B', usage: { input_tokens: 12, output_tokens: 6, cache_read_tokens: 0, cache_write_tokens: 0, spend_usd: 0.01, elapsed_ms: 1500 } },
  ]);
  assert.equal(bothPass.verdict, 'pass');
  assert.equal(bothPass.findings.length, 0);
  assert.equal(bothPass.usage.elapsed_ms, 1500);

  const oneFailed = mergeParallelReviewResults([
    { verdict: 'timeout', findings: [], error: 'timed out', usage: { input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, spend_usd: 0.01, elapsed_ms: 9000 } },
    { verdict: 'needs-fix', findings: [{ severity: 'blocking', path: 'src/x.js', line: 5, summary: 'Real bug' }], summary: 'Found real bug', usage: { input_tokens: 20, output_tokens: 10, cache_read_tokens: 0, cache_write_tokens: 0, spend_usd: 0.02, elapsed_ms: 5000 } },
  ]);
  assert.equal(oneFailed.verdict, 'needs-fix');
  assert.equal(oneFailed.findings.length, 1);
  assert.ok(Math.abs(oneFailed.usage.spend_usd - 0.03) < 1e-9);
});
