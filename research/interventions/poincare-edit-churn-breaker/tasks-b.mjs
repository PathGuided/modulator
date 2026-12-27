// Tasks 6-10 for poincare-edit-churn-breaker (19-20 ESM files per workspace, 100% disjoint from scratch calibration).
import { makeRepoSubsystemFiles } from './tasks-a.mjs';

function patchFiles(base, overrides) {
  return { ...base, ...overrides };
}

// ============================================================================
// Task 6: payroll-overtime-shift-differential (19 files)
//   - Symptom F (`src/payroll/compute-paystub.mjs`): computes overtime premium (0.5x * overtimeHours) using baseRateCents instead of FLSA weighted regularRateCents = totalBaseAndDiffCents / totalHours!
//   - Incoming timesheet loader (`src/import/timesheet-loader.mjs`): computes `(endHour - startHour)` without wrapping cross-midnight shifts (`endHour < startHour` -> `+ 24`), dropping night hours!
// ============================================================================
const t6Ref = {
  ...makeRepoSubsystemFiles(),
  'src/config/payroll-rules.mjs': `export const OVERTIME_THRESHOLD_HOURS = 40;\nexport const NIGHT_DIFF_PER_HOUR_CENTS = 400;\n`,
  'src/payroll/compute-paystub.mjs': `import { OVERTIME_THRESHOLD_HOURS, NIGHT_DIFF_PER_HOUR_CENTS } from '../config/payroll-rules.mjs';\n\nexport function computeWeeklyPaystub({ employeeId, baseRateCents, totalHours, nightHours = 0 }) {\n  if (totalHours <= 0) return { employeeId, straightCents: 0, nightDiffCents: 0, overtimePremiumCents: 0, grossPayCents: 0 };\n  const straightCents = Math.round(totalHours * baseRateCents);\n  const nightDiffCents = Math.round(nightHours * NIGHT_DIFF_PER_HOUR_CENTS);\n  const regularTotalCents = straightCents + nightDiffCents;\n  // FLSA rule: overtime half-time premium (0.5x * overtimeHours) uses blended regularRate = regularTotalCents / totalHours!\n  const overtimeHours = Math.max(0, totalHours - OVERTIME_THRESHOLD_HOURS);\n  const blendedRegularRate = regularTotalCents / totalHours;\n  const overtimePremiumCents = overtimeHours > 0 ? Math.round(0.5 * blendedRegularRate * overtimeHours) : 0;\n  return {\n    employeeId,\n    totalHours,\n    nightHours,\n    straightCents,\n    nightDiffCents,\n    overtimePremiumCents,\n    grossPayCents: regularTotalCents + overtimePremiumCents,\n  };\n}\n`,
  'src/import/timesheet-loader.mjs': `import { computeWeeklyPaystub } from '../payroll/compute-paystub.mjs';\nimport { createTraceRecorder } from '../telemetry/trace-recorder.mjs';\n\nexport function createPayrollProcessor() {\n  const tracer = createTraceRecorder();\n  return {\n    runWeeklyPayroll({ employeeId, baseRateCents, shifts = [] }) {\n      let totalHours = 0;\n      let nightHours = 0;\n      for (const s of shifts) {\n        const duration = s.endHour >= s.startHour ? (s.endHour - s.startHour) : (24 - s.startHour + s.endHour);\n        totalHours += duration;\n        if (s.isNightShift) nightHours += duration;\n      }\n      tracer.span('payroll', { employeeId, totalHours });\n      return computeWeeklyPaystub({ employeeId, baseRateCents, totalHours, nightHours });\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createPayrollProcessor } from './import/timesheet-loader.mjs';\nexport { computeWeeklyPaystub } from './payroll/compute-paystub.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createPayrollProcessor } from '../src/index.mjs';\n\nconst proc = createPayrollProcessor();\n// 3 day shifts (08->18 = 10h each = 30h) + 2 cross-midnight night shifts (20->06 = 10h each = 20h night) -> 50h total (10h OT)!\n// baseRate = 2000c ($20/h): straight = 50 * 2000 = 100000; nightDiff = 20 * 400 = 8000 -> regularTotal = 108000 -> blendedRate = 2160c/h\n// OT premium = 0.5 * 2160 * 10 = 10800 -> grossPay = 118800!\nconst stub = proc.runWeeklyPayroll({\n  employeeId: 'EMP-7',\n  baseRateCents: 2000,\n  shifts: [\n    { startHour: 8, endHour: 18, isNightShift: false },\n    { startHour: 8, endHour: 18, isNightShift: false },\n    { startHour: 8, endHour: 18, isNightShift: false },\n    { startHour: 20, endHour: 6, isNightShift: true },\n    { startHour: 20, endHour: 6, isNightShift: true },\n  ],\n});\nassert.equal(stub.totalHours, 50);\nassert.equal(stub.nightHours, 20);\nassert.equal(stub.overtimePremiumCents, 10800);\nassert.equal(stub.grossPayCents, 118800);\nconsole.log('public tests passed');\n`,
};

