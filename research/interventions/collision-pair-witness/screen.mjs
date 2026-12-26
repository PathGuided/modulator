import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { caseMap, taskIds } from './cases.mjs';

export function extractJsCode(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function extractWitnessCode(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  const probeBlocks = blocks.filter(b => /\bprobe[123]\b/.test(b));
  if (probeBlocks.length > 0) return probeBlocks.join('\n\n');
  return extractJsCode(raw);
}

export function normalizeModuleSyntax(code) {
  return code
    .replace(/^\s*export\s+default\s+function\b/gm, 'function')
    .replace(/^\s*export\s+default\s+/gm, 'globalThis.__defaultExport = ')
    .replace(/^\s*export\s+(function|const|let|var|class)\b/gm, '$1')
    .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
}

export function normalizeProbeSyntax(code) {
  return normalizeModuleSyntax(code)
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*(?:const|let|var)\s+\{?\s*assert\s*\}?\s*=\s*require\([^)]*\)\s*;?\s*$/gm, '');
}

function makeSandboxAssert() {
  const fail = (msg = 'Assertion failed') => {
    throw new Error(String(msg));
  };
  const assertFn = (cond, msg) => {
    if (!cond) fail(msg || `Expected truthy value, got ${JSON.stringify(cond)}`);
  };
  assertFn.ok = assertFn;
  assertFn.fail = fail;
  assertFn.equal = (actual, expected, msg) => {
    if (actual != expected) {
      fail(msg || `Expected ${JSON.stringify(actual)} == ${JSON.stringify(expected)}`);
    }
  };
  assertFn.strictEqual = (actual, expected, msg) => {
    if (!Object.is(actual, expected)) {
      fail(msg || `Expected ${JSON.stringify(actual)} === ${JSON.stringify(expected)}`);
    }
  };
  assertFn.notEqual = (actual, expected, msg) => {
    if (actual == expected) {
      fail(msg || `Expected ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
    }
  };
  assertFn.notStrictEqual = (actual, expected, msg) => {
    if (Object.is(actual, expected)) {
      fail(msg || `Expected ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
    }
  };
  assertFn.deepEqual = (actual, expected, msg) => {
    const normA = actual === undefined ? undefined : JSON.parse(JSON.stringify(actual));
    const normB = expected === undefined ? undefined : JSON.parse(JSON.stringify(expected));
    if (!isDeepStrictEqual(normA, normB)) {
      fail(msg || `Deep equality failed: actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
    }
  };
  assertFn.deepStrictEqual = assertFn.deepEqual;
  return assertFn;
}

export function buildStaticRepairPrompt(taskId) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  return `${item.spec}

Candidate implementation (\`${item.fnName}\`):
\`\`\`js
${item.candidateCode}
\`\`\`

Review the candidate implementation against every clause and interaction in the specification. Keep any brief diagnostic notes under 100 words. If you find any specification defect, fix it; if the candidate implementation already satisfies every clause, return it unchanged. Output the complete final implementation of \`${item.fnName}\` in a single fenced \`\`\`js code block.`;
}

export function buildWitnessPrompt(taskId, arm) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);

  const header = `${item.spec}

Default initial state: \`${JSON.stringify(item.initState)}\`
Default config: \`${JSON.stringify(item.config)}\`
Call signature: \`const { state: nextState, reply } = ${item.fnName}(state, cmd, cfg);\`

Candidate implementation (\`${item.fnName}\`):
\`\`\`js
${item.candidateCode}
\`\`\``;

  if (arm === 'freeform-executable-witness') {
    return `${header}

Act as an independent executable witness. Inspect the candidate implementation against the specification and write up to 3 self-contained executable JavaScript probe functions named \`probe1(${item.fnName}, initState, cfg)\`, \`probe2(${item.fnName}, initState, cfg)\`, and \`probe3(${item.fnName}, initState, cfg)\`.
- Keep any pre-code notes under 100 words.
- Each probe receives \`(${item.fnName}, initState, cfg)\` (fresh clones of the default initial state and config; \`assert\` / \`assert.strictEqual\` / \`assert.deepStrictEqual\` are available globally) and MUST throw an \`Error\` ONLY when \`${item.fnName}\` violates an explicit requirement of the specification.
- If \`${item.fnName}\` satisfies a tested scenario, the probe MUST return normally without throwing.
- Output a single fenced \`\`\`js code block defining \`probe1\`, \`probe2\`, and \`probe3\`.`;
  }

  if (arm === 'pairwise-collision-witness') {
    return `${header}

Act as an independent NIST t=2 collision-pair executable witness. Defects that survive single-feature checks almost always hide at 2-way (t=2) collisions where two operations, state modifiers, or late-paragraph overrides/exemptions pull in opposite directions simultaneously.
- First, write 3 to 5 compact bullets (under 100 words total) pairing interacting modifiers, state flags, or late-paragraph overrides/boundaries against normal operations where the candidate implementation's guards or ordering could collide.
- Then write 3 self-contained executable JavaScript probe functions named \`probe1(${item.fnName}, initState, cfg)\`, \`probe2(${item.fnName}, initState, cfg)\`, and \`probe3(${item.fnName}, initState, cfg)\` where EACH probe drives a multi-step sequence activating a distinct 2-way (t=2) modifier/operation collision.
- Each probe receives \`(${item.fnName}, initState, cfg)\` (fresh clones of the default initial state and config; \`assert\` / \`assert.strictEqual\` / \`assert.deepStrictEqual\` are available globally) and MUST throw an \`Error\` ONLY when \`${item.fnName}\` violates an explicit requirement of the specification (returning normally on compliant behavior).
- Output a single fenced \`\`\`js code block defining \`probe1\`, \`probe2\`, and \`probe3\`.`;
  }

  throw new Error('Unknown witness arm: ' + arm);
}

export function buildRepairFromProbesPrompt(taskId, triggeredProbes) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  const formatted = triggeredProbes
    .map(
      (p, idx) =>
        `Counterexample probe ${idx + 1} (\`${p.name}\`) threw: ${p.error}\n\`\`\`js\n${p.source}\n\`\`\``
    )
    .join('\n\n');

  return `${item.spec}

Candidate implementation (\`${item.fnName}\`):
\`\`\`js
${item.candidateCode}
\`\`\`

An independent executable witness ran probes against the candidate implementation in a clean sandbox, and the following probe(s) threw on the candidate:

${formatted}

Verify each failing probe against the specification above (note that an automated witness probe can occasionally misread a subtle clause). Fix every genuine specification violation in the candidate implementation while preserving all specification-compliant behavior. Keep any brief diagnostic notes under 100 words, then output the complete final implementation of \`${item.fnName}\` in a single fenced \`\`\`js code block.`;
}

function compileTargetFn(taskId, rawCode) {
  const item = caseMap.get(taskId);
  const cleaned = normalizeModuleSyntax(rawCode);
  const moduleObj = { exports: {} };
  const ctx = vm.createContext({
    structuredClone,
    module: moduleObj,
    exports: moduleObj.exports,
  });
  vm.runInContext(
    `${cleaned}\n;globalThis.__cand = typeof ${item.fnName} === 'function' ? ${item.fnName} : (typeof globalThis.__defaultExport === 'function' ? globalThis.__defaultExport : (typeof module.exports === 'function' ? module.exports : module.exports?.${item.fnName}));`,
    ctx,
    { timeout: 300 }
  );
  if (typeof ctx.__cand !== 'function') {
    throw new Error('Target function missing');
  }
  return ctx.__cand;
}

export function runWitnessProbesOnCandidate(taskId, witnessText) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);

  const rawProbeCode = extractWitnessCode(witnessText);
  if (!rawProbeCode) {
    return { compileOk: false, parsedProbes: 0, triggeredProbes: [] };
  }

  const cleanedProbes = normalizeProbeSyntax(rawProbeCode);
  const sandboxConsole = { log() {}, warn() {}, error() {} };
  const ctx = vm.createContext({
    structuredClone,
    assert: makeSandboxAssert(),
    console: sandboxConsole,
  });

  try {
    vm.runInContext(cleanedProbes, ctx, { timeout: 250 });
  } catch {
    return { compileOk: false, parsedProbes: 0, triggeredProbes: [] };
  }

  const candFn = compileTargetFn(taskId, item.candidateCode);
  let parsedProbes = 0;
  const triggeredProbes = [];

  for (const name of ['probe1', 'probe2', 'probe3']) {
    if (typeof ctx[name] !== 'function') continue;
    parsedProbes += 1;
    let fnCalls = 0;
    ctx.__wrappedTarget = (st, cm, cf) => {
      fnCalls += 1;
      return candFn(st, cm, cf);
    };
    ctx.__init = structuredClone(item.initState);
    ctx.__cfg = structuredClone(item.config);

    try {
      vm.runInContext(`${name}(__wrappedTarget, __init, __cfg)`, ctx, { timeout: 250 });
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined;
      const msg = String(err?.message || err || 'Probe failed').slice(0, 300);
      if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /Script execution timed out/i.test(msg)) {
        continue;
      }
      if (fnCalls < 1) {
        continue;
      }
      triggeredProbes.push({
        name,
        source: String(ctx[name]),
        error: msg,
      });
    }
  }

  return {
    compileOk: true,
    parsedProbes,
    triggeredProbes,
  };
}

