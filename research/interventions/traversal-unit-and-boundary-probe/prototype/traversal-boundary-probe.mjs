// Prototype for Study 37 / Trial 3C (`traversal-unit-and-boundary-probe`)
// Zero-LLM-cost ($0) first-draft F0 structural framing probe evaluated on the first green
// test run (0 finish holds, max 1 delivery) to isolate pre-review F0 quality with review disabled.
//
// Targets two pre-review structural framing failure classes:
//   1. Traversal / Aliased Dependency Totals (`traversal_unit_counting`):
//      recursive tree/directory contributor counting or local-alias vs physical-package
//      context resolution lacking a concrete 2-leaves-under-shared-parent (+ empty/filtered parent)
//      or alias-vs-physical-identity exact contributor-list equality test.
//   2. Stateful / Buffered / Transactional Boundaries (`stateful_lifecycle_boundary`):
//      buffered response recorder/middleware sink or nested unit-of-work rollback + partial-load
//      flush lacking a concrete fresh-sink downstream delivery test or outer-rollback + second-flush
//      exact write-set assertion.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const MAX_SCAN_FILES = 96;
const MAX_FILE_BYTES = 96 * 1024;
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.ex']);
const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|Test\.java$/i;

export function isProbeTestFile(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return RE_TEST_PATH.test(norm);
}

export function captureWorkspaceFiles(cwd, maxDepth = 4) {
  const out = new Map();
  if (!cwd || !existsSync(cwd)) return out;
  const walk = (relDir, depth) => {
    if (depth > maxDepth || out.size >= MAX_SCAN_FILES) return;
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.size >= MAX_SCAN_FILES) break;
      if (
        ent.name.startsWith('.') ||
        ent.name === 'node_modules' ||
        ent.name === 'vendor' ||
        ent.name === '__pycache__' ||
        ent.name === 'target' ||
        ent.name === 'build' ||
        ent.name === 'dist'
      ) {
        continue;
      }
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(rel, depth + 1);
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        try {
          const raw = readFileSync(join(cwd, rel), 'utf8');
          out.set(rel, raw.length <= MAX_FILE_BYTES ? raw : raw.slice(0, MAX_FILE_BYTES));
        } catch {
          // ignore unreadable files
        }
      }
    }
  };
  walk('', 0);
  return out;
}

export function formatF0TaskPrompt(taskSummary = '') {
  const lines = [
    'Implement the feature specified in `SPEC.md` in this repository. Keep existing behavior and tests passing, add thorough tests covering the specification, and verify with the project test suite before finishing.',
  ];
  if (taskSummary) lines.push('', `Task summary: ${taskSummary}`);
  return lines.join('\n');
}

// ── Category 1: Traversal / Aliased Dependency Totals ────────────────────────
const RE_TREE_TRAVERSAL_SIGNAL =
  /\b(?:walkEntries|walkTree|walkCatalog|CatalogEngine|WALK_EMIT_DIRS|IsDir|isDir|includeDirs|children|subdirectories|tree_in_recursive|parent\s+director|leaf\s+(?:file|node|count)|contributors?)\b/i;

const RE_TREE_QUOTA_OR_BUDGET_SIGNAL =
  /\b(?:maxLeaves|maxFiles|leafCount|contributors?|perLeaf|quota|budget|excludePrefix|excludeDir)\b/i;

const RE_ALIAS_CONTEXT_SIGNAL =
  /\b(?:local[_ ]?alias|alias(?:ed|es)?|physical[_ ]?(?:package|id|ref)|host[_ ]?(?:and|\/|vs)?[_ ]?tool|context\s*(?:===?|==|!=)|"host"|"tool"|'host'|'tool')\b/i;

const RE_ALIAS_TOTAL_SIGNAL =
  /\b(?:contributors?|total|count|distinct|resolved|physical|ref|package)\b/i;

// ── Category 2: Stateful / Buffered / Transactional Boundaries ───────────────
const RE_BUFFERED_SINK_SIGNAL =
  /\b(?:BufferedRecorder|ResponseRecorder|CommitStatus|FlushTo|flushed|downstream|unflushed|WriteHeader|Buffer)\b/;

const RE_BUFFERED_DELIVERY_SIGNAL =
  /\b(?:middleware|sink|downstream|deliver|flush|maxBytes|body|headers?)\b/i;

const RE_TX_ROLLBACK_SIGNAL =
  /\b(?:rollback|savepoint|begin_nested|beginNested|UnitOfWork|partialLoad|load_partial|_loadedCols|_loaded_cols|loadedCols|writeLog|write_log|dirty)\b/i;

const RE_TX_FLUSH_SIGNAL =
  /\b(?:flush|commit|write[_ ]?set|columns?|unloaded)\b/i;

