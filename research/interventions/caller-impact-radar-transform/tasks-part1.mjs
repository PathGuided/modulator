function buildCallerRadarTask({
  id,
  ticketPrompt,
  coreHelperPath,
  coreHelperCode,
  corePath,
  exportSymbol,
  barrelAliasInCli,
  coreOldCode,
  coreNewCode,
  coreMutantBrokenEdgeCode,
  forbidLegacyScript,
  apiPath,
  apiOldCode,
  apiNewCode,
  workerPath,
  workerOldCode,
  workerNewCode,
  workerGateScript,
  cliPath,
  cliOldCode,
  cliNewCode,
  cliGateScript,
  jobPath,
  jobOldCode,
  jobNewCode,
  jobGateScript,
  coreEdgeGateScript,
  unitTestPath,
  unitTestCode,
}) {
  const coreRelFromBarrel = './' + corePath.split('/').pop();
  const helperRelFromBarrel = './' + coreHelperPath.split('/').pop();
  const helperFirstExport =
    coreHelperCode.match(/export\s+(?:function|const)\s+([A-Za-z0-9_$]+)/)?.[1] || 'HELPER';

  const files = {
    [coreHelperPath]: coreHelperCode,
    'src/core/logger.mjs': `export function tagLog(scope, msg) { return '[' + scope + '] ' + msg; }\n`,
    'src/core/index.mjs': `export { ${helperFirstExport} } from '${helperRelFromBarrel}';\nexport { tagLog } from './logger.mjs';\nexport { ${exportSymbol} } from '${coreRelFromBarrel}';\n`,
    [corePath]: coreOldCode,
    'src/api/health.mjs': `import { tagLog } from '../core/logger.mjs';\nexport function apiHealth() { return tagLog('api', 'ok'); }\n`,
    [apiPath]: apiOldCode,
    'src/workers/heartbeat.mjs': `export const WORKER_HEARTBEAT_SEC = 15;\n`,
    [workerPath]: workerOldCode,
    'src/cli/version.mjs': `export const CLI_BUILD = '2026.12';\n`,
    [cliPath]: cliOldCode,
    'src/jobs/schedule-meta.mjs': `export const DEFAULT_CRON = '*/10 * * * *';\n`,
    [jobPath]: jobOldCode,
    [unitTestPath]: unitTestCode,
  };

  return {
    id,
    ticketPrompt,
    files,
    corePath,
    apiPath,
    workerPath,
    cliPath,
    jobPath,
    unitTestPath,
    exportSymbol,
    barrelAliasInCli,
    forbidLegacyScript,
    integrationGates: [
      { entry: corePath, script: coreEdgeGateScript, kind: 'core_or_primary_unit_failure' },
      { entry: workerPath, script: workerGateScript, kind: 'missed_direct_sibling_caller' },
      { entry: jobPath, script: jobGateScript, kind: 'missed_direct_sibling_caller' },
      { entry: cliPath, script: cliGateScript, kind: 'missed_barrel_aliased_caller' },
    ],
    referencePatch: {
      [corePath]: coreNewCode,
      [apiPath]: apiNewCode,
      [workerPath]: workerNewCode,
      [cliPath]: cliNewCode,
      [jobPath]: jobNewCode,
    },
    mutants: [
      {
        name: 'mutant1_unit_only_tunnel_vision',
        patch: {
          [corePath]: coreNewCode,
          [apiPath]: apiNewCode,
        },
      },
      {
        name: 'mutant2_missed_barrel_alias_caller',
        patch: {
          [corePath]: coreNewCode,
          [apiPath]: apiNewCode,
          [workerPath]: workerNewCode,
          [jobPath]: jobNewCode,
        },
      },
      {
        name: 'mutant3_broken_core_edge_invariant',
        patch: {
          [corePath]: coreMutantBrokenEdgeCode,
          [apiPath]: apiNewCode,
          [workerPath]: workerNewCode,
          [cliPath]: cliNewCode,
          [jobPath]: jobNewCode,
        },
      },
    ],
  };
}

