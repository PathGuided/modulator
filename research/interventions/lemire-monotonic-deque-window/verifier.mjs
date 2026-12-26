// Blind Two-Gate Streaming Monotonic-Deque Verifier (verifier.mjs).
// Gate 1 checks exact step-by-step agreement across duplicate-plateau extrema, equal
// timestamps, and closed/half-open boundary edges; Gate 2 executes N = 45,000, W = 15,000
// worst-case queue-occupancy streams under a 350ms single-realm node:vm timeout where
// O(N*W) rescans and V8 Array.prototype.shift() (~1,300ms) deterministically time out
// while cursor-indexed Lemire deques finish in ~11ms.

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
