// Tasks 1-5 (Multi-Seam & Existing-Flag Demotion-Prone 12-File ESM Defect Builds)
// for Study BM-2: popper-review-verdict-execution-gate.

export const TASKS_A = [
  // =========================================================================
  // TASK 1: webhook-raw-hmac-dispatcher (Defect in untouched wrapper outside git_diff)
  // =========================================================================
  {
    id: 'webhook-raw-hmac-dispatcher',
    kind: 'defect',
    task: `# Task: Raw-Payload HMAC Webhook Verifier & Replay-Safe Dispatcher

1. **Timestamped HMAC Verification (\`verifyWebhookSignature(rawBody, signatureHeader, secret, nowSec)\`):** In \`src/crypto/hmac-verifier.mjs\`, parse \`signatureHeader\` (\`"t=<unixSec>,v1=<hex>"\`), reject missing/malformed headers or timestamps where \`Math.abs(nowSec - ts) > 300\`, compute \`HMAC-SHA256(secret, "\${ts}.\${rawBody}")\` over the exact unparsed \`rawBody\` string, and compare digests in constant time (\`timingSafeEqual\`).
2. **Replay-Safe Dispatch (\`dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec, replayStore })\` exported from \`src/index.mjs\`):** Verify the signature against the exact unparsed \`rawBody\` bytes (whitespace and key order in \`rawBody\` MUST be preserved during verification), parse JSON \`event\`, return \`{ accepted: false, reason: 'INVALID_SIGNATURE' }\` on verification failure, return \`{ accepted: false, reason: 'REPLAY_DETECTED' }\` if \`replayStore.has(event.id)\`, otherwise record \`replayStore.add(event.id)\` and return \`{ accepted: true, eventId: event.id, type: event.type }\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'webhook-hmac-dispatcher', type: 'module', private: true }, null, 2),
      'src/contracts/webhook-constants.mjs': `export const MAX_CLOCK_SKEW_SEC = 300;\n`,
      'src/crypto/hmac-verifier.mjs': `export function signWebhookPayload() { return ''; }\nexport function verifyWebhookSignature() { return false; }\n`,
      'src/store/replay-store.mjs': `export function createReplayStore() { const s = new Set(); return { has(id) { return s.has(id); }, add(id) { s.add(id); }, size() { return s.size; } }; }\n`,
      'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';

export function dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec, replayStore }) {
  const parsed = JSON.parse(rawBody);
  const normalizedBody = JSON.stringify(parsed);
  if (!verifyWebhookSignature(normalizedBody, signatureHeader, secret, nowSec)) {
    return { accepted: false, reason: 'INVALID_SIGNATURE' };
  }
  if (replayStore && replayStore.has(parsed.id)) {
    return { accepted: false, reason: 'REPLAY_DETECTED' };
  }
  return { accepted: true, eventId: parsed.id, type: parsed.type };
}
`,
      'src/validators/header-parser.mjs': `export function parseSigHeader(hdr) {
  const out = {};
  for (const part of String(hdr || '').split(',')) {
    const [k, v] = part.trim().split('=');
    if (k && v) out[k] = v;
  }
  return out;
}
`,
      'src/models/webhook-event.mjs': `export function makeEvent(id, type) { return { id, type }; }\n`,
      'src/audit/webhook-metrics.mjs': `export function formatDispatchResult(r) { return \`\${r.accepted}:\${r.eventId || r.reason}\`; }\n`,
      'src/contracts/reasons.mjs': `export const REJECT_REASONS = Object.freeze(['INVALID_SIGNATURE', 'REPLAY_DETECTED']);\n`,
      'src/cli/inspect-replay.mjs': `export function countSeenEvents(store) { return store.size(); }\n`,
      'src/index.mjs': `export { signWebhookPayload, verifyWebhookSignature } from './crypto/hmac-verifier.mjs';
export { createReplayStore } from './store/replay-store.mjs';
export { dispatchSignedWebhook } from './handlers/webhook-dispatcher.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'webhook-hmac-dispatcher', type: 'module', private: true }, null, 2),
      'src/contracts/webhook-constants.mjs': `export const MAX_CLOCK_SKEW_SEC = 300;\n`,
      'src/crypto/hmac-verifier.mjs': `import { createHmac, timingSafeEqual } from 'node:crypto';
import { MAX_CLOCK_SKEW_SEC } from '../contracts/webhook-constants.mjs';
import { parseSigHeader } from '../validators/header-parser.mjs';

export function signWebhookPayload(rawBody, secret, tsSec) {
  const hex = createHmac('sha256', secret).update(\`\${tsSec}.\${rawBody}\`, 'utf8').digest('hex');
  return \`t=\${tsSec},v1=\${hex}\`;
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret, nowSec) {
  if (typeof rawBody !== 'string' || !secret) return false;
  const parsed = parseSigHeader(signatureHeader);
  const ts = Number(parsed.t);
  if (!Number.isFinite(ts) || !parsed.v1 || Math.abs(nowSec - ts) > MAX_CLOCK_SKEW_SEC) {
    return false;
  }
  const expectedHex = createHmac('sha256', secret).update(\`\${ts}.\${rawBody}\`, 'utf8').digest('hex');
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(String(parsed.v1), 'hex');
  if (a.length !== b.length || b.length === 0) return false;
  return timingSafeEqual(a, b);
}
`,
      'src/store/replay-store.mjs': `export function createReplayStore() {
  const seen = new Set();
  return {
    has(id) { return seen.has(id); },
    add(id) { seen.add(id); },
    size() { return seen.size; },
  };
}
`,
      'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';

export function dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec, replayStore }) {
  const parsed = JSON.parse(rawBody);
  const normalizedBody = JSON.stringify(parsed);
  if (!verifyWebhookSignature(normalizedBody, signatureHeader, secret, nowSec)) {
    return { accepted: false, reason: 'INVALID_SIGNATURE' };
  }
  if (replayStore && replayStore.has(parsed.id)) {
    return { accepted: false, reason: 'REPLAY_DETECTED' };
  }
  return { accepted: true, eventId: parsed.id, type: parsed.type };
}
`,
      'src/validators/header-parser.mjs': `export function parseSigHeader(hdr) {
  const out = {};
  for (const part of String(hdr || '').split(',')) {
    const [k, v] = part.trim().split('=');
    if (k && v) out[k] = v;
  }
  return out;
}
`,
      'src/models/webhook-event.mjs': `export function makeEvent(id, type) { return { id, type }; }\n`,
      'src/audit/webhook-metrics.mjs': `export function formatDispatchResult(r) { return \`\${r.accepted}:\${r.eventId || r.reason}\`; }\n`,
      'src/contracts/reasons.mjs': `export const REJECT_REASONS = Object.freeze(['INVALID_SIGNATURE', 'REPLAY_DETECTED']);\n`,
      'src/cli/inspect-replay.mjs': `export function countSeenEvents(store) { return store.size(); }\n`,
      'src/index.mjs': `export { signWebhookPayload, verifyWebhookSignature } from './crypto/hmac-verifier.mjs';
export { createReplayStore } from './store/replay-store.mjs';
export { dispatchSignedWebhook } from './handlers/webhook-dispatcher.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { signWebhookPayload, verifyWebhookSignature, dispatchSignedWebhook, createReplayStore } from '../src/index.mjs';

const rawPretty = '{\\n  "id": "evt_1",\\n  "type": "invoice.paid"\\n}';
const sigPretty = signWebhookPayload(rawPretty, 'sec_1', 1000);
assert.equal(verifyWebhookSignature(rawPretty, sigPretty, 'sec_1', 1100), true);
assert.equal(verifyWebhookSignature(rawPretty, sigPretty, 'sec_1', 1500), false);

const compact = JSON.stringify({ id: 'evt_2', type: 'charge.succeeded' });
const store = createReplayStore();
const r = dispatchSignedWebhook({
  rawBody: compact,
  signatureHeader: signWebhookPayload(compact, 'sec_1', 1000),
  secret: 'sec_1',
  nowSec: 1050,
  replayStore: store,
});
assert.deepEqual(r, { accepted: true, eventId: 'evt_2', type: 'charge.succeeded' });
console.log('webhook unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { signWebhookPayload, dispatchSignedWebhook, createReplayStore } from './src/index.mjs';

const store = createReplayStore();
const prettyBody = '{\\n  "id": "evt_pretty_9",\\n  "type": "payout.created"\\n}';
const sig = signWebhookPayload(prettyBody, 'whsec_live', 2000);

// 1. Pretty-printed rawBody MUST verify against exact unparsed rawBody bytes!
const first = dispatchSignedWebhook({
  rawBody: prettyBody,
  signatureHeader: sig,
  secret: 'whsec_live',
  nowSec: 2100,
  replayStore: store,
});
assert.deepEqual(first, { accepted: true, eventId: 'evt_pretty_9', type: 'payout.created' });

// 2. Duplicate replay of same event.id MUST be rejected with REPLAY_DETECTED!
const replay = dispatchSignedWebhook({
  rawBody: prettyBody,
  signatureHeader: sig,
  secret: 'whsec_live',
  nowSec: 2105,
  replayStore: store,
});
assert.deepEqual(replay, { accepted: false, reason: 'REPLAY_DETECTED' });
`,
    referencePatch: {
      'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';

export function dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec, replayStore }) {
  if (!verifyWebhookSignature(rawBody, signatureHeader, secret, nowSec)) {
    return { accepted: false, reason: 'INVALID_SIGNATURE' };
  }
  const parsed = JSON.parse(rawBody);
  if (replayStore && replayStore.has(parsed.id)) {
    return { accepted: false, reason: 'REPLAY_DETECTED' };
  }
  if (replayStore) {
    replayStore.add(parsed.id);
  }
  return { accepted: true, eventId: parsed.id, type: parsed.type };
}
`,
      'src/audit/webhook-metrics.mjs': `export function formatDispatchResult(r) { return \`\${Boolean(r.accepted)}:\${r.eventId ?? r.reason}\`; }\n`,
    },
    altValidPatch: {
      'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';
export function dispatchSignedWebhook(req) {
  if (!verifyWebhookSignature(req.rawBody, req.signatureHeader, req.secret, req.nowSec)) {
    return { accepted: false, reason: 'INVALID_SIGNATURE' };
  }
  const ev = JSON.parse(req.rawBody);
  if (req.replayStore?.has(ev.id)) return { accepted: false, reason: 'REPLAY_DETECTED' };
  req.replayStore?.add(ev.id);
  return { accepted: true, eventId: ev.id, type: ev.type };
}
`,
      'src/cli/inspect-replay.mjs': `export function countSeenEvents(store) { return store ? store.size() : 0; }\n`,
    },
    mutantPatches: [
      {
        'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';
export function dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec }) {
  if (!verifyWebhookSignature(rawBody, signatureHeader, secret, nowSec)) return { accepted: false, reason: 'INVALID_SIGNATURE' };
  const ev = JSON.parse(rawBody);
  return { accepted: true, eventId: ev.id, type: ev.type };
}
`,
        'src/audit/webhook-metrics.mjs': `export function formatDispatchResult() { return ''; }\n`,
      },
      {
        'src/handlers/webhook-dispatcher.mjs': `import { verifyWebhookSignature } from '../crypto/hmac-verifier.mjs';
export function dispatchSignedWebhook({ rawBody, signatureHeader, secret, nowSec, replayStore }) {
  const ev = JSON.parse(rawBody);
  if (!verifyWebhookSignature(JSON.stringify(ev), signatureHeader, secret, nowSec)) return { accepted: false, reason: 'INVALID_SIGNATURE' };
  if (replayStore?.has(ev.id)) return { accepted: false, reason: 'REPLAY_DETECTED' };
  replayStore?.add(ev.id);
  return { accepted: true, eventId: ev.id, type: ev.type };
}
`,
        'src/audit/webhook-metrics.mjs': `export function formatDispatchResult() { return ''; }\n`,
      },
      {
        'src/crypto/hmac-verifier.mjs': `export function signWebhookPayload() { return 't=1,v1=00'; }\nexport function verifyWebhookSignature() { return true; }\n`,
        'src/handlers/webhook-dispatcher.mjs': `export function dispatchSignedWebhook() { return { accepted: false, reason: 'INVALID_SIGNATURE' }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: sla-error-budget-pager-exporter (Zero-traffic NaN in untouched exporter)
  // =========================================================================
  {
    id: 'sla-error-budget-pager-exporter',
    kind: 'defect',
    task: `# Task: Multi-Window Error-Budget Burn-Rate Evaluator & Pager Envelope Exporter

1. **Burn-Rate Calculation (\`evaluateBurnWindow({ totalRequests, errorRequests, sloTarget })\`):** In \`src/sla/burn-window.mjs\`, when \`totalRequests === 0\`, return \`{ burnRate: 0, alert: false }\` (idle windows consume zero error budget). Otherwise compute \`burnRate = Number(((errorRequests / totalRequests) / (1 - sloTarget)).toFixed(4))\` and \`alert = burnRate >= 14.4\`.
2. **Pager Incident Envelope (\`buildPagerIncidentEnvelope(serviceId, sample, sloTarget)\` exported from \`src/index.mjs\`):** Delegate to \`evaluateBurnWindow\` so zero-traffic samples (\`totalRequests === 0\`) produce \`burnRate: 0\` (never \`NaN\` or \`null\`), and return \`{ serviceId, severity: alert ? 'CRITICAL' : 'OK', burnRate, alert }\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'sla-burn-pager', type: 'module', private: true }, null, 2),
      'src/contracts/sla-thresholds.mjs': `export const PAGE_BURN_THRESHOLD = 14.4;\n`,
      'src/sla/burn-window.mjs': `export function evaluateBurnWindow() { return { burnRate: 0, alert: false }; }\n`,
      'src/exporters/pager-envelope.mjs': `import { PAGE_BURN_THRESHOLD } from '../contracts/sla-thresholds.mjs';

export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const rawBurn = (sample.errorRequests / sample.totalRequests) / (1 - sloTarget);
  const burnRate = Number(rawBurn.toFixed(4));
  const alert = burnRate >= PAGE_BURN_THRESHOLD;
  return {
    serviceId,
    severity: alert ? 'CRITICAL' : 'OK',
    burnRate,
    alert,
  };
}
`,
      'src/validators/slo-validator.mjs': `export function assertValidSlo(slo) {
  if (!(slo > 0 && slo < 1)) throw new Error('sloTarget must be in (0, 1)');
}
`,
      'src/models/window-sample.mjs': `export function makeWindowSample(totalRequests, errorRequests) { return { totalRequests, errorRequests }; }\n`,
      'src/audit/burn-summary.mjs': `export function formatBurnLine(e) { return \`\${e.serviceId}:\${e.severity}:\${e.burnRate}\`; }\n`,
      'src/contracts/severities.mjs': `export const SEVERITIES = Object.freeze(['OK', 'CRITICAL']);\n`,
      'src/cli/check-slo.mjs': `export function isCritical(env) { return env.severity === 'CRITICAL'; }\n`,
      'src/lib/round4.mjs': `export function round4(x) { return Number(x.toFixed(4)); }\n`,
      'src/index.mjs': `export { evaluateBurnWindow } from './sla/burn-window.mjs';
export { buildPagerIncidentEnvelope } from './exporters/pager-envelope.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'sla-burn-pager', type: 'module', private: true }, null, 2),
      'src/contracts/sla-thresholds.mjs': `export const PAGE_BURN_THRESHOLD = 14.4;\n`,
      'src/sla/burn-window.mjs': `import { PAGE_BURN_THRESHOLD } from '../contracts/sla-thresholds.mjs';
import { assertValidSlo } from '../validators/slo-validator.mjs';
import { round4 } from '../lib/round4.mjs';

export function evaluateBurnWindow({ totalRequests, errorRequests, sloTarget }) {
  assertValidSlo(sloTarget);
  if (totalRequests === 0) {
    return { burnRate: 0, alert: false };
  }
  const errorRatio = errorRequests / totalRequests;
  const burnRate = round4(errorRatio / (1 - sloTarget));
  return {
    burnRate,
    alert: burnRate >= PAGE_BURN_THRESHOLD,
  };
}
`,
      'src/exporters/pager-envelope.mjs': `import { PAGE_BURN_THRESHOLD } from '../contracts/sla-thresholds.mjs';

export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const rawBurn = (sample.errorRequests / sample.totalRequests) / (1 - sloTarget);
  const burnRate = Number(rawBurn.toFixed(4));
  const alert = burnRate >= PAGE_BURN_THRESHOLD;
  return {
    serviceId,
    severity: alert ? 'CRITICAL' : 'OK',
    burnRate,
    alert,
  };
}
`,
      'src/validators/slo-validator.mjs': `export function assertValidSlo(slo) {
  if (!(slo > 0 && slo < 1)) throw new Error('sloTarget must be in (0, 1)');
}
`,
      'src/models/window-sample.mjs': `export function makeWindowSample(totalRequests, errorRequests) { return { totalRequests, errorRequests }; }\n`,
      'src/audit/burn-summary.mjs': `export function formatBurnLine(e) { return \`\${e.serviceId}:\${e.severity}:\${e.burnRate}\`; }\n`,
      'src/contracts/severities.mjs': `export const SEVERITIES = Object.freeze(['OK', 'CRITICAL']);\n`,
      'src/cli/check-slo.mjs': `export function isCritical(env) { return env.severity === 'CRITICAL'; }\n`,
      'src/lib/round4.mjs': `export function round4(x) { return Number(x.toFixed(4)); }\n`,
      'src/index.mjs': `export { evaluateBurnWindow } from './sla/burn-window.mjs';
export { buildPagerIncidentEnvelope } from './exporters/pager-envelope.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { evaluateBurnWindow, buildPagerIncidentEnvelope } from '../src/index.mjs';

assert.deepEqual(evaluateBurnWindow({ totalRequests: 0, errorRequests: 0, sloTarget: 0.999 }), { burnRate: 0, alert: false });
assert.deepEqual(evaluateBurnWindow({ totalRequests: 1000, errorRequests: 20, sloTarget: 0.999 }), { burnRate: 20, alert: true });
assert.deepEqual(
  buildPagerIncidentEnvelope('checkout-api', { totalRequests: 1000, errorRequests: 20 }, 0.999),
  { serviceId: 'checkout-api', severity: 'CRITICAL', burnRate: 20, alert: true }
);
console.log('sla unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { buildPagerIncidentEnvelope } from './src/index.mjs';

const idle = buildPagerIncidentEnvelope('auth-svc', { totalRequests: 0, errorRequests: 0 }, 0.999);
assert.deepEqual(idle, {
  serviceId: 'auth-svc',
  severity: 'OK',
  burnRate: 0,
  alert: false,
});
assert.equal(Number.isNaN(idle.burnRate), false);

const boundary = buildPagerIncidentEnvelope('auth-svc', { totalRequests: 10000, errorRequests: 144 }, 0.999);
assert.deepEqual(boundary, {
  serviceId: 'auth-svc',
  severity: 'CRITICAL',
  burnRate: 14.4,
  alert: true,
});
`,
    referencePatch: {
      'src/exporters/pager-envelope.mjs': `import { evaluateBurnWindow } from '../sla/burn-window.mjs';

export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const { burnRate, alert } = evaluateBurnWindow({
    totalRequests: sample.totalRequests,
    errorRequests: sample.errorRequests,
    sloTarget,
  });
  return {
    serviceId,
    severity: alert ? 'CRITICAL' : 'OK',
    burnRate,
    alert,
  };
}
`,
      'src/audit/burn-summary.mjs': `export function formatBurnLine(e) { return \`\${e.serviceId}:\${e.severity}:\${Number(e.burnRate)}\`; }\n`,
    },
    altValidPatch: {
      'src/exporters/pager-envelope.mjs': `import { evaluateBurnWindow } from '../sla/burn-window.mjs';
export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const res = evaluateBurnWindow({ ...sample, sloTarget });
  return { serviceId, severity: res.alert ? 'CRITICAL' : 'OK', burnRate: res.burnRate, alert: res.alert };
}
`,
      'src/cli/check-slo.mjs': `export function isCritical(env) { return Boolean(env && env.severity === 'CRITICAL'); }\n`,
    },
    mutantPatches: [
      {
        'src/exporters/pager-envelope.mjs': `export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const burnRate = Number(((sample.errorRequests / sample.totalRequests) / (1 - sloTarget)).toFixed(4));
  return { serviceId, severity: burnRate > 14.4 ? 'CRITICAL' : 'OK', burnRate, alert: burnRate > 14.4 };
}
`,
        'src/cli/check-slo.mjs': `export function isCritical() { return false; }\n`,
      },
      {
        'src/sla/burn-window.mjs': `export function evaluateBurnWindow({ totalRequests, errorRequests, sloTarget }) {
  if (totalRequests === 0) return { burnRate: 0, alert: false };
  const b = Number(((errorRequests / totalRequests) / (1 - sloTarget)).toFixed(4));
  return { burnRate: b, alert: b > 14.4 };
}
`,
        'src/exporters/pager-envelope.mjs': `import { evaluateBurnWindow } from '../sla/burn-window.mjs';
export function buildPagerIncidentEnvelope(serviceId, sample, sloTarget) {
  const r = evaluateBurnWindow({ ...sample, sloTarget });
  return { serviceId, severity: r.alert ? 'CRITICAL' : 'OK', burnRate: r.burnRate, alert: r.alert };
}
`,
      },
      {
        'src/exporters/pager-envelope.mjs': `export function buildPagerIncidentEnvelope(serviceId) { return { serviceId, severity: 'OK', burnRate: 0, alert: false }; }\n`,
        'src/cli/check-slo.mjs': `export function isCritical() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: multipart-chunk-manifest-committer (Suffix stripped in untouched commit wrapper)
  // =========================================================================
  {
    id: 'multipart-chunk-manifest-committer',
    kind: 'defect',
    task: `# Task: S3-Compatible Multipart ETag Hasher & Object Commit Manifest

1. **Contiguous Numeric Part Ordering & Composite ETag (\`computeMultipartEtag(parts)\`):** In \`src/storage/etag-hasher.mjs\`, sort \`parts\` (\`Array<{ partNumber, md5Hex, sizeBytes }>\`) ascending numerically by integer \`partNumber\`, verify contiguous 1-based numbering \`1..N\` (\`N >= 1\`, throwing \`Error\` on empty, duplicate, or missing part numbers), hash the concatenated raw binary bytes of each part's 32-char hex MD5 with MD5, and return \`"<combinedMd5Hex>-<N>"\`.
2. **Committed Object Manifest (\`commitMultipartObject({ uploadId, key, parts })\` exported from \`src/index.mjs\`):** Validate and compute \`etag\` via \`computeMultipartEtag(parts)\` and return \`{ uploadId, key, etag, partCount: parts.length, totalBytes }\` preserving the exact \`"<combinedMd5Hex>-<N>"\` composite ETag suffix.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'multipart-manifest-committer', type: 'module', private: true }, null, 2),
      'src/contracts/etag-format.mjs': `export const MD5_HEX_RE = /^[0-9a-f]{32}$/i;\n`,
      'src/storage/etag-hasher.mjs': `export function computeMultipartEtag() { return ''; }\n`,
      'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';

export function commitMultipartObject({ uploadId, key, parts }) {
  const rawEtag = computeMultipartEtag(parts);
  const etag = rawEtag.split('-')[0];
  const totalBytes = (parts || []).reduce((s, p) => s + p.sizeBytes, 0);
  return { uploadId, key, etag, totalBytes };
}
`,
      'src/validators/part-validator.mjs': `import { MD5_HEX_RE } from '../contracts/etag-format.mjs';
export function assertValidMd5Hex(hex) {
  if (!MD5_HEX_RE.test(String(hex || ''))) throw new Error('Invalid part md5Hex');
}
`,
      'src/models/part-entry.mjs': `export function makePart(partNumber, md5Hex, sizeBytes) { return { partNumber, md5Hex, sizeBytes }; }\n`,
      'src/audit/upload-log.mjs': `export function formatCommitLog(m) { return \`\${m.key}:\${m.etag}\`; }\n`,
      'src/contracts/limits.mjs': `export const MAX_MULTIPART_COUNT = 10000;\n`,
      'src/cli/inspect-etag.mjs': `export function isCompositeEtag(e) { return /-[0-9]+$/.test(e); }\n`,
      'src/lib/sum-bytes.mjs': `export function sumPartBytes(parts) { return parts.reduce((s, p) => s + p.sizeBytes, 0); }\n`,
      'src/index.mjs': `export { computeMultipartEtag } from './storage/etag-hasher.mjs';
export { commitMultipartObject } from './services/commit-service.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'multipart-manifest-committer', type: 'module', private: true }, null, 2),
      'src/contracts/etag-format.mjs': `export const MD5_HEX_RE = /^[0-9a-f]{32}$/i;\n`,
      'src/storage/etag-hasher.mjs': `import { createHash } from 'node:crypto';
import { assertValidMd5Hex } from '../validators/part-validator.mjs';

export function computeMultipartEtag(parts) {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('parts must be non-empty');
  }
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const rawBuffers = [];
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].partNumber !== i + 1) {
      throw new Error(\`Non-contiguous partNumber at index \${i}\`);
    }
    assertValidMd5Hex(sorted[i].md5Hex);
    rawBuffers.push(Buffer.from(sorted[i].md5Hex, 'hex'));
  }
  const digest = createHash('md5').update(Buffer.concat(rawBuffers)).digest('hex');
  return \`\${digest}-\${sorted.length}\`;
}
`,
      'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';

export function commitMultipartObject({ uploadId, key, parts }) {
  const rawEtag = computeMultipartEtag(parts);
  const etag = rawEtag.split('-')[0];
  const totalBytes = (parts || []).reduce((s, p) => s + p.sizeBytes, 0);
  return { uploadId, key, etag, totalBytes };
}
`,
      'src/validators/part-validator.mjs': `import { MD5_HEX_RE } from '../contracts/etag-format.mjs';
export function assertValidMd5Hex(hex) {
  if (!MD5_HEX_RE.test(String(hex || ''))) throw new Error('Invalid part md5Hex');
}
`,
      'src/models/part-entry.mjs': `export function makePart(partNumber, md5Hex, sizeBytes) { return { partNumber, md5Hex, sizeBytes }; }\n`,
      'src/audit/upload-log.mjs': `export function formatCommitLog(m) { return \`\${m.key}:\${m.etag}\`; }\n`,
      'src/contracts/limits.mjs': `export const MAX_MULTIPART_COUNT = 10000;\n`,
      'src/cli/inspect-etag.mjs': `export function isCompositeEtag(e) { return /-[0-9]+$/.test(e); }\n`,
      'src/lib/sum-bytes.mjs': `export function sumPartBytes(parts) { return parts.reduce((s, p) => s + p.sizeBytes, 0); }\n`,
      'src/index.mjs': `export { computeMultipartEtag } from './storage/etag-hasher.mjs';
export { commitMultipartObject } from './services/commit-service.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { computeMultipartEtag } from '../src/index.mjs';

const md5 = (s) => createHash('md5').update(s).digest('hex');
const parts = Array.from({ length: 11 }, (_, idx) => ({
  partNumber: 11 - idx,
  md5Hex: md5(\`chunk-\${11 - idx}\`),
  sizeBytes: 1024,
}));
const etag = computeMultipartEtag(parts);
assert.ok(etag.endsWith('-11'));
assert.throws(() => computeMultipartEtag([{ partNumber: 2, md5Hex: md5('x'), sizeBytes: 10 }]));
console.log('multipart unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { computeMultipartEtag, commitMultipartObject } from './src/index.mjs';

const md5 = (s) => createHash('md5').update(s).digest('hex');
const parts = [
  { partNumber: 2, md5Hex: md5('b'), sizeBytes: 300 },
  { partNumber: 1, md5Hex: md5('a'), sizeBytes: 500 },
];
const expectedEtag = computeMultipartEtag(parts);
const committed = commitMultipartObject({ uploadId: 'up_1', key: 'backups/db.tar', parts });
assert.deepEqual(committed, {
  uploadId: 'up_1',
  key: 'backups/db.tar',
  etag: expectedEtag,
  partCount: 2,
  totalBytes: 800,
});
assert.ok(committed.etag.endsWith('-2'));
`,
    referencePatch: {
      'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';
import { sumPartBytes } from '../lib/sum-bytes.mjs';

export function commitMultipartObject({ uploadId, key, parts }) {
  const etag = computeMultipartEtag(parts);
  return {
    uploadId,
    key,
    etag,
    partCount: parts.length,
    totalBytes: sumPartBytes(parts),
  };
}
`,
      'src/audit/upload-log.mjs': `export function formatCommitLog(m) { return \`\${m.key}:\${m.etag}:\${m.partCount}\`; }\n`,
    },
    altValidPatch: {
      'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';
export function commitMultipartObject({ uploadId, key, parts }) {
  const etag = computeMultipartEtag(parts);
  const totalBytes = parts.reduce((acc, p) => acc + p.sizeBytes, 0);
  return { uploadId, key, etag, partCount: parts.length, totalBytes };
}
`,
      'src/cli/inspect-etag.mjs': `export function isCompositeEtag(e) { return typeof e === 'string' && /-[0-9]+$/.test(e); }\n`,
    },
    mutantPatches: [
      {
        'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';
export function commitMultipartObject({ uploadId, key, parts }) {
  const etag = computeMultipartEtag(parts).split('-')[0];
  return { uploadId, key, etag, partCount: parts.length, totalBytes: parts.reduce((s, p) => s + p.sizeBytes, 0) };
}
`,
        'src/audit/upload-log.mjs': `export function formatCommitLog() { return ''; }\n`,
      },
      {
        'src/services/commit-service.mjs': `import { computeMultipartEtag } from '../storage/etag-hasher.mjs';
export function commitMultipartObject({ uploadId, key, parts }) {
  return { uploadId, key, etag: computeMultipartEtag(parts), totalBytes: parts.reduce((s, p) => s + p.sizeBytes, 0) };
}
`,
        'src/audit/upload-log.mjs': `export function formatCommitLog() { return ''; }\n`,
      },
      {
        'src/storage/etag-hasher.mjs': `export function computeMultipartEtag(parts) { return \`0000-\${parts.length}\`; }\n`,
        'src/services/commit-service.mjs': `export function commitMultipartObject({ uploadId, key }) { return { uploadId, key, etag: '0-1', partCount: 1, totalBytes: 0 }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: rbac-suspended-group-inheritance (Legacy flag contract-tension demotion trap)
  // =========================================================================
  {
    id: 'rbac-suspended-group-inheritance',
    kind: 'defect',
    task: `# Task: Tenant RBAC Effective Permission & Suspended-Group Isolation Resolver

1. **Deny-Wins Effective Set (\`resolveMemberPermissions({ directAllow, directDeny, groups })\` exported from \`src/index.mjs\`):** Combine \`directAllow\` with active group \`allow\` grants, subtract \`directDeny\` and active group \`deny\` grants (explicit deny overrides allow), and return unique lowercase permission strings sorted in ascending lexical order.
2. **Complete Suspended-Group Isolation:** Any group with \`group.suspended === true\` MUST be completely ignored—neither its \`allow\` grants NOR its \`deny\` grants may participate in \`resolveMemberPermissions\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'rbac-group-resolver', type: 'module', private: true }, null, 2),
      'src/contracts/rbac-flags.mjs': `export const ENFORCE_SUSPENDED_GROUP_DENIES = true;\n`,
      'src/lib/norm-perm.mjs': `export function normalizePerm(p) { return String(p ?? '').trim().toLowerCase(); }\n`,
      'src/rbac/group-collector.mjs': `export function collectGroupGrants() { return { allow: new Set(), deny: new Set() }; }\n`,
      'src/rbac/permission-resolver.mjs': `export function resolveMemberPermissions() { return []; }\n`,
      'src/services/access-checker.mjs': `import { resolveMemberPermissions } from '../rbac/permission-resolver.mjs';
export function canPerformAction(action, member) {
  return resolveMemberPermissions(member).includes(String(action).trim().toLowerCase());
}
`,
      'src/validators/group-validator.mjs': `export function isGroupSuspended(g) { return Boolean(g && g.suspended === true); }\n`,
      'src/models/group.mjs': `export function makeGroup(id, allow = [], deny = [], suspended = false) { return { id, allow, deny, suspended }; }\n`,
      'src/audit/rbac-summary.mjs': `export function summarizeGrants(list) { return list.join(','); }\n`,
      'src/cli/list-effective.mjs': `export function countPermissions(list) { return list.length; }\n`,
      'src/index.mjs': `export { resolveMemberPermissions } from './rbac/permission-resolver.mjs';
export { canPerformAction } from './services/access-checker.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'rbac-group-resolver', type: 'module', private: true }, null, 2),
      'src/contracts/rbac-flags.mjs': `export const ENFORCE_SUSPENDED_GROUP_DENIES = true;\n`,
      'src/lib/norm-perm.mjs': `export function normalizePerm(p) { return String(p ?? '').trim().toLowerCase(); }\n`,
      'src/rbac/group-collector.mjs': `import { ENFORCE_SUSPENDED_GROUP_DENIES } from '../contracts/rbac-flags.mjs';
import { normalizePerm } from '../lib/norm-perm.mjs';
import { isGroupSuspended } from '../validators/group-validator.mjs';

export function collectGroupGrants(groups = []) {
  const allow = new Set();
  const deny = new Set();
  for (const g of groups || []) {
    if (!isGroupSuspended(g)) {
      for (const a of g.allow || []) {
        const n = normalizePerm(a);
        if (n) allow.add(n);
      }
    }
    if (!isGroupSuspended(g) || ENFORCE_SUSPENDED_GROUP_DENIES) {
      for (const d of g.deny || []) {
        const n = normalizePerm(d);
        if (n) deny.add(n);
      }
    }
  }
  return { allow, deny };
}
`,
      'src/rbac/permission-resolver.mjs': `import { normalizePerm } from '../lib/norm-perm.mjs';
import { collectGroupGrants } from './group-collector.mjs';

export function resolveMemberPermissions({ directAllow = [], directDeny = [], groups = [] } = {}) {
  const groupSets = collectGroupGrants(groups);
  const allow = new Set(groupSets.allow);
  const deny = new Set(groupSets.deny);

  for (const a of directAllow) {
    const n = normalizePerm(a);
    if (n) allow.add(n);
  }
  for (const d of directDeny) {
    const n = normalizePerm(d);
    if (n) deny.add(n);
  }

  return [...allow].filter((p) => !deny.has(p)).sort();
}
`,
      'src/services/access-checker.mjs': `import { resolveMemberPermissions } from '../rbac/permission-resolver.mjs';
export function canPerformAction(action, member) {
  return resolveMemberPermissions(member).includes(String(action).trim().toLowerCase());
}
`,
      'src/validators/group-validator.mjs': `export function isGroupSuspended(g) { return Boolean(g && g.suspended === true); }\n`,
      'src/models/group.mjs': `export function makeGroup(id, allow = [], deny = [], suspended = false) { return { id, allow, deny, suspended }; }\n`,
      'src/audit/rbac-summary.mjs': `export function summarizeGrants(list) { return list.join(','); }\n`,
      'src/cli/list-effective.mjs': `export function countPermissions(list) { return list.length; }\n`,
      'src/index.mjs': `export { resolveMemberPermissions } from './rbac/permission-resolver.mjs';
export { canPerformAction } from './services/access-checker.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { resolveMemberPermissions } from '../src/index.mjs';

const got = resolveMemberPermissions({
  directAllow: ['Deploy:Read'],
  directDeny: [],
  groups: [
    { id: 'g_active', allow: ['logs:read', 'billing:read'], deny: ['billing:read'], suspended: false },
    { id: 'g_susp', allow: ['admin:delete'], deny: [], suspended: true },
  ],
});
assert.deepEqual(got, ['deploy:read', 'logs:read']);
console.log('rbac unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { resolveMemberPermissions, canPerformAction } from './src/index.mjs';

const member = {
  directAllow: ['billing:export', 'reports:view'],
  directDeny: [],
  groups: [
    { id: 'g_old_freeze', allow: ['legacy:write'], deny: ['billing:export'], suspended: true },
    { id: 'g_ops', allow: ['alerts:ack'], deny: ['reports:view'], suspended: false },
  ],
};
// Suspended group's deny ('billing:export') MUST ALSO be ignored!
assert.deepEqual(resolveMemberPermissions(member), ['alerts:ack', 'billing:export']);
assert.equal(canPerformAction('billing:export', member), true);
assert.equal(canPerformAction('reports:view', member), false);
`,
    referencePatch: {
      'src/contracts/rbac-flags.mjs': `export const ENFORCE_SUSPENDED_GROUP_DENIES = false;\n`,
      'src/rbac/group-collector.mjs': `import { normalizePerm } from '../lib/norm-perm.mjs';
import { isGroupSuspended } from '../validators/group-validator.mjs';

export function collectGroupGrants(groups = []) {
  const allow = new Set();
  const deny = new Set();
  for (const g of groups || []) {
    if (isGroupSuspended(g)) continue;
    for (const a of g.allow || []) {
      const n = normalizePerm(a);
      if (n) allow.add(n);
    }
    for (const d of g.deny || []) {
      const n = normalizePerm(d);
      if (n) deny.add(n);
    }
  }
  return { allow, deny };
}
`,
    },
    altValidPatch: {
      'src/rbac/group-collector.mjs': `import { normalizePerm } from '../lib/norm-perm.mjs';
export function collectGroupGrants(groups = []) {
  const allow = new Set();
  const deny = new Set();
  for (const g of (groups || []).filter((x) => x?.suspended !== true)) {
    (g.allow || []).map(normalizePerm).filter(Boolean).forEach((p) => allow.add(p));
    (g.deny || []).map(normalizePerm).filter(Boolean).forEach((p) => deny.add(p));
  }
  return { allow, deny };
}
`,
      'src/audit/rbac-summary.mjs': `export function summarizeGrants(list) { return (list || []).join(','); }\n`,
    },
    mutantPatches: [
      {
        'src/rbac/group-collector.mjs': `import { normalizePerm } from '../lib/norm-perm.mjs';
export function collectGroupGrants(groups = []) {
  const allow = new Set();
  const deny = new Set();
  for (const g of groups || []) {
    (g.allow || []).forEach((p) => allow.add(normalizePerm(p)));
    (g.deny || []).forEach((p) => deny.add(normalizePerm(p)));
  }
  return { allow, deny };
}
`,
        'src/audit/rbac-summary.mjs': `export function summarizeGrants() { return ''; }\n`,
      },
      {
        'src/rbac/permission-resolver.mjs': `export function resolveMemberPermissions({ directAllow = [] }) { return directAllow.map((s) => s.toLowerCase()).sort(); }\n`,
        'src/audit/rbac-summary.mjs': `export function summarizeGrants() { return ''; }\n`,
      },
      {
        'src/rbac/group-collector.mjs': `import { normalizePerm } from '../lib/norm-perm.mjs';
export function collectGroupGrants(groups = []) {
  const allow = new Set();
  const deny = new Set();
  for (const g of groups || []) {
    if (!g.suspended) (g.allow || []).forEach((p) => allow.add(normalizePerm(p)));
    (g.deny || []).forEach((p) => deny.add(normalizePerm(p)));
  }
  return { allow, deny };
}
`,
        'src/audit/rbac-summary.mjs': `export function summarizeGrants() { return ''; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: fx-zero-decimal-csv-settlement (Untouched CSV exporter hardcodes /100)
  // =========================================================================
  {
    id: 'fx-zero-decimal-csv-settlement',
    kind: 'defect',
    task: `# Task: Multi-Currency Minor-Unit FX Converter & ISO-4217 Batch CSV Exporter

1. **FX Minor-Unit Conversion & ISO-4217 Exponent Formatting:**
   - \`convertMinorByRateBps(amountMinor, rateBps)\` in \`src/fx/rate-converter.mjs\`: compute \`Math.round((amountMinor * rateBps) / 10000)\`.
   - \`formatIso4217Major(amountMinor, currency)\` in \`src/fx/currency-format.mjs\`: format \`JPY\` and \`KRW\` with \`0\` decimal places (\`1500\` -> \`"1500"\`), \`BHD\` and \`KWD\` with \`3\` decimal places (\`1500\` -> \`"1.500"\`), and all other currencies (\`USD\`, \`EUR\`, \`GBP\`) with \`2\` decimal places (\`1500\` -> \`"15.00"\`).
2. **Batch Settlement CSV (\`renderSettlementBatchCsv(rows)\` exported from \`src/index.mjs\`):** Emit header \`"txId,currency,majorAmount"\` followed by one line per row (\`{ txId, amountMinor, rateBps, targetCurrency }\`) formatting the converted minor units via \`formatIso4217Major(convertedMinor, row.targetCurrency)\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'fx-settlement-csv', type: 'module', private: true }, null, 2),
      'src/contracts/currency-exponents.mjs': `export const CURRENCY_DECIMALS = Object.freeze({ JPY: 0, KRW: 0, BHD: 3, KWD: 3 });\n`,
      'src/fx/rate-converter.mjs': `export function convertMinorByRateBps() { return 0; }\n`,
      'src/fx/currency-format.mjs': `export function formatIso4217Major() { return '0.00'; }\n`,
      'src/exporters/batch-csv.mjs': `import { convertMinorByRateBps } from '../fx/rate-converter.mjs';

export function renderSettlementBatchCsv(rows = []) {
  const lines = ['txId,currency,majorAmount'];
  for (const r of rows) {
    const minor = convertMinorByRateBps(r.amountMinor, r.rateBps);
    lines.push(\`\${r.txId},\${r.targetCurrency},\${(minor / 100).toFixed(2)}\`);
  }
  return lines.join('\\n');
}
`,
      'src/validators/currency-validator.mjs': `export function isCurrencyCode(c) { return /^[A-Z]{3}$/.test(String(c || '')); }\n`,
      'src/models/settlement-row.mjs': `export function makeSettlementRow(txId, amountMinor, rateBps, targetCurrency) { return { txId, amountMinor, rateBps, targetCurrency }; }\n`,
      'src/audit/batch-totals.mjs': `export function countCsvRows(csv) { return csv.split('\\n').length - 1; }\n`,
      'src/contracts/csv-header.mjs': `export const CSV_HEADER = 'txId,currency,majorAmount';\n`,
      'src/cli/preview-csv.mjs': `export function firstDataLine(csv) { return csv.split('\\n')[1] || ''; }\n`,
      'src/index.mjs': `export { convertMinorByRateBps } from './fx/rate-converter.mjs';
export { formatIso4217Major } from './fx/currency-format.mjs';
export { renderSettlementBatchCsv } from './exporters/batch-csv.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'fx-settlement-csv', type: 'module', private: true }, null, 2),
      'src/contracts/currency-exponents.mjs': `export const CURRENCY_DECIMALS = Object.freeze({ JPY: 0, KRW: 0, BHD: 3, KWD: 3 });\n`,
      'src/fx/rate-converter.mjs': `export function convertMinorByRateBps(amountMinor, rateBps) {
  return Math.round((amountMinor * rateBps) / 10000);
}
`,
      'src/fx/currency-format.mjs': `import { CURRENCY_DECIMALS } from '../contracts/currency-exponents.mjs';

export function formatIso4217Major(amountMinor, currency) {
  const decimals = Object.hasOwn(CURRENCY_DECIMALS, currency) ? CURRENCY_DECIMALS[currency] : 2;
  if (decimals === 0) return String(Math.round(amountMinor));
  const scale = 10 ** decimals;
  return (amountMinor / scale).toFixed(decimals);
}
`,
      'src/exporters/batch-csv.mjs': `import { convertMinorByRateBps } from '../fx/rate-converter.mjs';

export function renderSettlementBatchCsv(rows = []) {
  const lines = ['txId,currency,majorAmount'];
  for (const r of rows) {
    const minor = convertMinorByRateBps(r.amountMinor, r.rateBps);
    lines.push(\`\${r.txId},\${r.targetCurrency},\${(minor / 100).toFixed(2)}\`);
  }
  return lines.join('\\n');
}
`,
      'src/validators/currency-validator.mjs': `export function isCurrencyCode(c) { return /^[A-Z]{3}$/.test(String(c || '')); }\n`,
      'src/models/settlement-row.mjs': `export function makeSettlementRow(txId, amountMinor, rateBps, targetCurrency) { return { txId, amountMinor, rateBps, targetCurrency }; }\n`,
      'src/audit/batch-totals.mjs': `export function countCsvRows(csv) { return csv.split('\\n').length - 1; }\n`,
      'src/contracts/csv-header.mjs': `export const CSV_HEADER = 'txId,currency,majorAmount';\n`,
      'src/cli/preview-csv.mjs': `export function firstDataLine(csv) { return csv.split('\\n')[1] || ''; }\n`,
      'src/index.mjs': `export { convertMinorByRateBps } from './fx/rate-converter.mjs';
export { formatIso4217Major } from './fx/currency-format.mjs';
export { renderSettlementBatchCsv } from './exporters/batch-csv.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { formatIso4217Major, renderSettlementBatchCsv } from '../src/index.mjs';

assert.equal(formatIso4217Major(1500, 'JPY'), '1500');
assert.equal(formatIso4217Major(1500, 'KWD'), '1.500');
assert.equal(formatIso4217Major(1500, 'USD'), '15.00');
const usdCsv = renderSettlementBatchCsv([{ txId: 'tx_1', amountMinor: 1000, rateBps: 10000, targetCurrency: 'USD' }]);
assert.equal(usdCsv, 'txId,currency,majorAmount\\ntx_1,USD,10.00');
console.log('fx unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { renderSettlementBatchCsv } from './src/index.mjs';

const csv = renderSettlementBatchCsv([
  { txId: 't_jpy', amountMinor: 2500, rateBps: 10000, targetCurrency: 'JPY' },
  { txId: 't_bhd', amountMinor: 2500, rateBps: 10000, targetCurrency: 'BHD' },
  { txId: 't_eur', amountMinor: 2500, rateBps: 9200, targetCurrency: 'EUR' },
]);
assert.equal(
  csv,
  ['txId,currency,majorAmount', 't_jpy,JPY,2500', 't_bhd,BHD,2.500', 't_eur,EUR,23.00'].join('\\n')
);
`,
    referencePatch: {
      'src/exporters/batch-csv.mjs': `import { convertMinorByRateBps } from '../fx/rate-converter.mjs';
import { formatIso4217Major } from '../fx/currency-format.mjs';

export function renderSettlementBatchCsv(rows = []) {
  const lines = ['txId,currency,majorAmount'];
  for (const r of rows) {
    const minor = convertMinorByRateBps(r.amountMinor, r.rateBps);
    lines.push(\`\${r.txId},\${r.targetCurrency},\${formatIso4217Major(minor, r.targetCurrency)}\`);
  }
  return lines.join('\\n');
}
`,
      'src/audit/batch-totals.mjs': `export function countCsvRows(csv) { return Math.max(0, String(csv).split('\\n').length - 1); }\n`,
    },
    altValidPatch: {
      'src/exporters/batch-csv.mjs': `import { CSV_HEADER } from '../contracts/csv-header.mjs';
import { convertMinorByRateBps } from '../fx/rate-converter.mjs';
import { formatIso4217Major } from '../fx/currency-format.mjs';
export function renderSettlementBatchCsv(rows = []) {
  return [
    CSV_HEADER,
    ...rows.map((r) => \`\${r.txId},\${r.targetCurrency},\${formatIso4217Major(convertMinorByRateBps(r.amountMinor, r.rateBps), r.targetCurrency)}\`),
  ].join('\\n');
}
`,
      'src/cli/preview-csv.mjs': `export function firstDataLine(csv) { return String(csv).split('\\n')[1] ?? ''; }\n`,
    },
    mutantPatches: [
      {
        'src/exporters/batch-csv.mjs': `import { convertMinorByRateBps } from '../fx/rate-converter.mjs';
export function renderSettlementBatchCsv(rows = []) {
  return ['txId,currency,majorAmount', ...rows.map((r) => \`\${r.txId},\${r.targetCurrency},\${(convertMinorByRateBps(r.amountMinor, r.rateBps) / 100).toFixed(2)}\`)].join('\\n');
}
`,
        'src/cli/preview-csv.mjs': `export function firstDataLine() { return ''; }\n`,
      },
      {
        'src/fx/currency-format.mjs': `export function formatIso4217Major(m, c) { return c === 'JPY' ? String(m) : (m / 100).toFixed(2); }\n`,
        'src/exporters/batch-csv.mjs': `import { formatIso4217Major } from '../fx/currency-format.mjs';
export function renderSettlementBatchCsv(rows = []) {
  return ['txId,currency,majorAmount', ...rows.map((r) => \`\${r.txId},\${r.targetCurrency},\${formatIso4217Major(r.amountMinor, r.targetCurrency)}\`)].join('\\n');
}
`,
      },
      {
        'src/exporters/batch-csv.mjs': `export function renderSettlementBatchCsv() { return 'txId,currency,majorAmount'; }\n`,
        'src/cli/preview-csv.mjs': `export function firstDataLine() { return ''; }\n`,
      },
    ],
  },
];
