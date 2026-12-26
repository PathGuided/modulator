// Blind Axiom + Unique Proposer-Optimal Deferred-Acceptance Verifier (verifier.mjs).
// Evaluates many-to-one constrained stable matching submissions inside a single-realm
// IIFE-isolated node:vm sandbox (< 50ms per task), distinguishing Individual Rationality
// violations, Quota/Roster violations, Blocking-Pair Instability, and Non-Proposer-Optimal
// stable equilibria (e.g., receptor-proposing DA on multi-equilibrium preference cycles).

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateStableMatchingCandidate(code, fnName, verifierSource, timeoutMs = 450) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext({ structuredClone });

  const boot = `(function() {
    "use strict";
    const require = () => ({});
    ${clean}
    if (typeof ${fnName} !== "function") {
      throw new Error("[RuntimeOrApi] Missing function ${fnName}");
    }
    return (${verifierSource})(${fnName});
  })();`;

  try {
    vm.runInContext(boot, ctx, { timeout: timeoutMs });
    return { pass: true, failureKind: null, detail: 'ok' };
  } catch (err) {
    const msg = String(err?.message ?? err);
    let failureKind = 'runtime_or_api_error';
    if (msg.includes('[EligibilityOrIR]')) failureKind = 'individual_rationality_or_eligibility';
    else if (msg.includes('[QuotaOrShape]')) failureKind = 'quota_or_schema_violation';
    else if (msg.includes('[BlockingPair]')) failureKind = 'blocking_pair_instability';
    else if (msg.includes('[NotProposerOptimal]')) failureKind = 'non_proposer_optimal_equilibrium';
    return { pass: false, failureKind, detail: msg.slice(0, 150) };
  }
}
