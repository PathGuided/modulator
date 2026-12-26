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

export function buildWitnessPrompt(taskId) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);

  return `${item.spec}

Default initial state: \`${JSON.stringify(item.initState)}\`
Default config: \`${JSON.stringify(item.config)}\`
Call signature: \`const res = ${item.fnName}(state, cmd, cfg);\`

Candidate implementation (\`${item.fnName}\`):
\`\`\`js
${item.candidateCode}
\`\`\`

Act as an adversarial fault-hunting executable witness. Find subtle 2-way state/modifier interaction defects, precedence inversions, or boundary bugs in the candidate implementation and write 3 self-contained executable JavaScript probe functions \`probe1(${item.fnName}, initState, cfg)\`, \`probe2(${item.fnName}, initState, cfg)\`, and \`probe3(${item.fnName}, initState, cfg)\` in a single fenced \`\`\`js code block (put any brief notes only as \`//\` comments inside the code block; \`assert\` / \`assert.strictEqual\` / \`assert.deepStrictEqual\` are available globally). Each probe must throw an \`Error\` on a detected defect and return normally on compliant behavior.`;
}

export function buildDaubertGatePrompt(taskId, throwingProbes) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);

  const probeListing = throwingProbes
    .map(
      p =>
        `Probe \`${p.name}\` (threw: ${p.error}):\n\`\`\`js\n${p.source}\n\`\`\``
    )
    .join('\n\n');

  return `${item.spec}

Default initial state: \`${JSON.stringify(item.initState)}\`
Default config: \`${JSON.stringify(item.config)}\`

Act as a blinded Daubert specification-admissibility gatekeeper (you intentionally do NOT see the candidate implementation).
For each witness probe below, trace its exact step-by-step inputs and assertions against EVERY paragraph of the specification—paying special attention to late-paragraph carve-outs ("notwithstanding", "except", "unless"), exact boundary inequalities (< vs <=), and cross-cutting strike/decay rules:
- Classify a probe as \`ADMISSIBLE\` ONLY if every assertion/error it enforces is strictly mandated by the specification (a 100%-compliant reference implementation could NEVER fail this probe).
- Classify a probe as \`INADMISSIBLE\` if any assertion misreads a specification carve-out, reverses an exception or precedence rule, uses the wrong boundary inequality, or demands behavior not required by the specification.

Witness probe(s) under review:

${probeListing}

Keep your trace under 45 words per probe, then conclude with one exact verdict line per probe in this format:
VERDICT probe1: ADMISSIBLE
or
VERDICT probe1: INADMISSIBLE`;
}

export function parseDaubertVerdicts(gateText, throwingProbes) {
  const raw = String(gateText ?? '');
  const verdicts = {};
  const admittedProbes = [];
  const rejectedProbes = [];

  for (const p of throwingProbes) {
    const re = new RegExp(
      `(?:VERDICT\\s+)?[*_\`]*${p.name}[*_\`]*\\s*[:\\-–—]+\\s*[*_\`]*(ADMISSIBLE|INADMISSIBLE)[*_\`]*`,
      'gi'
    );
    const matches = [...raw.matchAll(re)];
    const decision = matches.length > 0 ? matches[matches.length - 1][1].toUpperCase() : 'ADMISSIBLE';
    verdicts[p.name] = decision;
    if (decision === 'INADMISSIBLE') {
      rejectedProbes.push(p);
    } else {
      admittedProbes.push(p);
    }
  }

  return { verdicts, admittedProbes, rejectedProbes };
}

export function buildBuilderRepairPrompt(taskId, probes, isUnfiltered = false) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);

  const formatted = probes
    .map((p, idx) =>
      isUnfiltered
        ? `Witness probe ${idx + 1} (\`${p.name}\`):\n\`\`\`js\n${p.source}\n\`\`\``
        : `Failing probe ${idx + 1} (\`${p.name}\`) threw in node:vm: ${p.error}\n\`\`\`js\n${p.source}\n\`\`\``
    )
    .join('\n\n');

  const intro = isUnfiltered
    ? 'An adversarial witness wrote the following executable probe(s) against your candidate implementation:'
    : 'The executable witness test harness ran against your candidate implementation in node:vm and reproduced the following failing counterexample probe(s):';

  const directive = isUnfiltered
    ? 'Review these witness probes against the specification and candidate implementation, fix any defects exposed while maintaining compliance with the specification, keep any notes under 80 words, and output the complete implementation of `' +
      item.fnName +
      '` in a single fenced ```js code block.'
    : 'Modify the implementation so that all reproduced failing probes pass and the specification is satisfied. Keep any notes under 80 words, then output the complete implementation of `' +
      item.fnName +
      '` in a single fenced ```js code block.';

  return `${item.spec}

Candidate implementation (\`${item.fnName}\`):
\`\`\`js
${item.candidateCode}
\`\`\`

${intro}

${formatted}

${directive}`;
}

export function extractParsedProbes(taskId, witnessText) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  const rawProbeCode = extractWitnessCode(witnessText);
  if (!rawProbeCode) return [];

  const cleanedProbes = normalizeProbeSyntax(rawProbeCode);
  const ctx = vm.createContext({
    structuredClone,
    assert: makeSandboxAssert(),
    console: { log() {}, warn() {}, error() {} },
  });

  try {
    vm.runInContext(cleanedProbes, ctx, { timeout: 250 });
  } catch {
    return [];
  }

  const parsed = [];
  for (const name of ['probe1', 'probe2', 'probe3']) {
    if (typeof ctx[name] === 'function') {
      parsed.push({ name, source: String(ctx[name]) });
    }
  }
  return parsed;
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
  const ctx = vm.createContext({
    structuredClone,
    assert: makeSandboxAssert(),
    console: { log() {}, warn() {}, error() {} },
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

// Offline-only post-hoc diagnostic against reference oracle (never called during live gate/repair):
export function classifyProbesAgainstOracle(taskId, probes) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  const byName = {};
  let trueCounterexamples = 0;
  let falseAlarmProbes = 0;

  for (const p of probes) {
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
      byName[p.name] = true;
      trueCounterexamples += 1;
    } catch {
      byName[p.name] = false;
      falseAlarmProbes += 1;
    }
  }

  return { byName, trueCounterexamples, falseAlarmProbes };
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
