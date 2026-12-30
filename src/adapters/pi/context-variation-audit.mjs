// Language-agnostic $0-LLM Context-Variation & Binding-Mode Falsification Audit
// (`context-variation-falsification`).
//
// Grounded in Jackson Microbenchmark 002 & 003 (`3 -> 3`, outer prefix lost in `o_geo_lat -> geo_lat`,
// `emp_h_lat -> h_lat`, `s_from_t_tax_id -> t_tax_id` while non-final `a_b_value` and `emp_w_mail` passed):
// 1. Tight contextual diff trigger (`0` false triggers on flat utilities): activates ONLY when
//    modified production hunks touch hierarchical prefix, namespace, scope, unwrapping, or
//    transform-chaining/plan-caching code.
// 2. Single-scenario linkage (fixes cross-test pooling from 003): requires a SINGLE test block
//    (`splitIntoTestBlocks`) to hold a leaf/nested structure fixed across >= 2 distinct outer
//    parents/prefixes and assert both outer-prefixed outputs, rather than letting unrelated 1-level
//    tests across 50+ blocks jointly satisfy coverage.
// 3. Binding-mode / resolution-path variation (`PrefixProbe` discriminator): when modified production
//    code touches pre-bound/cached property serializers, writers, or static-vs-dynamic handler lookup
//    (`_serializer`, `UnwrappingBeanPropertyWriter`, `BeanPropertyWriter.rename`, `USE_STATIC_TYPING`,
//    `planCache`, `compiledCache`), requires a 2-level nested (`outer -> branch -> leaf`) two-parent
//    test AND early/static binding variation (`final` class, `record`, or static typing) on a 2-level
//    nested leaf so pre-bound inner transforms cannot silently drop the outer prefix.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const HIERARCHICAL_CONTEXT_TERM_RE =
  /\b(?:NameTransformer|chainedTransformer|Unwrapping\w*|JsonUnwrapped|parentPrefix|outerPrefix|activePrefix|prefixStack|scopeStack|currentNs|contextStack|planCache|compiledCache|nameTransformer|_nameTransformer|unwrapped)\b/i;
const HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE =
  /\b(?:prefix|namespace)\b[\s\S]{0,240}\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|parent|child|outer|inner|nested|chained|inherit|recursive|delegate)\b|\b(?:Serializer|Encoder|Mapper|Flattener|Compiler)\b[\s\S]{0,240}\b(?:prefix|namespace|unwrap)\b/i;

const UPDATE_REPLAY_DIFF_RE =
  /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i;

const EARLY_OR_CACHED_BINDING_DIFF_RE =
  /\b(?:UnwrappingBeanPropertyWriter|_serializer\b|_findAndAddDynamic|findValueSerializer|USE_STATIC_TYPING|planCache|compiledCache|cachedSerializer|staticSerializer|createContextual)\b|\bBeanPropertyWriter\b[\s\S]{0,200}\brename\s*\(/;

function addedSource(diff) {
  return diff
    .split(/\r?\n/)
    .filter((line) => line.startsWith('+') && !line.startsWith('+++ '))
    .map((line) => line.slice(1))
    .join('\n');
}

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectChangedProdDiffAndTests(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodDiff: '', changedTests: [] };
  let prodDiff = '';
  const changedTests = [];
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

    const prodPaths = [];
    for (const rel of [...candidatePaths].sort()) {
      const abs = join(cwd, rel);
      if (!existsSync(abs)) continue;
      if (isBaselineTestFilePath(rel)) {
        const text = readAuditSource(cwd, rel);
        if (text) changedTests.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        prodPaths.push(rel);
      }
    }

    if (prodPaths.length > 0) {
      const trackedPaths = prodPaths.filter((p) => !untrackedSet.has(p));
      const trackedDiff =
        trackedPaths.length > 0
          ? execFileSync(
              'git',
              ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--', ...trackedPaths],
              {
                cwd,
                encoding: 'utf8',
                timeout: 1500,
                maxBuffer: 4 * 1024 * 1024,
                stdio: ['ignore', 'pipe', 'ignore'],
                windowsHide: true,
              },
            )
          : '';
      const untrackedText = prodPaths
        .filter((p) => untrackedSet.has(p))
        .map((p) => readAuditSource(cwd, p) ?? '')
        .join('\n');
      prodDiff = [addedSource(trackedDiff), untrackedText].join('\n');
    }
  } catch {
    return { prodDiff: '', changedTests: [] };
  }
  return { prodDiff, changedTests };
}

