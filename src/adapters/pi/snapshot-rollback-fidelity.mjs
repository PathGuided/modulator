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

const DESCRIPTOR_RE = /\b(?:getOwnPropertyDescriptors?|defineProperty)\b/;
const KEY_ACCESS_RE = /\b(?:Reflect\.ownKeys|Object\.keys|__dict__|getattr)\b/;

const SELECTIVE_CLONE_RE =
  /\b(?:cloneSnapshot\w*|cloneValue\w*|shallowClone\w*|isPlainObject)\b/;
const GENERIC_COPY_RE = /\b(?:Object\.getPrototypeOf|structuredClone)\b/;

const STATE_DIFF_PERSISTENCE_RE =
  /\b(?:oldState|newState|oldValue|newValue|beforeState|afterState)\b/;

const PERSISTENCE_OP_RE =
  /\b(?:flush\w*|persist\w*|commit\w*|savepoint\w*|refresh\w*|dirty|\w+(?:Flush|Persist|Commit))\b/;

const PARTIAL_COMPOSITE_ID_MAP_RE =
  /\b(?:snapshotIdentifier\w*|restoreIdentifier\w*|__identifier|\b(?:identifier|primaryKey|pk)s?\b)[\s\S]{0,240}?\.map\s*\(\s*(?:\(\s*)?([A-Za-z_$][\w$]*)(?:\s*(?::[^)=]+)?\))?\s*=>\s*(?!\s*(?:!\1\b|\1\s*[=!]==?\s*(?:null|undefined)|\1\s*\?|\btypeof\s+\1))\1\.(?!\?)/;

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
  const descriptor = DESCRIPTOR_RE.test(clean);
  const selectiveClone = SELECTIVE_CLONE_RE.test(clean);
  const persistence = STATE_DIFF_PERSISTENCE_RE.test(clean) && PERSISTENCE_OP_RE.test(clean);
  const partialCompositeId = PARTIAL_COMPOSITE_ID_MAP_RE.test(clean);
  if (descriptor || KEY_ACCESS_RE.test(clean)) {
    risks.push('accessor_or_descriptor_read');
  }
  if (selectiveClone || GENERIC_COPY_RE.test(clean)) {
    risks.push('selective_value_clone');
  }
  if (persistence) risks.push('collection_or_persistence_diff');
  if (partialCompositeId) risks.push('partial_composite_identifier');
  // Enumeration and generic copy helpers alone are common in unrelated snapshots.
  if (!descriptor && !selectiveClone && !persistence && !partialCompositeId && risks.length < 2) return null;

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
    for (let j = i - 1; j >= Math.max(0, i - 4); j -= 1) {
      if (/@Entity\b/.test(lines[j])) {
        isEntity = true;
        break;
      }
      if (/\}\s*$/.test(lines[j])) break;
    }
    if (!isEntity) names.add(m[1]);
  }
  return names;
}

// A test may construct or load the entity, with the embedded value initialized or `@Embedded`-typed on its class.
function findEmbeddedFields(rawSource, nonEntityClasses) {
  const fields = new Map();
  let owner = null;
  let depth = 0;
  let pendingEmbeddedDecorator = false;
  const cleanLines = stripCommentsAndStringsSafe(rawSource).split(/\r?\n/);
  const rawLines = String(rawSource ?? '').split(/\r?\n/);
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    const line = cleanLines[idx];
    const rawLine = rawLines[idx] ?? '';
    const declaration = /^\s*(?:export\s+)?class\s+(\w+)\b/.exec(line);
    if (declaration) {
      owner = declaration[1];
      depth = 0;
      pendingEmbeddedDecorator = false;
    }
    if (!owner) continue;
    if (depth === 1) {
      if (/@Embedded\b/.test(rawLine)) {
        pendingEmbeddedDecorator = true;
      }
      const initField =
        /^\s*(?:(?:public|private|protected|readonly)\s+)*(\w+)\s*[!?]?(?::\s*\w+\s*)?=\s*new\s+(\w+)\s*\(/.exec(
          line,
        );
      const typedField =
        /^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|readonly)\s+)*(\w+)\s*[!?]?\s*:\s*([A-Z]\w*)\b/.exec(
          rawLine,
        );
      if (initField && nonEntityClasses.has(initField[2])) {
        if (!fields.has(owner)) fields.set(owner, new Set());
        fields.get(owner).add(initField[1]);
        pendingEmbeddedDecorator = false;
      } else if (
        typedField &&
        (nonEntityClasses.has(typedField[2]) || pendingEmbeddedDecorator)
      ) {
        if (!fields.has(owner)) fields.set(owner, new Set());
        fields.get(owner).add(typedField[1]);
        pendingEmbeddedDecorator = false;
      } else if (line.trim() && !/^\s*@/.test(rawLine)) {
        pendingEmbeddedDecorator = false;
      }
    }
    for (const brace of line.match(/[{}]/g) ?? []) depth += brace === '{' ? 1 : -1;
    if (depth <= 0) owner = null;
  }
  return fields;
}

