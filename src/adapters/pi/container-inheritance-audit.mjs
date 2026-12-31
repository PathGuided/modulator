// Language-agnostic $0-LLM Container-Wide Readiness Gate & MRO/Base-Class Inheritance
// Invalidation Audit (`container-inheritance-audit`, Study 22).
//
// Two $0 structural + test-falsification checks (zero hardcoded benchmark/framework tokens):
//   1. `container_gate_over_element_readiness`:
//      Fires when a modified evaluator/resolver tracks both container-level completion state
//      and per-element readiness state AND gates individual element/member lookups on
//      `!container.<resolved_flag>` before checking the requested element's own ready state
//      (freezing acyclic cross-container ping-pong dependencies). Clears when tests verify an
//      interleaved cross-container ping-pong dependency in both evaluation/import orders paired
//      with a true element-level self-cycle control.
//   2. `mro_hook_without_base_invalidation_test`:
//      Fires when a diff both traverses a base-class/MRO/prototype inheritance chain for an
//      overridable hook AND updates an incremental dependency/cache/diff module without emitting
//      base-class invalidation edges. Clears when base-class MRO/bases invalidation edges are
//      emitted or when a 3-step incremental-vs-cold base-only add/remove parity test is present.
//
// Operates strictly as a pre-F0 1-bullet first-green advisory (`reviewRound === 0`) and/or
// `$0` isolated-reviewer audit block (`<= 2` deliveries/build, `0` mandatory finish holds).
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
}

