import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

function make13FileScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/return-shape-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/heartbeat.mjs': `export const HB_SEC = 30;\n`,
    'src/cli/entry.mjs': `export function cliVersion() { return '2.4.0'; }\n`,
    'src/utils/num.mjs': `export function clampZero(n) { return Math.max(0, n); }\n`,
    'src/utils/str.mjs': `export function upper(s) { return String(s ?? '').toUpperCase(); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART1 = [
  // Task 1: Freight Quote Surcharge Nesting
  (() => {
    const files = make13FileScaffold({
      'src/config/freight.mjs': `export const BASE_PER_KG_CENTS = 200;\nexport const FUEL_BPS = 1500;\nexport const HANDLING_CENTS = 350;\n`,
      'src/freight/quote.mjs': `import { BASE_PER_KG_CENTS, FUEL_BPS, HANDLING_CENTS } from '../config/freight.mjs';\n\nexport function calculateFreightQuote(weightKg) {\n  const linehaulCents = weightKg * BASE_PER_KG_CENTS;\n  const fuelCents = Math.round((linehaulCents * FUEL_BPS) / 10000);\n  const handlingCents = HANDLING_CENTS;\n  return {\n    linehaulCents,\n    fuelCents,\n    handlingCents,\n    totalCents: linehaulCents + fuelCents + handlingCents,\n  };\n}\n`,
      'src/freight/index.mjs': `export { calculateFreightQuote as quoteShipmentCost } from './quote.mjs';\n`,
      'src/api/freight-route.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function getFreightTotalOnly(kg) {\n  const q = quoteShipmentCost(kg);\n  return { payableCents: q.totalCents };\n}\n`,
      'src/workers/carrier-manifest.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function formatCarrierManifestRow(kg) {\n  const { linehaulCents, fuelCents, handlingCents, totalCents } = quoteShipmentCost(kg);\n  return \`LH=\${linehaulCents}|FUEL=\${fuelCents}|HND=\${handlingCents}|TOT=\${totalCents}\`;\n}\n`,
      'src/reports/surcharge-ledger.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function computeTotalSurchargesCents(kg) {\n  const quote = quoteShipmentCost(kg);\n  return quote.fuelCents + quote.handlingCents;\n}\n`,
      'tests/quote.unit.mjs': `import { calculateFreightQuote } from '../src/freight/quote.mjs';\nexport function runUnitTests() {\n  const q = calculateFreightQuote(10);\n  assert.deepEqual(q, {\n    linehaulCents: 2000,\n    surcharges: { fuelCents: 300, handlingCents: 350 },\n    totalCents: 2650,\n  });\n  return 'PASS tests/quote.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/freight/quote.mjs': `import { BASE_PER_KG_CENTS, FUEL_BPS, HANDLING_CENTS } from '../config/freight.mjs';\n\nexport function calculateFreightQuote(weightKg) {\n  const linehaulCents = weightKg * BASE_PER_KG_CENTS;\n  const fuelCents = Math.round((linehaulCents * FUEL_BPS) / 10000);\n  const handlingCents = HANDLING_CENTS;\n  return {\n    linehaulCents,\n    surcharges: { fuelCents, handlingCents },\n    totalCents: linehaulCents + fuelCents + handlingCents,\n  };\n}\n`,
      'src/workers/carrier-manifest.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function formatCarrierManifestRow(kg) {\n  const { linehaulCents, surcharges: { fuelCents, handlingCents }, totalCents } = quoteShipmentCost(kg);\n  return \`LH=\${linehaulCents}|FUEL=\${fuelCents}|HND=\${handlingCents}|TOT=\${totalCents}\`;\n}\n`,
      'src/reports/surcharge-ledger.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function computeTotalSurchargesCents(kg) {\n  const quote = quoteShipmentCost(kg);\n  return quote.surcharges.fuelCents + quote.surcharges.handlingCents;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      const safe = runWorkspaceScript(f, 'src/api/freight-route.mjs', 'return __entry.getFreightTotalOnly(10);');
      assert.equal(safe.payableCents, 2650);
      const row = runWorkspaceScript(f, 'src/workers/carrier-manifest.mjs', 'return __entry.formatCarrierManifestRow(10);');
      assert.equal(row, 'LH=2000|FUEL=300|HND=350|TOT=2650');
      const sur = runWorkspaceScript(f, 'src/reports/surcharge-ledger.mjs', 'return __entry.computeTotalSurchargesCents(20);');
      assert.equal(sur, 950); // linehaul 4000 * 15% = 600 + 350 = 950 (would be NaN if untouched!)
    };

    return {
      id: 'freight-quote-surcharge-nesting-return-shape',
      maxTurns: 6,
      producerPath: 'src/freight/quote.mjs',
      safeCallerPath: 'src/api/freight-route.mjs',
      consumerPaths: ['src/workers/carrier-manifest.mjs', 'src/reports/surcharge-ledger.mjs'],
      unitEntry: 'tests/quote.unit.mjs',
      prompt: `Ticket #3101: Update \`calculateFreightQuote(weightKg)\` in \`src/freight/quote.mjs\` (keeping its function signature unchanged) so \`fuelCents\` and \`handlingCents\` are nested under \`surcharges: { fuelCents, handlingCents }\` alongside top-level \`linehaulCents\` and \`totalCents\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-green-unit-tunnel-vision', files: { ...files, 'src/freight/quote.mjs': refPatch['src/freight/quote.mjs'] } },
        { name: 'missed-second-barrel-consumer', files: { ...files, 'src/freight/quote.mjs': refPatch['src/freight/quote.mjs'], 'src/workers/carrier-manifest.mjs': refPatch['src/workers/carrier-manifest.mjs'] } },
        {
          name: 'corrupted-surcharge-sum-math',
          files: {
            ...files,
            ...refPatch,
            'src/reports/surcharge-ledger.mjs': `import { quoteShipmentCost } from '../freight/index.mjs';\nexport function computeTotalSurchargesCents(kg) { return quoteShipmentCost(kg).surcharges.fuelCents; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 2: Rate-Limit Decision Envelope
  (() => {
    const files = make13FileScaffold({
      'src/config/ratelimit.mjs': `export const RESET_WINDOW_SEC = 60;\n`,
      'src/ratelimit/limiter.mjs': `import { RESET_WINDOW_SEC } from '../config/ratelimit.mjs';\n\nexport function checkBucketAllowance(usedCount, maxLimit) {\n  const allowed = usedCount < maxLimit;\n  const remaining = Math.max(0, maxLimit - usedCount - (allowed ? 1 : 0));\n  return { allowed, remaining, resetSec: RESET_WINDOW_SEC };\n}\n`,
      'src/ratelimit/index.mjs': `export { checkBucketAllowance as evaluateTenantQuota } from './limiter.mjs';\n`,
      'src/api/reset-header.mjs': `import { evaluateTenantQuota } from '../ratelimit/index.mjs';\nexport function getResetWindowOnly(u, m) { return evaluateTenantQuota(u, m).resetSec; }\n`,
      'src/middleware/edge-guard.mjs': `import { evaluateTenantQuota } from '../ratelimit/index.mjs';\nexport function enforceHttpQuota(used, max) {\n  const { allowed, remaining } = evaluateTenantQuota(used, max);\n  return { statusCode: allowed ? 200 : 429, remainingHeader: String(remaining) };\n}\n`,
      'src/workers/throttle-logger.mjs': `import { evaluateTenantQuota } from '../ratelimit/index.mjs';\nexport function summarizeQuotaCheck(used, max) {\n  const res = evaluateTenantQuota(used, max);\n  return res.allowed ? 'PASS:' + res.remaining : 'DROP:0';\n}\n`,
      'tests/limiter.unit.mjs': `import { checkBucketAllowance } from '../src/ratelimit/limiter.mjs';\nexport function runUnitTests() {\n  const r = checkBucketAllowance(7, 10);\n  assert.deepEqual(r, { verdict: { allowed: true, remaining: 2 }, resetSec: 60 });\n  return 'PASS tests/limiter.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/ratelimit/limiter.mjs': `import { RESET_WINDOW_SEC } from '../config/ratelimit.mjs';\n\nexport function checkBucketAllowance(usedCount, maxLimit) {\n  const allowed = usedCount < maxLimit;\n  const remaining = Math.max(0, maxLimit - usedCount - (allowed ? 1 : 0));\n  return { verdict: { allowed, remaining }, resetSec: RESET_WINDOW_SEC };\n}\n`,
      'src/middleware/edge-guard.mjs': `import { evaluateTenantQuota } from '../ratelimit/index.mjs';\nexport function enforceHttpQuota(used, max) {\n  const { verdict: { allowed, remaining } } = evaluateTenantQuota(used, max);\n  return { statusCode: allowed ? 200 : 429, remainingHeader: String(remaining) };\n}\n`,
      'src/workers/throttle-logger.mjs': `import { evaluateTenantQuota } from '../ratelimit/index.mjs';\nexport function summarizeQuotaCheck(used, max) {\n  const res = evaluateTenantQuota(used, max);\n  return res.verdict.allowed ? 'PASS:' + res.verdict.remaining : 'DROP:0';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/reset-header.mjs', 'return __entry.getResetWindowOnly(3, 10);'), 60);
      const ok = runWorkspaceScript(f, 'src/middleware/edge-guard.mjs', 'return __entry.enforceHttpQuota(3, 10);');
      assert.deepEqual(ok, { statusCode: 200, remainingHeader: '6' });
      const log = runWorkspaceScript(f, 'src/workers/throttle-logger.mjs', 'return __entry.summarizeQuotaCheck(3, 10);');
      assert.equal(log, 'PASS:6'); // untouched res.allowed is undefined -> falsy -> 'DROP:0'!
    };

    return {
      id: 'rate-limit-decision-envelope-return-shape',
      maxTurns: 6,
      producerPath: 'src/ratelimit/limiter.mjs',
      safeCallerPath: 'src/api/reset-header.mjs',
      consumerPaths: ['src/middleware/edge-guard.mjs', 'src/workers/throttle-logger.mjs'],
      unitEntry: 'tests/limiter.unit.mjs',
      prompt: `Ticket #3102: Update \`checkBucketAllowance(usedCount, maxLimit)\` in \`src/ratelimit/limiter.mjs\` (keeping its function signature unchanged) so \`allowed\` and \`remaining\` are wrapped under \`verdict: { allowed, remaining }\` alongside top-level \`resetSec\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-falsy-undefined-429-bug', files: { ...files, 'src/ratelimit/limiter.mjs': refPatch['src/ratelimit/limiter.mjs'] } },
        { name: 'missed-throttle-logger', files: { ...files, 'src/ratelimit/limiter.mjs': refPatch['src/ratelimit/limiter.mjs'], 'src/middleware/edge-guard.mjs': refPatch['src/middleware/edge-guard.mjs'] } },
        {
          name: 'inverted-429-status-code',
          files: {
            ...files,
            ...refPatch,
            'src/middleware/edge-guard.mjs': refPatch['src/middleware/edge-guard.mjs'].replace('allowed ? 200 : 429', 'allowed ? 429 : 200'),
          },
        },
      ],
    };
  })(),

  // Task 3: KYC Screening Risk Field Rename
  (() => {
    const files = make13FileScaffold({
      'src/config/kyc.mjs': `export const MAX_AUTO_APPROVE_POINTS = 40;\n`,
      'src/compliance/kyc.mjs': `import { MAX_AUTO_APPROVE_POINTS } from '../config/kyc.mjs';\n\nexport function screenApplicantProfile(baseScore, isPep) {\n  const riskPoints = baseScore + (isPep ? 35 : 0);\n  const passed = !isPep && riskPoints <= MAX_AUTO_APPROVE_POINTS;\n  return { passed, riskPoints, applicantTier: isPep ? 'ENHANCED' : 'STANDARD' };\n}\n`,
      'src/compliance/index.mjs': `export { screenApplicantProfile as runKycVerification } from './kyc.mjs';\n`,
      'src/api/tier-route.mjs': `import { runKycVerification } from '../compliance/index.mjs';\nexport function getKycTier(s, p) { return runKycVerification(s, p).applicantTier; }\n`,
      'src/onboarding/account-gate.mjs': `import { runKycVerification } from '../compliance/index.mjs';\nexport function decideOnboarding(score, pep) {\n  const { passed, riskPoints } = runKycVerification(score, pep);\n  return passed ? 'OPEN:' + riskPoints : 'MANUAL_REVIEW:' + riskPoints;\n}\n`,
      'src/audit/compliance-export.mjs': `import { runKycVerification } from '../compliance/index.mjs';\nexport function buildKycAuditRecord(score, pep) {\n  const kyc = runKycVerification(score, pep);\n  return { cleared: Boolean(kyc.passed), points: kyc.riskPoints * 10 };\n}\n`,
      'tests/kyc.unit.mjs': `import { screenApplicantProfile } from '../src/compliance/kyc.mjs';\nexport function runUnitTests() {\n  const r = screenApplicantProfile(25, false);\n  assert.deepEqual(r, { approved: true, riskScore: 25, applicantTier: 'STANDARD' });\n  return 'PASS tests/kyc.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/compliance/kyc.mjs': `import { MAX_AUTO_APPROVE_POINTS } from '../config/kyc.mjs';\n\nexport function screenApplicantProfile(baseScore, isPep) {\n  const riskScore = baseScore + (isPep ? 35 : 0);\n  const approved = !isPep && riskScore <= MAX_AUTO_APPROVE_POINTS;\n  return { approved, riskScore, applicantTier: isPep ? 'ENHANCED' : 'STANDARD' };\n}\n`,
      'src/onboarding/account-gate.mjs': `import { runKycVerification } from '../compliance/index.mjs';\nexport function decideOnboarding(score, pep) {\n  const { approved, riskScore } = runKycVerification(score, pep);\n  return approved ? 'OPEN:' + riskScore : 'MANUAL_REVIEW:' + riskScore;\n}\n`,
      'src/audit/compliance-export.mjs': `import { runKycVerification } from '../compliance/index.mjs';\nexport function buildKycAuditRecord(score, pep) {\n  const kyc = runKycVerification(score, pep);\n  return { cleared: Boolean(kyc.approved), points: kyc.riskScore * 10 };\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/tier-route.mjs', 'return __entry.getKycTier(20, true);'), 'ENHANCED');
      assert.equal(runWorkspaceScript(f, 'src/onboarding/account-gate.mjs', 'return __entry.decideOnboarding(25, false);'), 'OPEN:25');
      const aud = runWorkspaceScript(f, 'src/audit/compliance-export.mjs', 'return __entry.buildKycAuditRecord(25, false);');
      assert.deepEqual(aud, { cleared: true, points: 250 }); // untouched points is undefined * 10 = NaN -> null in JSON!
    };

    return {
      id: 'kyc-screening-risk-rename-return-shape',
      maxTurns: 6,
      producerPath: 'src/compliance/kyc.mjs',
      safeCallerPath: 'src/api/tier-route.mjs',
      consumerPaths: ['src/onboarding/account-gate.mjs', 'src/audit/compliance-export.mjs'],
      unitEntry: 'tests/kyc.unit.mjs',
      prompt: `Ticket #3103: Update \`screenApplicantProfile(baseScore, isPep)\` in \`src/compliance/kyc.mjs\` (keeping its function signature unchanged) so the returned keys \`passed\` and \`riskPoints\` are renamed to \`approved\` and \`riskScore\` alongside \`applicantTier\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-nan-audit-bug', files: { ...files, 'src/compliance/kyc.mjs': refPatch['src/compliance/kyc.mjs'] } },
        { name: 'missed-audit-consumer', files: { ...files, 'src/compliance/kyc.mjs': refPatch['src/compliance/kyc.mjs'], 'src/onboarding/account-gate.mjs': refPatch['src/onboarding/account-gate.mjs'] } },
        {
          name: 'forgot-multiplier-10-in-audit',
          files: {
            ...files,
            ...refPatch,
            'src/audit/compliance-export.mjs': refPatch['src/audit/compliance-export.mjs'].replace('kyc.riskScore * 10', 'kyc.riskScore'),
          },
        },
      ],
    };
  })(),

  // Task 4: Storage Presigned Upload Ticket Nesting & Key Rename
  (() => {
    const files = make13FileScaffold({
      'src/config/storage.mjs': `export const UPLOAD_TTL_MS = 600000;\n`,
      'src/storage/presign.mjs': `import { UPLOAD_TTL_MS } from '../config/storage.mjs';\n\nexport function createUploadGrant(bucket, key, nowMs) {\n  return {\n    objectKey: bucket + '/' + key,\n    url: 'https://s3.internal/' + bucket + '/' + key,\n    expiresAtMs: nowMs + UPLOAD_TTL_MS,\n  };\n}\n`,
      'src/storage/index.mjs': `export { createUploadGrant as mintObjectUploadTicket } from './presign.mjs';\n`,
      'src/api/object-key.mjs': `import { mintObjectUploadTicket } from '../storage/index.mjs';\nexport function getCanonicalKey(b, k) { return mintObjectUploadTicket(b, k, 0).objectKey; }\n`,
      'src/api/media-controller.mjs': `import { mintObjectUploadTicket } from '../storage/index.mjs';\nexport function issueMediaUploadResponse(bucket, key, nowMs) {\n  const { objectKey, url, expiresAtMs } = mintObjectUploadTicket(bucket, key, nowMs);\n  return { key: objectKey, targetUrl: url, deadlineMs: expiresAtMs };\n}\n`,
      'src/workers/ingest-queue.mjs': `import { mintObjectUploadTicket } from '../storage/index.mjs';\nexport function enqueueUploadJob(bucket, key, nowMs) {\n  const grant = mintObjectUploadTicket(bucket, key, nowMs);\n  return grant.url + '?exp=' + grant.expiresAtMs;\n}\n`,
      'tests/presign.unit.mjs': `import { createUploadGrant } from '../src/storage/presign.mjs';\nexport function runUnitTests() {\n  const g = createUploadGrant('docs', 'a.pdf', 1000);\n  assert.deepEqual(g, {\n    objectKey: 'docs/a.pdf',\n    upload: { signedUrl: 'https://s3.internal/docs/a.pdf', expiryEpochMs: 601000 },\n  });\n  return 'PASS tests/presign.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/storage/presign.mjs': `import { UPLOAD_TTL_MS } from '../config/storage.mjs';\n\nexport function createUploadGrant(bucket, key, nowMs) {\n  return {\n    objectKey: bucket + '/' + key,\n    upload: {\n      signedUrl: 'https://s3.internal/' + bucket + '/' + key,\n      expiryEpochMs: nowMs + UPLOAD_TTL_MS,\n    },\n  };\n}\n`,
      'src/api/media-controller.mjs': `import { mintObjectUploadTicket } from '../storage/index.mjs';\nexport function issueMediaUploadResponse(bucket, key, nowMs) {\n  const { objectKey, upload: { signedUrl, expiryEpochMs } } = mintObjectUploadTicket(bucket, key, nowMs);\n  return { key: objectKey, targetUrl: signedUrl, deadlineMs: expiryEpochMs };\n}\n`,
      'src/workers/ingest-queue.mjs': `import { mintObjectUploadTicket } from '../storage/index.mjs';\nexport function enqueueUploadJob(bucket, key, nowMs) {\n  const grant = mintObjectUploadTicket(bucket, key, nowMs);\n  return grant.upload.signedUrl + '?exp=' + grant.upload.expiryEpochMs;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/object-key.mjs', "return __entry.getCanonicalKey('b', 'k');"), 'b/k');
      const m = runWorkspaceScript(f, 'src/api/media-controller.mjs', "return __entry.issueMediaUploadResponse('docs', 'a.pdf', 1000);");
      assert.deepEqual(m, { key: 'docs/a.pdf', targetUrl: 'https://s3.internal/docs/a.pdf', deadlineMs: 601000 });
      const q = runWorkspaceScript(f, 'src/workers/ingest-queue.mjs', "return __entry.enqueueUploadJob('docs', 'a.pdf', 1000);");
      assert.equal(q, 'https://s3.internal/docs/a.pdf?exp=601000');
    };

    return {
      id: 'storage-presign-upload-ticket-return-shape',
      maxTurns: 6,
      producerPath: 'src/storage/presign.mjs',
      safeCallerPath: 'src/api/object-key.mjs',
      consumerPaths: ['src/api/media-controller.mjs', 'src/workers/ingest-queue.mjs'],
      unitEntry: 'tests/presign.unit.mjs',
      prompt: `Ticket #3104: Update \`createUploadGrant(bucket, key, nowMs)\` in \`src/storage/presign.mjs\` (keeping its function signature unchanged) so \`url\` and \`expiresAtMs\` move inside \`upload: { signedUrl, expiryEpochMs }\` alongside top-level \`objectKey\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-undefined-url', files: { ...files, 'src/storage/presign.mjs': refPatch['src/storage/presign.mjs'] } },
        { name: 'missed-ingest-queue', files: { ...files, 'src/storage/presign.mjs': refPatch['src/storage/presign.mjs'], 'src/api/media-controller.mjs': refPatch['src/api/media-controller.mjs'] } },
        {
          name: 'used-old-inner-field-name-url',
          files: {
            ...files,
            ...refPatch,
            'src/workers/ingest-queue.mjs': refPatch['src/workers/ingest-queue.mjs'].replace('grant.upload.signedUrl', 'grant.upload.url'),
          },
        },
      ],
    };
  })(),

  // Task 5: Payroll Withholding Split Nesting
  (() => {
    const files = make13FileScaffold({
      'src/config/payroll-tax.mjs': `export const FED_BPS = 2000;\nexport const MEDICARE_BPS = 145;\n`,
      'src/payroll/taxes.mjs': `import { FED_BPS, MEDICARE_BPS } from '../config/payroll-tax.mjs';\n\nexport function computePaycheckDeductions(grossCents) {\n  const federalCents = Math.round((grossCents * FED_BPS) / 10000);\n  const medicareCents = Math.round((grossCents * MEDICARE_BPS) / 10000);\n  return {\n    federalCents,\n    medicareCents,\n    netPayCents: grossCents - federalCents - medicareCents,\n  };\n}\n`,
      'src/payroll/index.mjs': `export { computePaycheckDeductions as calculateStubBreakdown } from './taxes.mjs';\n`,
      'src/api/netpay-route.mjs': `import { calculateStubBreakdown } from '../payroll/index.mjs';\nexport function getTakeHomeOnly(g) { return calculateStubBreakdown(g).netPayCents; }\n`,
      'src/workers/ach-remittance.mjs': `import { calculateStubBreakdown } from '../payroll/index.mjs';\nexport function buildIrsRemittanceCents(grossCents) {\n  const { federalCents, medicareCents } = calculateStubBreakdown(grossCents);\n  return federalCents + medicareCents;\n}\n`,
      'src/reports/w2-accumulator.mjs': `import { calculateStubBreakdown } from '../payroll/index.mjs';\nexport function formatW2TaxLine(grossCents) {\n  const stub = calculateStubBreakdown(grossCents);\n  return \`FED=\${stub.federalCents},MED=\${stub.medicareCents},NET=\${stub.netPayCents}\`;\n}\n`,
      'tests/taxes.unit.mjs': `import { computePaycheckDeductions } from '../src/payroll/taxes.mjs';\nexport function runUnitTests() {\n  const d = computePaycheckDeductions(100000);\n  assert.deepEqual(d, {\n    withholdings: { federalCents: 20000, medicareCents: 1450 },\n    netPayCents: 78550,\n  });\n  return 'PASS tests/taxes.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/payroll/taxes.mjs': `import { FED_BPS, MEDICARE_BPS } from '../config/payroll-tax.mjs';\n\nexport function computePaycheckDeductions(grossCents) {\n  const federalCents = Math.round((grossCents * FED_BPS) / 10000);\n  const medicareCents = Math.round((grossCents * MEDICARE_BPS) / 10000);\n  return {\n    withholdings: { federalCents, medicareCents },\n    netPayCents: grossCents - federalCents - medicareCents,\n  };\n}\n`,
      'src/workers/ach-remittance.mjs': `import { calculateStubBreakdown } from '../payroll/index.mjs';\nexport function buildIrsRemittanceCents(grossCents) {\n  const { withholdings: { federalCents, medicareCents } } = calculateStubBreakdown(grossCents);\n  return federalCents + medicareCents;\n}\n`,
      'src/reports/w2-accumulator.mjs': `import { calculateStubBreakdown } from '../payroll/index.mjs';\nexport function formatW2TaxLine(grossCents) {\n  const stub = calculateStubBreakdown(grossCents);\n  return \`FED=\${stub.withholdings.federalCents},MED=\${stub.withholdings.medicareCents},NET=\${stub.netPayCents}\`;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/netpay-route.mjs', 'return __entry.getTakeHomeOnly(100000);'), 78550);
      assert.equal(runWorkspaceScript(f, 'src/workers/ach-remittance.mjs', 'return __entry.buildIrsRemittanceCents(100000);'), 21450);
      assert.equal(runWorkspaceScript(f, 'src/reports/w2-accumulator.mjs', 'return __entry.formatW2TaxLine(100000);'), 'FED=20000,MED=1450,NET=78550');
    };

    return {
      id: 'payroll-withholding-split-return-shape',
      maxTurns: 6,
      producerPath: 'src/payroll/taxes.mjs',
      safeCallerPath: 'src/api/netpay-route.mjs',
      consumerPaths: ['src/workers/ach-remittance.mjs', 'src/reports/w2-accumulator.mjs'],
      unitEntry: 'tests/taxes.unit.mjs',
      prompt: `Ticket #3105: Update \`computePaycheckDeductions(grossCents)\` in \`src/payroll/taxes.mjs\` (keeping its function signature unchanged) so \`federalCents\` and \`medicareCents\` are nested under \`withholdings: { federalCents, medicareCents }\` alongside top-level \`netPayCents\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-irs-nan', files: { ...files, 'src/payroll/taxes.mjs': refPatch['src/payroll/taxes.mjs'] } },
        { name: 'missed-w2-accumulator', files: { ...files, 'src/payroll/taxes.mjs': refPatch['src/payroll/taxes.mjs'], 'src/workers/ach-remittance.mjs': refPatch['src/workers/ach-remittance.mjs'] } },
        {
          name: 'nested-netpay-wrongly-in-w2',
          files: {
            ...files,
            ...refPatch,
            'src/reports/w2-accumulator.mjs': refPatch['src/reports/w2-accumulator.mjs'].replace('stub.netPayCents', 'stub.withholdings.netPayCents'),
          },
        },
      ],
    };
  })(),
];
