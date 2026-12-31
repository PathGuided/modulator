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
  '.test', '.snap',
]);

const RE_INLINE_DIAGNOSTIC_EXPECTATION =
  /\b(?:reveal_type|assert_type)\s*\(|#\s*[ENW]:\s+\S|\/\/\s*(?:ERROR\b|WARN(?:ING)?\b|@ts-expect-error\b|expected-error\b|want\b|~\^)/;

const RE_PROBE_ASSERTION_LINE =
  /\b(?:assert[\w.]*|expect|expect_\w+|reveal_type|assert_type|should\b|require\.\w+|check\s*\(|verify\w*\s*\(|deepStrictEqual|deepEqual|strictEqual|notEqual|notDeepEqual|throws|rejects|doesNotThrow|assertEqual|assertNotEqual|assertRaises|assertTrue|assertFalse|assertIn|assertIs|pytest\.raises|t\.(?:Fatal|Fatalf|Error|Errorf|FailNow)|assert_eq!|assert_ne!|matches!|refute[\w_]*)\b|(?<![=!<>])(?:===|!==|==|!=)(?!=)|#\s*[ENW]:\s+\S|\/\/\s*(?:ERROR\b|WARN(?:ING)?\b|@ts-expect-error\b|expected-error\b|want\b|~\^)/;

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
    const isDiagExpectation = RE_INLINE_DIAGNOSTIC_EXPECTATION.test(trimmed);
    if (!isDiagExpectation && RE_COMMENT_OR_TRIVIAL.test(trimmed)) continue;
    if (!isDiagExpectation && !RE_PROBE_ASSERTION_LINE.test(trimmed)) continue;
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
    if (RE_INLINE_DIAGNOSTIC_EXPECTATION.test(trimmed)) continue;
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

const JAVA_COLLECTION_ALIASES = new Map([
  ['Collections.emptyList', 'List.of'],
  ['Collections.singletonList', 'List.of'],
  ['Arrays.asList', 'List.of'],
  ['Collections.emptySet', 'Set.of'],
  ['Collections.singleton', 'Set.of'],
  ['Collections.emptyMap', 'Map.of'],
  ['Collections.singletonMap', 'Map.of'],
]);

function normalizeJavaAssertion(line) {
  // Consume literals intact so a change in the expected string remains visible.
  return line.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:java\.util\.)?((?:Collections|Arrays)\.\w+)\s*\(/g,
    (match, method) => JAVA_COLLECTION_ALIASES.has(method) ? JAVA_COLLECTION_ALIASES.get(method) + '(' : match,
  );
}

function subtractAssertions(path, source, subtract) {
  return multisetSubtract(source, subtract, path.endsWith('.java') ? normalizeJavaAssertion : undefined);
}

function multisetSubtract(sourceLines, subtractLines, keyOf = (line) => line) {
  const counts = new Map();
  for (const ln of subtractLines) {
    const k = keyOf(ln);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const diff = [];
  for (const ln of sourceLines) {
    const k = keyOf(ln);
    const avail = counts.get(k) ?? 0;
    if (avail > 0) {
      counts.set(k, avail - 1);
    } else {
      diff.push(ln);
    }
  }
  return diff;
}

const CONSTANT_DISCARD_EXPR_RE =
  /^(?:false|False|null|None|nil|Err\s*\(|return\s+(?:false|False|null|None|nil|Err\s*\())\b/;

function countBraceDelta(text) {
  let delta = 0;
  for (const ch of String(text ?? '')) {
    if (ch === '{') delta += 1;
    else if (ch === '}') delta -= 1;
  }
  return delta;
}

function extractConditionalArmsFromWindow(lines) {
  const arms = [];
  let currentHeader = null;
  let bodyTokens = [];
  let armBraceDepth = 0;
  const flushArm = () => {
    if (currentHeader) {
      arms.push({
        header: currentHeader,
        body: bodyTokens.join(' ').trim(),
      });
    }
    currentHeader = null;
    bodyTokens = [];
    armBraceDepth = 0;
  };
  for (const raw of lines) {
    const t = String(raw ?? '')
      .replace(/\/\/.*$/, '')
      .replace(/(?:^|\s)#.*$/, '')
      .trim();
    if (!t) continue;
    const armM =
      /^(?:\}\s*|(?:(?:let|const|var|val|return)\s+(?:mut\s+)?(?:[A-Za-z_$][\w$]*\s*(?::[^={]+)?=\s*)?))?(else\s+if\b[^{:]*|elif\b[^:]*|if\b[^{:]*|else\b|case\s+[^:]+:|[A-Za-z0-9_:|().]+\s*=>)/.exec(
        t,
      );
    if (armM) {
      flushArm();
      currentHeader = armM[1].replace(/\s+/g, ' ').trim();
      const tail = t.slice(armM[0].length);
      armBraceDepth = countBraceDelta(tail);
      const inlineRest = tail.replace(/^[{:\s]+|[};,\s]+$/g, '').trim();
      if (inlineRest) bodyTokens.push(inlineRest);
      continue;
    }
    if (t === '}' || t === '};') {
      if (currentHeader) {
        armBraceDepth += countBraceDelta(t);
        if (armBraceDepth <= 0) flushArm();
      }
      continue;
    }
    if (currentHeader) {
      armBraceDepth += countBraceDelta(t);
      bodyTokens.push(t.replace(/^[{\s]+|[};,\s]+$/g, '').trim());
      if (armBraceDepth < 0) flushArm();
    }
  }
  flushArm();
  return arms;
}

function detectFileBranchScopeGap(relPath, beforeText, afterText, addedAssertionCount) {
  if (!beforeText || !afterText || beforeText === afterText) return null;
  const bLines = beforeText.split(/\r?\n/);
  const aLines = afterText.split(/\r?\n/);

  // Find bounding diff window via prefix/suffix match
  let pre = 0;
  const minLen = Math.min(bLines.length, aLines.length);
  while (pre < minLen && bLines[pre] === aLines[pre]) pre += 1;
  let suf = 0;
  while (
    suf < minLen - pre &&
    bLines[bLines.length - 1 - suf] === aLines[aLines.length - 1 - suf]
  ) {
    suf += 1;
  }

  const bStart = Math.max(0, pre - 4);
  const bEnd = Math.min(bLines.length, bLines.length - suf + 4);
  const aStart = Math.max(0, pre - 4);
  const aEnd = Math.min(aLines.length, aLines.length - suf + 4);
  if (bEnd - bStart > 140 || aEnd - aStart > 140) return null;

  const beforeArms = extractConditionalArmsFromWindow(bLines.slice(bStart, bEnd));
  const afterArms = extractConditionalArmsFromWindow(aLines.slice(aStart, aEnd));
  if (beforeArms.length < 2 || afterArms.length < 2) return null;

  const beforeByHeader = new Map(beforeArms.map((a) => [a.header, a.body]));
  const changedArms = [];
  let constantFlippedArm = null;
  let droppedDisjunctArm = null;

  for (const arm of afterArms) {
    const prevBody = beforeByHeader.get(arm.header);
    if (prevBody === undefined) {
      changedArms.push(arm);
      continue;
    }
    if (prevBody !== arm.body) {
      changedArms.push({ header: arm.header, beforeBody: prevBody, afterBody: arm.body });
      if (
        prevBody &&
        !CONSTANT_DISCARD_EXPR_RE.test(prevBody) &&
        CONSTANT_DISCARD_EXPR_RE.test(arm.body)
      ) {
        constantFlippedArm = { header: arm.header, beforeBody: prevBody, afterBody: arm.body };
      }
      if ((/\|\||\bor\b/.test(prevBody) && !/\|\||\bor\b/.test(arm.body))) {
        droppedDisjunctArm = { header: arm.header, beforeBody: prevBody, afterBody: arm.body };
      }
    }
  }

  if (changedArms.length < 2) return null;
  if (!constantFlippedArm && !droppedDisjunctArm) return null;
  if (addedAssertionCount >= changedArms.length) return null;

  const highlight = constantFlippedArm ?? droppedDisjunctArm;
  return {
    path: relPath,
    modifiedArmsCount: changedArms.length,
    addedAssertionCount,
    flippedArmHeader: highlight.header,
    beforeExpr: highlight.beforeBody.slice(0, 80),
    afterExpr: highlight.afterBody.slice(0, 80),
  };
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
  const snapshottedProdSources = new Map();
  const auditedProbes = new Map();
  const assertionChanges = new WeakMap();
  let snapshotRound = 0;
  let hasPreRereadSnapshot = false;
  let lastHoldRound = 0;

  function reset() {
    snapshottedProbes.clear();
    snapshottedProdSources.clear();
    auditedProbes.clear();
    snapshotRound = 0;
    hasPreRereadSnapshot = false;
    lastHoldRound = 0;
  }

  function captureProdSources(cwd, candidatePaths) {
    if (!cwd) return;
    let count = 0;
    for (const rawPath of candidatePaths) {
      if (count >= 40) break;
      const resolved = resolveInsideCheckout(cwd, String(rawPath ?? ''));
      if (!resolved.ok || !resolved.relPath || resolved.relPath === '.') continue;
      const rel = resolved.relPath.replaceAll('\\', '/');
      if (isDedicatedProbeFile(rel) || !CODE_PROBE_EXTS.has(extname(rel).toLowerCase())) continue;
      const text = readBoundedProbeText(resolved.absPath);
      if (text == null) continue;
      count += 1;
      // Keep the earliest pre-reread / pre-repair snapshot per modified production file until audited
      if (!snapshottedProdSources.has(rel)) {
        snapshottedProdSources.set(rel, text);
      }
    }
  }

  /**
   * Capture pre-reread (F0) test, workbench, and modified production baselines immediately before
   * a `late-spec-recall` / `sprinter-closeout-spec-recall` hold (`reviewRound = 0`), without arming
   * pre-Review-1 builder finish holds (`snapshotRound` stays `0`).
   */
  function snapshotBeforeLateEdit({
    cwd = null,
    workbenchDir = null,
    editedPaths = [],
    changedFiles = [],
    untrackedFiles = [],
  } = {}) {
    hasPreRereadSnapshot = true;
    const candidatePaths = new Set([
      ...(Array.isArray(editedPaths) ? editedPaths : [...editedPaths]),
      ...(Array.isArray(changedFiles) ? changedFiles : []),
      ...(Array.isArray(untrackedFiles) ? untrackedFiles : []),
    ]);
    captureProdSources(cwd, candidatePaths);
    return snapshotBeforeRepair({
      cwd,
      workbenchDir,
      editedPaths,
      changedFiles,
      untrackedFiles,
      reviewRound: snapshotRound, // preserve 0 before Review 1 so builder finish holds stay post-review only
    });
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
    if (Number(reviewRound) > 0) {
      snapshotRound = Math.max(snapshotRound, Number(reviewRound));
      // Refresh production baseline at the start of each post-review repair round
      snapshottedProdSources.clear();
      const prodCandidates = new Set([
        ...(Array.isArray(editedPaths) ? editedPaths : [...editedPaths]),
        ...(Array.isArray(changedFiles) ? changedFiles : []),
        ...(Array.isArray(untrackedFiles) ? untrackedFiles : []),
      ]);
      captureProdSources(cwd, prodCandidates);
    }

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
          const extra = subtractAssertions(prev.path, assertions, prev.assertions);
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
          const extra = subtractAssertions(prev.path, assertions, prev.assertions);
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
    if (snapshottedProbes.size === 0 && snapshottedProdSources.size === 0) {
      return {
        snapshotRound,
        trackedCount: 0,
        mutatedProbes: [],
        setupChangedProbes: [],
        branchScopeGaps: [],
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
    let totalAddedAssertions = 0;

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
      const removedAssertions = subtractAssertions(item.path, item.assertions, currentAssertions);
      const addedAssertions = deleted
        ? []
        : subtractAssertions(item.path, currentAssertions, item.assertions);
      totalAddedAssertions += addedAssertions.length;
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

    const branchScopeGaps = [];
    if (cwd && snapshottedProdSources.size > 0) {
      for (const [relPath, beforeText] of snapshottedProdSources.entries()) {
        const res = resolveInsideCheckout(cwd, relPath);
        if (!res.ok) continue;
        const afterText = existsSync(res.absPath) ? readBoundedProbeText(res.absPath) : null;
        if (!afterText) continue;
        const gap = detectFileBranchScopeGap(relPath, beforeText, afterText, totalAddedAssertions);
        if (gap) branchScopeGaps.push(gap);
      }
    }

    return {
      snapshotRound,
      trackedCount: snapshottedProbes.size,
      mutatedProbes,
      setupChangedProbes,
      branchScopeGaps,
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
      return subtractAssertions(probe.path, change.removed, covered.removed).length > 0 ||
        subtractAssertions(probe.path, covered.current, change.current).length > 0;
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

  function hasSnapshot() {
    return hasPreRereadSnapshot || snapshotRound > 0 || snapshottedProbes.size > 0 || snapshottedProdSources.size > 0;
  }

  function getState() {
    return {
      snapshotRound,
      hasPreRereadSnapshot,
      lastHoldRound,
      trackedPaths: [...snapshottedProbes.keys()],
      trackedProdPaths: [...snapshottedProdSources.keys()],
    };
  }

  return {
    reset,
    hasSnapshot,
    snapshotBeforeLateEdit,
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
 * Format mutated pre-review probe/test assertions and late-edit branch-scope gaps for an independent reviewer.
 * Repository test lines are already inside the reviewed diff and are shown bounded;
 * out-of-checkout `workbench/*` probes omit raw lines to preserve workspace privacy boundaries.
 */
export function formatProbeRatchetAuditBlock(snapshot, { includeSetupChanges = false } = {}) {
  const hasAssertionChanges = Boolean(snapshot && Array.isArray(snapshot.mutatedProbes) && snapshot.mutatedProbes.length > 0);
  const setupOnly = includeSetupChanges && Array.isArray(snapshot?.setupChangedProbes)
    ? snapshot.setupChangedProbes
    : [];
  const branchGaps = Array.isArray(snapshot?.branchScopeGaps) ? snapshot.branchScopeGaps : [];
  if (!hasAssertionChanges && setupOnly.length === 0 && branchGaps.length === 0) {
    return '';
  }
  const lines = [];
  if (branchGaps.length > 0) {
    lines.push(
      '[late-edit-branch-scope-gap] Late pre-review or repair production edits modified multiple conditional branches without matching positive-control coverage:',
    );
    for (const g of branchGaps.slice(0, 4)) {
      lines.push(
        `- ${g.path}: modified ${g.modifiedArmsCount} conditional arms (including \`${stripControlChars(g.flippedArmHeader)}\`: ${JSON.stringify(stripControlChars(g.beforeExpr))} -> ${JSON.stringify(stripControlChars(g.afterExpr))}) while test edits added ${g.addedAssertionCount} assertion(s). Independently verify every modified branch against <spec> (approve if <spec> intentionally requires the new branch outcome; request changes if an existing sibling branch contract lost required behavior or positive-control coverage).`,
      );
    }
  }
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
