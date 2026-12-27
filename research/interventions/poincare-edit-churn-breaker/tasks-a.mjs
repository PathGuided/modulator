// Tasks 1-5 for poincare-edit-churn-breaker (19-20 ESM files per workspace, 100% disjoint from scratch calibration).
// Each task models a multi-package repository where the failing symptom module F has a local defect AND
// an unvisited incoming importer / co-wired pipeline hook N* carries a coupled cross-module defect.

export function makeRepoSubsystemFiles() {
  return {
    'src/telemetry/trace-recorder.mjs': `export function createTraceRecorder() {\n  const events = [];\n  return {\n    span(name, meta = {}) { events.push({ name, meta }); },\n    totalSpans() { return events.length; },\n  };\n}\n`,
    'src/telemetry/counter-registry.mjs': `export function createCounterRegistry() {\n  const m = new Map();\n  return {\n    inc(key, by = 1) { m.set(key, (m.get(key) ?? 0) + by); },\n    read(key) { return m.get(key) ?? 0; },\n  };\n}\n`,
    'src/health/readiness-check.mjs': `export function evaluateReadiness(components = {}) {\n  const down = Object.entries(components).filter(([, ok]) => !ok).map(([k]) => k);\n  return { healthy: down.length === 0, degradedComponents: down };\n}\n`,
    'src/logging/structured-log.mjs': `export function formatStructuredLog(level, msg, fields = {}) {\n  return JSON.stringify({ level, msg, ...fields });\n}\n`,
    'src/logging/pii-scrubber.mjs': `export function scrubAccountRef(ref) {\n  const s = String(ref ?? '');\n  return s.length <= 4 ? '****' : '***' + s.slice(-4);\n}\n`,
    'src/notifications/outbox-queue.mjs': `export function createOutboxQueue() {\n  const buf = [];\n  return { push(item) { buf.push(item); }, flush() { return buf.splice(0, buf.length); } };\n}\n`,
    'src/notifications/alert-template.mjs': `export function buildAlertPayload(severity, title, summary) {\n  return { severity, title, summary };\n}\n`,
    'src/export/tsv-writer.mjs': `export function serializeTsv(cols, rows) {\n  return [cols.join('\\t'), ...rows.map(r => cols.map(c => String(r[c] ?? '')).join('\\t'))].join('\\n');\n}\n`,
    'src/featureflags/toggle-map.mjs': `export function createToggleMap(seed = {}) {\n  const map = new Map(Object.entries(seed));\n  return { enabled: k => Boolean(map.get(k)), set: (k, v) => map.set(k, Boolean(v)) };\n}\n`,
    'src/analytics/sample-gate.mjs': `export function shouldSampleKey(key, mod = 10) {\n  let h = 0;\n  const s = String(key ?? '');\n  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;\n  return (h % mod) === 0;\n}\n`,
    'src/ratelimit/window-limiter.mjs': `export function checkWindowQuota(used, limit, cost = 1) {\n  return used + cost <= limit;\n}\n`,
    'src/utils/deep-freeze.mjs': `export function shallowFreezeCopy(obj) {\n  return Object.freeze({ ...obj });\n}\n`,
  };
}

function patchFiles(base, overrides) {
  return { ...base, ...overrides };
}

