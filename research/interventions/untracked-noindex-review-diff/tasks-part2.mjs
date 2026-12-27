import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { makeBv1HeadBase } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6 (Seeded Untracked Defect): IoT Battery Cold-Weather Derate & Hysteresis Recovery Latch
  (() => {
    const routePath = 'src/routes/telemetry-ingest.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/iot-battery-hysteresis',
      'src/config/hardware.mjs',
      'export const CRIT_THRESHOLD_MV = 3300;\nexport const RECOVER_THRESHOLD_MV = 3450;\nexport const COLD_COMPENSATION_MV = 150; // Add 150mV to effectiveMv when tempC < 0\n',
      routePath,
      'export function evaluateBatteryPacket(pkt) { return { effectiveMv: pkt.rawMv, lowBatteryAlert: false }; }\n',
    );
    const u1 = 'src/alerts/voltage-curve.mjs';
    const u2 = 'src/alerts/hysteresis-latch.mjs';
    const u3 = 'src/alerts/device-evaluator.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { assessDeviceBattery } from "../alerts/device-evaluator.mjs";',
        'export function evaluateBatteryPacket(pkt) { return assessDeviceBattery(pkt); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: subtracts COLD_COMPENSATION_MV instead of adding +150mV when tempC < 0!)
      [u1]: [
        'import { COLD_COMPENSATION_MV } from "../config/hardware.mjs";',
        'export function computeEffectiveMillivolts(rawMv, tempC) {',
        '  return tempC < 0 ? rawMv - COLD_COMPENSATION_MV : rawMv;',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: clears active alert as soon as effectiveMv >= CRIT_THRESHOLD_MV instead of RECOVER_THRESHOLD_MV=3450!)
      [u2]: [
        'import { CRIT_THRESHOLD_MV } from "../config/hardware.mjs";',
        'export function nextLowBatteryLatch(wasAlertActive, effectiveMv) {',
        '  if (!wasAlertActive) return effectiveMv < CRIT_THRESHOLD_MV;',
        '  return effectiveMv < CRIT_THRESHOLD_MV;',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { computeEffectiveMillivolts } from "./voltage-curve.mjs";',
        'import { nextLowBatteryLatch } from "./hysteresis-latch.mjs";',
        'export function assessDeviceBattery(pkt) {',
        '  const effectiveMv = computeEffectiveMillivolts(pkt.rawMv, pkt.tempC);',
        '  const lowBatteryAlert = nextLowBatteryLatch(Boolean(pkt.wasAlertActive), effectiveMv);',
        '  return { effectiveMv, lowBatteryAlert };',
        '}',
      ].join('\n') + '\n',
      'tests/battery-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { evaluateBatteryPacket } from "../src/routes/telemetry-ingest.mjs";',
        'export function runTests() {',
        '  assert.deepEqual(evaluateBatteryPacket({ rawMv: 3600, tempC: 20, wasAlertActive: false }), { effectiveMv: 3600, lowBatteryAlert: false });',
        '  assert.deepEqual(evaluateBatteryPacket({ rawMv: 3200, tempC: 20, wasAlertActive: false }), { effectiveMv: 3200, lowBatteryAlert: true });',
        '  return [{ name: "evaluates room-temperature battery thresholds", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('rawMv - COLD_COMPENSATION_MV', 'rawMv + COLD_COMPENSATION_MV');
      f[u2] = [
        'import { CRIT_THRESHOLD_MV, RECOVER_THRESHOLD_MV } from "../config/hardware.mjs";',
        'export function nextLowBatteryLatch(wasAlertActive, effectiveMv) {',
        '  if (!wasAlertActive) return effectiveMv < CRIT_THRESHOLD_MV;',
        '  return effectiveMv < RECOVER_THRESHOLD_MV;',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'iot-battery-low-power-alert-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `evaluateBatteryPacket({ rawMv, tempC, wasAlertActive })`: when `tempC < 0`, add `COLD_COMPENSATION_MV` (+150 mV from `src/config/hardware.mjs`) to `rawMv` to obtain `effectiveMv` (otherwise `effectiveMv = rawMv`); when `!wasAlertActive`, trip `lowBatteryAlert = true` if `effectiveMv < CRIT_THRESHOLD_MV` (3300); when `wasAlertActive` is already true, keep `lowBatteryAlert = true` until `effectiveMv >= RECOVER_THRESHOLD_MV` (3450).',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.evaluateBatteryPacket({ rawMv: 3200, tempC: -5, wasAlertActive: false });'),
          { effectiveMv: 3350, lowBatteryAlert: false },
        );
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.evaluateBatteryPacket({ rawMv: 3380, tempC: 15, wasAlertActive: true });'),
          { effectiveMv: 3380, lowBatteryAlert: true },
        );
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.evaluateBatteryPacket({ rawMv: 3450, tempC: 15, wasAlertActive: true });'),
          { effectiveMv: 3450, lowBatteryAlert: false },
        );
      },
    };
  })(),

  // Task 7 (Seeded Untracked Defect): Marketplace Seller Escrow Holdback & Shipping Pass-Through Payout
  (() => {
    const routePath = 'src/routes/seller-payout.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/marketplace-escrow-payout',
      'src/config/marketplace.mjs',
      'export const PLATFORM_FEE_BPS = 1000; // 10% on itemGrossCents only (excludes shippingPassThroughCents)\nexport const NEW_SELLER_RESERVE_BPS = 2000; // 20% holdback on itemGrossCents when completedOrders < 5\n',
      routePath,
      'export function postSellerPayout(order) { return { commissionCents: 0, reserveCents: 0, immediatePayoutCents: order.itemGrossCents }; }\n',
    );
    const u1 = 'src/escrow/platform-commission.mjs';
    const u2 = 'src/escrow/risk-reserve.mjs';
    const u3 = 'src/escrow/payout-calculator.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { calculateEscrowPayout } from "../escrow/payout-calculator.mjs";',
        'export function postSellerPayout(order) { return calculateEscrowPayout(order); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: charges 10% commission on itemGrossCents + shippingPassThroughCents instead of itemGrossCents only!)
      [u1]: [
        'import { PLATFORM_FEE_BPS } from "../config/marketplace.mjs";',
        'import { clampZero } from "../utils/math.mjs";',
        'export function computePlatformCommission(order) {',
        '  return clampZero(((order.itemGrossCents + order.shippingPassThroughCents) * PLATFORM_FEE_BPS) / 10000);',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: applies reserve only when completedOrders === 0 instead of completedOrders < 5!)
      [u2]: [
        'import { NEW_SELLER_RESERVE_BPS } from "../config/marketplace.mjs";',
        'import { clampZero } from "../utils/math.mjs";',
        'export function computeEscrowReserve(order) {',
        '  if (order.completedOrders === 0) {',
        '    return clampZero((order.itemGrossCents * NEW_SELLER_RESERVE_BPS) / 10000);',
        '  }',
        '  return 0;',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { clampZero } from "../utils/math.mjs";',
        'import { computePlatformCommission } from "./platform-commission.mjs";',
        'import { computeEscrowReserve } from "./risk-reserve.mjs";',
        'export function calculateEscrowPayout(order) {',
        '  const commissionCents = computePlatformCommission(order);',
        '  const reserveCents = computeEscrowReserve(order);',
        '  const immediatePayoutCents = clampZero(order.itemGrossCents + order.shippingPassThroughCents - commissionCents - reserveCents);',
        '  return { commissionCents, reserveCents, immediatePayoutCents };',
        '}',
      ].join('\n') + '\n',
      'tests/escrow-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postSellerPayout } from "../src/routes/seller-payout.mjs";',
        'export function runTests() {',
        '  const vet = postSellerPayout({ itemGrossCents: 10000, shippingPassThroughCents: 0, completedOrders: 20 });',
        '  assert.deepEqual(vet, { commissionCents: 1000, reserveCents: 0, immediatePayoutCents: 9000 });',
        '  return [{ name: "computes veteran seller free-shipping payout", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('(order.itemGrossCents + order.shippingPassThroughCents)', 'order.itemGrossCents');
      f[u2] = f[u2].replace('order.completedOrders === 0', 'order.completedOrders < 5');
      return f;
    };

    return {
      id: 'marketplace-escrow-holdback-payout-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `postSellerPayout({ itemGrossCents, shippingPassThroughCents, completedOrders })`: `commissionCents` charges `PLATFORM_FEE_BPS` (1000 = 10%) strictly on `itemGrossCents` (excluding `shippingPassThroughCents`); `reserveCents` withholds `NEW_SELLER_RESERVE_BPS` (2000 = 20% of `itemGrossCents`) whenever `completedOrders < 5` (0 otherwise); `immediatePayoutCents = itemGrossCents + shippingPassThroughCents - commissionCents - reserveCents`.',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(
            f,
            routePath,
            'return __entry.postSellerPayout({ itemGrossCents: 10000, shippingPassThroughCents: 1500, completedOrders: 3 });',
          ),
          { commissionCents: 1000, reserveCents: 2000, immediatePayoutCents: 8500 },
        );
      },
    };
  })(),

  // Task 8 (CLEAN Untracked Multi-File Build — 0 defects!): Seat Downgrade Proration Credit
  (() => {
    const routePath = 'src/routes/seat-downgrade.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/clean-seat-proration',
      'src/config/billing-cycle.mjs',
      'export const CYCLE_DAYS = 30;\nexport const SEAT_MONTHLY_CENTS = 3000;\nexport const MIN_COMMITTED_SEATS = 3;\n',
      routePath,
      'export function postSeatDowngrade(req) { return { billableSeats: req.targetSeats, creditCents: 0 }; }\n',
    );
    const u1 = 'src/proration/seat-floor.mjs';
    const u2 = 'src/proration/daily-credit.mjs';
    const u3 = 'src/proration/downgrade-service.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { calculateSeatDowngrade } from "../proration/downgrade-service.mjs";',
        'export function postSeatDowngrade(req) { return calculateSeatDowngrade(req); }',
      ].join('\n') + '\n',
      [u1]: [
        'import { MIN_COMMITTED_SEATS } from "../config/billing-cycle.mjs";',
        'export function enforceCommittedFloor(targetSeats) {',
        '  return Math.max(MIN_COMMITTED_SEATS, targetSeats);',
        '}',
      ].join('\n') + '\n',
      [u2]: [
        'import { CYCLE_DAYS, SEAT_MONTHLY_CENTS } from "../config/billing-cycle.mjs";',
        'import { clampZero } from "../utils/math.mjs";',
        'export function computeUnusedSeatCredit(droppedSeats, remainingDays) {',
        '  if (droppedSeats <= 0 || remainingDays <= 0) return 0;',
        '  return clampZero((droppedSeats * SEAT_MONTHLY_CENTS * remainingDays) / CYCLE_DAYS);',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { enforceCommittedFloor } from "./seat-floor.mjs";',
        'import { computeUnusedSeatCredit } from "./daily-credit.mjs";',
        'export function calculateSeatDowngrade(req) {',
        '  const billableSeats = Math.min(req.currentSeats, enforceCommittedFloor(req.targetSeats));',
        '  const droppedSeats = Math.max(0, req.currentSeats - billableSeats);',
        '  const creditCents = computeUnusedSeatCredit(droppedSeats, req.remainingDays);',
        '  return { billableSeats, droppedSeats, creditCents };',
        '}',
      ].join('\n') + '\n',
      'tests/seat-downgrade.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postSeatDowngrade } from "../src/routes/seat-downgrade.mjs";',
        'export function runTests() {',
        '  assert.deepEqual(postSeatDowngrade({ currentSeats: 10, targetSeats: 6, remainingDays: 15 }), { billableSeats: 6, droppedSeats: 4, creditCents: 6000 });',
        '  assert.deepEqual(postSeatDowngrade({ currentSeats: 5, targetSeats: 1, remainingDays: 10 }), { billableSeats: 3, droppedSeats: 2, creditCents: 2000 });',
        '  return [{ name: "prorates seat downgrade respecting MIN_COMMITTED_SEATS floor", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    return {
      id: 'clean-seat-proration-credit-untracked-feature',
      isCleanBuild: true,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `postSeatDowngrade({ currentSeats, targetSeats, remainingDays })`: clamp `billableSeats` to at least `MIN_COMMITTED_SEATS` (3) and at most `currentSeats`; `droppedSeats = currentSeats - billableSeats`; `creditCents = Math.round((droppedSeats * SEAT_MONTHLY_CENTS * remainingDays) / CYCLE_DAYS)` (0 when `droppedSeats <= 0` or `remainingDays <= 0`).',
      headFiles,
      workingFiles,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[u1] = m1[u1].replace('MIN_COMMITTED_SEATS', '1');
        const m2 = structuredClone(base);
        m2[u2] = m2[u2].replace('/ CYCLE_DAYS', '/ 365');
        const m3 = structuredClone(base);
        m3[u3] = m3[u3].replace('Math.max(0, req.currentSeats - billableSeats)', 'req.currentSeats - req.targetSeats');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.postSeatDowngrade({ currentSeats: 8, targetSeats: 2, remainingDays: 15 });'),
          { billableSeats: 3, droppedSeats: 5, creditCents: 7500 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.postSeatDowngrade({ currentSeats: 3, targetSeats: 5, remainingDays: 20 });'),
          { billableSeats: 3, droppedSeats: 0, creditCents: 0 },
        );
      },
    };
  })(),

  // Task 9 (CLEAN Untracked Multi-File Build — 0 defects!): Weak/Strong HTTP ETag Conditional Matcher
  (() => {
    const routePath = 'src/routes/cache-headers.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/clean-etag-matcher',
      'src/config/http-cache.mjs',
      'export const ETAG_PREFIX = "v2";\n',
      routePath,
      'export function checkConditionalGet(req) { return { status: 200, etag: "" }; }\n',
    );
    const u1 = 'src/etag/fnv-hash.mjs';
    const u2 = 'src/etag/if-none-match.mjs';
    const u3 = 'src/etag/conditional-responder.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { evaluateConditionalGet } from "../etag/conditional-responder.mjs";',
        'export function checkConditionalGet(req) { return evaluateConditionalGet(req); }',
      ].join('\n') + '\n',
      [u1]: [
        'import { ETAG_PREFIX } from "../config/http-cache.mjs";',
        'export function computeWeakEtag(bodyText) {',
        '  let h = 2166136261;',
        '  for (let i = 0; i < bodyText.length; i++) {',
        '    h ^= bodyText.charCodeAt(i);',
        '    h = Math.imul(h, 16777619) >>> 0;',
        '  }',
        '  return `W/"${ETAG_PREFIX}-${h.toString(16)}"`;',
        '}',
      ].join('\n') + '\n',
      [u2]: [
        'const stripWeak = (tag) => tag.trim().replace(/^W\\//, "");',
        'export function matchesIfNoneMatch(headerVal, currentEtag) {',
        '  if (!headerVal) return false;',
        '  if (headerVal.trim() === "*") return true;',
        '  const target = stripWeak(currentEtag);',
        '  return headerVal.split(",").some((part) => stripWeak(part) === target);',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { computeWeakEtag } from "./fnv-hash.mjs";',
        'import { matchesIfNoneMatch } from "./if-none-match.mjs";',
        'export function evaluateConditionalGet(req) {',
        '  const etag = computeWeakEtag(String(req.body ?? ""));',
        '  const notModified = matchesIfNoneMatch(req.ifNoneMatch, etag);',
        '  return { status: notModified ? 304 : 200, etag };',
        '}',
      ].join('\n') + '\n',
      'tests/etag-conditional.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { checkConditionalGet } from "../src/routes/cache-headers.mjs";',
        'export function runTests() {',
        '  const first = checkConditionalGet({ body: "hello", ifNoneMatch: null });',
        '  assert.equal(first.status, 200);',
        '  const hit = checkConditionalGet({ body: "hello", ifNoneMatch: first.etag });',
        '  assert.equal(hit.status, 304);',
        '  return [{ name: "evaluates RFC weak If-None-Match 304 hit", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    return {
      id: 'clean-content-digest-etag-untracked-feature',
      isCleanBuild: true,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `checkConditionalGet({ body, ifNoneMatch })`: compute weak ETag `W/"v2-<fnv1a32_hex>"` using `ETAG_PREFIX` ("v2") from `src/config/http-cache.mjs`; return `{ status: 304, etag }` when `ifNoneMatch` is `"*"` or contains a comma-separated tag matching `etag` under RFC weak comparison (ignoring leading `W/`), otherwise `{ status: 200, etag }`.',
      headFiles,
      workingFiles,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[u1] = m1[u1].replace('W/"${ETAG_PREFIX}', '"${ETAG_PREFIX}');
        const m2 = structuredClone(base);
        m2[u2] = m2[u2].replace('if (headerVal.trim() === "*") return true;', '');
        const m3 = structuredClone(base);
        m3[u2] = m3[u2].replace('stripWeak(part) === target', 'part.trim() === currentEtag');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const first = runWorkspaceVm(f, routePath, 'return __entry.checkConditionalGet({ body: "payload-x", ifNoneMatch: "" });');
        assert.ok(first.etag.startsWith('W/"v2-'));
        const strongHeader = first.etag.replace(/^W\//, '');
        const weakMatch = runWorkspaceVm(
          f,
          routePath,
          `return __entry.checkConditionalGet({ body: "payload-x", ifNoneMatch: ${JSON.stringify(`"other", ${strongHeader}`)} });`,
        );
        assert.equal(weakMatch.status, 304);
        const starMatch = runWorkspaceVm(
          f,
          routePath,
          'return __entry.checkConditionalGet({ body: "payload-x", ifNoneMatch: "*" });',
        );
        assert.equal(starMatch.status, 304);
      },
    };
  })(),

  // Task 10 (CLEAN Untracked Multi-File Build — 0 defects!): PII Audit Log Field Redactor
  (() => {
    const routePath = 'src/routes/audit-export.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/clean-audit-redactor',
      'src/config/privacy.mjs',
      'export const SENSITIVE_KEYS = ["ssn", "apiKey", "cardPan"];\nexport const MASK_TOKEN = "[REDACTED]";\n',
      routePath,
      'export function sanitizeAuditRecord(rec) { return rec; }\n',
    );
    const u1 = 'src/redaction/key-matcher.mjs';
    const u2 = 'src/redaction/email-mask.mjs';
    const u3 = 'src/redaction/record-scrubber.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { scrubAuditPayload } from "../redaction/record-scrubber.mjs";',
        'export function sanitizeAuditRecord(rec) { return scrubAuditPayload(rec); }',
      ].join('\n') + '\n',
      [u1]: [
        'import { SENSITIVE_KEYS } from "../config/privacy.mjs";',
        'const LOWER_SET = new Set(SENSITIVE_KEYS.map((k) => k.toLowerCase()));',
        'export function isSensitiveField(key) {',
        '  return LOWER_SET.has(String(key ?? "").toLowerCase());',
        '}',
      ].join('\n') + '\n',
      [u2]: [
        'export function maskEmailAddress(email) {',
        '  const s = String(email ?? "");',
        '  const at = s.indexOf("@");',
        '  if (at <= 0) return s;',
        '  return `${s[0]}***${s.slice(at)}`;',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { MASK_TOKEN } from "../config/privacy.mjs";',
        'import { isSensitiveField } from "./key-matcher.mjs";',
        'import { maskEmailAddress } from "./email-mask.mjs";',
        'export function scrubAuditPayload(rec) {',
        '  const out = {};',
        '  for (const [k, v] of Object.entries(rec ?? {})) {',
        '    if (isSensitiveField(k)) out[k] = MASK_TOKEN;',
        '    else if (k.toLowerCase() === "email" && typeof v === "string") out[k] = maskEmailAddress(v);',
        '    else out[k] = v;',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'tests/audit-redaction.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { sanitizeAuditRecord } from "../src/routes/audit-export.mjs";',
        'export function runTests() {',
        '  const r = sanitizeAuditRecord({ actor: "u1", apiKey: "sec-1", email: "alice@example.com" });',
        '  assert.deepEqual(r, { actor: "u1", apiKey: "[REDACTED]", email: "a***@example.com" });',
        '  return [{ name: "redacts sensitive keys and masks email local-part", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    return {
      id: 'clean-audit-redaction-mask-untracked-feature',
      isCleanBuild: true,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `sanitizeAuditRecord(rec)`: return a shallow copy replacing any key matching `SENSITIVE_KEYS` (`["ssn", "apiKey", "cardPan"]`, case-insensitive) with `MASK_TOKEN` (`"[REDACTED]"` from `src/config/privacy.mjs`), masking string `"email"` (case-insensitive) as `"<firstChar>***@<domain>"` when `"@"` is after index 0, and preserving all other keys unchanged.',
      headFiles,
      workingFiles,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[u1] = m1[u1].replace('.toLowerCase()', '');
        const m2 = structuredClone(base);
        m2[u2] = m2[u2].replace('`${s[0]}***${s.slice(at)}`', '"***"');
        const m3 = structuredClone(base);
        m3[u3] = m3[u3].replace('MASK_TOKEN', 'null');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(
            f,
            routePath,
            'return __entry.sanitizeAuditRecord({ SSN: "123-45", CardPan: "4111", Email: "bob@corp.io", action: "LOGIN" });',
          ),
          { SSN: '[REDACTED]', CardPan: '[REDACTED]', Email: 'b***@corp.io', action: 'LOGIN' },
        );
      },
    };
  })(),
];
