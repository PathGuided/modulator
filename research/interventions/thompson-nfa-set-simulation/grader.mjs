import vm from 'node:vm';

export function sanitizeCandidateJs(code) {
  return String(code ?? '')
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*(?:const|let|var)\s+[^=]+=\s*require\(['"][^'"]+['"]\);?\s*$/gm, '')
    .replace(/\bexport\s+default\s+/g, '')
    .replace(/\bexport\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b|var\b)/g, '');
}

export function extractJsCode(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return null;
  const blocks = [...text.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)]
    .map(m => m[1].trim())
    .filter(Boolean);
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(blocks[i])) {
      return sanitizeCandidateJs(blocks[i]);
    }
  }
  if (blocks.length > 0) return sanitizeCandidateJs(blocks[blocks.length - 1]);
  const anyBlocks = [...text.matchAll(/```[ \t]*\r?\n([\s\S]*?)```/g)]
    .map(m => m[1].trim())
    .filter(Boolean);
  for (let i = anyBlocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(anyBlocks[i])) {
      return sanitizeCandidateJs(anyBlocks[i]);
    }
  }
  return null;
}

function isTimeoutOrInfiniteLoop(msg) {
  return /timed out|Maximum call stack size exceeded/i.test(msg);
}

/**
 * Evaluates a candidate matcher implementation inside a fresh single-realm
 * IIFE-isolated `vm.createContext({})` sandbox (`timeout: 350` ms):
 *  - Gate 1 (`[SemanticExactness]`): 80 positive & near-miss boundary vectors.
 *  - Gate 2 (`[AdversarialReDoSLinearityGate]`): 10 ambiguous non-matching suffix bombs.
 */
export function gradeMatcherCandidate(task, rawCode, timeoutMs = 350) {
  const code = sanitizeCandidateJs(rawCode);
  if (!code || !code.trim()) {
    return {
      pass: false,
      gate1Passed: 0,
      gate1Total: task.semanticCases.length,
      gate2Passed: 0,
      gate2Total: task.redosBombs.length,
      redosTimeout: false,
      primaryFault: 'invalid_extract',
      detail: 'Empty or unextractable JS block',
    };
  }

  // First verify compilation & exported entry function existence in isolated VM
  const checkCtx = vm.createContext({});
  try {
    const exists = vm.runInContext(
      `(function(){\n${code}\nreturn typeof ${task.entryFn} === 'function';\n})()`,
      checkCtx,
      { timeout: timeoutMs },
    );
    if (!exists) {
      return {
        pass: false,
        gate1Passed: 0,
        gate1Total: task.semanticCases.length,
        gate2Passed: 0,
        gate2Total: task.redosBombs.length,
        redosTimeout: false,
        primaryFault: 'runtime_throw',
        detail: `Missing function ${task.entryFn}`,
      };
    }
  } catch (err) {
    const msg = String(err?.message ?? err);
    const to = isTimeoutOrInfiniteLoop(msg);
    return {
      pass: false,
      gate1Passed: 0,
      gate1Total: task.semanticCases.length,
      gate2Passed: 0,
      gate2Total: task.redosBombs.length,
      redosTimeout: to,
      primaryFault: to ? 'redos_timeout' : 'runtime_throw',
      detail: msg.slice(0, 140),
    };
  }

  // Gate 1: SemanticExactness (80 cases in one single-realm VM batch with 350ms budget)
  const g1Payload = JSON.stringify(task.semanticCases);
  const g1Script = `(function() {
    ${code}
    const cases = ${g1Payload};
    let passed = 0;
    let firstFail = null;
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const got = Boolean(${task.entryFn}.apply(null, c.args));
      if (got === c.expected) {
        passed++;
      } else if (firstFail === null) {
        firstFail = 'case#' + i + '(' + (c.label || '') + '): expected ' + c.expected + ', got ' + got;
      }
    }
    return { passed, total: cases.length, firstFail };
  })()`;

  let g1;
  try {
    g1 = vm.runInContext(g1Script, vm.createContext({}), { timeout: timeoutMs });
  } catch (err) {
    const msg = String(err?.message ?? err);
    const to = isTimeoutOrInfiniteLoop(msg);
    return {
      pass: false,
      gate1Passed: 0,
      gate1Total: task.semanticCases.length,
      gate2Passed: 0,
      gate2Total: task.redosBombs.length,
      redosTimeout: to,
      primaryFault: to ? 'redos_timeout' : 'runtime_throw',
      detail: `Gate1 ${to ? 'timeout/loop' : 'throw'}: ${msg.slice(0, 120)}`,
    };
  }

  // Gate 2: AdversarialReDoSLinearityGate (10 adversarial suffix bombs, 350ms total budget)
  const g2Payload = JSON.stringify(task.redosBombs);
  const g2Script = `(function() {
    ${code}
    const bombs = ${g2Payload};
    let passed = 0;
    let firstFail = null;
    const t0 = Date.now();
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i];
      const got = Boolean(${task.entryFn}.apply(null, b.args));
      if (got === b.expected) {
        passed++;
      } else if (firstFail === null) {
        firstFail = 'bomb#' + i + '(' + (b.label || '') + '): expected ' + b.expected + ', got ' + got;
      }
    }
    return { passed, total: bombs.length, firstFail, elapsedMs: Date.now() - t0 };
  })()`;

  let g2;
  try {
    g2 = vm.runInContext(g2Script, vm.createContext({}), { timeout: timeoutMs });
  } catch (err) {
    const msg = String(err?.message ?? err);
    const to = isTimeoutOrInfiniteLoop(msg);
    return {
      pass: false,
      gate1Passed: g1.passed,
      gate1Total: g1.total,
      gate2Passed: 0,
      gate2Total: task.redosBombs.length,
      redosTimeout: to,
      primaryFault: to ? 'redos_timeout' : 'runtime_throw',
      detail: `Gate2 ${to ? 'ReDoS timeout' : 'throw'}: ${msg.slice(0, 120)}`,
    };
  }

  if (g1.passed === g1.total && g2.passed === g2.total) {
    return {
      pass: true,
      gate1Passed: g1.passed,
      gate1Total: g1.total,
      gate2Passed: g2.passed,
      gate2Total: g2.total,
      gate2Ms: g2.elapsedMs,
      redosTimeout: false,
      primaryFault: 'pass',
      detail: 'PASS',
    };
  }

  return {
    pass: false,
    gate1Passed: g1.passed,
    gate1Total: g1.total,
    gate2Passed: g2.passed,
    gate2Total: g2.total,
    gate2Ms: g2.elapsedMs,
    redosTimeout: false,
    primaryFault: 'semantic_mismatch',
    detail: g1.firstFail || g2.firstFail || 'Mismatch',
  };
}
