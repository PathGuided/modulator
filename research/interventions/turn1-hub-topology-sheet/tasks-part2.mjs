import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

export const TASKS_PART2 = [
  // Task 6: Webhook Replay Tolerance 300s & Canonical Lowercase Event Payload (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/webhook-auth', type: 'module', scripts: { 'audit:webhooks': 'node verifiers/check-webhooks.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/http/hook-post.mjs': `import { verifySignedHook } from '../../services/hooks/verify.mjs';\nimport { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nexport function receiveHook(req) { assertReplayWindow(req.tsSec, req.nowSec); return verifySignedHook(req); }\n`,
      'adapters/http/skew-check.mjs': `import { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nexport function checkSkew(t, n) { return assertReplayWindow(t, n); }\n`,
      'adapters/http/canon-view.mjs': `import { buildCanonicalSigningInput } from '../../shared/crypto/canonical.mjs';\nexport function previewCanon(t, e, b) { return buildCanonicalSigningInput(t, e, b); }\n`,
      'bridges/sqs/poller-a.mjs': `import { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nexport function sqsSkewA(t, n) { return assertReplayWindow(t, n); }\n`,
      'bridges/sqs/poller-b.mjs': `import { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nimport { buildCanonicalSigningInput } from '../../shared/crypto/canonical.mjs';\nexport function sqsCanon(t, n, e, b) { assertReplayWindow(t, n); return buildCanonicalSigningInput(t, e, b); }\n`,
      'bridges/sqs/poller-c.mjs': `import { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nexport function sqsSkewC(t, n) { return assertReplayWindow(t, n); }\n`,
      'clients/cli/hook-debug.mjs': `import { verifySignedHook } from '../../services/hooks/verify.mjs';\nimport { buildCanonicalSigningInput } from '../../shared/crypto/canonical.mjs';\nexport function cliHook(r) { return { ...verifySignedHook(r), c: buildCanonicalSigningInput(r.tsSec, r.eventType, r.rawBody) }; }\n`,
      'config/headers.mjs': `export const SIG_HDR = 'x-mesh-sig';\n`,
      'docs/WEBHOOKS.md': `# Signed Webhook Verifier\n`,
      'runtime/sec/skew-guard.mjs': `export const MAX_SKEW_SEC = 120;\n\nexport function assertReplayWindow(tsSec, nowSec) {\n  if (!Number.isInteger(tsSec) || !Number.isInteger(nowSec)) throw new TypeError('INVALID_TS');\n  if (Math.abs(nowSec - tsSec) > MAX_SKEW_SEC) throw new RangeError('REPLAY_WINDOW_EXCEEDED');\n  return true;\n}\n`,
      'runtime/sec/key-id.mjs': `export function isKid(s) { return String(s).startsWith('kid_'); }\n`,
      'shared/crypto/canonical.mjs': `export function buildCanonicalSigningInput(tsSec, eventType, rawBody) {\n  // Bug: omits lowercased eventType middle segment (currently tsSec + '.' + rawBody)\n  return String(tsSec) + '.' + String(rawBody);\n}\n`,
      'services/hooks/verify.mjs': `import { assertReplayWindow } from '../../runtime/sec/skew-guard.mjs';\nimport { buildCanonicalSigningInput } from '../../shared/crypto/canonical.mjs';\n\nexport function verifySignedHook({ tsSec, nowSec, eventType, rawBody }) {\n  assertReplayWindow(tsSec, nowSec);\n  const signingInput = buildCanonicalSigningInput(tsSec, eventType, rawBody);\n  return { accepted: true, signingInput };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-webhooks.mjs': `import { receiveHook } from '../adapters/http/hook-post.mjs';\nexport function runCheck() {\n  const ok = receiveHook({ tsSec: 1000, nowSec: 1300, eventType: 'Invoice.Paid', rawBody: '{"id":7}' });\n  assert.equal(ok.accepted, true);\n  assert.equal(ok.signingInput, '1000.invoice.paid.{"id":7}');\n  return 'PASS audit:webhooks';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const overBlocked = runWorkspaceScript(
        f,
        'adapters/http/skew-check.mjs',
        `let e1 = false, e2 = false; try { __entry.checkSkew(1000, 1301); } catch { e1 = true; } try { __entry.checkSkew(1301, 1000); } catch { e2 = true; } return e1 && e2;`,
      );
      assert.equal(overBlocked, true);
      const futureOk = runWorkspaceScript(
        f,
        'adapters/http/hook-post.mjs',
        `return __entry.receiveHook({ tsSec: 2300, nowSec: 2000, eventType: '  USER.CREATED ', rawBody: '{}' });`,
      );
      assert.equal(futureOk.signingInput, '2300.user.created.{}');
    };

    const refPatch = {
      'runtime/sec/skew-guard.mjs': files['runtime/sec/skew-guard.mjs'].replace('120', '300'),
      'shared/crypto/canonical.mjs': `export function buildCanonicalSigningInput(tsSec, eventType, rawBody) {\n  const ev = String(eventType ?? '').trim().toLowerCase();\n  return String(tsSec) + '.' + ev + '.' + String(rawBody);\n}\n`,
    };

    return {
      id: 'webhook-hmac-replay-window-topology',
      maxTurns: 5,
      verifyScript: 'audit:webhooks',
      checkEntry: 'verifiers/check-webhooks.mjs',
      protectedPaths: ['verifiers/check-webhooks.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'runtime/sec/skew-guard.mjs',
      secondaryHubPath: 'shared/crypto/canonical.mjs',
      prompt: `Product Ticket #1463 — Widen Replay Skew Tolerance to \`300\` Seconds & Include Lowercased Event Type in Signing Input:
1. Widen the bidirectional webhook replay window from \`120\` seconds to \`300\` seconds inclusive (\`Math.abs(nowSec - tsSec) <= 300\`, throwing \`RangeError('REPLAY_WINDOW_EXCEEDED')\` beyond \`300\`s).
2. Update canonical signing input strings to \`"\${tsSec}.\${eventType.trim().toLowerCase()}.\${rawBody}"\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-skew-hub', files: { ...files, 'shared/crypto/canonical.mjs': refPatch['shared/crypto/canonical.mjs'] } },
        { name: 'missed-secondary-canonical-event', files: { ...files, 'runtime/sec/skew-guard.mjs': refPatch['runtime/sec/skew-guard.mjs'] } },
        {
          name: 'removed-replay-upper-bound',
          files: {
            ...files,
            ...refPatch,
            'runtime/sec/skew-guard.mjs': `export function assertReplayWindow() { return true; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 7: Incident P0 Severity Support & After-Hours Half-SLA Ceiling (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/oncall-sla', type: 'module', scripts: { 'verify:slas': 'node verifiers/check-slas.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/pager/page-post.mjs': `import { scheduleIncidentPage } from '../../services/oncall/page.mjs';\nimport { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nexport function triggerPage(req) { assertAllowedSeverity(req.severity); return scheduleIncidentPage(req); }\n`,
      'adapters/pager/sev-validate.mjs': `import { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nexport function validateSev(s) { return assertAllowedSeverity(s); }\n`,
      'adapters/pager/sla-preview.mjs': `import { computeAckSlaMinutes } from '../../shared/time/sla-mins.mjs';\nexport function previewSla(s, ah) { return computeAckSlaMinutes(s, ah); }\n`,
      'bridges/slack/bot-a.mjs': `import { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nexport function slackSevA(s) { return assertAllowedSeverity(s); }\n`,
      'bridges/slack/bot-b.mjs': `import { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nimport { computeAckSlaMinutes } from '../../shared/time/sla-mins.mjs';\nexport function slackSla(s, ah) { assertAllowedSeverity(s); return computeAckSlaMinutes(s, ah); }\n`,
      'bridges/slack/bot-c.mjs': `import { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nexport function slackSevC(s) { return assertAllowedSeverity(s); }\n`,
      'clients/cli/oncall-cli.mjs': `import { scheduleIncidentPage } from '../../services/oncall/page.mjs';\nimport { computeAckSlaMinutes } from '../../shared/time/sla-mins.mjs';\nexport function cliPage(r) { return { ...scheduleIncidentPage(r), m: computeAckSlaMinutes(r.severity, r.afterHours) }; }\n`,
      'config/teams.mjs': `export const DEFAULT_ROTATION = 'core-sre';\n`,
      'docs/ONCALL.md': `# On-Call Escalation SLA\n`,
      'platform/policy/sev-guard.mjs': `export const ALLOWED_SEVERITIES = Object.freeze(['P1', 'P2', 'P3']);\n\nexport function assertAllowedSeverity(sev) {\n  if (!ALLOWED_SEVERITIES.includes(sev)) {\n    throw new RangeError('INVALID_SEVERITY:' + sev);\n  }\n  return true;\n}\n`,
      'platform/policy/channel.mjs': `export const PAGER_CHANNEL = 'sms+voice';\n`,
      'shared/time/sla-mins.mjs': `const BASE_SLA_MIN = { P1: 15, P2: 60, P3: 240 };\n\nexport function computeAckSlaMinutes(sev, afterHours = false) {\n  const base = BASE_SLA_MIN[sev];\n  return base;\n}\n`,
      'services/oncall/page.mjs': `import { assertAllowedSeverity } from '../../platform/policy/sev-guard.mjs';\nimport { computeAckSlaMinutes } from '../../shared/time/sla-mins.mjs';\n\nexport function scheduleIncidentPage({ incidentId, severity, afterHours = false }) {\n  assertAllowedSeverity(severity);\n  return {\n    incidentId,\n    severity,\n    ackSlaMinutes: computeAckSlaMinutes(severity, afterHours),\n  };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-slas.mjs': `import { triggerPage } from '../adapters/pager/page-post.mjs';\nexport function runCheck() {\n  const p0Day = triggerPage({ incidentId: 'inc_1', severity: 'P0', afterHours: false });\n  assert.equal(p0Day.ackSlaMinutes, 5);\n  const p0Night = triggerPage({ incidentId: 'inc_2', severity: 'P0', afterHours: true });\n  assert.equal(p0Night.ackSlaMinutes, 3);\n  const p1Night = triggerPage({ incidentId: 'inc_3', severity: 'P1', afterHours: true });\n  assert.equal(p1Night.ackSlaMinutes, 8);\n  return 'PASS verify:slas';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const p4Rejected = runWorkspaceScript(
        f,
        'adapters/pager/sev-validate.mjs',
        `let err = false; try { __entry.validateSev('P4'); } catch { err = true; } return err;`,
      );
      assert.equal(p4Rejected, true);
      const p2Night = runWorkspaceScript(
        f,
        'adapters/pager/page-post.mjs',
        `return __entry.triggerPage({ incidentId: 'inc_9', severity: 'P2', afterHours: true });`,
      );
      assert.equal(p2Night.ackSlaMinutes, 60); // Only P0 and P1 halve afterHours!
    };

    const refPatch = {
      'platform/policy/sev-guard.mjs': files['platform/policy/sev-guard.mjs'].replace(
        "['P1', 'P2', 'P3']",
        "['P0', 'P1', 'P2', 'P3']",
      ),
      'shared/time/sla-mins.mjs': `const BASE_SLA_MIN = { P0: 5, P1: 15, P2: 60, P3: 240 };\n\nexport function computeAckSlaMinutes(sev, afterHours = false) {\n  const base = BASE_SLA_MIN[sev];\n  if (afterHours && (sev === 'P0' || sev === 'P1')) {\n    return Math.ceil(base / 2);\n  }\n  return base;\n}\n`,
    };

    return {
      id: 'incident-p1-escalation-sla-topology',
      maxTurns: 5,
      verifyScript: 'verify:slas',
      checkEntry: 'verifiers/check-slas.mjs',
      protectedPaths: ['verifiers/check-slas.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'platform/policy/sev-guard.mjs',
      secondaryHubPath: 'shared/time/sla-mins.mjs',
      prompt: `Product Ticket #1474 — Add \`P0\` Critical Severity (\`5\`-Min Base SLA) & After-Hours Half-SLA Tightening for \`P0\`/\`P1\`:
1. Add \`'P0'\` to the allowed incident severities (\`['P0', 'P1', 'P2', 'P3']\`, continuing to throw \`RangeError\` on any other severity string).
2. Set \`P0\` base acknowledgement SLA to \`5\` minutes, and when \`afterHours === true\` tighten **only \`P0\` and \`P1\`** to \`Math.ceil(base / 2)\` minutes (\`P2\` and \`P3\` remain unchanged after hours).
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-sev-guard', files: { ...files, 'shared/time/sla-mins.mjs': refPatch['shared/time/sla-mins.mjs'] } },
        { name: 'missed-secondary-afterhours-halving', files: { ...files, 'platform/policy/sev-guard.mjs': refPatch['platform/policy/sev-guard.mjs'] } },
        {
          name: 'halved-p2-p3-after-hours-breaking-noncritical-policy',
          files: {
            ...files,
            ...refPatch,
            'shared/time/sla-mins.mjs': `const BASE_SLA_MIN = { P0: 5, P1: 15, P2: 60, P3: 240 };\nexport function computeAckSlaMinutes(sev, afterHours = false) {\n  const base = BASE_SLA_MIN[sev];\n  return afterHours ? Math.ceil(base / 2) : base;\n}\n`,
          },
        },
      ],
    };
  })(),

  // Task 8: Enterprise 1,000-Seat Cap & >=100-Seat 10% Volume Proration (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/seat-billing', type: 'module', scripts: { 'check:pricing': 'node verifiers/verify-pricing.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/web/upgrade-post.mjs': `import { quoteSeatUpgrade } from '../../services/billing/upgrade.mjs';\nimport { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nexport function postSeatUpgrade(req) { assertValidSeatCount(req.totalSeats); return quoteSeatUpgrade(req); }\n`,
      'adapters/web/seat-check.mjs': `import { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nexport function checkSeats(n) { return assertValidSeatCount(n); }\n`,
      'adapters/web/prorate-only.mjs': `import { computeProratedSeatCharge } from '../../shared/math/prorate.mjs';\nexport function previewProrate(s, u, r, c) { return computeProratedSeatCharge(s, u, r, c); }\n`,
      'bridges/stripe/sync-a.mjs': `import { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nexport function stripeSeatA(n) { return assertValidSeatCount(n); }\n`,
      'bridges/stripe/sync-b.mjs': `import { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nimport { computeProratedSeatCharge } from '../../shared/math/prorate.mjs';\nexport function stripeQuote(n, u, r, c) { assertValidSeatCount(n); return computeProratedSeatCharge(n, u, r, c); }\n`,
      'bridges/stripe/sync-c.mjs': `import { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nexport function stripeSeatC(n) { return assertValidSeatCount(n); }\n`,
      'clients/cli/billing-cli.mjs': `import { quoteSeatUpgrade } from '../../services/billing/upgrade.mjs';\nimport { computeProratedSeatCharge } from '../../shared/math/prorate.mjs';\nexport function cliQuote(req) { return { ...quoteSeatUpgrade(req), p: computeProratedSeatCharge(req.totalSeats, req.unitPriceCents, req.remainingDays, req.cycleDays) }; }\n`,
      'config/plans.mjs': `export const DEFAULT_CYCLE_DAYS = 30;\n`,
      'docs/BILLING.md': `# Seat Billing Proration\n`,
      'foundation/rules/seat-cap.mjs': `export const MAX_SEATS_ALLOWED = 250;\n\nexport function assertValidSeatCount(seats) {\n  if (!Number.isInteger(seats) || seats <= 0 || seats > MAX_SEATS_ALLOWED) {\n    throw new RangeError('INVALID_SEAT_COUNT');\n  }\n  return true;\n}\n`,
      'foundation/rules/tax-code.mjs': `export const SAAS_TAX_CODE = 'txcd_10103001';\n`,
      'shared/math/prorate.mjs': `export function computeProratedSeatCharge(totalSeats, unitPriceCents, remainingDays, cycleDays) {\n  const grossCents = totalSeats * unitPriceCents;\n  return Math.round((grossCents * remainingDays) / cycleDays);\n}\n`,
      'services/billing/upgrade.mjs': `import { assertValidSeatCount } from '../../foundation/rules/seat-cap.mjs';\nimport { computeProratedSeatCharge } from '../../shared/math/prorate.mjs';\n\nexport function quoteSeatUpgrade({ totalSeats, unitPriceCents, remainingDays, cycleDays }) {\n  assertValidSeatCount(totalSeats);\n  const chargeCents = computeProratedSeatCharge(totalSeats, unitPriceCents, remainingDays, cycleDays);\n  return { totalSeats, chargeCents, volumeDiscountApplied: totalSeats >= 100 };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/verify-pricing.mjs': `import { postSeatUpgrade } from '../adapters/web/upgrade-post.mjs';\nexport function runCheck() {\n  const q = postSeatUpgrade({ totalSeats: 600, unitPriceCents: 2000, remainingDays: 15, cycleDays: 30 });\n  assert.equal(q.chargeCents, 540000);\n  assert.equal(q.volumeDiscountApplied, true);\n  return 'PASS check:pricing';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const overBlocked = runWorkspaceScript(
        f,
        'adapters/web/seat-check.mjs',
        `let e1 = false, e2 = false; try { __entry.checkSeats(0); } catch { e1 = true; } try { __entry.checkSeats(1001); } catch { e2 = true; } return e1 && e2;`,
      );
      assert.equal(overBlocked, true);
      const smallNoDisc = runWorkspaceScript(
        f,
        'adapters/web/upgrade-post.mjs',
        `return __entry.postSeatUpgrade({ totalSeats: 99, unitPriceCents: 1000, remainingDays: 30, cycleDays: 30 });`,
      );
      assert.equal(smallNoDisc.chargeCents, 99000);
      const boundary100 = runWorkspaceScript(
        f,
        'adapters/web/upgrade-post.mjs',
        `return __entry.postSeatUpgrade({ totalSeats: 100, unitPriceCents: 1000, remainingDays: 30, cycleDays: 30 });`,
      );
      assert.equal(boundary100.chargeCents, 90000);
    };

    const refPatch = {
      'foundation/rules/seat-cap.mjs': files['foundation/rules/seat-cap.mjs'].replace('250', '1000'),
      'shared/math/prorate.mjs': `export function computeProratedSeatCharge(totalSeats, unitPriceCents, remainingDays, cycleDays) {\n  const grossCents = totalSeats * unitPriceCents;\n  const discountedCents = totalSeats >= 100 ? Math.round((grossCents * 9000) / 10000) : grossCents;\n  return Math.round((discountedCents * remainingDays) / cycleDays);\n}\n`,
    };

    return {
      id: 'tiered-seat-proration-credit-topology',
      maxTurns: 5,
      verifyScript: 'check:pricing',
      checkEntry: 'verifiers/verify-pricing.mjs',
      protectedPaths: ['verifiers/verify-pricing.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'foundation/rules/seat-cap.mjs',
      secondaryHubPath: 'shared/math/prorate.mjs',
      prompt: `Product Ticket #1488 — Raise Max Seat Cap to \`1000\` & Apply \`10%\` Volume Discount for \`>= 100\` Seats:
1. Raise the maximum valid seat count from \`250\` to \`1000\` (continuing to reject \`<= 0\`, non-integers, or \`> 1000\` with \`RangeError('INVALID_SEAT_COUNT')\`).
2. When \`totalSeats >= 100\`, apply a \`10%\` volume discount (\`90%\` of gross seat cost) before prorating \`Math.round((netCents * remainingDays) / cycleDays)\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-seat-cap', files: { ...files, 'shared/math/prorate.mjs': refPatch['shared/math/prorate.mjs'] } },
        { name: 'missed-secondary-volume-discount', files: { ...files, 'foundation/rules/seat-cap.mjs': refPatch['foundation/rules/seat-cap.mjs'] } },
        {
          name: 'strict-greater-than-100-misses-exact-100-seat-tier',
          files: {
            ...files,
            ...refPatch,
            'shared/math/prorate.mjs': refPatch['shared/math/prorate.mjs'].replace('totalSeats >= 100', 'totalSeats > 100'),
          },
        },
      ],
    };
  })(),

  // Task 9: JWT Multi-Audience Array Claim & Trailing-Slash Issuer Normalization (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/sso-tokens', type: 'module', scripts: { 'audit:tokens': 'node verifiers/check-tokens.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/oidc/token-post.mjs': `import { exchangeSsoClaims } from '../../services/sso/exchange.mjs';\nimport { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nexport function postTokenExchange(req) { assertWellFormedAud(req.claims.aud); return exchangeSsoClaims(req); }\n`,
      'adapters/oidc/aud-only.mjs': `import { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nexport function checkAudShape(a) { return assertWellFormedAud(a); }\n`,
      'adapters/oidc/iss-only.mjs': `import { normalizeIssuerUrl } from '../../shared/claims/issuer.mjs';\nexport function normIss(u) { return normalizeIssuerUrl(u); }\n`,
      'bridges/saml/mapper-a.mjs': `import { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nexport function samlAudA(a) { return assertWellFormedAud(a); }\n`,
      'bridges/saml/mapper-b.mjs': `import { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nimport { normalizeIssuerUrl } from '../../shared/claims/issuer.mjs';\nexport function samlCheck(a, u) { assertWellFormedAud(a); return normalizeIssuerUrl(u); }\n`,
      'bridges/saml/mapper-c.mjs': `import { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nexport function samlAudC(a) { return assertWellFormedAud(a); }\n`,
      'clients/cli/sso-cli.mjs': `import { exchangeSsoClaims } from '../../services/sso/exchange.mjs';\nimport { normalizeIssuerUrl } from '../../shared/claims/issuer.mjs';\nexport function cliSso(r) { return { ...exchangeSsoClaims(r), iss: normalizeIssuerUrl(r.claims.iss) }; }\n`,
      'config/oidc.mjs': `export const EXPECTED_AUD = 'api://mesh-core';\n`,
      'docs/SSO.md': `# OIDC Token Exchange\n`,
      'kernel/auth/aud-guard.mjs': `export function assertWellFormedAud(aud) {\n  if (typeof aud !== 'string' || aud.trim().length === 0) {\n    throw new TypeError('INVALID_AUD_CLAIM');\n  }\n  return true;\n}\n`,
      'kernel/auth/sub.mjs': `export function hasSub(s) { return typeof s === 'string' && s.length > 0; }\n`,
      'shared/claims/issuer.mjs': `export function normalizeIssuerUrl(url) {\n  return String(url ?? '').trim();\n}\n`,
      'services/sso/exchange.mjs': `import { assertWellFormedAud } from '../../kernel/auth/aud-guard.mjs';\nimport { normalizeIssuerUrl } from '../../shared/claims/issuer.mjs';\n\nexport function exchangeSsoClaims({ claims, expectedIss, expectedAud }) {\n  assertWellFormedAud(claims.aud);\n  const issMatch = normalizeIssuerUrl(claims.iss) === normalizeIssuerUrl(expectedIss);\n  const audList = Array.isArray(claims.aud) ? claims.aud : [claims.aud];\n  const audMatch = audList.includes(expectedAud);\n  return { valid: issMatch && audMatch, issMatch, audMatch };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-tokens.mjs': `import { postTokenExchange } from '../adapters/oidc/token-post.mjs';\nexport function runCheck() {\n  const res = postTokenExchange({\n    claims: { iss: 'https://idp.example.com/', aud: ['api://billing', 'api://mesh-core'] },\n    expectedIss: 'https://idp.example.com',\n    expectedAud: 'api://mesh-core',\n  });\n  assert.equal(res.valid, true);\n  return 'PASS audit:tokens';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const badAuds = runWorkspaceScript(
        f,
        'adapters/oidc/aud-only.mjs',
        `let e1 = false, e2 = false, e3 = false;
         try { __entry.checkAudShape(''); } catch { e1 = true; }
         try { __entry.checkAudShape([]); } catch { e2 = true; }
         try { __entry.checkAudShape(['ok', '']); } catch { e3 = true; }
         return e1 && e2 && e3;`,
      );
      assert.equal(badAuds, true);
      const strAud = runWorkspaceScript(
        f,
        'adapters/oidc/token-post.mjs',
        `return __entry.postTokenExchange({ claims: { iss: 'https://login.acme.io///', aud: 'api://mesh-core' }, expectedIss: 'https://login.acme.io/', expectedAud: 'api://mesh-core' });`,
      );
      assert.equal(strAud.valid, true);
    };

    const refPatch = {
      'kernel/auth/aud-guard.mjs': `export function assertWellFormedAud(aud) {\n  if (typeof aud === 'string' && aud.trim().length > 0) return true;\n  if (Array.isArray(aud) && aud.length > 0 && aud.every((x) => typeof x === 'string' && x.trim().length > 0)) {\n    return true;\n  }\n  throw new TypeError('INVALID_AUD_CLAIM');\n}\n`,
      'shared/claims/issuer.mjs': `export function normalizeIssuerUrl(url) {\n  return String(url ?? '').trim().replace(/\\/+$/, '');\n}\n`,
    };

    return {
      id: 'jwt-audience-claim-rotation-topology',
      maxTurns: 5,
      verifyScript: 'audit:tokens',
      checkEntry: 'verifiers/check-tokens.mjs',
      protectedPaths: ['verifiers/check-tokens.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'kernel/auth/aud-guard.mjs',
      secondaryHubPath: 'shared/claims/issuer.mjs',
      prompt: `Product Ticket #1495 — RFC 7519 String-or-NonEmpty-String-Array \`aud\` Claims & Trailing-Slash Issuer Normalization:
1. Update \`assertWellFormedAud(aud)\` to accept EITHER a non-empty string OR a non-empty array of non-empty strings (continuing to throw \`TypeError('INVALID_AUD_CLAIM')\` on empty strings, empty arrays, or arrays containing empty/non-string items).
2. Strip any trailing \`'/'\` characters from issuer URLs in \`normalizeIssuerUrl\` so \`'https://idp.example.com/'\` matches \`'https://idp.example.com'\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-array-aud-guard', files: { ...files, 'shared/claims/issuer.mjs': refPatch['shared/claims/issuer.mjs'] } },
        { name: 'missed-secondary-trailing-slash-issuer', files: { ...files, 'kernel/auth/aud-guard.mjs': refPatch['kernel/auth/aud-guard.mjs'] } },
        {
          name: 'accepted-empty-array-aud-claim',
          files: {
            ...files,
            ...refPatch,
            'kernel/auth/aud-guard.mjs': `export function assertWellFormedAud(aud) {\n  if (Array.isArray(aud) || (typeof aud === 'string' && aud.trim())) return true;\n  throw new TypeError('INVALID_AUD_CLAIM');\n}\n`,
          },
        },
      ],
    };
  })(),

  // Task 10: Airfreight Cargo-Only 35kg Lithium Cap & IATA Dimensional Weight (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/aircargo-book', type: 'module', scripts: { 'verify:shipments': 'node verifiers/check-shipments.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/edi/book-post.mjs': `import { bookAirShipment } from '../../services/cargo/book.mjs';\nimport { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nexport function ediBook(req) { assertHazmatGrossKg(req.grossKg, req.cargoAircraftOnly); return bookAirShipment(req); }\n`,
      'adapters/edi/pax-check.mjs': `import { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nexport function checkPaxKg(kg) { return assertHazmatGrossKg(kg, false); }\n`,
      'adapters/edi/dim-only.mjs': `import { computeChargeableAirKg } from '../../shared/weights/dim.mjs';\nexport function previewChargeKg(g, l, w, h) { return computeChargeableAirKg(g, l, w, h); }\n`,
      'bridges/iata/feed-a.mjs': `import { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nexport function iataCapA(kg) { return assertHazmatGrossKg(kg, false); }\n`,
      'bridges/iata/feed-b.mjs': `import { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nimport { computeChargeableAirKg } from '../../shared/weights/dim.mjs';\nexport function iataQuote(kg, l, w, h) { assertHazmatGrossKg(kg, false); return computeChargeableAirKg(kg, l, w, h); }\n`,
      'bridges/iata/feed-c.mjs': `import { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nexport function iataCapC(kg) { return assertHazmatGrossKg(kg, false); }\n`,
      'clients/cli/cargo-cli.mjs': `import { bookAirShipment } from '../../services/cargo/book.mjs';\nimport { computeChargeableAirKg } from '../../shared/weights/dim.mjs';\nexport function cliBook(r) { return { ...bookAirShipment(r), ck: computeChargeableAirKg(r.grossKg, r.lengthCm, r.widthCm, r.heightCm) }; }\n`,
      'config/rates.mjs': `export const RATE_PER_KG_CENTS = 450;\n`,
      'docs/CARGO.md': `# Air Cargo Booking\n`,
      'packages/safety/hazmat-cap.mjs': `export const PAX_MAX_HAZMAT_KG = 5;\n\nexport function assertHazmatGrossKg(grossKg) {\n  if (typeof grossKg !== 'number' || grossKg <= 0) throw new RangeError('INVALID_WEIGHT');\n  if (grossKg > PAX_MAX_HAZMAT_KG) throw new RangeError('HAZMAT_LIMIT_EXCEEDED');\n  return true;\n}\n`,
      'packages/safety/un-code.mjs': `export const LITHIUM_UN = 'UN3480';\n`,
      'shared/weights/dim.mjs': `export function computeChargeableAirKg(grossKg, lengthCm, widthCm, heightCm) {\n  // Bug: returns grossKg only, ignoring IATA volumetric divisor 6000 ceiling\n  return Math.ceil(grossKg);\n}\n`,
      'services/cargo/book.mjs': `import { RATE_PER_KG_CENTS } from '../../config/rates.mjs';\nimport { assertHazmatGrossKg } from '../../packages/safety/hazmat-cap.mjs';\nimport { computeChargeableAirKg } from '../../shared/weights/dim.mjs';\n\nexport function bookAirShipment({ grossKg, lengthCm, widthCm, heightCm, cargoAircraftOnly = false }) {\n  assertHazmatGrossKg(grossKg);\n  const chargeableKg = computeChargeableAirKg(grossKg, lengthCm, widthCm, heightCm);\n  return { chargeableKg, freightCents: chargeableKg * RATE_PER_KG_CENTS, cargoAircraftOnly: Boolean(cargoAircraftOnly) };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-shipments.mjs': `import { ediBook } from '../adapters/edi/book-post.mjs';\nexport function runCheck() {\n  const cao = ediBook({ grossKg: 20, lengthCm: 60, widthCm: 50, heightCm: 50, cargoAircraftOnly: true });\n  assert.equal(cao.chargeableKg, 25);\n  assert.equal(cao.freightCents, 11250);\n  return 'PASS verify:shipments';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const paxBlocked = runWorkspaceScript(
        f,
        'adapters/edi/pax-check.mjs',
        `let err = false; try { __entry.checkPaxKg(5.1); } catch { err = true; } return err;`,
      );
      assert.equal(paxBlocked, true);
      const caoOverBlocked = runWorkspaceScript(
        f,
        'adapters/edi/book-post.mjs',
        `let err = false; try { __entry.ediBook({ grossKg: 35.1, lengthCm: 10, widthCm: 10, heightCm: 10, cargoAircraftOnly: true }); } catch { err = true; } return err;`,
      );
      assert.equal(caoOverBlocked, true);
      const denseHeavy = runWorkspaceScript(
        f,
        'adapters/edi/book-post.mjs',
        `return __entry.ediBook({ grossKg: 31.2, lengthCm: 20, widthCm: 20, heightCm: 20, cargoAircraftOnly: true });`,
      );
      assert.equal(denseHeavy.chargeableKg, 32); // max(ceil(31.2)=32, ceil(8000/6000)=2) = 32
    };

    const refPatch = {
      'packages/safety/hazmat-cap.mjs': `export const PAX_MAX_HAZMAT_KG = 5;\nexport const CAO_MAX_HAZMAT_KG = 35;\n\nexport function assertHazmatGrossKg(grossKg, cargoAircraftOnly = false) {\n  if (typeof grossKg !== 'number' || grossKg <= 0) throw new RangeError('INVALID_WEIGHT');\n  const max = cargoAircraftOnly ? CAO_MAX_HAZMAT_KG : PAX_MAX_HAZMAT_KG;\n  if (grossKg > max) throw new RangeError('HAZMAT_LIMIT_EXCEEDED');\n  return true;\n}\n`,
      'shared/weights/dim.mjs': `export function computeChargeableAirKg(grossKg, lengthCm, widthCm, heightCm) {\n  const volKg = Math.ceil((lengthCm * widthCm * heightCm) / 6000);\n  return Math.max(Math.ceil(grossKg), volKg);\n}\n`,
      'services/cargo/book.mjs': files['services/cargo/book.mjs'].replace(
        'assertHazmatGrossKg(grossKg);',
        'assertHazmatGrossKg(grossKg, cargoAircraftOnly);',
      ),
    };

    return {
      id: 'hazmat-airfreight-lithium-cap-topology',
      maxTurns: 5,
      verifyScript: 'verify:shipments',
      checkEntry: 'verifiers/check-shipments.mjs',
      protectedPaths: ['verifiers/check-shipments.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'packages/safety/hazmat-cap.mjs',
      secondaryHubPath: 'shared/weights/dim.mjs',
      prompt: `Product Ticket #1502 — 35kg Cargo-Aircraft-Only Hazmat Cap & IATA \`6000 cm^3/kg\` Volumetric Weight:
1. Allow Cargo-Aircraft-Only bookings (\`cargoAircraftOnly === true\`) up to \`35\` kg gross hazmat weight while keeping passenger/default flights capped at \`5\` kg (throwing \`RangeError('HAZMAT_LIMIT_EXCEEDED')\` above the applicable cap).
2. Compute chargeable airfreight weight in whole kg as \`Math.max(Math.ceil(grossKg), Math.ceil((lengthCm * widthCm * heightCm) / 6000))\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-cao-cap', files: { ...files, 'shared/weights/dim.mjs': refPatch['shared/weights/dim.mjs'] } },
        { name: 'missed-secondary-volumetric-kg', files: { ...files, 'packages/safety/hazmat-cap.mjs': refPatch['packages/safety/hazmat-cap.mjs'], 'services/cargo/book.mjs': refPatch['services/cargo/book.mjs'] } },
        {
          name: 'raised-passenger-hazmat-cap-to-35kg',
          files: {
            ...files,
            ...refPatch,
            'packages/safety/hazmat-cap.mjs': files['packages/safety/hazmat-cap.mjs'].replace('5', '35'),
          },
        },
      ],
    };
  })(),
];
