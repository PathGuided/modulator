// Exhaustive Cartesian Product-Space & SSA Phi-Totality Verifier (verifier.mjs).
// Evaluates discriminated-variant / multi-axis decision functions across 100% of cells
// in the finite discriminant product D_1 x D_2 x ... x D_k inside a single-realm
// IIFE-isolated node:vm sandbox (< 50ms per task).

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateExhaustiveMatrix(code, fnName, taskConfig, timeoutMs = 400) {
  const clean = stripModuleBoilerplate(code);
  const ctx = vm.createContext({ structuredClone });

  const boot = `(function() {
    "use strict";
    const require = () => ({});
    ${clean}
    if (typeof ${fnName} !== "function") {
      return { pass: false, failureKind: "runtime_or_api_error", cellsPassed: 0, cellsTotal: 0, detail: "Missing function ${fnName}" };
    }
    const oracle = (${taskConfig.oracleFnSource});
    const axes = ${JSON.stringify(taskConfig.axes)};
    const requiredKeys = ${JSON.stringify(taskConfig.requiredKeys)};
    const axisNames = Object.keys(axes);

    const cells = [];
    function buildCells(idx, cur) {
      if (idx === axisNames.length) {
        cells.push(Object.assign({}, cur));
        return;
      }
      const key = axisNames[idx];
      const vals = axes[key];
      for (let i = 0; i < vals.length; i++) {
        cur[key] = vals[i];
        buildCells(idx + 1, cur);
      }
    }
    buildCells(0, {});

    let cellsPassed = 0;
    let firstFailureKind = null;
    let firstDetail = null;

    for (let c = 0; c < cells.length; c++) {
      const inp = structuredClone(cells[c]);
      const exp = oracle(structuredClone(cells[c]));
      let got;
      try {
        got = ${fnName}(inp);
      } catch (err) {
        if (!firstFailureKind) {
          firstFailureKind = "uncovered_fallthrough_or_undefined";
          firstDetail = "Threw on " + JSON.stringify(cells[c]) + ": " + String(err && err.message || err);
        }
        continue;
      }
      if (!got || typeof got !== "object" || Array.isArray(got)) {
        if (!firstFailureKind) {
          firstFailureKind = "uncovered_fallthrough_or_undefined";
          firstDetail = "Returned non-object (" + String(got) + ") on " + JSON.stringify(cells[c]);
        }
        continue;
      }
      let schemaOk = true;
      for (let k = 0; k < requiredKeys.length; k++) {
        const key = requiredKeys[k];
        if (!(key in got) || got[key] === undefined) {
          schemaOk = false;
          if (!firstFailureKind) {
            firstFailureKind = "partial_phi_schema";
            firstDetail = "Missing/undefined field '" + key + "' on " + JSON.stringify(cells[c]);
          }
          break;
        }
      }
      if (!schemaOk) continue;

      let valueOk = true;
      for (let k = 0; k < requiredKeys.length; k++) {
        const key = requiredKeys[k];
        if (JSON.stringify(got[key]) !== JSON.stringify(exp[key])) {
          valueOk = false;
          if (!firstFailureKind) {
            firstFailureKind = "shadowed_override_or_clause_mismatch";
            firstDetail = "Cell " + JSON.stringify(cells[c]) + " field '" + key + "': got " + JSON.stringify(got[key]) + ", expected " + JSON.stringify(exp[key]);
          }
          break;
        }
      }
      if (valueOk) cellsPassed += 1;
    }

    const pass = cellsPassed === cells.length;
    return {
      pass,
      failureKind: pass ? null : firstFailureKind,
      cellsPassed,
      cellsTotal: cells.length,
      detail: pass ? "ok" : firstDetail.slice(0, 140),
    };
  })();`;

  try {
    return vm.runInContext(boot, ctx, { timeout: timeoutMs });
  } catch (err) {
    return {
      pass: false,
      failureKind: 'runtime_or_api_error',
      cellsPassed: 0,
      cellsTotal: 0,
      detail: String(err?.message ?? err).slice(0, 140),
    };
  }
}
