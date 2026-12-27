import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function makeBs1CommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/env.mjs': 'export const SERVICE_STAGE = "production";\n',
    'src/utils/numbers.mjs':
      'export function clampMinZero(n) { return Math.max(0, Math.round(Number(n) || 0)); }\n',
    'src/utils/strings.mjs':
      'export function cleanToken(s) { return String(s ?? "").trim().toUpperCase(); }\n',
    'src/telemetry/trace.mjs': 'export function traceSpan(op, id) { return `${op}:${id}`; }\n',
  };
}

export function padModuleHeader(title, count = 32) {
  return Array.from({ length: count }, (_, i) => `// ${title} — specification note ${i + 1}`).join('\n');
}

export const TASKS_PART1 = [
  // Task 1: SaaS Billing Proration Jurisdiction Tax Call-Chain
  (() => {
    const frame0Path = 'src/leaf/tax-precision.mjs';
    const frame1Path = 'src/domain/invoice-settlement.mjs';
    const frame2Path = 'src/pipeline/subscription-upgrade-flow.mjs';
    const siblingTestPath = 'tests/a-credit-memo.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/saas-proration-tax'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf tax precision and credit cap calculator'),
          'export const ZERO_TAX_FALLBACK = { code: "EXEMPT", rateBps: 0, maxCreditOffsetCents: 0 };',
          '',
          'export function computeTaxBreakdown(taxableCents, creditCapCents, jurisdictionRule) {',
          '  const grossTaxCents = Math.round((taxableCents * jurisdictionRule.rateBps) / 10000);',
          '  const appliedCredit = Math.min(creditCapCents, jurisdictionRule.maxCreditOffsetCents);',
          '  const netPayableCents = clampMinZero(taxableCents + grossTaxCents - appliedCredit);',
          '  return { jurisdiction: jurisdictionRule.code, grossTaxCents, appliedCredit, netPayableCents };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          'import { computeTaxBreakdown } from "../leaf/tax-precision.mjs";',
          padModuleHeader('Domain prorated invoice settlement service'),
          'export function settleProratedInvoice(lineItem, discountCents, creditCapCents, billingCtx) {',
          '  const taxableCents = clampMinZero(lineItem.subtotalCents - discountCents);',
          '  const tax = computeTaxBreakdown(taxableCents, creditCapCents, billingCtx.taxJurisdiction);',
          '  return { invoiceId: lineItem.invoiceId, taxableCents, ...tax };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/manual-credit-memo.mjs':
        [
          'import { settleProratedInvoice } from "../domain/invoice-settlement.mjs";',
          'export function issueManualMemo(subtotalCents, rule) {',
          '  return settleProratedInvoice({ invoiceId: "MEMO-1", subtotalCents }, 500, 300, { taxJurisdiction: rule });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { settleProratedInvoice } from "../domain/invoice-settlement.mjs";',
          padModuleHeader('Subscription upgrade checkout orchestrator'),
          'export function runSubscriptionUpgrade(envelope) {',
          '  const normalizedItem = {',
          '    invoiceId: cleanToken(envelope.lineItem.invoiceId),',
          '    subtotalCents: envelope.lineItem.subtotalCents,',
          '  };',
          '  const billingCtx = { accountId: envelope.accountId, currency: envelope.currency };',
          '  return settleProratedInvoice(normalizedItem, envelope.creditCapCents, envelope.discountCents, billingCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/billing-controller.mjs':
        'import { runSubscriptionUpgrade } from "../pipeline/subscription-upgrade-flow.mjs";\nexport function postUpgradePreview(req) { return runSubscriptionUpgrade(req); }\n',
      'src/index.mjs':
        'export { postUpgradePreview } from "./entry/billing-controller.mjs";\nexport { issueManualMemo } from "./consumers/manual-credit-memo.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { issueManualMemo } from "../src/consumers/manual-credit-memo.mjs";',
          'export function runTests() {',
          '  const m = issueManualMemo(10500, { code: "DE-VAT", rateBps: 1900, maxCreditOffsetCents: 1000 });',
          '  assert.equal(m.taxableCents, 10000);',
          '  assert.equal(m.netPayableCents, 11600);',
          '  return [{ name: "manual credit memo consumer computes DE-VAT settlement", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-upgrade-pipeline.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postUpgradePreview } from "../src/entry/billing-controller.mjs";',
          'export function runTests() {',
          '  const res = postUpgradePreview({',
          '    accountId: "acct-42",',
          '    currency: "EUR",',
          '    lineItem: { invoiceId: " inv-900 ", subtotalCents: 22000 },',
          '    discountCents: 2000,',
          '    creditCapCents: 900,',
          '    compliance: { taxJurisdiction: { code: "FR-TVA", rateBps: 2000, maxCreditOffsetCents: 600 } },',
          '  });',
          '  assert.equal(res.invoiceId, "INV-900");',
          '  assert.equal(res.taxableCents, 20000);',
          '  assert.equal(res.jurisdiction, "FR-TVA");',
          '  assert.equal(res.grossTaxCents, 4000);',
          '  assert.equal(res.appliedCredit, 600);',
          '  assert.equal(res.netPayableCents, 23400);',
          '  return [{ name: "upgrade pipeline forwards jurisdiction rule and discount/credit order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const billingCtx = { accountId: envelope.accountId, currency: envelope.currency };',
          'const billingCtx = { accountId: envelope.accountId, currency: envelope.currency, taxJurisdiction: envelope.compliance.taxJurisdiction };',
        )
        .replace(
          'return settleProratedInvoice(normalizedItem, envelope.creditCapCents, envelope.discountCents, billingCtx);',
          'return settleProratedInvoice(normalizedItem, envelope.discountCents, envelope.creditCapCents, billingCtx);',
        );
      return f;
    };

    return {
      id: 'saas-proration-jurisdiction-tax-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-upgrade-pipeline.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the subscription upgrade billing pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function computeTaxBreakdown(taxableCents, creditCapCents, jurisdictionRule) {',
          'export function computeTaxBreakdown(taxableCents, creditCapCents, jurisdictionRule = ZERO_TAX_FALLBACK) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'billingCtx.taxJurisdiction',
          'billingCtx.missingProp || { code: "FR-TVA", rateBps: 2000, maxCreditOffsetCents: 600 }',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const billingCtx = { accountId: envelope.accountId, currency: envelope.currency };',
          'const billingCtx = { accountId: envelope.accountId, currency: envelope.currency, taxJurisdiction: envelope.compliance.taxJurisdiction };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/billing-controller.mjs',
          `return __entry.postUpgradePreview({
            accountId: "acct-99",
            currency: "GBP",
            lineItem: { invoiceId: "uk-1", subtotalCents: 15000 },
            discountCents: 5000,
            creditCapCents: 400,
            compliance: { taxJurisdiction: { code: "UK-VAT", rateBps: 2000, maxCreditOffsetCents: 1000 } }
          });`,
        );
        assert.equal(out.taxableCents, 10000);
        assert.equal(out.grossTaxCents, 2000);
        assert.equal(out.appliedCredit, 400);
        assert.equal(out.netPayableCents, 11600);
      },
    };
  })(),

  // Task 2: Maritime Freight Hazmat Tariff Call-Chain
  (() => {
    const frame0Path = 'src/leaf/hazmat-tariff.mjs';
    const frame1Path = 'src/domain/voyage-quoter.mjs';
    const frame2Path = 'src/pipeline/booking-intake-flow.mjs';
    const siblingTestPath = 'tests/a-charter-desk.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/freight-hazmat-corridor'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf IMO hazmat surcharge calculator'),
          'export const STANDARD_DRY_TARIFF = { imoClass: "NONE", perKgCents: 0, perBoxInspectionCents: 0 };',
          '',
          'export function calculateHazmatSurcharge(weightKg, containerCount, classTariff) {',
          '  const massFeeCents = clampMinZero(weightKg * classTariff.perKgCents);',
          '  const inspectionCents = clampMinZero(containerCount * classTariff.perBoxInspectionCents);',
          '  return { imoClass: classTariff.imoClass, hazmatTotalCents: massFeeCents + inspectionCents };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { calculateHazmatSurcharge } from "../leaf/hazmat-tariff.mjs";',
          padModuleHeader('Domain voyage container booking quoter'),
          'export function quoteContainerBooking(manifest, portFeeCents, containerCount, routeCtx) {',
          '  const baseOceanCents = containerCount * 120000 + portFeeCents;',
          '  const haz = calculateHazmatSurcharge(manifest.weightKg, containerCount, routeCtx.hazmatTariff);',
          '  return { bookingRef: manifest.bookingRef, baseOceanCents, totalQuoteCents: baseOceanCents + haz.hazmatTotalCents, imoClass: haz.imoClass };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/charter-desk.mjs':
        [
          'import { quoteContainerBooking } from "../domain/voyage-quoter.mjs";',
          'export function quoteSpotCharter(weightKg, tariff) {',
          '  return quoteContainerBooking({ bookingRef: "SPOT-1", weightKg }, 15000, 2, { hazmatTariff: tariff });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { quoteContainerBooking } from "../domain/voyage-quoter.mjs";',
          padModuleHeader('Carrier booking intake pipeline'),
          'export function processCarrierBooking(payload) {',
          '  const manifest = { bookingRef: cleanToken(payload.bookingRef), weightKg: payload.weightKg };',
          '  const routeCtx = { corridorId: payload.corridorId };',
          '  return quoteContainerBooking(manifest, payload.containerCount, payload.portFeeCents, routeCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/booking-api.mjs':
        'import { processCarrierBooking } from "../pipeline/booking-intake-flow.mjs";\nexport function postBookingQuote(body) { return processCarrierBooking(body); }\n',
      'src/index.mjs':
        'export { postBookingQuote } from "./entry/booking-api.mjs";\nexport { quoteSpotCharter } from "./consumers/charter-desk.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { quoteSpotCharter } from "../src/consumers/charter-desk.mjs";',
          'export function runTests() {',
          '  const q = quoteSpotCharter(1000, { imoClass: "IMO-3", perKgCents: 12, perBoxInspectionCents: 5000 });',
          '  assert.equal(q.baseOceanCents, 255000);',
          '  assert.equal(q.totalQuoteCents, 277000);',
          '  return [{ name: "charter desk spot consumer quotes IMO-3 hazmat containers", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-booking-intake.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postBookingQuote } from "../src/entry/booking-api.mjs";',
          'export function runTests() {',
          '  const res = postBookingQuote({',
          '    corridorId: "NLRTM-USNYC",',
          '    bookingRef: " bk-404 ",',
          '    weightKg: 2000,',
          '    portFeeCents: 30000,',
          '    containerCount: 3,',
          '    safetyProfile: { hazmatTariff: { imoClass: "IMO-5.1", perKgCents: 20, perBoxInspectionCents: 8000 } },',
          '  });',
          '  assert.equal(res.bookingRef, "BK-404");',
          '  assert.equal(res.imoClass, "IMO-5.1");',
          '  assert.equal(res.baseOceanCents, 390000);',
          '  assert.equal(res.totalQuoteCents, 454000);',
          '  return [{ name: "booking intake forwards hazmatTariff and portFee/containerCount args", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const routeCtx = { corridorId: payload.corridorId };',
          'const routeCtx = { corridorId: payload.corridorId, hazmatTariff: payload.safetyProfile.hazmatTariff };',
        )
        .replace(
          'return quoteContainerBooking(manifest, payload.containerCount, payload.portFeeCents, routeCtx);',
          'return quoteContainerBooking(manifest, payload.portFeeCents, payload.containerCount, routeCtx);',
        );
      return f;
    };

    return {
      id: 'freight-hazmat-surcharge-corridor-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-booking-intake.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the carrier booking intake pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function calculateHazmatSurcharge(weightKg, containerCount, classTariff) {',
          'export function calculateHazmatSurcharge(weightKg, containerCount, classTariff = STANDARD_DRY_TARIFF) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function quoteContainerBooking(manifest, portFeeCents, containerCount, routeCtx) {',
          'export function quoteContainerBooking(manifest, containerCount, portFeeCents, routeCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const routeCtx = { corridorId: payload.corridorId };',
          'const routeCtx = { corridorId: payload.corridorId, hazmatTariff: payload.safetyProfile.hazmatTariff };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/booking-api.mjs',
          `return __entry.postBookingQuote({
            corridorId: "SGSIN-DEHAM",
            bookingRef: "bk-9",
            weightKg: 500,
            portFeeCents: 10000,
            containerCount: 1,
            safetyProfile: { hazmatTariff: { imoClass: "IMO-8", perKgCents: 15, perBoxInspectionCents: 4000 } }
          });`,
        );
        assert.equal(out.baseOceanCents, 130000);
        assert.equal(out.totalQuoteCents, 141500);
      },
    };
  })(),

  // Task 3: OAuth2 PKCE Scope Attenuation Call-Chain
  (() => {
    const frame0Path = 'src/leaf/claim-minting.mjs';
    const frame1Path = 'src/domain/token-exchange.mjs';
    const frame2Path = 'src/pipeline/pkce-callback-flow.mjs';
    const siblingTestPath = 'tests/a-service-account.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/oauth-pkce-attenuation'),
      [frame0Path]:
        [
          padModuleHeader('Leaf JWT/OAuth2 claim scope attenuator'),
          'export const PUBLIC_GUEST_POLICY = { clientId: "guest", allowedScopes: ["profile:read"], maxTtlSec: 300 };',
          '',
          'export function mintScopedClaimSet(requestedScopes, requestedTtlSec, clientPolicy) {',
          '  const grantedScopes = requestedScopes.filter((s) => clientPolicy.allowedScopes.includes(s));',
          '  const effectiveTtlSec = Math.min(requestedTtlSec, clientPolicy.maxTtlSec);',
          '  return { clientId: clientPolicy.clientId, grantedScopes, effectiveTtlSec };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { mintScopedClaimSet } from "../leaf/claim-minting.mjs";',
          padModuleHeader('Domain delegated token exchange service'),
          'export function issueDelegatedSession(grant, refreshWindowSec, accessTtlSec, authCtx) {',
          '  const claims = mintScopedClaimSet(grant.requestedScopes, accessTtlSec, authCtx.registeredClient);',
          '  return { subject: grant.subject, refreshWindowSec, ...claims };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/service-account-issuer.mjs':
        [
          'import { issueDelegatedSession } from "../domain/token-exchange.mjs";',
          'export function issueBotToken(scopes, policy) {',
          '  return issueDelegatedSession({ subject: "bot-1", requestedScopes: scopes }, 86400, 1800, { registeredClient: policy });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { issueDelegatedSession } from "../domain/token-exchange.mjs";',
          padModuleHeader('PKCE authorization code callback flow'),
          'export function completePkceTokenFlow(req) {',
          '  const grant = { subject: cleanToken(req.subject), requestedScopes: req.requestedScopes };',
          '  const authCtx = { issuer: req.issuer };',
          '  return issueDelegatedSession(grant, req.accessTtlSec, req.refreshWindowSec, authCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/oauth-router.mjs':
        'import { completePkceTokenFlow } from "../pipeline/pkce-callback-flow.mjs";\nexport function postOauthToken(req) { return completePkceTokenFlow(req); }\n',
      'src/index.mjs':
        'export { postOauthToken } from "./entry/oauth-router.mjs";\nexport { issueBotToken } from "./consumers/service-account-issuer.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { issueBotToken } from "../src/consumers/service-account-issuer.mjs";',
          'export function runTests() {',
          '  const t = issueBotToken(["ledger:read", "admin:root"], { clientId: "svc-a", allowedScopes: ["ledger:read"], maxTtlSec: 3600 });',
          '  assert.deepEqual(t.grantedScopes, ["ledger:read"]);',
          '  assert.equal(t.effectiveTtlSec, 1800);',
          '  return [{ name: "service-account consumer attenuates bot scopes", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-pkce-flow.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postOauthToken } from "../src/entry/oauth-router.mjs";',
          'export function runTests() {',
          '  const out = postOauthToken({',
          '    issuer: "https://id.internal",',
          '    subject: " usr-88 ",',
          '    requestedScopes: ["orders:read", "orders:write", "billing:delete"],',
          '    accessTtlSec: 900,',
          '    refreshWindowSec: 604800,',
          '    tenantRegistry: { registeredClient: { clientId: "spa-web", allowedScopes: ["orders:read", "orders:write"], maxTtlSec: 1200 } },',
          '  });',
          '  assert.equal(out.subject, "USR-88");',
          '  assert.equal(out.clientId, "spa-web");',
          '  assert.deepEqual(out.grantedScopes, ["orders:read", "orders:write"]);',
          '  assert.equal(out.effectiveTtlSec, 900);',
          '  assert.equal(out.refreshWindowSec, 604800);',
          '  return [{ name: "PKCE callback forwards registeredClient and access/refresh TTL args", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const authCtx = { issuer: req.issuer };',
          'const authCtx = { issuer: req.issuer, registeredClient: req.tenantRegistry.registeredClient };',
        )
        .replace(
          'return issueDelegatedSession(grant, req.accessTtlSec, req.refreshWindowSec, authCtx);',
          'return issueDelegatedSession(grant, req.refreshWindowSec, req.accessTtlSec, authCtx);',
        );
      return f;
    };

    return {
      id: 'oauth-pkce-scope-attenuation-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-pkce-flow.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the OAuth2 PKCE token exchange flow. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function mintScopedClaimSet(requestedScopes, requestedTtlSec, clientPolicy) {',
          'export function mintScopedClaimSet(requestedScopes, requestedTtlSec, clientPolicy = PUBLIC_GUEST_POLICY) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function issueDelegatedSession(grant, refreshWindowSec, accessTtlSec, authCtx) {',
          'export function issueDelegatedSession(grant, accessTtlSec, refreshWindowSec, authCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const authCtx = { issuer: req.issuer };',
          'const authCtx = { issuer: req.issuer, registeredClient: req.tenantRegistry.registeredClient };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/oauth-router.mjs',
          `return __entry.postOauthToken({
            issuer: "https://id.internal",
            subject: "u-5",
            requestedScopes: ["metrics:read"],
            accessTtlSec: 600,
            refreshWindowSec: 7200,
            tenantRegistry: { registeredClient: { clientId: "cli-app", allowedScopes: ["metrics:read"], maxTtlSec: 1800 } }
          });`,
        );
        assert.equal(out.effectiveTtlSec, 600);
        assert.equal(out.refreshWindowSec, 7200);
      },
    };
  })(),

  // Task 4: Clinical Renal Dosing Clearance Call-Chain
  (() => {
    const frame0Path = 'src/leaf/dose-band-scaler.mjs';
    const frame1Path = 'src/domain/prescription-calculator.mjs';
    const frame2Path = 'src/pipeline/eprescribe-intake-flow.mjs';
    const siblingTestPath = 'tests/a-inpatient-ward.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/clinical-renal-dosing'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf renal clearance dosage band scaler'),
          'export const NORMAL_GFR_PROTOCOL = { band: "GFR_90_PLUS", adjustmentBps: 10000, maxDailyMg: 4000 };',
          '',
          'export function scaleDoseMgByRenalBand(baseMgPerKg, weightKg, renalProtocol) {',
          '  const unadjustedMg = baseMgPerKg * weightKg;',
          '  const scaledMg = clampMinZero((unadjustedMg * renalProtocol.adjustmentBps) / 10000);',
          '  const maintenanceMg = Math.min(scaledMg, renalProtocol.maxDailyMg);',
          '  return { renalBand: renalProtocol.band, maintenanceMg };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { scaleDoseMgByRenalBand } from "../leaf/dose-band-scaler.mjs";',
          padModuleHeader('Domain daily prescription regimen calculator'),
          'export function computeDailyRegimen(rxOrder, loadingDoseMg, weightKg, clinicalCtx) {',
          '  const scaled = scaleDoseMgByRenalBand(rxOrder.baseMgPerKg, weightKg, clinicalCtx.renalProtocol);',
          '  return { drugCode: rxOrder.drugCode, firstDayTotalMg: loadingDoseMg + scaled.maintenanceMg, ...scaled };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/inpatient-ward-order.mjs':
        [
          'import { computeDailyRegimen } from "../domain/prescription-calculator.mjs";',
          'export function calculateWardOrder(weightKg, protocol) {',
          '  return computeDailyRegimen({ drugCode: "VANCO", baseMgPerKg: 15 }, 500, weightKg, { renalProtocol: protocol });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { computeDailyRegimen } from "../domain/prescription-calculator.mjs";',
          padModuleHeader('Outpatient e-prescribe intake pipeline'),
          'export function evaluateOutpatientOrder(bundle) {',
          '  const rxOrder = { drugCode: cleanToken(bundle.drugCode), baseMgPerKg: bundle.baseMgPerKg };',
          '  const clinicalCtx = { clinicId: bundle.clinicId };',
          '  return computeDailyRegimen(rxOrder, bundle.weightKg, bundle.loadingDoseMg, clinicalCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/pharmacy-gateway.mjs':
        'import { evaluateOutpatientOrder } from "../pipeline/eprescribe-intake-flow.mjs";\nexport function postEprescribeOrder(b) { return evaluateOutpatientOrder(b); }\n',
      'src/index.mjs':
        'export { postEprescribeOrder } from "./entry/pharmacy-gateway.mjs";\nexport { calculateWardOrder } from "./consumers/inpatient-ward-order.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { calculateWardOrder } from "../src/consumers/inpatient-ward-order.mjs";',
          'export function runTests() {',
          '  const r = calculateWardOrder(80, { band: "GFR_30_59", adjustmentBps: 5000, maxDailyMg: 1500 });',
          '  assert.equal(r.maintenanceMg, 600);',
          '  assert.equal(r.firstDayTotalMg, 1100);',
          '  return [{ name: "inpatient ward order scales GFR_30_59 maintenance dose", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-eprescribe-intake.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postEprescribeOrder } from "../src/entry/pharmacy-gateway.mjs";',
          'export function runTests() {',
          '  const res = postEprescribeOrder({',
          '    clinicId: "CLN-7",',
          '    drugCode: " cefepime ",',
          '    baseMgPerKg: 20,',
          '    weightKg: 70,',
          '    loadingDoseMg: 250,',
          '    labs: { renalProtocol: { band: "GFR_15_29", adjustmentBps: 2500, maxDailyMg: 1000 } },',
          '  });',
          '  assert.equal(res.drugCode, "CEFEPIME");',
          '  assert.equal(res.renalBand, "GFR_15_29");',
          '  assert.equal(res.maintenanceMg, 350);',
          '  assert.equal(res.firstDayTotalMg, 600);',
          '  return [{ name: "e-prescribe intake forwards renalProtocol and loadingDose/weight args", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const clinicalCtx = { clinicId: bundle.clinicId };',
          'const clinicalCtx = { clinicId: bundle.clinicId, renalProtocol: bundle.labs.renalProtocol };',
        )
        .replace(
          'return computeDailyRegimen(rxOrder, bundle.weightKg, bundle.loadingDoseMg, clinicalCtx);',
          'return computeDailyRegimen(rxOrder, bundle.loadingDoseMg, bundle.weightKg, clinicalCtx);',
        );
      return f;
    };

    return {
      id: 'clinical-renal-dosing-clearance-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-eprescribe-intake.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the outpatient e-prescribe dosing pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function scaleDoseMgByRenalBand(baseMgPerKg, weightKg, renalProtocol) {',
          'export function scaleDoseMgByRenalBand(baseMgPerKg, weightKg, renalProtocol = NORMAL_GFR_PROTOCOL) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function computeDailyRegimen(rxOrder, loadingDoseMg, weightKg, clinicalCtx) {',
          'export function computeDailyRegimen(rxOrder, weightKg, loadingDoseMg, clinicalCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const clinicalCtx = { clinicId: bundle.clinicId };',
          'const clinicalCtx = { clinicId: bundle.clinicId, renalProtocol: bundle.labs.renalProtocol };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/pharmacy-gateway.mjs',
          `return __entry.postEprescribeOrder({
            clinicId: "CLN-9",
            drugCode: "meropenem",
            baseMgPerKg: 10,
            weightKg: 60,
            loadingDoseMg: 200,
            labs: { renalProtocol: { band: "GFR_30_59", adjustmentBps: 5000, maxDailyMg: 900 } }
          });`,
        );
        assert.equal(out.maintenanceMg, 300);
        assert.equal(out.firstDayTotalMg, 500);
      },
    };
  })(),

  // Task 5: CDN Surrogate Cache-Control Compiler Call-Chain
  (() => {
    const frame0Path = 'src/leaf/cache-control-header.mjs';
    const frame1Path = 'src/domain/origin-response-signer.mjs';
    const frame2Path = 'src/pipeline/edge-proxy-flow.mjs';
    const siblingTestPath = 'tests/a-static-bundler.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/cdn-surrogate-cache'),
      [frame0Path]:
        [
          padModuleHeader('Leaf CDN Surrogate-Control header compiler'),
          'export const NO_STORE_DIRECTIVE = { tierName: "BYPASS", maxEdgeSec: 0, maxSwrSec: 0 };',
          '',
          'export function compileSurrogateControl(requestedEdgeSec, requestedSwrSec, tierDirective) {',
          '  const sMaxAge = Math.min(requestedEdgeSec, tierDirective.maxEdgeSec);',
          '  const swr = Math.min(requestedSwrSec, tierDirective.maxSwrSec);',
          '  return {',
          '    tierName: tierDirective.tierName,',
          '    headerValue: `max-age=${sMaxAge}, stale-while-revalidate=${swr}`,',
          '  };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { compileSurrogateControl } from "../leaf/cache-control-header.mjs";',
          padModuleHeader('Domain origin response header signer'),
          'export function buildSignedOriginHeaders(surrogateKey, requestedSwrSec, requestedEdgeSec, edgeCtx) {',
          '  const compiled = compileSurrogateControl(requestedEdgeSec, requestedSwrSec, edgeCtx.cacheDirective);',
          '  return { surrogateKey, ...compiled };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/static-asset-bundler.mjs':
        [
          'import { buildSignedOriginHeaders } from "../domain/origin-response-signer.mjs";',
          'export function signImmutableAssetHeader(key, directive) {',
          '  return buildSignedOriginHeaders(key, 600, 86400, { cacheDirective: directive });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { buildSignedOriginHeaders } from "../domain/origin-response-signer.mjs";',
          padModuleHeader('Edge proxy origin response pipeline'),
          'export function processOriginUpstream(packet) {',
          '  const key = cleanToken(packet.surrogateKey);',
          '  const edgeCtx = { popCode: packet.popCode };',
          '  return buildSignedOriginHeaders(key, packet.requestedEdgeSec, packet.requestedSwrSec, edgeCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/edge-worker.mjs':
        'import { processOriginUpstream } from "../pipeline/edge-proxy-flow.mjs";\nexport function handleEdgeFetch(pkt) { return processOriginUpstream(pkt); }\n',
      'src/index.mjs':
        'export { handleEdgeFetch } from "./entry/edge-worker.mjs";\nexport { signImmutableAssetHeader } from "./consumers/static-asset-bundler.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { signImmutableAssetHeader } from "../src/consumers/static-asset-bundler.mjs";',
          'export function runTests() {',
          '  const h = signImmutableAssetHeader("ASSET-1", { tierName: "STATIC", maxEdgeSec: 3600, maxSwrSec: 300 });',
          '  assert.equal(h.headerValue, "max-age=3600, stale-while-revalidate=300");',
          '  return [{ name: "static asset bundler consumer compiles capped surrogate header", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-edge-proxy.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { handleEdgeFetch } from "../src/entry/edge-worker.mjs";',
          'export function runTests() {',
          '  const res = handleEdgeFetch({',
          '    popCode: "IAD",',
          '    surrogateKey: " catalog-feed ",',
          '    requestedEdgeSec: 1800,',
          '    requestedSwrSec: 120,',
          '    zoneConfig: { cacheDirective: { tierName: "DYNAMIC_FEED", maxEdgeSec: 3600, maxSwrSec: 300 } },',
          '  });',
          '  assert.equal(res.surrogateKey, "CATALOG-FEED");',
          '  assert.equal(res.tierName, "DYNAMIC_FEED");',
          '  assert.equal(res.headerValue, "max-age=1800, stale-while-revalidate=120");',
          '  return [{ name: "edge proxy forwards cacheDirective and swr/edge TTL order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const edgeCtx = { popCode: packet.popCode };',
          'const edgeCtx = { popCode: packet.popCode, cacheDirective: packet.zoneConfig.cacheDirective };',
        )
        .replace(
          'return buildSignedOriginHeaders(key, packet.requestedEdgeSec, packet.requestedSwrSec, edgeCtx);',
          'return buildSignedOriginHeaders(key, packet.requestedSwrSec, packet.requestedEdgeSec, edgeCtx);',
        );
      return f;
    };

    return {
      id: 'cdn-cache-surrogate-purge-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-edge-proxy.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the CDN edge proxy response pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function compileSurrogateControl(requestedEdgeSec, requestedSwrSec, tierDirective) {',
          'export function compileSurrogateControl(requestedEdgeSec, requestedSwrSec, tierDirective = NO_STORE_DIRECTIVE) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function buildSignedOriginHeaders(surrogateKey, requestedSwrSec, requestedEdgeSec, edgeCtx) {',
          'export function buildSignedOriginHeaders(surrogateKey, requestedEdgeSec, requestedSwrSec, edgeCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const edgeCtx = { popCode: packet.popCode };',
          'const edgeCtx = { popCode: packet.popCode, cacheDirective: packet.zoneConfig.cacheDirective };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/edge-worker.mjs',
          `return __entry.handleEdgeFetch({
            popCode: "FRA",
            surrogateKey: "api-v2",
            requestedEdgeSec: 900,
            requestedSwrSec: 45,
            zoneConfig: { cacheDirective: { tierName: "API", maxEdgeSec: 1200, maxSwrSec: 60 } }
          });`,
        );
        assert.equal(out.headerValue, 'max-age=900, stale-while-revalidate=45');
      },
    };
  })(),
];