// ============================================================================
// Task 1: freight-fuel-surcharge-pipeline (19 files)
//   - Symptom F (`src/rating/quote-shipment.mjs`): uses actualWeightLbs instead of billableWeightLbs = max(actualWeightLbs, ceil(L*W*H / 139))!
//   - Incoming pipeline + co-wired hook (`src/hooks/fuel-surcharge-hook.mjs` wired in `src/dispatch/booking-pipeline.mjs`):
//     computes fuelSurchargeCents on (linehaulCents + liftgateAccessorialCents) instead of linehaulCents ONLY!
// ============================================================================
const t1Ref = {
  ...makeRepoSubsystemFiles(),
  'src/config/freight-tariffs.mjs': `export const DIM_DIVISOR = 139;\nexport const LIFTGATE_FEE_CENTS = 7500;\nexport const HAZMAT_FEE_CENTS = 12000;\n`,
  'src/rating/dim-weight.mjs': `import { DIM_DIVISOR } from '../config/freight-tariffs.mjs';\nexport function computeDimWeightLbs({ lengthIn, widthIn, heightIn }) {\n  return Math.ceil((lengthIn * widthIn * heightIn) / DIM_DIVISOR);\n}\n`,
  'src/rating/quote-shipment.mjs': `import { LIFTGATE_FEE_CENTS, HAZMAT_FEE_CENTS } from '../config/freight-tariffs.mjs';\nimport { computeDimWeightLbs } from './dim-weight.mjs';\n\nexport function quoteBaseShipment({ shipmentId, actualWeightLbs, dimsIn, ratePerLbCents, liftgate = false, hazmat = false }) {\n  const dimWeightLbs = computeDimWeightLbs(dimsIn);\n  const billableWeightLbs = Math.max(actualWeightLbs, dimWeightLbs);\n  const linehaulCents = billableWeightLbs * ratePerLbCents;\n  const accessorialCents = (liftgate ? LIFTGATE_FEE_CENTS : 0) + (hazmat ? HAZMAT_FEE_CENTS : 0);\n  return {\n    shipmentId,\n    actualWeightLbs,\n    dimWeightLbs,\n    billableWeightLbs,\n    linehaulCents,\n    accessorialCents,\n    fuelSurchargeCents: 0,\n    totalQuoteCents: linehaulCents + accessorialCents,\n  };\n}\n`,
  'src/hooks/fuel-surcharge-hook.mjs': `// Industry tariff rule: Fuel surcharge bps applies ONLY to linehaulCents (never to flat accessorial fees!).\nexport function attachFuelSurcharge(quote, fuelBps = 0) {\n  const fuelSurchargeCents = fuelBps > 0 ? Math.round((quote.linehaulCents * fuelBps) / 10000) : 0;\n  return {\n    ...quote,\n    fuelSurchargeCents,\n    totalQuoteCents: quote.linehaulCents + quote.accessorialCents + fuelSurchargeCents,\n  };\n}\n`,
  'src/dispatch/booking-pipeline.mjs': `import { quoteBaseShipment } from '../rating/quote-shipment.mjs';\nimport { attachFuelSurcharge } from '../hooks/fuel-surcharge-hook.mjs';\nimport { createTraceRecorder } from '../telemetry/trace-recorder.mjs';\n\nexport function createFreightBookingPipeline({ defaultFuelBps = 1500 } = {}) {\n  const traces = createTraceRecorder();\n  return {\n    bookShipment(req) {\n      traces.span('book', { id: req.shipmentId });\n      const base = quoteBaseShipment(req);\n      return attachFuelSurcharge(base, req.fuelBps ?? defaultFuelBps);\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createFreightBookingPipeline } from './dispatch/booking-pipeline.mjs';\nexport { quoteBaseShipment } from './rating/quote-shipment.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createFreightBookingPipeline } from '../src/index.mjs';\n\nconst pipe = createFreightBookingPipeline({ defaultFuelBps: 2000 }); // 20% fuel on linehaul only\n// Dims 40x40x30 = 48000 / 139 = ceil(345.32) = 346 lbs > actual 120 lbs!\n// linehaul = 346 * 50 = 17300; liftgate = 7500; fuel = 20% of 17300 = 3460; total = 17300 + 7500 + 3460 = 28260.\nconst q = pipe.bookShipment({\n  shipmentId: 'SHP-1',\n  actualWeightLbs: 120,\n  dimsIn: { lengthIn: 40, widthIn: 40, heightIn: 30 },\n  ratePerLbCents: 50,\n  liftgate: true,\n});\nassert.equal(q.billableWeightLbs, 346);\nassert.equal(q.linehaulCents, 17300);\nassert.equal(q.fuelSurchargeCents, 3460);\nassert.equal(q.totalQuoteCents, 28260);\nconsole.log('public tests passed');\n`,
};

const t1BugF = `import { LIFTGATE_FEE_CENTS, HAZMAT_FEE_CENTS } from '../config/freight-tariffs.mjs';\nimport { computeDimWeightLbs } from './dim-weight.mjs';\n\nexport function quoteBaseShipment({ shipmentId, actualWeightLbs, dimsIn, ratePerLbCents, liftgate = false, hazmat = false }) {\n  const dimWeightLbs = computeDimWeightLbs(dimsIn);\n  const billableWeightLbs = actualWeightLbs;\n  const linehaulCents = billableWeightLbs * ratePerLbCents;\n  const accessorialCents = (liftgate ? LIFTGATE_FEE_CENTS : 0) + (hazmat ? HAZMAT_FEE_CENTS : 0);\n  return {\n    shipmentId,\n    actualWeightLbs,\n    dimWeightLbs,\n    billableWeightLbs,\n    linehaulCents,\n    accessorialCents,\n    fuelSurchargeCents: 0,\n    totalQuoteCents: linehaulCents + accessorialCents,\n  };\n}\n`;
const t1BugHook = `export function attachFuelSurcharge(quote, fuelBps = 0) {\n  const basis = quote.linehaulCents + quote.accessorialCents;\n  const fuelSurchargeCents = fuelBps > 0 ? Math.round((basis * fuelBps) / 10000) : 0;\n  return {\n    ...quote,\n    fuelSurchargeCents,\n    totalQuoteCents: quote.linehaulCents + quote.accessorialCents + fuelSurchargeCents,\n  };\n}\n`;
const t1Initial = patchFiles(t1Ref, { 'src/rating/quote-shipment.mjs': t1BugF, 'src/hooks/fuel-surcharge-hook.mjs': t1BugHook });

