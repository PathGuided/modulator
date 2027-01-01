// Persistent Contradictory-Evidence & Test-Failure Lifecycle Ledger (`contradictory-evidence-ledger`).
// Tracks observed test failures, modified HEAD baseline test expectations, selector-narrowing evasion,
// abandoned failing checks, same-revision transient flakes, and retry-exhausted finish gates across
// build completion, certification validation, and isolated review.
// Pure Node >=22.19 ESM, deterministic, $0-LLM.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { auditCommand } from '../../junior-protocol.mjs';
import { extractTestFileTargets, parseShellCommand, pytestInvocation, testCaseName, testCheckKey } from '../../shell-command.mjs';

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

function extractTestCaseHeaderName(rawLine) {
  if (typeof rawLine !== 'string' || !rawLine.trim()) return null;
  const line = rawLine.trim();
  const dataCase = /^\[case\s+([A-Za-z0-9_.-]+)\]/.exec(line);
  if (dataCase) return dataCase[1];
  const pyDef = /^(?:async\s+)?def\s+(test[A-Za-z0-9_]*)\s*\(/.exec(line);
  if (pyDef) return pyDef[1];
  const goFunc = /^func\s+((?:Test|Example|Fuzz)[A-Za-z0-9_]*)\s*\(/.exec(line);
  if (goFunc) return goFunc[1];
  const rsFn = /^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(/.exec(line);
  if (rsFn && /^test_|_test$/.test(rsFn[1])) return rsFn[1];
  const jsIt = /^(?:it|test)\s*\(\s*["'`]([^"'`]+)["'`]/.exec(line);
  if (jsIt) return jsIt[1];
  const exTest = /^test\s+"([^"]+)"\s+do\b/.exec(line);
  if (exTest) return exTest[1];
  return null;
}

// Keep qualified node IDs for coverage. The leaf name alone links a pytest
// failure to a data-driven fixture whose path differs from the runner's.
function pytestCaseName(node) {
  return node.split('[')[0].split('::').at(-1);
}

function pytestFailureNodes(output) {
  const nodes = new Set();
  const summary = /^FAILED\s+(\S+\.py(?:::[\w.-]+)+(?:\[[^\r\n]*?\])?)(?=\s|$)/gm;
  for (const match of String(output ?? '').replace(/\x1b\[[0-9;]*m/g, '').matchAll(summary)) {
    if (match[1].length > 512) continue;
    nodes.add(match[1].replace(/^\.\//, ''));
    if (nodes.size > 12) break;
  }
  return [...nodes];
}

function selectedPytestNodes(command) {
  const segments = parseShellCommand(command)?.segments ?? [];
  const run = segments.at(-1);
  if (!run || run.masked || run.dynamicPath || run.expands) return [];
  const args = pytestInvocation(run.tokens)?.args;
  if (!args || args.some(arg => /^(?:-k|-m|--deselect|--lf|--last-failed|--collect-only)(?:=|$)/.test(arg))) return [];
  return args.filter(arg => /^[^-]\S*\.py::/.test(arg)).map(arg => arg.replace(/^\.\//, ''));
}

function selectedGoCases(command) {
  const match = /(?:^|\s)-run(?:=|\s+)["']?\^([A-Za-z0-9_|]+)\$["']?(?=\s|$)/.exec(command);
  return match ? match[1].split('|') : [];
}

function computeNetRemovedExpectations(lines, isGoldenOrSnapshot) {
  const addedCounts = new Map();
  const removedRaw = [];
  for (const ln of lines) {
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
  return isGoldenOrSnapshot
    ? netRemovedAll
    : netRemovedAll.filter((ln) => RE_CODE_EXPECTATION_LINE.test(ln));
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
function rustTestHunks(hunks, cwd, baseRef, path, timeoutMs) {
  const marker = /#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:tokio::)?test)\s*\]|\bmod\s+tests\b/;
  const selected = [];
  let original;
  for (const hunk of hunks) {
    const body = hunk.split('\n').slice(1);
    if (marker.test(hunk)) {
      selected.push(hunk);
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
          selected.push(hunk);
          break;
        }
      }
      if (/^[ -]/.test(line)) index++;
    }
  }
  return selected;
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
    const allHunks = sec.split(/^@@ /m).slice(1);
    const candidates = isTestFile ? allHunks : rustTestHunks(allHunks, cwd, baseRef, oldPath, timeoutMs);
    const candidateLines = isTestFile ? lines : candidates.flatMap(h => h.split('\n').slice(1));

    const netRemoved = computeNetRemovedExpectations(candidateLines, isGoldenOrSnapshot);
    if (netRemoved.length === 0) continue;

    let originalLines = null;
    if (cwd && isTestFile) {
      try {
        const rawOrig = runGit(cwd, ['show', '--no-textconv', `${baseRef || 'HEAD'}:${oldPath}`], timeoutMs);
        if (rawOrig.length <= 2 * 1024 * 1024) {
          originalLines = rawOrig.split(/\r?\n/);
        }
      } catch {
        originalLines = null;
      }
    }

    const fileHeaderLines = lines.filter((l) => l.startsWith('--- ') || l.startsWith('+++ '));
    const hunks = [];
    const remaining = new Map();
    for (const line of netRemoved) remaining.set(line, (remaining.get(line) ?? 0) + 1);
    let originalCursor = 0;
    let baselineCase = null;
    for (const rawHunk of candidates) {
      const [header, ...body] = rawHunk.split('\n');
      const match = /^-(\d+)(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@(.*)$/.exec(header);
      const oldStart = match ? Number(match[1]) : 1;
      // Read only preceding baseline lines. A trailing context line may
      // already declare the next test, and adjacent edits can share a hunk.
      while (originalLines && originalCursor < Math.min(oldStart - 1, originalLines.length)) {
        baselineCase = extractTestCaseHeaderName(originalLines[originalCursor++]) ?? baselineCase;
      }
      let rawCaseName = baselineCase ?? extractTestCaseHeaderName(match?.[2]);
      const groups = new Map();
      const rawHunkText = '@@ ' + rawHunk.trimEnd();
      const removed = new Map();
      for (const line of computeNetRemovedExpectations(body, isGoldenOrSnapshot)) {
        removed.set(line, (removed.get(line) ?? 0) + 1);
      }
      for (const line of body) {
        if (!/^[ -]/.test(line)) continue;
        const text = line.slice(1).trim();
        rawCaseName = extractTestCaseHeaderName(text) ?? rawCaseName;
        if (!line.startsWith('-') || !removed.get(text) || !remaining.get(text)) continue;
        remaining.set(text, remaining.get(text) - 1);
        removed.set(text, removed.get(text) - 1);
        const caseName = rawCaseName && (testCaseName(rawCaseName) || rawCaseName);
        if (!groups.has(caseName)) {
          groups.set(caseName, { caseName, rawCaseName, oldStart, removedExpectations: [], rawHunkText });
        }
        groups.get(caseName).removedExpectations.push(text);
      }
      hunks.push(...groups.values());
    }

    const modifiedCases = [...new Set(hunks.map((h) => h.caseName).filter(Boolean))];

    results.push({
      path: oldPath,
      diffDigest: createHash('sha256').update(sec).digest('hex'),
      netRemovedCount: netRemoved.length,
      removedExpectations: netRemoved.slice(0, 6),
      allRemovedExpectations: netRemoved,
      diffExcerpt: buildBoundedDiffExcerpt(sec, 900),
      fileHeaderText: fileHeaderLines.join('\n'),
      hunks,
      modifiedCases,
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
          files: extractTestFileTargets(command),
          selectedNodes: selectedPytestNodes(command),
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

      // Pytest summaries do not use the generic observation case markers.
      // Read the original summary here without changing command-level regression checks.
      const failedNodes = !tr.passed && /\bpytest\b/.test(command) ? pytestFailureNodes(outputExcerpt) : [];
      const reported = Array.isArray(tr.failed_cases) ? tr.failed_cases : [];
      const failedCases = [...new Set([...reported, ...failedNodes.map(pytestCaseName)])]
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
        failedNodes,
        passedCases,
        casesOmitted: Boolean(tr.cases_omitted) || tr.failed_cases?.length > 12 || failedNodes.length > 12,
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
    const recsByFile = new Map();
    for (const rec of reconciledTestFiles ?? []) {
      if (!rec?.test_file) continue;
      if (!recsByFile.has(rec.test_file)) recsByFile.set(rec.test_file, []);
      recsByFile.get(rec.test_file).push(rec);
    }
    const retiredSet = new Set(Array.isArray(retiredChecks) ? retiredChecks : [...retiredChecks]);

    // Index all test cases that failed in any non-retired check so expectation edits to those
    // specific cases are linked directly to the earlier failure and ranked ahead of unrelated edits.
    const priorFailedCases = new Map();
    for (const entry of checks.values()) {
      if (retiredSet.has(entry.checkKey)) continue;
      const failedRuns = entry.runs.filter((r) => !r.passed);
      if (failedRuns.length === 0) continue;
      for (const r of failedRuns) {
        for (const fc of r.failedCases) {
          if (!fc) continue;
          const prev = priorFailedCases.get(fc);
          if (!prev || r.turn < prev.firstFailedTurn) {
            priorFailedCases.set(fc, {
              caseName: fc,
              firstFailedTurn: r.turn,
              command: entry.command,
              checkKey: entry.checkKey,
            });
          }
        }
      }
    }

    const modifiedHeadTests = inspectModifiedHeadTestFiles(cwd, { baseRef, diffText });
    const unreconciledHeadTestEdits = [];
    const reconciledHeadTestEdits = [];
    for (const edit of modifiedHeadTests) {
      const fileRecs = (recsByFile.get(edit.path) ?? []).filter(
        (rec) => !rec.diffDigest || rec.diffDigest === edit.diffDigest,
      );
      const hasMultiCases = (edit.modifiedCases?.length ?? 0) > 1;
      const hunks = Array.isArray(edit.hunks) && edit.hunks.length > 0 ? edit.hunks : null;

      if (!hunks) {
        if (fileRecs.length > 0) {
          const beforeAfter = fileRecs
            .map((r) => (typeof r.before_after === 'string' ? r.before_after.trim() : ''))
            .filter(Boolean)
            .join(' | ');
          reconciledHeadTestEdits.push({
            ...edit,
            specQuote: fileRecs[0].spec_quote,
            ...(beforeAfter ? { beforeAfter } : {}),
            linkedFailedCases: [],
          });
        } else {
          unreconciledHeadTestEdits.push({ ...edit, linkedFailedCases: [] });
        }
        continue;
      }

      const unreconciledHunks = [];
      const reconciledHunks = [];
      const reconciledQuotes = [];
      const reconciledBeforeAfters = [];
      for (const h of hunks) {
        const isLinkedPriorFail = Boolean(h.caseName && priorFailedCases.has(h.caseName));
        const matchingRec = fileRecs.find((rec) => {
          const namedCases = [
            ...(rec.case_name ? [testCaseName(rec.case_name) || rec.case_name] : []),
            ...(Array.isArray(rec.cases) ? rec.cases.map((c) => testCaseName(c) || c) : []),
          ].filter(Boolean);
          if (namedCases.length > 0) {
            return Boolean(h.caseName && namedCases.includes(h.caseName));
          }
          // A file-wide justification without `case_name` cannot silently umbrella-excuse an
          // earlier failing case when multiple distinct cases in the same file were edited.
          if (isLinkedPriorFail && hasMultiCases) return false;
          return true;
        });
        if (matchingRec) {
          reconciledHunks.push(h);
          if (matchingRec.spec_quote && !reconciledQuotes.includes(matchingRec.spec_quote)) {
            reconciledQuotes.push(matchingRec.spec_quote);
          }
          const ba = typeof matchingRec.before_after === 'string' ? matchingRec.before_after.trim() : '';
          if (ba && !reconciledBeforeAfters.includes(ba)) {
            reconciledBeforeAfters.push(ba);
          }
        } else {
          unreconciledHunks.push(h);
        }
      }

      const summarizeHunkSubset = (subsetHunks) => {
        const linkedH = subsetHunks.filter((h) => h.caseName && priorFailedCases.has(h.caseName));
        const otherH = subsetHunks.filter((h) => !(h.caseName && priorFailedCases.has(h.caseName)));
        const orderedH = [...linkedH, ...otherH];
        const orderedRem = orderedH.flatMap((h) => h.removedExpectations);
        const linkedCases = [];
        const seenL = new Set();
        for (const lh of linkedH) {
          if (seenL.has(lh.caseName)) continue;
          seenL.add(lh.caseName);
          const meta = priorFailedCases.get(lh.caseName);
          linkedCases.push({
            caseName: lh.caseName,
            firstFailedTurn: meta.firstFailedTurn,
            command: meta.command,
            removedExpectations: lh.removedExpectations.slice(0, 4),
          });
        }
        const prioritized = [
          edit.fileHeaderText,
          ...new Set(orderedH.map((h) => h.rawHunkText)),
        ]
          .filter(Boolean)
          .join('\n');
        return {
          netRemovedCount: orderedRem.length,
          removedExpectations: orderedRem.slice(0, 6),
          allRemovedExpectations: orderedRem,
          diffExcerpt: buildBoundedDiffExcerpt(prioritized, 900),
          linkedFailedCases: linkedCases,
        };
      };

      if (reconciledQuotes.length > 0) {
        const recSummary = summarizeHunkSubset(reconciledHunks);
        reconciledHeadTestEdits.push({
          ...edit,
          ...recSummary,
          specQuote: reconciledQuotes.join(' | '),
          ...(reconciledBeforeAfters.length > 0
            ? { beforeAfter: reconciledBeforeAfters.join(' | ') }
            : {}),
        });
      }

      if (unreconciledHunks.length > 0) {
        const unrecSummary = summarizeHunkSubset(unreconciledHunks);
        unreconciledHeadTestEdits.push({
          ...edit,
          ...unrecSummary,
        });
      }
    }

    // Surface edits to previously failing test cases first across files as well.
    unreconciledHeadTestEdits.sort(
      (a, b) => (b.linkedFailedCases?.length ?? 0) - (a.linkedFailedCases?.length ?? 0),
    );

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
      const activeFailedCases = latestFail.failedCases.length ? latestFail.failedCases : firstFail.failedCases;
      const related = greenChecks.filter(other => other !== entry && entry.family &&
        other.family === entry.family && other.directory === entry.directory &&
        other.runs.at(-1).seq > latestFail.seq);
      const narrowerGreenFollowed = !entry.isNarrowSelector && related.some(other => other.isNarrowSelector);

      const caseLinkedEdits =
        activeFailedCases.length > 0
          ? unreconciledHeadTestEdits.filter((te) =>
              (te.linkedFailedCases ?? []).some((lc) => activeFailedCases.includes(lc.caseName)),
            )
          : [];
      const correlatedHeadEdits =
        caseLinkedEdits.length > 0
          ? caseLinkedEdits
          : unreconciledHeadTestEdits.filter((te) =>
              checkCorrelatesWithTestFile(entry, latestFail.outputExcerpt || firstFail.outputExcerpt, te.path),
            );

      // Determine whether each exact failing test case was subsequently re-verified to green
      // (either by a full-suite pass, a verbose `passedCases` match, or an explicit exact node-ID
      // selection such as `::test_foo` — never a substring neighbor like `::test_default_options_foo`).
      const otherRunVerifiesCase = (other, caseName) => {
        const otherLast = other.runs.at(-1);
        if (!otherLast?.passed) return false;
        const named = otherLast.passedCases.includes(caseName);
        if (other.isFullSuite) {
          if (entry.family === 'python' && /\bpytest\b/.test(entry.command) !== /\bpytest\b/.test(other.command)) return false;
          return named || otherLast.passedCases.length === 0;
        }
        const failure = latestFail.failedCases.length ? latestFail : firstFail;
        const nodes = failure.failedNodes.length ? failure.failedNodes : entry.selectedNodes;
        const required = nodes.filter(node => pytestCaseName(node) === caseName);
        if (required.length) {
          // A named pass from the same file can also come from a broader
          // selection (-k). A quiet run needs the full node selector.
          if (named && !other.selectedNodes.length && other.files.length === 1) {
            return required.every(node => posix.join(entry.directory, node.split('::')[0]) === other.files[0]);
          }
          return required.every(node => other.selectedNodes.includes(node) ||
            other.selectedNodes.includes(node.split('[')[0]));
        }
        if (entry.files.length && !entry.files.every(file => other.files.includes(file))) return false;
        if (named) return true;
        if (entry.family === 'go') return selectedGoCases(other.command).includes(caseName);
        return other.selectedNodes.some(node => pytestCaseName(node) === caseName);
      };

      const unverifiedFailedCases =
        !entry.isStaticOnly && activeFailedCases.length > 0 && !latestFail.casesOmitted
          ? activeFailedCases.filter((name) => {
              if (
                lastRun.passed &&
                (!currentRevision || lastRun.revisionSha256 === currentRevision) &&
                (lastRun.passedCases.length === 0 || lastRun.passedCases.includes(name))
              ) {
                return false;
              }
              return !related.some((other) => otherRunVerifiesCase(other, name));
            })
          : [];

      const coveredByLaterExactOrFullRun =
        !entry.isStaticOnly &&
        activeFailedCases.length > 0 &&
        !latestFail.casesOmitted &&
        unverifiedFailedCases.length === 0 &&
        related.length > 0;

      const currentRevMatchesLastPass =
        lastRun.passed &&
        (!currentRevision || lastRun.revisionSha256 === currentRevision);

      let failedCasesVerified = true;
      if (
        lastRun.passed &&
        activeFailedCases.length > 0 &&
        !lastRun.casesOmitted &&
        lastRun.passedCases.length > 0
      ) {
        const passedSet = new Set(lastRun.passedCases);
        failedCasesVerified = activeFailedCases.every((c) => passedSet.has(c));
      }

      const evadedExactFailedCases =
        !entry.isStaticOnly &&
        !lastRun.passed &&
        unverifiedFailedCases.length > 0 &&
        related.length > 0;

      let disposition;
      if (
        currentRevMatchesLastPass && failedCasesVerified &&
        latestFail.revisionSha256 && latestFail.revisionSha256 === lastRun.revisionSha256 &&
        correlatedHeadEdits.length === 0
      ) {
        disposition = 'transient_flaky_same_revision';
      } else if (
        correlatedHeadEdits.length > 0 &&
        (lastRun.passed || narrowerGreenFollowed || coveredByLaterExactOrFullRun ||
          (caseLinkedEdits.length > 0 && related.length > 0))
      ) {
        disposition = 'silenced_by_baseline_test_edit';
      } else if (
        ((currentRevMatchesLastPass && failedCasesVerified) || coveredByLaterExactOrFullRun) &&
        correlatedHeadEdits.length === 0
      ) {
        disposition = 'resolved_by_prod_fix';
      } else if (
        !entry.isStaticOnly &&
        ((lastRun.passed && (!currentRevMatchesLastPass || !failedCasesVerified)) ||
          (!lastRun.passed && currentRevision && lastRun.revisionSha256 && lastRun.revisionSha256 !== currentRevision) ||
          (!lastRun.passed && narrowerGreenFollowed) ||
          evadedExactFailedCases)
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
        narrowerGreenFollowed: narrowerGreenFollowed || evadedExactFailedCases,
        failedCases: activeFailedCases,
        unverifiedFailedCases,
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
      const hasLinkedPriorFailures = silenced.some((m) => (m.linkedFailedCases?.length ?? 0) > 0);
      const details = silenced
        .slice(0, 4)
        .map((m) => {
          if (m.linkedFailedCases?.length) {
            const linkedDesc = m.linkedFailedCases
              .slice(0, 3)
              .map(
                (lc) =>
                  `${lc.caseName} (failed at turn ${lc.firstFailedTurn}; edited expectation ${JSON.stringify(lc.removedExpectations[0]?.slice(0, 100) ?? '')})`,
              )
              .join('; ');
            return `- ${m.path} — PRIOR FAILING CASE(S) EDITED: ${linkedDesc}${m.netRemovedCount > m.linkedFailedCases.length ? ` (+${m.netRemovedCount - m.linkedFailedCases.length} other altered expectation line(s) in file)` : ''}`;
          }
          return `- ${m.path} (${m.netRemovedCount} newly altered/removed pre-existing expectation(s), e.g. ${JSON.stringify(m.removedExpectations[0]?.slice(0, 120) ?? '')})`;
        })
        .join('\n');
      parts.push(
        hasLinkedPriorFailures
          ? `[contradictory-evidence] Earlier failing baseline test case(s) had their expected output modified:\n${details}\nPassing the edited test suite verifies only your revised expectation, NOT the implementation against the original baseline contract — final grading restores unmodified HEAD test data for non-superseded cases. Run the original unmodified failing case(s) against your new implementation in an isolated probe (or restore their HEAD expectations and fix production code), unless a specific requirement explicitly changes that case's expected output (reconcile via reconciled_baseline_tests with test_file, case_name, an exact verbatim spec_quote, and before_after explaining why that specific HEAD input's output must change rather than remaining preserved).`
          : `[contradictory-evidence] Existing HEAD baseline test expectations were modified or deleted:\n${details}\nDo not weaken or rewrite pre-existing baseline test expectations to accommodate your implementation — final grading runs the original HEAD regression tests. Restore the original HEAD expectations in those files (while keeping any newly added test cases) and fix the production implementation, unless the specification explicitly requires changing that pre-existing behavior (reconcile via reconciled_baseline_tests with test_file, an exact verbatim spec_quote, and before_after stating the specific before -> after consequence).`,
      );
    }
    if (evaded.length > 0) {
      const cmds = evaded
        .slice(0, 3)
        .map((e) => {
          const casesToName = e.unverifiedFailedCases?.length ? e.unverifiedFailedCases : e.failedCases;
          return `- ${safeDisplayCommand(e.command)} (failed at turn ${e.firstFailedTurn}${casesToName?.length ? `; unverified exact case(s): ${casesToName.slice(0, 3).join(', ')}` : ''})`;
        })
        .join('\n');
      parts.push(
        `[contradictory-evidence] Earlier failing test checks were never re-verified to green on the current code (only different/narrower selectors or later edits followed — similarly named tests do not clear an exact failing case):\n${cmds}\nRerun those exact failing test cases (or the full test suite covering them) on your current changes and confirm they pass before completing.`,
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

export function extractContraryPreservationClauses(specText = '', citedQuote = '', maxClauses = 3) {
  const raw = String(specText ?? '').trim();
  if (!raw) return [];
  const quoteNorm = String(citedQuote ?? '').trim().toLowerCase();

  const candidates = [];
  const seen = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const cleaned = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim();
    if (cleaned.length < 18 || /^```|^#+/.test(cleaned)) continue;
    const sentences = cleaned.length > 260 ? cleaned.split(/(?<=[.!?])\s+/) : [cleaned];
    for (const seg of sentences) {
      const s = seg.trim();
      if (s.length < 18 || s.length > 320) continue;
      const lower = s.toLowerCase();
      if (quoteNorm && (quoteNorm.includes(lower) || lower.includes(quoteNorm))) continue;
      if (seen.has(lower)) continue;

      let score = 0;
      if (
        /\b(?:preserv\w*|unchanged|existing\s+(?:behavior|semantics|types?|tests?|cases?)|other\s+(?:behavior|cases?|forms?)|backward[s]?[- ]compatib\w*|must\s+not\s+change|do\s+not\s+(?:change|alter)|keep\s+existing|remain[s]?\s+(?:unchanged|the\s+same|as\s+is)|continue\s+to)\b/i.test(
          s,
        )
      ) {
        score += 3;
      }
      if (
        /\b(?:only\s+when|known\s+value\w*|unknown|dynamic|fallback|untyped|cannot\s+be\s+(?:statically\s+)?determined|non-literal|otherwise\s+(?:fall\s+back|preserve|keep|retain))\b/i.test(
          s,
        )
      ) {
        score += 2;
      }
      if (score > 0) {
        seen.add(lower);
        candidates.push({ text: s, score });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, maxClauses).map((c) => c.text);
}

/**
 * Format persistent contradictory evidence (modified `HEAD` test expectation diffs, silenced
 * or selector-evaded test failures, still-failing checks, and retry-exhausted verification gates)
 * for injection into isolated review (`buildReviewTask`).
 */
export function formatContradictoryEvidenceAuditBlock(snapshot, { specText = '' } = {}) {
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
      const linkedPrefix = item.linkedFailedCases?.length
        ? `PRIOR FAILING CASE(S) EDITED [${item.linkedFailedCases.map((lc) => `${lc.caseName}@T${lc.firstFailedTurn}`).join(', ')}] — passing the edited suite only verifies the revised expectation; `
        : '';
      lines.push(
        `  * ${item.path} (${linkedPrefix}${item.netRemovedCount} pre-existing line(s) removed/altered; removed expectations: ${item.removedExpectations.slice(0, 3).map((x) => JSON.stringify(x.slice(0, 100))).join(', ')})`,
      );
      if (item.diffExcerpt && diffBudget - item.diffExcerpt.length > 0) {
        diffBudget -= item.diffExcerpt.length;
        lines.push(`    Diff against HEAD (${item.path}):\n${item.diffExcerpt}`);
      }
    }
  }

  if (reconciledHeadTestEdits.length > 0) {
    lines.push(
      '- Builder-reconciled HEAD test edits (unverified claims — re-running a changed fixture does NOT resolve whether HEAD had to change; confirm the quoted clause genuinely mandates changing this specific input\'s before -> after output rather than merely stating feature scope while preservation clauses keep HEAD intact):',
    );
    let recDiffBudget = 2000;
    for (const item of reconciledHeadTestEdits.slice(0, 4)) {
      const linkedPrefix = item.linkedFailedCases?.length
        ? `PRIOR FAILING CASE(S) EDITED [${item.linkedFailedCases.map((lc) => `${lc.caseName}@T${lc.firstFailedTurn}`).join(', ')}]; `
        : '';
      const removedList = Array.isArray(item.removedExpectations) && item.removedExpectations.length > 0
        ? `; removed expectations: ${item.removedExpectations.slice(0, 3).map((x) => JSON.stringify(x.slice(0, 100))).join(', ')}`
        : '';
      lines.push(`  * ${item.path} (${linkedPrefix}${item.netRemovedCount} pre-existing line(s) altered${removedList})`);
      if (item.specQuote) lines.push('    Cited requirement: ' + JSON.stringify(item.specQuote.slice(0, 500)));
      if (item.beforeAfter) {
        lines.push('    Claimed before -> after consequence: ' + JSON.stringify(item.beforeAfter.slice(0, 400)));
      } else {
        lines.push(
          '    Claimed before -> after consequence: (not provided — check whether the cited quote only states general scope without mandating a changed output on this existing HEAD fixture)',
        );
      }
      const contraryClauses = extractContraryPreservationClauses(specText, item.specQuote, 3);
      if (contraryClauses.length > 0) {
        lines.push(
          '    Contrary preservation / boundary clauses in <spec> to weigh against this edit: ' +
            contraryClauses.map((c) => JSON.stringify(c)).join(' | '),
        );
      }
      if (item.diffExcerpt && recDiffBudget - item.diffExcerpt.length > 0) {
        recDiffBudget -= item.diffExcerpt.length;
        lines.push(`    Diff against HEAD (${item.path}):\n${item.diffExcerpt}`);
      }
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
