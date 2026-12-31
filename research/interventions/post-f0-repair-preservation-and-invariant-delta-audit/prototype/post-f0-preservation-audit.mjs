// Study 28: Post-F0 Repair Preservation & Invariant-Delta Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Compares captured pre-review/pre-recall F0 production snapshot against post-F0 repair checkout
// and delivers at most 1 concise preservation bullet (0 mandatory finish holds).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs|exs?)$|\.test$/i;

export function parseUnifiedPatch(patchText) {
  const files = new Map();
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    files.set('diff.txt', { path: 'diff.txt', isTest: false, added: raw, removed: '', raw });
    return files;
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.set(path, {
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip comments and optionally strings (Rust-lifetime-safe when `isRust: true`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, isRust = false } = {}) {
  const src = String(code || '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (isRust && ch === "'" && /[A-Za-z_]/.test(next || '')) {
      let k = i + 1;
      while (k < n && /[A-Za-z0-9_]/.test(src[k])) k += 1;
      if (src[k] !== "'") {
        out += src.slice(i, k);
        i = k;
        continue;
      }
    }
    if ((ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
      const q = ch;
      let lit = src.slice(i, i + 3);
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        lit += src[i];
        i += 1;
      }
      lit += src.slice(i, i + 3);
      i += 3;
      out += stripStrings ? lit.replace(/[^\n]/g, ' ') : lit;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let lit = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n) {
        lit += src[i];
        i += 1;
      }
      out += stripStrings ? ' "" ' : lit;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function diffAddedLines(f0Text, afterText) {
  const f0Lines = String(f0Text || '').split(/\r?\n/);
  const afterLines = String(afterText || '').split(/\r?\n/);
  const f0Set = new Set(f0Lines.map((l) => l.trim()).filter(Boolean));
  const afterSet = new Set(afterLines.map((l) => l.trim()).filter(Boolean));
  const removedSinceF0 = f0Lines.filter((l) => l.trim() && !afterSet.has(l.trim())).join('\n');
  const addedSinceF0 = afterLines.filter((l) => l.trim() && !f0Set.has(l.trim())).join('\n');
  return { removedSinceF0, addedSinceF0 };
}

// ============================================================================
// Sub-check A: Cardinality Collapse After F0 (Collection/Loop -> Single Winner)
// ============================================================================

const COLLECTION_OR_LOOP_EMIT_RE =
  /(?:\b(?:PeakByNode|ByNode|ByKey|Events|Violations|Hits|Matches)\s*:\s*new\s+Map\b|\bnew\s+Map<[^>]+>\s*\(\)|\bfor\s*\(\s*const\s*\[[^\]]+\]\s+of\b|\bfor\s+(?:const|let)\s+\w+\s+of\s+[A-Za-z0-9_.]*(?:ByNode|ByKey|Events|Hits|Violations|Matches)\b|\bfor\s+_,?\s*\w+\s*:=\s*range\b[\s\S]{0,160}\bappend\s*\()/i;

const SINGLE_WINNER_COLLAPSE_RE =
  /(?:\b(?:firstTrigger|selectedTrigger|firstMatch|selectedHit|singleWinner|firstViolation|program[A-Za-z0-9_]*Trigger)\b|\bif\s*\(\s*![A-Za-z0-9_.]*first[A-Z]\w*\s*\))/;

const LOOP_EMIT_REMOVED_RE =
  /(?:\bfor\s*\([^)]+\)\s*\{[\s\S]{0,240}\.(?:push|add)\s*\(|\bfor\s+[^\n]*\brange\b[\s\S]{0,200}\bappend\s*\(|\b[A-Za-z0-9_]*ByNode\b[\s\S]{0,120}\.set\s*\(|\b[A-Za-z0-9_]+\s*=\s*append\s*\(|\b(?:out|hits|results|diagnostics|violations)\s*\.push\s*\()/;

function evaluateSubcheckATests(testFiles) {
  let hasMultiRootCountTwoTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const assertsCountTwo =
        /(?:\.length\s*(?:===?|>=)\s*2\b|,\s*2\s*\)|toHaveLength\s*\(\s*2\s*\)|\blen\s*\([^)]+\)\s*(?:==|>=)\s*2\b|assertEqual\s*\([^,]+,\s*2\s*\)|!=\s*2\b)/.test(
          noComments,
        );
      const mentionsMultiRoots =
        /\b(?:two|both|second|multiple|independent|distinct|roots?|rootA|rootB|rule1|rule2|first.*second)\b/i.test(
          noComments,
        );
      if (assertsCountTwo && mentionsMultiRoots) {
        hasMultiRootCountTwoTest = true;
      }
    }
  }
  return { hasMultiRootCountTwoTest, satisfied: hasMultiRootCountTwoTest };
}

function checkSubcheckA(deltas, testFiles) {
  const flaggedFiles = [];
  for (const d of deltas) {
    const isRust = /\.rs$/i.test(d.path);
    const rem = stripCommentsAndStrings(d.removedSinceF0, { stripStrings: false, isRust });
    const add = stripCommentsAndStrings(d.addedSinceF0, { stripStrings: false, isRust });

    const removedCollectionOrLoop =
      COLLECTION_OR_LOOP_EMIT_RE.test(rem) || LOOP_EMIT_REMOVED_RE.test(rem);
    const addedSingleWinner =
      SINGLE_WINNER_COLLAPSE_RE.test(add) && !SINGLE_WINNER_COLLAPSE_RE.test(rem);

    const addedLoopPush = /\bfor\s*\(\s*const\s*\[[^\]]+\]\s+of\b[\s\S]{0,200}\.(?:push|add)\s*\(/.test(add);
    const narrowedToScalar = removedCollectionOrLoop && addedSingleWinner && !addedLoopPush;

    if (narrowedToScalar) {
      flaggedFiles.push(d.path);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckATests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'cardinality_collapse_after_f0',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet:
      `[post-f0-preservation-audit:cardinality_collapse_after_f0] ${flaggedFiles.slice(0, 2).join(', ')} replaced an F0 per-item/loop accumulation with a single scalar winner or early break, which can silently drop diagnostics after the first violating root. Verify whether the spec requires reporting every independent violating root (not only the first), and add a single test with TWO independent violating roots/inputs asserting exact count 2.`,
  };
}

// ============================================================================
// Sub-check B: Validator Optionality Tightening After F0 (Optional -> Required)
// ============================================================================

const OPTIONAL_ALLOW_RE =
  /(?:\bvalidate_optional_[A-Za-z0-9_]+\b|\boptional(?:String|Field|Value|Reason|Note|Label)\b|\bis_nil\s*\([^)]+\)\s+or\b|\b[A-Za-z0-9_.]+(?:\([^)]*\))?\s*(?:===?\s*(?:undefined|null)|==\s*nil|\bis\s+None)\s*(?:\|\||\bor\b))/;

const REQUIRED_TIGHTEN_RE =
  /(?:\bvalidate_required_[A-Za-z0-9_]+\b|\brequire(?:d|NonEmpty)(?:String|Field|Value)\b|\bmust\s+be\s+a\s+non-?empty\b|\bis\s+required\b|\bmissing\s+required\b|\bempty\s+string\b|\btypeof\s+[A-Za-z0-9_.]+\s*!==\s*['"]string['"]|\bnot\s+isinstance\([^)]+str\)|!\s*[A-Za-z0-9_.]+\.trim\(\))/i;

function evaluateSubcheckBTests(testFiles) {
  let hasOmittedAndSuppliedPair = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    let sawOmitted = false;
    let sawSupplied = false;
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const hasOmitted =
        /\b(?:omitted|optional|without_|no_note|no_label|missing_|undefined|None|nil|null)\b/i.test(noComments) &&
        /\b(?:assert|expect|t\.Error|t\.Fatal|self\.assert|assertEqual|assertTrue|assertFalse|throws|raises)\b/.test(noComments);
      const hasSupplied =
        /\b(?:supplied|present|provided|valid_|with_note|with_label|non_empty|nonempty)\b/i.test(noComments) &&
        /\b(?:assert|expect|t\.Error|t\.Fatal|self\.assert|assertEqual|assertTrue|assertFalse)\b/.test(noComments);
      if (hasOmitted && hasSupplied) hasOmittedAndSuppliedPair = true;
      if (hasOmitted) sawOmitted = true;
      if (hasSupplied) sawSupplied = true;
    }
    if (sawOmitted && sawSupplied) hasOmittedAndSuppliedPair = true;
  }
  return { hasOmittedAndSuppliedPair, satisfied: hasOmittedAndSuppliedPair };
}

function checkSubcheckB(deltas, testFiles) {
  const flaggedFiles = [];
  for (const d of deltas) {
    const isRust = /\.rs$/i.test(d.path);
    const rem = stripCommentsAndStrings(d.removedSinceF0, { stripStrings: false, isRust });
    const add = stripCommentsAndStrings(d.addedSinceF0, { stripStrings: false, isRust });

    const hadOptionalAllow = OPTIONAL_ALLOW_RE.test(rem);
    const tightenedToRequired = REQUIRED_TIGHTEN_RE.test(add);
    // Guard: ensure optional validator was actually removed (not kept alongside a new required check on another field)
    const removedOptionalBranch = hadOptionalAllow && tightenedToRequired && !OPTIONAL_ALLOW_RE.test(add);
    if (removedOptionalBranch) {
      flaggedFiles.push(d.path);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'validator_optionality_tightening_after_f0',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet:
      `[post-f0-preservation-audit:validator_optionality_tightening_after_f0] ${flaggedFiles.slice(0, 2).join(', ')} tightened an F0 optional/nullable validator branch into a required non-empty check without paired omitted-vs-supplied tests. Check the spec to confirm whether this record kind allows omitting the field, preserve optionality if allowed, and add a paired test exercising BOTH an omitted/nil field AND a supplied valid value.`,
  };
}

// ============================================================================
// Sub-check C: Rollback / Restore Guard Removal After F0
// ============================================================================

function extractRollbackFunctions(code, isPy) {
  const fns = new Map();
  const lines = String(code || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const m =
      /^[ \t]*(?:(?:private|public|protected|async|export)\s+)*(?:function\s+)?([A-Za-z0-9_]*(?:restore|rollback|revert|reset)[A-Za-z0-9_]*)\s*\(|^[ \t]*def\s+([a-z0-9_]*(?:restore|rollback|revert|reset)[a-z0-9_]*)\s*\(|^[ \t]*func\s+(?:\([^)]+\)\s*)?([A-Za-z0-9_]*(?:Restore|Rollback|Revert|Reset)[A-Za-z0-9_]*)\s*\(/i.exec(
        ln,
      );
    if (!m) continue;
    const name = m[1] || m[2] || m[3];
    // Skip calls (must look like a definition: has `{` on same/next line or `:` in Python or `) {` / `):`)
    if (!isPy && !/\{/.test(ln) && !/\{/.test(lines[i + 1] || '')) continue;
    if (isPy && !/:/.test(ln)) continue;

    const baseIndent = (ln.match(/^[ \t]*/) || [''])[0].length;
    const collected = [ln];
    if (isPy) {
      for (let j = i + 1; j < Math.min(lines.length, i + 120); j++) {
        const cur = lines[j];
        if (cur.trim() && (cur.match(/^[ \t]*/) || [''])[0].length <= baseIndent && !/^[ \t]*[#@)]/.test(cur)) break;
        collected.push(cur);
      }
    } else {
      let depth = 0;
      let started = false;
      for (let j = i; j < Math.min(lines.length, i + 150); j++) {
        const cur = lines[j];
        if (j > i) collected.push(cur);
        for (const ch of cur) {
          if (ch === '{') {
            depth += 1;
            started = true;
          } else if (ch === '}') {
            depth -= 1;
          }
        }
        if (started && depth <= 0) break;
      }
    }
    fns.set(name, collected.join('\n'));
  }
  return fns;
}

const PRESERVATION_SKIP_GUARD_RE =
  /\bif\s*\(?\s*(?:oldHas\s*===\s*newHas|old_has\s*==\s*new_has|[A-Za-z0-9_.]*valuesEqual\s*\([^)]+\)|oldVal\s*===?\s*newVal|old_val\s*==\s*new_val)[\s\S]{0,80}\bcontinue\b/;

function evaluateSubcheckCTests(testFiles) {
  let hasTwoOrderWriteSetTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const hasLazyOrLoadedBetweenFlushes = /\b(?:lazy|deferred|between_?flush|after_?flush|unrelated)\b/i.test(noComments);
      const hasRollback = /\b(?:rollback|restore|revert)\b/i.test(noComments);
      const assertsWriteSet =
        /\b(?:writeSet|write_set|updatedKeys|updated_keys|changedFields|changed_fields|queries|sql|changeset|payload)\b/i.test(
          noComments,
        ) &&
        /\b(?:assert|expect|deepEqual|deepStrictEqual|assertEqual|notIn|assertNotIn|includes|has)\b/.test(noComments);
      if (hasLazyOrLoadedBetweenFlushes && hasRollback && assertsWriteSet) {
        hasTwoOrderWriteSetTest = true;
      }
    }
  }
  return { hasTwoOrderWriteSetTest, satisfied: hasTwoOrderWriteSetTest };
}

function checkSubcheckC(deltas, testFiles) {
  const flaggedFiles = [];
  const flaggedFns = [];

  for (const d of deltas) {
    const isPy = /\.py$/i.test(d.path);
    const isRust = /\.rs$/i.test(d.path);
    const f0Clean = stripCommentsAndStrings(d.f0Text, { stripStrings: false, isRust });
    const afterClean = stripCommentsAndStrings(d.afterText, { stripStrings: false, isRust });

    const f0Fns = extractRollbackFunctions(f0Clean, isPy);
    const afterFns = extractRollbackFunctions(afterClean, isPy);

    for (const [fnName, f0Body] of f0Fns.entries()) {
      const afterBody = afterFns.get(fnName);
      if (!afterBody) continue;
      if (PRESERVATION_SKIP_GUARD_RE.test(f0Body) && !PRESERVATION_SKIP_GUARD_RE.test(afterBody)) {
        flaggedFiles.push(d.path);
        flaggedFns.push(fnName);
      }
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckCTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'rollback_or_baseline_guard_removal_after_f0',
    files: [...new Set(flaggedFiles)].slice(0, 2),
    functions: [...new Set(flaggedFns)].slice(0, 2),
    testCoverage: cov,
    bullet:
      `[post-f0-preservation-audit:rollback_or_baseline_guard_removal_after_f0] ${[...new Set(flaggedFiles)].slice(0, 2).join(', ')} (${[...new Set(flaggedFns)].slice(0, 2).join(', ')}) removed an F0 unchanged-key preservation guard inside a rollback/restore method. Dropping that guard can overwrite or unset baseline entries for lazy/newly-loaded fields loaded between flushes, causing a subsequent unrelated update to include untouched columns in its write set. Preserve the guard for unchanged keys while handling partial-refresh restoration, and add a two-order test covering BOTH partial-refresh baseline restoration AND lazy-field load -> rollback -> unrelated update exact write-set verification.`,
  };
}

export function buildPostF0ReviewerBlock(det) {
  if (!det || !det.triggered) return '';
  return [
    '[post-f0-preservation-audit]',
    ...det.findings.map((f) => `- ${f.bullet}`),
  ].join('\n');
}

/**
 * Main $0 detector for Study 28.
 * Compares `beforePatchText` (F0 snapshot) against `patchText` (post-F0 checkout/candidate).
 */
export function detectPostF0PreservationDelta({
  beforePatchText = '',
  patchText = '',
  cwd = null,
} = {}) {
  if (!String(beforePatchText || '').trim()) {
    return { triggered: false, triggers: [], findings: [], primaryBullet: '', auditBlock: '' };
  }

  const f0Map = parseUnifiedPatch(beforePatchText);
  const afterMap = parseUnifiedPatch(patchText);

  const deltas = [];
  const testFiles = [];

  for (const [path, af] of afterMap.entries()) {
    if (af.isTest) {
      testFiles.push(af);
      continue;
    }
    const f0f = f0Map.get(path);
    if (!f0f) continue;

    let afterText = af.added;
    if (cwd) {
      const abs = join(cwd, path);
      if (existsSync(abs)) {
        try {
          afterText = readFileSync(abs, 'utf8');
        } catch {
          // fallback
        }
      }
    }
    const f0Text = f0f.added;
    const { removedSinceF0, addedSinceF0 } = diffAddedLines(f0Text, afterText);
    if (!removedSinceF0 && !addedSinceF0) continue;
    deltas.push({ path, f0Text, afterText, removedSinceF0, addedSinceF0 });
  }

  const findings = [];
  const subA = checkSubcheckA(deltas, testFiles);
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(deltas, testFiles);
  if (subB) findings.push(subB);
  const subC = checkSubcheckC(deltas, testFiles);
  if (subC) findings.push(subC);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet: findings.length > 0 ? findings[0].bullet : '',
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
