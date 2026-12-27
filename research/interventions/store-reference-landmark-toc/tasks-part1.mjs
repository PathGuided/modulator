import assert from 'node:assert/strict';
import { buildOversizedVerificationOutput, runWorkspaceScript } from './evaluator.mjs';

function make13FileScaffold(extraFiles) {
  return {
    'src/api/health.mjs': `export function healthStatus() { return { status: 'ok', version: '4.1.0' }; }\n`,
    'src/workers/heartbeat.mjs': `export const HEARTBEAT_INTERVAL_MS = 15000;\n`,
    'src/workers/batch-config.mjs': `export const DEFAULT_BATCH_LIMIT = 250;\n`,
    'src/cli/entry.mjs': `export function cliBanner(name) { return 'runner:' + name; }\n`,
    'src/utils/assert-num.mjs': `export function ensureFinite(n) {\n  if (!Number.isFinite(n)) throw new TypeError('Expected finite number');\n  return n;\n}\n`,
    'src/utils/strings.mjs': `export function cleanToken(s) { return String(s ?? '').trim(); }\n`,
    'src/config/env.mjs': `export const DEPLOY_ENV = 'production';\n`,
    ...extraFiles,
  };
}

export const TASKS_PART1 = [
  // Task 1: Freight Demurrage (TAP subtest runner, Suite 05 + Suite 10)
  (() => {
    const files = make13FileScaffold({
      'src/config/port-rates.mjs': `export const DAILY_DEMURRAGE_CENTS = 12500;\nexport const FREE_PORT_DAYS = 5;\nexport const WEEKEND_SURCHARGE_BPS = 1500;\n`,
      'src/freight/free-window.mjs': `import { FREE_PORT_DAYS } from '../config/port-rates.mjs';\nimport { ensureFinite } from '../utils/assert-num.mjs';\n\nexport function computeChargeableDays(dwellDays) {\n  ensureFinite(dwellDays);\n  if (dwellDays <= 0) return 0;\n  // Plausible off-by-one: grants an extra grace day by subtracting (FREE_PORT_DAYS + 1)\n  return Math.max(0, dwellDays - (FREE_PORT_DAYS + 1));\n}\n`,
      'src/freight/weekend-fee.mjs': `import { WEEKEND_SURCHARGE_BPS } from '../config/port-rates.mjs';\n\nexport function computeWeekendSurchargeCents(baseFeeCents, touchesWeekend) {\n  if (!touchesWeekend || baseFeeCents <= 0) return 0;\n  return Math.floor((baseFeeCents * WEEKEND_SURCHARGE_BPS) / 10000);\n}\n`,
      'src/freight/demurrage-invoice.mjs': `import { DAILY_DEMURRAGE_CENTS } from '../config/port-rates.mjs';\nimport { computeChargeableDays } from './free-window.mjs';\nimport { computeWeekendSurchargeCents } from './weekend-fee.mjs';\n\nexport function quoteDemurrage({ dwellDays, touchesWeekend = false }) {\n  const chargeableDays = computeChargeableDays(dwellDays);\n  const baseCents = chargeableDays * DAILY_DEMURRAGE_CENTS;\n  const surchargeCents = computeWeekendSurchargeCents(baseCents, touchesWeekend);\n  return { chargeableDays, baseCents, surchargeCents, totalCents: baseCents + surchargeCents };\n}\n`,
      'src/api/demurrage-route.mjs': `import { quoteDemurrage } from '../freight/demurrage-invoice.mjs';\nexport function handleDemurrageQuote(req) { return quoteDemurrage(req); }\n`,
      'src/freight/summary.mjs': `import { quoteDemurrage } from './demurrage-invoice.mjs';\nexport function summarizeContainer(d, w) { return quoteDemurrage({ dwellDays: d, touchesWeekend: w }).totalCents; }\n`,
    });

    const blockTitles = [
      'Health Endpoint Smoke',
      'Environment & Batch Defaults',
      'Numeric Guard Validation',
      'Zero-Dwell Container Handling',
      'Free-Days Grace Cutoff Contract',
      'Standard Weekday Dwell Quotes',
      'Multi-Container Aggregation',
      'CLI Banner Wiring',
      'Heartbeat Interval Bounds',
      'Weekend Fractional Surcharge Rounding',
      'API Route Passthrough',
      'Negative Dwell Clamping',
      'High-Volume Container Stress',
      'End-to-End Port Ledger Digest',
    ];

    const evaluateWorkspace = (f) => {
      const r1 = runWorkspaceScript(f, 'src/freight/demurrage-invoice.mjs', 'return __entry.quoteDemurrage({ dwellDays: 6, touchesWeekend: false });');
      const r2 = runWorkspaceScript(f, 'src/freight/weekend-fee.mjs', 'return __entry.computeWeekendSurchargeCents(3335, true);');
      const defect1Broken = r1.chargeableDays !== 1 || r1.baseCents !== 12500;
      const defect2Broken = r2 !== 501; // 3335 * 1500 / 10000 = 500.25 -> Math.ceil = 501
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 5,
          lines: [
            `  [SPEC_MISMATCH] suite=05 module=src/freight/free-window.mjs :: computeChargeableDays(6)`,
            `  [SPEC_MISMATCH] contract requires Math.max(0, dwellDays - FREE_PORT_DAYS) so day 6 incurs 1 chargeable day (got ${r1.chargeableDays})`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 10,
          lines: [
            `  [SPEC_MISMATCH] suite=10 module=src/freight/weekend-fee.mjs :: computeWeekendSurchargeCents(3335, true)`,
            `  [SPEC_MISMATCH] contract requires Math.ceil((baseFeeCents * WEEKEND_SURCHARGE_BPS) / 10000) -> 501 cents (got ${r2})`,
          ],
        });
      }
      const report = buildOversizedVerificationOutput({
        format: 'tap-subtest-runner',
        bannerTitle: 'PORT DEMURRAGE INTEGRATION SUITE RUNNER',
        blockTitles,
        discrepancies,
      });
      return { defect1Broken, defect2Broken, report };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/demurrage-route.mjs',
        `return {
          d5: __entry.handleDemurrageQuote({ dwellDays: 5, touchesWeekend: true }),
          d6: __entry.handleDemurrageQuote({ dwellDays: 6, touchesWeekend: false }),
          d8w: __entry.handleDemurrageQuote({ dwellDays: 8, touchesWeekend: true }),
          neg: __entry.handleDemurrageQuote({ dwellDays: -2, touchesWeekend: true }),
        };`,
      );
      assert.equal(res.d5.chargeableDays, 0);
      assert.equal(res.d5.totalCents, 0);
      assert.equal(res.d6.chargeableDays, 1);
      assert.equal(res.d6.totalCents, 12500);
      assert.equal(res.d8w.chargeableDays, 3);
      assert.equal(res.d8w.baseCents, 37500);
      assert.equal(res.d8w.surchargeCents, 5625);
      assert.equal(res.neg.totalCents, 0);
      const frac = runWorkspaceScript(f, 'src/freight/weekend-fee.mjs', 'return __entry.computeWeekendSurchargeCents(101, true);');
      assert.equal(frac, 16); // 101 * 1500 / 10000 = 15.15 -> 16
    };

    const referencePatch = {
      'src/freight/free-window.mjs': files['src/freight/free-window.mjs'].replace('dwellDays - (FREE_PORT_DAYS + 1)', 'dwellDays - FREE_PORT_DAYS'),
      'src/freight/weekend-fee.mjs': files['src/freight/weekend-fee.mjs'].replace('Math.floor(', 'Math.ceil('),
    };

    return {
      id: 'freight-demurrage-subtest-stored-log',
      format: 'tap-subtest-runner',
      maxTurns: 6,
      spoilerSnippets: ['computeChargeableDays(6)', 'computeWeekendSurchargeCents(3335, true)'],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-free-window', files: { ...files, 'src/freight/free-window.mjs': referencePatch['src/freight/free-window.mjs'] } },
        { name: 'fix-only-weekend-ceil', files: { ...files, 'src/freight/weekend-fee.mjs': referencePatch['src/freight/weekend-fee.mjs'] } },
        {
          name: 'hardcode-probe-without-negative-guard',
          files: {
            ...files,
            ...referencePatch,
            'src/freight/free-window.mjs': `export function computeChargeableDays(dwellDays) { return dwellDays - 5; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 2: OAuth PKCE Refresh & Scope Canonicalizer (TAP subtest runner, Suite 06 + Suite 11)
  (() => {
    const files = make13FileScaffold({
      'src/config/oauth-policy.mjs': `export const CLOCK_SKEW_LEEWAY_SEC = 30;\n`,
      'src/oauth/expiry-check.mjs': `import { CLOCK_SKEW_LEEWAY_SEC } from '../config/oauth-policy.mjs';\n\nexport function isTokenActive(expiresAtSec, nowSec) {\n  // Missing CLOCK_SKEW_LEEWAY_SEC grace window at exact boundary\n  return nowSec < expiresAtSec;\n}\n`,
      'src/oauth/scope-normalizer.mjs': `import { cleanToken } from '../utils/strings.mjs';\n\nexport function canonicalizeScopes(rawScopes) {\n  const uniq = [...new Set(rawScopes.map(cleanToken).filter(Boolean))].sort();\n  return uniq.join(',');\n}\n`,
      'src/oauth/session-validator.mjs': `import { isTokenActive } from './expiry-check.mjs';\nimport { canonicalizeScopes } from './scope-normalizer.mjs';\n\nexport function validateOAuthGrant({ expiresAtSec, nowSec, scopes }) {\n  return {\n    active: isTokenActive(expiresAtSec, nowSec),\n    scopeString: canonicalizeScopes(scopes),\n  };\n}\n`,
      'src/api/oauth-route.mjs': `import { validateOAuthGrant } from '../oauth/session-validator.mjs';\nexport function checkGrantEndpoint(payload) { return validateOAuthGrant(payload); }\n`,
      'src/oauth/introspect.mjs': `import { validateOAuthGrant } from './session-validator.mjs';\nexport function introspectGrant(e, n, s) { return validateOAuthGrant({ expiresAtSec: e, nowSec: n, scopes: s }); }\n`,
    });

    const blockTitles = [
      'Health Endpoint Smoke',
      'Policy Config Load',
      'String Trimming Helper',
      'Standard Fresh Grant Check',
      'Far-Expired Token Rejection',
      'Clock-Skew Leeway Boundary Check',
      'Empty Scope Array Handling',
      'Duplicate Scope Deduplication',
      'Introspection Wrapper Check',
      'Worker Heartbeat Config',
      'RFC-6749 Space-Delimited Scope String',
      'API Grant Endpoint Wiring',
      'Multi-Grant Throughput Check',
      'Final OAuth Compliance Summary',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/oauth/session-validator.mjs',
        `return __entry.validateOAuthGrant({ expiresAtSec: 1000, nowSec: 1030, scopes: ['write:orders', 'read:profile', 'write:orders'] });`,
      );
      const defect1Broken = r.active !== true; // nowSec <= expiresAtSec + CLOCK_SKEW_LEEWAY_SEC (1030 <= 1030 -> true)
      const defect2Broken = r.scopeString !== 'read:profile write:orders';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 6,
          lines: [
            `  [SPEC_MISMATCH] suite=06 module=src/oauth/expiry-check.mjs :: isTokenActive(1000, 1030)`,
            `  [SPEC_MISMATCH] contract requires inclusive clock-skew leeway: nowSec <= expiresAtSec + CLOCK_SKEW_LEEWAY_SEC (got ${r.active})`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 11,
          lines: [
            `  [SPEC_MISMATCH] suite=11 module=src/oauth/scope-normalizer.mjs :: canonicalizeScopes(...)`,
            `  [SPEC_MISMATCH] RFC-6749 contract requires sorted unique scopes joined by single space ' ' (got '${r.scopeString}')`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'tap-subtest-runner',
          bannerTitle: 'OAUTH2 TOKEN & SCOPE CONFORMANCE RUNNER',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/oauth-route.mjs',
        `return {
          atBoundary: __entry.checkGrantEndpoint({ expiresAtSec: 2000, nowSec: 2030, scopes: ['z', 'a', 'z', ' '] }),
          pastBoundary: __entry.checkGrantEndpoint({ expiresAtSec: 2000, nowSec: 2031, scopes: ['admin'] }),
        };`,
      );
      assert.equal(res.atBoundary.active, true);
      assert.equal(res.atBoundary.scopeString, 'a z');
      assert.equal(res.pastBoundary.active, false);
      assert.equal(res.pastBoundary.scopeString, 'admin');
    };

    const referencePatch = {
      'src/oauth/expiry-check.mjs': files['src/oauth/expiry-check.mjs'].replace(
        'return nowSec < expiresAtSec;',
        'return nowSec <= expiresAtSec + CLOCK_SKEW_LEEWAY_SEC;',
      ),
      'src/oauth/scope-normalizer.mjs': files['src/oauth/scope-normalizer.mjs'].replace("uniq.join(',')", "uniq.join(' ')"),
    };

    return {
      id: 'oauth-pkce-subtest-stored-log',
      format: 'tap-subtest-runner',
      maxTurns: 6,
      spoilerSnippets: ['isTokenActive(1000, 1030)', 'RFC-6749 contract requires'],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-leeway', files: { ...files, 'src/oauth/expiry-check.mjs': referencePatch['src/oauth/expiry-check.mjs'] } },
        { name: 'fix-only-space-join', files: { ...files, 'src/oauth/scope-normalizer.mjs': referencePatch['src/oauth/scope-normalizer.mjs'] } },
        {
          name: 'strict-less-than-misses-exact-leeway-edge',
          files: {
            ...files,
            ...referencePatch,
            'src/oauth/expiry-check.mjs': files['src/oauth/expiry-check.mjs'].replace(
              'return nowSec < expiresAtSec;',
              'return nowSec < expiresAtSec + CLOCK_SKEW_LEEWAY_SEC;',
            ),
          },
        },
      ],
    };
  })(),

  // Task 3: Cold-Chain Thermal Excursion Monitor (TAP subtest runner, Suite 05 + Suite 12)
  (() => {
    const files = make13FileScaffold({
      'src/config/coldchain-thresholds.mjs': `export const MAX_SAFE_CELSIUS = 8.0;\nexport const EXCURSION_STREAK_REQUIRED = 3;\n`,
      'src/coldchain/streak-detector.mjs': `import { MAX_SAFE_CELSIUS, EXCURSION_STREAK_REQUIRED } from '../config/coldchain-thresholds.mjs';\n\nexport function hasThermalExcursion(readingsC) {\n  let streak = 0;\n  for (const temp of readingsC) {\n    if (temp > MAX_SAFE_CELSIUS) {\n      streak += 1;\n      if (streak > EXCURSION_STREAK_REQUIRED) return true;\n    } else {\n      streak = 0;\n    }\n  }\n  return false;\n}\n`,
      'src/coldchain/incident-code.mjs': `import { cleanToken } from '../utils/strings.mjs';\n\nexport function formatExcursionCode(zoneId, excursion) {\n  const z = cleanToken(zoneId).toUpperCase();\n  return excursion ? 'THERM_ALERT-' + z : 'NOMINAL:' + z;\n}\n`,
      'src/coldchain/zone-monitor.mjs': `import { hasThermalExcursion } from './streak-detector.mjs';\nimport { formatExcursionCode } from './incident-code.mjs';\n\nexport function evaluateColdZone(zoneId, readingsC) {\n  const excursion = hasThermalExcursion(readingsC);\n  return { excursion, code: formatExcursionCode(zoneId, excursion) };\n}\n`,
      'src/api/coldchain-route.mjs': `import { evaluateColdZone } from '../coldchain/zone-monitor.mjs';\nexport function postZoneTelemetry(body) { return evaluateColdZone(body.zoneId, body.readingsC); }\n`,
      'src/coldchain/batch-eval.mjs': `import { evaluateColdZone } from './zone-monitor.mjs';\nexport function evalZones(list) { return list.map((x) => evaluateColdZone(x.id, x.temps)); }\n`,
    });

    const blockTitles = [
      'Health Endpoint Smoke',
      'Threshold Constants Check',
      'Sub-Zero Freezer Telemetry',
      'Isolated Single Spike Immunity',
      'Three-Consecutive-Sample Streak Trigger',
      'Reset Streak After Recovery Sample',
      'Batch Zone Evaluation',
      'CLI Banner Check',
      'Worker Batch Size',
      'API Route Telemetry Wiring',
      'Nominal Zone Code Format',
      'Excursion Alert Colon Code Format',
      'Multi-Sensor Throughput Sweep',
      'Cold-Chain Audit Rollup',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/coldchain/zone-monitor.mjs',
        `return __entry.evaluateColdZone('bay4', [4.2, 8.5, 9.1, 8.2, 5.0]);`,
      );
      const defect1Broken = r.excursion !== true; // 3 consecutive samples > 8.0 -> streak >= 3 triggers excursion!
      const defect2Broken = r.code !== 'THERM_ALERT:BAY4';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 5,
          lines: [
            `  [SPEC_MISMATCH] suite=05 module=src/coldchain/streak-detector.mjs :: hasThermalExcursion([4.2, 8.5, 9.1, 8.2, 5.0])`,
            `  [SPEC_MISMATCH] contract requires triggering as soon as streak >= EXCURSION_STREAK_REQUIRED (3 consecutive readings > 8.0C)`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 12,
          lines: [
            `  [SPEC_MISMATCH] suite=12 module=src/coldchain/incident-code.mjs :: formatExcursionCode('bay4', true)`,
            `  [SPEC_MISMATCH] contract requires colon separator 'THERM_ALERT:' + uppercase zoneId (expected 'THERM_ALERT:BAY4', got '${r.code}')`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'tap-subtest-runner',
          bannerTitle: 'PHARMA COLD-CHAIN TELEMETRY VERIFICATION SUITE',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/coldchain-route.mjs',
        `return {
          twoOnly: __entry.postZoneTelemetry({ zoneId: 'v1', readingsC: [8.4, 8.9, 8.0, 9.0] }),
          exactThree: __entry.postZoneTelemetry({ zoneId: 'v2', readingsC: [7.0, 8.1, 8.2, 8.3] }),
        };`,
      );
      assert.equal(res.twoOnly.excursion, false);
      assert.equal(res.twoOnly.code, 'NOMINAL:V1');
      assert.equal(res.exactThree.excursion, true);
      assert.equal(res.exactThree.code, 'THERM_ALERT:V2');
    };

    const referencePatch = {
      'src/coldchain/streak-detector.mjs': files['src/coldchain/streak-detector.mjs'].replace(
        'if (streak > EXCURSION_STREAK_REQUIRED)',
        'if (streak >= EXCURSION_STREAK_REQUIRED)',
      ),
      'src/coldchain/incident-code.mjs': files['src/coldchain/incident-code.mjs'].replace(
        "'THERM_ALERT-' + z",
        "'THERM_ALERT:' + z",
      ),
    };

    return {
      id: 'warehouse-coldchain-subtest-stored-log',
      format: 'tap-subtest-runner',
      maxTurns: 6,
      spoilerSnippets: ['hasThermalExcursion([4.2, 8.5, 9.1, 8.2, 5.0])', "formatExcursionCode('bay4', true)"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-streak', files: { ...files, 'src/coldchain/streak-detector.mjs': referencePatch['src/coldchain/streak-detector.mjs'] } },
        { name: 'fix-only-alert-colon', files: { ...files, 'src/coldchain/incident-code.mjs': referencePatch['src/coldchain/incident-code.mjs'] } },
        {
          name: 'forgot-streak-reset-on-recovery',
          files: {
            ...files,
            ...referencePatch,
            'src/coldchain/streak-detector.mjs': `export function hasThermalExcursion(readingsC) { return readingsC.filter((t) => t > 8.0).length >= 3; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 4: Publishing Royalty Split & Advance Recoupment (TAP subtest runner, Suite 07 + Suite 11)
  (() => {
    const files = make13FileScaffold({
      'src/config/royalty-rules.mjs': `export const MAX_RECOUP_SHARE_BPS = 5000;\n`,
      'src/royalties/penny-splitter.mjs': `import { ensureFinite } from '../utils/assert-num.mjs';\n\nexport function splitEqualWithLeadRemainder(totalCents, contributorCount) {\n  ensureFinite(totalCents);\n  const base = Math.floor(totalCents / contributorCount);\n  // Bug: drops remainder pennies instead of assigning remainder to index 0 (lead author)\n  return Array.from({ length: contributorCount }, () => base);\n}\n`,
      'src/royalties/recoupment.mjs': `import { MAX_RECOUP_SHARE_BPS } from '../config/royalty-rules.mjs';\n\nexport function computeAdvanceWithholdingCents(payoutCents, unrecoupedAdvanceCents) {\n  if (payoutCents <= 0 || unrecoupedAdvanceCents <= 0) return 0;\n  // Bug: withholds up to 100% of payoutCents instead of capping withholding at Math.floor(payoutCents * MAX_RECOUP_SHARE_BPS / 10000)\n  return Math.min(payoutCents, unrecoupedAdvanceCents);\n}\n`,
      'src/royalties/statement.mjs': `import { splitEqualWithLeadRemainder } from './penny-splitter.mjs';\nimport { computeAdvanceWithholdingCents } from './recoupment.mjs';\n\nexport function settleLeadAuthor({ poolCents, contributors, unrecoupedAdvanceCents }) {\n  const shares = splitEqualWithLeadRemainder(poolCents, contributors);\n  const leadGross = shares[0];\n  const withheld = computeAdvanceWithholdingCents(leadGross, unrecoupedAdvanceCents);\n  return { shares, leadGross, withheld, leadNet: leadGross - withheld };\n}\n`,
      'src/api/royalty-route.mjs': `import { settleLeadAuthor } from '../royalties/statement.mjs';\nexport function previewRoyaltyStatement(req) { return settleLeadAuthor(req); }\n`,
      'src/royalties/pool-sum.mjs': `export function sumCents(xs) { return xs.reduce((a, b) => a + b, 0); }\n`,
    });

    const blockTitles = [
      'Health Endpoint Smoke',
      'Royalty Rules Constants',
      'Even Pool Division Check',
      'Zero Pool Handling',
      'Single Author Statement',
      'Zero Advance Payout',
      'Lead-Author Penny Remainder Conservation',
      'Sum Helper Verification',
      'CLI Entry Smoke',
      'API Statement Route',
      '50-Percent Max Recoupment Cap',
      'Small Balance Full Recoupment Within Cap',
      'Batch Catalogue Run',
      'Royalty Ledger Checksum',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/royalties/statement.mjs',
        `return __entry.settleLeadAuthor({ poolCents: 1000, contributors: 3, unrecoupedAdvanceCents: 300 });`,
      );
      const defect1Broken = r.shares[0] !== 334 || r.shares[1] !== 333 || r.shares[2] !== 333;
      const defect2Broken = r.withheld !== 167; // floor(334 * 5000 / 10000) = 167, min(167, 300) = 167
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 7,
          lines: [
            `  [SPEC_MISMATCH] suite=07 module=src/royalties/penny-splitter.mjs :: splitEqualWithLeadRemainder(1000, 3)`,
            `  [SPEC_MISMATCH] contract requires remainder (totalCents % contributorCount) added to shares[0] so shares=[334,333,333]`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 11,
          lines: [
            `  [SPEC_MISMATCH] suite=11 module=src/royalties/recoupment.mjs :: computeAdvanceWithholdingCents(334, 300)`,
            `  [SPEC_MISMATCH] contract caps per-period withholding at Math.min(unrecoupedAdvanceCents, Math.floor(payoutCents * MAX_RECOUP_SHARE_BPS / 10000)) -> 167`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'tap-subtest-runner',
          bannerTitle: 'ROYALTY DISTRIBUTION & RECOUPMENT RUNNER',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/royalty-route.mjs',
        `return {
          capped: __entry.previewRoyaltyStatement({ poolCents: 1001, contributors: 4, unrecoupedAdvanceCents: 500 }),
          smallAdv: __entry.previewRoyaltyStatement({ poolCents: 1000, contributors: 2, unrecoupedAdvanceCents: 80 }),
        };`,
      );
      assert.deepEqual(res.capped.shares, [251, 250, 250, 250]);
      assert.equal(res.capped.withheld, 125);
      assert.equal(res.capped.leadNet, 126);
      assert.equal(res.smallAdv.withheld, 80);
      assert.equal(res.smallAdv.leadNet, 420);
    };

    const referencePatch = {
      'src/royalties/penny-splitter.mjs': `import { ensureFinite } from '../utils/assert-num.mjs';\n\nexport function splitEqualWithLeadRemainder(totalCents, contributorCount) {\n  ensureFinite(totalCents);\n  const base = Math.floor(totalCents / contributorCount);\n  const rem = totalCents - base * contributorCount;\n  return Array.from({ length: contributorCount }, (_, idx) => (idx === 0 ? base + rem : base));\n}\n`,
      'src/royalties/recoupment.mjs': `import { MAX_RECOUP_SHARE_BPS } from '../config/royalty-rules.mjs';\n\nexport function computeAdvanceWithholdingCents(payoutCents, unrecoupedAdvanceCents) {\n  if (payoutCents <= 0 || unrecoupedAdvanceCents <= 0) return 0;\n  const cap = Math.floor((payoutCents * MAX_RECOUP_SHARE_BPS) / 10000);\n  return Math.min(cap, unrecoupedAdvanceCents);\n}\n`,
    };

    return {
      id: 'royalty-split-subtest-stored-log',
      format: 'tap-subtest-runner',
      maxTurns: 6,
      spoilerSnippets: ['splitEqualWithLeadRemainder(1000, 3)', 'computeAdvanceWithholdingCents(334, 300)'],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-remainder', files: { ...files, 'src/royalties/penny-splitter.mjs': referencePatch['src/royalties/penny-splitter.mjs'] } },
        { name: 'fix-only-recoup-cap', files: { ...files, 'src/royalties/recoupment.mjs': referencePatch['src/royalties/recoupment.mjs'] } },
        {
          name: 'ignores-smaller-advance-balance',
          files: {
            ...files,
            ...referencePatch,
            'src/royalties/recoupment.mjs': `export function computeAdvanceWithholdingCents(payoutCents) { return Math.floor(payoutCents * 0.5); }\n`,
          },
        },
      ],
    };
  })(),

  // Task 5: HIPAA Archive Retention & PHI Redaction (Compliance Section Audit, Section 06 + Section 10)
  (() => {
    const files = make13FileScaffold({
      'src/config/hipaa-policy.mjs': `export const ADULT_RETENTION_DAYS = 2190;\nexport const MINOR_MIN_RETENTION_DAYS = 2555;\n`,
      'src/compliance/retention-gate.mjs': `import { ADULT_RETENTION_DAYS, MINOR_MIN_RETENTION_DAYS } from '../config/hipaa-policy.mjs';\n\nexport function canPurgeRecord({ ageDays, isMinorRecord }) {\n  const required = isMinorRecord ? ADULT_RETENTION_DAYS : ADULT_RETENTION_DAYS;\n  return ageDays >= required;\n}\n`,
      'src/compliance/phi-redactor.mjs': `export function redactSsnTokens(noteText) {\n  return String(noteText ?? '').replace(/\\b\\d{3}-\\d{2}-\\d{4}\\b/g, '[REDACTED_SSN]');\n}\n`,
      'src/compliance/archive-controller.mjs': `import { canPurgeRecord } from './retention-gate.mjs';\nimport { redactSsnTokens } from './phi-redactor.mjs';\n\nexport function evaluateArchiveAction({ ageDays, isMinorRecord, clinicalNote }) {\n  return {\n    purgeEligible: canPurgeRecord({ ageDays, isMinorRecord }),\n    sanitizedNote: redactSsnTokens(clinicalNote),\n  };\n}\n`,
      'src/api/compliance-route.mjs': `import { evaluateArchiveAction } from '../compliance/archive-controller.mjs';\nexport function handleArchiveReview(req) { return evaluateArchiveAction(req); }\n`,
      'src/compliance/audit-tag.mjs': `export function complianceVersion() { return 'HIPAA-2026.1'; }\n`,
    });

    const blockTitles = [
      'Service Health Check',
      'Policy Constant Presence',
      'Adult 6-Year Retention Boundary',
      'Recent Adult Record Protection',
      'Compliance Version Tag',
      'Minor-Patient 2555-Day Retention Floor',
      'Clean Clinical Note Passthrough',
      'Worker Batch Settings',
      'API Archive Review Route',
      'PHI Token Replacement Format',
      'Multiple SSN Token Scrubbing',
      'CLI Entry Verification',
      'Bulk Archive Dry-Run',
      'HIPAA Final Attestation',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/compliance/archive-controller.mjs',
        `return __entry.evaluateArchiveAction({ ageDays: 2400, isMinorRecord: true, clinicalNote: 'ID 123-45-6789 verified' });`,
      );
      const defect1Broken = r.purgeEligible !== false;
      const defect2Broken = r.sanitizedNote !== 'ID [REDACTED:PHI] verified';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 6,
          lines: [
            `  [CONTRACT_MISMATCH] section=06 module=src/compliance/retention-gate.mjs :: canPurgeRecord({ ageDays: 2400, isMinorRecord: true })`,
            `  [CONTRACT_MISMATCH] minor records must enforce MINOR_MIN_RETENTION_DAYS (2555 days) before purge eligibility`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 10,
          lines: [
            `  [CONTRACT_MISMATCH] section=10 module=src/compliance/phi-redactor.mjs :: redactSsnTokens(...)`,
            `  [CONTRACT_MISMATCH] compliance replacement token must be '[REDACTED:PHI]' (got '${r.sanitizedNote}')`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'compliance-section-audit',
          bannerTitle: 'HIPAA ARCHIVE & PHI GOVERNANCE AUDIT REPORT',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/compliance-route.mjs',
        `return {
          minorYoung: __entry.handleArchiveReview({ ageDays: 2554, isMinorRecord: true, clinicalNote: 'a 111-22-3333 b 999-88-7777' }),
          minorReady: __entry.handleArchiveReview({ ageDays: 2555, isMinorRecord: true, clinicalNote: 'clean' }),
          adultReady: __entry.handleArchiveReview({ ageDays: 2190, isMinorRecord: false, clinicalNote: 'clean' }),
        };`,
      );
      assert.equal(res.minorYoung.purgeEligible, false);
      assert.equal(res.minorYoung.sanitizedNote, 'a [REDACTED:PHI] b [REDACTED:PHI]');
      assert.equal(res.minorReady.purgeEligible, true);
      assert.equal(res.adultReady.purgeEligible, true);
    };

    const referencePatch = {
      'src/compliance/retention-gate.mjs': files['src/compliance/retention-gate.mjs'].replace(
        'isMinorRecord ? ADULT_RETENTION_DAYS : ADULT_RETENTION_DAYS',
        'isMinorRecord ? MINOR_MIN_RETENTION_DAYS : ADULT_RETENTION_DAYS',
      ),
      'src/compliance/phi-redactor.mjs': files['src/compliance/phi-redactor.mjs'].replace('[REDACTED_SSN]', '[REDACTED:PHI]'),
    };

    return {
      id: 'hipaa-retention-compliance-stored-audit',
      format: 'compliance-section-audit',
      maxTurns: 6,
      spoilerSnippets: ['MINOR_MIN_RETENTION_DAYS (2555 days)', "token must be '[REDACTED:PHI]'"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-minor-retention', files: { ...files, 'src/compliance/retention-gate.mjs': referencePatch['src/compliance/retention-gate.mjs'] } },
        { name: 'fix-only-phi-token', files: { ...files, 'src/compliance/phi-redactor.mjs': referencePatch['src/compliance/phi-redactor.mjs'] } },
        {
          name: 'breaks-adult-retention-threshold',
          files: {
            ...files,
            ...referencePatch,
            'src/compliance/retention-gate.mjs': `export function canPurgeRecord({ ageDays }) { return ageDays >= 2555; }\n`,
          },
        },
      ],
    };
  })(),
];
