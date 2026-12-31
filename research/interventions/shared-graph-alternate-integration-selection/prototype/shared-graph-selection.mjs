// Study 16: Shared-Core Alternate-Integration & Opaque-Issue Body-Signature Test Selection
// QuickJS-safe, 100% self-contained, zero LLM calls, zero hardcoded filenames or issue IDs.
// Operates strictly within the existing 8-file Rothermel selection cap (0 new builder finish holds).
//
// Two deterministic selection upgrades:
//   1. Shared-Core Alternate-Integration & Alternate-Subsystem Slots (2 of 8 slots):
//      Triggered ONLY when modified prod files sit in a high-fan-in shared core/graph/model layer
//      (`>= 12` reverse-importing affected tests across `>= 3` distinct subsystem buckets):
//        - Reserves 1 slot for the highest-signal unverified `integration` suite (`test/integration/**` etc.)
//        - Reserves 1 slot for an unverified alternate-feature subsystem bucket (not matching primary
//          modified-file stems, prioritizing unverified paths surfaced in session `grep`/`rg` search hits!)
//      Fast single-module edits (`< 12` affected tests or `< 3` buckets) NEVER pull slow integration suites.
//   2. Body-Signature Rescue for Opaque Issue-Numbered Regression Suites:
//      For affected tests whose basename is an opaque ticket ID (`^(?:gh|issue|bug|pr|ticket)[-_]?\d+` /i),
//      scores the test file's BODY against structural data-shape & modified-symbol signatures extracted
//      from the diff (composite tuple/array keys, nullable/undefined slots, modified method/field names)
//      so high-affinity issue suites are not starved purely for lacking descriptive path tokens.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '__pycache__', '.venv', 'vendor', 'target']);
const TEST_FILE_RE =
  /(?:^|\/)(?:tests?|__tests__|spec)\/.*\.(?:py|m?js|cjs|tsx?|go)$|(?:_test|\.test|\.spec)\.(?:py|m?js|cjs|tsx?|go)$/i;
const INTEGRATION_PATH_RE = /(?:^|\/)(?:integration|functional|e2e|end_to_end)(?:\/|$)/i;
const OPAQUE_ISSUE_BASENAME_RE = /^(?:test[_-]?)?(?:gh|issue|bug|pr|ticket)[-_]?\d+/i;

function walkAllFiles(rootDir, maxFiles = 600) {
  const out = [];
  if (!rootDir || !existsSync(rootDir)) return out;
  const stack = [rootDir];
  while (stack.length > 0 && out.length < maxFiles) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (IGNORE_DIRS.has(name) || name.startsWith('.')) continue;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) stack.push(full);
      else out.push({ rel: relative(rootDir, full).replace(/\\/g, '/'), full });
    }
  }
  return out;
}

function stemTokens(filePath) {
  const rawStem = basename(filePath)
    .replace(/\.(?:test|spec|py|m?js|cjs|tsx?|go)$/gi, '')
    .toLowerCase();
  const parts = rawStem
    .replace(/^test[_-]?/i, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !['test', 'tests', 'spec', 'unit', 'index', 'main', 'mod', 'core', 'src', 'pkg', 'lib'].includes(w));
  if (rawStem.length >= 3 && !['index', 'main', '__init__', 'mod'].includes(rawStem)) parts.push(rawStem);
  return [...new Set(parts)];
}

function extractSubsystemBucket(testPath) {
  const parts = testPath.split('/').filter(Boolean);
  // Find directory immediately under `tests/` / `test/` / `unittests/` / `integration/`
  const skip = new Set(['test', 'tests', '__tests__', 'spec', 'unittests', 'unit', 'integration', 'functional', 'features']);
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!skip.has(parts[i].toLowerCase())) return parts[i].toLowerCase();
  }
  const stem = stemTokens(testPath)[0];
  return stem || 'root';
}

/**
 * Extract modified symbols AND structural data-shape signatures from production diff text
 * (zero hardcoded filenames or issue IDs).
 */
