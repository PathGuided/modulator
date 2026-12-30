// Language-Agnostic $0-LLM Context-Variation Falsification Detector (Study 6A).
//
// Directly addresses Jackson `run-2026-12-30` (`3 -> 3`, down from `6 -> 6`):
// - DeepSeek wrote a single fixed 2-level nested test (`a_b_x_s`, T115) and passed 2,886 existing
//   tests, yet lost the outer prefix (`o_geo_lat -> geo_lat`, `emp_h_lat -> h_lat`,
//   `s_from_t_tax_id -> t_tax_id`) when the same leaf type appeared under different outer parents,
//   across a reused serializer instance, or through read -> update -> write.
// - Tight `$0` trigger: fires ONLY when `git diff` touches hierarchical/recursive context, prefix,
//   namespace, scope, transform, or serializer-chaining code (zero noise on flat/unrelated tasks!).
// - Reuses `splitIntoTestBlocks` from `src/test-blocks.mjs` to inspect newly added/edited test blocks
//   for outer-context variation (>= 2 distinct outer prefixes on a shared leaf), instance reuse,
//   and read -> update -> write variation.
//
// QuickJS-bundle safe: uses only `existsSync`, `readFileSync`, `execFileSync` (no V8/Node hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const CONTEXTUAL_DIFF_RE = /\b(?:prefix|transformer|chainedTransformer|unwrap|nested|parentPrefix|outerPrefix|scopeStack|currentNs|activePrefix|planCache|compiledCache|Serializer|Flattener|Mapper|DocumentMapper|PolicyCompiler|RecordEncoder)\b/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.go$|test_[^/]+\.py$/i;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function readSafe(cwd, rel) {
  try {
    return readFileSync(join(cwd, rel), 'utf8');
  } catch {
    return '';
  }
}

