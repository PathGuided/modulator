import vm from 'node:vm';

/**
 * Classifies Gotoh (1982) 3-state affine-gap alignment failure modes (timeout = 1500ms):
 *  - VM timeout (`timed out` from O(N^2 M) gap scans or unbanded O(NM))   -> `cubic_gap_scan_timeout`
 *  - `[BellmanCrossoverOrSuboptimalScore]`                                -> `bellman_crossover_or_suboptimal_score`
 *  - `[StateJumpingTracebackMismatch]`                                    -> `state_jumping_traceback_mismatch`
 *  - `[SequenceReconstructionOrBandViolation]`                            -> `sequence_reconstruction_or_band_violation`
 *  - Any other runtime / syntax error                                     -> `runtime_or_api_error`
 */
export function runGotohVerifier(code, fnName, verifierSource, timeout = 1500) {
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
      return { pass: false, failureKind: 'cubic_gap_scan_timeout', detail: msg };
    }
    if (msg.includes('[BellmanCrossoverOrSuboptimalScore]')) {
      return { pass: false, failureKind: 'bellman_crossover_or_suboptimal_score', detail: msg };
    }
    if (msg.includes('[StateJumpingTracebackMismatch]')) {
      return { pass: false, failureKind: 'state_jumping_traceback_mismatch', detail: msg };
    }
    if (msg.includes('[SequenceReconstructionOrBandViolation]')) {
      return { pass: false, failureKind: 'sequence_reconstruction_or_band_violation', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
