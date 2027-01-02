import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeParallelReviewResults } from '../src/adapters/pi/spawn-review.mjs';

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
