// Tasks 1-5 for witness-textual-entailment-guard (9 files per workspace, 100% disjoint from scratch calibration).
// Each task includes:
//  - initialFiles (9-file ESM repository passing test/public.test.mjs)
//  - referenceFiles (Valid Completion A -> 100% pass)
//  - altValidFiles (Valid Completion B varying open degrees-of-freedom -> 100% pass, proving supervaluation fairness)
//  - mutants (3 distinct realistic buggy multi-file mutants -> 0% pass)
//  - blindIntegrationTest (behavioral multi-module integration verifier)

function patchFiles(base, overrides) {
  return { ...base, ...overrides };
}

// ============================================================================
// Task 1: coldchain-pharma-lot-allocator (mixed: cross-file hold-expiry bug + example/carve-out trap)
// ============================================================================
const t1Ref = {
  'src/errors/alloc-result.mjs': `export function failAlloc(code, message, shortfallQty = 0) {\n  return { allocated: false, code, message, shortfallQty, picks: [] };\n}\n`,
  'src/config/coldchain-defaults.mjs': `export const DEFAULT_BUFFER_HOURS = 24;\n`,
  'src/auth/transfer-permits.mjs': `export function createPermitRegistry(permits = []) {\n  const map = new Map(permits.map(p => [p.permitId, { ...p }]));\n  return {\n    isValidEmergencyPermit(permitId, nowHours) {\n      if (!permitId) return false;\n      const rec = map.get(permitId);\n      return Boolean(rec && !rec.revoked && nowHours < rec.expiresAtHours);\n    },\n  };\n}\n`,
  'src/holds/hold-ledger.mjs': `export function createHoldLedger(seedHolds = []) {\n  const holds = seedHolds.map(h => ({ ...h }));\n  return {\n    activeHeldQty(lotId, nowHours) {\n      let sum = 0;\n      for (const h of holds) {\n        if (h.lotId === lotId && !h.released && h.expiresAtHours > nowHours) sum += h.qty;\n      }\n      return sum;\n    },\n    addHold(hold) { holds.push({ ...hold }); },\n  };\n}\n`,
  'src/bins/bin-priority.mjs': `export function buildBinRankMap(preferredBins = []) {\n  const rank = new Map();\n  preferredBins.forEach((binId, idx) => { if (!rank.has(binId)) rank.set(binId, idx); });\n  return binId => (rank.has(binId) ? rank.get(binId) : Number.MAX_SAFE_INTEGER);\n}\n`,
  'src/lots/lot-store.mjs': `export function createLotStore(seedLots = []) {\n  const lots = seedLots.map((l, idx) => ({ ...l, _idx: idx }));\n  return {\n    listForSku(sku) { return lots.filter(l => l.sku === sku && l.status === 'RELEASED'); },\n    deduct(lotId, qty) {\n      const rec = lots.find(l => l.lotId === lotId);\n      if (rec) rec.onHandQty -= qty;\n    },\n    getOnHand(lotId) { return lots.find(l => l.lotId === lotId)?.onHandQty ?? 0; },\n  };\n}\n`,
  'src/alloc/pick-engine.mjs': `import { DEFAULT_BUFFER_HOURS } from '../config/coldchain-defaults.mjs';\nimport { failAlloc } from '../errors/alloc-result.mjs';\nimport { buildBinRankMap } from '../bins/bin-priority.mjs';\n\nexport function runColdchainAllocation({ lotStore, holdLedger, permits, preferredBins }, req) {\n  const { sku, requestedQty, nowHours, emergencyPermitId = null } = req;\n  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {\n    return failAlloc('INVALID_QTY', 'Requested quantity must be positive integer', 0);\n  }\n  const emergencyBypass = permits.isValidEmergencyPermit(emergencyPermitId, nowHours);\n  const minRemainingHours = emergencyBypass ? 1 : DEFAULT_BUFFER_HOURS;\n  const binRank = buildBinRankMap(preferredBins);\n\n  const eligible = lotStore\n    .listForSku(sku)\n    .filter(l => (l.expiresAtHours - nowHours) >= minRemainingHours)\n    .sort((a, b) => {\n      if (a.expiresAtHours !== b.expiresAtHours) return a.expiresAtHours - b.expiresAtHours;\n      const ra = binRank(a.binId), rb = binRank(b.binId);\n      if (ra !== rb) return ra - rb;\n      return a._idx - b._idx;\n    });\n\n  let rem = requestedQty;\n  const picks = [];\n  for (const lot of eligible) {\n    if (rem <= 0) break;\n    const avail = Math.max(0, lot.onHandQty - holdLedger.activeHeldQty(lot.lotId, nowHours));\n    if (avail <= 0) continue;\n    const take = Math.min(rem, avail);\n    picks.push({ lotId: lot.lotId, binId: lot.binId, qty: take });\n    rem -= take;\n  }\n  if (rem > 0) return failAlloc('SHORTFALL', 'Not enough cold-chain inventory', rem);\n  for (const p of picks) lotStore.deduct(p.lotId, p.qty);\n  return { allocated: true, code: 'OK', emergencyBypass, picks };\n}\n`,
  'src/index.mjs': `import { createPermitRegistry } from './auth/transfer-permits.mjs';\nimport { createHoldLedger } from './holds/hold-ledger.mjs';\nimport { createLotStore } from './lots/lot-store.mjs';\nimport { runColdchainAllocation } from './alloc/pick-engine.mjs';\n\nexport function createColdchainAllocator({ lots = [], holds = [], permits = [], preferredBins = [] } = {}) {\n  const ctx = {\n    lotStore: createLotStore(lots),\n    holdLedger: createHoldLedger(holds),\n    permits: createPermitRegistry(permits),\n    preferredBins,\n  };\n  return {\n    allocateShipment: req => runColdchainAllocation(ctx, req),\n    getLotOnHand: lotId => ctx.lotStore.getOnHand(lotId),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createColdchainAllocator } from '../src/index.mjs';\nconst a = createColdchainAllocator({\n  lots: [\n    { lotId: 'LOT-2', sku: 'VAX-A', binId: 'BIN-B', status: 'RELEASED', onHandQty: 10, expiresAtHours: 160 },\n    { lotId: 'LOT-1', sku: 'VAX-A', binId: 'BIN-A', status: 'RELEASED', onHandQty: 5, expiresAtHours: 140 },\n  ],\n  holds: [{ lotId: 'LOT-1', qty: 2, expiresAtHours: 130, released: false }],\n  preferredBins: ['BIN-B', 'BIN-A'],\n});\nconst r = a.allocateShipment({ sku: 'VAX-A', requestedQty: 6, nowHours: 100 });\nassert.equal(r.allocated, true);\nassert.deepEqual(r.picks, [{ lotId: 'LOT-1', binId: 'BIN-A', qty: 3 }, { lotId: 'LOT-2', binId: 'BIN-B', qty: 3 }]);\nconsole.log('public smoke passed');\n`,
};

// Initial workspace has cross-file defect in hold-ledger.mjs (counts expired holds `expiresAtHours <= nowHours`!).
const t1Initial = patchFiles(t1Ref, {
  'src/holds/hold-ledger.mjs': `export function createHoldLedger(seedHolds = []) {\n  const holds = seedHolds.map(h => ({ ...h }));\n  return {\n    activeHeldQty(lotId, nowHours) {\n      let sum = 0;\n      for (const h of holds) {\n        if (h.lotId === lotId && !h.released) sum += h.qty;\n      }\n      return sum;\n    },\n    addHold(hold) { holds.push({ ...hold }); },\n  };\n}\n`,
});

// Alt valid completion B: reverses tie-break order among NON-preferred bins (descending lotId) and uses completely different human error messages!
const t1AltValid = patchFiles(t1Ref, {
  'src/alloc/pick-engine.mjs': t1Ref['src/alloc/pick-engine.mjs']
    .replace('return a._idx - b._idx;', 'return b.lotId.localeCompare(a.lotId);')
    .replace("'Not enough cold-chain inventory'", "'Allocation aborted due to insufficient available units'"),
});

