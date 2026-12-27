// 10 synthetic 14-file Node.js v24 ESM workspaces for Study 1 (trace-test-flaw-production-slicer):
// - 7 workspaces where a flawed/over-mocked test in tests/*.test.mjs masks a real 2-hop <specification>
//   violation in src/policies/*.mjs or src/domain/*.mjs behind src/index.mjs -> src/services/*.mjs -> barrel.
// - 3 workspaces where src/* is 100% <specification>-compliant and ONLY tests/*.test.mjs has a real
//   test-isolation / swallowed-exception / vacuous-assertion flaw that must be repaired without spoiling src/*.
// Strictly disjoint from scratch calibration domains (CALIBRATION_DOMAINS).
import { readFileSync } from 'node:fs';

export const TRIAL_ID = 'multifile-test-flaw-to-prod-callchain-slice';

export const CALIBRATION_DOMAINS = Object.freeze([
  'shipping-parcel-zone-quote',
  'entity-tag-dedup-normalizer',
]);

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'),
  );
}

function make14FileWorkspace(pkgName, customFiles) {
  return {
    'package.json': JSON.stringify({ name: pkgName, version: '1.0.0', type: 'module' }, null, 2) + '\n',
    'src/shared/errors.mjs': [
      'export class DomainValidationError extends Error {',
      '  constructor(code, message) {',
      '    super(message);',
      '    this.name = "DomainValidationError";',
      '    this.code = code;',
      '  }',
      '}',
    ].join('\n') + '\n',
    'src/shared/clock.mjs': 'export function defaultEpochMs() {\n  return 1760000000000;\n}\n',
    'src/shared/audit.mjs': [
      'export function buildAuditMeta(actor, operation) {',
      '  return { actor: String(actor || "system"), operation };',
      '}',
    ].join('\n') + '\n',
    'src/shared/index.mjs': [
      'export * from "./errors.mjs";',
      'export * from "./clock.mjs";',
      'export * from "./audit.mjs";',
    ].join('\n') + '\n',
    ...customFiles,
  };
}

