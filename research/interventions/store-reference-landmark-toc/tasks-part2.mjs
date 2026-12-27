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

export const TASKS_PART2 = [
  // Task 6: Carbon Credit Retirement Ledger (Compliance Section Audit, Section 05 + Section 11)
  (() => {
    const files = make13FileScaffold({
      'src/config/carbon-factors.mjs': `export const BUFFER_POOL_BPS = 250;\n`,
      'src/carbon/tonnes-converter.mjs': `import { ensureFinite } from '../utils/assert-num.mjs';\n\nexport function kgToWholeTonnes(kgCo2e) {\n  ensureFinite(kgCo2e);\n  if (kgCo2e <= 0) return 0;\n  return Math.floor(kgCo2e / 1000);\n}\n`,
      'src/carbon/buffer-reserve.mjs': `import { BUFFER_POOL_BPS } from '../config/carbon-factors.mjs';\n\nexport function computeBufferCredits(grossCredits) {\n  if (grossCredits <= 0) return 0;\n  return Math.floor((grossCredits * 200) / 10000);\n}\n`,
      'src/carbon/retirement-plan.mjs': `import { kgToWholeTonnes } from './tonnes-converter.mjs';\nimport { computeBufferCredits } from './buffer-reserve.mjs';\n\nexport function planCreditRetirement(emissionsKg) {\n  const requiredTonnes = kgToWholeTonnes(emissionsKg);\n  const bufferCredits = computeBufferCredits(requiredTonnes);\n  return { requiredTonnes, bufferCredits, totalRetired: requiredTonnes + bufferCredits };\n}\n`,
      'src/api/carbon-route.mjs': `import { planCreditRetirement } from '../carbon/retirement-plan.mjs';\nexport function handleRetirementQuote(kg) { return planCreditRetirement(kg); }\n`,
      'src/carbon/registry-id.mjs': `export function certTag(id) { return 'VERRA:' + id; }\n`,
    });

    const blockTitles = [
      'Service Health Check',
      'Factor Constants Check',
      'Zero Emissions Handling',
      'Exact Tonnage Multiple',
      'Fractional Kilogram Ceiling Retirement Rule',
      'Certificate Tag Format',
      'Worker Heartbeat Interval',
      'API Retirement Route',
      'CLI Banner Smoke',
      'Large Industrial Batch',
      '250-Bps Buffer Pool Ceiling Reserve',
      'Negative Emissions Guard',
      'Multi-Facility Aggregation',
      'Carbon Registry Attestation',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(f, 'src/carbon/retirement-plan.mjs', 'return __entry.planCreditRetirement(12050);');
      const defect1Broken = r.requiredTonnes !== 13; // Math.ceil(12050 / 1000) = 13
      const defect2Broken = r.bufferCredits !== 1; // Math.ceil(13 * BUFFER_POOL_BPS / 10000) = Math.ceil(0.325) = 1
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 5,
          lines: [
            `  [CONTRACT_MISMATCH] section=05 module=src/carbon/tonnes-converter.mjs :: kgToWholeTonnes(12050)`,
            `  [CONTRACT_MISMATCH] conservative offset protocol requires Math.ceil(kgCo2e / 1000) -> 13 tonnes (got ${r.requiredTonnes})`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 11,
          lines: [
            `  [CONTRACT_MISMATCH] section=11 module=src/carbon/buffer-reserve.mjs :: computeBufferCredits(13)`,
            `  [CONTRACT_MISMATCH] reserve protocol requires Math.ceil((grossCredits * BUFFER_POOL_BPS) / 10000) using BUFFER_POOL_BPS=250 -> 1 (got ${r.bufferCredits})`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'compliance-section-audit',
          bannerTitle: 'CARBON OFFSET RETIREMENT COMPLIANCE AUDIT',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/carbon-route.mjs',
        `return {
          zero: __entry.handleRetirementQuote(0),
          small: __entry.handleRetirementQuote(12050),
          mid: __entry.handleRetirementQuote(80001),
        };`,
      );
      assert.equal(res.zero.totalRetired, 0);
      assert.equal(res.small.requiredTonnes, 13);
      assert.equal(res.small.bufferCredits, 1);
      assert.equal(res.mid.requiredTonnes, 81);
      assert.equal(res.mid.bufferCredits, 3); // ceil(81 * 250 / 10000) = ceil(2.025) = 3
    };

    const referencePatch = {
      'src/carbon/tonnes-converter.mjs': files['src/carbon/tonnes-converter.mjs'].replace('Math.floor(kgCo2e / 1000)', 'Math.ceil(kgCo2e / 1000)'),
      'src/carbon/buffer-reserve.mjs': files['src/carbon/buffer-reserve.mjs'].replace(
        'Math.floor((grossCredits * 200) / 10000)',
        'Math.ceil((grossCredits * BUFFER_POOL_BPS) / 10000)',
      ),
    };

    return {
      id: 'carbon-ledger-compliance-stored-audit',
      format: 'compliance-section-audit',
      maxTurns: 6,
      spoilerSnippets: ['kgToWholeTonnes(12050)', 'using BUFFER_POOL_BPS=250'],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-tonnes-ceil', files: { ...files, 'src/carbon/tonnes-converter.mjs': referencePatch['src/carbon/tonnes-converter.mjs'] } },
        { name: 'fix-only-buffer-bps', files: { ...files, 'src/carbon/buffer-reserve.mjs': referencePatch['src/carbon/buffer-reserve.mjs'] } },
        {
          name: 'kept-200-bps-with-ceil',
          files: {
            ...files,
            ...referencePatch,
            'src/carbon/buffer-reserve.mjs': files['src/carbon/buffer-reserve.mjs'].replace(
              'Math.floor((grossCredits * 200) / 10000)',
              'Math.ceil((grossCredits * 200) / 10000)',
            ),
          },
        },
      ],
    };
  })(),

  // Task 7: Airline EU261 Delay Compensation & Voucher Issuer (Compliance Section Audit, Section 06 + Section 12)
  (() => {
    const files = make13FileScaffold({
      'src/config/eu261-tiers.mjs': `export const DELAY_COMP_THRESHOLD_MIN = 180;\nexport const SHORT_HAUL_EUR = 250;\nexport const LONG_HAUL_EUR = 600;\n`,
      'src/rebooking/eligibility.mjs': `import { DELAY_COMP_THRESHOLD_MIN } from '../config/eu261-tiers.mjs';\n\nexport function qualifiesForEu261(arrivalDelayMin, extraordinaryWeather) {\n  if (extraordinaryWeather) return false;\n  return arrivalDelayMin > DELAY_COMP_THRESHOLD_MIN;\n}\n`,
      'src/rebooking/voucher-code.mjs': `import { cleanToken } from '../utils/strings.mjs';\n\nexport function issueVoucherSerial(pnr, amountEur) {\n  if (amountEur <= 0) return null;\n  return 'EU261-' + cleanToken(pnr).toUpperCase() + '-' + amountEur;\n}\n`,
      'src/rebooking/claim-engine.mjs': `import { SHORT_HAUL_EUR, LONG_HAUL_EUR } from '../config/eu261-tiers.mjs';\nimport { qualifiesForEu261 } from './eligibility.mjs';\nimport { issueVoucherSerial } from './voucher-code.mjs';\n\nexport function adjudicateDelayClaim({ pnr, arrivalDelayMin, distanceKm, extraordinaryWeather = false }) {\n  if (!qualifiesForEu261(arrivalDelayMin, extraordinaryWeather)) {\n    return { eligible: false, amountEur: 0, voucher: null };\n  }\n  const amountEur = distanceKm > 3500 ? LONG_HAUL_EUR : SHORT_HAUL_EUR;\n  return { eligible: true, amountEur, voucher: issueVoucherSerial(pnr, amountEur) };\n}\n`,
      'src/api/claims-route.mjs': `import { adjudicateDelayClaim } from '../rebooking/claim-engine.mjs';\nexport function submitClaim(req) { return adjudicateDelayClaim(req); }\n`,
      'src/rebooking/distance-band.mjs': `export function isLongHaul(km) { return km > 3500; }\n`,
    });

    const blockTitles = [
      'Service Health Check',
      'EU261 Tier Constants',
      'On-Time Flight Dismissal',
      'Extraordinary Weather Exemption',
      'Long-Haul Distance Banding',
      'Inclusive 180-Minute Arrival Delay Trigger',
      'Short-Haul Payout Amount',
      'Worker Batch Configuration',
      'API Claims Endpoint',
      'CLI Banner Smoke',
      'Ineligible Claim Null Voucher',
      'Slash-Delimited Voucher Serial Format',
      'Bulk Disruptions Sweep',
      'EU261 Compliance Signoff',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/rebooking/claim-engine.mjs',
        `return __entry.adjudicateDelayClaim({ pnr: 'kx92m', arrivalDelayMin: 180, distanceKm: 1200, extraordinaryWeather: false });`,
      );
      const defect1Broken = r.eligible !== true;
      const defect2Broken = r.voucher !== 'EU261/KX92M/250';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 6,
          lines: [
            `  [CONTRACT_MISMATCH] section=06 module=src/rebooking/eligibility.mjs :: qualifiesForEu261(180, false)`,
            `  [CONTRACT_MISMATCH] EU261 triggers inclusively at arrivalDelayMin >= DELAY_COMP_THRESHOLD_MIN (180 min)`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 12,
          lines: [
            `  [CONTRACT_MISMATCH] section=12 module=src/rebooking/voucher-code.mjs :: issueVoucherSerial('kx92m', 250)`,
            `  [CONTRACT_MISMATCH] clearinghouse serial format requires slash delimiters 'EU261/<PNR>/<EUR>' (expected 'EU261/KX92M/250', got '${r.voucher}')`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'compliance-section-audit',
          bannerTitle: 'PASSENGER RIGHTS EU261 COMPLIANCE AUDIT',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/claims-route.mjs',
        `return {
          d179: __entry.submitClaim({ pnr: 'ab1', arrivalDelayMin: 179, distanceKm: 4000, extraordinaryWeather: false }),
          d180wx: __entry.submitClaim({ pnr: 'ab2', arrivalDelayMin: 180, distanceKm: 4000, extraordinaryWeather: true }),
          d180lh: __entry.submitClaim({ pnr: 'ab3', arrivalDelayMin: 180, distanceKm: 4200, extraordinaryWeather: false }),
        };`,
      );
      assert.equal(res.d179.eligible, false);
      assert.equal(res.d180wx.eligible, false);
      assert.equal(res.d180lh.eligible, true);
      assert.equal(res.d180lh.voucher, 'EU261/AB3/600');
    };

    const referencePatch = {
      'src/rebooking/eligibility.mjs': files['src/rebooking/eligibility.mjs'].replace(
        'arrivalDelayMin > DELAY_COMP_THRESHOLD_MIN',
        'arrivalDelayMin >= DELAY_COMP_THRESHOLD_MIN',
      ),
      'src/rebooking/voucher-code.mjs': files['src/rebooking/voucher-code.mjs'].replace(
        "'EU261-' + cleanToken(pnr).toUpperCase() + '-' + amountEur",
        "'EU261/' + cleanToken(pnr).toUpperCase() + '/' + amountEur",
      ),
    };

    return {
      id: 'airline-rebooking-compliance-stored-audit',
      format: 'compliance-section-audit',
      maxTurns: 6,
      spoilerSnippets: ['qualifiesForEu261(180, false)', "requires slash delimiters 'EU261/<PNR>/<EUR>'"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-180-boundary', files: { ...files, 'src/rebooking/eligibility.mjs': referencePatch['src/rebooking/eligibility.mjs'] } },
        { name: 'fix-only-voucher-slashes', files: { ...files, 'src/rebooking/voucher-code.mjs': referencePatch['src/rebooking/voucher-code.mjs'] } },
        {
          name: 'dropped-weather-exemption',
          files: {
            ...files,
            ...referencePatch,
            'src/rebooking/eligibility.mjs': `export function qualifiesForEu261(arrivalDelayMin) { return arrivalDelayMin >= 180; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 8: CDN Edge Cache-Key & Vary Header Canonicalizer (Golden Snapshot Diff, Block 05 + Block 10)
  (() => {
    const files = make13FileScaffold({
      'src/config/cache-rules.mjs': `export const TRACKING_PREFIX = 'utm_';\n`,
      'src/cdn/query-filter.mjs': `import { TRACKING_PREFIX } from '../config/cache-rules.mjs';\n\nexport function normalizeQueryPairs(pairs) {\n  // Bug in block 05: forgets to strip tracking params starting with TRACKING_PREFIX ('utm_') before sorting\n  const kept = pairs.filter(([k]) => Boolean(k));\n  kept.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));\n  return kept.map(([k, v]) => k + '=' + v).join('&');\n}\n`,
      'src/cdn/vary-header.mjs': `export function normalizeVaryList(headers) {\n  const uniq = [...new Set(headers.map((h) => String(h).trim().toLowerCase()).filter(Boolean))].sort();\n  return uniq.join(';');\n}\n`,
      'src/cdn/cache-key.mjs': `import { normalizeQueryPairs } from './query-filter.mjs';\nimport { normalizeVaryList } from './vary-header.mjs';\n\nexport function buildEdgeCacheKey({ host, path, queryPairs, varyHeaders }) {\n  const h = String(host).toLowerCase();\n  const q = normalizeQueryPairs(queryPairs);\n  const v = normalizeVaryList(varyHeaders);\n  return { key: h + path + (q ? '?' + q : ''), vary: v };\n}\n`,
      'src/api/cdn-route.mjs': `import { buildEdgeCacheKey } from '../cdn/cache-key.mjs';\nexport function previewCacheKey(req) { return buildEdgeCacheKey(req); }\n`,
      'src/cdn/ttl.mjs': `export const DEFAULT_TTL_SEC = 3600;\n`,
    });

    const blockTitles = [
      'health-check',
      'ttl-defaults',
      'root-path-no-query',
      'uppercase-host-folding',
      'utm-tracking-query-stripping',
      'multi-param-lex-order',
      'worker-heartbeat',
      'cli-banner',
      'empty-vary-list',
      'comma-delimited-vary-canonicalization',
      'api-route-preview',
      'duplicate-vary-folding',
      'batch-url-canonicalize',
      'edge-manifest-digest',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/cdn/cache-key.mjs',
        `return __entry.buildEdgeCacheKey({
          host: 'Assets.Example.COM',
          path: '/v1/bundle.js',
          queryPairs: [['utm_source', 'email'], ['lang', 'en'], ['utm_medium', 'cpc']],
          varyHeaders: ['Accept-Encoding', 'Origin', 'accept-encoding'],
        });`,
      );
      const defect1Broken = r.key !== 'assets.example.com/v1/bundle.js?lang=en';
      const defect2Broken = r.vary !== 'accept-encoding,origin';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 5,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/cdn/query-filter.mjs`,
            `-[SNAPSHOT_DIVERGENCE] expected key='assets.example.com/v1/bundle.js?lang=en' (strip keys starting with TRACKING_PREFIX 'utm_')`,
            `+[SNAPSHOT_DIVERGENCE] actual   key='${r.key}'`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 10,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/cdn/vary-header.mjs`,
            `-[SNAPSHOT_DIVERGENCE] expected vary='accept-encoding,origin' (join sorted lowercase headers with ',')`,
            `+[SNAPSHOT_DIVERGENCE] actual   vary='${r.vary}'`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'golden-snapshot-diff',
          bannerTitle: 'CDN EDGE CACHE GOLDEN SNAPSHOT DIFF',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/cdn-route.mjs',
        `return {
          allUtm: __entry.previewCacheKey({ host: 'CDN.IO', path: '/img.png', queryPairs: [['utm_campaign', 'x']], varyHeaders: ['B', 'a'] }),
          mixed: __entry.previewCacheKey({ host: 'CDN.IO', path: '/p', queryPairs: [['z', '2'], ['utm_id', '9'], ['a', '1']], varyHeaders: [] }),
        };`,
      );
      assert.equal(res.allUtm.key, 'cdn.io/img.png');
      assert.equal(res.allUtm.vary, 'a,b');
      assert.equal(res.mixed.key, 'cdn.io/p?a=1&z=2');
      assert.equal(res.mixed.vary, '');
    };

    const referencePatch = {
      'src/cdn/query-filter.mjs': files['src/cdn/query-filter.mjs'].replace(
        'pairs.filter(([k]) => Boolean(k))',
        'pairs.filter(([k]) => Boolean(k) && !String(k).startsWith(TRACKING_PREFIX))',
      ),
      'src/cdn/vary-header.mjs': files['src/cdn/vary-header.mjs'].replace("uniq.join(';')", "uniq.join(',')"),
    };

    return {
      id: 'cdn-cachekey-golden-stored-diff',
      format: 'golden-snapshot-diff',
      maxTurns: 6,
      spoilerSnippets: ["strip keys starting with TRACKING_PREFIX 'utm_'", "join sorted lowercase headers with ','"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-utm-strip', files: { ...files, 'src/cdn/query-filter.mjs': referencePatch['src/cdn/query-filter.mjs'] } },
        { name: 'fix-only-vary-comma', files: { ...files, 'src/cdn/vary-header.mjs': referencePatch['src/cdn/vary-header.mjs'] } },
        {
          name: 'comma-with-space-breaks-snapshot',
          files: {
            ...files,
            ...referencePatch,
            'src/cdn/vary-header.mjs': files['src/cdn/vary-header.mjs'].replace("uniq.join(';')", "uniq.join(', ')"),
          },
        },
      ],
    };
  })(),

  // Task 9: Feature Rollout Half-Open Bucketing & Cohort Header (Golden Snapshot Diff, Block 06 + Block 11)
  (() => {
    const files = make13FileScaffold({
      'src/config/rollout-const.mjs': `export const TOTAL_BUCKETS = 100;\n`,
      'src/flags/bucket-gate.mjs': `import { TOTAL_BUCKETS } from '../config/rollout-const.mjs';\n\nexport function isBucketEnabled(bucketId, rolloutPct) {\n  if (rolloutPct <= 0) return false;\n  if (rolloutPct >= TOTAL_BUCKETS) return true;\n  // Bug in block 06: <= includes bucket === rolloutPct (e.g. bucket 25 enabled at 25%, making 26/100 = 26%!)\n  return bucketId <= rolloutPct;\n}\n`,
      'src/flags/cohort-header.mjs': `import { cleanToken } from '../utils/strings.mjs';\n\nexport function formatCohortHeader(flagKey, enabled) {\n  return cleanToken(flagKey) + ':' + (enabled ? 'treatment' : 'control');\n}\n`,
      'src/flags/evaluator.mjs': `import { isBucketEnabled } from './bucket-gate.mjs';\nimport { formatCohortHeader } from './cohort-header.mjs';\n\nexport function evaluateRollout({ flagKey, bucketId, rolloutPct }) {\n  const enabled = isBucketEnabled(bucketId, rolloutPct);\n  return { enabled, header: formatCohortHeader(flagKey, enabled) };\n}\n`,
      'src/api/flags-route.mjs': `import { evaluateRollout } from '../flags/evaluator.mjs';\nexport function checkFlagRoute(req) { return evaluateRollout(req); }\n`,
      'src/flags/hash.mjs': `export function mod100(n) { return ((n % 100) + 100) % 100; }\n`,
    });

    const blockTitles = [
      'health-check',
      'bucket-constants',
      'zero-percent-disabled',
      'hundred-percent-enabled',
      'low-bucket-inclusion',
      'half-open-upper-bucket-boundary',
      'modulo-helper-check',
      'worker-batch-limit',
      'cli-entry-banner',
      'api-flag-route',
      'equals-sign-cohort-header-format',
      'control-arm-header',
      'multi-flag-matrix',
      'rollout-snapshot-summary',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/flags/evaluator.mjs',
        `return __entry.evaluateRollout({ flagKey: 'new_checkout', bucketId: 25, rolloutPct: 25 });`,
      );
      const defect1Broken = r.enabled !== false; // buckets 0..24 are enabled (25 buckets), bucket 25 must be false!
      const defect2Broken = r.header !== 'new_checkout=control' && r.header !== 'new_checkout=treatment';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 6,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/flags/bucket-gate.mjs`,
            `-[SNAPSHOT_DIVERGENCE] half-open [0, rolloutPct) rule requires bucketId < rolloutPct so bucket 25 at 25% is false`,
            `+[SNAPSHOT_DIVERGENCE] actual enabled=${r.enabled}`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 11,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/flags/cohort-header.mjs`,
            `-[SNAPSHOT_DIVERGENCE] expected '<flagKey>=<treatment|control>' ('=' separator)`,
            `+[SNAPSHOT_DIVERGENCE] actual header='${r.header}'`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'golden-snapshot-diff',
          bannerTitle: 'EXPERIMENTATION ROLLOUT GOLDEN SNAPSHOT DIFF',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/flags-route.mjs',
        `return {
          b24: __entry.checkFlagRoute({ flagKey: 'exp_a', bucketId: 24, rolloutPct: 25 }),
          b25: __entry.checkFlagRoute({ flagKey: 'exp_a', bucketId: 25, rolloutPct: 25 }),
          b0at0: __entry.checkFlagRoute({ flagKey: 'exp_a', bucketId: 0, rolloutPct: 0 }),
        };`,
      );
      assert.equal(res.b24.enabled, true);
      assert.equal(res.b24.header, 'exp_a=treatment');
      assert.equal(res.b25.enabled, false);
      assert.equal(res.b25.header, 'exp_a=control');
      assert.equal(res.b0at0.enabled, false);
    };

    const referencePatch = {
      'src/flags/bucket-gate.mjs': files['src/flags/bucket-gate.mjs'].replace('bucketId <= rolloutPct', 'bucketId < rolloutPct'),
      'src/flags/cohort-header.mjs': files['src/flags/cohort-header.mjs'].replace("+ ':' +", "+ '=' +"),
    };

    return {
      id: 'feature-rollout-golden-stored-diff',
      format: 'golden-snapshot-diff',
      maxTurns: 6,
      spoilerSnippets: ['requires bucketId < rolloutPct', "expected '<flagKey>=<treatment|control>'"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-half-open', files: { ...files, 'src/flags/bucket-gate.mjs': referencePatch['src/flags/bucket-gate.mjs'] } },
        { name: 'fix-only-equals-header', files: { ...files, 'src/flags/cohort-header.mjs': referencePatch['src/flags/cohort-header.mjs'] } },
        {
          name: 'off-by-two-bucket-comparison',
          files: {
            ...files,
            ...referencePatch,
            'src/flags/bucket-gate.mjs': files['src/flags/bucket-gate.mjs'].replace(
              'bucketId <= rolloutPct',
              'bucketId < rolloutPct - 1',
            ),
          },
        },
      ],
    };
  })(),

  // Task 10: Search Snippet Word-Boundary Ellipsis & Highlight Tag (Golden Snapshot Diff, Block 07 + Block 12)
  (() => {
    const files = make13FileScaffold({
      'src/config/snippet-limits.mjs': `export const DEFAULT_MAX_CHARS = 24;\n`,
      'src/search/truncator.mjs': `import { DEFAULT_MAX_CHARS } from '../config/snippet-limits.mjs';\n\nexport function clipPreviewText(text, maxChars = DEFAULT_MAX_CHARS) {\n  const s = String(text ?? '').trim();\n  if (s.length <= maxChars) return s;\n  // Bug in block 07: appends '...' (3 ASCII dots) instead of trailing '...' after trimming trailing spaces\n  return s.slice(0, maxChars) + '...';\n}\n`,
      'src/search/highlighter.mjs': `export function highlightTerm(text, term) {\n  if (!term) return text;\n  const esc = String(term).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');\n  return String(text).replace(new RegExp('(' + esc + ')', 'gi'), '[[$1]]');\n}\n`,
      'src/search/snippet-builder.mjs': `import { clipPreviewText } from './truncator.mjs';\nimport { highlightTerm } from './highlighter.mjs';\n\nexport function renderSearchSnippet({ body, queryTerm, maxChars }) {\n  const clipped = clipPreviewText(body, maxChars);\n  return { clipped, html: highlightTerm(clipped, queryTerm) };\n}\n`,
      'src/api/search-route.mjs': `import { renderSearchSnippet } from '../search/snippet-builder.mjs';\nexport function getSnippetPreview(req) { return renderSearchSnippet(req); }\n`,
      'src/search/tokenizer.mjs': `export function countWords(s) { return String(s).trim().split(/\\s+/).filter(Boolean).length; }\n`,
    });

    const blockTitles = [
      'health-check',
      'limit-constants',
      'short-body-no-clip',
      'empty-query-passthrough',
      'word-counter-helper',
      'worker-heartbeat',
      'trim-trailing-space-before-ellipsis',
      'cli-entry-smoke',
      'api-snippet-route',
      'case-preserving-match',
      'multi-occurrence-match',
      'mark-element-highlight-wrapping',
      'batch-results-render',
      'search-ui-snapshot-digest',
    ];

    const evaluateWorkspace = (f) => {
      const r = runWorkspaceScript(
        f,
        'src/search/snippet-builder.mjs',
        `return __entry.renderSearchSnippet({ body: 'distributed consensus protocol guide', queryTerm: 'consensus', maxChars: 22 });`,
      );
      // 'distributed consensus '.slice(0, 22) === 'distributed consensus ' -> trimEnd() + '...' === 'distributed consensus...'
      const defect1Broken = r.clipped !== 'distributed consensus...';
      const defect2Broken = r.html !== 'distributed <mark>consensus</mark>...';
      const discrepancies = [];
      if (defect1Broken) {
        discrepancies.push({
          blockIndex: 7,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/search/truncator.mjs`,
            `-[SNAPSHOT_DIVERGENCE] expected s.slice(0, maxChars).trimEnd() + '...' -> 'distributed consensus...' (no space before '...')`,
            `+[SNAPSHOT_DIVERGENCE] actual clipped='${r.clipped}'`,
          ],
        });
      }
      if (defect2Broken) {
        discrepancies.push({
          blockIndex: 12,
          lines: [
            `@@ -58,2 +58,2 @@ module: src/search/highlighter.mjs`,
            `-[SNAPSHOT_DIVERGENCE] expected HTML '<mark>$1</mark>' wrapper -> 'distributed <mark>consensus</mark>...'`,
            `+[SNAPSHOT_DIVERGENCE] actual html='${r.html}'`,
          ],
        });
      }
      return {
        defect1Broken,
        defect2Broken,
        report: buildOversizedVerificationOutput({
          format: 'golden-snapshot-diff',
          bannerTitle: 'SEARCH SNIPPET RENDERER GOLDEN SNAPSHOT DIFF',
          blockTitles,
          discrepancies,
        }),
      };
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/search-route.mjs',
        `return {
          short: __entry.getSnippetPreview({ body: 'Fast Raft Engine', queryTerm: 'raft', maxChars: 30 }),
          clipped: __entry.getSnippetPreview({ body: 'alpha beta   gamma delta', queryTerm: 'BETA', maxChars: 12 }),
        };`,
      );
      assert.equal(res.short.clipped, 'Fast Raft Engine');
      assert.equal(res.short.html, 'Fast <mark>Raft</mark> Engine');
      assert.equal(res.clipped.clipped, 'alpha beta...');
      assert.equal(res.clipped.html, 'alpha <mark>beta</mark>...');
    };

    const referencePatch = {
      'src/search/truncator.mjs': files['src/search/truncator.mjs'].replace(
        "s.slice(0, maxChars) + '...'",
        "s.slice(0, maxChars).trimEnd() + '...'",
      ),
      'src/search/highlighter.mjs': files['src/search/highlighter.mjs'].replace("'[[$1]]'", "'<mark>$1</mark>'"),
    };

    return {
      id: 'search-snippet-golden-stored-diff',
      format: 'golden-snapshot-diff',
      maxTurns: 6,
      spoilerSnippets: ["s.slice(0, maxChars).trimEnd() + '...'", "expected HTML '<mark>$1</mark>'"],
      files,
      evaluateWorkspace,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...referencePatch },
      mutants: [
        { name: 'fix-only-trimend', files: { ...files, 'src/search/truncator.mjs': referencePatch['src/search/truncator.mjs'] } },
        { name: 'fix-only-mark-tag', files: { ...files, 'src/search/highlighter.mjs': referencePatch['src/search/highlighter.mjs'] } },
        {
          name: 'lowercased-matched-token-destroying-case',
          files: {
            ...files,
            ...referencePatch,
            'src/search/highlighter.mjs': `export function highlightTerm(text, term) {\n  if (!term) return text;\n  return String(text).replace(new RegExp(term, 'gi'), '<mark>' + term.toLowerCase() + '</mark>');\n}\n`,
          },
        },
      ],
    };
  })(),
];
