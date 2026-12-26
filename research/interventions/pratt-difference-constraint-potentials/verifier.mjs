import vm from 'node:vm';

/**
 * Classifies Pratt difference-constraint failure modes deterministically:
 *  - `[FalseInfeasibleOnValidWindowCycle]` -> `false_infeasible_on_valid_cycle`
 *  - `[MissedContradictoryNegativeCycle]`  -> `missed_contradictory_negative_cycle`
 *  - `[InequalityOrOptimumViolation]`      -> `inequality_or_optimum_violation`
 *  - Any VM error / syntax / timeout       -> `runtime_or_api_error`
 */
export function runPrattVerifier(code, fnName, verifierSource, timeout = 400) {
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
    if (msg.includes('[FalseInfeasibleOnValidWindowCycle]')) {
      return { pass: false, failureKind: 'false_infeasible_on_valid_cycle', detail: msg };
    }
    if (msg.includes('[MissedContradictoryNegativeCycle]')) {
      return { pass: false, failureKind: 'missed_contradictory_negative_cycle', detail: msg };
    }
    if (msg.includes('[InequalityOrOptimumViolation]')) {
      return { pass: false, failureKind: 'inequality_or_optimum_violation', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
