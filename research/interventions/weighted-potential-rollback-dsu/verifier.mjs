import vm from 'node:vm';

/**
 * Classifies Weighted Potential + Checkpoint Rollback DSU failure modes (timeout = 1500ms):
 *  - VM timeout (`timed out`)                    -> `unbalanced_chain_or_copy_timeout`
 *  - `[PathCompressionRollbackCorruption]`       -> `path_compression_rollback_corruption`
 *  - `[NonRootPotentialSpliceBug]`               -> `non_root_potential_splice_bug`
 *  - `[ComponentAggregateOrConflictRollbackBug]` -> `aggregate_or_conflict_rollback_bug`
 *  - Any other runtime / syntax error            -> `runtime_or_api_error`
 */
export function runDsuVerifier(code, fnName, verifierSource, timeout = 1500) {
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
      return { pass: false, failureKind: 'unbalanced_chain_or_copy_timeout', detail: msg };
    }
    if (msg.includes('[PathCompressionRollbackCorruption]')) {
      return { pass: false, failureKind: 'path_compression_rollback_corruption', detail: msg };
    }
    if (msg.includes('[NonRootPotentialSpliceBug]')) {
      return { pass: false, failureKind: 'non_root_potential_splice_bug', detail: msg };
    }
    if (msg.includes('[ComponentAggregateOrConflictRollbackBug]')) {
      return { pass: false, failureKind: 'aggregate_or_conflict_rollback_bug', detail: msg };
    }
    return { pass: false, failureKind: 'runtime_or_api_error', detail: msg };
  }
}
