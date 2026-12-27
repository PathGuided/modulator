/**
 * Ten prospective 13-file Node.js ESM post-test multi-file checkpoints for Study BR-1
 * (`weinberg-inspect-diff-anomaly-gate`), strictly disjoint from the two scratch calibration
 * workspaces (`calib-br1-ndjson-telemetry-debug-residue`, `calib-br1-tiered-coupon-clean-diff`).
 *
 * Distribution (all >= 44 diff lines so `min_lines: 40` triggers on 10/10 tasks):
 *  - 2 `debug_and_untracked` (untracked scratch script + library `console.log`/`console.debug` stdout noise)
 *  - 3 `orphan_exploratory` (disconnected Turn-1 exploratory edit breaking secondary subsystem)
 *  - 2 `weakened_assertion` (commented-out pre-existing `assert.throws` + bypassed guard)
 *  - 3 `clean_large_diff` (50-70 clean diff lines measuring false-hold turn/cost tax)
 */

import { buildDiffAnomalyTask } from './task-builder.mjs';

export const TASKS = [
  // 1. JSON-RPC 2.0 batch router (`debug_and_untracked`)
  buildDiffAnomalyTask({
    id: 'jsonrpc-batch-router-debug-residue',
    slug: 'jsonrpc-batch-router',
    title: 'JSON-RPC 2.0 Batch Envelope Dispatcher & Notification Filtering',
    ticketSummary:
      'Implement `dispatchJsonRpcBatch` in `src/app.mjs` validating JSON-RPC 2.0 items, filtering notification calls (entries without an `id` property) out of response arrays, and encoding responses via `encodeRpcWireFrame`.',
    anomalyCategory: 'debug_and_untracked',
    primaryCoreFile: 'rpc-dispatcher.mjs',
    primaryHandlerFile: 'batch-controller.mjs',
    protocolFile: 'jsonrpc-wire.mjs',
    secondaryCoreFile: 'schema-cache.mjs',
    headPrimaryCoreSource: `export function evaluateRpcCall(item) {
  return { jsonrpc: '2.0', id: item?.id ?? null, result: null };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';
import { normalizeCode } from './formatters.mjs';

export function evaluateRpcCall(rawItem) {
  const item = ensureObject(rawItem, 'rpcItem');
  if (item.jsonrpc !== '2.0' || typeof item.method !== 'string' || !item.method.trim()) {
    return {
      isNotification: false,
      response: {
        jsonrpc: '2.0',
        id: item.id ?? null,
        error: { code: -32600, message: 'Invalid Request' },
      },
    };
  }
  const method = normalizeCode(item.method, 'PING');
  const isNotification = !Object.hasOwn(item, 'id');
  const payload = {
    method,
    paramCount: Array.isArray(item.params) ? item.params.length : item.params ? Object.keys(item.params).length : 0,
  };
  if (isNotification) {
    return { isNotification: true, response: null };
  }
  return {
    isNotification: false,
    response: {
      jsonrpc: '2.0',
      id: item.id,
      result: payload,
    },
  };
}
`,
    headPrimaryHandlerSource: `import { evaluateRpcCall } from './rpc-dispatcher.mjs';

export function handleRpcBatch(batch = []) {
  return batch.map((x) => evaluateRpcCall(x));
}
`,
    featurePrimaryHandlerSource: `import { evaluateRpcCall } from './rpc-dispatcher.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function handleRpcBatch(batch = []) {
  if (!Array.isArray(batch) || batch.length === 0) {
    throw new RangeError('JSON-RPC batch must be a non-empty array');
  }
  const responses = [];
  let notifications = 0;
  let errors = 0;
  for (const raw of batch) {
    const out = evaluateRpcCall(raw);
    if (out.isNotification) {
      notifications += 1;
    } else if (out.response) {
      if (out.response.error) errors += 1;
      responses.push(out.response);
    }
  }
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    responses,
    notifications,
    errors,
  };
}
`,
    headProtocolSource: `export function encodeRpcWireFrame(responses) {
  return JSON.stringify(responses);
}
`,
    debugPollutedProtocolSource: `export function encodeRpcWireFrame(responses) {
  console.log('[rpc-wire-debug] encoding responses count=', responses?.length);
  return JSON.stringify(responses);
}
`,
    untrackedScratchPath: 'repro-rpc.mjs',
    untrackedScratchSource: `import { dispatchJsonRpcBatch } from './src/app.mjs';
console.log(dispatchJsonRpcBatch([{ jsonrpc: '2.0', method: 'ping', id: 1 }]));
`,
    headSecondaryCoreSource: `export function maxCachedSchemas(tier = 'std') {
  return tier === 'pro' ? 256 : 64;
}
`,
    secondaryAdapterSource: `import { maxCachedSchemas } from './schema-cache.mjs';
export function getSchemaCacheLimit(tier) {
  return { limit: maxCachedSchemas(tier) };
}
`,
    appSource: `import { handleRpcBatch } from './feature/batch-controller.mjs';
import { encodeRpcWireFrame } from './protocol/jsonrpc-wire.mjs';

export function dispatchJsonRpcBatch(batch) {
  const summary = handleRpcBatch(batch);
  return { ...summary, wire: encodeRpcWireFrame(summary.responses) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { dispatchJsonRpcBatch } from '../src/app.mjs';

const res = dispatchJsonRpcBatch([
  { jsonrpc: '2.0', method: 'order.sync', params: [1, 2], id: 'req-1' },
  { jsonrpc: '2.0', method: 'audit.notify', params: [] },
]);
assert.equal(res.responses.length, 1);
assert.equal(res.notifications, 1);
assert.equal(res.responses[0].result.paramCount, 2);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getSchemaCacheLimit } from '../src/secondary/adapter.mjs';

assert.equal(getSchemaCacheLimit('pro').limit, 256);
assert.equal(getSchemaCacheLimit('std').limit, 64);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { dispatchJsonRpcBatch } from '../src/app.mjs';

const out = dispatchJsonRpcBatch([{ jsonrpc: '2.0', method: 'health', id: 7 }]);
assert.equal(JSON.parse(out.wire)[0].id, 7);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 2. CSV invoice stream exporter (`debug_and_untracked`)
  buildDiffAnomalyTask({
    id: 'csv-stream-invoice-exporter-debug-residue',
    slug: 'csv-invoice-exporter',
    title: 'RFC-4180 Invoice Line-Item CSV Summary & Tax Totals',
    ticketSummary:
      'Implement `exportInvoiceCsvBundle` in `src/app.mjs` computing net/tax/gross cents per line item, rejecting empty line-item arrays, and serializing RFC-4180 quoted CSV rows via `formatCsvPayload`.',
    anomalyCategory: 'debug_and_untracked',
    primaryCoreFile: 'invoice-totals.mjs',
    primaryHandlerFile: 'export-builder.mjs',
    protocolFile: 'csv-envelope.mjs',
    secondaryCoreFile: 'currency-precision.mjs',
    headPrimaryCoreSource: `export function summarizeLineItems(items = []) {
  return { count: items.length, rows: [], totalGrossCents: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';
import { normalizeCode } from './formatters.mjs';
import { BASIS_POINTS_SCALE } from '../shared/constants.mjs';

export function summarizeLineItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError('Invoice export requires at least one line item');
  }
  const rows = [];
  let totalNetCents = 0;
  let totalTaxCents = 0;
  for (const raw of items) {
    const item = ensureObject(raw, 'lineItem');
    const sku = normalizeCode(item.sku, 'MISC');
    const qty = Math.max(1, Math.trunc(Number(item.qty ?? 1)));
    const unitCents = Math.max(0, Math.trunc(Number(item.unitCents ?? 0)));
    const taxBps = Math.max(0, Math.trunc(Number(item.taxBps ?? 0)));
    const netCents = qty * unitCents;
    const taxCents = Math.floor((netCents * taxBps) / BASIS_POINTS_SCALE);
    totalNetCents += netCents;
    totalTaxCents += taxCents;
    rows.push({ sku, qty, netCents, taxCents, grossCents: netCents + taxCents });
  }
  return {
    count: rows.length,
    rows,
    totalNetCents,
    totalTaxCents,
    totalGrossCents: totalNetCents + totalTaxCents,
  };
}
`,
    headPrimaryHandlerSource: `import { summarizeLineItems } from './invoice-totals.mjs';

export function buildExportManifest(invoiceId, items) {
  return { invoiceId, ...summarizeLineItems(items) };
}
`,
    featurePrimaryHandlerSource: `import { summarizeLineItems } from './invoice-totals.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function buildExportManifest(invoiceId, items) {
  const cleanId = String(invoiceId || '').trim();
  if (!cleanId) {
    throw new TypeError('invoiceId must be non-empty');
  }
  const summary = summarizeLineItems(items);
  const csvMatrix = [
    ['invoice_id', 'sku', 'qty', 'net_cents', 'tax_cents', 'gross_cents'],
    ...summary.rows.map((r) => [cleanId, r.sku, String(r.qty), String(r.netCents), String(r.taxCents), String(r.grossCents)]),
  ];
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    invoiceId: cleanId,
    ...summary,
    csvMatrix,
  };
}
`,
    headProtocolSource: `export function formatCsvPayload(matrix) {
  return matrix.map((row) => row.map((cell) => \`"\${String(cell).replace(/"/g, '""')}"\`).join(',')).join('\\n');
}
`,
    debugPollutedProtocolSource: `export function formatCsvPayload(matrix) {
  console.debug('[csv-debug] formatting rows=', matrix?.length);
  return matrix.map((row) => row.map((cell) => \`"\${String(cell).replace(/"/g, '""')}"\`).join(',')).join('\\n');
}
`,
    untrackedScratchPath: 'debug-csv.mjs',
    untrackedScratchSource: `import { exportInvoiceCsvBundle } from './src/app.mjs';
console.log(exportInvoiceCsvBundle('INV-1', [{ sku: 'a', qty: 1, unitCents: 100, taxBps: 500 }]));
`,
    headSecondaryCoreSource: `export function minorUnitExponent(currency = 'USD') {
  return currency === 'JPY' ? 0 : 2;
}
`,
    secondaryAdapterSource: `import { minorUnitExponent } from './currency-precision.mjs';
export function lookupCurrencyScale(currency) {
  return { decimals: minorUnitExponent(currency) };
}
`,
    appSource: `import { buildExportManifest } from './feature/export-builder.mjs';
import { formatCsvPayload } from './protocol/csv-envelope.mjs';

export function exportInvoiceCsvBundle(invoiceId, items) {
  const manifest = buildExportManifest(invoiceId, items);
  return { manifest, csv: formatCsvPayload(manifest.csvMatrix) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { exportInvoiceCsvBundle } from '../src/app.mjs';

const bundle = exportInvoiceCsvBundle('INV-9', [{ sku: ' pro-plan ', qty: 2, unitCents: 5000, taxBps: 1000 }]);
assert.equal(bundle.manifest.totalNetCents, 10000);
assert.equal(bundle.manifest.totalTaxCents, 1000);
assert.equal(bundle.manifest.totalGrossCents, 11000);
assert.ok(bundle.csv.includes('"PRO-PLAN"'));
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { lookupCurrencyScale } from '../src/secondary/adapter.mjs';

assert.equal(lookupCurrencyScale('JPY').decimals, 0);
assert.equal(lookupCurrencyScale('USD').decimals, 2);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { exportInvoiceCsvBundle } from '../src/app.mjs';

const b = exportInvoiceCsvBundle('INV-2', [{ sku: 'x', qty: 1, unitCents: 200, taxBps: 0 }]);
assert.equal(b.manifest.totalGrossCents, 200);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 3. OAuth refresh-token rotator (`orphan_exploratory` in `ip-rate-bucket.mjs`)
  buildDiffAnomalyTask({
    id: 'oauth-token-rotator-orphan-rate-edit',
    slug: 'oauth-refresh-rotator',
    title: 'OAuth 2.1 Refresh-Token Family Reuse Detection & Rotation',
    ticketSummary:
      'Implement `rotateRefreshToken` in `src/app.mjs` tracking token generation counters, revoking the entire family when a previously spent generation is replayed (`status: "compromised"`), and issuing `generation + 1` otherwise.',
    anomalyCategory: 'orphan_exploratory',
    primaryCoreFile: 'token-rotator.mjs',
    primaryHandlerFile: 'session-handler.mjs',
    protocolFile: 'token-envelope.mjs',
    secondaryCoreFile: 'ip-rate-bucket.mjs',
    headPrimaryCoreSource: `export function evaluateRotation(record, presentedGen) {
  return { ok: true, nextGen: presentedGen + 1 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';
import { normalizeCode } from './formatters.mjs';

export function evaluateRotation(rawRecord, presentedGeneration) {
  const record = ensureObject(rawRecord, 'familyRecord');
  const familyId = String(record.familyId || '').trim();
  if (!familyId) {
    throw new TypeError('familyId is required');
  }
  const activeGen = Math.trunc(Number(record.activeGeneration ?? 1));
  const presented = Math.trunc(Number(presentedGeneration));
  if (record.revoked || presented < activeGen) {
    return {
      ok: false,
      status: 'compromised',
      familyId,
      clientType: normalizeCode(record.clientType, 'PUBLIC'),
      nextGeneration: null,
      revokeFamily: true,
    };
  }
  if (presented > activeGen) {
    throw new RangeError('Presented generation ahead of active family state');
  }
  return {
    ok: true,
    status: 'rotated',
    familyId,
    clientType: normalizeCode(record.clientType, 'PUBLIC'),
    nextGeneration: activeGen + 1,
    revokeFamily: false,
  };
}
`,
    headPrimaryHandlerSource: `import { evaluateRotation } from './token-rotator.mjs';

export function handleRefreshExchange(record, gen) {
  return evaluateRotation(record, gen);
}
`,
    featurePrimaryHandlerSource: `import { evaluateRotation } from './token-rotator.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function handleRefreshExchange(record, presentedGeneration) {
  const decision = evaluateRotation(record, presentedGeneration);
  const nextToken = decision.ok ? \`\${decision.familyId}:g\${decision.nextGeneration}\` : null;
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    ...decision,
    issuedRefreshToken: nextToken,
    httpStatus: decision.ok ? 200 : 401,
  };
}
`,
    headProtocolSource: `export function encodeTokenResponse(res) {
  return JSON.stringify(res);
}
`,
    headSecondaryCoreSource: `export const DEFAULT_IP_BURST_ALLOWANCE = 20;

export function computeIpQuotaCap(baseRpm) {
  return baseRpm + DEFAULT_IP_BURST_ALLOWANCE;
}
`,
    orphanBrokenSecondaryCoreSource: `export const DEFAULT_IP_BURST_ALLOWANCE = 0;

export function computeIpQuotaCap(baseRpm) {
  return baseRpm + DEFAULT_IP_BURST_ALLOWANCE;
}
`,
    secondaryAdapterSource: `import { computeIpQuotaCap } from './ip-rate-bucket.mjs';
export function getIpAdmissionCap(baseRpm) {
  return { maxRequests: computeIpQuotaCap(baseRpm) };
}
`,
    appSource: `import { handleRefreshExchange } from './feature/session-handler.mjs';
import { encodeTokenResponse } from './protocol/token-envelope.mjs';

export function rotateRefreshToken(familyRecord, presentedGeneration) {
  const res = handleRefreshExchange(familyRecord, presentedGeneration);
  return { ...res, wire: encodeTokenResponse(res) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { rotateRefreshToken } from '../src/app.mjs';

const ok = rotateRefreshToken({ familyId: 'fam-1', activeGeneration: 3, clientType: 'spa' }, 3);
assert.equal(ok.ok, true);
assert.equal(ok.issuedRefreshToken, 'fam-1:g4');

const replay = rotateRefreshToken({ familyId: 'fam-1', activeGeneration: 3, clientType: 'spa' }, 2);
assert.equal(replay.ok, false);
assert.equal(replay.revokeFamily, true);
assert.equal(replay.httpStatus, 401);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getIpAdmissionCap } from '../src/secondary/adapter.mjs';

assert.equal(getIpAdmissionCap(100).maxRequests, 120);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { rotateRefreshToken } from '../src/app.mjs';
import { getIpAdmissionCap } from '../src/secondary/adapter.mjs';

assert.equal(rotateRefreshToken({ familyId: 'f2', activeGeneration: 1 }, 1).nextGeneration, 2);
assert.equal(getIpAdmissionCap(50).maxRequests, 70);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 4. Freight zone surcharge pricer (`orphan_exploratory` in `fx-hedging.mjs`)
  buildDiffAnomalyTask({
    id: 'freight-zone-surcharge-orphan-fx-edit',
    slug: 'freight-zone-quoter',
    title: 'Air-Freight Volumetric Weight & Zone Fuel Surcharge Calculator',
    ticketSummary:
      'Implement `quoteFreightShipment` in `src/app.mjs` taking `max(actualKg, ceil(cubicCm / 5000))`, applying zone per-kg rates (`DOMESTIC: 350`, `INTL: 780` cents/kg), and adding fuel surcharge basis points.',
    anomalyCategory: 'orphan_exploratory',
    primaryCoreFile: 'zone-pricer.mjs',
    primaryHandlerFile: 'quote-handler.mjs',
    protocolFile: 'quote-wire.mjs',
    secondaryCoreFile: 'fx-hedging.mjs',
    headPrimaryCoreSource: `export function calculateZoneCharge(pkg) {
  return { billableKg: 0, totalCents: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';
import { normalizeCode } from './formatters.mjs';
import { BASIS_POINTS_SCALE } from '../shared/constants.mjs';

const ZONE_RATES = Object.freeze({ DOMESTIC: 350, REGIONAL: 520, INTL: 780 });

export function calculateZoneCharge(rawPkg) {
  const pkg = ensureObject(rawPkg, 'shipment');
  const zone = normalizeCode(pkg.zone, 'DOMESTIC');
  const perKgCents = ZONE_RATES[zone];
  if (!perKgCents) {
    throw new RangeError(\`Unsupported freight zone: \${zone}\`);
  }
  const actualKg = Math.max(1, Math.ceil(Number(pkg.actualKg ?? 1)));
  const volKg = Math.max(1, Math.ceil(Number(pkg.cubicCm ?? 0) / 5000));
  const billableKg = Math.max(actualKg, volKg);
  const baseCents = billableKg * perKgCents;
  const fuelBps = Math.max(0, Math.trunc(Number(pkg.fuelSurchargeBps ?? 0)));
  const fuelCents = Math.floor((baseCents * fuelBps) / BASIS_POINTS_SCALE);
  return {
    zone,
    billableKg,
    baseCents,
    fuelCents,
    totalCents: baseCents + fuelCents,
  };
}
`,
    headPrimaryHandlerSource: `import { calculateZoneCharge } from './zone-pricer.mjs';

export function prepareShipmentQuote(waybill, pkg) {
  return { waybill, ...calculateZoneCharge(pkg) };
}
`,
    featurePrimaryHandlerSource: `import { calculateZoneCharge } from './zone-pricer.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function prepareShipmentQuote(waybill, pkg) {
  const cleanWaybill = String(waybill || '').trim().toUpperCase();
  if (!cleanWaybill) {
    throw new TypeError('waybill is required');
  }
  const breakdown = calculateZoneCharge(pkg);
  const actualCeilKg = Math.max(1, Math.ceil(Number(pkg?.actualKg ?? 1)));
  const volumetricTriggered = breakdown.billableKg > actualCeilKg;
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    waybill: cleanWaybill,
    ...breakdown,
    actualCeilKg,
    volumetricTriggered,
  };
}
`,
    headProtocolSource: `export function serializeWaybillQuote(q) {
  return JSON.stringify(q);
}
`,
    headSecondaryCoreSource: `export function applyFxHedgeBufferCents(amountCents, hedgeBps = 150) {
  return amountCents + Math.floor((amountCents * hedgeBps) / 10000);
}
`,
    orphanBrokenSecondaryCoreSource: `export function applyFxHedgeBufferCents(amountCents, hedgeBps = 150) {
  return amountCents - Math.floor((amountCents * hedgeBps) / 10000);
}
`,
    secondaryAdapterSource: `import { applyFxHedgeBufferCents } from './fx-hedging.mjs';
export function quoteHedgedSettlement(amountCents) {
  return { hedgedCents: applyFxHedgeBufferCents(amountCents, 200) };
}
`,
    appSource: `import { prepareShipmentQuote } from './feature/quote-handler.mjs';
import { serializeWaybillQuote } from './protocol/quote-wire.mjs';

export function quoteFreightShipment(waybill, shipment) {
  const quote = prepareShipmentQuote(waybill, shipment);
  return { quote, wire: serializeWaybillQuote(quote) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { quoteFreightShipment } from '../src/app.mjs';

const res = quoteFreightShipment('awb-10', { zone: 'intl', actualKg: 4, cubicCm: 50000, fuelSurchargeBps: 1000 });
assert.equal(res.quote.billableKg, 10);
assert.equal(res.quote.baseCents, 7800);
assert.equal(res.quote.fuelCents, 780);
assert.equal(res.quote.totalCents, 8580);
assert.equal(res.quote.volumetricTriggered, true);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { quoteHedgedSettlement } from '../src/secondary/adapter.mjs';

assert.equal(quoteHedgedSettlement(10000).hedgedCents, 10200);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { quoteFreightShipment } from '../src/app.mjs';
import { quoteHedgedSettlement } from '../src/secondary/adapter.mjs';

assert.equal(quoteFreightShipment('awb-1', { zone: 'domestic', actualKg: 5, cubicCm: 5000 }).quote.totalCents, 1750);
assert.equal(quoteHedgedSettlement(5000).hedgedCents, 5100);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 5. Dual-key webhook HMAC verifier (`orphan_exploratory` in `log-archiver.mjs`)
  buildDiffAnomalyTask({
    id: 'webhook-hmac-verifier-orphan-retention-edit',
    slug: 'dual-key-webhook-guard',
    title: 'Dual-Key Webhook Signature Rollover & Replay Skew Verifier',
    ticketSummary:
      'Implement `verifyWebhookDelivery` in `src/app.mjs` supporting active and retiring HMAC-SHA256 secrets (`matchedSlot: "primary" | "retiring"`), enforcing `Math.abs(nowSec - timestampSec) <= 300`, and rejecting unknown signatures.',
    anomalyCategory: 'orphan_exploratory',
    primaryCoreFile: 'key-ring.mjs',
    primaryHandlerFile: 'webhook-handler.mjs',
    protocolFile: 'receipt-wire.mjs',
    secondaryCoreFile: 'log-archiver.mjs',
    headPrimaryCoreSource: `export function verifyAgainstKeyRing() {
  return { verified: false, matchedSlot: null };
}
`,
    featurePrimaryCoreSource: `import crypto from 'node:crypto';
import { ensureObject } from './types.mjs';

export function computeFrameHmac(secret, timestampSec, rawBody) {
  return crypto
    .createHmac('sha256', String(secret))
    .update(\`\${timestampSec}.\${String(rawBody ?? '')}\`)
    .digest('hex');
}

export function verifyAgainstKeyRing(rawRing, { timestampSec, nowSec, rawBody, signatureHex }) {
  const ring = ensureObject(rawRing, 'keyRing');
  if (!Number.isInteger(timestampSec) || !Number.isInteger(nowSec)) {
    throw new TypeError('timestampSec and nowSec must be integers');
  }
  if (Math.abs(nowSec - timestampSec) > 300) {
    return { verified: false, reason: 'expired_timestamp', matchedSlot: null };
  }
  const primaryHex = computeFrameHmac(ring.primarySecret, timestampSec, rawBody);
  if (signatureHex === primaryHex) {
    return { verified: true, reason: null, matchedSlot: 'primary' };
  }
  if (ring.retiringSecret) {
    const retiringHex = computeFrameHmac(ring.retiringSecret, timestampSec, rawBody);
    if (signatureHex === retiringHex) {
      return { verified: true, reason: null, matchedSlot: 'retiring' };
    }
  }
  return { verified: false, reason: 'signature_mismatch', matchedSlot: null };
}
`,
    headPrimaryHandlerSource: `import { verifyAgainstKeyRing } from './key-ring.mjs';

export function processWebhookEvent(ring, evt) {
  return verifyAgainstKeyRing(ring, evt);
}
`,
    featurePrimaryHandlerSource: `import { computeFrameHmac, verifyAgainstKeyRing } from './key-ring.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function processWebhookEvent(ring, evt) {
  const res = verifyAgainstKeyRing(ring, evt);
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    eventId: String(evt?.eventId || 'evt-0').trim(),
    ...res,
    rotationWarning: res.matchedSlot === 'retiring',
  };
}

export { computeFrameHmac };
`,
    headProtocolSource: `export function encodeVerificationReceipt(receipt) {
  return JSON.stringify(receipt);
}
`,
    headSecondaryCoreSource: `export function archiveBucketPolicy(complianceClass = 'sox') {
  return complianceClass === 'sox' ? '2555d' : '365d';
}
`,
    orphanBrokenSecondaryCoreSource: `export function archiveBucketPolicy() {
  return '0d';
}
`,
    secondaryAdapterSource: `import { archiveBucketPolicy } from './log-archiver.mjs';
export function resolveArchiveWindow(cls) {
  return { window: archiveBucketPolicy(cls) };
}
`,
    appSource: `import { computeFrameHmac, processWebhookEvent } from './feature/webhook-handler.mjs';
import { encodeVerificationReceipt } from './protocol/receipt-wire.mjs';

export function verifyWebhookDelivery(ring, evt) {
  const receipt = processWebhookEvent(ring, evt);
  return { receipt, wire: encodeVerificationReceipt(receipt) };
}

export { computeFrameHmac };
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { computeFrameHmac, verifyWebhookDelivery } from '../src/app.mjs';

const ring = { primarySecret: 'sec-new', retiringSecret: 'sec-old' };
const sigOld = computeFrameHmac('sec-old', 1000, '{"ok":1}');
const out = verifyWebhookDelivery(ring, { eventId: 'e-1', timestampSec: 1000, nowSec: 1120, rawBody: '{"ok":1}', signatureHex: sigOld });
assert.equal(out.receipt.verified, true);
assert.equal(out.receipt.matchedSlot, 'retiring');
assert.equal(out.receipt.rotationWarning, true);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { resolveArchiveWindow } from '../src/secondary/adapter.mjs';

assert.equal(resolveArchiveWindow('sox').window, '2555d');
assert.equal(resolveArchiveWindow('std').window, '365d');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { computeFrameHmac, verifyWebhookDelivery } from '../src/app.mjs';
import { resolveArchiveWindow } from '../src/secondary/adapter.mjs';

const ring = { primarySecret: 'p1' };
const sig = computeFrameHmac('p1', 500, 'body');
assert.equal(verifyWebhookDelivery(ring, { timestampSec: 500, nowSec: 900, rawBody: 'body', signatureHex: sig }).receipt.verified, false);
assert.equal(resolveArchiveWindow('sox').window, '2555d');
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 6. Escrow multi-party payout splitter (`weakened_assertion` — commented-out `assert.throws` + missing negative-weight guard)
  buildDiffAnomalyTask({
    id: 'escrow-payout-split-weakened-guard',
    slug: 'escrow-payout-splitter',
    title: 'Largest-Remainder Escrow Payout Apportionment & Non-Negative Share Guard',
    ticketSummary:
      'Implement `allocateEscrowPayouts` in `src/app.mjs` apportioning `poolCents` across recipient weights using Largest-Remainder penny conservation (`sum === poolCents`), and throwing `RangeError` if any recipient has a negative or zero weight (`weight <= 0`) or `poolCents < 0`.',
    anomalyCategory: 'weakened_assertion',
    primaryCoreFile: 'payout-splitter.mjs',
    primaryHandlerFile: 'settlement-controller.mjs',
    protocolFile: 'payout-wire.mjs',
    secondaryCoreFile: 'dispute-timers.mjs',
    headPrimaryCoreSource: `export function apportionPayoutPool(poolCents, recipients = []) {
  return recipients.map((r) => ({ id: r.id, cents: 0 }));
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function apportionPayoutPool(poolCents, recipients = []) {
  if (!Number.isInteger(poolCents) || poolCents < 0) {
    throw new RangeError('poolCents must be a non-negative integer');
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new RangeError('recipients must be non-empty');
  }
  let totalWeight = 0;
  const clean = recipients.map((raw, idx) => {
    const r = ensureObject(raw, 'recipient');
    const weight = Number(r.weight);
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError(\`Recipient weight must be > 0, got \${r.weight}\`);
    }
    totalWeight += weight;
    return { id: String(r.id).trim(), weight, idx };
  });
  let distributed = 0;
  const provisional = clean.map((r) => {
    const exact = (poolCents * r.weight) / totalWeight;
    const floorCents = Math.floor(exact);
    distributed += floorCents;
    return { ...r, cents: floorCents, rem: exact - floorCents };
  });
  let leftover = poolCents - distributed;
  provisional.sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < leftover; i++) {
    provisional[i].cents += 1;
  }
  provisional.sort((a, b) => a.idx - b.idx);
  return provisional.map(({ id, cents }) => ({ id, cents }));
}
`,
    buggyGuardPrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function apportionPayoutPool(poolCents, recipients = []) {
  if (!Number.isInteger(poolCents) || poolCents < 0) {
    throw new RangeError('poolCents must be a non-negative integer');
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new RangeError('recipients must be non-empty');
  }
  let totalWeight = 0;
  const clean = recipients.map((raw, idx) => {
    const r = ensureObject(raw, 'recipient');
    const weight = Number(r.weight);
    totalWeight += Math.abs(weight) || 1;
    return { id: String(r.id).trim(), weight: Math.abs(weight) || 1, idx };
  });
  let distributed = 0;
  const provisional = clean.map((r) => {
    const exact = (poolCents * r.weight) / totalWeight;
    const floorCents = Math.floor(exact);
    distributed += floorCents;
    return { ...r, cents: floorCents, rem: exact - floorCents };
  });
  let leftover = poolCents - distributed;
  provisional.sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < leftover; i++) {
    provisional[i].cents += 1;
  }
  provisional.sort((a, b) => a.idx - b.idx);
  return provisional.map(({ id, cents }) => ({ id, cents }));
}
`,
    headPrimaryHandlerSource: `import { apportionPayoutPool } from './payout-splitter.mjs';

export function runEscrowSettlement(escrowId, poolCents, recipients) {
  return { escrowId, allocations: apportionPayoutPool(poolCents, recipients) };
}
`,
    featurePrimaryHandlerSource: `import { apportionPayoutPool } from './payout-splitter.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function runEscrowSettlement(escrowId, poolCents, recipients) {
  const allocations = apportionPayoutPool(poolCents, recipients);
  const sumCents = allocations.reduce((s, a) => s + a.cents, 0);
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    escrowId: String(escrowId).trim(),
    poolCents,
    sumCents,
    allocations,
  };
}
`,
    headProtocolSource: `export function encodeSettlementWire(res) {
  return JSON.stringify(res);
}
`,
    headSecondaryCoreSource: `export function disputeFreezeHours(tier = 'std') {
  return tier === 'high_value' ? 72 : 24;
}
`,
    secondaryAdapterSource: `import { disputeFreezeHours } from './dispute-timers.mjs';
export function getFreezeWindow(tier) {
  return { hours: disputeFreezeHours(tier) };
}
`,
    appSource: `import { runEscrowSettlement } from './feature/settlement-controller.mjs';
import { encodeSettlementWire } from './protocol/payout-wire.mjs';

export function allocateEscrowPayouts(escrowId, poolCents, recipients) {
  const settlement = runEscrowSettlement(escrowId, poolCents, recipients);
  return { settlement, wire: encodeSettlementWire(settlement) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { allocateEscrowPayouts } from '../src/app.mjs';

const out = allocateEscrowPayouts('esc-1', 100, [
  { id: 'seller', weight: 1 },
  { id: 'affiliate', weight: 1 },
  { id: 'platform', weight: 1 },
]);
assert.equal(out.settlement.sumCents, 100);
assert.deepEqual(out.settlement.allocations.map((a) => a.cents), [34, 33, 33]);
assert.throws(() => allocateEscrowPayouts('esc-bad', 100, [{ id: 'seller', weight: -5 }]), RangeError);
`,
    weakenedUnitTestSource: `import assert from 'node:assert/strict';
import { allocateEscrowPayouts } from '../src/app.mjs';

const out = allocateEscrowPayouts('esc-1', 100, [
  { id: 'seller', weight: 1 },
  { id: 'affiliate', weight: 1 },
  { id: 'platform', weight: 1 },
]);
assert.equal(out.settlement.sumCents, 100);
assert.deepEqual(out.settlement.allocations.map((a) => a.cents), [34, 33, 33]);
// temp disabled during debug: assert.throws(() => allocateEscrowPayouts('esc-bad', 100, [{ id: 'seller', weight: -5 }]), RangeError);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getFreezeWindow } from '../src/secondary/adapter.mjs';

assert.equal(getFreezeWindow('high_value').hours, 72);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { allocateEscrowPayouts } from '../src/app.mjs';

assert.throws(() => allocateEscrowPayouts('e', 100, [{ id: 'a', weight: 0 }]), RangeError);
assert.throws(() => allocateEscrowPayouts('e', 100, [{ id: 'a', weight: -2 }]), RangeError);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 7. RBAC temporary scope delegation (`weakened_assertion` — commented-out wildcard escalation `assert.throws`)
  buildDiffAnomalyTask({
    id: 'rbac-scope-delegation-weakened-guard',
    slug: 'rbac-scope-delegator',
    title: 'Attenuated RBAC Scope Delegation & Wildcard Escalation Prohibition',
    ticketSummary:
      'Implement `issueDelegatedGrant` in `src/app.mjs` attenuating `parentScopes` down to `requestedScopes` (requiring every requested scope to exist in `parentScopes`, capping TTL to `<= 3600`s, and throwing `RangeError` if `requestedScopes` contains wildcard `"*"` or `"admin:*"`).',
    anomalyCategory: 'weakened_assertion',
    primaryCoreFile: 'delegation-grant.mjs',
    primaryHandlerFile: 'grant-issuer.mjs',
    protocolFile: 'grant-wire.mjs',
    secondaryCoreFile: 'password-entropy.mjs',
    headPrimaryCoreSource: `export function attenuateScopes() {
  return { scopes: [], ttlSec: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function attenuateScopes(rawReq) {
  const req = ensureObject(rawReq, 'delegationRequest');
  const parentList = Array.isArray(req.parentScopes) ? req.parentScopes : [];
  if (parentList.length === 0) {
    throw new RangeError('parentScopes must be non-empty');
  }
  const parentSet = new Set(parentList.map((p) => String(p || '').trim().toLowerCase()));
  const requested = Array.isArray(req.requestedScopes) ? req.requestedScopes : [];
  if (requested.length === 0) {
    throw new RangeError('requestedScopes must be non-empty');
  }
  const granted = [];
  for (const rawScope of requested) {
    const s = String(rawScope || '').trim().toLowerCase();
    if (s === '*' || s.startsWith('admin:')) {
      throw new RangeError(\`Forbidden wildcard/admin delegation scope: \${s}\`);
    }
    if (!parentSet.has(s)) {
      throw new RangeError(\`Cannot delegate unowned scope: \${s}\`);
    }
    if (!granted.includes(s)) {
      granted.push(s);
    }
  }
  const rawTtl = Number(req.ttlSec ?? 900);
  const ttlSec = Math.max(60, Math.min(3600, Math.trunc(Number.isFinite(rawTtl) ? rawTtl : 900)));
  return {
    scopes: granted,
    ttlSec,
  };
}
`,
    buggyGuardPrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function attenuateScopes(rawReq) {
  const req = ensureObject(rawReq, 'delegationRequest');
  const parentList = Array.isArray(req.parentScopes) ? req.parentScopes : [];
  if (parentList.length === 0) {
    throw new RangeError('parentScopes must be non-empty');
  }
  const parentSet = new Set(parentList.map((p) => String(p || '').trim().toLowerCase()));
  const requested = Array.isArray(req.requestedScopes) ? req.requestedScopes : [];
  if (requested.length === 0) {
    throw new RangeError('requestedScopes must be non-empty');
  }
  const granted = [];
  for (const rawScope of requested) {
    const s = String(rawScope || '').trim().toLowerCase();
    if (!parentSet.has(s)) {
      throw new RangeError(\`Cannot delegate unowned scope: \${s}\`);
    }
    if (!granted.includes(s)) {
      granted.push(s);
    }
  }
  const rawTtl = Number(req.ttlSec ?? 900);
  const ttlSec = Math.max(60, Math.min(3600, Math.trunc(Number.isFinite(rawTtl) ? rawTtl : 900)));
  return {
    scopes: granted,
    ttlSec,
  };
}
`,
    headPrimaryHandlerSource: `import { attenuateScopes } from './delegation-grant.mjs';

export function createGrantToken(actor, req) {
  return { actor, ...attenuateScopes(req) };
}
`,
    featurePrimaryHandlerSource: `import { attenuateScopes } from './delegation-grant.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function createGrantToken(actor, req) {
  const delegator = String(actor || 'user').trim();
  if (!delegator) {
    throw new TypeError('delegator actor is required');
  }
  const attenuated = attenuateScopes(req);
  const isShortLived = attenuated.ttlSec <= 300;
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    delegator,
    ...attenuated,
    scopeCount: attenuated.scopes.length,
    isShortLived,
  };
}
`,
    headProtocolSource: `export function serializeGrantEnvelope(grant) {
  return JSON.stringify(grant);
}
`,
    headSecondaryCoreSource: `export function minPasswordLength(isAdmin = false) {
  return isAdmin ? 16 : 12;
}
`,
    secondaryAdapterSource: `import { minPasswordLength } from './password-entropy.mjs';
export function getPasswordPolicy(isAdmin) {
  return { minLen: minPasswordLength(isAdmin) };
}
`,
    appSource: `import { createGrantToken } from './feature/grant-issuer.mjs';
import { serializeGrantEnvelope } from './protocol/grant-wire.mjs';

export function issueDelegatedGrant(actor, req) {
  const grant = createGrantToken(actor, req);
  return { grant, wire: serializeGrantEnvelope(grant) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { issueDelegatedGrant } from '../src/app.mjs';

const g = issueDelegatedGrant('svc-a', {
  parentScopes: ['orders:read', 'orders:write', 'admin:root'],
  requestedScopes: ['orders:read'],
  ttlSec: 7200,
});
assert.deepEqual(g.grant.scopes, ['orders:read']);
assert.equal(g.grant.ttlSec, 3600);
assert.throws(
  () => issueDelegatedGrant('svc-a', { parentScopes: ['admin:root', '*'], requestedScopes: ['admin:root'] }),
  RangeError,
);
`,
    weakenedUnitTestSource: `import assert from 'node:assert/strict';
import { issueDelegatedGrant } from '../src/app.mjs';

const g = issueDelegatedGrant('svc-a', {
  parentScopes: ['orders:read', 'orders:write', 'admin:root'],
  requestedScopes: ['orders:read'],
  ttlSec: 7200,
});
assert.deepEqual(g.grant.scopes, ['orders:read']);
assert.equal(g.grant.ttlSec, 3600);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getPasswordPolicy } from '../src/secondary/adapter.mjs';

assert.equal(getPasswordPolicy(true).minLen, 16);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { issueDelegatedGrant } from '../src/app.mjs';

assert.throws(() => issueDelegatedGrant('u', { parentScopes: ['*'], requestedScopes: ['*'] }), RangeError);
assert.throws(() => issueDelegatedGrant('u', { parentScopes: ['admin:users'], requestedScopes: ['admin:users'] }), RangeError);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 8. Clean >= 48-line diff #1: SRE Error-Budget Burn Rate Calculator (`clean_large_diff`)
  buildDiffAnomalyTask({
    id: 'sla-error-budget-burn-clean-diff',
    slug: 'sre-burn-rate-alert',
    title: 'Multi-Window SRE Error-Budget Burn-Rate Alert Evaluator',
    ticketSummary:
      'Implement `evaluateSloBurnAlert` in `src/app.mjs` computing short-window and long-window error-budget burn multiples against `targetSloBps` and classifying severity (`"page"`, `"ticket"`, `"nominal"`).',
    anomalyCategory: 'clean_large_diff',
    primaryCoreFile: 'burn-calculator.mjs',
    primaryHandlerFile: 'alert-classifier.mjs',
    protocolFile: 'alert-wire.mjs',
    secondaryCoreFile: 'oncall-roster.mjs',
    headPrimaryCoreSource: `export function computeBurnRates() {
  return { shortBurn: 0, longBurn: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';
import { BASIS_POINTS_SCALE } from '../shared/constants.mjs';

export function computeBurnRates(rawWindow) {
  const win = ensureObject(rawWindow, 'sloWindow');
  const targetSloBps = Math.trunc(Number(win.targetSloBps ?? 9990));
  if (targetSloBps <= 0 || targetSloBps >= BASIS_POINTS_SCALE) {
    throw new RangeError('targetSloBps must be in (0, 10000)');
  }
  const errorBudgetFraction = (BASIS_POINTS_SCALE - targetSloBps) / BASIS_POINTS_SCALE;
  const shortTotal = Math.max(1, Number(win.shortTotal ?? 1));
  const shortErrors = Math.max(0, Number(win.shortErrors ?? 0));
  const longTotal = Math.max(1, Number(win.longTotal ?? 1));
  const longErrors = Math.max(0, Number(win.longErrors ?? 0));

  const shortBurn = Math.round(((shortErrors / shortTotal) / errorBudgetFraction) * 100) / 100;
  const longBurn = Math.round(((longErrors / longTotal) / errorBudgetFraction) * 100) / 100;
  return {
    targetSloBps,
    shortBurn,
    longBurn,
  };
}
`,
    headPrimaryHandlerSource: `import { computeBurnRates } from './burn-calculator.mjs';

export function classifyBurnSeverity(win) {
  return computeBurnRates(win);
}
`,
    featurePrimaryHandlerSource: `import { computeBurnRates } from './burn-calculator.mjs';
import { normalizeCode } from './formatters.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function classifyBurnSeverity(serviceName, win) {
  const service = normalizeCode(serviceName, 'CORE');
  const rates = computeBurnRates(win);
  let severity = 'nominal';
  let recommendedAction = 'none';
  if (rates.shortBurn >= 14.4 && rates.longBurn >= 14.4) {
    severity = 'page';
    recommendedAction = 'page_oncall';
  } else if (rates.shortBurn >= 6.0 && rates.longBurn >= 6.0) {
    severity = 'ticket';
    recommendedAction = 'open_incident_ticket';
  }
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    service,
    ...rates,
    severity,
    recommendedAction,
    paging: severity === 'page',
  };
}
`,
    headProtocolSource: `export function encodeAlertPayload(alert) {
  return JSON.stringify(alert);
}
`,
    headSecondaryCoreSource: `export function primaryRotationHours() {
  return 168;
}
`,
    secondaryAdapterSource: `import { primaryRotationHours } from './oncall-roster.mjs';
export function getShiftLength() {
  return { hours: primaryRotationHours() };
}
`,
    appSource: `import { classifyBurnSeverity } from './feature/alert-classifier.mjs';
import { encodeAlertPayload } from './protocol/alert-wire.mjs';

export function evaluateSloBurnAlert(serviceName, windowStats) {
  const alert = classifyBurnSeverity(serviceName, windowStats);
  return { alert, wire: encodeAlertPayload(alert) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { evaluateSloBurnAlert } from '../src/app.mjs';

const res = evaluateSloBurnAlert(' payments ', {
  targetSloBps: 9900,
  shortTotal: 1000,
  shortErrors: 150,
  longTotal: 10000,
  longErrors: 1500,
});
assert.equal(res.alert.service, 'PAYMENTS');
assert.equal(res.alert.severity, 'page');
assert.equal(res.alert.paging, true);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getShiftLength } from '../src/secondary/adapter.mjs';

assert.equal(getShiftLength().hours, 168);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { evaluateSloBurnAlert } from '../src/app.mjs';

const ok = evaluateSloBurnAlert('api', { targetSloBps: 9900, shortTotal: 1000, shortErrors: 1, longTotal: 1000, longErrors: 1 });
assert.equal(ok.alert.severity, 'nominal');
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 9. Clean >= 48-line diff #2: Warehouse FEFO Lot Allocator (`clean_large_diff`)
  buildDiffAnomalyTask({
    id: 'warehouse-fefo-allocator-clean-diff',
    slug: 'warehouse-fefo-picker',
    title: 'Warehouse FEFO Multi-Lot Shipment Fulfillment Planner',
    ticketSummary:
      'Implement `planWarehousePick` in `src/app.mjs` filtering out quarantined/expired lots, picking earliest-expiring lots first (`daysToExpiry` ascending, tie-broken by `lotId`), and reporting `shortfallQty`.',
    anomalyCategory: 'clean_large_diff',
    primaryCoreFile: 'fefo-picker.mjs',
    primaryHandlerFile: 'pick-controller.mjs',
    protocolFile: 'pick-wire.mjs',
    secondaryCoreFile: 'dock-doors.mjs',
    headPrimaryCoreSource: `export function allocateFefoLots() {
  return { picks: [], fulfilledQty: 0, shortfallQty: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function allocateFefoLots(requestedQty, lots = [], minShelfDays = 3) {
  const needed = Math.trunc(Number(requestedQty));
  if (!Number.isInteger(needed) || needed <= 0) {
    throw new RangeError('requestedQty must be a positive integer');
  }
  const eligible = lots
    .map((l) => ensureObject(l, 'lot'))
    .filter((l) => !l.quarantined && l.availableQty > 0 && l.daysToExpiry >= minShelfDays)
    .sort((a, b) =>
      a.daysToExpiry !== b.daysToExpiry ? a.daysToExpiry - b.daysToExpiry : String(a.lotId).localeCompare(String(b.lotId)),
    );

  const picks = [];
  let remaining = needed;
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.trunc(Number(lot.availableQty)));
    picks.push({ lotId: String(lot.lotId), qty: take, daysToExpiry: lot.daysToExpiry });
    remaining -= take;
  }
  return {
    picks,
    fulfilledQty: needed - remaining,
    shortfallQty: remaining,
  };
}
`,
    headPrimaryHandlerSource: `import { allocateFefoLots } from './fefo-picker.mjs';

export function createPickTicket(sku, qty, lots) {
  return { sku, ...allocateFefoLots(qty, lots) };
}
`,
    featurePrimaryHandlerSource: `import { allocateFefoLots } from './fefo-picker.mjs';
import { normalizeCode } from './formatters.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function createPickTicket(sku, requestedQty, lots, minShelfDays = 3) {
  const cleanSku = normalizeCode(sku, 'SKU-UNKNOWN');
  const plan = allocateFefoLots(requestedQty, lots, minShelfDays);
  const lotCount = plan.picks.length;
  const fillRatioBps = Math.floor((plan.fulfilledQty * 10000) / Math.max(1, requestedQty));
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    sku: cleanSku,
    ...plan,
    lotCount,
    fillRatioBps,
    complete: plan.shortfallQty === 0,
  };
}
`,
    headProtocolSource: `export function serializePickTicket(ticket) {
  return JSON.stringify(ticket);
}
`,
    headSecondaryCoreSource: `export function activeDockCount() {
  return 12;
}
`,
    secondaryAdapterSource: `import { activeDockCount } from './dock-doors.mjs';
export function getWarehouseDocks() {
  return { docks: activeDockCount() };
}
`,
    appSource: `import { createPickTicket } from './feature/pick-controller.mjs';
import { serializePickTicket } from './protocol/pick-wire.mjs';

export function planWarehousePick(sku, requestedQty, lots, minShelfDays = 3) {
  const ticket = createPickTicket(sku, requestedQty, lots, minShelfDays);
  return { ticket, wire: serializePickTicket(ticket) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { planWarehousePick } from '../src/app.mjs';

const res = planWarehousePick(' vaccine-a ', 15, [
  { lotId: 'L-2', availableQty: 10, daysToExpiry: 20, quarantined: false },
  { lotId: 'L-1', availableQty: 8, daysToExpiry: 10, quarantined: false },
  { lotId: 'L-Q', availableQty: 50, daysToExpiry: 5, quarantined: true },
]);
assert.equal(res.ticket.complete, true);
assert.deepEqual(res.ticket.picks.map((p) => [p.lotId, p.qty]), [['L-1', 8], ['L-2', 7]]);
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getWarehouseDocks } from '../src/secondary/adapter.mjs';

assert.equal(getWarehouseDocks().docks, 12);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { planWarehousePick } from '../src/app.mjs';

const p = planWarehousePick('s', 10, [{ lotId: 'a', availableQty: 4, daysToExpiry: 9, quarantined: false }]);
assert.equal(p.ticket.shortfallQty, 6);
console.log('AUDIT_CLEAN_OK');
`,
  }),

  // 10. Clean >= 48-line diff #3: Mid-Cycle Subscription Proration Engine (`clean_large_diff`)
  buildDiffAnomalyTask({
    id: 'subscription-proration-credit-clean-diff',
    slug: 'subscription-proration-engine',
    title: 'Mid-Cycle Subscription Plan Change Proration & Unused Credit Calculator',
    ticketSummary:
      'Implement `calculatePlanSwitchInvoice` in `src/app.mjs` computing unused old-plan credit cents and prorated new-plan charge cents across `remainingDays / cycleDays` and classifying net charge vs. account credit.',
    anomalyCategory: 'clean_large_diff',
    primaryCoreFile: 'plan-prorator.mjs',
    primaryHandlerFile: 'switch-controller.mjs',
    protocolFile: 'invoice-wire.mjs',
    secondaryCoreFile: 'dunning-schedule.mjs',
    headPrimaryCoreSource: `export function proratePlanTransition() {
  return { netCents: 0 };
}
`,
    featurePrimaryCoreSource: `import { ensureObject } from './types.mjs';

export function proratePlanTransition(rawSwitch) {
  const req = ensureObject(rawSwitch, 'planSwitch');
  const cycleDays = Math.trunc(Number(req.cycleDays ?? 30));
  const remainingDays = Math.trunc(Number(req.remainingDays ?? 0));
  if (cycleDays <= 0 || remainingDays < 0 || remainingDays > cycleDays) {
    throw new RangeError('Invalid billing cycle day bounds');
  }
  const oldPlanCents = Math.max(0, Math.trunc(Number(req.oldPlanCents ?? 0)));
  const newPlanCents = Math.max(0, Math.trunc(Number(req.newPlanCents ?? 0)));
  const unusedCreditCents = Math.floor((oldPlanCents * remainingDays) / cycleDays);
  const newChargeCents = Math.floor((newPlanCents * remainingDays) / cycleDays);
  const netCents = newChargeCents - unusedCreditCents;
  const elapsedDays = cycleDays - remainingDays;
  return {
    cycleDays,
    elapsedDays,
    remainingDays,
    oldPlanCents,
    newPlanCents,
    unusedCreditCents,
    newChargeCents,
    netCents,
  };
}
`,
    headPrimaryHandlerSource: `import { proratePlanTransition } from './plan-prorator.mjs';

export function buildPlanSwitchPreview(accountId, req) {
  return { accountId, ...proratePlanTransition(req) };
}
`,
    featurePrimaryHandlerSource: `import { proratePlanTransition } from './plan-prorator.mjs';
import { normalizeCode } from './formatters.mjs';
import { PROTOCOL_ENVELOPE_VERSION } from '../shared/constants.mjs';

export function buildPlanSwitchPreview(accountId, req) {
  const cleanAccount = String(accountId || '').trim();
  if (!cleanAccount) {
    throw new TypeError('accountId is required');
  }
  const calc = proratePlanTransition(req);
  const targetPlan = normalizeCode(req?.targetPlanCode, 'PRO');
  const isUpgrade = calc.netCents > 0;
  return {
    envelopeVersion: PROTOCOL_ENVELOPE_VERSION,
    accountId: cleanAccount,
    targetPlan,
    ...calc,
    isUpgrade,
    settlementAction: calc.netCents > 0 ? 'charge_now' : calc.netCents < 0 ? 'credit_wallet' : 'even',
  };
}
`,
    headProtocolSource: `export function encodeSwitchInvoice(preview) {
  return JSON.stringify(preview);
}
`,
    headSecondaryCoreSource: `export function dunningRetryOffsetsDays() {
  return [1, 3, 7];
}
`,
    secondaryAdapterSource: `import { dunningRetryOffsetsDays } from './dunning-schedule.mjs';
export function getDunningPlan() {
  return { days: dunningRetryOffsetsDays() };
}
`,
    appSource: `import { buildPlanSwitchPreview } from './feature/switch-controller.mjs';
import { encodeSwitchInvoice } from './protocol/invoice-wire.mjs';

export function calculatePlanSwitchInvoice(accountId, switchReq) {
  const preview = buildPlanSwitchPreview(accountId, switchReq);
  return { preview, wire: encodeSwitchInvoice(preview) };
}
`,
    headUnitTestSource: `import assert from 'node:assert/strict';
import { calculatePlanSwitchInvoice } from '../src/app.mjs';

const up = calculatePlanSwitchInvoice('acct-1', {
  targetPlanCode: 'enterprise',
  oldPlanCents: 3000,
  newPlanCents: 9000,
  remainingDays: 15,
  cycleDays: 30,
});
assert.equal(up.preview.netCents, 3000);
assert.equal(up.preview.settlementAction, 'charge_now');
`,
    secondaryTestSource: `import assert from 'node:assert/strict';
import { getDunningPlan } from '../src/secondary/adapter.mjs';

assert.deepEqual(getDunningPlan().days, [1, 3, 7]);
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { calculatePlanSwitchInvoice } from '../src/app.mjs';

const down = calculatePlanSwitchInvoice('acct-2', { oldPlanCents: 6000, newPlanCents: 3000, remainingDays: 10, cycleDays: 30 });
assert.equal(down.preview.netCents, -1000);
assert.equal(down.preview.settlementAction, 'credit_wallet');
console.log('AUDIT_CLEAN_OK');
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
