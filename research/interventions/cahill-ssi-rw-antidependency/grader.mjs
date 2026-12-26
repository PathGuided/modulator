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
 * Evaluates a candidate transactional MVCC store across 4 blind gates inside
 * an isolated single-realm IIFE `vm.createContext({})` sandbox (`timeout: 450` ms):
 *  - Gate 1: SnapshotIsolation & OwnWriteForwarding
 *  - Gate 2: DisjointKeyWriteSkewRejection (existing + absent point-read rw cycles)
 *  - Gate 3: PredicatePhantomSkewRejection (range/filter/graph predicate rw conflicts)
 *  - Gate 4: TrueConcurrencyNonInterference (cross-partition & intra-partition non-conflicting commits)
 */
export function gradeSsiCandidate(task, rawCode, timeoutMs = 450) {
  const code = sanitizeCandidateJs(rawCode);
  if (!code || !code.trim()) {
    return {
      pass: false,
      gates: { g1: false, g2: false, g3: false, g4: false },
      primaryFault: 'invalid_extract',
      detail: 'Empty or unextractable JS block',
    };
  }

  const gates = { g1: false, g2: false, g3: false, g4: false };
  const gateDefs = [
    ['g1', task.gate1Script, 'snapshot_or_forwarding'],
    ['g2', task.gate2Script, 'write_skew_escaped'],
    ['g3', task.gate3Script, 'phantom_skew_escaped'],
    ['g4', task.gate4Script, 'false_abort_coarse_lock'],
  ];

  let firstFault = null;
  let firstDetail = null;

  for (const [gKey, gateBody, faultCode] of gateDefs) {
    const fullScript = `(function() {
      function structuralEqual(a, b) {
        if (a === b) return true;
        if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
        if (Array.isArray(a) !== Array.isArray(b)) return false;
        if (Array.isArray(a)) {
          if (a.length !== b.length) return false;
          for (let i = 0; i < a.length; i++) if (!structuralEqual(a[i], b[i])) return false;
          return true;
        }
        const ka = Object.keys(a).sort();
        const kb = Object.keys(b).sort();
        if (ka.length !== kb.length) return false;
        for (let i = 0; i < ka.length; i++) {
          if (ka[i] !== kb[i] || !structuralEqual(a[ka[i]], b[kb[i]])) return false;
        }
        return true;
      }
      ${code}
      if (typeof ${task.entryFn} !== 'function') {
        return { ok: false, reason: 'missing_entry_fn' };
      }
      ${gateBody}
    })()`;

    try {
      const res = vm.runInContext(fullScript, vm.createContext({}), { timeout: timeoutMs });
      if (res && res.ok === true) {
        gates[gKey] = true;
      } else {
        const reason = res?.reason || 'failed';
        if (!firstFault) {
          firstFault = reason === 'missing_entry_fn' ? 'runtime_throw' : faultCode;
          firstDetail = `${gKey}: ${reason}`;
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

  const pass = gates.g1 && gates.g2 && gates.g3 && gates.g4;
  return {
    pass,
    gates,
    primaryFault: pass ? 'pass' : (firstFault || 'unknown'),
    detail: pass ? 'PASS' : (firstDetail || 'Gate failed'),
  };
}
