// Language-agnostic $0-LLM Post-F0 Repair Preservation & Invariant-Delta Audit
// (`post-f0-preservation-audit`, Study 28 — promoted from PR #1004 for `sprinter` builds).
//
// Compares the captured pre-recall / pre-review F0 production baseline against post-F0 edits
// across three $0 structural invariant-loss checks (zero hardcoded benchmark/task tokens):
//   1. `cardinality_collapse_after_f0`:
//      Fires when an F0 collection/loop emission is replaced after F0 with a single scalar winner
//      or early break without a multi-root count >= 2 test.
//   2. `validator_optionality_tightening_after_f0`:
//      Fires when an F0 optional/nullable validator branch is tightened after F0 into a required
//      non-empty check without paired omitted-vs-supplied tests.
//   3. `rollback_or_baseline_guard_removal_after_f0`:
//      Fires when an F0 unchanged-key preservation skip guard inside a rollback/restore/revert
//      method is deleted after F0 without a two-order lazy-load -> rollback -> unrelated-update
//      exact write-set test.
//
// Operates strictly on `sprinter` builds as a post-baseline 1-bullet green-test advisory
// (at most twice after a clear and reversal) and/or `$0` isolated-reviewer audit block
// (`<= 2` deliveries/build, `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './boundary-purity-audit.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
}

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

function readGitShowSource(cwd, baseRef, relPath) {
  if (!cwd || !relPath || !resolveInsideCheckout(cwd, relPath).ok) return null;
  try {
    const out = execFileSync('git', ['show', `${baseRef || 'HEAD'}:${toPosix(relPath)}`], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return relPath.endsWith('.rs') ? splitRustInlineTestTail(out, relPath).prodSource : out;
  } catch {
    return null;
  }
}

function collectWorkspaceProdAndTestSources(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodSources: new Map(), prodEntries: new Map(), testFiles: [] };
  const prodSources = new Map();
  const prodEntries = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path) && !/\.d\.[cm]?ts$/i.test(entry.path)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(diskText, entry.path);
        prodSources.set(entry.path, prodSource);
        prodEntries.set(entry.path, { ...entry, existedInBase: true });
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isTestOrFixturePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel) && !/\.d\.[cm]?ts$/i.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) {
          prodSources.set(rel, prodSource);
          prodEntries.set(rel, { path: rel, isTest: false, added: prodSource, removed: '', existedInBase: false });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or timeout fallback
  }
  return {
    prodSources,
    prodEntries,
    testFiles: [...testByPath.values()],
  };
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
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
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
    const rem = stripCommentsAndStrings(d.removedSinceF0, { stripStrings: false, filePath: d.path });
    const add = stripCommentsAndStrings(d.addedSinceF0, { stripStrings: false, filePath: d.path });

    const removedCollectionOrLoop =
      COLLECTION_OR_LOOP_EMIT_RE.test(rem) || LOOP_EMIT_REMOVED_RE.test(rem);
    const addedSingleWinner =
      SINGLE_WINNER_COLLAPSE_RE.test(add) && !SINGLE_WINNER_COLLAPSE_RE.test(rem);

    const addedLoopPush = /\bfor\s*\(\s*const\s*\[[^\]]+\]\s+of\b[\s\S]{0,200}\.(?:push|add)\s*\(/.test(add);
    if (removedCollectionOrLoop && addedSingleWinner && !addedLoopPush) {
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
    bullet: `- [post-f0-preservation-audit:cardinality_collapse_after_f0] ${flaggedFiles.slice(0, 2).join(', ')} replaced an F0 per-item/loop accumulation with a single scalar winner or early break, which can silently drop diagnostics after the first violating root. Verify whether the spec requires reporting every independent violating root (not only the first), and add a single test with TWO independent violating roots/inputs asserting exact count 2.`,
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
    let sawOmitted = false;
    let sawSupplied = false;
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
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
    const rem = stripCommentsAndStrings(d.removedSinceF0, { stripStrings: false, filePath: d.path });
    const add = stripCommentsAndStrings(d.addedSinceF0, { stripStrings: false, filePath: d.path });

    const hadOptionalAllow = OPTIONAL_ALLOW_RE.test(rem);
    const tightenedToRequired = REQUIRED_TIGHTEN_RE.test(add);
    if (hadOptionalAllow && tightenedToRequired && !OPTIONAL_ALLOW_RE.test(add)) {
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
    bullet: `- [post-f0-preservation-audit:validator_optionality_tightening_after_f0] ${flaggedFiles.slice(0, 2).join(', ')} tightened an F0 optional/nullable validator branch into a required non-empty check without paired omitted-vs-supplied tests. Check the spec to confirm whether this record kind allows omitting the field, preserve optionality if allowed, and add a paired test exercising BOTH an omitted/nil field AND a supplied valid value.`,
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
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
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
    const f0Clean = stripCommentsAndStrings(d.f0Text, { stripStrings: false, filePath: d.path });
    const afterClean = stripCommentsAndStrings(d.afterText, { stripStrings: false, filePath: d.path });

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
    bullet: `- [post-f0-preservation-audit:rollback_or_baseline_guard_removal_after_f0] ${[...new Set(flaggedFiles)].slice(0, 2).join(', ')} (${[...new Set(flaggedFns)].slice(0, 2).join(', ')}) removed an F0 unchanged-key preservation guard inside a rollback/restore method. Dropping that guard can overwrite or unset baseline entries for lazy/newly-loaded fields loaded between flushes, causing a subsequent unrelated update to include untouched columns in its write set. Preserve the guard for unchanged keys while handling partial-refresh restoration, and add a two-order test covering BOTH partial-refresh baseline restoration AND lazy-field load -> rollback -> unrelated update exact write-set verification.`,
  };
}

/**
 * Capture a checkout-confined map of modified/untracked production sources at F0
 * (before `late-spec-recall` / `sprinter-closeout-spec-recall` or before `Review 1`).
 */
export function captureWorkspacePostF0Baseline({ cwd = null, baseRef = 'HEAD' } = {}) {
  if (!cwd) return new Map();
  return collectWorkspaceProdAndTestSources(cwd, baseRef).prodSources;
}

/**
 * Analyze post-F0 invariant deltas either from a live `baselineFiles` Map + `cwd`
 * or from explicit `beforePatchText` + `patchText` unified diffs.
 */
export function analyzePostF0PreservationDelta({
  cwd = null,
  baseRef = 'HEAD',
  baselineFiles = null,
  beforePatchText = '',
  patchText = '',
} = {}) {
  const deltas = [];
  let testFiles = [];

  if (String(beforePatchText || '').trim()) {
    const f0Map = new Map(parseUnifiedPatch(beforePatchText).map((f) => [f.path, f]));
    const afterEntries = parseUnifiedPatch(patchText);
    for (const af of afterEntries) {
      if (af.isTest) {
        testFiles.push(af);
        continue;
      }
      const f0f = f0Map.get(af.path);
      if (!f0f) continue;

      let afterText = af.added;
      if (cwd && af.path && resolveInsideCheckout(cwd, af.path).ok) {
        const disk = readAuditSource(cwd, af.path);
        if (typeof disk === 'string') {
          afterText = af.path.endsWith('.rs') ? splitRustInlineTestTail(disk, af.path).prodSource : disk;
        }
      }
      const f0Text = f0f.added;
      const { removedSinceF0, addedSinceF0 } = diffAddedLines(f0Text, afterText);
      if (!removedSinceF0 && !addedSinceF0) continue;
      deltas.push({ path: af.path, f0Text, afterText, removedSinceF0, addedSinceF0 });
    }
  } else if (baselineFiles instanceof Map && cwd) {
    const current = collectWorkspaceProdAndTestSources(cwd, baseRef);
    testFiles = current.testFiles;
    // Restoring the build-start version removes a path from Git's diff, but can undo F0 work.
    for (const relPath of baselineFiles.keys()) {
      if (current.prodSources.has(relPath) || !resolveInsideCheckout(cwd, relPath).ok) continue;
      const source = readAuditSource(cwd, relPath);
      if (source === null) continue;
      const { prodSource, inlineTestSource } = splitRustInlineTestTail(source, relPath);
      current.prodSources.set(relPath, prodSource);
      if (inlineTestSource.trim()) testFiles.push({ path: relPath, isTest: true, added: inlineTestSource });
    }
    for (const [relPath, afterText] of current.prodSources.entries()) {
      let f0Text = baselineFiles.has(relPath) ? baselineFiles.get(relPath) : null;
      if (f0Text === null && current.prodEntries.get(relPath)?.existedInBase) {
        f0Text = readGitShowSource(cwd, baseRef, relPath);
      }
      if (typeof f0Text !== 'string') continue;
      const { removedSinceF0, addedSinceF0 } = diffAddedLines(f0Text, afterText);
      if (!removedSinceF0 && !addedSinceF0) continue;
      deltas.push({ path: relPath, f0Text, afterText, removedSinceF0, addedSinceF0 });
    }
  } else {
    return {
      triggered: false,
      triggers: [],
      findings: [],
      bullets: [],
      primaryBullet: '',
      auditBlock: '',
    };
  }

  const findings = [];
  const subA = checkSubcheckA(deltas, testFiles);
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(deltas, testFiles);
  if (subB) findings.push(subB);
  const subC = checkSubcheckC(deltas, testFiles);
  if (subC) findings.push(subC);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    bullets,
    primaryBullet: bullets[0] ?? '',
    auditBlock:
      bullets.length > 0
        ? [
            '[post-f0-preservation-audit] Post-F0 invariant-loss delta(s) detected relative to the pre-review/pre-recall baseline:',
            ...bullets,
            'Independently arbitrate each post-F0 narrowing against the specification and require discriminating multi-root / paired-optionality / write-set preservation tests before approving.',
          ].join('\n')
        : '',
  };
}

