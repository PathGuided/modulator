import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function build14FileHttpWorkspace(extraFiles) {
  return {
    'package.json': '{"name":"@by2/fullstack-http-workspace","type":"module","scripts":{"test":"node --test"}}\n',
    'services/api/config.mjs': 'export const API_SERVICE_NAME = "core-http-api";\n',
    'services/api/middleware/auth-scheme.mjs': 'export const REQUIRED_AUTH = "Bearer";\n',
    'packages/sdk/config.mjs': 'export const SDK_USER_AGENT = "acme-js-sdk/2.4.0";\n',
    'packages/sdk/transport.mjs': [
      'let __dispatcher = null;',
      'export function __bindTestDispatcher(fn) { __dispatcher = fn; }',
      'export function httpRequest(method, url, body) {',
      '  if (!__dispatcher) throw new Error("No HTTP transport dispatcher bound");',
      '  return __dispatcher(method, url, body);',
      '}',
    ].join('\n') + '\n',
    'services/bff/cache-policy.mjs': 'export const DEFAULT_BFF_STALE_MS = 3000;\n',
    'src/shared/constants.mjs': 'export const PLATFORM_ENV = "production";\n',
    ...extraFiles,
  };
}

export const TASKS_PART1 = [
  // Task 1: Webhook Secret Rotation (POST /v1/projects/:projectId/webhooks/:hookId/rotate: 200->202, secretToken->signingSecret, rotatedAt->effectiveAt)
  (() => {
    const routePath = 'services/api/routes/webhook-rotate.mjs';
    const sibRoutePath = 'services/api/routes/webhook-ping.mjs';
    const sdkPath = 'packages/sdk/webhooks-client.mjs';
    const bffPath = 'services/bff/loaders/webhook-rotation-action.mjs';
    const sibBffPath = 'services/bff/loaders/webhook-health-card.mjs';
    const testPath = 'tests/webhook-rotate-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "POST", path: "/v1/projects/:projectId/webhooks/:hookId/rotate" };',
        '',
        'export function handleRotateWebhookSecret(req) {',
        '  const { projectId, hookId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: {',
        '      projectId,',
        '      hookId,',
        '      secretToken: `whsec_${projectId}_${hookId}`,',
        '      rotatedAt: "2026-05-01T00:00:00Z",',
        '    },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/projects/:projectId/webhooks/:hookId/ping" };',
        'export function handlePingWebhook(req) {',
        '  return { status: 200, body: { hookId: req.params.hookId, latencyMs: 12 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleRotateWebhookSecret } from "./routes/webhook-rotate.mjs";',
        'import { handlePingWebhook } from "./routes/webhook-ping.mjs";',
        'export function dispatchApiRequest(method, urlStr, body = {}) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/projects\\/([^/]+)\\/webhooks\\/([^/]+)\\/rotate$/.exec(u.pathname);',
        '  if (method === "POST" && m) return handleRotateWebhookSecret({ params: { projectId: m[1], hookId: m[2] }, body });',
        '  m = /^\\/v1\\/projects\\/([^/]+)\\/webhooks\\/([^/]+)\\/ping$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handlePingWebhook({ params: { projectId: m[1], hookId: m[2] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function rotateProjectWebhook(baseUrl, projId, webhookId) {',
        '  const res = httpRequest("POST", `${baseUrl}/v1/projects/${projId}/webhooks/${webhookId}/rotate`, {});',
        '  if (res.status !== 200) throw new Error(`Webhook rotate failed: ${res.status}`);',
        '  return { secret: res.body.secretToken, timestamp: res.body.rotatedAt };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function triggerWebhookRotationModal(apiOrigin, pid, hid) {',
        '  const resp = httpRequest("POST", `${apiOrigin}/v1/projects/${pid}/webhooks/${hid}/rotate?source=ui`, {});',
        '  return { accepted: resp.status === 200, maskedSecret: resp.body.secretToken.slice(0, 10), when: resp.body.rotatedAt };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadWebhookPingCard(apiOrigin, pid, hid) {',
        '  const resp = httpRequest("GET", `${apiOrigin}/v1/projects/${pid}/webhooks/${hid}/ping`);',
        '  return { ok: resp.status === 200, latencyMs: resp.body.latencyMs };',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleRotateWebhookSecret } from "../services/api/routes/webhook-rotate.mjs";',
        'export function runTests() {',
        '  const res = handleRotateWebhookSecret({ params: { projectId: "p1", hookId: "h9" }, body: {} });',
        '  assert.deepEqual(res, {',
        '    status: 202,',
        '    body: { projectId: "p1", hookId: "h9", signingSecret: "whsec_p1_h9", effectiveAt: "2026-05-01T00:00:00Z" },',
        '  });',
        '  return [{ name: "POST /v1/projects/:projectId/webhooks/:hookId/rotate returns 202 signingSecret and effectiveAt", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath]
        .replace('status: 200', 'status: 202')
        .replace('secretToken:', 'signingSecret:')
        .replace('rotatedAt:', 'effectiveAt:');
      f[sdkPath] = f[sdkPath]
        .replace('res.status !== 200', 'res.status !== 202')
        .replace('res.body.secretToken', 'res.body.signingSecret')
        .replace('res.body.rotatedAt', 'res.body.effectiveAt');
      f[bffPath] = f[bffPath]
        .replace('resp.status === 200', 'resp.status === 202')
        .replace('resp.body.secretToken', 'resp.body.signingSecret')
        .replace('resp.body.rotatedAt', 'resp.body.effectiveAt');
      return f;
    };

    return {
      id: 'http-webhook-secret-rotate-202-key-rename',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9301: Update `handleRotateWebhookSecret(req)` in `services/api/routes/webhook-rotate.mjs` (`POST /v1/projects/:projectId/webhooks/:hookId/rotate`) to return `status: 202` and rename response body keys `secretToken -> signingSecret` and `rotatedAt -> effectiveAt`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [routePath]: ref[routePath] },
          { ...base, [routePath]: ref[routePath], [sdkPath]: ref[sdkPath] },
          { ...base, [routePath]: ref[routePath], [bffPath]: ref[bffPath] },
        ];
      },
      verifyEndToEndHttpOracle(f) {
        const out = runWorkspaceVm(
          f,
          'services/api/router.mjs',
          `const tr = __require("packages/sdk/transport.mjs", null);
           tr.__bindTestDispatcher(__entry.dispatchApiRequest);
           const sdk = __require(${JSON.stringify(sdkPath)}, null);
           const bff = __require(${JSON.stringify(bffPath)}, null);
           const sib = __require(${JSON.stringify(sibBffPath)}, null);
           return {
             sdkOut: sdk.rotateProjectWebhook("http://api.local", "prj_4", "hk_2"),
             bffOut: bff.triggerWebhookRotationModal("http://api.local", "prj_4", "hk_2"),
             sibOut: sib.loadWebhookPingCard("http://api.local", "prj_4", "hk_2"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { secret: 'whsec_prj_4_hk_2', timestamp: '2026-05-01T00:00:00Z' });
        assert.deepEqual(out.bffOut, { accepted: true, maskedSecret: 'whsec_prj_', when: '2026-05-01T00:00:00Z' });
        assert.deepEqual(out.sibOut, { ok: true, latencyMs: 12 });
      },
    };
  })(),

  // Task 2: Billing Invoice Preview Envelope Wrap (GET /v2/accounts/:accountId/invoices/preview: wrap inside body.data)
  (() => {
    const routePath = 'services/api/routes/invoice-preview.mjs';
    const sibRoutePath = 'services/api/routes/invoice-history.mjs';
    const sdkPath = 'packages/sdk/billing-client.mjs';
    const bffPath = 'services/bff/loaders/checkout-estimate.mjs';
    const sibBffPath = 'services/bff/loaders/past-invoices-list.mjs';
    const testPath = 'tests/invoice-preview-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v2/accounts/:accountId/invoices/preview" };',
        '',
        'export function handleGetInvoicePreview(req) {',
        '  const { accountId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { accountId, subtotalCents: 4000, taxCents: 600, currency: "USD" },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v2/accounts/:accountId/invoices/history" };',
        'export function handleGetInvoiceHistory(req) {',
        '  return { status: 200, body: { accountId: req.params.accountId, count: 3 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleGetInvoicePreview } from "./routes/invoice-preview.mjs";',
        'import { handleGetInvoiceHistory } from "./routes/invoice-history.mjs";',
        'export function dispatchApiRequest(method, urlStr) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v2\\/accounts\\/([^/]+)\\/invoices\\/preview$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetInvoicePreview({ params: { accountId: m[1] } });',
        '  m = /^\\/v2\\/accounts\\/([^/]+)\\/invoices\\/history$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetInvoiceHistory({ params: { accountId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function fetchAccountInvoicePreview(baseUrl, acctId) {',
        '  const res = httpRequest("GET", `${baseUrl}/v2/accounts/${acctId}/invoices/preview`);',
        '  return { totalCents: res.body.subtotalCents + res.body.taxCents, currency: res.body.currency };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function loadCheckoutEstimateDrawer(apiOrigin, id) {',
        '  const resp = httpRequest("GET", `${apiOrigin}/v2/accounts/${id}/invoices/preview?locale=en`);',
        '  return { label: `${resp.body.currency} ${(resp.body.subtotalCents + resp.body.taxCents) / 100}` };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadPastInvoicesCount(apiOrigin, id) {',
        '  return httpRequest("GET", `${apiOrigin}/v2/accounts/${id}/invoices/history`).body.count;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleGetInvoicePreview } from "../services/api/routes/invoice-preview.mjs";',
        'export function runTests() {',
        '  const res = handleGetInvoicePreview({ params: { accountId: "acc_1" } });',
        '  assert.deepEqual(res, {',
        '    status: 200,',
        '    body: {',
        '      data: { accountId: "acc_1", subtotalCents: 4000, taxCents: 600, currency: "USD" },',
        '      meta: { estimated: true },',
        '    },',
        '  });',
        '  return [{ name: "GET /v2/accounts/:accountId/invoices/preview wraps fields under body.data with meta.estimated", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath].replace(
        'body: { accountId, subtotalCents: 4000, taxCents: 600, currency: "USD" }',
        'body: { data: { accountId, subtotalCents: 4000, taxCents: 600, currency: "USD" }, meta: { estimated: true } }',
      );
      f[sdkPath] = f[sdkPath].replaceAll('res.body.', 'res.body.data.');
      f[bffPath] = f[bffPath].replaceAll('resp.body.', 'resp.body.data.');
      return f;
    };

    return {
      id: 'http-billing-invoice-preview-envelope-wrap',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9302: Update `handleGetInvoicePreview(req)` in `services/api/routes/invoice-preview.mjs` (`GET /v2/accounts/:accountId/invoices/preview`) so `body` wraps the preview fields under `{ data: { accountId, subtotalCents: 4000, taxCents: 600, currency: "USD" }, meta: { estimated: true } }`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [routePath]: ref[routePath] },
          { ...base, [routePath]: ref[routePath], [sdkPath]: ref[sdkPath] },
          { ...base, [routePath]: ref[routePath], [bffPath]: ref[bffPath] },
        ];
      },
      verifyEndToEndHttpOracle(f) {
        const out = runWorkspaceVm(
          f,
          'services/api/router.mjs',
          `const tr = __require("packages/sdk/transport.mjs", null);
           tr.__bindTestDispatcher(__entry.dispatchApiRequest);
           const sdk = __require(${JSON.stringify(sdkPath)}, null);
           const bff = __require(${JSON.stringify(bffPath)}, null);
           const sib = __require(${JSON.stringify(sibBffPath)}, null);
           return {
             sdkOut: sdk.fetchAccountInvoicePreview("http://api.local", "acc_8"),
             bffOut: bff.loadCheckoutEstimateDrawer("http://api.local", "acc_8"),
             sibOut: sib.loadPastInvoicesCount("http://api.local", "acc_8"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { totalCents: 4600, currency: 'USD' });
        assert.deepEqual(out.bffOut, { label: 'USD 46' });
        assert.equal(out.sibOut, 3);
      },
    };
  })(),

  // Task 3: Feature Flag Evaluation Required Query Param & Key Rename (GET /v1/workspaces/:workspaceId/flags/:flagKey)
  (() => {
    const routePath = 'services/api/routes/flag-eval.mjs';
    const sibRoutePath = 'services/api/routes/flag-audit.mjs';
    const sdkPath = 'packages/sdk/flags-client.mjs';
    const bffPath = 'services/bff/loaders/feature-gate-loader.mjs';
    const sibBffPath = 'services/bff/loaders/flag-audit-feed.mjs';
    const testPath = 'tests/flag-eval-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/workspaces/:workspaceId/flags/:flagKey" };',
        '',
        'export function handleEvaluateFlag(req) {',
        '  const { workspaceId, flagKey } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { workspaceId, flagKey, enabled: true, variant: "treatment_b" },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/workspaces/:workspaceId/flags-audit" };',
        'export function handleGetFlagAudit(req) {',
        '  return { status: 200, body: { workspaceId: req.params.workspaceId, entries: 7 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleEvaluateFlag } from "./routes/flag-eval.mjs";',
        'import { handleGetFlagAudit } from "./routes/flag-audit.mjs";',
        'export function dispatchApiRequest(method, urlStr) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/workspaces\\/([^/]+)\\/flags\\/([^/]+)$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleEvaluateFlag({ params: { workspaceId: m[1], flagKey: m[2] }, query: Object.fromEntries(u.searchParams) });',
        '  m = /^\\/v1\\/workspaces\\/([^/]+)\\/flags-audit$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetFlagAudit({ params: { workspaceId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function evaluateWorkspaceFlag(baseUrl, wsId, key, env = "production") {',
        '  const res = httpRequest("GET", `${baseUrl}/v1/workspaces/${wsId}/flags/${key}`);',
        '  if (res.status !== 200) throw new Error(`Flag eval error ${res.status}`);',
        '  return { on: res.body.enabled, bucket: res.body.variant };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function loadSSRFeatureGate(apiOrigin, wsSlug, featureName, runtimeEnv = "production") {',
        '  const resp = httpRequest("GET", `${apiOrigin}/v1/workspaces/${wsSlug}/flags/${featureName}`);',
        '  if (resp.status !== 200) throw new Error("SSR flag fetch failed");',
        '  return { allowRender: Boolean(resp.body.enabled), arm: resp.body.variant };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadFlagAuditCount(apiOrigin, wsSlug) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/workspaces/${wsSlug}/flags-audit`).body.entries;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleEvaluateFlag } from "../services/api/routes/flag-eval.mjs";',
        'export function runTests() {',
        '  const missing = handleEvaluateFlag({ params: { workspaceId: "w1", flagKey: "checkout_v2" }, query: {} });',
        '  assert.equal(missing.status, 400);',
        '  const ok = handleEvaluateFlag({ params: { workspaceId: "w1", flagKey: "checkout_v2" }, query: { environment: "production" } });',
        '  assert.deepEqual(ok, {',
        '    status: 200,',
        '    body: { workspaceId: "w1", flagKey: "checkout_v2", environment: "production", isActive: true, assignedVariant: "treatment_b" },',
        '  });',
        '  return [{ name: "GET /v1/workspaces/:workspaceId/flags/:flagKey requires query.environment and returns isActive + assignedVariant", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/workspaces/:workspaceId/flags/:flagKey" };',
        '',
        'export function handleEvaluateFlag(req) {',
        '  const { workspaceId, flagKey } = req.params;',
        '  const environment = req.query?.environment;',
        '  if (!environment) return { status: 400, body: { error: "missing_environment" } };',
        '  return {',
        '    status: 200,',
        '    body: { workspaceId, flagKey, environment, isActive: true, assignedVariant: "treatment_b" },',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[sdkPath] = f[sdkPath]
        .replace('`${baseUrl}/v1/workspaces/${wsId}/flags/${key}`', '`${baseUrl}/v1/workspaces/${wsId}/flags/${key}?environment=${encodeURIComponent(env)}`')
        .replace('res.body.enabled', 'res.body.isActive')
        .replace('res.body.variant', 'res.body.assignedVariant');
      f[bffPath] = f[bffPath]
        .replace('`${apiOrigin}/v1/workspaces/${wsSlug}/flags/${featureName}`', '`${apiOrigin}/v1/workspaces/${wsSlug}/flags/${featureName}?environment=${encodeURIComponent(runtimeEnv)}`')
        .replace('resp.body.enabled', 'resp.body.isActive')
        .replace('resp.body.variant', 'resp.body.assignedVariant');
      return f;
    };

    return {
      id: 'http-feature-flag-eval-required-env-query',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9303: Update `handleEvaluateFlag(req)` in `services/api/routes/flag-eval.mjs` (`GET /v1/workspaces/:workspaceId/flags/:flagKey`) to require `req.query?.environment` (return `{ status: 400, body: { error: "missing_environment" } }` when absent), include `environment` in the 200 response body, and rename `enabled -> isActive` and `variant -> assignedVariant`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [routePath]: ref[routePath] },
          { ...base, [routePath]: ref[routePath], [sdkPath]: ref[sdkPath] },
          { ...base, [routePath]: ref[routePath], [bffPath]: ref[bffPath] },
        ];
      },
      verifyEndToEndHttpOracle(f) {
        const out = runWorkspaceVm(
          f,
          'services/api/router.mjs',
          `const tr = __require("packages/sdk/transport.mjs", null);
           tr.__bindTestDispatcher(__entry.dispatchApiRequest);
           const sdk = __require(${JSON.stringify(sdkPath)}, null);
           const bff = __require(${JSON.stringify(bffPath)}, null);
           const sib = __require(${JSON.stringify(sibBffPath)}, null);
           return {
             sdkOut: sdk.evaluateWorkspaceFlag("http://api.local", "ws_5", "new_nav"),
             bffOut: bff.loadSSRFeatureGate("http://api.local", "ws_5", "new_nav"),
             sibOut: sib.loadFlagAuditCount("http://api.local", "ws_5"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { on: true, bucket: 'treatment_b' });
        assert.deepEqual(out.bffOut, { allowRender: true, arm: 'treatment_b' });
        assert.equal(out.sibOut, 7);
      },
    };
  })(),

  // Task 4: Merchant Payout Batch Submit (POST /v1/merchants/:merchantId/payout-batches: require body.clientRequestId, 200->201, batchRef->payoutBatchId)
  (() => {
    const routePath = 'services/api/routes/payout-batches.mjs';
    const sibRoutePath = 'services/api/routes/payout-balance.mjs';
    const sdkPath = 'packages/sdk/payouts-client.mjs';
    const bffPath = 'services/bff/loaders/treasury-disburse.mjs';
    const sibBffPath = 'services/bff/loaders/merchant-balance-widget.mjs';
    const testPath = 'tests/payout-batches-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "POST", path: "/v1/merchants/:merchantId/payout-batches" };',
        '',
        'export function handleCreatePayoutBatch(req) {',
        '  const { merchantId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { merchantId, batchRef: `pb_${merchantId}`, totalCents: req.body.totalCents },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/merchants/:merchantId/balance" };',
        'export function handleGetMerchantBalance(req) {',
        '  return { status: 200, body: { merchantId: req.params.merchantId, availableCents: 95000 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleCreatePayoutBatch } from "./routes/payout-batches.mjs";',
        'import { handleGetMerchantBalance } from "./routes/payout-balance.mjs";',
        'export function dispatchApiRequest(method, urlStr, body = {}) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/merchants\\/([^/]+)\\/payout-batches$/.exec(u.pathname);',
        '  if (method === "POST" && m) return handleCreatePayoutBatch({ params: { merchantId: m[1] }, body });',
        '  m = /^\\/v1\\/merchants\\/([^/]+)\\/balance$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetMerchantBalance({ params: { merchantId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function submitMerchantPayoutBatch(baseUrl, merchId, totalCents, requestId = `req_${merchId}`) {',
        '  const res = httpRequest("POST", `${baseUrl}/v1/merchants/${merchId}/payout-batches`, { totalCents });',
        '  if (res.status !== 200) throw new Error(`Payout batch failed: ${res.status}`);',
        '  return { id: res.body.batchRef, amountCents: res.body.totalCents };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function submitTreasuryPayoutAction(apiOrigin, mid, cents, traceKey = `bff_${mid}`) {',
        '  const resp = httpRequest("POST", `${apiOrigin}/v1/merchants/${mid}/payout-batches`, { totalCents: cents });',
        '  return { created: resp.status === 200, batchId: resp.body.batchRef };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadMerchantBalance(apiOrigin, mid) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/merchants/${mid}/balance`).body.availableCents;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleCreatePayoutBatch } from "../services/api/routes/payout-batches.mjs";',
        'export function runTests() {',
        '  const bad = handleCreatePayoutBatch({ params: { merchantId: "m1" }, body: { totalCents: 8000 } });',
        '  assert.equal(bad.status, 400);',
        '  const ok = handleCreatePayoutBatch({ params: { merchantId: "m1" }, body: { totalCents: 8000, clientRequestId: "cr_1" } });',
        '  assert.deepEqual(ok, {',
        '    status: 201,',
        '    body: { merchantId: "m1", payoutBatchId: "pb_m1", totalCents: 8000 },',
        '  });',
        '  return [{ name: "POST /v1/merchants/:merchantId/payout-batches requires clientRequestId and returns 201 payoutBatchId", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = [
        'export const ROUTE_SPEC = { method: "POST", path: "/v1/merchants/:merchantId/payout-batches" };',
        '',
        'export function handleCreatePayoutBatch(req) {',
        '  const { merchantId } = req.params;',
        '  if (!req.body?.clientRequestId) return { status: 400, body: { error: "missing_client_request_id" } };',
        '  return {',
        '    status: 201,',
        '    body: { merchantId, payoutBatchId: `pb_${merchantId}`, totalCents: req.body.totalCents },',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[sdkPath] = f[sdkPath]
        .replace('{ totalCents }', '{ totalCents, clientRequestId: requestId }')
        .replace('res.status !== 200', 'res.status !== 201')
        .replace('res.body.batchRef', 'res.body.payoutBatchId');
      f[bffPath] = f[bffPath]
        .replace('{ totalCents: cents }', '{ totalCents: cents, clientRequestId: traceKey }')
        .replace('resp.status === 200', 'resp.status === 201')
        .replace('resp.body.batchRef', 'resp.body.payoutBatchId');
      return f;
    };

    return {
      id: 'http-payout-batch-submit-201-idempotency-body',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9304: Update `handleCreatePayoutBatch(req)` in `services/api/routes/payout-batches.mjs` (`POST /v1/merchants/:merchantId/payout-batches`) to return `{ status: 400, body: { error: "missing_client_request_id" } }` when `!req.body?.clientRequestId`, and on success return `status: 201` with `payoutBatchId` (renaming `batchRef`), keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [routePath]: ref[routePath] },
          { ...base, [routePath]: ref[routePath], [sdkPath]: ref[sdkPath] },
          { ...base, [routePath]: ref[routePath], [bffPath]: ref[bffPath] },
        ];
      },
      verifyEndToEndHttpOracle(f) {
        const out = runWorkspaceVm(
          f,
          'services/api/router.mjs',
          `const tr = __require("packages/sdk/transport.mjs", null);
           tr.__bindTestDispatcher(__entry.dispatchApiRequest);
           const sdk = __require(${JSON.stringify(sdkPath)}, null);
           const bff = __require(${JSON.stringify(bffPath)}, null);
           const sib = __require(${JSON.stringify(sibBffPath)}, null);
           return {
             sdkOut: sdk.submitMerchantPayoutBatch("http://api.local", "m_9", 12500),
             bffOut: bff.submitTreasuryPayoutAction("http://api.local", "m_9", 12500),
             sibOut: sib.loadMerchantBalance("http://api.local", "m_9"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { id: 'pb_m_9', amountCents: 12500 });
        assert.deepEqual(out.bffOut, { created: true, batchId: 'pb_m_9' });
        assert.equal(out.sibOut, 95000);
      },
    };
  })(),

  // Task 5: Session Revocation Structured Error Envelope & Key Rename (DELETE /v1/users/:userId/sessions/:sessionId)
  (() => {
    const routePath = 'services/api/routes/session-revoke.mjs';
    const sibRoutePath = 'services/api/routes/session-list.mjs';
    const sdkPath = 'packages/sdk/sessions-client.mjs';
    const bffPath = 'services/bff/loaders/security-revoke-button.mjs';
    const sibBffPath = 'services/bff/loaders/active-sessions-table.mjs';
    const testPath = 'tests/session-revoke-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "DELETE", path: "/v1/users/:userId/sessions/:sessionId" };',
        '',
        'export function handleDeleteUserSession(req) {',
        '  const { userId, sessionId } = req.params;',
        '  if (sessionId === "locked") {',
        '    return { status: 409, body: { error: "session_locked" } };',
        '  }',
        '  return { status: 200, body: { userId, sessionId, revoked: true } };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/users/:userId/sessions" };',
        'export function handleListUserSessions(req) {',
        '  return { status: 200, body: { userId: req.params.userId, activeCount: 2 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleDeleteUserSession } from "./routes/session-revoke.mjs";',
        'import { handleListUserSessions } from "./routes/session-list.mjs";',
        'export function dispatchApiRequest(method, urlStr) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/users\\/([^/]+)\\/sessions\\/([^/]+)$/.exec(u.pathname);',
        '  if (method === "DELETE" && m) return handleDeleteUserSession({ params: { userId: m[1], sessionId: m[2] } });',
        '  m = /^\\/v1\\/users\\/([^/]+)\\/sessions$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleListUserSessions({ params: { userId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function revokeUserSession(baseUrl, uid, sid) {',
        '  const res = httpRequest("DELETE", `${baseUrl}/v1/users/${uid}/sessions/${sid}`);',
        '  if (res.status === 409) return { ok: false, errorCode: res.body.error.toUpperCase() };',
        '  return { ok: Boolean(res.body.revoked), errorCode: null };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function executeRevokeSessionAction(apiOrigin, userId, sessId) {',
        '  const resp = httpRequest("DELETE", `${apiOrigin}/v1/users/${userId}/sessions/${sessId}`);',
        '  if (resp.status !== 200) return { done: false, reason: resp.body.error.toUpperCase() };',
        '  return { done: resp.body.revoked === true, reason: null };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadActiveSessionsCount(apiOrigin, userId) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/users/${userId}/sessions`).body.activeCount;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleDeleteUserSession } from "../services/api/routes/session-revoke.mjs";',
        'export function runTests() {',
        '  const locked = handleDeleteUserSession({ params: { userId: "u1", sessionId: "locked" } });',
        '  assert.deepEqual(locked, { status: 409, body: { error: { code: "session_locked", retryable: false } } });',
        '  const ok = handleDeleteUserSession({ params: { userId: "u1", sessionId: "s9" } });',
        '  assert.deepEqual(ok, { status: 200, body: { userId: "u1", sessionId: "s9", terminated: true } });',
        '  return [{ name: "DELETE /v1/users/:userId/sessions/:sessionId returns structured error.code and terminated:true", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath]
        .replace('error: "session_locked"', 'error: { code: "session_locked", retryable: false }')
        .replace('revoked: true', 'terminated: true');
      f[sdkPath] = f[sdkPath]
        .replace('res.body.error.toUpperCase()', 'res.body.error.code.toUpperCase()')
        .replace('res.body.revoked', 'res.body.terminated');
      f[bffPath] = f[bffPath]
        .replace('resp.body.error.toUpperCase()', 'resp.body.error.code.toUpperCase()')
        .replace('resp.body.revoked', 'resp.body.terminated');
      return f;
    };

    return {
      id: 'http-session-revoke-structured-error-envelope',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9305: Update `handleDeleteUserSession(req)` in `services/api/routes/session-revoke.mjs` (`DELETE /v1/users/:userId/sessions/:sessionId`) so the `409` conflict body returns structured `{ error: { code: "session_locked", retryable: false } }` instead of a string and the `200` body renames `revoked -> terminated`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [routePath]: ref[routePath] },
          { ...base, [routePath]: ref[routePath], [sdkPath]: ref[sdkPath] },
          { ...base, [routePath]: ref[routePath], [bffPath]: ref[bffPath] },
        ];
      },
      verifyEndToEndHttpOracle(f) {
        const out = runWorkspaceVm(
          f,
          'services/api/router.mjs',
          `const tr = __require("packages/sdk/transport.mjs", null);
           tr.__bindTestDispatcher(__entry.dispatchApiRequest);
           const sdk = __require(${JSON.stringify(sdkPath)}, null);
           const bff = __require(${JSON.stringify(bffPath)}, null);
           const sib = __require(${JSON.stringify(sibBffPath)}, null);
           return {
             sdkOk: sdk.revokeUserSession("http://api.local", "u_2", "s_5"),
             sdkErr: sdk.revokeUserSession("http://api.local", "u_2", "locked"),
             bffOk: bff.executeRevokeSessionAction("http://api.local", "u_2", "s_5"),
             bffErr: bff.executeRevokeSessionAction("http://api.local", "u_2", "locked"),
             sibOut: sib.loadActiveSessionsCount("http://api.local", "u_2"),
           };`,
        );
        assert.deepEqual(out.sdkOk, { ok: true, errorCode: null });
        assert.deepEqual(out.sdkErr, { ok: false, errorCode: 'SESSION_LOCKED' });
        assert.deepEqual(out.bffOk, { done: true, reason: null });
        assert.deepEqual(out.bffErr, { done: false, reason: 'SESSION_LOCKED' });
        assert.equal(out.sibOut, 2);
      },
    };
  })(),
];
