// Language-Agnostic $0-LLM Raw-vs-Filtered Representation Consumer Sweep & Multi-Edit Search Cluster Ranker (Study 5).
//
// Directly resolves OPA `run-2026-12-30` T73/T119 (`cmd/deps.go:145`):
// 1. Fixes `src/adapters/pi/search-ledger.mjs` lines 195-201 & 228 where `cluster.hits.size <= 6`
//    discarded 7..10-file multi-edit clusters once read AND `active.slice(0, 3)` FIFO buried
//    high-edit-count clusters behind early 1-edit exploration clusters.
// 2. Combines `git diff` accessor/field migration detection (>= 2 edited production files replacing
//    reads of a raw method/field like `.ParsedModules(`, `.RawModules(`, `.rawRecords(`) with
//    repo-wide sibling consumer enumeration boosted on entrypoint dirs (`cmd/`, `cli/`, `handlers/`,
//    `routes/`, `tools/`).
// 3. Enforces: "A file read or a passing package command alone establishes neither" — requires
//    migration, a distinguishing-input test on that consumer, or a grounded spec exception.
//
// QuickJS-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`,
// `statSync`, and `execFileSync` (no V8/Node runtime hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'vendor', '__pycache__', '.venv']);
const CODE_EXT_RE = /\.(?:go|mjs|js|cjs|ts|tsx|py|rs|java)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests)\/|_test\.go$|\.(?:test|spec)\.[a-z]+$|test_[^/]+\.py$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|handlers?|routes?|tools?|endpoints?|commands?)\//i;

// Common trivial/stdlib accessors never treated as domain raw representations
const IGNORE_ACCESSORS = new Set([
  'length', 'size', 'push', 'pop', 'map', 'filter', 'reduce', 'forEach', 'slice', 'join', 'split',
  'trim', 'toLowerCase', 'toUpperCase', 'get', 'set', 'has', 'delete', 'keys', 'values', 'entries',
  'String', 'Error', 'Format', 'Println', 'Printf', 'Sprintf', 'Append', 'Copy', 'Equal', 'DeepEqual',
]);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function walkCodeFiles(cwd) {
  const out = [];
  function walk(dir) {
    let entries;
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = join(dir, name);
      let lst;
      try { lst = lstatSync(abs); } catch { continue; }
      if (lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        walk(abs);
      } else if (lst.isFile() && CODE_EXT_RE.test(name)) {
        out.push(toPosix(relative(cwd, abs)));
      }
    }
  }
  walk(cwd);
  return out.sort();
}