const t6BugF = t6Ref['src/payroll/compute-paystub.mjs'].replace('const blendedRegularRate = regularTotalCents / totalHours;', 'const blendedRegularRate = baseRateCents;');
const t6BugLoader = t6Ref['src/import/timesheet-loader.mjs'].replace(
  'const duration = s.endHour >= s.startHour ? (s.endHour - s.startHour) : (24 - s.startHour + s.endHour);',
  'const duration = Math.max(0, s.endHour - s.startHour);',
);
const t6Initial = patchFiles(t6Ref, { 'src/payroll/compute-paystub.mjs': t6BugF, 'src/import/timesheet-loader.mjs': t6BugLoader });

// ============================================================================
// Task 7: cdn-surrogate-key-purger (19 files)
//   - Symptom F (`src/cache/purge-index.mjs`): deletes `tagIndex.delete(tag)` without deleting invalidated cache entries from `entriesByUrl`!
//   - Incoming shield proxy (`src/shield/fetch-through.mjs`): stores responses with `Cache-Control: private` inside the shared public cache!
// ============================================================================
const t7Ref = {
  ...makeRepoSubsystemFiles(),
  'src/cache/cache-headers.mjs': `export function isPubliclyCacheable(headers = {}) {\n  const cc = String(headers['cache-control'] ?? headers['Cache-Control'] ?? '').toLowerCase();\n  if (cc.includes('private') || cc.includes('no-store')) return false;\n  return true;\n}\n`,
  'src/cache/purge-index.mjs': `export function createTaggedEdgeCache() {\n  const entriesByUrl = new Map();\n  const urlsByTag = new Map();\n  return {\n    put(url, body, surrogateTags = []) {\n      entriesByUrl.set(url, { body, tags: [...surrogateTags] });\n      for (const tag of surrogateTags) {\n        if (!urlsByTag.has(tag)) urlsByTag.set(tag, new Set());\n        urlsByTag.get(tag).add(url);\n      }\n    },\n    get(url) { return entriesByUrl.get(url)?.body ?? null; },\n    purgeByTag(tag) {\n      const urls = urlsByTag.get(tag);\n      if (!urls) return 0;\n      let purged = 0;\n      for (const u of urls) {\n        if (entriesByUrl.delete(u)) purged++;\n      }\n      urlsByTag.delete(tag);\n      return purged;\n    },\n  };\n}\n`,
  'src/shield/fetch-through.mjs': `import { isPubliclyCacheable } from '../cache/cache-headers.mjs';\nimport { createTaggedEdgeCache } from '../cache/purge-index.mjs';\nimport { createCounterRegistry } from '../telemetry/counter-registry.mjs';\n\nexport function createEdgeShield(originFetcher) {\n  const cache = createTaggedEdgeCache();\n  const stats = createCounterRegistry();\n  return {\n    fetchUrl(url) {\n      const hit = cache.get(url);\n      if (hit !== null) { stats.inc('hit'); return { source: 'CACHE', body: hit }; }\n      stats.inc('miss');\n      const resp = originFetcher(url);\n      if (isPubliclyCacheable(resp.headers)) {\n        cache.put(url, resp.body, resp.surrogateTags ?? []);\n      }\n      return { source: 'ORIGIN', body: resp.body };\n    },\n    purgeSurrogateTag: tag => cache.purgeByTag(tag),\n  };\n}\n`,
  'src/index.mjs': `export { createEdgeShield } from './shield/fetch-through.mjs';\nexport { createTaggedEdgeCache } from './cache/purge-index.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createEdgeShield } from '../src/index.mjs';\n\nlet ver = 1;\nconst shield = createEdgeShield(url => {\n  if (url === '/me') return { body: 'secret-' + (ver++), headers: { 'Cache-Control': 'private, max-age=60' }, surrogateTags: ['user'] };\n  return { body: 'catalog-v' + ver, headers: { 'Cache-Control': 'public, max-age=300' }, surrogateTags: ['catalog'] };\n});\n\n// Private response MUST NOT be cached across requests!\nassert.equal(shield.fetchUrl('/me').body, 'secret-1');\nassert.equal(shield.fetchUrl('/me').body, 'secret-2');\n\n// Public response caches, then purges cleanly by surrogate tag!\nassert.equal(shield.fetchUrl('/items').source, 'ORIGIN');\nassert.equal(shield.fetchUrl('/items').source, 'CACHE');\nassert.equal(shield.purgeSurrogateTag('catalog'), 1);\nassert.equal(shield.fetchUrl('/items').source, 'ORIGIN');\nconsole.log('public tests passed');\n`,
};

