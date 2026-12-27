// Zero-LLM Delta-Debugging Counterexample Shrinker (ddmin.mjs).
// Implements Andreas Zeller & Ralf Hildebrandt (IEEE TSE 28(2), 2002):
// "Simplifying and Isolating Failure-Inducing Input" (ddmin algorithm),
// producing provably 1-minimal failing operation subsequences in node:vm
// without exposing any reference oracle source code.

import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

const scriptCache = new Map();

function getCompiledScript(code, fnName) {
  const key = `${fnName}::${code}`;
  let script = scriptCache.get(key);
  if (!script) {
    const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
    script = new vm.Script(`${clean}\nthis.__factory = typeof ${fnName} === 'function' ? ${fnName} : null;`);
    if (scriptCache.size > 64) scriptCache.clear();
    scriptCache.set(key, script);
  }
  return script;
}

export function runSequenceInVm(code, fnName, initArgs, operations) {
  const script = getCompiledScript(code, fnName);
  const ctx = vm.createContext({
    Math,
    Map,
    Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    RangeError,
  });
  script.runInContext(ctx, { timeout: 1500 });
  if (typeof ctx.__factory !== 'function') {
    throw new Error(`Missing factory function ${fnName}`);
  }
  const instance = ctx.__factory(...initArgs);
  const stepResults = [];
  for (let i = 0; i < operations.length; i++) {
    const { op, args = [] } = operations[i];
    let ret;
    let threw = null;
    try {
      ret = instance[op](...args);
    } catch (err) {
      threw = String(err?.message ?? err);
    }
    const snap = typeof instance.snapshot === 'function'
      ? JSON.parse(JSON.stringify(instance.snapshot()))
      : null;
    stepResults.push({
      step: i + 1,
      op,
      args,
      returnValue: ret === undefined ? null : JSON.parse(JSON.stringify(ret)),
      threw,
      snapshot: snap,
    });
  }
  return stepResults;
}

// Find the earliest step (0-indexed) where candidate diverges from black-box reference evaluation.
export function findFirstDivergence(candSteps, refSteps) {
  const len = Math.min(candSteps.length, refSteps.length);
  for (let i = 0; i < len; i++) {
    const c = candSteps[i];
    const r = refSteps[i];
    if (c.threw !== r.threw || !isDeepStrictEqual(c.returnValue, r.returnValue) || !isDeepStrictEqual(c.snapshot, r.snapshot)) {
      return {
        failIndex: i,
        failStep: i + 1,
        operation: { op: r.op, args: r.args },
        expected: { returnValue: r.returnValue, threw: r.threw, snapshot: r.snapshot },
        actual: { returnValue: c.returnValue, threw: c.threw, snapshot: c.snapshot },
      };
    }
  }
  return null;
}

// Partition array `items` into `n` contiguous non-empty chunks.
export function splitIntoChunks(items, n) {
  const chunks = [];
  const total = items.length;
  const k = Math.min(n, total);
  for (let i = 0; i < k; i++) {
    const start = Math.floor((i * total) / k);
    const end = Math.floor(((i + 1) * total) / k);
    chunks.push(items.slice(start, end));
  }
  return chunks;
}

/**
 * Zeller (2002) `ddmin` algorithm.
 * @param {Array} fullOps - Failing sequence of operations (`testFail(fullOps)` must be true).
 * @param {(subOps: Array) => boolean} testFail - Pure black-box failure predicate (`true` iff `subOps` reproduces failure).
 * @returns {{ minimalOps: Array, probes: number }} Provably 1-minimal failing subsequence.
 */