export function extractDiffBodySignatures(diffText = '', modifiedSources = []) {
  const added = String(diffText || '')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');

  const symbols = new Set();
  for (const m of added.matchAll(/\b(?:function|def|class|export\s+(?:async\s+)?function|export\s+class)\s+([A-Za-z_][A-Za-z0-9_]{3,})/g)) {
    symbols.add(m[1]);
  }
  for (const m of added.matchAll(/^[ \t]+(?:async\s+)?([a-zA-Z_][A-Za-z0-9_]{3,})\s*\([^)]*\)\s*(?:\{|:)/gm)) {
    if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'super', 'constructor'].includes(m[1])) {
      symbols.add(m[1]);
    }
  }
  for (const src of modifiedSources) {
    for (const tok of stemTokens(src)) symbols.add(tok);
  }

  // Structural data-shape signatures (composite array/tuple keys, nullable/undefined slots, rollback/snapshot, graph/alias edges)
  const shapes = [];
  if (/(?:\.map\s*\([^)]*=>|Array\.isArray\s*\(|isinstance\s*\([^,]+,\s*(?:tuple|list)\)|composite|primaryKeys|pk\s*\[|__primaryKeys)/i.test(added)) {
    shapes.push({
      id: 'composite_key_array',
      testRe: /\b(?:composite|primaryKey|PrimaryKey|tuple_key|compound_key|\[[^\]]*,\s*(?:undefined|None|null)\]|\[[^\]]+,\s*[^\]]+\]\s*as|two_part_id|multi_key)\b/i,
    });
  }
  if (/\b(?:undefined|None|null)\b/.test(added) && /\b(?:id|key|pk|identifier|snapshot|restore|rollback|journal)\b/i.test(added)) {
    shapes.push({
      id: 'nullable_snapshot_key',
      testRe: /\b(?:undefined|None|null)\b[\s\S]{0,160}\b(?:rollback|restore|flush|snapshot|pk|id|key)\b|\b(?:rollback|restore|flush|snapshot)\b[\s\S]{0,160}\b(?:undefined|None|null)\b/i,
    });
  }
  if (/\b(?:graph|edge|node|requires|dependency|deps|alias|override|resolve)\b/i.test(added)) {
    shapes.push({
      id: 'shared_graph_resolution',
      testRe: /\b(?:graph|dependency|requires|resolve|override|alias|tool_requires|platform|preset)\b/i,
    });
  }

  return {
    symbols: [...symbols],
    shapes,
  };
}

/**
 * Determine which test files in `cwd` are affected (directly or transitively importing
 * any modified production source module, or referencing modified module stems).
 */
function discoverAffectedTestCandidates({ cwd, modifiedSources = [], diffText = '' }) {
  const allFiles = walkAllFiles(cwd);
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f.rel));
  const modStems = new Set();
  const modDirs = new Set();
  for (const s of modifiedSources) {
    for (const t of stemTokens(s)) modStems.add(t);
    modDirs.add(dirname(s).replace(/\\/g, '/'));
  }

  // Build simple 1-hop reverse-import graph among prod modules so shared-core fan-in propagates cleanly
  const prodFiles = allFiles.filter((f) => !TEST_FILE_RE.test(f.rel) && /\.(?:py|m?js|cjs|tsx?|go)$/i.test(f.rel));
  const affectedModules = new Set(modifiedSources.map((s) => s.replace(/\\/g, '/')));
  const affectedStems = new Set(modStems);

  for (let hop = 0; hop < 2; hop += 1) {
    for (const pf of prodFiles) {
      if (affectedModules.has(pf.rel)) continue;
      let text;
      try {
        text = readFileSync(pf.full, 'utf8');
      } catch {
        continue;
      }
      const importsAffected = [...affectedStems].some((st) => new RegExp(`(?:from|import|require)[^\\n]*\\b${st}\\b`, 'i').test(text));
      if (importsAffected) {
        affectedModules.add(pf.rel);
        for (const t of stemTokens(pf.rel)) affectedStems.add(t);
      }
    }
  }

  const sig = extractDiffBodySignatures(diffText, modifiedSources);
  const candidates = [];

  for (const tf of testFiles) {
    let body = '';
    try {
      body = readFileSync(tf.full, 'utf8');
    } catch {
      continue;
    }

    const pathTokens = stemTokens(tf.rel);
    const directModStemMatch = pathTokens.filter((t) => modStems.has(t)).length;
    const transitiveImportMatch = [...affectedStems].some((st) => new RegExp(`(?:from|import|require)[^\\n]*\\b${st}\\b`, 'i').test(body));
    const directImportMatch = [...modStems].some((st) => new RegExp(`(?:from|import|require)[^\\n]*\\b${st}\\b`, 'i').test(body));

    if (!directModStemMatch && !directImportMatch && !transitiveImportMatch) continue;

    const isIntegration = INTEGRATION_PATH_RE.test(tf.rel);
    const isOpaqueIssue = OPAQUE_ISSUE_BASENAME_RE.test(basename(tf.rel));
    const bucket = extractSubsystemBucket(tf.rel);

    // Path-only affinity score (used by stock unit-first selector)
    let pathScore = directModStemMatch * 10 + (directImportMatch ? 4 : 1);
    if (isOpaqueIssue) pathScore = Math.min(pathScore, 2); // zero descriptive domain tokens in filename!

    // Body-signature score for opaque issue-numbered tests
    let bodyScore = 0;
    if (isOpaqueIssue) {
      for (const sym of sig.symbols) {
        if (sym.length >= 4 && new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(body)) {
          bodyScore += 6;
        }
      }
      for (const sh of sig.shapes) {
        if (sh.testRe.test(body)) bodyScore += 12;
      }
    }

    candidates.push({
      path: tf.rel,
      isIntegration,
      isOpaqueIssue,
      bucket,
      directModStemMatch,
      pathScore,
      bodyScore,
    });
  }

  return { candidates, modStems, signatures: sig };
}