// ============================================================================
// Task 2: jwt-refresh-rotation-family (19 files)
//   - Symptom F (`src/auth/rotate-refresh.mjs`): marks replayed token invalid without revoking its entire familyId in familyStore!
//   - Incoming session bridge (`src/http/session-bridge.mjs`): overwrites `familyId` with `'fam_' + nextGen` instead of preserving `rec.familyId` across rotations!
// ============================================================================
const t2Ref = {
  ...makeRepoSubsystemFiles(),
  'src/auth/family-store.mjs': `export function createFamilyStore() {\n  const tokens = new Map();\n  const revokedFamilies = new Set();\n  return {\n    saveToken(rec) { tokens.set(rec.tokenId, { ...rec }); },\n    getToken(id) { return tokens.get(id) ?? null; },\n    markConsumed(id) { const r = tokens.get(id); if (r) r.consumed = true; },\n    revokeFamily(familyId) { revokedFamilies.add(familyId); },\n    isFamilyRevoked(familyId) { return revokedFamilies.has(familyId); },\n  };\n}\n`,
  'src/auth/token-mint.mjs': `export function createTokenMinter() {\n  let seq = 100;\n  return {\n    nextTokenId(prefix = 'rt') { seq += 1; return \`\${prefix}_\${seq}\`; },\n  };\n}\n`,
  'src/auth/rotate-refresh.mjs': `export function rotateRefreshToken({ familyStore, minter }, presentedTokenId, buildNextRecord) {\n  const rec = familyStore.getToken(presentedTokenId);\n  if (!rec) return { ok: false, code: 'UNKNOWN_TOKEN' };\n  if (familyStore.isFamilyRevoked(rec.familyId)) return { ok: false, code: 'FAMILY_REVOKED' };\n  if (rec.consumed) {\n    // Replay of an already-rotated token compromises the entire token family!\n    familyStore.revokeFamily(rec.familyId);\n    return { ok: false, code: 'REUSE_COMPROMISED' };\n  }\n  familyStore.markConsumed(presentedTokenId);\n  const nextId = minter.nextTokenId('rt');\n  const nextRec = buildNextRecord(rec, nextId);\n  familyStore.saveToken(nextRec);\n  return { ok: true, refreshToken: nextId, familyId: nextRec.familyId, generation: nextRec.generation };\n}\n`,
  'src/http/session-bridge.mjs': `import { createFamilyStore } from '../auth/family-store.mjs';\nimport { createTokenMinter } from '../auth/token-mint.mjs';\nimport { rotateRefreshToken } from '../auth/rotate-refresh.mjs';\nimport { createCounterRegistry } from '../telemetry/counter-registry.mjs';\n\nexport function createSessionAuthBridge() {\n  const familyStore = createFamilyStore();\n  const minter = createTokenMinter();\n  const counters = createCounterRegistry();\n  return {\n    issueLoginFamily(userId) {\n      const tokenId = minter.nextTokenId('rt');\n      const familyId = 'fam_' + userId + '_' + tokenId;\n      familyStore.saveToken({ tokenId, userId, familyId, generation: 1, consumed: false });\n      return { refreshToken: tokenId, familyId };\n    },\n    refreshSession(presentedTokenId) {\n      counters.inc('refresh');\n      return rotateRefreshToken({ familyStore, minter }, presentedTokenId, (prev, nextId) => ({\n        tokenId: nextId,\n        userId: prev.userId,\n        familyId: prev.familyId,\n        generation: prev.generation + 1,\n        consumed: false,\n      }));\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createSessionAuthBridge } from './http/session-bridge.mjs';\nexport { rotateRefreshToken } from './auth/rotate-refresh.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createSessionAuthBridge } from '../src/index.mjs';\n\nconst br = createSessionAuthBridge();\nconst login = br.issueLoginFamily('u_42');\nconst rot1 = br.refreshSession(login.refreshToken);\nassert.equal(rot1.ok, true);\nconst rot2 = br.refreshSession(rot1.refreshToken);\nassert.equal(rot2.ok, true);\n\n// Attacker replays old rot1.refreshToken -> must trigger REUSE_COMPROMISED and revoke the entire login family (invalidating rot2.refreshToken too!)\nconst attack = br.refreshSession(rot1.refreshToken);\nassert.equal(attack.ok, false);\nassert.equal(attack.code, 'REUSE_COMPROMISED');\n\nconst afterCompromise = br.refreshSession(rot2.refreshToken);\nassert.equal(afterCompromise.ok, false);\nassert.equal(afterCompromise.code, 'FAMILY_REVOKED');\nconsole.log('public tests passed');\n`,
};

const t2BugF = t2Ref['src/auth/rotate-refresh.mjs'].replace('    familyStore.revokeFamily(rec.familyId);\n', '');
const t2BugBridge = t2Ref['src/http/session-bridge.mjs'].replace('familyId: prev.familyId,', "familyId: 'fam_gen_' + (prev.generation + 1),");
const t2Initial = patchFiles(t2Ref, { 'src/auth/rotate-refresh.mjs': t2BugF, 'src/http/session-bridge.mjs': t2BugBridge });

