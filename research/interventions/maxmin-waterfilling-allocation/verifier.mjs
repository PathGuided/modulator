// Blind Axiom + Exact Multi-Wave Progressive Water-Filling Verifier (verifier.mjs).
// Evaluates constrained fair-allocation & rationing functions inside a single-realm
// IIFE-isolated node:vm sandbox (< 50ms per task), checking conservation, floor/ceiling/group
// feasibility, resource monotonicity (S' > S => x'_i >= x_i), and exact multi-wave cascade results.

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

// Pass the comparator into the verifier so it runs inside the same timed context.
function sameAllocation(actual, expected) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length &&
    keys.every(id => Object.hasOwn(actual, id) && actual[id] === expected[id]);
}

export function evaluateWaterfillingCandidate(code, fnName, verifierSource, timeoutMs = 500) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext({ structuredClone });

  const boot = `(function() {
    "use strict";
    const require = () => ({});
    ${clean}
    if (typeof ${fnName} !== "function") {
      throw new Error("[RuntimeOrApi] Missing function ${fnName}");
    }
    return (${verifierSource})(${fnName}, ${sameAllocation});
  })();`;

  try {
    vm.runInContext(boot, ctx, { timeout: timeoutMs });
    return { pass: true, failureKind: null, detail: 'ok' };
  } catch (err) {
    const msg = String(err?.message ?? err);
    let failureKind = 'runtime_or_api_error';
    if (msg.includes('[StrandedSupply]')) failureKind = 'stranded_supply_conservation';
    else if (msg.includes('[CapOrFloorViolation]')) failureKind = 'cap_or_floor_violation';
    else if (msg.includes('[Monotonicity]')) failureKind = 'monotonicity_violation';
    else if (msg.includes('[WaterLevelOrTie]')) failureKind = 'waterlevel_or_tiebreak_mismatch';
    return { pass: false, failureKind, detail: msg.slice(0, 140) };
  }
}