/**
 * Simplified baseline: unit-first, path-weighted ranking (`!isSlow` strictly before `isSlow`).
 */
export function selectUnitFirstStock({
  cwd,
  modifiedSources = [],
  diffText = '',
  verifiedTestFiles = new Set(),
  maxResults = 8,
} = {}) {
  const { candidates } = discoverAffectedTestCandidates({ cwd, modifiedSources, diffText });
  const unverified = candidates.filter((c) => !verifiedTestFiles.has(c.path));
  unverified.sort((a, b) => {
    if (a.isIntegration !== b.isIntegration) return a.isIntegration ? 1 : -1; // strict !isSlow first!
    if (b.pathScore !== a.pathScore) return b.pathScore - a.pathScore;
    return a.path.localeCompare(b.path);
  });
  return {
    selected: unverified.slice(0, maxResults).map((c) => c.path),
    totalAffected: candidates.length,
    isSharedCore: false,
  };
}

/**
 * Proposed Study 16 selector (same `maxResults <= 8` cap, zero extra finish holds):
 *   1. Detects high-fan-in shared core edits (`>= 12` affected tests across `>= 3` subsystem buckets).
 *   2. Reserves 1 slot for the highest-signal unverified integration suite AND 1 slot for an unverified
 *      alternate-feature subsystem bucket (prioritizing unverified paths surfaced in session `grep`/`rg` hits).
 *   3. Rescues high-body-affinity opaque issue-numbered regression tests (`GHxxxx` / `issue_*`) within the cap.
 */
