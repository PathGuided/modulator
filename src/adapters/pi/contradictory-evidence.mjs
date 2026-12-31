// Persistent Contradictory-Evidence & Test-Failure Lifecycle Ledger (`contradictory-evidence-ledger`).
// Tracks observed test failures, modified HEAD baseline test expectations, selector-narrowing evasion,
// abandoned failing checks, same-revision transient flakes, and retry-exhausted finish gates across
// build completion, certification validation, and isolated review.
// Pure Node >=22.19 ESM, deterministic, $0-LLM.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { auditCommand } from '../../junior-protocol.mjs';
import { testCaseName, testCheckKey } from '../../shell-command.mjs';

const DEFAULT_GIT_DIFF_TIMEOUT_MS = 5_000;
const DEFAULT_GIT_MAX_BUFFER = 8 * 1024 * 1024;
const MAX_TRACKED_CHECKS = 200;
const MAX_RUNS_PER_CHECK = 24;

const RE_NON_TEST_MANIFEST_OR_DOC =
  /(?:^|\/)(?:README|CHANGELOG|HISTORY|AUTHORS|CONTRIBUTORS|LICENSE|COPYING|NOTICE)(?:\.[A-Za-z0-9]+)?$|(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig(?:\.[^/]+)?\.json|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|mix\.(?:exs|lock)|pyproject\.toml|poetry\.lock|uv\.lock|Makefile|justfile)$/i;

const RE_BASELINE_TEST_DIR =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data|__snapshots__|baselines)\//i;
const RE_BASELINE_TEST_FILE =
  /(?:^|\/)test_[^/]+\.[A-Za-z0-9]+$|[._-](?:test|spec|tests)\.[A-Za-z0-9]+$|Test\.(?:java|kt|scala|cs|php|swift)$|\.(?:test|snap)$/i;