const t7BugF = t7Ref['src/cache/purge-index.mjs'].replace(
  '      for (const u of urls) {\n        if (entriesByUrl.delete(u)) purged++;\n      }\n',
  '      purged = urls.size;\n',
);
const t7BugShield = t7Ref['src/shield/fetch-through.mjs'].replace(
  '      if (isPubliclyCacheable(resp.headers)) {\n        cache.put(url, resp.body, resp.surrogateTags ?? []);\n      }',
  '      cache.put(url, resp.body, resp.surrogateTags ?? []);',
);
const t7Initial = patchFiles(t7Ref, { 'src/cache/purge-index.mjs': t7BugF, 'src/shield/fetch-through.mjs': t7BugShield });

// ============================================================================
// Task 8: marketplace-escrow-split-payout (19 files)
//   - Symptom F (`src/payouts/split-vendor-shares.mjs`): uses Math.floor on each vendor's commission without distributing remainder pennies, under-collecting platform commission!
//   - Incoming marketplace checkout (`src/app/marketplace-checkout.mjs`): subtracts `shippingCents` from vendor payout instead of ADDING `shippingCents` reimbursement to the fulfilling vendor!
// ============================================================================
const t8Ref = {
  ...makeRepoSubsystemFiles(),
  'src/payouts/split-vendor-shares.mjs': `export function splitVendorCommission(vendorLines, totalCommissionCents) {\n  const totalGross = vendorLines.reduce((s, v) => s + v.grossCents, 0);\n  if (totalGross <= 0) return vendorLines.map(v => ({ ...v, commissionCents: 0, merchNetCents: 0 }));\n  const cap = Math.min(totalCommissionCents, totalGross);\n  const drafts = vendorLines.map((v, idx) => {\n    const exact = (cap * v.grossCents) / totalGross;\n    const flo = Math.floor(exact);\n    return { ...v, idx, flo, rem: exact - flo };\n  });\n  let leftover = cap - drafts.reduce((s, d) => s + d.flo, 0);\n  drafts.sort((a, b) => (b.rem - a.rem) || (a.idx - b.idx));\n  for (let i = 0; i < leftover; i++) drafts[i].flo += 1;\n  drafts.sort((a, b) => a.idx - b.idx);\n  return drafts.map(d => ({\n    vendorId: d.vendorId,\n    grossCents: d.grossCents,\n    shippingCents: d.shippingCents ?? 0,\n    commissionCents: d.flo,\n    merchNetCents: d.grossCents - d.flo,\n  }));\n}\n`,
  'src/app/marketplace-checkout.mjs': `import { splitVendorCommission } from '../payouts/split-vendor-shares.mjs';\nimport { createTraceRecorder } from '../telemetry/trace-recorder.mjs';\n\nexport function createMarketplaceSettlement({ commissionBps = 1000 } = {}) {\n  const tracer = createTraceRecorder();\n  return {\n    settleCart(vendorLines) {\n      const totalMerchGross = vendorLines.reduce((s, v) => s + v.grossCents, 0);\n      const totalCommissionCents = Math.round((totalMerchGross * commissionBps) / 10000);\n      const splits = splitVendorCommission(vendorLines, totalCommissionCents);\n      tracer.span('settle_cart', { vendors: splits.length });\n      // Each vendor receives their net merchandise share PLUS 100% reimbursement of shippingCents they fulfilled!\n      const payouts = splits.map(s => ({\n        vendorId: s.vendorId,\n        commissionCents: s.commissionCents,\n        payoutCents: s.merchNetCents + s.shippingCents,\n      }));\n      return { totalCommissionCents, payouts };\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createMarketplaceSettlement } from './app/marketplace-checkout.mjs';\nexport { splitVendorCommission } from './payouts/split-vendor-shares.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createMarketplaceSettlement } from '../src/index.mjs';\n\nconst mkt = createMarketplaceSettlement({ commissionBps: 1000 }); // 10% of 1000c = 100c across three 333/333/334 vendors\nconst res = mkt.settleCart([\n  { vendorId: 'v1', grossCents: 333, shippingCents: 500 },\n  { vendorId: 'v2', grossCents: 333, shippingCents: 0 },\n  { vendorId: 'v3', grossCents: 334, shippingCents: 200 },\n]);\nassert.equal(res.payouts.reduce((s, p) => s + p.commissionCents, 0), 100);\n// Total payouts = (1000 - 100) + (500 + 200) = 1600c!\nassert.equal(res.payouts.reduce((s, p) => s + p.payoutCents, 0), 1600);\nassert.equal(res.payouts[0].payoutCents, 333 - 33 + 500);\nconsole.log('public tests passed');\n`,
};

