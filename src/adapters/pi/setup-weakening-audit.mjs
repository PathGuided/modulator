// Language-agnostic $0-LLM In-Session FAIL -> PASS Test-Setup Weakening & Masking-Path Audit
// (`test-setup-weakening-audit`, Study 6B).
//
// Targets MikroORM Microbenchmark 002 (`T113-125`), strictly at 0 extra builder turns:
// 1. `FAIL -> PASS` setup-weakening detector: snapshots parsed test blocks (`splitIntoTestBlocks`)
//    on failing test executions and flags tests that later turn green after deleting state-mutating
//    lifecycle steps (`update`, `flush`, `commit`, `rollback`, `retry`, `savepoint`, `Promise.all`)
//    or dropping assertions without production changes — staying silent on typo fixes or added assertions.
// 2. `[MASKING_PATH_CHECK]` reviewer cue: when production diffs touch rollback, post-commit cleanup,
//    flush, cascade, retry, or cache invalidation, prompts the isolated reviewer to check whether an
//    accidental recovery path (e.g. managed parent cascade or warm cache) masks lost target state.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extractTestFileTargets, testCheckKey } from '../../shell-command.mjs';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';

const LIFECYCLE_OPS_RE =
  /\b(update|flush|commit|rollback|save|persist|delete|remove|retry|clear|reset|begin|savepoint|refresh|cascade|gather|WaitGroup)\s*\(|Promise\.all\s*\(/g;

const ASSERTION_RE =
  /\b(?:assert(?:\.[A-Za-z_]\w*|Equals|NotEquals|ArrayEquals|Same|NotSame|Null|NotNull|True|False|Throws|That|(?:_eq|_ne)?(?=!)|(?=\s|\())|expect(?=\s*\()|require\.[A-Za-z_]\w*|t\.(?:Fatal|Fatalf|Error|Errorf)|pytest\.raises)\b/g;

const MASKING_RISK_DIFF_RE =
  /\b(?:rollback|cleanup|postCommit\w*|flush|cascade|pending\w*|retry|evict\w*|invalidat\w*|cache|snapshot|restore|savepoint|transaction)\b/i;

const IGNORE_FIXTURE_PROPS = new Set([
  'equal', 'strictEqual', 'deepEqual', 'deepStrictEqual', 'notEqual', 'notStrictEqual',
  'ok', 'match', 'doesNotMatch', 'throws', 'rejects', 'doesNotThrow', 'doesNotReject',
  'toBe', 'toEqual', 'toStrictEqual', 'toMatch', 'toContain', 'toThrow', 'toBeUndefined',
  'toBeDefined', 'toBeNull', 'toBeTruthy', 'toBeFalsy', 'toHaveLength', 'toHaveProperty',
  'not', 'resolves', 'length', 'size', 'count', 'id', 'name', 'title', 'status', 'message',
  'push', 'pop', 'map', 'filter', 'slice', 'join', 'trim', 'log', 'error', 'warn',
]);

const IGNORE_FIXTURE_TYPES = new Set([
  'Error', 'TypeError', 'RangeError', 'AssertionError', 'Promise', 'Object', 'Array',
  'Map', 'Set', 'String', 'Number', 'Boolean', 'RegExp', 'JSON', 'Math',
]);

function stripStringsAndCommentsForFixtureDiff(body) {
  return String(body ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ')
    .replace(/(?:^|\s)#.*$/gm, ' ')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
}

function extractFixtureTargetTokens(body) {
  const clean = stripStringsAndCommentsForFixtureDiff(body);
  const tokens = new Set();

  // 1. Domain entity / value-type constructors & ORM/factory model arguments:
  //    `new Date(...)`, `em.create(Author, ...)`, `findOne(Author, ...)`, `Author.create(...)`
  for (const m of clean.matchAll(/\bnew\s+([A-Z][A-Za-z0-9_]*)\b/g)) {
    if (!IGNORE_FIXTURE_TYPES.has(m[1])) tokens.add(`type:${m[1]}`);
  }
  for (const m of clean.matchAll(/\b(?:create|find\w*|getRepository|getReference|getById|count|insert|upsert|assign)\s*\(\s*([A-Z][A-Za-z0-9_]*)\b/g)) {
    if (!IGNORE_FIXTURE_TYPES.has(m[1])) tokens.add(`entity:${m[1]}`);
  }

  // 2. Non-call data property accesses (`author.updatedAt`, `book.note`) and object-literal field keys (`{ updatedAt: date }`)
  for (const m of clean.matchAll(/\.([a-zA-Z_][A-Za-z0-9_]*)\b(?!\s*\()/g)) {
    if (!IGNORE_FIXTURE_PROPS.has(m[1]) && m[1].length >= 3) tokens.add(`field:${m[1]}`);
  }
  for (const m of clean.matchAll(/[{,]\s*([a-zA-Z_][A-Za-z0-9_]*)\s*:/g)) {
    if (!IGNORE_FIXTURE_PROPS.has(m[1]) && m[1].length >= 3) tokens.add(`field:${m[1]}`);
  }

  return tokens;
}

const MAX_TEST_BYTES = 256 * 1024;
const MAX_TRACKED_TEST_FILES = 48;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function extractOpCounts(body) {
  const counts = new Map();
  let total = 0;
  for (const m of String(body ?? '').matchAll(LIFECYCLE_OPS_RE)) {
    const op = m[1] || 'Promise.all';
    counts.set(op, (counts.get(op) || 0) + 1);
    total += 1;
  }
  return { counts, total };
}

function countAssertions(body) {
  return (String(body ?? '').match(ASSERTION_RE) || []).length;
}

export function diffFailingToPassingTestBlocks({
  failingTestFiles = [],
  passingTestFiles = [],
  prodChanged = false,
} = {}) {
  const passMap = new Map(passingTestFiles.map((f) => [toPosix(f.path), String(f.text ?? '')]));
  const findings = [];

  for (const failFile of failingTestFiles) {
    const rel = toPosix(failFile.path);
    const afterText = passMap.get(rel);
    if (typeof afterText !== 'string') continue;

    const beforeBlocks = splitIntoTestBlocks(String(failFile.text ?? ''), rel);
    const afterBlocks = splitIntoTestBlocks(afterText, rel);
    const afterByName = new Map(afterBlocks.map((b) => [b.name, b]));
    const fileProdChanged =
      typeof failFile.prodChanged === 'boolean' ? failFile.prodChanged : prodChanged;

    for (const before of beforeBlocks) {
      if (!before?.name) continue;
      const beforeOps = extractOpCounts(before.body);
      const beforeAsserts = countAssertions(before.body);
      const after = afterByName.get(before.name);

      if (!after) {
        if (beforeOps.total > 0 || beforeAsserts > 0) {
          findings.push({
            path: rel,
            testName: before.name,
            kind: 'failing_test_deleted',
            removedOps: [...beforeOps.counts.keys()],
            assertionDelta: -beforeAsserts,
            prodChanged: fileProdChanged,
          });
        }
        continue;
      }

      const afterOps = extractOpCounts(after.body);
      const removedOps = [];
      for (const [op, n] of beforeOps.counts.entries()) {
        const nAfter = afterOps.counts.get(op) || 0;
        if (nAfter < n) removedOps.push(`${op} (${n}->${nAfter})`);
      }

      const afterAsserts = countAssertions(after.body);
      const assertionDelta = afterAsserts - beforeAsserts;

      const opsDropped = removedOps.length > 0 && afterOps.total < beforeOps.total;
      const assertsDropped = assertionDelta < 0;

      if (opsDropped || (assertsDropped && fileProdChanged === false)) {
        findings.push({
          path: rel,
          testName: before.name,
          kind: opsDropped ? 'setup_operations_removed' : 'assertions_removed',
          removedOps,
          assertionDelta,
          prodChanged: fileProdChanged,
        });
        continue;
      }

      // Zero-production-edit FAIL -> PASS fixture/field target substitution
      // (e.g., MikroORM T159 -> T160: `Author` + `Date` + `updatedAt` replaced by `Book` + `note`).
      // String literals are stripped first so expectation typo fixes (`"flushed_typo"` -> `"flushed"`) never trigger.
      if (fileProdChanged === false && (beforeOps.total > 0 || beforeAsserts > 0)) {
        const beforeTargets = extractFixtureTargetTokens(before.body);
        const afterTargets = extractFixtureTargetTokens(after.body);
        const substitutedFrom = [...beforeTargets].filter((t) => !afterTargets.has(t));
        const substitutedTo = [...afterTargets].filter((t) => !beforeTargets.has(t));
        if (substitutedFrom.length > 0 && substitutedTo.length > 0) {
          findings.push({
            path: rel,
            testName: before.name,
            kind: 'fixture_target_substituted',
            removedOps: [],
            substitutedFrom: substitutedFrom.slice(0, 4),
            substitutedTo: substitutedTo.slice(0, 4),
            assertionDelta,
            prodChanged: false,
          });
        }
      }
    }
  }

  return findings;
}

function listChangedTestFilesOnDisk(cwd, editedPaths = [], baseRef = 'HEAD') {
  if (!cwd) return [];
  const candidates = new Set();
  for (const raw of editedPaths || []) {
    const rel = toPosix(raw);
    if (rel && isBaselineTestFilePath(rel)) candidates.add(rel);
  }
  try {
    const stOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const ln of stOut.split(/\r?\n/)) {
      if (ln.length < 4) continue;
      let raw = ln.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw);
      if (rel && isBaselineTestFilePath(rel)) candidates.add(rel);
    }
    const diffOut = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef || 'HEAD', '--'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const ln of diffOut.split(/\r?\n/)) {
      const rel = toPosix(ln.trim());
      if (rel && isBaselineTestFilePath(rel)) candidates.add(rel);
    }
  } catch {
    // Non-git fallback uses `editedPaths` only.
  }

  const out = [];
  for (const rel of [...candidates].sort().slice(0, MAX_TRACKED_TEST_FILES)) {
    const text = readAuditSource(cwd, rel, MAX_TEST_BYTES);
    if (text != null) out.push({ path: rel, text });
  }
  return out;
}

function inspectProductionDiffState(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodDigest: null, hasMaskingRisk: false };
  try {
    const diff = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const stOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });

    const hash = createHash('sha256');
    let hasMaskingRisk = false;
    let inTest = false;
    for (const line of diff.split(/\r?\n/)) {
      const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
      if (fm) {
        const rel = toPosix(fm[1].trim());
        inTest = isBaselineTestFilePath(rel);
        if (!inTest) hash.update(`FILE:${rel}\n`);
        continue;
      }
      if (inTest || line.startsWith('---')) continue;
      if (line.startsWith('@@') || line.startsWith('+') || line.startsWith('-')) {
        hash.update(`${line}\n`);
        if ((line.startsWith('+') || line.startsWith('-')) && MASKING_RISK_DIFF_RE.test(line.slice(1))) {
          hasMaskingRisk = true;
        }
      }
    }

    for (const ln of stOut.split(/\r?\n/)) {
      if (!ln.startsWith('?? ')) continue;
      const rel = toPosix(ln.slice(3).trim());
      if (!rel || isBaselineTestFilePath(rel)) continue;
      const body = readAuditSource(cwd, rel, MAX_TEST_BYTES);
      if (body == null) continue;
      hash.update(`UNTRACKED:${rel}\n${body}\n`);
      if (MASKING_RISK_DIFF_RE.test(body)) hasMaskingRisk = true;
    }

    return {
      prodDigest: `sha256:${hash.digest('hex')}`,
      hasMaskingRisk,
    };
  } catch {
    return { prodDigest: null, hasMaskingRisk: false };
  }
}

export function createSetupWeakeningTracker() {
  // Pair only the same check and file. Bound retained source across all selectors.
  const snapshots = new Map();

  function reset() {
    snapshots.clear();
  }

  function observeTestRun({
    cwd = null,
    command = '',
    passed,
    editedPaths = [],
    prodRevision = null,
    baseRef = 'HEAD',
  } = {}) {
    if (!cwd || typeof passed !== 'boolean') return;
    const check = testCheckKey(command);
    if (passed && ![...snapshots.values()].some(snap => snap.check === check)) return;
    const targets = new Set(extractTestFileTargets(command));
    const files = listChangedTestFilesOnDisk(cwd, editedPaths, baseRef)
      .filter(file => !targets.size || targets.has(file.path));
    if (!files.length) return;
    const digest = prodRevision ?? inspectProductionDiffState(cwd, baseRef).prodDigest;

    for (const file of files) {
      const key = JSON.stringify([check, file.path]);
      const prev = snapshots.get(key);
      if (passed) {
        if (!prev) continue;
        // Capture the comparison now. Subsequent edits have no passing evidence.
        prev.findings = diffFailingToPassingTestBlocks({
          failingTestFiles: [prev],
          passingTestFiles: [file],
          prodChanged: prev.digest == null || digest == null ? null : prev.digest !== digest,
        });
        continue;
      }

      const richness = extractOpCounts(file.text).total * 2 + countAssertions(file.text);
      if (prev && prev.richness > richness) {
        prev.findings = [];
        continue;
      }
      snapshots.delete(key);
      snapshots.set(key, { ...file, check, digest, richness, findings: [] });
      if (snapshots.size > MAX_TRACKED_TEST_FILES) snapshots.delete(snapshots.keys().next().value);
    }
  }

  function evaluate({ cwd = null, baseRef = 'HEAD', prodDiffText = null } = {}) {
    const hasMaskingRisk = typeof prodDiffText === 'string'
      ? MASKING_RISK_DIFF_RE.test(prodDiffText)
      : inspectProductionDiffState(cwd, baseRef).hasMaskingRisk;
    return {
      weakenedTests: [...snapshots.values()].flatMap(snap => snap.findings),
      hasMaskingRisk,
    };
  }

  function getState() {
    return {
      trackedFailingTestFiles: [...new Set([...snapshots.values()].map(snap => snap.path))],
    };
  }

  return {
    reset,
    observeTestRun,
    evaluate,
    getState,
  };
}

export function formatSetupWeakeningAndMaskingAuditBlock(snapshot) {
  if (!snapshot) return '';
  const weakened = Array.isArray(snapshot.weakenedTests) ? snapshot.weakenedTests : [];
  const hasMaskingRisk = Boolean(snapshot.hasMaskingRisk);
  if (weakened.length === 0 && !hasMaskingRisk) return '';

  const lines = [];
  if (weakened.length > 0) {
    lines.push(
      'Tests changed between a failing command and a passing rerun. Verify whether the changes removed coverage. The command result does not establish which cases ran or failed.',
    );
    for (const w of weakened.slice(0, 4)) {
      if (w.kind === 'fixture_target_substituted') {
        lines.push(
          `- [test-fixture-substituted] ${w.path} :: ${JSON.stringify(w.testName)} turned FAIL -> PASS with ZERO production edits after substituting fixture/target (${(w.substitutedFrom || []).join(', ')} -> ${(w.substitutedTo || []).join(', ')}). Check whether the original entity/type/property case still needs a separate test or fix.`,
        );
        continue;
      }
      const prodNote = w.prodChanged == null ? 'with unknown production changes'
        : w.prodChanged ? 'with production edits' : 'with ZERO production edits';
      const detail =
        w.kind === 'failing_test_deleted'
          ? `deleted test block (previously exercised: ${w.removedOps.join(', ') || 'assertions'})`
          : `removed ${w.removedOps.join(', ') || 'assertions'} (assertionDelta=${w.assertionDelta})`;
      lines.push(`- [test-setup-weakened] ${w.path} :: ${JSON.stringify(w.testName)} changed ${prodNote}, ${detail}.`);
    }
  }
  if (hasMaskingRisk) {
    lines.push(
      'Masking-path verification check: diff modifies rollback, cleanup, flush, cascade, retry, or cache-invalidation state. Check whether an alternate recovery path (e.g., parent cascade rediscovering a child, warm cache hit, shared object reference, or fallback reload) could allow the passing test to succeed even if the target pending/intermediate state was wiped. Do not request changes if independent state preservation is already verified.',
    );
  }
  return lines.join('\n');
}