function isHierarchicalContextDiff(prodDiff) {
  if (!prodDiff || !prodDiff.trim()) return false;
  return (
    HIERARCHICAL_CONTEXT_TERM_RE.test(prodDiff) ||
    HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE.test(prodDiff)
  );
}

function detectMultiLanguageInstanceReuse(blocks) {
  const ctorPatterns = [
    // JS / TS: `const enc = new RecordEncoder(...)` or `let mapper = createMapper(...)`
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+[A-Z]\w*|create[A-Z]\w*)\s*\(/g,
    // Java / Kotlin / C#: `ObjectMapper mapper = new ObjectMapper(...)` or `JsonMapper mapper = JsonMapper.builder()...`
    /\b(?:final\s+)?[A-Z][\w<>]*\s+([a-z_]\w*)\s*=\s*(?:new\s+[A-Z][\w<>]*|[A-Z]\w*\.(?:builder|shared|create)\w*)/g,
    // Python: `encoder = RecordEncoder(...)`
    /^[ \t]*([a-z_]\w*)\s*=\s*[A-Z]\w*\s*\(/gm,
    // Go: `enc := NewEncoder(...)` or `enc := &Encoder{...}`
    /\b([a-z_]\w*)\s*:=\s*(?:&?[A-Z]\w*\s*\{|(?:\w+\.)?New[A-Z]\w*\s*\()/g,
    // Rust: `let mut enc = Encoder::new(...)`
    /\blet\s+(?:mut\s+)?([a-z_]\w*)\s*=\s*[A-Z][\w:]*::(?:new|default|with_\w+|builder)\s*\(/g,
  ];
  const invokeMethods =
    '(?:serialize|writeValueAsString|writeValue|readerForUpdating|readValue|updateValue|encode|dumps?|flatten|compile|render|write|project|map|transform|process)';

  for (const blk of blocks) {
    const body = String(blk?.body ?? '');
    if (!body) continue;
    const candidateVars = new Set(['mapper', 'MAPPER', 'objectMapper', 'serializer', 'encoder', 'flattener', 'compiler']);
    for (const re of ctorPatterns) {
      for (const m of body.matchAll(re)) {
        if (m[1]) candidateVars.add(m[1]);
      }
    }
    for (const varName of candidateVars) {
      const callRe = new RegExp(`\\b${escapeRegExp(varName)}\\.${invokeMethods}\\s*\\(`, 'g');
      const matches = body.match(callRe);
      if (matches && matches.length >= 2) return true;
    }
  }
  return false;
}

/**
 * Inspect type declarations in a test file to check whether a 2+-level unwrapped/nested hierarchy
 * (`Outer -> Branch -> Leaf`) exercises an early/statically-bound leaf (`final class`, `record`,
 * `@JsonSerialize(typing = STATIC)`, or `USE_STATIC_TYPING` inside a 2-level nested test block).
 */
function inspectFileNestedBindingGraph(fileText, blocks) {
  const earlyBoundTypes = new Set();
  for (const m of fileText.matchAll(/\b(?:final\s+(?:static\s+)?class|(?:static\s+)?final\s+class|record)\s+([A-Z]\w*)\b/g)) {
    earlyBoundTypes.add(m[1]);
  }
  for (const m of fileText.matchAll(/@JsonSerialize\s*\([^)]*Typing\.STATIC[^)]*\)[\s\S]{0,120}?\bclass\s+([A-Z]\w*)\b/g)) {
    earlyBoundTypes.add(m[1]);
  }

  // Parse enclosing class/record bodies and direct `@JsonUnwrapped` child edges: `Parent -> Child`.
  const unwrapEdges = new Map(); // Parent -> Set<Child>
  const typeHeaderRe = /\b(?:class|record)\s+([A-Z]\w*)\b[^{]*\{/g;
  let hm;
  while ((hm = typeHeaderRe.exec(fileText)) !== null) {
    const parentType = hm[1];
    const startIdx = hm.index + hm[0].length;
    let depth = 1;
    let endIdx = startIdx;
    while (endIdx < fileText.length && depth > 0) {
      const ch = fileText[endIdx];
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      endIdx += 1;
    }
    const classBody = fileText.slice(startIdx, Math.max(startIdx, endIdx - 1));
    // Also detect record header components: `record Outer(@JsonUnwrapped(...) Child c)`
    const headerSlice = fileText.slice(hm.index, startIdx);
    const combined = `${headerSlice}\n${classBody}`;
    for (const um of combined.matchAll(/@JsonUnwrapped(?:\s*\([^)]*\))?(?:\s*@[A-Za-z_]\w*(?:\s*\([^)]*\))?)*\s+(?:public\s+|private\s+|protected\s+|final\s+)*([A-Z]\w*)\s+[A-Za-z_]\w*/g)) {
      if (!unwrapEdges.has(parentType)) unwrapEdges.set(parentType, new Set());
      unwrapEdges.get(parentType).add(um[1]);
    }
  }

  // Check if there exists `Outer -> Branch -> Leaf` (depth >= 2) where `Branch` or `Leaf` is early-bound (`final` / `record`).
  let hasDepth2EarlyBoundType = false;
  for (const [, branches] of unwrapEdges.entries()) {
    for (const branch of branches) {
      const leaves = unwrapEdges.get(branch);
      if (!leaves || leaves.size === 0) continue;
      for (const leaf of leaves) {
        if (earlyBoundTypes.has(leaf) || earlyBoundTypes.has(branch)) {
          hasDepth2EarlyBoundType = true;
          break;
        }
      }
      if (hasDepth2EarlyBoundType) break;
    }
    if (hasDepth2EarlyBoundType) break;
  }

  // Also check if any single test block combines a 2-level prefixed key (`a_b_x`) with explicit static-typing / freeze / schema binding.
  const STATIC_BINDING_MODE_IN_BLOCK_RE =
    /\b(?:USE_STATIC_TYPING|Typing\.STATIC|staticTyping|static_typing|Object\.freeze|compileSchema|precompile)\b/;
  let hasBlockStaticTypingOnNested = false;
  for (const blk of blocks) {
    const body = String(blk?.body ?? '');
    if (
      STATIC_BINDING_MODE_IN_BLOCK_RE.test(body) &&
      /["'`](?:[a-z][a-z0-9]*_){2,}[a-z0-9_]+["'`]/i.test(body)
    ) {
      hasBlockStaticTypingOnNested = true;
      break;
    }
  }

  return hasDepth2EarlyBoundType || hasBlockStaticTypingOnNested;
}

export function analyzeTestContextDiversity({ testFiles = [], prodDiff = '' } = {}) {
  const allBlocks = [];
  const allExplicitPrefixes = new Set();
  let hasTwoParentsSameLeaf = false;
  let hasTwoLevelMultiParentBlock = false;
  let hasNestedEarlyBindingVariation = false;
  let hasReadUpdateWrite = false;

  for (const tf of testFiles) {
    const fileText = String(tf?.text ?? '');
    const blocks = splitIntoTestBlocks(fileText, tf?.path ?? '');
    // Fallback when a tiny synthetic test snippet has no named test block wrapper
    const effectiveBlocks = blocks.length > 0 ? blocks : [{ name: '<file>', body: fileText }];
    allBlocks.push(...effectiveBlocks);

    const filePrefixes = new Set();
    for (const m of fileText.matchAll(/\b(?:prefix|outerPrefix|outer_prefix|namespace|ns)\s*[:=]\s*["'`]([A-Za-z0-9_.:/-]+)["'`]/g)) {
      filePrefixes.add(m[1]);
      allExplicitPrefixes.add(m[1]);
    }

    if (inspectFileNestedBindingGraph(fileText, effectiveBlocks)) {
      hasNestedEarlyBindingVariation = true;
    }

    for (const blk of effectiveBlocks) {
      const body = String(blk?.body ?? '');
      if (!body) continue;

      if (
        /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate|roundTrip)\b/i.test(body) &&
        /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(body)
      ) {
        hasReadUpdateWrite = true;
      }

      // 1. Within-block 3+-segment prefixed keys sharing an identical 2+-segment inner tail
      // across >= 2 distinct outer prefixes (e.g., `"north_inner_x"` AND `"west_inner_x"` in ONE scenario).
      const outerByTwoSegTail = new Map();
      for (const m of body.matchAll(/["'`]([a-z][a-z0-9]*)(_|[.:/-])([a-z][a-z0-9]*\2[a-z0-9_.:/-]+)["'`]/gi)) {
        const outer = m[1].toLowerCase();
        const fullTail = m[3].toLowerCase();
        if (!outerByTwoSegTail.has(fullTail)) outerByTwoSegTail.set(fullTail, new Set());
        outerByTwoSegTail.get(fullTail).add(outer);
      }
      for (const outers of outerByTwoSegTail.values()) {
        if (outers.size >= 2) {
          hasTwoParentsSameLeaf = true;
          hasTwoLevelMultiParentBlock = true;
          break;
        }
      }

      // 2. Within-block explicit declared prefixes attaching to the exact same suffix in ONE test block
      // (e.g. `prefix = "o_"` and `prefix = "emp_"` asserting `"o_lat"` and `"emp_lat"` in the same block).
      if (filePrefixes.size >= 2 && (!hasTwoParentsSameLeaf || !hasTwoLevelMultiParentBlock)) {
        const suffixesToPrefixes = new Map();
        for (const pfx of filePrefixes) {
          const pfxRe = new RegExp(`["'\`]${escapeRegExp(pfx)}([A-Za-z0-9_.:/-]+)["'\`]`, 'g');
          for (const m of body.matchAll(pfxRe)) {
            const suffix = m[1];
            if (!suffixesToPrefixes.has(suffix)) suffixesToPrefixes.set(suffix, new Set());
            suffixesToPrefixes.get(suffix).add(pfx);
          }
        }
        for (const [suffix, pfxSet] of suffixesToPrefixes.entries()) {
          if (pfxSet.size >= 2) {
            hasTwoParentsSameLeaf = true;
            const suffixHasInnerPrefix =
              [...filePrefixes].some((inner) => !pfxSet.has(inner) && suffix.startsWith(inner) && suffix.length > inner.length) ||
              /^[A-Za-z0-9]+[_.:/-][A-Za-z0-9]+/.test(suffix);
            if (suffixHasInnerPrefix) {
              hasTwoLevelMultiParentBlock = true;
            }
          }
        }
      }
    }
  }

  // Fallback for `hasReadUpdateWrite` when helper method in test file wraps update+serialize
  if (!hasReadUpdateWrite) {
    const joined = testFiles.map((f) => String(f?.text ?? '')).join('\n');
    if (
      /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i.test(joined) &&
      /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(joined)
    ) {
      hasReadUpdateWrite = true;
    }
  }

  const hasReusedInstance = detectMultiLanguageInstanceReuse(allBlocks);
  const needsReadUpdateWrite = UPDATE_REPLAY_DIFF_RE.test(prodDiff);
  const needsNestedBindingVariation = EARLY_OR_CACHED_BINDING_DIFF_RE.test(prodDiff);

  return {
    blockCount: allBlocks.length,
    hasTwoParentsSameLeaf,
    hasTwoLevelMultiParentBlock,
    hasReusedInstance,
    needsReadUpdateWrite,
    hasReadUpdateWrite,
    needsNestedBindingVariation,
    hasNestedEarlyBindingVariation,
    explicitPrefixCount: allExplicitPrefixes.size,
  };
}

export function analyzeContextVariationFalsification({
  cwd = null,
  baseRef = 'HEAD',
  prodDiffOverride = null,
  testFilesOverride = null,
} = {}) {
  const empty = {
    triggered: false,
    reason: 'flat_or_non_contextual_diff',
    diversity: null,
    bullets: [],
  };
  const { prodDiff, changedTests } =
    prodDiffOverride !== null && testFilesOverride !== null
      ? {
          prodDiff: /^(?:diff --git |@@ |[+-])/m.test(prodDiffOverride)
            ? addedSource(prodDiffOverride)
            : prodDiffOverride,
          changedTests: testFilesOverride,
        }
      : collectChangedProdDiffAndTests(cwd, baseRef);

  if (!isHierarchicalContextDiff(prodDiff)) return empty;
  // Wait until the builder has added or edited at least one test file before auditing test diversity.
  if (!Array.isArray(changedTests) || changedTests.length === 0) {
    return { ...empty, reason: 'no_changed_tests_yet' };
  }

  const diversity = analyzeTestContextDiversity({ testFiles: changedTests, prodDiff });
  const missing = [];
  if (diversity.needsNestedBindingVariation) {
    if (!diversity.hasTwoLevelMultiParentBlock) {
      missing.push(
        'exercising the same 2-level nested path (`outer -> branch -> leaf`) under two different outer parents/prefixes in a single test scenario (holding the nested data fixed and asserting both composed `outer_inner_leaf` keys)',
      );
    }
    if (!diversity.hasNestedEarlyBindingVariation) {
      missing.push(
        'varying how the 2-level nested leaf serializer/handler is selected while holding data fixed (e.g., marking the nested leaf `final` / `record` or enabling static typing alongside an ordinary non-final leaf) so pre-bound inner handlers cannot drop the outer prefix',
      );
    }
  } else if (!diversity.hasTwoParentsSameLeaf) {
    missing.push(
      'reusing the same leaf/nested type under two different outer parents/prefixes in a single test scenario (holding the leaf input fixed and asserting the exact outer-key change)',
    );
  }
  if (!diversity.hasReusedInstance) {
    missing.push('exercising both a fresh and a reused serializer/mapper/compiler instance across outer contexts');
  }
  if (diversity.needsReadUpdateWrite && !diversity.hasReadUpdateWrite) {
    missing.push('comparing direct serialization/execution against read -> update -> write replay');
  }

  if (missing.length === 0) {
    return {
      triggered: false,
      reason: 'context_variation_covered',
      diversity,
      bullets: [],
    };
  }

  return {
    triggered: true,
    reason: diversity.needsNestedBindingVariation && !diversity.hasNestedEarlyBindingVariation
      ? 'nested_binding_mode_myopia'
      : 'single_context_myopia',
    diversity,
    bullets: [
      `- Context-variation falsification gap: current nested/prefix tests leave outer-context composition under-verified across execution paths (missing: ${missing.join('; ')}).`,
    ],
  };
}

export function createContextVariationTracker() {
  let firstGreenNotesDelivered = 0;
  let lastDecision = null;

  function reset() {
    firstGreenNotesDelivered = 0;
    lastDecision = null;
  }

  function peekFirstGreenBullets(analysis) {
    if (analysis) {
      lastDecision = {
        triggered: Boolean(analysis.triggered),
        reason: analysis.reason ?? null,
        needsNestedBindingVariation: Boolean(analysis.diversity?.needsNestedBindingVariation),
        hasTwoLevelMultiParentBlock: Boolean(analysis.diversity?.hasTwoLevelMultiParentBlock),
        hasNestedEarlyBindingVariation: Boolean(analysis.diversity?.hasNestedEarlyBindingVariation),
      };
    }
    if (firstGreenNotesDelivered >= 1 || !analysis?.triggered) return [];
    return analysis.bullets.slice(0, 1);
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  function maybeBuildFirstGreenNote(analysis) {
    const bullets = peekFirstGreenBullets(analysis);
    if (bullets.length === 0) return null;
    markFirstGreenNoteDelivered();
    return [
      '[context-variation-falsification] Verify outer-context propagation beyond a single static nesting shape:',
      ...bullets,
    ].join('\n');
  }

  function getState() {
    return { firstGreenNotesDelivered, lastDecision };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    maybeBuildFirstGreenNote,
    getState,
  };
}

export function formatContextVariationAuditBlock(analysis) {
  if (!analysis?.triggered) return '';
  return [
    'Hierarchical context / prefix-chaining falsification warning: a passing 2-level nested test on non-final classes or separate 1-level tests can still drop outer prefixes when an inner handler/serializer is bound early (`final` class, `record`, static typing, or cached property writer) or replayed through read->update->write.',
    ...analysis.bullets,
  ].join('\n');
}