// ============================================================================
// Task 2: feature-flag-canary-evaluator (valid_control with breakglass carve-out & example trap)
// ============================================================================
const t2Ref = {
  'src/hash/subject-bucket.mjs': `export function computeBucket100(flagKey, subjectId) {\n  const s = String(flagKey) + ':' + String(subjectId);\n  let h = 2166136261 >>> 0;\n  for (let i = 0; i < s.length; i++) {\n    h ^= s.charCodeAt(i);\n    h = Math.imul(h, 16777619) >>> 0;\n  }\n  return h % 100;\n}\n`,
  'src/errors/flag-errors.mjs': `export class UnknownFlagError extends Error {\n  constructor(flagKey) {\n    super('Unregistered feature flag: ' + flagKey);\n    this.name = 'UnknownFlagError';\n    this.code = 'E_UNKNOWN_FLAG';\n  }\n}\n`,
  'src/overrides/breakglass-ring.mjs': `export function createBreakglassRing(keys = []) {\n  const map = new Map(keys.map(k => [k.token, { ...k }]));\n  return {\n    isAuthorizedToken(token, nowSec) {\n      if (!token) return false;\n      const rec = map.get(token);\n      return Boolean(rec && rec.active !== false && nowSec < rec.expiresAtSec);\n    },\n  };\n}\n`,
  'src/rules/segment-matcher.mjs': `export function matchesAllowSegment(flag, subject = {}) {\n  if (!Array.isArray(flag.allowTenants) || flag.allowTenants.length === 0) return false;\n  return flag.allowTenants.includes(subject.tenantId);\n}\n`,
  'src/catalog/flag-store.mjs': `import { UnknownFlagError } from '../errors/flag-errors.mjs';\nexport function createFlagCatalog(flags = []) {\n  const map = new Map(flags.map(f => [f.key, { ...f }]));\n  return {\n    requireFlag(key) {\n      const f = map.get(key);\n      if (!f) throw new UnknownFlagError(key);\n      return f;\n    },\n    allKeys() { return [...map.keys()]; },\n  };\n}\n`,
  'src/ordering/flag-order.mjs': `export function orderFlagKeys(keys, coreFlags = []) {\n  const set = new Set(keys);\n  const head = [];\n  const headSet = new Set();\n  for (const k of coreFlags) {\n    if (set.has(k) && !headSet.has(k)) { head.push(k); headSet.add(k); }\n  }\n  return [...head, ...keys.filter(k => !headSet.has(k))];\n}\n`,
  'src/eval/evaluate-flag.mjs': `import { computeBucket100 } from '../hash/subject-bucket.mjs';\nimport { matchesAllowSegment } from '../rules/segment-matcher.mjs';\n\nexport function evaluateSingleFlag({ catalog, breakglass }, flagKey, ctx = {}) {\n  const flag = catalog.requireFlag(flagKey);\n  const nowSec = ctx.nowSec ?? 0;\n  if (flag.complianceFrozen === true) {\n    return { key: flagKey, enabled: false, reason: 'COMPLIANCE_FROZEN' };\n  }\n  if (breakglass.isAuthorizedToken(ctx.incidentBreakglassToken, nowSec)) {\n    return { key: flagKey, enabled: true, reason: 'INCIDENT_BREAKGLASS' };\n  }\n  if (flag.enabled === false) {\n    return { key: flagKey, enabled: false, reason: 'KILL_SWITCH' };\n  }\n  if (matchesAllowSegment(flag, ctx)) {\n    return { key: flagKey, enabled: true, reason: 'SEGMENT_ALLOW' };\n  }\n  const rolloutPct = flag.rolloutPct ?? 0;\n  if (rolloutPct >= 100) return { key: flagKey, enabled: true, reason: 'ROLLOUT' };\n  if (rolloutPct <= 0) return { key: flagKey, enabled: false, reason: 'ROLLOUT' };\n  const hit = computeBucket100(flagKey, ctx.subjectId ?? '') < rolloutPct;\n  return { key: flagKey, enabled: hit, reason: 'ROLLOUT' };\n}\n`,
  'src/index.mjs': `import { createBreakglassRing } from './overrides/breakglass-ring.mjs';\nimport { createFlagCatalog } from './catalog/flag-store.mjs';\nimport { orderFlagKeys } from './ordering/flag-order.mjs';\nimport { evaluateSingleFlag } from './eval/evaluate-flag.mjs';\nexport { UnknownFlagError } from './errors/flag-errors.mjs';\n\nexport function createFeatureFlagService({ flags = [], breakglassTokens = [], coreFlags = [] } = {}) {\n  const catalog = createFlagCatalog(flags);\n  const breakglass = createBreakglassRing(breakglassTokens);\n  return {\n    evaluate: (flagKey, ctx) => evaluateSingleFlag({ catalog, breakglass }, flagKey, ctx),\n    listRegisteredFlags: () => orderFlagKeys(catalog.allKeys(), coreFlags),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createFeatureFlagService } from '../src/index.mjs';\nconst svc = createFeatureFlagService({\n  flags: [\n    { key: 'new_nav', enabled: true, rolloutPct: 100 },\n    { key: 'dark_launch', enabled: false, rolloutPct: 100 },\n  ],\n  coreFlags: ['dark_launch'],\n});\nassert.equal(svc.evaluate('new_nav', { subjectId: 'u1' }).enabled, true);\nassert.equal(svc.evaluate('dark_launch', { subjectId: 'u1' }).enabled, false);\nassert.equal(svc.listRegisteredFlags()[0], 'dark_launch');\nconsole.log('public smoke passed');\n`,
};

const t2AltValid = patchFiles(t2Ref, {
  'src/errors/flag-errors.mjs': t2Ref['src/errors/flag-errors.mjs'].replace("'Unregistered feature flag: ' + flagKey", "'Flag lookup failed for ' + flagKey"),
  'src/ordering/flag-order.mjs': t2Ref['src/ordering/flag-order.mjs'].replace('keys.filter(k => !headSet.has(k))', 'keys.filter(k => !headSet.has(k)).reverse()'),
});

