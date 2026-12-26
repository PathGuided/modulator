import vm from 'node:vm';

/**
 * Classifies Fenwick order-statistic / dynamic prefix-inversion failure modes:
 *  - VM timeout (`timed out`)                 -> `linear_scan_or_zero_index_timeout`
 *  - `[ZeroBucketPlateauOrIndexZeroBug]`      -> `zero_plateau_or_boundary_inversion_bug`
 *  - `[PartialBucketOrRankValueMismatch]`     -> `partial_bucket_or_rank_mismatch`
 *  - Any other runtime / syntax error         -> `runtime_or_api_error`
 */
export function runFenwickVerifier(code, fnName, verifierSource, timeout = 350) {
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
    if (/timed out/i.test(msg)) {
      return { pass: false, failureKind: 'linear_scan_or_zero_index_timeout', detail: msg };
    }
    if (msg.includes('[ZeroBucketPlateauOrIndexZeroBug]')) {
      return { pass: false, failureKind: 'zero_plateau_or_boundary_inversion_bug', detail: msg };
    }
    if (msg.includes('[PartialBucketOrRankValueMismatch]')) {
      return { pass: false, failureKind: 'partial_bucket_or_rank_mismatch', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
