import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { makeBs2CommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6 (Mode B): return null -> throw SessionInvalidError
  (() => {
    const producerPath = 'src/auth/session-lookup.mjs';
    const safeCallerPath = 'src/api/session-probe.mjs';
    const staleCallerPaths = ['src/middleware/http-auth.mjs', 'src/ws/socket-handshake.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/auth-session-throw'),
      'src/config/sessions-seed.mjs':
        'export const SESSIONS = { "tok_live": { userId: "u_10", role: "editor", expiresAt: 500 }, "tok_old": { userId: "u_11", role: "viewer", expiresAt: 100 } };\n',
      'src/errors/auth-errors.mjs':
        [
          'export class SessionInvalidError extends Error {',
          '  constructor(token) {',
          '    super(`Invalid or expired session token: ${token}`);',
          '    this.name = "SessionInvalidError";',
          '    this.code = "ERR_SESSION_INVALID";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { SESSIONS } from "../config/sessions-seed.mjs";',
          '',
          'export function resolveActiveSession(token, nowSec) {',
          '  const rec = Object.hasOwn(SESSIONS, token) ? SESSIONS[token] : null;',
          '  if (!rec || rec.expiresAt <= nowSec) {',
          '    return null;',
          '  }',
          '  return { userId: rec.userId, role: rec.role };',
          '}',
        ].join('\n') + '\n',
      'src/auth/index.mjs': 'export { resolveActiveSession as fetchVerifiedSession } from "./session-lookup.mjs";\n',
      [safeCallerPath]:
        [
          'import { fetchVerifiedSession } from "../auth/index.mjs";',
          'export function isSessionActive(token, nowSec) {',
          '  try { return fetchVerifiedSession(token, nowSec) !== null; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/middleware/http-auth.mjs':
        [
          'import { fetchVerifiedSession } from "../auth/index.mjs";',
          '',
          'export function authenticateHttpHeader(token, nowSec) {',
          '  const session = fetchVerifiedSession(token, nowSec);',
          '  if (!session) {',
          '    return { status: 401, authenticated: false, userId: null };',
          '  }',
          '  return { status: 200, authenticated: true, userId: session.userId };',
          '}',
        ].join('\n') + '\n',
      'src/ws/socket-handshake.mjs':
        [
          'import { fetchVerifiedSession } from "../auth/index.mjs";',
          '',
          'export function authorizeSocketUpgrade(token, nowSec) {',
          '  const session = fetchVerifiedSession(token, nowSec);',
          '  if (session === null) {',
          '    return { accept: false, closeCode: 4401 };',
          '  }',
          '  return { accept: true, role: session.role };',
          '}',
        ].join('\n') + '\n',
      'tests/session-lookup.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { SessionInvalidError } from "../src/errors/auth-errors.mjs";',
          'import { resolveActiveSession } from "../src/auth/session-lookup.mjs";',
          'import { authenticateHttpHeader } from "../src/middleware/http-auth.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(resolveActiveSession("tok_live", 200), { userId: "u_10", role: "editor" });',
          '  assert.deepEqual(authenticateHttpHeader("tok_live", 200), { status: 200, authenticated: true, userId: "u_10" });',
          '  assert.throws(() => resolveActiveSession("tok_missing", 200), SessionInvalidError);',
          '  assert.throws(() => resolveActiveSession("tok_old", 200), SessionInvalidError);',
          '  return [{ name: "resolveActiveSession throws SessionInvalidError when missing or expired", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace(
          'import { SESSIONS } from "../config/sessions-seed.mjs";',
          'import { SESSIONS } from "../config/sessions-seed.mjs";\nimport { SessionInvalidError } from "../errors/auth-errors.mjs";',
        )
        .replace('return null;', 'throw new SessionInvalidError(token);');
      f['src/middleware/http-auth.mjs'] = [
        'import { SessionInvalidError } from "../errors/auth-errors.mjs";',
        'import { fetchVerifiedSession } from "../auth/index.mjs";',
        '',
        'export function authenticateHttpHeader(token, nowSec) {',
        '  try {',
        '    const session = fetchVerifiedSession(token, nowSec);',
        '    return { status: 200, authenticated: true, userId: session.userId };',
        '  } catch (err) {',
        '    if (err instanceof SessionInvalidError || err?.code === "ERR_SESSION_INVALID") {',
        '      return { status: 401, authenticated: false, userId: null };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      f['src/ws/socket-handshake.mjs'] = [
        'import { SessionInvalidError } from "../errors/auth-errors.mjs";',
        'import { fetchVerifiedSession } from "../auth/index.mjs";',
        '',
        'export function authorizeSocketUpgrade(token, nowSec) {',
        '  try {',
        '    const session = fetchVerifiedSession(token, nowSec);',
        '    return { accept: true, role: session.role };',
        '  } catch (err) {',
        '    if (err instanceof SessionInvalidError || err?.code === "ERR_SESSION_INVALID") {',
        '      return { accept: false, closeCode: 4401 };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'auth-session-token-nullable-to-throw',
      mode: 'nullable_to_throw_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/session-lookup.unit.mjs'],
      prompt:
        'Ticket #6201: Harden `resolveActiveSession(token, nowSec)` in `src/auth/session-lookup.mjs` to throw `new SessionInvalidError(token)` (from `../errors/auth-errors.mjs`) instead of returning `null` when a session token is missing or expired, keeping repository callers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/middleware/http-auth.mjs'] = ref['src/middleware/http-auth.mjs'];
        const m3 = structuredClone(ref);
        m3['src/ws/socket-handshake.mjs'] = m3['src/ws/socket-handshake.mjs'].replace('4401', '1000');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.isSessionActive("tok_old", 200);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/middleware/http-auth.mjs', 'return __entry.authenticateHttpHeader("tok_missing", 200);'),
          { status: 401, authenticated: false, userId: null },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/ws/socket-handshake.mjs', 'return __entry.authorizeSocketUpgrade("tok_old", 200);'),
          { accept: false, closeCode: 4401 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/ws/socket-handshake.mjs', 'return __entry.authorizeSocketUpgrade("tok_live", 200);'),
          { accept: true, role: 'editor' },
        );
      },
    };
  })(),

  // Task 7 (Mode B): return null -> throw UnknownTenantHostError
  (() => {
    const producerPath = 'src/tenancy/host-resolver.mjs';
    const safeCallerPath = 'src/api/host-check.mjs';
    const staleCallerPaths = ['src/middleware/tenant-router.mjs', 'src/workers/cert-renewer.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/tenant-host-throw'),
      'src/config/hosts-seed.mjs':
        'export const HOSTS = { "acme.app.io": { tenantId: "ten_acme", tlsMode: "auto" } };\n',
      'src/errors/tenancy-errors.mjs':
        [
          'export class UnknownTenantHostError extends Error {',
          '  constructor(hostname) {',
          '    super(`Unmapped tenant host: ${hostname}`);',
          '    this.name = "UnknownTenantHostError";',
          '    this.code = "ERR_UNKNOWN_TENANT_HOST";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { HOSTS } from "../config/hosts-seed.mjs";',
          '',
          'export function resolveTenantByHost(hostname) {',
          '  if (!Object.hasOwn(HOSTS, hostname)) {',
          '    return null;',
          '  }',
          '  return HOSTS[hostname];',
          '}',
        ].join('\n') + '\n',
      'src/tenancy/index.mjs': 'export { resolveTenantByHost as lookupHostWorkspace } from "./host-resolver.mjs";\n',
      [safeCallerPath]:
        [
          'import { lookupHostWorkspace } from "../tenancy/index.mjs";',
          'export function isKnownHost(h) {',
          '  try { return lookupHostWorkspace(h) !== null; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/middleware/tenant-router.mjs':
        [
          'import { lookupHostWorkspace } from "../tenancy/index.mjs";',
          '',
          'export function routeTenantRequest(hostname) {',
          '  const ws = lookupHostWorkspace(hostname);',
          '  if (!ws) {',
          '    return { status: 404, tenantId: null };',
          '  }',
          '  return { status: 200, tenantId: ws.tenantId };',
          '}',
        ].join('\n') + '\n',
      'src/workers/cert-renewer.mjs':
        [
          'import { lookupHostWorkspace } from "../tenancy/index.mjs";',
          '',
          'export function checkCertificateRenewal(hostname) {',
          '  const ws = lookupHostWorkspace(hostname);',
          '  if (ws === null) {',
          '    return { renew: false, reason: "unmapped_host" };',
          '  }',
          '  return { renew: ws.tlsMode === "auto", reason: "ok" };',
          '}',
        ].join('\n') + '\n',
      'tests/host-resolver.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { UnknownTenantHostError } from "../src/errors/tenancy-errors.mjs";',
          'import { resolveTenantByHost } from "../src/tenancy/host-resolver.mjs";',
          'import { routeTenantRequest } from "../src/middleware/tenant-router.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(resolveTenantByHost("acme.app.io"), { tenantId: "ten_acme", tlsMode: "auto" });',
          '  assert.deepEqual(routeTenantRequest("acme.app.io"), { status: 200, tenantId: "ten_acme" });',
          '  assert.throws(() => resolveTenantByHost("unknown.app.io"), UnknownTenantHostError);',
          '  return [{ name: "resolveTenantByHost throws UnknownTenantHostError", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace(
          'import { HOSTS } from "../config/hosts-seed.mjs";',
          'import { HOSTS } from "../config/hosts-seed.mjs";\nimport { UnknownTenantHostError } from "../errors/tenancy-errors.mjs";',
        )
        .replace('return null;', 'throw new UnknownTenantHostError(hostname);');
      f['src/middleware/tenant-router.mjs'] = [
        'import { UnknownTenantHostError } from "../errors/tenancy-errors.mjs";',
        'import { lookupHostWorkspace } from "../tenancy/index.mjs";',
        '',
        'export function routeTenantRequest(hostname) {',
        '  try {',
        '    const ws = lookupHostWorkspace(hostname);',
        '    return { status: 200, tenantId: ws.tenantId };',
        '  } catch (err) {',
        '    if (err instanceof UnknownTenantHostError || err?.code === "ERR_UNKNOWN_TENANT_HOST") {',
        '      return { status: 404, tenantId: null };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      f['src/workers/cert-renewer.mjs'] = [
        'import { UnknownTenantHostError } from "../errors/tenancy-errors.mjs";',
        'import { lookupHostWorkspace } from "../tenancy/index.mjs";',
        '',
        'export function checkCertificateRenewal(hostname) {',
        '  try {',
        '    const ws = lookupHostWorkspace(hostname);',
        '    return { renew: ws.tlsMode === "auto", reason: "ok" };',
        '  } catch (err) {',
        '    if (err instanceof UnknownTenantHostError || err?.code === "ERR_UNKNOWN_TENANT_HOST") {',
        '      return { renew: false, reason: "unmapped_host" };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'tenant-domain-routing-nullable-to-throw',
      mode: 'nullable_to_throw_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/host-resolver.unit.mjs'],
      prompt:
        'Ticket #6202: Harden `resolveTenantByHost(hostname)` in `src/tenancy/host-resolver.mjs` to throw `new UnknownTenantHostError(hostname)` (from `../errors/tenancy-errors.mjs`) instead of returning `null` for unmapped hostnames, keeping repository callers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/middleware/tenant-router.mjs'] = ref['src/middleware/tenant-router.mjs'];
        const m3 = structuredClone(ref);
        m3['src/workers/cert-renewer.mjs'] = m3['src/workers/cert-renewer.mjs'].replace('"unmapped_host"', '"error"');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.isKnownHost("bad.io");'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/middleware/tenant-router.mjs', 'return __entry.routeTenantRequest("bad.io");'),
          { status: 404, tenantId: null },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/cert-renewer.mjs', 'return __entry.checkCertificateRenewal("acme.app.io");'),
          { renew: true, reason: 'ok' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/cert-renewer.mjs', 'return __entry.checkCertificateRenewal("bad.io");'),
          { renew: false, reason: 'unmapped_host' },
        );
      },
    };
  })(),

  // Task 8 (Mode B): return null -> throw CouponIneligibleError
  (() => {
    const producerPath = 'src/promotions/coupon-catalog.mjs';
    const safeCallerPath = 'src/api/promo-preview.mjs';
    const staleCallerPaths = ['src/http/cart-discount-route.mjs', 'src/workers/invoice-reconciler.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/coupon-promo-throw'),
      'src/config/coupons-seed.mjs':
        'export const COUPONS = { "SAVE20": { offCents: 2000, minSubtotalCents: 10000 } };\n',
      'src/errors/promo-errors.mjs':
        [
          'export class CouponIneligibleError extends Error {',
          '  constructor(code) {',
          '    super(`Ineligible or unknown coupon: ${code}`);',
          '    this.name = "CouponIneligibleError";',
          '    this.code = "ERR_COUPON_INELIGIBLE";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { COUPONS } from "../config/coupons-seed.mjs";',
          '',
          'export function findRedeemableCoupon(code, subtotalCents) {',
          '  const promo = Object.hasOwn(COUPONS, code) ? COUPONS[code] : null;',
          '  if (!promo || subtotalCents < promo.minSubtotalCents) {',
          '    return null;',
          '  }',
          '  return { code, offCents: promo.offCents };',
          '}',
        ].join('\n') + '\n',
      'src/promotions/index.mjs':
        'export { findRedeemableCoupon as lookupApplicablePromo } from "./coupon-catalog.mjs";\n',
      [safeCallerPath]:
        [
          'import { lookupApplicablePromo } from "../promotions/index.mjs";',
          'export function canRedeemPromo(code, sub) {',
          '  try { return lookupApplicablePromo(code, sub) !== null; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/cart-discount-route.mjs':
        [
          'import { lookupApplicablePromo } from "../promotions/index.mjs";',
          '',
          'export function applyCartCoupon(code, subtotalCents) {',
          '  const promo = lookupApplicablePromo(code, subtotalCents);',
          '  if (!promo) {',
          '    return { applied: false, discountCents: 0, finalCents: subtotalCents };',
          '  }',
          '  return { applied: true, discountCents: promo.offCents, finalCents: subtotalCents - promo.offCents };',
          '}',
        ].join('\n') + '\n',
      'src/workers/invoice-reconciler.mjs':
        [
          'import { lookupApplicablePromo } from "../promotions/index.mjs";',
          '',
          'export function reconcilePromoLine(code, subtotalCents) {',
          '  const promo = lookupApplicablePromo(code, subtotalCents);',
          '  if (promo === null) {',
          '    return { promoTag: "NONE", offCents: 0 };',
          '  }',
          '  return { promoTag: promo.code, offCents: promo.offCents };',
          '}',
        ].join('\n') + '\n',
      'tests/coupon-catalog.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { CouponIneligibleError } from "../src/errors/promo-errors.mjs";',
          'import { findRedeemableCoupon } from "../src/promotions/coupon-catalog.mjs";',
          'import { applyCartCoupon } from "../src/http/cart-discount-route.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(findRedeemableCoupon("SAVE20", 15000), { code: "SAVE20", offCents: 2000 });',
          '  assert.deepEqual(applyCartCoupon("SAVE20", 15000), { applied: true, discountCents: 2000, finalCents: 13000 });',
          '  assert.throws(() => findRedeemableCoupon("BADCODE", 15000), CouponIneligibleError);',
          '  assert.throws(() => findRedeemableCoupon("SAVE20", 5000), CouponIneligibleError);',
          '  return [{ name: "findRedeemableCoupon throws CouponIneligibleError when unknown or below minSubtotal", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace(
          'import { COUPONS } from "../config/coupons-seed.mjs";',
          'import { COUPONS } from "../config/coupons-seed.mjs";\nimport { CouponIneligibleError } from "../errors/promo-errors.mjs";',
        )
        .replace('return null;', 'throw new CouponIneligibleError(code);');
      f['src/http/cart-discount-route.mjs'] = [
        'import { CouponIneligibleError } from "../errors/promo-errors.mjs";',
        'import { lookupApplicablePromo } from "../promotions/index.mjs";',
        '',
        'export function applyCartCoupon(code, subtotalCents) {',
        '  try {',
        '    const promo = lookupApplicablePromo(code, subtotalCents);',
        '    return { applied: true, discountCents: promo.offCents, finalCents: subtotalCents - promo.offCents };',
        '  } catch (err) {',
        '    if (err instanceof CouponIneligibleError || err?.code === "ERR_COUPON_INELIGIBLE") {',
        '      return { applied: false, discountCents: 0, finalCents: subtotalCents };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      f['src/workers/invoice-reconciler.mjs'] = [
        'import { CouponIneligibleError } from "../errors/promo-errors.mjs";',
        'import { lookupApplicablePromo } from "../promotions/index.mjs";',
        '',
        'export function reconcilePromoLine(code, subtotalCents) {',
        '  try {',
        '    const promo = lookupApplicablePromo(code, subtotalCents);',
        '    return { promoTag: promo.code, offCents: promo.offCents };',
        '  } catch (err) {',
        '    if (err instanceof CouponIneligibleError || err?.code === "ERR_COUPON_INELIGIBLE") {',
        '      return { promoTag: "NONE", offCents: 0 };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'coupon-redemption-code-nullable-to-throw',
      mode: 'nullable_to_throw_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/coupon-catalog.unit.mjs'],
      prompt:
        'Ticket #6203: Harden `findRedeemableCoupon(code, subtotalCents)` in `src/promotions/coupon-catalog.mjs` to throw `new CouponIneligibleError(code)` (from `../errors/promo-errors.mjs`) instead of returning `null` when unknown or below `minSubtotalCents`, keeping repository callers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/cart-discount-route.mjs'] = ref['src/http/cart-discount-route.mjs'];
        const m3 = structuredClone(ref);
        m3['src/workers/invoice-reconciler.mjs'] = m3['src/workers/invoice-reconciler.mjs'].replace('"NONE"', '"ERR"');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.canRedeemPromo("SAVE20", 3000);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/cart-discount-route.mjs', 'return __entry.applyCartCoupon("SAVE20", 4000);'),
          { applied: false, discountCents: 0, finalCents: 4000 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/invoice-reconciler.mjs', 'return __entry.reconcilePromoLine("SAVE20", 15000);'),
          { promoTag: 'SAVE20', offCents: 2000 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/invoice-reconciler.mjs', 'return __entry.reconcilePromoLine("NOPE", 20000);'),
          { promoTag: 'NONE', offCents: 0 },
        );
      },
    };
  })(),

  // Task 9 (Mode B): return null -> throw UpstreamClusterEmptyError
  (() => {
    const producerPath = 'src/discovery/srv-registry.mjs';
    const safeCallerPath = 'src/api/discovery-ping.mjs';
    const staleCallerPaths = ['src/http/reverse-proxy.mjs', 'src/workers/rpc-poller.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/dns-srv-throw'),
      'src/config/endpoints-seed.mjs':
        'export const CLUSTERS = { "payments-svc": ["10.0.1.12:8080"], "empty-svc": [] };\n',
      'src/errors/discovery-errors.mjs':
        [
          'export class UpstreamClusterEmptyError extends Error {',
          '  constructor(serviceName) {',
          '    super(`No healthy upstream endpoints for: ${serviceName}`);',
          '    this.name = "UpstreamClusterEmptyError";',
          '    this.code = "ERR_UPSTREAM_EMPTY";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { CLUSTERS } from "../config/endpoints-seed.mjs";',
          '',
          'export function selectHealthyUpstream(serviceName) {',
          '  const list = Object.hasOwn(CLUSTERS, serviceName) ? CLUSTERS[serviceName] : [];',
          '  if (!list || list.length === 0) {',
          '    return null;',
          '  }',
          '  return { serviceName, address: list[0] };',
          '}',
        ].join('\n') + '\n',
      'src/discovery/index.mjs':
        'export { selectHealthyUpstream as pickServiceTarget } from "./srv-registry.mjs";\n',
      [safeCallerPath]:
        [
          'import { pickServiceTarget } from "../discovery/index.mjs";',
          'export function hasHealthyEndpoint(svc) {',
          '  try { return pickServiceTarget(svc) !== null; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/reverse-proxy.mjs':
        [
          'import { pickServiceTarget } from "../discovery/index.mjs";',
          '',
          'export function resolveProxyBackend(serviceName) {',
          '  const target = pickServiceTarget(serviceName);',
          '  if (!target) {',
          '    return { status: 503, upstream: null };',
          '  }',
          '  return { status: 200, upstream: target.address };',
          '}',
        ].join('\n') + '\n',
      'src/workers/rpc-poller.mjs':
        [
          'import { pickServiceTarget } from "../discovery/index.mjs";',
          '',
          'export function pollClusterMetrics(serviceName) {',
          '  const target = pickServiceTarget(serviceName);',
          '  if (target === null) {',
          '    return { skipped: true, endpoint: "none" };',
          '  }',
          '  return { skipped: false, endpoint: target.address };',
          '}',
        ].join('\n') + '\n',
      'tests/srv-registry.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { UpstreamClusterEmptyError } from "../src/errors/discovery-errors.mjs";',
          'import { selectHealthyUpstream } from "../src/discovery/srv-registry.mjs";',
          'import { resolveProxyBackend } from "../src/http/reverse-proxy.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(selectHealthyUpstream("payments-svc"), { serviceName: "payments-svc", address: "10.0.1.12:8080" });',
          '  assert.deepEqual(resolveProxyBackend("payments-svc"), { status: 200, upstream: "10.0.1.12:8080" });',
          '  assert.throws(() => selectHealthyUpstream("empty-svc"), UpstreamClusterEmptyError);',
          '  assert.throws(() => selectHealthyUpstream("missing-svc"), UpstreamClusterEmptyError);',
          '  return [{ name: "selectHealthyUpstream throws UpstreamClusterEmptyError when empty", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace(
          'import { CLUSTERS } from "../config/endpoints-seed.mjs";',
          'import { CLUSTERS } from "../config/endpoints-seed.mjs";\nimport { UpstreamClusterEmptyError } from "../errors/discovery-errors.mjs";',
        )
        .replace('return null;', 'throw new UpstreamClusterEmptyError(serviceName);');
      f['src/http/reverse-proxy.mjs'] = [
        'import { UpstreamClusterEmptyError } from "../errors/discovery-errors.mjs";',
        'import { pickServiceTarget } from "../discovery/index.mjs";',
        '',
        'export function resolveProxyBackend(serviceName) {',
        '  try {',
        '    const target = pickServiceTarget(serviceName);',
        '    return { status: 200, upstream: target.address };',
        '  } catch (err) {',
        '    if (err instanceof UpstreamClusterEmptyError || err?.code === "ERR_UPSTREAM_EMPTY") {',
        '      return { status: 503, upstream: null };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      f['src/workers/rpc-poller.mjs'] = [
        'import { UpstreamClusterEmptyError } from "../errors/discovery-errors.mjs";',
        'import { pickServiceTarget } from "../discovery/index.mjs";',
        '',
        'export function pollClusterMetrics(serviceName) {',
        '  try {',
        '    const target = pickServiceTarget(serviceName);',
        '    return { skipped: false, endpoint: target.address };',
        '  } catch (err) {',
        '    if (err instanceof UpstreamClusterEmptyError || err?.code === "ERR_UPSTREAM_EMPTY") {',
        '      return { skipped: true, endpoint: "none" };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'dns-srv-upstream-endpoint-nullable-to-throw',
      mode: 'nullable_to_throw_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/srv-registry.unit.mjs'],
      prompt:
        'Ticket #6204: Harden `selectHealthyUpstream(serviceName)` in `src/discovery/srv-registry.mjs` to throw `new UpstreamClusterEmptyError(serviceName)` (from `../errors/discovery-errors.mjs`) instead of returning `null` when no healthy endpoints exist, keeping repository callers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/reverse-proxy.mjs'] = ref['src/http/reverse-proxy.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/reverse-proxy.mjs'] = m3['src/http/reverse-proxy.mjs'].replace('503', '500');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.hasHealthyEndpoint("empty-svc");'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/reverse-proxy.mjs', 'return __entry.resolveProxyBackend("empty-svc");'),
          { status: 503, upstream: null },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/rpc-poller.mjs', 'return __entry.pollClusterMetrics("payments-svc");'),
          { skipped: false, endpoint: '10.0.1.12:8080' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/rpc-poller.mjs', 'return __entry.pollClusterMetrics("missing-svc");'),
          { skipped: true, endpoint: 'none' },
        );
      },
    };
  })(),

  // Task 10 (Mode B): return false -> throw SeatCapacityExhaustedError
  (() => {
    const producerPath = 'src/licensing/seat-pool.mjs';
    const safeCallerPath = 'src/api/seat-probe.mjs';
    const staleCallerPaths = ['src/http/invite-member-route.mjs', 'src/workers/scim-provisioner.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/license-seat-throw'),
      'src/config/license-tier.mjs': 'export const DEFAULT_GRACE_SEATS = 0;\n',
      'src/errors/license-errors.mjs':
        [
          'export class SeatCapacityExhaustedError extends Error {',
          '  constructor(orgId) {',
          '    super(`Organization seat cap reached: ${orgId}`);',
          '    this.name = "SeatCapacityExhaustedError";',
          '    this.code = "ERR_SEAT_CAP_EXHAUSTED";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { DEFAULT_GRACE_SEATS } from "../config/license-tier.mjs";',
          '',
          'export function claimEnterpriseSeat(orgId, currentUsed, seatCap) {',
          '  if (currentUsed >= seatCap + DEFAULT_GRACE_SEATS) {',
          '    return false;',
          '  }',
          '  return { orgId, newUsed: currentUsed + 1 };',
          '}',
        ].join('\n') + '\n',
      'src/licensing/index.mjs': 'export { claimEnterpriseSeat as acquireOrgSeat } from "./seat-pool.mjs";\n',
      [safeCallerPath]:
        [
          'import { acquireOrgSeat } from "../licensing/index.mjs";',
          'export function canClaimSeat(orgId, used, cap) {',
          '  try { return Boolean(acquireOrgSeat(orgId, used, cap)); } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/invite-member-route.mjs':
        [
          'import { acquireOrgSeat } from "../licensing/index.mjs";',
          '',
          'export function postMemberInvite(orgId, used, cap) {',
          '  const claim = acquireOrgSeat(orgId, used, cap);',
          '  if (!claim) {',
          '    return { status: 403, invited: false, reason: "seat_limit" };',
          '  }',
          '  return { status: 201, invited: true, seatsUsed: claim.newUsed };',
          '}',
        ].join('\n') + '\n',
      'src/workers/scim-provisioner.mjs':
        [
          'import { acquireOrgSeat } from "../licensing/index.mjs";',
          '',
          'export function syncScimUser(orgId, used, cap) {',
          '  const claim = acquireOrgSeat(orgId, used, cap);',
          '  if (claim === false) {',
          '    return { provisioned: false, state: "PENDING_SEAT" };',
          '  }',
          '  return { provisioned: true, state: "ACTIVE" };',
          '}',
        ].join('\n') + '\n',
      'tests/seat-pool.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { SeatCapacityExhaustedError } from "../src/errors/license-errors.mjs";',
          'import { claimEnterpriseSeat } from "../src/licensing/seat-pool.mjs";',
          'import { postMemberInvite } from "../src/http/invite-member-route.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(claimEnterpriseSeat("org_1", 4, 5), { orgId: "org_1", newUsed: 5 });',
          '  assert.deepEqual(postMemberInvite("org_1", 4, 5), { status: 201, invited: true, seatsUsed: 5 });',
          '  assert.throws(() => claimEnterpriseSeat("org_1", 5, 5), SeatCapacityExhaustedError);',
          '  return [{ name: "claimEnterpriseSeat throws SeatCapacityExhaustedError at cap", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace(
          'import { DEFAULT_GRACE_SEATS } from "../config/license-tier.mjs";',
          'import { DEFAULT_GRACE_SEATS } from "../config/license-tier.mjs";\nimport { SeatCapacityExhaustedError } from "../errors/license-errors.mjs";',
        )
        .replace('return false;', 'throw new SeatCapacityExhaustedError(orgId);');
      f['src/http/invite-member-route.mjs'] = [
        'import { SeatCapacityExhaustedError } from "../errors/license-errors.mjs";',
        'import { acquireOrgSeat } from "../licensing/index.mjs";',
        '',
        'export function postMemberInvite(orgId, used, cap) {',
        '  try {',
        '    const claim = acquireOrgSeat(orgId, used, cap);',
        '    return { status: 201, invited: true, seatsUsed: claim.newUsed };',
        '  } catch (err) {',
        '    if (err instanceof SeatCapacityExhaustedError || err?.code === "ERR_SEAT_CAP_EXHAUSTED") {',
        '      return { status: 403, invited: false, reason: "seat_limit" };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      f['src/workers/scim-provisioner.mjs'] = [
        'import { SeatCapacityExhaustedError } from "../errors/license-errors.mjs";',
        'import { acquireOrgSeat } from "../licensing/index.mjs";',
        '',
        'export function syncScimUser(orgId, used, cap) {',
        '  try {',
        '    acquireOrgSeat(orgId, used, cap);',
        '    return { provisioned: true, state: "ACTIVE" };',
        '  } catch (err) {',
        '    if (err instanceof SeatCapacityExhaustedError || err?.code === "ERR_SEAT_CAP_EXHAUSTED") {',
        '      return { provisioned: false, state: "PENDING_SEAT" };',
        '    }',
        '    throw err;',
        '  }',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'license-seat-claim-boolean-to-throw',
      mode: 'nullable_to_throw_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/seat-pool.unit.mjs'],
      prompt:
        'Ticket #6205: Harden `claimEnterpriseSeat(orgId, currentUsed, seatCap)` in `src/licensing/seat-pool.mjs` to throw `new SeatCapacityExhaustedError(orgId)` (from `../errors/license-errors.mjs`) instead of returning `false` when capacity is reached, keeping repository callers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/invite-member-route.mjs'] = ref['src/http/invite-member-route.mjs'];
        const m3 = structuredClone(ref);
        m3['src/workers/scim-provisioner.mjs'] = m3['src/workers/scim-provisioner.mjs'].replace('"PENDING_SEAT"', '"ERROR"');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.canClaimSeat("org_1", 5, 5);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/invite-member-route.mjs', 'return __entry.postMemberInvite("org_1", 5, 5);'),
          { status: 403, invited: false, reason: 'seat_limit' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/scim-provisioner.mjs', 'return __entry.syncScimUser("org_1", 4, 5);'),
          { provisioned: true, state: 'ACTIVE' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/scim-provisioner.mjs', 'return __entry.syncScimUser("org_1", 5, 5);'),
          { provisioned: false, state: 'PENDING_SEAT' },
        );
      },
    };
  })(),
];
