// Blind Exact-Predicate & Degeneracy Computational-Geometry Verifier (verifier.mjs).
// Evaluates 2D computational-geometry modules inside a single-realm IIFE-isolated node:vm
// sandbox (timeout=400ms), distinguishing ray-through-vertex / horizontal-vertical boundary
// degeneracies, 10^8-coordinate IEEE-754 Float64 determinant cancellation (> 2^53), and
// hull / clipping / triangulation topological errors.

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateShewchukCandidate(code, fnName, verifierSource, timeoutMs = 400) {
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
    if (msg.includes('[RayOrBoundaryDegeneracy]')) {
      failureKind = 'ray_vertex_or_boundary_degeneracy';
    } else if (msg.includes('[LargeCoordCancellation]')) {
      failureKind = 'float64_determinant_cancellation';
    } else if (msg.includes('[HullOrTopology]')) {
      failureKind = 'hull_or_polygon_topology_mismatch';
    }
    return { pass: false, failureKind, detail: msg.slice(0, 150) };
  }
}