function readSafe(cwd, rel) {
  try {
    const abs = join(cwd, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) return '';
    return readFileSync(abs, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Faithful mirror of `src/adapters/pi/search-ledger.mjs:195-260` (stock behavior):
 * - Drops >6-file clusters as soon as every hit was read (`uninspected.length === 0`).
 * - Returns only `.slice(0, 3)` clusters in FIFO turn order!
 */
export function evaluateStockSearchLedger({
  clusters = [],
  editedFiles = new Set(),
  readFiles = new Set(),
  ruledOutPaths = new Set(),
}) {
  const unresolved = [];
  for (const cluster of clusters) {
    const edited = [];
    const uninspected = [];
    const unedited = [];
    for (const hit of cluster.hits) {
      if (editedFiles.has(hit.path)) {
        edited.push(hit);
        continue;
      }
      if (ruledOutPaths.has(hit.path)) continue;
      unedited.push(hit);
      if (!readFiles.has(hit.path)) uninspected.push(hit);
    }
    if (edited.length === 0) continue;
    const actionable =
      uninspected.length > 0
        ? uninspected
        : cluster.hits.length <= 6
          ? unedited
          : [];
    if (actionable.length > 0) {
      unresolved.push({ id: cluster.id, turn: cluster.turn, edited, actionable });
    }
  }
  // Stock FIFO .slice(0, 3) cap!
  const surfaced = unresolved.slice(0, 3);
  return {
    surfacedClusters: surfaced,
    surfacedPaths: surfaced.flatMap((c) => c.actionable.map((a) => a.path)),
  };
}

/**
 * Upgraded `$0` Multi-Edit Search Cluster Ranker (fixes OPA T73/T119):
 * - Retains multi-edit clusters (`edited.length >= 2`, up to 24 hits) EVEN when all siblings were read!
 * - Ranks clusters by `(edited.length DESC, entrypointUneditedCount DESC, turn DESC)` instead of FIFO.
 * - Within each cluster, ranks entrypoint directories (`cmd/`, `cli/`, `handlers/`, `routes/`, `tools/`)
 *   ahead of internal library helpers!
 */
export function evaluateUpgradedSearchLedger({
  clusters = [],
  editedFiles = new Set(),
  readFiles = new Set(),
  ruledOutPaths = new Set(),
  maxClusters = 3,
}) {
  const unresolved = [];
  for (const cluster of clusters) {
    const edited = [];
    const uninspected = [];
    const unedited = [];
    for (const hit of cluster.hits) {
      if (editedFiles.has(hit.path)) {
        edited.push(hit);
        continue;
      }
      if (ruledOutPaths.has(hit.path)) continue;
      unedited.push(hit);
      if (!readFiles.has(hit.path)) uninspected.push(hit);
    }
    if (edited.length === 0) continue;
    // Key fix: multi-edit sibling patterns (`edited.length >= 2`) up to 24 files stay actionable even if read!
    const isMultiEditPattern = edited.length >= 2 && cluster.hits.length <= 24;
    const rawActionable = isMultiEditPattern
      ? unedited
      : uninspected.length > 0
        ? uninspected
        : cluster.hits.length <= 6
          ? unedited
          : [];
    if (rawActionable.length === 0) continue;

    const sortedActionable = [...rawActionable].sort((a, b) => {
      const aEntry = ENTRYPOINT_DIR_RE.test(a.path) ? 1 : 0;
      const bEntry = ENTRYPOINT_DIR_RE.test(b.path) ? 1 : 0;
      if (aEntry !== bEntry) return bEntry - aEntry;
      const aUninsp = readFiles.has(a.path) ? 0 : 1;
      const bUninsp = readFiles.has(b.path) ? 0 : 1;
      if (aUninsp !== bUninsp) return bUninsp - aUninsp;
      return a.path.localeCompare(b.path);
    });
    const entrypointUneditedCount = sortedActionable.filter((h) => ENTRYPOINT_DIR_RE.test(h.path)).length;
    unresolved.push({
      id: cluster.id,
      turn: cluster.turn,
      edited,
      actionable: sortedActionable,
      entrypointUneditedCount,
    });
  }

  unresolved.sort((a, b) => {
    if (a.edited.length !== b.edited.length) return b.edited.length - a.edited.length;
    if (a.entrypointUneditedCount !== b.entrypointUneditedCount) {
      return b.entrypointUneditedCount - a.entrypointUneditedCount;
    }
    return b.turn - a.turn;
  });

  const surfaced = unresolved.slice(0, maxClusters);
  return {
    surfacedClusters: surfaced,
    surfacedPaths: surfaced.flatMap((c) => c.actionable.map((a) => a.path)),
  };
}

/**
 * Parse `git diff HEAD` per file to detect raw accessors/fields that were replaced or migrated
 * across production consumer files (e.g. `- ...RawModules()` -> `+ ...EffectiveModules()`,
 * or `- ...rawRecords()` -> `+ ...visibleRecords()`).
 */
export function detectMigratedRawAccessorsFromGit(cwd) {
  let diff = '';
  try {
    diff = execFileSync('git', ['diff', '-U0', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }

  const perFile = new Map();
  let curFile = null;
  for (const line of diff.split(/\r?\n/)) {
    const fm = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (fm) {
      curFile = toPosix(fm[1]);
      if (!TEST_FILE_RE.test(curFile) && CODE_EXT_RE.test(curFile) && !perFile.has(curFile)) {
        perFile.set(curFile, { removed: new Set(), added: new Set() });
      }
      continue;
    }
    if (!curFile || !perFile.has(curFile)) continue;
    if (line.startsWith('-') && !line.startsWith('---')) {
      for (const m of line.matchAll(/\.([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
        if (!IGNORE_ACCESSORS.has(m[1])) perFile.get(curFile).removed.add(m[1]);
      }
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      for (const m of line.matchAll(/\.([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
        if (!IGNORE_ACCESSORS.has(m[1])) perFile.get(curFile).added.add(m[1]);
      }
    }
  }

  // Count in how many distinct production files an accessor was removed AND replaced by another accessor
  const removedFilesByAccessor = new Map();
  const replacementByAccessor = new Map();
  for (const [file, { removed, added }] of perFile.entries()) {
    for (const acc of removed) {
      if (added.has(acc)) continue; // Not migrated away in this file
      if (added.size === 0) continue;
      if (!removedFilesByAccessor.has(acc)) removedFilesByAccessor.set(acc, new Set());
      removedFilesByAccessor.get(acc).add(file);
      if (!replacementByAccessor.has(acc)) replacementByAccessor.set(acc, new Map());
      for (const rep of added) {
        replacementByAccessor.get(acc).set(rep, (replacementByAccessor.get(acc).get(rep) || 0) + 1);
      }
    }
  }

  const migrated = [];
  for (const [rawAccessor, files] of removedFilesByAccessor.entries()) {
    if (files.size < 2) continue; // High precision: requires >= 2 distinct consumer files migrating off it!
    const reps = [...(replacementByAccessor.get(rawAccessor)?.entries() || [])].sort((a, b) => b[1] - a[1]);
    migrated.push({
      rawAccessor,
      replacementAccessor: reps[0]?.[0] ?? null,
      migratedFiles: [...files].sort(),
    });
  }
  return migrated.sort((a, b) => b.migratedFiles.length - a.migratedFiles.length);
}

/**
 * Check whether an unmigrated consumer already has a distinguishing-input test in the working tree
 * (a test referencing both the consumer module/symbol AND a shadow/override/layer/multi-layer fixture).
 */
function hasDistinguishingTestForConsumer(cwd, consumerPath, allFiles) {
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
  const stem = consumerPath.split('/').pop().replace(/\.[^.]+$/, '');
  const dir = consumerPath.split('/').slice(0, -1).join('/');
  const shadowSignalRe = /\b(?:shadow|override|multi[-_ ]?layer|masked|hidden|precedence|filtered|deleted|tombstone)\b/i;

  for (const tf of testFiles) {
    const inSamePkg = dir && tf.startsWith(`${dir}/`);
    const body = readSafe(cwd, tf);
    const mentionsConsumer = inSamePkg || new RegExp(`\\b${stem}\\b`, 'i').test(body);
    if (mentionsConsumer && shadowSignalRe.test(body)) {
      return { covered: true, testFile: tf };
    }
  }
  return { covered: false, testFile: null };
}

/**
 * Main `$0` Representation-Consumer Sweep audit for Study 5.
 * Returns concise actionable bullets (`<= 2`) naming unmigrated raw-representation consumers,
 * explicitly reminding the builder to respect spec exceptions (raw-by-spec endpoints) rather than
 * blindly migrating them!
 */
export function runRepresentationConsumerSweep({ cwd }) {
  const migrated = detectMigratedRawAccessorsFromGit(cwd);
  if (migrated.length === 0) {
    return { triggered: false, migrated: [], unmigratedConsumers: [], bullets: [] };
  }

  const allFiles = walkCodeFiles(cwd);
  const prodFiles = allFiles.filter((f) => !TEST_FILE_RE.test(f));
  const unmigratedConsumers = [];

  for (const m of migrated) {
    const accRe = new RegExp(`\\.${m.rawAccessor}\\b`);
    const repRe = m.replacementAccessor ? new RegExp(`\\.${m.replacementAccessor}\\b`) : null;
    const defRe = new RegExp(`(?:^|\\n)\\s*(?:func\\s+\\([^)]+\\)\\s+${m.rawAccessor}\\b|(?:async\\s+)?${m.rawAccessor}\\s*\\([^)]*\\)\\s*\\{)`);

    for (const rel of prodFiles) {
      if (m.migratedFiles.includes(rel)) continue;
      const body = readSafe(cwd, rel);
      if (!accRe.test(body)) continue;
      // Skip the defining store/bundle file itself if it declares the raw method
      if (defRe.test(body)) continue;
      if (repRe && repRe.test(body)) continue;

      // Find exact line number of the raw read
      const lines = body.split(/\r?\n/);
      let hitLine = 1;
      for (let i = 0; i < lines.length; i += 1) {
        if (accRe.test(lines[i])) { hitLine = i + 1; break; }
      }

      const distTest = hasDistinguishingTestForConsumer(cwd, rel, allFiles);
      if (distTest.covered) continue;

      unmigratedConsumers.push({
        path: rel,
        line: hitLine,
        rawAccessor: m.rawAccessor,
        replacementAccessor: m.replacementAccessor,
        isEntrypoint: ENTRYPOINT_DIR_RE.test(rel),
        migratedCount: m.migratedFiles.length,
      });
    }
  }

  if (unmigratedConsumers.length === 0) {
    return { triggered: false, migrated, unmigratedConsumers: [], bullets: [] };
  }

  unmigratedConsumers.sort((a, b) => {
    if (a.isEntrypoint !== b.isEntrypoint) return b.isEntrypoint ? 1 : -1;
    if (a.migratedCount !== b.migratedCount) return b.migratedCount - a.migratedCount;
    return a.path.localeCompare(b.path);
  });

  const top = unmigratedConsumers.slice(0, 2);
  const bullets = top.map((c) => {
    const rep = c.replacementAccessor ? ` (siblings migrated to \`.${c.replacementAccessor}\`)` : '';
    return `Unmigrated raw-representation consumer \`${c.path}:${c.line}\` still reads \`.${c.rawAccessor}\`${rep} with no shadowed/distinguishing-input test. Check \`SPEC.md\`: either migrate it to the filtered view + add a shadowed-input test, OR leave it untouched if \`SPEC.md\` explicitly requires raw unfiltered output here.`;
  });

  return {
    triggered: true,
    migrated,
    unmigratedConsumers,
    bullets,
  };
}
