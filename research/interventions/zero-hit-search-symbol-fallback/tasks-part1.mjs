export function buildLayeredSearchTask({
  id,
  sampleZeroHitQuery,
  ticketPrompt,
  ingressCode,
  serviceSlot,
  serviceBuggyCode,
  serviceFixedCode,
  serviceMutantEdgeBugCode,
  domainSlot,
  domainBuggyCode,
  domainFixedCode,
  publicScenarios,
  oracleScenarios,
}) {
  const servicePath = `src/services/${serviceSlot}.mjs`;
  const domainPath = `src/domain/${domainSlot}.mjs`;

  const defaultServices = {
    'src/services/alpha.mjs': `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\nexport function estimateOnboardingDays(modules) { return modules * 2; }\nexport function checkContractRenewalFlag(daysLeft) { return daysLeft <= 30; }\n`,
    'src/services/beta.mjs': `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\nexport function validateRegionIsoCode(code) { return /^[A-Z]{2}$/.test(code); }\nexport function selectFallbackDatacenter(primary) { return primary === 'us1' ? 'us2' : 'eu1'; }\n`,
    'src/services/gamma.mjs': `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\nexport function checkMaintenanceFreezeWindow(hourUtc) { return hourUtc === 3; }\nexport function deriveShardPartitionIndex(keyLen, shards) { return keyLen % shards; }\n`,
    'src/services/delta.mjs': `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\nexport function isLegacyWebhookVersion(ver) { return ver < 2; }\nexport function normalizeConcurrencyLimit(n) { return Math.max(1, Math.min(64, n)); }\n`,
    'src/services/epsilon.mjs': `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\nexport function verifyIdempotencyPrefix(tok) { return String(tok).startsWith('idem_'); }\nexport function scaleWorkerPoolTarget(backlog) { return Math.ceil(backlog / 25); }\n`,
  };

  const defaultDomains = {
    'src/domain/zeta.mjs': `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\nexport function sanitizeDisplayHandle(h) { return String(h).trim().toLowerCase(); }\nexport function buildAuditCorrelationTag(seq) { return 'corr_' + seq; }\n`,
    'src/domain/eta.mjs': `export function formatUsdAmount(cents) { return '$' + (cents / 100).toFixed(2); }\nexport function mergeMetadataHeaders(a, b) { return { ...a, ...b }; }\nexport function encodeTenantNamespace(org) { return 'ns:' + org; }\n`,
    'src/domain/theta.mjs': `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\nexport function trimTrailingSeparators(str) { return String(str).replace(/\\/+$/, ''); }\nexport function buildPaginationHint(offset) { return 'next=' + offset; }\n`,
    'src/domain/iota.mjs': `export function formatIsoDatePrefix(ms) { return new Date(ms).toISOString().slice(0, 10); }\nexport function redactEmailLocalPart(email) { return '***@' + String(email).split('@')[1]; }\nexport function joinCsvColumns(cols) { return cols.join(','); }\n`,
  };

  const files = {
    'src/handlers/ingress.mjs': ingressCode,
    'src/handlers/admin.mjs': `export function adminHealthReport() { return { healthy: true, mode: 'active' }; }\nexport function adminConfigVersion() { return 'v2026.12'; }\n`,
    'src/handlers/batch.mjs': `export function runScheduledMaintenance(items) { return { processed: items.length }; }\nexport function flushTelemetryQueue() { return 0; }\n`,
    ...defaultServices,
    ...defaultDomains,
    [servicePath]: serviceBuggyCode,
    [domainPath]: domainBuggyCode,
    'src/utils/num.mjs': `export function clampNonNegative(n) { return n < 0 ? 0 : n; }\nexport function roundHalfStep(v) { return Math.ceil(v * 2) / 2; }\n`,
    'src/utils/txt.mjs': `export function padZeroSix(n) { return String(n).padStart(6, '0'); }\nexport function collapseSpaces(s) { return String(s).replace(/\\s+/g, ' ').trim(); }\n`,
    'src/utils/clock.mjs': `export const MINUTE_MS = 60000;\nexport const DAY_MS = 86400000;\n`,
  };

  return {
    id,
    sampleZeroHitQuery,
    ticketPrompt,
    files,
    servicePath,
    domainPath,
    publicScenarios,
    oracleScenarios,
    referencePatch: {
      [servicePath]: serviceFixedCode,
      [domainPath]: domainFixedCode,
    },
    mutants: [
      {
        name: 'mutant1_service_only_partial',
        patch: { [servicePath]: serviceFixedCode },
      },
      {
        name: 'mutant2_domain_only_partial',
        patch: { [domainPath]: domainFixedCode },
      },
      {
        name: 'mutant3_boundary_edge_defect',
        patch: {
          [servicePath]: serviceMutantEdgeBugCode,
          [domainPath]: domainFixedCode,
        },
      },
    ],
  };
}