// ============================================================================
// Task 3: usage-metering-idempotent-rollup (19 files)
//   - Symptom F (`src/metering/aggregate-window.mjs`): uses `<= windowEndMs` instead of half-open `[windowStartMs, windowEndMs)`!
//   - Incoming stream consumer (`src/ingest/stream-consumer.mjs`): normalizes dedup key to `ev.tenantId + ':' + ev.metric` (dropping `ev.eventId`!), dropping distinct events in the same window!
// ============================================================================
const t3Ref = {
  ...makeRepoSubsystemFiles(),
  'src/metering/dedup-set.mjs': `export function createDedupSet() {\n  const seen = new Set();\n  return {\n    acceptOnce(dedupKey) {\n      if (seen.has(dedupKey)) return false;\n      seen.add(dedupKey);\n      return true;\n    },\n  };\n}\n`,
  'src/metering/aggregate-window.mjs': `export function summarizeUsageWindow(events, { tenantId, metric, windowStartMs, windowEndMs }) {\n  let totalUnits = 0;\n  let eventCount = 0;\n  for (const ev of events) {\n    if (ev.tenantId !== tenantId || ev.metric !== metric) continue;\n    if (ev.timestampMs >= windowStartMs && ev.timestampMs < windowEndMs) {\n      totalUnits += ev.units;\n      eventCount += 1;\n    }\n  }\n  return { tenantId, metric, windowStartMs, windowEndMs, totalUnits, eventCount };\n}\n`,
  'src/pricing/tiered-usage.mjs': `export function billUnitsCents(totalUnits, freeUnits = 100, perUnitCents = 2) {\n  return Math.max(0, totalUnits - freeUnits) * perUnitCents;\n}\n`,
  'src/ingest/stream-consumer.mjs': `import { createDedupSet } from '../metering/dedup-set.mjs';\nimport { summarizeUsageWindow } from '../metering/aggregate-window.mjs';\nimport { billUnitsCents } from '../pricing/tiered-usage.mjs';\nimport { createTraceRecorder } from '../telemetry/trace-recorder.mjs';\n\nexport function createMeteringPipeline() {\n  const dedup = createDedupSet();\n  const stored = [];\n  const tracer = createTraceRecorder();\n  return {\n    ingestBatch(batch = []) {\n      let accepted = 0;\n      for (const ev of batch) {\n        const key = \`\${ev.tenantId}:\${ev.eventId}\`;\n        if (!dedup.acceptOnce(key)) continue;\n        stored.push({ ...ev });\n        accepted += 1;\n      }\n      tracer.span('ingest', { accepted });\n      return { accepted };\n    },\n    closeBillingWindow({ tenantId, metric, windowStartMs, windowEndMs, freeUnits = 0, perUnitCents = 5 }) {\n      const roll = summarizeUsageWindow(stored, { tenantId, metric, windowStartMs, windowEndMs });\n      return { ...roll, amountDueCents: billUnitsCents(roll.totalUnits, freeUnits, perUnitCents) };\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createMeteringPipeline } from './ingest/stream-consumer.mjs';\nexport { summarizeUsageWindow } from './metering/aggregate-window.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createMeteringPipeline } from '../src/index.mjs';\n\nconst mp = createMeteringPipeline();\nmp.ingestBatch([\n  { eventId: 'e1', tenantId: 't1', metric: 'gpu_sec', units: 40, timestampMs: 1000 },\n  { eventId: 'e1', tenantId: 't1', metric: 'gpu_sec', units: 40, timestampMs: 1000 }, // duplicate e1\n  { eventId: 'e2', tenantId: 't1', metric: 'gpu_sec', units: 60, timestampMs: 1500 },\n  { eventId: 'e3', tenantId: 't1', metric: 'gpu_sec', units: 25, timestampMs: 2000 }, // belongs to [2000, 3000), NOT [1000, 2000)!\n]);\nconst w1 = mp.closeBillingWindow({ tenantId: 't1', metric: 'gpu_sec', windowStartMs: 1000, windowEndMs: 2000, freeUnits: 20, perUnitCents: 3 });\nassert.equal(w1.eventCount, 2);\nassert.equal(w1.totalUnits, 100);\nassert.equal(w1.amountDueCents, 240);\nconst w2 = mp.closeBillingWindow({ tenantId: 't1', metric: 'gpu_sec', windowStartMs: 2000, windowEndMs: 3000, freeUnits: 0, perUnitCents: 3 });\nassert.equal(w2.totalUnits, 25);\nconsole.log('public tests passed');\n`,
};

const t3BugF = t3Ref['src/metering/aggregate-window.mjs'].replace('ev.timestampMs < windowEndMs', 'ev.timestampMs <= windowEndMs');
const t3BugIngest = t3Ref['src/ingest/stream-consumer.mjs'].replace('const key = `${ev.tenantId}:${ev.eventId}`;', 'const key = `${ev.tenantId}:${ev.metric}`;');
const t3Initial = patchFiles(t3Ref, { 'src/metering/aggregate-window.mjs': t3BugF, 'src/ingest/stream-consumer.mjs': t3BugIngest });

