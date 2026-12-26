// Run only trusted fixtures here. Use external isolation for untrusted submissions.
// A node:vm context shares the host process.
// Each schedule merges four snapshots in one of 24 orders and replays a stale
// snapshot. The cart and quota tasks also check self-merges.

import vm from 'node:vm';

export const ALL_24_PERMUTATIONS = [
  [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
  [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
  [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
  [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
];

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateCrdtCandidate(code, fnName, verifierSource, timeoutMs = 500) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext({
    structuredClone,
  });

  const boot = `(function() {
    "use strict";
    const assert = {
      ok(v, m) { if (!v) throw new Error(m || "Assertion failed"); },
      equal(a, b, m) { if (a !== b && !Object.is(a, b)) throw new Error(m || ("Expected " + JSON.stringify(a) + " === " + JSON.stringify(b))); },
      strictEqual(a, b, m) { if (a !== b && !Object.is(a, b)) throw new Error(m || ("Expected " + JSON.stringify(a) + " === " + JSON.stringify(b))); },
      deepEqual(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m || ("Expected " + JSON.stringify(a) + " deepEqual " + JSON.stringify(b))); },
      deepStrictEqual(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m || ("Expected " + JSON.stringify(a) + " deepEqual " + JSON.stringify(b))); }
    };
    const require = (mod) => {
      if (mod === "assert" || mod === "node:assert" || mod === "node:assert/strict") return assert;
      return {};
    };
    const PERMS_24 = ${JSON.stringify(ALL_24_PERMUTATIONS)};
    const cloneJson = (x) => JSON.parse(JSON.stringify(x));
    ${clean}
    if (typeof ${fnName} !== "function") {
      throw new Error("[MissingExport] Missing factory function ${fnName}");
    }
    return (${verifierSource})(${fnName}, { assert, PERMS_24, cloneJson });
  })();`;

  try {
    // A top-level return is legal inside the wrapper and would skip the verifier.
    new vm.Script(clean);
    if (vm.runInContext(boot, ctx, { timeout: timeoutMs }) !== true) {
      throw new Error('Verifier did not confirm a pass');
    }
    return { pass: true, failureKind: null, detail: 'ok' };
  } catch (err) {
    const msg = String(err?.message ?? err);
    let failureKind = 'runtime_or_api_error';
    if (msg.includes('[SingleReplica]')) failureKind = 'single_replica_bug';
    else if (msg.includes('[Idempotence]')) failureKind = 'non_idempotent_merge';
    else if (msg.includes('[Commutativity]')) failureKind = 'order_dependent_divergence';
    else if (msg.includes('[ZombieResurrection]')) failureKind = 'zombie_resurrection';
    else if (msg.includes('[ConcurrentAddWins]')) failureKind = 'add_wins_violation';
    else if (msg.includes('[TieBreakOrIsolation]')) failureKind = 'tiebreak_or_field_clobber';
    else if (msg.includes('[CounterDrift]')) failureKind = 'counter_double_count';
    return { pass: false, failureKind, detail: msg.slice(0, 120) };
  }
}
