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
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';

const LIFECYCLE_OPS_RE =
  /\b(update|flush|commit|rollback|save|persist|delete|remove|retry|clear|reset|begin|savepoint|refresh|cascade|gather|WaitGroup)\s*\(|Promise\.all\s*\(/g;

const ASSERTION_RE =
  /\b(?:assert(?:\.[A-Za-z_]\w*|Equals|NotEquals|ArrayEquals|Same|NotSame|Null|NotNull|True|False|Throws|That|_eq!|_ne!|!|\s+)|expect\s*\(|require\.[A-Za-z_]\w*|t\.(?:Fatal|Fatalf|Error|Errorf)|pytest\.raises)\b/g;

const MASKING_RISK_DIFF_RE =
  /\b(?:rollback|cleanup|postCommit\w*|flush|cascade|pending\w*|retry|evict\w*|invalidat\w*|cache|snapshot|restore|savepoint|transaction)\b/i;

const MAX_TEST_BYTES = 256 * 1024;
const MAX_TRACKED_TEST_FILES = 48;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function readBoundedUtf8(absPath, maxBytes = MAX_TEST_BYTES) {
  try {
    const st = lstatSync(absPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > maxBytes) return null;
    const text = readFileSync(absPath, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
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
      typeof failFile.prodChanged === 'boolean' ? failFile.prodChanged : Boolean(prodChanged);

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

      if (opsDropped || (assertsDropped && !fileProdChanged)) {
        findings.push({
          path: rel,
          testName: before.name,
          kind: opsDropped ? 'setup_operations_removed' : 'assertions_removed',
          removedOps,
          assertionDelta,
          prodChanged: fileProdChanged,
        });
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
    const abs = join(cwd, rel);
    if (!existsSync(abs)) continue;
    const text = readBoundedUtf8(abs);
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
      const body = readBoundedUtf8(join(cwd, rel));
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
  // path -> { text, prodDigest, richness }
  const failingSnapshots = new Map();

  function reset() {
    failingSnapshots.clear();
  }

  function observeTestRun({
    cwd = null,
    passed = false,
    editedPaths = [],
    prodRevision = null,
    baseRef = 'HEAD',
  } = {}) {
    if (!cwd || passed) return;
    const testFiles = listChangedTestFilesOnDisk(cwd, editedPaths, baseRef);
    if (testFiles.length === 0) return;
    const effectiveProdDigest = prodRevision ?? inspectProductionDiffState(cwd, baseRef).prodDigest;
    for (const tf of testFiles) {
      const richness = extractOpCounts(tf.text).total * 2 + countAssertions(tf.text);
      const prev = failingSnapshots.get(tf.path);
      // Retain the richest failing snapshot for each modified test file so intermediate edits
      // before passing cannot hide the originally attempted multi-step setup!
      if (!prev || richness >= prev.richness) {
        failingSnapshots.set(tf.path, {
          path: tf.path,
          text: tf.text,
          prodDigest: effectiveProdDigest,
          richness,
        });
      }
    }
  }

  function evaluate({
    cwd = null,
    editedPaths = [],
    currentProdRevision = null,
    baseRef = 'HEAD',
    prodDiffText = null,
  } = {}) {
    const prodState = cwd ? inspectProductionDiffState(cwd, baseRef) : { prodDigest: null, hasMaskingRisk: false };
    const hasMaskingRisk =
      typeof prodDiffText === 'string'
        ? MASKING_RISK_DIFF_RE.test(prodDiffText)
        : prodState.hasMaskingRisk;
    const effectiveCurrentDigest = currentProdRevision ?? prodState.prodDigest;

    if (!cwd || failingSnapshots.size === 0) {
      return {
        weakenedTests: [],
        hasMaskingRisk,
      };
    }

    const currentTests = listChangedTestFilesOnDisk(cwd, editedPaths, baseRef);
    const failingList = [...failingSnapshots.values()].map((snap) => ({
      path: snap.path,
      text: snap.text,
      prodChanged:
        snap.prodDigest != null && effectiveCurrentDigest != null
          ? snap.prodDigest !== effectiveCurrentDigest
          : false,
    }));

    const weakenedTests = diffFailingToPassingTestBlocks({
      failingTestFiles: failingList,
      passingTestFiles: currentTests,
    });

    return {
      weakenedTests,
      hasMaskingRisk,
    };
  }

  function getState() {
    return {
      trackedFailingTestFiles: [...failingSnapshots.keys()],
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
      'In-session FAIL -> PASS test-setup weakening detected (verify the builder did not pass tests by deleting the multi-step setup or interaction that originally exposed a defect):',
    );
    for (const w of weakened.slice(0, 4)) {
      const prodNote = w.prodChanged ? 'with production edits' : 'with ZERO production edits';
      const detail =
        w.kind === 'failing_test_deleted'
          ? `deleted failing test block (previously exercised: ${w.removedOps.join(', ') || 'assertions'})`
          : `removed ${w.removedOps.join(', ') || 'assertions'} (assertionDelta=${w.assertionDelta})`;
      lines.push(`- [test-setup-weakened] ${w.path} :: ${JSON.stringify(w.testName)} transitioned FAIL -> PASS ${prodNote} after it ${detail}.`);
    }
  }
  if (hasMaskingRisk) {
    lines.push(
      'Masking-path verification check: diff modifies rollback, cleanup, flush, cascade, retry, or cache-invalidation state. Check whether an alternate recovery path (e.g., parent cascade rediscovering a child, warm cache hit, shared object reference, or fallback reload) could allow the passing test to succeed even if the target pending/intermediate state was wiped. Do not request changes if independent state preservation is already verified.',
    );
  }
  return lines.join('\n');
}