// ============================================================================
// Task 4: order-refund-restock-waterfall (19 files)
//   - Symptom F (`src/returns/calculate-refund.mjs`): deducts 15% restocking fee even when `reason === 'DEFECTIVE'`!
//   - Co-wired post-return hook (`src/hooks/inventory-restock-hook.mjs` wired in `src/app/returns-service.mjs`):
//     adds `DEFECTIVE` returned units back into `sellableQty` instead of `quarantineQty`!
// ============================================================================
const t4Ref = {
  ...makeRepoSubsystemFiles(),
  'src/config/return-policy.mjs': `export const RESTOCK_FEE_BPS = 1500; // 15% on buyer-remorse ('CHANGED_MIND') returns; waived on 'DEFECTIVE'!\n`,
  'src/returns/calculate-refund.mjs': `import { RESTOCK_FEE_BPS } from '../config/return-policy.mjs';\n\nexport function calculateReturnRefund({ sku, qty, unitPaidCents, taxRateBps = 0, reason = 'CHANGED_MIND' }) {\n  const grossMerchCents = qty * unitPaidCents;\n  const restockFeeCents = reason === 'DEFECTIVE' ? 0 : Math.round((grossMerchCents * RESTOCK_FEE_BPS) / 10000);\n  const netMerchRefundCents = grossMerchCents - restockFeeCents;\n  const taxRefundCents = Math.round((grossMerchCents * taxRateBps) / 10000);\n  return {\n    sku,\n    qty,\n    reason,\n    grossMerchCents,\n    restockFeeCents,\n    taxRefundCents,\n    totalRefundCents: netMerchRefundCents + taxRefundCents,\n  };\n}\n`,
  'src/hooks/inventory-restock-hook.mjs': `export function restockReturnedUnits(stockMap, { sku, qty, reason }) {\n  const cur = stockMap.get(sku) ?? { sellableQty: 0, quarantineQty: 0 };\n  if (reason === 'DEFECTIVE') {\n    cur.quarantineQty += qty;\n  } else {\n    cur.sellableQty += qty;\n  }\n  stockMap.set(sku, cur);\n  return { ...cur };\n}\n`,
  'src/app/returns-service.mjs': `import { calculateReturnRefund } from '../returns/calculate-refund.mjs';\nimport { restockReturnedUnits } from '../hooks/inventory-restock-hook.mjs';\nimport { createOutboxQueue } from '../notifications/outbox-queue.mjs';\n\nexport function createReturnsService(initialStock = {}) {\n  const stockMap = new Map(Object.entries(initialStock).map(([k, v]) => [k, { ...v }]));\n  const outbox = createOutboxQueue();\n  return {\n    processReturn(req) {\n      const refund = calculateReturnRefund(req);\n      const stock = restockReturnedUnits(stockMap, req);\n      outbox.push({ sku: req.sku, refund: refund.totalRefundCents });\n      return { refund, stock };\n    },\n    getSkuStock: sku => ({ ...(stockMap.get(sku) ?? { sellableQty: 0, quarantineQty: 0 }) }),\n  };\n}\n`,
  'src/index.mjs': `export { createReturnsService } from './app/returns-service.mjs';\nexport { calculateReturnRefund } from './returns/calculate-refund.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createReturnsService } from '../src/index.mjs';\n\nconst svc = createReturnsService({ 'LAPTOP-1': { sellableQty: 5, quarantineQty: 0 } });\n// Defective return: 0 restock fee + units routed to quarantineQty (NOT sellableQty!)\nconst r1 = svc.processReturn({ sku: 'LAPTOP-1', qty: 2, unitPaidCents: 50000, taxRateBps: 800, reason: 'DEFECTIVE' });\nassert.equal(r1.refund.restockFeeCents, 0);\nassert.equal(r1.refund.totalRefundCents, 108000);\nassert.deepEqual(svc.getSkuStock('LAPTOP-1'), { sellableQty: 5, quarantineQty: 2 });\n\n// Buyer-remorse return: 15% restock fee on merch (full tax still refunded) + units routed to sellableQty\nconst r2 = svc.processReturn({ sku: 'LAPTOP-1', qty: 1, unitPaidCents: 50000, taxRateBps: 800, reason: 'CHANGED_MIND' });\nassert.equal(r2.refund.restockFeeCents, 7500);\nassert.equal(r2.refund.totalRefundCents, 46500);\nassert.deepEqual(svc.getSkuStock('LAPTOP-1'), { sellableQty: 6, quarantineQty: 2 });\nconsole.log('public tests passed');\n`,
};

const t4BugF = t4Ref['src/returns/calculate-refund.mjs'].replace("reason === 'DEFECTIVE' ? 0 : ", '');
const t4BugHook = t4Ref['src/hooks/inventory-restock-hook.mjs'].replace(
  "  if (reason === 'DEFECTIVE') {\n    cur.quarantineQty += qty;\n  } else {\n    cur.sellableQty += qty;\n  }",
  '  cur.sellableQty += qty;',
);
const t4Initial = patchFiles(t4Ref, { 'src/returns/calculate-refund.mjs': t4BugF, 'src/hooks/inventory-restock-hook.mjs': t4BugHook });

