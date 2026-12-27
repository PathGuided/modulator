import inspector from 'node:inspector';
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

let scriptSeq = 1;

/**
 * Evaluates a candidate cryptographic/security primitive inside an isolated single-realm
 * `vm.createContext({})` sandbox (`timeout: 1500` ms) with zero wall-clock jitter:
 *  - Gate 1 (`g1`): FunctionalExactness across positive & adversarial negative vectors.
 *  - Gate 2 (`g2`): ConstantTimeSideChannelInvariance combining:
 *      (a) VM `Proxy` byte/limb/field memory-access & injected-primitive call traces,
 *      (b) Error-oracle output indistinguishability across reject causes, and
 *      (c) Synchronous V8 `Profiler.takePreciseCoverage` basic-block execution-count invariance
 *          across secret-varying equivalence groups.
 */
export function gradeKocherCandidate(task, rawCode, timeoutMs = 1500) {
  const code = sanitizeCandidateJs(rawCode);
  if (!code || !code.trim()) {
    return {
      pass: false,
      gates: { g1: false, g2: false },
      primaryFault: 'invalid_extract',
      detail: 'Empty or unextractable JS block',
    };
  }

  // Gate 1: FunctionalExactness
  const g1Script = `(function() {
    function structuralEqual(a, b) {
      if (a === b) return true;
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
      if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
      }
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
      return { ok: false, fault: 'runtime_throw', reason: 'missing_entry_fn' };
    }
    ${task.gate1Script}
  })()`;

  try {
    const g1 = vm.runInContext(g1Script, vm.createContext({}), { timeout: timeoutMs });
    if (!g1 || g1.ok !== true) {
      return {
        pass: false,
        gates: { g1: false, g2: false },
        primaryFault: g1?.fault || 'functional_mismatch',
        detail: `g1: ${g1?.reason || 'failed'}`,
      };
    }
  } catch (err) {
    const msg = String(err?.message ?? err).slice(0, 120);
    return {
      pass: false,
      gates: { g1: false, g2: false },
      primaryFault: /timed out/i.test(msg) ? 'vm_timeout' : 'runtime_throw',
      detail: `g1 throw: ${msg}`,
    };
  }

  // Gate 2: Deterministic Memory/Op Trace + V8 Basic-Block Execution-Count Invariance
  const candUrl = `cand://kocher_${task.id}_${scriptSeq++}.js`;
  const session = new inspector.Session();
  session.connect();
  try {
    session.post('Profiler.enable', () => {});
    session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true }, () => {});

    const ctx = vm.createContext({});
    // Compile ONLY the candidate code under `candUrl` so V8 precise coverage isolates candidate blocks cleanly!
    vm.runInContext(`${code}\nglobalThis.__candEntry = ${task.entryFn};`, ctx, {
      filename: candUrl,
      timeout: timeoutMs,
    });

    // Compile the task's probe harness under a separate URL so harness setup branches are excluded from `candUrl`!
    const harness = vm.runInContext(
      `(function(entryFn) {
        function traceTypedArray(tag, arr, log) {
          return new Proxy(arr, {
            get(target, prop) {
              if (prop === 'length' || prop === 'byteLength') return target[prop];
              if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) {
                log.push(tag + ':R' + prop);
                return target[Number(prop)];
              }
              const v = target[prop];
              return typeof v === 'function' ? v.bind(target) : v;
            },
            set(target, prop, value) {
              if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) {
                log.push(tag + ':W' + prop);
                target[Number(prop)] = value;
                return true;
              }
              target[prop] = value;
              return true;
            },
          });
        }
        function traceObjectProps(tag, obj, trackedKeys, log) {
          const keySet = new Set(trackedKeys);
          return new Proxy(obj, {
            get(target, prop) {
              if (typeof prop === 'string' && keySet.has(prop)) {
                log.push(tag + ':P_' + prop);
              }
              return target[prop];
            },
            set(target, prop, val) {
              if (typeof prop === 'string' && keySet.has(prop)) {
                log.push(tag + ':S_' + prop);
              }
              target[prop] = val;
              return true;
            },
          });
        }
        ${task.gate2HarnessScript}
      })(globalThis.__candEntry)`,
      ctx,
      { filename: `harness://${task.id}.js`, timeout: timeoutMs },
    );

    if (harness.staticCheck) {
      const st = harness.staticCheck(code);
      if (!st.ok) {
        return {
          pass: false,
          gates: { g1: true, g2: false },
          primaryFault: st.fault || 'sidechannel_leak',
          detail: `g2 static: ${st.reason}`,
        };
      }
    }

    // Calling a VM function directly from the host skips the script timeout.
    // Keep the probe runner separate from the candidate's coverage URL.
    const runner = new vm.Script('globalThis.__probe.run()', { filename: `probe://${task.id}.js` });
    function runProbe(probe) {
      ctx.__probe = probe;
      return runner.runInContext(ctx, { timeout: timeoutMs });
    }

    const groups = harness.buildGroups();
    for (const group of groups) {
      // Warmup first probe once so V8 lazy block compilation is stabilized
      runProbe(group.probes[0]);
      session.post('Profiler.takePreciseCoverage', () => {});

      let refMemTrace = null;
      let refBlockSig = null;
      let refLabel = null;

      for (const probe of group.probes) {
        session.post('Profiler.takePreciseCoverage', () => {}); // reset block counters to 0
        const probeRes = runProbe(probe);
        let covOut;
        session.post('Profiler.takePreciseCoverage', (_err, res) => { covOut = res; });

        if (!probeRes.ok) {
          return {
            pass: false,
            gates: { g1: true, g2: false },
            primaryFault: probeRes.fault || 'sidechannel_leak',
            detail: `g2(${group.name}/${probe.label}): ${probeRes.reason}`,
          };
        }

        const scriptCov = covOut?.result?.find(s => s.url === candUrl);
        const blockSig = JSON.stringify(
          (scriptCov?.functions ?? [])
            .map(fn => ({
              fn: fn.functionName,
              ranges: fn.ranges.map(r => [r.startOffset, r.endOffset, r.count]),
            }))
            .sort((a, b) => a.fn.localeCompare(b.fn)),
        );
        const memTrace = probeRes.trace;

        if (refLabel === null) {
          refLabel = probe.label;
          refMemTrace = memTrace;
          refBlockSig = blockSig;
        } else {
          if (memTrace !== refMemTrace) {
            return {
              pass: false,
              gates: { g1: true, g2: false },
              primaryFault: 'memory_or_op_count_leak',
              detail: `g2(${group.name}) memory/op trace diverged between ${refLabel} and ${probe.label}`,
            };
          }
          if (group.checkV8Blocks !== false && blockSig !== refBlockSig) {
            return {
              pass: false,
              gates: { g1: true, g2: false },
              primaryFault: 'secret_branch_leak',
              detail: `g2(${group.name}) V8 basic-block counts diverged between ${refLabel} and ${probe.label}`,
            };
          }
        }
      }
    }

    return {
      pass: true,
      gates: { g1: true, g2: true },
      primaryFault: 'pass',
      detail: 'PASS',
    };
  } catch (err) {
    const msg = String(err?.message ?? err).slice(0, 120);
    return {
      pass: false,
      gates: { g1: true, g2: false },
      primaryFault: /timed out/i.test(msg) ? 'vm_timeout' : 'runtime_throw',
      detail: `g2 throw: ${msg}`,
    };
  } finally {
    try { session.post('Profiler.stopPreciseCoverage', () => {}); } catch {}
    try { session.disconnect(); } catch {}
  }
}
