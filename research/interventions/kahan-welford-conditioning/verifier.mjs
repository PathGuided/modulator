// Run only trusted fixtures here. Use external isolation for untrusted submissions.
// A node:vm context shares the host process.
// Compare numerical outputs with reference values and shift/scale checks.

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateNumericalCandidate(code, exportNames, verifierSource, timeoutMs = 800) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext({
    structuredClone,
  });

  const boot = `(function() {
    "use strict";
    const assert = {
      ok(v, m) { if (!v) throw new Error(m || "Assertion failed"); },
      equal(a, b, m) { if (a !== b && !Object.is(a, b)) throw new Error(m || ("Expected " + a + " === " + b)); },
      strictEqual(a, b, m) { if (a !== b && !Object.is(a, b)) throw new Error(m || ("Expected " + a + " === " + b)); }
    };
    const require = (mod) => {
      if (mod === "assert" || mod === "node:assert" || mod === "node:assert/strict") return assert;
      return {};
    };
    function assertFinite(val, label) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new Error("[NaNOrInfinity] " + label + " produced non-finite value: " + val);
      }
    }
    function assertClose(actual, expected, relTol, absTol, label) {
      assertFinite(actual, label);
      const diff = Math.abs(actual - expected);
      const bound = Math.max(absTol, relTol * Math.abs(expected));
      if (diff > bound) {
        const tag = diff > 0.01 * Math.max(1e-12, Math.abs(expected)) ? "[CatastrophicCancellation]" : "[PrecisionDrift]";
        throw new Error(tag + " " + label + ": got " + actual + ", expected " + expected + " (err=" + diff + " > " + bound + ")");
      }
    }
    ${clean}
    const __exports = {
      ${exportNames.map(n => `${n}: typeof ${n} !== "undefined" ? ${n} : undefined`).join(',\n      ')}
    };
    for (const [k, v] of Object.entries(__exports)) {
      if (typeof v !== "function") {
        throw new Error("[MissingExport] Missing exported function " + k);
      }
    }
    return (${verifierSource})(__exports, { assert, assertFinite, assertClose });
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
    if (msg.includes('[NaNOrInfinity]')) failureKind = 'nan_or_infinity';
    else if (msg.includes('[CatastrophicCancellation]')) failureKind = 'catastrophic_cancellation';
    else if (msg.includes('[PrecisionDrift]')) failureKind = 'precision_drift';
    return { pass: false, failureKind, detail: msg.slice(0, 120) };
  }
}