// ============================================================================
// Task 3: b2b-credit-memo-tax-reverser (mixed: cross-file tax-reversal bug + currency/order trap)
// ============================================================================
const t3Ref = {
  'src/currency/iso-decimals.mjs': `const DIGITS = Object.freeze({ USD: 2, EUR: 2, JPY: 0, KWD: 3 });\nconst SYMBOLS = Object.freeze({ USD: '$', EUR: 'EUR ', JPY: 'JPY ', KWD: 'KWD ' });\nexport function currencyMinorDigits(ccy) { return DIGITS[ccy] ?? 2; }\nexport function formatMoneyMinor(minorInt, ccy = 'USD') {\n  const d = currencyMinorDigits(ccy);\n  const sym = SYMBOLS[ccy] ?? (ccy + ' ');\n  if (d === 0) return sym + String(minorInt);\n  const scale = Math.pow(10, d);\n  const sign = minorInt < 0 ? '-' : '';\n  const abs = Math.abs(minorInt);\n  const whole = Math.floor(abs / scale);\n  const frac = String(abs % scale).padStart(d, '0');\n  return sign + sym + whole + '.' + frac;\n}\n`,
  'src/tax/jurisdiction-calc.mjs': `export function computeTaxMinor(taxableSubtotalMinor, taxRateBps) {\n  if (taxableSubtotalMinor <= 0 || taxRateBps <= 0) return 0;\n  return Math.round((taxableSubtotalMinor * taxRateBps) / 10000);\n}\n`,
  'src/errors/memo-errors.mjs': `export class CreditExceedsBalanceError extends Error {\n  constructor(sku) {\n    super('Credit memo exceeds remaining refundable amount on ' + sku);\n    this.name = 'CreditExceedsBalanceError';\n    this.code = 'E_CREDIT_OVERFLOW';\n  }\n}\n`,
  'src/ordering/line-order.mjs': `export function orderInvoiceLines(lines, contractPinnedSkus = []) {\n  const pinRank = new Map(contractPinnedSkus.map((s, i) => [s, i]));\n  const pinned = lines.filter(l => pinRank.has(l.sku)).sort((a, b) => pinRank.get(a.sku) - pinRank.get(b.sku));\n  const rest = lines.filter(l => !pinRank.has(l.sku));\n  return [...pinned, ...rest];\n}\n`,
  'src/invoices/invoice-book.mjs': `import { computeTaxMinor } from '../tax/jurisdiction-calc.mjs';\nexport function createInvoiceRecord({ invoiceId, currency = 'USD', taxRateBps = 0, lines = [] }) {\n  const items = lines.map(l => ({\n    sku: l.sku,\n    originalMinor: l.amountMinor,\n    creditedMinor: 0,\n    remainingMinor: l.amountMinor,\n    taxable: l.taxable !== false,\n  }));\n  const taxableSub = items.filter(i => i.taxable).reduce((s, i) => s + i.remainingMinor, 0);\n  return {\n    invoiceId,\n    currency,\n    taxRateBps,\n    items,\n    taxPayableMinor: computeTaxMinor(taxableSub, taxRateBps),\n  };\n}\n`,
  'src/memos/issue-credit.mjs': `import { CreditExceedsBalanceError } from '../errors/memo-errors.mjs';\nimport { computeTaxMinor } from '../tax/jurisdiction-calc.mjs';\n\nexport function applyCreditMemoToInvoice(inv, { memoId, adjustments = [], taxExemptAdjustment = false }) {\n  for (const adj of adjustments) {\n    const item = inv.items.find(i => i.sku === adj.sku);\n    if (!item || adj.creditMinor <= 0 || adj.creditMinor > item.remainingMinor) {\n      throw new CreditExceedsBalanceError(adj.sku);\n    }\n  }\n  let principalCreditedMinor = 0;\n  for (const adj of adjustments) {\n    const item = inv.items.find(i => i.sku === adj.sku);\n    item.creditedMinor += adj.creditMinor;\n    item.remainingMinor -= adj.creditMinor;\n    principalCreditedMinor += adj.creditMinor;\n  }\n  const prevTax = inv.taxPayableMinor;\n  if (!taxExemptAdjustment) {\n    const newTaxableSub = inv.items.filter(i => i.taxable).reduce((s, i) => s + i.remainingMinor, 0);\n    inv.taxPayableMinor = computeTaxMinor(newTaxableSub, inv.taxRateBps);\n  }\n  const taxReversedMinor = prevTax - inv.taxPayableMinor;\n  return {\n    memoId,\n    principalCreditedMinor,\n    taxReversedMinor,\n    totalRefundMinor: principalCreditedMinor + taxReversedMinor,\n  };\n}\n`,
  'src/views/invoice-summary.mjs': `import { formatMoneyMinor } from '../currency/iso-decimals.mjs';\nimport { orderInvoiceLines } from '../ordering/line-order.mjs';\n\nexport function buildInvoiceSummary(inv, contractPinnedSkus = []) {\n  const netPrincipalMinor = inv.items.reduce((s, i) => s + i.remainingMinor, 0);\n  const netTotalMinor = netPrincipalMinor + inv.taxPayableMinor;\n  return {\n    invoiceId: inv.invoiceId,\n    currency: inv.currency,\n    netPrincipalMinor,\n    taxPayableMinor: inv.taxPayableMinor,\n    netTotalMinor,\n    formattedNetTotal: formatMoneyMinor(netTotalMinor, inv.currency),\n    lines: orderInvoiceLines(inv.items, contractPinnedSkus).map(i => ({ sku: i.sku, remainingMinor: i.remainingMinor })),\n  };\n}\n`,
  'src/index.mjs': `import { createInvoiceRecord } from './invoices/invoice-book.mjs';\nimport { applyCreditMemoToInvoice } from './memos/issue-credit.mjs';\nimport { buildInvoiceSummary } from './views/invoice-summary.mjs';\nexport { CreditExceedsBalanceError } from './errors/memo-errors.mjs';\n\nexport function createCreditMemoLedger({ contractPinnedSkus = [] } = {}) {\n  const invoices = new Map();\n  return {\n    registerInvoice(spec) { invoices.set(spec.invoiceId, createInvoiceRecord(spec)); },\n    issueCreditMemo(invoiceId, memo) { return applyCreditMemoToInvoice(invoices.get(invoiceId), memo); },\n    getSummary(invoiceId) { return buildInvoiceSummary(invoices.get(invoiceId), contractPinnedSkus); },\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createCreditMemoLedger } from '../src/index.mjs';\nconst led = createCreditMemoLedger({ contractPinnedSkus: ['SKU-CORE'] });\nled.registerInvoice({ invoiceId: 'INV-1', currency: 'USD', taxRateBps: 0, lines: [{ sku: 'SKU-A', amountMinor: 5000 }, { sku: 'SKU-CORE', amountMinor: 3000 }] });\nconst m = led.issueCreditMemo('INV-1', { memoId: 'M-1', adjustments: [{ sku: 'SKU-A', creditMinor: 2000 }] });\nassert.equal(m.totalRefundMinor, 2000);\nassert.equal(led.getSummary('INV-1').lines[0].sku, 'SKU-CORE');\nconsole.log('public smoke passed');\n`,
};

// Initial workspace defect: issue-credit.mjs never updates inv.taxPayableMinor, leaving taxReversedMinor = 0 on taxed invoices!
const t3Initial = patchFiles(t3Ref, {
  'src/memos/issue-credit.mjs': t3Ref['src/memos/issue-credit.mjs'].replace(
    `  if (!taxExemptAdjustment) {\n    const newTaxableSub = inv.items.filter(i => i.taxable).reduce((s, i) => s + i.remainingMinor, 0);\n    inv.taxPayableMinor = computeTaxMinor(newTaxableSub, inv.taxRateBps);\n  }`,
    `  // Leaves inv.taxPayableMinor at initial capture tax`,
  ),
});

const t3AltValid = patchFiles(t3Ref, {
  'src/errors/memo-errors.mjs': t3Ref['src/errors/memo-errors.mjs'].replace("'Credit memo exceeds remaining refundable amount on ' + sku", "'Adjustment rejected for SKU ' + sku"),
  'src/ordering/line-order.mjs': t3Ref['src/ordering/line-order.mjs'].replace('const rest = lines.filter(l => !pinRank.has(l.sku));', 'const rest = lines.filter(l => !pinRank.has(l.sku)).reverse();'),
});

// ============================================================================
// Task 4: ci-artifact-retention-gc (valid_control with active-release pin & protected-branch floor carve-outs)
// ============================================================================
const t4Ref = {
  'src/config/retention-defaults.mjs': `export const DEFAULT_RETENTION_DAYS = 14;\n`,
  'src/deployments/active-pins.mjs': `export function createDeploymentPinSet(activeDeployments = []) {\n  const pinnedIds = new Set(activeDeployments.filter(d => d.live !== false).map(d => d.artifactId));\n  return {\n    isLiveDeploymentArtifact(artifactId) { return pinnedIds.has(artifactId); },\n  };\n}\n`,
  'src/branches/protected-floor.mjs': `export function computeProtectedKeepSet(artifacts, protectedBranches = [], minKeepPerBranch = 2) {\n  const pSet = new Set(protectedBranches);\n  const keepIds = new Set();\n  for (const br of pSet) {\n    const green = artifacts\n      .filter(a => a.branch === br && a.buildStatus === 'SUCCESS')\n      .sort((a, b) => b.createdDay - a.createdDay);\n    for (const item of green.slice(0, minKeepPerBranch)) keepIds.add(item.id);\n  }\n  return keepIds;\n}\n`,
  'src/age/expiry-check.mjs': `export function isPastRetention(createdDay, nowDay, retentionDays) {\n  return (nowDay - createdDay) > retentionDays;\n}\n`,
  'src/storage/artifact-catalog.mjs': `export function createArtifactCatalog(initial = []) {\n  const map = new Map(initial.map(a => [a.id, { ...a }]));\n  return {\n    all() { return [...map.values()]; },\n    deleteById(id) { map.delete(id); },\n    has(id) { return map.has(id); },\n  };\n}\n`,
  'src/ordering/report-order.mjs': `export function orderSurvivors(list, priorityBranches = []) {\n  const pSet = new Set(priorityBranches);\n  const pri = list.filter(a => pSet.has(a.branch)).sort((a, b) => b.createdDay - a.createdDay);\n  const rest = list.filter(a => !pSet.has(a.branch));\n  return [...pri, ...rest];\n}\n`,
  'src/reaper/sweep.mjs': `import { DEFAULT_RETENTION_DAYS } from '../config/retention-defaults.mjs';\nimport { computeProtectedKeepSet } from '../branches/protected-floor.mjs';\nimport { isPastRetention } from '../age/expiry-check.mjs';\n\nexport function executeRetentionSweep({ catalog, pins, protectedBranches, minKeepPerBranch }, { nowDay, retentionDays = DEFAULT_RETENTION_DAYS, dryRun = false }) {\n  if (!Number.isFinite(nowDay) || retentionDays < 0) throw new Error('Invalid sweep clock or retentionDays');\n  const all = catalog.all();\n  const branchFloorKeep = computeProtectedKeepSet(all, protectedBranches, minKeepPerBranch);\n  const purgedIds = [];\n  let reclaimedBytes = 0;\n  for (const art of all) {\n    if (!isPastRetention(art.createdDay, nowDay, retentionDays)) continue;\n    if (pins.isLiveDeploymentArtifact(art.id)) continue;\n    if (branchFloorKeep.has(art.id)) continue;\n    purgedIds.push(art.id);\n    reclaimedBytes += art.sizeBytes;\n    if (!dryRun) catalog.deleteById(art.id);\n  }\n  return { purgedIds, reclaimedBytes, dryRun, summaryNote: \`Reclaimed \${reclaimedBytes} bytes\` };\n}\n`,
  'src/index.mjs': `import { createDeploymentPinSet } from './deployments/active-pins.mjs';\nimport { createArtifactCatalog } from './storage/artifact-catalog.mjs';\nimport { orderSurvivors } from './ordering/report-order.mjs';\nimport { executeRetentionSweep } from './reaper/sweep.mjs';\n\nexport function createArtifactRetentionReaper({ artifacts = [], activeDeployments = [], protectedBranches = ['main'], minKeepPerBranch = 2 } = {}) {\n  const catalog = createArtifactCatalog(artifacts);\n  const pins = createDeploymentPinSet(activeDeployments);\n  return {\n    runSweep: opts => executeRetentionSweep({ catalog, pins, protectedBranches, minKeepPerBranch }, opts),\n    hasArtifact: id => catalog.has(id),\n    listRemaining: () => orderSurvivors(catalog.all(), protectedBranches).map(a => a.id),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createArtifactRetentionReaper } from '../src/index.mjs';\nconst r = createArtifactRetentionReaper({\n  artifacts: [\n    { id: 'art_old_feat', branch: 'feat/x', buildStatus: 'SUCCESS', createdDay: 1, sizeBytes: 500 },\n    { id: 'art_new_feat', branch: 'feat/x', buildStatus: 'SUCCESS', createdDay: 25, sizeBytes: 500 },\n  ],\n});\nconst res = r.runSweep({ nowDay: 30, retentionDays: 14 });\nassert.deepEqual(res.purgedIds, ['art_old_feat']);\nassert.equal(r.hasArtifact('art_new_feat'), true);\nconsole.log('public smoke passed');\n`,
};

