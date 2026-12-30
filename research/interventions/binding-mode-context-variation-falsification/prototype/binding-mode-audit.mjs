// Language-Agnostic $0-LLM Single-Scenario + Binding-Mode Context-Variation Audit (Study 9).
//
// Directly addresses BOTH Microbenchmark 003 Jackson blind spots in `context-variation-audit.mjs`:
//   1. Cross-test evidence pooling & weak `"shared"`/`"second"` regex bypass:
//      v1 pooled all assertions across unrelated test files (`allText`), so 1-level `record Address`
//      tests in `RecordConsistentUnwrappingTest.java` + 2-level non-final `InnerA/InnerB` tests in
//      `ConsistentUnwrappingTest.java` falsely marked `hasTwoParentsSameLeaf = true`.
//      Arm A (`single_scenario_only`) evaluates 2-level outer-prefix variation STRICTLY WITHIN each
//      individual test block (`splitIntoTestBlocks`), with ZERO cross-test pooling and NO weak
//      `"shared"` / `"second"` prose regex bypass.
//   2. Missing early-bound / static-binding vs dynamic binding-mode variation (Jackson Branch A):
//      Even when a single test block exercises 2-level nesting under two outer parents on mutable /
//      open / dynamic types, an eagerly pre-bound child writer (`_serializer != null` on `final`,
//      Java `record`, `USE_STATIC_TYPING`, JS/TS `sealed: true` / `Object.freeze` / `staticTyping`,
//      Python `@dataclass(frozen=True)` / `Final`, Go concrete struct / `StaticTyping`, Rust concrete
//      generic vs `dyn`) can bypass dynamic lookup and emit inner-only keys (`geo_lat` instead of
//      `o_geo_lat`).
//      Arm B (`single_scenario_plus_binding_mode`) requires that at least one test block crosses
//      2-level nested prefix composition WITH an early-bound / static-typed leaf (or compares
//      early-bound and dynamic leaves under the same 2-level outer parent).
//
// QuickJS-bundle safe: uses only `existsSync`, `readFileSync`, and `execFileSync` (no V8/Node hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|kt|rb|cs)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.go$|test_[^/]+\.py$|Test\.(?:java|kt)$/i;

const HIERARCHICAL_CONTEXT_TERM_RE =
  /\b(?:NameTransformer|chainedTransformer|Unwrapping\w*|JsonUnwrapped|parentPrefix|outerPrefix|activePrefix|prefixStack|scopeStack|currentNs|contextStack|planCache|compiledCache|nameTransformer|_nameTransformer|_boundSerializer|boundSerializer|unwrapped)\b/i;
const HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE =
  /\b(?:prefix|namespace)\b[\s\S]{0,240}\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|Writer|Emitter|parent|child|outer|inner|nested|chained|inherit|recursive|delegate)\b|\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|Writer|Emitter)\b[\s\S]{0,240}\b(?:prefix|namespace|unwrap)\b/i;

const UPDATE_REPLAY_DIFF_RE =
  /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i;

