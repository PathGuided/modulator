// Run trusted fixtures here. Untrusted submissions need external isolation
// because node:vm shares the host process.
// Check boundary cases and then timed workloads. Timeout alone cannot
// distinguish repeated scans from queue shifts or other slow operations.

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateLemireCandidate(code, fnName, verifierSource, timeoutMs = 350) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext();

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
    // A top-level return inside the wrapper could skip all checks.
    new vm.Script(clean);
    if (vm.runInContext(boot, ctx, { timeout: timeoutMs }) !== true) {
      throw new Error('Verifier did not confirm a pass');
    }
    return { pass: true, failureKind: null, detail: 'ok' };
  } catch (err) {
    const msg = String(err?.message ?? err);
    let failureKind = 'runtime_or_api_error';
    if (err?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(msg)) {
      failureKind = 'quadratic_shift_or_rescan_timeout';
    } else if (msg.includes('[DuplicateOrBoundary]')) {
      failureKind = 'duplicate_tie_or_boundary_off_by_one';
    } else if (msg.includes('[ScaleValueMismatch]')) {
      failureKind = 'scale_stream_value_mismatch';
    }
    return { pass: false, failureKind, detail: msg.slice(0, 150) };
  }
}
