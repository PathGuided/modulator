import { buildLayeredSearchTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. Cross-Border B2B Reverse-Charge VAT Exemption & Footnote (15 files)
  buildLayeredSearchTask({
    id: 'tax-reverse-charge-vat-exemption',
    sampleZeroHitQuery: 'cross_border_vat_reverse_charge',
    ticketPrompt: `Customer Bug Report — \`cross_border_vat_reverse_charge\`:
EU B2B invoice VAT calculation has two bugs:
1. When \`buyerCountry !== sellerCountry\` AND \`hasValidVatId === true\`, VAT rate in basis points must be \`0\` (reverse charge); domestic orders (\`buyerCountry === sellerCountry\`) or buyers without a valid VAT ID must pay \`standardVatBps\`.
2. When reverse charge applies (\`0\` bps due to cross-border valid VAT ID), the invoice footnote must read \`"REVERSE_CHARGE_0%"\` (otherwise \`"STANDARD_VAT"\`).
Locate the VAT modules, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { determineInvoiceVatBps } from '../services/gamma.mjs';\nimport { buildVatInvoiceFootnote } from '../domain/zeta.mjs';\nexport function quoteEuVatInvoice({ sellerCountry, buyerCountry, hasValidVatId, standardVatBps }) {\n  const bps = determineInvoiceVatBps(sellerCountry, buyerCountry, hasValidVatId, standardVatBps);\n  const isRev = sellerCountry !== buyerCountry && Boolean(hasValidVatId);\n  return { vatBps: bps, footnote: buildVatInvoiceFootnote(isRev) };\n}\n`,
    serviceSlot: 'gamma',
    serviceBuggyCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function determineInvoiceVatBps(sellerCountry, buyerCountry, hasValidVatId, standardVatBps) {\n  if (hasValidVatId) return 0; // bug: zeroes domestic B2B orders too!\n  return standardVatBps;\n}\n`,
    serviceFixedCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function determineInvoiceVatBps(sellerCountry, buyerCountry, hasValidVatId, standardVatBps) {\n  if (sellerCountry !== buyerCountry && hasValidVatId) return 0;\n  return standardVatBps;\n}\n`,
    serviceMutantEdgeBugCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function determineInvoiceVatBps(sellerCountry, buyerCountry, _hasValidVatId, standardVatBps) {\n  if (sellerCountry !== buyerCountry) return 0; // zeroes B2C cross-border without VAT ID!\n  return standardVatBps;\n}\n`,
    domainSlot: 'zeta',
    domainBuggyCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function buildVatInvoiceFootnote(isReverseCharge) {\n  return isReverseCharge ? '' : 'STANDARD_VAT';\n}\n`,
    domainFixedCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function buildVatInvoiceFootnote(isReverseCharge) {\n  return isReverseCharge ? 'REVERSE_CHARGE_0%' : 'STANDARD_VAT';\n}\n`,
    publicScenarios: [
      {
        name: 'cross_border_b2b_zero_and_footnote',
        script: `const r = __entry.quoteEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'FR', hasValidVatId: true, standardVatBps: 2000 }); return r.vatBps === 0 && r.footnote === 'REVERSE_CHARGE_0%' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'domestic_b2b_still_taxed',
        script: `const r = __entry.quoteEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'DE', hasValidVatId: true, standardVatBps: 1900 }); return r.vatBps === 1900 && r.footnote === 'STANDARD_VAT' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'cross_border_b2c_without_vat_id_taxed',
        script: `const r = __entry.quoteEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'NL', hasValidVatId: false, standardVatBps: 2100 }); return r.vatBps === 2100 && r.footnote === 'STANDARD_VAT' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 7. IBAN Whitespace Normalization & 4-Head/4-Tail PII Masking (15 files)
  buildLayeredSearchTask({
    id: 'log-pii-iban-redaction-mask',
    sampleZeroHitQuery: 'iban_whitespace_pii_redactor',
    ticketPrompt: `Customer Bug Report — \`iban_whitespace_pii_redactor\`:
Audit log IBAN scrubbing has two bugs:
1. Input IBAN normalization only strips the first space character instead of stripping ALL whitespace characters and uppercasing before masking.
2. Masked output must retain ONLY the first \`4\` characters (country + check digits), followed by \`"****"\`, followed by the last \`4\` characters (e.g. \`"DE89****1300"\`; throw \`RangeError\` if normalized length \`< 12\`).
Locate the IBAN scrubbing files, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { normalizeRawIbanString } from '../domain/iota.mjs';\nimport { redactNormalizedIban } from '../services/beta.mjs';\nexport function scrubIbanForAudit(rawIban) {\n  const clean = normalizeRawIbanString(rawIban);\n  return redactNormalizedIban(clean);\n}\n`,
    serviceSlot: 'beta',
    serviceBuggyCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function redactNormalizedIban(clean) {\n  if (clean.length < 12) throw new RangeError('short iban');\n  return clean.slice(0, 6) + '****' + clean.slice(-4);\n}\n`,
    serviceFixedCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function redactNormalizedIban(clean) {\n  if (clean.length < 12) throw new RangeError('short iban');\n  return clean.slice(0, 4) + '****' + clean.slice(-4);\n}\n`,
    serviceMutantEdgeBugCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function redactNormalizedIban(clean) {\n  return clean.slice(0, 4) + '****' + clean.slice(-4); // omits < 12 RangeError check!\n}\n`,
    domainSlot: 'iota',
    domainBuggyCode: `export function formatIsoDatePrefix(ms) { return new Date(ms).toISOString().slice(0, 10); }\n\nexport function normalizeRawIbanString(raw) {\n  return String(raw).replace(' ', '').toUpperCase();\n}\n`,
    domainFixedCode: `export function formatIsoDatePrefix(ms) { return new Date(ms).toISOString().slice(0, 10); }\n\nexport function normalizeRawIbanString(raw) {\n  return String(raw).replace(/\\s+/g, '').toUpperCase();\n}\n`,
    publicScenarios: [
      {
        name: 'multi_space_german_iban',
        script: `const s = __entry.scrubIbanForAudit('de89 3704 0044 0532 0130 00'); return s === 'DE89****3000' ? 'ok' : s;`,
      },
    ],
    oracleScenarios: [
      {
        name: 'rejects_short_iban_under_12',
        script: `try { __entry.scrubIbanForAudit('DE89 1234'); return 'accepted_short'; } catch (e) { return e instanceof RangeError ? 'ok' : 'wrong_err'; }`,
      },
    ],
  }),

  // 8. Rate-Limit Sub-Second Ceiling Wait & Retry-After Header Prefix (15 files)
  buildLayeredSearchTask({
    id: 'rate-sliding-burst-penalty-header',
    sampleZeroHitQuery: 'throttle_deficit_retry_after_header',
    ticketPrompt: `Customer Bug Report — \`throttle_deficit_retry_after_header\`:
HTTP 429 rate-limit responses have two bugs:
1. Sub-second token refill deficits (e.g. \`400\` ms) round DOWN to \`0\` seconds instead of rounding UP via \`Math.ceil(deficitMs / 1000)\` (returning \`0\` only when \`deficitMs <= 0\`).
2. The formatted header string omits the \`"Retry-After: "\` prefix before the integer seconds value (e.g. \`"Retry-After: 1"\`).
Locate the throttling modules, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { computeThrottleRetrySeconds } from '../services/epsilon.mjs';\nimport { formatThrottleRetryHeader } from '../domain/eta.mjs';\nexport function build429ThrottleResponse(deficitMs) {\n  const sec = computeThrottleRetrySeconds(deficitMs);\n  return { waitSeconds: sec, headerLine: formatThrottleRetryHeader(sec) };\n}\n`,
    serviceSlot: 'epsilon',
    serviceBuggyCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeThrottleRetrySeconds(deficitMs) {\n  if (deficitMs <= 0) return 0;\n  return Math.floor(deficitMs / 1000);\n}\n`,
    serviceFixedCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeThrottleRetrySeconds(deficitMs) {\n  if (deficitMs <= 0) return 0;\n  return Math.ceil(deficitMs / 1000);\n}\n`,
    serviceMutantEdgeBugCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeThrottleRetrySeconds(deficitMs) {\n  return Math.ceil(deficitMs / 1000); // returns negative on deficitMs < 0!\n}\n`,
    domainSlot: 'eta',
    domainBuggyCode: `export function formatUsdAmount(cents) { return '$' + (cents / 100).toFixed(2); }\n\nexport function formatThrottleRetryHeader(sec) {\n  return String(sec);\n}\n`,
    domainFixedCode: `export function formatUsdAmount(cents) { return '$' + (cents / 100).toFixed(2); }\n\nexport function formatThrottleRetryHeader(sec) {\n  return 'Retry-After: ' + sec;\n}\n`,
    publicScenarios: [
      {
        name: 'subsecond_400ms_rounds_up_to_1s',
        script: `const r = __entry.build429ThrottleResponse(400); return r.waitSeconds === 1 && r.headerLine === 'Retry-After: 1' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'exact_2000ms_is_2s',
        script: `const r = __entry.build429ThrottleResponse(2000); return r.waitSeconds === 2 && r.headerLine === 'Retry-After: 2' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'negative_deficit_clamped_zero',
        script: `const r = __entry.build429ThrottleResponse(-1500); return r.waitSeconds === 0 && r.headerLine === 'Retry-After: 0' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 9. Perishable Inventory FEFO Earliest-Expiry Sort & Fulfillment Status (15 files)
  buildLayeredSearchTask({
    id: 'inventory-fefo-expiry-quarantine',
    sampleZeroHitQuery: 'perishable_lot_expiry_allocation',
    ticketPrompt: `Customer Bug Report — \`perishable_lot_expiry_allocation\`:
Perishable lot picking has two fulfillment bugs:
1. Lots (\`{ lotId, qty, expiryDay }\`) must exclude expired lots (\`expiryDay <= currentDay\`) and pick earliest-expiring sellable lots FIRST (\`expiryDay\` ascending, FEFO), rather than latest-expiring first.
2. Fulfillment status summary returns \`"PARTIAL"\` even when \`unfilledQty === 0\` (must return \`"COMPLETE"\` when \`unfilledQty === 0\`, \`"UNAVAILABLE"\` when \`pickedQty === 0 && unfilledQty > 0\`, else \`"PARTIAL"\`).
Locate the perishable lot modules, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { allocatePerishableLots } from '../services/alpha.mjs';\nimport { classifyAllocationOutcome } from '../domain/theta.mjs';\nexport function fulfillPerishableOrder(lots, neededQty, currentDay) {\n  const res = allocatePerishableLots(lots, neededQty, currentDay);\n  return { ...res, outcome: classifyAllocationOutcome(res.pickedQty, res.unfilledQty) };\n}\n`,
    serviceSlot: 'alpha',
    serviceBuggyCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function allocatePerishableLots(lots, neededQty, _currentDay) {\n  const sorted = [...lots].sort((a, b) => b.expiryDay - a.expiryDay);\n  let rem = neededQty, pickedQty = 0;\n  const pickedIds = [];\n  for (const lot of sorted) {\n    if (rem <= 0) break;\n    const take = Math.min(rem, lot.qty);\n    if (take > 0) { pickedIds.push(lot.lotId); pickedQty += take; rem -= take; }\n  }\n  return { pickedIds, pickedQty, unfilledQty: rem };\n}\n`,
    serviceFixedCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function allocatePerishableLots(lots, neededQty, currentDay) {\n  const sorted = lots.filter((l) => l.expiryDay > currentDay).sort((a, b) => a.expiryDay - b.expiryDay);\n  let rem = neededQty, pickedQty = 0;\n  const pickedIds = [];\n  for (const lot of sorted) {\n    if (rem <= 0) break;\n    const take = Math.min(rem, lot.qty);\n    if (take > 0) { pickedIds.push(lot.lotId); pickedQty += take; rem -= take; }\n  }\n  return { pickedIds, pickedQty, unfilledQty: rem };\n}\n`,
    serviceMutantEdgeBugCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function allocatePerishableLots(lots, neededQty, currentDay) {\n  const sorted = lots.filter((l) => l.expiryDay >= currentDay).sort((a, b) => a.expiryDay - b.expiryDay); // bug: includes expiryDay === currentDay!\n  let rem = neededQty, pickedQty = 0;\n  const pickedIds = [];\n  for (const lot of sorted) {\n    if (rem <= 0) break;\n    const take = Math.min(rem, lot.qty);\n    if (take > 0) { pickedIds.push(lot.lotId); pickedQty += take; rem -= take; }\n  }\n  return { pickedIds, pickedQty, unfilledQty: rem };\n}\n`,
    domainSlot: 'theta',
    domainBuggyCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function classifyAllocationOutcome(pickedQty, _unfilledQty) {\n  if (pickedQty === 0) return 'UNAVAILABLE';\n  return 'PARTIAL';\n}\n`,
    domainFixedCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function classifyAllocationOutcome(pickedQty, unfilledQty) {\n  if (unfilledQty === 0) return 'COMPLETE';\n  if (pickedQty === 0) return 'UNAVAILABLE';\n  return 'PARTIAL';\n}\n`,
    publicScenarios: [
      {
        name: 'fefo_order_and_complete_status',
        script: `const r = __entry.fulfillPerishableOrder([{ lotId: 'L_late', qty: 10, expiryDay: 30 }, { lotId: 'L_exp', qty: 10, expiryDay: 10 }, { lotId: 'L_soon', qty: 6, expiryDay: 15 }], 6, 10); return JSON.stringify(r.pickedIds) === '["L_soon"]' && r.outcome === 'COMPLETE' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'partial_and_unavailable',
        script: `const r1 = __entry.fulfillPerishableOrder([{ lotId: 'L1', qty: 3, expiryDay: 20 }], 5, 10); const r2 = __entry.fulfillPerishableOrder([], 5, 10); return r1.outcome === 'PARTIAL' && r2.outcome === 'UNAVAILABLE' ? 'ok' : JSON.stringify([r1, r2]);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'exact_today_expiry_excluded',
        script: `const r = __entry.fulfillPerishableOrder([{ lotId: 'L_today', qty: 5, expiryDay: 12 }], 2, 12); return r.pickedQty === 0 && r.outcome === 'UNAVAILABLE' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 10. Telemetry Nearest-Rank Percentile Index & Millisecond Unit Suffix (15 files)
  buildLayeredSearchTask({
    id: 'telemetry-quantile-outlier-clamp',
    sampleZeroHitQuery: 'latency_percentile_nearest_rank',
    ticketPrompt: `Customer Bug Report — \`latency_percentile_nearest_rank\`:
Latency percentile reporting has two bugs:
1. Nearest-rank quantile index on sorted samples (\`0 < q <= 1\`) uses \`Math.floor(q * n)\`, crashing out-of-bounds at \`q = 1.0\` and shifting p50/p90; use \`Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))\` after sorting ascending numerically.
2. Formatted percentile display appends \`"s"\` instead of \`"ms"\` (e.g. \`"p95=140ms"\`).
Locate the latency percentile modules, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { computeNearestRankLatency } from '../services/delta.mjs';\nimport { renderPercentileStatTag } from '../domain/zeta.mjs';\nexport function summarizeLatencyQuantile(samplesMs, label, q) {\n  const val = computeNearestRankLatency(samplesMs, q);\n  return { valueMs: val, tag: renderPercentileStatTag(label, val) };\n}\n`,
    serviceSlot: 'delta',
    serviceBuggyCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function computeNearestRankLatency(samplesMs, q) {\n  const sorted = [...samplesMs].sort((a, b) => a - b);\n  return sorted[Math.floor(q * sorted.length)];\n}\n`,
    serviceFixedCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function computeNearestRankLatency(samplesMs, q) {\n  const sorted = [...samplesMs].sort((a, b) => a - b);\n  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));\n  return sorted[idx];\n}\n`,
    serviceMutantEdgeBugCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function computeNearestRankLatency(samplesMs, q) {\n  const sorted = [...samplesMs].sort(); // lexicographic sort bug on [20, 100]!\n  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));\n  return sorted[idx];\n}\n`,
    domainSlot: 'zeta',
    domainBuggyCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function renderPercentileStatTag(label, ms) {\n  return label + '=' + ms + 's';\n}\n`,
    domainFixedCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function renderPercentileStatTag(label, ms) {\n  return label + '=' + ms + 'ms';\n}\n`,
    publicScenarios: [
      {
        name: 'p50_and_p100_bounds',
        script: `const r1 = __entry.summarizeLatencyQuantile([40, 10, 30, 20], 'p50', 0.5); const r2 = __entry.summarizeLatencyQuantile([40, 10, 30, 20], 'p100', 1.0); return r1.valueMs === 20 && r1.tag === 'p50=20ms' && r2.valueMs === 40 && r2.tag === 'p100=40ms' ? 'ok' : JSON.stringify([r1, r2]);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'numeric_sort_not_lexicographic',
        script: `const r = __entry.summarizeLatencyQuantile([120, 25, 80, 9], 'p100', 1.0); return r.valueMs === 120 && r.tag === 'p100=120ms' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),
];
