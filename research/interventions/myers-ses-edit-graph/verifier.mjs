import vm from 'node:vm';

/**
 * Classifies Myers O((N+M)D) Shortest-Edit-Script failure modes (timeout = 1500ms):
 *  - VM timeout / heap blowup (`timed out`) -> `quadratic_dp_timeout_or_oom`
 *  - `[NonMinimalSesGreedyTrap]`            -> `non_minimal_greedy_edit_script`
 *  - `[RoundtripReplayMismatch]`            -> `edit_script_backtrack_replay_bug`
 *  - Any other runtime / syntax error       -> `runtime_or_api_error`
 */
export function runMyersVerifier(code, fnName, verifierSource, timeout = 1500) {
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
      return { pass: false, failureKind: 'quadratic_dp_timeout_or_oom', detail: msg };
    }
    if (msg.includes('[NonMinimalSesGreedyTrap]')) {
      return { pass: false, failureKind: 'non_minimal_greedy_edit_script', detail: msg };
    }
    if (msg.includes('[RoundtripReplayMismatch]')) {
      return { pass: false, failureKind: 'edit_script_backtrack_replay_bug', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