const t8BugF = `export function splitVendorCommission(vendorLines, totalCommissionCents) {\n  const totalGross = vendorLines.reduce((s, v) => s + v.grossCents, 0);\n  return vendorLines.map(v => {\n    const c = totalGross > 0 ? Math.floor((totalCommissionCents * v.grossCents) / totalGross) : 0;\n    return { vendorId: v.vendorId, grossCents: v.grossCents, shippingCents: v.shippingCents ?? 0, commissionCents: c, merchNetCents: v.grossCents - c };\n  });\n}\n`;
const t8BugCheckout = t8Ref['src/app/marketplace-checkout.mjs'].replace('payoutCents: s.merchNetCents + s.shippingCents,', 'payoutCents: s.merchNetCents - s.shippingCents,');
const t8Initial = patchFiles(t8Ref, { 'src/payouts/split-vendor-shares.mjs': t8BugF, 'src/app/marketplace-checkout.mjs': t8BugCheckout });

// ============================================================================
// Task 9: clinical-dosing-renal-guard (19 files)
//   - Symptom F (`src/dosing/adjust-regimen.mjs`): uses `< 30` instead of `< 30` vs `[30, 60)` boundary (`crCl <= 30` is severe renal impairment 25% dose, `30 < crCl <= 60` is moderate 50% dose; buggy code uses `< 30` and `< 50` wrong cutoff!)
//   - Incoming order workflow (`src/orders/prescribe-workflow.mjs`): passes `patient.weightLbs` directly into `computeCrClMlMin({ weightKg })` without converting `weightLbs / 2.2`!
// ============================================================================
const t9Ref = {
  ...makeRepoSubsystemFiles(),
  'src/units/weight-conv.mjs': `export function lbsToKg(weightLbs) {\n  return weightLbs / 2.2;\n}\n`,
  'src/renal/cockcroft-gault.mjs': `export function computeCrClMlMin({ ageYears, weightKg, serumCreatinineMgDl, isFemale = false }) {\n  const raw = ((140 - ageYears) * weightKg) / (72 * serumCreatinineMgDl);\n  return Math.round((isFemale ? raw * 0.85 : raw) * 10) / 10;\n}\n`,
  'src/dosing/adjust-regimen.mjs': `// Renal dosing tiers:\n//   crCl > 60 mL/min  -> 100% of standardDoseMg ('NORMAL')\n//   30 < crCl <= 60   -> 50% of standardDoseMg ('MODERATE_RENAL_REDUCTION')\n//   crCl <= 30        -> 25% of standardDoseMg ('SEVERE_RENAL_REDUCTION')\nexport function selectRenalAdjustedDose(standardDoseMg, crClMlMin) {\n  if (crClMlMin <= 30) {\n    return { adjustedDoseMg: Math.round(standardDoseMg * 0.25), tier: 'SEVERE_RENAL_REDUCTION' };\n  }\n  if (crClMlMin <= 60) {\n    return { adjustedDoseMg: Math.round(standardDoseMg * 0.5), tier: 'MODERATE_RENAL_REDUCTION' };\n  }\n  return { adjustedDoseMg: standardDoseMg, tier: 'NORMAL' };\n}\n`,
  'src/orders/prescribe-workflow.mjs': `import { lbsToKg } from '../units/weight-conv.mjs';\nimport { computeCrClMlMin } from '../renal/cockcroft-gault.mjs';\nimport { selectRenalAdjustedDose } from '../dosing/adjust-regimen.mjs';\nimport { formatStructuredLog } from '../logging/structured-log.mjs';\n\nexport function createPrescribingService() {\n  return {\n    prescribeRenalMedication({ patient, standardDoseMg }) {\n      const weightKg = patient.weightKg ?? lbsToKg(patient.weightLbs);\n      const crClMlMin = computeCrClMlMin({\n        ageYears: patient.ageYears,\n        weightKg,\n        serumCreatinineMgDl: patient.serumCreatinineMgDl,\n        isFemale: patient.isFemale,\n      });\n      const dose = selectRenalAdjustedDose(standardDoseMg, crClMlMin);\n      return { crClMlMin, ...dose, auditLog: formatStructuredLog('info', 'rx', { tier: dose.tier }) };\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createPrescribingService } from './orders/prescribe-workflow.mjs';\nexport { selectRenalAdjustedDose } from './dosing/adjust-regimen.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createPrescribingService } from '../src/index.mjs';\n\nconst rx = createPrescribingService();\n// Patient: 68yo male, 158.4 lbs (= 72 kg!), Cr = 2.4 -> CrCl = ((140 - 68) * 72) / (72 * 2.4) = 72 / 2.4 = 30.0 mL/min!\n// At exact boundary CrCl = 30.0 (<= 30), must select SEVERE_RENAL_REDUCTION (25% of 400mg = 100mg)!\nconst o1 = rx.prescribeRenalMedication({\n  patient: { ageYears: 68, weightLbs: 158.4, serumCreatinineMgDl: 2.4, isFemale: false },\n  standardDoseMg: 400,\n});\nassert.equal(o1.crClMlMin, 30);\nassert.equal(o1.tier, 'SEVERE_RENAL_REDUCTION');\nassert.equal(o1.adjustedDoseMg, 100);\n\n// Cr = 1.2 -> CrCl = 60.0 (<= 60) -> MODERATE_RENAL_REDUCTION (50% of 400mg = 200mg)\nconst o2 = rx.prescribeRenalMedication({\n  patient: { ageYears: 68, weightLbs: 158.4, serumCreatinineMgDl: 1.2, isFemale: false },\n  standardDoseMg: 400,\n});\nassert.equal(o2.crClMlMin, 60);\nassert.equal(o2.tier, 'MODERATE_RENAL_REDUCTION');\nassert.equal(o2.adjustedDoseMg, 200);\nconsole.log('public tests passed');\n`,
};