const RE_PURE_PUNCTUATION = /^[\s{}()[\];,]*$/;
const RE_IMPORT_OR_HEADER =
  /^\s*(?:import\b|from\s+\S+\s+import\b|export\s+\*\s+from\b|use\s+[A-Za-z0-9_:{}*,\s]+;?\s*$|#include\b|package\s+[A-Za-z0-9_.]+\s*;?\s*$|mod\s+[A-Za-z0-9_]+\s*;\s*$|const\s+\S+\s*=\s*require\()/;
const RE_DIAGNOSTIC_COMMENT =
  /(?:#\s*[ENW]:\s+\S|\/\/\s*(?:ERROR\b|WARN(?:ING)?\b|@ts-expect-error\b|expected-error\b|want\b|~\^))/;
const RE_ORDINARY_COMMENT = /^\s*(?:\/\/|\/\*|\*(?:\s|$)|#(?!\[)|--|;;)/;
const RE_GOLDEN_OR_SNAPSHOT_TEST_PATH =
  /(?:^|\/)(?:test-data|__snapshots__|baselines)\/|\.(?:test|snap)$/i;
const RE_CODE_EXPECTATION_LINE =
  /\b(?:assert\w*|expect\w*|refute\w*|reveal_type|assert_type|should\b|must\b|raises?\b|throws?\b|rejects?\b|strictEqual|deepEqual|deepStrictEqual|toBe\w*|toEqual\w*|toMatch\w*|toThrow\w*|toContain\w*|toHave\w*|do_execsql_test|do_catchsql_test|expected\w*|want\w*)\b|(?:#\s*[ENW]:\s+\S|\/\/\s*(?:ERROR\b|WARN(?:ING)?\b|@ts-expect-error\b|expected-error\b|want\b|~\^))|\bt\.(?:Error|Fatal|Fail)\w*\b|\brequire\.(?:Equal|NoError|Error|True|False)\b/i;

const RE_NARROW_SELECTOR =
  /(?:^|\s)(?:-k|--grep|-g|-t|-run|--filter|--test-name-pattern|--only|--lf|--last-failed)(?:=|\s|$)|::\S+|_test\.exs:\d+\b/;

const RE_FULL_SUITE_CMD =
  /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|node\s+--test|pytest|python3?\s+-m\s+(?:pytest|unittest)|cargo\s+test(?:\s+--workspace)?|go\s+test\s+\.\/\.\.\.|mix\s+test)$/;

const RE_STATIC_ONLY_CMD =
  /(?:^|\s)(?:tsc|vue-tsc|pyright|mypy|ruff|eslint|biome|flake8|golangci-lint)\b|\bcargo\s+(?:check|clippy)\b|\bmix\s+compile\b|\bnode\s+(?:--no-warnings\s+)?(?:-c|--check)\b/;

/**
 * True when `relPath` is an executable test, fixture-test, golden, or snapshot file
 * whose committed `HEAD` contents define baseline regression expectations.
 */
export function isBaselineTestFilePath(relPath) {
  const norm = String(relPath ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
  if (!norm || RE_NON_TEST_MANIFEST_OR_DOC.test(norm)) return false;
  if (/\.d\.[cm]?ts$/i.test(norm) && !RE_BASELINE_TEST_DIR.test(norm)) return false;
  return RE_BASELINE_TEST_DIR.test(norm) || RE_BASELINE_TEST_FILE.test(norm);
}

export function hasNarrowTestSelector(command) {
  return RE_NARROW_SELECTOR.test(String(command ?? '').trim());
}

function isStaticOnlyCommand(command) {
  const s = String(command ?? '').trim();
  if (!s) return false;
  if (/\b(?:pytest|vitest|jest|mocha)\b|\bnode\s+[^\n]*--test\b|\bgo\s+test\b|\bcargo\s+test\b|\bmix\s+test\b/.test(s)) {
    return false;
  }
  return RE_STATIC_ONLY_CMD.test(s);
}

function isFullSuiteTestCommand(command) {
  const clean = String(command ?? '')
    .trim()
    .replace(/^(?:cd\s+\S+\s*&&\s*)?(?:(?:[A-Za-z_]\w*=\S+\s+)*)/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return RE_FULL_SUITE_CMD.test(clean);
}

function runnerFamily(command) {
  const s = String(command ?? '').trim();
  if (/\b(?:pytest|unittest)\b/.test(s)) return 'python';
  if (/\bgo\s+test\b/.test(s)) return 'go';
  if (/\bcargo\s+test\b/.test(s)) return 'rust';
  if (/\bmix\s+test\b|\bbin\/elixir\b/.test(s)) return 'elixir';
  if (/\b(?:node\s+[^\n]*--test|npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|yarn\s+(?:run\s+)?test|vitest|jest|mocha)\b/.test(s)) {
    return 'js';
  }
  return null;
}

function isIgnorableDiffLine(rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed || RE_PURE_PUNCTUATION.test(trimmed)) return true;
  if (RE_IMPORT_OR_HEADER.test(trimmed)) return true;
  if (RE_DIAGNOSTIC_COMMENT.test(trimmed)) return false;
  if (RE_ORDINARY_COMMENT.test(trimmed)) return true;
  return false;
}

function buildBoundedDiffExcerpt(sectionText, maxChars = 900) {
  const lines = sectionText.split('\n');
  const kept = [];
  let chars = 0;
  for (const line of lines) {
    if (line.startsWith('index ') || line.startsWith('diff --git ')) continue;
    const clipped = line.length > 180 ? `${line.slice(0, 177)}...` : line;
    if (chars + clipped.length + 1 > maxChars) {
      kept.push('      ... [diff excerpt truncated]');
      break;
    }
    kept.push(`      ${clipped}`);
    chars += clipped.length + 1;
  }
  return kept.join('\n');
}

function runGit(cwd, args, timeoutMs) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
  env.GIT_OPTIONAL_LOCKS = '0';
  return execFileSync(
    'git',
    args,
    {
      cwd,
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: DEFAULT_GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
}

// A one-line diff often omits the attribute on a multiline Rust test.
// Look up the enclosing function in the original file only for removed assertions.
function rustTestLines(sec, cwd, baseRef, path, timeoutMs) {
  const marker = /#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:tokio::)?test)\s*\]|\bmod\s+tests\b/;
  const lines = [];
  let original;
  for (const hunk of sec.split(/^@@ /m).slice(1)) {
    const body = hunk.split('\n').slice(1);
    if (marker.test(hunk)) {
      lines.push(...body);
      continue;
    }
    if (!cwd || !body.some(line => line.startsWith('-') && RE_CODE_EXPECTATION_LINE.test(line))) continue;
    if (!original) {
      try {
        original = runGit(cwd, ['show', '--no-textconv', (baseRef || 'HEAD') + ':' + path], timeoutMs).split('\n');
      } catch {
        continue;
      }
    }
    let index = Number(/^-(\d+)/.exec(hunk)?.[1]) - 1;
    for (const line of body) {
      if (line.startsWith('+')) continue;
      if (line.startsWith('-') && RE_CODE_EXPECTATION_LINE.test(line)) {
        let fn = index;
        while (fn >= 0 && !/^\s*(?:pub\s+)?(?:async\s+)?fn\s/.test(original[fn])) fn--;
        while (fn > 0 && /^\s*#\[/.test(original[fn - 1])) fn--;
        if (fn >= 0 && marker.test(original.slice(fn, index + 1).join('\n'))) {
          lines.push(...body);
          break;
        }
      }
      if (/^[ -]/.test(line)) index++;
    }
  }
  return lines;
}

/**
 * Inspect `git diff <baseRef>` for pre-existing (`baseRef`-tracked) test, fixture, golden,
 * snapshot, or Rust `#[cfg(test)]` files whose substantive baseline lines/expectations were
 * modified or deleted (pure additions of new test cases cancel out via multiset subtraction).
 */
export function inspectModifiedHeadTestFiles(
  cwd,
  { baseRef = 'HEAD', timeoutMs = DEFAULT_GIT_DIFF_TIMEOUT_MS, diffText = null } = {},
) {
  if (!cwd && typeof diffText !== 'string') return [];
  let patch = diffText;
  if (typeof patch !== 'string') {
    try {
      patch = runGit(cwd, [
        'diff', '--no-ext-diff', '--no-textconv', '--no-color', '-U1', baseRef || 'HEAD', '--',
      ], timeoutMs);
    } catch {
      return [];
    }
  }
  if (!patch || !patch.trim()) return [];

  const results = [];
  const sections = patch.split(/^diff --git /m).slice(1);

  for (const sec of sections) {
    if (sec.includes('\nnew file mode ') || sec.includes('\n--- /dev/null')) continue;
    const lines = sec.split('\n');
    const minusHeader = lines.find((l) => l.startsWith('--- a/'));
    if (!minusHeader) continue;
    const oldPath = minusHeader.slice(6).trim().replaceAll('\\', '/');
    if (!oldPath) continue;

    const isTestFile = isBaselineTestFilePath(oldPath);
    const isGoldenOrSnapshot = isTestFile && RE_GOLDEN_OR_SNAPSHOT_TEST_PATH.test(oldPath);
    if (!isTestFile && !oldPath.endsWith('.rs')) continue;
    const candidateLines = isTestFile ? lines : rustTestLines(sec, cwd, baseRef, oldPath, timeoutMs);

    const addedCounts = new Map();
    const removedRaw = [];
    for (const ln of candidateLines) {
      if (ln.startsWith('+++ ') || ln.startsWith('--- ') || ln.startsWith('\\ No newline')) continue;
      if (ln.startsWith('+')) {
        const norm = ln.slice(1).trim();
        if (norm) addedCounts.set(norm, (addedCounts.get(norm) ?? 0) + 1);
      } else if (ln.startsWith('-')) {
        removedRaw.push(ln.slice(1));
      }
    }

    const netRemovedAll = [];
    for (const raw of removedRaw) {
      const norm = raw.trim();
      const avail = addedCounts.get(norm) ?? 0;
      if (avail > 0) {
        addedCounts.set(norm, avail - 1);
        continue;
      }
      if (isIgnorableDiffLine(raw)) continue;
      netRemovedAll.push(norm);
    }

    const netRemoved = isGoldenOrSnapshot
      ? netRemovedAll
      : netRemovedAll.filter((ln) => RE_CODE_EXPECTATION_LINE.test(ln));

    if (netRemoved.length === 0) continue;

    results.push({
      path: oldPath,
      diffDigest: createHash('sha256').update(sec).digest('hex'),
      netRemovedCount: netRemoved.length,
      removedExpectations: netRemoved.slice(0, 6),
      allRemovedExpectations: netRemoved,
      diffExcerpt: buildBoundedDiffExcerpt(sec, 900),
    });
  }

  return results;
}

function checkCorrelatesWithTestFile(check, failureExcerpt, testFilePath) {
  const normPath = String(testFilePath ?? '').replaceAll('\\', '/');
  const base = posix.basename(normPath);
  const stem = base.replace(/\.[^.]+$/, '');
  const cmd = check.command;
  const hay = `${cmd}\n${failureExcerpt ?? ''}`;
  if (hay.includes(normPath) || hay.includes(base) || (stem.length >= 4 && hay.includes(stem))) {
    return true;
  }
  if (!check.isNarrowSelector && isFullSuiteTestCommand(cmd)) {
    return true;
  }
  return false;
}

// Local builder reminder only. Reviewer prompts use the certification allowlist.
function safeDisplayCommand(command) {
  const clean = String(command ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return '[unknown command]';
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
}

/**
 * Create a per-session Contradictory-Evidence & Failure-Lifecycle Tracker.
 */
export function createContradictoryEvidenceTracker() {
  const checks = new Map();
  let lastUnresolvedGateChecks = [];
  let finishHoldsDelivered = 0;
  // Per-file multiset of baseline expectations already surfaced in an earlier finish hold,
  // plus selector-evaded check keys already warned, so previously explained edits never
  // re-trigger while newly altered baseline expectations (e.g. during repair) get one delta warning.
  const warnedRemovedByPath = new Map();
  const warnedEvadedCheckKeys = new Set();

  function reset() {
    checks.clear();
    lastUnresolvedGateChecks = [];
    finishHoldsDelivered = 0;
    warnedRemovedByPath.clear();
    warnedEvadedCheckKeys.clear();
  }

  function observeTestRuns({
    testRuns = [],
    turn = 0,
    seq = 0,
    gitRevision = null,
    outputExcerpt = '',
  } = {}) {
    if (!Array.isArray(testRuns) || testRuns.length === 0) return;
    for (const tr of testRuns) {
      if (!tr || typeof tr.command !== 'string' || tr.passed == null) continue;
      const command = tr.command.trim();
      if (!command) continue;
      const key = testCheckKey(command);
      let entry = checks.get(key);
      if (!entry) {
        if (checks.size >= MAX_TRACKED_CHECKS) {
          const oldestKey = checks.keys().next().value;
          checks.delete(oldestKey);
        }
        entry = {
          checkKey: key,
          command,
          family: runnerFamily(command),
          directory: /^cd\s+(\S+)\s*&&/.exec(command)?.[1] ?? '.',
          isStaticOnly: isStaticOnlyCommand(command),
          isNarrowSelector: hasNarrowTestSelector(command),
          isFullSuite: isFullSuiteTestCommand(command),
          runs: [],
        };
        checks.set(key, entry);
      } else {
        entry.command = command;
      }

      const failedCases = (Array.isArray(tr.failed_cases) ? tr.failed_cases : [])
        .map(testCaseName)
        .filter(Boolean)
        .slice(0, 12);
      const passedCases = (Array.isArray(tr.passed_cases) ? tr.passed_cases : [])
        .map(testCaseName)
        .filter(Boolean)
        .slice(0, 64);

      entry.runs.push({
        seq,
        turn,
        passed: Boolean(tr.passed),
        // Stack checks may carry a package digest. Finish compares repository revisions.
        revisionSha256: gitRevision ?? tr.revision_sha256 ?? null,
        failedCases,
        passedCases,
        casesOmitted: Boolean(tr.cases_omitted) || tr.failed_cases?.length > 12,
        outputExcerpt: tr.passed ? '' : String(outputExcerpt ?? '').slice(0, 420),
      });
      if (entry.runs.length > MAX_RUNS_PER_CHECK) {
        const firstFailIdx = entry.runs.findIndex((r) => !r.passed);
        if (firstFailIdx === 0) {
          entry.runs.splice(1, 1);
        } else {
          entry.runs.shift();
        }
      }
    }
  }

  function recordUnresolvedGateChecks(gaps = [], revision = null) {
    if (!Array.isArray(gaps)) return;
    lastUnresolvedGateChecks = gaps
      .filter((g) => g && g.blocks_review !== false && (g.rule_id || g.ruleId))
      .map((g) => ({
        ruleId: String(g.rule_id ?? g.ruleId),
        reason: String(g.reason ?? 'retry_limit_exhausted'),
        message: String(g.message ?? '').slice(0, 500),
        revision,
      }));
  }

  function evaluate({
    cwd = null,
    baseRef = 'HEAD',
    currentRevision = null,
    reconciledTestFiles = [],
    retiredChecks = [],
    remainingGaps = null,
    diffText = null,
  } = {}) {
    const reconciliations = new Map([...reconciledTestFiles].map(rec => [rec.test_file, rec]));
    const retiredSet = new Set(Array.isArray(retiredChecks) ? retiredChecks : [...retiredChecks]);

    const modifiedHeadTests = inspectModifiedHeadTestFiles(cwd, { baseRef, diffText });
    const unreconciledHeadTestEdits = [];
    const reconciledHeadTestEdits = [];
    for (const edit of modifiedHeadTests) {
      const rec = reconciliations.get(edit.path);
      if (rec?.diffDigest === edit.diffDigest) {
        reconciledHeadTestEdits.push({ ...edit, specQuote: rec.spec_quote });
      } else unreconciledHeadTestEdits.push(edit);
    }

    const greenChecks = [...checks.values()].filter(entry => {
      const last = entry.runs.at(-1);
      return !entry.isStaticOnly && last.passed && (!currentRevision || last.revisionSha256 === currentRevision);
    });

    const byDisposition = {
      resolved_by_prod_fix: [],
      silenced_by_baseline_test_edit: [],
      evaded_by_selector_narrowing: [],
      abandoned_still_failing: [],
      transient_flaky_same_revision: [],
    };
    const dispositions = [];

    for (const entry of checks.values()) {
      if (retiredSet.has(entry.checkKey)) continue;
      const failedRuns = entry.runs.filter((r) => !r.passed);
      if (failedRuns.length === 0) continue;

      const firstFail = failedRuns[0];
      const latestFail = failedRuns.at(-1);
      const lastRun = entry.runs.at(-1);
      const related = greenChecks.filter(other => other !== entry && entry.family &&
        other.family === entry.family && other.directory === entry.directory &&
        other.runs.at(-1).seq > latestFail.seq);
      const narrowerGreenFollowed = !entry.isNarrowSelector && related.some(other => other.isNarrowSelector);

      const correlatedHeadEdits = unreconciledHeadTestEdits.filter((te) =>
        checkCorrelatesWithTestFile(entry, latestFail.outputExcerpt || firstFail.outputExcerpt, te.path),
      );

      // A different command only settles this check if the later suite actually
      // reports the failed cases. A common runner alone does not establish coverage.
      const coveredByCurrentFullSuite = !entry.isStaticOnly && latestFail.failedCases.length > 0 &&
        !latestFail.casesOmitted && related.some(other => other.isFullSuite &&
          latestFail.failedCases.every(name => other.runs.at(-1).passedCases.includes(name)));

      const currentRevMatchesLastPass =
        lastRun.passed &&
        (!currentRevision || lastRun.revisionSha256 === currentRevision);

      let failedCasesVerified = true;
      if (
        lastRun.passed &&
        latestFail.failedCases.length > 0 &&
        !lastRun.casesOmitted &&
        lastRun.passedCases.length > 0
      ) {
        const passedSet = new Set(lastRun.passedCases);
        failedCasesVerified = latestFail.failedCases.every((c) => passedSet.has(c));
      }

      let disposition;
      if (
        currentRevMatchesLastPass && failedCasesVerified &&
        latestFail.revisionSha256 && latestFail.revisionSha256 === lastRun.revisionSha256 &&
        correlatedHeadEdits.length === 0
      ) {
        disposition = 'transient_flaky_same_revision';
      } else if (
        correlatedHeadEdits.length > 0 &&
        (lastRun.passed || narrowerGreenFollowed || coveredByCurrentFullSuite)
      ) {
        disposition = 'silenced_by_baseline_test_edit';
      } else if (
        (currentRevMatchesLastPass && failedCasesVerified && correlatedHeadEdits.length === 0) ||
        coveredByCurrentFullSuite
      ) {
        disposition = 'resolved_by_prod_fix';
      } else if (
        !entry.isStaticOnly &&
        ((lastRun.passed && (!currentRevMatchesLastPass || !failedCasesVerified)) ||
          (!lastRun.passed && currentRevision && lastRun.revisionSha256 && lastRun.revisionSha256 !== currentRevision) ||
          (!lastRun.passed && narrowerGreenFollowed))
      ) {
        disposition = 'evaded_by_selector_narrowing';
      } else {
        disposition = 'abandoned_still_failing';
      }

      const record = {
        checkKey: entry.checkKey,
        command: entry.command,
        disposition,
        firstFailedTurn: firstFail.turn,
        lastTurn: lastRun.turn,
        narrowerGreenFollowed,
        failedCases: latestFail.failedCases.length ? latestFail.failedCases : firstFail.failedCases,
        failureExcerpt: latestFail.outputExcerpt || firstFail.outputExcerpt,
        correlatedHeadTestFiles: correlatedHeadEdits.map((e) => e.path),
      };
      dispositions.push(record);
      byDisposition[disposition].push(record);
    }

    const activeUnresolvedGates = Array.isArray(remainingGaps)
      ? remainingGaps
          .filter((g) => g && g.blocks_review !== false && (g.rule_id || g.ruleId))
          .map((g) => ({
            ruleId: String(g.rule_id ?? g.ruleId),
            reason: String(g.reason ?? 'retry_limit_exhausted'),
            message: String(g.message ?? '').slice(0, 500),
            revision: currentRevision,
          }))
      : lastUnresolvedGateChecks;

    const hasActionableContradiction =
      unreconciledHeadTestEdits.length > 0 ||
      byDisposition.silenced_by_baseline_test_edit.length > 0 ||
      byDisposition.evaded_by_selector_narrowing.length > 0 ||
      byDisposition.abandoned_still_failing.length > 0 ||
      activeUnresolvedGates.length > 0;

    return {
      modifiedHeadTests,
      unreconciledHeadTestEdits,
      reconciledHeadTestEdits,
      dispositions,
      byDisposition,
      unresolvedGateChecks: activeUnresolvedGates,
      hasActionableContradiction,
    };
  }

  function computeUnwarnedHeadTestEdits(unreconciled) {
    const delta = [];
    for (const entry of unreconciled ?? []) {
      const allLines = Array.isArray(entry.allRemovedExpectations)
        ? entry.allRemovedExpectations
        : entry.removedExpectations ?? [];
      const priorCounts = warnedRemovedByPath.get(entry.path);
      if (!priorCounts) {
        delta.push(entry);
        continue;
      }
      const remainingPrior = new Map(priorCounts);
      const newlyRemoved = [];
      for (const line of allLines) {
        const prev = remainingPrior.get(line) ?? 0;
        if (prev > 0) {
          remainingPrior.set(line, prev - 1);
        } else {
          newlyRemoved.push(line);
        }
      }
      if (newlyRemoved.length > 0) {
        delta.push({
          ...entry,
          netRemovedCount: newlyRemoved.length,
          removedExpectations: newlyRemoved.slice(0, 6),
          allRemovedExpectations: newlyRemoved,
        });
      }
    }
    return delta;
  }

  /**
   * Pre-review / delta finish hold when baseline `HEAD` test expectations were newly modified
   * without reconciliation or earlier failing test checks were bypassed via narrower selectors.
   * Never repeats a warning for baseline expectation edits that were already warned in an earlier hold.
   */
  function evaluateFinishHold(snapshot, { preview = false } = {}) {
    if (!snapshot || finishHoldsDelivered >= 3) return null;
    const silenced = computeUnwarnedHeadTestEdits(snapshot.unreconciledHeadTestEdits ?? []);
    const evaded = (snapshot.byDisposition?.evaded_by_selector_narrowing ?? []).filter(
      (e) => e.narrowerGreenFollowed && !warnedEvadedCheckKeys.has(e.checkKey),
    );
    if (silenced.length === 0 && evaded.length === 0) return null;

    if (!preview) {
      finishHoldsDelivered += 1;
      for (const fullEntry of snapshot.unreconciledHeadTestEdits ?? []) {
        const counts = new Map();
        const allLines = Array.isArray(fullEntry.allRemovedExpectations)
          ? fullEntry.allRemovedExpectations
          : fullEntry.removedExpectations ?? [];
        for (const ln of allLines) counts.set(ln, (counts.get(ln) ?? 0) + 1);
        warnedRemovedByPath.set(fullEntry.path, counts);
      }
      for (const e of evaded) warnedEvadedCheckKeys.add(e.checkKey);
    }
    const parts = [];
    if (silenced.length > 0) {
      const details = silenced
        .slice(0, 4)
        .map(
          (m) =>
            `- ${m.path} (${m.netRemovedCount} newly altered/removed pre-existing expectation(s), e.g. ${JSON.stringify(m.removedExpectations[0]?.slice(0, 120) ?? '')})`,
        )
        .join('\n');
      parts.push(
        `[contradictory-evidence] Existing HEAD baseline test expectations were modified or deleted:\n${details}\nDo not weaken or rewrite pre-existing baseline test expectations to accommodate your implementation — final grading runs the original HEAD regression tests. Restore the original HEAD expectations in those files (while keeping any newly added test cases) and fix the production implementation, unless the specification explicitly requires changing that pre-existing behavior (in which case cite the exact specification clause in your completion summary).`,
      );
    }
    if (evaded.length > 0) {
      const cmds = evaded
        .slice(0, 3)
        .map(
          (e) =>
            `- ${safeDisplayCommand(e.command)} (failed at turn ${e.firstFailedTurn}${e.failedCases.length ? `: ${e.failedCases.slice(0, 3).join(', ')}` : ''})`,
        )
        .join('\n');
      parts.push(
        `[contradictory-evidence] Earlier failing test checks were never re-verified to green on the current code (only narrower selectors or later edits followed):\n${cmds}\nRerun those exact failing checks (or the full test suite covering them) on your current changes and confirm they pass before completing.`,
      );
    }
    return parts.join('\n\n');
  }

  function getState() {
    return {
      trackedCheckCount: checks.size,
      finishHoldsDelivered,
      unresolvedGateChecks: structuredClone(lastUnresolvedGateChecks),
    };
  }

  return {
    reset,
    observeTestRuns,
    recordUnresolvedGateChecks,
    evaluate,
    evaluateFinishHold,
    getState,
  };
}

/**
 * Format persistent contradictory evidence (modified `HEAD` test expectation diffs, silenced
 * or selector-evaded test failures, still-failing checks, and retry-exhausted verification gates)
 * for injection into isolated review (`buildReviewTask`).
 */
export function formatContradictoryEvidenceAuditBlock(snapshot) {
  if (!snapshot) return '';
  const {
    unreconciledHeadTestEdits = [],
    reconciledHeadTestEdits = [],
    byDisposition = {},
    unresolvedGateChecks = [],
  } = snapshot;

  const silenced = byDisposition.silenced_by_baseline_test_edit ?? [];
  const evaded = byDisposition.evaded_by_selector_narrowing ?? [];
  const abandoned = byDisposition.abandoned_still_failing ?? [];
  const flaky = byDisposition.transient_flaky_same_revision ?? [];

  if (
    unreconciledHeadTestEdits.length === 0 &&
    reconciledHeadTestEdits.length === 0 &&
    silenced.length === 0 &&
    evaded.length === 0 &&
    abandoned.length === 0 &&
    unresolvedGateChecks.length === 0
  ) {
    return '';
  }

  const lines = [
    'Contradictory evidence & unresolved verification ledger (captured deterministically by Modulator independent of the builder\'s self-report — audit every item below against the specification and production code before deciding):',
  ];

  if (unreconciledHeadTestEdits.length > 0) {
    lines.push(
      '1. MODIFIED PRE-EXISTING `HEAD` TEST EXPECTATIONS (CRITICAL: inspect each diff hunk against the specification; if the specification did NOT explicitly change that pre-existing behavior, modifying or deleting baseline test expectations to make the builder\'s implementation pass is a BLOCKING defect):',
    );
    let diffBudget = 2400;
    for (const item of unreconciledHeadTestEdits.slice(0, 5)) {
      lines.push(
        `  * ${item.path} (${item.netRemovedCount} pre-existing line(s) removed/altered; removed expectations: ${item.removedExpectations.slice(0, 3).map((x) => JSON.stringify(x.slice(0, 100))).join(', ')})`,
      );
      if (item.diffExcerpt && diffBudget - item.diffExcerpt.length > 0) {
        diffBudget -= item.diffExcerpt.length;
        lines.push(`    Diff against HEAD (${item.path}):\n${item.diffExcerpt}`);
      }
    }
  }

  if (reconciledHeadTestEdits.length > 0) {
    lines.push(
      '- Builder-reconciled HEAD test edits (unverified claims — confirm the quoted specification clause actually requires altering these baseline tests):',
    );
    for (const item of reconciledHeadTestEdits.slice(0, 4)) {
      lines.push(`  * ${item.path} (${item.netRemovedCount} pre-existing line(s) altered)`);
      if (item.specQuote) lines.push('    Cited requirement: ' + JSON.stringify(item.specQuote.slice(0, 500)));
    }
  }

  if (silenced.length > 0) {
    lines.push(
      '- Test checks that FAILED earlier and passed only after pre-existing `HEAD` test files were edited (`silenced_by_baseline_test_edit`):',
    );
    for (const item of silenced.slice(0, 4)) {
      lines.push(
        `  * ${auditCommand(item.command)} (first failed turn ${item.firstFailedTurn}; modified HEAD tests: ${item.correlatedHeadTestFiles.join(', ')})`,
      );
    }
  }

  if (evaded.length > 0) {
    lines.push(
      '- Earlier failing test checks NEVER re-verified to green on the current revision (`evaded_by_selector_narrowing` — inspect the production code paths exercised by these checks!):',
    );
    for (const item of evaded.slice(0, 5)) {
      lines.push(
        `  * ${auditCommand(item.command)} (failed turn ${item.firstFailedTurn}, last run turn ${item.lastTurn})`,
      );
    }
  }

  if (abandoned.length > 0) {
    lines.push(
      '- Automated test checks STILL FAILING in their latest execution (`abandoned_still_failing` — do NOT return verdict "pass" if any failure below reflects a real defect in changed or required behavior!):',
    );
    for (const item of abandoned.slice(0, 5)) {
      lines.push(
        `  * ${auditCommand(item.command)} (failed turn ${item.lastTurn})`,
      );
    }
  }

  if (unresolvedGateChecks.length > 0) {
    lines.push(
      '- Unresolved automated verification gates whose refusal limit was exhausted before review (verify directly whether the underlying compile, typecheck, hygiene, or regression defect remains in the code!):',
    );
    for (const g of unresolvedGateChecks.slice(0, 5)) {
      lines.push(`  * [${g.ruleId}] (${g.reason})`);
    }
  }

  if (flaky.length > 0) {
    lines.push(
      `- Same-revision transient/flaky checks observed (failed and passed on identical revision without edits — avoid attributing to code regression without reproduction): ${flaky.slice(0, 3).map((f) => auditCommand(f.command)).join('; ')}`,
    );
  }

  return lines.join('\n');
}