function collectDeclaredGetterNames(rawSource) {
  const names = new Set();
  const src = String(rawSource ?? '');
  for (const m of src.matchAll(/\bget\s+([a-zA-Z_$][\w$]*)\s*\(\s*\)\s*(?::[^{]+)?\{/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/@property\b[\s\S]{0,120}?\bdef\s+([a-zA-Z_]\w*)\s*\(/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/\bdefineProperty\s*\([^,]+,\s*['"`]([a-zA-Z_$][\w$]*)['"`]\s*,\s*\{[\s\S]{0,160}?\bget\b/g)) {
    names.add(m[1]);
  }
  return names;
}

function assertionReferencesProperty(cleanBody, propName) {
  const esc = propName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const propReadRe = new RegExp(`(?:\\.|\\?\\.)${esc}\\b|\\[\\s*['"\`]?${esc}['"\`]?\\s*\\]`);
  for (const stmt of cleanBody.split(/[;\n]+/)) {
    if (!/\b(?:expect|assert\w*|should|toBe\w*|toEqual|toStrictEqual)\b|===|!==/.test(stmt)) continue;
    if (propReadRe.test(stmt)) return true;
  }
  // Also allow `const val = obj.prop; expect(val)...` two-step read-then-assert
  const aliasMatch = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=[^;\\n]*(?:\\.|\\?\\.)${esc}\\b`).exec(
    cleanBody,
  );
  if (aliasMatch) {
    const vEsc = aliasMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const assertVarRe = new RegExp(`\\b(?:expect|assert\\w*)\\s*\\([^)]*\\b${vEsc}\\b`);
    if (assertVarRe.test(cleanBody)) return true;
  }
  return false;
}

export function evaluateSnapshotRollbackTestCoverage(testSources) {
  let accessorCovered = false;
  let embeddedInstanceCovered = false;
  let durableRetryNoOpCovered = false;
  let partialCompositeIdCovered = false;

  for (const { path, text } of testSources) {
    const rawText = String(text ?? '');
    const blocks = splitIntoTestBlocks(rawText, path);
    const candidates = blocks.length > 0 ? blocks : [{ name: 'inline', body: rawText }];
    const nonEntityClasses = findNonEntityCustomClasses(rawText);
    const embeddedFields = findEmbeddedFields(rawText, nonEntityClasses);
    const fileGetterNames = collectDeclaredGetterNames(rawText);

    for (const block of candidates) {
      const body = String(block.body ?? '');
      const clean = stripCommentsAndStringsSafe(body);
      const hasRollbackOrFailedFlush =
        /\b(?:rollback|rejects|throws|pytest\.raises|try\s*\{)\b/.test(clean);
      const hasAssertion =
        /\b(?:expect|assert\w*|should|toBe|toEqual|toStrictEqual)\b|===|!==/.test(clean);
      if (!hasRollbackOrFailedFlush || !hasAssertion) continue;

      // 1. Accessor restoration requires a FAILED write/flush (rejects/throws/try-catch around flush/commit/save)
      //    AND an assertion reading a getter-backed property (either defined on a class in the file or via defineProperty).
      const hasFailedWrite =
        /(?:\b(?:rejects|throws|pytest\.raises)\b[\s\S]{0,180}\b(?:flush\w*|commit\w*|persist\w*|save\w*)\b|\b(?:flush\w*|commit\w*|persist\w*|save\w*)\s*\([^)]*\)[\s\S]{0,120}\b(?:rejects|throws)\b|\btry\s*\{[\s\S]{0,360}\b(?:flush\w*|commit\w*|persist\w*|save\w*)\s*\([\s\S]{0,360}\bcatch\b)/.test(
          clean,
        );
      if (hasFailedWrite && fileGetterNames.size > 0) {
        const blockGetters = collectDeclaredGetterNames(body);
        const candidateGetters = blockGetters.size > 0 ? [...blockGetters, ...fileGetterNames] : [...fileGetterNames];
        if (candidateGetters.some((prop) => assertionReferencesProperty(clean, prop))) {
          accessorCovered = true;
        }
      }

      // 2. Embedded custom class mutation isolation: credits both direct `new ValueClass()` / `new OwnerEntity()`
      //    AND loaded/hydrated entities (`em.findOne(OwnerEntity, ...)`, `em.getReference(OwnerEntity, ...)`)
      //    when a non-entity embedded field is mutated in place AND asserted across rollback.
      const mutatedFields = [...clean.matchAll(/\.([a-zA-Z_$][\w$]*)\.([a-zA-Z_$][\w$]*)\s*=(?!=|>)/g)];
      if (mutatedFields.length) {
        for (const [, fieldName, subProp] of mutatedFields) {
          if (!assertionReferencesProperty(clean, subProp) && !assertionReferencesProperty(clean, fieldName)) {
            continue;
          }
          const usesNonEntityCtor = [...nonEntityClasses].some((cls) =>
            new RegExp(`\\b${cls}\\b`).test(clean),
          );
          const usesOwnerWithEmbeddedField = [...embeddedFields.entries()].some(
            ([ownerCls, fSet]) => fSet.has(fieldName) && new RegExp(`\\b${ownerCls}\\b`).test(clean),
          );
          if (usesNonEntityCtor || usesOwnerWithEmbeddedField) {
            embeddedInstanceCovered = true;
            break;
          }
        }
      }

      // 3. Durable post-rollback retry + zero-write follow-up unchanged flush
      const flushCalls = (clean.match(/\b(?:flush|commit|persistAndFlush)\s*\(/g) ?? []).length;
      const checksZeroFollowUpWrites =
        /\b(?:queries|statements|sql|executed\w*|logs|mock\w*)\b[\s\S]{0,120}(?:toHaveLength\s*\(\s*0\s*\)|===\s*0|\.length\s*===\s*0|==\s*0|isEmpty\s*\(\s*\))/.test(
          clean,
        );
      if (flushCalls >= 2 && checksZeroFollowUpWrites) {
        durableRetryNoOpCovered = true;
      }

      // 4. Partial / nullable composite identifier component across snapshot/rollback
      if (
        /\[[^\]]*\b(?:undefined|null)\b[^\]]*\]/.test(body) ||
        /\b(?:undefined|null)\b[\s\S]{0,120}\b(?:primaryKey|composite|identifier|pk)\b/i.test(body)
      ) {
        partialCompositeIdCovered = true;
      }
    }
  }

  return {
    accessorCovered,
    embeddedInstanceCovered,
    durableRetryNoOpCovered,
    partialCompositeIdCovered,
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
  if (allRisks.has('partial_composite_identifier') && !cov.partialCompositeIdCovered) {
    missingChecks.push('partial_composite_identifier');
  }

  if (missingChecks.length === 0) {
    return { triggered: false, hazards: [], missingChecks: [], bullets: [] };
  }

  const targetPaths = hazards.map((h) => h.path).slice(0, 2).join(', ');
  const examples = [];
  if (missingChecks.includes('accessor_property_delete_restore')) {
    examples.push('delete a getter/accessor-backed property during a failed write and assert its public value before retry');
  }
  if (missingChecks.includes('embedded_class_instance_isolation')) {
    examples.push('mutate an embedded class instance in place and verify rollback restores its historical value');
  }
  if (missingChecks.includes('durable_retry_and_noop_flush')) {
    examples.push('retry a rolled-back collection edit, check persisted state, then flush unchanged and assert zero writes');
  }
  if (missingChecks.includes('partial_composite_identifier')) {
    examples.push('snapshot and restore a partial composite identifier containing an undefined/null component without throwing');
  }
  const bullets = [
    `- Snapshot & rollback representation counterexample (\`${targetPaths}\`): ${examples.join(' · ')}.`,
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
  if (analysis.missingChecks.includes('partial_composite_identifier')) {
    lines.push(
      '- Partial / nullable composite identifiers: check whether identifier snapshotting or restoration maps over composite key arrays assuming every element is defined (`item.getValue()`), throwing when a partial composite primary key contains `undefined` or `null` positions.',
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
