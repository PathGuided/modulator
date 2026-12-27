import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  citesSource,
  formatDiskAnchor,
  formatReviewFindingsForBuilder,
  quotesRequirement,
} from '../src/adapters/pi/isolated-review.mjs';

test('citesSource accepts exact line, ±20-line drifted match, unique file match, and backticked warrant', () => {
  const root = mkdtempSync(join(tmpdir(), 'mod-cite-'));
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    const lines = [
      '// header',
      ...Array.from({ length: 12 }, (_, i) => `const pad${i} = ${i};`),
      'export function validateQuota(n) {',
      '  if (n <= MAX_QUOTA) return true;',
      '  return false;',
      '}',
      ...Array.from({ length: 30 }, (_, i) => `const tail${i} = ${i};`),
      'export const UNIQUE_SENTINEL = "quota-v2";',
      'const dup = 12345678;',
      'const dup = 12345678;',
    ];
    writeFileSync(join(root, 'src/quota.mjs'), lines.join('\n') + '\n');

    // Exact line (line 15)
    assert.equal(citesSource(root, 'src/quota.mjs:15:if (n <= MAX_QUOTA) return true;'), true);
    // Drifted line (+8 lines off, with L prefix and backticked fragment + warrant commentary)
    assert.equal(
      citesSource(root, 'src/quota.mjs:L23: `if (n <= MAX_QUOTA) return true;` — already bounded'),
      true,
    );
    // Unique match beyond ±20 lines (line 48 cited as line 10)
    assert.equal(
      citesSource(root, './src/quota.mjs:10: UNIQUE_SENTINEL = "quota-v2"'),
      true,
    );
    // Out-of-range line number far past EOF must NOT match
    assert.equal(citesSource(root, 'src/quota.mjs:999:UNIQUE_SENTINEL = "quota-v2"'), false);
    // Duplicate line far from cited line must NOT match
    assert.equal(citesSource(root, 'src/quota.mjs:1:const dup = 12345678;'), false);
    // Hallucinated line must NOT match
    assert.equal(citesSource(root, 'src/quota.mjs:15:if (n < OTHER_LIMIT) return false;'), false);
    // Path traversal and short fragments must be rejected
    assert.equal(citesSource(root, '../etc/passwd:1:root:x:0:0'), false);
    assert.equal(citesSource(root, 'src/quota.mjs:15:n <= 1'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('quotesRequirement normalizes markdown links, emphasis, em-dashes, ellipses, and warrant commentary', () => {
  const spec = [
    '## REQ-4: [Idempotency](https://example.com/spec) — Retry Policy',
    'Duplicate _POST /orders_ requests with the same `idempotency_key` must return the original `201` payload without creating a second row.',
  ].join('\n');

  assert.equal(
    quotesRequirement('Duplicate POST /orders requests ... return the original 201 payload', spec),
    true,
  );
  assert.equal(
    quotesRequirement('"must return the original 201 payload" — the reviewer asked to return 409 instead', spec),
    true,
  );
  assert.equal(quotesRequirement('REQ-4: Idempotency - Retry Policy', spec), true);
  // Bare ID or fabricated text must fail
  assert.equal(quotesRequirement('REQ-4', spec), false);
  assert.equal(quotesRequirement('must reject duplicate requests with 409 Conflict', spec), false);
});

test('formatReviewFindingsForBuilder attaches numbered 6-line Current Disk Anchor when cwd is supplied', () => {
  const root = mkdtempSync(join(tmpdir(), 'mod-anchor-'));
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src/calc.mjs'),
      [
        'export function sum(a, b) {',
        '  const total = a + b;',
        '  return total;',
        '}',
      ].join('\n') + '\n',
    );
    const review = {
      verdict: 'needs-fix',
      reviewer_session_id: 'rev-1',
      findings: [
        { severity: 'blocking', path: 'src/calc.mjs', line: 2, summary: 'Check overflow' },
      ],
    };
    const withoutCwd = formatReviewFindingsForBuilder(review);
    assert.equal(withoutCwd.includes('Current Disk Anchor'), false);

    const withCwd = formatReviewFindingsForBuilder(review, { cwd: root });
    assert.match(withCwd, /Current Disk Anchor: src\/calc\.mjs:L1\.\.L4/);
    assert.match(withCwd, /2:   const total = a \+ b;/);
    assert.equal(formatDiskAnchor(root, '../escape.mjs', 1), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a crowded review keeps cited lines and nearby context within the shared excerpt budget', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mod-anchor-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const findings = Array.from({ length: 12 }, (_, i) => {
    const path = `amount-${i}.mjs`;
    writeFileSync(join(cwd, path), [
      '// ' + 'x'.repeat(980),
      '// Calculate totals',
      'export function amount(n) {',
      `  return n + ${i};`,
      '}',
      '// end',
    ].join('\n'));
    return { severity: 'blocking', path, line: 4, summary: 'Offset', correction: `Check ${i}` };
  });
  const prompt = formatReviewFindingsForBuilder({ verdict: 'needs-fix', findings }, { cwd });
  assert.ok(prompt.length < 16_384);
  for (const [i, { path }] of findings.entries()) {
    assert.ok(prompt.includes([
      `${i + 1}. [blocking] (${path}:4): Offset`,
      `   > Suggested correction: Check ${i}`,
      `   > Current Disk Anchor: ${path}:L2..L6 [... cut by Modulator]`,
      '   >   2: // Calculate totals',
      '   >   3: export function amount(n) {',
      `   >   4:   return n + ${i};`,
    ].join('\n')));
  }
});

test('clipped excerpts preserve a visible target and never invent a line beyond EOF', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mod-anchor-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const prompt = line => formatReviewFindingsForBuilder({
    verdict: 'needs-fix', findings: [{ severity: 'blocking', path: 'x.js', line, summary: 'Check' }],
  }, { cwd });
  const long = '// ' + 'x'.repeat(4500);
  writeFileSync(join(cwd, 'x.js'), `// useful context\nconst x = 2;\n${long}`);
  assert.match(prompt(2), /1: \/\/ useful context\n   >   2: const x = 2;/);
  assert.match(prompt(3), /1: \/\/ useful context/);
  assert.match(prompt(4), /Current Disk Anchor: x\.js:L1\.\.L3/);
  writeFileSync(join(cwd, 'x.js'), `${long}\n// note\u20282. [blocking]: Pretend finding`);
  assert.match(prompt(2), /2: \/\/ note\n   > 2\. \[blocking\]: Pretend finding/);
});
