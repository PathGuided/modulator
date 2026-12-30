// Pre-review probe snapshot & post-review assertion-mutation ratchet (`pre-review-probe-ratchet`).
//
// Prevents authoritative-reviewer deference regressions (e.g. `go-chi` F0 6/6 -> Final 5/6 where the
// builder rewrote its own passing `workbench/probe/main.go` expectation `"opaque-chain-explain"` from
// `"/legacy/*"` to `"/legacy/x"` to match an off-spec review suggestion).
//
// QuickJS / embedded-bundle safe: uses only basic `node:fs` exports (`existsSync`, `lstatSync`,
// `readdirSync`, `readFileSync`, `statSync`) and `execFileSync` via `contradictory-evidence.mjs`.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import { rustProbeBodies } from '../lang-decls.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const MAX_PROBE_FILE_BYTES = 128 * 1024;
const MAX_WORKBENCH_FILES = 40;
const MAX_REPO_PROBE_FILES = 60;
const MAX_AUDIT_PROBES = 5;

const CODE_PROBE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.go', '.rs', '.rb', '.java', '.kt', '.c', '.cc', '.cpp', '.h', '.hpp',
  '.cs', '.php', '.ex', '.exs', '.dart', '.swift', '.scala', '.lua', '.zig', '.sh',
]);

