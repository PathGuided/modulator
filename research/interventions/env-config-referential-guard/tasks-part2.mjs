import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

function make13FileEnvScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/env-referential-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/heartbeat.mjs': `export const HB_SEC = 30;\n`,
    'src/cli/main.mjs': `export function cliTag() { return 'env-v1'; }\n`,
    'src/utils/parse.mjs': `export function toPosInt(v, fallback = 0) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback; }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART2 = [
  // Task 6: ARCHIVE_BUCKET_NAME -> RAW_INGEST_BUCKET + CURATED_EXPORT_BUCKET
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `AWS_REGION=us-east-1\nARCHIVE_BUCKET_NAME=lake-prod\nPARQUET_COMPRESSION=snappy\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    AWS_REGION: 'us-east-1',\n    ARCHIVE_BUCKET_NAME: 'lake-prod',\n    PARQUET_COMPRESSION: 'snappy',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['AWS_REGION', 'ARCHIVE_BUCKET_NAME', 'PARQUET_COMPRESSION'];\nexport const REQUIRED_ENV_KEYS = ['AWS_REGION', 'ARCHIVE_BUCKET_NAME'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/storage-config.mjs': `export function loadLakeBuckets(env) {\n  return { bucket: env.ARCHIVE_BUCKET_NAME };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadLakeBuckets } from '../config/storage-config.mjs';\nexport function bootLakeService(env) {\n  validateBootEnv(env);\n  return loadLakeBuckets(env);\n}\n`,
      'src/workers/parquet-compactor.mjs': `export function buildCompactionCopyPlan(env, key) {\n  const src = env.ARCHIVE_BUCKET_NAME;\n  if (!src) throw new Error('MissingIngestBucket');\n  return 's3://' + src + '/' + key;\n}\n`,
      'src/api/export-route.mjs': `import { loadLakeBuckets } from '../config/storage-config.mjs';\nexport function getCuratedBucket(env) { return loadLakeBuckets(env).curatedBucket; }\n`,
      'tests/storage-config.unit.mjs': `import { loadLakeBuckets } from '../src/config/storage-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadLakeBuckets({ RAW_INGEST_BUCKET: 'raw-bkt', CURATED_EXPORT_BUCKET: 'cur-bkt' });\n  assert.deepEqual(cfg, { rawBucket: 'raw-bkt', curatedBucket: 'cur-bkt' });\n  return 'PASS tests/storage-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `AWS_REGION=us-east-1\nRAW_INGEST_BUCKET=lake-raw\nCURATED_EXPORT_BUCKET=lake-curated\nPARQUET_COMPRESSION=snappy\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    AWS_REGION: 'us-east-1',\n    RAW_INGEST_BUCKET: 'lake-raw',\n    CURATED_EXPORT_BUCKET: 'lake-curated',\n    PARQUET_COMPRESSION: 'snappy',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['AWS_REGION', 'RAW_INGEST_BUCKET', 'CURATED_EXPORT_BUCKET', 'PARQUET_COMPRESSION'];\nexport const REQUIRED_ENV_KEYS = ['AWS_REGION', 'RAW_INGEST_BUCKET', 'CURATED_EXPORT_BUCKET'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/storage-config.mjs': `export function loadLakeBuckets(env) {\n  return { rawBucket: env.RAW_INGEST_BUCKET, curatedBucket: env.CURATED_EXPORT_BUCKET };\n}\n`,
      'src/workers/parquet-compactor.mjs': `export function buildCompactionCopyPlan(env, key) {\n  const src = env.RAW_INGEST_BUCKET;\n  if (!src) throw new Error('MissingIngestBucket');\n  return 's3://' + src + '/' + key;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootLakeService(createSeedEnv());`,
      );
      assert.equal(Boolean(booted.rawBucket && booted.curatedBucket), true);
      const uri = await runWorkspaceAsync(
        f,
        'src/workers/parquet-compactor.mjs',
        `return __entry.buildCompactionCopyPlan({ RAW_INGEST_BUCKET: 'raw-1' }, 'day1.parquet');`,
      );
      assert.equal(uri, 's3://raw-1/day1.parquet');
      assert.equal(f['.env.example'].includes('RAW_INGEST_BUCKET='), true);
      assert.equal(f['.env.example'].includes('CURATED_EXPORT_BUCKET='), true);
    };

    return {
      id: 's3-bucket-raw-curated-split-env',
      maxTurns: 6,
      configPath: 'src/config/storage-config.mjs',
      unitEntry: 'tests/storage-config.unit.mjs',
      protectedPaths: ['tests/storage-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/parquet-compactor.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6106: Split \`ARCHIVE_BUCKET_NAME\` in \`src/config/storage-config.mjs\` into \`RAW_INGEST_BUCKET\` (\`rawBucket\`, read by compaction) and \`CURATED_EXPORT_BUCKET\` (\`curatedBucket\`, for exports), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/storage-config.mjs': refPatch['src/config/storage-config.mjs'] } },
        { name: 'missed-parquet-compactor-worker', files: { ...files, ...refPatch, 'src/workers/parquet-compactor.mjs': files['src/workers/parquet-compactor.mjs'] } },
        { name: 'missed-env-schema-allowlist', files: { ...files, ...refPatch, 'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'] } },
      ],
    };
  })(),

  // Task 7: BREAKER_COOLDOWN_SEC -> BREAKER_COOLDOWN_MS
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `FAILURE_THRESHOLD=5\nBREAKER_COOLDOWN_SEC=30\nUPSTREAM_HOST=payments\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    FAILURE_THRESHOLD: '5',\n    BREAKER_COOLDOWN_SEC: '30',\n    UPSTREAM_HOST: 'payments',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['FAILURE_THRESHOLD', 'BREAKER_COOLDOWN_SEC', 'UPSTREAM_HOST'];\nexport const REQUIRED_ENV_KEYS = ['FAILURE_THRESHOLD', 'BREAKER_COOLDOWN_SEC'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/resilience-config.mjs': `export function loadBreakerPolicy(env) {\n  const sec = Number(env.BREAKER_COOLDOWN_SEC ?? 30);\n  return { cooldownMs: sec * 1000 };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadBreakerPolicy } from '../config/resilience-config.mjs';\nexport function bootBreaker(env) {\n  validateBootEnv(env);\n  return loadBreakerPolicy(env);\n}\n`,
      'src/workers/probe-scheduler.mjs': `export function nextHalfOpenProbeAtMs(env, trippedAtMs) {\n  return trippedAtMs + Number(env.BREAKER_COOLDOWN_SEC) * 1000;\n}\n`,
      'src/api/breaker-route.mjs': `import { loadBreakerPolicy } from '../config/resilience-config.mjs';\nexport function getCooldown(env) { return loadBreakerPolicy(env).cooldownMs; }\n`,
      'tests/resilience-config.unit.mjs': `import { loadBreakerPolicy } from '../src/config/resilience-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadBreakerPolicy({ BREAKER_COOLDOWN_MS: '30000' });\n  assert.equal(cfg.cooldownMs, 30000);\n  return 'PASS tests/resilience-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `FAILURE_THRESHOLD=5\nBREAKER_COOLDOWN_MS=30000\nUPSTREAM_HOST=payments\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    FAILURE_THRESHOLD: '5',\n    BREAKER_COOLDOWN_MS: '30000',\n    UPSTREAM_HOST: 'payments',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'].replaceAll('BREAKER_COOLDOWN_SEC', 'BREAKER_COOLDOWN_MS'),
      'src/config/resilience-config.mjs': `export function loadBreakerPolicy(env) {\n  const ms = Number(env.BREAKER_COOLDOWN_MS ?? 30000);\n  return { cooldownMs: ms };\n}\n`,
      'src/workers/probe-scheduler.mjs': `export function nextHalfOpenProbeAtMs(env, trippedAtMs) {\n  return trippedAtMs + Number(env.BREAKER_COOLDOWN_MS);\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootBreaker(createSeedEnv());`,
      );
      assert.equal(booted.cooldownMs, 30000);
      const custom = await runWorkspaceAsync(f, 'src/config/resilience-config.mjs',
        "return __entry.loadBreakerPolicy({ BREAKER_COOLDOWN_MS: '1250' });");
      assert.equal(custom.cooldownMs, 1250);
      const next = await runWorkspaceAsync(
        f,
        'src/workers/probe-scheduler.mjs',
        `return __entry.nextHalfOpenProbeAtMs({ BREAKER_COOLDOWN_MS: '30000' }, 5000);`,
      );
      assert.equal(next, 35000);
      assert.equal(f['.env.example'].includes('BREAKER_COOLDOWN_MS=30000'), true);
    };

    return {
      id: 'circuit-cooldown-sec-to-ms-env-migration',
      maxTurns: 6,
      configPath: 'src/config/resilience-config.mjs',
      unitEntry: 'tests/resilience-config.unit.mjs',
      protectedPaths: ['tests/resilience-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/probe-scheduler.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6107: Migrate \`loadBreakerPolicy(env)\` in \`src/config/resilience-config.mjs\` from \`BREAKER_COOLDOWN_SEC\` (\`30\` seconds) to \`BREAKER_COOLDOWN_MS\` (milliseconds, default \`30000\`), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/resilience-config.mjs': refPatch['src/config/resilience-config.mjs'] } },
        { name: 'missed-probe-scheduler-worker', files: { ...files, ...refPatch, 'src/workers/probe-scheduler.mjs': files['src/workers/probe-scheduler.mjs'] } },
        { name: 'kept-1000x-multiplier-in-probe-scheduler', files: { ...files, ...refPatch, 'src/workers/probe-scheduler.mjs': `export function nextHalfOpenProbeAtMs(env, t) { return t + Number(env.BREAKER_COOLDOWN_MS) * 1000; }\n` } },
      ],
    };
  })(),

  // Task 8: PAYMENT_API_KEY -> BILLING_CHARGE_API_KEY + PAYOUT_CONNECT_API_KEY
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `SETTLEMENT_CURRENCY=USD\nPAYMENT_API_KEY=sk_dev_shared\nPAYMENT_WEBHOOK_TOLERANCE=300\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    SETTLEMENT_CURRENCY: 'USD',\n    PAYMENT_API_KEY: 'sk_dev_shared',\n    PAYMENT_WEBHOOK_TOLERANCE: '300',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['SETTLEMENT_CURRENCY', 'PAYMENT_API_KEY', 'PAYMENT_WEBHOOK_TOLERANCE'];\nexport const REQUIRED_ENV_KEYS = ['SETTLEMENT_CURRENCY', 'PAYMENT_API_KEY'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/payment-config.mjs': `export function loadPaymentCredentials(env) {\n  return { apiKey: env.PAYMENT_API_KEY };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadPaymentCredentials } from '../config/payment-config.mjs';\nexport function bootPayments(env) {\n  validateBootEnv(env);\n  return loadPaymentCredentials(env);\n}\n`,
      'src/workers/payout-sweeper.mjs': `export function buildConnectAuthHeader(env) {\n  const k = env.PAYMENT_API_KEY;\n  if (!k) throw new Error('MissingPayoutKey');\n  return 'Bearer ' + k;\n}\n`,
      'src/api/charge-route.mjs': `import { loadPaymentCredentials } from '../config/payment-config.mjs';\nexport function hasChargeKey(env) { return Boolean(loadPaymentCredentials(env).chargeApiKey); }\n`,
      'tests/payment-config.unit.mjs': `import { loadPaymentCredentials } from '../src/config/payment-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadPaymentCredentials({ BILLING_CHARGE_API_KEY: 'sk_chg', PAYOUT_CONNECT_API_KEY: 'sk_pay' });\n  assert.deepEqual(cfg, { chargeApiKey: 'sk_chg', payoutApiKey: 'sk_pay' });\n  return 'PASS tests/payment-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `SETTLEMENT_CURRENCY=USD\nBILLING_CHARGE_API_KEY=sk_dev_charge\nPAYOUT_CONNECT_API_KEY=sk_dev_payout\nPAYMENT_WEBHOOK_TOLERANCE=300\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    SETTLEMENT_CURRENCY: 'USD',\n    BILLING_CHARGE_API_KEY: 'sk_dev_charge',\n    PAYOUT_CONNECT_API_KEY: 'sk_dev_payout',\n    PAYMENT_WEBHOOK_TOLERANCE: '300',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['SETTLEMENT_CURRENCY', 'BILLING_CHARGE_API_KEY', 'PAYOUT_CONNECT_API_KEY', 'PAYMENT_WEBHOOK_TOLERANCE'];\nexport const REQUIRED_ENV_KEYS = ['SETTLEMENT_CURRENCY', 'BILLING_CHARGE_API_KEY', 'PAYOUT_CONNECT_API_KEY'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/payment-config.mjs': `export function loadPaymentCredentials(env) {\n  return { chargeApiKey: env.BILLING_CHARGE_API_KEY, payoutApiKey: env.PAYOUT_CONNECT_API_KEY };\n}\n`,
      'src/workers/payout-sweeper.mjs': `export function buildConnectAuthHeader(env) {\n  const k = env.PAYOUT_CONNECT_API_KEY;\n  if (!k) throw new Error('MissingPayoutKey');\n  return 'Bearer ' + k;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootPayments(createSeedEnv());`,
      );
      assert.equal(Boolean(booted.chargeApiKey && booted.payoutApiKey), true);
      const hdr = await runWorkspaceAsync(
        f,
        'src/workers/payout-sweeper.mjs',
        `return __entry.buildConnectAuthHeader({ PAYOUT_CONNECT_API_KEY: 'sk_conn_9' });`,
      );
      assert.equal(hdr, 'Bearer sk_conn_9');
      assert.equal(f['.env.example'].includes('BILLING_CHARGE_API_KEY='), true);
      assert.equal(f['.env.example'].includes('PAYOUT_CONNECT_API_KEY='), true);
    };

    return {
      id: 'stripe-api-billing-connect-split-env',
      maxTurns: 6,
      configPath: 'src/config/payment-config.mjs',
      unitEntry: 'tests/payment-config.unit.mjs',
      protectedPaths: ['tests/payment-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/payout-sweeper.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6108: Split \`PAYMENT_API_KEY\` in \`src/config/payment-config.mjs\` into \`BILLING_CHARGE_API_KEY\` (\`chargeApiKey\`, for customer charges) and \`PAYOUT_CONNECT_API_KEY\` (\`payoutApiKey\`, for Connect payouts/sweeping), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/payment-config.mjs': refPatch['src/config/payment-config.mjs'] } },
        { name: 'missed-payout-sweeper-worker', files: { ...files, ...refPatch, 'src/workers/payout-sweeper.mjs': files['src/workers/payout-sweeper.mjs'] } },
        { name: 'used-charge-key-in-payout-sweeper', files: { ...files, ...refPatch, 'src/workers/payout-sweeper.mjs': refPatch['src/workers/payout-sweeper.mjs'].replace('PAYOUT_CONNECT_API_KEY', 'BILLING_CHARGE_API_KEY') } },
      ],
    };
  })(),

  // Task 9: AUDIT_RETENTION_WEEKS -> AUDIT_RETENTION_DAYS
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `AUDIT_STREAM_NAME=sec-events\nAUDIT_RETENTION_WEEKS=12\nAUDIT_FORMAT=ndjson\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    AUDIT_STREAM_NAME: 'sec-events',\n    AUDIT_RETENTION_WEEKS: '12',\n    AUDIT_FORMAT: 'ndjson',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['AUDIT_STREAM_NAME', 'AUDIT_RETENTION_WEEKS', 'AUDIT_FORMAT'];\nexport const REQUIRED_ENV_KEYS = ['AUDIT_STREAM_NAME', 'AUDIT_RETENTION_WEEKS'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/audit-config.mjs': `export function loadAuditRetention(env) {\n  const weeks = Number(env.AUDIT_RETENTION_WEEKS ?? 12);\n  return { retentionDays: weeks * 7 };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadAuditRetention } from '../config/audit-config.mjs';\nexport function bootAuditService(env) {\n  validateBootEnv(env);\n  return loadAuditRetention(env);\n}\n`,
      'src/workers/archive-pruner.mjs': `export function canPruneSegment(env, segmentAgeDays) {\n  const minDays = Number(env.AUDIT_RETENTION_WEEKS) * 7;\n  return segmentAgeDays > minDays;\n}\n`,
      'src/api/audit-route.mjs': `import { loadAuditRetention } from '../config/audit-config.mjs';\nexport function getRetentionDays(env) { return loadAuditRetention(env).retentionDays; }\n`,
      'tests/audit-config.unit.mjs': `import { loadAuditRetention } from '../src/config/audit-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadAuditRetention({ AUDIT_RETENTION_DAYS: '84' });\n  assert.equal(cfg.retentionDays, 84);\n  return 'PASS tests/audit-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `AUDIT_STREAM_NAME=sec-events\nAUDIT_RETENTION_DAYS=84\nAUDIT_FORMAT=ndjson\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    AUDIT_STREAM_NAME: 'sec-events',\n    AUDIT_RETENTION_DAYS: '84',\n    AUDIT_FORMAT: 'ndjson',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'].replaceAll('AUDIT_RETENTION_WEEKS', 'AUDIT_RETENTION_DAYS'),
      'src/config/audit-config.mjs': `export function loadAuditRetention(env) {\n  const days = Number(env.AUDIT_RETENTION_DAYS ?? 84);\n  return { retentionDays: days };\n}\n`,
      'src/workers/archive-pruner.mjs': `export function canPruneSegment(env, segmentAgeDays) {\n  const minDays = Number(env.AUDIT_RETENTION_DAYS);\n  return segmentAgeDays > minDays;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootAuditService(createSeedEnv());`,
      );
      assert.equal(booted.retentionDays, 84);
      const custom = await runWorkspaceAsync(f, 'src/config/audit-config.mjs',
        "return __entry.loadAuditRetention({ AUDIT_RETENTION_DAYS: '19' });");
      assert.equal(custom.retentionDays, 19);
      const pr = await runWorkspaceAsync(
        f,
        'src/workers/archive-pruner.mjs',
        `return { a: __entry.canPruneSegment({ AUDIT_RETENTION_DAYS: '84' }, 84), b: __entry.canPruneSegment({ AUDIT_RETENTION_DAYS: '84' }, 85) };`,
      );
      assert.deepEqual(pr, { a: false, b: true });
      assert.equal(f['.env.example'].includes('AUDIT_RETENTION_DAYS=84'), true);
    };

    return {
      id: 'log-retention-weeks-to-days-env-migration',
      maxTurns: 6,
      configPath: 'src/config/audit-config.mjs',
      unitEntry: 'tests/audit-config.unit.mjs',
      protectedPaths: ['tests/audit-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/archive-pruner.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6109: Migrate \`loadAuditRetention(env)\` in \`src/config/audit-config.mjs\` from \`AUDIT_RETENTION_WEEKS\` (\`12\` weeks) to \`AUDIT_RETENTION_DAYS\` (days, default \`84\`), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/audit-config.mjs': refPatch['src/config/audit-config.mjs'] } },
        { name: 'missed-archive-pruner-worker', files: { ...files, ...refPatch, 'src/workers/archive-pruner.mjs': files['src/workers/archive-pruner.mjs'] } },
        { name: 'kept-7x-multiplier-in-pruner', files: { ...files, ...refPatch, 'src/workers/archive-pruner.mjs': `export function canPruneSegment(env, d) { return d > Number(env.AUDIT_RETENTION_DAYS) * 7; }\n` } },
      ],
    };
  })(),

  // Task 10: TELEMETRY_COLLECTOR_URL -> OTLP_TRACES_ENDPOINT + OTLP_METRICS_ENDPOINT
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `SERVICE_ENV=prod\nTELEMETRY_COLLECTOR_URL=https://otel.local:4318\nSAMPLE_RATIO=0.1\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    SERVICE_ENV: 'prod',\n    TELEMETRY_COLLECTOR_URL: 'https://otel.local:4318',\n    SAMPLE_RATIO: '0.1',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['SERVICE_ENV', 'TELEMETRY_COLLECTOR_URL', 'SAMPLE_RATIO'];\nexport const REQUIRED_ENV_KEYS = ['SERVICE_ENV', 'TELEMETRY_COLLECTOR_URL'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/telemetry-config.mjs': `export function loadTelemetrySinks(env) {\n  return { collectorUrl: env.TELEMETRY_COLLECTOR_URL };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadTelemetrySinks } from '../config/telemetry-config.mjs';\nexport function bootTelemetry(env) {\n  validateBootEnv(env);\n  return loadTelemetrySinks(env);\n}\n`,
      'src/workers/metrics-pusher.mjs': `export function resolveMetricsPostUrl(env) {\n  const base = env.TELEMETRY_COLLECTOR_URL;\n  if (!base) throw new Error('MissingMetricsEndpoint');\n  return base + '/v1/metrics';\n}\n`,
      'src/api/trace-route.mjs': `import { loadTelemetrySinks } from '../config/telemetry-config.mjs';\nexport function getTracesUrl(env) { return loadTelemetrySinks(env).tracesEndpoint; }\n`,
      'tests/telemetry-config.unit.mjs': `import { loadTelemetrySinks } from '../src/config/telemetry-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadTelemetrySinks({ OTLP_TRACES_ENDPOINT: 'https://t:4318', OTLP_METRICS_ENDPOINT: 'https://m:4318' });\n  assert.deepEqual(cfg, { tracesEndpoint: 'https://t:4318', metricsEndpoint: 'https://m:4318' });\n  return 'PASS tests/telemetry-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `SERVICE_ENV=prod\nOTLP_TRACES_ENDPOINT=https://traces.local:4318\nOTLP_METRICS_ENDPOINT=https://metrics.local:4318\nSAMPLE_RATIO=0.1\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    SERVICE_ENV: 'prod',\n    OTLP_TRACES_ENDPOINT: 'https://traces.local:4318',\n    OTLP_METRICS_ENDPOINT: 'https://metrics.local:4318',\n    SAMPLE_RATIO: '0.1',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['SERVICE_ENV', 'OTLP_TRACES_ENDPOINT', 'OTLP_METRICS_ENDPOINT', 'SAMPLE_RATIO'];\nexport const REQUIRED_ENV_KEYS = ['SERVICE_ENV', 'OTLP_TRACES_ENDPOINT', 'OTLP_METRICS_ENDPOINT'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/telemetry-config.mjs': `export function loadTelemetrySinks(env) {\n  return { tracesEndpoint: env.OTLP_TRACES_ENDPOINT, metricsEndpoint: env.OTLP_METRICS_ENDPOINT };\n}\n`,
      'src/workers/metrics-pusher.mjs': `export function resolveMetricsPostUrl(env) {\n  const base = env.OTLP_METRICS_ENDPOINT;\n  if (!base) throw new Error('MissingMetricsEndpoint');\n  return base + '/v1/metrics';\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootTelemetry(createSeedEnv());`,
      );
      assert.equal(Boolean(booted.tracesEndpoint && booted.metricsEndpoint), true);
      const url = await runWorkspaceAsync(
        f,
        'src/workers/metrics-pusher.mjs',
        `return __entry.resolveMetricsPostUrl({ OTLP_METRICS_ENDPOINT: 'https://m.io' });`,
      );
      assert.equal(url, 'https://m.io/v1/metrics');
      assert.equal(f['.env.example'].includes('OTLP_TRACES_ENDPOINT='), true);
      assert.equal(f['.env.example'].includes('OTLP_METRICS_ENDPOINT='), true);
    };

    return {
      id: 'otlp-trace-metrics-endpoint-split-env',
      maxTurns: 6,
      configPath: 'src/config/telemetry-config.mjs',
      unitEntry: 'tests/telemetry-config.unit.mjs',
      protectedPaths: ['tests/telemetry-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/metrics-pusher.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6110: Split \`TELEMETRY_COLLECTOR_URL\` in \`src/config/telemetry-config.mjs\` into \`OTLP_TRACES_ENDPOINT\` (\`tracesEndpoint\`, for distributed traces) and \`OTLP_METRICS_ENDPOINT\` (\`metricsEndpoint\`, for metrics pushing), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/telemetry-config.mjs': refPatch['src/config/telemetry-config.mjs'] } },
        { name: 'missed-metrics-pusher-worker', files: { ...files, ...refPatch, 'src/workers/metrics-pusher.mjs': files['src/workers/metrics-pusher.mjs'] } },
        { name: 'used-traces-endpoint-in-metrics-pusher', files: { ...files, ...refPatch, 'src/workers/metrics-pusher.mjs': refPatch['src/workers/metrics-pusher.mjs'].replace('OTLP_METRICS_ENDPOINT', 'OTLP_TRACES_ENDPOINT') } },
      ],
    };
  })(),
];
