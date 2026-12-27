import vm from 'node:vm';

/**
 * Classifies Pool-Adjacent-Violators (PAVA) isotonic regression failure modes (timeout = 1500ms):
 *  - VM timeout (`timed out`)                 -> `quadratic_pass_or_scan_timeout`
 *  - `[MyopicClampingOrL2Suboptimal]`         -> `myopic_clamping_or_l2_suboptimal`
 *  - `[TiedCovariateOrPythagoreanSseBug]`     -> `tied_covariate_or_pythagorean_sse_bug`
 *  - `[MonotonicityOrInterpolationViolation]` -> `monotonicity_or_interpolation_violation`
 *  - Any other runtime / syntax error         -> `runtime_or_api_error`
 */
export function runPavaVerifier(code, fnName, verifierSource, timeout = 1500) {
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

  // Construct the comparison inside the submission's VM realm.
  const near = '(actual, expected, tolerance = 1e-6) => Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance';
  const wrapped = `(function() {\n${code}\n;\nif (typeof ${fnName} !== 'function') {\n  throw new Error('[RuntimeError] Expected function ${fnName} to be defined');\n}\nreturn (${verifierSource})(${fnName}, ${near});\n})()`;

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
    if (/timed out/i.test(msg)) {
      return { pass: false, failureKind: 'quadratic_pass_or_scan_timeout', detail: msg };
    }
    if (msg.includes('[MyopicClampingOrL2Suboptimal]')) {
      return { pass: false, failureKind: 'myopic_clamping_or_l2_suboptimal', detail: msg };
    }
    if (msg.includes('[TiedCovariateOrPythagoreanSseBug]')) {
      return { pass: false, failureKind: 'tied_covariate_or_pythagorean_sse_bug', detail: msg };
    }
    if (msg.includes('[MonotonicityOrInterpolationViolation]')) {
      return { pass: false, failureKind: 'monotonicity_or_interpolation_violation', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
