// $0-LLM (<3ms) Compositional Lifecycle Falsifier Guard.
//
// Targets compartmentalized confirmation testing where builders verify each specification
// operation (`refresh/sync`, `stage/mutate`, `rollback/abort`, `commit/publish/resolve`)
// in separate isolated unit tests on fresh instances, missing residual cross-module state
// (reservation counters, dedup ledgers, exclusivity indexes, cursor watermarks, plan caches)
// that corrupts retries or downstream consumption after a rollback/abort + refresh/re-stage
// on the SAME instance.

const SOURCE_FILE_RE = /^src\/.+\.[cm]?[jt]sx?$/i;
const TEST_FILE_RE = /^(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const PHASE_PATTERNS = [
  ['sync', /^(?:refresh|reload|hydrate|sync|load|import)/i],
  ['mutate', /^(?:stage|apply|mutate|put|add|enqueue|rename|reserve|register|declare|toggle)/i],
  ['abort', /^(?:rollback|abort|revert|cancel|discard|rewind)/i],
  ['commit', /^(?:commit|publish|finalize|execute|resolve|flush|build)/i],
];

export function classifyLifecyclePhase(methodName) {
  const m = String(methodName ?? '').trim();
  for (const [phase, re] of PHASE_PATTERNS) {
    if (re.test(m)) return phase;
  }
  return null;
}

function lineAtOffset(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function extractTestBlocks(source) {
  const blocks = [];
  const headRe = /\b(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\r\n])*)\1\s*,/g;
  let m;
  while ((m = headRe.exec(source)) !== null) {
    const name = m[2];
    const startLine = lineAtOffset(source, m.index);
    let i = m.index + m[0].length;
    let parenDepth = 1;
    let bodyStart = -1;
    let quote = null;
    while (i < source.length && parenDepth > 0) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth -= 1;
      else if (ch === '{' && parenDepth === 1) {
        bodyStart = i;
        break;
      }
      i += 1;
    }
    if (bodyStart === -1) continue;
    let braceDepth = 1;
    let j = bodyStart + 1;
    quote = null;
    while (j < source.length && braceDepth > 0) {
      const ch = source[j];
      if (quote) {
        if (ch === '\\') j += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '/' && source[j + 1] === '/') {
        while (j < source.length && source[j] !== '\n') j += 1;
        continue;
      } else if (ch === '/' && source[j + 1] === '*') {
        j += 2;
        while (j < source.length - 1 && !(source[j] === '*' && source[j + 1] === '/')) j += 1;
        j += 1;
      } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth -= 1;
      j += 1;
    }
    if (braceDepth === 0) {
      blocks.push({ name, startLine, body: source.slice(bodyStart + 1, j - 1) });
    }
  }
  return blocks;
}

/**
 * Detect exported stateful classes in `workspaceFiles` that expose >= 3 distinct lifecycle
 * phase categories (specifically including `mutate`, `abort`, and `commit`).
 */
export function detectMultiPhaseLifecycleClasses(workspaceFiles) {
  const classes = [];
  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!SOURCE_FILE_RE.test(filePath)) continue;
    const classMatch = /\bexport\s+class\s+([A-Za-z_$][\w$]*)\s*\{/.exec(content);
    if (!classMatch) continue;
    const className = classMatch[1];
    const phases = new Map();
    const methodRe = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm;
    let mm;
    while ((mm = methodRe.exec(content)) !== null) {
      const name = mm[1];
      if (name === 'constructor' || name === 'if' || name === 'for' || name === 'while' || name === 'catch') continue;
      const phase = classifyLifecyclePhase(name);
      if (phase) {
        if (!phases.has(phase)) phases.set(phase, []);
        phases.get(phase).push(name);
      }
    }
    if (phases.has('mutate') && phases.has('abort') && phases.has('commit') && phases.size >= 3) {
      classes.push({
        filePath,
        className,
        phases: Object.fromEntries(phases),
      });
    }
  }
  return classes;
}