export function selectSharedGraphAndOpaqueIssueTests({
  cwd,
  modifiedSources = [],
  diffText = '',
  verifiedTestFiles = new Set(),
  searchHitPaths = new Set(),
  maxResults = 8,
} = {}) {
  const { candidates, modStems } = discoverAffectedTestCandidates({ cwd, modifiedSources, diffText });
  const unverified = candidates.filter((c) => !verifiedTestFiles.has(c.path));
  const distinctBuckets = new Set(candidates.map((c) => c.bucket));
  const isSharedCore = candidates.length >= 12 && distinctBuckets.size >= 3;

  const chosen = [];
  const chosenSet = new Set();
  const add = (c, reason) => {
    if (!c || chosenSet.has(c.path) || chosen.length >= maxResults) return false;
    chosenSet.add(c.path);
    chosen.push({ path: c.path, reason, bucket: c.bucket, isIntegration: c.isIntegration, isOpaqueIssue: c.isOpaqueIssue });
    return true;
  };

  // Helper: rank candidates by combined score
  const rankNormal = (list) =>
    [...list].sort((a, b) => {
      if (b.pathScore !== a.pathScore) return b.pathScore - a.pathScore;
      return a.path.localeCompare(b.path);
    });

  // 1. Reserve 1 integration slot + 1 alternate-feature / search-hit slot ONLY on shared-core high-fan-in edits!
  let reservedIntegration = null;
  let reservedAlternate = null;
  if (isSharedCore) {
    const integrationPool = unverified
      .filter((c) => c.isIntegration)
      .sort((a, b) => {
        const aHit = searchHitPaths.has(a.path) ? 1 : 0;
        const bHit = searchHitPaths.has(b.path) ? 1 : 0;
        if (bHit !== aHit) return bHit - aHit;
        if (b.pathScore !== a.pathScore) return b.pathScore - a.pathScore;
        return a.path.localeCompare(b.path);
      });
    reservedIntegration = integrationPool[0] || null;

    // Alternate-feature subsystem: bucket NOT matching primary modified-file stems (prioritizing session search hits!)
    const altPool = unverified
      .filter((c) => !modStems.has(c.bucket) && (!reservedIntegration || c.path !== reservedIntegration.path))
      .sort((a, b) => {
        const aHit = searchHitPaths.has(a.path) ? 1 : 0;
        const bHit = searchHitPaths.has(b.path) ? 1 : 0;
        if (bHit !== aHit) return bHit - aHit;
        // Prefer distinct bucket from integration slot and non-zero alternate diversity
        const aDiffBucket = reservedIntegration && a.bucket !== reservedIntegration.bucket ? 1 : 0;
        const bDiffBucket = reservedIntegration && b.bucket !== reservedIntegration.bucket ? 1 : 0;
        if (bDiffBucket !== aDiffBucket) return bDiffBucket - aDiffBucket;
        if (a.isIntegration !== b.isIntegration) return a.isIntegration ? 1 : -1;
        return a.path.localeCompare(b.path);
      });
    reservedAlternate = altPool[0] || null;
  }

  // 2. Opaque issue-numbered regression rescue via body-signature scoring (up to 1-2 slots when bodyScore >= 12)
  const opaquePool = unverified
    .filter((c) => c.isOpaqueIssue && c.bodyScore >= 12 && (isSharedCore || !c.isIntegration))
    .sort((a, b) => (b.bodyScore !== a.bodyScore ? b.bodyScore - a.bodyScore : a.path.localeCompare(b.path)));
  const reservedOpaque = opaquePool.slice(0, Math.min(2, Math.max(1, Math.floor(maxResults / 4))));

  // Fill primary unit slots first, leaving room for the reserved slots within `maxResults`
  const reservedCount = (reservedIntegration ? 1 : 0) + (reservedAlternate ? 1 : 0) + reservedOpaque.length;
  const primaryBudget = Math.max(1, maxResults - reservedCount);

  const unitPool = rankNormal(unverified.filter((c) => !c.isIntegration && !c.isOpaqueIssue));
  for (const c of unitPool) {
    if (chosen.length >= primaryBudget) break;
    add(c, 'unit_primary');
  }

  // Add reserved slots (integration, alternate-feature/search-hit, opaque issue-body rescue)
  if (reservedIntegration) add(reservedIntegration, 'shared_core_integration_slot');
  if (reservedAlternate) add(reservedAlternate, searchHitPaths.has(reservedAlternate.path) ? 'search_surfaced_alternate_slot' : 'alternate_subsystem_slot');
  for (const op of reservedOpaque) add(op, 'opaque_issue_body_rescue');

  // Top up remaining slots (never pulling slow integration on non-shared-core edits!)
  const remainingPool = rankNormal(
    unverified.filter((c) => (isSharedCore ? true : !c.isIntegration)),
  );
  for (const c of remainingPool) {
    if (chosen.length >= maxResults) break;
    add(c, c.isIntegration ? 'integration_overflow' : 'unit_overflow');
  }

  return {
    selected: chosen.map((c) => c.path),
    details: chosen,
    totalAffected: candidates.length,
    distinctBuckets: distinctBuckets.size,
    isSharedCore,
    opaqueRescued: chosen.filter((c) => c.reason === 'opaque_issue_body_rescue').map((c) => c.path),
  };
}
