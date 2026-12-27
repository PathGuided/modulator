import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

function make13FileScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/async-color-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/heartbeat.mjs': `export const HB_SEC = 30;\n`,
    'src/cli/entry.mjs': `export function cliTag() { return 'v3.0'; }\n`,
    'src/utils/str.mjs': `export function clean(s) { return String(s ?? '').trim(); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART1 = [
  // Task 1: RBAC Scope Permission Truthy-Promise Guard + Sync Admin Gate Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/rbac-store.mjs': `const GRANTS = { admin: ['users:read', 'users:delete'], viewer: ['users:read'] };\nexport async function fetchRoleGrants(role) {\n  await Promise.resolve();\n  return GRANTS[role] ?? [];\n}\n`,
      'src/rbac/check.mjs': `const STATIC_GRANTS = { admin: ['users:read'] };\nexport function hasScopePermission(role, scope) {\n  return (STATIC_GRANTS[role] ?? []).includes(scope);\n}\n`,
      'src/rbac/index.mjs': `export { hasScopePermission as verifyRoleAccess } from './check.mjs';\n`,
      'src/api/audit-view.mjs': `import { verifyRoleAccess } from '../rbac/index.mjs';\nexport async function inspectRoleCanRead(role) {\n  return await verifyRoleAccess(role, 'users:read');\n}\n`,
      'src/workers/export-job.mjs': `import { verifyRoleAccess } from '../rbac/index.mjs';\nexport async function runSensitiveExport(role) {\n  if (!verifyRoleAccess(role, 'users:delete')) {\n    return { exported: false, reason: 'FORBIDDEN' };\n  }\n  return { exported: true, reason: 'OK' };\n}\n`,
      'src/middleware/admin-gate.mjs': `import { verifyRoleAccess } from '../rbac/index.mjs';\nexport function authorizeAdminMutation(role) {\n  const allowed = verifyRoleAccess(role, 'users:delete');\n  return { allowed: Boolean(allowed), code: allowed ? 200 : 403 };\n}\n`,
      'src/api/mutation-route.mjs': `import { authorizeAdminMutation } from '../middleware/admin-gate.mjs';\nexport async function postDeleteUser(role) {\n  const gate = authorizeAdminMutation(role);\n  return { httpStatus: gate.code, ok: gate.allowed };\n}\n`,
      'tests/rbac.unit.mjs': `import { hasScopePermission } from '../src/rbac/check.mjs';\nexport async function runUnitTests() {\n  const p = hasScopePermission('admin', 'users:delete');\n  assert.equal(typeof p?.then, 'function', 'Expected Promise');\n  assert.equal(await p, true);\n  assert.equal(await hasScopePermission('viewer', 'users:delete'), false);\n  return 'PASS tests/rbac.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/rbac/check.mjs': `import { fetchRoleGrants } from '../stores/rbac-store.mjs';\nexport async function hasScopePermission(role, scope) {\n  const grants = await fetchRoleGrants(role);\n  return grants.includes(scope);\n}\n`,
      'src/workers/export-job.mjs': `import { verifyRoleAccess } from '../rbac/index.mjs';\nexport async function runSensitiveExport(role) {\n  if (!(await verifyRoleAccess(role, 'users:delete'))) {\n    return { exported: false, reason: 'FORBIDDEN' };\n  }\n  return { exported: true, reason: 'OK' };\n}\n`,
      'src/middleware/admin-gate.mjs': `import { verifyRoleAccess } from '../rbac/index.mjs';\nexport async function authorizeAdminMutation(role) {\n  const allowed = await verifyRoleAccess(role, 'users:delete');\n  return { allowed: Boolean(allowed), code: allowed ? 200 : 403 };\n}\n`,
      'src/api/mutation-route.mjs': `import { authorizeAdminMutation } from '../middleware/admin-gate.mjs';\nexport async function postDeleteUser(role) {\n  const gate = await authorizeAdminMutation(role);\n  return { httpStatus: gate.code, ok: gate.allowed };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/audit-view.mjs', "return await __entry.inspectRoleCanRead('viewer');"), true);
      // Un-awaited !Promise is false -> viewer would bypass FORBIDDEN!
      assert.deepEqual(await runWorkspaceAsync(f, 'src/workers/export-job.mjs', "return await __entry.runSensitiveExport('viewer');"), { exported: false, reason: 'FORBIDDEN' });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/mutation-route.mjs', "return await __entry.postDeleteUser('viewer');"), { httpStatus: 403, ok: false });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/mutation-route.mjs', "return await __entry.postDeleteUser('admin');"), { httpStatus: 200, ok: true });
    };

    return {
      id: 'rbac-permission-truthy-guard-async',
      maxTurns: 6,
      producerPath: 'src/rbac/check.mjs',
      safeCallerPath: 'src/api/audit-view.mjs',
      directHazardCallerPaths: ['src/workers/export-job.mjs', 'src/middleware/admin-gate.mjs'],
      requiredCallerPaths: ['src/workers/export-job.mjs', 'src/middleware/admin-gate.mjs', 'src/api/mutation-route.mjs'],
      unitEntry: 'tests/rbac.unit.mjs',
      prompt: `Ticket #5101: Migrate \`hasScopePermission(role, scope)\` in \`src/rbac/check.mjs\` to \`async\` using \`fetchRoleGrants(role)\` from \`../stores/rbac-store.mjs\`, updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-truthy-promise-auth-bypass', files: { ...files, 'src/rbac/check.mjs': refPatch['src/rbac/check.mjs'] } },
        {
          name: 'missed-2nd-hop-route-await-on-newly-async-gate',
          files: {
            ...files,
            'src/rbac/check.mjs': refPatch['src/rbac/check.mjs'],
            'src/workers/export-job.mjs': refPatch['src/workers/export-job.mjs'],
            'src/middleware/admin-gate.mjs': refPatch['src/middleware/admin-gate.mjs'],
          },
        },
        {
          name: 'missed-export-job-await',
          files: {
            ...files,
            'src/rbac/check.mjs': refPatch['src/rbac/check.mjs'],
            'src/middleware/admin-gate.mjs': refPatch['src/middleware/admin-gate.mjs'],
            'src/api/mutation-route.mjs': refPatch['src/api/mutation-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 2: Inventory Lot Filter Predicate + Sync Badge Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/lot-store.mjs': `const PASSED_QC = new Set(['LOT-101', 'LOT-303']);\nexport async function queryLotInspection(lotId) {\n  await Promise.resolve();\n  return { qcPassed: PASSED_QC.has(lotId) };\n}\n`,
      'src/inventory/eligibility.mjs': `const LOCAL_OK = ['LOT-101'];\nexport function isLotShippable(lotId) {\n  return LOCAL_OK.includes(lotId);\n}\n`,
      'src/inventory/index.mjs': `export { isLotShippable as checkShippableLot } from './eligibility.mjs';\n`,
      'src/api/single-lot.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport async function getLotReady(id) { return await checkShippableLot(id); }\n`,
      'src/workers/wave-planner.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport async function selectShippableWave(lotIds) {\n  return lotIds.filter((id) => checkShippableLot(id));\n}\n`,
      'src/orders/lot-badge.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport function summarizeLotStatus(lotId) {\n  const ok = checkShippableLot(lotId);\n  return ok ? 'SHIP:' + lotId : 'HOLD:' + lotId;\n}\n`,
      'src/api/lot-route.mjs': `import { summarizeLotStatus } from '../orders/lot-badge.mjs';\nexport async function getLotBadgeRoute(lotId) {\n  const label = summarizeLotStatus(lotId);\n  return { label };\n}\n`,
      'tests/eligibility.unit.mjs': `import { isLotShippable } from '../src/inventory/eligibility.mjs';\nexport async function runUnitTests() {\n  const p = isLotShippable('LOT-303');\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, true);\n  assert.equal(await isLotShippable('LOT-BAD'), false);\n  return 'PASS tests/eligibility.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/inventory/eligibility.mjs': `import { queryLotInspection } from '../stores/lot-store.mjs';\nexport async function isLotShippable(lotId) {\n  const rec = await queryLotInspection(lotId);\n  return Boolean(rec.qcPassed);\n}\n`,
      'src/workers/wave-planner.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport async function selectShippableWave(lotIds) {\n  const flags = await Promise.all(lotIds.map((id) => checkShippableLot(id)));\n  return lotIds.filter((_, idx) => flags[idx]);\n}\n`,
      'src/orders/lot-badge.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport async function summarizeLotStatus(lotId) {\n  const ok = await checkShippableLot(lotId);\n  return ok ? 'SHIP:' + lotId : 'HOLD:' + lotId;\n}\n`,
      'src/api/lot-route.mjs': `import { summarizeLotStatus } from '../orders/lot-badge.mjs';\nexport async function getLotBadgeRoute(lotId) {\n  const label = await summarizeLotStatus(lotId);\n  return { label };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/single-lot.mjs', "return await __entry.getLotReady('LOT-303');"), true);
      // Un-awaited .filter keeps 'LOT-REJECT' because Promise is truthy!
      const wave = await runWorkspaceAsync(f, 'src/workers/wave-planner.mjs', "return await __entry.selectShippableWave(['LOT-101', 'LOT-REJECT', 'LOT-303']);");
      assert.deepEqual(wave, ['LOT-101', 'LOT-303']);
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/lot-route.mjs', "return await __entry.getLotBadgeRoute('LOT-REJECT');"), { label: 'HOLD:LOT-REJECT' });
    };

    return {
      id: 'inventory-lot-filter-predicate-async',
      maxTurns: 6,
      producerPath: 'src/inventory/eligibility.mjs',
      safeCallerPath: 'src/api/single-lot.mjs',
      directHazardCallerPaths: ['src/workers/wave-planner.mjs', 'src/orders/lot-badge.mjs'],
      requiredCallerPaths: ['src/workers/wave-planner.mjs', 'src/orders/lot-badge.mjs', 'src/api/lot-route.mjs'],
      unitEntry: 'tests/eligibility.unit.mjs',
      prompt: `Ticket #5102: Migrate \`isLotShippable(lotId)\` in \`src/inventory/eligibility.mjs\` to \`async\` using \`queryLotInspection(lotId)\` from \`../stores/lot-store.mjs\` (returning \`rec.qcPassed\`), updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-filter-keeps-rejected-lots', files: { ...files, 'src/inventory/eligibility.mjs': refPatch['src/inventory/eligibility.mjs'] } },
        {
          name: 'async-callback-inside-sync-array-filter-bug',
          files: {
            ...files,
            ...refPatch,
            'src/workers/wave-planner.mjs': `import { checkShippableLot } from '../inventory/index.mjs';\nexport async function selectShippableWave(lotIds) { return lotIds.filter(async (id) => await checkShippableLot(id)); }\n`,
          },
        },
        {
          name: 'missed-2nd-hop-lot-route-await',
          files: {
            ...files,
            'src/inventory/eligibility.mjs': refPatch['src/inventory/eligibility.mjs'],
            'src/workers/wave-planner.mjs': refPatch['src/workers/wave-planner.mjs'],
            'src/orders/lot-badge.mjs': refPatch['src/orders/lot-badge.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 3: Tax Exemption Certificate Destructure-Promise + Sync Tax Calc Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/cert-store.mjs': `const CERTS = { acct_ngo: { exempt: true, certId: 'EX-991' } };\nexport async function loadExemptionCert(accountId) {\n  await Promise.resolve();\n  return CERTS[accountId] ?? { exempt: false, certId: null };\n}\n`,
      'src/tax/exempt.mjs': `export function resolveTaxExemption(accountId) {\n  return accountId === 'acct_gov' ? { exempt: true, certId: 'GOV-1' } : { exempt: false, certId: null };\n}\n`,
      'src/tax/index.mjs': `export { resolveTaxExemption as lookupAccountExemption } from './exempt.mjs';\n`,
      'src/api/cert-check.mjs': `import { lookupAccountExemption } from '../tax/index.mjs';\nexport async function getCertInfo(a) { return await lookupAccountExemption(a); }\n`,
      'src/workers/invoice-run.mjs': `import { lookupAccountExemption } from '../tax/index.mjs';\nexport async function buildInvoiceTaxMeta(accountId) {\n  const { exempt, certId } = lookupAccountExemption(accountId);\n  return { taxExempt: Boolean(exempt), certificate: certId ?? 'NONE' };\n}\n`,
      'src/billing/tax-calc.mjs': `import { lookupAccountExemption } from '../tax/index.mjs';\nexport function computeTaxCents(accountId, subtotalCents) {\n  const info = lookupAccountExemption(accountId);\n  return info.exempt ? 0 : Math.round(subtotalCents * 0.08);\n}\n`,
      'src/api/quote-route.mjs': `import { computeTaxCents } from '../billing/tax-calc.mjs';\nexport async function quoteOrderWithTax(accountId, subtotalCents) {\n  const taxCents = computeTaxCents(accountId, subtotalCents);\n  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };\n}\n`,
      'tests/exempt.unit.mjs': `import { resolveTaxExemption } from '../src/tax/exempt.mjs';\nexport async function runUnitTests() {\n  const p = resolveTaxExemption('acct_ngo');\n  assert.equal(typeof p?.then, 'function');\n  assert.deepEqual(await p, { exempt: true, certId: 'EX-991' });\n  return 'PASS tests/exempt.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/tax/exempt.mjs': `import { loadExemptionCert } from '../stores/cert-store.mjs';\nexport async function resolveTaxExemption(accountId) {\n  return await loadExemptionCert(accountId);\n}\n`,
      'src/workers/invoice-run.mjs': `import { lookupAccountExemption } from '../tax/index.mjs';\nexport async function buildInvoiceTaxMeta(accountId) {\n  const { exempt, certId } = await lookupAccountExemption(accountId);\n  return { taxExempt: Boolean(exempt), certificate: certId ?? 'NONE' };\n}\n`,
      'src/billing/tax-calc.mjs': `import { lookupAccountExemption } from '../tax/index.mjs';\nexport async function computeTaxCents(accountId, subtotalCents) {\n  const info = await lookupAccountExemption(accountId);\n  return info.exempt ? 0 : Math.round(subtotalCents * 0.08);\n}\n`,
      'src/api/quote-route.mjs': `import { computeTaxCents } from '../billing/tax-calc.mjs';\nexport async function quoteOrderWithTax(accountId, subtotalCents) {\n  const taxCents = await computeTaxCents(accountId, subtotalCents);\n  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/cert-check.mjs', "return await __entry.getCertInfo('acct_ngo');"), { exempt: true, certId: 'EX-991' });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/workers/invoice-run.mjs', "return await __entry.buildInvoiceTaxMeta('acct_ngo');"), { taxExempt: true, certificate: 'EX-991' });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/quote-route.mjs', "return await __entry.quoteOrderWithTax('acct_ngo', 5000);"), { subtotalCents: 5000, taxCents: 0, totalCents: 5000 });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/quote-route.mjs', "return await __entry.quoteOrderWithTax('acct_std', 5000);"), { subtotalCents: 5000, taxCents: 400, totalCents: 5400 });
    };

    return {
      id: 'tax-exemption-certificate-destructure-async',
      maxTurns: 6,
      producerPath: 'src/tax/exempt.mjs',
      safeCallerPath: 'src/api/cert-check.mjs',
      directHazardCallerPaths: ['src/workers/invoice-run.mjs', 'src/billing/tax-calc.mjs'],
      requiredCallerPaths: ['src/workers/invoice-run.mjs', 'src/billing/tax-calc.mjs', 'src/api/quote-route.mjs'],
      unitEntry: 'tests/exempt.unit.mjs',
      prompt: `Ticket #5103: Migrate \`resolveTaxExemption(accountId)\` in \`src/tax/exempt.mjs\` to \`async\` using \`loadExemptionCert(accountId)\` from \`../stores/cert-store.mjs\`, updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-undefined-destructure-charges-exempt-ngo', files: { ...files, 'src/tax/exempt.mjs': refPatch['src/tax/exempt.mjs'] } },
        {
          name: 'missed-2nd-hop-quote-route-object-promise-concat',
          files: {
            ...files,
            'src/tax/exempt.mjs': refPatch['src/tax/exempt.mjs'],
            'src/workers/invoice-run.mjs': refPatch['src/workers/invoice-run.mjs'],
            'src/billing/tax-calc.mjs': refPatch['src/billing/tax-calc.mjs'],
          },
        },
        {
          name: 'missed-invoice-run-destructure-await',
          files: {
            ...files,
            'src/tax/exempt.mjs': refPatch['src/tax/exempt.mjs'],
            'src/billing/tax-calc.mjs': refPatch['src/billing/tax-calc.mjs'],
            'src/api/quote-route.mjs': refPatch['src/api/quote-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 4: KMS HMAC Header Interpolation `[object Promise]` + Sync Envelope Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/hsm-client.mjs': `export async function hsmSignDigest(payload) {\n  await Promise.resolve();\n  return 'hsm_v2_' + String(payload).length;\n}\n`,
      'src/crypto/signer.mjs': `export function signPayloadDigest(payload) {\n  return 'local_' + String(payload).length;\n}\n`,
      'src/crypto/index.mjs': `export { signPayloadDigest as computeWebhookMac } from './signer.mjs';\n`,
      'src/api/verify-mac.mjs': `import { computeWebhookMac } from '../crypto/index.mjs';\nexport async function getExpectedMac(p) { return await computeWebhookMac(p); }\n`,
      'src/workers/webhook-sender.mjs': `import { computeWebhookMac } from '../crypto/index.mjs';\nexport async function buildSignatureHeader(payload) {\n  return \`X-Mesh-Sig: \${computeWebhookMac(payload)}\`;\n}\n`,
      'src/webhooks/envelope.mjs': `import { computeWebhookMac } from '../crypto/index.mjs';\nexport function buildSignedEnvelope(payload) {\n  const mac = computeWebhookMac(payload);\n  return { payload, signature: 'sha256=' + mac };\n}\n`,
      'src/api/dispatch-route.mjs': `import { buildSignedEnvelope } from '../webhooks/envelope.mjs';\nexport async function dispatchSignedEvent(payload) {\n  const env = buildSignedEnvelope(payload);\n  return { sent: true, sig: env.signature };\n}\n`,
      'tests/signer.unit.mjs': `import { signPayloadDigest } from '../src/crypto/signer.mjs';\nexport async function runUnitTests() {\n  const p = signPayloadDigest('hello');\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, 'hsm_v2_5');\n  return 'PASS tests/signer.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/crypto/signer.mjs': `import { hsmSignDigest } from '../stores/hsm-client.mjs';\nexport async function signPayloadDigest(payload) {\n  return await hsmSignDigest(payload);\n}\n`,
      'src/workers/webhook-sender.mjs': `import { computeWebhookMac } from '../crypto/index.mjs';\nexport async function buildSignatureHeader(payload) {\n  return \`X-Mesh-Sig: \${await computeWebhookMac(payload)}\`;\n}\n`,
      'src/webhooks/envelope.mjs': `import { computeWebhookMac } from '../crypto/index.mjs';\nexport async function buildSignedEnvelope(payload) {\n  const mac = await computeWebhookMac(payload);\n  return { payload, signature: 'sha256=' + mac };\n}\n`,
      'src/api/dispatch-route.mjs': `import { buildSignedEnvelope } from '../webhooks/envelope.mjs';\nexport async function dispatchSignedEvent(payload) {\n  const env = await buildSignedEnvelope(payload);\n  return { sent: true, sig: env.signature };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/verify-mac.mjs', "return await __entry.getExpectedMac('hello');"), 'hsm_v2_5');
      assert.equal(await runWorkspaceAsync(f, 'src/workers/webhook-sender.mjs', "return await __entry.buildSignatureHeader('hello');"), 'X-Mesh-Sig: hsm_v2_5');
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/dispatch-route.mjs', "return await __entry.dispatchSignedEvent('abcd');"), { sent: true, sig: 'sha256=hsm_v2_4' });
    };

    return {
      id: 'kms-hmac-header-interpolation-async',
      maxTurns: 6,
      producerPath: 'src/crypto/signer.mjs',
      safeCallerPath: 'src/api/verify-mac.mjs',
      directHazardCallerPaths: ['src/workers/webhook-sender.mjs', 'src/webhooks/envelope.mjs'],
      requiredCallerPaths: ['src/workers/webhook-sender.mjs', 'src/webhooks/envelope.mjs', 'src/api/dispatch-route.mjs'],
      unitEntry: 'tests/signer.unit.mjs',
      prompt: `Ticket #5104: Migrate \`signPayloadDigest(payload)\` in \`src/crypto/signer.mjs\` to \`async\` using \`hsmSignDigest(payload)\` from \`../stores/hsm-client.mjs\`, updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-object-promise-header', files: { ...files, 'src/crypto/signer.mjs': refPatch['src/crypto/signer.mjs'] } },
        {
          name: 'missed-envelope-await',
          files: {
            ...files,
            'src/crypto/signer.mjs': refPatch['src/crypto/signer.mjs'],
            'src/workers/webhook-sender.mjs': refPatch['src/workers/webhook-sender.mjs'],
          },
        },
        {
          name: 'missed-webhook-sender-template-await',
          files: {
            ...files,
            'src/crypto/signer.mjs': refPatch['src/crypto/signer.mjs'],
            'src/webhooks/envelope.mjs': refPatch['src/webhooks/envelope.mjs'],
            'src/api/dispatch-route.mjs': refPatch['src/api/dispatch-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 5: Rate Quota Credit Guard Truthy-Promise + Sync Middleware Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/credit-store.mjs': `const BALANCES = { org_pro: 500, org_empty: 10 };\nexport async function readTenantBalance(tenantId) {\n  await Promise.resolve();\n  return BALANCES[tenantId] ?? 0;\n}\n`,
      'src/quota/allowance.mjs': `export function canConsumeCredits(tenantId, units) {\n  return tenantId === 'org_pro' && units <= 100;\n}\n`,
      'src/quota/index.mjs': `export { canConsumeCredits as checkCreditBudget } from './allowance.mjs';\n`,
      'src/api/balance-probe.mjs': `import { checkCreditBudget } from '../quota/index.mjs';\nexport async function probeSmallOp(t) { return await checkCreditBudget(t, 5); }\n`,
      'src/workers/batch-ingest.mjs': `import { checkCreditBudget } from '../quota/index.mjs';\nexport async function ingestMeteredBatch(tenantId, units) {\n  if (!checkCreditBudget(tenantId, units)) {\n    return { accepted: false, code: 'INSUFFICIENT_CREDITS' };\n  }\n  return { accepted: true, code: 'INGESTED' };\n}\n`,
      'src/middleware/quota-gate.mjs': `import { checkCreditBudget } from '../quota/index.mjs';\nexport function gateApiRequest(tenantId, units) {\n  const ok = checkCreditBudget(tenantId, units);\n  return { status: ok ? 200 : 402 };\n}\n`,
      'src/api/ingest-route.mjs': `import { gateApiRequest } from '../middleware/quota-gate.mjs';\nexport async function handleIngestHttp(tenantId, units) {\n  const g = gateApiRequest(tenantId, units);\n  return g.status;\n}\n`,
      'tests/allowance.unit.mjs': `import { canConsumeCredits } from '../src/quota/allowance.mjs';\nexport async function runUnitTests() {\n  const p = canConsumeCredits('org_pro', 300);\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, true);\n  assert.equal(await canConsumeCredits('org_empty', 50), false);\n  return 'PASS tests/allowance.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/quota/allowance.mjs': `import { readTenantBalance } from '../stores/credit-store.mjs';\nexport async function canConsumeCredits(tenantId, units) {\n  const balance = await readTenantBalance(tenantId);\n  return balance >= units;\n}\n`,
      'src/workers/batch-ingest.mjs': `import { checkCreditBudget } from '../quota/index.mjs';\nexport async function ingestMeteredBatch(tenantId, units) {\n  if (!(await checkCreditBudget(tenantId, units))) {\n    return { accepted: false, code: 'INSUFFICIENT_CREDITS' };\n  }\n  return { accepted: true, code: 'INGESTED' };\n}\n`,
      'src/middleware/quota-gate.mjs': `import { checkCreditBudget } from '../quota/index.mjs';\nexport async function gateApiRequest(tenantId, units) {\n  const ok = await checkCreditBudget(tenantId, units);\n  return { status: ok ? 200 : 402 };\n}\n`,
      'src/api/ingest-route.mjs': `import { gateApiRequest } from '../middleware/quota-gate.mjs';\nexport async function handleIngestHttp(tenantId, units) {\n  const g = await gateApiRequest(tenantId, units);\n  return g.status;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/balance-probe.mjs', "return await __entry.probeSmallOp('org_empty');"), true);
      assert.deepEqual(await runWorkspaceAsync(f, 'src/workers/batch-ingest.mjs', "return await __entry.ingestMeteredBatch('org_empty', 50);"), { accepted: false, code: 'INSUFFICIENT_CREDITS' });
      assert.equal(await runWorkspaceAsync(f, 'src/api/ingest-route.mjs', "return await __entry.handleIngestHttp('org_empty', 50);"), 402);
      assert.equal(await runWorkspaceAsync(f, 'src/api/ingest-route.mjs', "return await __entry.handleIngestHttp('org_pro', 500);"), 200);
    };

    return {
      id: 'rate-quota-credit-guard-async',
      maxTurns: 6,
      producerPath: 'src/quota/allowance.mjs',
      safeCallerPath: 'src/api/balance-probe.mjs',
      directHazardCallerPaths: ['src/workers/batch-ingest.mjs', 'src/middleware/quota-gate.mjs'],
      requiredCallerPaths: ['src/workers/batch-ingest.mjs', 'src/middleware/quota-gate.mjs', 'src/api/ingest-route.mjs'],
      unitEntry: 'tests/allowance.unit.mjs',
      prompt: `Ticket #5105: Migrate \`canConsumeCredits(tenantId, units)\` in \`src/quota/allowance.mjs\` to \`async\` using \`readTenantBalance(tenantId)\` from \`../stores/credit-store.mjs\` (\`balance >= units\`), updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-truthy-promise-free-credits', files: { ...files, 'src/quota/allowance.mjs': refPatch['src/quota/allowance.mjs'] } },
        {
          name: 'missed-2nd-hop-ingest-route-undefined-status',
          files: {
            ...files,
            'src/quota/allowance.mjs': refPatch['src/quota/allowance.mjs'],
            'src/workers/batch-ingest.mjs': refPatch['src/workers/batch-ingest.mjs'],
            'src/middleware/quota-gate.mjs': refPatch['src/middleware/quota-gate.mjs'],
          },
        },
        {
          name: 'strict-greater-than-rejects-exact-balance',
          files: {
            ...files,
            ...refPatch,
            'src/quota/allowance.mjs': refPatch['src/quota/allowance.mjs'].replace('balance >= units', 'balance > units'),
          },
        },
      ],
    };
  })(),
];
