// Language-agnostic $0-LLM Context-Variation Falsification Audit (`context-variation-falsification`).
//
// Targets Jackson Microbenchmark 002 (`3 -> 3`, outer prefix lost in `o_geo_lat -> geo_lat` despite
// a passing 2-level static nested test `a_b_x_s`):
// - Tight contextual diff trigger (`0` false triggers on flat utilities): activates ONLY when
//   modified production hunks touch hierarchical prefix, namespace, scope, unwrapping, or
//   transform-chaining/plan-caching code.
// - Multi-language test-block audit (Java, Python, Go, Rust, JS/TS via `splitIntoTestBlocks`):
//   checks whether edited/new tests reuse the same leaf/nested type under >= 2 distinct outer
//   parents/prefixes, exercise a reused processor/serializer/mapper instance across calls, and
//   compare direct execution against read -> update -> write when update/replay paths are touched.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const HIERARCHICAL_CONTEXT_TERM_RE =
  /\b(?:NameTransformer|chainedTransformer|Unwrapping\w*|JsonUnwrapped|parentPrefix|outerPrefix|activePrefix|prefixStack|scopeStack|currentNs|contextStack|planCache|compiledCache|nameTransformer|_nameTransformer|unwrap(?:ping|ped)?)\b/i;
const HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE =
  /\b(?:prefix|namespace)\b[\s\S]{0,240}\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|parent|child|outer|inner|nested|chained|inherit|recursive|delegate)\b|\b(?:Serializer|Encoder|Mapper|Flattener|Compiler)\b[\s\S]{0,240}\b(?:prefix|namespace|unwrap)\b/i;

const UPDATE_REPLAY_DIFF_RE =
  /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i;

const MAX_FILE_BYTES = 192 * 1024;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readBoundedUtf8(absPath, maxBytes = MAX_FILE_BYTES) {
  try {
    const st = lstatSync(absPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > maxBytes) return null;
    const text = readFileSync(absPath, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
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
        const text = readBoundedUtf8(abs);
        if (text) changedTests.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        prodPaths.push(rel);
      }
    }

    if (prodPaths.length > 0) {
      const trackedPaths = prodPaths.filter((p) => !untrackedSet.has(p));
      const trackedDiff =
        trackedPaths.length > 0
          ? execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U2', baseRef || 'HEAD', '--', ...trackedPaths], {
              cwd,
              encoding: 'utf8',
              timeout: 1500,
              maxBuffer: 4 * 1024 * 1024,
              stdio: ['ignore', 'pipe', 'ignore'],
              windowsHide: true,
            })
          : '';
      const untrackedText = prodPaths
        .filter((p) => untrackedSet.has(p))
        .map((p) => readBoundedUtf8(join(cwd, p)) ?? '')
        .join('\n');
      prodDiff = `${trackedDiff}\n${untrackedText}`;
    }
  } catch {
    return { prodDiff: '', changedTests: [] };
  }
  return { prodDiff, changedTests };
}