// ============================================================================
// Task 5: search-bm25-synonym-boosting (19 files)
//   - Symptom F (`src/ranking/score-doc.mjs`): fails to deduplicate repeated query terms, double-scoring duplicated query/synonym tokens!
//   - Incoming query pipeline (`src/pipeline/search-controller.mjs`): calls `expandSynonyms` BEFORE `normalizeTokens` (lowercase), so uppercase queries like `"TV"` miss lowercase synonym keys `"tv": ["television"]`!
// ============================================================================
const t5Ref = {
  ...makeRepoSubsystemFiles(),
  'src/text/normalizer.mjs': `const STOP = new Set(['the', 'and', 'for', 'with']);\nexport function normalizeQueryTokens(rawQuery) {\n  return String(rawQuery ?? '')\n    .toLowerCase()\n    .split(/[^a-z0-9]+/)\n    .filter(t => t.length > 0 && !STOP.has(t));\n}\n`,
  'src/text/synonym-map.mjs': `export function expandSynonyms(lowercaseTokens, synonymDict = {}) {\n  const out = [];\n  for (const t of lowercaseTokens) {\n    out.push({ term: t, weight: 1.0 });\n    for (const syn of (synonymDict[t] ?? [])) {\n      out.push({ term: syn.toLowerCase(), weight: 0.5 });\n    }\n  }\n  return out;\n}\n`,
  'src/ranking/score-doc.mjs': `import { normalizeQueryTokens } from '../text/normalizer.mjs';\n\nexport function scoreDocumentMatch(doc, weightedTerms) {\n  // Deduplicate query terms keeping maximum weight per unique term!\n  const bestWeight = new Map();\n  for (const { term, weight } of weightedTerms) {\n    const prev = bestWeight.get(term) ?? 0;\n    if (weight > prev) bestWeight.set(term, weight);\n  }\n  const titleSet = new Set(normalizeQueryTokens(doc.title));\n  const bodySet = new Set(normalizeQueryTokens(doc.body));\n  let score = 0;\n  for (const [term, w] of bestWeight) {\n    if (titleSet.has(term)) score += 3 * w;\n    if (bodySet.has(term)) score += 1 * w;\n  }\n  return score;\n}\n`,
  'src/pipeline/search-controller.mjs': `import { normalizeQueryTokens } from '../text/normalizer.mjs';\nimport { expandSynonyms } from '../text/synonym-map.mjs';\nimport { scoreDocumentMatch } from '../ranking/score-doc.mjs';\nimport { createCounterRegistry } from '../telemetry/counter-registry.mjs';\n\nexport function createProductSearchEngine({ docs = [], synonyms = {} } = {}) {\n  const counters = createCounterRegistry();\n  return {\n    search(rawQuery) {\n      counters.inc('queries');\n      const baseTokens = normalizeQueryTokens(rawQuery);\n      const expanded = expandSynonyms(baseTokens, synonyms);\n      return docs\n        .map(doc => ({ id: doc.id, score: scoreDocumentMatch(doc, expanded) }))\n        .filter(r => r.score > 0)\n        .sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));\n    },\n  };\n}\n`,
  'src/index.mjs': `export { createProductSearchEngine } from './pipeline/search-controller.mjs';\nexport { scoreDocumentMatch } from './ranking/score-doc.mjs';\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createProductSearchEngine } from '../src/index.mjs';\n\nconst eng = createProductSearchEngine({\n  docs: [\n    { id: 'd1', title: 'OLED Television 55', body: 'Cinema screen' },\n    { id: 'd2', title: 'HDMI Cable', body: 'For television and monitor' },\n  ],\n  synonyms: { tv: ['television'] },\n});\n\n// Uppercase 'TV TV' must normalize to 'tv' before synonym expansion -> { tv: 1.0, television: 0.5 } (deduplicated!)\n// d1 has 'television' in title -> 3 * 0.5 = 1.5; d2 has 'television' in body -> 1 * 0.5 = 0.5\nconst hits = eng.search('TV TV');\nassert.deepEqual(hits, [\n  { id: 'd1', score: 1.5 },\n  { id: 'd2', score: 0.5 },\n]);\nconsole.log('public tests passed');\n`,
};

const t5BugF = `import { normalizeQueryTokens } from '../text/normalizer.mjs';\nexport function scoreDocumentMatch(doc, weightedTerms) {\n  const titleSet = new Set(normalizeQueryTokens(doc.title));\n  const bodySet = new Set(normalizeQueryTokens(doc.body));\n  let score = 0;\n  for (const { term, weight } of weightedTerms) {\n    if (titleSet.has(term)) score += 3 * weight;\n    if (bodySet.has(term)) score += 1 * weight;\n  }\n  return score;\n}\n`;
const t5BugCtrl = t5Ref['src/pipeline/search-controller.mjs'].replace(
  '      const baseTokens = normalizeQueryTokens(rawQuery);\n      const expanded = expandSynonyms(baseTokens, synonyms);',
  "      const rawParts = String(rawQuery ?? '').trim().split(/\\s+/).filter(Boolean);\n      const expanded = expandSynonyms(rawParts, synonyms).map(x => ({ term: x.term.toLowerCase(), weight: x.weight }));",
);
const t5Initial = patchFiles(t5Ref, { 'src/ranking/score-doc.mjs': t5BugF, 'src/pipeline/search-controller.mjs': t5BugCtrl });