// Multi-language early-bound / static-binding markers across Java/Kotlin, JS/TS, Python, Go, and Rust
const DIRECT_EARLY_BOUND_MARKERS_RE =
  /\b(?:USE_STATIC_TYPING|staticTyping\s*:\s*true|static_typing\s*[:=]\s*[Tt]rue|StaticTyping\s*:\s*true|sealed\s*:\s*true|Sealed\s*:\s*true|frozen\s*:\s*true|frozen\s*=\s*True|prebound\s*:\s*true|earlyBind\s*:\s*true|Object\.freeze\s*\(|final\s+class\s+[A-Z]\w*|record\s+[A-Z]\w*\s*\(|data\s+class\s+[A-Z]\w*|sealed\s+(?:class|interface)\s+[A-Z]\w*|@dataclass\s*\([^)]*frozen\s*=\s*True|NamedTuple|typing\.Final|Final\[|#\[derive\([^\]]*Serialize[^\]]*\)\][\s\S]{0,80}struct\s+[A-Z]\w*|as\s+const\b)\b/;

// Extract identifiers of early-bound/final/sealed/frozen types or schema fixtures declared in a test file
function extractEarlyBoundSymbols(fileText) {
  const symbols = new Set();
  const patterns = [
    // Java / Kotlin: `final class Coords`, `record Address(...)`, `data class Geo(...)`, `sealed class Leaf`
    /\b(?:final\s+class|record|data\s+class|sealed\s+class)\s+([A-Z][A-Za-z0-9_]*)\b/g,
    // JS / TS: `const CoordsSchema = { ..., sealed: true }`, `const Geo = Object.freeze({...})`, `const leaf = defineSchema({ ..., frozen: true })`
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:Object\.freeze\s*\(|(?:define\w*|create\w*|compile\w*)?\s*\(\s*\{[^;]{0,320}\b(?:sealed|frozen|staticTyping|earlyBind|prebound)\s*:\s*true|\{[^;]{0,320}\b(?:sealed|frozen|staticTyping|earlyBind|prebound)\s*:\s*true)/g,
    // Python: `@dataclass(frozen=True)\nclass Coords:` or `class Coords(NamedTuple):`
    /@dataclass\s*\([^)]*frozen\s*=\s*True[^)]*\)\s*(?:\r?\n)+\s*class\s+([A-Z][A-Za-z0-9_]*)\b/g,
    /\bclass\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*NamedTuple\s*\)/g,
    // Go: `type SealedLeaf struct` or `var sealedSchema = Schema{..., Sealed: true}`
    /\b(?:var|const)\s+([A-Za-z_][\w]*)\s*=\s*[A-Z]\w*\s*\{[^}]{0,240}\b(?:Sealed|StaticTyping|Frozen)\s*:\s*true/g,
    // Rust: `#[derive(Serialize)] struct ConcreteLeaf` (when paired with `dyn` or `static_typing` in file)
    /#\[derive\([^\]]*Serialize[^\]]*\)\]\s*(?:pub\s+)?struct\s+([A-Z][A-Za-z0-9_]*)\b/g,
  ];
  for (const re of patterns) {
    for (const m of String(fileText ?? '').matchAll(re)) {
      if (m[1]) symbols.add(m[1]);
    }
  }
  return symbols;
}

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readSafe(cwd, rel) {
  try {
    return readFileSync(join(cwd, rel), 'utf8');
  } catch {
    return '';
  }
}

function addedSource(diff) {
  return String(diff ?? '')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('+') && !line.startsWith('+++ '))
    .map((line) => line.slice(1))
    .join('\n');
}

function collectChangedProdDiffAndTests(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodDiff: '', changedTests: [] };
  let prodDiff = '';
  const changedTests = [];
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const prodPaths = [];
    const untracked = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      const rel = toPosix(line.slice(3).trim());
      if (!rel || !existsSync(join(cwd, rel))) continue;
      if (TEST_FILE_RE.test(rel)) {
        const text = readSafe(cwd, rel);
        if (text) changedTests.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        prodPaths.push(rel);
        if (code === '??') untracked.add(rel);
      }
    }
    if (prodPaths.length > 0) {
      const tracked = prodPaths.filter((p) => !untracked.has(p));
      const diff =
        tracked.length > 0
          ? execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U3', baseRef || 'HEAD', '--', ...tracked], {
              cwd,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
            })
          : '';
      // Include enclosing touched production file text so edits inside a helper method
      // (e.g. `writeFields` inside `BeanSerializerBase`) still reflect the module's
      // hierarchical/unwrapping context, while unrelated flat files remain 100% silent.
      const touchedBodies = prodPaths.map((p) => readSafe(cwd, p)).join('\n');
      prodDiff = [diff, touchedBodies].join('\n');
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

// Inspect a SINGLE test block for 2-level nested keys (3+ underscore/dot segments like `o_geo_lat`)
// and whether >= 2 distinct outer prefixes appear on the SAME nested/leaf tail WITHIN THIS BLOCK!
function inspectSingleBlockContext(body, fileEarlyBoundSymbols) {
  const outerPrefixesByTail = new Map();
  let hasTwoLevelKey = false;

  // Match 3+ segment keys (`"o_geo_lat"`, `"emp_h_lat"`, `"s_from_t_tax_id"`, `"a.b.x"`, `"o-geo-lat"`)
  // AND unquoted JS/TS object-literal property keys (`{ o_geo_lat: 1 }`)!
  function recordKey(outerRaw, sep, tailRaw) {
    const outer = outerRaw.toLowerCase();
    const tail = tailRaw.toLowerCase();
    const segs = tail.split(sep).filter(Boolean);
    if (segs.length < 2) return;
    if (outer === 'http' || outer === 'https' || outer === 'node' || outer === 'test') return;
    hasTwoLevelKey = true;
    const leafTail = segs[segs.length - 1];
    for (const key of [tail, ...(leafTail.length >= 3 ? [`leaf:${leafTail}`] : [])]) {
      if (!outerPrefixesByTail.has(key)) outerPrefixesByTail.set(key, new Set());
      outerPrefixesByTail.get(key).add(outer);
    }
  }

  for (const m of body.matchAll(/["'`]([a-z][a-z0-9]*)([_.-])([a-z][a-z0-9]*\2[a-z0-9_.-]+)\\?["'`]/gi)) {
    recordKey(m[1], m[2], m[3]);
  }
  for (const m of body.matchAll(/(?:[{,]\s*)([a-z][a-z0-9]*)_([a-z][a-z0-9]*_[a-z0-9_]+)\s*:/gi)) {
    recordKey(m[1], '_', m[2]);
  }

  let hasTwoParentsTwoLevelInBlock = false;
  for (const outers of outerPrefixesByTail.values()) {
    if (outers.size >= 2) {
      hasTwoParentsTwoLevelInBlock = true;
      break;
    }
  }

  // Instance reuse within this single block
  const ctorPatterns = [
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+[A-Z]\w*|create[A-Z]\w*)\s*\(/g,
    /\b(?:final\s+)?[A-Z][\w<>]*\s+([a-z_]\w*)\s*=\s*(?:new\s+[A-Z][\w<>]*|[A-Z]\w*\.(?:builder|shared|create)\w*)/g,
    /^[ \t]*([a-z_]\w*)\s*=\s*[A-Z]\w*\s*\(/gm,
    /\b([a-z_]\w*)\s*:=\s*(?:&?[A-Z]\w*\s*\{|(?:\w+\.)?New[A-Z]\w*\s*\()/g,
    /\blet\s+(?:mut\s+)?([a-z_]\w*)\s*=\s*[A-Z][\w:]*::(?:new|default|with_\w+|builder)\s*\(/g,
  ];
  const invokeMethods =
    '(?:serialize|writeValueAsString|writeValue|readerForUpdating|readValue|updateValue|encode|dumps?|flatten|compile|render|write|project|map|transform|process)';
  const candidateVars = new Set(['mapper', 'MAPPER', 'objectMapper', 'serializer', 'encoder', 'flattener', 'compiler']);
  for (const re of ctorPatterns) {
    for (const m of body.matchAll(re)) {
      if (m[1]) candidateVars.add(m[1]);
    }
  }
  let hasReusedInstanceInBlock = false;
  for (const varName of candidateVars) {
    const matches = body.match(new RegExp(`\\b${escapeRegExp(varName)}\\.${invokeMethods}(?:::<[^>]+>)?\\s*\\(`, 'gi'));
    if (matches && matches.length >= 2) {
      hasReusedInstanceInBlock = true;
      break;
    }
  }

  // Does THIS SAME block exercise an early-bound / final / record / sealed / frozen / static-typed leaf?
  let hasEarlyBoundInBlock = DIRECT_EARLY_BOUND_MARKERS_RE.test(body);
  if (!hasEarlyBoundInBlock && fileEarlyBoundSymbols.size > 0) {
    for (const sym of fileEarlyBoundSymbols) {
      if (new RegExp(`\\b${escapeRegExp(sym)}\\b`).test(body)) {
        hasEarlyBoundInBlock = true;
        break;
      }
    }
  }

  // Rust concrete-generic + trait-object check inside a single block
  if (!hasEarlyBoundInBlock && /\bBox\s*<\s*dyn\b|&\s*dyn\b/.test(body) && /\bstruct\s+[A-Z]\w*|\b(?:serialize|encode|flatten|write|compile|render|map)\s*::<[A-Z]\w*>/.test(body)) {
    hasEarlyBoundInBlock = true;
  }

  return {
    hasTwoLevelKey,
    hasTwoParentsTwoLevelInBlock,
    hasReusedInstanceInBlock,
    hasEarlyBoundInBlock,
    // The exact Jackson Branch A crossing: ONE test block with BOTH 2-level nesting AND an early-bound leaf!
    hasTwoLevelEarlyBoundInBlock: hasTwoLevelKey && hasEarlyBoundInBlock,
    // Full crossing: ONE test block with 2-level two-parent outer variation AND early-bound leaf!
    hasTwoParentsTwoLevelEarlyBoundInBlock: hasTwoParentsTwoLevelInBlock && hasEarlyBoundInBlock,
  };
}

/**
 * Analyze changed test files with strict single-scenario scoping (ZERO cross-test pooling,
 * ZERO weak `"shared"`/`"second"` regex bypass) and multi-language binding-mode crossing detection.
 */
export function analyzeSingleScenarioBindingDiversity({ testFiles = [], prodDiff = '' } = {}) {
  let totalBlocks = 0;
  let hasSingleScenarioTwoParents = false;
  let hasSingleScenarioTwoLevel = false;
  let hasReusedInstance = false;
  let hasTwoParentsWithReuse = false;
  let hasTwoLevelEarlyBound = false;
  let hasTwoParentsTwoLevelEarlyBound = false;
  let hasEarlyBoundTwoParentsWithReuse = false;

  for (const tf of testFiles) {
    const text = String(tf?.text ?? '');
    const fileEarlyBoundSymbols = extractEarlyBoundSymbols(text);
    const blocks = splitIntoTestBlocks(text, tf?.path ?? '');
    for (const blk of blocks) {
      const body = String(blk?.body ?? '');
      if (!body.trim()) continue;
      totalBlocks += 1;
      const stats = inspectSingleBlockContext(body, fileEarlyBoundSymbols);
      if (stats.hasTwoLevelKey) hasSingleScenarioTwoLevel = true;
      if (stats.hasTwoParentsTwoLevelInBlock) hasSingleScenarioTwoParents = true;
      if (stats.hasReusedInstanceInBlock) hasReusedInstance = true;
      if (stats.hasTwoLevelEarlyBoundInBlock) hasTwoLevelEarlyBound = true;
      if (stats.hasTwoParentsTwoLevelEarlyBoundInBlock) hasTwoParentsTwoLevelEarlyBound = true;
      if (stats.hasTwoParentsTwoLevelInBlock && stats.hasReusedInstanceInBlock) {
        hasTwoParentsWithReuse = true;
        if (stats.hasEarlyBoundInBlock) hasEarlyBoundTwoParentsWithReuse = true;
      }
    }
  }

  const allText = testFiles.map((f) => String(f?.text ?? '')).join('\n');
  const needsReadUpdateWrite = UPDATE_REPLAY_DIFF_RE.test(prodDiff);
  const hasReadUpdateWrite =
    /\b(?:readerForUpdating|updateValue|update|patch|replay|roundTrip)\b/i.test(allText) &&
    /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(allText);

  return {
    blockCount: totalBlocks,
    hasSingleScenarioTwoLevel,
    hasSingleScenarioTwoParents,
    hasReusedInstance,
    hasTwoParentsWithReuse,
    hasTwoLevelEarlyBound,
    hasTwoParentsTwoLevelEarlyBound,
    hasEarlyBoundTwoParentsWithReuse,
    needsReadUpdateWrite,
    hasReadUpdateWrite,
  };
}

/**
 * Evaluate either:
 * - `mode: 'single_scenario_only'` (Arm A): fixes cross-test pooling & weak regex only.
 * - `mode: 'single_scenario_plus_binding_mode'` (Arm B): ALSO requires crossing 2-level outer-context
 *   variation with an early-bound (`final` / `record` / `sealed` / `frozen` / `staticTyping`) leaf!
 */
export function runBindingModeContextAudit({
  cwd = null,
  baseRef = 'HEAD',
  mode = 'single_scenario_plus_binding_mode',
  prodDiffOverride = null,
  testFilesOverride = null,
} = {}) {
  const empty = {
    triggered: false,
    reason: 'flat_or_non_contextual_diff',
    mode,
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
  if (!Array.isArray(changedTests) || changedTests.length === 0) {
    return { ...empty, reason: 'no_changed_tests_yet' };
  }

  const diversity = analyzeSingleScenarioBindingDiversity({ testFiles: changedTests, prodDiff });
  const missing = [];

  if (!diversity.hasSingleScenarioTwoParents) {
    missing.push(
      'one single test scenario asserting 2-level nested output for the same leaf under >= 2 distinct outer parents/prefixes (e.g. `o_geo_lat` vs `emp_geo_lat` in the same test, not split across separate 1-level tests)',
    );
  }
  if (!diversity.hasTwoParentsWithReuse) {
    missing.push('reusing one serializer/mapper/compiler instance across those two outer contexts in the same test');
  }
  if (diversity.needsReadUpdateWrite && !diversity.hasReadUpdateWrite) {
    missing.push('comparing direct serialization against read -> update -> write replay');
  }

  let missingBindingMode = false;
  if (mode === 'single_scenario_plus_binding_mode' && !diversity.hasEarlyBoundTwoParentsWithReuse) {
    missingBindingMode = true;
    missing.push(
      'crossing that 2-level two-parent test with an early-bound / static-bound leaf (`sealed: true`, `Object.freeze`, `staticTyping: true`, `final class`, `record`, or `@dataclass(frozen=True)`) alongside a dynamic/mutable leaf — pre-bound inner serializers can bypass dynamic lookup and drop the outer prefix',
    );
  }

  if (missing.length === 0) {
    return {
      triggered: false,
      reason: 'context_and_binding_variation_covered',
      mode,
      diversity,
      bullets: [],
    };
  }

  const reason =
    missingBindingMode && diversity.hasTwoParentsWithReuse
      ? 'missing_early_bound_nested_variation'
      : 'single_scenario_context_gap';

  return {
    triggered: true,
    reason,
    mode,
    diversity,
    bullets: [
      `Context & binding-mode falsification gap: current tests do not yet cover ${missing.join('; ')}.`,
    ],
  };
}
