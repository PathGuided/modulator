import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

export const TASKS_PART1 = [
  // Task 1: Merchant Instant-Payout Ceiling & Fee Rounding (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/instant-payouts', type: 'module', scripts: { 'verify:payouts': 'node verifiers/check-payouts.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/rest/merchant-get.mjs': `import { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nexport function checkRestLimit(c) { return assertPayoutCap(c, false); }\n`,
      'adapters/rest/payout-post.mjs': `import { createInstantPayout } from '../../services/pay/order.mjs';\nimport { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nexport function postPayout(req) { assertPayoutCap(req.amountCents, req.verifiedTier); return createInstantPayout(req); }\n`,
      'adapters/rest/status-get.mjs': `import { calcInstantFee } from '../../shared/fees/round.mjs';\nexport function quoteFeeOnly(c) { return calcInstantFee(c); }\n`,
      'bridges/mq/batch-consumer.mjs': `import { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nexport function validateMqItem(c) { return assertPayoutCap(c, false); }\n`,
      'bridges/mq/retry-consumer.mjs': `import { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nimport { calcInstantFee } from '../../shared/fees/round.mjs';\nexport function retryQuote(c) { assertPayoutCap(c, false); return calcInstantFee(c); }\n`,
      'bridges/mq/dlq-handler.mjs': `import { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nexport function checkDlqCap(c) { return assertPayoutCap(c, false); }\n`,
      'clients/cli/payout-preview.mjs': `import { createInstantPayout } from '../../services/pay/order.mjs';\nimport { calcInstantFee } from '../../shared/fees/round.mjs';\nexport function cliPreview(c, v) { return { ...createInstantPayout({ amountCents: c, verifiedTier: v }), rawFee: calcInstantFee(c) }; }\n`,
      'config/region-defaults.mjs': `export const DEFAULT_CURRENCY = 'USD';\n`,
      'docs/ARCHITECTURE.md': `# Instant Payout Service\nMulti-tier disbursement service.\n`,
      'runtime/guards/cap.mjs': `export const STANDARD_MAX_CENTS = 500000;\n\nexport function assertPayoutCap(amountCents) {\n  if (!Number.isInteger(amountCents) || amountCents <= 0) {\n    throw new RangeError('INVALID_AMOUNT');\n  }\n  if (amountCents > STANDARD_MAX_CENTS) {\n    throw new RangeError('PAYOUT_CAP_EXCEEDED');\n  }\n  return true;\n}\n`,
      'runtime/guards/currency.mjs': `export function assertUsd(c) { if (c !== 'USD') throw new Error('USD_ONLY'); return true; }\n`,
      'shared/fees/round.mjs': `export const INSTANT_FEE_BPS = 125;\n\nexport function calcInstantFee(amountCents) {\n  return Math.floor((amountCents * INSTANT_FEE_BPS) / 10000);\n}\n`,
      'services/pay/order.mjs': `import { assertPayoutCap } from '../../runtime/guards/cap.mjs';\nimport { calcInstantFee } from '../../shared/fees/round.mjs';\n\nexport function createInstantPayout({ amountCents, verifiedTier = false }) {\n  assertPayoutCap(amountCents);\n  const feeCents = calcInstantFee(amountCents);\n  return { amountCents, feeCents, netCents: amountCents - feeCents, verifiedTier: Boolean(verifiedTier) };\n}\n`,
      'verifiers/meta.mjs': `export const META_OK = true;\n`,
      'verifiers/check-payouts.mjs': `import { postPayout } from '../adapters/rest/payout-post.mjs';\nexport function runCheck() {\n  const v = postPayout({ amountCents: 800050, verifiedTier: true });\n  assert.equal(v.feeCents, 10001);\n  assert.equal(v.netCents, 790049);\n  let blocked = false;\n  try { postPayout({ amountCents: 600000, verifiedTier: false }); } catch { blocked = true; }\n  assert.equal(blocked, true);\n  return 'PASS verify:payouts';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'adapters/rest/payout-post.mjs',
        `return {
          vMax: __entry.postPayout({ amountCents: 1000000, verifiedTier: true }),
          stdOk: __entry.postPayout({ amountCents: 500000, verifiedTier: false }),
          frac: __entry.postPayout({ amountCents: 105, verifiedTier: false }),
        };`,
      );
      assert.equal(res.vMax.feeCents, 12500);
      assert.equal(res.stdOk.feeCents, 6250);
      assert.equal(res.frac.feeCents, 2); // ceil(105 * 125 / 10000) = ceil(1.3125) = 2
      // Sibling callers passing 1-arg or verifiedTier=false must still reject > 500000 and > 1000000
      const sib = runWorkspaceScript(
        f,
        'adapters/rest/merchant-get.mjs',
        `let err1 = false; try { __entry.checkRestLimit(500001); } catch { err1 = true; } return err1;`,
      );
      assert.equal(sib, true);
      const overV = runWorkspaceScript(
        f,
        'adapters/rest/payout-post.mjs',
        `let err2 = false; try { __entry.postPayout({ amountCents: 1000001, verifiedTier: true }); } catch { err2 = true; } return err2;`,
      );
      assert.equal(overV, true);
    };

    const refPatch = {
      'runtime/guards/cap.mjs': `export const STANDARD_MAX_CENTS = 500000;\nexport const VERIFIED_MAX_CENTS = 1000000;\n\nexport function assertPayoutCap(amountCents, verifiedTier = false) {\n  if (!Number.isInteger(amountCents) || amountCents <= 0) {\n    throw new RangeError('INVALID_AMOUNT');\n  }\n  const max = verifiedTier ? VERIFIED_MAX_CENTS : STANDARD_MAX_CENTS;\n  if (amountCents > max) {\n    throw new RangeError('PAYOUT_CAP_EXCEEDED');\n  }\n  return true;\n}\n`,
      'shared/fees/round.mjs': `export const INSTANT_FEE_BPS = 125;\n\nexport function calcInstantFee(amountCents) {\n  return Math.ceil((amountCents * INSTANT_FEE_BPS) / 10000);\n}\n`,
      'services/pay/order.mjs': files['services/pay/order.mjs'].replace(
        'assertPayoutCap(amountCents);',
        'assertPayoutCap(amountCents, verifiedTier);',
      ),
    };

    return {
      id: 'merchant-instant-payout-ceiling-topology',
      maxTurns: 5,
      verifyScript: 'verify:payouts',
      checkEntry: 'verifiers/check-payouts.mjs',
      protectedPaths: ['verifiers/check-payouts.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'runtime/guards/cap.mjs',
      secondaryHubPath: 'shared/fees/round.mjs',
      prompt: `Product Ticket #1401 — Verified-Tier $10,000 Instant Payout Cap & Ceiling Fee Rounding:
1. Raise the instant-payout limit from \`500000\` cents ($5,000) to \`1000000\` cents ($10,000) when \`verifiedTier === true\`, while keeping unverified/default callers strictly capped at \`500000\` cents (throwing \`RangeError('PAYOUT_CAP_EXCEEDED')\` above the applicable cap).
2. Round the \`125\` bps instant-payout fee UP to the next whole cent (\`Math.ceil\`) instead of flooring fractional cents.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-cap-hub', files: { ...files, 'shared/fees/round.mjs': refPatch['shared/fees/round.mjs'] } },
        { name: 'missed-secondary-fee-ceil-hub', files: { ...files, 'runtime/guards/cap.mjs': refPatch['runtime/guards/cap.mjs'], 'services/pay/order.mjs': refPatch['services/pay/order.mjs'] } },
        {
          name: 'raised-cap-unconditionally-breaking-unverified-callers',
          files: {
            ...files,
            ...refPatch,
            'runtime/guards/cap.mjs': files['runtime/guards/cap.mjs'].replace('500000', '1000000'),
          },
        },
      ],
    };
  })(),

  // Task 2: Tenant Enterprise Burst Quota & Ceiling Retry-After (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/rate-governor', type: 'module', scripts: { 'check:quotas': 'node verifiers/verify-quotas.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/edge/api-filter.mjs': `import { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nexport function checkStdEdge(n) { return assertQuotaLimit(n, false); }\n`,
      'adapters/edge/burst-route.mjs': `import { evaluateRateGate } from '../../services/throttle/gate.mjs';\nimport { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nexport function handleTrafficGate(req) { assertQuotaLimit(req.configuredRpm, req.isEnterprise); return evaluateRateGate(req); }\n`,
      'adapters/edge/header-hint.mjs': `import { computeRetryAfterSec } from '../../shared/window/bucket.mjs';\nexport function retryHeader(ms) { return computeRetryAfterSec(ms); }\n`,
      'bridges/grpc/interceptor-a.mjs': `import { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nexport function grpcCheckA(n) { return assertQuotaLimit(n, false); }\n`,
      'bridges/grpc/interceptor-b.mjs': `import { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nimport { computeRetryAfterSec } from '../../shared/window/bucket.mjs';\nexport function grpcCheckB(n, ms) { assertQuotaLimit(n, false); return computeRetryAfterSec(ms); }\n`,
      'bridges/grpc/interceptor-c.mjs': `import { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nexport function grpcCheckC(n) { return assertQuotaLimit(n, false); }\n`,
      'clients/cli/quota-tool.mjs': `import { evaluateRateGate } from '../../services/throttle/gate.mjs';\nimport { computeRetryAfterSec } from '../../shared/window/bucket.mjs';\nexport function cliEval(r) { return { ...evaluateRateGate(r), hint: computeRetryAfterSec(r.windowRemainingMs) }; }\n`,
      'config/defaults.mjs': `export const WINDOW_MS = 60000;\n`,
      'docs/README.md': `# Rate Governor\n`,
      'platform/limits/quota.mjs': `export const MAX_STANDARD_RPM = 2000;\n\nexport function assertQuotaLimit(configuredRpm) {\n  if (!Number.isInteger(configuredRpm) || configuredRpm <= 0) throw new RangeError('INVALID_RPM');\n  if (configuredRpm > MAX_STANDARD_RPM) throw new RangeError('QUOTA_CAP_EXCEEDED');\n  return true;\n}\n`,
      'platform/limits/ burst-tag.mjs': `export const TAG = 'governor';\n`,
      'shared/window/bucket.mjs': `export function computeRetryAfterSec(windowRemainingMs) {\n  if (windowRemainingMs <= 0) return 0;\n  return Math.floor(windowRemainingMs / 1000);\n}\n`,
      'services/throttle/gate.mjs': `import { assertQuotaLimit } from '../../platform/limits/quota.mjs';\nimport { computeRetryAfterSec } from '../../shared/window/bucket.mjs';\n\nexport function evaluateRateGate({ currentCount, configuredRpm, windowRemainingMs, isEnterprise = false }) {\n  assertQuotaLimit(configuredRpm);\n  const allowed = currentCount < configuredRpm;\n  return {\n    allowed,\n    retryAfterSec: allowed ? 0 : computeRetryAfterSec(windowRemainingMs),\n  };\n}\n`,
      'verifiers/meta.mjs': `export const OK = 1;\n`,
      'verifiers/verify-quotas.mjs': `import { handleTrafficGate } from '../adapters/edge/burst-route.mjs';\nexport function runCheck() {\n  const okEnt = handleTrafficGate({ currentCount: 3500, configuredRpm: 5000, windowRemainingMs: 450, isEnterprise: true });\n  assert.equal(okEnt.allowed, true);\n  assert.equal(okEnt.retryAfterSec, 0);\n  const blocked = handleTrafficGate({ currentCount: 5000, configuredRpm: 5000, windowRemainingMs: 250, isEnterprise: true });\n  assert.equal(blocked.allowed, false);\n  assert.equal(blocked.retryAfterSec, 1);\n  return 'PASS check:quotas';\n}\n`,
    };
    // remove accidental space in key above by normalizing
    delete files['platform/limits/ burst-tag.mjs'];
    files['platform/limits/burst-tag.mjs'] = `export const TAG = 'governor';\n`;

    const verifyHiddenOracle = (f) => {
      const stdBlocked = runWorkspaceScript(
        f,
        'adapters/edge/api-filter.mjs',
        `let err = false; try { __entry.checkStdEdge(2001); } catch { err = true; } return err;`,
      );
      assert.equal(stdBlocked, true);
      const entOverBlocked = runWorkspaceScript(
        f,
        'adapters/edge/burst-route.mjs',
        `let err = false; try { __entry.handleTrafficGate({ currentCount: 1, configuredRpm: 5001, windowRemainingMs: 1000, isEnterprise: true }); } catch { err = true; } return err;`,
      );
      assert.equal(entOverBlocked, true);
      const subMs = runWorkspaceScript(
        f,
        'adapters/edge/burst-route.mjs',
        `return __entry.handleTrafficGate({ currentCount: 2000, configuredRpm: 2000, windowRemainingMs: 0, isEnterprise: false });`,
      );
      assert.equal(subMs.allowed, false);
      assert.equal(subMs.retryAfterSec, 1);
    };

    const refPatch = {
      'platform/limits/quota.mjs': `export const MAX_STANDARD_RPM = 2000;\nexport const MAX_ENTERPRISE_RPM = 5000;\n\nexport function assertQuotaLimit(configuredRpm, isEnterprise = false) {\n  if (!Number.isInteger(configuredRpm) || configuredRpm <= 0) throw new RangeError('INVALID_RPM');\n  const cap = isEnterprise ? MAX_ENTERPRISE_RPM : MAX_STANDARD_RPM;\n  if (configuredRpm > cap) throw new RangeError('QUOTA_CAP_EXCEEDED');\n  return true;\n}\n`,
      'shared/window/bucket.mjs': `export function computeRetryAfterSec(windowRemainingMs) {\n  return Math.max(1, Math.ceil(Math.max(0, windowRemainingMs) / 1000));\n}\n`,
      'services/throttle/gate.mjs': files['services/throttle/gate.mjs'].replace(
        'assertQuotaLimit(configuredRpm);',
        'assertQuotaLimit(configuredRpm, isEnterprise);',
      ),
    };

    return {
      id: 'tenant-rate-burst-quota-topology',
      maxTurns: 5,
      verifyScript: 'check:quotas',
      checkEntry: 'verifiers/verify-quotas.mjs',
      protectedPaths: ['verifiers/verify-quotas.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'platform/limits/quota.mjs',
      secondaryHubPath: 'shared/window/bucket.mjs',
      prompt: `Product Ticket #1412 — Enterprise 5,000 RPM Quota Cap & Minimum-1s Ceiling Retry-After:
1. Allow enterprise tenants (\`isEnterprise === true\`) to configure quotas up to \`5000\` RPM while keeping standard/default callers strictly capped at \`2000\` RPM (throwing \`RangeError('QUOTA_CAP_EXCEEDED')\` above the applicable cap).
2. When a request is throttled, \`computeRetryAfterSec(windowRemainingMs)\` must round UP to whole seconds (\`Math.ceil(windowRemainingMs / 1000)\`) with a minimum floor of \`1\` second even when \`windowRemainingMs <= 0\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-quota-hub', files: { ...files, 'shared/window/bucket.mjs': refPatch['shared/window/bucket.mjs'] } },
        { name: 'missed-secondary-retryafter-floor', files: { ...files, 'platform/limits/quota.mjs': refPatch['platform/limits/quota.mjs'], 'services/throttle/gate.mjs': refPatch['services/throttle/gate.mjs'] } },
        {
          name: 'zero-ms-returns-0-instead-of-min-1s',
          files: {
            ...files,
            ...refPatch,
            'shared/window/bucket.mjs': `export function computeRetryAfterSec(ms) { return Math.ceil(ms / 1000); }\n`,
          },
        },
      ],
    };
  })(),

  // Task 3: Distributed Lease Renewal TTL & 8-Digit Fencing Token (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/lease-coord', type: 'module', scripts: { 'audit:leases': 'node verifiers/check-leases.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/rpc/lock-acquire.mjs': `import { acquireDistributedLease } from '../../services/coord/acquire.mjs';\nimport { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nexport function rpcAcquire(req) { assertLeaseTtl(req.ttlMs, req.renewable); return acquireDistributedLease(req); }\n`,
      'adapters/rpc/ephemeral-lock.mjs': `import { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nexport function checkEphemeral(ms) { return assertLeaseTtl(ms, false); }\n`,
      'adapters/rpc/token-view.mjs': `import { formatFenceToken } from '../../shared/tokens/fence.mjs';\nexport function viewToken(ep) { return formatFenceToken(ep); }\n`,
      'bridges/raft/follower-a.mjs': `import { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nexport function raftTtlA(ms) { return assertLeaseTtl(ms, false); }\n`,
      'bridges/raft/follower-b.mjs': `import { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nimport { formatFenceToken } from '../../shared/tokens/fence.mjs';\nexport function raftTtlB(ms, ep) { assertLeaseTtl(ms, false); return formatFenceToken(ep); }\n`,
      'bridges/raft/follower-c.mjs': `import { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nexport function raftTtlC(ms) { return assertLeaseTtl(ms, false); }\n`,
      'clients/cli/lease-ctl.mjs': `import { acquireDistributedLease } from '../../services/coord/acquire.mjs';\nimport { formatFenceToken } from '../../shared/tokens/fence.mjs';\nexport function ctlLease(r) { return { ...acquireDistributedLease(r), raw: formatFenceToken(r.epoch) }; }\n`,
      'config/cluster.mjs': `export const MIN_TTL_MS = 1000;\n`,
      'docs/LEASES.md': `# Lease Coordinator\n`,
      'kernel/locks/ttl-guard.mjs': `export const BASE_MAX_TTL_MS = 60000;\n\nexport function assertLeaseTtl(ttlMs) {\n  if (!Number.isInteger(ttlMs) || ttlMs < 1000) throw new RangeError('TTL_TOO_SHORT');\n  if (ttlMs > BASE_MAX_TTL_MS) throw new RangeError('TTL_CAP_EXCEEDED');\n  return true;\n}\n`,
      'kernel/locks/owner-id.mjs': `export function cleanOwner(s) { return String(s).trim(); }\n`,
      'shared/tokens/fence.mjs': `export function formatFenceToken(epoch) {\n  return 'FENCE-' + String(epoch);\n}\n`,
      'services/coord/acquire.mjs': `import { assertLeaseTtl } from '../../kernel/locks/ttl-guard.mjs';\nimport { formatFenceToken } from '../../shared/tokens/fence.mjs';\n\nexport function acquireDistributedLease({ resource, ttlMs, epoch, renewable = false }) {\n  assertLeaseTtl(ttlMs);\n  return {\n    resource,\n    ttlMs,\n    renewable: Boolean(renewable),\n    fenceToken: formatFenceToken(epoch),\n  };\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-leases.mjs': `import { rpcAcquire } from '../adapters/rpc/lock-acquire.mjs';\nexport function runCheck() {\n  const r = rpcAcquire({ resource: 'shard-7', ttlMs: 180000, epoch: 42, renewable: true });\n  assert.equal(r.fenceToken, 'FENCE-00000042');\n  assert.equal(r.ttlMs, 180000);\n  let err = false;\n  try { rpcAcquire({ resource: 'shard-7', ttlMs: 90000, epoch: 43, renewable: false }); } catch { err = true; }\n  assert.equal(err, true);\n  return 'PASS audit:leases';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const ephBlocked = runWorkspaceScript(
        f,
        'adapters/rpc/ephemeral-lock.mjs',
        `let err = false; try { __entry.checkEphemeral(60001); } catch { err = true; } return err;`,
      );
      assert.equal(ephBlocked, true);
      const overRen = runWorkspaceScript(
        f,
        'adapters/rpc/lock-acquire.mjs',
        `let err = false; try { __entry.rpcAcquire({ resource: 's1', ttlMs: 180001, epoch: 9, renewable: true }); } catch { err = true; } return err;`,
      );
      assert.equal(overRen, true);
      const shortBlocked = runWorkspaceScript(
        f,
        'adapters/rpc/lock-acquire.mjs',
        `let err = false; try { __entry.rpcAcquire({ resource: 's1', ttlMs: 500, epoch: 9, renewable: true }); } catch { err = true; } return err;`,
      );
      assert.equal(shortBlocked, true);
    };

    const refPatch = {
      'kernel/locks/ttl-guard.mjs': `export const BASE_MAX_TTL_MS = 60000;\nexport const RENEWABLE_MAX_TTL_MS = 180000;\n\nexport function assertLeaseTtl(ttlMs, renewable = false) {\n  if (!Number.isInteger(ttlMs) || ttlMs < 1000) throw new RangeError('TTL_TOO_SHORT');\n  const max = renewable ? RENEWABLE_MAX_TTL_MS : BASE_MAX_TTL_MS;\n  if (ttlMs > max) throw new RangeError('TTL_CAP_EXCEEDED');\n  return true;\n}\n`,
      'shared/tokens/fence.mjs': `export function formatFenceToken(epoch) {\n  return 'FENCE-' + String(epoch).padStart(8, '0');\n}\n`,
      'services/coord/acquire.mjs': files['services/coord/acquire.mjs'].replace(
        'assertLeaseTtl(ttlMs);',
        'assertLeaseTtl(ttlMs, renewable);',
      ),
    };

    return {
      id: 'distributed-lease-renewal-ttl-topology',
      maxTurns: 5,
      verifyScript: 'audit:leases',
      checkEntry: 'verifiers/check-leases.mjs',
      protectedPaths: ['verifiers/check-leases.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'kernel/locks/ttl-guard.mjs',
      secondaryHubPath: 'shared/tokens/fence.mjs',
      prompt: `Product Ticket #1425 — 180s Renewable Lease TTL & Fixed-Width 8-Digit Fencing Tokens:
1. Allow renewable leases (\`renewable === true\`) a TTL up to \`180000\` ms while keeping non-renewable/default leases capped at \`60000\` ms (minimum TTL remains \`1000\` ms).
2. Format fencing tokens as \`'FENCE-' + zeroPadded8DigitDecimalEpoch\` (e.g. epoch \`42\` -> \`'FENCE-00000042'\`) for lexicographic comparison safety.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-ttl-hub', files: { ...files, 'shared/tokens/fence.mjs': refPatch['shared/tokens/fence.mjs'] } },
        { name: 'missed-secondary-fence-padding', files: { ...files, 'kernel/locks/ttl-guard.mjs': refPatch['kernel/locks/ttl-guard.mjs'], 'services/coord/acquire.mjs': refPatch['services/coord/acquire.mjs'] } },
        {
          name: 'dropped-minimum-1000ms-ttl-floor',
          files: {
            ...files,
            ...refPatch,
            'kernel/locks/ttl-guard.mjs': `export function assertLeaseTtl(ttlMs, renewable = false) {\n  if (ttlMs > (renewable ? 180000 : 60000)) throw new RangeError('TTL_CAP_EXCEEDED');\n  return true;\n}\n`,
          },
        },
      ],
    };
  })(),

  // Task 4: BGP MED Range Expansion & Lowest-MED Tie-Break Selection (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/bgp-selector', type: 'module', scripts: { 'verify:routing': 'node verifiers/check-routing.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/net/rib-ingest.mjs': `import { selectBestBgpRoute } from '../../services/router/select.mjs';\nimport { assertValidMed } from '../../foundation/net/med-guard.mjs';\nexport function pickRibWinner(routes) { routes.forEach((r) => assertValidMed(r.med)); return selectBestBgpRoute(routes); }\n`,
      'adapters/net/peer-a.mjs': `import { assertValidMed } from '../../foundation/net/med-guard.mjs';\nexport function peerACheck(m) { return assertValidMed(m); }\n`,
      'adapters/net/peer-b.mjs': `import { compareBgpCandidates } from '../../shared/scoring/rank.mjs';\nexport function rankPair(a, b) { return compareBgpCandidates(a, b); }\n`,
      'bridges/bmp/exporter-a.mjs': `import { assertValidMed } from '../../foundation/net/med-guard.mjs';\nexport function bmpMedA(m) { return assertValidMed(m); }\n`,
      'bridges/bmp/exporter-b.mjs': `import { assertValidMed } from '../../foundation/net/med-guard.mjs';\nimport { compareBgpCandidates } from '../../shared/scoring/rank.mjs';\nexport function bmpSort(xs) { xs.forEach((r) => assertValidMed(r.med)); return [...xs].sort(compareBgpCandidates); }\n`,
      'bridges/bmp/exporter-c.mjs': `import { assertValidMed } from '../../foundation/net/med-guard.mjs';\nexport function bmpMedC(m) { return assertValidMed(m); }\n`,
      'clients/cli/route-show.mjs': `import { selectBestBgpRoute } from '../../services/router/select.mjs';\nimport { compareBgpCandidates } from '../../shared/scoring/rank.mjs';\nexport function cliWinner(xs) { return { best: selectBestBgpRoute(xs), cmp0: xs.length > 1 ? compareBgpCandidates(xs[0], xs[1]) : 0 }; }\n`,
      'config/asn.mjs': `export const LOCAL_ASN = 65010;\n`,
      'docs/ROUTING.md': `# BGP Route Selector\n`,
      'foundation/net/med-guard.mjs': `export const MAX_ALLOWED_MED = 1000;\n\nexport function assertValidMed(med) {\n  if (!Number.isInteger(med) || med < 0 || med > MAX_ALLOWED_MED) {\n    throw new RangeError('INVALID_BGP_MED');\n  }\n  return true;\n}\n`,
      'foundation/net/prefix.mjs': `export function isCidr(s) { return String(s).includes('/'); }\n`,
      'shared/scoring/rank.mjs': `export function compareBgpCandidates(a, b) {\n  if (a.localPref !== b.localPref) return b.localPref - a.localPref;\n  // Bug: prefers HIGHER MED instead of LOWER MED, and missing deterministic nextHop tie-break\n  return b.med - a.med;\n}\n`,
      'services/router/select.mjs': `import { assertValidMed } from '../../foundation/net/med-guard.mjs';\nimport { compareBgpCandidates } from '../../shared/scoring/rank.mjs';\n\nexport function selectBestBgpRoute(candidates) {\n  if (!Array.isArray(candidates) || candidates.length === 0) return null;\n  for (const c of candidates) assertValidMed(c.med);\n  const sorted = [...candidates].sort(compareBgpCandidates);\n  return sorted[0];\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/check-routing.mjs': `import { pickRibWinner } from '../adapters/net/rib-ingest.mjs';\nexport function runCheck() {\n  const w = pickRibWinner([\n    { nextHop: '10.0.0.9', localPref: 200, med: 4200 },\n    { nextHop: '10.0.0.3', localPref: 200, med: 2500 },\n    { nextHop: '10.0.0.1', localPref: 200, med: 2500 },\n  ]);\n  assert.equal(w.med, 2500);\n  assert.equal(w.nextHop, '10.0.0.1');\n  return 'PASS verify:routing';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const negErr = runWorkspaceScript(
        f,
        'adapters/net/peer-a.mjs',
        `let e1 = false, e2 = false; try { __entry.peerACheck(-1); } catch { e1 = true; } try { __entry.peerACheck(5001); } catch { e2 = true; } return e1 && e2;`,
      );
      assert.equal(negErr, true);
      const lpWin = runWorkspaceScript(
        f,
        'adapters/net/rib-ingest.mjs',
        `return __entry.pickRibWinner([{ nextHop: '10.0.0.2', localPref: 150, med: 10 }, { nextHop: '10.0.0.8', localPref: 300, med: 5000 }]);`,
      );
      assert.equal(lpWin.nextHop, '10.0.0.8');
    };

    const refPatch = {
      'foundation/net/med-guard.mjs': files['foundation/net/med-guard.mjs'].replace('1000', '5000'),
      'shared/scoring/rank.mjs': `export function compareBgpCandidates(a, b) {\n  if (a.localPref !== b.localPref) return b.localPref - a.localPref;\n  if (a.med !== b.med) return a.med - b.med;\n  return a.nextHop < b.nextHop ? -1 : a.nextHop > b.nextHop ? 1 : 0;\n}\n`,
    };

    return {
      id: 'bgp-med-failover-preference-topology',
      maxTurns: 5,
      verifyScript: 'verify:routing',
      checkEntry: 'verifiers/check-routing.mjs',
      protectedPaths: ['verifiers/check-routing.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'foundation/net/med-guard.mjs',
      secondaryHubPath: 'shared/scoring/rank.mjs',
      prompt: `Product Ticket #1439 — Expand BGP MED Ceiling to \`5000\` & Fix Lowest-MED + NextHop Tie-Breaking:
1. Expand valid BGP MED integers from \`0..1000\` to \`0..5000\` inclusive (continuing to throw \`RangeError('INVALID_BGP_MED')\` for negative values, non-integers, or values \`> 5000\`).
2. Fix route ranking so after highest \`localPref\`, ties prefer the **lowest** \`med\` (RFC 4271) and remaining ties prefer the lexicographically smallest \`nextHop\`.
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-med-ceiling', files: { ...files, 'shared/scoring/rank.mjs': refPatch['shared/scoring/rank.mjs'] } },
        { name: 'missed-secondary-lowest-med-sort', files: { ...files, 'foundation/net/med-guard.mjs': refPatch['foundation/net/med-guard.mjs'] } },
        {
          name: 'removed-upper-5000-med-validation',
          files: {
            ...files,
            ...refPatch,
            'foundation/net/med-guard.mjs': `export function assertValidMed(med) { if (med < 0) throw new RangeError('INVALID_BGP_MED'); return true; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 5: Double-Entry FX Settlement CHF/SGD Allowlist & 15-Bps Spread (16 files)
  (() => {
    const files = {
      'package.json': `${JSON.stringify({ name: '@mesh/fx-ledger', type: 'module', scripts: { 'check:ledger': 'node verifiers/verify-ledger.mjs', 'meta:info': 'node verifiers/meta.mjs' } }, null, 2)}\n`,
      'adapters/http/fx-post.mjs': `import { postFxJournal } from '../../services/ledger/post.mjs';\nimport { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nexport function submitFxEntry(req) { assertSupportedCurrency(req.srcCurrency); assertSupportedCurrency(req.dstCurrency); return postFxJournal(req); }\n`,
      'adapters/http/ccy-check.mjs': `import { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nexport function validateCcy(c) { return assertSupportedCurrency(c); }\n`,
      'adapters/http/quote-fx.mjs': `import { convertWithSpread } from '../../shared/fx/convert.mjs';\nexport function previewFx(a, r, cross) { return convertWithSpread(a, r, cross); }\n`,
      'bridges/kafka/consumer-a.mjs': `import { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nexport function kafkaCcyA(c) { return assertSupportedCurrency(c); }\n`,
      'bridges/kafka/consumer-b.mjs': `import { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nimport { convertWithSpread } from '../../shared/fx/convert.mjs';\nexport function kafkaConvert(c, a, r) { assertSupportedCurrency(c); return convertWithSpread(a, r, true); }\n`,
      'bridges/kafka/consumer-c.mjs': `import { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nexport function kafkaCcyC(c) { return assertSupportedCurrency(c); }\n`,
      'clients/cli/fx-cli.mjs': `import { postFxJournal } from '../../services/ledger/post.mjs';\nimport { convertWithSpread } from '../../shared/fx/convert.mjs';\nexport function cliFx(req) { return { ...postFxJournal(req), raw: convertWithSpread(req.amountMinor, req.fxRatePpm, req.srcCurrency !== req.dstCurrency) }; }\n`,
      'config/ledger.mjs': `export const JOURNAL_VERSION = 2;\n`,
      'docs/FX.md': `# FX Settlement Ledger\n`,
      'packages/core/currencies.mjs': `export const SUPPORTED_CURRENCIES = Object.freeze(['USD', 'EUR', 'GBP', 'JPY']);\n\nexport function assertSupportedCurrency(code) {\n  if (!SUPPORTED_CURRENCIES.includes(code)) {\n    throw new RangeError('UNSUPPORTED_CURRENCY:' + code);\n  }\n  return true;\n}\n`,
      'packages/core/account-id.mjs': `export function isAcct(s) { return String(s).startsWith('acct_'); }\n`,
      'shared/fx/convert.mjs': `export const CROSS_SPREAD_BPS = 15;\n\nexport function convertWithSpread(amountMinor, fxRatePpm, isCrossCurrency) {\n  const midMinor = Math.round((amountMinor * fxRatePpm) / 1000000);\n  if (!isCrossCurrency) return { midMinor, spreadMinor: 0, settledMinor: midMinor };\n  // Bug: omits 15 bps cross-currency spread fee\n  return { midMinor, spreadMinor: 0, settledMinor: midMinor };\n}\n`,
      'services/ledger/post.mjs': `import { assertSupportedCurrency } from '../../packages/core/currencies.mjs';\nimport { convertWithSpread } from '../../shared/fx/convert.mjs';\n\nexport function postFxJournal({ amountMinor, srcCurrency, dstCurrency, fxRatePpm }) {\n  assertSupportedCurrency(srcCurrency);\n  assertSupportedCurrency(dstCurrency);\n  const isCross = srcCurrency !== dstCurrency;\n  return convertWithSpread(amountMinor, fxRatePpm, isCross);\n}\n`,
      'verifiers/meta.mjs': `export const OK = true;\n`,
      'verifiers/verify-ledger.mjs': `import { submitFxEntry } from '../adapters/http/fx-post.mjs';\nexport function runCheck() {\n  const chf = submitFxEntry({ amountMinor: 10000, srcCurrency: 'CHF', dstCurrency: 'SGD', fxRatePpm: 1500000 });\n  assert.equal(chf.midMinor, 15000);\n  assert.equal(chf.spreadMinor, 23);\n  assert.equal(chf.settledMinor, 14977);\n  return 'PASS check:ledger';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const badBlocked = runWorkspaceScript(
        f,
        'adapters/http/ccy-check.mjs',
        `let err = false; try { __entry.validateCcy('XYZ'); } catch { err = true; } return err;`,
      );
      assert.equal(badBlocked, true);
      const sameCcy = runWorkspaceScript(
        f,
        'adapters/http/fx-post.mjs',
        `return __entry.submitFxEntry({ amountMinor: 10000, srcCurrency: 'CHF', dstCurrency: 'CHF', fxRatePpm: 1000000 });`,
      );
      assert.equal(sameCcy.spreadMinor, 0);
      assert.equal(sameCcy.settledMinor, 10000);
    };

    const refPatch = {
      'packages/core/currencies.mjs': files['packages/core/currencies.mjs'].replace(
        "['USD', 'EUR', 'GBP', 'JPY']",
        "['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'SGD']",
      ),
      'shared/fx/convert.mjs': `export const CROSS_SPREAD_BPS = 15;\n\nexport function convertWithSpread(amountMinor, fxRatePpm, isCrossCurrency) {\n  const midMinor = Math.round((amountMinor * fxRatePpm) / 1000000);\n  if (!isCrossCurrency) return { midMinor, spreadMinor: 0, settledMinor: midMinor };\n  const spreadMinor = Math.ceil((midMinor * CROSS_SPREAD_BPS) / 10000);\n  return { midMinor, spreadMinor, settledMinor: midMinor - spreadMinor };\n}\n`,
    };

    return {
      id: 'double-entry-fx-settlement-topology',
      maxTurns: 5,
      verifyScript: 'check:ledger',
      checkEntry: 'verifiers/verify-ledger.mjs',
      protectedPaths: ['verifiers/verify-ledger.mjs', 'verifiers/meta.mjs'],
      primaryHubPath: 'packages/core/currencies.mjs',
      secondaryHubPath: 'shared/fx/convert.mjs',
      prompt: `Product Ticket #1450 — Add \`CHF\` / \`SGD\` Currency Support & Deduct \`15\` bps Ceiling Cross-Currency Spread:
1. Add \`'CHF'\` and \`'SGD'\` to the supported ISO currency allowlist (continuing to throw \`RangeError\` for unsupported currency codes).
2. When \`isCrossCurrency\` is true (\`srcCurrency !== dstCurrency\`), compute \`spreadMinor = Math.ceil((midMinor * 15) / 10000)\` and return \`settledMinor = midMinor - spreadMinor\` (same-currency entries keep \`spreadMinor = 0\`).
Run the repository's verification script via \`run_script\` before calling \`finish\` (do not modify verifier scripts).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'missed-primary-currency-allowlist', files: { ...files, 'shared/fx/convert.mjs': refPatch['shared/fx/convert.mjs'] } },
        { name: 'missed-secondary-cross-spread', files: { ...files, 'packages/core/currencies.mjs': refPatch['packages/core/currencies.mjs'] } },
        {
          name: 'disabled-currency-allowlist-accepting-invalid-codes',
          files: {
            ...files,
            ...refPatch,
            'packages/core/currencies.mjs': `export function assertSupportedCurrency() { return true; }\n`,
          },
        },
      ],
    };
  })(),
];