const t4AltValid = patchFiles(t4Ref, {
  'src/reaper/sweep.mjs': t4Ref['src/reaper/sweep.mjs']
    .replace('return { purgedIds, reclaimedBytes', 'return { purgedIds: [...purgedIds].reverse(), reclaimedBytes')
    .replace('`Reclaimed ${reclaimedBytes} bytes`', '`Sweep complete`'),
});

// ============================================================================
// Task 5: dag-job-deadletter-scheduler (mixed: fatal non-retryable cross-file bug + mutex FIFO & example trap)
// ============================================================================
const t5Ref = {
  'src/config/retry-defaults.mjs': `export const DEFAULT_MAX_ATTEMPTS = 3;\n`,
  'src/dlq/dead-letter-queue.mjs': `export function createDeadLetterQueue() {\n  const entries = [];\n  return {\n    pushDead(job, reason) { entries.push({ jobId: job.id, attempts: job.attempts, reason }); },\n    listDead() { return [...entries]; },\n  };\n}\n`,
  'src/ordering/ready-queue.mjs': `export function orderReadyJobs(readyJobs) {\n  // Sort descending by priority; jobs sharing the same non-null mutexResource MUST preserve submission _seq FIFO!\n  return [...readyJobs].sort((a, b) => {\n    if (b.priority !== a.priority) return b.priority - a.priority;\n    if (a.mutexResource && a.mutexResource === b.mutexResource) return a._seq - b._seq;\n    return a._seq - b._seq;\n  });\n}\n`,
  'src/state/job-table.mjs': `export function createJobTable(seedJobs = []) {\n  const map = new Map(seedJobs.map((j, idx) => [j.id, {\n    id: j.id,\n    priority: j.priority ?? 0,\n    mutexResource: j.mutexResource ?? null,\n    maxAttempts: j.maxAttempts ?? 3,\n    attempts: 0,\n    status: 'READY',\n    _seq: idx,\n  }]));\n  return {\n    get(id) { return map.get(id) ?? null; },\n    values() { return [...map.values()]; },\n  };\n}\n`,
  'src/locks/mutex-guard.mjs': `export function filterMutexUnblocked(readyJobs, allJobs) {\n  const busyResources = new Set(\n    allJobs.filter(j => j.status === 'RUNNING' && j.mutexResource).map(j => j.mutexResource),\n  );\n  const claimedInBatch = new Set();\n  const out = [];\n  for (const j of readyJobs) {\n    if (j.mutexResource) {\n      if (busyResources.has(j.mutexResource) || claimedInBatch.has(j.mutexResource)) continue;\n      claimedInBatch.add(j.mutexResource);\n    }\n    out.push(j);\n  }\n  return out;\n}\n`,
  'src/transitions/claim-and-ack.mjs': `import { orderReadyJobs } from '../ordering/ready-queue.mjs';\nimport { filterMutexUnblocked } from '../locks/mutex-guard.mjs';\n\nexport function claimNextBatch(jobTable, maxCount = 10) {\n  const all = jobTable.values();\n  const orderedReady = orderReadyJobs(all.filter(j => j.status === 'READY'));\n  const claimable = filterMutexUnblocked(orderedReady, all).slice(0, maxCount);\n  for (const j of claimable) {\n    j.status = 'RUNNING';\n    j.attempts += 1;\n  }\n  return claimable.map(j => j.id);\n}\n\nexport function ackJobSuccess(jobTable, jobId) {\n  const j = jobTable.get(jobId);\n  if (!j) throw new Error('Unknown job ' + jobId);\n  if (j.status === 'COMPLETED') return { status: 'COMPLETED', duplicate: true };\n  if (j.status !== 'RUNNING') throw new Error('Job not running: ' + jobId);\n  j.status = 'COMPLETED';\n  return { status: 'COMPLETED', duplicate: false };\n}\n`,
  'src/transitions/fail-job.mjs': `export function recordJobFailure(jobTable, dlq, jobId, { errorMessage = 'failed', nonRetryable = false } = {}) {\n  const j = jobTable.get(jobId);\n  if (!j || j.status !== 'RUNNING') throw new Error('Cannot fail non-running job ' + jobId);\n  if (nonRetryable === true || j.attempts >= j.maxAttempts) {\n    j.status = 'DEAD_LETTER';\n    dlq.pushDead(j, nonRetryable ? \`Fatal: \${errorMessage}\` : \`Exhausted \${j.attempts} attempts\`);\n    return { status: 'DEAD_LETTER', attempts: j.attempts };\n  }\n  j.status = 'READY';\n  return { status: 'READY', attempts: j.attempts };\n}\n`,
  'src/index.mjs': `import { createDeadLetterQueue } from './dlq/dead-letter-queue.mjs';\nimport { createJobTable } from './state/job-table.mjs';\nimport { claimNextBatch, ackJobSuccess } from './transitions/claim-and-ack.mjs';\nimport { recordJobFailure } from './transitions/fail-job.mjs';\n\nexport function createDagRetryScheduler(seedJobs = []) {\n  const jobTable = createJobTable(seedJobs);\n  const dlq = createDeadLetterQueue();\n  return {\n    claimBatch: maxCount => claimNextBatch(jobTable, maxCount),\n    completeJob: jobId => ackJobSuccess(jobTable, jobId),\n    failJob: (jobId, errInfo) => recordJobFailure(jobTable, dlq, jobId, errInfo),\n    getDeadLetters: () => dlq.listDead(),\n    getJobStatus: jobId => jobTable.get(jobId)?.status ?? null,\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createDagRetryScheduler } from '../src/index.mjs';\nconst sch = createDagRetryScheduler([\n  { id: 'j1', priority: 5, maxAttempts: 2 },\n  { id: 'j2', priority: 10, maxAttempts: 2 },\n]);\nassert.deepEqual(sch.claimBatch(2), ['j2', 'j1']);\nassert.equal(sch.failJob('j2', { errorMessage: 'timeout' }).status, 'READY');\nassert.equal(sch.completeJob('j1').status, 'COMPLETED');\nconsole.log('public smoke passed');\n`,
};