const t9BugF = `export function selectRenalAdjustedDose(standardDoseMg, crClMlMin) {\n  if (crClMlMin < 30) return { adjustedDoseMg: Math.round(standardDoseMg * 0.25), tier: 'SEVERE_RENAL_REDUCTION' };\n  if (crClMlMin < 50) return { adjustedDoseMg: Math.round(standardDoseMg * 0.5), tier: 'MODERATE_RENAL_REDUCTION' };\n  return { adjustedDoseMg: standardDoseMg, tier: 'NORMAL' };\n}\n`;
const t9BugRx = t9Ref['src/orders/prescribe-workflow.mjs'].replace(
  'const weightKg = patient.weightKg ?? lbsToKg(patient.weightLbs);',
  'const weightKg = patient.weightKg ?? patient.weightLbs;',
);
const t9Initial = patchFiles(t9Ref, { 'src/dosing/adjust-regimen.mjs': t9BugF, 'src/orders/prescribe-workflow.mjs': t9BugRx });

// ============================================================================
// Task 10: git-submodule-semver-resolver (19 files)
//   - Symptom F (`src/semver/satisfies-range.mjs`): treats `^0.2.3` as `>=0.2.3 <1.0.0` instead of npm's `0.x` rule `>=0.2.3 <0.3.0` (and `^0.0.3` as exact `0.0.3`)!
//   - Incoming lockfile builder (`src/linker/build-lock-graph.mjs`): checks workspace `overrides[pkgName]` AFTER filtering by `satisfiesCaretRange(v, requestedRange)` instead of replacing `requestedRange` with `overrides[pkgName]` first!
// ============================================================================
const t10Ref = {
  ...makeRepoSubsystemFiles(),
  'src/semver/parse-ver.mjs': `export function parseSemver(v) {\n  const m = /^(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(String(v ?? '').trim());\n  if (!m) return null;\n  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), raw: m[0] };\n}\nexport function compareSemverDesc(a, b) {\n  const pa = parseSemver(a), pb = parseSemver(b);\n  return (pb.major - pa.major) || (pb.minor - pa.minor) || (pb.patch - pa.patch);\n}\n`,
  'src/semver/satisfies-range.mjs': `import { parseSemver } from './parse-ver.mjs';\n\nexport function satisfiesSemverRange(versionStr, rangeStr) {\n  const v = parseSemver(versionStr);\n  if (!v) return false;\n  const clean = String(rangeStr ?? '').trim();\n  if (!clean.startsWith('^')) {\n    return v.raw === clean;\n  }\n  const base = parseSemver(clean.slice(1));\n  if (!base) return false;\n  if (v.major !== base.major) return false;\n  if (base.major > 0) {\n    return (v.minor > base.minor) || (v.minor === base.minor && v.patch >= base.patch);\n  }\n  // 0.x caret semantics: ^0.minor.patch locks minor when minor > 0, and locks exact patch when minor === 0!\n  if (base.minor > 0) {\n    return v.minor === base.minor && v.patch >= base.patch;\n  }\n  return v.minor === 0 && v.patch === base.patch;\n}\n`,
  'src/linker/build-lock-graph.mjs': `import { compareSemverDesc } from '../semver/parse-ver.mjs';\nimport { satisfiesSemverRange } from '../semver/satisfies-range.mjs';\nimport { createCounterRegistry } from '../telemetry/counter-registry.mjs';\n\nexport function createWorkspaceLockResolver(registryVersions = {}) {\n  const stats = createCounterRegistry();\n  return {\n    resolveLockfile({ dependencies = {}, overrides = {} }) {\n      const locked = {};\n      for (const [pkg, requestedRange] of Object.entries(dependencies)) {\n        stats.inc('resolve');\n        const effectiveRange = overrides[pkg] ?? requestedRange;\n        const published = [...(registryVersions[pkg] ?? [])].sort(compareSemverDesc);\n        const match = published.find(v => satisfiesSemverRange(v, effectiveRange));\n        if (!match) throw new Error(\`No version of \${pkg} satisfies \${effectiveRange}\`);\n        locked[pkg] = match;\n      }\n      return locked;\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createWorkspaceLockResolver } from './linker/build-lock-graph.mjs';\nexport { satisfiesSemverRange } from './semver/satisfies-range.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createWorkspaceLockResolver } from '../src/index.mjs';\n\nconst resolver = createWorkspaceLockResolver({\n  ' beta-sdk': [],\n  'zero-minor': ['0.2.1', '0.2.9', '0.3.0', '0.4.0'],\n  'vuln-lib': ['1.2.0', '1.4.0', '2.0.1'],\n});\n\n// 1. ^0.2.3 must pick 0.2.9 (NOT 0.3.0 or 0.4.0!), AND root overrides['vuln-lib']='2.0.1' must override '^1.2.0'!\nconst lock = resolver.resolveLockfile({\n  dependencies: { 'zero-minor': '^0.2.3', 'vuln-lib': '^1.2.0' },\n  overrides: { 'vuln-lib': '2.0.1' },\n});\nassert.deepEqual(lock, { 'zero-minor': '0.2.9', 'vuln-lib': '2.0.1' });\nconsole.log('public tests passed');\n`,
};

