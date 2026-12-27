import vm from 'node:vm';

/**
 * Classifies Iterative Binary-Lifting LCA & Path-Monoid failure modes (timeout = 1500ms):
 *  - Recursive DFS V8 stack overflow (`Maximum call stack size exceeded`) -> `call_stack_overflow_on_deep_tree`
 *  - VM timeout (`timed out`)                                             -> `linear_climb_or_reroot_timeout`
 *  - `[PathMonoidOrLcaOffByOne]`                                          -> `path_monoid_or_lca_off_by_one`
 *  - `[RerootedOrSteinerIdentityBug]`                                     -> `rerooted_or_steiner_identity_bug`
 *  - Any other runtime / syntax error                                     -> `runtime_or_api_error`
 */
export function runLcaVerifier(code, fnName, verifierSource, timeout = 1500) {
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
    if (/Maximum call stack size exceeded/i.test(msg) || msg.includes('[CallStackOverflowOnDeepTree]')) {
      return { pass: false, failureKind: 'call_stack_overflow_on_deep_tree', detail: msg };
    }
    if (/timed out/i.test(msg)) {
      return { pass: false, failureKind: 'linear_climb_or_reroot_timeout', detail: msg };
    }
    if (msg.includes('[PathMonoidOrLcaOffByOne]')) {
      return { pass: false, failureKind: 'path_monoid_or_lca_off_by_one', detail: msg };
    }
    if (msg.includes('[RerootedOrSteinerIdentityBug]')) {
      return { pass: false, failureKind: 'rerooted_or_steiner_identity_bug', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