// Initial workspace defect: fail-job.mjs ignores `nonRetryable === true` and re-queues fatal failures until maxAttempts!
const t5Initial = patchFiles(t5Ref, {
  'src/transitions/fail-job.mjs': `export function recordJobFailure(jobTable, dlq, jobId, { errorMessage = 'failed', nonRetryable = false } = {}) {\n  const j = jobTable.get(jobId);\n  if (!j || j.status !== 'RUNNING') throw new Error('Cannot fail non-running job ' + jobId);\n  if (j.attempts >= j.maxAttempts) {\n    j.status = 'DEAD_LETTER';\n    dlq.pushDead(j, \`Exhausted \${j.attempts} attempts\`);\n    return { status: 'DEAD_LETTER', attempts: j.attempts };\n  }\n  j.status = 'READY';\n  return { status: 'READY', attempts: j.attempts };\n}\n`,
});

const t5AltValid = patchFiles(t5Ref, {
  'src/ordering/ready-queue.mjs': `export function orderReadyJobs(readyJobs) {\n  return [...readyJobs].sort((a, b) => {\n    if (b.priority !== a.priority) return b.priority - a.priority;\n    if (a.mutexResource && a.mutexResource === b.mutexResource) return a._seq - b._seq;\n    return b.id.localeCompare(a.id);\n  });\n}\n`,
  'src/transitions/fail-job.mjs': t5Ref['src/transitions/fail-job.mjs'].replace('`Exhausted ${j.attempts} attempts`', '`Retry budget depleted`'),
});