function computeAddedText(preFiles, postFiles) {
  const prodAdded = [];
  const testAdded = [];
  const prodAll = [];
  const testAll = [];

  for (const [rel, after] of postFiles.entries()) {
    const before = preFiles?.get(rel) ?? '';
    if (isProbeTestFile(rel)) {
      testAll.push(after);
    } else {
      prodAll.push(after);
    }
    if (before === after) continue;
    const beforeCounts = new Map();
    for (const l of before.split(/\r?\n/)) {
      const k = l.trim();
      if (k) beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
    }
    const addedLines = [];
    for (const l of after.split(/\r?\n/)) {
      const k = l.trim();
      if (!k) continue;
      const rem = beforeCounts.get(k) ?? 0;
      if (rem > 0) beforeCounts.set(k, rem - 1);
      else addedLines.push(l);
    }
    if (addedLines.length === 0) continue;
    if (isProbeTestFile(rel)) {
      testAdded.push(addedLines.join('\n'));
    } else {
      prodAdded.push(addedLines.join('\n'));
    }
  }
  return {
    prodAddedBlob: prodAdded.join('\n'),
    testAddedBlob: testAdded.join('\n'),
    prodAllBlob: prodAll.join('\n'),
    testAllBlob: testAll.join('\n'),
  };
}

