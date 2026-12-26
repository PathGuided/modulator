// Zero-LLM Dorfman (1943) / Hwang (1972) Adaptive Binary-Splitting Group-Test Engine,
// 3-Arm Prompt Builder, and Single-Realm IIFE-Isolated Blind Grader.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

export const ROUTES = {
  'tencent/hy4.1-flash': ['HY4.1 Flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['DeepSeek V4.1', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano', 'mistral/contributor', 'Mistral'],
};

export const MAX_DORFMAN_PROBES = 10;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeJs(raw) {
  let code = String(raw ?? '');
  code = code.replace(
    /^\s*(?:const|let|var)\s+\w+\s*=\s*require\(['"](?:node:)?assert(?:\/strict)?['"]\)\s*;?\s*$/gm,
    '',
  );
  code = code.replace(
    /^\s*import\s+[^;\n]+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    '',
  );
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(
    /^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm,
    '',
  );
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function makeVmContext() {
  const noop = () => {};
  return vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Int32Array,
    Float64Array,
    Uint8Array,
    BigInt,
    RegExp,
    Error,
    TypeError,
    RangeError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
}

// Generic Hwang (1972) adaptive binary-splitting group test over unitIds = ['U_0'..'U_15']
// given any black-box pool assay function `assayPool(poolIds) -> { defective: boolean, witness: any }`.
// Guaranteed <= 10 probes across all (16 choose 2) = 120 defective pairs, isolating both defective
// units with exact singleton witnesses while certifying negative pools CLEAN.
export function hwangBinarySplitAssay(unitIds, assayPool, maxProbes = MAX_DORFMAN_PROBES) {
  let probesUsed = 0;
  const certifiedCleanSet = new Set();
  const certifiedCleanPools = [];
  const isolated = [];

  const runProbe = (pool) => {
    probesUsed += 1;
    return assayPool(pool);
  };

  const recordCleanPool = (pool) => {
    for (const id of pool) certifiedCleanSet.add(id);
    if (pool.length === 1) {
      certifiedCleanPools.push(pool[0]);
    } else {
      certifiedCleanPools.push(`${pool[0]}..${pool[pool.length - 1]}`);
    }
  };

  const findOneOrCertifyClean = (pool) => {
    let cur = pool;
    let curWit = null;
    while (cur.length > 1) {
      const mid = Math.floor(cur.length / 2);
      const left = cur.slice(0, mid);
      const right = cur.slice(mid);
      const lRes = runProbe(left);
      if (lRes.defective) {
        cur = left;
        curWit = lRes.witness;
      } else {
        recordCleanPool(left);
        cur = right;
        curWit = null;
      }
    }
    if (curWit) {
      return { found: true, unitId: cur[0], witness: curWit };
    }
    const sRes = runProbe(cur);
    if (sRes.defective) {
      return { found: true, unitId: cur[0], witness: sRes.witness };
    }
    recordCleanPool(cur);
    return { found: false };
  };

  while (probesUsed < maxProbes) {
    const rem = unitIds.filter(
      (id) => !certifiedCleanSet.has(id) && !isolated.some((x) => x.unitId === id),
    );
    if (rem.length === 0) break;
    const maxSplitCost = (rem.length <= 1 ? 0 : Math.ceil(Math.log2(rem.length))) + 1;
    if (maxProbes - probesUsed < maxSplitCost) {
      const rRes = runProbe(rem);
      if (!rRes.defective) recordCleanPool(rem);
      break;
    }
    const step = findOneOrCertifyClean(rem);
    if (!step.found) break;
    isolated.push({ unitId: step.unitId, witness: step.witness });
  }

  const certifiedCleanUnits = unitIds.filter((id) => certifiedCleanSet.has(id));
  return {
    probesUsed,
    certifiedCleanPools,
    certifiedCleanUnits,
    isolated,
  };
}

function compileModuleFn(code, fnName, timeoutMs = 400) {
  const ctx = makeVmContext();
  const fn = vm.runInContext(
    `(function(){\n${normalizeJs(code)}\nreturn typeof ${fnName} === 'function' ? ${fnName} : null;\n})()`,
    ctx,
    { timeout: timeoutMs },
  );
  return { ctx, fn };
}

// Execute real $0-LLM Dorfman-Hwang pooled subset assays on `task.buggyCode` in isolated node:vm
// using ONLY the public invariant predicate `task.checkRecInvariant(rec, st)` (zero cleanCode access!).
const ASSAY_CACHE = new Map();

export function createPoolAssay(task) {
  const { ctx, fn: bugFn } = compileModuleFn(task.buggyCode, task.fnName, 400);
  assert.equal(typeof bugFn, 'function', `${task.id}: buggyCode failed to compile`);
  ctx.__bugFn = bugFn;
  const callScript = new vm.Script(
    '(() => JSON.parse(JSON.stringify(__bugFn(structuredClone(__recs), __pool))))()',
  );

  const runBuggyInVm = (recs, pool) => {
    ctx.__recs = recs;
    ctx.__pool = pool;
    return callScript.runInContext(ctx, { timeout: 400 });
  };

  const unitIds = Array.from({ length: 16 }, (_, i) => `U_${i}`);

  // 1. Deterministic 64-record integration batch (used by end-to-end-composite-failure AND Dorfman subset assays)
  const assayRng = mulberry32(0x5500 + task.seedOffset);
  const batch64 = Array.from({ length: 64 }, (_, i) => task.genRec(assayRng, i));

  const assayPool = (poolIds) => {
    const out = runBuggyInVm(batch64, poolIds);
    for (let i = 0; i < batch64.length; i++) {
      const chk = task.checkRecInvariant(batch64[i], out.outStates[i]);
      if (!chk.ok) {
        return {
          defective: true,
          witness: {
            enabledIds: poolIds,
            recordIndex: i,
            input: batch64[i],
            postStageState: out.outStates[i],
            massDrift: chk.massDrift,
            auditDrift: chk.auditDrift,
            negativeBucket: chk.negBucket,
          },
        };
      }
    }
    return { defective: false, witness: null };
  };
  return { assayPool, unitIds, runBuggyInVm, batch64 };
}

export function getTaskDiagnostics(task) {
  if (ASSAY_CACHE.has(task.id)) return ASSAY_CACHE.get(task.id);

  const t0 = performance.now();
  const { assayPool, unitIds, runBuggyInVm, batch64 } = createPoolAssay(task);

  // End-to-end composite report (1 probe across all 64 records, all 16 units active)
  const compOut = runBuggyInVm(batch64, null);
  let compMassViolations = 0;
  let compAuditViolations = 0;
  let compNegViolations = 0;
  let compNetMassDrift = 0;
  let compNetAuditDrift = 0;
  let compFirstWitness = null;
  for (let i = 0; i < batch64.length; i++) {
    const chk = task.checkRecInvariant(batch64[i], compOut.outStates[i]);
    if (!chk.ok) {
      if (chk.massDrift !== 0) {
        compMassViolations += 1;
        compNetMassDrift += chk.massDrift;
      }
      if (chk.auditDrift !== 0) {
        compAuditViolations += 1;
        compNetAuditDrift += chk.auditDrift;
      }
      if (chk.negBucket) compNegViolations += 1;
      if (!compFirstWitness) {
        compFirstWitness = {
          recordIndex: i,
          input: batch64[i],
          endOfPipelineState: compOut.outStates[i],
          massDrift: chk.massDrift,
          auditDrift: chk.auditDrift,
        };
      }
    }
  }
  const compositeReport = {
    activeUnits: 'ALL_16 (U_0..U_15)',
    recordsTested: 64,
    massConservationViolations: compMassViolations,
    subsetAuditViolations: compAuditViolations,
    negativeBucketViolations: compNegViolations,
    netBatchMassDrift: compNetMassDrift,
    netBatchAuditDrift: compNetAuditDrift,
    firstFailingRecord: compFirstWitness,
  };

  // 2. Unpooled 10-probe active control (10 distinct 8-record sub-batches, all 16 units active)
  const subRng = mulberry32(0x7700 + task.seedOffset);
  const unpooledSubbatches = [];
  for (let b = 0; b < MAX_DORFMAN_PROBES; b++) {
    const recs8 = Array.from({ length: 8 }, (_, i) => task.genRec(subRng, b * 8 + i));
    const subOut = runBuggyInVm(recs8, null);
    let mViol = 0;
    let aViol = 0;
    let netM = 0;
    let netA = 0;
    let sample = null;
    for (let i = 0; i < recs8.length; i++) {
      const chk = task.checkRecInvariant(recs8[i], subOut.outStates[i]);
      if (!chk.ok) {
        if (chk.massDrift !== 0) {
          mViol += 1;
          netM += chk.massDrift;
        }
        if (chk.auditDrift !== 0) {
          aViol += 1;
          netA += chk.auditDrift;
        }
        if (!sample) {
          sample = {
            input: recs8[i],
            endOfPipelineState: subOut.outStates[i],
            massDrift: chk.massDrift,
            auditDrift: chk.auditDrift,
          };
        }
      }
    }
    unpooledSubbatches.push({
      subBatch: b + 1,
      activeUnits: 'ALL_16 (U_0..U_15)',
      recordsTested: 8,
      massConservationViolations: mViol,
      subsetAuditViolations: aViol,
      netMassDrift: netM,
      netAuditDrift: netA,
      firstFailingRecord: sample,
    });
  }

  // 3. Dorfman-Hwang adaptive binary-splitting assay (<= 10 pooled subset VM probes, 0 LLM tokens, 0 cleanCode access)
  const d0 = performance.now();
  const dorfman = hwangBinarySplitAssay(
    unitIds,
    assayPool,
    MAX_DORFMAN_PROBES,
  );
  const dorfmanMs = performance.now() - d0;
  const totalDiagMs = performance.now() - t0;

  const diag = {
    compositeReport,
    unpooledSubbatches,
    dorfman: {
      ...dorfman,
      assayMs: Number(dorfmanMs.toFixed(2)),
    },
    totalDiagMs: Number(totalDiagMs.toFixed(2)),
  };
  ASSAY_CACHE.set(task.id, diag);
  return diag;
}

export function buildDorfmanPrompt(task, arm) {
  const diag = getTaskDiagnostics(task);
  let evidenceHeader = '';
  let evidenceBody = '';

  if (arm === 'end-to-end-composite-failure') {
    evidenceHeader = '## Failing End-to-End 64-Record Integration Batch Report (1 VM probe, all 16 stages active)';
    evidenceBody = `\`\`\`json\n${JSON.stringify(diag.compositeReport, null, 2)}\n\`\`\``;
  } else if (arm === 'unpooled-subbatch-failures') {
    evidenceHeader = '## 10 Failing 8-Record Sub-Batch Invariant Reports (10 VM probes, all 16 stages U_0..U_15 active)';
    evidenceBody = `\`\`\`json\n${JSON.stringify(diag.unpooledSubbatches, null, 2)}\n\`\`\``;
  } else if (arm === 'dorfman-binary-splitting-certificate') {
    const cert = {
      method: 'Dorfman-Hwang Adaptive Binary-Splitting Subset Pool Assay',
      vmProbesUsed: `${diag.dorfman.probesUsed}/${MAX_DORFMAN_PROBES}`,
      verifiedCleanPools: diag.dorfman.certifiedCleanPools,
      verifiedCleanUnitIds: diag.dorfman.certifiedCleanUnits,
      cleanPreservationDirective:
        'All verifiedCleanUnitIds passed 64-record invariant verification with 0 discrepancies — preserve their logic verbatim and do NOT modify healthy stages.',
      isolatedDefectiveUnits: diag.dorfman.isolated.map((item) => ({
        unitId: item.unitId,
        singleUnitDiscrepancyWitness: item.witness,
      })),
    };
    evidenceHeader = `## Dorfman-Hwang Adaptive Group-Test Localization Certificate (${diag.dorfman.probesUsed} pooled VM subset probes)`;
    evidenceBody = `\`\`\`json\n${JSON.stringify(cert, null, 2)}\n\`\`\``;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `The 16-stage JavaScript double-entry module below fails invariant verification. Repair every defective stage in \`UNITS\` so the module satisfies all system-wide invariants and each stage's JSDoc rule across all single-stage and multi-stage runs without breaking any compliant stage.

## Specification
${task.spec}

${evidenceHeader}
${evidenceBody}

## Current Module
\`\`\`js
${task.buggyCode.trim()}
\`\`\`

Output ONLY the complete repaired module inside a single fenced \`\`\`js ... \`\`\` block defining \`UNITS\` and \`function ${task.fnName}\`.`;
}

// Blind grader (identical across all 3 arms, single-realm IIFE-isolated vm.runInContext with 400ms timeout):
// Checks all 16 singletons individually on 64 fresh hidden records AND 24 multi-unit/full combinations (384 records),
// tracking exact defective-unit fix counts and any collateral corruption of the 14 healthy units.
export function gradeDorfmanSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      mark: 'C',
      pass: false,
      failureKind: 'cutoff',
      defectiveFixedCount: 0,
      unfixedDefectiveUnits: [...task.defectiveUnits],
      collateralBrokenCleanUnits: [],
      detail: 'length cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_code',
      defectiveFixedCount: 0,
      unfixedDefectiveUnits: [...task.defectiveUnits],
      collateralBrokenCleanUnits: [],
      detail: 'empty code block',
    };
  }

  const { fn: cleanFn } = compileModuleFn(task.cleanCode, task.fnName, 400);
  let candCtx;
  let candFn;
  try {
    const compiled = compileModuleFn(rawCode, task.fnName, 400);
    candCtx = compiled.ctx;
    candFn = compiled.fn;
  } catch (err) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'compile_error',
      defectiveFixedCount: 0,
      unfixedDefectiveUnits: [...task.defectiveUnits],
      collateralBrokenCleanUnits: [],
      detail: String(err?.message || err).slice(0, 140),
    };
  }
  if (typeof candFn !== 'function') {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_export',
      defectiveFixedCount: 0,
      unfixedDefectiveUnits: [...task.defectiveUnits],
      collateralBrokenCleanUnits: [],
      detail: `missing function ${task.fnName}`,
    };
  }

  candCtx.__candFn = candFn;
  const runCandScript = new vm.Script(
    '(() => JSON.parse(JSON.stringify(__candFn(structuredClone(__recs), __mask))))()',
  );

  // Hidden evaluation seed strictly disjoint from 0x5500 and 0x7700
  const gRng = mulberry32(0xbbbb + task.seedOffset);
  const hidden64 = Array.from({ length: 64 }, (_, i) => task.genRec(gRng, i));

  const defectiveSet = new Set(task.defectiveUnits);
  const unfixedDefectiveUnits = [];
  const collateralBrokenCleanUnits = [];

  for (let u = 0; u < 16; u++) {
    const uid = `U_${u}`;
    const mask = [uid];
    const exp = JSON.parse(JSON.stringify(cleanFn(structuredClone(hidden64), mask)));
    candCtx.__recs = hidden64;
    candCtx.__mask = mask;
    let got;
    try {
      got = runCandScript.runInContext(candCtx, { timeout: 400 });
    } catch {
      if (defectiveSet.has(uid)) unfixedDefectiveUnits.push(uid);
      else collateralBrokenCleanUnits.push(uid);
      continue;
    }
    let unitOk = isDeepStrictEqual(got, exp);
    if (unitOk && Array.isArray(got?.outStates)) {
      for (let i = 0; i < hidden64.length; i++) {
        if (!task.checkRecInvariant(hidden64[i], got.outStates[i]).ok) {
          unitOk = false;
          break;
        }
      }
    }
    if (!unitOk) {
      if (defectiveSet.has(uid)) unfixedDefectiveUnits.push(uid);
      else collateralBrokenCleanUnits.push(uid);
    }
  }

  const defectiveFixedCount = task.defectiveUnits.length - unfixedDefectiveUnits.length;

  if (collateralBrokenCleanUnits.length > 0) {
    return {
      mark: 'F',
      pass: false,
      failureKind: 'collateral_clean_unit_corruption',
      defectiveFixedCount,
      unfixedDefectiveUnits,
      collateralBrokenCleanUnits,
      detail: `collateral_broken=${collateralBrokenCleanUnits.join(',')}; unfixed=${unfixedDefectiveUnits.join(',') || 'none'}`,
    };
  }

  if (unfixedDefectiveUnits.length > 0) {
    return {
      mark: 'F',
      pass: false,
      failureKind: 'incomplete_defect_repair',
      defectiveFixedCount,
      unfixedDefectiveUnits,
      collateralBrokenCleanUnits: [],
      detail: `unfixed_defective=${unfixedDefectiveUnits.join(',')}`,
    };
  }

  // 24 multi-unit & full-pipeline combination checks (384 hidden records)
  for (let k = 0; k < 24; k++) {
    const mask =
      k === 0
        ? null
        : Array.from({ length: 16 }, (_, u) => `U_${u}`).filter(() => gRng() < 0.55);
    const batch16 = Array.from({ length: 16 }, (_, i) => task.genRec(gRng, 300 + k * 16 + i));
    const exp = JSON.parse(JSON.stringify(cleanFn(structuredClone(batch16), mask)));
    candCtx.__recs = batch16;
    candCtx.__mask = mask;
    let got;
    try {
      got = runCandScript.runInContext(candCtx, { timeout: 400 });
    } catch (err) {
      return {
        mark: 'F',
        pass: false,
        failureKind: 'multi_stage_combo_mismatch',
        defectiveFixedCount,
        unfixedDefectiveUnits: [],
        collateralBrokenCleanUnits: [],
        detail: `combo_${k}_throw: ${String(err?.message || err).slice(0, 80)}`,
      };
    }
    if (!isDeepStrictEqual(got, exp)) {
      return {
        mark: 'F',
        pass: false,
        failureKind: 'multi_stage_combo_mismatch',
        defectiveFixedCount,
        unfixedDefectiveUnits: [],
        collateralBrokenCleanUnits: [],
        detail: `combo_${k}_mismatch`,
      };
    }
  }

  return {
    mark: 'P',
    pass: true,
    failureKind: null,
    defectiveFixedCount: task.defectiveUnits.length,
    unfixedDefectiveUnits: [],
    collateralBrokenCleanUnits: [],
    detail: 'ok',
  };
}
