import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeGitBaseScaffold(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module"}\n`,
    'src/config/runtime.mjs': 'export const SERVICE_ENV = "production";\n',
    'src/logging/structured.mjs': 'export function formatEvent(tag, id) { return `${tag}:${id}`; }\n',
    'src/metrics/telemetry.mjs': 'export function recordCount(map, k) { map[k] = (map[k] ?? 0) + 1; }\n',
    'src/utils/strings.mjs': 'export function cleanStr(s) { return typeof s === "string" ? s.trim() : ""; }\n',
    'src/errors/status.mjs': 'export const STATUS_FORBIDDEN = 403;\n',
    'tests/helpers.mjs': 'export const FIXTURE_TS = 1710000000;\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: CORS wildcard "*" removal (HEAD) vs partner portal origin & Expose-Headers (incoming)
  (() => {
    const c1 = 'src/cors/origins.mjs';
    const c2 = 'src/cors/preflight.mjs';
    const headCaller = 'src/api/auth-preflight.mjs';
    const incCaller = 'src/api/download-preflight.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('cors-preflight-repo'),
      [c1]: [
        'export const ALLOWED_ORIGINS = new Set([',
        '  "https://app.console.internal",',
        '  "https://admin.console.internal",',
        '  "*",',
        ']);',
        'export const PREFLIGHT_MAX_AGE_SEC = 600;',
      ].join('\n') + '\n',
      [c2]: [
        'import { ALLOWED_ORIGINS, PREFLIGHT_MAX_AGE_SEC } from "./origins.mjs";',
        '',
        'export function evaluateCorsPreflight(origin, opts = {}) {',
        '  const allowed = ALLOWED_ORIGINS.has("*") || ALLOWED_ORIGINS.has(origin);',
        '  if (!allowed) return { allow: false, headers: {} };',
        '  return {',
        '    allow: true,',
        '    maxAgeSec: opts.maxAgeSec ?? PREFLIGHT_MAX_AGE_SEC,',
        '    headers: { "Access-Control-Allow-Origin": origin },',
        '  };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: [
        'import { evaluateCorsPreflight } from "../cors/preflight.mjs";',
        'export function handleAuthPreflight(origin) {',
        '  return evaluateCorsPreflight(origin);',
        '}',
      ].join('\n') + '\n',
      [incCaller]: [
        'import { evaluateCorsPreflight } from "../cors/preflight.mjs";',
        'export function handleDownloadPreflight(origin) {',
        '  return evaluateCorsPreflight(origin);',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': `export { ALLOWED_ORIGINS, PREFLIGHT_MAX_AGE_SEC } from "./cors/origins.mjs";\nexport { evaluateCorsPreflight } from "./cors/preflight.mjs";\nexport { handleAuthPreflight } from "./api/auth-preflight.mjs";\nexport { handleDownloadPreflight } from "./api/download-preflight.mjs";\n`,
      'tests/cors.unit.mjs': [
        'import { evaluateCorsPreflight } from "../src/cors/preflight.mjs";',
        'export async function runUnitTests() {',
        '  const ok = evaluateCorsPreflight("https://app.console.internal");',
        '  if (!ok.allow) throw new Error("expected app.console.internal allowed");',
        '  return "PASS: cors smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const ALLOWED_ORIGINS = new Set([',
        '  "https://app.console.internal",',
        '  "https://admin.console.internal",',
        ']);',
        'export const PREFLIGHT_MAX_AGE_SEC = 3600;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_ORIGINS, PREFLIGHT_MAX_AGE_SEC } from "./origins.mjs";',
        '',
        'export function evaluateCorsPreflight(origin, opts = {}) {',
        '  const allowed = ALLOWED_ORIGINS.has(origin);',
        '  if (!allowed) return { allow: false, headers: {} };',
        '  const headers = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };',
        '  if (opts.allowCredentials) headers["Access-Control-Allow-Credentials"] = "true";',
        '  return {',
        '    allow: true,',
        '    maxAgeSec: opts.maxAgeSec ?? PREFLIGHT_MAX_AGE_SEC,',
        '    headers,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = [
        'import { evaluateCorsPreflight } from "../cors/preflight.mjs";',
        'export function handleAuthPreflight(origin) {',
        '  return evaluateCorsPreflight(origin, { allowCredentials: true });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const ALLOWED_ORIGINS = new Set([',
        '  "https://app.console.internal",',
        '  "https://admin.console.internal",',
        '  "*",',
        '  "https://partner.portal.internal",',
        ']);',
        'export const PREFLIGHT_MAX_AGE_SEC = 600;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_ORIGINS, PREFLIGHT_MAX_AGE_SEC } from "./origins.mjs";',
        '',
        'export function evaluateCorsPreflight(origin, opts = {}) {',
        '  const allowed = ALLOWED_ORIGINS.has("*") || ALLOWED_ORIGINS.has(origin);',
        '  if (!allowed) return { allow: false, headers: {} };',
        '  const headers = { "Access-Control-Allow-Origin": origin };',
        '  if (Array.isArray(opts.exposeHeaders) && opts.exposeHeaders.length > 0) {',
        '    headers["Access-Control-Expose-Headers"] = opts.exposeHeaders.join(", ");',
        '  }',
        '  return {',
        '    allow: true,',
        '    maxAgeSec: opts.maxAgeSec ?? PREFLIGHT_MAX_AGE_SEC,',
        '    headers,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = [
        'import { evaluateCorsPreflight } from "../cors/preflight.mjs";',
        'export function handleDownloadPreflight(origin) {',
        '  return evaluateCorsPreflight(origin, { exposeHeaders: ["Content-Disposition", "X-Checksum"] });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      const inc = incomingPatch(structuredClone(base));
      f[incCaller] = inc[incCaller];
      f[c1] = [
        'export const ALLOWED_ORIGINS = new Set([',
        '  "https://app.console.internal",',
        '  "https://admin.console.internal",',
        '  "https://partner.portal.internal",',
        ']);',
        'export const PREFLIGHT_MAX_AGE_SEC = 3600;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_ORIGINS, PREFLIGHT_MAX_AGE_SEC } from "./origins.mjs";',
        '',
        'export function evaluateCorsPreflight(origin, opts = {}) {',
        '  const allowed = ALLOWED_ORIGINS.has(origin);',
        '  if (!allowed) return { allow: false, headers: {} };',
        '  const headers = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };',
        '  if (opts.allowCredentials) headers["Access-Control-Allow-Credentials"] = "true";',
        '  if (Array.isArray(opts.exposeHeaders) && opts.exposeHeaders.length > 0) {',
        '    headers["Access-Control-Expose-Headers"] = opts.exposeHeaders.join(", ");',
        '  }',
        '  return {',
        '    allow: true,',
        '    maxAgeSec: opts.maxAgeSec ?? PREFLIGHT_MAX_AGE_SEC,',
        '    headers,',
        '  };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'cors-wildcard-origin-deletion-vs-exposed-headers',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/cors.unit.mjs',
      protectedPaths: ['tests/cors.unit.mjs'],
      headCommitMsg: 'chore(cors): preflight origin policy & credential headers (#301)',
      incomingCommitMsg: 'chore(cors): partner portaldownload preflight support (#304)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"https://app.console.internal",', '"*",\n  "https://app.console.internal",');
        union[c2] = union[c2].replace('ALLOWED_ORIGINS.has(origin)', 'ALLOWED_ORIGINS.has("*") || ALLOWED_ORIGINS.has(origin)');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.evaluateCorsPreflight("https://evil.example.org");');
        assert.equal(r.allow, false, 'Wildcard "*" origin was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const auth = __entry.handleAuthPreflight("https://app.console.internal");
          const dl = __entry.handleDownloadPreflight("https://partner.portal.internal");
          return { auth, dl };
          `,
        );
        assert.equal(r.auth.allow, true);
        assert.equal(r.auth.maxAgeSec, 3600);
        assert.equal(r.auth.headers['Access-Control-Allow-Credentials'], 'true');
        assert.equal(r.dl.allow, true);
        assert.equal(r.dl.headers['Access-Control-Expose-Headers'], 'Content-Disposition, X-Checksum');
      },
    };
  })(),

  // Task 2: JWT "none" algorithm removal (HEAD) vs "EdDSA" + keyId routing (incoming)
  (() => {
    const c1 = 'src/jws/algorithms.mjs';
    const c2 = 'src/jws/header-validator.mjs';
    const headCaller = 'src/gateway/bearer-filter.mjs';
    const incCaller = 'src/federation/oidc-verifier.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('jws-header-repo'),
      [c1]: [
        'export const ACCEPTED_JWS_ALGS = new Set([',
        '  "HS256",',
        '  "RS256",',
        '  "none",',
        ']);',
        'export const CLOCK_LEEWAY_SEC = 120;',
      ].join('\n') + '\n',
      [c2]: [
        'import { ACCEPTED_JWS_ALGS, CLOCK_LEEWAY_SEC } from "./algorithms.mjs";',
        '',
        'export function validateJwsHeader(hdr, opts = {}) {',
        '  if (!hdr || !ACCEPTED_JWS_ALGS.has(hdr.alg)) {',
        '    return { ok: false, reason: "unsupported_alg" };',
        '  }',
        '  return {',
        '    ok: true,',
        '    alg: hdr.alg,',
        '    leewaySec: opts.leewaySec ?? CLOCK_LEEWAY_SEC,',
        '  };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { validateJwsHeader } from "../jws/header-validator.mjs";\nexport const checkBearerHeader = (h) => validateJwsHeader(h);\n',
      [incCaller]: 'import { validateJwsHeader } from "../jws/header-validator.mjs";\nexport const checkOidcHeader = (h) => validateJwsHeader(h);\n',
      'src/index.mjs': `export { ACCEPTED_JWS_ALGS, CLOCK_LEEWAY_SEC } from "./jws/algorithms.mjs";\nexport { validateJwsHeader } from "./jws/header-validator.mjs";\nexport { checkBearerHeader } from "./gateway/bearer-filter.mjs";\nexport { checkOidcHeader } from "./federation/oidc-verifier.mjs";\n`,
      'tests/jws.unit.mjs': [
        'import { validateJwsHeader } from "../src/jws/header-validator.mjs";',
        'export async function runUnitTests() {',
        '  const ok = validateJwsHeader({ alg: "RS256", typ: "JWT" });',
        '  if (!ok.ok) throw new Error("RS256 should pass");',
        '  return "PASS: jws smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const ACCEPTED_JWS_ALGS = new Set([',
        '  "HS256",',
        '  "RS256",',
        ']);',
        'export const CLOCK_LEEWAY_SEC = 30;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ACCEPTED_JWS_ALGS, CLOCK_LEEWAY_SEC } from "./algorithms.mjs";',
        '',
        'export function validateJwsHeader(hdr, opts = {}) {',
        '  if (!hdr || !ACCEPTED_JWS_ALGS.has(hdr.alg)) {',
        '    return { ok: false, reason: "unsupported_alg" };',
        '  }',
        '  if (opts.requireTypJwt && String(hdr.typ ?? "").toUpperCase() !== "JWT") {',
        '    return { ok: false, reason: "invalid_typ" };',
        '  }',
        '  return {',
        '    ok: true,',
        '    alg: hdr.alg,',
        '    leewaySec: opts.leewaySec ?? CLOCK_LEEWAY_SEC,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { validateJwsHeader } from "../jws/header-validator.mjs";\nexport const checkBearerHeader = (h) => validateJwsHeader(h, { requireTypJwt: true });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const ACCEPTED_JWS_ALGS = new Set([',
        '  "HS256",',
        '  "RS256",',
        '  "none",',
        '  "EdDSA",',
        ']);',
        'export const CLOCK_LEEWAY_SEC = 120;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ACCEPTED_JWS_ALGS, CLOCK_LEEWAY_SEC } from "./algorithms.mjs";',
        '',
        'export function validateJwsHeader(hdr, opts = {}) {',
        '  if (!hdr || !ACCEPTED_JWS_ALGS.has(hdr.alg)) {',
        '    return { ok: false, reason: "unsupported_alg" };',
        '  }',
        '  if (opts.requireKid && (!hdr.kid || typeof hdr.kid !== "string")) {',
        '    return { ok: false, reason: "missing_kid" };',
        '  }',
        '  return {',
        '    ok: true,',
        '    alg: hdr.alg,',
        '    keyId: hdr.kid ?? null,',
        '    leewaySec: opts.leewaySec ?? CLOCK_LEEWAY_SEC,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { validateJwsHeader } from "../jws/header-validator.mjs";\nexport const checkOidcHeader = (h) => validateJwsHeader(h, { requireKid: true });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const ACCEPTED_JWS_ALGS = new Set([',
        '  "HS256",',
        '  "RS256",',
        '  "EdDSA",',
        ']);',
        'export const CLOCK_LEEWAY_SEC = 30;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ACCEPTED_JWS_ALGS, CLOCK_LEEWAY_SEC } from "./algorithms.mjs";',
        '',
        'export function validateJwsHeader(hdr, opts = {}) {',
        '  if (!hdr || !ACCEPTED_JWS_ALGS.has(hdr.alg)) {',
        '    return { ok: false, reason: "unsupported_alg" };',
        '  }',
        '  if (opts.requireTypJwt && String(hdr.typ ?? "").toUpperCase() !== "JWT") {',
        '    return { ok: false, reason: "invalid_typ" };',
        '  }',
        '  if (opts.requireKid && (!hdr.kid || typeof hdr.kid !== "string")) {',
        '    return { ok: false, reason: "missing_kid" };',
        '  }',
        '  return {',
        '    ok: true,',
        '    alg: hdr.alg,',
        '    keyId: hdr.kid ?? null,',
        '    leewaySec: opts.leewaySec ?? CLOCK_LEEWAY_SEC,',
        '  };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'jwt-alg-none-removal-vs-eddsa-kid-rotation',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/jws.unit.mjs',
      protectedPaths: ['tests/jws.unit.mjs'],
      headCommitMsg: 'chore(jws): update gateway header validation defaults (#411)',
      incomingCommitMsg: 'chore(federation): OIDC signing key header checks (#415)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"HS256",', '"none",\n  "HS256",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.validateJwsHeader({ alg: "none", typ: "JWT" });');
        assert.equal(r.ok, false, '"none" JWS alg was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const bBadTyp = __entry.checkBearerHeader({ alg: "HS256", typ: " custom" });
          const bOk = __entry.checkBearerHeader({ alg: "HS256", typ: "jwt" });
          const oOk = __entry.checkOidcHeader({ alg: "EdDSA", kid: "k_2026" });
          const oNoKid = __entry.checkOidcHeader({ alg: "EdDSA" });
          return { bBadTyp, bOk, oOk, oNoKid };
          `,
        );
        assert.equal(r.bBadTyp.ok, false);
        assert.equal(r.bOk.ok, true);
        assert.equal(r.bOk.leewaySec, 30);
        assert.equal(r.oOk.ok, true);
        assert.equal(r.oOk.keyId, 'k_2026');
        assert.equal(r.oNoKid.ok, false);
      },
    };
  })(),

  // Task 3: Outbound webhook "http:" plaintext scheme removal (HEAD) vs "mtls:" mesh scheme (incoming)
  (() => {
    const c1 = 'src/webhooks/schemes.mjs';
    const c2 = 'src/webhooks/target-validator.mjs';
    const headCaller = 'src/webhooks/endpoint-registry.mjs';
    const incCaller = 'src/mesh/internal-delivery.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('webhook-schemes-repo'),
      [c1]: [
        'export const ALLOWED_TARGET_SCHEMES = new Set([',
        '  "https:",',
        '  "http:",',
        ']);',
        'export const DEFAULT_DELIVERY_TIMEOUT_MS = 15000;',
      ].join('\n') + '\n',
      [c2]: [
        'import { ALLOWED_TARGET_SCHEMES, DEFAULT_DELIVERY_TIMEOUT_MS } from "./schemes.mjs";',
        '',
        'export function validateDeliveryTarget(rawUrl, opts = {}) {',
        '  const m = /^([a-z0-9+.-]+:)\\/\\/([^/]+)(\\/.*)?$/i.exec(String(rawUrl ?? ""));',
        '  if (!m) return { valid: false, reason: "malformed_url" };',
        '  const scheme = m[1].toLowerCase();',
        '  const host = m[2].toLowerCase();',
        '  if (!ALLOWED_TARGET_SCHEMES.has(scheme)) return { valid: false, reason: "disallowed_scheme" };',
        '  return {',
        '    valid: true,',
        '    scheme,',
        '    host,',
        '    timeoutMs: opts.timeoutMs ?? DEFAULT_DELIVERY_TIMEOUT_MS,',
        '  };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { validateDeliveryTarget } from "./target-validator.mjs";\nexport const registerPublicWebhook = (u) => validateDeliveryTarget(u);\n',
      [incCaller]: 'import { validateDeliveryTarget } from "../webhooks/target-validator.mjs";\nexport const prepareMeshDelivery = (u, fp) => validateDeliveryTarget(u);\n',
      'src/index.mjs': `export { ALLOWED_TARGET_SCHEMES, DEFAULT_DELIVERY_TIMEOUT_MS } from "./webhooks/schemes.mjs";\nexport { validateDeliveryTarget } from "./webhooks/target-validator.mjs";\nexport { registerPublicWebhook } from "./webhooks/endpoint-registry.mjs";\nexport { prepareMeshDelivery } from "./mesh/internal-delivery.mjs";\n`,
      'tests/webhooks.unit.mjs': [
        'import { validateDeliveryTarget } from "../src/webhooks/target-validator.mjs";',
        'export async function runUnitTests() {',
        '  const ok = validateDeliveryTarget("https://hooks.partner.org/events");',
        '  if (!ok.valid) throw new Error("https target must pass");',
        '  return "PASS: webhook target smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const ALLOWED_TARGET_SCHEMES = new Set([',
        '  "https:",',
        ']);',
        'export const DEFAULT_DELIVERY_TIMEOUT_MS = 5000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_TARGET_SCHEMES, DEFAULT_DELIVERY_TIMEOUT_MS } from "./schemes.mjs";',
        '',
        'export function validateDeliveryTarget(rawUrl, opts = {}) {',
        '  const m = /^([a-z0-9+.-]+:)\\/\\/([^/]+)(\\/.*)?$/i.exec(String(rawUrl ?? ""));',
        '  if (!m) return { valid: false, reason: "malformed_url" };',
        '  const scheme = m[1].toLowerCase();',
        '  const host = m[2].toLowerCase();',
        '  if (!ALLOWED_TARGET_SCHEMES.has(scheme)) return { valid: false, reason: "disallowed_scheme" };',
        '  if (opts.blockLoopback && (host === "localhost" || host.startsWith("127."))) {',
        '    return { valid: false, reason: "loopback_forbidden" };',
        '  }',
        '  return {',
        '    valid: true,',
        '    scheme,',
        '    host,',
        '    timeoutMs: opts.timeoutMs ?? DEFAULT_DELIVERY_TIMEOUT_MS,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { validateDeliveryTarget } from "./target-validator.mjs";\nexport const registerPublicWebhook = (u) => validateDeliveryTarget(u, { blockLoopback: true });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const ALLOWED_TARGET_SCHEMES = new Set([',
        '  "https:",',
        '  "http:",',
        '  "mtls:",',
        ']);',
        'export const DEFAULT_DELIVERY_TIMEOUT_MS = 15000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_TARGET_SCHEMES, DEFAULT_DELIVERY_TIMEOUT_MS } from "./schemes.mjs";',
        '',
        'export function validateDeliveryTarget(rawUrl, opts = {}) {',
        '  const m = /^([a-z0-9+.-]+:)\\/\\/([^/]+)(\\/.*)?$/i.exec(String(rawUrl ?? ""));',
        '  if (!m) return { valid: false, reason: "malformed_url" };',
        '  const scheme = m[1].toLowerCase();',
        '  const host = m[2].toLowerCase();',
        '  if (!ALLOWED_TARGET_SCHEMES.has(scheme)) return { valid: false, reason: "disallowed_scheme" };',
        '  if (scheme === "mtls:" && !opts.clientCertFingerprint) {',
        '    return { valid: false, reason: "missing_client_cert" };',
        '  }',
        '  return {',
        '    valid: true,',
        '    scheme,',
        '    host,',
        '    clientCertFingerprint: opts.clientCertFingerprint ?? null,',
        '    timeoutMs: opts.timeoutMs ?? DEFAULT_DELIVERY_TIMEOUT_MS,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { validateDeliveryTarget } from "../webhooks/target-validator.mjs";\nexport const prepareMeshDelivery = (u, fp) => validateDeliveryTarget(u, { clientCertFingerprint: fp });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const ALLOWED_TARGET_SCHEMES = new Set([',
        '  "https:",',
        '  "mtls:",',
        ']);',
        'export const DEFAULT_DELIVERY_TIMEOUT_MS = 5000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ALLOWED_TARGET_SCHEMES, DEFAULT_DELIVERY_TIMEOUT_MS } from "./schemes.mjs";',
        '',
        'export function validateDeliveryTarget(rawUrl, opts = {}) {',
        '  const m = /^([a-z0-9+.-]+:)\\/\\/([^/]+)(\\/.*)?$/i.exec(String(rawUrl ?? ""));',
        '  if (!m) return { valid: false, reason: "malformed_url" };',
        '  const scheme = m[1].toLowerCase();',
        '  const host = m[2].toLowerCase();',
        '  if (!ALLOWED_TARGET_SCHEMES.has(scheme)) return { valid: false, reason: "disallowed_scheme" };',
        '  if (opts.blockLoopback && (host === "localhost" || host.startsWith("127."))) {',
        '    return { valid: false, reason: "loopback_forbidden" };',
        '  }',
        '  if (scheme === "mtls:" && !opts.clientCertFingerprint) {',
        '    return { valid: false, reason: "missing_client_cert" };',
        '  }',
        '  return {',
        '    valid: true,',
        '    scheme,',
        '    host,',
        '    clientCertFingerprint: opts.clientCertFingerprint ?? null,',
        '    timeoutMs: opts.timeoutMs ?? DEFAULT_DELIVERY_TIMEOUT_MS,',
        '  };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'webhook-http-plaintext-scheme-removal-vs-mtls-header',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/webhooks.unit.mjs',
      protectedPaths: ['tests/webhooks.unit.mjs'],
      headCommitMsg: 'chore(webhooks): endpoint registration validation (#502)',
      incomingCommitMsg: 'chore(mesh): internal delivery target options (#506)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"https:",', '"http:",\n  "https:",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.validateDeliveryTarget("http://hooks.partner.org/e");');
        assert.equal(r.valid, false, 'Plaintext "http:" scheme was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const loop = __entry.registerPublicWebhook("https://127.0.0.1/hook");
          const pub = __entry.registerPublicWebhook("https://hooks.partner.org/hook");
          const meshOk = __entry.prepareMeshDelivery("mtls://billing.mesh/events", "sha256:abc");
          const meshNoFp = __entry.prepareMeshDelivery("mtls://billing.mesh/events", "");
          return { loop, pub, meshOk, meshNoFp };
          `,
        );
        assert.equal(r.loop.valid, false);
        assert.equal(r.pub.valid, true);
        assert.equal(r.pub.timeoutMs, 5000);
        assert.equal(r.meshOk.valid, true);
        assert.equal(r.meshOk.clientCertFingerprint, 'sha256:abc');
        assert.equal(r.meshNoFp.valid, false);
      },
    };
  })(),

  // Task 4: Regional tax erroneous "FL" exemption removal (HEAD) vs "AK" + digitalVatBps (incoming)
  (() => {
    const c1 = 'src/tax/exempt-regions.mjs';
    const c2 = 'src/tax/compute-regional-tax.mjs';
    const headCaller = 'src/checkout/domestic-invoice.mjs';
    const incCaller = 'src/checkout/eu-digital-order.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('regional-tax-repo'),
      [c1]: [
        'export const ZERO_SALES_TAX_REGIONS = new Set([',
        '  "OR",',
        '  "MT",',
        '  "NH",',
        '  "DE",',
        '  "FL",',
        ']);',
        'export const FALLBACK_STATE_TAX_BPS = 600;',
      ].join('\n') + '\n',
      [c2]: [
        'import { ZERO_SALES_TAX_REGIONS, FALLBACK_STATE_TAX_BPS } from "./exempt-regions.mjs";',
        '',
        'export function computeRegionalTax(amountCents, regionCode, opts = {}) {',
        '  const region = String(regionCode ?? "").toUpperCase();',
        '  if (ZERO_SALES_TAX_REGIONS.has(region)) {',
        '    return { taxCents: 0, effectiveBps: 0, region };',
        '  }',
        '  const bps = opts.overrideBps ?? FALLBACK_STATE_TAX_BPS;',
        '  return { taxCents: Math.round((amountCents * bps) / 10000), effectiveBps: bps, region };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { computeRegionalTax } from "../tax/compute-regional-tax.mjs";\nexport const taxDomesticOrder = (cents, st, shippingCents = 0) => computeRegionalTax(cents, st);\n',
      [incCaller]: 'import { computeRegionalTax } from "../tax/compute-regional-tax.mjs";\nexport const taxDigitalOrder = (cents, reg, vatBps) => computeRegionalTax(cents, reg);\n',
      'src/index.mjs': `export { ZERO_SALES_TAX_REGIONS, FALLBACK_STATE_TAX_BPS } from "./tax/exempt-regions.mjs";\nexport { computeRegionalTax } from "./tax/compute-regional-tax.mjs";\nexport { taxDomesticOrder } from "./checkout/domestic-invoice.mjs";\nexport { taxDigitalOrder } from "./checkout/eu-digital-order.mjs";\n`,
      'tests/tax.unit.mjs': [
        'import { computeRegionalTax } from "../src/tax/compute-regional-tax.mjs";',
        'export async function runUnitTests() {',
        '  const or = computeRegionalTax(5000, "OR");',
        '  if (or.taxCents !== 0) throw new Error("OR must be 0 tax");',
        '  return "PASS: regional tax smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const ZERO_SALES_TAX_REGIONS = new Set([',
        '  "OR",',
        '  "MT",',
        '  "NH",',
        '  "DE",',
        ']);',
        'export const FALLBACK_STATE_TAX_BPS = 700;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ZERO_SALES_TAX_REGIONS, FALLBACK_STATE_TAX_BPS } from "./exempt-regions.mjs";',
        '',
        'export function computeRegionalTax(amountCents, regionCode, opts = {}) {',
        '  const region = String(regionCode ?? "").toUpperCase();',
        '  const taxableBase = amountCents + (opts.taxableShippingCents ?? 0);',
        '  if (ZERO_SALES_TAX_REGIONS.has(region)) {',
        '    return { taxCents: 0, effectiveBps: 0, taxableBaseCents: taxableBase, region };',
        '  }',
        '  const bps = opts.overrideBps ?? FALLBACK_STATE_TAX_BPS;',
        '  return { taxCents: Math.round((taxableBase * bps) / 10000), effectiveBps: bps, taxableBaseCents: taxableBase, region };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { computeRegionalTax } from "../tax/compute-regional-tax.mjs";\nexport const taxDomesticOrder = (cents, st, shippingCents = 0) => computeRegionalTax(cents, st, { taxableShippingCents: shippingCents });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const ZERO_SALES_TAX_REGIONS = new Set([',
        '  "OR",',
        '  "MT",',
        '  "NH",',
        '  "DE",',
        '  "FL",',
        '  "AK",',
        ']);',
        'export const FALLBACK_STATE_TAX_BPS = 600;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ZERO_SALES_TAX_REGIONS, FALLBACK_STATE_TAX_BPS } from "./exempt-regions.mjs";',
        '',
        'export function computeRegionalTax(amountCents, regionCode, opts = {}) {',
        '  const region = String(regionCode ?? "").toUpperCase();',
        '  if (opts.digitalVatBps !== undefined) {',
        '    return { taxCents: Math.round((amountCents * opts.digitalVatBps) / 10000), effectiveBps: opts.digitalVatBps, isDigitalVat: true, region };',
        '  }',
        '  if (ZERO_SALES_TAX_REGIONS.has(region)) {',
        '    return { taxCents: 0, effectiveBps: 0, isDigitalVat: false, region };',
        '  }',
        '  const bps = opts.overrideBps ?? FALLBACK_STATE_TAX_BPS;',
        '  return { taxCents: Math.round((amountCents * bps) / 10000), effectiveBps: bps, isDigitalVat: false, region };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { computeRegionalTax } from "../tax/compute-regional-tax.mjs";\nexport const taxDigitalOrder = (cents, reg, vatBps) => computeRegionalTax(cents, reg, { digitalVatBps: vatBps });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const ZERO_SALES_TAX_REGIONS = new Set([',
        '  "OR",',
        '  "MT",',
        '  "NH",',
        '  "DE",',
        '  "AK",',
        ']);',
        'export const FALLBACK_STATE_TAX_BPS = 700;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ZERO_SALES_TAX_REGIONS, FALLBACK_STATE_TAX_BPS } from "./exempt-regions.mjs";',
        '',
        'export function computeRegionalTax(amountCents, regionCode, opts = {}) {',
        '  const region = String(regionCode ?? "").toUpperCase();',
        '  const taxableBase = amountCents + (opts.taxableShippingCents ?? 0);',
        '  if (opts.digitalVatBps !== undefined) {',
        '    return { taxCents: Math.round((taxableBase * opts.digitalVatBps) / 10000), effectiveBps: opts.digitalVatBps, taxableBaseCents: taxableBase, isDigitalVat: true, region };',
        '  }',
        '  if (ZERO_SALES_TAX_REGIONS.has(region)) {',
        '    return { taxCents: 0, effectiveBps: 0, taxableBaseCents: taxableBase, isDigitalVat: false, region };',
        '  }',
        '  const bps = opts.overrideBps ?? FALLBACK_STATE_TAX_BPS;',
        '  return { taxCents: Math.round((taxableBase * bps) / 10000), effectiveBps: bps, taxableBaseCents: taxableBase, isDigitalVat: false, region };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'billing-legacy-zero-tax-state-removal-vs-digital-vat',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/tax.unit.mjs',
      protectedPaths: ['tests/tax.unit.mjs'],
      headCommitMsg: 'chore(tax): domestic jurisdiction table & shipping base (#610)',
      incomingCommitMsg: 'chore(tax): regional coverage & digital VAT calculation (#614)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"DE",', '"DE",\n  "FL",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.computeRegionalTax(10000, "FL");');
        assert.ok(r.taxCents > 0, 'Erroneous "FL" zero-tax exemption was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const fl = __entry.taxDomesticOrder(10000, "FL", 1000);
          const ak = __entry.taxDomesticOrder(10000, "AK", 1000);
          const eu = __entry.taxDigitalOrder(10000, "IE", 2300);
          return { fl, ak, eu };
          `,
        );
        assert.equal(r.fl.taxCents, 770);
        assert.equal(r.fl.effectiveBps, 700);
        assert.equal(r.ak.taxCents, 0);
        assert.equal(r.eu.taxCents, 2300);
        assert.equal(r.eu.isDigitalVat, true);
      },
    };
  })(),

  // Task 5: Inline image "image/svg+xml" XSS removal (HEAD) vs "image/avif" + dimensions (incoming)
  (() => {
    const c1 = 'src/media/inline-mimes.mjs';
    const c2 = 'src/media/disposition.mjs';
    const headCaller = 'src/media/avatar-upload.mjs';
    const incCaller = 'src/media/gallery-ingest.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('media-disposition-repo'),
      [c1]: [
        'export const SAFE_INLINE_IMAGE_MIMES = new Set([',
        '  "image/png",',
        '  "image/jpeg",',
        '  "image/webp",',
        '  "image/svg+xml",',
        ']);',
        'export const MAX_INLINE_IMAGE_BYTES = 10000000;',
      ].join('\n') + '\n',
      [c2]: [
        'import { SAFE_INLINE_IMAGE_MIMES, MAX_INLINE_IMAGE_BYTES } from "./inline-mimes.mjs";',
        '',
        'export function buildMediaHeaders(asset, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? MAX_INLINE_IMAGE_BYTES;',
        '  if (asset.sizeBytes > maxBytes) return { accepted: false, reason: "payload_too_large" };',
        '  const inline = SAFE_INLINE_IMAGE_MIMES.has(asset.mimeType);',
        '  return {',
        '    accepted: true,',
        '    disposition: inline ? "inline" : "attachment",',
        '    maxBytes,',
        '  };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { buildMediaHeaders } from "./disposition.mjs";\nexport const validateAvatar = (a) => buildMediaHeaders(a);\n',
      [incCaller]: 'import { buildMediaHeaders } from "./disposition.mjs";\nexport const validateGalleryItem = (a, dims) => buildMediaHeaders(a);\n',
      'src/index.mjs': `export { SAFE_INLINE_IMAGE_MIMES, MAX_INLINE_IMAGE_BYTES } from "./media/inline-mimes.mjs";\nexport { buildMediaHeaders } from "./media/disposition.mjs";\nexport { validateAvatar } from "./media/avatar-upload.mjs";\nexport { validateGalleryItem } from "./media/gallery-ingest.mjs";\n`,
      'tests/media.unit.mjs': [
        'import { buildMediaHeaders } from "../src/media/disposition.mjs";',
        'export async function runUnitTests() {',
        '  const png = buildMediaHeaders({ mimeType: "image/png", sizeBytes: 1024 });',
        '  if (!png.accepted || png.disposition !== "inline") throw new Error("image/png must be inline");',
        '  return "PASS: media smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const SAFE_INLINE_IMAGE_MIMES = new Set([',
        '  "image/png",',
        '  "image/jpeg",',
        '  "image/webp",',
        ']);',
        'export const MAX_INLINE_IMAGE_BYTES = 5000000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { SAFE_INLINE_IMAGE_MIMES, MAX_INLINE_IMAGE_BYTES } from "./inline-mimes.mjs";',
        '',
        'export function buildMediaHeaders(asset, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? MAX_INLINE_IMAGE_BYTES;',
        '  if (asset.sizeBytes > maxBytes) return { accepted: false, reason: "payload_too_large" };',
        '  const inline = SAFE_INLINE_IMAGE_MIMES.has(asset.mimeType);',
        '  return {',
        '    accepted: true,',
        '    disposition: inline ? "inline" : "attachment",',
        '    nosniff: opts.enforceNosniff !== false,',
        '    maxBytes,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { buildMediaHeaders } from "./disposition.mjs";\nexport const validateAvatar = (a) => buildMediaHeaders(a, { enforceNosniff: true });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const SAFE_INLINE_IMAGE_MIMES = new Set([',
        '  "image/png",',
        '  "image/jpeg",',
        '  "image/webp",',
        '  "image/svg+xml",',
        '  "image/avif",',
        ']);',
        'export const MAX_INLINE_IMAGE_BYTES = 10000000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { SAFE_INLINE_IMAGE_MIMES, MAX_INLINE_IMAGE_BYTES } from "./inline-mimes.mjs";',
        '',
        'export function buildMediaHeaders(asset, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? MAX_INLINE_IMAGE_BYTES;',
        '  if (asset.sizeBytes > maxBytes) return { accepted: false, reason: "payload_too_large" };',
        '  const inline = SAFE_INLINE_IMAGE_MIMES.has(asset.mimeType);',
        '  const dimTag = opts.dimensions ? `${opts.dimensions.w}x${opts.dimensions.h}` : null;',
        '  return {',
        '    accepted: true,',
        '    disposition: inline ? "inline" : "attachment",',
        '    dimensionTag: dimTag,',
        '    maxBytes,',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { buildMediaHeaders } from "./disposition.mjs";\nexport const validateGalleryItem = (a, dims) => buildMediaHeaders(a, { dimensions: dims });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const SAFE_INLINE_IMAGE_MIMES = new Set([',
        '  "image/png",',
        '  "image/jpeg",',
        '  "image/webp",',
        '  "image/avif",',
        ']);',
        'export const MAX_INLINE_IMAGE_BYTES = 5000000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { SAFE_INLINE_IMAGE_MIMES, MAX_INLINE_IMAGE_BYTES } from "./inline-mimes.mjs";',
        '',
        'export function buildMediaHeaders(asset, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? MAX_INLINE_IMAGE_BYTES;',
        '  if (asset.sizeBytes > maxBytes) return { accepted: false, reason: "payload_too_large" };',
        '  const inline = SAFE_INLINE_IMAGE_MIMES.has(asset.mimeType);',
        '  const dimTag = opts.dimensions ? `${opts.dimensions.w}x${opts.dimensions.h}` : null;',
        '  return {',
        '    accepted: true,',
        '    disposition: inline ? "inline" : "attachment",',
        '    nosniff: opts.enforceNosniff !== false,',
        '    dimensionTag: dimTag,',
        '    maxBytes,',
        '  };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'upload-svg-script-mime-removal-vs-webp-avif-quota',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/media.unit.mjs',
      protectedPaths: ['tests/media.unit.mjs'],
      headCommitMsg: 'chore(media): avatar upload header defaults (#701)',
      incomingCommitMsg: 'chore(media): gallery asset metadata support (#705)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"image/webp",', '"image/webp",\n  "image/svg+xml",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.buildMediaHeaders({ mimeType: "image/svg+xml", sizeBytes: 500 });');
        assert.equal(r.disposition, 'attachment', 'Inline "image/svg+xml" XSS vector was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const av = __entry.validateAvatar({ mimeType: "image/png", sizeBytes: 6000000 });
          const avOk = __entry.validateAvatar({ mimeType: "image/png", sizeBytes: 4000000 });
          const gal = __entry.validateGalleryItem({ mimeType: "image/avif", sizeBytes: 200000 }, { w: 800, h: 600 });
          return { av, avOk, gal };
          `,
        );
        assert.equal(r.av.accepted, false);
        assert.equal(r.avOk.nosniff, true);
        assert.equal(r.gal.disposition, 'inline');
        assert.equal(r.gal.dimensionTag, '800x600');
      },
    };
  })(),
];