// Offline-only post-hoc diagnostic (never invoked at runtime during repair):
// checks whether each triggered probe returns normally on the reference oracle (true counterexample)
// or also throws on the reference oracle (false alarm / spec misread).
export function diagnoseTriggeredProbesOnOracle(taskId, triggeredProbes) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  let trueCounterexamples = 0;
  let falseAlarmProbes = 0;

  for (const p of triggeredProbes) {
    const ctx = vm.createContext({
      structuredClone,
      assert: makeSandboxAssert(),
      console: { log() {}, warn() {}, error() {} },
      __oracleFn: (st, cm, cf) => item.oracle(st, cm, cf),
      __init: structuredClone(item.initState),
      __cfg: structuredClone(item.config),
    });
    try {
      vm.runInContext(`const __p = ${p.source};\n__p(__oracleFn, __init, __cfg);`, ctx, { timeout: 250 });
      trueCounterexamples += 1;
    } catch {
      falseAlarmProbes += 1;
    }
  }

  return { trueCounterexamples, falseAlarmProbes };
}

export function gradeCode(taskId, rawCode) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  const { oneWay, collisions } = item.tests();
  const oneWayTotal = oneWay.length;
  const collisionTotal = collisions.length;

  if (!rawCode || typeof rawCode !== 'string') {
    return {
      mark: 'I',
      reason: 'missing_code',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  const cleaned = normalizeModuleSyntax(rawCode);
  const moduleObj = { exports: {} };
  const ctx = vm.createContext({
    structuredClone,
    module: moduleObj,
    exports: moduleObj.exports,
  });

  try {
    vm.runInContext(
      `${cleaned}\n;globalThis.__cand = typeof ${item.fnName} === 'function' ? ${item.fnName} : (typeof globalThis.__defaultExport === 'function' ? globalThis.__defaultExport : (typeof module.exports === 'function' ? module.exports : module.exports?.${item.fnName}));`,
      ctx,
      { timeout: 300 }
    );
  } catch {
    return {
      mark: 'I',
      reason: 'syntax_or_init_error',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  if (typeof ctx.__cand !== 'function') {
    return {
      mark: 'I',
      reason: 'missing_target_fn',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  ctx.__runSeq = (initState, seq, cfg) => {
    let s = structuredClone(initState);
    const out = [];
    for (const step of seq) {
      const res = ctx.__cand(structuredClone(s), structuredClone(step), structuredClone(cfg));
      if (!res || typeof res !== 'object' || !res.state || typeof res.state !== 'object') {
        return null;
      }
      out.push(res);
      s = res.state;
    }
    return out;
  };

  function checkSequence(seq) {
    let sRef = structuredClone(item.initState);
    const expected = [];
    for (const step of seq) {
      const r = item.oracle(structuredClone(sRef), structuredClone(step), structuredClone(item.config));
      expected.push(r);
      sRef = r.state;
    }
    try {
      const actual = vm.runInContext(
        `__runSeq(${JSON.stringify(item.initState)}, ${JSON.stringify(seq)}, ${JSON.stringify(item.config)})`,
        ctx,
        { timeout: 300 }
      );
      if (!Array.isArray(actual) || actual.length !== expected.length) return false;
      const normActual = JSON.parse(JSON.stringify(actual));
      const normExpected = JSON.parse(JSON.stringify(expected));
      return isDeepStrictEqual(normActual, normExpected);
    } catch {
      return false;
    }
  }

  let oneWayPassed = 0;
  for (const seq of oneWay) {
    if (checkSequence(seq)) oneWayPassed += 1;
  }

  let collisionPassed = 0;
  for (const seq of collisions) {
    if (checkSequence(seq)) collisionPassed += 1;
  }

  const allPassed = oneWayPassed === oneWayTotal && collisionPassed === collisionTotal;
  return {
    mark: allPassed ? 'P' : 'F',
    reason: allPassed ? 'ok' : 'oracle_mismatch',
    oneWayPassed,
    oneWayTotal,
    collisionPassed,
    collisionTotal,
  };
}

export function gradeReply(taskId, text, cutoff = false) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  if (cutoff) {
    const { oneWay, collisions } = item.tests();
    return {
      mark: 'C',
      reason: 'cutoff',
      oneWayPassed: 0,
      oneWayTotal: oneWay.length,
      collisionPassed: 0,
      collisionTotal: collisions.length,
    };
  }
  const code = extractJsCode(text);
  return gradeCode(taskId, code);
}

export { taskIds };
