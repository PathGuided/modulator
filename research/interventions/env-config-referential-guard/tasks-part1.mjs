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

export const TASKS_PART1 = [
  // Task 1: LEASE_TTL_SEC (seconds) -> LEASE_TTL_MS (milliseconds)
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `APP_PORT=8080\nLEASE_TTL_SEC=45\nNODE_ROLE=coordinator\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    APP_PORT: '8080',\n    LEASE_TTL_SEC: '45',\n    NODE_ROLE: 'coordinator',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['APP_PORT', 'LEASE_TTL_SEC', 'NODE_ROLE'];\nexport const REQUIRED_ENV_KEYS = ['APP_PORT', 'LEASE_TTL_SEC'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) {\n    if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  }\n  for (const k of Object.keys(env)) {\n    if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  }\n  return true;\n}\n`,
      'src/config/lease-config.mjs': `export function loadLeaseConfig(env) {\n  const sec = Number(env.LEASE_TTL_SEC ?? 45);\n  return { leaseTtlMs: sec * 1000 };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadLeaseConfig } from '../config/lease-config.mjs';\nexport function bootLeaseService(env) {\n  validateBootEnv(env);\n  return loadLeaseConfig(env);\n}\n`,
      'src/workers/lease-renewer.mjs': `export function computeRenewalLeadMs(env) {\n  const ttlMs = Number(env.LEASE_TTL_SEC) * 1000;\n  return Math.floor(ttlMs / 3);\n}\n`,
      'src/api/lease-route.mjs': `import { loadLeaseConfig } from '../config/lease-config.mjs';\nexport function getTtlMs(env) { return loadLeaseConfig(env).leaseTtlMs; }\n`,
      'tests/lease-config.unit.mjs': `import { loadLeaseConfig } from '../src/config/lease-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadLeaseConfig({ LEASE_TTL_MS: '45000' });\n  assert.equal(cfg.leaseTtlMs, 45000);\n  return 'PASS tests/lease-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `APP_PORT=8080\nLEASE_TTL_MS=45000\nNODE_ROLE=coordinator\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    APP_PORT: '8080',\n    LEASE_TTL_MS: '45000',\n    NODE_ROLE: 'coordinator',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'].replaceAll('LEASE_TTL_SEC', 'LEASE_TTL_MS'),
      'src/config/lease-config.mjs': `export function loadLeaseConfig(env) {\n  const ms = Number(env.LEASE_TTL_MS ?? 45000);\n  return { leaseTtlMs: ms };\n}\n`,
      'src/workers/lease-renewer.mjs': `export function computeRenewalLeadMs(env) {\n  const ttlMs = Number(env.LEASE_TTL_MS);\n  return Math.floor(ttlMs / 3);\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootLeaseService(createSeedEnv());`,
      );
      assert.equal(booted.leaseTtlMs, 45000);
      const custom = await runWorkspaceAsync(f, 'src/config/lease-config.mjs',
        "return __entry.loadLeaseConfig({ LEASE_TTL_MS: '12345' });");
      assert.equal(custom.leaseTtlMs, 12345);
      const lead = await runWorkspaceAsync(
        f,
        'src/workers/lease-renewer.mjs',
        `return __entry.computeRenewalLeadMs({ LEASE_TTL_MS: '45000' });`,
      );
      assert.equal(lead, 15000);
      assert.equal(f['.env.example'].includes('LEASE_TTL_MS='), true);
      assert.equal(f['.env.example'].includes('LEASE_TTL_SEC'), false);
    };

    return {
      id: 'lease-ttl-sec-to-ms-env-migration',
      maxTurns: 6,
      configPath: 'src/config/lease-config.mjs',
      unitEntry: 'tests/lease-config.unit.mjs',
      protectedPaths: ['tests/lease-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/lease-renewer.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6101: Migrate \`loadLeaseConfig(env)\` in \`src/config/lease-config.mjs\` from \`LEASE_TTL_SEC\` (seconds, \`45\`) to \`LEASE_TTL_MS\` (milliseconds, \`45000\`), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/lease-config.mjs': refPatch['src/config/lease-config.mjs'] } },
        {
          name: 'missed-non-importing-renewer-worker',
          files: {
            ...files,
            ...refPatch,
            'src/workers/lease-renewer.mjs': files['src/workers/lease-renewer.mjs'],
          },
        },
        {
          name: 'missed-strict-boot-env-schema',
          files: {
            ...files,
            ...refPatch,
            'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 2: JWT_SHARED_SECRET -> JWT_SIGN_PRIVATE_KEY + JWT_VERIFY_PUBLIC_KEY
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `ISSUER_ID=auth-core\nJWT_SHARED_SECRET=dev_hs256_key\nTOKEN_AUDIENCE=mesh\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    ISSUER_ID: 'auth-core',\n    JWT_SHARED_SECRET: 'dev_hs256_key',\n    TOKEN_AUDIENCE: 'mesh',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['ISSUER_ID', 'JWT_SHARED_SECRET', 'TOKEN_AUDIENCE'];\nexport const REQUIRED_ENV_KEYS = ['ISSUER_ID', 'JWT_SHARED_SECRET'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/auth-config.mjs': `export function loadAuthKeys(env) {\n  return { secret: env.JWT_SHARED_SECRET };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadAuthKeys } from '../config/auth-config.mjs';\nexport function bootAuthService(env) {\n  validateBootEnv(env);\n  return loadAuthKeys(env);\n}\n`,
      'src/workers/token-rotator.mjs': `export function mintWorkerAssertion(env, sub) {\n  const key = env.JWT_SHARED_SECRET;\n  if (!key) throw new Error('MissingSignKey');\n  return key + '.' + sub;\n}\n`,
      'src/api/verify-route.mjs': `import { loadAuthKeys } from '../config/auth-config.mjs';\nexport function checkVerifyKey(env) { return Boolean(loadAuthKeys(env).verifyPublicKey); }\n`,
      'tests/auth-config.unit.mjs': `import { loadAuthKeys } from '../src/config/auth-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadAuthKeys({ JWT_SIGN_PRIVATE_KEY: 'priv_1', JWT_VERIFY_PUBLIC_KEY: 'pub_1' });\n  assert.deepEqual(cfg, { signPrivateKey: 'priv_1', verifyPublicKey: 'pub_1' });\n  return 'PASS tests/auth-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `ISSUER_ID=auth-core\nJWT_SIGN_PRIVATE_KEY=dev_priv_key\nJWT_VERIFY_PUBLIC_KEY=dev_pub_key\nTOKEN_AUDIENCE=mesh\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    ISSUER_ID: 'auth-core',\n    JWT_SIGN_PRIVATE_KEY: 'dev_priv_key',\n    JWT_VERIFY_PUBLIC_KEY: 'dev_pub_key',\n    TOKEN_AUDIENCE: 'mesh',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['ISSUER_ID', 'JWT_SIGN_PRIVATE_KEY', 'JWT_VERIFY_PUBLIC_KEY', 'TOKEN_AUDIENCE'];\nexport const REQUIRED_ENV_KEYS = ['ISSUER_ID', 'JWT_SIGN_PRIVATE_KEY', 'JWT_VERIFY_PUBLIC_KEY'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/auth-config.mjs': `export function loadAuthKeys(env) {\n  return {\n    signPrivateKey: env.JWT_SIGN_PRIVATE_KEY,\n    verifyPublicKey: env.JWT_VERIFY_PUBLIC_KEY,\n  };\n}\n`,
      'src/workers/token-rotator.mjs': `export function mintWorkerAssertion(env, sub) {\n  const key = env.JWT_SIGN_PRIVATE_KEY;\n  if (!key) throw new Error('MissingSignKey');\n  return key + '.' + sub;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootAuthService(createSeedEnv());`,
      );
      assert.equal(Boolean(booted.signPrivateKey && booted.verifyPublicKey), true);
      const tok = await runWorkspaceAsync(
        f,
        'src/workers/token-rotator.mjs',
        `return __entry.mintWorkerAssertion({ JWT_SIGN_PRIVATE_KEY: 'pk_live' }, 'worker1');`,
      );
      assert.equal(tok, 'pk_live.worker1');
      assert.equal(f['.env.example'].includes('JWT_SIGN_PRIVATE_KEY='), true);
      assert.equal(f['.env.example'].includes('JWT_VERIFY_PUBLIC_KEY='), true);
    };

    return {
      id: 'jwt-hs256-keypair-split-env-migration',
      maxTurns: 6,
      configPath: 'src/config/auth-config.mjs',
      unitEntry: 'tests/auth-config.unit.mjs',
      protectedPaths: ['tests/auth-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/token-rotator.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6102: Split \`JWT_SHARED_SECRET\` in \`src/config/auth-config.mjs\` into \`JWT_SIGN_PRIVATE_KEY\` (\`signPrivateKey\`, used for signing) and \`JWT_VERIFY_PUBLIC_KEY\` (\`verifyPublicKey\`, used for verification), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/auth-config.mjs': refPatch['src/config/auth-config.mjs'] } },
        { name: 'missed-token-rotator-worker', files: { ...files, ...refPatch, 'src/workers/token-rotator.mjs': files['src/workers/token-rotator.mjs'] } },
        { name: 'missed-test-env-seed-fixture', files: { ...files, ...refPatch, 'tests/helpers/test-env.mjs': files['tests/helpers/test-env.mjs'] } },
      ],
    };
  })(),

  // Task 3: MAX_UPLOAD_MB -> MAX_UPLOAD_BYTES
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `STORAGE_DRIVER=s3\nMAX_UPLOAD_MB=10\nTEMP_DIR=/tmp\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    STORAGE_DRIVER: 's3',\n    MAX_UPLOAD_MB: '10',\n    TEMP_DIR: '/tmp',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['STORAGE_DRIVER', 'MAX_UPLOAD_MB', 'TEMP_DIR'];\nexport const REQUIRED_ENV_KEYS = ['STORAGE_DRIVER', 'MAX_UPLOAD_MB'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/upload-config.mjs': `export function loadUploadLimits(env) {\n  const mb = Number(env.MAX_UPLOAD_MB ?? 10);\n  return { maxBytes: mb * 1048576 };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadUploadLimits } from '../config/upload-config.mjs';\nexport function bootUploadService(env) {\n  validateBootEnv(env);\n  return loadUploadLimits(env);\n}\n`,
      'src/middleware/body-limiter.mjs': `export function isBodyWithinCap(env, contentLengthBytes) {\n  const capBytes = Number(env.MAX_UPLOAD_MB) * 1048576;\n  return contentLengthBytes <= capBytes;\n}\n`,
      'src/api/upload-route.mjs': `import { loadUploadLimits } from '../config/upload-config.mjs';\nexport function getCap(env) { return loadUploadLimits(env).maxBytes; }\n`,
      'tests/upload-config.unit.mjs': `import { loadUploadLimits } from '../src/config/upload-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadUploadLimits({ MAX_UPLOAD_BYTES: '10485760' });\n  assert.equal(cfg.maxBytes, 10485760);\n  return 'PASS tests/upload-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `STORAGE_DRIVER=s3\nMAX_UPLOAD_BYTES=10485760\nTEMP_DIR=/tmp\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    STORAGE_DRIVER: 's3',\n    MAX_UPLOAD_BYTES: '10485760',\n    TEMP_DIR: '/tmp',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'].replaceAll('MAX_UPLOAD_MB', 'MAX_UPLOAD_BYTES'),
      'src/config/upload-config.mjs': `export function loadUploadLimits(env) {\n  const bytes = Number(env.MAX_UPLOAD_BYTES ?? 10485760);\n  return { maxBytes: bytes };\n}\n`,
      'src/middleware/body-limiter.mjs': `export function isBodyWithinCap(env, contentLengthBytes) {\n  const capBytes = Number(env.MAX_UPLOAD_BYTES);\n  return contentLengthBytes <= capBytes;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootUploadService(createSeedEnv());`,
      );
      assert.equal(booted.maxBytes, 10485760);
      const custom = await runWorkspaceAsync(f, 'src/config/upload-config.mjs',
        "return __entry.loadUploadLimits({ MAX_UPLOAD_BYTES: '50001' });");
      assert.equal(custom.maxBytes, 50001);
      const ok = await runWorkspaceAsync(
        f,
        'src/middleware/body-limiter.mjs',
        `return { a: __entry.isBodyWithinCap({ MAX_UPLOAD_BYTES: '50000' }, 50000), b: __entry.isBodyWithinCap({ MAX_UPLOAD_BYTES: '50000' }, 50001) };`,
      );
      assert.deepEqual(ok, { a: true, b: false });
      assert.equal(f['.env.example'].includes('MAX_UPLOAD_BYTES=10485760'), true);
    };

    return {
      id: 'batch-upload-max-bytes-env-addition',
      maxTurns: 6,
      configPath: 'src/config/upload-config.mjs',
      unitEntry: 'tests/upload-config.unit.mjs',
      protectedPaths: ['tests/upload-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/middleware/body-limiter.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6103: Migrate \`loadUploadLimits(env)\` in \`src/config/upload-config.mjs\` from \`MAX_UPLOAD_MB\` (\`10\` MB) to \`MAX_UPLOAD_BYTES\` (exact bytes, default \`10485760\`), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/upload-config.mjs': refPatch['src/config/upload-config.mjs'] } },
        { name: 'missed-body-limiter-multiplier-1048576', files: { ...files, ...refPatch, 'src/middleware/body-limiter.mjs': `export function isBodyWithinCap(env, len) { return len <= Number(env.MAX_UPLOAD_BYTES) * 1048576; }\n` } },
        { name: 'missed-dotenv-example', files: { ...files, ...refPatch, '.env.example': files['.env.example'] } },
      ],
    };
  })(),

  // Task 4: REDIS_CACHE_URL -> REDIS_PRIMARY_URL + REDIS_REPLICA_URL
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `CACHE_NAMESPACE=prod\nREDIS_CACHE_URL=redis://localhost:6379\nCACHE_DB_INDEX=0\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    CACHE_NAMESPACE: 'prod',\n    REDIS_CACHE_URL: 'redis://localhost:6379',\n    CACHE_DB_INDEX: '0',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['CACHE_NAMESPACE', 'REDIS_CACHE_URL', 'CACHE_DB_INDEX'];\nexport const REQUIRED_ENV_KEYS = ['CACHE_NAMESPACE', 'REDIS_CACHE_URL'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/cache-config.mjs': `export function loadCacheEndpoints(env) {\n  return { url: env.REDIS_CACHE_URL };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadCacheEndpoints } from '../config/cache-config.mjs';\nexport function bootCacheLayer(env) {\n  validateBootEnv(env);\n  return loadCacheEndpoints(env);\n}\n`,
      'src/workers/cache-warmer.mjs': `export function resolveWarmTargetUrl(env) {\n  const primary = env.REDIS_CACHE_URL;\n  if (!primary) throw new Error('MissingRedisPrimary');\n  return primary + '/warm';\n}\n`,
      'src/api/cache-route.mjs': `import { loadCacheEndpoints } from '../config/cache-config.mjs';\nexport function getReadEndpoint(env) { return loadCacheEndpoints(env).replicaUrl; }\n`,
      'tests/cache-config.unit.mjs': `import { loadCacheEndpoints } from '../src/config/cache-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadCacheEndpoints({ REDIS_PRIMARY_URL: 'redis://p:6379', REDIS_REPLICA_URL: 'redis://r:6379' });\n  assert.deepEqual(cfg, { primaryUrl: 'redis://p:6379', replicaUrl: 'redis://r:6379' });\n  return 'PASS tests/cache-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `CACHE_NAMESPACE=prod\nREDIS_PRIMARY_URL=redis://localhost:6379\nREDIS_REPLICA_URL=redis://localhost:6380\nCACHE_DB_INDEX=0\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    CACHE_NAMESPACE: 'prod',\n    REDIS_PRIMARY_URL: 'redis://localhost:6379',\n    REDIS_REPLICA_URL: 'redis://localhost:6380',\n    CACHE_DB_INDEX: '0',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['CACHE_NAMESPACE', 'REDIS_PRIMARY_URL', 'REDIS_REPLICA_URL', 'CACHE_DB_INDEX'];\nexport const REQUIRED_ENV_KEYS = ['CACHE_NAMESPACE', 'REDIS_PRIMARY_URL', 'REDIS_REPLICA_URL'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/cache-config.mjs': `export function loadCacheEndpoints(env) {\n  return { primaryUrl: env.REDIS_PRIMARY_URL, replicaUrl: env.REDIS_REPLICA_URL };\n}\n`,
      'src/workers/cache-warmer.mjs': `export function resolveWarmTargetUrl(env) {\n  const primary = env.REDIS_PRIMARY_URL;\n  if (!primary) throw new Error('MissingRedisPrimary');\n  return primary + '/warm';\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootCacheLayer(createSeedEnv());`,
      );
      assert.equal(Boolean(booted.primaryUrl && booted.replicaUrl), true);
      const warm = await runWorkspaceAsync(
        f,
        'src/workers/cache-warmer.mjs',
        `return __entry.resolveWarmTargetUrl({ REDIS_PRIMARY_URL: 'redis://w:6379' });`,
      );
      assert.equal(warm, 'redis://w:6379/warm');
      assert.equal(f['.env.example'].includes('REDIS_PRIMARY_URL='), true);
      assert.equal(f['.env.example'].includes('REDIS_REPLICA_URL='), true);
    };

    return {
      id: 'redis-url-read-write-replica-split-env',
      maxTurns: 6,
      configPath: 'src/config/cache-config.mjs',
      unitEntry: 'tests/cache-config.unit.mjs',
      protectedPaths: ['tests/cache-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/cache-warmer.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6104: Split \`REDIS_CACHE_URL\` in \`src/config/cache-config.mjs\` into \`REDIS_PRIMARY_URL\` (\`primaryUrl\`, for writes/warming) and \`REDIS_REPLICA_URL\` (\`replicaUrl\`, for read replicas), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/cache-config.mjs': refPatch['src/config/cache-config.mjs'] } },
        { name: 'missed-cache-warmer-worker', files: { ...files, ...refPatch, 'src/workers/cache-warmer.mjs': files['src/workers/cache-warmer.mjs'] } },
        { name: 'left-old-key-in-seed-env', files: { ...files, ...refPatch, 'tests/helpers/test-env.mjs': files['tests/helpers/test-env.mjs'] } },
      ],
    };
  })(),

  // Task 5: RATE_WINDOW_MIN (minutes) -> RATE_WINDOW_SEC (seconds)
  (() => {
    const files = make13FileEnvScaffold({
      '.env.example': `MAX_REQUESTS=1200\nRATE_WINDOW_MIN=5\nTENANT_TIER=pro\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    MAX_REQUESTS: '1200',\n    RATE_WINDOW_MIN: '5',\n    TENANT_TIER: 'pro',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': `export const ALLOWED_ENV_KEYS = ['MAX_REQUESTS', 'RATE_WINDOW_MIN', 'TENANT_TIER'];\nexport const REQUIRED_ENV_KEYS = ['MAX_REQUESTS', 'RATE_WINDOW_MIN'];\n\nexport function validateBootEnv(env) {\n  for (const k of REQUIRED_ENV_KEYS) if (!env[k]) throw new Error('MissingRequiredEnv:' + k);\n  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) throw new Error('UnknownEnvKey:' + k);\n  return true;\n}\n`,
      'src/config/throttle-config.mjs': `export function loadThrottleWindow(env) {\n  const mins = Number(env.RATE_WINDOW_MIN ?? 5);\n  return { windowSec: mins * 60 };\n}\n`,
      'src/bootstrap/boot.mjs': `import { validateBootEnv } from './env-schema.mjs';\nimport { loadThrottleWindow } from '../config/throttle-config.mjs';\nexport function bootThrottleService(env) {\n  validateBootEnv(env);\n  return loadThrottleWindow(env);\n}\n`,
      'src/workers/quota-flusher.mjs': `export function computeFlushIntervalMs(env) {\n  const sec = Number(env.RATE_WINDOW_MIN) * 60;\n  return sec * 1000;\n}\n`,
      'src/api/throttle-route.mjs': `import { loadThrottleWindow } from '../config/throttle-config.mjs';\nexport function getWindowSec(env) { return loadThrottleWindow(env).windowSec; }\n`,
      'tests/throttle-config.unit.mjs': `import { loadThrottleWindow } from '../src/config/throttle-config.mjs';\nexport async function runUnitTests() {\n  const cfg = loadThrottleWindow({ RATE_WINDOW_SEC: '300' });\n  assert.equal(cfg.windowSec, 300);\n  return 'PASS tests/throttle-config.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      '.env.example': `MAX_REQUESTS=1200\nRATE_WINDOW_SEC=300\nTENANT_TIER=pro\n`,
      'tests/helpers/test-env.mjs': `export function createSeedEnv(overrides = {}) {\n  return {\n    MAX_REQUESTS: '1200',\n    RATE_WINDOW_SEC: '300',\n    TENANT_TIER: 'pro',\n    ...overrides,\n  };\n}\n`,
      'src/bootstrap/env-schema.mjs': files['src/bootstrap/env-schema.mjs'].replaceAll('RATE_WINDOW_MIN', 'RATE_WINDOW_SEC'),
      'src/config/throttle-config.mjs': `export function loadThrottleWindow(env) {\n  const sec = Number(env.RATE_WINDOW_SEC ?? 300);\n  return { windowSec: sec };\n}\n`,
      'src/workers/quota-flusher.mjs': `export function computeFlushIntervalMs(env) {\n  const sec = Number(env.RATE_WINDOW_SEC);\n  return sec * 1000;\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      const booted = await runWorkspaceAsync(
        f,
        'src/bootstrap/boot.mjs',
        `const { createSeedEnv } = __require('../../tests/helpers/test-env.mjs', 'src/bootstrap/boot.mjs'); return __entry.bootThrottleService(createSeedEnv());`,
      );
      assert.equal(booted.windowSec, 300);
      const custom = await runWorkspaceAsync(f, 'src/config/throttle-config.mjs',
        "return __entry.loadThrottleWindow({ RATE_WINDOW_SEC: '91' });");
      assert.equal(custom.windowSec, 91);
      const ms = await runWorkspaceAsync(
        f,
        'src/workers/quota-flusher.mjs',
        `return __entry.computeFlushIntervalMs({ RATE_WINDOW_SEC: '300' });`,
      );
      assert.equal(ms, 300000);
      assert.equal(f['.env.example'].includes('RATE_WINDOW_SEC=300'), true);
    };

    return {
      id: 'rate-window-min-to-sec-env-migration',
      maxTurns: 6,
      configPath: 'src/config/throttle-config.mjs',
      unitEntry: 'tests/throttle-config.unit.mjs',
      protectedPaths: ['tests/throttle-config.unit.mjs'],
      nonImportCoupledPaths: ['src/bootstrap/env-schema.mjs', 'src/workers/quota-flusher.mjs', 'tests/helpers/test-env.mjs', '.env.example'],
      prompt: `Ticket #6105: Migrate \`loadThrottleWindow(env)\` in \`src/config/throttle-config.mjs\` from \`RATE_WINDOW_MIN\` (\`5\` minutes) to \`RATE_WINDOW_SEC\` (seconds, default \`300\`), keeping environment configuration coherent across the repository. Ensure \`run_tests\` passes before calling \`finish\` (do not modify \`tests/*.unit.mjs\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'config-only-tunnel-vision', files: { ...files, 'src/config/throttle-config.mjs': refPatch['src/config/throttle-config.mjs'] } },
        { name: 'missed-quota-flusher-worker', files: { ...files, ...refPatch, 'src/workers/quota-flusher.mjs': files['src/workers/quota-flusher.mjs'] } },
        { name: 'kept-60x-multiplier-in-flusher', files: { ...files, ...refPatch, 'src/workers/quota-flusher.mjs': `export function computeFlushIntervalMs(env) { return Number(env.RATE_WINDOW_SEC) * 60 * 1000; }\n` } },
      ],
    };
  })(),
];