export function formatPostF0PreservationAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createPostF0PreservationTracker() {
  let baselineFiles = null;
  let deliveries = 0;
  let clearedSinceLastDelivery = false;

  const observeCleanIfClear = (snapshot) => {
    if (deliveries === 1 && snapshot && !snapshot.triggered) {
      clearedSinceLastDelivery = true;
    }
  };

  const canDeliver = () => deliveries === 0 || (deliveries === 1 && clearedSinceLastDelivery);

  return {
    reset() {
      baselineFiles = null;
      deliveries = 0;
      clearedSinceLastDelivery = false;
    },
    snapshotBaseline({ cwd = null, baseRef = 'HEAD' } = {}) {
      if (baselineFiles !== null) return;
      baselineFiles = captureWorkspacePostF0Baseline({ cwd, baseRef });
    },
    hasBaseline() {
      return baselineFiles !== null;
    },
    getBaselineFiles() {
      return baselineFiles;
    },
    observeSnapshot(snapshot) {
      observeCleanIfClear(snapshot);
    },
    peekPreservationBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markPreservationNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    getState() {
      return {
        hasBaseline: baselineFiles !== null,
        baselineFileCount: baselineFiles ? baselineFiles.size : 0,
        greenNoteDelivered: deliveries > 0,
        deliveries,
        clearedSinceLastDelivery,
      };
    },
  };
}