function getProdDiffAndChangedTests(cwd) {
  let prodDiff = '';
  const changedTests = [];
  try {
    const status = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const prodPaths = [];
    for (const line of status.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const rel = toPosix(line.slice(3).trim());
      if (!rel || !existsSync(join(cwd, rel))) continue;
      if (TEST_FILE_RE.test(rel)) {
        changedTests.push({ path: rel, text: readSafe(cwd, rel) });
      } else if (/\.(?:mjs|js|ts|java|go|py|rs)$/i.test(rel)) {
        prodPaths.push(rel);
      }
    }
    if (prodPaths.length > 0) {
      const tracked = execFileSync('git', ['diff', 'HEAD', '--', ...prodPaths], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const untracked = prodPaths
        .filter((p) => !tracked.includes(`b/${p}`))
        .map((p) => readSafe(cwd, p))
        .join('\n');
      prodDiff = `${tracked}\n${untracked}`;
    }
  } catch {
    /* ignore */
  }
  return { prodDiff, changedTests };
}

/**
 * Inspect test blocks for:
 * 1. Outer-context variation: >= 2 distinct outer prefixes asserted against the same nested/leaf shape,
 *    OR a shared leaf object/fixture reused under 2 distinct parent wrappers.
 * 2. Instance reuse: a single serializer/encoder/compiler/mapper instance invoked >= 2 times across
 *    different outer contexts.
 * 3. Read -> update -> write variation (when the module exposes read/parse/update/patch).
 */
export function analyzeTestContextDiversity({ testFiles = [], prodDiff = '' }) {
  const allText = testFiles.map((f) => f.text).join('\n');
  const blocks = testFiles.flatMap((f) => splitIntoTestBlocks(f.text));

  // Count distinct multi-segment prefixed keys asserted in tests (e.g. `o_geo_lat`, `emp_h_lat`, `a_b_x`)
  const outerPrefixesByLeaf = new Map();
  for (const m of allText.matchAll(/["'`]([a-z][a-z0-9]*)_([a-z][a-z0-9_]*_[a-z0-9]+)["'`]/gi)) {
    const outer = m[1].toLowerCase();
    const tail = m[2].toLowerCase();
    if (!outerPrefixesByLeaf.has(tail)) outerPrefixesByLeaf.set(tail, new Set());
    outerPrefixesByLeaf.get(tail).add(outer);
  }
  // Also check explicit 2-prefix assertions like `prefix: "o_"` and `prefix: "emp_"`
  const explicitPrefixes = new Set();
  for (const m of allText.matchAll(/\b(?:prefix|outerPrefix|namespace|ns)\s*:\s*["'`]([A-Za-z0-9_-]+)["'`]/g)) {
    explicitPrefixes.add(m[1]);
  }

  let hasTwoParentsSameLeaf = false;
  for (const outers of outerPrefixesByLeaf.values()) {
    if (outers.size >= 2) { hasTwoParentsSameLeaf = true; break; }
  }
  if (explicitPrefixes.size >= 2 && /\b(?:reuse|second|different\s+(?:outer|parent)|two\s+(?:outer|parent))/i.test(allText)) {
    hasTwoParentsSameLeaf = true;
  }

  // Check if ANY single test block reuses the same instance variable >= 2 times (`const s = new ...; s.serialize(...); s.serialize(...)`)
  let hasReusedInstance = false;
  for (const blk of blocks) {
    const body = blk.body || blk.text || '';
    for (const m of body.matchAll(/\b(?:const|let)\s+([a-zA-Z_$][\w$]*)\s*=\s*new\s+[A-Z]\w*\s*\(/g)) {
      const varName = m[1];
      const calls = body.match(new RegExp(`\\b${varName}\\.(?:serialize|encode|flatten|compile|render|write|project|map)\\s*\\(`, 'g')) || [];
      if (calls.length >= 2) {
        hasReusedInstance = true;
        break;
      }
    }
    if (hasReusedInstance) break;
  }

  // Check read -> update -> write when diff touches update/patch/read/deserialize
  const needsReadUpdateWrite = /\b(?:update|patch|deserialize|replay|readAndUpdate)\b/i.test(prodDiff);
  const hasReadUpdateWrite = /\b(?:update|patch|replay|roundTrip|read)\b/i.test(allText) &&
    /\b(?:serialize|write|encode)\b/i.test(allText);

  return {
    blockCount: blocks.length,
    hasTwoParentsSameLeaf,
    hasReusedInstance,
    needsReadUpdateWrite,
    hasReadUpdateWrite,
    explicitPrefixCount: explicitPrefixes.size,
  };
}

/**
 * Main `$0` Context-Variation Falsification Audit (Study 6A).
 * Returns `{ triggered: false }` on flat/unrelated diffs (zero noise!).
 */
export function runContextVariationAudit({ cwd, prodDiffOverride = null, testFilesOverride = null }) {
  const { prodDiff: gitProdDiff, changedTests: gitTests } =
    prodDiffOverride !== null && testFilesOverride !== null
      ? { prodDiff: prodDiffOverride, changedTests: testFilesOverride }
      : getProdDiffAndChangedTests(cwd);

  if (!CONTEXTUAL_DIFF_RE.test(gitProdDiff)) {
    return { triggered: false, reason: 'flat_or_non_contextual_diff', bullets: [] };
  }

  const diversity = analyzeTestContextDiversity({ testFiles: gitTests, prodDiff: gitProdDiff });
  const missing = [];
  if (!diversity.hasTwoParentsSameLeaf) {
    missing.push('same leaf value reused under two different outer parents/prefixes (predicting the exact outer-key delta while holding leaf input fixed)');
  }
  if (!diversity.hasReusedInstance) {
    missing.push('both a fresh and a reused serializer/compiler/encoder instance across two different outer parents');
  }
  if (diversity.needsReadUpdateWrite && !diversity.hasReadUpdateWrite) {
    missing.push('direct execution vs read -> update -> write replay');
  }

  if (missing.length === 0) {
    return { triggered: false, reason: 'context_variation_covered', diversity, bullets: [] };
  }

  const bullets = [
    `Your nested/context test currently exercises only a single fixed outer parent or single-shot instance (missing: ${missing.join('; ')}).`,
    'Reuse the exact same leaf value under two different outer parents/prefixes on BOTH a fresh and a reused instance (and direct vs read -> update -> write if applicable), predicting which output keys must change, and fix any outer-context/prefix loss.',
  ];

  return {
    triggered: true,
    reason: 'single_context_myopia',
    diversity,
    bullets,
  };
}
