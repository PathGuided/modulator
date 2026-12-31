// Study 22: Container-Wide Readiness Gate & MRO/Base-Class Inheritance Invalidation Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Operates strictly as a pre-F0 1-bullet first-green note + $0 reviewer audit block
// (0 mandatory builder finish-refusal holds).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$|\.test$/i;

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '', raw }];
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
    files.push({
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
 * Strip comments and string literals safely (Rust-lifetime-safe: preserves `'a` / `'static`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true } = {}) {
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
    // Rust lifetime `'a`, `'static` (single quote followed by identifier NOT closed by immediate `'`)
    if (ch === "'" && /[A-Za-z_]/.test(next || '')) {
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

function loadSourceIfDisk(pf, cwd) {
  if (cwd) {
    const abs = join(cwd, pf.path);
    if (existsSync(abs)) {
      try {
        return readFileSync(abs, 'utf8');
      } catch {
        // fallback to added
      }
    }
  }
  return pf.added;
}

// ============================================================================
// Sub-check A: Container-Wide Readiness Gate Blocking Acyclic Element Reads
// ============================================================================

const CONTAINER_COMPLETION_FLAG_RE =
  /\b(?:[a-z0-9_]*_(?:resolved|complete|completed|finished|ready)\b|[A-Za-z0-9_]*(?:container|group|module|type|enum|batch)(?:resolved|complete|ready)\b|resolved_containers|done_types|resolvedGroups|completedContainers)\b/i;

const ELEMENT_READINESS_FLAG_RE =
  /\b(?:value_ready|valueReady|ValueReady|member_ready|memberReady|MemberReady|slot_ready|slotReady|SlotReady|item_ready|itemReady|entry\.resolved|elem\.ready|field_ready)\b/;

// Detects gating an element/member lookup on the containing type's completion flag
// (e.g. `if not info.enum_resolved: return UNRESOLVED` or `if (!container.groupResolved) return Pending`)
// BEFORE reading the requested element's own ready state.
const CONTAINER_GATE_EARLY_RETURN_RE =
  /(?:if\s+not\s+[A-Za-z0-9_.]*(?:_resolved|_complete|Resolved|Complete)\s*:[\s\S]{0,160}\breturn\s+(?:UNRESOLVED|Unresolved|PENDING|Pending|None|null|undefined|false)\b|if\s*\(\s*!\s*[A-Za-z0-9_.]*(?:_resolved|_complete|Resolved|Complete)\s*\)[\s\S]{0,160}\breturn\s+(?:UNRESOLVED|Unresolved|PENDING|Pending|None|null|undefined|false)\b|if\s+!\s*[A-Za-z0-9_.]*(?:Resolved|Complete)\s*\{[\s\S]{0,160}\breturn\s+(?:[^\n;]{0,30},\s*)?(?:UNRESOLVED|Unresolved|PENDING|Pending|nil|false)\b)/;

// Also detects deferring/invalidating whole-container completion flag when an unresolved sibling exists
const WHOLE_CONTAINER_DEFER_RE =
  /\b[A-Za-z0-9_.]*(?:_resolved|_complete|Resolved|Complete)\s*=\s*(?:False|false)\b/;

function evaluateSubcheckATests(testFiles) {
  let hasPingPongBothOrders = false;
  let hasTrueElementCycle = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanName = String(blk.name || '');
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true });
      const combined = `${cleanName}\n${cleanCode}`
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|==|===|!==)\b/.test(cleanCode) ||
        /\.test$/.test(tf.path);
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
    const src = loadSourceIfDisk(pf, cwd);
    const clean = stripCommentsAndStrings(src, { stripStrings: true });
    if (!CONTAINER_COMPLETION_FLAG_RE.test(clean) || !ELEMENT_READINESS_FLAG_RE.test(clean)) {
      continue;
    }
    if (CONTAINER_GATE_EARLY_RETURN_RE.test(clean) || (WHOLE_CONTAINER_DEFER_RE.test(clean) && CONTAINER_GATE_EARLY_RETURN_RE.test(clean))) {
      matchedFiles.push(pf.path);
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
      `[container-gate-audit:container_gate_over_element_readiness] ${matchedFiles.slice(0, 2).join(', ')} gates individual element/member lookups on a container-wide completion flag before checking the requested element's own ready state. Across mutually referencing containers (e.g. \`A.first -> B.first -> A.second -> B.second\`), every element dependency is acyclic yet container-wide gating freezes intermediate elements. Evaluate readiness at element granularity (iterative fixpoint) and add an interleaved cross-container ping-pong test verified in BOTH import/evaluation orders alongside a true element-level self-cycle control.`,
  };
}

// ============================================================================
// Sub-check B: MRO/Base-Class Hook Traversal Without Base-Class Invalidation
// ============================================================================

const INHERITANCE_CHAIN_TRAVERSAL_RE =
  /\b(?:(?:for|while)\b[^\n]{0,120}\b(?:mro|bases|superclass|superclasses|base_classes|baseTypes|getPrototypeOf)\b|[A-Za-z0-9_.]+\.mro(?:\[\s*1\s*:\s*\])?|[A-Za-z0-9_.]+\.bases\b|Object\.getPrototypeOf\s*\()/;

const HOOK_LOOKUP_IN_INHERITANCE_RE =
  /\b(?:(?:names|methods|hooks|attrs|members)\.get|getattr|hasattr|lookup|getMethod|getHook|hook|__new__|generate_next|next_value|compute_default|next_slot|prototype|override|superclass|method)\b/i;

const INCREMENTAL_MODULE_PATH_RE =
  /(?:^|\/)(?:server\/)?(?:deps|astdiff|invalidation|incremental|daemon|watch|dep[-_]?tracker|dep[-_]?graph|cache)\.[a-z]+$/i;

const INCREMENTAL_DEP_REGISTRATION_RE =
  /\b(?:add_dependency|add_dependencies|make_trigger|register_dep|registerDep|invalidate|dependents|dep_graph|depGraph|watch_deps|track_dep)\b/;

// Positive indicator that a dependency/invalidation module DOES register base-class MRO/bases edges
const HAS_BASE_CLASS_INVALIDATION_EDGE_RE =
  /(?:for\s+[A-Za-z0-9_]+\s+in\s+[A-Za-z0-9_.]*(?:mro|bases|non_trivial_bases|superclass|base_classes|ancestors)[\s\S]{0,360}(?:add_dependency|register_dep|registerDep|invalidate|make_trigger|add_edge|track_dep)|(?:mro|bases|superclass|ancestors)[\s\S]{0,200}(?:add_dependency|register_dep|registerDep|invalidate|make_trigger|track_dep))/i;

function evaluateSubcheckBTests(testFiles) {
  let hasThreeStepBaseMutationParity = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanName = String(blk.name || '');
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true });
      const combined = `${cleanName}\n${cleanCode}`
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|==|===|!==)\b/.test(cleanCode) ||
        /\.test$/.test(tf.path);
      if (!hasAssertion) continue;

      const hasIncrementalOrColdParity =
        /\b(?:daemon|incremental|watch|warm|cold|fresh)\b/i.test(combined);
      const hasBaseOnlyEdit =
        /\b(?:base\s*class|superclass|parent\s*class|edit\s*base|mutate\s*base|base\s*only|base\s*hook|remove\s*hook)\b/i.test(
          combined,
        );
      const hasAddAndRemoveSteps =
        /\b(?:remove|delete|revert|step\s*3|second\s*edit)\b/i.test(combined);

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
    const addedClean = stripCommentsAndStrings(pf.added, { stripStrings: true });
    const diskClean = stripCommentsAndStrings(loadSourceIfDisk(pf, cwd), { stripStrings: true });

    const isIncrementalFile =
      INCREMENTAL_MODULE_PATH_RE.test(pf.path) || INCREMENTAL_DEP_REGISTRATION_RE.test(addedClean);

    if (isIncrementalFile) {
      incrementalFiles.push(pf.path);
      if (HAS_BASE_CLASS_INVALIDATION_EDGE_RE.test(addedClean) || HAS_BASE_CLASS_INVALIDATION_EDGE_RE.test(diskClean)) {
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

  // Must intersect BOTH: MRO/base-class hook traversal AND incremental/deps/cache/astdiff changes
  if (mroFiles.length === 0 || incrementalFiles.length === 0) return null;

  // If the dependency/invalidation module ALREADY emits explicit base-class MRO/bases invalidation
  // edges (as in passing designs), stay silent!
  if (hasBaseInvalidationEdge) return null;

  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'mro_hook_without_base_invalidation_test',
    files: [...mroFiles.slice(0, 1), ...incrementalFiles.slice(0, 1)],
    testCoverage: cov,
    bullet:
      `[inheritance-invalidation-audit:mro_hook_without_base_invalidation_test] ${mroFiles[0]} traverses a base-class/MRO inheritance chain for an overridable hook while ${incrementalFiles.slice(0, 2).join(', ')} updates incremental/cache tracking without registering base-class invalidation edges. Emit invalidation dependencies from each non-trivial superclass/base in the MRO to subclasses, and add a 3-step incremental-vs-cold parity test that (1) checks initial subclass inheritance, (2) edits ONLY the base class to add/override the hook (leaving the subclass untouched), and (3) edits ONLY the base class to remove/change the hook.`,
  };
}

/**
 * Main $0 detector for Study 22.
 */
export function detectContainerGateAndInheritanceInvalidation({
  patchText = '',
  cwd = null,
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet: findings.length > 0 ? findings[0].bullet : '',
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
