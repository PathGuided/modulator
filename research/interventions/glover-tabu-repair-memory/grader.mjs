// Single-realm IIFE-isolated node:vm grader, fail-fast public runner, and $0-LLM
// LCS diff + syndrome extractor for glover-tabu-repair-memory.
import vm from 'node:vm';

export function makeMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function structuralDeepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!structuralDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!structuralDeepEqual(a[k], b[k])) return false;
  }
  return true;
}

export function sanitizeCandidateJs(code) {
  return String(code)
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*(?:const|let|var)\s+[^=]+=\s*require\(['"][^'"]+['"]\);?\s*$/gm, '')
    .replace(/\bexport\s+(?:default\s+)?/g, '');
}

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(blocks[i])) return sanitizeCandidateJs(blocks[i]);
  }
  return blocks.length > 0 ? sanitizeCandidateJs(blocks[blocks.length - 1]) : null;
}

export function evalIsolatedFn(code, fnName, input, timeoutMs = 400) {
  const ctx = vm.createContext({
    deepEqual: structuralDeepEqual,
    require: (mod) => {
      if (mod === 'assert' || mod === 'node:assert' || mod === 'node:assert/strict') {
        const fn = (cond, msg) => { if (!cond) throw new Error(msg || 'Assertion failed'); };
        fn.strictEqual = (a, b, m) => { if (!Object.is(a, b)) throw new Error(m || `${a} !== ${b}`); };
        fn.deepStrictEqual = (a, b, m) => { if (!structuralDeepEqual(a, b)) throw new Error(m || 'deepStrictEqual failed'); };
        return fn;
      }
      throw new Error('Disallowed require: ' + mod);
    },
  });
  const serialized = JSON.stringify(input);
  const script = new vm.Script(
    `const __fn = (function() {\n${code}\n;if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\nreturn ${fnName};\n})();\n` +
    `const __out = __fn(JSON.parse(${JSON.stringify(serialized)}));\n` +
    `JSON.stringify(__out === undefined ? null : __out);`
  );
  return JSON.parse(script.runInContext(ctx, { timeout: timeoutMs }));
}

export function evalSingleProbe(task, candidateCode, probe, timeoutMs = 400) {
  const expected = evalIsolatedFn(task.oracleCode, task.fnName, probe.input, timeoutMs);
  try {
    const actual = evalIsolatedFn(candidateCode, task.fnName, probe.input, timeoutMs);
    const ok = structuralDeepEqual(actual, expected);
    return { ok, probeId: probe.id, input: probe.input, expected, actual };
  } catch (err) {
    return {
      ok: false,
      probeId: probe.id,
      input: probe.input,
      expected,
      actual: 'THROW: ' + String(err?.message ?? err).slice(0, 220),
    };
  }
}

// Fail-fast public suite runner (mimics pytest -x / node --test bail=1):
// Executes task.publicProbes sequentially and halts on the FIRST failing probe.
export function runFailFastSuite(task, candidateCode, timeoutMs = 400) {
  let passedCount = 0;
  for (const probe of task.publicProbes) {
    const res = evalSingleProbe(task, candidateCode, probe, timeoutMs);
    if (!res.ok) {
      return {
        allPass: false,
        passedCount,
        totalPublic: task.publicProbes.length,
        failure: res,
      };
    }
    passedCount++;
  }
  return {
    allPass: true,
    passedCount,
    totalPublic: task.publicProbes.length,
    failure: null,
  };
}

// Deterministic $0-LLM compact line-diff fingerprint between C0 and Patch_1.
export function extractCompactDiff(baseCode, nextCode, maxLines = 14) {
  const a = String(baseCode).trim().split(/\r?\n/);
  const b = String(nextCode).trim().split(/\r?\n/);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let sufA = a.length - 1;
  let sufB = b.length - 1;
  while (sufA >= prefix && sufB >= prefix && a[sufA] === b[sufB]) {
    sufA--;
    sufB--;
  }
  if (sufA < prefix && sufB < prefix) return '(no line changes)';
  const out = [`@@ L${prefix + 1}..L${sufA + 1} -> L${prefix + 1}..L${sufB + 1} @@`];
  for (let i = prefix; i <= sufA && out.length < maxLines; i++) {
    out.push('- ' + a[i].trim());
  }
  for (let j = prefix; j <= sufB && out.length < maxLines; j++) {
    out.push('+ ' + b[j].trim());
  }
  if ((sufA - prefix + 1) + (sufB - prefix + 1) + 1 > maxLines) {
    out.push('... (diff truncated)');
  }
  return out.join('\n');
}

// Deterministic $0-LLM Glover Tabu Syndrome Ledger across visited attempts [C0, Patch_1].
export function buildGloverTabuLedger(task, patch1Code, ff0, ff1, timeoutMs = 400) {
  const watchedIds = [];
  for (const id of [ff0.failure?.probeId, ff1.failure?.probeId]) {
    if (id && !watchedIds.includes(id)) watchedIds.push(id);
  }
  const watchedProbes = watchedIds.map(id => task.publicProbes.find(p => p.id === id)).filter(Boolean);

  const renderAttemptRow = (label, code) => {
    const cells = watchedProbes.map(p => {
      const r = evalSingleProbe(task, code, p, timeoutMs);
      if (r.ok) return `${p.id}: PASS`;
      return `${p.id}: FAIL (expected=${JSON.stringify(r.expected)}, actual=${JSON.stringify(r.actual)})`;
    });
    return `- ${label}: [${cells.join(' | ')}]`;
  };

  const probeInputs = watchedProbes
    .map(p => `- ${p.id} input: ${JSON.stringify(p.input)}`)
    .join('\n');

  return [
    `Watched Probe Inputs:`,
    probeInputs,
    ``,
    `Attempt Syndrome Matrix:`,
    renderAttemptRow('Attempt 0 (initial module)', task.c0Code),
    renderAttemptRow('Attempt 1 (current module)', patch1Code),
    ``,
    `Attempt 1 Diff Fingerprint (vs Attempt 0):`,
    extractCompactDiff(task.c0Code, patch1Code),
  ].join('\n');
}

// Blind 106-vector full oracle grader (6 public probes + 100 seeded hidden vectors).
export function gradeCoupledRepair(task, candidateCode, timeoutMs = 400) {
  let publicFails = 0;
  const failedProbeIds = [];
  for (const probe of task.publicProbes) {
    const r = evalSingleProbe(task, candidateCode, probe, timeoutMs);
    if (!r.ok) {
      publicFails++;
      failedProbeIds.push(probe.id);
    }
  }

  const rng = makeMulberry32(task.hiddenSeed);
  let hiddenFails = 0;
  for (let i = 0; i < 100; i++) {
    const inp = task.genHiddenInput(rng, i);
    const exp = evalIsolatedFn(task.oracleCode, task.fnName, inp, timeoutMs);
    try {
      const got = evalIsolatedFn(candidateCode, task.fnName, inp, timeoutMs);
      if (!structuralDeepEqual(got, exp)) hiddenFails++;
    } catch {
      hiddenFails++;
    }
  }

  return {
    pass: publicFails === 0 && hiddenFails === 0,
    publicFails,
    hiddenFails,
    failedProbeIds,
  };
}