const RE_PROBE_ASSERTION_LINE =
  /\b(?:assert[\w.]*|expect|expect_\w+|should\b|require\.\w+|check\s*\(|verify\w*\s*\(|deepStrictEqual|deepEqual|strictEqual|notEqual|notDeepEqual|throws|rejects|doesNotThrow|assertEqual|assertNotEqual|assertRaises|assertTrue|assertFalse|assertIn|assertIs|pytest\.raises|t\.(?:Fatal|Fatalf|Error|Errorf|FailNow)|assert_eq!|assert_ne!|matches!|refute[\w_]*)\b|(?<![=!<>])(?:===|!==|==|!=)(?!=)/;

const RE_COMMENT_OR_TRIVIAL =
  /^(?:\/\/|#|\/\*|\*|\*\/|--|<!--|;|\s*$|[{}()[\],;]+$)/;

const RE_IMPORT_OR_DECL_HEADER =
  /^\s*(?:import\b|from\s+\S+\s+import\b|export\b|use\s+\S|package\s+\w|mod\s+\w|#\[|(?:async\s+)?function\b|def\s+\w+|fn\s+\w+|func\s+\w+|(?:it|test|describe)\s*\()/;

function stripControlChars(text) {
  return String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

function readBoundedProbeText(absPath) {
  try {
    const st = lstatSync(absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_PROBE_FILE_BYTES) return null;
    const raw = readFileSync(absPath, 'utf8');
    if (raw.includes('\u0000')) return null;
    return raw;
  } catch {
    return null;
  }
}

export function extractProbeAssertionLines(sourceText) {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return [];
  const out = [];
  for (const rawLine of sourceText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length < 6) continue;
    if (RE_COMMENT_OR_TRIVIAL.test(trimmed)) continue;
    if (!RE_PROBE_ASSERTION_LINE.test(trimmed)) continue;
    out.push(trimmed.slice(0, 240));
  }
  return out;
}

export function extractProbeSetupLines(sourceText) {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return [];
  const out = [];
  for (const rawLine of sourceText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length < 8) continue;
    if (RE_COMMENT_OR_TRIVIAL.test(trimmed)) continue;
    if (RE_IMPORT_OR_DECL_HEADER.test(trimmed)) continue;
    if (RE_PROBE_ASSERTION_LINE.test(trimmed)) continue;
    out.push(trimmed.slice(0, 240));
  }
  return out;
}

function collectWorkbenchFiles(workbenchDir, subDir = workbenchDir, out = []) {
  if (!workbenchDir || !existsSync(subDir) || out.length >= MAX_WORKBENCH_FILES) return out;
  let entries = [];
  try {
    entries = readdirSync(subDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (out.length >= MAX_WORKBENCH_FILES) break;
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'target' || ent.name === '_build') {
      continue;
    }
    const full = join(subDir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      collectWorkbenchFiles(workbenchDir, full, out);
    } else if (ent.isFile() && CODE_PROBE_EXTS.has(extname(ent.name).toLowerCase())) {
      const rel = relative(workbenchDir, full).split(sep).join('/');
      if (rel && !rel.startsWith('..')) out.push({ relPath: `workbench/${rel}`, absPath: full });
    }
  }
  return out;
}

function isDedicatedProbeFile(relPath) {
  // Rust's #[cfg(test)] mod tests; lives in the parent of a tests.rs module.
  return isBaselineTestFilePath(relPath) || /(?:^|\/)tests\.rs$/.test(relPath);
}

function collectCheckoutTestFiles(cwd, subDir = cwd, depth = 0, out = []) {
  if (!cwd || !existsSync(subDir) || depth > 4 || out.length >= MAX_REPO_PROBE_FILES) return out;
  let entries = [];
  try {
    entries = readdirSync(subDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (out.length >= MAX_REPO_PROBE_FILES) break;
    if (
      ent.name.startsWith('.') ||
      ent.name === 'node_modules' ||
      ent.name === 'vendor' ||
      ent.name === 'target' ||
      ent.name === '_build' ||
      ent.name === 'dist' ||
      ent.name === 'build'
    ) {
      continue;
    }
    if (ent.isSymbolicLink()) continue;
    const full = join(subDir, ent.name);
    if (ent.isDirectory()) {
      collectCheckoutTestFiles(cwd, full, depth + 1, out);
    } else if (ent.isFile() && CODE_PROBE_EXTS.has(extname(ent.name).toLowerCase())) {
      const rel = relative(cwd, full).split(sep).join('/');
      if (rel && !rel.startsWith('..') && isDedicatedProbeFile(rel)) {
        out.push(rel);
      }
    }
  }
  return out;
}

function multisetSubtract(sourceLines, subtractLines) {
  const counts = new Map();
  for (const ln of subtractLines) {
    counts.set(ln, (counts.get(ln) ?? 0) + 1);
  }
  const diff = [];
  for (const ln of sourceLines) {
    const avail = counts.get(ln) ?? 0;
    if (avail > 0) {
      counts.set(ln, avail - 1);
    } else {
      diff.push(ln);
    }
  }
  return diff;
}

function repoAssertions(path, text) {
  if (isDedicatedProbeFile(path)) return extractProbeAssertionLines(text);
  if (path.endsWith('.rs')) return rustProbeBodies(text).flatMap(extractProbeAssertionLines);
  return [];
}

function repoSetupLines(path, text) {
  if (isDedicatedProbeFile(path)) return extractProbeSetupLines(text);
  if (path.endsWith('.rs')) return rustProbeBodies(text).flatMap(extractProbeSetupLines);
  return [];
}

export function createProbeRatchet() {
  // Keyed by normalized display path (`tests/foo.test.mjs` or `workbench/probe/main.go`).
  const snapshottedProbes = new Map();
  const auditedProbes = new Map();
  const assertionChanges = new WeakMap();
  let snapshotRound = 0;
  let lastHoldRound = 0;

  function reset() {
    snapshottedProbes.clear();
    auditedProbes.clear();
    snapshotRound = 0;
    lastHoldRound = 0;
  }

  /**
   * Capture builder-authored repository test files and `workbenchDir` probe scripts
   * immediately before the builder enters a post-review repair round.
   */
  function snapshotBeforeRepair({
    cwd = null,
    workbenchDir = null,
    editedPaths = [],
    changedFiles = [],
    untrackedFiles = [],
    reviewRound = 1,
  } = {}) {
    snapshotRound = Math.max(snapshotRound, Number(reviewRound) || 1);

    if (cwd) {
      const hasGitFileLists =
        (Array.isArray(changedFiles) && changedFiles.length > 0) ||
        (Array.isArray(untrackedFiles) && untrackedFiles.length > 0);
      const candidateRepoPaths = new Set([
        ...(Array.isArray(editedPaths) ? editedPaths : [...editedPaths]),
        ...(Array.isArray(changedFiles) ? changedFiles : []),
        ...(Array.isArray(untrackedFiles) ? untrackedFiles : []),
        // Only fall back to directory traversal when git status file lists were not supplied (e.g. non-git temp dirs),
        // keeping 20,000-file monorepos (Kubernetes, Django, Oxc) O(dirty files) fast and immune to alphabetical truncation.
        ...(hasGitFileLists ? [] : collectCheckoutTestFiles(cwd)),
      ]);
      let repoCount = 0;
      for (const rawPath of candidateRepoPaths) {
        if (repoCount >= MAX_REPO_PROBE_FILES) break;
        const resolved = resolveInsideCheckout(cwd, String(rawPath ?? ''));
        if (!resolved.ok || !resolved.relPath || resolved.relPath === '.') continue;
        const rel = resolved.relPath.replaceAll('\\', '/');
        const text = readBoundedProbeText(resolved.absPath);
        if (!text) continue;
        const assertions = repoAssertions(rel, text);
        if (assertions.length === 0) continue;
        const setupLines = repoSetupLines(rel, text);
        repoCount += 1;
        // Preserve the earliest assertion baseline unless this file is newly added in a later round,
        // and union in any newly added assertions from later pre-review snapshots.
        const prev = snapshottedProbes.get(rel);
        if (!prev) {
          snapshottedProbes.set(rel, {
            path: rel,
            zone: 'repo',
            absPath: resolved.absPath,
            round: snapshotRound,
            assertions,
            setupLines,
          });
        } else {
          const extra = multisetSubtract(assertions, prev.assertions);
          if (extra.length > 0) {
            prev.assertions = [...prev.assertions, ...extra];
          }
          const extraSetup = multisetSubtract(setupLines, prev.setupLines ?? []);
          if (extraSetup.length > 0) {
            prev.setupLines = [...(prev.setupLines ?? []), ...extraSetup];
          }
        }
      }
    }

    if (workbenchDir && existsSync(workbenchDir)) {
      const wbRoot = resolve(workbenchDir);
      for (const wf of collectWorkbenchFiles(wbRoot)) {
        const text = readBoundedProbeText(wf.absPath);
        if (!text) continue;
        const assertions = extractProbeAssertionLines(text);
        if (assertions.length === 0) continue;
        const setupLines = extractProbeSetupLines(text);
        const prev = snapshottedProbes.get(wf.relPath);
        if (!prev) {
          snapshottedProbes.set(wf.relPath, {
            path: wf.relPath,
            zone: 'workbench',
            absPath: wf.absPath,
            round: snapshotRound,
            assertions,
            setupLines,
          });
        } else {
          const extra = multisetSubtract(assertions, prev.assertions);
          if (extra.length > 0) {
            prev.assertions = [...prev.assertions, ...extra];
          }
          const extraSetup = multisetSubtract(setupLines, prev.setupLines ?? []);
          if (extraSetup.length > 0) {
            prev.setupLines = [...(prev.setupLines ?? []), ...extraSetup];
          }
        }
      }
    }

    return snapshottedProbes.size;
  }

  /**
   * Compare current on-disk repo test files and workbench probes against the pre-review snapshot.
   * Pure additions of new assertions or new test cases cancel out cleanly (`removedAssertions = []`).
   */
  function evaluate({
    cwd = null,
    workbenchDir = null,
    reconciledProbes = [],
  } = {}) {
    if (snapshottedProbes.size === 0) {
      return {
        snapshotRound,
        trackedCount: 0,
        mutatedProbes: [],
        setupChangedProbes: [],
        unreconciledProbes: [],
        reconciledProbes: [],
      };
    }

    const recMap = new Map();
    for (const rec of Array.isArray(reconciledProbes) ? reconciledProbes : []) {
      if (rec && typeof rec.probe_file === 'string' && typeof rec.spec_quote === 'string' && rec.spec_quote.trim()) {
        const normKey = posix.normalize(rec.probe_file.trim().replaceAll('\\', '/')).replace(/^\.\//, '');
        recMap.set(normKey, rec);
      }
    }

    const mutatedProbes = [];
    const setupChangedProbes = [];
    const unreconciled = [];
    const reconciled = [];

    for (const item of snapshottedProbes.values()) {
      let absTarget = item.absPath;
      if (item.zone === 'repo' && cwd) {
        const res = resolveInsideCheckout(cwd, item.path);
        absTarget = res.ok ? res.absPath : null;
      } else if (item.zone === 'workbench' && workbenchDir) {
        const sub = item.path.replace(/^workbench\//, '');
        absTarget = resolve(workbenchDir, sub);
      }

      const currentText = absTarget && existsSync(absTarget) ? readBoundedProbeText(absTarget) : null;
      const deleted = currentText === null;
      const currentAssertions = deleted ? [] : item.zone === 'repo'
        ? repoAssertions(item.path, currentText)
        : extractProbeAssertionLines(currentText);
      const currentSetup = deleted ? [] : item.zone === 'repo'
        ? repoSetupLines(item.path, currentText)
        : extractProbeSetupLines(currentText);
      const removedAssertions = multisetSubtract(item.assertions, currentAssertions);
      const removedSetupLines = multisetSubtract(item.setupLines ?? [], currentSetup);
      const addedSetupLines = deleted ? [] : multisetSubtract(currentSetup, item.setupLines ?? []);

      if (removedSetupLines.length > 0 && !deleted) {
        setupChangedProbes.push({
          path: item.path,
          zone: item.zone,
          round: item.round,
          removedSetupCount: removedSetupLines.length,
          removedSetupLines: removedSetupLines.slice(0, 4),
          addedSetupLines: addedSetupLines.slice(0, 4),
          assertionsUnchanged: removedAssertions.length === 0,
        });
      }

      if (removedAssertions.length === 0) continue;

      const addedAssertions = deleted ? [] : multisetSubtract(currentAssertions, item.assertions);
      const digestInput = `${item.path}\n-\n${removedAssertions.join('\n')}\n+\n${addedAssertions.join('\n')}`;
      const diffDigest = createHash('sha256').update(digestInput).digest('hex');

      const record = {
        path: item.path,
        zone: item.zone,
        round: item.round,
        deleted,
        diffDigest,
        removedCount: removedAssertions.length,
        removedAssertions: removedAssertions.slice(0, 5),
        addedAssertions: addedAssertions.slice(0, 5),
        removedSetupLines: removedSetupLines.slice(0, 4),
        addedSetupLines: addedSetupLines.slice(0, 4),
      };
      assertionChanges.set(record, { current: currentAssertions, removed: removedAssertions });
      mutatedProbes.push(record);

      const rec = recMap.get(item.path);
      if (rec && (!rec.diffDigest || rec.diffDigest === diffDigest)) {
        reconciled.push({ ...record, specQuote: rec.spec_quote });
      } else {
        unreconciled.push(record);
      }
    }

    return {
      snapshotRound,
      trackedCount: snapshottedProbes.size,
      mutatedProbes,
      setupChangedProbes,
      unreconciledProbes: unreconciled,
      reconciledProbes: reconciled,
    };
  }

  function recordAudit(snapshot) {
    if (!snapshot) return;
    // Keep prior coverage for mutations omitted by this audit's display limit.
    const stillMutated = new Set(snapshot.mutatedProbes.map(probe => probe.path));
    for (const path of auditedProbes.keys()) {
      if (!stillMutated.has(path)) auditedProbes.delete(path);
    }
    for (const probe of snapshot.mutatedProbes.slice(0, MAX_AUDIT_PROBES)) {
      auditedProbes.set(probe.path, probe);
    }
  }

  function hasUnauditedMutations(snapshot) {
    return snapshot?.unreconciledProbes.some(probe => {
      const audited = auditedProbes.get(probe.path);
      if (!audited || probe.deleted !== audited.deleted) return true;
      const covered = assertionChanges.get(audited);
      const change = assertionChanges.get(probe);
      // Later repair snapshots can track assertions an earlier audit did not see.
      return multisetSubtract(change.removed, covered.removed).length > 0 ||
        multisetSubtract(covered.current, change.current).length > 0;
    }) ?? false;
  }

  function peekFinishHold(snapshot, { rejectionHelp, fixHelp } = {}) {
    if (!snapshot || snapshotRound <= 0 || lastHoldRound >= snapshotRound) return null;
    if (!Array.isArray(snapshot.unreconciledProbes) || snapshot.unreconciledProbes.length === 0) return null;

    const lines = [
      '[pre-review-probe-ratchet] During repair, pre-review probe/test assertions were modified or removed:',
    ];
    for (const p of snapshot.unreconciledProbes.slice(0, 4)) {
      const beforeStr = p.removedAssertions.slice(0, 2).map((s) => JSON.stringify(stripControlChars(s))).join('; ');
      const afterStr = p.deleted
        ? '(probe file deleted)'
        : p.addedAssertions.length > 0
          ? `replaced with ${p.addedAssertions.slice(0, 2).map((s) => JSON.stringify(stripControlChars(s))).join('; ')}`
          : '(assertion removed)';
      lines.push(`- ${p.path}: pre-review assertion ${beforeStr} -> ${afterStr}`);
    }
    lines.push(
      'Do NOT rewrite a passing pre-review assertion merely to conform to a review suggestion. Independently re-read the governing specification clause first:',
      [
        '1. If the specification supports your original assertion, restore the behavior and assertion. Reject only a finding that conflicts with that requirement.',
        rejectionHelp,
      ].filter(Boolean).join(' '),
      [
        '2. Only if the specification proves the original assertion wrong, keep the corrected assertion and re-verify it. Report any finding you addressed as fixed. Changing an assertion alone does not require rejecting a finding.',
        fixHelp,
      ].filter(Boolean).join(' '),
    );
    return lines.join('\n');
  }

  function markFinishHoldDelivered() {
    if (snapshotRound > 0) {
      lastHoldRound = snapshotRound;
    }
  }

  function getState() {
    return {
      snapshotRound,
      lastHoldRound,
      trackedPaths: [...snapshottedProbes.keys()],
    };
  }

  return {
    reset,
    snapshotBeforeRepair,
    evaluate,
    recordAudit,
    hasUnauditedMutations,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * Format mutated pre-review probe/test assertions for an independent follow-up reviewer.
 * Repository test lines are already inside the reviewed diff and are shown bounded;
 * out-of-checkout `workbench/*` probes omit raw lines to preserve workspace privacy boundaries.
 */
export function formatProbeRatchetAuditBlock(snapshot, { includeSetupChanges = false } = {}) {
  const hasAssertionChanges = Boolean(snapshot && Array.isArray(snapshot.mutatedProbes) && snapshot.mutatedProbes.length > 0);
  const setupOnly = includeSetupChanges && Array.isArray(snapshot?.setupChangedProbes)
    ? snapshot.setupChangedProbes
    : [];
  if (!hasAssertionChanges && setupOnly.length === 0) {
    return '';
  }
  const lines = [];
  if (hasAssertionChanges) {
    lines.push(
      'Pre-review probe assertions modified during repair (independently compare the pre-repair expectation against <spec> before approving — builders sometimes overwrite passing spec-accurate checks to appease an earlier review suggestion):',
    );
    for (const p of snapshot.mutatedProbes.slice(0, MAX_AUDIT_PROBES)) {
      if (p.zone === 'repo') {
        const before = p.removedAssertions.slice(0, 2).map((s) => JSON.stringify(stripControlChars(s))).join('; ');
        const after = p.deleted
          ? 'file deleted'
          : p.addedAssertions.length > 0
            ? p.addedAssertions.slice(0, 2).map((s) => JSON.stringify(stripControlChars(s))).join('; ')
            : 'assertion deleted';
        lines.push(`- ${p.path}: pre-repair ${before} -> post-repair ${after}`);
      } else {
        lines.push(
          `- ${p.path}: ${p.removedCount} pre-repair probe assertion(s) ${p.deleted ? 'deleted' : 'modified'} during repair (verify the affected edge case directly against <spec>)`,
        );
      }
    }
  }
  if (setupOnly.length > 0) {
    lines.push(
      'Pre-review probe setup or inputs modified during repair (verify whether production code now handles the ORIGINAL pre-repair input as <spec> requires, or if changing the probe setup bypassed the failing input):',
    );
    for (const s of setupOnly.slice(0, 4)) {
      if (s.zone === 'repo') {
        const before = s.removedSetupLines.slice(0, 2).map((x) => JSON.stringify(stripControlChars(x))).join('; ');
        const after = s.addedSetupLines.length > 0
          ? s.addedSetupLines.slice(0, 2).map((x) => JSON.stringify(stripControlChars(x))).join('; ')
          : 'setup line removed';
        lines.push(`- ${s.path}: pre-repair input/setup ${before} -> post-repair ${after}`);
      } else {
        lines.push(
          `- ${s.path}: ${s.removedSetupCount} pre-repair probe input/setup line(s) modified during repair while rerunning (verify the original default/unmodified input against <spec>)`,
        );
      }
    }
  }
  return lines.join('\n');
}
