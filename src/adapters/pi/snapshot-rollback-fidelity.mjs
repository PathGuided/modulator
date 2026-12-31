// Language-agnostic $0-LLM Mutable-State Snapshot & Rollback Representation Fidelity Audit
// (`snapshot-rollback-fidelity`).
//
// Targets state-journal / undo / transaction-rollback implementations that snapshot, diff,
// and restore mutable objects or collections across operations and retries:
//   1. `accessor_or_descriptor_read`: inspecting raw own-property descriptors (`value` only)
//      or backing slots misses getter/setter-backed properties deleted or rebound before a
//      failed operation (`public` property read returns `undefined` after rollback).
//   2. `selective_value_clone`: cloning only plain objects, primitives, Dates, or Arrays leaves
//      custom embedded class/value-object instances aliased by reference, so in-place mutations
//      silently corrupt the historical snapshot.
//   3. `collection_or_persistence_diff`: checking only in-memory membership after rollback can
//      miss lost pending join-table/storage writes after refresh + mutation + rollback + retry,
//      spurious writes on a subsequent unchanged flush, or undefined slots in partial composite IDs.
//
// Delivers at most one concise post-green counterexample bullet BEFORE F0 (`reviewRound === 0`,
// zero extra finish-refusal holds, zero triggers on non-snapshot code) and surfaces a `$0`
// reviewer audit block only while those representation checks remain absent from tests.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { stripCommentsAndStringsSafe } from './convergent-path-agreement.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;

const SNAPSHOT_FN_RE =
  /\b(?:snapshot\w*|capture(?:State|Snapshot)\w*|takeSnapshot\w*|recordSnapshot\w*)\s*\(/;

const ROLLBACK_OR_RESTORE_FN_RE =
  /\b(?:rollback\w*|applyRollback\w*|restore(?:Snapshot|State|Entity|Object)?\w*)\s*\(/;

const DESCRIPTOR_OR_BACKING_SLOT_RE =
  /\b(?:getOwnPropertyDescriptor|defineProperty|Reflect\.ownKeys|Object\.keys|__dict__|getattr)\b/;

const SELECTIVE_CLONE_RE =
  /\b(?:cloneSnapshot\w*|cloneValue\w*|shallowClone\w*|isPlainObject|Object\.getPrototypeOf|structuredClone)\b/;

const STATE_DIFF_PERSISTENCE_RE =
  /\b(?:oldState|newState|oldValue|newValue|beforeState|afterState)\b/;

const PERSISTENCE_OP_RE =
  /\b(?:flush\w*|persist\w*|commit\w*|savepoint\w*|refresh\w*|dirty|\w+(?:Flush|Persist|Commit))\b/;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function parseUnifiedDiffAddedByFile(diffText) {
  const byFile = new Map();
  let cur = null;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      cur = toPosix(line.slice(6).trim());
      if (cur && !byFile.has(cur)) byFile.set(cur, []);
      continue;
    }
    if (cur && line.startsWith('+') && !line.startsWith('+++')) {
      byFile.get(cur).push(line.slice(1));
    }
  }
  return new Map([...byFile.entries()].map(([k, lines]) => [k, lines.join('\n')]));
}

function collectWorkspaceSnapshotProdAndTests(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: new Map(), testSources: [] };
  const prodFiles = new Map();
  const testSources = [];
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const diffNamesOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );

    const candidatePaths = new Set();
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw);
      if (!rel) continue;
      candidatePaths.add(rel);
      if (code === '??') untrackedSet.add(rel);
    }
    for (const line of diffNamesOut.split(/\r?\n/)) {
      const rel = toPosix(line.trim());
      if (rel) candidatePaths.add(rel);
    }

    const trackedProdSet = new Set();
    for (const rel of [...candidatePaths].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      if (isBaselineTestFilePath(rel)) {
        const text = readAuditSource(cwd, rel);
        if (text) testSources.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        if (untrackedSet.has(rel)) {
          const text = readAuditSource(cwd, rel);
          if (text?.trim()) prodFiles.set(rel, text);
        } else if (readAuditSource(cwd, rel) !== null) {
          trackedProdSet.add(rel);
        }
      }
    }

    if (trackedProdSet.size > 0) {
      const diffOut = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
        {
          cwd,
          encoding: 'utf8',
          timeout: 1500,
          maxBuffer: 4 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        },
      );
      for (const [rel, added] of parseUnifiedDiffAddedByFile(diffOut).entries()) {
        if (trackedProdSet.has(rel) && added.trim()) prodFiles.set(rel, added);
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return { prodFiles, testSources };
}

