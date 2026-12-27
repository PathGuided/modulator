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
 * Evaluates a Kalman state-estimation & outlier-fusion candidate across 4 blind gates
 * inside an isolated single-realm IIFE `vm.createContext({})` sandbox (`timeout: 1500` ms):
 *  - Gate 1 (`g1`): JosephPsdSymmetry & HighConditionShock (P ~ 1e8..1e12 -> R = 1e-12 -> follow-up)
 *  - Gate 2 (`g2`): MahalanobisOutlierRejection & PostDropoutRecovery
 *  - Gate 3 (`g3`): AsynchronousMultiChannelFusionAccuracy
 *  - Gate 4 (`g4`): Streaming20kThroughputGate (20,000 events within <= 900ms)
 */
export function gradeKalmanJosephCandidate(task, rawCode, timeoutMs = 1500) {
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
    ['g1', task.gate1Script, 'non_psd_or_asymmetric_cov'],
    ['g2', task.gate2Script, 'outlier_or_dropout_gate_bug'],
    ['g3', task.gate3Script, 'fusion_dynamics_mismatch'],
    ['g4', task.gate4Script, 'streaming_20k_timeout_or_drift'],
  ];

  let firstFault = null;
  let firstDetail = null;

  for (const [gKey, gateBody, defaultFault] of checks) {
    const script = `(function() {
      const __candFactory = (function() {
        ${code}
        return typeof ${task.entryFn} === 'function' ? ${task.entryFn} : null;
      })();
      if (typeof __candFactory !== 'function') {
        return { ok: false, fault: 'runtime_throw', reason: 'missing_entry_fn' };
      }
      const __refFactory = (function() {
        ${task.oracleCode}
        return ${task.entryFn};
      })();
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
          firstFault = gKey === 'g4' ? 'streaming_20k_timeout_or_drift' : 'vm_timeout';
        } else {
          firstFault = 'runtime_throw';
        }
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