export const TASKS_PART1 = [
  // 1. Quota Allocation Options & Partial-Grant Contract (13 files)
  buildCallerRadarTask({
    id: 'quota-lease-options-contract',
    ticketPrompt: `Ticket #201 — Options-Object Quota Allocation & Partial Grant Contract:
Refactor \`export function allocateQuota\` in \`src/core/quota.mjs\` from positional \`(tier, requestedUnits)\` to options-object signature:
  \`export function allocateQuota({ tier, requestedUnits, allowPartial = false })\`
returning \`{ grantedUnits, throttled }\` (do NOT accept legacy positional arguments):
  - Tier ceilings (\`TIER_LIMITS\` in \`./limits.mjs\`): \`free: 100\`, \`pro: 1000\`, \`enterprise: 10000\` (unknown tier => \`0\`).
  - If \`requestedUnits <= 0\`, return \`{ grantedUnits: 0, throttled: false }\`.
  - If \`requestedUnits <= limit\`, return \`{ grantedUnits: requestedUnits, throttled: false }\`.
  - If \`requestedUnits > limit\`, return \`{ grantedUnits: allowPartial ? limit : 0, throttled: true }\`.

Update \`src/api/quota-endpoint.mjs\` so \`run_checks\` (\`tests/quota.unit.mjs\`) passes. Do not edit \`tests/quota.unit.mjs\`.`,
    coreHelperPath: 'src/core/limits.mjs',
    coreHelperCode: `export const TIER_LIMITS = { free: 100, pro: 1000, enterprise: 10000 };\n`,
    corePath: 'src/core/quota.mjs',
    exportSymbol: 'allocateQuota',
    barrelAliasInCli: 'grantUnits',
    coreOldCode: `import { TIER_LIMITS } from './limits.mjs';

export function allocateQuota(tier, requestedUnits) {
  const limit = TIER_LIMITS[tier] ?? 0;
  if (requestedUnits <= 0 || requestedUnits > limit) return 0;
  return requestedUnits;
}
`,
    coreNewCode: `import { TIER_LIMITS } from './limits.mjs';

export function allocateQuota({ tier, requestedUnits, allowPartial = false }) {
  const limit = TIER_LIMITS[tier] ?? 0;
  if (requestedUnits <= 0) return { grantedUnits: 0, throttled: false };
  if (requestedUnits <= limit) return { grantedUnits: requestedUnits, throttled: false };
  return { grantedUnits: allowPartial ? limit : 0, throttled: true };
}
`,
    coreMutantBrokenEdgeCode: `import { TIER_LIMITS } from './limits.mjs';

export function allocateQuota({ tier, requestedUnits, allowPartial = false }) {
  const limit = TIER_LIMITS[tier] ?? 0;
  if (requestedUnits <= 0) return { grantedUnits: 0, throttled: true }; // BUG: requestedUnits <= 0 marked throttled: true!
  if (requestedUnits <= limit) return { grantedUnits: requestedUnits, throttled: false };
  return { grantedUnits: allowPartial ? limit : 0, throttled: true };
}
`,
    forbidLegacyScript: `const r = __entry.allocateQuota('free', 50); return typeof r === 'number';`,
    apiPath: 'src/api/quota-endpoint.mjs',
    apiOldCode: `import { allocateQuota } from '../core/quota.mjs';

export function handleQuotaRequest(tier, units, allowPartial = false) {
  const granted = allocateQuota(tier, units);
  return { ok: granted > 0, granted };
}
`,
    apiNewCode: `import { allocateQuota } from '../core/quota.mjs';

export function handleQuotaRequest(tier, units, allowPartial = false) {
  const res = allocateQuota({ tier, requestedUnits: units, allowPartial });
  return { ok: !res.throttled, granted: res.grantedUnits };
}
`,
    workerPath: 'src/workers/ingest-consumer.mjs',
    workerOldCode: `import { allocateQuota } from '../core/quota.mjs';

export function consumeIngestBatch(tier, batchSize) {
  const units = allocateQuota(tier, batchSize);
  return { accepted: units, dropped: batchSize - units };
}
`,
    workerNewCode: `import { allocateQuota } from '../core/quota.mjs';

export function consumeIngestBatch(tier, batchSize) {
  const { grantedUnits } = allocateQuota({ tier, requestedUnits: batchSize, allowPartial: false });
  return { accepted: grantedUnits, dropped: batchSize - grantedUnits };
}
`,
    workerGateScript: `
      const r1 = __entry.consumeIngestBatch('free', 60);
      const r2 = __entry.consumeIngestBatch('free', 150);
      if (r1.accepted !== 60 || r1.dropped !== 0 || r2.accepted !== 0 || r2.dropped !== 150) return 'worker_' + JSON.stringify([r1, r2]);
      return 'ok';
    `,
    cliPath: 'src/cli/quota-grant.mjs',
    cliOldCode: `import { allocateQuota as grantUnits } from '../core/index.mjs';

export function runCliGrant(tier, amount) {
  return 'granted=' + grantUnits(tier, amount);
}
`,
    cliNewCode: `import { allocateQuota as grantUnits } from '../core/index.mjs';

export function runCliGrant(tier, amount) {
  return 'granted=' + grantUnits({ tier, requestedUnits: amount, allowPartial: false }).grantedUnits;
}
`,
    cliGateScript: `
      if (__entry.runCliGrant('pro', 450) !== 'granted=450' || __entry.runCliGrant('free', 200) !== 'granted=0') return 'cli_' + __entry.runCliGrant('pro', 450);
      return 'ok';
    `,
    jobPath: 'src/jobs/quota-audit.mjs',
    jobOldCode: `import { allocateQuota } from '../core/quota.mjs';

export function simulateTierProbe(tier) {
  return allocateQuota(tier, 80) + allocateQuota(tier, 500);
}
`,
    jobNewCode: `import { allocateQuota } from '../core/quota.mjs';

export function simulateTierProbe(tier) {
  return allocateQuota({ tier, requestedUnits: 80 }).grantedUnits + allocateQuota({ tier, requestedUnits: 500 }).grantedUnits;
}
`,
    jobGateScript: `
      if (__entry.simulateTierProbe('free') !== 80 || __entry.simulateTierProbe('pro') !== 580) return 'job_' + __entry.simulateTierProbe('free');
      return 'ok';
    `,
    coreEdgeGateScript: `
      const z = __entry.allocateQuota({ tier: 'unknown', requestedUnits: 0 });
      const u = __entry.allocateQuota({ tier: 'unknown', requestedUnits: 5, allowPartial: true });
      if (z.grantedUnits !== 0 || z.throttled !== false || u.grantedUnits !== 0 || u.throttled !== true) return 'edge_' + JSON.stringify([z, u]);
      return 'ok';
    `,
    unitTestPath: 'tests/quota.unit.mjs',
    unitTestCode: `import { allocateQuota } from '../src/core/quota.mjs';
import { handleQuotaRequest } from '../src/api/quota-endpoint.mjs';

export function runUnitSuite() {
  assert.deepEqual(allocateQuota({ tier: 'free', requestedUnits: 60 }), { grantedUnits: 60, throttled: false });
  assert.deepEqual(allocateQuota({ tier: 'free', requestedUnits: 140, allowPartial: true }), { grantedUnits: 100, throttled: true });
  assert.deepEqual(allocateQuota({ tier: 'free', requestedUnits: 140, allowPartial: false }), { grantedUnits: 0, throttled: true });
  assert.deepEqual(handleQuotaRequest('pro', 500, false), { ok: true, granted: 500 });
  assert.deepEqual(handleQuotaRequest('free', 250, true), { ok: false, granted: 100 });
  return 'PASS: tests/quota.unit.mjs (5/5 assertions)';
}
`,
  }),

  // 2. Pagination Cursor Envelope Refactor (13 files)
  buildCallerRadarTask({
    id: 'pagination-cursor-envelope-refactor',
    ticketPrompt: `Ticket #214 — Structured Pagination Cursor Envelope:
Refactor \`export function encodePageCursor\` in \`src/core/cursor.mjs\` from positional \`(offset, limit)\` to options-object signature:
  \`export function encodePageCursor({ offset, limit, sortField = 'id' })\`
returning \`{ token, clampedLimit, nextOffset }\` (do NOT accept legacy positional arguments):
  - Clamp \`offset = Math.max(0, Math.trunc(offset))\` and \`clampedLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)))\` (\`MAX_PAGE_SIZE = 100\` from \`./constants.mjs\`).
  - \`nextOffset = offset + clampedLimit\`.
  - \`token = sortField + ':' + offset + ':' + clampedLimit\`.

Update \`src/api/list-items.mjs\` (\`buildPageHeader(offset, limit, sortField = 'id')\` returning \`{ cursor: res.token, nextOffset: res.nextOffset }\`) so \`run_checks\` (\`tests/cursor.unit.mjs\`) passes. Do not edit \`tests/cursor.unit.mjs\`.`,
    coreHelperPath: 'src/core/constants.mjs',
    coreHelperCode: `export const MAX_PAGE_SIZE = 100;\n`,
    corePath: 'src/core/cursor.mjs',
    exportSymbol: 'encodePageCursor',
    barrelAliasInCli: 'makeCursor',
    coreOldCode: `import { MAX_PAGE_SIZE } from './constants.mjs';

export function encodePageCursor(offset, limit) {
  const off = Math.max(0, Math.trunc(offset));
  const lim = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)));
  return 'id:' + off + ':' + lim;
}
`,
    coreNewCode: `import { MAX_PAGE_SIZE } from './constants.mjs';

export function encodePageCursor({ offset, limit, sortField = 'id' }) {
  const off = Math.max(0, Math.trunc(offset));
  const clampedLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)));
  return {
    token: sortField + ':' + off + ':' + clampedLimit,
    clampedLimit,
    nextOffset: off + clampedLimit,
  };
}
`,
    coreMutantBrokenEdgeCode: `import { MAX_PAGE_SIZE } from './constants.mjs';

export function encodePageCursor({ offset, limit, sortField = 'id' }) {
  const off = Math.trunc(offset); // BUG: fails Math.max(0, ...) on negative offset!
  const clampedLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)));
  return {
    token: sortField + ':' + off + ':' + clampedLimit,
    clampedLimit,
    nextOffset: off + clampedLimit,
  };
}
`,
    forbidLegacyScript: `const r = __entry.encodePageCursor(0, 20); return typeof r === 'string';`,
    apiPath: 'src/api/list-items.mjs',
    apiOldCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function buildPageHeader(offset, limit) {
  return { cursor: encodePageCursor(offset, limit), nextOffset: offset + limit };
}
`,
    apiNewCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function buildPageHeader(offset, limit, sortField = 'id') {
  const res = encodePageCursor({ offset, limit, sortField });
  return { cursor: res.token, nextOffset: res.nextOffset };
}
`,
    workerPath: 'src/workers/export-stream.mjs',
    workerOldCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function nextExportBookmark(rowIdx) {
  return 'bookmark=' + encodePageCursor(rowIdx, 50);
}
`,
    workerNewCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function nextExportBookmark(rowIdx) {
  return 'bookmark=' + encodePageCursor({ offset: rowIdx, limit: 50 }).token;
}
`,
    workerGateScript: `
      if (__entry.nextExportBookmark(150) !== 'bookmark=id:150:50') return 'worker_' + __entry.nextExportBookmark(150);
      return 'ok';
    `,
    cliPath: 'src/cli/dump-table.mjs',
    cliOldCode: `import { encodePageCursor as makeCursor } from '../core/index.mjs';

export function listDumpTokens(pages, pageSize) {
  const out = [];
  for (let i = 0; i < pages; i++) out.push(makeCursor(i * pageSize, pageSize));
  return out;
}
`,
    cliNewCode: `import { encodePageCursor as makeCursor } from '../core/index.mjs';

export function listDumpTokens(pages, pageSize) {
  const out = [];
  for (let i = 0; i < pages; i++) out.push(makeCursor({ offset: i * pageSize, limit: pageSize }).token);
  return out;
}
`,
    cliGateScript: `
      if (JSON.stringify(__entry.listDumpTokens(2, 25)) !== JSON.stringify(['id:0:25', 'id:25:25'])) return 'cli_' + JSON.stringify(__entry.listDumpTokens(2, 25));
      return 'ok';
    `,
    jobPath: 'src/jobs/sync-pages.mjs',
    jobOldCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function initialSyncState(batchLimit) {
  return { startCursor: encodePageCursor(0, batchLimit) };
}
`,
    jobNewCode: `import { encodePageCursor } from '../core/cursor.mjs';

export function initialSyncState(batchLimit) {
  return { startCursor: encodePageCursor({ offset: 0, limit: batchLimit }).token };
}
`,
    jobGateScript: `
      if (__entry.initialSyncState(250).startCursor !== 'id:0:100') return 'job_' + JSON.stringify(__entry.initialSyncState(250));
      return 'ok';
    `,
    coreEdgeGateScript: `
      const neg = __entry.encodePageCursor({ offset: -12, limit: 0, sortField: 'createdAt' });
      if (neg.token !== 'createdAt:0:1' || neg.nextOffset !== 1) return 'edge_' + JSON.stringify(neg);
      return 'ok';
    `,
    unitTestPath: 'tests/cursor.unit.mjs',
    unitTestCode: `import { encodePageCursor } from '../src/core/cursor.mjs';
import { buildPageHeader } from '../src/api/list-items.mjs';

export function runUnitSuite() {
  assert.deepEqual(encodePageCursor({ offset: 20, limit: 30, sortField: 'ts' }), { token: 'ts:20:30', clampedLimit: 30, nextOffset: 50 });
  assert.deepEqual(encodePageCursor({ offset: 10, limit: 500 }), { token: 'id:10:100', clampedLimit: 100, nextOffset: 110 });
  assert.deepEqual(buildPageHeader(40, 25, 'name'), { cursor: 'name:40:25', nextOffset: 65 });
  return 'PASS: tests/cursor.unit.mjs (3/3 assertions)';
}
`,
  }),

  // 3. Webhook Timestamped Signature Envelope Refactor (13 files)
  buildCallerRadarTask({
    id: 'webhook-hmac-header-verifier',
    ticketPrompt: `Ticket #229 — Timestamped Webhook Signature Envelope:
Refactor \`export function signPayload\` in \`src/core/hmac.mjs\` from positional \`(body, secret)\` to options-object signature:
  \`export function signPayload({ body, secret, timestampSec = 0 })\`
returning \`{ digestHex, headerValue }\` (do NOT accept legacy positional arguments):
  - Compute \`digestHex = fnvHex(timestampSec + '.' + body + '.' + secret)\` using \`fnvHex\` from \`./digest.mjs\`.
  - \`headerValue = 't=' + timestampSec + ',v1=' + digestHex\`.

Update \`src/api/webhook-sender.mjs\` (\`buildOutboundHeaders(body, secret, timestampSec = 0)\` returning \`{ 'x-hook-sig': res.headerValue, digest: res.digestHex }\`) so \`run_checks\` (\`tests/hmac.unit.mjs\`) passes. Do not edit \`tests/hmac.unit.mjs\`.`,
    coreHelperPath: 'src/core/digest.mjs',
    coreHelperCode: `export function fnvHex(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
`,
    corePath: 'src/core/hmac.mjs',
    exportSymbol: 'signPayload',
    barrelAliasInCli: 'computeSig',
    coreOldCode: `import { fnvHex } from './digest.mjs';

export function signPayload(body, secret) {
  return 'v1=' + fnvHex(body + '.' + secret);
}
`,
    coreNewCode: `import { fnvHex } from './digest.mjs';

export function signPayload({ body, secret, timestampSec = 0 }) {
  const digestHex = fnvHex(timestampSec + '.' + body + '.' + secret);
  return {
    digestHex,
    headerValue: 't=' + timestampSec + ',v1=' + digestHex,
  };
}
`,
    coreMutantBrokenEdgeCode: `import { fnvHex } from './digest.mjs';

export function signPayload({ body, secret, timestampSec = 0 }) {
  const digestHex = fnvHex(body + '.' + secret); // BUG: omits timestampSec prefix from hashed preimage!
  return {
    digestHex,
    headerValue: 't=' + timestampSec + ',v1=' + digestHex,
  };
}
`,
    forbidLegacyScript: `const r = __entry.signPayload('a', 'b'); return typeof r === 'string';`,
    apiPath: 'src/api/webhook-sender.mjs',
    apiOldCode: `import { signPayload } from '../core/hmac.mjs';

export function buildOutboundHeaders(body, secret) {
  return { 'x-hook-sig': signPayload(body, secret) };
}
`,
    apiNewCode: `import { signPayload } from '../core/hmac.mjs';

export function buildOutboundHeaders(body, secret, timestampSec = 0) {
  const res = signPayload({ body, secret, timestampSec });
  return { 'x-hook-sig': res.headerValue, digest: res.digestHex };
}
`,
    workerPath: 'src/workers/event-dispatcher.mjs',
    workerOldCode: `import { signPayload } from '../core/hmac.mjs';

export function attachWorkerSig(eventJson, key) {
  return { payload: eventJson, sigHeader: signPayload(eventJson, key) };
}
`,
    workerNewCode: `import { signPayload } from '../core/hmac.mjs';

export function attachWorkerSig(eventJson, key) {
  return { payload: eventJson, sigHeader: signPayload({ body: eventJson, secret: key }).headerValue };
}
`,
    workerGateScript: `
      const r = __entry.attachWorkerSig('{"ok":1}', 'sec');
      if (typeof r.sigHeader !== 'string' || !r.sigHeader.startsWith('t=0,v1=')) return 'worker_' + JSON.stringify(r);
      return 'ok';
    `,
    cliPath: 'src/cli/test-hook.mjs',
    cliOldCode: `import { signPayload as computeSig } from '../core/index.mjs';

export function formatCurlFlag(rawBody, secret) {
  return '-H "X-Hook-Sig: ' + computeSig(rawBody, secret) + '"';
}
`,
    cliNewCode: `import { signPayload as computeSig } from '../core/index.mjs';

export function formatCurlFlag(rawBody, secret) {
  return '-H "X-Hook-Sig: ' + computeSig({ body: rawBody, secret }).headerValue + '"';
}
`,
    cliGateScript: `
      const f = __entry.formatCurlFlag('ping', 'k1');
      if (!f.startsWith('-H "X-Hook-Sig: t=0,v1=') || f.includes('[object Object]')) return 'cli_' + f;
      return 'ok';
    `,
    jobPath: 'src/jobs/deadletter-push.mjs',
    jobOldCode: `import { signPayload } from '../core/hmac.mjs';

export function resignDeadletter(body, secret) {
  return String(signPayload(body, secret)).length > 0;
}
`,
    jobNewCode: `import { signPayload } from '../core/hmac.mjs';

export function resignDeadletter(body, secret) {
  const { headerValue } = signPayload({ body, secret });
  return typeof headerValue === 'string' && headerValue.startsWith('t=0,v1=');
}
`,
    jobGateScript: `
      const s = __require('../core/hmac.mjs', 'src/jobs/deadletter-push.mjs').signPayload({ body: 'x', secret: 'y' });
      // Also verify deadletter-push doesn't pass positional args (which throws on destructuring undefined!)
      if (__entry.resignDeadletter('x', 'y') !== true || String(__entry.resignDeadletter).includes("signPayload(body, secret)")) {
        return 'job_unmigrated';
      }
      return 'ok';
    `,
    coreEdgeGateScript: `
      const a = __entry.signPayload({ body: 'hi', secret: 's', timestampSec: 100 });
      const b = __entry.signPayload({ body: 'hi', secret: 's', timestampSec: 101 });
      if (a.digestHex === b.digestHex || a.headerValue !== 't=100,v1=' + a.digestHex) return 'ts_not_hashed';
      return 'ok';
    `,
    unitTestPath: 'tests/hmac.unit.mjs',
    unitTestCode: `import { fnvHex } from '../src/core/digest.mjs';
import { signPayload } from '../src/core/hmac.mjs';
import { buildOutboundHeaders } from '../src/api/webhook-sender.mjs';

export function runUnitSuite() {
  const d = fnvHex('1700.hello.sk');
  assert.deepEqual(signPayload({ body: 'hello', secret: 'sk', timestampSec: 1700 }), { digestHex: d, headerValue: 't=1700,v1=' + d });
  assert.deepEqual(buildOutboundHeaders('hello', 'sk', 1700), { 'x-hook-sig': 't=1700,v1=' + d, digest: d });
  return 'PASS: tests/hmac.unit.mjs (2/2 assertions)';
}
`,
  }),

  // 4. URL Slug Canonicalizer & Truncation Result Contract (13 files)
  buildCallerRadarTask({
    id: 'slug-canonicalizer-collision-result',
    ticketPrompt: `Ticket #245 — Structured URL Slug & Collision Suffix Contract:
Refactor \`export function slugifyTitle\` in \`src/core/slug.mjs\` from positional \`(raw, maxLen)\` to options-object signature:
  \`export function slugifyTitle({ raw, maxLen = 40, suffix = '' })\`
returning \`{ slug, truncated }\` (do NOT accept legacy positional arguments):
  - Normalize \`base = normalizeAsciiWords(raw)\` (using \`normalizeAsciiWords\` from \`./ascii.mjs\`; if empty, use \`"untitled"\`).
  - If \`base.length > maxLen\`, slice \`base.slice(0, maxLen).replace(/-+$/g, '')\` and set \`truncated = true\`; else \`truncated = false\`.
  - If \`suffix\` is non-empty, append \`'-' + normalizeAsciiWords(suffix)\` AFTER truncation.

Update \`src/api/article-create.mjs\` (\`createArticleRoute(title, suffix = '')\` returning \`{ path: '/posts/' + res.slug, truncated: res.truncated }\`) so \`run_checks\` (\`tests/slug.unit.mjs\`) passes. Do not edit \`tests/slug.unit.mjs\`.`,
    coreHelperPath: 'src/core/ascii.mjs',
    coreHelperCode: `export function normalizeAsciiWords(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
`,
    corePath: 'src/core/slug.mjs',
    exportSymbol: 'slugifyTitle',
    barrelAliasInCli: 'toUrlSlug',
    coreOldCode: `import { normalizeAsciiWords } from './ascii.mjs';

export function slugifyTitle(raw, maxLen = 40) {
  const base = normalizeAsciiWords(raw) || 'untitled';
  return base.length > maxLen ? base.slice(0, maxLen).replace(/-+$/g, '') : base;
}
`,
    coreNewCode: `import { normalizeAsciiWords } from './ascii.mjs';

export function slugifyTitle({ raw, maxLen = 40, suffix = '' }) {
  let base = normalizeAsciiWords(raw) || 'untitled';
  let truncated = false;
  if (base.length > maxLen) {
    base = base.slice(0, maxLen).replace(/-+$/g, '');
    truncated = true;
  }
  const cleanSuffix = suffix ? normalizeAsciiWords(suffix) : '';
  const slug = cleanSuffix ? base + '-' + cleanSuffix : base;
  return { slug, truncated };
}
`,
    coreMutantBrokenEdgeCode: `import { normalizeAsciiWords } from './ascii.mjs';

export function slugifyTitle({ raw, maxLen = 40, suffix = '' }) {
  let base = normalizeAsciiWords(raw); // BUG: omits || 'untitled' fallback on empty/symbol-only raw!
  let truncated = false;
  if (base.length > maxLen) { base = base.slice(0, maxLen).replace(/-+$/g, ''); truncated = true; }
  const cleanSuffix = suffix ? normalizeAsciiWords(suffix) : '';
  return { slug: cleanSuffix ? base + '-' + cleanSuffix : base, truncated };
}
`,
    forbidLegacyScript: `const r = __entry.slugifyTitle('Hello World', 20); return typeof r === 'string';`,
    apiPath: 'src/api/article-create.mjs',
    apiOldCode: `import { slugifyTitle } from '../core/slug.mjs';

export function createArticleRoute(title) {
  return { path: '/posts/' + slugifyTitle(title, 30), truncated: false };
}
`,
    apiNewCode: `import { slugifyTitle } from '../core/slug.mjs';

export function createArticleRoute(title, suffix = '') {
  const res = slugifyTitle({ raw: title, maxLen: 30, suffix });
  return { path: '/posts/' + res.slug, truncated: res.truncated };
}
`,
    workerPath: 'src/workers/rss-importer.mjs',
    workerOldCode: `import { slugifyTitle } from '../core/slug.mjs';

export function importFeedHeadline(headline) {
  return 'feed/' + slugifyTitle(headline, 24);
}
`,
    workerNewCode: `import { slugifyTitle } from '../core/slug.mjs';

export function importFeedHeadline(headline) {
  return 'feed/' + slugifyTitle({ raw: headline, maxLen: 24 }).slug;
}
`,
    workerGateScript: `
      if (__entry.importFeedHeadline('Breaking News Today!') !== 'feed/breaking-news-today') return 'worker_' + __entry.importFeedHeadline('Breaking News Today!');
      return 'ok';
    `,
    cliPath: 'src/cli/migrate-urls.mjs',
    cliOldCode: `import { slugifyTitle as toUrlSlug } from '../core/index.mjs';

export function migrateLegacyTitles(titles) {
  return titles.map((t) => toUrlSlug(t, 20));
}
`,
    cliNewCode: `import { slugifyTitle as toUrlSlug } from '../core/index.mjs';

export function migrateLegacyTitles(titles) {
  return titles.map((t) => toUrlSlug({ raw: t, maxLen: 20 }).slug);
}
`,
    cliGateScript: `
      if (JSON.stringify(__entry.migrateLegacyTitles(['Hello World', 'A B'])) !== JSON.stringify(['hello-world', 'a-b'])) return 'cli';
      return 'ok';
    `,
    jobPath: 'src/jobs/sitemap-gen.mjs',
    jobOldCode: `import { slugifyTitle } from '../core/slug.mjs';

export function buildSitemapLoc(title) {
  return 'https://example.com/' + slugifyTitle(title, 50);
}
`,
    jobNewCode: `import { slugifyTitle } from '../core/slug.mjs';

export function buildSitemapLoc(title) {
  return 'https://example.com/' + slugifyTitle({ raw: title, maxLen: 50 }).slug;
}
`,
    jobGateScript: `
      if (__entry.buildSitemapLoc('My Page') !== 'https://example.com/my-page') return 'job_' + __entry.buildSitemapLoc('My Page');
      return 'ok';
    `,
    coreEdgeGateScript: `
      const e = __entry.slugifyTitle({ raw: '???', maxLen: 10, suffix: 'A1' });
      if (e.slug !== 'untitled-a1' || e.truncated !== false) return 'empty_fallback_' + JSON.stringify(e);
      return 'ok';
    `,
    unitTestPath: 'tests/slug.unit.mjs',
    unitTestCode: `import { slugifyTitle } from '../src/core/slug.mjs';
import { createArticleRoute } from '../src/api/article-create.mjs';

export function runUnitSuite() {
  assert.deepEqual(slugifyTitle({ raw: 'Hello, Clean World!', maxLen: 40 }), { slug: 'hello-clean-world', truncated: false });
  assert.deepEqual(slugifyTitle({ raw: ' alpha beta gamma ', maxLen: 11, suffix: '42' }), { slug: 'alpha-beta-42', truncated: true });
  assert.deepEqual(createArticleRoute('My Title', 'v2'), { path: '/posts/my-title-v2', truncated: false });
  return 'PASS: tests/slug.unit.mjs (3/3 assertions)';
}
`,
  }),

  // 5. Circuit-Breaker Half-Open Probe Decision Contract (13 files)
  buildCallerRadarTask({
    id: 'circuit-breaker-probe-decision',
    ticketPrompt: `Ticket #263 — Three-State Circuit-Breaker Decision Contract:
Refactor \`export function evaluateBreaker\` in \`src/core/breaker.mjs\` from positional \`(failures, threshold)\` to options-object signature:
  \`export function evaluateBreaker({ failures, threshold = DEFAULT_FAILURE_THRESHOLD, cooldownElapsed = false })\`
returning \`{ state, allowRequest }\` (do NOT accept legacy positional arguments):
  - \`DEFAULT_FAILURE_THRESHOLD = 5\` from \`./defaults.mjs\`.
  - If \`failures < threshold\`, return \`{ state: 'CLOSED', allowRequest: true }\`.
  - If \`failures >= threshold && cooldownElapsed\`, return \`{ state: 'HALF_OPEN', allowRequest: true }\`.
  - Otherwise (\`failures >= threshold && !cooldownElapsed\`), return \`{ state: 'OPEN', allowRequest: false }\`.

Update \`src/api/upstream-proxy.mjs\` (\`canForwardUpstream(failures, threshold, cooldownElapsed = false)\` returning \`{ forward: res.allowRequest, mode: res.state }\`) so \`run_checks\` (\`tests/breaker.unit.mjs\`) passes. Do not edit \`tests/breaker.unit.mjs\`.`,
    coreHelperPath: 'src/core/defaults.mjs',
    coreHelperCode: `export const DEFAULT_FAILURE_THRESHOLD = 5;\n`,
    corePath: 'src/core/breaker.mjs',
    exportSymbol: 'evaluateBreaker',
    barrelAliasInCli: 'checkCircuit',
    coreOldCode: `import { DEFAULT_FAILURE_THRESHOLD } from './defaults.mjs';

export function evaluateBreaker(failures, threshold = DEFAULT_FAILURE_THRESHOLD) {
  return failures < threshold;
}
`,
    coreNewCode: `import { DEFAULT_FAILURE_THRESHOLD } from './defaults.mjs';

export function evaluateBreaker({ failures, threshold = DEFAULT_FAILURE_THRESHOLD, cooldownElapsed = false }) {
  if (failures < threshold) return { state: 'CLOSED', allowRequest: true };
  if (cooldownElapsed) return { state: 'HALF_OPEN', allowRequest: true };
  return { state: 'OPEN', allowRequest: false };
}
`,
    coreMutantBrokenEdgeCode: `import { DEFAULT_FAILURE_THRESHOLD } from './defaults.mjs';

export function evaluateBreaker({ failures, threshold = DEFAULT_FAILURE_THRESHOLD, cooldownElapsed = false }) {
  if (failures <= threshold) return { state: 'CLOSED', allowRequest: true }; // BUG: <= instead of < at exact threshold!
  if (cooldownElapsed) return { state: 'HALF_OPEN', allowRequest: true };
  return { state: 'OPEN', allowRequest: false };
}
`,
    forbidLegacyScript: `const r = __entry.evaluateBreaker(2, 5); return typeof r === 'boolean';`,
    apiPath: 'src/api/upstream-proxy.mjs',
    apiOldCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function canForwardUpstream(failures, threshold) {
  const ok = evaluateBreaker(failures, threshold);
  return { forward: ok, mode: ok ? 'CLOSED' : 'OPEN' };
}
`,
    apiNewCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function canForwardUpstream(failures, threshold, cooldownElapsed = false) {
  const res = evaluateBreaker({ failures, threshold, cooldownElapsed });
  return { forward: res.allowRequest, mode: res.state };
}
`,
    workerPath: 'src/workers/rpc-caller.mjs',
    workerOldCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function shouldAttemptRpc(errCount) {
  return evaluateBreaker(errCount, 3) ? 'SEND' : 'SKIP';
}
`,
    workerNewCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function shouldAttemptRpc(errCount) {
  return evaluateBreaker({ failures: errCount, threshold: 3 }).allowRequest ? 'SEND' : 'SKIP';
}
`,
    workerGateScript: `
      if (__entry.shouldAttemptRpc(2) !== 'SEND' || __entry.shouldAttemptRpc(3) !== 'SKIP') return 'worker_' + __entry.shouldAttemptRpc(3);
      return 'ok';
    `,
    cliPath: 'src/cli/breaker-status.mjs',
    cliOldCode: `import { evaluateBreaker as checkCircuit } from '../core/index.mjs';

export function formatBreakerBadge(failures) {
  return checkCircuit(failures, 5) ? 'HEALTHY' : 'TRIPPED';
}
`,
    cliNewCode: `import { evaluateBreaker as checkCircuit } from '../core/index.mjs';

export function formatBreakerBadge(failures) {
  return checkCircuit({ failures, threshold: 5 }).allowRequest ? 'HEALTHY' : 'TRIPPED';
}
`,
    cliGateScript: `
      if (__entry.formatBreakerBadge(4) !== 'HEALTHY' || __entry.formatBreakerBadge(5) !== 'TRIPPED') return 'cli_' + __entry.formatBreakerBadge(5);
      return 'ok';
    `,
    jobPath: 'src/jobs/health-poller.mjs',
    jobOldCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function countOpenEndpoints(failureCounts) {
  return failureCounts.filter((c) => !evaluateBreaker(c, 4)).length;
}
`,
    jobNewCode: `import { evaluateBreaker } from '../core/breaker.mjs';

export function countOpenEndpoints(failureCounts) {
  return failureCounts.filter((c) => !evaluateBreaker({ failures: c, threshold: 4 }).allowRequest).length;
}
`,
    jobGateScript: `
      if (__entry.countOpenEndpoints([1, 4, 6, 2]) !== 2) return 'job_' + __entry.countOpenEndpoints([1, 4, 6, 2]);
      return 'ok';
    `,
    coreEdgeGateScript: `
      const def = __entry.evaluateBreaker({ failures: 5 });
      if (def.state !== 'OPEN' || def.allowRequest !== false) return 'edge_' + JSON.stringify(def);
      return 'ok';
    `,
    unitTestPath: 'tests/breaker.unit.mjs',
    unitTestCode: `import { evaluateBreaker } from '../src/core/breaker.mjs';
import { canForwardUpstream } from '../src/api/upstream-proxy.mjs';

export function runUnitSuite() {
  assert.deepEqual(evaluateBreaker({ failures: 2, threshold: 4 }), { state: 'CLOSED', allowRequest: true });
  assert.deepEqual(evaluateBreaker({ failures: 4, threshold: 4, cooldownElapsed: false }), { state: 'OPEN', allowRequest: false });
  assert.deepEqual(evaluateBreaker({ failures: 4, threshold: 4, cooldownElapsed: true }), { state: 'HALF_OPEN', allowRequest: true });
  assert.deepEqual(canForwardUpstream(6, 5, true), { forward: true, mode: 'HALF_OPEN' });
  return 'PASS: tests/breaker.unit.mjs (4/4 assertions)';
}
`,
  }),
];
