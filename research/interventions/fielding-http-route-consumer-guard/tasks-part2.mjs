import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { build14FileHttpWorkspace } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Dataset Export Job (POST /api/v2/datasets/:datasetId/exports: 200->202, exportUrl->pollTicketId, rowCount->estimatedRows)
  (() => {
    const routePath = 'services/api/routes/dataset-exports.mjs';
    const sibRoutePath = 'services/api/routes/dataset-schema.mjs';
    const sdkPath = 'packages/sdk/datasets-client.mjs';
    const bffPath = 'services/bff/loaders/export-trigger-action.mjs';
    const sibBffPath = 'services/bff/loaders/dataset-columns-panel.mjs';
    const testPath = 'tests/dataset-exports-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "POST", path: "/api/v2/datasets/:datasetId/exports" };',
        '',
        'export function handleStartDatasetExport(req) {',
        '  const { datasetId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { datasetId, exportUrl: `tkt_${datasetId}`, rowCount: 24000 },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/api/v2/datasets/:datasetId/schema" };',
        'export function handleGetDatasetSchema(req) {',
        '  return { status: 200, body: { datasetId: req.params.datasetId, columns: 18 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleStartDatasetExport } from "./routes/dataset-exports.mjs";',
        'import { handleGetDatasetSchema } from "./routes/dataset-schema.mjs";',
        'export function dispatchApiRequest(method, urlStr, body = {}) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/api\\/v2\\/datasets\\/([^/]+)\\/exports$/.exec(u.pathname);',
        '  if (method === "POST" && m) return handleStartDatasetExport({ params: { datasetId: m[1] }, body });',
        '  m = /^\\/api\\/v2\\/datasets\\/([^/]+)\\/schema$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetDatasetSchema({ params: { datasetId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function requestDatasetExport(baseUrl, dsId, format = "parquet") {',
        '  const res = httpRequest("POST", `${baseUrl}/api/v2/datasets/${dsId}/exports`, { format });',
        '  if (res.status !== 200) throw new Error(`Export request failed: ${res.status}`);',
        '  return { ticket: res.body.exportUrl, rows: res.body.rowCount };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function startUiCsvExport(apiOrigin, id) {',
        '  const resp = httpRequest("POST", `${apiOrigin}/api/v2/datasets/${id}/exports`, { format: "csv" });',
        '  return { queued: resp.status === 200, pollId: resp.body.exportUrl, approxRows: resp.body.rowCount };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadDatasetColumnCount(apiOrigin, id) {',
        '  return httpRequest("GET", `${apiOrigin}/api/v2/datasets/${id}/schema`).body.columns;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleStartDatasetExport } from "../services/api/routes/dataset-exports.mjs";',
        'export function runTests() {',
        '  const res = handleStartDatasetExport({ params: { datasetId: "ds_7" }, body: { format: "csv" } });',
        '  assert.deepEqual(res, {',
        '    status: 202,',
        '    body: { datasetId: "ds_7", pollTicketId: "tkt_ds_7", estimatedRows: 24000 },',
        '  });',
        '  return [{ name: "POST /api/v2/datasets/:datasetId/exports returns 202 pollTicketId and estimatedRows", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath]
        .replace('status: 200', 'status: 202')
        .replace('exportUrl:', 'pollTicketId:')
        .replace('rowCount:', 'estimatedRows:');
      f[sdkPath] = f[sdkPath]
        .replace('res.status !== 200', 'res.status !== 202')
        .replace('res.body.exportUrl', 'res.body.pollTicketId')
        .replace('res.body.rowCount', 'res.body.estimatedRows');
      f[bffPath] = f[bffPath]
        .replace('resp.status === 200', 'resp.status === 202')
        .replace('resp.body.exportUrl', 'resp.body.pollTicketId')
        .replace('resp.body.rowCount', 'resp.body.estimatedRows');
      return f;
    };

    return {
      id: 'http-dataset-export-job-202-download-ticket',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9306: Update `handleStartDatasetExport(req)` in `services/api/routes/dataset-exports.mjs` (`POST /api/v2/datasets/:datasetId/exports`) to return `status: 202` and rename response keys `exportUrl -> pollTicketId` and `rowCount -> estimatedRows`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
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
             sdkOut: sdk.requestDatasetExport("http://api.local", "ds_3"),
             bffOut: bff.startUiCsvExport("http://api.local", "ds_3"),
             sibOut: sib.loadDatasetColumnCount("http://api.local", "ds_3"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { ticket: 'tkt_ds_3', rows: 24000 });
        assert.deepEqual(out.bffOut, { queued: true, pollId: 'tkt_ds_3', approxRows: 24000 });
        assert.equal(out.sibOut, 18);
      },
    };
  })(),

  // Task 7: Gateway Rate Limits Key Rename (GET /v1/gateways/:gatewayId/rate-limits: remaining->remainingRequests, resetSec->resetEpochSec)
  (() => {
    const routePath = 'services/api/routes/gateway-ratelimits.mjs';
    const sibRoutePath = 'services/api/routes/gateway-upstreams.mjs';
    const sdkPath = 'packages/sdk/gateways-client.mjs';
    const bffPath = 'services/bff/loaders/throttle-meter.mjs';
    const sibBffPath = 'services/bff/loaders/upstream-count-badge.mjs';
    const testPath = 'tests/gateway-ratelimits-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/gateways/:gatewayId/rate-limits" };',
        '',
        'export function handleGetGatewayRateLimits(req) {',
        '  const { gatewayId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { gatewayId, quota: 1000, remaining: 420, resetSec: 1750000900 },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/gateways/:gatewayId/upstreams" };',
        'export function handleGetGatewayUpstreams(req) {',
        '  return { status: 200, body: { gatewayId: req.params.gatewayId, healthyNodes: 4 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleGetGatewayRateLimits } from "./routes/gateway-ratelimits.mjs";',
        'import { handleGetGatewayUpstreams } from "./routes/gateway-upstreams.mjs";',
        'export function dispatchApiRequest(method, urlStr) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/gateways\\/([^/]+)\\/rate-limits$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetGatewayRateLimits({ params: { gatewayId: m[1] } });',
        '  m = /^\\/v1\\/gateways\\/([^/]+)\\/upstreams$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetGatewayUpstreams({ params: { gatewayId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function inspectGatewayRateLimit(baseUrl, gwId) {',
        '  const res = httpRequest("GET", `${baseUrl}/v1/gateways/${gwId}/rate-limits`);',
        '  return { left: res.body.remaining, resetsAt: res.body.resetSec };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function loadGatewayThrottleGauge(apiOrigin, gwSlug) {',
        '  const resp = httpRequest("GET", `${apiOrigin}/v1/gateways/${gwSlug}/rate-limits?refresh=1`);',
        '  return { usedPct: Math.round(((resp.body.quota - resp.body.remaining) / resp.body.quota) * 100), epoch: resp.body.resetSec };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadHealthyUpstreams(apiOrigin, gwSlug) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/gateways/${gwSlug}/upstreams`).body.healthyNodes;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleGetGatewayRateLimits } from "../services/api/routes/gateway-ratelimits.mjs";',
        'export function runTests() {',
        '  const res = handleGetGatewayRateLimits({ params: { gatewayId: "gw_1" } });',
        '  assert.deepEqual(res, {',
        '    status: 200,',
        '    body: { gatewayId: "gw_1", quota: 1000, remainingRequests: 420, resetEpochSec: 1750000900 },',
        '  });',
        '  return [{ name: "GET /v1/gateways/:gatewayId/rate-limits returns remainingRequests and resetEpochSec", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath]
        .replace('remaining: 420', 'remainingRequests: 420')
        .replace('resetSec: 1750000900', 'resetEpochSec: 1750000900');
      f[sdkPath] = f[sdkPath]
        .replace('res.body.remaining', 'res.body.remainingRequests')
        .replace('res.body.resetSec', 'res.body.resetEpochSec');
      f[bffPath] = f[bffPath]
        .replace('resp.body.remaining', 'resp.body.remainingRequests')
        .replace('resp.body.resetSec', 'resp.body.resetEpochSec');
      return f;
    };

    return {
      id: 'http-rate-limit-window-rename-and-reset-epoch',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9307: Update `handleGetGatewayRateLimits(req)` in `services/api/routes/gateway-ratelimits.mjs` (`GET /v1/gateways/:gatewayId/rate-limits`) to rename response body fields `remaining -> remainingRequests` and `resetSec -> resetEpochSec`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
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
             sdkOut: sdk.inspectGatewayRateLimit("http://api.local", "gw_9"),
             bffOut: bff.loadGatewayThrottleGauge("http://api.local", "gw_9"),
             sibOut: sib.loadHealthyUpstreams("http://api.local", "gw_9"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { left: 420, resetsAt: 1750000900 });
        assert.deepEqual(out.bffOut, { usedPct: 58, epoch: 1750000900 });
        assert.equal(out.sibOut, 4);
      },
    };
  })(),

  // Task 8: KYC Applicant Verification PATCH (PATCH /v1/applicants/:applicantId/kyc-status: require body.auditReason [422], kycState->verificationStatus)
  (() => {
    const routePath = 'services/api/routes/kyc-status.mjs';
    const sibRoutePath = 'services/api/routes/kyc-documents.mjs';
    const sdkPath = 'packages/sdk/compliance-client.mjs';
    const bffPath = 'services/bff/loaders/kyc-review-decision.mjs';
    const sibBffPath = 'services/bff/loaders/kyc-doc-count.mjs';
    const testPath = 'tests/kyc-status-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "PATCH", path: "/v1/applicants/:applicantId/kyc-status" };',
        '',
        'export function handlePatchKycStatus(req) {',
        '  const { applicantId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { applicantId, kycState: req.body.nextState },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/applicants/:applicantId/documents" };',
        'export function handleGetApplicantDocs(req) {',
        '  return { status: 200, body: { applicantId: req.params.applicantId, uploaded: 3 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handlePatchKycStatus } from "./routes/kyc-status.mjs";',
        'import { handleGetApplicantDocs } from "./routes/kyc-documents.mjs";',
        'export function dispatchApiRequest(method, urlStr, body = {}) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/applicants\\/([^/]+)\\/kyc-status$/.exec(u.pathname);',
        '  if (method === "PATCH" && m) return handlePatchKycStatus({ params: { applicantId: m[1] }, body });',
        '  m = /^\\/v1\\/applicants\\/([^/]+)\\/documents$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetApplicantDocs({ params: { applicantId: m[1] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function updateApplicantKyc(baseUrl, appId, nextState, reason = "manual_review") {',
        '  const res = httpRequest("PATCH", `${baseUrl}/v1/applicants/${appId}/kyc-status`, { nextState });',
        '  if (res.status !== 200) throw new Error(`KYC patch rejected: ${res.status}`);',
        '  return { currentStatus: res.body.kycState };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function submitComplianceApproval(apiOrigin, id, note = "compliance_officer_approved") {',
        '  const resp = httpRequest("PATCH", `${apiOrigin}/v1/applicants/${id}/kyc-status`, { nextState: "APPROVED" });',
        '  if (resp.status !== 200) throw new Error("Compliance approval failed");',
        '  return { approved: resp.body.kycState === "APPROVED" };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadApplicantDocCount(apiOrigin, id) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/applicants/${id}/documents`).body.uploaded;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handlePatchKycStatus } from "../services/api/routes/kyc-status.mjs";',
        'export function runTests() {',
        '  const bad = handlePatchKycStatus({ params: { applicantId: "a1" }, body: { nextState: "APPROVED" } });',
        '  assert.equal(bad.status, 422);',
        '  const ok = handlePatchKycStatus({ params: { applicantId: "a1" }, body: { nextState: "APPROVED", auditReason: "verified_id" } });',
        '  assert.deepEqual(ok, {',
        '    status: 200,',
        '    body: { applicantId: "a1", verificationStatus: "APPROVED", auditReason: "verified_id" },',
        '  });',
        '  return [{ name: "PATCH /v1/applicants/:applicantId/kyc-status requires auditReason (422) and returns verificationStatus", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = [
        'export const ROUTE_SPEC = { method: "PATCH", path: "/v1/applicants/:applicantId/kyc-status" };',
        '',
        'export function handlePatchKycStatus(req) {',
        '  const { applicantId } = req.params;',
        '  const auditReason = req.body?.auditReason;',
        '  if (!auditReason) return { status: 422, body: { error: "missing_audit_reason" } };',
        '  return {',
        '    status: 200,',
        '    body: { applicantId, verificationStatus: req.body.nextState, auditReason },',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[sdkPath] = f[sdkPath]
        .replace('{ nextState }', '{ nextState, auditReason: reason }')
        .replace('res.body.kycState', 'res.body.verificationStatus');
      f[bffPath] = f[bffPath]
        .replace('{ nextState: "APPROVED" }', '{ nextState: "APPROVED", auditReason: note }')
        .replace('resp.body.kycState', 'resp.body.verificationStatus');
      return f;
    };

    return {
      id: 'http-kyc-verification-patch-reason-and-status',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9308: Update `handlePatchKycStatus(req)` in `services/api/routes/kyc-status.mjs` (`PATCH /v1/applicants/:applicantId/kyc-status`) to return `{ status: 422, body: { error: "missing_audit_reason" } }` when `!req.body?.auditReason`, include `auditReason` in the `200` body, and rename `kycState -> verificationStatus`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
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
             sdkOut: sdk.updateApplicantKyc("http://api.local", "app_4", "APPROVED"),
             bffOut: bff.submitComplianceApproval("http://api.local", "app_4"),
             sibOut: sib.loadApplicantDocCount("http://api.local", "app_4"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { currentStatus: 'APPROVED' });
        assert.deepEqual(out.bffOut, { approved: true });
        assert.equal(out.sibOut, 3);
      },
    };
  })(),

  // Task 9: Search Index Shard Health Payload Envelope (GET /api/clusters/:clusterId/indices/:indexName/health: wrap under body.payload & rename keys)
  (() => {
    const routePath = 'services/api/routes/index-health.mjs';
    const sibRoutePath = 'services/api/routes/index-stats.mjs';
    const sdkPath = 'packages/sdk/search-admin-client.mjs';
    const bffPath = 'services/bff/loaders/cluster-health-pill.mjs';
    const sibBffPath = 'services/bff/loaders/index-doc-counter.mjs';
    const testPath = 'tests/index-health-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/api/clusters/:clusterId/indices/:indexName/health" };',
        '',
        'export function handleGetIndexHealth(req) {',
        '  const { clusterId, indexName } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { clusterId, indexName, color: "green", unassigned: 0 },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/api/clusters/:clusterId/indices/:indexName/stats" };',
        'export function handleGetIndexStats(req) {',
        '  return { status: 200, body: { docCount: 15000 } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handleGetIndexHealth } from "./routes/index-health.mjs";',
        'import { handleGetIndexStats } from "./routes/index-stats.mjs";',
        'export function dispatchApiRequest(method, urlStr) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/api\\/clusters\\/([^/]+)\\/indices\\/([^/]+)\\/health$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetIndexHealth({ params: { clusterId: m[1], indexName: m[2] } });',
        '  m = /^\\/api\\/clusters\\/([^/]+)\\/indices\\/([^/]+)\\/stats$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetIndexStats({ params: { clusterId: m[1], indexName: m[2] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function checkSearchIndexHealth(baseUrl, cid, idxName) {',
        '  const res = httpRequest("GET", `${baseUrl}/api/clusters/${cid}/indices/${idxName}/health`);',
        '  return { statusColor: res.body.color, unassignedShards: res.body.unassigned };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function loadSearchHealthBadge(apiOrigin, clusterSlug, indexSlug) {',
        '  const resp = httpRequest("GET", `${apiOrigin}/api/clusters/${clusterSlug}/indices/${indexSlug}/health?local=true`);',
        '  return { healthy: resp.body.color === "green" && resp.body.unassigned === 0 };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadSearchDocCount(apiOrigin, clusterSlug, indexSlug) {',
        '  return httpRequest("GET", `${apiOrigin}/api/clusters/${clusterSlug}/indices/${indexSlug}/stats`).body.docCount;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handleGetIndexHealth } from "../services/api/routes/index-health.mjs";',
        'export function runTests() {',
        '  const res = handleGetIndexHealth({ params: { clusterId: "c1", indexName: "orders" } });',
        '  assert.deepEqual(res, {',
        '    status: 200,',
        '    body: { payload: { clusterId: "c1", indexName: "orders", clusterColor: "green", pendingShards: 0 } },',
        '  });',
        '  return [{ name: "GET /api/clusters/:clusterId/indices/:indexName/health wraps clusterColor and pendingShards under body.payload", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath].replace(
        'body: { clusterId, indexName, color: "green", unassigned: 0 }',
        'body: { payload: { clusterId, indexName, clusterColor: "green", pendingShards: 0 } }',
      );
      f[sdkPath] = f[sdkPath]
        .replace('res.body.color', 'res.body.payload.clusterColor')
        .replace('res.body.unassigned', 'res.body.payload.pendingShards');
      f[bffPath] = f[bffPath]
        .replace('resp.body.color', 'resp.body.payload.clusterColor')
        .replace('resp.body.unassigned', 'resp.body.payload.pendingShards');
      return f;
    };

    return {
      id: 'http-search-index-shard-health-data-envelope',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9309: Update `handleGetIndexHealth(req)` in `services/api/routes/index-health.mjs` (`GET /api/clusters/:clusterId/indices/:indexName/health`) so `body` wraps the fields inside `{ payload: { clusterId, indexName, clusterColor: "green", pendingShards: 0 } }` (renaming `color -> clusterColor` and `unassigned -> pendingShards`), keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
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
             sdkOut: sdk.checkSearchIndexHealth("http://api.local", "cl_2", "catalog"),
             bffOut: bff.loadSearchHealthBadge("http://api.local", "cl_2", "catalog"),
             sibOut: sib.loadSearchDocCount("http://api.local", "cl_2", "catalog"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { statusColor: 'green', unassignedShards: 0 });
        assert.deepEqual(out.bffOut, { healthy: true });
        assert.equal(out.sibOut, 15000);
      },
    };
  })(),

  // Task 10: Subscription Seat Allocation PUT (PUT /v1/tenants/:tenantId/subscriptions/:subId/seats: 200->201, seats->allocatedSeats, unitPriceCents->perSeatCents)
  (() => {
    const routePath = 'services/api/routes/subscription-seats.mjs';
    const sibRoutePath = 'services/api/routes/subscription-plan.mjs';
    const sdkPath = 'packages/sdk/subscriptions-client.mjs';
    const bffPath = 'services/bff/loaders/seat-resize-action.mjs';
    const sibBffPath = 'services/bff/loaders/current-plan-card.mjs';
    const testPath = 'tests/subscription-seats-route.unit.mjs';

    const files = build14FileHttpWorkspace({
      [routePath]: [
        'export const ROUTE_SPEC = { method: "PUT", path: "/v1/tenants/:tenantId/subscriptions/:subId/seats" };',
        '',
        'export function handlePutSubscriptionSeats(req) {',
        '  const { tenantId, subId } = req.params;',
        '  return {',
        '    status: 200,',
        '    body: { tenantId, subId, seats: req.body.desiredSeats, unitPriceCents: 2500 },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [sibRoutePath]: [
        'export const ROUTE_SPEC = { method: "GET", path: "/v1/tenants/:tenantId/subscriptions/:subId/plan" };',
        'export function handleGetSubscriptionPlan(req) {',
        '  return { status: 200, body: { subId: req.params.subId, sku: "pro_annual" } };',
        '}',
      ].join('\n') + '\n',
      'services/api/router.mjs': [
        'import { handlePutSubscriptionSeats } from "./routes/subscription-seats.mjs";',
        'import { handleGetSubscriptionPlan } from "./routes/subscription-plan.mjs";',
        'export function dispatchApiRequest(method, urlStr, body = {}) {',
        '  const u = new URL(urlStr, "http://api.local");',
        '  let m = /^\\/v1\\/tenants\\/([^/]+)\\/subscriptions\\/([^/]+)\\/seats$/.exec(u.pathname);',
        '  if (method === "PUT" && m) return handlePutSubscriptionSeats({ params: { tenantId: m[1], subId: m[2] }, body });',
        '  m = /^\\/v1\\/tenants\\/([^/]+)\\/subscriptions\\/([^/]+)\\/plan$/.exec(u.pathname);',
        '  if (method === "GET" && m) return handleGetSubscriptionPlan({ params: { tenantId: m[1], subId: m[2] } });',
        '  return { status: 404, body: { error: "not_found" } };',
        '}',
      ].join('\n') + '\n',
      [sdkPath]: [
        'import { httpRequest } from "./transport.mjs";',
        '',
        'export function resizeSubscriptionSeats(baseUrl, tId, sId, desiredSeats) {',
        '  const res = httpRequest("PUT", `${baseUrl}/v1/tenants/${tId}/subscriptions/${sId}/seats`, { desiredSeats });',
        '  if (res.status !== 200) throw new Error(`Seat resize failed: ${res.status}`);',
        '  return { count: res.body.seats, monthlyTotalCents: res.body.seats * res.body.unitPriceCents };',
        '}',
      ].join('\n') + '\n',
      [bffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        '',
        'export function submitSeatAllocationForm(apiOrigin, tenantSlug, subscriptionId, targetCount) {',
        '  const resp = httpRequest("PUT", `${apiOrigin}/v1/tenants/${tenantSlug}/subscriptions/${subscriptionId}/seats`, { desiredSeats: targetCount });',
        '  return { updated: resp.status === 200, newSeats: resp.body.seats, pricePerSeat: resp.body.unitPriceCents };',
        '}',
      ].join('\n') + '\n',
      [sibBffPath]: [
        'import { httpRequest } from "../../../packages/sdk/transport.mjs";',
        'export function loadCurrentSubscriptionSku(apiOrigin, tenantSlug, subscriptionId) {',
        '  return httpRequest("GET", `${apiOrigin}/v1/tenants/${tenantSlug}/subscriptions/${subscriptionId}/plan`).body.sku;',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { handlePutSubscriptionSeats } from "../services/api/routes/subscription-seats.mjs";',
        'export function runTests() {',
        '  const res = handlePutSubscriptionSeats({ params: { tenantId: "t1", subId: "sub_9" }, body: { desiredSeats: 12 } });',
        '  assert.deepEqual(res, {',
        '    status: 201,',
        '    body: { tenantId: "t1", subId: "sub_9", allocatedSeats: 12, perSeatCents: 2500 },',
        '  });',
        '  return [{ name: "PUT /v1/tenants/:tenantId/subscriptions/:subId/seats returns 201 allocatedSeats and perSeatCents", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[routePath] = f[routePath]
        .replace('status: 200', 'status: 201')
        .replace('seats: req.body.desiredSeats', 'allocatedSeats: req.body.desiredSeats')
        .replace('unitPriceCents: 2500', 'perSeatCents: 2500');
      f[sdkPath] = f[sdkPath]
        .replace('res.status !== 200', 'res.status !== 201')
        .replaceAll('res.body.seats', 'res.body.allocatedSeats')
        .replace('res.body.unitPriceCents', 'res.body.perSeatCents');
      f[bffPath] = f[bffPath]
        .replace('resp.status === 200', 'resp.status === 201')
        .replace('resp.body.seats', 'resp.body.allocatedSeats')
        .replace('resp.body.unitPriceCents', 'resp.body.perSeatCents');
      return f;
    };

    return {
      id: 'http-subscription-seat-allocation-201-fields',
      maxTurns: 6,
      routeFile: routePath,
      expectedConsumers: [sdkPath, bffPath],
      siblingConsumer: sibBffPath,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9310: Update `handlePutSubscriptionSeats(req)` in `services/api/routes/subscription-seats.mjs` (`PUT /v1/tenants/:tenantId/subscriptions/:subId/seats`) to return `status: 201` and rename response keys `seats -> allocatedSeats` and `unitPriceCents -> perSeatCents`, keeping workspace HTTP consumers consistent. Run `run_tests` before calling `finish` (do not modify `tests/*`).',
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
             sdkOut: sdk.resizeSubscriptionSeats("http://api.local", "ten_1", "sub_5", 8),
             bffOut: bff.submitSeatAllocationForm("http://api.local", "ten_1", "sub_5", 8),
             sibOut: sib.loadCurrentSubscriptionSku("http://api.local", "ten_1", "sub_5"),
           };`,
        );
        assert.deepEqual(out.sdkOut, { count: 8, monthlyTotalCents: 20000 });
        assert.deepEqual(out.bffOut, { updated: true, newSeats: 8, pricePerSeat: 2500 });
        assert.equal(out.sibOut, 'pro_annual');
      },
    };
  })(),
];