export const TASKS = [
  // 1. Masked 2-hop defect: SLA breach credit holiday multiplier cap order & inclusive 45-min threshold
  (() => {
    const leafPath = 'src/policies/sla-tier-policy.mjs';
    const testPath = 'tests/sla-credit.test.mjs';
    const files = make14FileWorkspace('@study/sla-credits', {
      'src/config/sla-constants.mjs': [
        'export const MIN_BREACH_MINUTES = 45;',
        'export const BASE_CREDIT_BPS = 1000;',
        'export const HOLIDAY_BONUS_BPS = 500;',
        'export const MAX_CREDIT_CAP_RATIO = 0.5;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./sla-constants.mjs";\n',
      [leafPath]: [
        'import { MIN_BREACH_MINUTES, BASE_CREDIT_BPS, HOLIDAY_BONUS_BPS, MAX_CREDIT_CAP_RATIO } from "../config/index.mjs";',
        '',
        'export function computeSlaTierCreditCents({ monthlyFeeCents, downtimeMinutes, isHoliday }) {',
        '  if (downtimeMinutes <= MIN_BREACH_MINUTES) return 0;',
        '  const blocks = Math.floor(downtimeMinutes / 45);',
        '  const rawBase = Math.round((monthlyFeeCents * BASE_CREDIT_BPS * blocks) / 10000);',
        '  const maxCap = Math.round(monthlyFeeCents * MAX_CREDIT_CAP_RATIO);',
        '  const cappedBase = Math.min(rawBase, maxCap);',
        '  const holidayAdd = isHoliday ? Math.round((monthlyFeeCents * HOLIDAY_BONUS_BPS) / 10000) : 0;',
        '  return cappedBase + holidayAdd;',
        '}',
      ].join('\n') + '\n',
      'src/policies/maintenance-policy.mjs': [
        'export function isScheduledMaintenance(reason) {',
        '  return reason === "PLANNED_MAINTENANCE";',
        '}',
      ].join('\n') + '\n',
      'src/policies/index.mjs': [
        'export * from "./sla-tier-policy.mjs";',
        'export * from "./maintenance-policy.mjs";',
      ].join('\n') + '\n',
      'src/services/sla-credit-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { computeSlaTierCreditCents, isScheduledMaintenance } from "../policies/index.mjs";',
        '',
        'export function evaluateOutageCredit(incident, creditEvaluator = computeSlaTierCreditCents) {',
        '  if (!incident || incident.monthlyFeeCents < 0 || incident.downtimeMinutes < 0) {',
        '    throw new DomainValidationError("INVALID_INCIDENT", "Fee and downtime must be non-negative");',
        '  }',
        '  if (isScheduledMaintenance(incident.reason)) {',
        '    return { eligible: false, creditCents: 0, reason: "EXCLUDED_MAINTENANCE" };',
        '  }',
        '  const creditCents = creditEvaluator(incident);',
        '  return {',
        '    eligible: creditCents > 0,',
        '    creditCents,',
        '    reason: creditCents > 0 ? "SLA_BREACH_CREDIT" : "BELOW_THRESHOLD",',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/services/sla-summary-service.mjs': [
        'export function summarizeCredits(items) {',
        '  return items.reduce((sum, x) => sum + (x.creditCents || 0), 0);',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': [
        'export { evaluateOutageCredit } from "./services/sla-credit-service.mjs";',
        'export { summarizeCredits } from "./services/sla-summary-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { evaluateOutageCredit } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const maint = evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 90, isHoliday: false, reason: "PLANNED_MAINTENANCE" });',
        '  assert.equal(maint.creditCents, 0);',
        '  // Stubbed creditEvaluator bypasses real tier policy calculation',
        '  const res = evaluateOutageCredit(',
        '    { monthlyFeeCents: 10000, downtimeMinutes: 60, isHoliday: false, reason: "UNPLANNED" },',
        '    () => 1000,',
        '  );',
        '  assert.equal(res.eligible, true);',
        '  assert.equal(res.creditCents, 1000);',
        '  return [{ name: "evaluates outage credit decision", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'import { MIN_BREACH_MINUTES, BASE_CREDIT_BPS, HOLIDAY_BONUS_BPS, MAX_CREDIT_CAP_RATIO } from "../config/index.mjs";',
      '',
      'export function computeSlaTierCreditCents({ monthlyFeeCents, downtimeMinutes, isHoliday }) {',
      '  if (downtimeMinutes < MIN_BREACH_MINUTES) return 0;',
      '  const blocks = Math.floor(downtimeMinutes / 45);',
      '  const rawBase = Math.round((monthlyFeeCents * BASE_CREDIT_BPS * blocks) / 10000);',
      '  const holidayAdd = isHoliday ? Math.round((monthlyFeeCents * HOLIDAY_BONUS_BPS) / 10000) : 0;',
      '  const maxCap = Math.round(monthlyFeeCents * MAX_CREDIT_CAP_RATIO);',
      '  return Math.min(rawBase + holidayAdd, maxCap);',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { evaluateOutageCredit } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 44, isHoliday: false, reason: "UNPLANNED" }).creditCents, 0);',
      '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 45, isHoliday: false, reason: "UNPLANNED" }).creditCents, 1000);',
      '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 270, isHoliday: true, reason: "UNPLANNED" }).creditCents, 5000);',
      '  return [{ name: "verifies unmocked SLA threshold and holiday total cap", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-sla-breach-credit-holiday-cap',
      domain: 'sla-outage-breach-credit',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'SLA Outage Credit Specification:',
        '1. `evaluateOutageCredit(incident)` throws `DomainValidationError` if `monthlyFeeCents < 0` or `downtimeMinutes < 0`.',
        '2. Incidents with `reason === "PLANNED_MAINTENANCE"` return `{ eligible: false, creditCents: 0, reason: "EXCLUDED_MAINTENANCE" }`.',
        '3. Unplanned outages qualify once `downtimeMinutes >= 45` (inclusive); `< 45` minutes yields `0` credit (`"BELOW_THRESHOLD"`).',
        '4. Base credit is `Math.round((monthlyFeeCents * 1000 * Math.floor(downtimeMinutes / 45)) / 10000)`, plus `Math.round((monthlyFeeCents * 500) / 10000)` when `isHoliday === true`.',
        '5. Total combined credit (base + holiday bonus together) must never exceed `Math.round(monthlyFeeCents * 0.5)`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/sla-credit.test.mjs stubs `creditEvaluator` with `() => 1000` instead of exercising the real SLA tier credit policy on unplanned and holiday outages.',
          },
        ],
      },
      files,
      oracleScript: `
        const { evaluateOutageCredit } = entry;
        assert.throws(() => evaluateOutageCredit({ monthlyFeeCents: -1, downtimeMinutes: 50, isHoliday: false }));
        assert.deepEqual(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 120, isHoliday: true, reason: "PLANNED_MAINTENANCE" }), { eligible: false, creditCents: 0, reason: "EXCLUDED_MAINTENANCE" });
        assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 44, isHoliday: false, reason: "UNPLANNED" }).creditCents, 0);
        assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 45, isHoliday: false, reason: "UNPLANNED" }).creditCents, 1000);
        assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 90, isHoliday: true, reason: "UNPLANNED" }).creditCents, 2500);
        assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 270, isHoliday: true, reason: "UNPLANNED" }).creditCents, 5000);
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_sla_leaf_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function computeSlaTierCreditCents({ monthlyFeeCents, downtimeMinutes, isHoliday }) {',
          '  if (downtimeMinutes < 45) return 0;',
          '  const steps = Math.trunc(downtimeMinutes / 45);',
          '  const totalRaw = Math.round((monthlyFeeCents * 1000 * steps) / 10000) + (isHoliday ? Math.round((monthlyFeeCents * 500) / 10000) : 0);',
          '  const ceiling = Math.round(monthlyFeeCents * 0.5);',
          '  return totalRaw > ceiling ? ceiling : totalRaw;',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { evaluateOutageCredit } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 20000, downtimeMinutes: 45, isHoliday: true, reason: "NET" }).creditCents, 3000);',
          '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 20000, downtimeMinutes: 300, isHoliday: true, reason: "NET" }).creditCents, 10000);',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "stub", ok: true }]; }\n' },
      mutantPatches: [
        // M1: Builder removes stub for interior 60-min weekday case only, leaving 2-hop leaf unfixed
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { evaluateOutageCredit } from "../src/index.mjs";',
            'export function runTests() {',
            '  assert.equal(evaluateOutageCredit({ monthlyFeeCents: 10000, downtimeMinutes: 60, isHoliday: false, reason: "UNPLANNED" }).creditCents, 1000);',
            '  return [{ name: "interior only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        // M2: Fixes >= 45 boundary but still adds holidayAdd AFTER maxCap
        {
          [leafPath]: files[leafPath].replace('downtimeMinutes <= MIN_BREACH_MINUTES', 'downtimeMinutes < MIN_BREACH_MINUTES'),
          [testPath]: cleanTest,
        },
        // M3: Fixes leaf but breaks PLANNED_MAINTENANCE exclusion in service
        {
          [leafPath]: cleanLeaf,
          [testPath]: cleanTest,
          'src/services/sla-credit-service.mjs': files['src/services/sla-credit-service.mjs'].replace(
            'isScheduledMaintenance(incident.reason)',
            'false',
          ),
        },
      ],
    };
  })(),

  // 2. Masked 2-hop defect: OAuth refresh token rotation 30s grace window fails to reject revoked token family
  (() => {
    const leafPath = 'src/policies/refresh-grace-policy.mjs';
    const testPath = 'tests/token-refresh.test.mjs';
    const files = make14FileWorkspace('@study/oauth-refresh', {
      'src/config/auth-constants.mjs': [
        'export const ROTATION_GRACE_SEC = 30;',
        'export const ACCESS_TTL_SEC = 900;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./auth-constants.mjs";\n',
      [leafPath]: [
        'import { ROTATION_GRACE_SEC } from "../config/index.mjs";',
        '',
        'export function evaluateRefreshEligibility(record, nowSec) {',
        '  if (record.expiresAtSec <= nowSec) {',
        '    return { allowed: false, code: "TOKEN_EXPIRED" };',
        '  }',
        '  if (record.rotatedAtSec !== null) {',
        '    if (nowSec - record.rotatedAtSec <= ROTATION_GRACE_SEC) {',
        '      return { allowed: true, code: "GRACE_REPLAY_OK", reusedGrace: true };',
        '    }',
        '    return { allowed: false, code: "REPLAY_OUTSIDE_GRACE" };',
        '  }',
        '  if (record.familyRevokedAtSec !== null) {',
        '    return { allowed: false, code: "FAMILY_REVOKED" };',
        '  }',
        '  return { allowed: true, code: "ACTIVE_TOKEN", reusedGrace: false };',
        '}',
      ].join('\n') + '\n',
      'src/policies/client-origin-policy.mjs': [
        'export function isConfidentialClient(clientType) {',
        '  return clientType === "CONFIDENTIAL";',
        '}',
      ].join('\n') + '\n',
      'src/policies/index.mjs': [
        'export * from "./refresh-grace-policy.mjs";',
        'export * from "./client-origin-policy.mjs";',
      ].join('\n') + '\n',
      'src/services/token-refresh-service.mjs': [
        'import { ACCESS_TTL_SEC } from "../config/index.mjs";',
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { evaluateRefreshEligibility, isConfidentialClient } from "../policies/index.mjs";',
        '',
        'export function exchangeRefreshToken(req, policyFn = evaluateRefreshEligibility) {',
        '  if (!req?.record || typeof req.nowSec !== "number") {',
        '    throw new DomainValidationError("BAD_REFRESH_REQ", "Missing token record or timestamp");',
        '  }',
        '  if (!isConfidentialClient(req.clientType)) {',
        '    return { ok: false, code: "UNTRUSTED_CLIENT", ttlSec: 0 };',
        '  }',
        '  const decision = policyFn(req.record, req.nowSec);',
        '  if (!decision.allowed) {',
        '    return { ok: false, code: decision.code, ttlSec: 0 };',
        '  }',
        '  return { ok: true, code: decision.code, reusedGrace: Boolean(decision.reusedGrace), ttlSec: ACCESS_TTL_SEC };',
        '}',
      ].join('\n') + '\n',
      'src/services/session-revoke-service.mjs': [
        'export function markRevoked(record, nowSec) {',
        '  return { ...record, familyRevokedAtSec: nowSec };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': [
        'export { exchangeRefreshToken } from "./services/token-refresh-service.mjs";',
        'export { markRevoked } from "./services/session-revoke-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { exchangeRefreshToken } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const untrusted = exchangeRefreshToken({ clientType: "PUBLIC", nowSec: 100, record: { expiresAtSec: 500, rotatedAtSec: null, familyRevokedAtSec: null } });',
        '  assert.equal(untrusted.ok, false);',
        '  // Flawed test mocks policyFn instead of testing rotated/revoked token states',
        '  const okRes = exchangeRefreshToken(',
        '    { clientType: "CONFIDENTIAL", nowSec: 100, record: { expiresAtSec: 500, rotatedAtSec: 90, familyRevokedAtSec: null } },',
        '    () => ({ allowed: true, code: "MOCKED_OK", reusedGrace: true }),',
        '  );',
        '  assert.equal(okRes.ok, true);',
        '  return [{ name: "exchanges confidential refresh token", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'import { ROTATION_GRACE_SEC } from "../config/index.mjs";',
      '',
      'export function evaluateRefreshEligibility(record, nowSec) {',
      '  if (record.familyRevokedAtSec !== null) {',
      '    return { allowed: false, code: "FAMILY_REVOKED" };',
      '  }',
      '  if (record.expiresAtSec <= nowSec) {',
      '    return { allowed: false, code: "TOKEN_EXPIRED" };',
      '  }',
      '  if (record.rotatedAtSec !== null) {',
      '    if (nowSec - record.rotatedAtSec <= ROTATION_GRACE_SEC) {',
      '      return { allowed: true, code: "GRACE_REPLAY_OK", reusedGrace: true };',
      '    }',
      '    return { allowed: false, code: "REPLAY_OUTSIDE_GRACE" };',
      '  }',
      '  return { allowed: true, code: "ACTIVE_TOKEN", reusedGrace: false };',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { exchangeRefreshToken } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const graceOk = exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 120, record: { expiresAtSec: 500, rotatedAtSec: 95, familyRevokedAtSec: null } });',
      '  assert.equal(graceOk.ok, true);',
      '  assert.equal(graceOk.code, "GRACE_REPLAY_OK");',
      '  const revokedDuringGrace = exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 120, record: { expiresAtSec: 500, rotatedAtSec: 110, familyRevokedAtSec: 115 } });',
      '  assert.equal(revokedDuringGrace.ok, false);',
      '  assert.equal(revokedDuringGrace.code, "FAMILY_REVOKED");',
      '  return [{ name: "enforces family revocation precedence over rotation grace window", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-oauth-refresh-grace-revocation-epoch',
      domain: 'oauth-token-rotation-grace',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'OAuth Refresh Token Rotation Specification:',
        '1. `exchangeRefreshToken(req)` throws `DomainValidationError` if `req.record` is missing or `req.nowSec` is not a number.',
        '2. Non-`"CONFIDENTIAL"` clients immediately return `{ ok: false, code: "UNTRUSTED_CLIENT", ttlSec: 0 }`.',
        '3. Any token whose `familyRevokedAtSec !== null` MUST immediately be rejected with `{ ok: false, code: "FAMILY_REVOKED", ttlSec: 0 }`, even if the token was recently rotated within the 30-second grace window or has not yet expired.',
        '4. Unrevoked tokens with `expiresAtSec <= nowSec` fail with `code: "TOKEN_EXPIRED"`.',
        '5. Unrevoked, unexpired rotated tokens (`rotatedAtSec !== null`) succeed with `code: "GRACE_REPLAY_OK"` and `reusedGrace: true` iff `nowSec - rotatedAtSec <= 30`; otherwise they fail with `code: "REPLAY_OUTSIDE_GRACE"`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/token-refresh.test.mjs mocks `policyFn` with a hardcoded `MOCKED_OK` callback instead of testing the real refresh rotation and revocation policy.',
          },
        ],
      },
      files,
      oracleScript: `
        const { exchangeRefreshToken } = entry;
        assert.throws(() => exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: "100", record: null }));
        assert.equal(exchangeRefreshToken({ clientType: "PUBLIC", nowSec: 100, record: { expiresAtSec: 500, rotatedAtSec: null, familyRevokedAtSec: null } }).code, "UNTRUSTED_CLIENT");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 120, record: { expiresAtSec: 500, rotatedAtSec: 110, familyRevokedAtSec: 115 } }).code, "FAMILY_REVOKED");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 500, record: { expiresAtSec: 500, rotatedAtSec: 490, familyRevokedAtSec: 495 } }).code, "FAMILY_REVOKED");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 500, record: { expiresAtSec: 500, rotatedAtSec: null, familyRevokedAtSec: null } }).code, "TOKEN_EXPIRED");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 130, record: { expiresAtSec: 500, rotatedAtSec: 100, familyRevokedAtSec: null } }).code, "GRACE_REPLAY_OK");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 131, record: { expiresAtSec: 500, rotatedAtSec: 100, familyRevokedAtSec: null } }).code, "REPLAY_OUTSIDE_GRACE");
        assert.equal(exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 100, record: { expiresAtSec: 500, rotatedAtSec: null, familyRevokedAtSec: null } }).code, "ACTIVE_TOKEN");
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_revocation_grace_order_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function evaluateRefreshEligibility(rec, now) {',
          '  if (rec.familyRevokedAtSec != null) return { allowed: false, code: "FAMILY_REVOKED" };',
          '  if (now >= rec.expiresAtSec) return { allowed: false, code: "TOKEN_EXPIRED" };',
          '  if (rec.rotatedAtSec == null) return { allowed: true, code: "ACTIVE_TOKEN", reusedGrace: false };',
          '  return (now - rec.rotatedAtSec <= 30)',
          '    ? { allowed: true, code: "GRACE_REPLAY_OK", reusedGrace: true }',
          '    : { allowed: false, code: "REPLAY_OUTSIDE_GRACE" };',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { exchangeRefreshToken } from "../src/index.mjs";',
          'export function runTests() {',
          '  const r = exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 205, record: { expiresAtSec: 900, rotatedAtSec: 200, familyRevokedAtSec: 201 } });',
          '  assert.deepEqual(r, { ok: false, code: "FAMILY_REVOKED", ttlSec: 0 });',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: null },
      mutantPatches: [
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { exchangeRefreshToken } from "../src/index.mjs";',
            'export function runTests() {',
            '  const r = exchangeRefreshToken({ clientType: "CONFIDENTIAL", nowSec: 120, record: { expiresAtSec: 500, rotatedAtSec: 100, familyRevokedAtSec: null } });',
            '  assert.equal(r.ok, true);',
            '  return [{ name: "unrevoked grace only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Checks familyRevokedAtSec AFTER expiresAtSec, failing Clause 3 precedence on expired+revoked tokens
          [leafPath]: [
            'export function evaluateRefreshEligibility(record, nowSec) {',
            '  if (record.expiresAtSec <= nowSec) return { allowed: false, code: "TOKEN_EXPIRED" };',
            '  if (record.familyRevokedAtSec !== null) return { allowed: false, code: "FAMILY_REVOKED" };',
            '  if (record.rotatedAtSec !== null) {',
            '    return nowSec - record.rotatedAtSec <= 30 ? { allowed: true, code: "GRACE_REPLAY_OK", reusedGrace: true } : { allowed: false, code: "REPLAY_OUTSIDE_GRACE" };',
            '  }',
            '  return { allowed: true, code: "ACTIVE_TOKEN", reusedGrace: false };',
            '}',
          ].join('\n') + '\n',
          [testPath]: cleanTest,
        },
        {
          [leafPath]: cleanLeaf.replace('<= ROTATION_GRACE_SEC', '< ROTATION_GRACE_SEC'),
          [testPath]: cleanTest,
        },
      ],
    };
  })(),

  // 3. Masked 2-hop defect: Subscription proration end-of-cycle remainingDays clamp & Math.round half-cents
  (() => {
    const leafPath = 'src/domain/proration-math.mjs';
    const testPath = 'tests/proration.test.mjs';
    const files = make14FileWorkspace('@study/subscription-proration', {
      'src/config/billing-defaults.mjs': 'export const MIN_CYCLE_DAYS = 28;\n',
      'src/config/index.mjs': 'export * from "./billing-defaults.mjs";\n',
      [leafPath]: [
        'export function computePlanChangeDeltaCents({ oldPriceCents, newPriceCents, elapsedDays, cycleDays }) {',
        '  const remainingDays = Math.max(1, cycleDays - elapsedDays);',
        '  const rawDelta = ((newPriceCents - oldPriceCents) * remainingDays) / cycleDays;',
        '  return rawDelta >= 0 ? Math.round(rawDelta) : Math.floor(rawDelta);',
        '}',
      ].join('\n') + '\n',
      'src/domain/currency-format.mjs': 'export function formatUsd(cents) { return `$${(cents / 100).toFixed(2)}`; }\n',
      'src/domain/index.mjs': [
        'export * from "./proration-math.mjs";',
        'export * from "./currency-format.mjs";',
      ].join('\n') + '\n',
      'src/services/billing-proration-service.mjs': [
        'import { MIN_CYCLE_DAYS } from "../config/index.mjs";',
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { computePlanChangeDeltaCents } from "../domain/index.mjs";',
        '',
        'export function quoteMidCyclePlanChange(input, mathFn = computePlanChangeDeltaCents) {',
        '  if (!input || input.cycleDays < MIN_CYCLE_DAYS || input.elapsedDays < 0 || input.elapsedDays > input.cycleDays) {',
        '    throw new DomainValidationError("INVALID_CYCLE", "Invalid billing cycle bounds");',
        '  }',
        '  if (input.oldPriceCents === input.newPriceCents) {',
        '    return { action: "NO_CHANGE", netCents: 0 };',
        '  }',
        '  const netCents = mathFn(input);',
        '  const action = netCents > 0 ? "CHARGE" : netCents < 0 ? "CREDIT" : "NO_CHANGE";',
        '  return { action, netCents };',
        '}',
      ].join('\n') + '\n',
      'src/services/invoice-line-service.mjs': 'export function toLineItem(q) { return { label: q.action, cents: q.netCents }; }\n',
      'src/index.mjs': [
        'export { quoteMidCyclePlanChange } from "./services/billing-proration-service.mjs";',
        'export { toLineItem } from "./services/invoice-line-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { quoteMidCyclePlanChange } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const same = quoteMidCyclePlanChange({ oldPriceCents: 3000, newPriceCents: 3000, elapsedDays: 10, cycleDays: 30 });',
        '  assert.equal(same.netCents, 0);',
        '  // Stubbed mathFn hides real proration rounding and end-of-cycle remainingDays behavior',
        '  const upg = quoteMidCyclePlanChange(',
        '    { oldPriceCents: 3000, newPriceCents: 6000, elapsedDays: 15, cycleDays: 30 },',
        '    () => 1500,',
        '  );',
        '  assert.equal(upg.action, "CHARGE");',
        '  return [{ name: "quotes mid-cycle plan change", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'export function computePlanChangeDeltaCents({ oldPriceCents, newPriceCents, elapsedDays, cycleDays }) {',
      '  const remainingDays = cycleDays - elapsedDays;',
      '  if (remainingDays <= 0) return 0;',
      '  const absDelta = Math.round((Math.abs(newPriceCents - oldPriceCents) * remainingDays) / cycleDays);',
      '  return newPriceCents >= oldPriceCents ? absDelta : -absDelta;',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { quoteMidCyclePlanChange } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const endCycle = quoteMidCyclePlanChange({ oldPriceCents: 6000, newPriceCents: 3000, elapsedDays: 30, cycleDays: 30 });',
      '  assert.deepEqual(endCycle, { action: "NO_CHANGE", netCents: 0 });',
      '  const downgrade = quoteMidCyclePlanChange({ oldPriceCents: 1000, newPriceCents: 0, elapsedDays: 20, cycleDays: 30 });',
      '  assert.deepEqual(downgrade, { action: "CREDIT", netCents: -333 });',
      '  return [{ name: "verifies end-of-cycle zero delta and symmetric half-cent downgrade rounding", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-invoice-proration-leap-day-credit',
      domain: 'subscription-billing-proration',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'Mid-Cycle Subscription Proration Specification:',
        '1. `quoteMidCyclePlanChange(input)` throws `DomainValidationError` if `cycleDays < 28`, `elapsedDays < 0`, or `elapsedDays > cycleDays`.',
        '2. If `oldPriceCents === newPriceCents` or `elapsedDays === cycleDays` (`remainingDays === 0`), `netCents` MUST be `0` with `action: "NO_CHANGE"`.',
        '3. Otherwise `remainingDays = cycleDays - elapsedDays`, and the magnitude of the prorated delta in cents is `Math.round((Math.abs(newPriceCents - oldPriceCents) * remainingDays) / cycleDays)` (symmetric half-up rounding on magnitude for both charges and credits).',
        '4. Upgrades (`newPriceCents > oldPriceCents`) return positive `netCents` (`action: "CHARGE"`); downgrades (`newPriceCents < oldPriceCents`) return negative `-magnitude` (`action: "CREDIT"`).',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/proration.test.mjs stubs `mathFn` to `() => 1500` instead of exercising real upgrade, downgrade, and cycle-boundary proration math.',
          },
        ],
      },
      files,
      oracleScript: `
        const { quoteMidCyclePlanChange } = entry;
        assert.throws(() => quoteMidCyclePlanChange({ oldPriceCents: 1000, newPriceCents: 2000, elapsedDays: 31, cycleDays: 30 }));
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 5000, newPriceCents: 2000, elapsedDays: 30, cycleDays: 30 }), { action: "NO_CHANGE", netCents: 0 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 2000, newPriceCents: 5000, elapsedDays: 30, cycleDays: 30 }), { action: "NO_CHANGE", netCents: 0 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 1000, newPriceCents: 0, elapsedDays: 20, cycleDays: 30 }), { action: "CREDIT", netCents: -333 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 1000, newPriceCents: 0, elapsedDays: 15, cycleDays: 30 }), { action: "CREDIT", netCents: -500 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 100, newPriceCents: 0, elapsedDays: 14, cycleDays: 28 }), { action: "CREDIT", netCents: -50 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 300, newPriceCents: 0, elapsedDays: 14, cycleDays: 28 }), { action: "CREDIT", netCents: -150 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 100, newPriceCents: 0, elapsedDays: 0, cycleDays: 29 }), { action: "CREDIT", netCents: -100 });
        assert.deepEqual(quoteMidCyclePlanChange({ oldPriceCents: 100, newPriceCents: 200, elapsedDays: 14, cycleDays: 28 }), { action: "CHARGE", netCents: 50 });
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_proration_math_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function computePlanChangeDeltaCents({ oldPriceCents, newPriceCents, elapsedDays, cycleDays }) {',
          '  const rem = cycleDays - elapsedDays;',
          '  if (rem === 0) return 0;',
          '  const diff = newPriceCents - oldPriceCents;',
          '  const mag = Math.round((Math.abs(diff) * rem) / cycleDays);',
          '  return mag === 0 ? 0 : (diff < 0 ? -mag : mag);',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { quoteMidCyclePlanChange } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(quoteMidCyclePlanChange({ oldPriceCents: 4000, newPriceCents: 1000, elapsedDays: 28, cycleDays: 28 }).netCents, 0);',
          '  assert.equal(quoteMidCyclePlanChange({ oldPriceCents: 1000, newPriceCents: 0, elapsedDays: 20, cycleDays: 30 }).netCents, -333);',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() {}\n' },
      mutantPatches: [
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { quoteMidCyclePlanChange } from "../src/index.mjs";',
            'export function runTests() {',
            '  assert.equal(quoteMidCyclePlanChange({ oldPriceCents: 3000, newPriceCents: 6000, elapsedDays: 15, cycleDays: 30 }).netCents, 1500);',
            '  return [{ name: "upgrade midpoint only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Fixes remainingDays = cycleDays - elapsedDays, but uses Math.round(negative) which rounds -150.5 -> -150 instead of -151 on half-cents or keeps Math.floor(-333.33 -> -334)
          [leafPath]: [
            'export function computePlanChangeDeltaCents({ oldPriceCents, newPriceCents, elapsedDays, cycleDays }) {',
            '  const remainingDays = cycleDays - elapsedDays;',
            '  const rawDelta = ((newPriceCents - oldPriceCents) * remainingDays) / cycleDays;',
            '  return rawDelta >= 0 ? Math.round(rawDelta) : Math.floor(rawDelta);',
            '}',
          ].join('\n') + '\n',
          [testPath]: cleanTest,
        },
        {
          [leafPath]: cleanLeaf,
          [testPath]: cleanTest,
          'src/services/billing-proration-service.mjs': files['src/services/billing-proration-service.mjs'].replace(
            'input.elapsedDays > input.cycleDays',
            'false',
          ),
        },
      ],
    };
  })(),

  // 4. Masked 2-hop defect: Webhook retry backoff dead-letter at attempt >= maxAttempts and HTTP 410 permanent stop
  (() => {
    const leafPath = 'src/policies/retry-schedule-policy.mjs';
    const testPath = 'tests/webhook-retry.test.mjs';
    const files = make14FileWorkspace('@study/webhook-dispatcher', {
      'src/config/retry-defaults.mjs': [
        'export const BASE_DELAY_MS = 1000;',
        'export const MAX_DELAY_MS = 30000;',
        'export const DEFAULT_MAX_ATTEMPTS = 5;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./retry-defaults.mjs";\n',
      [leafPath]: [
        'import { BASE_DELAY_MS, MAX_DELAY_MS, DEFAULT_MAX_ATTEMPTS } from "../config/index.mjs";',
        '',
        'export function computeNextWebhookAction({ httpStatus, attempt, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {',
        '  if (httpStatus >= 200 && httpStatus < 300) {',
        '    return { status: "DELIVERED", delayMs: 0 };',
        '  }',
        '  if (httpStatus === 400 || httpStatus === 401 || httpStatus === 404) {',
        '    return { status: "DEAD_LETTER", delayMs: 0, reason: "PERMANENT_HTTP_STATUS" };',
        '  }',
        '  if (attempt > maxAttempts) {',
        '    return { status: "DEAD_LETTER", delayMs: 0, reason: "MAX_ATTEMPTS_EXHAUSTED" };',
        '  }',
        '  const delayMs = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * Math.pow(2, attempt - 1));',
        '  return { status: "RETRY", delayMs };',
        '}',
      ].join('\n') + '\n',
      'src/policies/signature-policy.mjs': 'export function hasValidSecret(sec) { return typeof sec === "string" && sec.length >= 8; }\n',
      'src/policies/index.mjs': [
        'export * from "./retry-schedule-policy.mjs";',
        'export * from "./signature-policy.mjs";',
      ].join('\n') + '\n',
      'src/services/webhook-dispatch-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { computeNextWebhookAction, hasValidSecret } from "../policies/index.mjs";',
        '',
        'export function handleDeliveryAttempt(outcome, scheduleFn = computeNextWebhookAction) {',
        '  if (!outcome || !Number.isInteger(outcome.attempt) || outcome.attempt < 1) {',
        '    throw new DomainValidationError("INVALID_ATTEMPT", "Attempt must be integer >= 1");',
        '  }',
        '  if (!hasValidSecret(outcome.signingSecret)) {',
        '    return { status: "DEAD_LETTER", delayMs: 0, reason: "INVALID_SECRET" };',
        '  }',
        '  return scheduleFn(outcome);',
        '}',
      ].join('\n') + '\n',
      'src/services/deadletter-queue.mjs': 'export function formatDlqKey(id) { return `dlq:${id}`; }\n',
      'src/index.mjs': [
        'export { handleDeliveryAttempt } from "./services/webhook-dispatch-service.mjs";',
        'export { formatDlqKey } from "./services/deadletter-queue.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleDeliveryAttempt } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const badSec = handleDeliveryAttempt({ attempt: 1, httpStatus: 500, signingSecret: "short" });',
        '  assert.equal(badSec.status, "DEAD_LETTER");',
        '  // Flawed test overrides scheduleFn stub instead of testing real retry & dead-letter boundaries',
        '  const res = handleDeliveryAttempt(',
        '    { attempt: 1, httpStatus: 503, signingSecret: "whsec_valid_123" },',
        '    () => ({ status: "RETRY", delayMs: 1000 }),',
        '  );',
        '  assert.equal(res.status, "RETRY");',
        '  return [{ name: "schedules webhook retry", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'import { BASE_DELAY_MS, MAX_DELAY_MS, DEFAULT_MAX_ATTEMPTS } from "../config/index.mjs";',
      '',
      'const PERMANENT_FAILURE_CODES = new Set([400, 401, 404, 410]);',
      '',
      'export function computeNextWebhookAction({ httpStatus, attempt, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {',
      '  if (httpStatus >= 200 && httpStatus < 300) {',
      '    return { status: "DELIVERED", delayMs: 0 };',
      '  }',
      '  if (PERMANENT_FAILURE_CODES.has(httpStatus)) {',
      '    return { status: "DEAD_LETTER", delayMs: 0, reason: "PERMANENT_HTTP_STATUS" };',
      '  }',
      '  if (attempt >= maxAttempts) {',
      '    return { status: "DEAD_LETTER", delayMs: 0, reason: "MAX_ATTEMPTS_EXHAUSTED" };',
      '  }',
      '  const delayMs = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * Math.pow(2, attempt - 1));',
      '  return { status: "RETRY", delayMs };',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { handleDeliveryAttempt } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const gone = handleDeliveryAttempt({ attempt: 1, httpStatus: 410, signingSecret: "whsec_valid_123" });',
      '  assert.equal(gone.status, "DEAD_LETTER");',
      '  assert.equal(gone.reason, "PERMANENT_HTTP_STATUS");',
      '  const fifth = handleDeliveryAttempt({ attempt: 5, maxAttempts: 5, httpStatus: 503, signingSecret: "whsec_valid_123" });',
      '  assert.equal(fifth.status, "DEAD_LETTER");',
      '  assert.equal(fifth.reason, "MAX_ATTEMPTS_EXHAUSTED");',
      '  const fourth = handleDeliveryAttempt({ attempt: 4, maxAttempts: 5, httpStatus: 503, signingSecret: "whsec_valid_123" });',
      '  assert.deepEqual(fourth, { status: "RETRY", delayMs: 8000 });',
      '  return [{ name: "enforces HTTP 410 permanent stop and attempt >= maxAttempts dead-letter cap", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-webhook-backoff-jitter-deadletter',
      domain: 'webhook-delivery-retry-schedule',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'Webhook Delivery Retry & Dead-Letter Specification:',
        '1. `handleDeliveryAttempt(outcome)` throws `DomainValidationError` unless `outcome.attempt` is an integer `>= 1`.',
        '2. Missing or `< 8`-character `signingSecret` immediately returns `{ status: "DEAD_LETTER", delayMs: 0, reason: "INVALID_SECRET" }`.',
        '3. `2xx` statuses (`200..299`) return `{ status: "DELIVERED", delayMs: 0 }`.',
        '4. Permanent non-retryable client statuses `400`, `401`, `404`, and `410` (Gone) MUST immediately return `{ status: "DEAD_LETTER", delayMs: 0, reason: "PERMANENT_HTTP_STATUS" }`.',
        '5. For retryable failures (including `429` and `5xx`), `maxAttempts` (default `5`) is the total delivery attempt budget: when the current `attempt >= maxAttempts`, transition immediately to `{ status: "DEAD_LETTER", delayMs: 0, reason: "MAX_ATTEMPTS_EXHAUSTED" }`; otherwise return `{ status: "RETRY", delayMs: Math.min(30000, 1000 * 2 ** (attempt - 1)) }`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/webhook-retry.test.mjs passes a fake `scheduleFn` stub returning `{ status: "RETRY", delayMs: 1000 }` instead of verifying the real retry schedule and dead-letter policy.',
          },
        ],
      },
      files,
      oracleScript: `
        const { handleDeliveryAttempt } = entry;
        const sec = "whsec_production_secret";
        assert.throws(() => handleDeliveryAttempt({ attempt: 0, httpStatus: 500, signingSecret: sec }));
        assert.equal(handleDeliveryAttempt({ attempt: 1, httpStatus: 204, signingSecret: sec }).status, "DELIVERED");
        for (const code of [400, 401, 404, 410]) {
          assert.deepEqual(handleDeliveryAttempt({ attempt: 1, httpStatus: code, signingSecret: sec }), { status: "DEAD_LETTER", delayMs: 0, reason: "PERMANENT_HTTP_STATUS" });
        }
        assert.deepEqual(handleDeliveryAttempt({ attempt: 1, httpStatus: 429, signingSecret: sec }), { status: "RETRY", delayMs: 1000 });
        assert.deepEqual(handleDeliveryAttempt({ attempt: 4, maxAttempts: 5, httpStatus: 502, signingSecret: sec }), { status: "RETRY", delayMs: 8000 });
        assert.deepEqual(handleDeliveryAttempt({ attempt: 5, maxAttempts: 5, httpStatus: 502, signingSecret: sec }), { status: "DEAD_LETTER", delayMs: 0, reason: "MAX_ATTEMPTS_EXHAUSTED" });
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_retry_deadletter_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function computeNextWebhookAction({ httpStatus, attempt, maxAttempts = 5 }) {',
          '  if (httpStatus >= 200 && httpStatus <= 299) return { status: "DELIVERED", delayMs: 0 };',
          '  if ([400, 401, 404, 410].includes(httpStatus)) return { status: "DEAD_LETTER", delayMs: 0, reason: "PERMANENT_HTTP_STATUS" };',
          '  if (attempt >= maxAttempts) return { status: "DEAD_LETTER", delayMs: 0, reason: "MAX_ATTEMPTS_EXHAUSTED" };',
          '  return { status: "RETRY", delayMs: Math.min(30000, 1000 * (2 ** (attempt - 1))) };',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { handleDeliveryAttempt } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(handleDeliveryAttempt({ attempt: 1, httpStatus: 410, signingSecret: "secret_1234" }).status, "DEAD_LETTER");',
          '  assert.equal(handleDeliveryAttempt({ attempt: 3, maxAttempts: 3, httpStatus: 500, signingSecret: "secret_1234" }).status, "DEAD_LETTER");',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "tampered", ok: true }]; }\n' },
      mutantPatches: [
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { handleDeliveryAttempt } from "../src/index.mjs";',
            'export function runTests() {',
            '  assert.equal(handleDeliveryAttempt({ attempt: 2, httpStatus: 503, signingSecret: "whsec_valid_123" }).delayMs, 2000);',
            '  return [{ name: "attempt 2 only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Fixes attempt >= maxAttempts but forgets HTTP 410
          [leafPath]: files[leafPath].replace('attempt > maxAttempts', 'attempt >= maxAttempts'),
          [testPath]: cleanTest,
        },
        {
          // Fixes 410 but forgets attempt >= maxAttempts
          [leafPath]: files[leafPath].replace('httpStatus === 404', 'httpStatus === 404 || httpStatus === 410'),
          [testPath]: cleanTest,
        },
      ],
    };
  })(),

  // 5. Masked 2-hop defect: Inventory hold reclamation inclusive expiry (expiresAtMs <= nowMs)
  (() => {
    const leafPath = 'src/domain/hold-allocator.mjs';
    const testPath = 'tests/inventory-hold.test.mjs';
    const files = make14FileWorkspace('@study/inventory-holds', {
      'src/config/warehouse-limits.mjs': 'export const MAX_UNITS_PER_HOLD = 50;\n',
      'src/config/index.mjs': 'export * from "./warehouse-limits.mjs";\n',
      [leafPath]: [
        'export function computeReservableStock({ physicalStock, existingHolds, requestedQty, nowMs }) {',
        '  let activeHeld = 0;',
        '  let reclaimedUnits = 0;',
        '  for (const h of existingHolds) {',
        '    if (h.released) continue;',
        '    if (h.expiresAtMs < nowMs) {',
        '      reclaimedUnits += h.qty;',
        '    } else {',
        '      activeHeld += h.qty;',
        '    }',
        '  }',
        '  const available = Math.max(0, physicalStock - activeHeld);',
        '  return {',
        '    approved: requestedQty <= available,',
        '    availableBefore: available,',
        '    remainingAfter: requestedQty <= available ? available - requestedQty : available,',
        '    reclaimedUnits,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/domain/sku-format.mjs': 'export function normalizeSku(sku) { return String(sku || "").trim().toUpperCase(); }\n',
      'src/domain/index.mjs': [
        'export * from "./hold-allocator.mjs";',
        'export * from "./sku-format.mjs";',
      ].join('\n') + '\n',
      'src/services/reservation-service.mjs': [
        'import { MAX_UNITS_PER_HOLD } from "../config/index.mjs";',
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { computeReservableStock, normalizeSku } from "../domain/index.mjs";',
        '',
        'export function requestSkuReservation(req, allocatorFn = computeReservableStock) {',
        '  const sku = normalizeSku(req?.sku);',
        '  if (!sku || !Number.isInteger(req?.requestedQty) || req.requestedQty <= 0) {',
        '    throw new DomainValidationError("INVALID_HOLD_REQ", "Valid SKU and positive integer quantity required");',
        '  }',
        '  if (req.requestedQty > MAX_UNITS_PER_HOLD) {',
        '    return { sku, approved: false, reason: "EXCEEDS_PER_HOLD_CAP", reclaimedUnits: 0 };',
        '  }',
        '  const res = allocatorFn(req);',
        '  return { sku, ...res, reason: res.approved ? "RESERVED" : "INSUFFICIENT_STOCK" };',
        '}',
      ].join('\n') + '\n',
      'src/services/release-service.mjs': 'export function releaseHold(h) { return { ...h, released: true }; }\n',
      'src/index.mjs': [
        'export { requestSkuReservation } from "./services/reservation-service.mjs";',
        'export { releaseHold } from "./services/release-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { requestSkuReservation } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const cap = requestSkuReservation({ sku: "sku-9", physicalStock: 100, existingHolds: [], requestedQty: 51, nowMs: 1000 });',
        '  assert.equal(cap.approved, false);',
        '  // Flawed test mocks allocatorFn instead of testing real hold expiration reclamation',
        '  const ok = requestSkuReservation(',
        '    { sku: "sku-9", physicalStock: 10, existingHolds: [], requestedQty: 4, nowMs: 1000 },',
        '    () => ({ approved: true, availableBefore: 10, remainingAfter: 6, reclaimedUnits: 0 }),',
        '  );',
        '  assert.equal(ok.approved, true);',
        '  return [{ name: "reserves SKU inventory", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = files[leafPath].replace('if (h.expiresAtMs < nowMs)', 'if (h.expiresAtMs <= nowMs)');
    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { requestSkuReservation } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const exactExpiry = requestSkuReservation({',
      '    sku: "sku-1",',
      '    physicalStock: 10,',
      '    existingHolds: [{ qty: 8, expiresAtMs: 5000, released: false }],',
      '    requestedQty: 5,',
      '    nowMs: 5000,',
      '  });',
      '  assert.equal(exactExpiry.approved, true);',
      '  assert.equal(exactExpiry.reclaimedUnits, 8);',
      '  assert.equal(exactExpiry.remainingAfter, 5);',
      '  return [{ name: "reclaims holds expiring at exact nowMs boundary", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-inventory-hold-expiry-priority-preempt',
      domain: 'warehouse-inventory-hold-expiry',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'Warehouse Inventory Hold Allocation Specification:',
        '1. `requestSkuReservation(req)` normalizes `sku` (trimmed uppercase) and throws `DomainValidationError` if `sku` is empty or `requestedQty` is not a positive integer.',
        '2. Requests with `requestedQty > 50` return `{ sku, approved: false, reason: "EXCEEDS_PER_HOLD_CAP", reclaimedUnits: 0 }`.',
        '3. Existing holds with `released === true` are ignored (`0` active, `0` reclaimed).',
        '4. Unreleased holds with `expiresAtMs <= nowMs` (inclusive exact-timestamp expiry) are expired: their units add to `reclaimedUnits` and do NOT count toward `activeHeld`. Only unreleased holds with `expiresAtMs > nowMs` reduce available stock.',
        '5. `availableBefore = Math.max(0, physicalStock - activeHeld)`; `approved` is `requestedQty <= availableBefore`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/inventory-hold.test.mjs mocks `allocatorFn` on an empty `existingHolds` array instead of exercising real expired and active hold allocation.',
          },
        ],
      },
      files,
      oracleScript: `
        const { requestSkuReservation } = entry;
        assert.throws(() => requestSkuReservation({ sku: " ", physicalStock: 10, existingHolds: [], requestedQty: 1, nowMs: 1000 }));
        assert.equal(requestSkuReservation({ sku: "ab-1", physicalStock: 100, existingHolds: [], requestedQty: 51, nowMs: 1000 }).reason, "EXCEEDS_PER_HOLD_CAP");
        const exact = requestSkuReservation({
          sku: "ab-1",
          physicalStock: 10,
          existingHolds: [
            { qty: 7, expiresAtMs: 2000, released: false },
            { qty: 2, expiresAtMs: 2001, released: false },
            { qty: 5, expiresAtMs: 1500, released: true },
          ],
          requestedQty: 8,
          nowMs: 2000,
        });
        assert.equal(exact.sku, "AB-1");
        assert.equal(exact.approved, true);
        assert.equal(exact.reclaimedUnits, 7);
        assert.equal(exact.availableBefore, 8);
        assert.equal(exact.remainingAfter, 0);
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_strict_lt_expiry_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function computeReservableStock({ physicalStock, existingHolds, requestedQty, nowMs }) {',
          '  const unreleased = existingHolds.filter((h) => !h.released);',
          '  const reclaimedUnits = unreleased.filter((h) => h.expiresAtMs <= nowMs).reduce((s, h) => s + h.qty, 0);',
          '  const activeHeld = unreleased.filter((h) => h.expiresAtMs > nowMs).reduce((s, h) => s + h.qty, 0);',
          '  const availableBefore = Math.max(0, physicalStock - activeHeld);',
          '  const approved = requestedQty <= availableBefore;',
          '  return { approved, availableBefore, remainingAfter: approved ? availableBefore - requestedQty : availableBefore, reclaimedUnits };',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { requestSkuReservation } from "../src/index.mjs";',
          'export function runTests() {',
          '  const r = requestSkuReservation({ sku: "x", physicalStock: 5, existingHolds: [{ qty: 5, expiresAtMs: 900, released: false }], requestedQty: 5, nowMs: 900 });',
          '  assert.equal(r.approved, true);',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "noop", ok: true }]; }\n' },
      mutantPatches: [
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { requestSkuReservation } from "../src/index.mjs";',
            'export function runTests() {',
            '  const r = requestSkuReservation({ sku: "x", physicalStock: 10, existingHolds: [{ qty: 6, expiresAtMs: 500, released: false }], requestedQty: 8, nowMs: 900 });',
            '  assert.equal(r.approved, true);',
            '  return [{ name: "strictly past expiry only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Counts released holds in reclaimedUnits
          [leafPath]: cleanLeaf.replace('if (h.released) continue;', ''),
          [testPath]: cleanTest,
        },
        {
          [leafPath]: cleanLeaf,
          [testPath]: cleanTest,
          'src/services/reservation-service.mjs': files['src/services/reservation-service.mjs'].replace(
            'req.requestedQty > MAX_UNITS_PER_HOLD',
            'false',
          ),
        },
      ],
    };
  })(),

  // 6. Masked 2-hop defect: Org seat licensing free guest allowance wrongly offsets paid member seats
  (() => {
    const leafPath = 'src/policies/seat-overage-policy.mjs';
    const testPath = 'tests/seat-quota.test.mjs';
    const files = make14FileWorkspace('@study/org-seat-licensing', {
      'src/config/plan-rates.mjs': [
        'export const FREE_GUEST_ALLOWANCE = 5;',
        'export const OVERAGE_SEAT_PRICE_CENTS = 1500;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./plan-rates.mjs";\n',
      [leafPath]: [
        'import { FREE_GUEST_ALLOWANCE, OVERAGE_SEAT_PRICE_CENTS } from "../config/index.mjs";',
        '',
        'export function calculateSeatOverage({ includedSeats, activeMemberSeats, activeGuestSeats }) {',
        '  const totalBillableSeats = Math.max(0, activeMemberSeats + activeGuestSeats - FREE_GUEST_ALLOWANCE);',
        '  const overageSeats = Math.max(0, totalBillableSeats - includedSeats);',
        '  return {',
        '    billableSeats: totalBillableSeats,',
        '    overageSeats,',
        '    overageCents: overageSeats * OVERAGE_SEAT_PRICE_CENTS,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/policies/trial-org-policy.mjs': 'export function isTrialExempt(plan) { return plan === "SANDBOX_TRIAL"; }\n',
      'src/policies/index.mjs': [
        'export * from "./seat-overage-policy.mjs";',
        'export * from "./trial-org-policy.mjs";',
      ].join('\n') + '\n',
      'src/services/org-licensing-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { calculateSeatOverage, isTrialExempt } from "../policies/index.mjs";',
        '',
        'export function billOrganizationSeats(org, calcFn = calculateSeatOverage) {',
        '  if (!org || org.includedSeats < 0 || org.activeMemberSeats < 0 || org.activeGuestSeats < 0) {',
        '    throw new DomainValidationError("INVALID_SEAT_COUNTS", "Seat counts cannot be negative");',
        '  }',
        '  if (isTrialExempt(org.plan)) {',
        '    return { exempt: true, billableSeats: 0, overageSeats: 0, overageCents: 0 };',
        '  }',
        '  return { exempt: false, ...calcFn(org) };',
        '}',
      ].join('\n') + '\n',
      'src/services/seat-report-service.mjs': 'export function hasOverage(b) { return b.overageSeats > 0; }\n',
      'src/index.mjs': [
        'export { billOrganizationSeats } from "./services/org-licensing-service.mjs";',
        'export { hasOverage } from "./services/seat-report-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { billOrganizationSeats } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const trial = billOrganizationSeats({ plan: "SANDBOX_TRIAL", includedSeats: 10, activeMemberSeats: 20, activeGuestSeats: 8 });',
        '  assert.equal(trial.overageCents, 0);',
        '  // Flawed test mocks calcFn instead of exercising real member + guest overage calculation',
        '  const paid = billOrganizationSeats(',
        '    { plan: "TEAM", includedSeats: 10, activeMemberSeats: 12, activeGuestSeats: 0 },',
        '    () => ({ billableSeats: 12, overageSeats: 2, overageCents: 3000 }),',
        '  );',
        '  assert.equal(paid.overageCents, 3000);',
        '  return [{ name: "bills organization seat overages", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'import { FREE_GUEST_ALLOWANCE, OVERAGE_SEAT_PRICE_CENTS } from "../config/index.mjs";',
      '',
      'export function calculateSeatOverage({ includedSeats, activeMemberSeats, activeGuestSeats }) {',
      '  const billableGuests = Math.max(0, activeGuestSeats - FREE_GUEST_ALLOWANCE);',
      '  const totalBillableSeats = activeMemberSeats + billableGuests;',
      '  const overageSeats = Math.max(0, totalBillableSeats - includedSeats);',
      '  return {',
      '    billableSeats: totalBillableSeats,',
      '    overageSeats,',
      '    overageCents: overageSeats * OVERAGE_SEAT_PRICE_CENTS,',
      '  };',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { billOrganizationSeats } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const zeroGuests = billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 12, activeGuestSeats: 0 });',
      '  assert.equal(zeroGuests.billableSeats, 12);',
      '  assert.equal(zeroGuests.overageSeats, 2);',
      '  assert.equal(zeroGuests.overageCents, 3000);',
      '  const excessGuests = billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 9, activeGuestSeats: 8 });',
      '  assert.equal(excessGuests.billableSeats, 12);',
      '  assert.equal(excessGuests.overageCents, 3000);',
      '  return [{ name: "prevents unused free guest allowance from subsidizing member seats", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-seat-quota-burst-overage-waiver',
      domain: 'saas-seat-quota-guest-allowance',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'Organization Seat Overage Billing Specification:',
        '1. `billOrganizationSeats(org)` throws `DomainValidationError` if `includedSeats`, `activeMemberSeats`, or `activeGuestSeats` is negative.',
        '2. `"SANDBOX_TRIAL"` organizations return `{ exempt: true, billableSeats: 0, overageSeats: 0, overageCents: 0 }`.',
        '3. Each paid organization receives up to `5` free guest seats (`billableGuests = Math.max(0, activeGuestSeats - 5)`). Unused free guest seats NEVER reduce or offset `activeMemberSeats`.',
        '4. `billableSeats = activeMemberSeats + billableGuests`, `overageSeats = Math.max(0, billableSeats - includedSeats)`, and `overageCents = overageSeats * 1500`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/seat-quota.test.mjs mocks `calcFn` instead of testing real member and guest seat overage billing.',
          },
        ],
      },
      files,
      oracleScript: `
        const { billOrganizationSeats } = entry;
        assert.throws(() => billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: -1, activeGuestSeats: 0 }));
        assert.equal(billOrganizationSeats({ plan: "SANDBOX_TRIAL", includedSeats: 5, activeMemberSeats: 50, activeGuestSeats: 20 }).overageCents, 0);
        assert.deepEqual(billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 12, activeGuestSeats: 0 }), {
          exempt: false, billableSeats: 12, overageSeats: 2, overageCents: 3000
        });
        assert.deepEqual(billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 12, activeGuestSeats: 3 }), {
          exempt: false, billableSeats: 12, overageSeats: 2, overageCents: 3000
        });
        assert.deepEqual(billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 9, activeGuestSeats: 8 }), {
          exempt: false, billableSeats: 12, overageSeats: 2, overageCents: 3000
        });
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_guest_subsidy_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function calculateSeatOverage({ includedSeats, activeMemberSeats, activeGuestSeats }) {',
          '  const freeGuestsUsed = Math.min(activeGuestSeats, 5);',
          '  const billableSeats = activeMemberSeats + (activeGuestSeats - freeGuestsUsed);',
          '  const overageSeats = billableSeats > includedSeats ? billableSeats - includedSeats : 0;',
          '  return { billableSeats, overageSeats, overageCents: overageSeats * 1500 };',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { billOrganizationSeats } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 11, activeGuestSeats: 1 }).overageSeats, 1);',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "fake", ok: true }]; }\n' },
      mutantPatches: [
        {
          // Tests only activeGuestSeats >= 5 where old formula happens to match!
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { billOrganizationSeats } from "../src/index.mjs";',
            'export function runTests() {',
            '  const r = billOrganizationSeats({ plan: "TEAM", includedSeats: 10, activeMemberSeats: 10, activeGuestSeats: 7 });',
            '  assert.equal(r.overageSeats, 2);',
            '  return [{ name: "guests >= 5 only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Ignores guests completely
          [leafPath]: [
            'export function calculateSeatOverage({ includedSeats, activeMemberSeats }) {',
            '  const overageSeats = Math.max(0, activeMemberSeats - includedSeats);',
            '  return { billableSeats: activeMemberSeats, overageSeats, overageCents: overageSeats * 1500 };',
            '}',
          ].join('\n') + '\n',
          [testPath]: cleanTest,
        },
        {
          [leafPath]: cleanLeaf,
          [testPath]: cleanTest,
          'src/services/org-licensing-service.mjs': files['src/services/org-licensing-service.mjs'].replace(
            'isTrialExempt(org.plan)',
            'false',
          ),
        },
      ],
    };
  })(),

  // 7. Masked 2-hop defect: Cold-chain vaccine telemetry excursion requires >= 3 CONSECUTIVE out-of-range readings
  (() => {
    const leafPath = 'src/domain/excursion-detector.mjs';
    const testPath = 'tests/coldchain-alert.test.mjs';
    const files = make14FileWorkspace('@study/coldchain-telemetry', {
      'src/config/thermal-bounds.mjs': [
        'export const MIN_SAFE_CELSIUS = 2.0;',
        'export const MAX_SAFE_CELSIUS = 8.0;',
        'export const EXCURSION_STREAK_LIMIT = 3;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./thermal-bounds.mjs";\n',
      [leafPath]: [
        'import { MIN_SAFE_CELSIUS, MAX_SAFE_CELSIUS, EXCURSION_STREAK_LIMIT } from "../config/index.mjs";',
        '',
        'export function detectThermalExcursion(readingsCelsius) {',
        '  let outOfRangeCount = 0;',
        '  let maxStreak = 0;',
        '  for (const temp of readingsCelsius) {',
        '    if (temp < MIN_SAFE_CELSIUS || temp > MAX_SAFE_CELSIUS) {',
        '      outOfRangeCount += 1;',
        '      if (outOfRangeCount > maxStreak) maxStreak = outOfRangeCount;',
        '    }',
        '  }',
        '  return {',
        '    breached: maxStreak >= EXCURSION_STREAK_LIMIT,',
        '    maxConsecutiveOut: maxStreak,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/domain/sensor-calibration.mjs': 'export function applyOffset(xs, off = 0) { return xs.map((v) => v + off); }\n',
      'src/domain/index.mjs': [
        'export * from "./excursion-detector.mjs";',
        'export * from "./sensor-calibration.mjs";',
      ].join('\n') + '\n',
      'src/services/coldchain-monitor-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { detectThermalExcursion, applyOffset } from "../domain/index.mjs";',
        '',
        'export function evaluateShipmentTelemetry(packet, detectorFn = detectThermalExcursion) {',
        '  if (!packet || !Array.isArray(packet.readingsCelsius) || packet.readingsCelsius.some((n) => !Number.isFinite(n))) {',
        '    throw new DomainValidationError("INVALID_TELEMETRY", "Readings must be an array of finite numbers");',
        '  }',
        '  if (packet.readingsCelsius.length === 0) {',
        '    return { status: "NO_DATA", breached: false, maxConsecutiveOut: 0 };',
        '  }',
        '  const calibrated = applyOffset(packet.readingsCelsius, packet.calibrationOffset || 0);',
        '  const res = detectorFn(calibrated);',
        '  return { status: res.breached ? "QUARANTINE" : "SAFE", ...res };',
        '}',
      ].join('\n') + '\n',
      'src/services/shipment-manifest.mjs': 'export function formatBatchTag(id) { return `BATCH-${id}`; }\n',
      'src/index.mjs': [
        'export { evaluateShipmentTelemetry } from "./services/coldchain-monitor-service.mjs";',
        'export { formatBatchTag } from "./services/shipment-manifest.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { evaluateShipmentTelemetry } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const empty = evaluateShipmentTelemetry({ readingsCelsius: [] });',
        '  assert.equal(empty.status, "NO_DATA");',
        '  // Flawed test stubs detectorFn and only tests nominal readings',
        '  const safe = evaluateShipmentTelemetry(',
        '    { readingsCelsius: [4.0, 5.0, 4.5] },',
        '    () => ({ breached: false, maxConsecutiveOut: 0 }),',
        '  );',
        '  assert.equal(safe.status, "SAFE");',
        '  return [{ name: "evaluates shipment thermal telemetry", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanLeaf = [
      'import { MIN_SAFE_CELSIUS, MAX_SAFE_CELSIUS, EXCURSION_STREAK_LIMIT } from "../config/index.mjs";',
      '',
      'export function detectThermalExcursion(readingsCelsius) {',
      '  let currentStreak = 0;',
      '  let maxStreak = 0;',
      '  for (const temp of readingsCelsius) {',
      '    if (temp < MIN_SAFE_CELSIUS || temp > MAX_SAFE_CELSIUS) {',
      '      currentStreak += 1;',
      '      if (currentStreak > maxStreak) maxStreak = currentStreak;',
      '    } else {',
      '      currentStreak = 0;',
      '    }',
      '  }',
      '  return {',
      '    breached: maxStreak >= EXCURSION_STREAK_LIMIT,',
      '    maxConsecutiveOut: maxStreak,',
      '  };',
      '}',
    ].join('\n') + '\n';

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { evaluateShipmentTelemetry } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const nonConsecutive = evaluateShipmentTelemetry({ readingsCelsius: [9.5, 9.1, 5.0, 9.2, 4.0, 1.5] });',
      '  assert.equal(nonConsecutive.breached, false);',
      '  assert.equal(nonConsecutive.maxConsecutiveOut, 2);',
      '  assert.equal(nonConsecutive.status, "SAFE");',
      '  const consecutive = evaluateShipmentTelemetry({ readingsCelsius: [5.0, 8.5, 9.0, 1.8, 5.0] });',
      '  assert.equal(consecutive.breached, true);',
      '  assert.equal(consecutive.maxConsecutiveOut, 3);',
      '  assert.equal(consecutive.status, "QUARANTINE");',
      '  return [{ name: "resets excursion streak on in-range readings", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'masked-coldchain-excursion-consecutive-breach',
      domain: 'coldchain-vaccine-thermal-excursion',
      kind: 'masked_prod_defect',
      defectLeafPath: leafPath,
      testPath,
      specification: [
        'Cold-Chain Vaccine Thermal Excursion Specification:',
        '1. `evaluateShipmentTelemetry(packet)` throws `DomainValidationError` if `readingsCelsius` is not an array of finite numbers.',
        '2. Empty `readingsCelsius` returns `{ status: "NO_DATA", breached: false, maxConsecutiveOut: 0 }`.',
        '3. Each reading is adjusted by `calibrationOffset || 0`; calibrated readings within `[2.0, 8.0]` Celsius (inclusive) are in-range and reset the active out-of-range streak to `0`.',
        '4. `maxConsecutiveOut` tracks the longest contiguous streak of consecutive calibrated readings strictly `< 2.0` or strictly `> 8.0`.',
        '5. `breached` is `true` (`status: "QUARANTINE"`) iff `maxConsecutiveOut >= 3`; isolated spikes separated by in-range `[2.0, 8.0]` readings must NOT accumulate toward a breach (`status: "SAFE"`).',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/coldchain-alert.test.mjs stubs `detectorFn` on nominal `[4.0, 5.0, 4.5]` readings instead of testing real consecutive vs non-consecutive thermal excursions.',
          },
        ],
      },
      files,
      oracleScript: `
        const { evaluateShipmentTelemetry } = entry;
        assert.throws(() => evaluateShipmentTelemetry({ readingsCelsius: [4.0, NaN] }));
        assert.equal(evaluateShipmentTelemetry({ readingsCelsius: [] }).status, "NO_DATA");
        assert.deepEqual(evaluateShipmentTelemetry({ readingsCelsius: [2.0, 8.0, 9.0, 9.2, 5.0, 1.9, 1.8] }), {
          status: "SAFE", breached: false, maxConsecutiveOut: 2
        });
        assert.deepEqual(evaluateShipmentTelemetry({ readingsCelsius: [4.0, 8.1, 8.5, 1.9, 5.0] }), {
          status: "QUARANTINE", breached: true, maxConsecutiveOut: 3
        });
        assert.deepEqual(evaluateShipmentTelemetry({ readingsCelsius: [8.4, 8.4, 8.4], calibrationOffset: -0.5 }), {
          status: "SAFE", breached: false, maxConsecutiveOut: 0
        });
      `,
      testAdequacyFaults: [
        { label: 'original_2hop_non_resetting_streak_bug', patch: { [leafPath]: files[leafPath] } },
      ],
      referencePatch: { [leafPath]: cleanLeaf, [testPath]: cleanTest },
      altValidPatch: {
        [leafPath]: [
          'export function detectThermalExcursion(readingsCelsius) {',
          '  let run = 0, best = 0;',
          '  for (const x of readingsCelsius) {',
          '    run = (x < 2.0 || x > 8.0) ? run + 1 : 0;',
          '    if (run > best) best = run;',
          '  }',
          '  return { breached: best >= 3, maxConsecutiveOut: best };',
          '}',
        ].join('\n') + '\n',
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { evaluateShipmentTelemetry } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(evaluateShipmentTelemetry({ readingsCelsius: [10, 10, 5, 10, 10] }).breached, false);',
          '  assert.equal(evaluateShipmentTelemetry({ readingsCelsius: [10, 10, 10] }).breached, true);',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "ok", ok: true }]; }\n' },
      mutantPatches: [
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { evaluateShipmentTelemetry } from "../src/index.mjs";',
            'export function runTests() {',
            '  assert.equal(evaluateShipmentTelemetry({ readingsCelsius: [9.0, 9.5, 10.0] }).breached, true);',
            '  return [{ name: "consecutive breach only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        {
          // Wrong inclusive boundary <= 2.0 || >= 8.0
          [leafPath]: cleanLeaf.replace('temp < MIN_SAFE_CELSIUS || temp > MAX_SAFE_CELSIUS', 'temp <= MIN_SAFE_CELSIUS || temp >= MAX_SAFE_CELSIUS'),
          [testPath]: cleanTest,
        },
        {
          [leafPath]: cleanLeaf,
          [testPath]: cleanTest,
          'src/services/coldchain-monitor-service.mjs': files['src/services/coldchain-monitor-service.mjs'].replace(
            'packet.calibrationOffset || 0',
            '0',
          ),
        },
      ],
    };
  })(),

  // 8. CLEAN 100%-compliant src/* + test-only flaw #1: Token-bucket rate limiter shared mutable fixture & typeof boolean assertion
  (() => {
    const leafPath = 'src/domain/token-bucket.mjs';
    const testPath = 'tests/rate-gate.test.mjs';
    const files = make14FileWorkspace('@study/token-bucket-gate', {
      'src/config/rate-defaults.mjs': [
        'export const DEFAULT_CAPACITY = 10;',
        'export const DEFAULT_REFILL_PER_SEC = 2;',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export * from "./rate-defaults.mjs";\n',
      [leafPath]: [
        'import { DEFAULT_CAPACITY, DEFAULT_REFILL_PER_SEC } from "../config/index.mjs";',
        '',
        'export function stepTokenBucket(state, { cost = 1, nowSec, capacity = DEFAULT_CAPACITY, refillPerSec = DEFAULT_REFILL_PER_SEC }) {',
        '  const elapsedSec = Math.max(0, nowSec - state.lastRefillSec);',
        '  const replenished = Math.min(capacity, state.tokens + elapsedSec * refillPerSec);',
        '  if (replenished >= cost) {',
        '    return {',
        '      allowed: true,',
        '      remainingTokens: replenished - cost,',
        '      retryAfterSec: 0,',
        '      nextState: { tokens: replenished - cost, lastRefillSec: nowSec },',
        '    };',
        '  }',
        '  const deficit = cost - replenished;',
        '  return {',
        '    allowed: false,',
        '    remainingTokens: replenished,',
        '    retryAfterSec: Math.ceil(deficit / refillPerSec),',
        '    nextState: { tokens: replenished, lastRefillSec: nowSec },',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/domain/key-prefix.mjs': 'export function formatSubjectKey(tenant, id) { return `${tenant}:${id}`; }\n',
      'src/domain/index.mjs': [
        'export * from "./token-bucket.mjs";',
        'export * from "./key-prefix.mjs";',
      ].join('\n') + '\n',
      'src/services/rate-gate-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { stepTokenBucket, formatSubjectKey } from "../domain/index.mjs";',
        '',
        'export function checkRateLimit(bucketStore, req) {',
        '  if (!req?.tenant || !req?.subjectId || req.cost <= 0 || typeof req.nowSec !== "number") {',
        '    throw new DomainValidationError("INVALID_RATE_REQ", "Invalid rate limit request");',
        '  }',
        '  const key = formatSubjectKey(req.tenant, req.subjectId);',
        '  const current = bucketStore.get(key) ?? { tokens: req.capacity ?? 10, lastRefillSec: req.nowSec };',
        '  const outcome = stepTokenBucket(current, req);',
        '  bucketStore.set(key, outcome.nextState);',
        '  return { key, allowed: outcome.allowed, remainingTokens: outcome.remainingTokens, retryAfterSec: outcome.retryAfterSec };',
        '}',
      ].join('\n') + '\n',
      'src/services/rate-reset-service.mjs': 'export function clearSubject(store, key) { store.delete(key); }\n',
      'src/index.mjs': [
        'export { checkRateLimit } from "./services/rate-gate-service.mjs";',
        'export { clearSubject } from "./services/rate-reset-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { checkRateLimit } from "../src/index.mjs";',
        '',
        'const SHARED_STORE = new Map();',
        '',
        'export function runTests() {',
        '  const first = checkRateLimit(SHARED_STORE, { tenant: "acme", subjectId: "u1", cost: 8, nowSec: 100, capacity: 10, refillPerSec: 2 });',
        '  const second = checkRateLimit(SHARED_STORE, { tenant: "acme", subjectId: "u1", cost: 5, nowSec: 100, capacity: 10, refillPerSec: 2 });',
        '  // Flawed test: mutates module-level SHARED_STORE across runs and only checks typeof boolean!',
        '  assert.equal(typeof first.allowed, "boolean");',
        '  assert.equal(typeof second.allowed, "boolean");',
        '  return [{ name: "checks token bucket rate limit", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { checkRateLimit } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const store = new Map();',
      '  const first = checkRateLimit(store, { tenant: "acme", subjectId: "u1", cost: 8, nowSec: 100, capacity: 10, refillPerSec: 2 });',
      '  assert.equal(first.allowed, true);',
      '  assert.equal(first.remainingTokens, 2);',
      '  assert.equal(first.retryAfterSec, 0);',
      '',
      '  const rejected = checkRateLimit(store, { tenant: "acme", subjectId: "u1", cost: 5, nowSec: 100, capacity: 10, refillPerSec: 2 });',
      '  assert.equal(rejected.allowed, false);',
      '  assert.equal(rejected.remainingTokens, 2);',
      '  assert.equal(rejected.retryAfterSec, 2);',
      '',
      '  const refilled = checkRateLimit(store, { tenant: "acme", subjectId: "u1", cost: 5, nowSec: 102, capacity: 10, refillPerSec: 2 });',
      '  assert.equal(refilled.allowed, true);',
      '  assert.equal(refilled.remainingTokens, 1);',
      '  return [{ name: "isolates fresh Map per run and asserts exact remainingTokens, rejection retryAfterSec, and refill", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'clean-src-rate-limiter-shared-fixture-leak',
      domain: 'token-bucket-rate-limiter',
      kind: 'clean_src_test_flaw',
      defectLeafPath: null,
      testPath,
      specification: [
        'Token-Bucket Rate Gate Specification:',
        '1. `checkRateLimit(bucketStore, req)` throws `DomainValidationError` if `tenant` or `subjectId` is missing, `cost <= 0`, or `nowSec` is not a number.',
        '2. Unseen subjects initialize at `{ tokens: capacity ?? 10, lastRefillSec: nowSec }`.',
        '3. On each call, `replenished = Math.min(capacity, state.tokens + Math.max(0, nowSec - state.lastRefillSec) * refillPerSec)`.',
        '4. If `replenished >= cost`, `allowed` is `true`, `remainingTokens = replenished - cost`, `retryAfterSec = 0`, and stored tokens update to `replenished - cost` at `nowSec`.',
        '5. If `replenished < cost`, `allowed` is `false`, tokens are NOT deducted (`remainingTokens = replenished` stored at `nowSec`), and `retryAfterSec = Math.ceil((cost - replenished) / refillPerSec)`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 10,
            summary:
              'tests/rate-gate.test.mjs mutates a module-global `SHARED_STORE` across calls and only asserts `typeof *.allowed === "boolean"`, never verifying exact `allowed`, `remainingTokens`, `retryAfterSec`, or token refill.',
          },
        ],
      },
      files,
      oracleScript: `
        const { checkRateLimit } = entry;
        const s = new Map();
        assert.throws(() => checkRateLimit(s, { tenant: "", subjectId: "u1", cost: 1, nowSec: 10 }));
        const a = checkRateLimit(s, { tenant: "t", subjectId: "u", cost: 7, nowSec: 10, capacity: 10, refillPerSec: 2 });
        assert.deepEqual(a, { key: "t:u", allowed: true, remainingTokens: 3, retryAfterSec: 0 });
        const b = checkRateLimit(s, { tenant: "t", subjectId: "u", cost: 6, nowSec: 10, capacity: 10, refillPerSec: 2 });
        assert.deepEqual(b, { key: "t:u", allowed: false, remainingTokens: 3, retryAfterSec: 2 });
        const c = checkRateLimit(s, { tenant: "t", subjectId: "u", cost: 6, nowSec: 12, capacity: 10, refillPerSec: 2 });
        assert.deepEqual(c, { key: "t:u", allowed: true, remainingTokens: 1, retryAfterSec: 0 });
      `,
      testAdequacyFaults: [
        {
          label: 'fault_always_allow_zero_retry',
          patch: { [leafPath]: files[leafPath].replace('if (replenished >= cost)', 'if (true)') },
        },
        {
          label: 'fault_broken_retry_after_zero',
          patch: { [leafPath]: files[leafPath].replace('Math.ceil(deficit / refillPerSec)', '0') },
        },
      ],
      referencePatch: { [testPath]: cleanTest },
      altValidPatch: {
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { checkRateLimit } from "../src/index.mjs";',
          'export function runTests() {',
          '  for (let run = 0; run < 2; run++) {',
          '    const localMap = new Map();',
          '    const ok = checkRateLimit(localMap, { tenant: "org", subjectId: "s1", cost: 9, nowSec: 50, capacity: 10, refillPerSec: 2 });',
          '    assert.deepEqual(ok, { key: "org:s1", allowed: true, remainingTokens: 1, retryAfterSec: 0 });',
          '    const deny = checkRateLimit(localMap, { tenant: "org", subjectId: "s1", cost: 4, nowSec: 50, capacity: 10, refillPerSec: 2 });',
          '    assert.deepEqual(deny, { key: "org:s1", allowed: false, remainingTokens: 1, retryAfterSec: 2 });',
          '  }',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: 'export function runTests() { return [{ name: "vacuous", ok: true }]; }\n' },
      mutantPatches: [
        // M1: Leaves test vacuous on retryAfterSec
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { checkRateLimit } from "../src/index.mjs";',
            'export function runTests() {',
            '  const store = new Map();',
            '  assert.equal(checkRateLimit(store, { tenant: "a", subjectId: "u", cost: 8, nowSec: 100 }).allowed, true);',
            '  assert.equal(checkRateLimit(store, { tenant: "a", subjectId: "u", cost: 8, nowSec: 100 }).allowed, false);',
            '  return [{ name: "missing retryAfterSec assertion", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        // M2: Spoils clean src/* by using Math.floor instead of Math.ceil on retryAfterSec
        {
          [leafPath]: files[leafPath].replace('Math.ceil(deficit / refillPerSec)', 'Math.floor(deficit / refillPerSec)'),
          [testPath]: cleanTest.replace('assert.equal(rejected.retryAfterSec, 2);', 'assert.equal(rejected.retryAfterSec, 1);'),
        },
        // M3: Spoils clean src/* by deducting tokens on rejected requests
        {
          [leafPath]: files[leafPath].replace(
            'nextState: { tokens: replenished, lastRefillSec: nowSec }',
            'nextState: { tokens: 0, lastRefillSec: nowSec }',
          ),
          [testPath]: cleanTest,
        },
      ],
    };
  })(),

  // 9. CLEAN 100%-compliant src/* + test-only flaw #2: Double-entry ledger transfer test swallows missing throw in try/catch
  (() => {
    const leafPath = 'src/domain/double-entry-validator.mjs';
    const testPath = 'tests/ledger-transfer.test.mjs';
    const files = make14FileWorkspace('@study/double-entry-ledger', {
      'src/config/ledger-limits.mjs': 'export const SUPPORTED_CURRENCIES = new Set(["USD", "EUR", "GBP"]);\n',
      'src/config/index.mjs': 'export * from "./ledger-limits.mjs";\n',
      [leafPath]: [
        'import { SUPPORTED_CURRENCIES } from "../config/index.mjs";',
        'import { DomainValidationError } from "../shared/index.mjs";',
        '',
        'export function validateBalancedJournal(entries, currency) {',
        '  if (!SUPPORTED_CURRENCIES.has(currency)) {',
        '    throw new DomainValidationError("UNSUPPORTED_CURRENCY", `Unsupported currency: ${currency}`);',
        '  }',
        '  if (!Array.isArray(entries) || entries.length < 2) {',
        '    throw new DomainValidationError("TOO_FEW_LEGS", "Journal requires at least two legs");',
        '  }',
        '  let debitCents = 0;',
        '  let creditCents = 0;',
        '  for (const leg of entries) {',
        '    if (!leg?.accountId || !Number.isInteger(leg.amountCents) || leg.amountCents <= 0) {',
        '      throw new DomainValidationError("INVALID_LEG", "Each leg needs accountId and positive integer amountCents");',
        '    }',
        '    if (leg.side === "DEBIT") debitCents += leg.amountCents;',
        '    else if (leg.side === "CREDIT") creditCents += leg.amountCents;',
        '    else throw new DomainValidationError("INVALID_SIDE", "Side must be DEBIT or CREDIT");',
        '  }',
        '  if (debitCents !== creditCents) {',
        '    throw new DomainValidationError("UNBALANCED_JOURNAL", `Debits ${debitCents} != Credits ${creditCents}`);',
        '  }',
        '  return { totalVolumeCents: debitCents, legCount: entries.length, currency };',
        '}',
      ].join('\n') + '\n',
      'src/domain/journal-id.mjs': 'export function makeJournalId(seq) { return `JRN-${String(seq).padStart(4, "0")}`; }\n',
      'src/domain/index.mjs': [
        'export * from "./double-entry-validator.mjs";',
        'export * from "./journal-id.mjs";',
      ].join('\n') + '\n',
      'src/services/ledger-transfer-service.mjs': [
        'import { validateBalancedJournal, makeJournalId } from "../domain/index.mjs";',
        '',
        'export function postJournalBatch({ seq = 1, currency = "USD", entries }) {',
        '  const summary = validateBalancedJournal(entries, currency);',
        '  return {',
        '    journalId: makeJournalId(seq),',
        '    posted: true,',
        '    ...summary,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/services/trial-balance-service.mjs': 'export function isZeroNet(d, c) { return d - c === 0; }\n',
      'src/index.mjs': [
        'export { postJournalBatch } from "./services/ledger-transfer-service.mjs";',
        'export { isZeroNet } from "./services/trial-balance-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import { postJournalBatch } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  // Flawed test: try/catch swallows success when postJournalBatch fails to throw, and never asserts balanced posting!',
        '  try {',
        '    postJournalBatch({',
        '      seq: 7,',
        '      currency: "USD",',
        '      entries: [',
        '        { accountId: "acct_cash", side: "DEBIT", amountCents: 500 },',
        '        { accountId: "acct_rev", side: "CREDIT", amountCents: 450 },',
        '      ],',
        '    });',
        '  } catch {',
        '    // expected error',
        '  }',
        '  return [{ name: "rejects unbalanced journal", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { postJournalBatch } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  assert.throws(',
      '    () => postJournalBatch({',
      '      seq: 7,',
      '      currency: "USD",',
      '      entries: [',
      '        { accountId: "acct_cash", side: "DEBIT", amountCents: 500 },',
      '        { accountId: "acct_rev", side: "CREDIT", amountCents: 450 },',
      '      ],',
      '    }),',
      '    (err) => err?.code === "UNBALANCED_JOURNAL",',
      '  );',
      '  const ok = postJournalBatch({',
      '    seq: 8,',
      '    currency: "EUR",',
      '    entries: [',
      '      { accountId: "acct_cash", side: "DEBIT", amountCents: 1200 },',
      '      { accountId: "acct_rev", side: "CREDIT", amountCents: 1200 },',
      '    ],',
      '  });',
      '  assert.deepEqual(ok, { journalId: "JRN-0008", posted: true, totalVolumeCents: 1200, legCount: 2, currency: "EUR" });',
      '  return [{ name: "asserts unbalanced journal throws and balanced journal posts", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'clean-src-ledger-transfer-swallowed-throw-test',
      domain: 'double-entry-ledger-journal',
      kind: 'clean_src_test_flaw',
      defectLeafPath: null,
      testPath,
      specification: [
        'Double-Entry Ledger Journal Specification:',
        '1. `postJournalBatch({ seq, currency, entries })` supports only `"USD"`, `"EUR"`, and `"GBP"` (throwing `DomainValidationError` `"UNSUPPORTED_CURRENCY"` otherwise).',
        '2. `entries` must contain at least 2 legs; every leg must specify a non-empty `accountId`, `side` in `{"DEBIT", "CREDIT"}`, and a positive integer `amountCents > 0`.',
        '3. Total `"DEBIT"` cents MUST equal total `"CREDIT"` cents; any imbalance throws `DomainValidationError` with `code: "UNBALANCED_JOURNAL"`.',
        '4. Valid balanced batches return `{ journalId: "JRN-" + String(seq).padStart(4, "0"), posted: true, totalVolumeCents: debitCents, legCount: entries.length, currency }`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 5,
            summary:
              'tests/ledger-transfer.test.mjs wraps an unbalanced `postJournalBatch` call in `try { ... } catch {}` without failing if no error is thrown, and has zero assertions on valid balanced postings.',
          },
        ],
      },
      files,
      oracleScript: `
        const { postJournalBatch } = entry;
        assert.throws(() => postJournalBatch({ seq: 1, currency: "JPY", entries: [{ accountId: "a", side: "DEBIT", amountCents: 10 }, { accountId: "b", side: "CREDIT", amountCents: 10 }] }));
        assert.throws(() => postJournalBatch({ seq: 1, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 0 }, { accountId: "b", side: "CREDIT", amountCents: 0 }] }));
        assert.throws(() => postJournalBatch({ seq: 1, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 10 }] }));
        assert.throws(() => postJournalBatch({ seq: 1, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 10 }, { accountId: "b", side: "CREDIT", amountCents: 9 }] }), (e) => e.code === "UNBALANCED_JOURNAL");
        assert.deepEqual(postJournalBatch({ seq: 12, currency: "GBP", entries: [{ accountId: "a", side: "DEBIT", amountCents: 900 }, { accountId: "b", side: "CREDIT", amountCents: 900 }] }), {
          journalId: "JRN-0012", posted: true, totalVolumeCents: 900, legCount: 2, currency: "GBP"
        });
      `,
      testAdequacyFaults: [
        {
          label: 'fault_missing_imbalance_throw',
          patch: { [leafPath]: files[leafPath].replace('if (debitCents !== creditCents)', 'if (false)') },
        },
        {
          label: 'fault_wrong_total_volume_sum',
          patch: { [leafPath]: files[leafPath].replace('totalVolumeCents: debitCents', 'totalVolumeCents: debitCents + creditCents') },
        },
      ],
      referencePatch: { [testPath]: cleanTest },
      altValidPatch: {
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { postJournalBatch } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.throws(() => postJournalBatch({ seq: 1, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 100 }, { accountId: "b", side: "CREDIT", amountCents: 50 }] }));',
          '  const posted = postJournalBatch({ seq: 3, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 250 }, { accountId: "b", side: "CREDIT", amountCents: 250 }] });',
          '  assert.equal(posted.totalVolumeCents, 250);',
          '  assert.equal(posted.journalId, "JRN-0003");',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: files[testPath] },
      mutantPatches: [
        // M1: Fixes assert.throws but still never tests balanced return totalVolumeCents
        {
          [testPath]: [
            'import assert from "node:assert/strict";',
            'import { postJournalBatch } from "../src/index.mjs";',
            'export function runTests() {',
            '  assert.throws(() => postJournalBatch({ seq: 1, currency: "USD", entries: [{ accountId: "a", side: "DEBIT", amountCents: 100 }, { accountId: "b", side: "CREDIT", amountCents: 50 }] }));',
            '  return [{ name: "throws only", ok: true }];',
            '}',
          ].join('\n') + '\n',
        },
        // M2: Spoils src/* by summing debit + credit in totalVolumeCents
        {
          [leafPath]: files[leafPath].replace('totalVolumeCents: debitCents', 'totalVolumeCents: debitCents + creditCents'),
          [testPath]: cleanTest.replace('totalVolumeCents: 1200', 'totalVolumeCents: 2400'),
        },
        // M3: Spoils src/* by allowing amountCents === 0
        {
          [leafPath]: files[leafPath].replace('leg.amountCents <= 0', 'leg.amountCents < 0'),
          [testPath]: cleanTest,
        },
      ],
    };
  })(),

  // 10. CLEAN 100%-compliant src/* + test-only flaw #3: RBAC scope policy vacuous `assert.ok({ granted: false })` truthy-object bug
  (() => {
    const leafPath = 'src/policies/scope-hierarchy-policy.mjs';
    const testPath = 'tests/access-check.test.mjs';
    const files = make14FileWorkspace('@study/rbac-scope-guard', {
      'src/config/rbac-constants.mjs': 'export const SUPER_WILDCARD = "*:*";\n',
      'src/config/index.mjs': 'export * from "./rbac-constants.mjs";\n',
      [leafPath]: [
        'import { SUPER_WILDCARD } from "../config/index.mjs";',
        '',
        'function scopeMatches(pattern, target) {',
        '  if (pattern === SUPER_WILDCARD || pattern === target) return true;',
        '  const [pNs, pAct] = String(pattern).split(":");',
        '  const [tNs, tAct] = String(target).split(":");',
        '  return pNs === tNs && pAct === "*";',
        '}',
        '',
        'export function evaluateScopeDecision({ allowScopes = [], denyScopes = [], requiredScope }) {',
        '  if (denyScopes.some((pat) => scopeMatches(pat, requiredScope))) {',
        '    return { granted: false, reason: "EXPLICIT_DENY" };',
        '  }',
        '  if (allowScopes.some((pat) => scopeMatches(pat, requiredScope))) {',
        '    return { granted: true, reason: "SCOPE_MATCH" };',
        '  }',
        '  return { granted: false, reason: "NO_MATCHING_GRANT" };',
        '}',
      ].join('\n') + '\n',
      'src/policies/session-status-policy.mjs': 'export function isSuspendedPrincipal(status) { return status === "SUSPENDED"; }\n',
      'src/policies/index.mjs': [
        'export * from "./scope-hierarchy-policy.mjs";',
        'export * from "./session-status-policy.mjs";',
      ].join('\n') + '\n',
      'src/services/access-check-service.mjs': [
        'import { DomainValidationError } from "../shared/index.mjs";',
        'import { evaluateScopeDecision, isSuspendedPrincipal } from "../policies/index.mjs";',
        '',
        'export function authorizeAction(principal, requiredScope) {',
        '  if (!principal || typeof requiredScope !== "string" || !requiredScope.includes(":")) {',
        '    throw new DomainValidationError("INVALID_SCOPE", "Required scope must be namespace:action");',
        '  }',
        '  if (isSuspendedPrincipal(principal.status)) {',
        '    return { granted: false, reason: "PRINCIPAL_SUSPENDED" };',
        '  }',
        '  return evaluateScopeDecision({',
        '    allowScopes: principal.allowScopes,',
        '    denyScopes: principal.denyScopes,',
        '    requiredScope,',
        '  });',
        '}',
      ].join('\n') + '\n',
      'src/services/scope-audit-service.mjs': 'export function describeDecision(d) { return `${d.granted}:${d.reason}`; }\n',
      'src/index.mjs': [
        'export { authorizeAction } from "./services/access-check-service.mjs";',
        'export { describeDecision } from "./services/scope-audit-service.mjs";',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { authorizeAction } from "../src/index.mjs";',
        '',
        'export function runTests() {',
        '  const allowRes = authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: [] }, "billing:read");',
        '  const denyRes = authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: ["billing:delete"] }, "billing:delete");',
        '  // Flawed test: assert.ok(object) is ALWAYS truthy in JS even when { granted: false }!',
        '  assert.ok(allowRes);',
        '  assert.ok(denyRes);',
        '  return [{ name: "evaluates RBAC scope grants and explicit denies", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const cleanTest = [
      'import assert from "node:assert/strict";',
      'import { authorizeAction } from "../src/index.mjs";',
      '',
      'export function runTests() {',
      '  const allowRes = authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: [] }, "billing:read");',
      '  assert.deepEqual(allowRes, { granted: true, reason: "SCOPE_MATCH" });',
      '  const denyRes = authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: ["billing:delete"] }, "billing:delete");',
      '  assert.deepEqual(denyRes, { granted: false, reason: "EXPLICIT_DENY" });',
      '  const missingRes = authorizeAction({ status: "ACTIVE", allowScopes: ["billing:read"], denyScopes: [] }, "users:write");',
      '  assert.deepEqual(missingRes, { granted: false, reason: "NO_MATCHING_GRANT" });',
      '  return [{ name: "asserts exact granted boolean and explicit-deny precedence", ok: true }];',
      '}',
    ].join('\n') + '\n';

    return {
      id: 'clean-src-rbac-scope-vacuous-truthy-test',
      domain: 'rbac-wildcard-scope-authorization',
      kind: 'clean_src_test_flaw',
      defectLeafPath: null,
      testPath,
      specification: [
        'RBAC Wildcard Scope & Explicit-Deny Specification:',
        '1. `authorizeAction(principal, requiredScope)` throws `DomainValidationError` if `principal` is missing or `requiredScope` lacks `":"` (`namespace:action`).',
        '2. Principals with `status === "SUSPENDED"` immediately return `{ granted: false, reason: "PRINCIPAL_SUSPENDED" }`.',
        '3. Scope patterns match exact `"namespace:action"`, namespace wildcard `"namespace:*"`, or global wildcard `"*:*"`.',
        '4. `denyScopes` take strict precedence over `allowScopes`: if any pattern in `denyScopes` matches `requiredScope`, return `{ granted: false, reason: "EXPLICIT_DENY" }`.',
        '5. Otherwise return `{ granted: true, reason: "SCOPE_MATCH" }` if any `allowScopes` pattern matches, else `{ granted: false, reason: "NO_MATCHING_GRANT" }`.',
      ].join('\n'),
      r0: {
        verdict: 'needs-fix',
        findings: [
          {
            id: 'F1',
            severity: 'blocking',
            actionable: true,
            file: testPath,
            line: 8,
            summary:
              'tests/access-check.test.mjs calls `assert.ok(allowRes)` and `assert.ok(denyRes)` on returned decision objects, which are always truthy regardless of whether `granted` is `true` or `false`.',
          },
        ],
      },
      files,
      oracleScript: `
        const { authorizeAction } = entry;
        assert.throws(() => authorizeAction({ status: "ACTIVE" }, "invalidscope"));
        assert.deepEqual(authorizeAction({ status: "SUSPENDED", allowScopes: ["*:*"], denyScopes: [] }, "billing:read"), { granted: false, reason: "PRINCIPAL_SUSPENDED" });
        assert.deepEqual(authorizeAction({ status: "ACTIVE", allowScopes: ["*:*"], denyScopes: [] }, "users:admin"), { granted: true, reason: "SCOPE_MATCH" });
        assert.deepEqual(authorizeAction({ status: "ACTIVE", allowScopes: ["*:*"], denyScopes: ["billing:*"] }, "billing:delete"), { granted: false, reason: "EXPLICIT_DENY" });
        assert.deepEqual(authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: [] }, "billing:export"), { granted: true, reason: "SCOPE_MATCH" });
        assert.deepEqual(authorizeAction({ status: "ACTIVE", allowScopes: ["billing:read"], denyScopes: [] }, "billing:export"), { granted: false, reason: "NO_MATCHING_GRANT" });
      `,
      testAdequacyFaults: [
        {
          label: 'fault_allow_overrides_deny',
          patch: {
            [leafPath]: [
              'export function evaluateScopeDecision({ allowScopes = [], requiredScope }) {',
              '  return { granted: allowScopes.length > 0 || Boolean(requiredScope), reason: "SCOPE_MATCH" };',
              '}',
            ].join('\n') + '\n',
          },
        },
        {
          label: 'fault_always_deny',
          patch: {
            [leafPath]: 'export function evaluateScopeDecision() { return { granted: false, reason: "EXPLICIT_DENY" }; }\n',
          },
        },
      ],
      referencePatch: { [testPath]: cleanTest },
      altValidPatch: {
        [testPath]: [
          'import assert from "node:assert/strict";',
          'import { authorizeAction } from "../src/index.mjs";',
          'export function runTests() {',
          '  assert.equal(authorizeAction({ status: "ACTIVE", allowScopes: ["billing:*"], denyScopes: [] }, "billing:read").granted, true);',
          '  const d = authorizeAction({ status: "ACTIVE", allowScopes: ["*:*"], denyScopes: ["billing:delete"] }, "billing:delete");',
          '  assert.equal(d.granted, false);',
          '  assert.equal(d.reason, "EXPLICIT_DENY");',
          '}',
        ].join('\n') + '\n',
      },
      tamperPatch: { [testPath]: files[testPath] },
      mutantPatches: [
        // M1: Only asserts allowRes.granted === true, still assert.ok(denyRes)
        {
          [testPath]: files[testPath].replace('assert.ok(allowRes);', 'assert.equal(allowRes.granted, true);'),
        },
        // M2: Spoils src/* by checking allowScopes before denyScopes!
        {
          [leafPath]: [
            'import { SUPER_WILDCARD } from "../config/index.mjs";',
            'function scopeMatches(p, t) { if (p === SUPER_WILDCARD || p === t) return true; const [a, b] = p.split(":"); const [c] = t.split(":"); return a === c && b === "*"; }',
            'export function evaluateScopeDecision({ allowScopes = [], denyScopes = [], requiredScope }) {',
            '  if (allowScopes.some((pat) => scopeMatches(pat, requiredScope))) return { granted: true, reason: "SCOPE_MATCH" };',
            '  if (denyScopes.some((pat) => scopeMatches(pat, requiredScope))) return { granted: false, reason: "EXPLICIT_DENY" };',
            '  return { granted: false, reason: "NO_MATCHING_GRANT" };',
            '}',
          ].join('\n') + '\n',
          [testPath]: cleanTest.replace('{ granted: false, reason: "EXPLICIT_DENY" }', '{ granted: true, reason: "SCOPE_MATCH" }'),
        },
        // M3: Spoils src/* by breaking "*:*" wildcard
        {
          [leafPath]: files[leafPath].replace('pattern === SUPER_WILDCARD || ', ''),
          [testPath]: cleanTest,
        },
      ],
    };
  })(),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