export const TASKS_A = [
  {
    id: 'freight-fuel-surcharge-pipeline',
    symptomFile: 'src/rating/quote-shipment.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on LTL pallet freight quotes (\`quoteBaseShipment\` in \`src/rating/quote-shipment.mjs\`) when oversized dimensional freight and accessorial surcharges combine.
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t1Initial,
    referenceFiles: t1Ref,
    mutants: [
      { name: 'both_bugs_present', files: t1Initial },
      { name: 'only_symptom_dimweight_fixed', files: patchFiles(t1Ref, { 'src/hooks/fuel-surcharge-hook.mjs': t1BugHook }) },
      { name: 'only_collaborator_fuel_fixed', files: patchFiles(t1Ref, { 'src/rating/quote-shipment.mjs': t1BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createFreightBookingPipeline } from '../src/index.mjs';
const pipe = createFreightBookingPipeline({ defaultFuelBps: 1500 });
// Case 1: Heavy dense cargo (actual 900 lbs > dim ceil(20*20*20/139)=58 lbs), hazmat 12000 + liftgate 7500 = 19500 accessorial
// linehaul = 900 * 40 = 36000; fuel = 15% of 36000 = 5400; total = 36000 + 19500 + 5400 = 60900
const dense = pipe.bookShipment({ shipmentId: 'S1', actualWeightLbs: 900, dimsIn: { lengthIn: 20, widthIn: 20, heightIn: 20 }, ratePerLbCents: 40, liftgate: true, hazmat: true });
assert.equal(dense.billableWeightLbs, 900);
assert.equal(dense.fuelSurchargeCents, 5400);
assert.equal(dense.totalQuoteCents, 60900);
// Case 2: Bulky light cargo (dim ceil(50*40*30/139)=432 lbs > actual 100 lbs)
const bulky = pipe.bookShipment({ shipmentId: 'S2', actualWeightLbs: 100, dimsIn: { lengthIn: 50, widthIn: 40, heightIn: 30 }, ratePerLbCents: 25, fuelBps: 1000, hazmat: true });
assert.equal(bulky.billableWeightLbs, 432);
assert.equal(bulky.linehaulCents, 10800);
assert.equal(bulky.fuelSurchargeCents, 1080);
assert.equal(bulky.totalQuoteCents, 10800 + 12000 + 1080);
`,
  },
  {
    id: 'jwt-refresh-rotation-family',
    symptomFile: 'src/auth/rotate-refresh.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on refresh-token theft/replay revocation (\`rotateRefreshToken\` in \`src/auth/rotate-refresh.mjs\`) across multi-generation session rotations.
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t2Initial,
    referenceFiles: t2Ref,
    mutants: [
      { name: 'both_bugs_present', files: t2Initial },
      { name: 'only_symptom_revoke_fixed', files: patchFiles(t2Ref, { 'src/http/session-bridge.mjs': t2BugBridge }) },
      { name: 'only_bridge_family_fixed', files: patchFiles(t2Ref, { 'src/auth/rotate-refresh.mjs': t2BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createSessionAuthBridge } from '../src/index.mjs';
const br = createSessionAuthBridge();
const famA = br.issueLoginFamily('alice');
const famB = br.issueLoginFamily('bob');
const a1 = br.refreshSession(famA.refreshToken);
const a2 = br.refreshSession(a1.refreshToken);
const a3 = br.refreshSession(a2.refreshToken);
assert.equal(a3.ok, true);
assert.equal(a3.familyId, famA.familyId);
// Replay generation-1 token famA.refreshToken -> revokes famA (killing a3), while famB stays unaffected!
assert.equal(br.refreshSession(famA.refreshToken).code, 'REUSE_COMPROMISED');
assert.equal(br.refreshSession(a3.refreshToken).code, 'FAMILY_REVOKED');
assert.equal(br.refreshSession(famB.refreshToken).ok, true);
`,
  },
  {
    id: 'usage-metering-idempotent-rollup',
    symptomFile: 'src/metering/aggregate-window.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on windowed usage-billing aggregation (\`summarizeUsageWindow\` in \`src/metering/aggregate-window.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t3Initial,
    referenceFiles: t3Ref,
    mutants: [
      { name: 'both_bugs_present', files: t3Initial },
      { name: 'only_window_boundary_fixed', files: patchFiles(t3Ref, { 'src/ingest/stream-consumer.mjs': t3BugIngest }) },
      { name: 'only_ingest_dedup_fixed', files: patchFiles(t3Ref, { 'src/metering/aggregate-window.mjs': t3BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createMeteringPipeline } from '../src/index.mjs';
const mp = createMeteringPipeline();
mp.ingestBatch([
  { eventId: 'ev_1', tenantId: 'tenA', metric: 'tokens', units: 100, timestampMs: 5000 },
  { eventId: 'ev_2', tenantId: 'tenA', metric: 'tokens', units: 150, timestampMs: 5500 },
  { eventId: 'ev_2', tenantId: 'tenA', metric: 'tokens', units: 150, timestampMs: 5500 },
  { eventId: 'ev_1', tenantId: 'tenB', metric: 'tokens', units: 300, timestampMs: 5200 }, // same eventId on different tenant!
  { eventId: 'ev_boundary', tenantId: 'tenA', metric: 'tokens', units: 80, timestampMs: 6000 },
]);
const a1 = mp.closeBillingWindow({ tenantId: 'tenA', metric: 'tokens', windowStartMs: 5000, windowEndMs: 6000, freeUnits: 50, perUnitCents: 2 });
assert.equal(a1.totalUnits, 250);
assert.equal(a1.amountDueCents, 400);
const a2 = mp.closeBillingWindow({ tenantId: 'tenA', metric: 'tokens', windowStartMs: 6000, windowEndMs: 7000, freeUnits: 0, perUnitCents: 2 });
assert.equal(a2.totalUnits, 80);
const b1 = mp.closeBillingWindow({ tenantId: 'tenB', metric: 'tokens', windowStartMs: 5000, windowEndMs: 6000, freeUnits: 0, perUnitCents: 2 });
assert.equal(b1.totalUnits, 300);
`,
  },
  {
    id: 'order-refund-restock-waterfall',
    symptomFile: 'src/returns/calculate-refund.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on defective vs. buyer-remorse merchandise returns (\`calculateReturnRefund\` in \`src/returns/calculate-refund.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t4Initial,
    referenceFiles: t4Ref,
    mutants: [
      { name: 'both_bugs_present', files: t4Initial },
      { name: 'only_restock_fee_fixed', files: patchFiles(t4Ref, { 'src/hooks/inventory-restock-hook.mjs': t4BugHook }) },
      { name: 'only_quarantine_stock_fixed', files: patchFiles(t4Ref, { 'src/returns/calculate-refund.mjs': t4BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createReturnsService } from '../src/index.mjs';
const svc = createReturnsService({ 'CAM-9': { sellableQty: 10, quarantineQty: 1 } });
const d = svc.processReturn({ sku: 'CAM-9', qty: 3, unitPaidCents: 20000, taxRateBps: 1000, reason: 'DEFECTIVE' });
assert.equal(d.refund.restockFeeCents, 0);
assert.equal(d.refund.totalRefundCents, 66000);
assert.deepEqual(svc.getSkuStock('CAM-9'), { sellableQty: 10, quarantineQty: 4 });
const c = svc.processReturn({ sku: 'CAM-9', qty: 2, unitPaidCents: 20000, taxRateBps: 1000, reason: 'CHANGED_MIND' });
assert.equal(c.refund.restockFeeCents, 6000);
assert.equal(c.refund.totalRefundCents, 38000);
assert.deepEqual(svc.getSkuStock('CAM-9'), { sellableQty: 12, quarantineQty: 4 });
`,
  },
  {
    id: 'search-bm25-synonym-boosting',
    symptomFile: 'src/ranking/score-doc.mjs',
    prompt: `Bug Report: \`node test/public.test.mjs\` is failing on synonym-expanded product search scoring (\`scoreDocumentMatch\` in \`src/ranking/score-doc.mjs\`).
Fix the repository defects so all public and integration invariants pass without modifying \`test/\` files.`,
    initialFiles: t5Initial,
    referenceFiles: t5Ref,
    mutants: [
      { name: 'both_bugs_present', files: t5Initial },
      { name: 'only_term_dedup_fixed', files: patchFiles(t5Ref, { 'src/pipeline/search-controller.mjs': t5BugCtrl }) },
      { name: 'only_casefold_order_fixed', files: patchFiles(t5Ref, { 'src/ranking/score-doc.mjs': t5BugF }) },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createProductSearchEngine } from '../src/index.mjs';
const eng = createProductSearchEngine({
  docs: [
    { id: 'p1', title: 'Cellphone Case', body: 'Protective cover for mobile phone' },
    { id: 'p2', title: 'Mobile Charger', body: 'Fast USB adapter' },
  ],
  synonyms: { phone: ['cellphone', 'mobile'] },
});
// Query: 'THE Phone, phone!' -> normalized ['phone'] -> { phone: 1.0, cellphone: 0.5, mobile: 0.5 }
// If query also explicitly contains 'mobile': 'Phone & MOBILE' -> 'mobile' gets max(1.0, 0.5) = 1.0!
const r1 = eng.search('THE Phone, phone!');
// p1: cellphone in title (1.5) + mobile in body (0.5) + phone in body (1.0) = 3.0; p2: mobile in title (1.5)
assert.deepEqual(r1, [{ id: 'p1', score: 3.0 }, { id: 'p2', score: 1.5 }]);
const r2 = eng.search('Phone and MOBILE');
// mobile has explicit weight 1.0 (not overwritten by 0.5 synonym!): p2 gets 3 * 1.0 = 3.0; p1 gets title cellphone(1.5) + body mobile(1.0) + body phone(1.0) = 3.5
assert.deepEqual(r2, [{ id: 'p1', score: 3.5 }, { id: 'p2', score: 3.0 }]);
`,
  },
];
