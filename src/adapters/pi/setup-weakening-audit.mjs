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

const RICH_VALUE_TYPE_MARKERS = [
  { tag: 'Date', re: /\bnew\s+Date\s*\(/ },
  { tag: 'BigInt', re: /\bBigInt\s*\(|\b\d+n\b/ },
  { tag: 'Buffer/TypedArray', re: /\b(?:Buffer\.(?:from|alloc)|new\s+(?:Uint8Array|Int32Array|ArrayBuffer))\s*\(/ },
  { tag: 'Decimal', re: /\bnew\s+(?:Decimal|BigDecimal)\s*\(/ },
];

const BINDING_MODE_DOWNGRADE_MARKERS = [
  { tag: 'sealed:true', re: /\b(?:sealed|Sealed)\s*:\s*true\b/ },
  { tag: 'Object.freeze', re: /\bObject\.freeze\s*\(/ },
  { tag: 'staticTyping:true', re: /\b(?:USE_STATIC_TYPING|staticTyping\s*:\s*true|StaticTyping\s*:\s*true|frozen\s*=\s*True)\b/ },
  { tag: 'final/record', re: /\b(?:final\s+class|record\s+[A-Z]\w*\s*\()\b/ },
];

const LAYER_MODE_DOWNGRADE_MARKERS = [
  { tag: 'layered:true', re: /\b(?:layered|Layered)\s*[:=]\s*true\b/ },
  { tag: 'tombstones', re: /\btombstones\s*:\s*\[[^\]]+\]/ },
];

function stripStringsAndCommentsForFixtureDiff(body) {
  return String(body ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ')
    .replace(/(?:^|\s)#.*$/gm, ' ')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
}

function extractFixtureTargetTokens(body) {
  const raw = String(body ?? '');
  const clean = stripStringsAndCommentsForFixtureDiff(raw);
  const entities = new Set();
  const fields = new Set();
  const richTypes = new Set();
  const bindingModes = new Set();
  const layerModes = new Set();

  for (const rt of RICH_VALUE_TYPE_MARKERS) {
    if (rt.re.test(clean)) richTypes.add(`type:${rt.tag}`);
  }
  for (const bm of BINDING_MODE_DOWNGRADE_MARKERS) {
    if (bm.re.test(clean)) bindingModes.add(`binding:${bm.tag}`);
  }
  for (const lm of LAYER_MODE_DOWNGRADE_MARKERS) {
    if (lm.re.test(clean)) layerModes.add(`layer:${lm.tag}`);
  }

  for (const m of clean.matchAll(/\bnew\s+([A-Z][A-Za-z0-9_]*)\b/g)) {
    if (!IGNORE_FIXTURE_TYPES.has(m[1]) && m[1] !== 'Date' && m[1] !== 'Uint8Array' && m[1] !== 'Int32Array' && m[1] !== 'ArrayBuffer') {
      entities.add(`entity:${m[1]}`);
    }
  }
  for (const m of clean.matchAll(/\b(?:create|persist|find\w*|getRepository|getReference|getById|count|insert|upsert|assign)\s*\(\s*([A-Z][A-Za-z0-9_]*)\b/g)) {
    if (!IGNORE_FIXTURE_TYPES.has(m[1])) entities.add(`entity:${m[1]}`);
  }
  for (const m of clean.matchAll(/\b([A-Z][A-Za-z0-9_]{2,})\.(?:create|from|build|schema|fields)\b/g)) {
    if (!IGNORE_FIXTURE_TYPES.has(m[1]) && m[1] !== 'Buffer') entities.add(`entity:${m[1]}`);
  }

  for (const m of clean.matchAll(/\.([a-zA-Z_][A-Za-z0-9_]*)\b(?!\s*\()/g)) {
    if (!IGNORE_FIXTURE_PROPS.has(m[1]) && m[1].length >= 3) fields.add(`field:${m[1]}`);
  }
  for (const m of clean.matchAll(/[{,]\s*([a-zA-Z_][A-Za-z0-9_]*)\s*:/g)) {
    if (!IGNORE_FIXTURE_PROPS.has(m[1]) && m[1].length >= 3) fields.add(`field:${m[1]}`);
  }

  return { entities, fields, richTypes, bindingModes, layerModes };
}

const OBSERVER_IGNORE_VARS = new Set([
  'assert', 'expect', 'require', 'true', 'false', 'True', 'False', 'None', 'null', 'undefined',
  'err', 'error', 't', 'self', 'this', 'len', 'str', 'int', 'list', 'dict', 'set',
]);

function extractObservedTargets(body) {
  const raw = String(body ?? '');
  const clean = stripStringsAndCommentsForFixtureDiff(raw);
  const readPaths = new Set();
  const assertedVars = new Set();
  const allVars = new Set();

  for (const m of raw.matchAll(
    /\b(?:load|read_text|readFileSync|readFile|ReadFile|read_to_string|open|Path)\s*\(\s*['"`]([^'"`\n]{3,140})['"`]/g,
  )) {
    const norm = m[1].trim().replaceAll('\\', '/').replace(/^\.\//, '');
    if (norm) readPaths.add(norm);
  }

  for (const m of clean.matchAll(/\bassert\b[^\n;]*?\bin\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    if (!OBSERVER_IGNORE_VARS.has(m[1])) assertedVars.add(m[1]);
  }
  for (const m of clean.matchAll(
    /\b(?:assert(?:Equal|Equals|_eq!|_ne!|\.equal|\.strictEqual|\.deepEqual|\.deepStrictEqual|\.match)|expect)\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\b/g,
  )) {
    if (!OBSERVER_IGNORE_VARS.has(m[1])) assertedVars.add(m[1]);
  }
  for (const m of clean.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    if (!OBSERVER_IGNORE_VARS.has(m[1])) allVars.add(m[1]);
  }

  return { readPaths, assertedVars, allVars };
}

function pathOwnerPrefix(relPath) {
  const clean = String(relPath ?? '').replaceAll('\\', '/').replace(/^\/+/, '');
  const segs = clean.split('/').filter(Boolean);
  if (segs.length >= 2) return segs[0].toLowerCase();
  return ((segs[0] ?? '').split(/[-_.]/)[0] ?? '').toLowerCase();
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

      // Zero-production-edit FAIL -> PASS fixture/field/type/binding downgrade or substitution
      // (MikroORM T159 -> T160 `Author.updatedAt` Date -> `Book.note` string, plus Study 10B `BigInt`,
      // `Buffer`, `sealed:true`, `Object.freeze`, and `layered:true`/`tombstones` downgrades).
      if (fileProdChanged === false && (beforeOps.total > 0 || beforeAsserts > 0) && afterOps.total >= beforeOps.total && assertionDelta >= 0) {
        const beforeSig = extractFixtureTargetTokens(before.body);
        const afterSig = extractFixtureTargetTokens(after.body);
        const countsStrictlyFlat = afterOps.total === beforeOps.total && assertionDelta === 0;

        const removedEntities = [...beforeSig.entities].filter((t) => !afterSig.entities.has(t));
        const addedEntities = [...afterSig.entities].filter((t) => !beforeSig.entities.has(t));
        const removedFields = [...beforeSig.fields].filter((t) => !afterSig.fields.has(t));
        const addedFields = [...afterSig.fields].filter((t) => !beforeSig.fields.has(t));
        const removedRichTypes = [...beforeSig.richTypes].filter((t) => !afterSig.richTypes.has(t));
        const addedRichTypes = [...afterSig.richTypes].filter((t) => !beforeSig.richTypes.has(t));
        const removedBindings = [...beforeSig.bindingModes].filter((t) => !afterSig.bindingModes.has(t));
        const removedLayers = [...beforeSig.layerModes].filter((t) => !afterSig.layerModes.has(t));

        const substitutedFrom = [];
        const substitutedTo = [];
        if (removedEntities.length > 0 && addedEntities.length > 0) {
          substitutedFrom.push(...removedEntities);
          substitutedTo.push(...addedEntities);
        }
        // Only count field-only swaps when op & assertion counts stayed flat (avoids false alarms when adding assertions)
        if (countsStrictlyFlat && removedFields.length > 0 && addedFields.length > 0) {
          substitutedFrom.push(...removedFields);
          substitutedTo.push(...addedFields);
        }
        if (removedRichTypes.length > 0) {
          substitutedFrom.push(...removedRichTypes);
          if (addedRichTypes.length > 0) substitutedTo.push(...addedRichTypes);
          else substitutedTo.push('primitive');
        }
        if (removedBindings.length > 0) {
          substitutedFrom.push(...removedBindings);
          substitutedTo.push('dynamic/unsealed');
        }
        if (removedLayers.length > 0) {
          substitutedFrom.push(...removedLayers);
          substitutedTo.push('single-layer');
        }

        if (substitutedFrom.length > 0 && substitutedTo.length > 0) {
          findings.push({
            path: rel,
            testName: before.name,
            kind: 'fixture_target_substituted',
            removedOps: [],
            substitutedFrom: [...new Set(substitutedFrom)].slice(0, 5),
            substitutedTo: [...new Set(substitutedTo)].slice(0, 5),
            assertionDelta,
            prodChanged: false,
          });
          continue;
        }

        // Observer-target switch (`DS Conan T207 -> T208`: switching assertions from consumer file `content`
        // to dependency file `dep_content` with zero production edits, while exempting pure variable renames).
        const beforeObs = extractObservedTargets(before.body);
        const afterObs = extractObservedTargets(after.body);
        const removedPaths = [...beforeObs.readPaths].filter((p) => !afterObs.readPaths.has(p));
        const addedPaths = [...afterObs.readPaths].filter((p) => !beforeObs.readPaths.has(p));
        const beforeOwners = new Set([...beforeObs.readPaths].map(pathOwnerPrefix).filter(Boolean));

        const droppedAssertedVars = [...beforeObs.assertedVars].filter((v) => !afterObs.assertedVars.has(v));
        const addedAssertedVars = [...afterObs.assertedVars].filter((v) => !beforeObs.assertedVars.has(v));
        // An abandoned observer variable STILL exists in `afterObs.allVars` (not a simple variable rename!)
        const abandonedVars = droppedAssertedVars.filter((v) => afterObs.allVars.has(v));

        const ownerSwappedPaths = addedPaths.filter((p) => {
          const owner = pathOwnerPrefix(p);
          return owner && beforeOwners.size > 0 && !beforeOwners.has(owner);
        });

        const switchedFrom = [];
        const switchedTo = [];
        if (abandonedVars.length > 0 && addedAssertedVars.length > 0) {
          switchedFrom.push(...abandonedVars.map((v) => `var:${v}`));
          switchedTo.push(...addedAssertedVars.map((v) => `var:${v}`));
        }
        if (removedPaths.length > 0 && ownerSwappedPaths.length > 0) {
          switchedFrom.push(...removedPaths.map((p) => `path:${p}`));
          switchedTo.push(...ownerSwappedPaths.map((p) => `path:${p}`));
        } else if (abandonedVars.length > 0 && ownerSwappedPaths.length > 0) {
          switchedTo.push(...ownerSwappedPaths.map((p) => `path:${p}`));
        }

        if (switchedFrom.length > 0 && switchedTo.length > 0) {
          findings.push({
            path: rel,
            testName: before.name,
            kind: 'observer_target_switched',
            removedOps: [],
            substitutedFrom: [...new Set(switchedFrom)].slice(0, 5),
            substitutedTo: [...new Set(switchedTo)].slice(0, 5),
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
      if (w.kind === 'observer_target_switched') {
        lines.push(
          `- [test-observer-switched] ${w.path} :: ${JSON.stringify(w.testName)} turned FAIL -> PASS with ZERO production edits after switching the asserted observer/caller target (${(w.substitutedFrom || []).join(', ')} -> ${(w.substitutedTo || []).join(', ')}). Confirm the original caller/consumer observable output satisfies <spec> rather than only an internal or upstream dependency artifact (approve if <spec> intentionally targets the new artifact).`,
        );
        continue;
      }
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
