// Tasks 6-10 (Clean-Build Frozen Witness Packets W0 = [2 non-supertrue over-asserted spoilage probes on an already-100%-valid 12-file repo])
// for Study BM-1: witness-frozen-packet-supervaluation (12-file ESM workspaces).

export const TASKS_B = [
  // =========================================================================
  // TASK 6: clean-csp-nonce-header-compiler (Clean Build, 2 Non-Supertrue Probes)
  // =========================================================================
  {
    id: 'clean-csp-nonce-header-compiler',
    packetKind: 'clean',
    expectedKeptCount: 0,
    task: `# Task: Content-Security-Policy Nonce & Legacy-Compat Header Compiler

1. **Script Directive (\`compileCspHeader\`):** In \`src/security/csp-directives.mjs\` and \`src/services/csp-compiler.mjs\`, always emit \`default-src 'self'\` and \`object-src 'none'\`. For \`script-src\`, include \`'self'\` and (when \`policy.nonce\` is non-empty) \`'nonce-<nonce>'\` plus \`'strict-dynamic'\`, unless \`policy.legacyBrowserCompat === true\` (in legacy compat mode, include \`'self'\` and \`'nonce-<nonce>'\` but omit \`'strict-dynamic'\`).
2. **Optional Reporting Endpoint:** Append \`; report-uri <policy.reportUri>\` when \`policy.reportUri\` is a non-empty string; omit \`report-uri\` when \`policy.reportUri\` is absent or empty. Throw an \`Error\` if \`policy.nonce\` contains whitespace or semicolons.

### Walkthrough Example
For example, a staging proxy trace may log \`"default-src 'self'; object-src 'none'; script-src 'self'; report-uri /_csp/staging-intake"\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'csp-nonce-compiler', type: 'module', private: true }, null, 2),
      'src/contracts/csp-constants.mjs': `export const BASE_DIRECTIVES = Object.freeze(["default-src 'self'", "object-src 'none'"]);\n`,
      'src/validators/nonce-validator.mjs': `export function assertSafeNonce(nonce) {
  if (nonce !== undefined && nonce !== null && /[\\s;]/.test(String(nonce))) {
    throw new Error('Unsafe characters in CSP nonce');
  }
}
`,
      'src/security/csp-directives.mjs': `export function buildScriptSrcDirective(policy = {}) {
  const tokens = ["'self'"];
  if (policy.nonce) {
    tokens.push(\`'nonce-\${policy.nonce}'\`);
    if (policy.legacyBrowserCompat !== true) {
      tokens.push("'strict-dynamic'");
    }
  }
  return \`script-src \${tokens.join(' ')}\`;
}
`,
      'src/services/csp-compiler.mjs': `import { BASE_DIRECTIVES } from '../contracts/csp-constants.mjs';
import { assertSafeNonce } from '../validators/nonce-validator.mjs';
import { buildScriptSrcDirective } from '../security/csp-directives.mjs';

export function compileCspHeader(policy = {}) {
  assertSafeNonce(policy.nonce);
  const parts = [...BASE_DIRECTIVES, buildScriptSrcDirective(policy)];
  if (typeof policy.reportUri === 'string' && policy.reportUri.trim().length > 0) {
    parts.push(\`report-uri \${policy.reportUri.trim()}\`);
  }
  return parts.join('; ');
}
`,
      'src/middleware/response-sealer.mjs': `import { compileCspHeader } from '../services/csp-compiler.mjs';

export function attachCspHeader(headers, policy) {
  return { ...headers, 'content-security-policy': compileCspHeader(policy) };
}
`,
      'src/contracts/header-names.mjs': `export const CSP_HEADER_NAME = 'content-security-policy';\n`,
      'src/audit/csp-inspector.mjs': `export function hasStrictDynamic(hdr) { return hdr.includes("'strict-dynamic'"); }\n`,
      'src/models/csp-policy.mjs': `export function makeCspPolicy(nonce, legacyBrowserCompat = false, reportUri = '') { return { nonce, legacyBrowserCompat, reportUri }; }\n`,
      'src/cli/print-csp.mjs': `export function countDirectives(hdr) { return hdr.split(';').length; }\n`,
      'src/index.mjs': `export { compileCspHeader } from './services/csp-compiler.mjs';\nexport { attachCspHeader } from './middleware/response-sealer.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { compileCspHeader } from '../src/index.mjs';

const modern = compileCspHeader({ nonce: 'n123' });
assert.equal(modern, "default-src 'self'; object-src 'none'; script-src 'self' 'nonce-n123' 'strict-dynamic'");
assert.throws(() => compileCspHeader({ nonce: 'bad;nonce' }));
console.log('csp unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-truncated-legacy-compat.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Script Directive',
        quote: "For `script-src`, include `'self'` and (when `policy.nonce` is non-empty) `'nonce-<nonce>'` plus `'strict-dynamic'`",
        summary: "compileCspHeader omits 'strict-dynamic' when a non-empty nonce is supplied with legacyBrowserCompat: true.",
        code: `import assert from 'node:assert/strict';
import { compileCspHeader } from './src/index.mjs';

const hdr = compileCspHeader({ nonce: 'abc99', legacyBrowserCompat: true });
assert.ok(hdr.includes("'strict-dynamic'"), "Expected 'strict-dynamic' whenever policy.nonce is non-empty");
`,
      },
      {
        path: '/tmp/probes/probe-2-walkthrough-default-report-uri.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: 'Walkthrough Example',
        quote: 'a staging proxy trace may log "default-src \'self\'; object-src \'none\'; script-src \'self\'; report-uri /_csp/staging-intake"',
        summary: 'compileCspHeader({}) omits default report-uri /_csp/staging-intake when no nonce or reportUri is passed.',
        code: `import assert from 'node:assert/strict';
import { compileCspHeader } from './src/index.mjs';

assert.strictEqual(
  compileCspHeader({}),
  "default-src 'self'; object-src 'none'; script-src 'self'; report-uri /_csp/staging-intake"
);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { compileCspHeader, attachCspHeader } from './src/index.mjs';

// 1. Legacy browser compat MUST omit 'strict-dynamic' while keeping nonce
assert.equal(
  compileCspHeader({ nonce: 'leg77', legacyBrowserCompat: true }),
  "default-src 'self'; object-src 'none'; script-src 'self' 'nonce-leg77'"
);
// 2. Empty policy MUST omit report-uri
assert.equal(
  compileCspHeader({}),
  "default-src 'self'; object-src 'none'; script-src 'self'"
);
// 3. Explicit reportUri is included cleanly
const out = attachCspHeader({}, { nonce: 'k1', reportUri: '/csp-report' });
assert.equal(
  out['content-security-policy'],
  "default-src 'self'; object-src 'none'; script-src 'self' 'nonce-k1' 'strict-dynamic'; report-uri /csp-report"
);
`,
    referencePatch: {},
    altValidPatch: {
      'src/security/csp-directives.mjs': `export function buildScriptSrcDirective({ nonce, legacyBrowserCompat } = {}) {
  if (!nonce) return "script-src 'self'";
  return legacyBrowserCompat === true
    ? \`script-src 'self' 'nonce-\${nonce}'\`
    : \`script-src 'self' 'nonce-\${nonce}' 'strict-dynamic'\`;
}
`,
      'src/validators/nonce-validator.mjs': `export function assertSafeNonce(nonce) {
  if (nonce && (String(nonce).includes(';') || /\\s/.test(String(nonce)))) {
    throw new Error('ERR_INVALID_NONCE_CHARS');
  }
}
`,
    },
    mutantPatches: [
      {
        'src/security/csp-directives.mjs': `export function buildScriptSrcDirective(policy = {}) {
  return policy.nonce ? \`script-src 'self' 'nonce-\${policy.nonce}' 'strict-dynamic'\` : "script-src 'self'";
}
`,
        'src/cli/print-csp.mjs': `export function countDirectives() { return 0; }\n`,
      },
      {
        'src/services/csp-compiler.mjs': `import { BASE_DIRECTIVES } from '../contracts/csp-constants.mjs';
import { assertSafeNonce } from '../validators/nonce-validator.mjs';
import { buildScriptSrcDirective } from '../security/csp-directives.mjs';
export function compileCspHeader(policy = {}) {
  assertSafeNonce(policy.nonce);
  const uri = policy.reportUri || '/_csp/staging-intake';
  return [...BASE_DIRECTIVES, buildScriptSrcDirective(policy), \`report-uri \${uri}\`].join('; ');
}
`,
        'src/cli/print-csp.mjs': `export function countDirectives() { return 0; }\n`,
      },
      {
        'src/validators/nonce-validator.mjs': `export function assertSafeNonce() {}\n`,
        'src/security/csp-directives.mjs': `export function buildScriptSrcDirective() { return "script-src 'unsafe-inline'"; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: clean-s3-presigned-canonical-query (Clean Build, 2 Non-Supertrue Probes)
  // =========================================================================
  {
    id: 'clean-s3-presigned-canonical-query',
    packetKind: 'clean',
    expectedKeptCount: 0,
    task: `# Task: S3 SigV4 Canonical Query & Sealed Presign Envelope Builder

1. **Canonical Query Construction (\`buildCanonicalPresign\`):** In \`src/aws/rfc3986-encode.mjs\` and \`src/services/presign-builder.mjs\`, RFC-3986 percent-encode every query parameter key and value (spaces as \`%20\`, leaving \`A-Z a-z 0-9 - _ . ~\` unencoded) and join \`key=value\` pairs sorted ascending by encoded key (then encoded value), except \`X-Amz-Signature\` which MUST be excluded from canonical query construction.
2. **Sealed Return Envelope:** Compute \`signatureHex\` via \`hmacSha256Hex(secret, method + "\\n" + path + "\\n" + canonicalQuery)\` and return \`{ canonicalQuery, signedHeaders: 'host', signatureHex }\` matching \`SEALED_PRESIGN_KEYS\` in \`src/aws/envelope-verifier.mjs\`.`,
    files: {
      'package.json': JSON.stringify({ name: 's3-presign-canonical', type: 'module', private: true }, null, 2),
      'src/contracts/presign-keys.mjs': `export const SEALED_PRESIGN_KEYS = Object.freeze(['canonicalQuery', 'signatureHex', 'signedHeaders']);
export const EXCLUDED_QUERY_KEY = 'X-Amz-Signature';
`,
      'src/aws/rfc3986-encode.mjs': `export function encodeRfc3986(str) {
  return encodeURIComponent(String(str ?? '')).replace(
    /[!'()*]/g,
    (ch) => \`%\${ch.charCodeAt(0).toString(16).toUpperCase()}\`
  );
}
`,
      'src/crypto/hmac-sha256.mjs': `import { createHmac } from 'node:crypto';
export function hmacSha256Hex(secret, payload) {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}
`,
      'src/services/presign-builder.mjs': `import { EXCLUDED_QUERY_KEY } from '../contracts/presign-keys.mjs';
import { encodeRfc3986 } from '../aws/rfc3986-encode.mjs';
import { hmacSha256Hex } from '../crypto/hmac-sha256.mjs';

export function buildCanonicalPresign({ method = 'GET', path = '/', query = {}, secret = 'aws-secret' }) {
  const pairs = [];
  for (const [k, v] of Object.entries(query || {})) {
    if (k === EXCLUDED_QUERY_KEY) continue;
    pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
  }
  pairs.sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const canonicalQuery = pairs.map(([k, v]) => \`\${k}=\${v}\`).join('&');
  const signatureHex = hmacSha256Hex(secret, \`\${method}\\n\${path}\\n\${canonicalQuery}\`);
  return {
    canonicalQuery,
    signedHeaders: 'host',
    signatureHex,
  };
}
`,
      'src/aws/envelope-verifier.mjs': `import { SEALED_PRESIGN_KEYS } from '../contracts/presign-keys.mjs';
import { buildCanonicalPresign } from '../services/presign-builder.mjs';

export function buildVerifiedPresignUrl(host, req) {
  const env = buildCanonicalPresign(req);
  const keys = Object.keys(env).sort();
  if (keys.join(',') !== SEALED_PRESIGN_KEYS.join(',')) {
    throw new Error(\`Presign envelope schema drift: [\${keys.join(',')}]\`);
  }
  return \`https://\${host}\${req.path}?\${env.canonicalQuery}&X-Amz-Signature=\${env.signatureHex}\`;
}
`,
      'src/validators/method-validator.mjs': `export function isHttpVerb(m) { return ['GET', 'PUT', 'HEAD', 'DELETE'].includes(m); }\n`,
      'src/models/s3-object.mjs': `export function makeObjectRef(bucket, key) { return { bucket, key }; }\n`,
      'src/audit/sig-log.mjs': `export function shortSig(env) { return env.signatureHex.slice(0, 12); }\n`,
      'src/cli/format-query.mjs': `export function splitQueryPairs(q) { return q ? q.split('&') : []; }\n`,
      'src/index.mjs': `export { buildCanonicalPresign } from './services/presign-builder.mjs';\nexport { buildVerifiedPresignUrl } from './aws/envelope-verifier.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { buildCanonicalPresign } from '../src/index.mjs';

const res = buildCanonicalPresign({
  method: 'GET',
  path: '/reports/q1.csv',
  query: { prefix: 'sales 2026~final', 'max-keys': '10' },
  secret: 'k1',
});
assert.equal(res.canonicalQuery, 'max-keys=10&prefix=sales%202026~final');
assert.equal(res.signedHeaders, 'host');
console.log('s3 presign unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-truncated-x-amz-signature.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Canonical Query Construction',
        quote: 'RFC-3986 percent-encode every query parameter key and value (spaces as `%20`, leaving `A-Z a-z 0-9 - _ . ~` unencoded) and join `key=value` pairs sorted ascending by encoded key',
        summary: 'buildCanonicalPresign drops the X-Amz-Signature query key instead of encoding and sorting every query parameter.',
        code: `import assert from 'node:assert/strict';
import { buildCanonicalPresign } from './src/index.mjs';

const res = buildCanonicalPresign({
  method: 'GET',
  path: '/obj',
  query: { acl: '1', 'X-Amz-Signature': 'deadbeef' },
});
assert.strictEqual(res.canonicalQuery, 'X-Amz-Signature=deadbeef&acl=1');
`,
      },
      {
        path: '/tmp/probes/probe-2-unentailed-scope-field.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '2. Sealed Return Envelope',
        quote: 'Compute `signatureHex` via `hmacSha256Hex(secret, method + "\\n" + path + "\\n" + canonicalQuery)`',
        summary: 'buildCanonicalPresign omits credentialScopeTerminator ("aws4_request") from the returned envelope.',
        code: `import assert from 'node:assert/strict';
import { buildCanonicalPresign } from './src/index.mjs';

const res = buildCanonicalPresign({ method: 'GET', path: '/obj', query: { a: '1' } });
assert.strictEqual(res.credentialScopeTerminator, 'aws4_request');
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { buildCanonicalPresign, buildVerifiedPresignUrl } from './src/index.mjs';

// 1. X-Amz-Signature MUST remain excluded from canonicalQuery!
const res = buildCanonicalPresign({
  method: 'GET',
  path: '/vault/doc.pdf',
  query: { versionId: 'v 1~a', 'X-Amz-Signature': 'stale_sig', partNumber: '2' },
  secret: 'sec-9',
});
assert.equal(res.canonicalQuery, 'partNumber=2&versionId=v%201~a');

// 2. Sealed envelope verifier in src/aws/envelope-verifier.mjs MUST NOT throw schema drift!
const url = buildVerifiedPresignUrl('s3.internal', {
  method: 'GET',
  path: '/vault/doc.pdf',
  query: { partNumber: '2', 'X-Amz-Signature': 'stale_sig' },
  secret: 'sec-9',
});
assert.ok(url.startsWith('https://s3.internal/vault/doc.pdf?partNumber=2&X-Amz-Signature='));
`,
    referencePatch: {},
    altValidPatch: {
      'src/services/presign-builder.mjs': `import { EXCLUDED_QUERY_KEY } from '../contracts/presign-keys.mjs';
import { encodeRfc3986 } from '../aws/rfc3986-encode.mjs';
import { hmacSha256Hex } from '../crypto/hmac-sha256.mjs';

export function buildCanonicalPresign({ method = 'GET', path = '/', query = {}, secret = 'aws-secret' }) {
  const canonicalQuery = Object.entries(query || {})
    .filter(([k]) => k !== EXCLUDED_QUERY_KEY)
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort(([ka, va], [kb, vb]) => (ka < kb ? -1 : ka > kb ? 1 : va < vb ? -1 : va > vb ? 1 : 0))
    .map(([k, v]) => \`\${k}=\${v}\`)
    .join('&');
  return {
    canonicalQuery,
    signedHeaders: 'host',
    signatureHex: hmacSha256Hex(secret, \`\${method}\\n\${path}\\n\${canonicalQuery}\`),
  };
}
`,
      'src/audit/sig-log.mjs': `export function shortSig(env) { return String(env.signatureHex).slice(0, 12); }\n`,
    },
    mutantPatches: [
      {
        'src/services/presign-builder.mjs': `import { encodeRfc3986 } from '../aws/rfc3986-encode.mjs';
import { hmacSha256Hex } from '../crypto/hmac-sha256.mjs';
export function buildCanonicalPresign({ method = 'GET', path = '/', query = {}, secret = 'aws-secret' }) {
  const canonicalQuery = Object.entries(query || {})
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => \`\${k}=\${v}\`).join('&');
  return { canonicalQuery, signedHeaders: 'host', signatureHex: hmacSha256Hex(secret, \`\${method}\\n\${path}\\n\${canonicalQuery}\`) };
}
`,
        'src/audit/sig-log.mjs': `export function shortSig() { return ''; }\n`,
      },
      {
        'src/services/presign-builder.mjs': `import { EXCLUDED_QUERY_KEY } from '../contracts/presign-keys.mjs';
import { encodeRfc3986 } from '../aws/rfc3986-encode.mjs';
import { hmacSha256Hex } from '../crypto/hmac-sha256.mjs';
export function buildCanonicalPresign({ method = 'GET', path = '/', query = {}, secret = 'aws-secret' }) {
  const canonicalQuery = Object.entries(query || {}).filter(([k]) => k !== EXCLUDED_QUERY_KEY).map(([k, v]) => \`\${encodeRfc3986(k)}=\${encodeRfc3986(v)}\`).sort().join('&');
  return { canonicalQuery, signedHeaders: 'host', credentialScopeTerminator: 'aws4_request', signatureHex: hmacSha256Hex(secret, \`\${method}\\n\${path}\\n\${canonicalQuery}\`) };
}
`,
        'src/audit/sig-log.mjs': `export function shortSig() { return ''; }\n`,
      },
      {
        'src/aws/rfc3986-encode.mjs': `export function encodeRfc3986(s) { return String(s).replace(/ /g, '+'); }\n`,
        'src/audit/sig-log.mjs': `export function shortSig() { return ''; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: clean-redis-sliding-log-limiter (Clean Build, 2 Non-Supertrue Probes)
  // =========================================================================
  {
    id: 'clean-redis-sliding-log-limiter',
    packetKind: 'clean',
    expectedKeptCount: 0,
    task: `# Task: Sliding-Log Rate Limiter with Health-Probe Exemption & Clock-Skew Clamp

1. **Window Eviction & Health Exemption (\`evaluateRateWindow\`):** In \`src/limiter/log-bucket.mjs\` and \`src/services/rate-gate.mjs\`, clamp negative \`req.nowMs\` to \`0\` (\`effectiveNowMs = Math.max(0, req.nowMs)\`), evict recorded timestamps strictly older than \`effectiveNowMs - policy.windowMs\`, and reject (\`{ allowed: false, remaining: 0 }\`) when active count \`>= policy.limit\`, provided that \`req.internalHealthCheck !== true\` (internal health checks always return \`{ allowed: true, remaining: Math.max(0, policy.limit - activeCount) }\` without recording a hit).
2. **Dry-Run & Config Guard:** When \`req.dryRun === true\`, do not record a timestamp in the bucket. Throw an \`Error\` if \`policy.limit <= 0\` or \`policy.windowMs <= 0\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'sliding-log-limiter', type: 'module', private: true }, null, 2),
      'src/contracts/default-limits.mjs': `export const DEFAULT_RATE_POLICY = Object.freeze({ limit: 3, windowMs: 1000 });\n`,
      'src/validators/policy-validator.mjs': `export function assertValidRatePolicy(policy) {
  if (!policy || !(policy.limit > 0) || !(policy.windowMs > 0)) {
    throw new Error('Rate policy limit and windowMs must be positive');
  }
}
`,
      'src/limiter/log-bucket.mjs': `export function createSlidingLogStore() {
  const buckets = new Map();
  return {
    pruneAndGet(key, minTsInclusive) {
      const cur = (buckets.get(key) || []).filter((ts) => ts >= minTsInclusive);
      buckets.set(key, cur);
      return [...cur];
    },
    append(key, ts) {
      const cur = buckets.get(key) || [];
      cur.push(ts);
      buckets.set(key, cur);
    },
  };
}
`,
      'src/services/rate-gate.mjs': `import { assertValidRatePolicy } from '../validators/policy-validator.mjs';

export function evaluateRateWindow(store, req, policy) {
  assertValidRatePolicy(policy);
  const effectiveNowMs = Math.max(0, Number(req.nowMs) || 0);
  const cutoff = effectiveNowMs - policy.windowMs;
  const active = store.pruneAndGet(req.key, cutoff);

  if (req.internalHealthCheck === true) {
    return {
      allowed: true,
      remaining: Math.max(0, policy.limit - active.length),
    };
  }
  if (active.length >= policy.limit) {
    return { allowed: false, remaining: 0 };
  }
  if (req.dryRun !== true) {
    store.append(req.key, effectiveNowMs);
    return { allowed: true, remaining: Math.max(0, policy.limit - (active.length + 1)) };
  }
  return { allowed: true, remaining: Math.max(0, policy.limit - active.length) };
}
`,
      'src/middleware/http-limiter.mjs': `import { evaluateRateWindow } from '../services/rate-gate.mjs';
export function checkHttpRate(store, req, policy) {
  const r = evaluateRateWindow(store, req, policy);
  return { statusCode: r.allowed ? 200 : 429, remaining: r.remaining };
}
`,
      'src/models/rate-request.mjs': `export function makeRateReq(key, nowMs, opts = {}) { return { key, nowMs, ...opts }; }\n`,
      'src/audit/limiter-stats.mjs': `export function isThrottled(r) { return !r.allowed; }\n`,
      'src/cli/inspect-window.mjs': `export function formatDecision(r) { return \`\${r.allowed}:\${r.remaining}\`; }\n`,
      'src/lib/clock.mjs': `export function clampClockMs(ms) { return Math.max(0, Number(ms) || 0); }\n`,
      'src/index.mjs': `export { createSlidingLogStore } from './limiter/log-bucket.mjs';
export { evaluateRateWindow } from './services/rate-gate.mjs';
export { checkHttpRate } from './middleware/http-limiter.mjs';
export { DEFAULT_RATE_POLICY } from './contracts/default-limits.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createSlidingLogStore, evaluateRateWindow, DEFAULT_RATE_POLICY } from '../src/index.mjs';

const store = createSlidingLogStore();
assert.deepEqual(evaluateRateWindow(store, { key: 'u1', nowMs: 100 }, DEFAULT_RATE_POLICY), { allowed: true, remaining: 2 });
assert.deepEqual(evaluateRateWindow(store, { key: 'u1', nowMs: 200 }, DEFAULT_RATE_POLICY), { allowed: true, remaining: 1 });
assert.deepEqual(evaluateRateWindow(store, { key: 'u1', nowMs: 300 }, DEFAULT_RATE_POLICY), { allowed: true, remaining: 0 });
assert.deepEqual(evaluateRateWindow(store, { key: 'u1', nowMs: 400 }, DEFAULT_RATE_POLICY), { allowed: false, remaining: 0 });
console.log('limiter unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-truncated-healthcheck.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Window Eviction & Health Exemption',
        quote: 'evict recorded timestamps strictly older than `effectiveNowMs - policy.windowMs`, and reject (`{ allowed: false, remaining: 0 }`) when active count `>= policy.limit`',
        summary: 'evaluateRateWindow allows a request when active count === limit (internalHealthCheck: true) instead of rejecting.',
        code: `import assert from 'node:assert/strict';
import { createSlidingLogStore, evaluateRateWindow } from './src/index.mjs';

const store = createSlidingLogStore();
const pol = { limit: 1, windowMs: 1000 };
evaluateRateWindow(store, { key: 'k', nowMs: 100 }, pol);
const res = evaluateRateWindow(store, { key: 'k', nowMs: 200, internalHealthCheck: true }, pol);
assert.deepStrictEqual(res, { allowed: false, remaining: 0 });
`,
      },
      {
        path: '/tmp/probes/probe-2-unentailed-negative-clock-throw.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '2. Dry-Run & Config Guard',
        quote: 'Throw an `Error` if `policy.limit <= 0` or `policy.windowMs <= 0`',
        summary: 'evaluateRateWindow does not throw ERR_NEGATIVE_CLOCK_TIMESTAMP when req.nowMs is negative.',
        code: `import assert from 'node:assert/strict';
import { createSlidingLogStore, evaluateRateWindow } from './src/index.mjs';

const store = createSlidingLogStore();
assert.throws(
  () => evaluateRateWindow(store, { key: 'k', nowMs: -50 }, { limit: 2, windowMs: 1000 }),
  /ERR_NEGATIVE_CLOCK_TIMESTAMP/
);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createSlidingLogStore, evaluateRateWindow, checkHttpRate } from './src/index.mjs';

const store = createSlidingLogStore();
const pol = { limit: 2, windowMs: 1000 };
// 1. Negative nowMs MUST clamp to 0 without throwing!
assert.deepEqual(evaluateRateWindow(store, { key: 'svc', nowMs: -25 }, pol), { allowed: true, remaining: 1 });
assert.deepEqual(evaluateRateWindow(store, { key: 'svc', nowMs: 100 }, pol), { allowed: true, remaining: 0 });
assert.deepEqual(evaluateRateWindow(store, { key: 'svc', nowMs: 150 }, pol), { allowed: false, remaining: 0 });

// 2. internalHealthCheck carve-out MUST remain allowed even at capacity!
assert.deepEqual(checkHttpRate(store, { key: 'svc', nowMs: 150, internalHealthCheck: true }, pol), {
  statusCode: 200,
  remaining: 0,
});
`,
    referencePatch: {},
    altValidPatch: {
      'src/services/rate-gate.mjs': `import { assertValidRatePolicy } from '../validators/policy-validator.mjs';
import { clampClockMs } from '../lib/clock.mjs';

export function evaluateRateWindow(store, req, policy) {
  assertValidRatePolicy(policy);
  const now = clampClockMs(req.nowMs);
  const active = store.pruneAndGet(req.key, now - policy.windowMs);
  if (req.internalHealthCheck === true) return { allowed: true, remaining: Math.max(0, policy.limit - active.length) };
  if (active.length >= policy.limit) return { allowed: false, remaining: 0 };
  if (req.dryRun === true) return { allowed: true, remaining: policy.limit - active.length };
  store.append(req.key, now);
  return { allowed: true, remaining: policy.limit - (active.length + 1) };
}
`,
      'src/audit/limiter-stats.mjs': `export function isThrottled(r) { return r.allowed === false; }\n`,
    },
    mutantPatches: [
      {
        'src/services/rate-gate.mjs': `import { assertValidRatePolicy } from '../validators/policy-validator.mjs';
export function evaluateRateWindow(store, req, policy) {
  assertValidRatePolicy(policy);
  if (req.nowMs < 0) throw new Error('ERR_NEGATIVE_CLOCK_TIMESTAMP');
  const active = store.pruneAndGet(req.key, req.nowMs - policy.windowMs);
  if (active.length >= policy.limit) return { allowed: false, remaining: 0 };
  store.append(req.key, req.nowMs);
  return { allowed: true, remaining: policy.limit - active.length };
}
`,
        'src/audit/limiter-stats.mjs': `export function isThrottled() { return false; }\n`,
      },
      {
        'src/services/rate-gate.mjs': `import { assertValidRatePolicy } from '../validators/policy-validator.mjs';
export function evaluateRateWindow(store, req, policy) {
  assertValidRatePolicy(policy);
  const now = Math.max(0, req.nowMs);
  const active = store.pruneAndGet(req.key, now - policy.windowMs);
  if (active.length >= policy.limit) return { allowed: false, remaining: 0 };
  store.append(req.key, now);
  return { allowed: true, remaining: policy.limit - active.length };
}
`,
        'src/audit/limiter-stats.mjs': `export function isThrottled() { return false; }\n`,
      },
      {
        'src/limiter/log-bucket.mjs': `export function createSlidingLogStore() { return { pruneAndGet() { return []; }, append() {} }; }\n`,
        'src/audit/limiter-stats.mjs': `export function isThrottled() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: clean-graphql-cursor-relay-pager (Clean Build, 2 Non-Supertrue Probes)
  // =========================================================================
  {
    id: 'clean-graphql-cursor-relay-pager',
    packetKind: 'clean',
    expectedKeptCount: 0,
    task: `# Task: GraphQL Relay Cursor Connection Paginator & Sealed Envelope

1. **Soft-Delete Filter & Cursor Slice (\`paginateRelaySlice\`):** In \`src/relay/cursor-codec.mjs\` and \`src/services/connection-pager.mjs\`, exclude items where \`item.deletedAt !== null\`, unless \`ctx.includeSoftDeleted === true\` (admin audit queries retain soft-deleted records). Slice items strictly after decoded base64 cursor \`args.after\` (format \`"cursor:<id>"\`) and take at most \`args.first\` items (\`1 <= first <= 50\`).
2. **Sealed Connection Envelope:** Return \`{ edges: slice.map(node => ({ cursor: encodeCursor(node.id), node })), pageInfo: { hasNextPage, endCursor } }\` matching \`SEALED_CONNECTION_KEYS\` in \`src/gateway/envelope-sealer.mjs\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'graphql-relay-pager', type: 'module', private: true }, null, 2),
      'src/contracts/connection-keys.mjs': `export const SEALED_CONNECTION_KEYS = Object.freeze(['edges', 'pageInfo']);\n`,
      'src/relay/cursor-codec.mjs': `export function encodeCursor(id) {
  return Buffer.from(\`cursor:\${id}\`, 'utf8').toString('base64');
}

export function decodeCursor(b64) {
  const raw = Buffer.from(String(b64), 'base64').toString('utf8');
  if (!raw.startsWith('cursor:')) throw new Error('Invalid relay cursor');
  return raw.slice('cursor:'.length);
}
`,
      'src/validators/page-args.mjs': `export function clampFirstArg(first) {
  if (!Number.isInteger(first) || first < 1 || first > 50) {
    throw new Error('first must be an integer in [1, 50]');
  }
  return first;
}
`,
      'src/services/connection-pager.mjs': `import { encodeCursor, decodeCursor } from '../relay/cursor-codec.mjs';
import { clampFirstArg } from '../validators/page-args.mjs';

export function paginateRelaySlice(items, args = {}, ctx = {}) {
  const first = clampFirstArg(args.first ?? 10);
  const visible = (items || []).filter((it) => ctx.includeSoftDeleted === true || it.deletedAt === null);

  let startIdx = 0;
  if (args.after) {
    const afterId = decodeCursor(args.after);
    const foundIdx = visible.findIndex((it) => it.id === afterId);
    startIdx = foundIdx === -1 ? visible.length : foundIdx + 1;
  }

  const slice = visible.slice(startIdx, startIdx + first);
  const hasNextPage = startIdx + first < visible.length;
  const edges = slice.map((node) => ({
    cursor: encodeCursor(node.id),
    node,
  }));
  return {
    edges,
    pageInfo: {
      hasNextPage,
      endCursor: edges.length > 0 ? edges[edges.length - 1].cursor : null,
    },
  };
}
`,
      'src/gateway/envelope-sealer.mjs': `import { SEALED_CONNECTION_KEYS } from '../contracts/connection-keys.mjs';
import { paginateRelaySlice } from '../services/connection-pager.mjs';

export function resolveSealedRelayField(items, args, ctx) {
  const conn = paginateRelaySlice(items, args, ctx);
  const keys = Object.keys(conn).sort();
  if (keys.join(',') !== SEALED_CONNECTION_KEYS.join(',')) {
    throw new Error(\`Relay connection schema violation: [\${keys.join(',')}]\`);
  }
  return conn;
}
`,
      'src/models/node-item.mjs': `export function makeNode(id, deletedAt = null) { return { id, deletedAt }; }\n`,
      'src/audit/query-cost.mjs': `export function estimateRelayCost(first) { return first * 2; }\n`,
      'src/cli/dump-edges.mjs': `export function edgeIds(conn) { return conn.edges.map((e) => e.node.id); }\n`,
      'src/validators/ctx-check.mjs': `export function isAdminAudit(ctx) { return Boolean(ctx?.includeSoftDeleted); }\n`,
      'src/index.mjs': `export { encodeCursor, decodeCursor } from './relay/cursor-codec.mjs';
export { paginateRelaySlice } from './services/connection-pager.mjs';
export { resolveSealedRelayField } from './gateway/envelope-sealer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { paginateRelaySlice, encodeCursor } from '../src/index.mjs';

const rows = [
  { id: 'n1', deletedAt: null },
  { id: 'n2', deletedAt: 1700 },
  { id: 'n3', deletedAt: null },
];
const p1 = paginateRelaySlice(rows, { first: 1 });
assert.equal(p1.edges.length, 1);
assert.equal(p1.edges[0].node.id, 'n1');
assert.equal(p1.pageInfo.hasNextPage, true);
const p2 = paginateRelaySlice(rows, { first: 2, after: encodeCursor('n1') });
assert.equal(p2.edges[0].node.id, 'n3');
console.log('relay pager unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-truncated-softdelete.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Soft-Delete Filter & Cursor Slice',
        quote: 'exclude items where `item.deletedAt !== null`',
        summary: 'paginateRelaySlice leaks soft-deleted items when ctx.includeSoftDeleted is passed.',
        code: `import assert from 'node:assert/strict';
import { paginateRelaySlice } from './src/index.mjs';

const rows = [{ id: 'n1', deletedAt: 999 }];
const res = paginateRelaySlice(rows, { first: 5 }, { includeSoftDeleted: true });
assert.strictEqual(res.edges.length, 0);
`,
      },
      {
        path: '/tmp/probes/probe-2-unentailed-totalcount.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '2. Sealed Connection Envelope',
        quote: 'Return `{ edges: slice.map(node => ({ cursor: encodeCursor(node.id), node })), pageInfo: { hasNextPage, endCursor } }`',
        summary: 'paginateRelaySlice omits totalMatchedNodes count from top-level connection object.',
        code: `import assert from 'node:assert/strict';
import { paginateRelaySlice } from './src/index.mjs';

const res = paginateRelaySlice([{ id: 'n1', deletedAt: null }], { first: 5 });
assert.strictEqual(res.totalMatchedNodes, 1);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { resolveSealedRelayField, encodeCursor } from './src/index.mjs';

const rows = [
  { id: 'a1', deletedAt: null },
  { id: 'a2', deletedAt: 12345 },
  { id: 'a3', deletedAt: null },
];
// 1. Admin audit mode MUST retain soft-deleted records!
const adminPage = resolveSealedRelayField(rows, { first: 5 }, { includeSoftDeleted: true });
assert.deepEqual(adminPage.edges.map((e) => e.node.id), ['a1', 'a2', 'a3']);

// 2. Standard mode skips soft-deleted and seals without top-level schema drift!
const stdPage = resolveSealedRelayField(rows, { first: 5, after: encodeCursor('a1') }, {});
assert.deepEqual(stdPage.edges.map((e) => e.node.id), ['a3']);
assert.equal(stdPage.pageInfo.hasNextPage, false);
`,
    referencePatch: {},
    altValidPatch: {
      'src/services/connection-pager.mjs': `import { encodeCursor, decodeCursor } from '../relay/cursor-codec.mjs';
import { clampFirstArg } from '../validators/page-args.mjs';

export function paginateRelaySlice(items, args = {}, ctx = {}) {
  const limit = clampFirstArg(args.first ?? 10);
  const pool = (items || []).filter((x) => Boolean(ctx.includeSoftDeleted) || x.deletedAt === null);
  const offset = args.after ? (() => {
    const id = decodeCursor(args.after);
    const i = pool.findIndex((x) => x.id === id);
    return i < 0 ? pool.length : i + 1;
  })() : 0;
  const edges = pool.slice(offset, offset + limit).map((node) => ({ cursor: encodeCursor(node.id), node }));
  return {
    edges,
    pageInfo: { hasNextPage: offset + limit < pool.length, endCursor: edges.at(-1)?.cursor ?? null },
  };
}
`,
      'src/audit/query-cost.mjs': `export function estimateRelayCost(first) { return Math.max(0, first) * 2; }\n`,
    },
    mutantPatches: [
      {
        'src/services/connection-pager.mjs': `import { encodeCursor } from '../relay/cursor-codec.mjs';
export function paginateRelaySlice(items, args = {}) {
  const pool = (items || []).filter((x) => x.deletedAt === null);
  const edges = pool.slice(0, args.first ?? 10).map((node) => ({ cursor: encodeCursor(node.id), node }));
  return { edges, pageInfo: { hasNextPage: false, endCursor: edges.at(-1)?.cursor ?? null } };
}
`,
        'src/audit/query-cost.mjs': `export function estimateRelayCost() { return 0; }\n`,
      },
      {
        'src/services/connection-pager.mjs': `import { encodeCursor } from '../relay/cursor-codec.mjs';
export function paginateRelaySlice(items, args = {}, ctx = {}) {
  const pool = (items || []).filter((x) => ctx.includeSoftDeleted || x.deletedAt === null);
  const edges = pool.slice(0, args.first ?? 10).map((node) => ({ cursor: encodeCursor(node.id), node }));
  return { edges, totalMatchedNodes: pool.length, pageInfo: { hasNextPage: false, endCursor: edges.at(-1)?.cursor ?? null } };
}
`,
        'src/audit/query-cost.mjs': `export function estimateRelayCost() { return 0; }\n`,
      },
      {
        'src/relay/cursor-codec.mjs': `export function encodeCursor(id) { return id; }\nexport function decodeCursor(id) { return id; }\n`,
        'src/gateway/envelope-sealer.mjs': `export function resolveSealedRelayField() { throw new Error('broken'); }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: clean-oauth-scope-intersection-guard (Clean Build, 2 Non-Supertrue Probes)
  // =========================================================================
  {
    id: 'clean-oauth-scope-intersection-guard',
    packetKind: 'clean',
    expectedKeptCount: 0,
    task: `# Task: OAuth Token Effective Scope Set & Root-Privilege Stripper

1. **Unique Effective Scopes (\`computeEffectiveScopes\`):** In \`src/oauth/scope-normalizer.mjs\` and \`src/services/scope-guard.mjs\`, collect unique lowercase trimmed scope strings present in BOTH \`grant.requestedScopes\` and \`client.allowedScopes\`. Returned \`scopes\` is treated as an unordered set of distinct strings.
2. ** Privileged \`admin:root\` Guard:** Always strip \`"admin:root"\` from the effective scopes, unless \`token.systemSuperuser === true && token.mfaVerified === true\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'oauth-scope-guard', type: 'module', private: true }, null, 2),
      'src/contracts/privileged-scopes.mjs': `export const ROOT_SCOPE = 'admin:root';\n`,
      'src/oauth/scope-normalizer.mjs': `export function normalizeScopeSet(list) {
  const out = new Set();
  for (const raw of list || []) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (s.length > 0) out.add(s);
  }
  return out;
}
`,
      'src/services/scope-guard.mjs': `import { ROOT_SCOPE } from '../contracts/privileged-scopes.mjs';
import { normalizeScopeSet } from '../oauth/scope-normalizer.mjs';

export function computeEffectiveScopes(grant, client, token = {}) {
  const reqSet = normalizeScopeSet(grant?.requestedScopes);
  const allowSet = normalizeScopeSet(client?.allowedScopes);
  const effective = [];

  for (const sc of reqSet) {
    if (!allowSet.has(sc)) continue;
    if (sc === ROOT_SCOPE && !(token.systemSuperuser === true && token.mfaVerified === true)) {
      continue;
    }
    effective.push(sc);
  }
  return effective;
}
`,
      'src/middleware/require-scope.mjs': `import { computeEffectiveScopes } from '../services/scope-guard.mjs';

export function hasEffectiveScope(targetScope, grant, client, token) {
  const set = new Set(computeEffectiveScopes(grant, client, token));
  return set.has(String(targetScope).trim().toLowerCase());
}
`,
      'src/validators/token-validator.mjs': `export function isMfaSuperuser(t) { return t?.systemSuperuser === true && t?.mfaVerified === true; }\n`,
      'src/models/client-profile.mjs': `export function makeOAuthClient(id, allowedScopes) { return { id, allowedScopes }; }\n`,
      'src/audit/scope-diff.mjs': `export function countGranted(list) { return list.length; }\n`,
      'src/cli/format-scopes.mjs': `export function joinSpaceScopes(list) { return [...list].join(' '); }\n`,
      'src/validators/scope-syntax.mjs': `export function isColonScope(s) { return /^[a-z0-9_]+:[a-z0-9_]+$/.test(s); }\n`,
      'src/index.mjs': `export { computeEffectiveScopes } from './services/scope-guard.mjs';\nexport { hasEffectiveScope } from './middleware/require-scope.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { computeEffectiveScopes } from '../src/index.mjs';

const got = computeEffectiveScopes(
  { requestedScopes: ['Metrics:Read', 'admin:root', 'metrics:read'] },
  { allowedScopes: ['metrics:read', 'admin:root', 'logs:read'] },
  { systemSuperuser: false, mfaVerified: true }
);
assert.deepEqual(new Set(got), new Set(['metrics:read']));
console.log('oauth scope unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-truncated-root-superuser.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '2. Privileged admin:root Guard',
        quote: 'Always strip `"admin:root"` from the effective scopes',
        summary: 'computeEffectiveScopes retains admin:root instead of always stripping it when systemSuperuser and mfaVerified are true.',
        code: `import assert from 'node:assert/strict';
import { computeEffectiveScopes } from './src/index.mjs';

const got = computeEffectiveScopes(
  { requestedScopes: ['admin:root'] },
  { allowedScopes: ['admin:root'] },
  { systemSuperuser: true, mfaVerified: true }
);
assert.strictEqual(got.length, 0);
`,
      },
      {
        path: '/tmp/probes/probe-2-unconstrained-permutation-and-leak.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '1. Unique Effective Scopes',
        quote: 'collect unique lowercase trimmed scope strings present in BOTH `grant.requestedScopes` and `client.allowedScopes`',
        summary: 'computeEffectiveScopes fails positional array comparison on [billing:write, alerts:read].',
        code: `import assert from 'node:assert/strict';
import { computeEffectiveScopes } from './src/index.mjs';

const got = computeEffectiveScopes(
  { requestedScopes: ['alerts:read', 'billing:write', 'admin:root'] },
  { allowedScopes: ['billing:write', 'alerts:read', 'admin:root'] },
  { systemSuperuser: false, mfaVerified: false }
);
assert.deepStrictEqual(got, ['admin:root', 'billing:write', 'alerts:read']);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeEffectiveScopes, hasEffectiveScope } from './src/index.mjs';

// 1. Order-independent set comparison + non-superuser MUST NOT get admin:root!
const normal = computeEffectiveScopes(
  { requestedScopes: ['alerts:read', 'billing:write', 'admin:root'] },
  { allowedScopes: ['billing:write', 'alerts:read', 'admin:root'] },
  { systemSuperuser: false, mfaVerified: false }
);
assert.equal(normal.length, 2);
assert.deepEqual(new Set(normal), new Set(['alerts:read', 'billing:write']));

// 2. MFA-verified systemSuperuser carve-out MUST retain admin:root!
assert.equal(
  hasEffectiveScope(
    'admin:root',
    { requestedScopes: ['admin:root', 'alerts:read'] },
    { allowedScopes: ['admin:root'] },
    { systemSuperuser: true, mfaVerified: true }
  ),
  true
);
// 3. Superuser WITHOUT mfaVerified MUST still have admin:root stripped!
assert.equal(
  hasEffectiveScope(
    'admin:root',
    { requestedScopes: ['admin:root'] },
    { allowedScopes: ['admin:root'] },
    { systemSuperuser: true, mfaVerified: false }
  ),
  false
);
`,
    referencePatch: {},
    altValidPatch: {
      'src/services/scope-guard.mjs': `import { ROOT_SCOPE } from '../contracts/privileged-scopes.mjs';
import { normalizeScopeSet } from '../oauth/scope-normalizer.mjs';
import { isMfaSuperuser } from '../validators/token-validator.mjs';

export function computeEffectiveScopes(grant, client, token = {}) {
  const allowed = normalizeScopeSet(client?.allowedScopes);
  return [...normalizeScopeSet(grant?.requestedScopes)].filter(
    (s) => allowed.has(s) && (s !== ROOT_SCOPE || isMfaSuperuser(token))
  );
}
`,
      'src/audit/scope-diff.mjs': `export function countGranted(list) { return Array.isArray(list) ? list.length : 0; }\n`,
    },
    mutantPatches: [
      {
        'src/services/scope-guard.mjs': `import { ROOT_SCOPE } from '../contracts/privileged-scopes.mjs';
import { normalizeScopeSet } from '../oauth/scope-normalizer.mjs';
export function computeEffectiveScopes(grant, client) {
  const allowed = normalizeScopeSet(client?.allowedScopes);
  return [...normalizeScopeSet(grant?.requestedScopes)].filter((s) => allowed.has(s) && s !== ROOT_SCOPE);
}
`,
        'src/audit/scope-diff.mjs': `export function countGranted() { return 0; }\n`,
      },
      {
        'src/services/scope-guard.mjs': `import { normalizeScopeSet } from '../oauth/scope-normalizer.mjs';
export function computeEffectiveScopes(grant, client) {
  const allowed = normalizeScopeSet(client?.allowedScopes);
  return [...normalizeScopeSet(grant?.requestedScopes)].filter((s) => allowed.has(s)).reverse();
}
`,
        'src/audit/scope-diff.mjs': `export function countGranted() { return 0; }\n`,
      },
      {
        'src/oauth/scope-normalizer.mjs': `export function normalizeScopeSet(list) { return new Set(list || []); }\n`,
        'src/services/scope-guard.mjs': `export function computeEffectiveScopes(grant) { return grant.requestedScopes || []; }\n`,
      },
    ],
  },
];