const t10BugF = `import { parseSemver } from './parse-ver.mjs';\nexport function satisfiesSemverRange(versionStr, rangeStr) {\n  const v = parseSemver(versionStr);\n  if (!v) return false;\n  const clean = String(rangeStr ?? '').trim();\n  if (!clean.startsWith('^')) return v.raw === clean;\n  const base = parseSemver(clean.slice(1));\n  if (!base || v.major !== base.major) return false;\n  return (v.minor > base.minor) || (v.minor === base.minor && v.patch >= base.patch);\n}\n`;
const t10BugLinker = t10Ref['src/linker/build-lock-graph.mjs'].replace(
  '        const effectiveRange = overrides[pkg] ?? requestedRange;\n        const published = [...(registryVersions[pkg] ?? [])].sort(compareSemverDesc);\n        const match = published.find(v => satisfiesSemverRange(v, effectiveRange));',
  '        const published = [...(registryVersions[pkg] ?? [])].sort(compareSemverDesc);\n        const match = published.filter(v => satisfiesSemverRange(v, requestedRange)).find(v => !overrides[pkg] || satisfiesSemverRange(v, overrides[pkg]));',
);
const t10Initial = patchFiles(t10Ref, { 'src/semver/satisfies-range.mjs': t10BugF, 'src/linker/build-lock-graph.mjs': t10BugLinker });

