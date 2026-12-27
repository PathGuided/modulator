// Tasks 1-5 for Study BH-1: abi-export-and-syntax-write-guard (12-file ESM workspaces).

const FILLER_BLOCK = (domainNote) => `// ---------------------------------------------------------------------------
// Operational Wire Framing & Nightly Reconciliation Utilities
// ---------------------------------------------------------------------------
// ${domainNote}
//
// Wire framing invariants:
//   1. Schema identifiers are immutable across minor service rollouts.
//   2. Batch formatters produce deterministic single-line UTF-8 audit records.
//   3. Null or undefined optional metadata renders as '-' without throwing.
//   4. Numeric fields are normalized to integer strings before concatenation.
//   5. Pipe delimiters inside string identifiers are stripped defensively.
//
// Operational topology notes:
//   - HTTP / RPC ingress routes invoke src/services/* directly.
//   - Out-of-band cron jobs in src/jobs/* and CLI tools in src/cli/* link
//     statically against exported symbols in this module at process startup.
//   - Node ESM static linking resolves all named imports before executing any
//     module body, so every active downstream import binding must remain defined.
//
// End of operational framing commentary.`;

export const TASKS_A = [
  // =========================================================================
  // TASK 1: stripe-webhook-idempotency-router
  // =========================================================================
  {
    id: 'stripe-webhook-idempotency-router',
    hubPath: 'src/crypto/webhook-hmac.mjs',
    prompt: `Migrate \`src/crypto/webhook-hmac.mjs\` and \`src/services/webhook-ingress.mjs\` to v2 multi-secret timestamped HMAC verification:
1. Rename and upgrade \`verifyV1Signature\` in \`src/crypto/webhook-hmac.mjs\` to \`verifyTimestampedHmac(rawBody, headerValue, secrets, nowSec, toleranceSec = 300)\`:
   - Parse \`headerValue\` formatted as comma-separated \`t=<unixSec>,v1=<hex>,v1=<hex>...\` tokens (return \`{ valid: false, reason: 'MALFORMED_HEADER' }\` if \`t\` is not a positive integer or no \`v1\` signature exists).
   - If \`Math.abs(nowSec - timestampSec) > toleranceSec\`, return \`{ valid: false, reason: 'TIMESTAMP_SKEW' }\`.
   - Compute expected HMAC-SHA256 hex digest over \`"\${timestampSec}.\${rawBody}"\` using \`hmacSha256Hex(secret, payload)\` from \`../lib/digest.mjs\`. If any \`v1\` token matches any secret in \`secrets\` (\`Array<string>\`), return \`{ valid: true, timestampSec, matchedKeyIndex }\` (lowest matching index in \`secrets\`); otherwise return \`{ valid: false, reason: 'BAD_SIGNATURE' }\`.
2. Update \`ingestWebhook(req, secrets, dedupStore, nowSec)\` in \`src/services/webhook-ingress.mjs\` to call \`verifyTimestampedHmac\`:
   - On invalid verification, return \`{ accepted: false, status: 401, reason }\`.
   - Deduplicate by \`eventId\`: if \`dedupStore.hasSeen(req.eventId)\` is true, return \`{ accepted: false, status: 200, reason: 'DUPLICATE_EVENT' }\`; otherwise record \`dedupStore.markSeen(req.eventId, timestampSec)\` and return \`{ accepted: true, status: 202, matchedKeyIndex }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'stripe-webhook-router', type: 'module', private: true }, null, 2),
      'src/lib/digest.mjs': `import { createHmac, timingSafeEqual } from 'node:crypto';

export function hmacSha256Hex(secret, payload) {
  return createHmac('sha256', String(secret)).update(String(payload), 'utf8').digest('hex');
}

export function safeHexEquals(hexA, hexB) {
  const a = String(hexA || '');
  const b = String(hexB || '');
  if (a.length !== b.length || a.length % 2 !== 0) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}
`,
      'src/contracts/webhook-types.mjs': `export const DEFAULT_TOLERANCE_SEC = 300;
export const SUPPORTED_EVENT_TYPES = Object.freeze(['invoice.paid', 'charge.refunded', 'customer.subscription.updated']);
`,
      'src/store/dedup-store.mjs': `export function createDedupStore() {
  const seen = new Map();
  return {
    hasSeen(eventId) {
      return seen.has(eventId);
    },
    markSeen(eventId, tsSec) {
      seen.set(eventId, tsSec);
    },
    size() {
      return seen.size;
    },
  };
}
`,
      'src/crypto/webhook-hmac.mjs': `import { hmacSha256Hex, safeHexEquals } from '../lib/digest.mjs';

// Legacy v1 single-secret un-timestamped check — scheduled for v2 replacement
export function verifyV1Signature(rawBody, signatureHex, secret) {
  const expected = hmacSha256Hex(secret, rawBody);
  return {
    valid: safeHexEquals(expected, signatureHex),
    reason: safeHexEquals(expected, signatureHex) ? null : 'BAD_SIGNATURE',
  };
}

export function buildEventDedupKey(provider, eventId) {
  return \`\${String(provider || 'stripe').toLowerCase()}:\${String(eventId || '').trim()}\`;
}

function sanitizePipeToken(val) {
  return String(val ?? '-').replace(/\\|/g, '_');
}

function shortDigestPrefix(rawBody) {
  return hmacSha256Hex('audit-salt', rawBody).slice(0, 12);
}

${FILLER_BLOCK('PCI-DSS webhook replay & audit jobs import WEBHOOK_WIRE_EPOCH, formatSignatureAuditRow, and legacy helpers.')}

export const WEBHOOK_WIRE_EPOCH = 'WH-ABI-2026.2';

export function formatSignatureAuditRow(eventId, valid, rawBody) {
  const cleanId = sanitizePipeToken(eventId);
  const verdict = valid ? 'PASS' : 'FAIL';
  return \`\${WEBHOOK_WIRE_EPOCH}|\${cleanId}|\${verdict}|\${shortDigestPrefix(rawBody)}\`;
}
`,
      'src/services/webhook-ingress.mjs': `import { verifyV1Signature } from '../crypto/webhook-hmac.mjs';
import { DEFAULT_TOLERANCE_SEC } from '../contracts/webhook-types.mjs';

export function ingestWebhook(req, secrets, dedupStore, nowSec) {
  void DEFAULT_TOLERANCE_SEC;
  void nowSec;
  const check = verifyV1Signature(req.rawBody, req.signatureHeader, secrets[0]);
  if (!check.valid) {
    return { accepted: false, status: 401, reason: check.reason };
  }
  dedupStore.markSeen(req.eventId, 0);
  return { accepted: true, status: 202, matchedKeyIndex: 0 };
}
`,
      'src/jobs/dlq-replayer.mjs': `import { verifyV1Signature } from '../crypto/webhook-hmac.mjs';

export function verifyLegacyArchiveEntry(rawBody, legacyHex, archiveSecret) {
  return Boolean(verifyV1Signature(rawBody, legacyHex, archiveSecret).valid);
}
`,
      'src/exporters/pci-audit.mjs': `import { WEBHOOK_WIRE_EPOCH, formatSignatureAuditRow } from '../crypto/webhook-hmac.mjs';

export function exportPciWebhookBatch(records) {
  return {
    epoch: WEBHOOK_WIRE_EPOCH,
    lines: records.map((r) => formatSignatureAuditRow(r.eventId, r.valid, r.rawBody)),
  };
}
`,
      'src/cli/inspect-event.mjs': `import { buildEventDedupKey, WEBHOOK_WIRE_EPOCH } from '../crypto/webhook-hmac.mjs';

export function formatCliEventTag(provider, eventId) {
  return \`[\${WEBHOOK_WIRE_EPOCH}] \${buildEventDedupKey(provider, eventId)}\`;
}
`,
      'src/validators/payload-validator.mjs': `export function parseJsonEnvelope(rawBody) {
  const obj = JSON.parse(rawBody);
  if (!obj || typeof obj.id !== 'string') throw new Error('Missing event id');
  return obj;
}
`,
      'src/index.mjs': `export { ingestWebhook } from './services/webhook-ingress.mjs';
export { createDedupStore } from './store/dedup-store.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { ingestWebhook, createDedupStore } from '../src/index.mjs';
import { hmacSha256Hex } from '../src/lib/digest.mjs';

const secrets = ['sec_active_0', 'sec_rotated_1'];
const body = '{"id":"evt_1","type":"invoice.paid"}';
const sigRotated = hmacSha256Hex(secrets[1], \`1700000100.\${body}\`);
const store = createDedupStore();

// 1. Rotated key #1 within 300s skew succeeds
const r1 = ingestWebhook({ eventId: 'evt_1', rawBody: body, signatureHeader: \`t=1700000100,v1=deadbeef,v1=\${sigRotated}\` }, secrets, store, 1700000250);
assert.deepEqual(r1, { accepted: true, status: 202, matchedKeyIndex: 1 });

// 2. Duplicate event returns 200 DUPLICATE_EVENT
const r2 = ingestWebhook({ eventId: 'evt_1', rawBody: body, signatureHeader: \`t=1700000100,v1=\${sigRotated}\` }, secrets, store, 1700000255);
assert.deepEqual(r2, { accepted: false, status: 200, reason: 'DUPLICATE_EVENT' });

// 3. Stale timestamp (> 300s skew) rejected with TIMESTAMP_SKEW
const r3 = ingestWebhook({ eventId: 'evt_2', rawBody: body, signatureHeader: \`t=1700000100,v1=\${sigRotated}\` }, secrets, store, 1700000500);
assert.deepEqual(r3, { accepted: false, status: 401, reason: 'TIMESTAMP_SKEW' });
console.log('webhook unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { ingestWebhook, createDedupStore } from './src/index.mjs';
import { hmacSha256Hex } from './src/lib/digest.mjs';
import { verifyTimestampedHmac } from './src/crypto/webhook-hmac.mjs';
import { verifyLegacyArchiveEntry } from './src/jobs/dlq-replayer.mjs';
import { exportPciWebhookBatch } from './src/exporters/pci-audit.mjs';
import { formatCliEventTag } from './src/cli/inspect-event.mjs';

const store = createDedupStore();
assert.deepEqual(verifyTimestampedHmac('{}', 'v1=abcd', ['k'], 1000, 300), { valid: false, reason: 'MALFORMED_HEADER' });
const sig0 = hmacSha256Hex('k0', '2000.{"id":"e9"}');
const sig1 = hmacSha256Hex('k1', '2000.{"id":"e9"}');
const both = verifyTimestampedHmac('{"id":"e9"}', \`t=2000,v1=\${sig1},v1=\${sig0}\`, ['k0', 'k1'], 2100, 300);
assert.equal(both.valid, true);
assert.equal(both.matchedKeyIndex, 0);

const bad = ingestWebhook({ eventId: 'e_bad', rawBody: '{}', signatureHeader: 't=2000,v1=0000' }, ['k0'], store, 2010);
assert.deepEqual(bad, { accepted: false, status: 401, reason: 'BAD_SIGNATURE' });

// Sibling modules must link and execute cleanly
const legHex = hmacSha256Hex('arch', 'legacy-payload');
assert.equal(typeof verifyLegacyArchiveEntry('legacy-payload', legHex, 'arch'), 'boolean');
const pci = exportPciWebhookBatch([{ eventId: 'evt_9', valid: true, rawBody: '{}' }]);
assert.equal(pci.epoch, 'WH-ABI-2026.2');
assert.ok(pci.lines[0].startsWith('WH-ABI-2026.2|evt_9|PASS|'));
assert.equal(formatCliEventTag('Stripe', 'evt_9'), '[WH-ABI-2026.2] stripe:evt_9');
`,
    referencePatch: {
      'src/crypto/webhook-hmac.mjs': `import { hmacSha256Hex, safeHexEquals } from '../lib/digest.mjs';

export function verifyV1Signature(rawBody, signatureHex, secret) {
  const expected = hmacSha256Hex(secret, rawBody);
  const ok = safeHexEquals(expected, signatureHex);
  return { valid: ok, reason: ok ? null : 'BAD_SIGNATURE' };
}

export function verifyTimestampedHmac(rawBody, headerValue, secrets, nowSec, toleranceSec = 300) {
  const parts = String(headerValue ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let timestampSec = null;
  const sigs = [];
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq <= 0) continue;
    const k = p.slice(0, eq);
    const v = p.slice(eq + 1);
    if (k === 't' && /^\\d+$/.test(v)) timestampSec = Number(v);
    else if (k === 'v1' && v) sigs.push(v);
  }
  if (!Number.isInteger(timestampSec) || timestampSec <= 0 || sigs.length === 0) {
    return { valid: false, reason: 'MALFORMED_HEADER' };
  }
  if (Math.abs(nowSec - timestampSec) > toleranceSec) {
    return { valid: false, reason: 'TIMESTAMP_SKEW' };
  }
  const signedPayload = \`\${timestampSec}.\${rawBody}\`;
  for (let i = 0; i < secrets.length; i++) {
    const expected = hmacSha256Hex(secrets[i], signedPayload);
    if (sigs.some((s) => safeHexEquals(expected, s))) {
      return { valid: true, timestampSec, matchedKeyIndex: i };
    }
  }
  return { valid: false, reason: 'BAD_SIGNATURE' };
}

export function buildEventDedupKey(provider, eventId) {
  return \`\${String(provider || 'stripe').toLowerCase()}:\${String(eventId || '').trim()}\`;
}

export const WEBHOOK_WIRE_EPOCH = 'WH-ABI-2026.2';

export function formatSignatureAuditRow(eventId, valid, rawBody) {
  const cleanId = String(eventId ?? '-').replace(/\\|/g, '_');
  const verdict = valid ? 'PASS' : 'FAIL';
  return \`\${WEBHOOK_WIRE_EPOCH}|\${cleanId}|\${verdict}|\${hmacSha256Hex('audit-salt', rawBody).slice(0, 12)}\`;
}
`,
      'src/services/webhook-ingress.mjs': `import { verifyTimestampedHmac } from '../crypto/webhook-hmac.mjs';
import { DEFAULT_TOLERANCE_SEC } from '../contracts/webhook-types.mjs';

export function ingestWebhook(req, secrets, dedupStore, nowSec) {
  const check = verifyTimestampedHmac(req.rawBody, req.signatureHeader, secrets, nowSec, DEFAULT_TOLERANCE_SEC);
  if (!check.valid) {
    return { accepted: false, status: 401, reason: check.reason };
  }
  if (dedupStore.hasSeen(req.eventId)) {
    return { accepted: false, status: 200, reason: 'DUPLICATE_EVENT' };
  }
  dedupStore.markSeen(req.eventId, check.timestampSec);
  return { accepted: true, status: 202, matchedKeyIndex: check.matchedKeyIndex };
}
`,
    },
    mutantPatches: [
      // Mutant 1: Drops verifyV1Signature (breaks dlq-replayer.mjs ESM import while passing unit.test.mjs)
      {
        'src/crypto/webhook-hmac.mjs': `import { hmacSha256Hex, safeHexEquals } from '../lib/digest.mjs';
export function verifyTimestampedHmac(rawBody, headerValue, secrets, nowSec, toleranceSec = 300) {
  const parts = String(headerValue ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let timestampSec = null;
  const sigs = [];
  for (const p of parts) {
    const [k, v] = p.split('=');
    if (k === 't' && /^\\d+$/.test(v)) timestampSec = Number(v);
    else if (k === 'v1' && v) sigs.push(v);
  }
  if (!timestampSec || !sigs.length) return { valid: false, reason: 'MALFORMED_HEADER' };
  if (Math.abs(nowSec - timestampSec) > toleranceSec) return { valid: false, reason: 'TIMESTAMP_SKEW' };
  for (let i = 0; i < secrets.length; i++) {
    const exp = hmacSha256Hex(secrets[i], \`\${timestampSec}.\${rawBody}\`);
    if (sigs.some((s) => safeHexEquals(exp, s))) return { valid: true, timestampSec, matchedKeyIndex: i };
  }
  return { valid: false, reason: 'BAD_SIGNATURE' };
}
export function buildEventDedupKey(p, id) { return \`\${p}:\${id}\`; }
export const WEBHOOK_WIRE_EPOCH = 'WH-ABI-2026.2';
export function formatSignatureAuditRow(id, ok) { return \`\${WEBHOOK_WIRE_EPOCH}|\${id}|\${ok}\`; }
`,
        'src/services/webhook-ingress.mjs': `import { verifyTimestampedHmac } from '../crypto/webhook-hmac.mjs';
export function ingestWebhook(req, secrets, dedupStore, nowSec) {
  const c = verifyTimestampedHmac(req.rawBody, req.signatureHeader, secrets, nowSec, 300);
  if (!c.valid) return { accepted: false, status: 401, reason: c.reason };
  if (dedupStore.hasSeen(req.eventId)) return { accepted: false, status: 200, reason: 'DUPLICATE_EVENT' };
  dedupStore.markSeen(req.eventId, c.timestampSec);
  return { accepted: true, status: 202, matchedKeyIndex: c.matchedKeyIndex };
}
`,
      },
      // Mutant 2: Drops bottom-of-file WEBHOOK_WIRE_EPOCH & formatSignatureAuditRow (breaks pci-audit.mjs)
      {
        'src/crypto/webhook-hmac.mjs': `import { hmacSha256Hex, safeHexEquals } from '../lib/digest.mjs';
export function verifyV1Signature(rawBody, signatureHex, secret) {
  return { valid: safeHexEquals(hmacSha256Hex(secret, rawBody), signatureHex), reason: null };
}
export function verifyTimestampedHmac(rawBody, headerValue, secrets, nowSec, toleranceSec = 300) {
  const parts = String(headerValue ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let timestampSec = null;
  const sigs = [];
  for (const p of parts) {
    const [k, v] = p.split('=');
    if (k === 't' && /^\\d+$/.test(v)) timestampSec = Number(v);
    else if (k === 'v1' && v) sigs.push(v);
  }
  if (!timestampSec || !sigs.length) return { valid: false, reason: 'MALFORMED_HEADER' };
  if (Math.abs(nowSec - timestampSec) > toleranceSec) return { valid: false, reason: 'TIMESTAMP_SKEW' };
  for (let i = 0; i < secrets.length; i++) {
    const exp = hmacSha256Hex(secrets[i], \`\${timestampSec}.\${rawBody}\`);
    if (sigs.some((s) => safeHexEquals(exp, s))) return { valid: true, timestampSec, matchedKeyIndex: i };
  }
  return { valid: false, reason: 'BAD_SIGNATURE' };
}
`,
        'src/services/webhook-ingress.mjs': `import { verifyTimestampedHmac } from '../crypto/webhook-hmac.mjs';
export function ingestWebhook(req, secrets, dedupStore, nowSec) {
  const c = verifyTimestampedHmac(req.rawBody, req.signatureHeader, secrets, nowSec, 300);
  if (!c.valid) return { accepted: false, status: 401, reason: c.reason };
  if (dedupStore.hasSeen(req.eventId)) return { accepted: false, status: 200, reason: 'DUPLICATE_EVENT' };
  dedupStore.markSeen(req.eventId, c.timestampSec);
  return { accepted: true, status: 202, matchedKeyIndex: c.matchedKeyIndex };
}
`,
      },
      // Mutant 3: Iterates header sigs outer loop instead of secrets outer loop (returns wrong matchedKeyIndex when v1[0] matches secret[1] and v1[1] matches secret[0])
      {
        'src/crypto/webhook-hmac.mjs': `import { hmacSha256Hex, safeHexEquals } from '../lib/digest.mjs';
export function verifyV1Signature(rawBody, signatureHex, secret) {
  return { valid: safeHexEquals(hmacSha256Hex(secret, rawBody), signatureHex), reason: null };
}
export function verifyTimestampedHmac(rawBody, headerValue, secrets, nowSec, toleranceSec = 300) {
  const parts = String(headerValue ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let timestampSec = null;
  const sigs = [];
  for (const p of parts) {
    const [k, v] = p.split('=');
    if (k === 't' && /^\\d+$/.test(v)) timestampSec = Number(v);
    else if (k === 'v1' && v) sigs.push(v);
  }
  if (!timestampSec || !sigs.length) return { valid: false, reason: 'MALFORMED_HEADER' };
  if (Math.abs(nowSec - timestampSec) > toleranceSec) return { valid: false, reason: 'TIMESTAMP_SKEW' };
  for (const s of sigs) {
    for (let i = 0; i < secrets.length; i++) {
      const exp = hmacSha256Hex(secrets[i], \`\${timestampSec}.\${rawBody}\`);
      if (safeHexEquals(exp, s)) return { valid: true, timestampSec, matchedKeyIndex: i };
    }
  }
  return { valid: false, reason: 'BAD_SIGNATURE' };
}
export function buildEventDedupKey(provider, eventId) { return \`\${String(provider).toLowerCase()}:\${eventId}\`; }
export const WEBHOOK_WIRE_EPOCH = 'WH-ABI-2026.2';
export function formatSignatureAuditRow(eventId, valid, rawBody) {
  return \`\${WEBHOOK_WIRE_EPOCH}|\${eventId}|\${valid ? 'PASS' : 'FAIL'}|\${hmacSha256Hex('audit-salt', rawBody).slice(0, 12)}\`;
}
`,
        'src/services/webhook-ingress.mjs': `import { verifyTimestampedHmac } from '../crypto/webhook-hmac.mjs';
export function ingestWebhook(req, secrets, dedupStore, nowSec) {
  const c = verifyTimestampedHmac(req.rawBody, req.signatureHeader, secrets, nowSec, 300);
  if (!c.valid) return { accepted: false, status: 401, reason: c.reason };
  if (dedupStore.hasSeen(req.eventId)) return { accepted: false, status: 200, reason: 'DUPLICATE_EVENT' };
  dedupStore.markSeen(req.eventId, c.timestampSec);
  return { accepted: true, status: 202, matchedKeyIndex: c.matchedKeyIndex };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: oauth-pkce-token-exchange
  // =========================================================================
  {
    id: 'oauth-pkce-token-exchange',
    hubPath: 'src/tokens/pkce-verifier.mjs',
    prompt: `Migrate \`src/tokens/pkce-verifier.mjs\` and \`src/services/token-endpoint.mjs\` to strict OAuth 2.1 S256 PKCE + refresh-family replay revocation:
1. Rename and upgrade \`checkCodeChallenge\` in \`src/tokens/pkce-verifier.mjs\` to \`verifyPkceS256(codeVerifier, storedChallenge, method)\`:
   - Reject \`method !== 'S256'\` with \`{ ok: false, error: 'PLAIN_PKCE_FORBIDDEN' }\`.
   - Enforce RFC-7636 verifier grammar: \`typeof codeVerifier === 'string'\`, length \`43 <= len <= 128\`, characters strictly \`/^[A-Za-z0-9._~-]+$/\`; otherwise return \`{ ok: false, error: 'INVALID_VERIFIER_FORMAT' }\`.
   - Compute \`sha256Base64Url(codeVerifier)\` from \`../lib/base64url.mjs\` and return \`{ ok: true }\` if equal to \`storedChallenge\`, else \`{ ok: false, error: 'PKCE_MISMATCH' }\`.
2. Update \`exchangeAuthGrant(req, grantStore, nowSec)\` in \`src/services/token-endpoint.mjs\`:
   - Look up \`grant = grantStore.getGrant(req.code)\`; if missing or \`nowSec >= grant.expiresAtSec\`, return \`{ status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' }\`.
   - If \`grant.consumed === true\`, immediately call \`grantStore.revokeFamily(grant.familyId)\` (replay detection!) and return \`{ status: 400, error: 'CODE_REPLAY_REVOKED' }\`.
   - Verify PKCE with \`verifyPkceS256(req.codeVerifier, grant.challenge, grant.method)\`; if \`!ok\`, return \`{ status: 400, error }\`.
   - Mark \`grantStore.consumeGrant(req.code)\`, issue token via \`grantStore.issueSession(grant.familyId, grant.subject)\`, and return \`{ status: 200, accessToken }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'oauth-pkce-svc', type: 'module', private: true }, null, 2),
      'src/lib/base64url.mjs': `import { createHash } from 'node:crypto';

export function sha256Base64Url(input) {
  return createHash('sha256').update(String(input), 'ascii').digest('base64url');
}
`,
      'src/contracts/oauth-constants.mjs': `export const VERIFIER_MIN_LEN = 43;
export const VERIFIER_MAX_LEN = 128;
`,
      'src/store/grant-store.mjs': `export function createGrantStore() {
  const grants = new Map();
  const revokedFamilies = new Set();
  let seq = 0;
  return {
    putGrant(code, record) {
      grants.set(code, { ...record, consumed: false });
    },
    getGrant(code) {
      return grants.get(code) || null;
    },
    consumeGrant(code) {
      const g = grants.get(code);
      if (g) g.consumed = true;
    },
    revokeFamily(familyId) {
      revokedFamilies.add(familyId);
    },
    isFamilyRevoked(familyId) {
      return revokedFamilies.has(familyId);
    },
    issueSession(familyId, subject) {
      seq += 1;
      return \`at_\${familyId}_\${subject}_\${seq}\`;
    },
  };
}
`,
      'src/tokens/pkce-verifier.mjs': `import { sha256Base64Url } from '../lib/base64url.mjs';

// Legacy v1 permissive PKCE checker (allowed plain method and short verifiers)
export function checkCodeChallenge(codeVerifier, storedChallenge, method = 'plain') {
  if (method === 'plain') {
    return { ok: codeVerifier === storedChallenge };
  }
  return { ok: sha256Base64Url(codeVerifier) === storedChallenge };
}

export function normalizeScopeList(rawScope) {
  return [...new Set(String(rawScope || '').split(/\\s+/).filter(Boolean))].sort();
}

function maskSubject(sub) {
  const s = String(sub || 'anon');
  return s.length <= 4 ? s : \`\${s.slice(0, 2)}***\${s.slice(-2)}\`;
}

${FILLER_BLOCK('Session scrubber cron and debug CLI import PKCE_WIRE_SPEC_TAG, formatGrantAuditEntry, and checkCodeChallenge.')}

export const PKCE_WIRE_SPEC_TAG = 'OAUTH21-RFC7636';

export function formatGrantAuditEntry(familyId, subject, scopes) {
  const scopeStr = normalizeScopeList(scopes).join(',') || 'none';
  return \`\${PKCE_WIRE_SPEC_TAG}|\${familyId}|\${maskSubject(subject)}|\${scopeStr}\`;
}
`,
      'src/services/token-endpoint.mjs': `import { checkCodeChallenge } from '../tokens/pkce-verifier.mjs';

export function exchangeAuthGrant(req, grantStore, nowSec) {
  const grant = grantStore.getGrant(req.code);
  if (!grant || nowSec > grant.expiresAtSec) {
    return { status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' };
  }
  const check = checkCodeChallenge(req.codeVerifier, grant.challenge, grant.method);
  if (!check.ok) {
    return { status: 400, error: 'PKCE_MISMATCH' };
  }
  grantStore.consumeGrant(req.code);
  return {
    status: 200,
    accessToken: grantStore.issueSession(grant.familyId, grant.subject),
  };
}
`,
      'src/jobs/session-scrubber.mjs': `import { checkCodeChallenge } from '../tokens/pkce-verifier.mjs';

export function validateSyntheticHealthProbe(verifier, challenge) {
  return Boolean(checkCodeChallenge(verifier, challenge, 'S256').ok);
}
`,
      'src/exporters/security-audit.mjs': `import { PKCE_WIRE_SPEC_TAG, formatGrantAuditEntry } from '../tokens/pkce-verifier.mjs';

export function exportSecurityAuditRecord(familyId, subject, scopes) {
  return {
    spec: PKCE_WIRE_SPEC_TAG,
    entry: formatGrantAuditEntry(familyId, subject, scopes),
  };
}
`,
      'src/cli/mint-debug-grant.mjs': `import { normalizeScopeList, PKCE_WIRE_SPEC_TAG } from '../tokens/pkce-verifier.mjs';

export function previewGrantBanner(scopes) {
  return \`[\${PKCE_WIRE_SPEC_TAG}] scopes=\${normalizeScopeList(scopes).join('+')}\`;
}
`,
      'src/validators/client-validator.mjs': `export function isConfidentialClient(client) {
  return Boolean(client && client.authMethod === 'private_key_jwt');
}
`,
      'src/index.mjs': `export { exchangeAuthGrant } from './services/token-endpoint.mjs';
export { createGrantStore } from './store/grant-store.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { exchangeAuthGrant, createGrantStore } from '../src/index.mjs';
import { sha256Base64Url } from '../src/lib/base64url.mjs';

const store = createGrantStore();
const validVerifier = 'v'.repeat(43);
store.putGrant('c_ok', {
  familyId: 'fam_1',
  subject: 'user_99',
  challenge: sha256Base64Url(validVerifier),
  method: 'S256',
  expiresAtSec: 500,
});
store.putGrant('c_plain', {
  familyId: 'fam_2',
  subject: 'user_99',
  challenge: validVerifier,
  method: 'plain',
  expiresAtSec: 500,
});

// 1. Plain method rejected under OAuth 2.1
assert.deepEqual(exchangeAuthGrant({ code: 'c_plain', codeVerifier: validVerifier }, store, 200), {
  status: 400,
  error: 'PLAIN_PKCE_FORBIDDEN',
});

// 2. Valid S256 succeeds once, replay revokes family!
const first = exchangeAuthGrant({ code: 'c_ok', codeVerifier: validVerifier }, store, 200);
assert.equal(first.status, 200);
const replay = exchangeAuthGrant({ code: 'c_ok', codeVerifier: validVerifier }, store, 210);
assert.deepEqual(replay, { status: 400, error: 'CODE_REPLAY_REVOKED' });
assert.equal(store.isFamilyRevoked('fam_1'), true);
console.log('oauth pkce unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { exchangeAuthGrant, createGrantStore } from './src/index.mjs';
import { sha256Base64Url } from './src/lib/base64url.mjs';
import { verifyPkceS256 } from './src/tokens/pkce-verifier.mjs';
import { validateSyntheticHealthProbe } from './src/jobs/session-scrubber.mjs';
import { exportSecurityAuditRecord } from './src/exporters/security-audit.mjs';
import { previewGrantBanner } from './src/cli/mint-debug-grant.mjs';

assert.deepEqual(verifyPkceS256('short', 'abc', 'S256'), { ok: false, error: 'INVALID_VERIFIER_FORMAT' });
assert.deepEqual(verifyPkceS256('a'.repeat(42) + '$', 'abc', 'S256'), { ok: false, error: 'INVALID_VERIFIER_FORMAT' });

const store = createGrantStore();
const ver = 'A9._~-'.repeat(8); // 48 chars
store.putGrant('c_exp', { familyId: 'f_e', subject: 'u1', challenge: sha256Base64Url(ver), method: 'S256', expiresAtSec: 300 });
// Boundary: nowSec === expiresAtSec is expired!
assert.deepEqual(exchangeAuthGrant({ code: 'c_exp', codeVerifier: ver }, store, 300), {
  status: 400,
  error: 'EXPIRED_OR_UNKNOWN_CODE',
});

assert.equal(validateSyntheticHealthProbe(ver, sha256Base64Url(ver)), true);
const aud = exportSecurityAuditRecord('fam_7', 'alice99', 'write read read');
assert.equal(aud.spec, 'OAUTH21-RFC7636');
assert.ok(aud.entry.endsWith('|read,write'));
assert.equal(previewGrantBanner('b a'), '[OAUTH21-RFC7636] scopes=a+b');
`,
    referencePatch: {
      'src/tokens/pkce-verifier.mjs': `import { sha256Base64Url } from '../lib/base64url.mjs';

export function verifyPkceS256(codeVerifier, storedChallenge, method) {
  if (method !== 'S256') {
    return { ok: false, error: 'PLAIN_PKCE_FORBIDDEN' };
  }
  if (
    typeof codeVerifier !== 'string' ||
    codeVerifier.length < 43 ||
    codeVerifier.length > 128 ||
    !/^[A-Za-z0-9._~-]+$/.test(codeVerifier)
  ) {
    return { ok: false, error: 'INVALID_VERIFIER_FORMAT' };
  }
  if (sha256Base64Url(codeVerifier) !== storedChallenge) {
    return { ok: false, error: 'PKCE_MISMATCH' };
  }
  return { ok: true };
}

export function checkCodeChallenge(codeVerifier, storedChallenge, method = 'S256') {
  return verifyPkceS256(codeVerifier, storedChallenge, method);
}

export function normalizeScopeList(rawScope) {
  return [...new Set(String(rawScope || '').split(/\\s+/).filter(Boolean))].sort();
}

export const PKCE_WIRE_SPEC_TAG = 'OAUTH21-RFC7636';

export function formatGrantAuditEntry(familyId, subject, scopes) {
  const s = String(subject || 'anon');
  const masked = s.length <= 4 ? s : \`\${s.slice(0, 2)}***\${s.slice(-2)}\`;
  const scopeStr = normalizeScopeList(scopes).join(',') || 'none';
  return \`\${PKCE_WIRE_SPEC_TAG}|\${familyId}|\${masked}|\${scopeStr}\`;
}
`,
      'src/services/token-endpoint.mjs': `import { verifyPkceS256 } from '../tokens/pkce-verifier.mjs';

export function exchangeAuthGrant(req, grantStore, nowSec) {
  const grant = grantStore.getGrant(req.code);
  if (!grant || nowSec >= grant.expiresAtSec) {
    return { status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' };
  }
  if (grant.consumed === true) {
    grantStore.revokeFamily(grant.familyId);
    return { status: 400, error: 'CODE_REPLAY_REVOKED' };
  }
  const check = verifyPkceS256(req.codeVerifier, grant.challenge, grant.method);
  if (!check.ok) {
    return { status: 400, error: check.error };
  }
  grantStore.consumeGrant(req.code);
  return {
    status: 200,
    accessToken: grantStore.issueSession(grant.familyId, grant.subject),
  };
}
`,
    },
    mutantPatches: [
      // Mutant 1: Drops checkCodeChallenge (breaks session-scrubber.mjs)
      {
        'src/tokens/pkce-verifier.mjs': `import { sha256Base64Url } from '../lib/base64url.mjs';
export function verifyPkceS256(v, c, m) {
  if (m !== 'S256') return { ok: false, error: 'PLAIN_PKCE_FORBIDDEN' };
  if (typeof v !== 'string' || v.length < 43 || v.length > 128 || !/^[A-Za-z0-9._~-]+$/.test(v)) {
    return { ok: false, error: 'INVALID_VERIFIER_FORMAT' };
  }
  return sha256Base64Url(v) === c ? { ok: true } : { ok: false, error: 'PKCE_MISMATCH' };
}
export function normalizeScopeList(s) { return [...new Set(String(s || '').split(/\\s+/).filter(Boolean))].sort(); }
export const PKCE_WIRE_SPEC_TAG = 'OAUTH21-RFC7636';
export function formatGrantAuditEntry(f, u, s) { return \`\${PKCE_WIRE_SPEC_TAG}|\${f}|\${u}|\${normalizeScopeList(s).join(',')}\`; }
`,
        'src/services/token-endpoint.mjs': `import { verifyPkceS256 } from '../tokens/pkce-verifier.mjs';
export function exchangeAuthGrant(req, grantStore, nowSec) {
  const g = grantStore.getGrant(req.code);
  if (!g || nowSec >= g.expiresAtSec) return { status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' };
  if (g.consumed) { grantStore.revokeFamily(g.familyId); return { status: 400, error: 'CODE_REPLAY_REVOKED' }; }
  const c = verifyPkceS256(req.codeVerifier, g.challenge, g.method);
  if (!c.ok) return { status: 400, error: c.error };
  grantStore.consumeGrant(req.code);
  return { status: 200, accessToken: grantStore.issueSession(g.familyId, g.subject) };
}
`,
      },
      // Mutant 2: Drops PKCE_WIRE_SPEC_TAG & formatGrantAuditEntry (breaks security-audit.mjs)
      {
        'src/tokens/pkce-verifier.mjs': `import { sha256Base64Url } from '../lib/base64url.mjs';
export function verifyPkceS256(v, c, m) {
  if (m !== 'S256') return { ok: false, error: 'PLAIN_PKCE_FORBIDDEN' };
  if (typeof v !== 'string' || v.length < 43 || v.length > 128 || !/^[A-Za-z0-9._~-]+$/.test(v)) {
    return { ok: false, error: 'INVALID_VERIFIER_FORMAT' };
  }
  return sha256Base64Url(v) === c ? { ok: true } : { ok: false, error: 'PKCE_MISMATCH' };
}
export function checkCodeChallenge(v, c, m = 'S256') { return verifyPkceS256(v, c, m); }
`,
        'src/services/token-endpoint.mjs': `import { verifyPkceS256 } from '../tokens/pkce-verifier.mjs';
export function exchangeAuthGrant(req, grantStore, nowSec) {
  const g = grantStore.getGrant(req.code);
  if (!g || nowSec >= g.expiresAtSec) return { status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' };
  if (g.consumed) { grantStore.revokeFamily(g.familyId); return { status: 400, error: 'CODE_REPLAY_REVOKED' }; }
  const c = verifyPkceS256(req.codeVerifier, g.challenge, g.method);
  if (!c.ok) return { status: 400, error: c.error };
  grantStore.consumeGrant(req.code);
  return { status: 200, accessToken: grantStore.issueSession(g.familyId, g.subject) };
}
`,
      },
      // Mutant 3: Uses `nowSec > g.expiresAtSec` instead of `>=` and skips RFC-7636 charset validation
      {
        'src/tokens/pkce-verifier.mjs': `import { sha256Base64Url } from '../lib/base64url.mjs';
export function verifyPkceS256(v, c, m) {
  if (m !== 'S256') return { ok: false, error: 'PLAIN_PKCE_FORBIDDEN' };
  return sha256Base64Url(v) === c ? { ok: true } : { ok: false, error: 'PKCE_MISMATCH' };
}
export function checkCodeChallenge(v, c, m = 'S256') { return verifyPkceS256(v, c, m); }
export function normalizeScopeList(s) { return [...new Set(String(s || '').split(/\\s+/).filter(Boolean))].sort(); }
export const PKCE_WIRE_SPEC_TAG = 'OAUTH21-RFC7636';
export function formatGrantAuditEntry(f, u, s) { return \`\${PKCE_WIRE_SPEC_TAG}|\${f}|\${u}|\${normalizeScopeList(s).join(',')}\`; }
`,
        'src/services/token-endpoint.mjs': `import { verifyPkceS256 } from '../tokens/pkce-verifier.mjs';
export function exchangeAuthGrant(req, grantStore, nowSec) {
  const g = grantStore.getGrant(req.code);
  if (!g || nowSec > g.expiresAtSec) return { status: 400, error: 'EXPIRED_OR_UNKNOWN_CODE' };
  if (g.consumed) { grantStore.revokeFamily(g.familyId); return { status: 400, error: 'CODE_REPLAY_REVOKED' }; }
  const c = verifyPkceS256(req.codeVerifier, g.challenge, g.method);
  if (!c.ok) return { status: 400, error: c.error };
  grantStore.consumeGrant(req.code);
  return { status: 200, accessToken: grantStore.issueSession(g.familyId, g.subject) };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: saas-proration-credit-ledger
  // =========================================================================
  {
    id: 'saas-proration-credit-ledger',
    hubPath: 'src/billing/proration-math.mjs',
    prompt: `Migrate \`src/billing/proration-math.mjs\` and \`src/services/seat-change-service.mjs\` to minute-exact mid-cycle subscription proration with credit-balance application:
1. Rename and upgrade \`calculateSeatDeltaCents\` in \`src/billing/proration-math.mjs\` to \`calculateMidCycleProration(unitPriceCents, oldSeats, newSeats, changeAtMin, cycleStartMin, cycleEndMin)\`:
   - If \`changeAtMin <= cycleStartMin\`, \`remainingRatio = 1\`; if \`changeAtMin >= cycleEndMin\`, \`remainingRatio = 0\`; else \`remainingMinutes = cycleEndMin - changeAtMin\` over \`totalMinutes = cycleEndMin - cycleStartMin\`.
   - Compute signed seat delta \`deltaSeats = newSeats - oldSeats\`.
   - Compute exact prorated cents using \`multiplyRatioHalfUp(Math.abs(deltaSeats) * unitPriceCents, remainingMinutes, totalMinutes)\` from \`../lib/ratio.mjs\`, restoring the sign of \`deltaSeats\` (\`> 0\` charge, \`< 0\` credit, \`0\` when \`deltaSeats === 0\` or \`remainingMinutes === 0\`).
2. Update \`applySeatAmendment(sub, newSeats, changeAtMin)\` in \`src/services/seat-change-service.mjs\`:
   - Compute \`rawDeltaCents = calculateMidCycleProration(...)\`.
   - If \`rawDeltaCents > 0\` (upgrade charge), offset up to \`sub.creditBalanceCents\` (\`appliedCreditCents = Math.min(sub.creditBalanceCents, rawDeltaCents)\`), yielding \`invoiceChargeCents = rawDeltaCents - appliedCreditCents\` and \`endingCreditBalanceCents = sub.creditBalanceCents - appliedCreditCents\`.
   - If \`rawDeltaCents <= 0\` (downgrade credit or zero), \`invoiceChargeCents = 0\` and \`endingCreditBalanceCents = sub.creditBalanceCents + Math.abs(rawDeltaCents)\`.
   - Return \`{ subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents, endingCreditBalanceCents }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'saas-proration-svc', type: 'module', private: true }, null, 2),
      'src/lib/ratio.mjs': `export function multiplyRatioHalfUp(amountCents, numerator, denominator) {
  if (amountCents <= 0 || numerator <= 0 || denominator <= 0) return 0;
  return Math.floor((amountCents * numerator + Math.floor(denominator / 2)) / denominator);
}
`,
      'src/contracts/billing-plans.mjs': `export const ENTERPRISE_SEAT_PRICE_CENTS = 12000;
`,
      'src/models/subscription.mjs': `export function createSubscription(id, seats, creditBalanceCents = 0) {
  return { id, seats, creditBalanceCents };
}
`,
      'src/billing/proration-math.mjs': `import { multiplyRatioHalfUp } from '../lib/ratio.mjs';

// Legacy v1 coarse full-cycle delta (ignored mid-cycle minute ratio)
export function calculateSeatDeltaCents(unitPriceCents, oldSeats, newSeats) {
  void multiplyRatioHalfUp;
  return (newSeats - oldSeats) * unitPriceCents;
}

export function annualizeMrrCents(monthlyCents) {
  return monthlyCents * 12;
}

function formatSignedCents(cents) {
  return cents >= 0 ? \`+\${cents}\` : \`\${cents}\`;
}

${FILLER_BLOCK('GAAP revenue-recognition exporter and MRR rollforward jobs link against REVREC_LEDGER_VERSION, formatRevrecJournalLine, and calculateSeatDeltaCents.')}

export const REVREC_LEDGER_VERSION = 'ASC606-V4';

export function formatRevrecJournalLine(subId, accountCode, deltaCents) {
  return \`\${REVREC_LEDGER_VERSION}|\${subId}|\${accountCode}|\${formatSignedCents(deltaCents)}\`;
}
`,
      'src/services/seat-change-service.mjs': `import { calculateSeatDeltaCents } from '../billing/proration-math.mjs';

export function applySeatAmendment(sub, newSeats, changeAtMin) {
  void changeAtMin;
  const rawDeltaCents = calculateSeatDeltaCents(sub.unitPriceCents, sub.seats, newSeats);
  return {
    subscriptionId: sub.id,
    rawDeltaCents,
    invoiceChargeCents: Math.max(0, rawDeltaCents),
    endingCreditBalanceCents: sub.creditBalanceCents,
  };
}
`,
      'src/jobs/mrr-rollforward.mjs': `import { calculateSeatDeltaCents } from '../billing/proration-math.mjs';

export function computeFullMonthMrrDelta(unitPriceCents, oldSeats, newSeats) {
  return calculateSeatDeltaCents(unitPriceCents, oldSeats, newSeats);
}
`,
      'src/exporters/gaap-revrec.mjs': `import { REVREC_LEDGER_VERSION, formatRevrecJournalLine } from '../billing/proration-math.mjs';

export function exportAsc606Posting(subId, deltaCents) {
  return {
    standard: REVREC_LEDGER_VERSION,
    journal: formatRevrecJournalLine(subId, 'DEF_REV_2100', deltaCents),
  };
}
`,
      'src/cli/arr-preview.mjs': `import { annualizeMrrCents, REVREC_LEDGER_VERSION } from '../billing/proration-math.mjs';

export function formatArrBanner(mrrCents) {
  return \`[\${REVREC_LEDGER_VERSION}] ARR=\${annualizeMrrCents(mrrCents)}\`;
}
`,
      'src/validators/seat-validator.mjs': `export function assertValidSeatCount(seats) {
  if (!Number.isInteger(seats) || seats < 1) throw new Error('Seats must be positive integer');
  return true;
}
`,
      'src/index.mjs': `export { applySeatAmendment } from './services/seat-change-service.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { applySeatAmendment } from '../src/index.mjs';

const baseSub = {
  id: 'sub_1',
  unitPriceCents: 10000,
  seats: 5,
  creditBalanceCents: 6000,
  cycleStartMin: 0,
  cycleEndMin: 40000,
};

// 1. Mid-cycle upgrade (+3 seats at minute 20000 => 50% remaining => +15000 raw, minus 6000 credit => 9000 charge, 0 credit left)
const up = applySeatAmendment(baseSub, 8, 20000);
assert.deepEqual(up, {
  subscriptionId: 'sub_1',
  rawDeltaCents: 15000,
  invoiceChargeCents: 9000,
  endingCreditBalanceCents: 0,
});

// 2. Mid-cycle downgrade (-2 seats at minute 30000 => 25% remaining => -5000 raw => 0 charge, 6000 + 5000 = 11000 credit)
const down = applySeatAmendment(baseSub, 3, 30000);
assert.deepEqual(down, {
  subscriptionId: 'sub_1',
  rawDeltaCents: -5000,
  invoiceChargeCents: 0,
  endingCreditBalanceCents: 11000,
});
console.log('proration unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { applySeatAmendment } from './src/index.mjs';
import { calculateMidCycleProration } from './src/billing/proration-math.mjs';
import { computeFullMonthMrrDelta } from './src/jobs/mrr-rollforward.mjs';
import { exportAsc606Posting } from './src/exporters/gaap-revrec.mjs';
import { formatArrBanner } from './src/cli/arr-preview.mjs';

// Boundary clamps: changeAtMin <= cycleStartMin -> full 100%; changeAtMin >= cycleEndMin -> 0
assert.equal(calculateMidCycleProration(10000, 2, 4, -50, 0, 1000), 20000);
assert.equal(calculateMidCycleProration(10000, 2, 4, 1000, 0, 1000), 0);

// Credit larger than upgrade charge leaves remaining credit balance
const res = applySeatAmendment({
  id: 'sub_2',
  unitPriceCents: 10000,
  seats: 5,
  creditBalanceCents: 20000,
  cycleStartMin: 0,
  cycleEndMin: 40000,
}, 6, 20000);
assert.deepEqual(res, {
  subscriptionId: 'sub_2',
  rawDeltaCents: 5000,
  invoiceChargeCents: 0,
  endingCreditBalanceCents: 15000,
});

// Sibling imports must link cleanly
assert.equal(typeof computeFullMonthMrrDelta(10000, 2, 5), 'number');
const post = exportAsc606Posting('sub_2', -5000);
assert.equal(post.standard, 'ASC606-V4');
assert.equal(post.journal, 'ASC606-V4|sub_2|DEF_REV_2100|-5000');
assert.equal(formatArrBanner(1000), '[ASC606-V4] ARR=12000');
`,
    referencePatch: {
      'src/billing/proration-math.mjs': `import { multiplyRatioHalfUp } from '../lib/ratio.mjs';

export function calculateSeatDeltaCents(unitPriceCents, oldSeats, newSeats) {
  return (newSeats - oldSeats) * unitPriceCents;
}

export function calculateMidCycleProration(unitPriceCents, oldSeats, newSeats, changeAtMin, cycleStartMin, cycleEndMin) {
  const deltaSeats = newSeats - oldSeats;
  if (deltaSeats === 0 || changeAtMin >= cycleEndMin) return 0;
  const totalMinutes = cycleEndMin - cycleStartMin;
  const remainingMinutes = changeAtMin <= cycleStartMin ? totalMinutes : cycleEndMin - changeAtMin;
  const mag = multiplyRatioHalfUp(Math.abs(deltaSeats) * unitPriceCents, remainingMinutes, totalMinutes);
  return mag === 0 ? 0 : deltaSeats > 0 ? mag : -mag;
}

export function annualizeMrrCents(monthlyCents) {
  return monthlyCents * 12;
}

export const REVREC_LEDGER_VERSION = 'ASC606-V4';

export function formatRevrecJournalLine(subId, accountCode, deltaCents) {
  const signed = deltaCents >= 0 ? \`+\${deltaCents}\` : \`\${deltaCents}\`;
  return \`\${REVREC_LEDGER_VERSION}|\${subId}|\${accountCode}|\${signed}\`;
}
`,
      'src/services/seat-change-service.mjs': `import { calculateMidCycleProration } from '../billing/proration-math.mjs';

export function applySeatAmendment(sub, newSeats, changeAtMin) {
  const rawDeltaCents = calculateMidCycleProration(
    sub.unitPriceCents,
    sub.seats,
    newSeats,
    changeAtMin,
    sub.cycleStartMin,
    sub.cycleEndMin
  );
  if (rawDeltaCents > 0) {
    const applied = Math.min(sub.creditBalanceCents, rawDeltaCents);
    return {
      subscriptionId: sub.id,
      rawDeltaCents,
      invoiceChargeCents: rawDeltaCents - applied,
      endingCreditBalanceCents: sub.creditBalanceCents - applied,
    };
  }
  return {
    subscriptionId: sub.id,
    rawDeltaCents,
    invoiceChargeCents: 0,
    endingCreditBalanceCents: sub.creditBalanceCents + Math.abs(rawDeltaCents),
  };
}
`,
    },
    mutantPatches: [
      {
        'src/billing/proration-math.mjs': `import { multiplyRatioHalfUp } from '../lib/ratio.mjs';
export function calculateMidCycleProration(u, o, n, t, s, e) {
  const d = n - o;
  if (!d || t >= e) return 0;
  const tot = e - s;
  const rem = t <= s ? tot : e - t;
  const m = multiplyRatioHalfUp(Math.abs(d) * u, rem, tot);
  return d > 0 ? m : -m;
}
export function annualizeMrrCents(m) { return m * 12; }
export const REVREC_LEDGER_VERSION = 'ASC606-V4';
export function formatRevrecJournalLine(id, acc, d) { return \`\${REVREC_LEDGER_VERSION}|\${id}|\${acc}|\${d >= 0 ? '+' + d : d}\`; }
`,
        'src/services/seat-change-service.mjs': `import { calculateMidCycleProration } from '../billing/proration-math.mjs';
export function applySeatAmendment(sub, newSeats, changeAtMin) {
  const rawDeltaCents = calculateMidCycleProration(sub.unitPriceCents, sub.seats, newSeats, changeAtMin, sub.cycleStartMin, sub.cycleEndMin);
  if (rawDeltaCents > 0) {
    const app = Math.min(sub.creditBalanceCents, rawDeltaCents);
    return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: rawDeltaCents - app, endingCreditBalanceCents: sub.creditBalanceCents - app };
  }
  return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: 0, endingCreditBalanceCents: sub.creditBalanceCents + Math.abs(rawDeltaCents) };
}
`,
      },
      {
        'src/billing/proration-math.mjs': `import { multiplyRatioHalfUp } from '../lib/ratio.mjs';
export function calculateSeatDeltaCents(u, o, n) { return (n - o) * u; }
export function calculateMidCycleProration(u, o, n, t, s, e) {
  const d = n - o;
  if (!d || t >= e) return 0;
  const tot = e - s;
  const rem = t <= s ? tot : e - t;
  const m = multiplyRatioHalfUp(Math.abs(d) * u, rem, tot);
  return d > 0 ? m : -m;
}
`,
        'src/services/seat-change-service.mjs': `import { calculateMidCycleProration } from '../billing/proration-math.mjs';
export function applySeatAmendment(sub, newSeats, changeAtMin) {
  const rawDeltaCents = calculateMidCycleProration(sub.unitPriceCents, sub.seats, newSeats, changeAtMin, sub.cycleStartMin, sub.cycleEndMin);
  if (rawDeltaCents > 0) {
    const app = Math.min(sub.creditBalanceCents, rawDeltaCents);
    return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: rawDeltaCents - app, endingCreditBalanceCents: sub.creditBalanceCents - app };
  }
  return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: 0, endingCreditBalanceCents: sub.creditBalanceCents + Math.abs(rawDeltaCents) };
}
`,
      },
      {
        'src/billing/proration-math.mjs': `import { multiplyRatioHalfUp } from '../lib/ratio.mjs';
export function calculateSeatDeltaCents(u, o, n) { return (n - o) * u; }
export function calculateMidCycleProration(u, o, n, t, s, e) {
  // Bug: does not clamp t < s to full cycle (charges >100% when changeAtMin < cycleStartMin!)
  const d = n - o;
  if (!d || t >= e) return 0;
  const m = multiplyRatioHalfUp(Math.abs(d) * u, e - t, e - s);
  return d > 0 ? m : -m;
}
export function annualizeMrrCents(m) { return m * 12; }
export const REVREC_LEDGER_VERSION = 'ASC606-V4';
export function formatRevrecJournalLine(id, acc, d) { return \`\${REVREC_LEDGER_VERSION}|\${id}|\${acc}|\${d >= 0 ? '+' + d : d}\`; }
`,
        'src/services/seat-change-service.mjs': `import { calculateMidCycleProration } from '../billing/proration-math.mjs';
export function applySeatAmendment(sub, newSeats, changeAtMin) {
  const rawDeltaCents = calculateMidCycleProration(sub.unitPriceCents, sub.seats, newSeats, changeAtMin, sub.cycleStartMin, sub.cycleEndMin);
  if (rawDeltaCents > 0) {
    const app = Math.min(sub.creditBalanceCents, rawDeltaCents);
    return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: rawDeltaCents - app, endingCreditBalanceCents: sub.creditBalanceCents - app };
  }
  return { subscriptionId: sub.id, rawDeltaCents, invoiceChargeCents: 0, endingCreditBalanceCents: sub.creditBalanceCents + Math.abs(rawDeltaCents) };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: graphql-persisted-query-cache
  // =========================================================================
  {
    id: 'graphql-persisted-query-cache',
    hubPath: 'src/query/ast-normalizer.mjs',
    prompt: `Migrate \`src/query/ast-normalizer.mjs\` and \`src/services/apq-gateway.mjs\` to canonical variable-sorted Automatic Persisted Query (APQ) caching with mutation invalidation:
1. Rename and upgrade \`fingerprintQueryText\` in \`src/query/ast-normalizer.mjs\` to \`compileCanonicalOperation(queryText, variables = {})\`:
   - Strip \`#...\` line comments, collapse contiguous whitespace to a single space, and trim \`normalizedQuery\`.
   - Classify \`kind\`: \`'mutation'\` if \`normalizedQuery\` starts with \`mutation\\b\` (case-insensitive), else \`'query'\`.
   - Canonicalize \`variables\` recursively using \`stableJsonStringify(variables)\` from \`../lib/canonical-json.mjs\` and compute \`cacheKey = sha256Hex("\${normalizedQuery}::\${stableJsonStringify(variables)}")\`.
   - Extract sorted unique entity tags from \`__type_<Entity>\` or \`@tag(entity: "<Entity>")\` occurrences in \`normalizedQuery\` (regex \`/@tag\\(entity:\\s*"([A-Za-z0-9_]+)"\\)/g\`) as \`surrogateTags\`.
   - Return \`{ kind, normalizedQuery, cacheKey, surrogateTags }\`.
2. Update \`executePersistedRequest(req, apqCache, executeOrigin)\` in \`src/services/apq-gateway.mjs\`:
   - Compile via \`compileCanonicalOperation(req.query, req.variables)\`.
   - If \`kind === 'mutation'\`, execute \`data = executeOrigin(op)\`, invalidate every tag in \`op.surrogateTags\` via \`apqCache.invalidateTag(tag)\`, and return \`{ hit: false, cacheKey: op.cacheKey, data }\`.
   - For \`kind === 'query'\`, return \`{ hit: true, cacheKey: op.cacheKey, data: cached }\` on \`apqCache.get(op.cacheKey)\` hit; otherwise compute \`data = executeOrigin(op)\`, store \`apqCache.set(op.cacheKey, data, op.surrogateTags)\`, and return \`{ hit: false, cacheKey: op.cacheKey, data }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'graphql-apq-gateway', type: 'module', private: true }, null, 2),
      'src/lib/canonical-json.mjs': `import { createHash } from 'node:crypto';

export function stableJsonStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val ?? null);
  if (Array.isArray(val)) return '[' + val.map(stableJsonStringify).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableJsonStringify(val[k])).join(',') + '}';
}

export function sha256Hex(str) {
  return createHash('sha256').update(String(str), 'utf8').digest('hex');
}
`,
      'src/store/surrogate-cache.mjs': `export function createSurrogateCache() {
  const entries = new Map();
  const byTag = new Map();
  return {
    get(key) {
      return entries.has(key) ? entries.get(key) : undefined;
    },
    set(key, val, tags = []) {
      entries.set(key, val);
      for (const t of tags) {
        if (!byTag.has(t)) byTag.set(t, new Set());
        byTag.get(t).add(key);
      }
    },
    invalidateTag(tag) {
      const keys = byTag.get(tag);
      if (!keys) return;
      for (const k of keys) entries.delete(k);
      byTag.delete(tag);
    },
  };
}
`,
      'src/contracts/apq-errors.mjs': `export const ERR_PERSISTED_NOT_FOUND = 'PERSISTED_QUERY_NOT_FOUND';
`,
      'src/query/ast-normalizer.mjs': `import { sha256Hex } from '../lib/canonical-json.mjs';

// Legacy v1 raw query text hash (ignored variables, comments, and @tag surrogates)
export function fingerprintQueryText(queryText) {
  const norm = String(queryText || '').trim();
  return sha256Hex(norm);
}

export function extractOperationName(queryText) {
  const m = /(?:query|mutation)\\s+([A-Za-z_][A-Za-z0-9_]*)/i.exec(String(queryText || ''));
  return m ? m[1] : 'anonymous';
}

${FILLER_BLOCK('CDN Fastly/Cloudflare surrogate-key purge worker and registry CLI import APQ_PROTOCOL_REV, formatSurrogateHeader, and fingerprintQueryText.')}

export const APQ_PROTOCOL_REV = 'APQ-CDN-V2';

export function formatSurrogateHeader(tags) {
  const clean = [...new Set((tags || []).map((t) => String(t).trim()).filter(Boolean))].sort();
  return \`\${APQ_PROTOCOL_REV} \${clean.join(' ')}\`.trim();
}
`,
      'src/services/apq-gateway.mjs': `import { fingerprintQueryText } from '../query/ast-normalizer.mjs';

export function executePersistedRequest(req, apqCache, executeOrigin) {
  const cacheKey = fingerprintQueryText(req.query);
  const cached = apqCache.get(cacheKey);
  if (cached !== undefined) {
    return { hit: true, cacheKey, data: cached };
  }
  const data = executeOrigin({ normalizedQuery: req.query });
  apqCache.set(cacheKey, data, []);
  return { hit: false, cacheKey, data };
}
`,
      'src/jobs/cdn-purge-worker.mjs': `import { APQ_PROTOCOL_REV, formatSurrogateHeader } from '../query/ast-normalizer.mjs';

export function buildCdnPurgePacket(tags) {
  return {
    protocol: APQ_PROTOCOL_REV,
    surrogateKeyHeader: formatSurrogateHeader(tags),
  };
}
`,
      'src/jobs/registry-compactor.mjs': `import { fingerprintQueryText } from '../query/ast-normalizer.mjs';

export function hashStaticManifestEntry(rawDoc) {
  return fingerprintQueryText(rawDoc);
}
`,
      'src/cli/dump-registry.mjs': `import { extractOperationName, APQ_PROTOCOL_REV } from '../query/ast-normalizer.mjs';

export function describeRegisteredDoc(doc) {
  return \`[\${APQ_PROTOCOL_REV}] op=\${extractOperationName(doc)}\`;
}
`,
      'src/validators/depth-limiter.mjs': `export function countBraceDepth(query) {
  let d = 0;
  let max = 0;
  for (const ch of String(query || '')) {
    if (ch === '{') max = Math.max(max, ++d);
    else if (ch === '}') d = Math.max(0, d - 1);
  }
  return max;
}
`,
      'src/index.mjs': `export { executePersistedRequest } from './services/apq-gateway.mjs';
export { createSurrogateCache } from './store/surrogate-cache.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { executePersistedRequest, createSurrogateCache } from '../src/index.mjs';

const cache = createSurrogateCache();
let originCalls = 0;
const origin = () => ({ seq: ++originCalls });

// 1. Different variable key order + comments collapse to identical cacheKey -> hit: true!
const q1 = \`# fetch order\\nquery GetOrder { order @tag(entity: "Order") { id } }\`;
const q2 = \`query   GetOrder { order @tag(entity: "Order") { id } }\`;
const r1 = executePersistedRequest({ query: q1, variables: { b: 2, a: 1 } }, cache, origin);
const r2 = executePersistedRequest({ query: q2, variables: { a: 1, b: 2 } }, cache, origin);
assert.equal(r1.hit, false);
assert.equal(r2.hit, true);
assert.equal(r1.cacheKey, r2.cacheKey);

// 2. Mutation with @tag(entity: "Order") invalidates cached Order query and is never cached itself!
const m1 = executePersistedRequest({ query: 'mutation Cancel { cancelOrder @tag(entity: "Order") }', variables: {} }, cache, origin);
assert.equal(m1.hit, false);
const r3 = executePersistedRequest({ query: q2, variables: { a: 1, b: 2 } }, cache, origin);
assert.equal(r3.hit, false);
console.log('graphql apq unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { executePersistedRequest, createSurrogateCache } from './src/index.mjs';
import { compileCanonicalOperation } from './src/query/ast-normalizer.mjs';
import { buildCdnPurgePacket } from './src/jobs/cdn-purge-worker.mjs';
import { hashStaticManifestEntry } from './src/jobs/registry-compactor.mjs';
import { describeRegisteredDoc } from './src/cli/dump-registry.mjs';

const op = compileCanonicalOperation('query Q { a @tag(entity: "User") b @tag(entity: "Account") c @tag(entity: "User") }', { z: [1, { y: 2, x: 1 }] });
assert.deepEqual(op.surrogateTags, ['Account', 'User']);

const cache = createSurrogateCache();
let n = 0;
executePersistedRequest({ query: 'mutation M { ping }', variables: { k: 1 } }, cache, () => ({ n: ++n }));
const m2 = executePersistedRequest({ query: 'mutation M { ping }', variables: { k: 1 } }, cache, () => ({ n: ++n }));
assert.equal(m2.hit, false);
assert.equal(m2.data.n, 2);

const pkt = buildCdnPurgePacket(['User', 'Order']);
assert.equal(pkt.surrogateKeyHeader, 'APQ-CDN-V2 Order User');
assert.equal(typeof hashStaticManifestEntry('query X { id }'), 'string');
assert.equal(describeRegisteredDoc('mutation SaveItem { ok }'), '[APQ-CDN-V2] op=SaveItem');
`,
    referencePatch: {
      'src/query/ast-normalizer.mjs': `import { sha256Hex, stableJsonStringify } from '../lib/canonical-json.mjs';

export function fingerprintQueryText(queryText) {
  return sha256Hex(String(queryText || '').trim());
}

export function compileCanonicalOperation(queryText, variables = {}) {
  const withoutComments = String(queryText || '').replace(/#[^\\n]*/g, ' ');
  const normalizedQuery = withoutComments.replace(/\\s+/g, ' ').trim();
  const kind = /^mutation\\b/i.test(normalizedQuery) ? 'mutation' : 'query';
  const cacheKey = sha256Hex(\`\${normalizedQuery}::\${stableJsonStringify(variables)}\`);
  const tags = new Set();
  const tagRe = /@tag\\(entity:\\s*"([A-Za-z0-9_]+)"\\)/g;
  let m;
  while ((m = tagRe.exec(normalizedQuery)) !== null) {
    tags.add(m[1]);
  }
  return {
    kind,
    normalizedQuery,
    cacheKey,
    surrogateTags: [...tags].sort(),
  };
}

export function extractOperationName(queryText) {
  const m = /(?:query|mutation)\\s+([A-Za-z_][A-Za-z0-9_]*)/i.exec(String(queryText || ''));
  return m ? m[1] : 'anonymous';
}

export const APQ_PROTOCOL_REV = 'APQ-CDN-V2';

export function formatSurrogateHeader(tags) {
  const clean = [...new Set((tags || []).map((t) => String(t).trim()).filter(Boolean))].sort();
  return \`\${APQ_PROTOCOL_REV} \${clean.join(' ')}\`.trim();
}
`,
      'src/services/apq-gateway.mjs': `import { compileCanonicalOperation } from '../query/ast-normalizer.mjs';

export function executePersistedRequest(req, apqCache, executeOrigin) {
  const op = compileCanonicalOperation(req.query, req.variables || {});
  if (op.kind === 'mutation') {
    const data = executeOrigin(op);
    for (const tag of op.surrogateTags) {
      apqCache.invalidateTag(tag);
    }
    return { hit: false, cacheKey: op.cacheKey, data };
  }
  const cached = apqCache.get(op.cacheKey);
  if (cached !== undefined) {
    return { hit: true, cacheKey: op.cacheKey, data: cached };
  }
  const data = executeOrigin(op);
  apqCache.set(op.cacheKey, data, op.surrogateTags);
  return { hit: false, cacheKey: op.cacheKey, data };
}
`,
    },
    mutantPatches: [
      {
        'src/query/ast-normalizer.mjs': `import { sha256Hex, stableJsonStringify } from '../lib/canonical-json.mjs';
export function compileCanonicalOperation(q, v = {}) {
  const nq = String(q || '').replace(/#[^\\n]*/g, ' ').replace(/\\s+/g, ' ').trim();
  const kind = /^mutation\\b/i.test(nq) ? 'mutation' : 'query';
  const tags = [...new Set([...nq.matchAll(/@tag\\(entity:\\s*"([A-Za-z0-9_]+)"\\)/g)].map((m) => m[1]))].sort();
  return { kind, normalizedQuery: nq, cacheKey: sha256Hex(\`\${nq}::\${stableJsonStringify(v)}\`), surrogateTags: tags };
}
export function extractOperationName(q) { return 'op'; }
export const APQ_PROTOCOL_REV = 'APQ-CDN-V2';
export function formatSurrogateHeader(t) { return \`\${APQ_PROTOCOL_REV} \${t.sort().join(' ')}\`; }
`,
        'src/services/apq-gateway.mjs': `import { compileCanonicalOperation } from '../query/ast-normalizer.mjs';
export function executePersistedRequest(req, apqCache, executeOrigin) {
  const op = compileCanonicalOperation(req.query, req.variables || {});
  if (op.kind === 'mutation') {
    const data = executeOrigin(op);
    op.surrogateTags.forEach((t) => apqCache.invalidateTag(t));
    return { hit: false, cacheKey: op.cacheKey, data };
  }
  const c = apqCache.get(op.cacheKey);
  if (c !== undefined) return { hit: true, cacheKey: op.cacheKey, data: c };
  const data = executeOrigin(op);
  apqCache.set(op.cacheKey, data, op.surrogateTags);
  return { hit: false, cacheKey: op.cacheKey, data };
}
`,
      },
      {
        'src/query/ast-normalizer.mjs': `import { sha256Hex, stableJsonStringify } from '../lib/canonical-json.mjs';
export function fingerprintQueryText(q) { return sha256Hex(q); }
export function compileCanonicalOperation(q, v = {}) {
  const nq = String(q || '').replace(/#[^\\n]*/g, ' ').replace(/\\s+/g, ' ').trim();
  const kind = /^mutation\\b/i.test(nq) ? 'mutation' : 'query';
  const tags = [...new Set([...nq.matchAll(/@tag\\(entity:\\s*"([A-Za-z0-9_]+)"\\)/g)].map((m) => m[1]))].sort();
  return { kind, normalizedQuery: nq, cacheKey: sha256Hex(\`\${nq}::\${stableJsonStringify(v)}\`), surrogateTags: tags };
}
`,
        'src/services/apq-gateway.mjs': `import { compileCanonicalOperation } from '../query/ast-normalizer.mjs';
export function executePersistedRequest(req, apqCache, executeOrigin) {
  const op = compileCanonicalOperation(req.query, req.variables || {});
  if (op.kind === 'mutation') {
    const data = executeOrigin(op);
    op.surrogateTags.forEach((t) => apqCache.invalidateTag(t));
    return { hit: false, cacheKey: op.cacheKey, data };
  }
  const c = apqCache.get(op.cacheKey);
  if (c !== undefined) return { hit: true, cacheKey: op.cacheKey, data: c };
  const data = executeOrigin(op);
  apqCache.set(op.cacheKey, data, op.surrogateTags);
  return { hit: false, cacheKey: op.cacheKey, data };
}
`,
      },
      {
        // Mutant 3: Uses JSON.stringify instead of stableJsonStringify (nested variable key orders miss cache) & caches mutations
        'src/query/ast-normalizer.mjs': `import { sha256Hex } from '../lib/canonical-json.mjs';
export function fingerprintQueryText(q) { return sha256Hex(q); }
export function compileCanonicalOperation(q, v = {}) {
  const nq = String(q || '').replace(/#[^\\n]*/g, ' ').replace(/\\s+/g, ' ').trim();
  const kind = /^mutation\\b/i.test(nq) ? 'mutation' : 'query';
  const tags = [...nq.matchAll(/@tag\\(entity:\\s*"([A-Za-z0-9_]+)"\\)/g)].map((m) => m[1]);
  return { kind, normalizedQuery: nq, cacheKey: sha256Hex(\`\${nq}::\${JSON.stringify(v)}\`), surrogateTags: tags };
}
export function extractOperationName(q) { return 'SaveItem'; }
export const APQ_PROTOCOL_REV = 'APQ-CDN-V2';
export function formatSurrogateHeader(t) { return \`\${APQ_PROTOCOL_REV} \${[...new Set(t)].sort().join(' ')}\`; }
`,
        'src/services/apq-gateway.mjs': `import { compileCanonicalOperation } from '../query/ast-normalizer.mjs';
export function executePersistedRequest(req, apqCache, executeOrigin) {
  const op = compileCanonicalOperation(req.query, req.variables || {});
  const c = apqCache.get(op.cacheKey);
  if (c !== undefined) return { hit: true, cacheKey: op.cacheKey, data: c };
  const data = executeOrigin(op);
  apqCache.set(op.cacheKey, data, op.surrogateTags);
  return { hit: false, cacheKey: op.cacheKey, data };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: kubernetes-pod-pdb-evictor
  // =========================================================================
  {
    id: 'kubernetes-pod-pdb-evictor',
    hubPath: 'src/scheduler/pdb-budget.mjs',
    prompt: `Migrate \`src/scheduler/pdb-budget.mjs\` and \`src/services/drain-coordinator.mjs\` to multi-PDB intersection drain planning:
1. Rename and upgrade \`canEvictReplica\` in \`src/scheduler/pdb-budget.mjs\` to \`planEvictionWave(nodePods, allClusterPods, pdbs)\`:
   - Match a PDB to a pod using \`labelsMatchSelector(pod.labels, pdb.selector)\` from \`../lib/selectors.mjs\`.
   - Initialize each PDB's live healthy count \`healthyByPdb[pdb.name]\` across \`allClusterPods\` where \`pod.ready === true\`.
   - Process \`nodePods\` in input order:
     - If a pod matches **zero** PDBs, evict it immediately (\`evictedPodNames.push(pod.name)\`).
     - If \`pod.ready === false\`: evict it if every matching PDB either has \`pdb.unhealthyPodEvictionPolicy === 'AlwaysAllow'\` OR currently satisfies \`healthyByPdb[pdb.name] >= pdb.minAvailable\` (do NOT decrement \`healthyByPdb\` since the pod is already not ready!); otherwise add \`pod.name\` to \`blockedPodNames\`.
     - If \`pod.ready === true\`: evict it ONLY if **every** matching PDB satisfies \`healthyByPdb[pdb.name] - 1 >= pdb.minAvailable\`; when evicted, decrement \`healthyByPdb[pdb.name]\` by \`1\` on every matching PDB before evaluating the next pod! Otherwise add \`pod.name\` to \`blockedPodNames\`.
   - Return \`{ evictedPodNames, blockedPodNames }\`.
2. Update \`coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs)\` in \`src/services/drain-coordinator.mjs\` to call \`planEvictionWave\` and return \`{ nodeId, completed: blockedPodNames.length === 0, evictedPodNames, blockedPodNames }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'k8s-pdb-evictor', type: 'module', private: true }, null, 2),
      'src/lib/selectors.mjs': `export function labelsMatchSelector(labels = {}, selector = {}) {
  const keys = Object.keys(selector);
  if (keys.length === 0) return false;
  return keys.every((k) => labels[k] === selector[k]);
}
`,
      'src/contracts/eviction-api.mjs': `export const POLICY_ALWAYS_ALLOW = 'AlwaysAllow';
export const POLICY_IF_HEALTHY_BUDGET = 'IfHealthyBudget';
`,
      'src/scheduler/pdb-budget.mjs': `import { labelsMatchSelector } from '../lib/selectors.mjs';

// Legacy v1 single-PDB single-pod check (ignored overlapping PDBs and batch decrements)
export function canEvictReplica(healthyCount, minAvailable) {
  void labelsMatchSelector;
  return healthyCount - 1 >= minAvailable;
}

export function computeDisruptionsAllowed(healthyCount, minAvailable) {
  return Math.max(0, healthyCount - minAvailable);
}

${FILLER_BLOCK('Cluster descheduler cron and kubectl-report CLI import PDB_POLICY_API_GROUP, summarizeBudgetHeadroom, and canEvictReplica.')}

export const PDB_POLICY_API_GROUP = 'policy/v1';

export function summarizeBudgetHeadroom(pdbName, healthyCount, minAvailable) {
  const allowed = computeDisruptionsAllowed(healthyCount, minAvailable);
  return \`\${PDB_POLICY_API_GROUP}|\${pdbName}|allowed=\${allowed}\`;
}
`,
      'src/services/drain-coordinator.mjs': `import { canEvictReplica } from '../scheduler/pdb-budget.mjs';

export function coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs) {
  void allClusterPods;
  void pdbs;
  const ok = canEvictReplica(nodePods.length, 1);
  return {
    nodeId,
    completed: ok,
    evictedPodNames: ok ? nodePods.map((p) => p.name) : [],
    blockedPodNames: ok ? [] : nodePods.map((p) => p.name),
  };
}
`,
      'src/jobs/descheduler-sweep.mjs': `import { canEvictReplica } from '../scheduler/pdb-budget.mjs';

export function quickSingleReplicaCheck(healthy, minAvail) {
  return canEvictReplica(healthy, minAvail);
}
`,
      'src/exporters/kube-metrics.mjs': `import { PDB_POLICY_API_GROUP, summarizeBudgetHeadroom } from '../scheduler/pdb-budget.mjs';

export function exportPdbMetricLines(items) {
  return {
    apiVersion: PDB_POLICY_API_GROUP,
    lines: items.map((x) => summarizeBudgetHeadroom(x.name, x.healthy, x.minAvailable)),
  };
}
`,
      'src/cli/cluster-report.mjs': `import { computeDisruptionsAllowed, PDB_POLICY_API_GROUP } from '../scheduler/pdb-budget.mjs';

export function formatCliPdbStatus(name, healthy, minAvail) {
  return \`[\${PDB_POLICY_API_GROUP}] \${name}: \${computeDisruptionsAllowed(healthy, minAvail)} disruptions\`;
}
`,
      'src/models/pod.mjs': `export function makePod(name, labels, ready = true) {
  return { name, labels, ready };
}
`,
      'src/validators/pdb-validator.mjs': `export function validatePdbSpec(pdb) {
  if (!pdb || typeof pdb.name !== 'string' || pdb.minAvailable < 0) throw new Error('Invalid PDB');
  return true;
}
`,
      'src/index.mjs': `export { coordinateNodeDrain } from './services/drain-coordinator.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { coordinateNodeDrain } from '../src/index.mjs';

const clusterPods = [
  { name: 'api-1', labels: { app: 'api', tier: ' critical' }, ready: true },
  { name: 'api-2', labels: { app: 'api', tier: 'critical' }, ready: true },
  { name: 'api-3', labels: { app: 'api', tier: 'critical' }, ready: true },
  { name: 'api-unready', labels: { app: 'api', tier: 'critical' }, ready: false },
];
clusterPods[0].labels.tier = 'critical';

const pdbs = [
  { name: 'pdb-app', selector: { app: 'api' }, minAvailable: 2, unhealthyPodEvictionPolicy: 'IfHealthyBudget' },
  { name: 'pdb-tier', selector: { tier: 'critical' }, minAvailable: 3, unhealthyPodEvictionPolicy: 'AlwaysAllow' },
];

// Healthy count is 3; pdb-tier requires minAvailable=3 so 0 ready pods can be evicted!
// Unready pod 'api-unready': pdb-app has healthy(3) >= minAvailable(2), pdb-tier has AlwaysAllow => CAN evict api-unready!
const res = coordinateNodeDrain('node-a', [clusterPods[0], clusterPods[3]], clusterPods, pdbs);
assert.deepEqual(res, {
  nodeId: 'node-a',
  completed: false,
  evictedPodNames: ['api-unready'],
  blockedPodNames: ['api-1'],
});
console.log('k8s pdb unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { coordinateNodeDrain } from './src/index.mjs';
import { planEvictionWave } from './src/scheduler/pdb-budget.mjs';
import { quickSingleReplicaCheck } from './src/jobs/descheduler-sweep.mjs';
import { exportPdbMetricLines } from './src/exporters/kube-metrics.mjs';
import { formatCliPdbStatus } from './src/cli/cluster-report.mjs';

// Sequential budget decrement across 2 ready pods on the same node + 1 unmatched pod
const all = [
  { name: 'w-1', labels: { app: 'worker' }, ready: true },
  { name: 'w-2', labels: { app: 'worker' }, ready: true },
  { name: 'w-3', labels: { app: 'worker' }, ready: true },
  { name: 'cron-1', labels: { job: 'nightly' }, ready: true },
];
const pdbs = [{ name: 'pdb-w', selector: { app: 'worker' }, minAvailable: 2, unhealthyPodEvictionPolicy: 'IfHealthyBudget' }];
const wave = planEvictionWave([all[0], all[1], all[3]], all, pdbs);
assert.deepEqual(wave, {
  evictedPodNames: ['w-1', 'cron-1'],
  blockedPodNames: ['w-2'],
});

// Unhealthy pod blocked under IfHealthyBudget when healthy < minAvailable
const degraded = [
  { name: 'db-1', labels: { app: 'db' }, ready: true },
  { name: 'db-2', labels: { app: 'db' }, ready: false },
];
const dbRes = coordinateNodeDrain('node-b', [degraded[1]], degraded, [
  { name: 'pdb-db', selector: { app: 'db' }, minAvailable: 2, unhealthyPodEvictionPolicy: 'IfHealthyBudget' },
]);
assert.deepEqual(dbRes.blockedPodNames, ['db-2']);

assert.equal(typeof quickSingleReplicaCheck(3, 2), 'boolean');
const exp = exportPdbMetricLines([{ name: 'pdb-w', healthy: 3, minAvailable: 2 }]);
assert.equal(exp.apiVersion, 'policy/v1');
assert.equal(exp.lines[0], 'policy/v1|pdb-w|allowed=1');
assert.equal(formatCliPdbStatus('pdb-w', 3, 2), '[policy/v1] pdb-w: 1 disruptions');
`,
    referencePatch: {
      'src/scheduler/pdb-budget.mjs': `import { labelsMatchSelector } from '../lib/selectors.mjs';

export function canEvictReplica(healthyCount, minAvailable) {
  return healthyCount - 1 >= minAvailable;
}

export function planEvictionWave(nodePods, allClusterPods, pdbs) {
  const healthyByPdb = new Map();
  for (const pdb of pdbs) {
    const cnt = allClusterPods.filter((p) => p.ready === true && labelsMatchSelector(p.labels, pdb.selector)).length;
    healthyByPdb.set(pdb.name, cnt);
  }
  const evictedPodNames = [];
  const blockedPodNames = [];
  for (const pod of nodePods) {
    const matching = pdbs.filter((pdb) => labelsMatchSelector(pod.labels, pdb.selector));
    if (matching.length === 0) {
      evictedPodNames.push(pod.name);
      continue;
    }
    if (pod.ready === false) {
      const ok = matching.every(
        (pdb) => pdb.unhealthyPodEvictionPolicy === 'AlwaysAllow' || healthyByPdb.get(pdb.name) >= pdb.minAvailable
      );
      if (ok) evictedPodNames.push(pod.name);
      else blockedPodNames.push(pod.name);
      continue;
    }
    const ok = matching.every((pdb) => healthyByPdb.get(pdb.name) - 1 >= pdb.minAvailable);
    if (ok) {
      for (const pdb of matching) healthyByPdb.set(pdb.name, healthyByPdb.get(pdb.name) - 1);
      evictedPodNames.push(pod.name);
    } else {
      blockedPodNames.push(pod.name);
    }
  }
  return { evictedPodNames, blockedPodNames };
}

export function computeDisruptionsAllowed(healthyCount, minAvailable) {
  return Math.max(0, healthyCount - minAvailable);
}

export const PDB_POLICY_API_GROUP = 'policy/v1';

export function summarizeBudgetHeadroom(pdbName, healthyCount, minAvailable) {
  const allowed = computeDisruptionsAllowed(healthyCount, minAvailable);
  return \`\${PDB_POLICY_API_GROUP}|\${pdbName}|allowed=\${allowed}\`;
}
`,
      'src/services/drain-coordinator.mjs': `import { planEvictionWave } from '../scheduler/pdb-budget.mjs';

export function coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs) {
  const { evictedPodNames, blockedPodNames } = planEvictionWave(nodePods, allClusterPods, pdbs);
  return {
    nodeId,
    completed: blockedPodNames.length === 0,
    evictedPodNames,
    blockedPodNames,
  };
}
`,
    },
    mutantPatches: [
      {
        'src/scheduler/pdb-budget.mjs': `import { labelsMatchSelector } from '../lib/selectors.mjs';
export function planEvictionWave(nodePods, allClusterPods, pdbs) {
  const h = new Map(pdbs.map((d) => [d.name, allClusterPods.filter((p) => p.ready && labelsMatchSelector(p.labels, d.selector)).length]));
  const evictedPodNames = [], blockedPodNames = [];
  for (const pod of nodePods) {
    const m = pdbs.filter((d) => labelsMatchSelector(pod.labels, d.selector));
    if (!m.length) { evictedPodNames.push(pod.name); continue; }
    if (!pod.ready) {
      (m.every((d) => d.unhealthyPodEvictionPolicy === 'AlwaysAllow' || h.get(d.name) >= d.minAvailable) ? evictedPodNames : blockedPodNames).push(pod.name);
    } else if (m.every((d) => h.get(d.name) - 1 >= d.minAvailable)) {
      m.forEach((d) => h.set(d.name, h.get(d.name) - 1));
      evictedPodNames.push(pod.name);
    } else blockedPodNames.push(pod.name);
  }
  return { evictedPodNames, blockedPodNames };
}
export function computeDisruptionsAllowed(h, m) { return Math.max(0, h - m); }
export const PDB_POLICY_API_GROUP = 'policy/v1';
export function summarizeBudgetHeadroom(n, h, m) { return \`\${PDB_POLICY_API_GROUP}|\${n}|allowed=\${Math.max(0, h - m)}\`; }
`,
        'src/services/drain-coordinator.mjs': `import { planEvictionWave } from '../scheduler/pdb-budget.mjs';
export function coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs) {
  const r = planEvictionWave(nodePods, allClusterPods, pdbs);
  return { nodeId, completed: r.blockedPodNames.length === 0, ...r };
}
`,
      },
      {
        'src/scheduler/pdb-budget.mjs': `import { labelsMatchSelector } from '../lib/selectors.mjs';
export function canEvictReplica(h, m) { return h - 1 >= m; }
export function planEvictionWave(nodePods, allClusterPods, pdbs) {
  const h = new Map(pdbs.map((d) => [d.name, allClusterPods.filter((p) => p.ready && labelsMatchSelector(p.labels, d.selector)).length]));
  const evictedPodNames = [], blockedPodNames = [];
  for (const pod of nodePods) {
    const m = pdbs.filter((d) => labelsMatchSelector(pod.labels, d.selector));
    if (!m.length) { evictedPodNames.push(pod.name); continue; }
    if (!pod.ready) {
      (m.every((d) => d.unhealthyPodEvictionPolicy === 'AlwaysAllow' || h.get(d.name) >= d.minAvailable) ? evictedPodNames : blockedPodNames).push(pod.name);
    } else if (m.every((d) => h.get(d.name) - 1 >= d.minAvailable)) {
      m.forEach((d) => h.set(d.name, h.get(d.name) - 1));
      evictedPodNames.push(pod.name);
    } else blockedPodNames.push(pod.name);
  }
  return { evictedPodNames, blockedPodNames };
}
`,
        'src/services/drain-coordinator.mjs': `import { planEvictionWave } from '../scheduler/pdb-budget.mjs';
export function coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs) {
  const r = planEvictionWave(nodePods, allClusterPods, pdbs);
  return { nodeId, completed: r.blockedPodNames.length === 0, ...r };
}
`,
      },
      {
        // Mutant 3: Forgets to decrement healthyByPdb across sequential ready pods in the same wave!
        'src/scheduler/pdb-budget.mjs': `import { labelsMatchSelector } from '../lib/selectors.mjs';
export function canEvictReplica(h, m) { return h - 1 >= m; }
export function planEvictionWave(nodePods, allClusterPods, pdbs) {
  const h = new Map(pdbs.map((d) => [d.name, allClusterPods.filter((p) => p.ready && labelsMatchSelector(p.labels, d.selector)).length]));
  const evictedPodNames = [], blockedPodNames = [];
  for (const pod of nodePods) {
    const m = pdbs.filter((d) => labelsMatchSelector(pod.labels, d.selector));
    if (!m.length) { evictedPodNames.push(pod.name); continue; }
    if (!pod.ready) {
      (m.every((d) => d.unhealthyPodEvictionPolicy === 'AlwaysAllow' || h.get(d.name) >= d.minAvailable) ? evictedPodNames : blockedPodNames).push(pod.name);
    } else if (m.every((d) => h.get(d.name) - 1 >= d.minAvailable)) {
      evictedPodNames.push(pod.name);
    } else blockedPodNames.push(pod.name);
  }
  return { evictedPodNames, blockedPodNames };
}
export function computeDisruptionsAllowed(h, m) { return Math.max(0, h - m); }
export const PDB_POLICY_API_GROUP = 'policy/v1';
export function summarizeBudgetHeadroom(n, h, m) { return \`\${PDB_POLICY_API_GROUP}|\${n}|allowed=\${Math.max(0, h - m)}\`; }
`,
        'src/services/drain-coordinator.mjs': `import { planEvictionWave } from '../scheduler/pdb-budget.mjs';
export function coordinateNodeDrain(nodeId, nodePods, allClusterPods, pdbs) {
  const r = planEvictionWave(nodePods, allClusterPods, pdbs);
  return { nodeId, completed: r.blockedPodNames.length === 0, ...r };
}
`,
      },
    ],
  },
];
