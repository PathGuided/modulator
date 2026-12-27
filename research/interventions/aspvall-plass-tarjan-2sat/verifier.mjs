import vm from 'node:vm';

/**
 * Classifies Aspvall-Plass-Tarjan 2-SAT & Sinz atMostOne failure modes (timeout = 1500ms):
 *  - Recursive SCC V8 stack overflow (`Maximum call stack size exceeded`) -> `call_stack_overflow_on_implication_chain`
 *  - VM timeout (`timed out` from O(k^2) mutex or backtracking)           -> `quadratic_mutex_or_backtrack_timeout`
 *  - `[FalseSatisfiabilityOrOptimumVerdict]`                              -> `false_satisfiability_or_optimum_verdict`
 *  - `[SccPolarityOrConstraintViolation]`                                 -> `scc_polarity_or_constraint_violation`
 *  - Any other runtime / syntax error                                     -> `runtime_or_api_error`
 */
export function runTwoSatVerifier(code, fnName, verifierSource, timeout = 1500) {
  if (typeof code !== 'string' || !code.trim()) {
    return { pass: false, failureKind: 'runtime_or_api_error', detail: 'Empty submission code' };
  }
  try {
    new vm.Script(code);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'runtime_or_api_error',
      detail: `SyntaxError: ${err && err.message ? err.message : String(err)}`,
    };
  }

  const wrapped = `(function() {\n${code}\n;\nif (typeof ${fnName} !== 'function') {\n  throw new Error('[RuntimeError] Expected function ${fnName} to be defined');\n}\nreturn (${verifierSource})(${fnName});\n})()`;

  const ctx = vm.createContext({
    structuredClone,
    TextEncoder,
    TextDecoder,
  });

  try {
    vm.runInContext(wrapped, ctx, { timeout });
    return { pass: true, failureKind: null, detail: null };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/Maximum call stack size exceeded/i.test(msg) || msg.includes('[CallStackOverflowOnImplicationChain]')) {
      return { pass: false, failureKind: 'call_stack_overflow_on_implication_chain', detail: msg };
    }
    if (/timed out/i.test(msg)) {
      return { pass: false, failureKind: 'quadratic_mutex_or_backtrack_timeout', detail: msg };
    }
    if (msg.includes('[FalseSatisfiabilityOrOptimumVerdict]')) {
      return { pass: false, failureKind: 'false_satisfiability_or_optimum_verdict', detail: msg };
    }
    if (msg.includes('[SccPolarityOrConstraintViolation]')) {
      return { pass: false, failureKind: 'scc_polarity_or_constraint_violation', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