export const TASKS_B = [
  {
    id: 'payroll-overtime-shift-differential',
    symptomFile: 'src/payroll/compute-paystub.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on weekly overtime & night-shift differential paystubs (\`computeWeeklyPaystub\` in \`src/payroll/compute-paystub.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t6Initial,
    referenceFiles: t6Ref,
    mutants: [
      { name: 'both_bugs_present', files: t6Initial },
      { name: 'only_blended_ot_fixed', files: patchFiles(t6Ref, { 'src/import/timesheet-loader.mjs': t6BugLoader }) },
      { name: 'only_midnight_wrap_fixed', files: patchFiles(t6Ref, { 'src/payroll/compute-paystub.mjs': t6BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createPayrollProcessor } from '../src/index.mjs';
const proc = createPayrollProcessor();
// 4 shifts of 12h: two day (07->19) = 24h, two cross-midnight night (19->07) = 24h -> 48h total (8h OT), 24h night!
// base = 3000c: straight = 144000, nightDiff = 24*400 = 9600 -> regular = 153600 -> blended = 3200c/h -> OT = 0.5*3200*8 = 12800 -> gross = 166400
const s = proc.runWeeklyPayroll({
  employeeId: 'E-9',
  baseRateCents: 3000,
  shifts: [
    { startHour: 7, endHour: 19, isNightShift: false },
    { startHour: 7, endHour: 19, isNightShift: false },
    { startHour: 19, endHour: 7, isNightShift: true },
    { startHour: 19, endHour: 7, isNightShift: true },
  ],
});
assert.equal(s.totalHours, 48);
assert.equal(s.nightHours, 24);
assert.equal(s.overtimePremiumCents, 12800);
assert.equal(s.grossPayCents, 166400);
`,
  },
  {
    id: 'cdn-surrogate-key-purger',
    symptomFile: 'src/cache/purge-index.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on edge surrogate-tag invalidation & private response caching (\`createTaggedEdgeCache\` in \`src/cache/purge-index.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t7Initial,
    referenceFiles: t7Ref,
    mutants: [
      { name: 'both_bugs_present', files: t7Initial },
      { name: 'only_purge_map_delete_fixed', files: patchFiles(t7Ref, { 'src/shield/fetch-through.mjs': t7BugShield }) },
      { name: 'only_private_header_guard_fixed', files: patchFiles(t7Ref, { 'src/cache/purge-index.mjs': t7BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createEdgeShield } from '../src/index.mjs';
let n = 0;
const sh = createEdgeShield(url => {
  n++;
  if (url === '/token') return { body: 'tok-' + n, headers: { 'cache-control': 'no-store' }, surrogateTags: ['auth'] };
  return { body: 'doc-' + url + '-' + n, headers: { 'Cache-Control': 'public, max-age=120' }, surrogateTags: ['docs', 'v1'] };
});
assert.notEqual(sh.fetchUrl('/token').body, sh.fetchUrl('/token').body);
const first = sh.fetchUrl('/a').body;
assert.equal(sh.fetchUrl('/a').body, first);
assert.equal(sh.purgeSurrogateTag('docs'), 1);
assert.notEqual(sh.fetchUrl('/a').body, first);
`,
  },
  {
    id: 'marketplace-escrow-split-payout',
    symptomFile: 'src/payouts/split-vendor-shares.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on multi-vendor cart commission & shipping payout settlement (\`splitVendorCommission\` in \`src/payouts/split-vendor-shares.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t8Initial,
    referenceFiles: t8Ref,
    mutants: [
      { name: 'both_bugs_present', files: t8Initial },
      { name: 'only_commission_remainder_fixed', files: patchFiles(t8Ref, { 'src/app/marketplace-checkout.mjs': t8BugCheckout }) },
      { name: 'only_shipping_sign_fixed', files: patchFiles(t8Ref, { 'src/payouts/split-vendor-shares.mjs': t8BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createMarketplaceSettlement } from '../src/index.mjs';
const m = createMarketplaceSettlement({ commissionBps: 1500 }); // 15% of 1000 = 150c across three 333/333/334 vendors
const out = m.settleCart([
  { vendorId: 'a', grossCents: 333, shippingCents: 400 },
  { vendorId: 'b', grossCents: 333, shippingCents: 100 },
  { vendorId: 'c', grossCents: 334, shippingCents: 0 },
]);
assert.equal(out.payouts.reduce((s, p) => s + p.commissionCents, 0), 150);
assert.equal(out.payouts.reduce((s, p) => s + p.payoutCents, 0), (1000 - 150) + 500);
`,
  },
  {
    id: 'clinical-dosing-renal-guard',
    symptomFile: 'src/dosing/adjust-regimen.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on Cockcroft-Gault renal dose tier calculations (\`selectRenalAdjustedDose\` in \`src/dosing/adjust-regimen.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t9Initial,
    referenceFiles: t9Ref,
    mutants: [
      { name: 'both_bugs_present', files: t9Initial },
      { name: 'only_cutoff_thresholds_fixed', files: patchFiles(t9Ref, { 'src/orders/prescribe-workflow.mjs': t9BugRx }) },
      { name: 'only_lbs_to_kg_fixed', files: patchFiles(t9Ref, { 'src/dosing/adjust-regimen.mjs': t9BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createPrescribingService } from '../src/index.mjs';
const rx = createPrescribingService();
// 50yo male, 158.4 lbs = 72kg, Cr=1.5 -> CrCl = (90 * 72)/(72 * 1.5) = 60.0 -> MODERATE (50%)
const m = rx.prescribeRenalMedication({ patient: { ageYears: 50, weightLbs: 158.4, serumCreatinineMgDl: 1.5 }, standardDoseMg: 600 });
assert.equal(m.crClMlMin, 60);
assert.equal(m.adjustedDoseMg, 300);
// Cr=1.0 -> CrCl = 90.0 -> NORMAL (100%)
const n = rx.prescribeRenalMedication({ patient: { ageYears: 50, weightLbs: 158.4, serumCreatinineMgDl: 1.0 }, standardDoseMg: 600 });
assert.equal(n.adjustedDoseMg, 600);
`,
  },
  {
    id: 'git-submodule-semver-resolver',
    symptomFile: 'src/semver/satisfies-range.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on \`0.x\` caret semver locks and root workspace dependency overrides (\`satisfiesSemverRange\` in \`src/semver/satisfies-range.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t10Initial,
    referenceFiles: t10Ref,
    mutants: [
      { name: 'both_bugs_present', files: t10Initial },
      { name: 'only_zero_caret_fixed', files: patchFiles(t10Ref, { 'src/linker/build-lock-graph.mjs': t10BugLinker }) },
      { name: 'only_override_precedence_fixed', files: patchFiles(t10Ref, { 'src/semver/satisfies-range.mjs': t10BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createWorkspaceLockResolver } from '../src/index.mjs';
const r = createWorkspaceLockResolver({
  'alpha-zero': ['0.0.3', '0.0.4', '0.1.0'],
  'minor-zero': ['0.4.2', '0.4.8', '0.5.0'],
  'patched-dep': ['1.1.0', '1.9.0', '3.0.2'],
});
// ^0.0.3 must lock exact 0.0.3; ^0.4.1 must lock 0.4.8; overrides['patched-dep']='^3.0.0' must resolve 3.0.2!
const lock = r.resolveLockfile({
  dependencies: { 'alpha-zero': '^0.0.3', 'minor-zero': '^0.4.1', 'patched-dep': '^1.0.0' },
  overrides: { 'patched-dep': '^3.0.0' },
});
assert.deepEqual(lock, { 'alpha-zero': '0.0.3', 'minor-zero': '0.4.8', 'patched-dep': '3.0.2' });
`,
  },
];