export const TASKS_PART1 = [
  // 1. Freight Volumetric Parcel Half-Kg Ceiling & Oversize Tag (15 files)
  buildLayeredSearchTask({
    id: 'freight-dimensional-surcharge-rounding',
    sampleZeroHitQuery: 'dimensional_parcel_oversize_label',
    ticketPrompt: `Customer Bug Report — \`dimensional_parcel_oversize_label\`:
Parcel quote generation has two regressions:
1. Dimensional parcel weight (\`length * width * height / 5000\`) is being rounded DOWN to a whole integer instead of rounding UP to the nearest \`0.5\` kg step (with a minimum of \`0.5\` kg), and chargeable weight must be the greater of actual weight and rounded dimensional weight.
2. When chargeable weight is strictly above \`30\` kg, the formatted parcel label must append \`" [OVERSIZE]"\` after \`"<kg>kg"\` (e.g. \`"30.5kg [OVERSIZE]"\`, whereas \`30\` kg stays \`"30kg"\`).
Find the relevant modules in this repository, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { calcParcelDimensionalKg } from '../services/gamma.mjs';\nimport { renderParcelOversizeTag } from '../domain/theta.mjs';\nexport function quoteParcelShipment(l, w, h, actualKg) {\n  const kg = calcParcelDimensionalKg(l, w, h, actualKg);\n  return { chargeableKg: kg, label: renderParcelOversizeTag(kg) };\n}\n`,
    serviceSlot: 'gamma',
    serviceBuggyCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function calcParcelDimensionalKg(l, w, h, actualKg) {\n  const dim = Math.floor((l * w * h) / 5000);\n  return Math.max(actualKg, dim);\n}\n`,
    serviceFixedCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function calcParcelDimensionalKg(l, w, h, actualKg) {\n  const dim = Math.max(0.5, Math.ceil(((l * w * h) / 5000) * 2) / 2);\n  return Math.max(actualKg, dim);\n}\n`,
    serviceMutantEdgeBugCode: `export function aggregateDailyUsageUnits(rows) { return rows.reduce((a, b) => a + b, 0); }\n\nexport function calcParcelDimensionalKg(l, w, h, actualKg) {\n  const dim = Math.max(0.5, Math.round(((l * w * h) / 5000) * 2) / 2); // bug: Math.round instead of Math.ceil!\n  return Math.max(actualKg, dim);\n}\n`,
    domainSlot: 'theta',
    domainBuggyCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function renderParcelOversizeTag(kg) {\n  return kg + 'kg';\n}\n`,
    domainFixedCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function renderParcelOversizeTag(kg) {\n  return kg > 30 ? kg + 'kg [OVERSIZE]' : kg + 'kg';\n}\n`,
    publicScenarios: [
      {
        name: 'half_kg_ceiling_and_oversize',
        script: `const r = __entry.quoteParcelShipment(60, 50, 51, 20); return r.chargeableKg === 31 && r.label === '31kg [OVERSIZE]' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'exact_30kg_not_oversize',
        script: `const r = __entry.quoteParcelShipment(60, 50, 50, 30); return r.chargeableKg === 30 && r.label === '30kg' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'strict_half_kg_ceiling_3_125_to_3_5',
        script: `const r = __entry.quoteParcelShipment(25, 25, 25, 1); return r.chargeableKg === 3.5 && r.label === '3.5kg' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 2. OAuth PKCE Verifier Length Floor (43..128) & Base64URL Unpadded Encoding (15 files)
  buildLayeredSearchTask({
    id: 'oauth-pkce-verifier-padding-rejection',
    sampleZeroHitQuery: 'oauth_pkce_verifier_base64url',
    ticketPrompt: `Customer Bug Report — \`oauth_pkce_verifier_base64url\`:
RFC 7636 PKCE authorization checks have two bugs:
1. Code verifiers of length \`43\` (the legal RFC minimum: \`43 <= len <= 128\` using \`[A-Za-z0-9._~-]\`) are being falsely rejected, and lengths \`> 128\` are not rejected.
2. Base64URL challenge encoding fails to convert \`"+"\` to \`"-"\`, \`"/"\` to \`"_"\`, and strip trailing \`"="\`.
Locate the PKCE modules, fix both defects, and verify \`run_tests\` passes.`,
    ingressCode: `import { checkPkceVerifierLength } from '../services/beta.mjs';\nimport { encodeChallengeBase64Url } from '../domain/zeta.mjs';\nexport function preparePkceChallenge(verifier, rawBase64) {\n  return { validVerifier: checkPkceVerifierLength(verifier), challenge: encodeChallengeBase64Url(rawBase64) };\n}\n`,
    serviceSlot: 'beta',
    serviceBuggyCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function checkPkceVerifierLength(v) {\n  return typeof v === 'string' && /^[A-Za-z0-9._~-]+$/.test(v) && v.length >= 44;\n}\n`,
    serviceFixedCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function checkPkceVerifierLength(v) {\n  return typeof v === 'string' && /^[A-Za-z0-9._~-]+$/.test(v) && v.length >= 43 && v.length <= 128;\n}\n`,
    serviceMutantEdgeBugCode: `export function computeAffiliateShareCents(gross) { return Math.round(gross * 0.08); }\n\nexport function checkPkceVerifierLength(v) {\n  return typeof v === 'string' && /^[A-Za-z0-9._~-]+$/.test(v) && v.length >= 43; // forgets <= 128 ceiling!\n}\n`,
    domainSlot: 'zeta',
    domainBuggyCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function encodeChallengeBase64Url(b64) {\n  return String(b64);\n}\n`,
    domainFixedCode: `export function wrapJsonEnvelope(body) { return { version: 1, body }; }\n\nexport function encodeChallengeBase64Url(b64) {\n  return String(b64).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');\n}\n`,
    publicScenarios: [
      {
        name: 'accepts_43char_and_url_safe',
        script: `const r = __entry.preparePkceChallenge('a'.repeat(43), 'ab+cd/ef=='); return r.validVerifier === true && r.challenge === 'ab-cd_ef' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'rejects_42char',
        script: `const r = __entry.preparePkceChallenge('a'.repeat(42), 'xy='); return r.validVerifier === false && r.challenge === 'xy' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'rejects_129char_verifier',
        script: `const r = __entry.preparePkceChallenge('a'.repeat(129), 'zz=='); return r.validVerifier === false ? 'ok' : 'accepted_129';`,
      },
    ],
  }),

  // 3. SLA Customer-Wait Pause Subtraction & Breach Badge Threshold (15 files)
  buildLayeredSearchTask({
    id: 'sla-holiday-pause-elapsed-minutes',
    sampleZeroHitQuery: 'sla_paused_minutes_escalation_badge',
    ticketPrompt: `Customer Bug Report — \`sla_paused_minutes_escalation_badge\`:
Support ticket SLA tracking has two bugs:
1. Net elapsed SLA minutes fails to subtract \`customerHoldMinutes\` and \`holidayMinutes\` from total elapsed minutes (clamped at \`0\` minimum).
2. Escalation status badge returns \`"BREACHED"\` only when net minutes are strictly greater than the SLA budget instead of \`>=\` the SLA budget (and \`"AT_RISK"\` when \`>= 80%\` of budget below breach, else \`"HEALTHY"\`).
Locate the SLA files, fix both issues, and verify \`run_tests\` passes.`,
    ingressCode: `import { computeNetSupportSlaMins } from '../services/epsilon.mjs';\nimport { deriveSlaEscalationStatus } from '../domain/iota.mjs';\nexport function evaluateTicketSla(totalMins, holdMins, holidayMins, budgetMins) {\n  const net = computeNetSupportSlaMins(totalMins, holdMins, holidayMins);\n  return { netMins: net, badge: deriveSlaEscalationStatus(net, budgetMins) };\n}\n`,
    serviceSlot: 'epsilon',
    serviceBuggyCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeNetSupportSlaMins(totalMins, holdMins, holidayMins) {\n  return Math.max(0, totalMins);\n}\n`,
    serviceFixedCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeNetSupportSlaMins(totalMins, holdMins = 0, holidayMins = 0) {\n  return Math.max(0, totalMins - holdMins - holidayMins);\n}\n`,
    serviceMutantEdgeBugCode: `export function computeAuditRetentionDays(plan) { return plan === 'pro' ? 365 : 90; }\n\nexport function computeNetSupportSlaMins(totalMins, holdMins = 0, holidayMins = 0) {\n  return totalMins - holdMins - holidayMins; // forgets Math.max(0, ...) clamp!\n}\n`,
    domainSlot: 'iota',
    domainBuggyCode: `export function formatIsoDatePrefix(ms) { return new Date(ms).toISOString().slice(0, 10); }\n\nexport function deriveSlaEscalationStatus(netMins, budgetMins) {\n  if (netMins > budgetMins) return 'BREACHED';\n  if (netMins >= budgetMins * 0.8) return 'AT_RISK';\n  return 'HEALTHY';\n}\n`,
    domainFixedCode: `export function formatIsoDatePrefix(ms) { return new Date(ms).toISOString().slice(0, 10); }\n\nexport function deriveSlaEscalationStatus(netMins, budgetMins) {\n  if (netMins >= budgetMins) return 'BREACHED';\n  if (netMins >= budgetMins * 0.8) return 'AT_RISK';\n  return 'HEALTHY';\n}\n`,
    publicScenarios: [
      {
        name: 'pause_subtraction_and_exact_breach',
        script: `const r = __entry.evaluateTicketSla(180, 40, 20, 120); return r.netMins === 120 && r.badge === 'BREACHED' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'at_risk_80pct',
        script: `const r = __entry.evaluateTicketSla(150, 30, 24, 120); return r.netMins === 96 && r.badge === 'AT_RISK' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'clamps_negative_net_to_zero',
        script: `const r = __entry.evaluateTicketSla(30, 50, 10, 120); return r.netMins === 0 && r.badge === 'HEALTHY' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 4. Promo Voucher Exclusive-vs-Stackable Combination & 50% Basket Cap (15 files)
  buildLayeredSearchTask({
    id: 'coupon-stacking-exclusivity-cap',
    sampleZeroHitQuery: 'promo_voucher_stacking_ceiling',
    ticketPrompt: `Customer Bug Report — \`promo_voucher_stacking_ceiling\`:
Checkout voucher stacking has two pricing bugs:
1. Exclusive vouchers (\`{ bps, exclusive: true }\`) are being summed together with stackable vouchers (\`{ bps, exclusive: false }\`); instead, the effective discount rate in basis points must be the GREATER of (a) the single highest exclusive voucher \`bps\` and (b) the sum of all non-exclusive stackable voucher \`bps\`.
2. Final discount cents (\`Math.round(basketCents * effectiveBps / 10000)\`) is not capped at \`50%\` of \`basketCents\` (\`Math.floor(basketCents * 0.5)\`).
Locate the voucher modules, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { combineVoucherRateBps } from '../services/alpha.mjs';\nimport { computeCappedVoucherSavings } from '../domain/eta.mjs';\nexport function applyCheckoutVouchers(basketCents, vouchers) {\n  const bps = combineVoucherRateBps(vouchers);\n  return { effectiveBps: bps, discountCents: computeCappedVoucherSavings(basketCents, bps) };\n}\n`,
    serviceSlot: 'alpha',
    serviceBuggyCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function combineVoucherRateBps(vouchers) {\n  return vouchers.reduce((sum, v) => sum + v.bps, 0);\n}\n`,
    serviceFixedCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function combineVoucherRateBps(vouchers) {\n  let bestExcl = 0;\n  let stackSum = 0;\n  for (const v of vouchers) {\n    if (v.exclusive) bestExcl = Math.max(bestExcl, v.bps);\n    else stackSum += v.bps;\n  }\n  return Math.max(bestExcl, stackSum);\n}\n`,
    serviceMutantEdgeBugCode: `export function evaluateOrgQuotaTier(seats) { return seats >= 50 ? 'enterprise' : 'team'; }\n\nexport function combineVoucherRateBps(vouchers) {\n  let exclSum = 0, stackSum = 0;\n  for (const v of vouchers) { if (v.exclusive) exclSum += v.bps; else stackSum += v.bps; } // sums two exclusive vouchers!\n  return Math.max(exclSum, stackSum);\n}\n`,
    domainSlot: 'eta',
    domainBuggyCode: `export function formatUsdAmount(cents) { return '$' + (cents / 100).toFixed(2); }\n\nexport function computeCappedVoucherSavings(basketCents, effectiveBps) {\n  return Math.round((basketCents * effectiveBps) / 10000);\n}\n`,
    domainFixedCode: `export function formatUsdAmount(cents) { return '$' + (cents / 100).toFixed(2); }\n\nexport function computeCappedVoucherSavings(basketCents, effectiveBps) {\n  const raw = Math.round((basketCents * effectiveBps) / 10000);\n  return Math.min(Math.floor(basketCents * 0.5), raw);\n}\n`,
    publicScenarios: [
      {
        name: 'exclusive_vs_stackable_choice',
        script: `const r = __entry.applyCheckoutVouchers(10000, [{ bps: 2500, exclusive: true }, { bps: 1000, exclusive: false }, { bps: 800, exclusive: false }]); return r.effectiveBps === 2500 && r.discountCents === 2500 ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'fifty_pct_basket_ceiling',
        script: `const r = __entry.applyCheckoutVouchers(999, [{ bps: 4000, exclusive: false }, { bps: 3000, exclusive: false }]); return r.effectiveBps === 7000 && r.discountCents === 499 ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'two_exclusive_vouchers_do_not_add',
        script: `const r = __entry.applyCheckoutVouchers(10000, [{ bps: 2000, exclusive: true }, { bps: 1500, exclusive: true }]); return r.effectiveBps === 2000 ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),

  // 5. Circuit-Breaker Half-Open Probe Quorum & Uppercase Status Header (15 files)
  buildLayeredSearchTask({
    id: 'circuit-halfopen-probe-quorum',
    sampleZeroHitQuery: 'circuit_breaker_half_open_quorum',
    ticketPrompt: `Customer Bug Report — \`circuit_breaker_half_open_quorum\`:
Circuit-breaker recovery transitions have two defects:
1. In \`"HALF_OPEN"\` state, a single probe success transitions immediately to \`"CLOSED"\` instead of requiring \`probeSuccesses >= requiredQuorum\` (staying \`"HALF_OPEN"\` below quorum, and tripping immediately back to \`"OPEN"\` if \`probeFailed === true\`).
2. The formatted status header must be uppercase \`"CIRCUIT=<STATE>"\` (e.g. \`"CIRCUIT=HALF_OPEN"\`), rather than lowercase.
Locate the breaker files, fix both bugs, and verify \`run_tests\` passes.`,
    ingressCode: `import { transitionBreakerPhase } from '../services/delta.mjs';\nimport { renderCircuitHeaderValue } from '../domain/theta.mjs';\nexport function stepCircuitProbe(currentState, probeSuccesses, requiredQuorum, probeFailed = false) {\n  const next = transitionBreakerPhase(currentState, probeSuccesses, requiredQuorum, probeFailed);\n  return { state: next, header: renderCircuitHeaderValue(next) };\n}\n`,
    serviceSlot: 'delta',
    serviceBuggyCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function transitionBreakerPhase(currentState, probeSuccesses, requiredQuorum = 3, probeFailed = false) {\n  if (currentState !== 'HALF_OPEN') return currentState;\n  if (probeFailed) return 'OPEN';\n  return probeSuccesses >= 1 ? 'CLOSED' : 'HALF_OPEN';\n}\n`,
    serviceFixedCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function transitionBreakerPhase(currentState, probeSuccesses, requiredQuorum = 3, probeFailed = false) {\n  if (currentState !== 'HALF_OPEN') return currentState;\n  if (probeFailed) return 'OPEN';\n  return probeSuccesses >= requiredQuorum ? 'CLOSED' : 'HALF_OPEN';\n}\n`,
    serviceMutantEdgeBugCode: `export function calculateAnnualPrepayBonus(cents) { return Math.round(cents * 0.1); }\n\nexport function transitionBreakerPhase(currentState, probeSuccesses, requiredQuorum = 3, probeFailed = false) {\n  if (currentState !== 'HALF_OPEN') return currentState;\n  if (probeSuccesses >= requiredQuorum) return 'CLOSED'; // bug: ignores probeFailed when probeSuccesses >= quorum!\n  return probeFailed ? 'OPEN' : 'HALF_OPEN';\n}\n`,
    domainSlot: 'theta',
    domainBuggyCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function renderCircuitHeaderValue(state) {\n  return 'circuit=' + String(state).toLowerCase();\n}\n`,
    domainFixedCode: `export function summarizeBatchCounters(ok, err) { return { ok, err, total: ok + err }; }\n\nexport function renderCircuitHeaderValue(state) {\n  return 'CIRCUIT=' + String(state).toUpperCase();\n}\n`,
    publicScenarios: [
      {
        name: 'stays_half_open_below_quorum',
        script: `const r = __entry.stepCircuitProbe('HALF_OPEN', 2, 3, false); return r.state === 'HALF_OPEN' && r.header === 'CIRCUIT=HALF_OPEN' ? 'ok' : JSON.stringify(r);`,
      },
      {
        name: 'closes_at_quorum',
        script: `const r = __entry.stepCircuitProbe('HALF_OPEN', 3, 3, false); return r.state === 'CLOSED' && r.header === 'CIRCUIT=CLOSED' ? 'ok' : JSON.stringify(r);`,
      },
    ],
    oracleScenarios: [
      {
        name: 'probe_failure_always_reopens',
        script: `const r = __entry.stepCircuitProbe('HALF_OPEN', 3, 3, true); return r.state === 'OPEN' && r.header === 'CIRCUIT=OPEN' ? 'ok' : JSON.stringify(r);`,
      },
    ],
  }),
];
