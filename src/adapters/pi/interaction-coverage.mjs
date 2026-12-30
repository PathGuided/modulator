// Cross-Requirement & Lifecycle Interaction Coverage Analyzer (`requirement-interaction-gate`).
//
// Targets the single largest shared capability gap on both Muse Ember 1.1 (`py-conan-local-names`,
// `py-django-policy-budgets-explain`) and DeepSeek V4.1 Flash (`ts-mikro-orm-rollback-state`,
// `go-opa-bundle-layers`):
// Builders implement and unit-test each requirement (`REQ-1`, `REQ-2`, `REQ-3`, ...) in isolation
// (`test_req1`, `test_req2`, ...), leaving 2-way feature interactions (e.g. `known_as` local alias
// x transitive/override/generator; policy budget x async/savepoint-rollback; flush -> partial load
// -> rollback -> retry) completely unexercised!

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const MAX_TEST_FILE_BYTES = 160 * 1024;

const STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'into', 'when', 'where', 'which', 'while', 'must', 'should',
  'shall', 'will', 'have', 'does', 'were', 'been', 'being', 'each', 'every', 'both', 'either',
  'neither', 'only', 'also', 'than', 'then', 'else', 'true', 'false', 'null', 'none', 'void',
  'string', 'number', 'boolean', 'object', 'array', 'list', 'dict', 'record', 'value', 'values',
  'input', 'output', 'result', 'results', 'return', 'returns', 'returned', 'error', 'errors',
  'throw', 'throws', 'thrown', 'valid', 'invalid', 'test', 'tests', 'case', 'cases', 'check',
  'checks', 'verify', 'ensure', 'support', 'supports', 'allow', 'allows', 'given', 'using',
  'used', 'uses', 'call', 'calls', 'called', 'function', 'method', 'class', 'module', 'file',
  'files', 'path', 'paths', 'name', 'names', 'type', 'types', 'data', 'item', 'items', 'entry',
  'entries', 'empty', 'default', 'options', 'option', 'config', 'state', 'existing', 'before',
  'after', 'without', 'within', 'across', 'under', 'over', 'same', 'other', 'first', 'second',
]);

