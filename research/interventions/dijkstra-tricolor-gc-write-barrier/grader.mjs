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
 * Evaluates an incremental GC / ephemeron-reachability candidate across 4 blind gates
 * inside an isolated single-realm IIFE `vm.createContext({})` sandbox (`timeout: 1500` ms):
 *  - Gate 1 (`g1`): IncrementalBoundedWork & DetachedCycleReclamation
 *  - Gate 2 (`g2`): DijkstraBlackToWhiteWriteBarrier (interleaved reference move mid-mark)
 *  - Gate 3 (`g3`): MidCycleAllocationSurvival (new objects allocated during MARK/SWEEP)
 *  - Gate 4 (`g4`): HayesEphemeronFixedPoint (chained ephemeron liveness + self-cycle reclamation)
 */
export function gradeTricolorGcCandidate(task, rawCode, timeoutMs = 1500) {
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
  const checks = [
    ['g1', task.gate1Script, 'cycle_or_incremental_failure'],
    ['g2', task.gate2Script, 'black_to_white_lost_object'],
    ['g3', task.gate3Script, 'mid_cycle_alloc_premature_sweep'],
    ['g4', task.gate4Script, 'ephemeron_liveness_or_leak'],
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
      } else if (!firstFault) {
        firstFault = res?.fault || defaultFault;
        firstDetail = `${gKey}: ${res?.reason || 'failed'}`;
      }
    } catch (err) {
      const msg = String(err?.message ?? err).slice(0, 120);
      if (!firstFault) {
        firstFault = /timed out/i.test(msg) ? 'vm_timeout_infinite_gc_loop' : 'runtime_throw';
        firstDetail = `${gKey} throw: ${msg}`;
      }
    }
  }

  const pass = gates.g1 && gates.g2 && gates.g3 && gates.g4;
  return {
    pass,
    gates,
    primaryFault: pass ? 'pass' : (firstFault || 'unknown'),
    detail: pass ? 'PASS' : (firstDetail || 'Failed'),
  };
}