function isHierarchicalContextDiff(prodDiff) {
  if (!prodDiff || !prodDiff.trim()) return false;
  // Inspect only changed/added lines (plus untracked source lines) so unchanged context lines don't false-trigger.
  const addedOrUntracked = prodDiff
    .split(/\r?\n/)
    .filter((ln) => !ln.startsWith('---') && !ln.startsWith('+++') && !ln.startsWith('-'))
    .join('\n');
  return (
    HIERARCHICAL_CONTEXT_TERM_RE.test(addedOrUntracked) ||
    HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE.test(addedOrUntracked)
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

export function analyzeTestContextDiversity({ testFiles = [], prodDiff = '' } = {}) {
  const allText = testFiles.map((f) => String(f?.text ?? '')).join('\n');
  const blocks = testFiles.flatMap((f) => splitIntoTestBlocks(String(f?.text ?? ''), f?.path ?? ''));

  // 1. Multi-segment prefixed keys sharing a 2-segment or leaf tail across >= 2 distinct outer prefixes
  // (e.g., `"o_geo_lat"` and `"emp_geo_lat"` or `"o_h_lat"` and `"emp_h_lat"`).
  const outerPrefixesByTail = new Map();
  for (const m of allText.matchAll(/["'`]([a-z][a-z0-9]*)_([a-z][a-z0-9]*_[a-z0-9_]+)["'`]/gi)) {
    const outer = m[1].toLowerCase();
    const fullTail = m[2].toLowerCase();
    const leafTail = fullTail.split('_').slice(-1)[0];
    for (const key of [fullTail, ...(leafTail.length >= 3 ? [`leaf:${leafTail}`] : [])]) {
      if (!outerPrefixesByTail.has(key)) outerPrefixesByTail.set(key, new Set());
      outerPrefixesByTail.get(key).add(outer);
    }
  }

  // Also recognize explicit prefix declarations across JS/TS, Python, Go, Rust, and Java `@JsonUnwrapped(prefix = "...")`!
  const explicitPrefixes = new Set();
  for (const m of allText.matchAll(/\b(?:prefix|outerPrefix|outer_prefix|namespace|ns)\s*[:=]\s*["'`]([A-Za-z0-9_.-]+)["'`]/g)) {
    explicitPrefixes.add(m[1]);
  }

  let hasTwoParentsSameLeaf = false;
  for (const outers of outerPrefixesByTail.values()) {
    if (outers.size >= 2) {
      hasTwoParentsSameLeaf = true;
      break;
    }
  }
  if (!hasTwoParentsSameLeaf && explicitPrefixes.size >= 2) {
    // Check whether >= 2 declared prefixes (`prefix = "o_"`, `prefix = "emp_"`) attach to the same leaf key
    // in assertions (e.g. `"o_lat"` and `"emp_lat"`), or annotate the same nested type (`@JsonUnwrapped(...) Coords`).
    const suffixesToPrefixes = new Map();
    for (const pfx of explicitPrefixes) {
      const pfxRe = new RegExp(`["'\`]${escapeRegExp(pfx)}([A-Za-z0-9_.-]+)["'\`]`, 'g');
      for (const m of allText.matchAll(pfxRe)) {
        const suffix = m[1];
        if (!suffixesToPrefixes.has(suffix)) suffixesToPrefixes.set(suffix, new Set());
        suffixesToPrefixes.get(suffix).add(pfx);
      }
    }
    for (const pfxSet of suffixesToPrefixes.values()) {
      if (pfxSet.size >= 2) {
        hasTwoParentsSameLeaf = true;
        break;
      }
    }
    if (!hasTwoParentsSameLeaf) {
      const unwrappedTypes = new Map();
      for (const m of allText.matchAll(/@JsonUnwrapped\s*\([^)]*prefix\s*=\s*"([^"]+)"[^)]*\)\s*(?:public\s+|private\s+|protected\s+)?([A-Z]\w*)/g)) {
        if (!unwrappedTypes.has(m[2])) unwrappedTypes.set(m[2], new Set());
        unwrappedTypes.get(m[2]).add(m[1]);
      }
      for (const pfxSet of unwrappedTypes.values()) {
        if (pfxSet.size >= 2) {
          hasTwoParentsSameLeaf = true;
          break;
        }
      }
    }
    if (
      !hasTwoParentsSameLeaf &&
      /\b(?:reuse|shared|second|different\s+(?:outer|parent)|two\s+(?:outer|parent))\b/i.test(allText)
    ) {
      hasTwoParentsSameLeaf = true;
    }
  }

  const hasReusedInstance = detectMultiLanguageInstanceReuse(blocks);
  const needsReadUpdateWrite = UPDATE_REPLAY_DIFF_RE.test(prodDiff);
  const hasReadUpdateWrite =
    /\b(?:readerForUpdating|updateValue|update|patch|replay|roundTrip)\b/i.test(allText) &&
    /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(allText);

  return {
    blockCount: blocks.length,
    hasTwoParentsSameLeaf,
    hasReusedInstance,
    needsReadUpdateWrite,
    hasReadUpdateWrite,
    explicitPrefixCount: explicitPrefixes.size,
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
      ? { prodDiff: prodDiffOverride, changedTests: testFilesOverride }
      : collectChangedProdDiffAndTests(cwd, baseRef);

  if (!isHierarchicalContextDiff(prodDiff)) return empty;
  // Wait until the builder has added or edited at least one test file before auditing test diversity.
  if (!Array.isArray(changedTests) || changedTests.length === 0) {
    return { ...empty, reason: 'no_changed_tests_yet' };
  }

  const diversity = analyzeTestContextDiversity({ testFiles: changedTests, prodDiff });
  const missing = [];
  if (!diversity.hasTwoParentsSameLeaf) {
    missing.push(
      'reusing the same leaf/nested type under two different outer parents/prefixes (holding the leaf input fixed and asserting the exact outer-key change)',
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
    reason: 'single_context_myopia',
    diversity,
    bullets: [
      `- Context-variation falsification gap: current nested/prefix tests exercise a single fixed outer parent or single-shot instance (missing: ${missing.join('; ')}).`,
    ],
  };
}

export function createContextVariationTracker() {
  let firstGreenNotesDelivered = 0;

  function reset() {
    firstGreenNotesDelivered = 0;
  }

  function peekFirstGreenBullets(analysis) {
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
    return { firstGreenNotesDelivered };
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
    'Hierarchical context / prefix-chaining falsification warning: a single 2-level nested test on one fixed parent can pass while outer prefixes or context attributes are overwritten on dynamic, polymorphic, reused-serializer, or read->update->write paths.',
    ...analysis.bullets,
  ].join('\n');
}
