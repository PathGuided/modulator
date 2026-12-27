import vm from 'node:vm';

export function sanitizeCandidateJs(code) {
  return String(code ?? '')
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*(?:const|let|var)\s+[^=]+=\s*require\(['"][^'"]+['"]\);?\s*$/gm, '')
    .replace(/\bexport\s+default\s+/g, '')
    .replace(/\bexport\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b|var\b)/g, '');
}

export function extractJsCode(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return null;
  const blocks = [...text.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)]
    .map(m => m[1].trim())
    .filter(Boolean);
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(blocks[i])) {
      return sanitizeCandidateJs(blocks[i]);
    }
  }
  if (blocks.length > 0) return sanitizeCandidateJs(blocks[blocks.length - 1]);
  const anyBlocks = [...text.matchAll(/```[ \t]*\r?\n([\s\S]*?)```/g)]
    .map(m => m[1].trim())
    .filter(Boolean);
  for (let i = anyBlocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(anyBlocks[i])) {
      return sanitizeCandidateJs(anyBlocks[i]);
    }
  }
  return null;
}

/**
 * Evaluates a candidate GF(2) / quasigroup / Galois error-detection module
 * inside a fresh single-realm IIFE `vm.createContext({})` sandbox (`timeout: 1500` ms):
 *  - Gate 1 (`g1`): Standard Interoperability & Exact Check Vectors (including unsigned 32-bit bounds)
 *  - Gate 2 (`g2`): Algebraic Invariants (zero-byte prefix/suffix sensitivity, GF(2) linearity / chunk combine / rolling equivalence / transposition & burst detection)
 */
export function gradeGf2Candidate(task, rawCode, timeoutMs = 1500) {
  const code = sanitizeCandidateJs(rawCode);
  if (!code || !code.trim()) {
    return {
      pass: false,
      gates: { g1: false, g2: false },
      primaryFault: 'invalid_extract',
      detail: 'Empty or unextractable JS block',
    };
  }

  const gates = { g1: false, g2: false };
  const checks = [
    ['g1', task.gate1Script, 'check_vector_or_unsigned_mismatch'],
    ['g2', task.gate2Script, 'algebraic_or_error_detection_failure'],
  ];

  let firstFault = null;
  let firstDetail = null;

  for (const [gKey, gateBody, defaultFault] of checks) {
    const script = `(function() {
      ${code}
      if (typeof ${task.entryFn} !== 'function') {
        return { ok: false, fault: 'runtime_throw', reason: 'missing_entry_fn' };
      }
      ${gateBody}
    })()`;

    try {
      const res = vm.runInContext(script, vm.createContext({}), { timeout: timeoutMs });
      if (res && res.ok === true) {
        gates[gKey] = true;
      } else {
        if (!firstFault) {
          firstFault = res?.fault || defaultFault;
          firstDetail = `${gKey}: ${res?.reason || 'failed'}`;
        }
      }
    } catch (err) {
      const msg = String(err?.message ?? err).slice(0, 120);
      if (!firstFault) {
        firstFault = /timed out/i.test(msg) ? 'vm_timeout' : 'runtime_throw';
        firstDetail = `${gKey} throw: ${msg}`;
      }
    }
  }

  const pass = gates.g1 && gates.g2;
  return {
    pass,
    gates,
    primaryFault: pass ? 'pass' : (firstFault || 'unknown'),
    detail: pass ? 'PASS' : (firstDetail || 'Failed'),
  };
}
