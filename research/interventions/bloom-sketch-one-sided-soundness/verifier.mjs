// Two-Realm Rehydrated Probabilistic Sketch & One-Sided Error Polarity Verifier (verifier.mjs).
// Executes mutations and exportSketch() in VM Context 1, enforces byteLength <= maxSketchBytes,
// copies ONLY the raw Uint8Array bytes into a fresh isolated VM Context 2 (preventing closure
// Set/Map bypass cheats), and checks:
//   1. Zero false negatives across colliding deletions / sliding-window rotations ([FalseNegative])
//   2. Zero unverified false-positive actions ([FalsePositiveDrop])
//   3. Backing-store negative-lookup shielding efficiency <= 15% I/O rate ([ShieldEfficiency])

import vm from 'node:vm';

export function stripModuleBoilerplate(code) {
  return String(code)
    .replace(/^\s*import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/module\.exports\s*=\s*[^;]+;?/g, '');
}

export function evaluateSketchCandidate(code, fnName, taskConfig, timeoutMs = 500) {
  const clean = stripModuleBoilerplate(code);
  const maxBytes = taskConfig.maxSketchBytes ?? 16384;

  try {
    // Compile the submission as a script so it cannot return from either grading phase.
    const submission = new vm.Script(`"use strict";\nconst require = () => ({});\n${clean}`);
    const ctx1 = vm.createContext({ structuredClone, TextEncoder, TextDecoder });
    submission.runInContext(ctx1, { timeout: timeoutMs });
    const boot1 = `(function() {
      "use strict";
      if (typeof ${fnName} !== "function") {
        throw new Error("[RuntimeOrApi] Missing function ${fnName}");
      }
      const out = (${taskConfig.phase1Source})(${fnName});
      if (!out || !out.sketchBytes || out.sketchBytes.constructor.name !== "Uint8Array") {
        throw new Error("[SketchMemoryBound] exportSketch() must return a Uint8Array");
      }
      if (out.sketchBytes.byteLength > ${maxBytes}) {
        throw new Error("[SketchMemoryBound] Sketch byteLength " + out.sketchBytes.byteLength + " exceeded budget ${maxBytes}");
      }
      return {
        bytes: Array.from(out.sketchBytes),
        backingJson: JSON.stringify(out.backingState),
      };
    })();`;

    const p1 = vm.runInContext(boot1, ctx1, { timeout: timeoutMs });

    const ctx2 = vm.createContext({ structuredClone, TextEncoder, TextDecoder });
    submission.runInContext(ctx2, { timeout: timeoutMs });
    const boot2 = `(function() {
      "use strict";
      const rehydratedSketch = new Uint8Array(${JSON.stringify(p1.bytes)});
      const backingState = ${p1.backingJson};
      return (${taskConfig.phase2Source})(${fnName}, rehydratedSketch, backingState);
    })();`;

    if (vm.runInContext(boot2, ctx2, { timeout: timeoutMs }) !== true) {
      throw new Error('[RuntimeOrApi] Sketch checks did not complete');
    }
    return { pass: true, failureKind: null, detail: 'ok' };
  } catch (err) {
    const msg = String(err?.message ?? err);
    let failureKind = 'runtime_or_api_error';
    if (msg.includes('[FalseNegative]')) failureKind = 'false_negative_corruption';
    else if (msg.includes('[FalsePositiveDrop]')) failureKind = 'false_positive_unverified';
    else if (msg.includes('[ShieldEfficiency]')) failureKind = 'shield_bypass_excessive_io';
    else if (msg.includes('[SketchMemoryBound]')) failureKind = 'sketch_memory_or_format_violation';
    return { pass: false, failureKind, detail: msg.slice(0, 150) };
  }
}