/**
 * Check whether at least one single `test(...)` block in non-protected test files
 * executes a compositional trace on the SAME receiver instance that:
 *   1. invokes >= 3 distinct lifecycle phases (`mutate`, `abort`, `commit`, and/or `sync`),
 *   2. performs a post-abort/post-rollback retry (`mutate` or `sync` followed by `commit`)
 *      on that SAME instance after `abort`, and
 *   3. makes a concrete value assertion (`assert.equal` / `deepEqual` / `deepStrictEqual` / `expect`).
 */
export function inspectCompositionalCoverage(
  workspaceFiles,
  protectedPaths = [],
  { requireBaselineRetention = false } = {},
) {
  const protectedSet = new Set(protectedPaths);
  let maxPhasesInSingleTest = 0;
  let hasPostRollbackRetryChain = false;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!TEST_FILE_RE.test(filePath) || protectedSet.has(filePath)) continue;
    for (const block of extractTestBlocks(content)) {
      const clean = block.body
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\r\n]*/g, ' ');
      const hasValueAssert = /\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(|\bexpect\s*\(/.test(clean);
      const hasInvariantCheck =
        /\bassert\s*\.\s*(?:throws|rejects)\s*\(|\btry\s*\{[\s\S]*?\}\s*catch\b/.test(clean);

      // Collect per-receiver ordered phase sequence (`receiver.method(...)`)
      const byReceiver = new Map();
      const callRe = /\b([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g;
      let cm;
      while ((cm = callRe.exec(clean)) !== null) {
        const [, recv, method] = cm;
        if (recv === 'assert' || recv === 'console' || recv === 'Object' || recv === 'Array' || recv === 'JSON' || recv === 'Math') {
          continue;
        }
        const phase = classifyLifecyclePhase(method);
        if (!phase) continue;
        if (!byReceiver.has(recv)) byReceiver.set(recv, []);
        byReceiver.get(recv).push({ phase, method });
      }

      for (const seq of byReceiver.values()) {
        const distinct = new Set(seq.map((s) => s.phase)).size;
        if (distinct > maxPhasesInSingleTest) maxPhasesInSingleTest = distinct;

        const firstSync = seq.findIndex((s) => s.phase === 'sync');
        const firstMut = seq.findIndex(
          (s, idx) => s.phase === 'mutate' && (!requireBaselineRetention || (firstSync !== -1 && idx > firstSync)),
        );
        if (firstMut === -1) continue;
        const abortAfterMut = seq.findIndex((s, idx) => idx > firstMut && s.phase === 'abort');
        if (abortAfterMut === -1) continue;
        const retryAfterAbort = seq.findIndex(
          (s, idx) => idx > abortAfterMut && (s.phase === 'mutate' || s.phase === 'sync'),
        );
        if (retryAfterAbort === -1) continue;
        const commitAfterRetry = seq.findIndex((s, idx) => idx > retryAfterAbort && s.phase === 'commit');
        if (
          commitAfterRetry !== -1 &&
          distinct >= (requireBaselineRetention ? 4 : 3) &&
          hasValueAssert &&
          (!requireBaselineRetention || hasInvariantCheck)
        ) {
          hasPostRollbackRetryChain = true;
        }
      }
    }
  }

  return {
    compositionalOk: hasPostRollbackRetryChain,
    maxPhasesInSingleTest,
  };
}

export function evaluateCompositionalTestRun({
  exitCode,
  stdout,
  workspaceFiles,
  protectedPaths,
  arm,
  remindedState,
  requireBaselineRetention = false,
}) {
  if (arm !== 'compositional-trace-advisory' && arm !== 'compositional-falsifier-gate') {
    return { triggered: false, note: null };
  }
  if (exitCode !== 0 || /(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(String(stdout ?? ''))) {
    return { triggered: false, note: null };
  }
  const lifecycleClasses = detectMultiPhaseLifecycleClasses(workspaceFiles);
  if (lifecycleClasses.length === 0) {
    return { triggered: false, note: null };
  }
  const cov = inspectCompositionalCoverage(workspaceFiles, protectedPaths, { requireBaselineRetention });
  if (cov.compositionalOk) {
    return { triggered: false, note: null };
  }
  if (remindedState?.reminded) {
    return { triggered: false, note: null };
  }
  if (remindedState) remindedState.reminded = true;

  const target = lifecycleClasses[0];
  const syncName = target.phases.sync?.[0] ?? 'refresh';
  const syncEx = target.phases.sync?.[0] ? `${target.phases.sync[0]} -> ` : '';
  const mutEx = target.phases.mutate[0];
  const abtEx = target.phases.abort[0];
  const cmtEx = target.phases.commit[0];

  if (requireBaselineRetention) {
    return {
      triggered: true,
      note: [
        `[modulator: missing-post-rollback-baseline-falsifier] Passing tests on \`${target.className}\` do not compose a full 4-phase trace that verifies Phase-1 \`${syncName}\` baseline constraints still hold after \`${abtEx}\` alongside retry+commit on one instance.`,
        `Write one compact compositional falsifier test on a single \`${target.className}\` instance: \`${syncName}(seededBaseline) -> ${mutEx}(draft) -> ${abtEx}() -> assert.throws(() => ${mutEx}(conflictingWithSeededBaseline)) -> ${mutEx}(draft) -> ${cmtEx}()\` so both baseline-wipe bugs (calling a shared reset helper without re-seeding Phase-1 state) and residual draft leaks are exposed.`,
      ].join('\n'),
    };
  }

  return {
    triggered: true,
    note: [
      `[modulator: compartmentalized-lifecycle-tests] Passing tests exercise \`${target.className}\` methods in separate isolated tests (max ${cov.maxPhasesInSingleTest} lifecycle phases per instance, with 0 post-rollback/abort retry+commit chains on the same instance).`,
      `Write one compact compositional test on a single \`${target.className}\` instance combining \`${syncEx}${mutEx}(...) -> ${abtEx}(...) -> ${syncEx}${mutEx}(sameOrNewKey) -> ${cmtEx}(...)\` and assert the final committed outcome so residual cross-module state after rollback/refresh is exposed.`,
    ].join('\n'),
  };
}

export function evaluateCompositionalFinishGate({
  workspaceFiles,
  protectedPaths,
  arm,
  gateState,
  requireBaselineRetention = false,
}) {
  if (arm !== 'compositional-falsifier-gate') {
    return { hold: false, reason: null };
  }
  if (gateState?.heldOnce) {
    return { hold: false, reason: null };
  }
  const lifecycleClasses = detectMultiPhaseLifecycleClasses(workspaceFiles);
  if (lifecycleClasses.length === 0) {
    return { hold: false, reason: null };
  }
  const cov = inspectCompositionalCoverage(workspaceFiles, protectedPaths, { requireBaselineRetention });
  if (cov.compositionalOk) {
    return { hold: false, reason: null };
  }
  if (gateState) gateState.heldOnce = true;

  const target = lifecycleClasses[0];
  const syncName = target.phases.sync?.[0] ?? 'refresh';
  const syncEx = target.phases.sync?.[0] ? `${target.phases.sync[0]} -> ` : '';
  const mutEx = target.phases.mutate[0];
  const abtEx = target.phases.abort[0];
  const cmtEx = target.phases.commit[0];

  if (requireBaselineRetention) {
    return {
      hold: true,
      reason: `[modulator: compositional-falsifier-hold] Finish held once: no single test on \`${target.className}\` verifies that Phase-1 \`${syncName}\` baseline constraints survive \`${abtEx}()\` before retrying \`${mutEx}() -> ${cmtEx}()\` on the same instance. Add one compositional test executing \`${syncName}(baseline) -> ${mutEx}(draft) -> ${abtEx}() -> assert.throws(() => ${mutEx}(baselineConflict)) -> ${mutEx}(draft) -> ${cmtEx}()\` on one instance, run \`node --test\`, fix any exposed collaborator-reset bug, and finish.`,
    };
  }

  return {
    hold: true,
    reason: `[modulator: compositional-falsifier-hold] Finish held once: no single test composes a post-rollback/abort retry+commit lifecycle on one \`${target.className}\` instance (max ${cov.maxPhasesInSingleTest} phases observed per instance). Add one compositional test executing \`${syncEx}${mutEx} -> ${abtEx} -> ${syncEx}${mutEx} -> ${cmtEx}\` on the same instance (including retrying the rolled-back key/resource), run \`node --test\`, fix any exposed residual-state defect, and finish.`,
  };
}