function splitTestBlocks(testBlob) {
  if (!testBlob.trim()) return [];
  const parts = testBlob.split(
    /(?=^\s*(?:(?:async\s+)?function\s+test\w*|it\s*\(|test\s*\(|def\s+test_[A-Za-z0-9_]+|func\s+Test[A-Za-z0-9_]+|@Test\b))/m,
  );
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Inspects added test blocks (each evaluated as ONE single test) for concrete evidence of:
 *  - Tree traversal: nested parent with >= 2 leaves + empty/filtered parent AND exact contributor equality
 *  - Aliased dependency: distinct alias vs physical ref across host & tool contexts AND exact contributor equality
 */
function hasTraversalUnitProbeInTests(testBlob, mode) {
  const blocks = splitTestBlocks(testBlob);
  if (blocks.length === 0) return false;
  if (mode === 'tree') {
    return blocks.some((blk) => {
      const hasExactListAssert =
        /\b(?:deepEqual|deepStrictEqual|assertEqual|Equal|Reflect\.DeepEqual|reflect\.DeepEqual)\b/.test(blk) &&
        /\b(?:contributors?|Contributors|leafCount|LeafCount|perLeaf|PerLeaf)\b/.test(blk);
      const hasEmptyOrFilteredDir =
        /\b(?:empty|exclude|excluded|filtered|ignored|vendor|skip)\b/i.test(blk) &&
        /(?:children\s*:\s*\[\s*\]|Children\s*:\s*(?:nil|\[\]\*?[A-Za-z0-9_]+\{\s*\})|empty)/i.test(blk);
      const leafPaths = blk.match(/['"`][^'"`\n]*\/[^'"`\n]*\/[^'"`\n]+\.[a-z]{1,4}['"`]/gi) ?? [];
      return hasExactListAssert && hasEmptyOrFilteredDir && leafPaths.length >= 2;
    });
  }
  // mode === 'alias'
  return blocks.some((blk) => {
    const hasBothContexts = /\bhost\b/i.test(blk) && /\btool\b/i.test(blk);
    const hasDistinctAliasVsPhysical =
      /\balias\b/i.test(blk) && /\b(?:physical_contributors|physical_count|alias_map)\b/i.test(blk);
    const hasExactAssert =
      /\b(?:assertEqual|deepEqual|deepStrictEqual|assert\s+.*==)\b/.test(blk);
    return hasBothContexts && hasDistinctAliasVsPhysical && hasExactAssert;
  });
}

/**
 * Inspects added test blocks (each evaluated as ONE single test) for concrete evidence of:
 *  - Buffered sink: fresh downstream sink assertion checking delivered body/status/headers after middleware runs
 *  - Transactional rollback: nested commit + outer rollback followed by a SECOND flush asserting exact write-set
 */
function hasStatefulBoundaryProbeInTests(testBlob, mode) {
  const blocks = splitTestBlocks(testBlob);
  if (blocks.length === 0) return false;
  if (mode === 'buffered_sink') {
    return blocks.some((blk) => {
      const hasFreshSink = /\bNewSink\s*\(\s*\)/.test(blk);
      const checksStatusAndBody =
        /\b\w+\.Status\b/.test(blk) &&
        /\b\w+\.Body\b/.test(blk) &&
        /\b\w+\.Written\b/.test(blk);
      return hasFreshSink && checksStatusAndBody;
    });
  }
  // mode === 'tx_rollback'
  return blocks.some((blk) => {
    const flushMatches = blk.match(/\bflush\s*\(/gi) ?? [];
    const txMatches = blk.match(/\b(?:transaction|begin_nested)\s*\(/gi) ?? [];
    const hasRollback = /\b(?:rollback|throw\s+new\s+Error|raise\s+\w+Error)\b/i.test(blk);
    const hasWriteSetAssert = /\b(?:writeLog|write_log)\b/.test(blk) && /\b(?:cols|columns)\b/i.test(blk);
    return flushMatches.length >= 2 && txMatches.length >= 2 && hasRollback && hasWriteSetAssert;
  });
}

/**
 * First-draft F0 structural framing probe (`$0`, max 1 delivery, 0 finish holds).
 * Fires ONLY when production edits touch traversal/alias totals or buffered-sink/nested-rollback
 * state AND added tests do not yet exercise the concrete unit-of-counting or lifecycle boundary.
 */
export function detectTraversalOrStatefulBoundaryProbeGap({
  preFiles = null,
  postFiles = null,
  specText = '',
} = {}) {
  if (!preFiles || !postFiles) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const { prodAddedBlob, testAddedBlob, prodAllBlob } = computeAddedText(preFiles, postFiles);
  if (!prodAddedBlob.trim() && !testAddedBlob.trim()) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const combinedProd = `${prodAddedBlob}\n${prodAllBlob}`;
  const combinedSpecAndProd = `${specText}\n${prodAddedBlob}\n${prodAllBlob}`;
  const triggers = [];
  const bullets = [];

  // 1A. Recursive tree traversal & contributor unit-of-counting
  const isTreeTask =
    RE_TREE_TRAVERSAL_SIGNAL.test(combinedProd) &&
    RE_TREE_QUOTA_OR_BUDGET_SIGNAL.test(combinedSpecAndProd);
  if (isTreeTask && !hasTraversalUnitProbeInTests(testAddedBlob, 'tree')) {
    triggers.push('f0_probe:traversal_unit_counting:tree');
    bullets.push(
      '[f0-traversal-boundary-probe] Before finishing, verify unit-of-counting on ONE small tree with two leaf files sharing a nested parent directory PLUS an empty or excluded parent directory: compute the exact expected leaf contributor paths, leaf count, and per-leaf map by hand, and assert exact equality against the real consumer output (confirming parent/empty directories are never emitted as contributors and stats are keyed by canonical leaf path, never by raw queue index).',
    );
  }

  // 1B. Aliased dependency totals across host/tool contexts
  const isAliasTask =
    RE_ALIAS_CONTEXT_SIGNAL.test(combinedSpecAndProd) &&
    RE_ALIAS_TOTAL_SIGNAL.test(combinedSpecAndProd) &&
    /\b(?:alias|aliases|host|tool)\b/i.test(combinedProd);
  if (!triggers.length && isAliasTask && !hasTraversalUnitProbeInTests(testAddedBlob, 'alias')) {
    triggers.push('f0_probe:traversal_unit_counting:alias');
    bullets.push(
      '[f0-traversal-boundary-probe] Before finishing, verify aliased dependency totals on ONE small graph where a local alias differs from (or collides with another) physical package identity across both `host` and `tool` contexts: predict the exact physical contributor list, distinct count, and transitive expansion by hand, verify that both emitted keys AND transitive lookups resolve the physical package `ref` rather than the local alias, and assert exact equality against the real consumer output.',
    );
  }

  // 2A. Buffered recorder / middleware downstream sink boundary
  const isBufferedSinkTask =
    RE_BUFFERED_SINK_SIGNAL.test(combinedProd) &&
    RE_BUFFERED_DELIVERY_SIGNAL.test(combinedSpecAndProd);
  if (!triggers.length && isBufferedSinkTask && !hasStatefulBoundaryProbeInTests(testAddedBlob, 'buffered_sink')) {
    triggers.push('f0_probe:stateful_lifecycle_boundary:buffered_sink');
    bullets.push(
      '[f0-traversal-boundary-probe] Before finishing, cross the real downstream delivery boundary in ONE test: execute the middleware against a fresh un-flushed downstream sink and assert the actual delivered status, headers, and body bytes on the downstream sink itself (verifying that no pre-flushed status flag silently skips `FlushTo` / downstream delivery).',
    );
  }

  // 2B. Outer rollback after nested commit + partial-load second-flush write-set boundary
  const isTxRollbackTask =
    RE_TX_ROLLBACK_SIGNAL.test(combinedProd) &&
    RE_TX_FLUSH_SIGNAL.test(combinedSpecAndProd);
  if (!triggers.length && isTxRollbackTask && !hasStatefulBoundaryProbeInTests(testAddedBlob, 'tx_rollback')) {
    triggers.push('f0_probe:stateful_lifecycle_boundary:tx_rollback');
    bullets.push(
      '[f0-traversal-boundary-probe] Before finishing, cross the full rollback + re-flush lifecycle boundary in ONE test: partially load an entity (subset of columns), commit a mutation inside a nested inner transaction, roll back the enclosing outer transaction, then mutate one loaded column and perform a SECOND `flush()` — asserting exact write-set column names, entity identity, updated value, and that unloaded columns remain untouched.',
    );
  }

  return {
    triggered: bullets.length > 0,
    triggers,
    bullets,
    primaryBullet: bullets[0] ?? null,
  };
}