const RE_TEST_FN_START =
  /^(?:\s*(?:export\s+)?(?:it|test|describe\.each)\s*\(\s*['"`]([^'"`]{2,120})['"`]|\s*def\s+(test_[A-Za-z0-9_]+)\s*\(|\s*func\s+(Test[A-Za-z0-9_]+)\s*\(|\s*(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(|\s*test\s+"([^"]{2,120})"\s+do\b)/;

const RE_STATEFUL_LIFECYCLE_TERMS =
  /\b(?:rollback|commit|transaction|transactional|flush|savepoint|deactivate|activate|abort|cancel|reset|restore|snapshot|evict|invalidate|retry|override|transitive|inherit|mount|subrequest|arena|release|close)\b/i;

const RE_TEST_MULTI_STEP_OR_LOOP =
  /\b(?:for\s*\(|for\s+\w+\s+in\b|while\s*\(|Array\.from\s*\(\s*\{\s*length|\.repeat\(|rollback\b[\s\S]{0,400}\b(?:commit|flush|insert|create|open|activate)|deactivate\b[\s\S]{0,400}\bactivate|abort\b[\s\S]{0,400}\b(?:open|complete))\b/i;

function readBoundedText(absPath) {
  try {
    const st = lstatSync(absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_TEST_FILE_BYTES) return null;
    const raw = readFileSync(absPath, 'utf8');
    return raw.includes('\u0000') ? null : raw;
  } catch {
    return null;
  }
}

/**
 * Partition a test source file into individual `{ name, body }` blocks so co-occurrence
 * is measured WITHIN a single test execution rather than across separate unit tests in the same file.
 */
export function splitIntoTestBlocks(sourceText, filePath = '') {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return [];
  const isRust = String(filePath).endsWith('.rs');
  const lines = sourceText.split(/\r?\n/);
  const blocks = [];
  let current = null;
  let pendingRustTestAttr = false;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (isRust && /^\s*#\[(?:\w+::)*test\b/.test(ln)) {
      pendingRustTestAttr = true;
      continue;
    }
    const m = RE_TEST_FN_START.exec(ln);
    const fnName = m && (m[1] || m[2] || m[3] || (isRust && pendingRustTestAttr ? m[4] : null) || m[5]);
    if (fnName) {
      pendingRustTestAttr = false;
      if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
      current = { name: fnName, lines: [ln] };
      continue;
    }
    if (isRust && ln.trim() && !ln.trim().startsWith('#[') && !ln.trim().startsWith('//')) {
      pendingRustTestAttr = false;
    }
    if (current) {
      current.lines.push(ln);
    }
  }
  if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
  return blocks;
}

/**
 * Balanced-brace destructuring option extractor (Study B fix: handles nested defaults like
 * `function resolve(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] })`
 * without stopping early on the inner `}` of `envDefaults = {}`).
 */
export function extractBalancedDestructuredKeys(sourceText) {
  const keys = new Set();
  const src = String(sourceText ?? '');
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== '{') continue;
    let braceDepth = 1;
    let j = i + 1;
    const limit = Math.min(src.length, i + 420);
    while (j < limit && braceDepth > 0) {
      if (src[j] === '{') braceDepth += 1;
      else if (src[j] === '}') braceDepth -= 1;
      j += 1;
    }
    if (braceDepth !== 0) continue;
    const inner = src.slice(i + 1, j - 1);
    if (!inner.includes('=')) continue;

    // Split top-level commas inside `{ ... }` while respecting nested `{}`, `[]`, `()`
    let segStart = 0;
    let nest = 0;
    for (let k = 0; k <= inner.length; k += 1) {
      const ch = inner[k];
      if (ch === '{' || ch === '[' || ch === '(') nest += 1;
      else if (ch === '}' || ch === ']' || ch === ')') nest = Math.max(0, nest - 1);
      if (k === inner.length || (ch === ',' && nest === 0)) {
        const seg = inner.slice(segStart, k).trim();
        segStart = k + 1;
        const m = /^([a-z][A-Za-z0-9_]{2,36})\s*(?::\s*([a-z][A-Za-z0-9_]{2,36})\s*)?=/.exec(seg);
        const key = m?.[1];
        if (key && !STOP_WORDS.has(key.toLowerCase())) {
          keys.add(key);
        }
      }
    }
  }
  for (const m of src.matchAll(/\b(?:opts|options)\.([a-z][A-Za-z0-9_]{3,36})\b/g)) {
    if (!STOP_WORDS.has(m[1].toLowerCase())) keys.add(m[1]);
  }
  return [...keys];
}

/**
 * Upstream F0 design synthesis returned immediately when the pre-edit Requirements-to-Test Matrix
 * is accepted (`0` extra turns): highlights high-risk cross-requirement pairs and multi-step
 * lifecycle/rollback invariants before the builder writes initial production code.
 */
export function formatF0MatrixInteractionChecklist(matrixRows = []) {
  const sigs = buildDistinctiveRequirementSignatures(matrixRows);
  if (sigs.length < 2) return '';

  const pairs = [];
  for (let i = 0; i < sigs.length && pairs.length < 3; i += 1) {
    const nextIdx = (i + 1) % sigs.length;
    if (nextIdx <= i && sigs.length === 2 && i > 0) break;
    const a = sigs[i];
    const b = sigs[nextIdx];
    if (a.id === b.id) continue;
    const aHint = a.terms.slice(0, 2).join('/') || a.id;
    const bHint = b.terms.slice(0, 2).join('/') || b.id;
    pairs.push(`${a.id} (${aHint}) × ${b.id} (${bHint})`);
  }
  const hasLifecycle = sigs.some((s) => RE_STATEFUL_LIFECYCLE_TERMS.test(s.clause));
  const lines = [
    `Cross-requirement design & verification focus for initial implementation: plan shared data structures and permanent tests so behaviors compose cleanly across [${pairs.join('; ')}]${hasLifecycle ? ', including multi-step ordering, partial-state rollback/abort cleanup, and repeated-call reuse without state drift' : ''}.`,
  ];
  return lines.join('\n');
}

function tokenizeRequirementRow(row) {
  const raw = [
    row?.clause ?? '',
    ...(Array.isArray(row?.edge_or_fault_cases) ? row.edge_or_fault_cases : []),
  ].join(' ');
  const tokens = new Set();
  // Keep backticked code identifiers with highest fidelity
  for (const m of raw.matchAll(/`([A-Za-z_][A-Za-z0-9_.:/-]{2,48})`/g)) {
    const clean = m[1].split(/[.(/]/)[0];
    if (clean && clean.length >= 3 && !STOP_WORDS.has(clean.toLowerCase())) {
      tokens.add(clean);
    }
  }
  for (const m of raw.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{3,40})\b/g)) {
    const w = m[1];
    if (!STOP_WORDS.has(w.toLowerCase())) {
      tokens.add(w);
    }
  }
  return [...tokens];
}

/**
 * Extract distinctive per-requirement keywords/identifiers (filtering terms that appear in > 60% of requirements).
 */
export function buildDistinctiveRequirementSignatures(matrixRows = []) {
  const rows = (Array.isArray(matrixRows) ? matrixRows : []).filter(
    (r) => r && typeof r.id === 'string' && r.id.trim(),
  );
  if (rows.length < 2) return [];

  const rawByReq = rows.map((r) => ({
    id: r.id.trim(),
    clause: String(r.clause ?? '').trim(),
    tokens: tokenizeRequirementRow(r),
  }));

  const docFreq = new Map();
  for (const r of rawByReq) {
    for (const t of new Set(r.tokens.map((x) => x.toLowerCase()))) {
      docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
  }
  const maxDf = Math.max(1, Math.floor(rows.length * 0.6));

  return rawByReq
    .map((r) => {
      const distinctive = r.tokens.filter((t) => (docFreq.get(t.toLowerCase()) ?? 0) <= maxDf);
      // Prefer camelCase / snake_case / mixed-case code symbols first
      distinctive.sort((a, b) => {
        const aCode = /[A-Z_]/.test(a) ? 1 : 0;
        const bCode = /[A-Z_]/.test(b) ? 1 : 0;
        return bCode - aCode || b.length - a.length;
      });
      return {
        id: r.id,
        clause: r.clause,
        terms: distinctive.slice(0, 14),
      };
    })
    .filter((r) => r.terms.length >= 1);
}

function blockMatchesRequirement(blockBody, sig) {
  const lower = blockBody.toLowerCase();
  let hits = 0;
  for (const term of sig.terms) {
    if (/[A-Z_]/.test(term)) {
      if (blockBody.includes(term)) return true;
    }
    if (term.length >= 5 && lower.includes(term.toLowerCase())) {
      hits += 1;
      if (hits >= 2 || sig.terms.length === 1) return true;
    }
  }
  return false;
}

export function analyzeRequirementInteractions({
  cwd = null,
  matrixRows = [],
  editedPaths = [],
  changedFiles = [],
  untrackedFiles = [],
} = {}) {
  const sigs = buildDistinctiveRequirementSignatures(matrixRows);
  const candidatePaths = new Set([
    ...(editedPaths || []),
    ...(changedFiles || []),
    ...(untrackedFiles || []),
  ]);

  const testBlocks = [];
  const statefulSourceOps = new Set();
  let hasErrorOrThrowInStatefulSource = false;
  let hasStatefulLifecycleScope = sigs.some((s) => RE_STATEFUL_LIFECYCLE_TERMS.test(s.clause));

  if (cwd) {
    for (const rawPath of candidatePaths) {
      if (!rawPath) continue;
      const res = resolveInsideCheckout(cwd, String(rawPath));
      if (!res.ok || !res.relPath) continue;
      const rel = res.relPath.replaceAll('\\', '/');
      if (!existsSync(res.absPath)) continue;
      const text = readBoundedText(res.absPath);
      if (!text) continue;
      const isTest =
        isBaselineTestFilePath(rel) ||
        (rel.endsWith('.rs') && /#\[(?:\w+::)*test\b/.test(text));
      if (isTest) {
        for (const blk of splitIntoTestBlocks(text, rel)) {
          testBlocks.push({ file: rel, name: blk.name, body: blk.body });
        }
      } else if (
        RE_STATEFUL_LIFECYCLE_TERMS.test(text) ||
        /\b(?:new\s+(?:Map|Set)\b|\.set\(|\.delete\()\b/.test(text)
      ) {
        hasStatefulLifecycleScope = true;
        if (/\b(?:throw\s+|PolicyError|Error\(|reject|rollback)\b/.test(text)) {
          hasErrorOrThrowInStatefulSource = true;
        }
        for (const m of text.matchAll(/\b(?:export\s+(?:async\s+)?function|pub\s+fn|func|def)\s+([A-Za-z_][A-Za-z0-9_]{2,32})\b/g)) {
          if (!/^(?:create|make|new)[A-Z]/.test(m[1])) statefulSourceOps.add(m[1]);
        }
        for (const m of text.matchAll(/(?:^|[{,;]\s*)(?:async\s+)?([a-z][A-Za-z0-9_]{2,28})\s*(?:\([^)]*\)\s*\{|:\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>))/gm)) {
          if (!/^(?:if|for|while|switch|catch|return|function|constructor|try|else)$/.test(m[1])) {
            statefulSourceOps.add(m[1]);
          }
        }
      }
    }
  }

  const coveredReqs = new Set();
  const coveredPairs = new Set();
  let jointTestCount = 0;
  let multiStepLifecycleTestCount = 0;
  let repeatedOperationTestCount = 0;
  let postErrorRecoveryTestCount = 0;
  const opList = [...statefulSourceOps].slice(0, 24);

  for (const blk of testBlocks) {
    if (RE_TEST_MULTI_STEP_OR_LOOP.test(blk.body)) {
      multiStepLifecycleTestCount += 1;
    }
    // Study F (`lifecycle-stateful-interaction-seeding`, double `advance`): check `repeated_operation`
    // (>= 2 stateful operation calls on the same instance) and `post_error_recovery` (error/throw followed
    // by a subsequent assertion & operation on state in the same test block)!
    if (opList.length > 0) {
      let opCalls = 0;
      for (const op of opList) {
        const hits = blk.body.match(new RegExp(`\\b${op.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`, 'g'));
        if (hits) opCalls += hits.length;
      }
      if (opCalls >= 2) {
        repeatedOperationTestCount += 1;
        if (opCalls >= 3 && multiStepLifecycleTestCount === 0) {
          multiStepLifecycleTestCount += 1;
        }
      }
      if (hasErrorOrThrowInStatefulSource) {
        const lines = blk.body.split(/\r?\n/);
        const errIdx = lines.findIndex((l) =>
          /\b(?:throws|rejects|assertRaises|pytest\.raises|expect_err|throw\s+new|catch\s*\(|status.*(?:403|405|503)|ok:\s*false)\b/i.test(l),
        );
        if (errIdx >= 0 && errIdx + 1 < lines.length) {
          const afterErr = lines.slice(errIdx + 1).join('\n');
          const hasFollowUpCall = opList.some((op) =>
            new RegExp(`\\b${op.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`).test(afterErr),
          );
          if (hasFollowUpCall && /\b(?:assert|expect|require\.|assert_eq!)\b/.test(afterErr)) {
            postErrorRecoveryTestCount += 1;
          }
        }
      }
    }
    if (sigs.length >= 2) {
      const matched = sigs.filter((s) => blockMatchesRequirement(blk.body, s)).map((s) => s.id);
      for (const id of matched) coveredReqs.add(id);
      if (matched.length >= 2) {
        jointTestCount += 1;
        for (let i = 0; i < matched.length; i += 1) {
          for (let j = i + 1; j < matched.length; j += 1) {
            const pairKey = [matched[i], matched[j]].sort().join(' × ');
            coveredPairs.add(pairKey);
          }
        }
      }
    }
  }

  const unexercisedPairs = [];
  if (sigs.length >= 2) {
    for (let i = 0; i < sigs.length; i += 1) {
      for (let j = i + 1; j < sigs.length; j += 1) {
        const pairKey = [sigs[i].id, sigs[j].id].sort().join(' × ');
        if (!coveredPairs.has(pairKey)) {
          unexercisedPairs.push({
            pair: `${sigs[i].id} × ${sigs[j].id}`,
            leftId: sigs[i].id,
            leftClause: sigs[i].clause.slice(0, 100),
            rightId: sigs[j].id,
            rightClause: sigs[j].clause.slice(0, 100),
          });
        }
      }
    }
  }

  const diagonalOnly =
    sigs.length >= 3 &&
    testBlocks.length >= 2 &&
    coveredReqs.size >= 2 &&
    jointTestCount === 0;

  const missingPostErrorRecovery =
    hasStatefulLifecycleScope &&
    hasErrorOrThrowInStatefulSource &&
    opList.length > 0 &&
    testBlocks.length >= 2 &&
    postErrorRecoveryTestCount === 0;

  const missingLifecycleTransitionTest =
    hasStatefulLifecycleScope &&
    testBlocks.length >= 2 &&
    (multiStepLifecycleTestCount === 0 ||
      (opList.length > 0 && repeatedOperationTestCount === 0) ||
      missingPostErrorRecovery);

  return {
    requirementCount: sigs.length,
    testBlockCount: testBlocks.length,
    coveredReqCount: coveredReqs.size,
    jointTestCount,
    coveredPairCount: coveredPairs.size,
    hasStatefulLifecycleScope,
    multiStepLifecycleTestCount,
    repeatedOperationTestCount,
    postErrorRecoveryTestCount,
    missingPostErrorRecovery,
    diagonalOnly,
    missingLifecycleTransitionTest,
    unexercisedPairs: unexercisedPairs.slice(0, 5),
  };
}

export function createInteractionCoverageTracker() {
  let holdsDelivered = 0;

  function reset() {
    holdsDelivered = 0;
  }

  function peekFinishHold(analysis) {
    if (holdsDelivered >= 1 || !analysis) return null;
    if (!analysis.diagonalOnly && !analysis.missingLifecycleTransitionTest) return null;

    const lines = [
      '[requirement-interaction-gate] Your tests exercise individual requirements in isolation, leaving cross-requirement and multi-step lifecycle interactions unverified:',
    ];
    if (analysis.diagonalOnly && analysis.unexercisedPairs.length > 0) {
      const sample = analysis.unexercisedPairs
        .slice(0, 3)
        .map((p) => `${p.pair} (${p.leftClause || p.leftId} + ${p.rightClause || p.rightId})`)
        .join('; ');
      lines.push(`- Zero single test functions combine multiple requirements together. Unexercised pairs include: ${sample}`);
    }
    if (analysis.missingLifecycleTransitionTest) {
      lines.push(
        analysis.missingPostErrorRecovery
          ? '- Stateful error/throw paths were modified, but no post-error recovery test verifies that state/locks/transactions remain clean for subsequent operations after a thrown or rejected call.'
          : '- Stateful lifecycle/rollback/activation logic was modified, but no multi-step ordering, partial-state transition, or repeated-operation test was detected.',
      );
    }
    lines.push(
      'Before finishing, add at least two permanent repository interaction tests combining independently implemented behaviors in a single execution (for example: modifier/alias/policy inheritance × transitive/downstream/explain consumer, and setup -> partial state / intervening operation -> error or rollback -> subsequent operation) and run your test suite.',
    );
    return lines.join('\n');
  }

  function markFinishHoldDelivered() {
    holdsDelivered += 1;
  }

  function getState() {
    return { holdsDelivered };
  }

  return {
    reset,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

export function formatInteractionCoverageAuditBlock(analysis) {
  if (!analysis) return '';
  if (!analysis.diagonalOnly && !analysis.missingLifecycleTransitionTest && analysis.unexercisedPairs.length === 0) {
    return '';
  }
  const lines = [];
  if (analysis.unexercisedPairs.length > 0 && analysis.jointTestCount <= 1) {
    const pairs = analysis.unexercisedPairs
      .slice(0, 4)
      .map((p) => `${p.pair}`)
      .join(', ');
    lines.push(
      `Cross-requirement interaction audit: builder tests contain ${analysis.jointTestCount} cross-requirement interaction test(s) across ${analysis.testBlockCount} test function(s); uncombined requirement pairs include [${pairs}]. Trace how these behaviors interact when active simultaneously (ordering, precedence, transitive consumers, partial-state transitions, and rollback/recovery).`,
    );
  } else if (analysis.missingLifecycleTransitionTest) {
    lines.push(
      'Lifecycle & partial-state interaction audit: builder tests lack multi-step ordering, interleaved partial-state rollback, or repeated-operation checks on stateful code paths. Audit multi-step transitions and resource/state cleanup across repeated calls.',
    );
  }
  return lines.join('\n');
}