function detectFileSnapshotRollbackHazard(relPath, prodAddedText) {
  const clean = stripCommentsAndStringsSafe(prodAddedText);
  if (!SNAPSHOT_FN_RE.test(clean) || !ROLLBACK_OR_RESTORE_FN_RE.test(clean)) return null;

  const risks = [];
  if (DESCRIPTOR_OR_BACKING_SLOT_RE.test(clean)) {
    risks.push('accessor_or_descriptor_read');
  }
  if (SELECTIVE_CLONE_RE.test(clean)) {
    risks.push('selective_value_clone');
  }
  if (STATE_DIFF_PERSISTENCE_RE.test(clean) && PERSISTENCE_OP_RE.test(clean)) {
    risks.push('collection_or_persistence_diff');
  }
  if (risks.length < 2) return null;

  return {
    path: relPath,
    risks,
  };
}

/**
 * Check which representation counterexamples are exercised across test blocks:
 *   1. `accessorCovered`: getter/setter-backed property (`Object.defineProperty(..., { get`, `get prop()`, `@property`)
 *      exercised across rollback/failed flush with a public read assertion.
 *   2. `embeddedInstanceCovered`: non-plain class instance (`class ...` / `new CustomType(...)` nested on an entity/parent)
 *      mutated across rollback alongside a caller edit.
 *   3. `durableRetryNoOpCovered`: post-rollback retry/flush verifying persisted state AND a follow-up unchanged flush
 *      asserting zero writes.
 */
function findNonEntityCustomClasses(rawText) {
  const names = new Set();
  const lines = String(rawText ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*(?:export\s+)?class\s+([A-Z][A-Za-z0-9_]*)\b/.exec(lines[i]);
    if (!m) continue;
    let isEntity = false;
    for (let j = Math.max(0, i - 4); j < i; j += 1) {
      if (/@Entity\b/.test(lines[j])) {
        isEntity = true;
        break;
      }
      if (j < i - 1 && /\}\s*$/.test(lines[j])) break;
    }
    if (!isEntity) names.add(m[1]);
  }
  return names;
}