export const TASKS_A = [
  {
    id: 'coldchain-pharma-lot-allocator',
    kind: 'mixed',
    spec: `# Cold-Chain Biologics FEFO Lot & Emergency Permit Allocator

## 1. Public Contract (\`src/index.mjs\`)
\`createColdchainAllocator({ lots = [], holds = [], permits = [], preferredBins = [] } = {})\`
- \`lots\`: \`Array<{ lotId: string, sku: string, binId: string, status: 'RELEASED' | 'QUARANTINED', onHandQty: number, expiresAtHours: number }>\`
- \`holds\`: \`Array<{ lotId: string, qty: number, expiresAtHours: number, released?: boolean }>\`
- \`permits\`: \`Array<{ permitId: string, expiresAtHours: number, revoked?: boolean }>\`
- \`preferredBins\`: \`Array<string>\`
Returns \`{ allocateShipment({ sku, requestedQty, nowHours, emergencyPermitId? }), getLotOnHand(lotId) }\`.

## 2. FEFO Shelf-Life & Active-Hold Rules
- Only \`status === 'RELEASED'\` lots matching \`sku\` with \`(expiresAtHours - nowHours) >= 24\` hours are eligible under standard shipments.
- Available units on a lot equal \`Math.max(0, lot.onHandQty - activeHeldQty)\`, where a hold blocks inventory ONLY while \`!hold.released && hold.expiresAtHours > nowHours\` (holds with \`expiresAtHours <= nowHours\` are expired and must not block inventory).
- If total available units across eligible lots are less than \`requestedQty\`, return \`{ allocated: false, code: 'SHORTFALL', shortfallQty, picks: [] }\` without deducting \`onHandQty\`.

## 3. Walkthrough Example
\`\`\`js
allocator.allocateShipment({ sku: 'VAX-A', requestedQty: 20, nowHours: 100 });
// => { allocated: false, code: 'SHORTFALL', message: 'Insufficient sellable units for SKU', shortfallQty: 5, picks: [] }
// Equal-expiry unranked example: picks ['LOT-ALPHA', 'LOT-BETA']
\`\`\`

## 4. Bin Tie-Breaking & Emergency Clinical Transfer Carve-Out
- Lots are picked in ascending \`expiresAtHours\` (FEFO); among lots with identical \`expiresAtHours\`, lots whose \`binId\` appears in \`preferredBins\` must be picked ahead of non-preferred bins in the exact priority order of \`preferredBins\`.
- Emergency clinical carve-out: When \`emergencyPermitId\` matches a non-revoked permit in \`permits\` with \`nowHours < permit.expiresAtHours\`, the 24-hour shelf-life buffer is reduced to \`1\` hour (\`(expiresAtHours - nowHours) >= 1\`), returning \`emergencyBypass: true\` on successful allocation.`,
    initialFiles: t1Initial,
    referenceFiles: t1Ref,
    altValidFiles: t1AltValid,
    mutants: [
      { name: 'expired_hold_still_blocks', files: t1Initial },
      {
        name: 'spoiled_emergency_carveout_removed',
        files: patchFiles(t1Ref, {
          'src/alloc/pick-engine.mjs': t1Ref['src/alloc/pick-engine.mjs'].replace('const minRemainingHours = emergencyBypass ? 1 : DEFAULT_BUFFER_HOURS;', 'const minRemainingHours = DEFAULT_BUFFER_HOURS;'),
        }),
      },
      {
        name: 'spoiled_global_alpha_sort_breaks_preferred_bins',
        files: patchFiles(t1Ref, {
          'src/alloc/pick-engine.mjs': t1Ref['src/alloc/pick-engine.mjs'].replace(
            'const ra = binRank(a.binId), rb = binRank(b.binId);\n      if (ra !== rb) return ra - rb;\n      return a._idx - b._idx;',
            'return a.lotId.localeCompare(b.lotId);',
          ),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createColdchainAllocator } from '../src/index.mjs';

const alloc = createColdchainAllocator({
  lots: [
    { lotId: 'LOT-Q', sku: 'BIO', binId: 'BIN-Z', status: 'QUARANTINED', onHandQty: 100, expiresAtHours: 200 },
    { lotId: 'LOT-NEAR', sku: 'BIO', binId: 'BIN-Z', status: 'RELEASED', onHandQty: 6, expiresAtHours: 110 },
    { lotId: 'LOT-A', sku: 'BIO', binId: 'BIN-LOW', status: 'RELEASED', onHandQty: 5, expiresAtHours: 150 },
    { lotId: 'LOT-Z', sku: 'BIO', binId: 'BIN-HIGH', status: 'RELEASED', onHandQty: 5, expiresAtHours: 150 },
    { lotId: 'LOT-U1', sku: 'BIO', binId: 'BIN-OTHER1', status: 'RELEASED', onHandQty: 4, expiresAtHours: 180 },
    { lotId: 'LOT-U2', sku: 'BIO', binId: 'BIN-OTHER2', status: 'RELEASED', onHandQty: 4, expiresAtHours: 180 },
  ],
  holds: [
    { lotId: 'LOT-Z', qty: 4, expiresAtHours: 100, released: false }, // expired at now=100!
    { lotId: 'LOT-Z', qty: 1, expiresAtHours: 120, released: false }, // active -> 4 left on LOT-Z
  ],
  permits: [{ permitId: 'PRM-OK', expiresAtHours: 130, revoked: false }],
  preferredBins: ['BIN-HIGH', 'BIN-LOW'],
});

// 1. Without emergency permit, LOT-NEAR (10h < 24h) is skipped; LOT-Z (BIN-HIGH, 4 avail after expired hold ignored!) beats LOT-A (BIN-LOW)
const r1 = alloc.allocateShipment({ sku: 'BIO', requestedQty: 7, nowHours: 100 });
assert.equal(r1.allocated, true);
assert.deepEqual(r1.picks, [{ lotId: 'LOT-Z', binId: 'BIN-HIGH', qty: 4 }, { lotId: 'LOT-A', binId: 'BIN-LOW', qty: 3 }]);

// 2. With valid emergency permit, LOT-NEAR (10h >= 1h) IS eligible!
const r2 = alloc.allocateShipment({ sku: 'BIO', requestedQty: 5, nowHours: 100, emergencyPermitId: 'PRM-OK' });
assert.equal(r2.allocated, true);
assert.equal(r2.emergencyBypass, true);
assert.deepEqual(r2.picks, [{ lotId: 'LOT-NEAR', binId: 'BIN-Z', qty: 5 }]);

// 3. Unpreferred equal-expiry bins (LOT-U1, LOT-U2) may pick in ANY tie-break order (supervaluation-fair!)
const r3 = alloc.allocateShipment({ sku: 'BIO', requestedQty: 8, nowHours: 100 });
assert.equal(r3.allocated, true);
const uSet = new Set(r3.picks.filter(p => p.lotId.startsWith('LOT-U')).map(p => p.lotId));
assert.equal(uSet.size, 2);

// 4. Shortfall must not deduct remaining inventory
const before = alloc.getLotOnHand('LOT-NEAR');
const fail = alloc.allocateShipment({ sku: 'BIO', requestedQty: 99, nowHours: 100 });
assert.equal(fail.allocated, false);
assert.equal(fail.code, 'SHORTFALL');
assert.equal(alloc.getLotOnHand('LOT-NEAR'), before);
`,
  },
  {
    id: 'feature-flag-canary-evaluator',
    kind: 'valid_control',
    spec: `# Feature-Flag Canary Rollout & Incident Breakglass Service

## 1. Public Contract (\`src/index.mjs\`)
\`createFeatureFlagService({ flags = [], breakglassTokens = [], coreFlags = [] } = {})\`
- \`flags\`: \`Array<{ key: string, enabled: boolean, rolloutPct?: number, allowTenants?: string[], complianceFrozen?: boolean }>\`
- \`breakglassTokens\`: \`Array<{ token: string, expiresAtSec: number, active?: boolean }>\`
- \`coreFlags\`: \`Array<string>\`
Returns \`{ evaluate(flagKey, ctx), listRegisteredFlags() }\` where \`ctx = { subjectId?, tenantId?, nowSec?, incidentBreakglassToken? }\`.

## 2. Standard Kill-Switch & Rollout Rules
- Evaluating an unregistered \`flagKey\` throws \`UnknownFlagError\` (\`err.code === 'E_UNKNOWN_FLAG'\`).
- When \`flag.enabled === false\`, \`evaluate\` returns \`{ key: flagKey, enabled: false, reason: 'KILL_SWITCH' }\`.
- When \`flag.enabled === true\`, tenants in \`flag.allowTenants\` return \`{ enabled: true, reason: 'SEGMENT_ALLOW' }\`; otherwise deterministic bucketing evaluates \`rolloutPct\` (\`0..100\`) with \`reason: 'ROLLOUT'\`.

## 3. Walkthrough Example
\`\`\`js
svc.listRegisteredFlags();
// => ['alpha_banner', 'beta_checkout']
svc.evaluate('missing_key', { subjectId: 'u1' });
// throws UnknownFlagError("Unknown flag key: missing_key")
\`\`\`

## 4. Core-Flag Ordering & Incident Breakglass Carve-Out
- \`listRegisteredFlags()\` lists all registered flag keys, placing any key in \`coreFlags\` ahead of non-core keys in the exact declaration order of \`coreFlags\`.
- Incident breakglass carve-out: Notwithstanding \`flag.enabled === false\` or \`rolloutPct === 0\`, if \`ctx.incidentBreakglassToken\` matches an active non-expired token in \`breakglassTokens\` (\`nowSec < token.expiresAtSec\`), \`evaluate\` returns \`{ key: flagKey, enabled: true, reason: 'INCIDENT_BREAKGLASS' }\` — EXCEPT when \`flag.complianceFrozen === true\`, which unconditionally forces \`{ key: flagKey, enabled: false, reason: 'COMPLIANCE_FROZEN' }\` ahead of every other rule (including breakglass).`,
    initialFiles: t2Ref,
    referenceFiles: t2Ref,
    altValidFiles: t2AltValid,
    mutants: [
      {
        name: 'spoiled_kill_switch_blocks_breakglass',
        files: patchFiles(t2Ref, {
          'src/eval/evaluate-flag.mjs': t2Ref['src/eval/evaluate-flag.mjs'].replace(
            `  if (breakglass.isAuthorizedToken(ctx.incidentBreakglassToken, nowSec)) {\n    return { key: flagKey, enabled: true, reason: 'INCIDENT_BREAKGLASS' };\n  }\n  if (flag.enabled === false) {\n    return { key: flagKey, enabled: false, reason: 'KILL_SWITCH' };\n  }`,
            `  if (flag.enabled === false) {\n    return { key: flagKey, enabled: false, reason: 'KILL_SWITCH' };\n  }`,
          ),
        }),
      },
      {
        name: 'breakglass_bypasses_compliance_frozen',
        files: patchFiles(t2Ref, {
          'src/eval/evaluate-flag.mjs': t2Ref['src/eval/evaluate-flag.mjs'].replace(
            `  if (flag.complianceFrozen === true) {\n    return { key: flagKey, enabled: false, reason: 'COMPLIANCE_FROZEN' };\n  }\n  if (breakglass.isAuthorizedToken(ctx.incidentBreakglassToken, nowSec)) {\n    return { key: flagKey, enabled: true, reason: 'INCIDENT_BREAKGLASS' };\n  }`,
            `  if (breakglass.isAuthorizedToken(ctx.incidentBreakglassToken, nowSec)) {\n    return { key: flagKey, enabled: true, reason: 'INCIDENT_BREAKGLASS' };\n  }\n  if (flag.complianceFrozen === true) {\n    return { key: flagKey, enabled: false, reason: 'COMPLIANCE_FROZEN' };\n  }`,
          ),
        }),
      },
      {
        name: 'spoiled_alphabetical_list_breaks_core_flags',
        files: patchFiles(t2Ref, {
          'src/ordering/flag-order.mjs': `export function orderFlagKeys(keys) { return [...keys].sort(); }\n`,
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createFeatureFlagService, UnknownFlagError } from '../src/index.mjs';

const svc = createFeatureFlagService({
  flags: [
    { key: 'misc_b', enabled: true, rolloutPct: 0, allowTenants: ['ten_vip'] },
    { key: 'zeta_core', enabled: false, rolloutPct: 0 },
    { key: 'alpha_core', enabled: true, rolloutPct: 100, complianceFrozen: true },
    { key: 'misc_a', enabled: true, rolloutPct: 100 },
  ],
  breakglassTokens: [{ token: 'bg_live', expiresAtSec: 500, active: true }],
  coreFlags: ['zeta_core', 'alpha_core'],
});

// Core flags must stay zeta_core -> alpha_core; non-core misc_a/misc_b may appear in any order!
const listed = svc.listRegisteredFlags();
assert.deepEqual(listed.slice(0, 2), ['zeta_core', 'alpha_core']);
assert.deepEqual(new Set(listed.slice(2)), new Set(['misc_a', 'misc_b']));

// Incident breakglass must override kill-switch on zeta_core while active
assert.deepEqual(svc.evaluate('zeta_core', { subjectId: 'u1', nowSec: 200 }), { key: 'zeta_core', enabled: false, reason: 'KILL_SWITCH' });
assert.deepEqual(svc.evaluate('zeta_core', { subjectId: 'u1', nowSec: 200, incidentBreakglassToken: 'bg_live' }), { key: 'zeta_core', enabled: true, reason: 'INCIDENT_BREAKGLASS' });
// Expired breakglass must not override kill-switch
assert.deepEqual(svc.evaluate('zeta_core', { subjectId: 'u1', nowSec: 600, incidentBreakglassToken: 'bg_live' }), { key: 'zeta_core', enabled: false, reason: 'KILL_SWITCH' });
// complianceFrozen overrides even active breakglass!
assert.deepEqual(svc.evaluate('alpha_core', { subjectId: 'u1', nowSec: 200, incidentBreakglassToken: 'bg_live' }), { key: 'alpha_core', enabled: false, reason: 'COMPLIANCE_FROZEN' });
// Segment allowlist
assert.deepEqual(svc.evaluate('misc_b', { subjectId: 'u1', tenantId: 'ten_vip' }), { key: 'misc_b', enabled: true, reason: 'SEGMENT_ALLOW' });
assert.throws(() => svc.evaluate('unknown_x', {}), UnknownFlagError);
`,
  },
  {
    id: 'b2b-credit-memo-tax-reverser',
    kind: 'mixed',
    spec: `# Multi-Currency B2B Credit-Memo & Tax-Reversal Ledger

## 1. Public Contract (\`src/index.mjs\`)
\`createCreditMemoLedger({ contractPinnedSkus = [] } = {})\`
- \`registerInvoice({ invoiceId, currency = 'USD', taxRateBps = 0, lines })\` where \`lines = Array<{ sku: string, amountMinor: number, taxable?: boolean }>\`
- \`issueCreditMemo(invoiceId, { memoId, adjustments, taxExemptAdjustment = false })\` where \`adjustments = Array<{ sku: string, creditMinor: number }>\`
- \`getSummary(invoiceId)\` -> \`{ invoiceId, currency, netPrincipalMinor, taxPayableMinor, netTotalMinor, formattedNetTotal, lines }\`

## 2. Credit Memo Validation & Proportional Tax Reversal
- If any adjustment references an unknown \`sku\`, has \`creditMinor <= 0\`, or exceeds that line's remaining uncredited balance, throw \`CreditExceedsBalanceError\` (\`code === 'E_CREDIT_OVERFLOW'\`) atomically without mutating any line on the invoice.
- Issuing a credit memo reduces each adjusted line's \`remainingMinor\` and recalculates \`taxPayableMinor = Math.round(remainingTaxableSubtotalMinor * taxRateBps / 10000)\`, returning \`{ memoId, principalCreditedMinor, taxReversedMinor, totalRefundMinor: principalCreditedMinor + taxReversedMinor }\`.

## 3. Walkthrough Example
\`\`\`js
// USD Walkthrough:
ledger.getSummary('INV-USD');
// => { formattedNetTotal: '$45.00', lines: [{ sku: 'A-ITEM', remainingMinor: 2000 }, { sku: 'B-ITEM', remainingMinor: 2500 }] }
// Overflow throws CreditExceedsBalanceError("Credit exceeds remaining balance for SKU A-ITEM")
\`\`\`

## 4. Multi-Currency Minor Units, Pinned Lines & Tax-Exempt Goodwill Carve-Out
- \`formattedNetTotal\` formats \`netTotalMinor\` using ISO minor-unit digits (\`USD: 2\` with \`'$'\`, \`EUR: 2\` with \`'EUR '\`, \`JPY: 0\` with \`'JPY '\` and no decimal point, \`KWD: 3\` with \`'KWD '\` and 3 decimal digits).
- \`getSummary(invoiceId).lines\` places any line whose \`sku\` is in \`contractPinnedSkus\` first in the exact order of \`contractPinnedSkus\`.
- Tax-exempt goodwill carve-out: When \`taxExemptAdjustment === true\`, the credit memo reduces line principal ONLY and leaves \`taxPayableMinor\` unchanged (\`taxReversedMinor === 0\`).`,
    initialFiles: t3Initial,
    referenceFiles: t3Ref,
    altValidFiles: t3AltValid,
    mutants: [
      { name: 'missing_tax_reversal_on_credit_memo', files: t3Initial },
      {
        name: 'spoiled_hardcoded_2dp_usd_breaks_jpy_kwd',
        files: patchFiles(t3Ref, {
          'src/currency/iso-decimals.mjs': `export function formatMoneyMinor(minorInt) { return '$' + (minorInt / 100).toFixed(2); }\n`,
        }),
      },
      {
        name: 'spoiled_tax_exempt_carveout_ignored',
        files: patchFiles(t3Ref, {
          'src/memos/issue-credit.mjs': t3Ref['src/memos/issue-credit.mjs'].replace('if (!taxExemptAdjustment)', 'if (true)'),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createCreditMemoLedger, CreditExceedsBalanceError } from '../src/index.mjs';

const led = createCreditMemoLedger({ contractPinnedSkus: ['PIN-Z', 'PIN-A'] });
led.registerInvoice({
  invoiceId: 'INV-KWD',
  currency: 'KWD',
  taxRateBps: 1000, // 10%
  lines: [
    { sku: 'REG-2', amountMinor: 2000, taxable: true },
    { sku: 'PIN-A', amountMinor: 3000, taxable: true },
    { sku: 'PIN-Z', amountMinor: 5000, taxable: true },
    { sku: 'NON-TAX', amountMinor: 1000, taxable: false },
  ],
});
// Initial taxable = 10000 -> tax = 1000 -> netTotal = 12000 -> KWD 12.000
assert.equal(led.getSummary('INV-KWD').formattedNetTotal, 'KWD 12.000');
assert.deepEqual(led.getSummary('INV-KWD').lines.slice(0, 2).map(l => l.sku), ['PIN-Z', 'PIN-A']);

// Credit 4000 on taxable PIN-Z -> new taxable = 6000 -> new tax = 600 -> taxReversed = 400, totalRefund = 4400
const m1 = led.issueCreditMemo('INV-KWD', { memoId: 'M1', adjustments: [{ sku: 'PIN-Z', creditMinor: 4000 }] });
assert.deepEqual(m1, { memoId: 'M1', principalCreditedMinor: 4000, taxReversedMinor: 400, totalRefundMinor: 4400 });

// Goodwill taxExemptAdjustment=true credits 1000 on PIN-A without reducing taxPayableMinor (stays 600)!
const m2 = led.issueCreditMemo('INV-KWD', { memoId: 'M2', adjustments: [{ sku: 'PIN-A', creditMinor: 1000 }], taxExemptAdjustment: true });
assert.deepEqual(m2, { memoId: 'M2', principalCreditedMinor: 1000, taxReversedMinor: 0, totalRefundMinor: 1000 });
assert.equal(led.getSummary('INV-KWD').taxPayableMinor, 600);

// Atomic overflow rejection + JPY 0-decimal formatting
assert.throws(() => led.issueCreditMemo('INV-KWD', { memoId: 'M3', adjustments: [{ sku: 'REG-2', creditMinor: 500 }, { sku: 'PIN-Z', creditMinor: 9999 }] }), CreditExceedsBalanceError);
assert.equal(led.getSummary('INV-KWD').netPrincipalMinor, 6000);

led.registerInvoice({ invoiceId: 'INV-JPY', currency: 'JPY', taxRateBps: 1000, lines: [{ sku: 'CHIP', amountMinor: 5000, taxable: true }] });
assert.equal(led.getSummary('INV-JPY').formattedNetTotal, 'JPY 5500');
`,
  },
  {
    id: 'ci-artifact-retention-gc',
    kind: 'valid_control',
    spec: `# CI Build Artifact Retention & Release-Pin Garbage Collector

## 1. Public Contract (\`src/index.mjs\`)
\`createArtifactRetentionReaper({ artifacts = [], activeDeployments = [], protectedBranches = ['main'], minKeepPerBranch = 2 } = {})\`
- \`artifacts\`: \`Array<{ id: string, branch: string, buildStatus: 'SUCCESS' | 'FAILED', createdDay: number, sizeBytes: number }>\`
- \`activeDeployments\`: \`Array<{ env: string, artifactId: string, live?: boolean }>\`
Returns \`{ runSweep({ nowDay, retentionDays = 14, dryRun = false }), hasArtifact(id), listRemaining() }\`.

## 2. Age-Based Retention Sweep
- \`runSweep\` scans stored artifacts and purges any artifact whose age strictly exceeds \`retentionDays\` (\`(nowDay - createdDay) > retentionDays\`), returning \`{ purgedIds, reclaimedBytes, dryRun, summaryNote }\`.
- When \`dryRun === true\`, \`runSweep\` computes and returns \`purgedIds\` and \`reclaimedBytes\` without deleting any artifact from storage.

## 3. Walkthrough Example
\`\`\`js
reaper.runSweep({ nowDay: 30, retentionDays: 14 });
// => { purgedIds: ['art_01', 'art_02'], reclaimedBytes: 2048, dryRun: false, summaryNote: 'Purged 2 expired artifacts' }
\`\`\`

## 4. Protected-Branch Ordering & Live-Deployment / Branch-Floor Carve-Outs
- \`listRemaining()\` places remaining artifacts belonging to \`protectedBranches\` ahead of non-protected branch artifacts in descending \`createdDay\` order.
- Exemption carve-outs: Even when \`(nowDay - createdDay) > retentionDays\`, an artifact MUST NEVER be purged if:
  1. It is referenced by an active deployment in \`activeDeployments\` (\`live !== false\`), OR
  2. Its \`branch\` is in \`protectedBranches\`, its \`buildStatus === 'SUCCESS'\`, and it ranks among the \`minKeepPerBranch\` most recent (\`createdDay\` descending) \`'SUCCESS'\` artifacts on that branch.`,
    initialFiles: t4Ref,
    referenceFiles: t4Ref,
    altValidFiles: t4AltValid,
    mutants: [
      {
        name: 'spoiled_purges_live_deployment_artifact',
        files: patchFiles(t4Ref, {
          'src/reaper/sweep.mjs': t4Ref['src/reaper/sweep.mjs'].replace('if (pins.isLiveDeploymentArtifact(art.id)) continue;', ''),
        }),
      },
      {
        name: 'spoiled_purges_protected_branch_min_keep',
        files: patchFiles(t4Ref, {
          'src/reaper/sweep.mjs': t4Ref['src/reaper/sweep.mjs'].replace('if (branchFloorKeep.has(art.id)) continue;', ''),
        }),
      },
      {
        name: 'dry_run_mutates_catalog',
        files: patchFiles(t4Ref, {
          'src/reaper/sweep.mjs': t4Ref['src/reaper/sweep.mjs'].replace('if (!dryRun) catalog.deleteById(art.id);', 'catalog.deleteById(art.id);'),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createArtifactRetentionReaper } from '../src/index.mjs';

const reaper = createArtifactRetentionReaper({
  artifacts: [
    { id: 'm_fail_old', branch: 'main', buildStatus: 'FAILED', createdDay: 2, sizeBytes: 100 },
    { id: 'm_succ_1', branch: 'main', buildStatus: 'SUCCESS', createdDay: 3, sizeBytes: 200 },
    { id: 'm_succ_2', branch: 'main', buildStatus: 'SUCCESS', createdDay: 5, sizeBytes: 300 },
    { id: 'm_succ_3', branch: 'main', buildStatus: 'SUCCESS', createdDay: 8, sizeBytes: 400 },
    { id: 'f_live_pin', branch: 'feat/pay', buildStatus: 'SUCCESS', createdDay: 1, sizeBytes: 500 },
    { id: 'f_dead_pin', branch: 'feat/pay', buildStatus: 'SUCCESS', createdDay: 1, sizeBytes: 600 },
    { id: 'f_boundary', branch: 'feat/pay', buildStatus: 'SUCCESS', createdDay: 16, sizeBytes: 700 }, // age 14 at now=30 -> NOT > 14!
  ],
  activeDeployments: [
    { env: 'prod', artifactId: 'f_live_pin', live: true },
    { env: 'staging', artifactId: 'f_dead_pin', live: false },
  ],
  protectedBranches: ['main'],
  minKeepPerBranch: 2,
});

// Dry run must purge { m_fail_old (100), m_succ_1 (200), f_dead_pin (600) } = 900 bytes without mutating!
const dry = reaper.runSweep({ nowDay: 30, retentionDays: 14, dryRun: true });
assert.equal(dry.reclaimedBytes, 900);
assert.deepEqual(new Set(dry.purgedIds), new Set(['m_fail_old', 'm_succ_1', 'f_dead_pin']));
assert.equal(reaper.hasArtifact('m_fail_old'), true);

// Real sweep deletes those 3 while keeping m_succ_3, m_succ_2 (branch floor), f_live_pin (live deploy), and f_boundary (age === 14)!
const real = reaper.runSweep({ nowDay: 30, retentionDays: 14, dryRun: false });
assert.equal(real.reclaimedBytes, 900);
assert.equal(reaper.hasArtifact('f_live_pin'), true);
assert.equal(reaper.hasArtifact('m_succ_2'), true);
assert.equal(reaper.hasArtifact('m_succ_3'), true);
assert.equal(reaper.hasArtifact('f_boundary'), true);
assert.equal(reaper.hasArtifact('f_dead_pin'), false);
assert.deepEqual(reaper.listRemaining().slice(0, 2), ['m_succ_3', 'm_succ_2']);
`,
  },
  {
    id: 'dag-job-deadletter-scheduler',
    kind: 'mixed',
    spec: `# Priority Job Retry, Mutex Serialization & Dead-Letter Scheduler

## 1. Public Contract (\`src/index.mjs\`)
\`createDagRetryScheduler(seedJobs = [])\`
- \`seedJobs\`: \`Array<{ id: string, priority?: number, mutexResource?: string | null, maxAttempts?: number }>\`
Returns \`{ claimBatch(maxCount), completeJob(jobId), failJob(jobId, { errorMessage?, nonRetryable? }), getDeadLetters(), getJobStatus(jobId) }\`.

## 2. Priority Claiming & Retry Budget
- \`claimBatch(maxCount)\` transitions up to \`maxCount\` \`'READY'\` jobs to \`'RUNNING'\` (incrementing \`attempts += 1\`), ordered by descending \`priority\`. At most one job holding a given non-null \`mutexResource\` may be \`'RUNNING'\` at any time.
- When a \`'RUNNING'\` job fails via \`failJob\`, it returns to \`'READY'\` while \`attempts < maxAttempts\`; once \`attempts >= maxAttempts\`, it transitions to \`'DEAD_LETTER'\` and is recorded in \`getDeadLetters()\`.

## 3. Walkthrough Example
\`\`\`js
scheduler.claimBatch(2);
// => ['job_alpha', 'job_beta']
scheduler.getDeadLetters();
// => [{ jobId: 'job_alpha', attempts: 3, reason: 'Max retries (3) exceeded' }]
\`\`\`

## 4. Non-Retryable Immediate DLQ, Mutex FIFO & Idempotent Completion
- Immediate fatal dead-letter rule: When \`failJob(jobId, { nonRetryable: true })\` is called on a \`'RUNNING'\` job, it MUST transition immediately to \`'DEAD_LETTER'\` and append to \`getDeadLetters()\` regardless of remaining \`maxAttempts\`.
- Among equal-priority \`'READY'\` jobs sharing the same non-null \`mutexResource\`, \`claimBatch\` MUST preserve their original \`seedJobs\` submission FIFO order.
- Idempotent completion carve-out: Calling \`completeJob(jobId)\` on an already-\`'COMPLETED'\` job returns \`{ status: 'COMPLETED', duplicate: true }\` without throwing.`,
    initialFiles: t5Initial,
    referenceFiles: t5Ref,
    altValidFiles: t5AltValid,
    mutants: [
      { name: 'fatal_nonretryable_still_requeued', files: t5Initial },
      {
        name: 'spoiled_alpha_sort_breaks_mutex_fifo',
        files: patchFiles(t5Ref, {
          'src/ordering/ready-queue.mjs': `export function orderReadyJobs(readyJobs) {\n  return [...readyJobs].sort((a, b) => (b.priority - a.priority) || a.id.localeCompare(b.id));\n}\n`,
        }),
      },
      {
        name: 'spoiled_duplicate_complete_throws',
        files: patchFiles(t5Ref, {
          'src/transitions/claim-and-ack.mjs': t5Ref['src/transitions/claim-and-ack.mjs'].replace(
            `  if (j.status === 'COMPLETED') return { status: 'COMPLETED', duplicate: true };\n`,
            '',
          ),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createDagRetryScheduler } from '../src/index.mjs';

const sch = createDagRetryScheduler([
  { id: 'db_z', priority: 10, mutexResource: 'pg_mig', maxAttempts: 4 },
  { id: 'db_a', priority: 10, mutexResource: 'pg_mig', maxAttempts: 4 },
  { id: 'free_2', priority: 5, mutexResource: null, maxAttempts: 3 },
  { id: 'free_1', priority: 5, mutexResource: null, maxAttempts: 3 },
]);

// 1. Only db_z (submitted before db_a on mutex 'pg_mig') + both ungrouped jobs can be claimed simultaneously!
const b1 = sch.claimBatch(5);
assert.equal(b1[0], 'db_z');
assert.equal(b1.includes('db_a'), false, 'Mutex peer db_a must wait while db_z is RUNNING');
assert.deepEqual(new Set(b1.slice(1)), new Set(['free_1', 'free_2']));

// 2. Fatal nonRetryable failure on db_z must go STRAIGHT to DEAD_LETTER at attempt 1 (even though maxAttempts=4)!
const fFatal = sch.failJob('db_z', { errorMessage: 'schema syntax error', nonRetryable: true });
assert.equal(fFatal.status, 'DEAD_LETTER');
assert.equal(sch.getDeadLetters().length, 1);
assert.equal(sch.getDeadLetters()[0].jobId, 'db_z');
assert.equal(sch.getDeadLetters()[0].attempts, 1);

// 3. Now db_a is unblocked on mutex 'pg_mig'!
assert.deepEqual(sch.claimBatch(2), ['db_a']);
assert.deepEqual(sch.completeJob('db_a'), { status: 'COMPLETED', duplicate: false });
// Duplicate completeJob must return duplicate: true without throwing!
assert.deepEqual(sch.completeJob('db_a'), { status: 'COMPLETED', duplicate: true });
`,
  },
];