export function ddmin(fullOps, testFail) {
  let probes = 0;
  const check = sub => {
    if (sub.length === 0) return false;
    probes += 1;
    return Boolean(testFail(sub));
  };

  if (!check(fullOps)) {
    throw new Error('ddmin precondition violated: fullOps does not trigger testFail');
  }

  let cur = fullOps.slice();
  let n = 2;

  while (cur.length >= 2) {
    const chunks = splitIntoChunks(cur, n);
    let reduced = false;

    // 1. Try reducing directly to a single chunk Delta_i
    for (let i = 0; i < chunks.length; i++) {
      if (check(chunks[i])) {
        cur = chunks[i];
        n = 2;
        reduced = true;
        break;
      }
    }
    if (reduced) continue;

    // 2. Try reducing to a complement Nabla_i = cur \ Delta_i
    for (let i = 0; i < chunks.length; i++) {
      const complement = [];
      for (let j = 0; j < chunks.length; j++) {
        if (j !== i) complement.push(...chunks[j]);
      }
      if (check(complement)) {
        cur = complement;
        n = Math.max(n - 1, 2);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;

    // 3. Increase granularity up to |cur|; terminate when n === |cur| (1-minimal fixed point)
    if (n < cur.length) {
      n = Math.min(cur.length, 2 * n);
    } else {
      break;
    }
  }

  return { minimalOps: cur, probes };
}

// Verify mathematical 1-minimality: removing ANY single operation eliminates the failure.
export function isOneMinimal(minimalOps, testFail) {
  if (!testFail(minimalOps)) return false;
  for (let i = 0; i < minimalOps.length; i++) {
    const withoutI = [...minimalOps.slice(0, i), ...minimalOps.slice(i + 1)];
    if (withoutI.length > 0 && testFail(withoutI)) {
      return false;
    }
  }
  return true;
}

/**
 * Shrink a failing differential trace using black-box step evaluation (no oracle code shown).
 */
export function shrinkDifferentialCounterexample({ candidateCode, evaluateReferenceBlackBox, fnName, initArgs, fullTrace }) {
  const fullCand = runSequenceInVm(candidateCode, fnName, initArgs, fullTrace);
  const fullRef = evaluateReferenceBlackBox(fullTrace);
  const fullDiv = findFirstDivergence(fullCand, fullRef);
  if (!fullDiv) {
    throw new Error('Expected fullTrace to diverge between candidate and reference');
  }

  // First truncate post-failure suffix (operations after failIndex cannot cause failIndex),
  // then run Zeller ddmin on the prefix [0 .. failIndex].
  const prefixTrace = fullTrace.slice(0, fullDiv.failIndex + 1);

  const testFail = subOps => {
    const cSteps = runSequenceInVm(candidateCode, fnName, initArgs, subOps);
    const rSteps = evaluateReferenceBlackBox(subOps);
    return findFirstDivergence(cSteps, rSteps) !== null;
  };

  const started = performance.now();
  const { minimalOps, probes } = ddmin(prefixTrace, testFail);
  const shrinkMs = performance.now() - started;

  const minCand = runSequenceInVm(candidateCode, fnName, initArgs, minimalOps);
  const minRef = evaluateReferenceBlackBox(minimalOps);
  const minDiv = findFirstDivergence(minCand, minRef);

  return {
    fullTrace,
    fullDivergence: fullDiv,
    prefixTrace,
    minimalOps,
    minimalDivergence: minDiv,
    probes,
    shrinkMs,
    testFail,
  };
}

function fmtOp(opRec, idx) {
  return `  ${String(idx + 1).padStart(2, '0')}. ${opRec.op}(${(opRec.args ?? []).map(a => JSON.stringify(a)).join(', ')})`;
}

function fmtDiffFields(expected, actual) {
  const lines = [];
  if (expected.threw !== actual.threw) {
    lines.push(`  - exception: expected ${JSON.stringify(expected.threw)}, received ${JSON.stringify(actual.threw)}`);
  }
  if (!isDeepStrictEqual(expected.returnValue, actual.returnValue)) {
    lines.push(`  - returnValue: expected ${JSON.stringify(expected.returnValue)}, received ${JSON.stringify(actual.returnValue)}`);
  }
  const expSnap = expected.snapshot ?? {};
  const actSnap = actual.snapshot ?? {};
  for (const k of [...new Set([...Object.keys(expSnap), ...Object.keys(actSnap)])]) {
    if (!isDeepStrictEqual(expSnap[k], actSnap[k])) {
      lines.push(`  - snapshot.${k}: expected ${JSON.stringify(expSnap[k])}, received ${JSON.stringify(actSnap[k])}`);
    }
  }
  return lines;
}

export function formatRawFuzzTrace(shrunk) {
  const d = shrunk.fullDivergence;
  return [
    `FAIL differential-fuzzer (${shrunk.fullTrace.length}-operation stress trace; first mismatch at step ${d.failStep} of ${shrunk.fullTrace.length}):`,
    ...shrunk.fullTrace.map((op, i) => fmtOp(op, i) + (i === d.failIndex ? '  <-- MISMATCH' : '')),
    '',
    `Mismatch at step ${d.failStep} (${d.operation.op}):`,
    ...fmtDiffFields(d.expected, d.actual),
  ].join('\n');
}

export function formatPrefixTruncatedTrace(shrunk) {
  const d = shrunk.fullDivergence;
  return [
    `FAIL differential-fuzzer (prefix-truncated at failing step ${d.failStep}; ${shrunk.fullTrace.length - shrunk.prefixTrace.length} post-failure ops omitted):`,
    ...shrunk.prefixTrace.map((op, i) => fmtOp(op, i) + (i === d.failIndex ? '  <-- MISMATCH' : '')),
    '',
    `Mismatch at step ${d.failStep} (${d.operation.op}):`,
    ...fmtDiffFields(d.expected, d.actual),
  ].join('\n');
}

export function formatDdminMinimalTrace(shrunk) {
  const d = shrunk.minimalDivergence;
  return [
    `FAIL differential-fuzzer (Zeller ddmin 1-minimal counterexample: ${shrunk.minimalOps.length} operations shrunk from ${shrunk.fullTrace.length}-op trace):`,
    ...shrunk.minimalOps.map((op, i) => fmtOp(op, i) + (i === d.failIndex ? '  <-- MISMATCH' : '')),
    '',
    `Mismatch at step ${d.failStep} (${d.operation.op}):`,
    ...fmtDiffFields(d.expected, d.actual),
  ].join('\n');
}
