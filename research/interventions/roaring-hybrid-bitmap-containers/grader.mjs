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
 * Evaluates a Roaring 32-bit hybrid bitmap candidate across 3 blind gates
 * inside an isolated single-realm IIFE `vm.createContext({})` sandbox (`timeout: 1500` ms):
 *  - Gate 1 (`g1`): Unsigned32BitExactness & Bit31RankSelect (0..4294967295, >= 2^31 coercion, bit-31 rank mask)
 *  - Gate 2 (`g2`): SparseAndStride2DenseHybridCompression (800 sparse IDs <= 2,200B & 100k stride-2 IDs <= 36864B)
 *  - Gate 3 (`g3`): Binary set algebra, ContainerDemotion & EmptyChunkPruning (100k -> 15 IDs shrinks <= 128B; 0 IDs -> 0B)
 */
export function gradeRoaringBitmapCandidate(task, rawCode, timeoutMs = 1500) {
  const code = sanitizeCandidateJs(rawCode);
  if (!code || !code.trim()) {
    return {
      pass: false,
      gates: { g1: false, g2: false, g3: false },
      primaryFault: 'invalid_extract',
      detail: 'Empty or unextractable JS block',
    };
  }

  const gates = { g1: false, g2: false, g3: false };
  const checks = [
    ['g1', task.gate1Script, 'unsigned_u32_or_bit31_rank_select_bug'],
    ['g2', task.gate2Script, 'hybrid_container_memory_violation'],
    ['g3', task.gate3Script, 'missing_demotion_or_empty_chunk_leak'],
  ];

  let firstFault = null;
  let firstDetail = null;

  for (const [gKey, gateBody, defaultFault] of checks) {
    const script = `(function() {
      const __candFn = (function() {
        ${code}
        return typeof ${task.entryFn} === 'function' ? ${task.entryFn} : null;
      })();
      if (typeof __candFn !== 'function') {
        return { ok: false, fault: 'runtime_throw', reason: 'missing_entry_fn' };
      }
      ${gateBody}
    })()`;

    try {
      const res = vm.runInContext(script, vm.createContext({}), { timeout: timeoutMs });
      if (res && res.ok === true) {
        gates[gKey] = true;
      } else if (!firstFault) {
        firstFault = res?.fault || defaultFault;
        firstDetail = `${gKey}: ${res?.reason || 'failed'}`;
      }
    } catch (err) {
      const msg = String(err?.message ?? err).slice(0, 120);
      if (!firstFault) {
        if (/timed out/i.test(msg)) {
          firstFault = 'vm_timeout';
        } else {
          firstFault = 'runtime_throw';
        }
        firstDetail = `${gKey} throw: ${msg}`;
      }
    }
  }

  const pass = gates.g1 && gates.g2 && gates.g3;
  return {
    pass,
    gates,
    primaryFault: pass ? 'pass' : (firstFault || 'unknown'),
    detail: pass ? 'PASS' : (firstDetail || 'Failed'),
  };
}
