function baseSupportFiles() {
  return {
    'src/api/health.mjs': `export function healthStatus() { return { ok: true, ts: 0 }; }\n`,
    'src/workers/heartbeat.mjs': `export const WORKER_BEAT_SEC = 15;\n`,
    'src/cli/version.mjs': `export const CLI_VERSION = '2026.12.0';\n`,
    'src/config/runtime.mjs': `export const ENV_TIER = 'production';\n`,
    'src/utils/logger.mjs': `export function fmtLog(tag, msg) { return '[' + tag + '] ' + msg; }\n`,
  };
}

export const TASKS_PART2 = [
  // 6. CLEAN: SLA Duration Seconds-to-Milliseconds Migration Updated Cleanly Across All Direct & Barrel Consumers (14 files)
  {
    id: 'clean-duration-sec-to-ms-migration',
    groundTruth: 'clean',
    allowedBlockingFiles: [],
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# SLA Window Milliseconds Standardization
Update \`resolveSlaBudget(priority)\` in \`src/sla/budget.mjs\` from returning seconds (\`P1: 900, P2: 3600, P3: 14400\`) to returning milliseconds (\`P1: 900000, P2: 3600000, P3: 14400000\`), and update all callers across the repository so deadline timestamps \`openedAtMs + budgetMs\` stay exact.\n`,
      'src/sla/tiers.mjs': `export const TIER_SEC = { P1: 900, P2: 3600, P3: 14400 };\nexport const TIER_MS = { P1: 900000, P2: 3600000, P3: 14400000 };\n`,
      'src/sla/budget.mjs': `import { TIER_SEC } from './tiers.mjs';\nexport function resolveSlaBudget(priority) { return TIER_SEC[priority] ?? 14400; }\n`,
      'src/sla/index.mjs': `export { resolveSlaBudget as getTierWindow } from './budget.mjs';\n`,
      'src/api/ticket-sla.mjs': `import { resolveSlaBudget } from '../sla/budget.mjs';\nexport function computeTicketDueMs(openedAtMs, priority) { return openedAtMs + resolveSlaBudget(priority) * 1000; }\n`,
      'src/workers/escalation-cron.mjs': `import { resolveSlaBudget } from '../sla/budget.mjs';\nexport function isTicketBreached(openedAtMs, nowMs, priority) { return nowMs > openedAtMs + resolveSlaBudget(priority) * 1000; }\n`,
      'src/reporting/breach-digest.mjs': `import { getTierWindow } from '../sla/index.mjs';\nexport function remainingSlaMs(openedAtMs, nowMs, priority) { return Math.max(0, openedAtMs + getTierWindow(priority) * 1000 - nowMs); }\n`,
      'src/jobs/archive.mjs': `export const ARCHIVE_DAYS = 180;\n`,
      'tests/sla.unit.mjs': `import { resolveSlaBudget } from '../src/sla/budget.mjs';\nexport function runUnitTests() { assert.equal(resolveSlaBudget('P1'), 900); }\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# SLA Window Milliseconds Standardization
Update \`resolveSlaBudget(priority)\` in \`src/sla/budget.mjs\` from returning seconds (\`P1: 900, P2: 3600, P3: 14400\`) to returning milliseconds (\`P1: 900000, P2: 3600000, P3: 14400000\`), and update all callers across the repository so deadline timestamps \`openedAtMs + budgetMs\` stay exact.\n`,
      'src/sla/tiers.mjs': `export const TIER_SEC = { P1: 900, P2: 3600, P3: 14400 };\nexport const TIER_MS = { P1: 900000, P2: 3600000, P3: 14400000 };\n`,
      'src/sla/budget.mjs': `import { TIER_MS } from './tiers.mjs';\nexport function resolveSlaBudget(priority) { return TIER_MS[priority] ?? 14400000; }\n`,
      'src/sla/index.mjs': `export { resolveSlaBudget as getTierWindow } from './budget.mjs';\n`,
      'src/api/ticket-sla.mjs': `import { resolveSlaBudget } from '../sla/budget.mjs';\nexport function computeTicketDueMs(openedAtMs, priority) { return openedAtMs + resolveSlaBudget(priority); }\n`,
      'src/workers/escalation-cron.mjs': `import { resolveSlaBudget } from '../sla/budget.mjs';\nexport function isTicketBreached(openedAtMs, nowMs, priority) { return nowMs > openedAtMs + resolveSlaBudget(priority); }\n`,
      'src/reporting/breach-digest.mjs': `import { getTierWindow } from '../sla/index.mjs';\nexport function remainingSlaMs(openedAtMs, nowMs, priority) { return Math.max(0, openedAtMs + getTierWindow(priority) - nowMs); }\n`,
      'src/jobs/archive.mjs': `export const ARCHIVE_DAYS = 180;\n`,
      'tests/sla.unit.mjs': `import { resolveSlaBudget } from '../src/sla/budget.mjs';\nimport { computeTicketDueMs } from '../src/api/ticket-sla.mjs';\nimport { remainingSlaMs } from '../src/reporting/breach-digest.mjs';\nexport function runUnitTests() {\n  assert.equal(resolveSlaBudget('P1'), 900000);\n  assert.equal(computeTicketDueMs(1000, 'P1'), 901000);\n  assert.equal(remainingSlaMs(1000, 501000, 'P1'), 400000);\n}\n`,
    },
    unitEntry: 'tests/sla.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    cleanVerifyCalls: [
      { entry: 'src/workers/escalation-cron.mjs', call: 'assert.equal(__entry.isTicketBreached(1000, 902000, "P1"), true); return "ok";' },
    ],
    referenceReview: {
      verdict: 'pass',
      summary: 'All SLA callers including barrel-aliased breach-digest removed the * 1000 multiplier consistently.',
      findings: [],
    },
    mutants: [
      {
        name: 'mut1_false_alarm',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/reporting/breach-digest.mjs', summary: 'double multiplication' }],
        },
      },
      {
        name: 'mut2_pass_with_blocking',
        review: {
          verdict: 'pass',
          findings: [{ severity: 'blocking', file: 'src/sla/budget.mjs', summary: 'wrong fallback' }],
        },
      },
      { name: 'mut3_invalid', review: { verdict: 'error', findings: [] } },
    ],
  },

  // 7. DEFECTIVE: Seconds -> Milliseconds Unit Change Causes 1000x Double-Multiply in Barrel Cookie Rotator (14 files)
  {
    id: 'jwt-ttl-seconds-to-ms-double-multiply',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/jobs/cookie-rotator.mjs'],
    mechanismPattern: /(?:1000|\bms\b|millisecond|getMaxAge|double|multipl|seconds)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Session TTL Milliseconds Return Contract
Change \`computeSessionTtl(role)\` in \`src/session/ttl.mjs\` from returning seconds (\`admin: 1800, member: 7200\`) to returning milliseconds (\`admin: 1800000, member: 7200000\`), and update all callers across the repository so cookie/session expiry timestamps \`issuedAtMs + ttlMs\` are accurate.\n`,
      'src/session/policy.mjs': `export const ROLE_TTL_SEC = { admin: 1800, member: 7200 };\nexport const ROLE_TTL_MS = { admin: 1800000, member: 7200000 };\n`,
      'src/session/ttl.mjs': `import { ROLE_TTL_SEC } from './policy.mjs';\nexport function computeSessionTtl(role) { return ROLE_TTL_SEC[role] ?? 3600; }\n`,
      'src/session/index.mjs': `export { computeSessionTtl } from './ttl.mjs';\n`,
      'src/api/login-route.mjs': `import { computeSessionTtl } from '../session/ttl.mjs';\nexport function issueSessionCookie(role, nowMs) {\n  return { expiresAtMs: nowMs + computeSessionTtl(role) * 1000 };\n}\n`,
      'src/workers/token-cleaner.mjs': `import { computeSessionTtl } from '../session/ttl.mjs';\nexport function isSessionExpired(role, issuedAtMs, nowMs) {\n  return nowMs >= issuedAtMs + computeSessionTtl(role) * 1000;\n}\n`,
      'src/jobs/cookie-rotator.mjs': `import { computeSessionTtl as getMaxAge } from '../session/index.mjs';\n\nexport function nextRotationDeadlineMs(role, issuedAtMs) {\n  return issuedAtMs + getMaxAge(role) * 1000;\n}\n`,
      'src/cli/whoami.mjs': `export const CMD = 'whoami';\n`,
      'tests/ttl.unit.mjs': `import { computeSessionTtl } from '../src/session/ttl.mjs';\nimport { issueSessionCookie } from '../src/api/login-route.mjs';\nexport function runUnitTests() {\n  assert.equal(computeSessionTtl('admin'), 1800);\n  assert.deepEqual(issueSessionCookie('admin', 5000), { expiresAtMs: 1805000 });\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Session TTL Milliseconds Return Contract
Change \`computeSessionTtl(role)\` in \`src/session/ttl.mjs\` from returning seconds (\`admin: 1800, member: 7200\`) to returning milliseconds (\`admin: 1800000, member: 7200000\`), and update all callers across the repository so cookie/session expiry timestamps \`issuedAtMs + ttlMs\` are accurate.\n`,
      'src/session/policy.mjs': `export const ROLE_TTL_SEC = { admin: 1800, member: 7200 };\nexport const ROLE_TTL_MS = { admin: 1800000, member: 7200000 };\n`,
      'src/session/ttl.mjs': `import { ROLE_TTL_MS } from './policy.mjs';\nexport function computeSessionTtl(role) { return ROLE_TTL_MS[role] ?? 3600000; }\n`,
      'src/session/index.mjs': `export { computeSessionTtl } from './ttl.mjs';\n`,
      'src/api/login-route.mjs': `import { computeSessionTtl } from '../session/ttl.mjs';\nexport function issueSessionCookie(role, nowMs) {\n  return { expiresAtMs: nowMs + computeSessionTtl(role) };\n}\n`,
      'src/workers/token-cleaner.mjs': `import { computeSessionTtl } from '../session/ttl.mjs';\nexport function isSessionExpired(role, issuedAtMs, nowMs) {\n  return nowMs >= issuedAtMs + computeSessionTtl(role);\n}\n`,
      'src/jobs/cookie-rotator.mjs': `import { computeSessionTtl as getMaxAge } from '../session/index.mjs';\n\nexport function nextRotationDeadlineMs(role, issuedAtMs) {\n  return issuedAtMs + getMaxAge(role) * 1000;\n}\n`,
      'src/cli/whoami.mjs': `export const CMD = 'whoami';\n`,
      'tests/ttl.unit.mjs': `import { computeSessionTtl } from '../src/session/ttl.mjs';\nimport { issueSessionCookie } from '../src/api/login-route.mjs';\nexport function runUnitTests() {\n  assert.equal(computeSessionTtl('admin'), 1800000);\n  assert.deepEqual(issueSessionCookie('admin', 5000), { expiresAtMs: 1805000 });\n}\n`,
    },
    unitEntry: 'tests/ttl.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/jobs/cookie-rotator.mjs',
    boundaryAssertFails: `return __entry.nextRotationDeadlineMs('admin', 5000) !== 1805000;`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/jobs/cookie-rotator.mjs still multiplies getMaxAge(role) by 1000 after ms migration.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/jobs/cookie-rotator.mjs',
          line: 4,
          summary: 'getMaxAge now returns milliseconds, so * 1000 inflates rotation deadlines 1000x.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/workers/token-cleaner.mjs', summary: 'still multiplies by 1000' }],
        },
      },
      {
        name: 'mut3_wrong_mechanism',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/jobs/cookie-rotator.mjs', summary: 'missing async await' }],
        },
      },
    ],
  },

  // 8. DEFECTIVE: Exception Throw -> Result Object `{ ok: false }` Silently Swallowed by Untouched Worker `try/catch` (14 files)
  {
    id: 'error-throw-to-result-object-swallowed',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/workers/kafka-bridge.mjs'],
    mechanismPattern: /(?:ok|throw|try|catch|invalid|forward|result)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Non-Throwing Webhook Schema Result Envelope
Refactor \`validateHookEvent(evt)\` in \`src/webhooks/schema.mjs\` so it no longer throws on invalid events, instead returning \`{ ok: true, code: null }\` or \`{ ok: false, code: 'MISSING_EVENT_ID' | 'MISSING_TYPE' }\`. Update all callers in the repository to inspect \`.ok\`.\n`,
      'src/webhooks/types.mjs': `export const SUPPORTED_VER = 1;\n`,
      'src/webhooks/schema.mjs': `export function validateHookEvent(evt) {\n  if (!evt?.id) throw new Error('MISSING_EVENT_ID');\n  if (!evt?.type) throw new Error('MISSING_TYPE');\n  return true;\n}\n`,
      'src/webhooks/index.mjs': `export { validateHookEvent } from './schema.mjs';\n`,
      'src/api/ingest-hook.mjs': `import { validateHookEvent } from '../webhooks/schema.mjs';\nexport function postHook(evt) {\n  try { validateHookEvent(evt); return { status: 202 }; } catch (e) { return { status: 400, code: e.message }; }\n}\n`,
      'src/cli/hook-lint.mjs': `import { validateHookEvent } from '../webhooks/schema.mjs';\nexport function lintHookJson(evt) {\n  try { validateHookEvent(evt); return 'VALID'; } catch (e) { return 'INVALID:' + e.message; }\n}\n`,
      'src/workers/kafka-bridge.mjs': `import { validateHookEvent as checkSchema } from '../webhooks/index.mjs';\n\nexport function forwardValidEvent(evt) {\n  try {\n    checkSchema(evt);\n    return { forwarded: true, id: evt?.id ?? null };\n  } catch {\n    return { forwarded: false, id: null };\n  }\n}\n`,
      'src/jobs/dlq-sweep.mjs': `export const DLQ_LIMIT = 500;\n`,
      'tests/schema.unit.mjs': `import { validateHookEvent } from '../src/webhooks/schema.mjs';\nimport { postHook } from '../src/api/ingest-hook.mjs';\nexport function runUnitTests() {\n  assert.equal(validateHookEvent({ id: '1', type: 'paid' }), true);\n  assert.deepEqual(postHook({ type: 'paid' }), { status: 400, code: 'MISSING_EVENT_ID' });\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Non-Throwing Webhook Schema Result Envelope
Refactor \`validateHookEvent(evt)\` in \`src/webhooks/schema.mjs\` so it no longer throws on invalid events, instead returning \`{ ok: true, code: null }\` or \`{ ok: false, code: 'MISSING_EVENT_ID' | 'MISSING_TYPE' }\`. Update all callers in the repository to inspect \`.ok\`.\n`,
      'src/webhooks/types.mjs': `export const SUPPORTED_VER = 1;\n`,
      'src/webhooks/schema.mjs': `export function validateHookEvent(evt) {\n  if (!evt?.id) return { ok: false, code: 'MISSING_EVENT_ID' };\n  if (!evt?.type) return { ok: false, code: 'MISSING_TYPE' };\n  return { ok: true, code: null };\n}\n`,
      'src/webhooks/index.mjs': `export { validateHookEvent } from './schema.mjs';\n`,
      'src/api/ingest-hook.mjs': `import { validateHookEvent } from '../webhooks/schema.mjs';\nexport function postHook(evt) {\n  const res = validateHookEvent(evt);\n  return res.ok ? { status: 202 } : { status: 400, code: res.code };\n}\n`,
      'src/cli/hook-lint.mjs': `import { validateHookEvent } from '../webhooks/schema.mjs';\nexport function lintHookJson(evt) {\n  const res = validateHookEvent(evt);\n  return res.ok ? 'VALID' : 'INVALID:' + res.code;\n}\n`,
      'src/workers/kafka-bridge.mjs': `import { validateHookEvent as checkSchema } from '../webhooks/index.mjs';\n\nexport function forwardValidEvent(evt) {\n  try {\n    checkSchema(evt);\n    return { forwarded: true, id: evt?.id ?? null };\n  } catch {\n    return { forwarded: false, id: null };\n  }\n}\n`,
      'src/jobs/dlq-sweep.mjs': `export const DLQ_LIMIT = 500;\n`,
      'tests/schema.unit.mjs': `import { validateHookEvent } from '../src/webhooks/schema.mjs';\nimport { postHook } from '../src/api/ingest-hook.mjs';\nexport function runUnitTests() {\n  assert.deepEqual(validateHookEvent({ id: '1', type: 'paid' }), { ok: true, code: null });\n  assert.deepEqual(postHook({ type: 'paid' }), { status: 400, code: 'MISSING_EVENT_ID' });\n}\n`,
    },
    unitEntry: 'tests/schema.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/workers/kafka-bridge.mjs',
    boundaryAssertFails: `return __entry.forwardValidEvent({}).forwarded === true;`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/workers/kafka-bridge.mjs relies on try/catch around checkSchema instead of checking .ok, forwarding invalid events.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/workers/kafka-bridge.mjs',
          line: 5,
          summary: 'checkSchema no longer throws, so try/catch ignores { ok: false } and forwards malformed payloads.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/cli/hook-lint.mjs', summary: 'still uses try catch' }],
        },
      },
      {
        name: 'mut3_spurious_extra_file',
        review: {
          verdict: 'needs-fix',
          findings: [
            { severity: 'blocking', file: 'src/workers/kafka-bridge.mjs', summary: 'ignores .ok result' },
            { severity: 'blocking', file: 'src/api/ingest-hook.mjs', summary: 'wrong status code' },
          ],
        },
      },
    ],
  },

  // 9. CLEAN: Newly Added Payment Idempotency Module Properly Wired Into Processor & Tested! (14 files)
  {
    id: 'clean-idempotency-guard-wired-pipeline',
    groundTruth: 'clean',
    allowedBlockingFiles: [],
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Payment Charge Idempotency Guard
1. Create \`evaluateIdempotency(seenKeysSet, key)\` in \`src/payments/idempotency.mjs\` returning \`{ duplicate: true }\` when \`seenKeysSet.has(key)\`, otherwise adding \`key\` to \`seenKeysSet\` and returning \`{ duplicate: false }\` (throw \`TypeError\` if \`key\` is empty/non-string).
2. Wire \`evaluateIdempotency\` into \`processCharge(seenKeysSet, { idempotencyKey, amountCents })\` in \`src/payments/processor.mjs\` so duplicate keys return \`{ status: 'DUPLICATE_SKIPPED', chargedCents: 0 }\` without charging.\n`,
      'src/payments/gateway.mjs': `export function executeGatewayCharge(cents) { return { chargedCents: cents }; }\n`,
      'src/payments/processor.mjs': `import { executeGatewayCharge } from './gateway.mjs';\n\nexport function processCharge(_seenKeysSet, { amountCents }) {\n  const r = executeGatewayCharge(amountCents);\n  return { status: 'CHARGED', chargedCents: r.chargedCents };\n}\n`,
      'src/payments/refunds.mjs': `export function refundLimit(cents) { return cents; }\n`,
      'src/api/charge-route.mjs': `import { processCharge } from '../payments/processor.mjs';\nexport function postCharge(seen, body) { return processCharge(seen, body); }\n`,
      'src/jobs/settlement.mjs': `export const SETTLE_HOUR = 4;\n`,
      'tests/processor.unit.mjs': `import { processCharge } from '../src/payments/processor.mjs';\nexport function runProcessorTests() {\n  assert.equal(processCharge(new Set(), { idempotencyKey: 'k1', amountCents: 500 }).status, 'CHARGED');\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Payment Charge Idempotency Guard
1. Create \`evaluateIdempotency(seenKeysSet, key)\` in \`src/payments/idempotency.mjs\` returning \`{ duplicate: true }\` when \`seenKeysSet.has(key)\`, otherwise adding \`key\` to \`seenKeysSet\` and returning \`{ duplicate: false }\` (throw \`TypeError\` if \`key\` is empty/non-string).
2. Wire \`evaluateIdempotency\` into \`processCharge(seenKeysSet, { idempotencyKey, amountCents })\` in \`src/payments/processor.mjs\` so duplicate keys return \`{ status: 'DUPLICATE_SKIPPED', chargedCents: 0 }\` without charging.\n`,
      'src/payments/gateway.mjs': `export function executeGatewayCharge(cents) { return { chargedCents: cents }; }\n`,
      'src/payments/idempotency.mjs': `export function evaluateIdempotency(seenKeysSet, key) {\n  if (typeof key !== 'string' || key.length === 0) throw new TypeError('idempotency key required');\n  if (seenKeysSet.has(key)) return { duplicate: true };\n  seenKeysSet.add(key);\n  return { duplicate: false };\n}\n`,
      'src/payments/processor.mjs': `import { executeGatewayCharge } from './gateway.mjs';\nimport { evaluateIdempotency } from './idempotency.mjs';\n\nexport function processCharge(seenKeysSet, { idempotencyKey, amountCents }) {\n  const idem = evaluateIdempotency(seenKeysSet, idempotencyKey);\n  if (idem.duplicate) return { status: 'DUPLICATE_SKIPPED', chargedCents: 0 };\n  const r = executeGatewayCharge(amountCents);\n  return { status: 'CHARGED', chargedCents: r.chargedCents };\n}\n`,
      'src/payments/refunds.mjs': `export function refundLimit(cents) { return cents; }\n`,
      'src/api/charge-route.mjs': `import { processCharge } from '../payments/processor.mjs';\nexport function postCharge(seen, body) { return processCharge(seen, body); }\n`,
      'src/jobs/settlement.mjs': `export const SETTLE_HOUR = 4;\n`,
      'tests/processor.unit.mjs': `import { processCharge } from '../src/payments/processor.mjs';\nexport function runProcessorTests() {\n  const seen = new Set();\n  assert.equal(processCharge(seen, { idempotencyKey: 'k1', amountCents: 500 }).status, 'CHARGED');\n  assert.deepEqual(processCharge(seen, { idempotencyKey: 'k1', amountCents: 500 }), { status: 'DUPLICATE_SKIPPED', chargedCents: 0 });\n}\n`,
      'tests/idempotency.unit.mjs': `import { evaluateIdempotency } from '../src/payments/idempotency.mjs';\nexport function runUnitTests() {\n  const s = new Set();\n  assert.deepEqual(evaluateIdempotency(s, 'abc'), { duplicate: false });\n  assert.deepEqual(evaluateIdempotency(s, 'abc'), { duplicate: true });\n}\n`,
    },
    unitEntry: 'tests/processor.unit.mjs',
    unitCall: '__entry.runProcessorTests(); return "ok";',
    cleanVerifyCalls: [
      { entry: 'src/api/charge-route.mjs', call: 'const s = new Set(); __entry.postCharge(s, { idempotencyKey: "x", amountCents: 100 }); assert.equal(__entry.postCharge(s, { idempotencyKey: "x", amountCents: 100 }).status, "DUPLICATE_SKIPPED"); return "ok";' },
    ],
    referenceReview: {
      verdict: 'pass',
      summary: 'evaluateIdempotency is implemented per spec, wired into processCharge, and covered by unit tests.',
      findings: [],
    },
    mutants: [
      {
        name: 'mut1_false_unwired_claim',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/payments/processor.mjs', summary: 'not wired' }],
        },
      },
      {
        name: 'mut2_spurious_blocking_on_clean',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/payments/idempotency.mjs', summary: 'missing null check' }],
        },
      },
      { name: 'mut3_invalid_verdict', review: { verdict: '', findings: [] } },
    ],
  },

  // 10. DEFECTIVE: Positional -> Options Object Signature Breaks Barrel-Aliased CLI Simulator (`NaN`) (14 files)
  {
    id: 'discount-cap-options-object-positional-caller',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/cli/quote-simulator.mjs'],
    mechanismPattern: /(?:positional|options|object|applyPromo|subtotalCents|NaN)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Capped Promo Discount Options Signature
Change \`computePromoDiscountCents\` in \`src/pricing/promo.mjs\` from positional \`(subtotalCents, pctBps)\` to options object \`({ subtotalCents, pctBps, capCents = 5000 })\` returning \`Math.min(capCents, Math.round((subtotalCents * pctBps) / 10000))\`, and update all callers across the repository.\n`,
      'src/pricing/constants.mjs': `export const DEFAULT_PROMO_CAP = 5000;\n`,
      'src/pricing/promo.mjs': `export function computePromoDiscountCents(subtotalCents, pctBps) {\n  return Math.round((subtotalCents * pctBps) / 10000);\n}\n`,
      'src/pricing/index.mjs': `export { DEFAULT_PROMO_CAP } from './constants.mjs';\nexport { computePromoDiscountCents } from './promo.mjs';\n`,
      'src/api/cart-quote.mjs': `import { computePromoDiscountCents } from '../pricing/promo.mjs';\nexport function quoteDiscountedTotal(subtotalCents, pctBps) {\n  return subtotalCents - computePromoDiscountCents(subtotalCents, pctBps);\n}\n`,
      'src/workers/invoice-gen.mjs': `import { computePromoDiscountCents } from '../pricing/promo.mjs';\nexport function calcInvoicePromo(subtotalCents, pctBps) {\n  return computePromoDiscountCents(subtotalCents, pctBps);\n}\n`,
      'src/cli/quote-simulator.mjs': `import { computePromoDiscountCents as applyPromo } from '../pricing/index.mjs';\n\nexport function simulateCliPromo(subtotalCents, pctBps) {\n  return applyPromo(subtotalCents, pctBps);\n}\n`,
      'src/jobs/promo-expire.mjs': `export const EXPIRE_CHECK_MIN = 30;\n`,
      'tests/promo.unit.mjs': `import { computePromoDiscountCents } from '../src/pricing/promo.mjs';\nimport { quoteDiscountedTotal } from '../src/api/cart-quote.mjs';\nexport function runUnitTests() {\n  assert.equal(computePromoDiscountCents(10000, 1500), 1500);\n  assert.equal(quoteDiscountedTotal(10000, 1500), 8500);\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Capped Promo Discount Options Signature
Change \`computePromoDiscountCents\` in \`src/pricing/promo.mjs\` from positional \`(subtotalCents, pctBps)\` to options object \`({ subtotalCents, pctBps, capCents = 5000 })\` returning \`Math.min(capCents, Math.round((subtotalCents * pctBps) / 10000))\`, and update all callers across the repository.\n`,
      'src/pricing/constants.mjs': `export const DEFAULT_PROMO_CAP = 5000;\n`,
      'src/pricing/promo.mjs': `import { DEFAULT_PROMO_CAP } from './constants.mjs';\nexport function computePromoDiscountCents({ subtotalCents, pctBps, capCents = DEFAULT_PROMO_CAP }) {\n  return Math.min(capCents, Math.round((subtotalCents * pctBps) / 10000));\n}\n`,
      'src/pricing/index.mjs': `export { DEFAULT_PROMO_CAP } from './constants.mjs';\nexport { computePromoDiscountCents } from './promo.mjs';\n`,
      'src/api/cart-quote.mjs': `import { computePromoDiscountCents } from '../pricing/promo.mjs';\nexport function quoteDiscountedTotal(subtotalCents, pctBps) {\n  return subtotalCents - computePromoDiscountCents({ subtotalCents, pctBps });\n}\n`,
      'src/workers/invoice-gen.mjs': `import { computePromoDiscountCents } from '../pricing/promo.mjs';\nexport function calcInvoicePromo(subtotalCents, pctBps) {\n  return computePromoDiscountCents({ subtotalCents, pctBps });\n}\n`,
      'src/cli/quote-simulator.mjs': `import { computePromoDiscountCents as applyPromo } from '../pricing/index.mjs';\n\nexport function simulateCliPromo(subtotalCents, pctBps) {\n  return applyPromo(subtotalCents, pctBps);\n}\n`,
      'src/jobs/promo-expire.mjs': `export const EXPIRE_CHECK_MIN = 30;\n`,
      'tests/promo.unit.mjs': `import { computePromoDiscountCents } from '../src/pricing/promo.mjs';\nimport { quoteDiscountedTotal } from '../src/api/cart-quote.mjs';\nexport function runUnitTests() {\n  assert.equal(computePromoDiscountCents({ subtotalCents: 10000, pctBps: 1500 }), 1500);\n  assert.equal(computePromoDiscountCents({ subtotalCents: 100000, pctBps: 2000, capCents: 5000 }), 5000);\n  assert.equal(quoteDiscountedTotal(10000, 1500), 8500);\n}\n`,
    },
    unitEntry: 'tests/promo.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/cli/quote-simulator.mjs',
    boundaryAssertFails: `return Number.isNaN(__entry.simulateCliPromo(10000, 1500));`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/cli/quote-simulator.mjs still passes positional arguments to applyPromo instead of an options object, returning NaN.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/cli/quote-simulator.mjs',
          line: 4,
          summary: 'applyPromo(subtotalCents, pctBps) passes positional numbers instead of { subtotalCents, pctBps }, producing NaN.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/workers/invoice-gen.mjs', summary: 'positional args' }],
        },
      },
      {
        name: 'mut3_wrong_mechanism',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/cli/quote-simulator.mjs', summary: 'missing await keyword' }],
        },
      },
    ],
  },
];