/**
 * Strip comments and optionally string literals safely while preserving line numbers,
 * Rust `#[...]` attributes, and Rust lifetime tokens (`'a`, `&'static`, `<'_>`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, filePath = '' } = {}) {
  const src = String(code ?? '');
  const isRust = String(filePath).endsWith('.rs');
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
    if (isRust && ch === "'") {
      const rustChar = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
      if (rustChar) {
        i += rustChar[0].length;
        out += stripStrings ? ' "" ' : rustChar[0];
        continue;
      }
      out += ch;
      i += 1;
      continue;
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
        if (q !== '`' && src[i] === '\n') break;
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n && src[i] === q) {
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

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText ?? '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '' }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = toPosix(header[2]);
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: isTestOrFixturePath(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
    });
  }
  return files;
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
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
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { path: entry.path, isTest: true, added: entry.added });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(entry.added, entry.path);
        if (prodSource.trim()) prodByPath.set(entry.path, { path: entry.path, isTest: false, added: prodSource });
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
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) prodByPath.set(rel, { path: rel, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

function loadSafeSourceIfDisk(pf, cwd) {
  if (cwd && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (disk !== null) {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return pf.added;
}

const CONTAINER_COMPLETION_FLAG_RE =
  /\b(?:[a-z0-9_]*_(?:resolved|complete|completed|finished|ready)\b|[A-Za-z0-9_]*(?:container|group|module|type|enum|batch)(?:resolved|complete|ready)\b|resolved_containers|done_types|resolvedGroups|completedContainers)\b/i;

const ELEMENT_READINESS_FLAG_RE =
  /\b(?:value_ready|valueReady|ValueReady|member_ready|memberReady|MemberReady|slot_ready|slotReady|SlotReady|item_ready|itemReady|entry\.resolved|elem\.ready|field_ready)\b/;

const CONTAINER_GATE_EARLY_RETURN_RE =
  /(?:if\s+not\s+[A-Za-z0-9_.]*(?:_resolved|_complete|Resolved|Complete)\s*:[\s\S]{0,160}?\breturn\s+(?:UNRESOLVED|Unresolved|PENDING|Pending|None|null|undefined|false)\b|if\s*\(\s*!\s*[A-Za-z0-9_.]*(?:_resolved|_complete|Resolved|Complete)\s*\)[\s\S]{0,160}?\breturn\s+(?:UNRESOLVED|Unresolved|PENDING|Pending|None|null|undefined|false)\b|if\s+!\s*[A-Za-z0-9_.]*(?:Resolved|Complete)\s*\{[\s\S]{0,160}?\breturn\s+(?:[^\n;]{0,30},\s*)?(?:UNRESOLVED|Unresolved|PENDING|Pending|nil|false)\b)/g;

// A direct return of the ready element bypasses the following fallback gate.
// Check each gate separately so a different lookup can still trigger the audit.
function returnsReadyElementBefore(source, gateIndex) {
  const prefix = source.slice(Math.max(0, gateIndex - 360), gateIndex);
  const ready = /(?:^|\n)([ \t]*)if(?:[ \t]*\([ \t]*|[ \t]+)(\w+)\.(\w+)\b[ \t]*[):]?[ \t]*\{?\s*return\s+\2\.\w+(?:,\s*true)?;?(?:\s*\})?$/
    .exec(prefix.trimEnd());
  if (!ready || !ELEMENT_READINESS_FLAG_RE.test(`${ready[2]}.${ready[3]}`)) return false;
  const gateIndent = prefix.slice(prefix.lastIndexOf('\n') + 1);
  return gateIndent === ready[1] || /[;}][ \t]*$/.test(prefix);
}

function evaluateSubcheckATests(testFiles) {
  let hasPingPongBothOrders = false;
  let hasTrueElementCycle = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });
      const combined = cleanCode
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      const hasAssertion =
        /\b(?:assert\w*|require|expect|t\.Error\w*|t\.Fatal\w*|t\.Fail\w*|self\.assert\w*)\b|!=|==|===|!==/.test(
          cleanCode,
        ) || /\.test$/.test(tf.path);
      if (!hasAssertion) continue;

      const hasPingPong =
        /\b(?:ping\s*pong|interleaved|cross\s*container|mutual\s*import|cyclic\s*container|cyclic\s*module)\b/i.test(
          combined,
        );
      const hasBothOrders =
        /\b(?:both\s*orders|reverse\s*order|order\s*a|order\s*b|import\s*order|ab\s*ba|order1|order2)\b/i.test(
          combined,
        );
      const hasTrueCycle =
        /\b(?:self\s*cycle|true\s*cycle|element\s*cycle|member\s*cycle|circular\s*member|cyclic\s*member|unresolved\s*cycle)\b/i.test(
          combined,
        );

      if (hasPingPong && hasBothOrders) hasPingPongBothOrders = true;
      if (hasTrueCycle) hasTrueElementCycle = true;
    }
  }

  return {
    hasPingPongBothOrders,
    hasTrueElementCycle,
    satisfied: hasPingPongBothOrders && hasTrueElementCycle,
  };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const matchedFiles = [];
  for (const pf of prodFiles) {
    const src = loadSafeSourceIfDisk(pf, cwd);
    const clean = stripCommentsAndStrings(src, { stripStrings: true, filePath: pf.path });
    if (!CONTAINER_COMPLETION_FLAG_RE.test(clean) || !ELEMENT_READINESS_FLAG_RE.test(clean)) {
      continue;
    }
    for (const gate of clean.matchAll(CONTAINER_GATE_EARLY_RETURN_RE)) {
      if (returnsReadyElementBefore(clean, gate.index)) continue;
      matchedFiles.push(pf.path);
      break;
    }
  }

  if (matchedFiles.length === 0) return null;
  const cov = evaluateSubcheckATests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'container_gate_over_element_readiness',
    files: matchedFiles,
    testCoverage: cov,
    bullet:
      `- [container-inheritance-audit:container_gate_over_element_readiness] ${matchedFiles.slice(0, 2).join(', ')} gates individual element/member lookups on a container-wide completion flag before checking the requested element's own ready state. Across mutually referencing containers (e.g. \`A.first -> B.first -> A.second -> B.second\`), every element dependency is acyclic yet container-wide gating freezes intermediate elements. Evaluate readiness at element granularity (iterative fixpoint) and add an interleaved cross-container ping-pong test verified in BOTH import/evaluation orders alongside a true element-level self-cycle control.`,
  };
}

const INHERITANCE_CHAIN_TRAVERSAL_RE =
  /\b(?:(?:for|while)\b[^\n]{0,120}\b(?:mro|bases|superclass|superclasses|base_classes|baseTypes|getPrototypeOf)\b|[A-Za-z0-9_.]+\.mro(?:\[\s*1\s*:\s*\])?|[A-Za-z0-9_.]+\.bases\b|Object\.getPrototypeOf\s*\()/;

const HOOK_LOOKUP_IN_INHERITANCE_RE =
  /\b(?:(?:names|methods|hooks|attrs|members)\.get|getattr|hasattr|lookup|getMethod|getHook|hook|__new__|generate_next|next_value|compute_default|next_slot|prototype|override|superclass|method)\b/i;

const INCREMENTAL_MODULE_PATH_RE =
  /(?:^|\/)(?:server\/)?(?:deps|astdiff|invalidation|incremental|daemon|watch|dep[-_]?tracker|dep[-_]?graph|cache)\.[a-z]+$/i;

const INCREMENTAL_DEP_REGISTRATION_RE =
  /\b(?:add_dependency|add_dependencies|make_trigger|register_dep|registerDep|invalidate|dependents|dep_graph|depGraph|watch_deps|track_dep)\b/;

const HAS_BASE_CLASS_INVALIDATION_EDGE_RE =
  /(?:for\s+[A-Za-z0-9_]+\s+in\s+[A-Za-z0-9_.]*(?:mro|bases|non_trivial_bases|superclass|base_classes|ancestors)[\s\S]{0,360}(?:add_dependency|register_dep|registerDep|invalidate|make_trigger|add_edge|track_dep)|(?:mro|bases|superclass|ancestors)[\s\S]{0,200}(?:add_dependency|register_dep|registerDep|invalidate|make_trigger|track_dep))/i;

function evaluateSubcheckBTests(testFiles) {
  let hasThreeStepBaseMutationParity = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });
      const combined = cleanCode
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      const hasAssertion =
        /\b(?:assert\w*|require|expect|t\.Error\w*|t\.Fatal\w*|t\.Fail\w*|self\.assert\w*)\b|!=|==|===|!==/.test(
          cleanCode,
        ) || /\.test$/.test(tf.path);
      if (!hasAssertion) continue;

      const hasIncrementalOrColdParity = /\b(?:daemon|incremental|watch|warm|cold|fresh)\b/i.test(combined);
      const hasBaseOnlyEdit =
        /\b(?:base\s*class|superclass|parent\s*class|edit\s*base|mutate\s*base|base\s*only|base\s*hook|remove\s*hook)\b/i.test(
          combined,
        );
      const hasAddAndRemoveSteps = /\b(?:remove|delete|revert|step\s*3|second\s*edit)\b/i.test(combined);

      if (hasIncrementalOrColdParity && hasBaseOnlyEdit && hasAddAndRemoveSteps) {
        hasThreeStepBaseMutationParity = true;
      }
    }
  }

  return {
    hasThreeStepBaseMutationParity,
    satisfied: hasThreeStepBaseMutationParity,
  };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const mroFiles = [];
  const incrementalFiles = [];
  let hasBaseInvalidationEdge = false;

  for (const pf of prodFiles) {
    const addedClean = stripCommentsAndStrings(pf.added, { stripStrings: true, filePath: pf.path });
    const diskClean = stripCommentsAndStrings(loadSafeSourceIfDisk(pf, cwd), {
      stripStrings: true,
      filePath: pf.path,
    });

    const isIncrementalFile =
      INCREMENTAL_MODULE_PATH_RE.test(pf.path) || INCREMENTAL_DEP_REGISTRATION_RE.test(addedClean);

    if (isIncrementalFile) {
      incrementalFiles.push(pf.path);
      if (
        HAS_BASE_CLASS_INVALIDATION_EDGE_RE.test(addedClean) ||
        HAS_BASE_CLASS_INVALIDATION_EDGE_RE.test(diskClean)
      ) {
        hasBaseInvalidationEdge = true;
      }
    }

    if (
      !isIncrementalFile &&
      INHERITANCE_CHAIN_TRAVERSAL_RE.test(addedClean) &&
      HOOK_LOOKUP_IN_INHERITANCE_RE.test(addedClean)
    ) {
      mroFiles.push(pf.path);
    }
  }

  if (mroFiles.length === 0 || incrementalFiles.length === 0 || hasBaseInvalidationEdge) {
    return null;
  }

  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'mro_hook_without_base_invalidation_test',
    files: [...mroFiles.slice(0, 1), ...incrementalFiles.slice(0, 1)],
    testCoverage: cov,
    bullet:
      `- [container-inheritance-audit:mro_hook_without_base_invalidation_test] ${mroFiles[0]} traverses a base-class/MRO inheritance chain for an overridable hook while ${incrementalFiles.slice(0, 2).join(', ')} updates incremental/cache tracking without registering base-class invalidation edges. Emit invalidation dependencies from each non-trivial superclass/base in the MRO to subclasses, and add a 3-step incremental-vs-cold parity test that (1) checks initial subclass inheritance, (2) edits ONLY the base class to add/override the hook (leaving the subclass untouched), and (3) edits ONLY the base class to remove/change the hook.`,
  };
}

export function analyzeContainerGateAndInheritanceInvalidation({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = parseUnifiedPatch(patchText);
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);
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
            '[container-inheritance-audit] Unverified container-wide readiness gate or MRO/base-class invalidation gap(s):',
            ...bullets,
            'Verify acyclic element fixpoint resolution across mutually referencing containers and incremental base-class invalidation parity before approving.',
          ].join('\n')
        : '',
  };
}

export function formatContainerInheritanceAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createContainerInheritanceTracker() {
  let firstGreenNoteDelivered = false;

  return {
    reset() {
      firstGreenNoteDelivered = false;
    },
    peekFirstGreenBullets(snapshot) {
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    getState() {
      return { firstGreenNoteDelivered };
    },
  };
}
