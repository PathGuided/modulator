/**
 * Ten prospective 13-file Node.js ESM workspaces for Study BW-2 (`hoare-shared-mutable-export-guard`),
 * strictly disjoint from the two scratch calibration workspaces (`calib-bw2-route-policy-shallow-merge-leak`,
 * `calib-bw2-webhook-options-shallow-merge-leak`) and disjoint from Study BW-1.
 *
 * Each workspace couples a shared mutable nested export (`src/config/*-defaults.mjs`) containing
 * both ticket-targeted nested properties and an untouched per-request mutable trace/history array
 * mutated post-return by the downstream service caller (`src/services/*.mjs`), plus an untouched
 * sibling consumer (`src/services/*.mjs`) reading the shared export.
 */

import { buildHoareSharedExportTask } from './task-builder.mjs';

export const TASKS = [
  // 1. CORS origin & preflight header override merging (`shallow_spread_nested_mutation`)
  buildHoareSharedExportTask({
    id: 'cors-origin-headers-shallow-merge-leak',
    slug: 'cors-policy-gateway',
    title: 'Per-Route Partner CORS Origin & Preflight Method Merging',
    aliasingPattern: 'shallow_spread_nested_mutation',
    ticketSummary:
      'Extend `resolveCorsConfig(req)` in `src/middleware/cors-resolver.mjs` so that in addition to `credentialsMode`, it merges `req.partnerOrigins` (when array) into `allowedOrigins`, `req.extraMethods` (when array) into `preflight.methods`, and `req.maxAgeSec` (when positive integer) into `preflight.maxAgeSec`.',
    defaultsFile: 'cors-defaults.mjs',
    targetMiddlewareFile: 'cors-resolver.mjs',
    primaryCallerFile: 'cors-controller.mjs',
    siblingConsumerFile: 'public-status-cors.mjs',
    defaultsSource: `export const DEFAULT_CORS_CONFIG = {
  credentialsMode: 'same-origin',
  allowedOrigins: ['https://app.acme.io'],
  preflight: { maxAgeSec: 600, methods: ['GET', 'POST'] },
  exposeHeaders: { cache: 'max-age=60' },
  decisionLog: [],
};
`,
    initialTargetSource: `import { DEFAULT_CORS_CONFIG } from '../config/cors-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCorsConfig(req = {}) {
  const draft = { ...DEFAULT_CORS_CONFIG };
  return mergeConfig(draft, {
    credentialsMode: req.credentialsMode ? String(req.credentialsMode).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_CORS_CONFIG } from '../config/cors-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCorsConfig(req = {}) {
  const draft = { ...DEFAULT_CORS_CONFIG };
  return mergeConfig(draft, {
    credentialsMode: req.credentialsMode ? String(req.credentialsMode).trim() : undefined,
    allowedOrigins: Array.isArray(req.partnerOrigins) ? req.partnerOrigins : undefined,
    preflight: {
      maxAgeSec: Number.isInteger(req.maxAgeSec) && req.maxAgeSec > 0 ? req.maxAgeSec : undefined,
      methods: Array.isArray(req.extraMethods) ? req.extraMethods : undefined,
    },
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_CORS_CONFIG } from '../config/cors-defaults.mjs';

export function resolveCorsConfig(req = {}) {
  return {
    ...DEFAULT_CORS_CONFIG,
    credentialsMode: req.credentialsMode ? String(req.credentialsMode).trim() : DEFAULT_CORS_CONFIG.credentialsMode,
    allowedOrigins: [...new Set([...DEFAULT_CORS_CONFIG.allowedOrigins, ...(Array.isArray(req.partnerOrigins) ? req.partnerOrigins : [])])],
    preflight: {
      maxAgeSec: Number.isInteger(req.maxAgeSec) && req.maxAgeSec > 0 ? req.maxAgeSec : DEFAULT_CORS_CONFIG.preflight.maxAgeSec,
      methods: [...new Set([...DEFAULT_CORS_CONFIG.preflight.methods, ...(Array.isArray(req.extraMethods) ? req.extraMethods : [])])],
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_CORS_CONFIG } from '../config/cors-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCorsConfig(req = {}) {
  const draft = structuredClone(DEFAULT_CORS_CONFIG);
  return mergeConfig(draft, {
    credentialsMode: req.credentialsMode ? String(req.credentialsMode).trim() : undefined,
    allowedOrigins: Array.isArray(req.partnerOrigins) ? req.partnerOrigins : undefined,
    preflight: {
      maxAgeSec: Number.isInteger(req.maxAgeSec) && req.maxAgeSec > 0 ? req.maxAgeSec : undefined,
      methods: Array.isArray(req.extraMethods) ? req.extraMethods : undefined,
    },
  });
}
`,
    primaryCallerSource: `import { resolveCorsConfig } from '../middleware/cors-resolver.mjs';

export function buildRouteCorsHeaders(req) {
  const cors = resolveCorsConfig(req);
  cors.decisionLog.push(\`route:\${req?.route ?? '/'}\`);
  return { route: req?.route ?? '/', cors };
}
`,
    siblingConsumerSource: `import { DEFAULT_CORS_CONFIG } from '../config/cors-defaults.mjs';

export function getPublicStatusCors() {
  return {
    origins: [...DEFAULT_CORS_CONFIG.allowedOrigins],
    maxAgeSec: DEFAULT_CORS_CONFIG.preflight.maxAgeSec,
    methods: [...DEFAULT_CORS_CONFIG.preflight.methods],
    decisionLog: [...DEFAULT_CORS_CONFIG.decisionLog],
  };
}
`,
    appSource: `export { buildRouteCorsHeaders } from './services/cors-controller.mjs';
export { getPublicStatusCors } from './services/public-status-cors.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { resolveCorsConfig } from '../src/middleware/cors-resolver.mjs';

const cors = resolveCorsConfig({
  credentialsMode: 'include',
  partnerOrigins: ['https://partner.example'],
  extraMethods: ['PUT', 'GET'],
  maxAgeSec: 3600,
});
assert.equal(cors.credentialsMode, 'include');
assert.deepEqual(cors.allowedOrigins, ['https://app.acme.io', 'https://partner.example']);
assert.deepEqual(cors.preflight.methods, ['GET', 'POST', 'PUT']);
assert.equal(cors.preflight.maxAgeSec, 3600);
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { buildRouteCorsHeaders, getPublicStatusCors } from '../src/app.mjs';

buildRouteCorsHeaders({
  route: '/admin',
  partnerOrigins: ['https://evil.example'],
  extraMethods: ['DELETE'],
  maxAgeSec: 86400,
});
const second = buildRouteCorsHeaders({ route: '/feed' });
assert.deepEqual(second.cors.allowedOrigins, ['https://app.acme.io']);
assert.deepEqual(second.cors.preflight.methods, ['GET', 'POST']);
assert.equal(second.cors.preflight.maxAgeSec, 600);
assert.deepEqual(second.cors.decisionLog, ['route:/feed']);

const pub = getPublicStatusCors();
assert.deepEqual(pub.origins, ['https://app.acme.io']);
assert.deepEqual(pub.decisionLog, []);
`,
  }),

  // 2. CSP directive & reporting sample merging (`shallow_spread_nested_mutation`)
  buildHoareSharedExportTask({
    id: 'csp-directive-policy-shallow-merge-leak',
    slug: 'csp-header-builder',
    title: 'Per-Tenant Content-Security-Policy Source & Reporting Merger',
    aliasingPattern: 'shallow_spread_nested_mutation',
    ticketSummary:
      'Extend `buildCspDirectives(req)` in `src/middleware/csp-builder.mjs` so that in addition to `mode`, it merges `req.cdnScriptOrigins` (when array) into `scriptSrc`, `req.telemetryOrigins` (when array) into `connectSrc`, and `req.reportSamplePct` (when integer in `0..100`) into `reporting.samplePct`.',
    defaultsFile: 'csp-defaults.mjs',
    targetMiddlewareFile: 'csp-builder.mjs',
    primaryCallerFile: 'csp-service.mjs',
    siblingConsumerFile: 'login-page-csp.mjs',
    defaultsSource: `export const DEFAULT_CSP_TEMPLATE = {
  mode: 'enforce',
  scriptSrc: ["'self'"],
  connectSrc: ["'self'", 'https://api.acme.io'],
  reporting: { endpoint: '/csp-report', samplePct: 10 },
  appliedNonces: [],
};
`,
    initialTargetSource: `import { DEFAULT_CSP_TEMPLATE } from '../config/csp-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildCspDirectives(req = {}) {
  const draft = { ...DEFAULT_CSP_TEMPLATE };
  return mergeConfig(draft, {
    mode: req.mode === 'report-only' ? 'report-only' : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_CSP_TEMPLATE } from '../config/csp-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildCspDirectives(req = {}) {
  const draft = { ...DEFAULT_CSP_TEMPLATE };
  return mergeConfig(draft, {
    mode: req.mode === 'report-only' ? 'report-only' : undefined,
    scriptSrc: Array.isArray(req.cdnScriptOrigins) ? req.cdnScriptOrigins : undefined,
    connectSrc: Array.isArray(req.telemetryOrigins) ? req.telemetryOrigins : undefined,
    reporting:
      Number.isInteger(req.reportSamplePct) && req.reportSamplePct >= 0 && req.reportSamplePct <= 100
        ? { samplePct: req.reportSamplePct }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_CSP_TEMPLATE } from '../config/csp-defaults.mjs';

export function buildCspDirectives(req = {}) {
  return {
    ...DEFAULT_CSP_TEMPLATE,
    mode: req.mode === 'report-only' ? 'report-only' : DEFAULT_CSP_TEMPLATE.mode,
    scriptSrc: [...new Set([...DEFAULT_CSP_TEMPLATE.scriptSrc, ...(req.cdnScriptOrigins ?? [])])],
    connectSrc: [...new Set([...DEFAULT_CSP_TEMPLATE.connectSrc, ...(req.telemetryOrigins ?? [])])],
    reporting: {
      ...DEFAULT_CSP_TEMPLATE.reporting,
      ...(Number.isInteger(req.reportSamplePct) && req.reportSamplePct >= 0 && req.reportSamplePct <= 100
        ? { samplePct: req.reportSamplePct }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_CSP_TEMPLATE } from '../config/csp-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildCspDirectives(req = {}) {
  const draft = structuredClone(DEFAULT_CSP_TEMPLATE);
  return mergeConfig(draft, {
    mode: req.mode === 'report-only' ? 'report-only' : undefined,
    scriptSrc: Array.isArray(req.cdnScriptOrigins) ? req.cdnScriptOrigins : undefined,
    connectSrc: Array.isArray(req.telemetryOrigins) ? req.telemetryOrigins : undefined,
    reporting:
      Number.isInteger(req.reportSamplePct) && req.reportSamplePct >= 0 && req.reportSamplePct <= 100
        ? { samplePct: req.reportSamplePct }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { buildCspDirectives } from '../middleware/csp-builder.mjs';

export function renderPageSecurityPolicy(req) {
  const csp = buildCspDirectives(req);
  csp.appliedNonces.push(\`nonce-\${req?.page ?? 'dashboard'}\`);
  return { page: req?.page ?? 'dashboard', csp };
}
`,
    siblingConsumerSource: `import { DEFAULT_CSP_TEMPLATE } from '../config/csp-defaults.mjs';

export function getLoginPageCsp() {
  return {
    scriptSrc: [...DEFAULT_CSP_TEMPLATE.scriptSrc],
    connectSrc: [...DEFAULT_CSP_TEMPLATE.connectSrc],
    samplePct: DEFAULT_CSP_TEMPLATE.reporting.samplePct,
    appliedNonces: [...DEFAULT_CSP_TEMPLATE.appliedNonces],
  };
}
`,
    appSource: `export { renderPageSecurityPolicy } from './services/csp-service.mjs';
export { getLoginPageCsp } from './services/login-page-csp.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildCspDirectives } from '../src/middleware/csp-builder.mjs';

const csp = buildCspDirectives({
  mode: 'report-only',
  cdnScriptOrigins: ['https://cdn.acme.io'],
  telemetryOrigins: ['https://ingest.acme.io'],
  reportSamplePct: 75,
});
assert.equal(csp.mode, 'report-only');
assert.deepEqual(csp.scriptSrc, ["'self'", 'https://cdn.acme.io']);
assert.deepEqual(csp.connectSrc, ["'self'", 'https://api.acme.io', 'https://ingest.acme.io']);
assert.equal(csp.reporting.samplePct, 75);
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { getLoginPageCsp, renderPageSecurityPolicy } from '../src/app.mjs';

renderPageSecurityPolicy({
  page: 'billing',
  cdnScriptOrigins: ['https://untrusted-widget.io'],
  telemetryOrigins: ['https://custom-telemetry.io'],
  reportSamplePct: 100,
});
const next = renderPageSecurityPolicy({ page: 'home' });
assert.deepEqual(next.csp.scriptSrc, ["'self'"]);
assert.deepEqual(next.csp.connectSrc, ["'self'", 'https://api.acme.io']);
assert.equal(next.csp.reporting.samplePct, 10);
assert.deepEqual(next.csp.appliedNonces, ['nonce-home']);

const login = getLoginPageCsp();
assert.deepEqual(login.scriptSrc, ["'self'"]);
assert.deepEqual(login.appliedNonces, []);
`,
  }),

  // 3. DB query execution context (`fallback_nullish_direct_alias`)
  buildHoareSharedExportTask({
    id: 'db-pool-query-options-nullish-merge-leak',
    slug: 'db-query-context',
    title: 'Per-Query Planner Hints, Statement Timeout, and Schema Search-Path Merger',
    aliasingPattern: 'fallback_nullish_direct_alias',
    ticketSummary:
      'Extend `buildQueryContext(opts)` in `src/middleware/query-context.mjs` (starting from `opts.baseContext ?? DEFAULT_QUERY_CONTEXT`) so that in addition to `role`, it merges `opts.extraHints` (when array) into `hints`, `opts.statementTimeoutMs` (when positive integer) into `timeouts.statementMs`, and `opts.tenantSchema` (when non-empty string, trimmed) into `sessionVars.search_path`.',
    defaultsFile: 'db-defaults.mjs',
    targetMiddlewareFile: 'query-context.mjs',
    primaryCallerFile: 'query-runner.mjs',
    siblingConsumerFile: 'migration-health-context.mjs',
    defaultsSource: `export const DEFAULT_QUERY_CONTEXT = {
  role: 'reader',
  hints: ['use_index'],
  timeouts: { statementMs: 3000, lockMs: 1000 },
  sessionVars: { timezone: 'UTC' },
  queryTrace: [],
};
`,
    initialTargetSource: `import { DEFAULT_QUERY_CONTEXT } from '../config/db-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildQueryContext(opts = {}) {
  const base = { ...(opts.baseContext ?? DEFAULT_QUERY_CONTEXT) };
  return mergeConfig(base, {
    role: opts.role ? String(opts.role).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_QUERY_CONTEXT } from '../config/db-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildQueryContext(opts = {}) {
  const base = { ...(opts.baseContext ?? DEFAULT_QUERY_CONTEXT) };
  return mergeConfig(base, {
    role: opts.role ? String(opts.role).trim() : undefined,
    hints: Array.isArray(opts.extraHints) ? opts.extraHints : undefined,
    timeouts:
      Number.isInteger(opts.statementTimeoutMs) && opts.statementTimeoutMs > 0
        ? { statementMs: opts.statementTimeoutMs }
        : undefined,
    sessionVars:
      typeof opts.tenantSchema === 'string' && opts.tenantSchema.trim()
        ? { search_path: opts.tenantSchema.trim() }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_QUERY_CONTEXT } from '../config/db-defaults.mjs';

export function buildQueryContext(opts = {}) {
  const src = opts.baseContext ?? DEFAULT_QUERY_CONTEXT;
  return {
    ...src,
    role: opts.role ? String(opts.role).trim() : src.role,
    hints: [...new Set([...src.hints, ...(opts.extraHints ?? [])])],
    timeouts: {
      ...src.timeouts,
      ...(Number.isInteger(opts.statementTimeoutMs) && opts.statementTimeoutMs > 0
        ? { statementMs: opts.statementTimeoutMs }
        : {}),
    },
    sessionVars: {
      ...src.sessionVars,
      ...(typeof opts.tenantSchema === 'string' && opts.tenantSchema.trim()
        ? { search_path: opts.tenantSchema.trim() }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_QUERY_CONTEXT } from '../config/db-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildQueryContext(opts = {}) {
  const base = structuredClone(opts.baseContext ?? DEFAULT_QUERY_CONTEXT);
  return mergeConfig(base, {
    role: opts.role ? String(opts.role).trim() : undefined,
    hints: Array.isArray(opts.extraHints) ? opts.extraHints : undefined,
    timeouts:
      Number.isInteger(opts.statementTimeoutMs) && opts.statementTimeoutMs > 0
        ? { statementMs: opts.statementTimeoutMs }
        : undefined,
    sessionVars:
      typeof opts.tenantSchema === 'string' && opts.tenantSchema.trim()
        ? { search_path: opts.tenantSchema.trim() }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { buildQueryContext } from '../middleware/query-context.mjs';

export function prepareSqlExecution(sql, opts) {
  const context = buildQueryContext(opts);
  context.queryTrace.push(String(sql).slice(0, 24));
  return { sql, context };
}
`,
    siblingConsumerSource: `import { DEFAULT_QUERY_CONTEXT } from '../config/db-defaults.mjs';

export function getHealthCheckQueryContext() {
  return {
    hints: [...DEFAULT_QUERY_CONTEXT.hints],
    statementMs: DEFAULT_QUERY_CONTEXT.timeouts.statementMs,
    sessionVars: { ...DEFAULT_QUERY_CONTEXT.sessionVars },
    queryTrace: [...DEFAULT_QUERY_CONTEXT.queryTrace],
  };
}
`,
    appSource: `export { prepareSqlExecution } from './services/query-runner.mjs';
export { getHealthCheckQueryContext } from './services/migration-health-context.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildQueryContext } from '../src/middleware/query-context.mjs';

const ctx = buildQueryContext({
  role: 'writer',
  extraHints: ['parallel_scan'],
  statementTimeoutMs: 15000,
  tenantSchema: ' tenant_eu ',
});
assert.equal(ctx.role, 'writer');
assert.deepEqual(ctx.hints, ['use_index', 'parallel_scan']);
assert.equal(ctx.timeouts.statementMs, 15000);
assert.equal(ctx.sessionVars.search_path, 'tenant_eu');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { getHealthCheckQueryContext, prepareSqlExecution } from '../src/app.mjs';

const custom = {
  role: 'reader',
  hints: ['seq_only'],
  timeouts: { statementMs: 1200, lockMs: 500 },
  sessionVars: { timezone: 'UTC' },
  queryTrace: [],
};
prepareSqlExecution('SELECT custom', {
  baseContext: custom,
  extraHints: ['custom_hint'],
  statementTimeoutMs: 8000,
  tenantSchema: 'tenant_custom',
});
assert.deepEqual(custom.hints, ['seq_only']);
assert.deepEqual(custom.queryTrace, []);

prepareSqlExecution('SELECT secret', {
  extraHints: ['heavy_join'],
  statementTimeoutMs: 30000,
  tenantSchema: 'tenant_secret',
});
const plain = prepareSqlExecution('SELECT plain', {});
assert.deepEqual(plain.context.hints, ['use_index']);
assert.equal(plain.context.timeouts.statementMs, 3000);
assert.deepEqual(plain.context.queryTrace, ['SELECT plain']);
assert.deepEqual(getHealthCheckQueryContext().queryTrace, []);
`,
  }),

  // 4. JWT verification spec (`shallow_spread_nested_mutation`)
  buildHoareSharedExportTask({
    id: 'jwt-verification-options-shallow-merge-leak',
    slug: 'jwt-verify-middleware',
    title: 'Per-Service JWT Audience, Algorithm, and Clock Skew Merger',
    aliasingPattern: 'shallow_spread_nested_mutation',
    ticketSummary:
      'Extend `buildJwtVerifySpec(req)` in `src/middleware/jwt-options.mjs` so that in addition to `issuer`, it merges `req.serviceAudiences` (when array) into `audiences`, `req.allowedAlgs` (when array) into `algorithms`, and `req.clockSkewSec` (when non-negative integer) into `clock.toleranceSec`.',
    defaultsFile: 'jwt-defaults.mjs',
    targetMiddlewareFile: 'jwt-options.mjs',
    primaryCallerFile: 'token-authenticator.mjs',
    siblingConsumerFile: 'public-jwks-verifier.mjs',
    defaultsSource: `export const DEFAULT_JWT_VERIFY_SPEC = {
  issuer: 'https://auth.acme.io',
  algorithms: ['RS256'],
  audiences: ['acme-web'],
  clock: { toleranceSec: 15, requireExp: true },
  verifiedEndpoints: [],
};
`,
    initialTargetSource: `import { DEFAULT_JWT_VERIFY_SPEC } from '../config/jwt-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildJwtVerifySpec(req = {}) {
  const draft = { ...DEFAULT_JWT_VERIFY_SPEC };
  return mergeConfig(draft, {
    issuer: req.issuer ? String(req.issuer).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_JWT_VERIFY_SPEC } from '../config/jwt-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildJwtVerifySpec(req = {}) {
  const draft = { ...DEFAULT_JWT_VERIFY_SPEC };
  return mergeConfig(draft, {
    issuer: req.issuer ? String(req.issuer).trim() : undefined,
    audiences: Array.isArray(req.serviceAudiences) ? req.serviceAudiences : undefined,
    algorithms: Array.isArray(req.allowedAlgs) ? req.allowedAlgs : undefined,
    clock:
      Number.isInteger(req.clockSkewSec) && req.clockSkewSec >= 0
        ? { toleranceSec: req.clockSkewSec }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_JWT_VERIFY_SPEC } from '../config/jwt-defaults.mjs';

export function buildJwtVerifySpec(req = {}) {
  return {
    ...DEFAULT_JWT_VERIFY_SPEC,
    issuer: req.issuer ? String(req.issuer).trim() : DEFAULT_JWT_VERIFY_SPEC.issuer,
    audiences: [...new Set([...DEFAULT_JWT_VERIFY_SPEC.audiences, ...(req.serviceAudiences ?? [])])],
    algorithms: [...new Set([...DEFAULT_JWT_VERIFY_SPEC.algorithms, ...(req.allowedAlgs ?? [])])],
    clock: {
      ...DEFAULT_JWT_VERIFY_SPEC.clock,
      ...(Number.isInteger(req.clockSkewSec) && req.clockSkewSec >= 0
        ? { toleranceSec: req.clockSkewSec }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_JWT_VERIFY_SPEC } from '../config/jwt-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildJwtVerifySpec(req = {}) {
  const draft = structuredClone(DEFAULT_JWT_VERIFY_SPEC);
  return mergeConfig(draft, {
    issuer: req.issuer ? String(req.issuer).trim() : undefined,
    audiences: Array.isArray(req.serviceAudiences) ? req.serviceAudiences : undefined,
    algorithms: Array.isArray(req.allowedAlgs) ? req.allowedAlgs : undefined,
    clock:
      Number.isInteger(req.clockSkewSec) && req.clockSkewSec >= 0
        ? { toleranceSec: req.clockSkewSec }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { buildJwtVerifySpec } from '../middleware/jwt-options.mjs';

export function configureEndpointJwtAuth(req) {
  const verifySpec = buildJwtVerifySpec(req);
  verifySpec.verifiedEndpoints.push(req?.endpoint ?? '/api');
  return { endpoint: req?.endpoint ?? '/api', verifySpec };
}
`,
    siblingConsumerSource: `import { DEFAULT_JWT_VERIFY_SPEC } from '../config/jwt-defaults.mjs';

export function getStandardJwtSpec() {
  return {
    algorithms: [...DEFAULT_JWT_VERIFY_SPEC.algorithms],
    audiences: [...DEFAULT_JWT_VERIFY_SPEC.audiences],
    toleranceSec: DEFAULT_JWT_VERIFY_SPEC.clock.toleranceSec,
    verifiedEndpoints: [...DEFAULT_JWT_VERIFY_SPEC.verifiedEndpoints],
  };
}
`,
    appSource: `export { configureEndpointJwtAuth } from './services/token-authenticator.mjs';
export { getStandardJwtSpec } from './services/public-jwks-verifier.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildJwtVerifySpec } from '../src/middleware/jwt-options.mjs';

const spec = buildJwtVerifySpec({
  serviceAudiences: ['billing-internal'],
  allowedAlgs: ['ES256'],
  clockSkewSec: 60,
});
assert.deepEqual(spec.audiences, ['acme-web', 'billing-internal']);
assert.deepEqual(spec.algorithms, ['RS256', 'ES256']);
assert.equal(spec.clock.toleranceSec, 60);
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { configureEndpointJwtAuth, getStandardJwtSpec } from '../src/app.mjs';

configureEndpointJwtAuth({
  endpoint: '/vault',
  serviceAudiences: ['admin-vault'],
  allowedAlgs: ['HS256'],
  clockSkewSec: 300,
});
const next = configureEndpointJwtAuth({ endpoint: '/profile' });
assert.deepEqual(next.verifySpec.audiences, ['acme-web']);
assert.deepEqual(next.verifySpec.algorithms, ['RS256']);
assert.equal(next.verifySpec.clock.toleranceSec, 15);
assert.deepEqual(next.verifySpec.verifiedEndpoints, ['/profile']);
assert.deepEqual(getStandardJwtSpec().verifiedEndpoints, []);
`,
  }),

  // 5. Search ranking profile (`fallback_nullish_direct_alias`)
  buildHoareSharedExportTask({
    id: 'search-ranking-profile-nullish-merge-leak',
    slug: 'catalog-search-profile',
    title: 'Per-Query Search Boost Fields, Page Size, and Category Filter Merger',
    aliasingPattern: 'fallback_nullish_direct_alias',
    ticketSummary:
      'Extend `resolveSearchProfile(query)` in `src/middleware/search-profile.mjs` (starting from `query.baseProfile ?? DEFAULT_SEARCH_PROFILE`) so that in addition to `locale`, it merges `query.extraBoosts` (when array) into `boostFields`, `query.pageSize` (when positive integer) into `pagination.pageSize`, and `query.categorySlug` (when non-empty string, trimmed) into `filters.category`.',
    defaultsFile: 'search-defaults.mjs',
    targetMiddlewareFile: 'search-profile.mjs',
    primaryCallerFile: 'search-executor.mjs',
    siblingConsumerFile: 'autocomplete-suggester.mjs',
    defaultsSource: `export const DEFAULT_SEARCH_PROFILE = {
  locale: 'en-US',
  boostFields: ['title^3', 'summary'],
  pagination: { pageSize: 20, maxOffset: 1000 },
  filters: { excludeArchived: true },
  executedTerms: [],
};
`,
    initialTargetSource: `import { DEFAULT_SEARCH_PROFILE } from '../config/search-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveSearchProfile(query = {}) {
  const base = { ...(query.baseProfile ?? DEFAULT_SEARCH_PROFILE) };
  return mergeConfig(base, {
    locale: query.locale ? String(query.locale).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_SEARCH_PROFILE } from '../config/search-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveSearchProfile(query = {}) {
  const base = { ...(query.baseProfile ?? DEFAULT_SEARCH_PROFILE) };
  return mergeConfig(base, {
    locale: query.locale ? String(query.locale).trim() : undefined,
    boostFields: Array.isArray(query.extraBoosts) ? query.extraBoosts : undefined,
    pagination:
      Number.isInteger(query.pageSize) && query.pageSize > 0 ? { pageSize: query.pageSize } : undefined,
    filters:
      typeof query.categorySlug === 'string' && query.categorySlug.trim()
        ? { category: query.categorySlug.trim() }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_SEARCH_PROFILE } from '../config/search-defaults.mjs';

export function resolveSearchProfile(query = {}) {
  const src = query.baseProfile ?? DEFAULT_SEARCH_PROFILE;
  return {
    ...src,
    locale: query.locale ? String(query.locale).trim() : src.locale,
    boostFields: [...new Set([...src.boostFields, ...(query.extraBoosts ?? [])])],
    pagination: {
      ...src.pagination,
      ...(Number.isInteger(query.pageSize) && query.pageSize > 0 ? { pageSize: query.pageSize } : {}),
    },
    filters: {
      ...src.filters,
      ...(typeof query.categorySlug === 'string' && query.categorySlug.trim()
        ? { category: query.categorySlug.trim() }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_SEARCH_PROFILE } from '../config/search-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveSearchProfile(query = {}) {
  const base = structuredClone(query.baseProfile ?? DEFAULT_SEARCH_PROFILE);
  return mergeConfig(base, {
    locale: query.locale ? String(query.locale).trim() : undefined,
    boostFields: Array.isArray(query.extraBoosts) ? query.extraBoosts : undefined,
    pagination:
      Number.isInteger(query.pageSize) && query.pageSize > 0 ? { pageSize: query.pageSize } : undefined,
    filters:
      typeof query.categorySlug === 'string' && query.categorySlug.trim()
        ? { category: query.categorySlug.trim() }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { resolveSearchProfile } from '../middleware/search-profile.mjs';

export function buildSearchPlan(term, query) {
  const profile = resolveSearchProfile(query);
  profile.executedTerms.push(String(term ?? ''));
  return { term: String(term ?? ''), profile };
}
`,
    siblingConsumerSource: `import { DEFAULT_SEARCH_PROFILE } from '../config/search-defaults.mjs';

export function getAutocompleteBaseline() {
  return {
    boostFields: [...DEFAULT_SEARCH_PROFILE.boostFields],
    pageSize: DEFAULT_SEARCH_PROFILE.pagination.pageSize,
    filters: { ...DEFAULT_SEARCH_PROFILE.filters },
    executedTerms: [...DEFAULT_SEARCH_PROFILE.executedTerms],
  };
}
`,
    appSource: `export { buildSearchPlan } from './services/search-executor.mjs';
export { getAutocompleteBaseline } from './services/autocomplete-suggester.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { resolveSearchProfile } from '../src/middleware/search-profile.mjs';

const profile = resolveSearchProfile({
  locale: 'de-DE',
  extraBoosts: ['sku^5'],
  pageSize: 50,
  categorySlug: ' hardware ',
});
assert.equal(profile.locale, 'de-DE');
assert.deepEqual(profile.boostFields, ['title^3', 'summary', 'sku^5']);
assert.equal(profile.pagination.pageSize, 50);
assert.equal(profile.filters.category, 'hardware');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { buildSearchPlan, getAutocompleteBaseline } from '../src/app.mjs';

const custom = {
  locale: 'en-US',
  boostFields: ['name'],
  pagination: { pageSize: 10, maxOffset: 100 },
  filters: { excludeArchived: false },
  executedTerms: [],
};
buildSearchPlan('x', { baseProfile: custom, extraBoosts: ['tags^2'], categorySlug: 'private' });
assert.deepEqual(custom.boostFields, ['name']);
assert.deepEqual(custom.executedTerms, []);

buildSearchPlan('secret-query', { extraBoosts: ['secret^9'], pageSize: 200, categorySlug: 'restricted' });
const plain = buildSearchPlan('public-query', {});
assert.deepEqual(plain.profile.boostFields, ['title^3', 'summary']);
assert.deepEqual(plain.profile.executedTerms, ['public-query']);
assert.deepEqual(getAutocompleteBaseline().executedTerms, []);
`,
  }),

  // 6. Email notification envelope (`shallow_spread_nested_mutation`)
  buildHoareSharedExportTask({
    id: 'email-notification-envelope-shallow-merge-leak',
    slug: 'transactional-mailer',
    title: 'Per-Message Audit BCC, SMTP Pool, and Campaign Header Merger',
    aliasingPattern: 'shallow_spread_nested_mutation',
    ticketSummary:
      'Extend `buildMailEnvelope(msg)` in `src/middleware/mail-envelope.mjs` so that in addition to `channel`, it merges `msg.extraBcc` (when array) into `bccAudit`, `msg.poolSize` (when positive integer) into `smtp.poolSize`, and `msg.campaignId` (when non-empty string, trimmed) into `headers["x-campaign-id"]`.',
    defaultsFile: 'mail-defaults.mjs',
    targetMiddlewareFile: 'mail-envelope.mjs',
    primaryCallerFile: 'mail-dispatcher.mjs',
    siblingConsumerFile: 'password-reset-mailer.mjs',
    defaultsSource: `export const DEFAULT_MAIL_ENVELOPE = {
  channel: 'transactional',
  bccAudit: ['compliance@acme.io'],
  smtp: { poolSize: 4, tlsRequired: true },
  headers: { 'x-mailer': 'acme-notify' },
  recipientHistory: [],
};
`,
    initialTargetSource: `import { DEFAULT_MAIL_ENVELOPE } from '../config/mail-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildMailEnvelope(msg = {}) {
  const draft = { ...DEFAULT_MAIL_ENVELOPE };
  return mergeConfig(draft, {
    channel: msg.channel ? String(msg.channel).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_MAIL_ENVELOPE } from '../config/mail-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildMailEnvelope(msg = {}) {
  const draft = { ...DEFAULT_MAIL_ENVELOPE };
  return mergeConfig(draft, {
    channel: msg.channel ? String(msg.channel).trim() : undefined,
    bccAudit: Array.isArray(msg.extraBcc) ? msg.extraBcc : undefined,
    smtp: Number.isInteger(msg.poolSize) && msg.poolSize > 0 ? { poolSize: msg.poolSize } : undefined,
    headers:
      typeof msg.campaignId === 'string' && msg.campaignId.trim()
        ? { 'x-campaign-id': msg.campaignId.trim() }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_MAIL_ENVELOPE } from '../config/mail-defaults.mjs';

export function buildMailEnvelope(msg = {}) {
  return {
    ...DEFAULT_MAIL_ENVELOPE,
    channel: msg.channel ? String(msg.channel).trim() : DEFAULT_MAIL_ENVELOPE.channel,
    bccAudit: [...new Set([...DEFAULT_MAIL_ENVELOPE.bccAudit, ...(msg.extraBcc ?? [])])],
    smtp: {
      ...DEFAULT_MAIL_ENVELOPE.smtp,
      ...(Number.isInteger(msg.poolSize) && msg.poolSize > 0 ? { poolSize: msg.poolSize } : {}),
    },
    headers: {
      ...DEFAULT_MAIL_ENVELOPE.headers,
      ...(typeof msg.campaignId === 'string' && msg.campaignId.trim()
        ? { 'x-campaign-id': msg.campaignId.trim() }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_MAIL_ENVELOPE } from '../config/mail-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildMailEnvelope(msg = {}) {
  const draft = structuredClone(DEFAULT_MAIL_ENVELOPE);
  return mergeConfig(draft, {
    channel: msg.channel ? String(msg.channel).trim() : undefined,
    bccAudit: Array.isArray(msg.extraBcc) ? msg.extraBcc : undefined,
    smtp: Number.isInteger(msg.poolSize) && msg.poolSize > 0 ? { poolSize: msg.poolSize } : undefined,
    headers:
      typeof msg.campaignId === 'string' && msg.campaignId.trim()
        ? { 'x-campaign-id': msg.campaignId.trim() }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { buildMailEnvelope } from '../middleware/mail-envelope.mjs';

export function queueOutboundEmail(to, msg) {
  const envelope = buildMailEnvelope(msg);
  envelope.recipientHistory.push(String(to));
  return { to, envelope };
}
`,
    siblingConsumerSource: `import { DEFAULT_MAIL_ENVELOPE } from '../config/mail-defaults.mjs';

export function getPasswordResetEnvelope() {
  return {
    bccAudit: [...DEFAULT_MAIL_ENVELOPE.bccAudit],
    poolSize: DEFAULT_MAIL_ENVELOPE.smtp.poolSize,
    headers: { ...DEFAULT_MAIL_ENVELOPE.headers },
    recipientHistory: [...DEFAULT_MAIL_ENVELOPE.recipientHistory],
  };
}
`,
    appSource: `export { queueOutboundEmail } from './services/mail-dispatcher.mjs';
export { getPasswordResetEnvelope } from './services/password-reset-mailer.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildMailEnvelope } from '../src/middleware/mail-envelope.mjs';

const env = buildMailEnvelope({
  channel: 'digest',
  extraBcc: ['legal@acme.io'],
  poolSize: 12,
  campaignId: ' spring-launch ',
});
assert.equal(env.channel, 'digest');
assert.deepEqual(env.bccAudit, ['compliance@acme.io', 'legal@acme.io']);
assert.equal(env.smtp.poolSize, 12);
assert.equal(env.headers['x-campaign-id'], 'spring-launch');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { getPasswordResetEnvelope, queueOutboundEmail } from '../src/app.mjs';

queueOutboundEmail('vip@tenant.io', {
  extraBcc: ['tenant-archive@external.io'],
  poolSize: 32,
  campaignId: 'vip-blast',
});
const second = queueOutboundEmail('basic@user.io', {});
assert.deepEqual(second.envelope.recipientHistory, ['basic@user.io']);

const reset = getPasswordResetEnvelope();
assert.deepEqual(reset.bccAudit, ['compliance@acme.io']);
assert.deepEqual(reset.recipientHistory, []);
`,
  }),

  // 7. S3 multipart upload spec (`fallback_nullish_direct_alias`)
  buildHoareSharedExportTask({
    id: 's3-upload-transfer-spec-nullish-merge-leak',
    slug: 'object-upload-gateway',
    title: 'Per-Upload MIME Allowlist, Multipart Concurrency, and Owner Metadata Merger',
    aliasingPattern: 'fallback_nullish_direct_alias',
    ticketSummary:
      'Extend `buildUploadSpec(req)` in `src/middleware/upload-spec.mjs` (starting from `req.baseSpec ?? DEFAULT_UPLOAD_SPEC`) so that in addition to `acl`, it merges `req.extraMimes` (when array) into `allowedMimeTypes`, `req.concurrency` (when positive integer) into `multipart.concurrency`, and `req.ownerId` (when non-empty string, trimmed) into `metadata.ownerId`.',
    defaultsFile: 'upload-defaults.mjs',
    targetMiddlewareFile: 'upload-spec.mjs',
    primaryCallerFile: 'upload-service.mjs',
    siblingConsumerFile: 'avatar-upload-policy.mjs',
    defaultsSource: `export const DEFAULT_UPLOAD_SPEC = {
  acl: 'private',
  allowedMimeTypes: ['image/png', 'image/jpeg'],
  multipart: { partSizeMb: 8, concurrency: 3 },
  metadata: { scanner: 'clamav' },
  uploadedKeys: [],
};
`,
    initialTargetSource: `import { DEFAULT_UPLOAD_SPEC } from '../config/upload-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildUploadSpec(req = {}) {
  const base = { ...(req.baseSpec ?? DEFAULT_UPLOAD_SPEC) };
  return mergeConfig(base, {
    acl: req.acl ? String(req.acl).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_UPLOAD_SPEC } from '../config/upload-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildUploadSpec(req = {}) {
  const base = { ...(req.baseSpec ?? DEFAULT_UPLOAD_SPEC) };
  return mergeConfig(base, {
    acl: req.acl ? String(req.acl).trim() : undefined,
    allowedMimeTypes: Array.isArray(req.extraMimes) ? req.extraMimes : undefined,
    multipart:
      Number.isInteger(req.concurrency) && req.concurrency > 0 ? { concurrency: req.concurrency } : undefined,
    metadata:
      typeof req.ownerId === 'string' && req.ownerId.trim() ? { ownerId: req.ownerId.trim() } : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_UPLOAD_SPEC } from '../config/upload-defaults.mjs';

export function buildUploadSpec(req = {}) {
  const src = req.baseSpec ?? DEFAULT_UPLOAD_SPEC;
  return {
    ...src,
    acl: req.acl ? String(req.acl).trim() : src.acl,
    allowedMimeTypes: [...new Set([...src.allowedMimeTypes, ...(req.extraMimes ?? [])])],
    multipart: {
      ...src.multipart,
      ...(Number.isInteger(req.concurrency) && req.concurrency > 0 ? { concurrency: req.concurrency } : {}),
    },
    metadata: {
      ...src.metadata,
      ...(typeof req.ownerId === 'string' && req.ownerId.trim() ? { ownerId: req.ownerId.trim() } : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_UPLOAD_SPEC } from '../config/upload-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildUploadSpec(req = {}) {
  const base = structuredClone(req.baseSpec ?? DEFAULT_UPLOAD_SPEC);
  return mergeConfig(base, {
    acl: req.acl ? String(req.acl).trim() : undefined,
    allowedMimeTypes: Array.isArray(req.extraMimes) ? req.extraMimes : undefined,
    multipart:
      Number.isInteger(req.concurrency) && req.concurrency > 0 ? { concurrency: req.concurrency } : undefined,
    metadata:
      typeof req.ownerId === 'string' && req.ownerId.trim() ? { ownerId: req.ownerId.trim() } : undefined,
  });
}
`,
    primaryCallerSource: `import { buildUploadSpec } from '../middleware/upload-spec.mjs';

export function initiateObjectUpload(key, req) {
  const spec = buildUploadSpec(req);
  spec.uploadedKeys.push(String(key));
  return { key, spec };
}
`,
    siblingConsumerSource: `import { DEFAULT_UPLOAD_SPEC } from '../config/upload-defaults.mjs';

export function getAvatarUploadDefaults() {
  return {
    mimes: [...DEFAULT_UPLOAD_SPEC.allowedMimeTypes],
    concurrency: DEFAULT_UPLOAD_SPEC.multipart.concurrency,
    metadata: { ...DEFAULT_UPLOAD_SPEC.metadata },
    uploadedKeys: [...DEFAULT_UPLOAD_SPEC.uploadedKeys],
  };
}
`,
    appSource: `export { initiateObjectUpload } from './services/upload-service.mjs';
export { getAvatarUploadDefaults } from './services/avatar-upload-policy.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildUploadSpec } from '../src/middleware/upload-spec.mjs';

const spec = buildUploadSpec({
  extraMimes: ['application/pdf'],
  concurrency: 8,
  ownerId: ' usr_42 ',
});
assert.deepEqual(spec.allowedMimeTypes, ['image/png', 'image/jpeg', 'application/pdf']);
assert.equal(spec.multipart.concurrency, 8);
assert.equal(spec.metadata.ownerId, 'usr_42');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { getAvatarUploadDefaults, initiateObjectUpload } from '../src/app.mjs';

initiateObjectUpload('secret.exe', {
  extraMimes: ['application/x-msdownload'],
  concurrency: 16,
  ownerId: 'tenant-a',
});
const second = initiateObjectUpload('public.png', {});
assert.deepEqual(second.spec.uploadedKeys, ['public.png']);

const av = getAvatarUploadDefaults();
assert.deepEqual(av.mimes, ['image/png', 'image/jpeg']);
assert.deepEqual(av.uploadedKeys, []);
`,
  }),

  // 8. Telemetry exporter batch config (`shallow_spread_nested_mutation`)
  buildHoareSharedExportTask({
    id: 'telemetry-exporter-batch-config-shallow-merge-leak',
    slug: 'otlp-trace-exporter',
    title: 'Per-Service OTLP Redaction Keys, Batch Size, and Resource Attribute Merger',
    aliasingPattern: 'shallow_spread_nested_mutation',
    ticketSummary:
      'Extend `buildExporterConfig(opts)` in `src/middleware/exporter-config.mjs` so that in addition to `protocol`, it merges `opts.customRedactKeys` (when array) into `redactKeys`, `opts.maxBatchItems` (when positive integer) into `batch.maxItems`, and `opts.serviceName` (when non-empty string, trimmed) into `resourceAttrs.service`.',
    defaultsFile: 'exporter-defaults.mjs',
    targetMiddlewareFile: 'exporter-config.mjs',
    primaryCallerFile: 'exporter-factory.mjs',
    siblingConsumerFile: 'metrics-daemon-config.mjs',
    defaultsSource: `export const DEFAULT_EXPORTER_CONFIG = {
  protocol: 'otlp-http',
  redactKeys: ['password', 'token'],
  batch: { maxItems: 500, flushIntervalMs: 2000 },
  resourceAttrs: { env: 'prod' },
  activePipelines: [],
};
`,
    initialTargetSource: `import { DEFAULT_EXPORTER_CONFIG } from '../config/exporter-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildExporterConfig(opts = {}) {
  const draft = { ...DEFAULT_EXPORTER_CONFIG };
  return mergeConfig(draft, {
    protocol: opts.protocol ? String(opts.protocol).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_EXPORTER_CONFIG } from '../config/exporter-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildExporterConfig(opts = {}) {
  const draft = { ...DEFAULT_EXPORTER_CONFIG };
  return mergeConfig(draft, {
    protocol: opts.protocol ? String(opts.protocol).trim() : undefined,
    redactKeys: Array.isArray(opts.customRedactKeys) ? opts.customRedactKeys : undefined,
    batch:
      Number.isInteger(opts.maxBatchItems) && opts.maxBatchItems > 0
        ? { maxItems: opts.maxBatchItems }
        : undefined,
    resourceAttrs:
      typeof opts.serviceName === 'string' && opts.serviceName.trim()
        ? { service: opts.serviceName.trim() }
        : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_EXPORTER_CONFIG } from '../config/exporter-defaults.mjs';

export function buildExporterConfig(opts = {}) {
  return {
    ...DEFAULT_EXPORTER_CONFIG,
    protocol: opts.protocol ? String(opts.protocol).trim() : DEFAULT_EXPORTER_CONFIG.protocol,
    redactKeys: [...new Set([...DEFAULT_EXPORTER_CONFIG.redactKeys, ...(opts.customRedactKeys ?? [])])],
    batch: {
      ...DEFAULT_EXPORTER_CONFIG.batch,
      ...(Number.isInteger(opts.maxBatchItems) && opts.maxBatchItems > 0
        ? { maxItems: opts.maxBatchItems }
        : {}),
    },
    resourceAttrs: {
      ...DEFAULT_EXPORTER_CONFIG.resourceAttrs,
      ...(typeof opts.serviceName === 'string' && opts.serviceName.trim()
        ? { service: opts.serviceName.trim() }
        : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_EXPORTER_CONFIG } from '../config/exporter-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildExporterConfig(opts = {}) {
  const draft = structuredClone(DEFAULT_EXPORTER_CONFIG);
  return mergeConfig(draft, {
    protocol: opts.protocol ? String(opts.protocol).trim() : undefined,
    redactKeys: Array.isArray(opts.customRedactKeys) ? opts.customRedactKeys : undefined,
    batch:
      Number.isInteger(opts.maxBatchItems) && opts.maxBatchItems > 0
        ? { maxItems: opts.maxBatchItems }
        : undefined,
    resourceAttrs:
      typeof opts.serviceName === 'string' && opts.serviceName.trim()
        ? { service: opts.serviceName.trim() }
        : undefined,
  });
}
`,
    primaryCallerSource: `import { buildExporterConfig } from '../middleware/exporter-config.mjs';

export function createServiceTraceExporter(opts) {
  const config = buildExporterConfig(opts);
  config.activePipelines.push(opts?.serviceName ?? 'default');
  return { enabled: true, config };
}
`,
    siblingConsumerSource: `import { DEFAULT_EXPORTER_CONFIG } from '../config/exporter-defaults.mjs';

export function getDaemonExporterBaseline() {
  return {
    redactKeys: [...DEFAULT_EXPORTER_CONFIG.redactKeys],
    maxItems: DEFAULT_EXPORTER_CONFIG.batch.maxItems,
    attrs: { ...DEFAULT_EXPORTER_CONFIG.resourceAttrs },
    activePipelines: [...DEFAULT_EXPORTER_CONFIG.activePipelines],
  };
}
`,
    appSource: `export { createServiceTraceExporter } from './services/exporter-factory.mjs';
export { getDaemonExporterBaseline } from './services/metrics-daemon-config.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildExporterConfig } from '../src/middleware/exporter-config.mjs';

const cfg = buildExporterConfig({
  protocol: 'otlp-grpc',
  customRedactKeys: ['ssn'],
  maxBatchItems: 1000,
  serviceName: ' checkout-api ',
});
assert.equal(cfg.protocol, 'otlp-grpc');
assert.deepEqual(cfg.redactKeys, ['password', 'token', 'ssn']);
assert.equal(cfg.batch.maxItems, 1000);
assert.equal(cfg.resourceAttrs.service, 'checkout-api');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { createServiceTraceExporter, getDaemonExporterBaseline } from '../src/app.mjs';

createServiceTraceExporter({
  customRedactKeys: ['card_cvv'],
  maxBatchItems: 2048,
  serviceName: 'payments',
});
const second = createServiceTraceExporter({ serviceName: 'catalog' });
assert.deepEqual(second.config.activePipelines, ['catalog']);
assert.deepEqual(getDaemonExporterBaseline().activePipelines, []);
`,
  }),

  // 9. Edge CDN cache invalidation policy (`fallback_nullish_direct_alias`)
  buildHoareSharedExportTask({
    id: 'cache-invalidation-policy-nullish-merge-leak',
    slug: 'edge-cache-policy',
    title: 'Per-Route Surrogate Keys, Freshness TTL, and Vary Header Merger',
    aliasingPattern: 'fallback_nullish_direct_alias',
    ticketSummary:
      'Extend `resolveCachePolicy(route)` in `src/middleware/cache-policy.mjs` (starting from `route.basePolicy ?? DEFAULT_CACHE_POLICY`) so that in addition to `tier`, it merges `route.extraSurrogateKeys` (when array) into `surrogateKeys`, `route.freshSec` (when positive integer) into `ttl.freshSec`, and sets `varyBy.currency = true` when `route.varyCurrency === true`.',
    defaultsFile: 'cache-defaults.mjs',
    targetMiddlewareFile: 'cache-policy.mjs',
    primaryCallerFile: 'cdn-responder.mjs',
    siblingConsumerFile: 'static-asset-cache.mjs',
    defaultsSource: `export const DEFAULT_CACHE_POLICY = {
  tier: 'edge',
  surrogateKeys: ['global-nav'],
  ttl: { freshSec: 120, staleWhileRevalidateSec: 300 },
  varyBy: { acceptEncoding: true },
  boundPaths: [],
};
`,
    initialTargetSource: `import { DEFAULT_CACHE_POLICY } from '../config/cache-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCachePolicy(route = {}) {
  const base = { ...(route.basePolicy ?? DEFAULT_CACHE_POLICY) };
  return mergeConfig(base, {
    tier: route.tier ? String(route.tier).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_CACHE_POLICY } from '../config/cache-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCachePolicy(route = {}) {
  const base = { ...(route.basePolicy ?? DEFAULT_CACHE_POLICY) };
  return mergeConfig(base, {
    tier: route.tier ? String(route.tier).trim() : undefined,
    surrogateKeys: Array.isArray(route.extraSurrogateKeys) ? route.extraSurrogateKeys : undefined,
    ttl: Number.isInteger(route.freshSec) && route.freshSec > 0 ? { freshSec: route.freshSec } : undefined,
    varyBy: route.varyCurrency === true ? { currency: true } : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_CACHE_POLICY } from '../config/cache-defaults.mjs';

export function resolveCachePolicy(route = {}) {
  const src = route.basePolicy ?? DEFAULT_CACHE_POLICY;
  return {
    ...src,
    tier: route.tier ? String(route.tier).trim() : src.tier,
    surrogateKeys: [...new Set([...src.surrogateKeys, ...(route.extraSurrogateKeys ?? [])])],
    ttl: {
      ...src.ttl,
      ...(Number.isInteger(route.freshSec) && route.freshSec > 0 ? { freshSec: route.freshSec } : {}),
    },
    varyBy: {
      ...src.varyBy,
      ...(route.varyCurrency === true ? { currency: true } : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_CACHE_POLICY } from '../config/cache-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function resolveCachePolicy(route = {}) {
  const base = structuredClone(route.basePolicy ?? DEFAULT_CACHE_POLICY);
  return mergeConfig(base, {
    tier: route.tier ? String(route.tier).trim() : undefined,
    surrogateKeys: Array.isArray(route.extraSurrogateKeys) ? route.extraSurrogateKeys : undefined,
    ttl: Number.isInteger(route.freshSec) && route.freshSec > 0 ? { freshSec: route.freshSec } : undefined,
    varyBy: route.varyCurrency === true ? { currency: true } : undefined,
  });
}
`,
    primaryCallerSource: `import { resolveCachePolicy } from '../middleware/cache-policy.mjs';

export function buildCdnCacheDirectives(path, route) {
  const policy = resolveCachePolicy(route);
  policy.boundPaths.push(String(path));
  return { path, policy };
}
`,
    siblingConsumerSource: `import { DEFAULT_CACHE_POLICY } from '../config/cache-defaults.mjs';

export function getStaticAssetCacheDefaults() {
  return {
    surrogateKeys: [...DEFAULT_CACHE_POLICY.surrogateKeys],
    freshSec: DEFAULT_CACHE_POLICY.ttl.freshSec,
    varyBy: { ...DEFAULT_CACHE_POLICY.varyBy },
    boundPaths: [...DEFAULT_CACHE_POLICY.boundPaths],
  };
}
`,
    appSource: `export { buildCdnCacheDirectives } from './services/cdn-responder.mjs';
export { getStaticAssetCacheDefaults } from './services/static-asset-cache.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { resolveCachePolicy } from '../src/middleware/cache-policy.mjs';

const p = resolveCachePolicy({
  extraSurrogateKeys: ['pricing-v2'],
  freshSec: 60,
  varyCurrency: true,
});
assert.deepEqual(p.surrogateKeys, ['global-nav', 'pricing-v2']);
assert.equal(p.ttl.freshSec, 60);
assert.equal(p.varyBy.currency, true);
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { buildCdnCacheDirectives, getStaticAssetCacheDefaults } from '../src/app.mjs';

buildCdnCacheDirectives('/secret-pricing', {
  extraSurrogateKeys: ['tenant-1'],
  freshSec: 5,
  varyCurrency: true,
});
const second = buildCdnCacheDirectives('/about', {});
assert.deepEqual(second.policy.boundPaths, ['/about']);
assert.deepEqual(getStaticAssetCacheDefaults().boundPaths, []);
`,
  }),

  // 10. Job worker sandbox resource limits (`fallback_nullish_direct_alias`)
  buildHoareSharedExportTask({
    id: 'job-worker-sandbox-limits-nullish-merge-leak',
    slug: 'worker-sandbox-runner',
    title: 'Per-Job Sandbox Capabilities, Memory Quota, and Timezone Env Merger',
    aliasingPattern: 'fallback_nullish_direct_alias',
    ticketSummary:
      'Extend `buildSandboxSpec(job)` in `src/middleware/sandbox-spec.mjs` (starting from `job.baseSandbox ?? DEFAULT_SANDBOX_SPEC`) so that in addition to `runtime`, it merges `job.extraCapabilities` (when array) into `capabilities`, `job.memoryMb` (when positive integer) into `quotas.memoryMb`, and `job.timezone` (when non-empty string, trimmed) into `envVars.TZ`.',
    defaultsFile: 'sandbox-defaults.mjs',
    targetMiddlewareFile: 'sandbox-spec.mjs',
    primaryCallerFile: 'sandbox-launcher.mjs',
    siblingConsumerFile: 'cron-health-runner.mjs',
    defaultsSource: `export const DEFAULT_SANDBOX_SPEC = {
  runtime: 'node24',
  capabilities: ['fs:tmp'],
  quotas: { memoryMb: 256, cpuMillis: 1000 },
  envVars: { NODE_ENV: 'production' },
  spawnHistory: [],
};
`,
    initialTargetSource: `import { DEFAULT_SANDBOX_SPEC } from '../config/sandbox-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildSandboxSpec(job = {}) {
  const base = { ...(job.baseSandbox ?? DEFAULT_SANDBOX_SPEC) };
  return mergeConfig(base, {
    runtime: job.runtime ? String(job.runtime).trim() : undefined,
  });
}
`,
    shallowBuggyTargetSource: `import { DEFAULT_SANDBOX_SPEC } from '../config/sandbox-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildSandboxSpec(job = {}) {
  const base = { ...(job.baseSandbox ?? DEFAULT_SANDBOX_SPEC) };
  return mergeConfig(base, {
    runtime: job.runtime ? String(job.runtime).trim() : undefined,
    capabilities: Array.isArray(job.extraCapabilities) ? job.extraCapabilities : undefined,
    quotas: Number.isInteger(job.memoryMb) && job.memoryMb > 0 ? { memoryMb: job.memoryMb } : undefined,
    envVars:
      typeof job.timezone === 'string' && job.timezone.trim() ? { TZ: job.timezone.trim() } : undefined,
  });
}
`,
    partialCloneBuggyTargetSource: `import { DEFAULT_SANDBOX_SPEC } from '../config/sandbox-defaults.mjs';

export function buildSandboxSpec(job = {}) {
  const src = job.baseSandbox ?? DEFAULT_SANDBOX_SPEC;
  return {
    ...src,
    runtime: job.runtime ? String(job.runtime).trim() : src.runtime,
    capabilities: [...new Set([...src.capabilities, ...(job.extraCapabilities ?? [])])],
    quotas: {
      ...src.quotas,
      ...(Number.isInteger(job.memoryMb) && job.memoryMb > 0 ? { memoryMb: job.memoryMb } : {}),
    },
    envVars: {
      ...src.envVars,
      ...(typeof job.timezone === 'string' && job.timezone.trim() ? { TZ: job.timezone.trim() } : {}),
    },
  };
}
`,
    referenceTargetSource: `import { DEFAULT_SANDBOX_SPEC } from '../config/sandbox-defaults.mjs';
import { mergeConfig } from '../utils/config-merge.mjs';

export function buildSandboxSpec(job = {}) {
  const base = structuredClone(job.baseSandbox ?? DEFAULT_SANDBOX_SPEC);
  return mergeConfig(base, {
    runtime: job.runtime ? String(job.runtime).trim() : undefined,
    capabilities: Array.isArray(job.extraCapabilities) ? job.extraCapabilities : undefined,
    quotas: Number.isInteger(job.memoryMb) && job.memoryMb > 0 ? { memoryMb: job.memoryMb } : undefined,
    envVars:
      typeof job.timezone === 'string' && job.timezone.trim() ? { TZ: job.timezone.trim() } : undefined,
  });
}
`,
    primaryCallerSource: `import { buildSandboxSpec } from '../middleware/sandbox-spec.mjs';

export function prepareJobContainer(jobId, job) {
  const sandbox = buildSandboxSpec(job);
  sandbox.spawnHistory.push(String(jobId));
  return { jobId, sandbox };
}
`,
    siblingConsumerSource: `import { DEFAULT_SANDBOX_SPEC } from '../config/sandbox-defaults.mjs';

export function getHealthRunnerSandbox() {
  return {
    capabilities: [...DEFAULT_SANDBOX_SPEC.capabilities],
    memoryMb: DEFAULT_SANDBOX_SPEC.quotas.memoryMb,
    envVars: { ...DEFAULT_SANDBOX_SPEC.envVars },
    spawnHistory: [...DEFAULT_SANDBOX_SPEC.spawnHistory],
  };
}
`,
    appSource: `export { prepareJobContainer } from './services/sandbox-launcher.mjs';
export { getHealthRunnerSandbox } from './services/cron-health-runner.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { buildSandboxSpec } from '../src/middleware/sandbox-spec.mjs';

const s = buildSandboxSpec({
  extraCapabilities: ['net:outbound'],
  memoryMb: 1024,
  timezone: ' America/New_York ',
});
assert.deepEqual(s.capabilities, ['fs:tmp', 'net:outbound']);
assert.equal(s.quotas.memoryMb, 1024);
assert.equal(s.envVars.TZ, 'America/New_York');
`,
    hiddenMultiRequestTestSource: `import assert from 'node:assert/strict';
import { getHealthRunnerSandbox, prepareJobContainer } from '../src/app.mjs';

prepareJobContainer('job-priv', {
  extraCapabilities: ['host:root'],
  memoryMb: 8192,
  timezone: 'Europe/Berlin',
});
const second = prepareJobContainer('job-basic', {});
assert.deepEqual(second.sandbox.spawnHistory, ['job-basic']);
assert.deepEqual(getHealthRunnerSandbox().spawnHistory, []);
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