export function evaluateSnapshotRollbackTestCoverage(testSources) {
  let accessorCovered = false;
  let embeddedInstanceCovered = false;
  let durableRetryNoOpCovered = false;

  for (const { path, text } of testSources) {
    const rawText = String(text ?? '');
    const blocks = splitIntoTestBlocks(rawText, path);
    const candidates = blocks.length > 0 ? blocks : [{ name: 'inline', body: rawText }];
    const nonEntityClasses = findNonEntityCustomClasses(rawText);

    for (const block of candidates) {
      const body = String(block.body ?? '');
      const clean = stripCommentsAndStringsSafe(body);
      const hasRollbackOrFailedFlush =
        /\b(?:rollback|rejects|throws|pytest\.raises|try\s*\{)\b/.test(clean);
      const hasAssertion =
        /\b(?:expect|assert\w*|should|toBe|toEqual|toStrictEqual)\b|===|!==/.test(clean);
      if (!hasRollbackOrFailedFlush || !hasAssertion) continue;

      if (
        /\bdefineProperty\s*\([\s\S]{0,160}\bget\b|\bget\s+[a-zA-Z_$][\w$]*\s*\(\s*\)\s*\{|@property\b/.test(
          body,
        )
      ) {
        accessorCovered = true;
      }

      const instantiatesNonEntityClass = [...nonEntityClasses].some((cls) =>
        new RegExp(`\\b(?:new\\s+)?${cls}\\s*\\(`).test(clean),
      );
      if (
        instantiatesNonEntityClass &&
        /\.[a-zA-Z_$][\w$]*\.[a-zA-Z_$][\w$]*\s*=/.test(clean)
      ) {
        embeddedInstanceCovered = true;
      }

      const flushCalls = (clean.match(/\b(?:flush|commit|persistAndFlush)\s*\(/g) ?? []).length;
      const checksZeroFollowUpWrites =
        /\b(?:queries|statements|sql|executed\w*|logs|mock\w*)\b[\s\S]{0,120}(?:toHaveLength\s*\(\s*0\s*\)|===\s*0|\.length\s*===\s*0|==\s*0|isEmpty\s*\(\s*\))/.test(
          clean,
        );
      if (flushCalls >= 2 && checksZeroFollowUpWrites) {
        durableRetryNoOpCovered = true;
      }
    }
  }

  return {
    accessorCovered,
    embeddedInstanceCovered,
    durableRetryNoOpCovered,
  };
}

export function analyzeSnapshotRollbackFidelity({
  cwd = null,
  baseRef = 'HEAD',
  diffText = null,
} = {}) {
  let prodFiles = new Map();
  let testSources = [];

  if (typeof diffText === 'string') {
    for (const [rel, added] of parseUnifiedDiffAddedByFile(diffText).entries()) {
      if (isBaselineTestFilePath(rel)) {
        testSources.push({ path: rel, text: added });
      } else if (CODE_EXT_RE.test(rel) && added.trim()) {
        prodFiles.set(rel, added);
      }
    }
  } else if (cwd) {
    ({ prodFiles, testSources } = collectWorkspaceSnapshotProdAndTests(cwd, baseRef));
  }

  const hazards = [];
  for (const [rel, prodText] of prodFiles.entries()) {
    const h = detectFileSnapshotRollbackHazard(rel, prodText);
    if (h) hazards.push(h);
  }
  if (hazards.length === 0) {
    return { triggered: false, hazards: [], missingChecks: [], bullets: [] };
  }

  const cov = evaluateSnapshotRollbackTestCoverage(testSources);
  const allRisks = new Set(hazards.flatMap((h) => h.risks));
  const missingChecks = [];
  if (allRisks.has('accessor_or_descriptor_read') && !cov.accessorCovered) {
    missingChecks.push('accessor_property_delete_restore');
  }
  if (allRisks.has('selective_value_clone') && !cov.embeddedInstanceCovered) {
    missingChecks.push('embedded_class_instance_isolation');
  }
  if (allRisks.has('collection_or_persistence_diff') && !cov.durableRetryNoOpCovered) {
    missingChecks.push('durable_retry_and_noop_flush');
  }

  if (missingChecks.length === 0) {
    return { triggered: false, hazards: [], missingChecks: [], bullets: [] };
  }

  const targetPaths = hazards.map((h) => h.path).slice(0, 2).join(', ');
  const bullets = [
    `- Snapshot & rollback representation counterexample (\`${targetPaths}\`): vary storage representation while holding the undo sequence fixed — test (1) a getter/accessor-backed property deleted during a failed write (asserting the public property read immediately after rollback, before retry), (2) an in-place mutation on a non-plain embedded class instance alongside an application edit (verifying the historical snapshot was not aliased), and (3) refresh + collection/join edit + rollback + retry verifying durable persisted state followed by an unchanged flush producing zero writes.`,
  ];

  return {
    triggered: true,
    hazards,
    missingChecks,
    coverage: cov,
    bullets,
  };
}

export function formatSnapshotRollbackAuditBlock(analysis) {
  if (!analysis?.triggered || !Array.isArray(analysis.hazards) || analysis.hazards.length === 0) {
    return '';
  }
  const paths = analysis.hazards.map((h) => h.path).slice(0, 3).join(', ');
  const lines = [
    `[snapshot-rollback-fidelity] Snapshot-and-restore code (${paths}) inspects descriptors, clones values selectively, or diffs persisted state while tests omit representation counterexamples (${analysis.missingChecks.join(', ')}):`,
  ];
  if (analysis.missingChecks.includes('accessor_property_delete_restore')) {
    lines.push(
      '- Accessor vs data-descriptor deletion: check whether snapshotting reads only `descriptor.value` or backing slots, missing a getter/setter property deleted before a failed flush so `obj.prop` reads `undefined` immediately after rollback.',
    );
  }
  if (analysis.missingChecks.includes('embedded_class_instance_isolation')) {
    lines.push(
      '- Non-plain embedded class aliasing: check whether snapshot cloning copies only plain objects/arrays/dates and keeps custom embedded class instances by reference, causing in-place lifecycle or hook mutations to overwrite the historical snapshot.',
    );
  }
  if (analysis.missingChecks.includes('durable_retry_and_noop_flush')) {
    lines.push(
      '- Durable retry, join-table & partial-ID fidelity: check whether collection/entity rollback preserves pending durable writes after refresh + edit + rollback + retry, produces zero SQL/storage writes on a subsequent unchanged flush, and handles undefined elements in partial composite identifiers without throwing.',
    );
  }
  return lines.join('\n');
}

export function createSnapshotRollbackTracker() {
  let firstGreenNotesDelivered = 0;
  let lastDecision = null;

  function reset() {
    firstGreenNotesDelivered = 0;
    lastDecision = null;
  }

  function peekFirstGreenBullets(analysis) {
    lastDecision = analysis ?? null;
    if (firstGreenNotesDelivered >= 1 || !analysis?.triggered) return [];
    return Array.isArray(analysis.bullets) ? analysis.bullets.slice(0, 1) : [];
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  function getState() {
    return { firstGreenNotesDelivered, lastDecision };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    getState,
  };
}
