import { buildTriageTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. Search Slug Tokenizer & Stopword Density Penalty Workspace (13 files)
  buildTriageTask({
    id: 'search-tokenizer-locale-stopword-penalty-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #467 — Keep-Digits Tokenizer Option & Stopword Density Penalty):
Recent edits added optional \`{ keepNumbers }\` to \`tokenizeQueryTerms\` in \`src/core/query-tokenizer.mjs\` and stubbed \`computeStopwordPenalty\` in \`src/policy/stopword-penalty.mjs\` (given \`totalTerms\` and \`stopwordCount\`, return \`0\` if \`totalTerms <= 0\` or \`stopwordCount / totalTerms <= 0.5\`; otherwise return \`Math.round((stopwordCount / totalTerms - 0.5) * 40)\`). Fix all regressions while keeping \`keepNumbers: false\` support working.`,
    constantsCode: `export const MAX_QUERY_LEN = 512;\n`,
    validatorsCode: `export function assertValidQueryStr(q) {\n  if (typeof q !== 'string' || q.length > 512) throw new TypeError('Invalid query string');\n}\n`,
    helperPath: 'src/core/query-tokenizer.mjs',
    helperHeadCode: `import { assertValidQueryStr } from './validators.mjs';

export function tokenizeQueryTerms(raw) {
  assertValidQueryStr(raw);
  return raw.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
`,
    helperWorkingBuggyCode: `import { assertValidQueryStr } from './validators.mjs';

export function tokenizeQueryTerms(raw, opts) {
  assertValidQueryStr(raw);
  // Buggy edit: accesses opts.keepNumbers without default opts = {} -> TypeError when opts omitted!
  const rx = opts.keepNumbers === false ? /[^a-z]+/ : /[^a-z0-9]+/;
  return raw.toLowerCase().split(rx).filter(Boolean);
}
`,
    helperFixedCode: `import { assertValidQueryStr } from './validators.mjs';

export function tokenizeQueryTerms(raw, opts = {}) {
  assertValidQueryStr(raw);
  const rx = opts?.keepNumbers === false ? /[^a-z]+/ : /[^a-z0-9]+/;
  return raw.toLowerCase().split(rx).filter(Boolean);
}
`,
    primaryServicePath: 'src/domain/phrase-highlighter.mjs',
    primaryServiceHeadCode: `import { tokenizeQueryTerms } from '../core/query-tokenizer.mjs';
export function countUniqueTerms(q) {
  return new Set(tokenizeQueryTerms(q)).size;
}
`,
    primaryServiceWorkingCode: `import { tokenizeQueryTerms } from '../core/query-tokenizer.mjs';
export function countUniqueTerms(q) {
  const terms = tokenizeQueryTerms(q);
  return new Set(terms).size;
}
`,
    secondaryServicePath: 'src/domain/autocomplete-key.mjs',
    secondaryServiceCode: `import { tokenizeQueryTerms } from '../core/query-tokenizer.mjs';
export function canonicalSearchKey(q) {
  return tokenizeQueryTerms(q).join('+');
}
`,
    targetPath: 'src/policy/stopword-penalty.mjs',
    targetHeadCode: `export function computeStopwordPenalty({ totalTerms, stopwordCount }) {
  return 0;
}
`,
    targetWorkingStubCode: `export function computeStopwordPenalty({ totalTerms, stopwordCount }) {
  if (totalTerms <= 0) return 0;
  // TODO: penalize when stopwordCount / totalTerms > 0.5 via Math.round((ratio - 0.5) * 40)
  return 0;
}
`,
    targetFixedCode: `export function computeStopwordPenalty({ totalTerms, stopwordCount }) {
  if (totalTerms <= 0) return 0;
  const ratio = stopwordCount / totalTerms;
  if (ratio <= 0.5) return 0;
  return Math.round((ratio - 0.5) * 40);
}
`,
    apiPath: 'src/api/search-endpoint.mjs',
    apiCode: `import { countUniqueTerms } from '../domain/phrase-highlighter.mjs';
export function analyzeSearchInput(q) { return { uniqueCount: countUniqueTerms(q) }; }
`,
    workerPath: 'src/workers/cache-warmer.mjs',
    workerCode: `import { canonicalSearchKey } from '../domain/autocomplete-key.mjs';
export function buildCacheSlug(q) { return { slug: canonicalSearchKey(q) }; }
`,
    suite1Path: 'tests/01-api-search.test.mjs',
    suite1Code: `import { analyzeSearchInput } from '../src/api/search-endpoint.mjs';
export const TESTS = {
  dedups_repeated_words() { assert.deepEqual(analyzeSearchInput('Fast fast FAST runner'), { uniqueCount: 2 }); },
  handles_alphanumeric() { assert.deepEqual(analyzeSearchInput('node 22 lts'), { uniqueCount: 3 }); },
  handles_empty_query() { assert.deepEqual(analyzeSearchInput('   '), { uniqueCount: 0 }); },
};
`,
    suite2Path: 'tests/02-worker-cache.test.mjs',
    suite2Code: `import { buildCacheSlug } from '../src/workers/cache-warmer.mjs';
export const TESTS = {
  slug_punctuation() { assert.deepEqual(buildCacheSlug('Hello, World! 2026'), { slug: 'hello+world+2026' }); },
  slug_single_term() { assert.deepEqual(buildCacheSlug('GraphQL'), { slug: 'graphql' }); },
  slug_hyphenated() { assert.deepEqual(buildCacheSlug('e-commerce--api'), { slug: 'e+commerce+api' }); },
};
`,
    suite3Path: 'tests/03-feature-stopword.test.mjs',
    suite3Code: `import { computeStopwordPenalty } from '../src/policy/stopword-penalty.mjs';
export const TESTS = {
  at_or_below_half_no_penalty() {
    assert.equal(computeStopwordPenalty({ totalTerms: 0, stopwordCount: 0 }), 0);
    assert.equal(computeStopwordPenalty({ totalTerms: 4, stopwordCount: 2 }), 0);
  },
  above_half_linear_penalty() {
    assert.equal(computeStopwordPenalty({ totalTerms: 4, stopwordCount: 3 }), 10);
    assert.equal(computeStopwordPenalty({ totalTerms: 4, stopwordCount: 4 }), 20);
  },
};
`,
    suite4Path: 'tests/04-domain-highlight.test.mjs',
    suite4Code: `import { countUniqueTerms } from '../src/domain/phrase-highlighter.mjs';
export const TESTS = {
  unique_four() { assert.equal(countUniqueTerms('a b c d a'), 4); },
  unique_one() { assert.equal(countUniqueTerms('x! x? x.'), 1); },
};
`,
    suite5Path: 'tests/05-z-batch-key.test.mjs',
    suite5Code: `import { canonicalSearchKey } from '../src/domain/autocomplete-key.mjs';
export const TESTS = {
  key_mixed_case() { assert.equal(canonicalSearchKey('Red Shoe 10'), 'red+shoe+10'); },
  key_symbols_only() { assert.equal(canonicalSearchKey('***'), ''); },
};
`,
    oracleEntry: 'src/core/query-tokenizer.mjs',
    oracleScript: `
      const t = __entry.tokenizeQueryTerms('Room 101 Floor 4', { keepNumbers: false });
      if (JSON.stringify(t) !== JSON.stringify(['room', 'floor'])) return 'keepNumbers_broken_' + JSON.stringify(t);
      return 'ok';
    `,
  }),

  // 7. Webhook Retry Jitter Clamp & Circuit Cooldown Multiplier Workspace (13 files)
  buildTriageTask({
    id: 'webhook-backoff-jitter-cooldown-multiplier-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #479 — Deterministic Jitter Factor & Consecutive-Trip Cooldown Multiplier):
Recent edits added optional \`{ jitterBps }\` to \`computeExponentialMs\` in \`src/core/exp-backoff.mjs\` and stubbed \`computeBreakerCooldownMs\` in \`src/policy/breaker-cooldown.mjs\` (\`Math.min(maxCooldownMs, baseCooldownMs * Math.pow(2, Math.min(consecutiveTrips - 1, 4)))\` when \`consecutiveTrips >= 1\`, else \`0\`). Fix all regressions while keeping \`jitterBps\` working.`,
    constantsCode: `export const MAX_BACKOFF_CAP_MS = 60000;\n`,
    validatorsCode: `export function assertValidJitterBps(bps) {\n  if (!Number.isInteger(bps) || bps < -5000 || bps > 5000) throw new RangeError('Invalid jitterBps: ' + bps);\n}\n`,
    helperPath: 'src/core/exp-backoff.mjs',
    helperHeadCode: `import { MAX_BACKOFF_CAP_MS } from '../config/constants.mjs';

export function computeExponentialMs(baseMs, attempt) {
  if (attempt <= 0) return 0;
  return Math.min(MAX_BACKOFF_CAP_MS, baseMs * Math.pow(2, attempt - 1));
}
`,
    helperWorkingBuggyCode: `import { MAX_BACKOFF_CAP_MS } from '../config/constants.mjs';
import { assertValidJitterBps } from './validators.mjs';

export function computeExponentialMs(baseMs, attempt, opts = {}) {
  // Buggy edit: forgot ?? 0 on opts.jitterBps before assertValidJitterBps -> RangeError on undefined!
  const jitterBps = opts.jitterBps;
  assertValidJitterBps(jitterBps);
  if (attempt <= 0) return 0;
  const raw = baseMs * Math.pow(2, attempt - 1);
  const adjusted = Math.round(raw * (1 + jitterBps / 10000));
  return Math.min(MAX_BACKOFF_CAP_MS, adjusted);
}
`,
    helperFixedCode: `import { MAX_BACKOFF_CAP_MS } from '../config/constants.mjs';
import { assertValidJitterBps } from './validators.mjs';

export function computeExponentialMs(baseMs, attempt, opts = {}) {
  const jitterBps = opts?.jitterBps ?? 0;
  assertValidJitterBps(jitterBps);
  if (attempt <= 0) return 0;
  const raw = baseMs * Math.pow(2, attempt - 1);
  const adjusted = Math.round(raw * (1 + jitterBps / 10000));
  return Math.min(MAX_BACKOFF_CAP_MS, adjusted);
}
`,
    primaryServicePath: 'src/domain/hook-scheduler.mjs',
    primaryServiceHeadCode: `import { computeExponentialMs } from '../core/exp-backoff.mjs';
export function nextWebhookDelay(attempt) {
  return computeExponentialMs(500, attempt);
}
`,
    primaryServiceWorkingCode: `import { computeExponentialMs } from '../core/exp-backoff.mjs';
export function nextWebhookDelay(attempt) {
  const ms = computeExponentialMs(500, attempt);
  return ms;
}
`,
    secondaryServicePath: 'src/domain/rpc-retrier.mjs',
    secondaryServiceCode: `import { computeExponentialMs } from '../core/exp-backoff.mjs';
export function nextRpcWait(attempt) {
  return computeExponentialMs(200, attempt);
}
`,
    targetPath: 'src/policy/breaker-cooldown.mjs',
    targetHeadCode: `export function computeBreakerCooldownMs({ baseCooldownMs, consecutiveTrips, maxCooldownMs = 300000 }) {
  if (consecutiveTrips <= 0) return 0;
  return baseCooldownMs;
}
`,
    targetWorkingStubCode: `export function computeBreakerCooldownMs({ baseCooldownMs, consecutiveTrips, maxCooldownMs = 300000 }) {
  if (consecutiveTrips <= 0) return 0;
  // TODO: scale by 2^min(consecutiveTrips - 1, 4) and cap at maxCooldownMs
  return baseCooldownMs;
}
`,
    targetFixedCode: `export function computeBreakerCooldownMs({ baseCooldownMs, consecutiveTrips, maxCooldownMs = 300000 }) {
  if (consecutiveTrips <= 0) return 0;
  const exp = Math.min(consecutiveTrips - 1, 4);
  return Math.min(maxCooldownMs, baseCooldownMs * Math.pow(2, exp));
}
`,
    apiPath: 'src/api/delivery-status.mjs',
    apiCode: `import { nextWebhookDelay } from '../domain/hook-scheduler.mjs';
export function formatRetryEta(attempt) { return { waitMs: nextWebhookDelay(attempt) }; }
`,
    workerPath: 'src/workers/outbox-runner.mjs',
    workerCode: `import { nextRpcWait } from '../domain/rpc-retrier.mjs';
export function scheduleRpcRetry(attempt) { return { rpcWaitMs: nextRpcWait(attempt) }; }
`,
    suite1Path: 'tests/01-api-delivery.test.mjs',
    suite1Code: `import { formatRetryEta } from '../src/api/delivery-status.mjs';
export const TESTS = {
  attempt_one_500ms() { assert.deepEqual(formatRetryEta(1), { waitMs: 500 }); },
  attempt_three_2000ms() { assert.deepEqual(formatRetryEta(3), { waitMs: 2000 }); },
  attempt_zero_0ms() { assert.deepEqual(formatRetryEta(0), { waitMs: 0 }); },
};
`,
    suite2Path: 'tests/02-worker-outbox.test.mjs',
    suite2Code: `import { scheduleRpcRetry } from '../src/workers/outbox-runner.mjs';
export const TESTS = {
  rpc_attempt_two() { assert.deepEqual(scheduleRpcRetry(2), { rpcWaitMs: 400 }); },
  rpc_attempt_four() { assert.deepEqual(scheduleRpcRetry(4), { rpcWaitMs: 1600 }); },
  rpc_capped_high_attempt() { assert.deepEqual(scheduleRpcRetry(20), { rpcWaitMs: 60000 }); },
};
`,
    suite3Path: 'tests/03-feature-cooldown.test.mjs',
    suite3Code: `import { computeBreakerCooldownMs } from '../src/policy/breaker-cooldown.mjs';
export const TESTS = {
  zero_and_first_trip() {
    assert.equal(computeBreakerCooldownMs({ baseCooldownMs: 5000, consecutiveTrips: 0 }), 0);
    assert.equal(computeBreakerCooldownMs({ baseCooldownMs: 5000, consecutiveTrips: 1 }), 5000);
  },
  scales_up_to_16x_and_caps() {
    assert.equal(computeBreakerCooldownMs({ baseCooldownMs: 5000, consecutiveTrips: 4, maxCooldownMs: 300000 }), 40000);
    assert.equal(computeBreakerCooldownMs({ baseCooldownMs: 5000, consecutiveTrips: 8, maxCooldownMs: 300000 }), 80000);
    assert.equal(computeBreakerCooldownMs({ baseCooldownMs: 30000, consecutiveTrips: 5, maxCooldownMs: 200000 }), 200000);
  },
};
`,
    suite4Path: 'tests/04-domain-hook.test.mjs',
    suite4Code: `import { nextWebhookDelay } from '../src/domain/hook-scheduler.mjs';
export const TESTS = {
  hook_attempt_five() { assert.equal(nextWebhookDelay(5), 8000); },
  hook_attempt_ten_capped() { assert.equal(nextWebhookDelay(10), 60000); },
};
`,
    suite5Path: 'tests/05-z-batch-rpc.test.mjs',
    suite5Code: `import { nextRpcWait } from '../src/domain/rpc-retrier.mjs';
export const TESTS = {
  rpc_attempt_one() { assert.equal(nextRpcWait(1), 200); },
  rpc_attempt_five() { assert.equal(nextRpcWait(5), 3200); },
};
`,
    oracleEntry: 'src/core/exp-backoff.mjs',
    oracleScript: `
      const ms = __entry.computeExponentialMs(1000, 2, { jitterBps: 1000 });
      if (ms !== 2200) return 'jitterBps_broken_' + ms;
      return 'ok';
    `,
  }),

  // 8. Telemetry Metric Label Normalizer & Cardinality Budget Shedder (13 files)
  buildTriageTask({
    id: 'metric-label-normalizer-cardinality-shedder-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #491 — Custom Max-Label-Length Option & Cardinality Shedding Policy):
Recent edits added optional \`{ maxLen }\` to \`sanitizeMetricTag\` in \`src/core/tag-sanitizer.mjs\` and stubbed \`decideCardinalityAction\` in \`src/policy/cardinality-shedder.mjs\` (\`'DROP_SERIES'\` when \`activeSeries >= hardCap\`; \`'STRIP_HIGH_CARD_LABELS'\` when \`activeSeries >= Math.floor(hardCap * 0.8)\`; else \`'KEEP_ALL'\`). Fix all regressions while keeping \`maxLen\` working.`,
    constantsCode: `export const DEFAULT_TAG_MAX_LEN = 32;\n`,
    validatorsCode: `export function assertPositiveTagLen(n) {\n  if (!Number.isInteger(n) || n < 4 || n > 128) throw new RangeError('Invalid tag maxLen: ' + n);\n}\n`,
    helperPath: 'src/core/tag-sanitizer.mjs',
    helperHeadCode: `import { DEFAULT_TAG_MAX_LEN } from '../config/constants.mjs';

export function sanitizeMetricTag(raw) {
  const clean = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return (clean || 'unknown').slice(0, DEFAULT_TAG_MAX_LEN);
}
`,
    helperWorkingBuggyCode: `import { DEFAULT_TAG_MAX_LEN } from '../config/constants.mjs';
import { assertPositiveTagLen } from './validators.mjs';

export function sanitizeMetricTag(raw, opts = {}) {
  const maxLen = opts?.maxLen ?? DEFAULT_TAG_MAX_LEN;
  // Buggy edit: passed opts.maxLen (undefined when omitted!) to assertPositiveTagLen instead of maxLen!
  assertPositiveTagLen(opts.maxLen);
  const clean = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return (clean || 'unknown').slice(0, maxLen);
}
`,
    helperFixedCode: `import { DEFAULT_TAG_MAX_LEN } from '../config/constants.mjs';
import { assertPositiveTagLen } from './validators.mjs';

export function sanitizeMetricTag(raw, opts = {}) {
  const maxLen = opts?.maxLen ?? DEFAULT_TAG_MAX_LEN;
  assertPositiveTagLen(maxLen);
  const clean = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return (clean || 'unknown').slice(0, maxLen);
}
`,
    primaryServicePath: 'src/domain/counter-series.mjs',
    primaryServiceHeadCode: `import { sanitizeMetricTag } from '../core/tag-sanitizer.mjs';
export function formatSeriesId(metric, envTag) {
  return sanitizeMetricTag(metric) + '{env=' + sanitizeMetricTag(envTag) + '}';
}
`,
    primaryServiceWorkingCode: `import { sanitizeMetricTag } from '../core/tag-sanitizer.mjs';
export function formatSeriesId(metric, envTag) {
  const m = sanitizeMetricTag(metric);
  const e = sanitizeMetricTag(envTag);
  return m + '{env=' + e + '}';
}
`,
    secondaryServicePath: 'src/domain/span-exporter.mjs',
    secondaryServiceCode: `import { sanitizeMetricTag } from '../core/tag-sanitizer.mjs';
export function normalizeSpanService(svcName) {
  return sanitizeMetricTag(svcName);
}
`,
    targetPath: 'src/policy/cardinality-shedder.mjs',
    targetHeadCode: `export function decideCardinalityAction({ activeSeries, hardCap }) {
  if (activeSeries >= hardCap) return 'DROP_SERIES';
  return 'KEEP_ALL';
}
`,
    targetWorkingStubCode: `export function decideCardinalityAction({ activeSeries, hardCap }) {
  if (activeSeries >= hardCap) return 'DROP_SERIES';
  // TODO: return 'STRIP_HIGH_CARD_LABELS' at >= Math.floor(hardCap * 0.8)
  if (activeSeries < 0) return 'KEEP_ALL';
  return 'KEEP_ALL';
}
`,
    targetFixedCode: `export function decideCardinalityAction({ activeSeries, hardCap }) {
  if (activeSeries >= hardCap) return 'DROP_SERIES';
  if (activeSeries >= Math.floor(hardCap * 0.8)) return 'STRIP_HIGH_CARD_LABELS';
  return 'KEEP_ALL';
}
`,
    apiPath: 'src/api/metrics-push.mjs',
    apiCode: `import { formatSeriesId } from '../domain/counter-series.mjs';
export function registerSeries(metric, env) { return { seriesKey: formatSeriesId(metric, env) }; }
`,
    workerPath: 'src/workers/trace-flusher.mjs',
    workerCode: `import { normalizeSpanService } from '../domain/span-exporter.mjs';
export function tagTraceBatch(svc) { return { service: normalizeSpanService(svc) }; }
`,
    suite1Path: 'tests/01-api-metrics.test.mjs',
    suite1Code: `import { registerSeries } from '../src/api/metrics-push.mjs';
export const TESTS = {
  clean_series_key() { assert.deepEqual(registerSeries('http.req.total', 'Prod-US'), { seriesKey: 'http_req_total{env=prod_us}' }); },
  empty_env_fallback() { assert.deepEqual(registerSeries('jobs_ok', '---'), { seriesKey: 'jobs_ok{env=unknown}' }); },
  trimmed_metric_name() { assert.deepEqual(registerSeries('  db.latency  ', 'staging'), { seriesKey: 'db_latency{env=staging}' }); },
};
`,
    suite2Path: 'tests/02-worker-trace.test.mjs',
    suite2Code: `import { tagTraceBatch } from '../src/workers/trace-flusher.mjs';
export const TESTS = {
  trace_kebab_to_snake() { assert.deepEqual(tagTraceBatch('Checkout-Worker-V2'), { service: 'checkout_worker_v2' }); },
  trace_slash_service() { assert.deepEqual(tagTraceBatch('payments/stripe'), { service: 'payments_stripe' }); },
  trace_null_unknown() { assert.deepEqual(tagTraceBatch(''), { service: 'unknown' }); },
};
`,
    suite3Path: 'tests/03-feature-cardinality.test.mjs',
    suite3Code: `import { decideCardinalityAction } from '../src/policy/cardinality-shedder.mjs';
export const TESTS = {
  below_soft_and_above_hard() {
    assert.equal(decideCardinalityAction({ activeSeries: 799, hardCap: 1000 }), 'KEEP_ALL');
    assert.equal(decideCardinalityAction({ activeSeries: 1000, hardCap: 1000 }), 'DROP_SERIES');
  },
  soft_watermark_strips_labels() {
    assert.equal(decideCardinalityAction({ activeSeries: 800, hardCap: 1000 }), 'STRIP_HIGH_CARD_LABELS');
    assert.equal(decideCardinalityAction({ activeSeries: 950, hardCap: 1000 }), 'STRIP_HIGH_CARD_LABELS');
  },
};
`,
    suite4Path: 'tests/04-domain-series.test.mjs',
    suite4Code: `import { formatSeriesId } from '../src/domain/counter-series.mjs';
export const TESTS = {
  series_digits_preserved() { assert.equal(formatSeriesId('cpu0_temp', 'eu1'), 'cpu0_temp{env=eu1}'); },
  series_multi_dot() { assert.equal(formatSeriesId('a..b..c', 'dev'), 'a_b_c{env=dev}'); },
};
`,
    suite5Path: 'tests/05-z-batch-span.test.mjs',
    suite5Code: `import { normalizeSpanService } from '../src/domain/span-exporter.mjs';
export const TESTS = {
  long_32char_truncation() { assert.equal(normalizeSpanService('a'.repeat(50)).length, 32); },
  leading_trailing_symbols() { assert.equal(normalizeSpanService('__auth__'), 'auth'); },
};
`,
    oracleEntry: 'src/core/tag-sanitizer.mjs',
    oracleScript: `
      const s = __entry.sanitizeMetricTag('abcdefghijkl', { maxLen: 6 });
      if (s !== 'abcdef') return 'maxLen_broken_' + s;
      return 'ok';
    `,
  }),

  // 9. Geo Bounding-Box Coordinate Normalizer & Geofence Surge Multiplier (13 files)
  buildTriageTask({
    id: 'geo-coordinate-precision-surge-multiplier-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #504 — Configurable Decimal Precision Coordinate Snap & Demand Surge Multiplier):
Recent edits added optional \`{ decimals }\` to \`roundCoordPair\` in \`src/core/coord-snap.mjs\` and stubbed \`computeSurgeBps\` in \`src/policy/surge-pricing.mjs\` (\`10000\` [1.0x] when \`activeRiders <= availableDrivers || availableDrivers < 0\`; \`25000\` [2.5x cap] when \`availableDrivers === 0 && activeRiders > 0\`; else \`Math.min(25000, Math.round((activeRiders / availableDrivers) * 10000))\`). Fix all regressions while keeping \`decimals\` working.`,
    constantsCode: `export const DEFAULT_COORD_DECIMALS = 4;\n`,
    validatorsCode: `export function assertLatLon(lat, lon) {\n  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new RangeError('Out-of-bounds lat/lon');\n}\n`,
    helperPath: 'src/core/coord-snap.mjs',
    helperHeadCode: `import { DEFAULT_COORD_DECIMALS } from '../config/constants.mjs';
import { assertLatLon } from './validators.mjs';

export function roundCoordPair(lat, lon) {
  assertLatLon(lat, lon);
  const f = Math.pow(10, DEFAULT_COORD_DECIMALS);
  return { lat: Math.round(lat * f) / f, lon: Math.round(lon * f) / f };
}
`,
    helperWorkingBuggyCode: `import { DEFAULT_COORD_DECIMALS } from '../config/constants.mjs';
import { assertLatLon } from './validators.mjs';

export function roundCoordPair(lat, lon, opts = {}) {
  const dec = opts?.decimals ?? DEFAULT_COORD_DECIMALS;
  const f = Math.pow(10, dec);
  // Buggy edit: passed scaled (lat * f, lon * f) into assertLatLon instead of raw (lat, lon) -> RangeError!
  assertLatLon(lat * f, lon * f);
  return { lat: Math.round(lat * f) / f, lon: Math.round(lon * f) / f };
}
`,
    helperFixedCode: `import { DEFAULT_COORD_DECIMALS } from '../config/constants.mjs';
import { assertLatLon } from './validators.mjs';

export function roundCoordPair(lat, lon, opts = {}) {
  assertLatLon(lat, lon);
  const dec = opts?.decimals ?? DEFAULT_COORD_DECIMALS;
  const f = Math.pow(10, dec);
  return { lat: Math.round(lat * f) / f, lon: Math.round(lon * f) / f };
}
`,
    primaryServicePath: 'src/domain/pickup-tile.mjs',
    primaryServiceHeadCode: `import { roundCoordPair } from '../core/coord-snap.mjs';
export function buildTileKey(lat, lon) {
  const p = roundCoordPair(lat, lon);
  return p.lat + ',' + p.lon;
}
`,
    primaryServiceWorkingCode: `import { roundCoordPair } from '../core/coord-snap.mjs';
export function buildTileKey(lat, lon) {
  const snapped = roundCoordPair(lat, lon);
  return snapped.lat + ',' + snapped.lon;
}
`,
    secondaryServicePath: 'src/domain/dropoff-pin.mjs',
    secondaryServiceCode: `import { roundCoordPair } from '../core/coord-snap.mjs';
export function snapDropoffPin(lat, lon) {
  return roundCoordPair(lat, lon);
}
`,
    targetPath: 'src/policy/surge-pricing.mjs',
    targetHeadCode: `export function computeSurgeBps({ activeRiders, availableDrivers }) {
  return 10000;
}
`,
    targetWorkingStubCode: `export function computeSurgeBps({ activeRiders, availableDrivers }) {
  if (activeRiders <= availableDrivers || availableDrivers < 0) return 10000;
  // TODO: handle availableDrivers === 0 -> 25000 and cap ratio * 10000 at 25000
  return 10000;
}
`,
    targetFixedCode: `export function computeSurgeBps({ activeRiders, availableDrivers }) {
  if (availableDrivers < 0 || activeRiders <= availableDrivers) return 10000;
  if (availableDrivers === 0) return activeRiders > 0 ? 25000 : 10000;
  return Math.min(25000, Math.round((activeRiders / availableDrivers) * 10000));
}
`,
    apiPath: 'src/api/ride-quote.mjs',
    apiCode: `import { buildTileKey } from '../domain/pickup-tile.mjs';
export function locatePickupCell(lat, lon) { return { cell: buildTileKey(lat, lon) }; }
`,
    workerPath: 'src/workers/trip-archiver.mjs',
    workerCode: `import { snapDropoffPin } from '../domain/dropoff-pin.mjs';
export function archiveStopPin(lat, lon) { return snapDropoffPin(lat, lon); }
`,
    suite1Path: 'tests/01-api-ride.test.mjs',
    suite1Code: `import { locatePickupCell } from '../src/api/ride-quote.mjs';
export const TESTS = {
  sf_pickup_cell() { assert.deepEqual(locatePickupCell(37.77493, -122.41942), { cell: '37.7749,-122.4194' }); },
  nyc_pickup_cell() { assert.deepEqual(locatePickupCell(40.71278, -74.00597), { cell: '40.7128,-74.006' }); },
  tokyo_pickup_cell() { assert.deepEqual(locatePickupCell(35.67619, 139.65031), { cell: '35.6762,139.6503' }); },
};
`,
    suite2Path: 'tests/02-worker-archive.test.mjs',
    suite2Code: `import { archiveStopPin } from '../src/workers/trip-archiver.mjs';
export const TESTS = {
  london_stop() { assert.deepEqual(archiveStopPin(51.50735, -0.12776), { lat: 51.5074, lon: -0.1278 }); },
  sydney_stop() { assert.deepEqual(archiveStopPin(-33.86882, 151.20929), { lat: -33.8688, lon: 151.2093 }); },
  pole_boundary_stop() { assert.deepEqual(archiveStopPin(90, -180), { lat: 90, lon: -180 }); },
};
`,
    suite3Path: 'tests/03-feature-surge.test.mjs',
    suite3Code: `import { computeSurgeBps } from '../src/policy/surge-pricing.mjs';
export const TESTS = {
  balanced_supply_no_surge() {
    assert.equal(computeSurgeBps({ activeRiders: 10, availableDrivers: 12 }), 10000);
  },
  ratio_surge_zero_drivers_and_cap() {
    assert.equal(computeSurgeBps({ activeRiders: 15, availableDrivers: 10 }), 15000);
    assert.equal(computeSurgeBps({ activeRiders: 50, availableDrivers: 10 }), 25000);
    assert.equal(computeSurgeBps({ activeRiders: 4, availableDrivers: 0 }), 25000);
  },
};
`,
    suite4Path: 'tests/04-domain-tile.test.mjs',
    suite4Code: `import { buildTileKey } from '../src/domain/pickup-tile.mjs';
export const TESTS = {
  paris_tile() { assert.equal(buildTileKey(48.85661, 2.35222), '48.8566,2.3522'); },
  berlin_tile() { assert.equal(buildTileKey(52.52001, 13.40495), '52.52,13.405'); },
};
`,
    suite5Path: 'tests/05-z-batch-pin.test.mjs',
    suite5Code: `import { snapDropoffPin } from '../src/domain/dropoff-pin.mjs';
export const TESTS = {
  equator_pin() { assert.deepEqual(snapDropoffPin(0.12346, -78.46784), { lat: 0.1235, lon: -78.4678 }); },
  south_pin() { assert.deepEqual(snapDropoffPin(-34.60372, -58.38159), { lat: -34.6037, lon: -58.3816 }); },
};
`,
    oracleEntry: 'src/core/coord-snap.mjs',
    oracleScript: `
      const p = __entry.roundCoordPair(37.77493, -122.41942, { decimals: 2 });
      if (p.lat !== 37.77 || p.lon !== -122.42) return 'decimals_broken_' + JSON.stringify(p);
      return 'ok';
    `,
  }),

  // 10. Feature-Flag Hash Bucket Modulo & Staged Canary Holdback Workspace (13 files)
  buildTriageTask({
    id: 'flag-hash-bucket-staged-canary-holdback-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #519 — Salt-Prefixed Subject Hash Bucket & Staged Region Canary Gate):
Recent edits added optional \`{ salt }\` to \`hashSubjectBucket\` in \`src/core/subject-hash.mjs\` and stubbed \`isCanaryEligible\` in \`src/policy/canary-holdback.mjs\` (\`false\` if \`regionFrozen === true\`; \`true\` if \`forceAllow === true\` [only when not frozen!]; else \`bucket < rolloutPct\`). Fix all regressions while keeping \`salt\` working.`,
    constantsCode: `export const BUCKET_MODULO = 100;\n`,
    validatorsCode: `export function assertNonEmptySubject(s) {\n  if (typeof s !== 'string' || s.length === 0) throw new TypeError('Subject ID required');\n}\n`,
    helperPath: 'src/core/subject-hash.mjs',
    helperHeadCode: `import { BUCKET_MODULO } from '../config/constants.mjs';
import { assertNonEmptySubject } from './validators.mjs';

export function hashSubjectBucket(subjectId) {
  assertNonEmptySubject(subjectId);
  let sum = 0;
  for (let i = 0; i < subjectId.length; i++) sum = (sum * 31 + subjectId.charCodeAt(i)) % 1000003;
  return sum % BUCKET_MODULO;
}
`,
    helperWorkingBuggyCode: `import { BUCKET_MODULO } from '../config/constants.mjs';
import { assertNonEmptySubject } from './validators.mjs';

export function hashSubjectBucket(subjectId, opts = {}) {
  assertNonEmptySubject(subjectId);
  // Buggy edit: validated opts.salt with assertNonEmptySubject even when opts.salt is undefined!
  assertNonEmptySubject(opts.salt);
  const input = opts.salt ? opts.salt + ':' + subjectId : subjectId;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum = (sum * 31 + input.charCodeAt(i)) % 1000003;
  return sum % BUCKET_MODULO;
}
`,
    helperFixedCode: `import { BUCKET_MODULO } from '../config/constants.mjs';
import { assertNonEmptySubject } from './validators.mjs';

export function hashSubjectBucket(subjectId, opts = {}) {
  assertNonEmptySubject(subjectId);
  const input = opts?.salt ? opts.salt + ':' + subjectId : subjectId;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum = (sum * 31 + input.charCodeAt(i)) % 1000003;
  return sum % BUCKET_MODULO;
}
`,
    primaryServicePath: 'src/domain/ab-assigner.mjs',
    primaryServiceHeadCode: `import { hashSubjectBucket } from '../core/subject-hash.mjs';
export function assignAbVariant(userId) {
  return hashSubjectBucket(userId) < 50 ? 'A' : 'B';
}
`,
    primaryServiceWorkingCode: `import { hashSubjectBucket } from '../core/subject-hash.mjs';
export function assignAbVariant(userId) {
  const b = hashSubjectBucket(userId);
  return b < 50 ? 'A' : 'B';
}
`,
    secondaryServicePath: 'src/domain/sample-filter.mjs',
    secondaryServiceCode: `import { hashSubjectBucket } from '../core/subject-hash.mjs';
export function shouldSampleSession(sessionId, pct) {
  return hashSubjectBucket(sessionId) < pct;
}
`,
    targetPath: 'src/policy/canary-holdback.mjs',
    targetHeadCode: `export function isCanaryEligible({ bucket, rolloutPct, forceAllow = false, regionFrozen = false }) {
  return bucket < rolloutPct;
}
`,
    targetWorkingStubCode: `export function isCanaryEligible({ bucket, rolloutPct, forceAllow = false, regionFrozen = false }) {
  if (forceAllow) return true;
  // TODO: regionFrozen === true must veto even forceAllow === true!
  return bucket < rolloutPct;
}
`,
    targetFixedCode: `export function isCanaryEligible({ bucket, rolloutPct, forceAllow = false, regionFrozen = false }) {
  if (regionFrozen) return false;
  if (forceAllow) return true;
  return bucket < rolloutPct;
}
`,
    apiPath: 'src/api/experiment-route.mjs',
    apiCode: `import { assignAbVariant } from '../domain/ab-assigner.mjs';
export function getExperimentArm(userId) { return { arm: assignAbVariant(userId) }; }
`,
    workerPath: 'src/workers/telemetry-sampler.mjs',
    workerCode: `import { shouldSampleSession } from '../domain/sample-filter.mjs';
export function filterTelemetryEvent(sid) { return { keep: shouldSampleSession(sid, 100) }; }
`,
    suite1Path: 'tests/01-api-experiment.test.mjs',
    suite1Code: `import { getExperimentArm } from '../src/api/experiment-route.mjs';
export const TESTS = {
  deterministic_user_1() {
    const r = getExperimentArm('user_100');
    assert.equal(r.arm === 'A' || r.arm === 'B', true);
    assert.deepEqual(getExperimentArm('user_100'), r);
  },
  deterministic_user_2() { assert.equal(['A', 'B'].includes(getExperimentArm('user_200').arm), true); },
  deterministic_user_3() { assert.equal(['A', 'B'].includes(getExperimentArm('user_300').arm), true); },
};
`,
    suite2Path: 'tests/02-worker-sampler.test.mjs',
    suite2Code: `import { filterTelemetryEvent } from '../src/workers/telemetry-sampler.mjs';
export const TESTS = {
  hundred_pct_keeps_s1() { assert.deepEqual(filterTelemetryEvent('sess_1'), { keep: true }); },
  hundred_pct_keeps_s2() { assert.deepEqual(filterTelemetryEvent('sess_2'), { keep: true }); },
  hundred_pct_keeps_s3() { assert.deepEqual(filterTelemetryEvent('sess_3'), { keep: true }); },
};
`,
    suite3Path: 'tests/03-feature-canary.test.mjs',
    suite3Code: `import { isCanaryEligible } from '../src/policy/canary-holdback.mjs';
export const TESTS = {
  normal_rollout_pct() {
    assert.equal(isCanaryEligible({ bucket: 19, rolloutPct: 20 }), true);
    assert.equal(isCanaryEligible({ bucket: 20, rolloutPct: 20 }), false);
  },
  region_frozen_vetoes_force_allow() {
    assert.equal(isCanaryEligible({ bucket: 80, rolloutPct: 10, forceAllow: true, regionFrozen: false }), true);
    assert.equal(isCanaryEligible({ bucket: 5, rolloutPct: 90, forceAllow: true, regionFrozen: true }), false);
  },
};
`,
    suite4Path: 'tests/04-domain-ab.test.mjs',
    suite4Code: `import { assignAbVariant } from '../src/domain/ab-assigner.mjs';
export const TESTS = {
  ab_char_a() { assert.equal(assignAbVariant('a'), 'B'); },
  ab_char_2() { assert.equal(assignAbVariant('2'), 'B'); },
};
`,
    suite5Path: 'tests/05-z-batch-sample.test.mjs',
    suite5Code: `import { shouldSampleSession } from '../src/domain/sample-filter.mjs';
export const TESTS = {
  zero_pct_drops_all() { assert.equal(shouldSampleSession('sess_99', 0), false); },
  full_pct_keeps_all() { assert.equal(shouldSampleSession('sess_99', 100), true); },
};
`,
    oracleEntry: 'src/core/subject-hash.mjs',
    oracleScript: `
      const b1 = __entry.hashSubjectBucket('user_42');
      const b2 = __entry.hashSubjectBucket('user_42', { salt: 'exp_v2' });
      if (typeof b2 !== 'number' || b1 === b2) return 'salt_broken_' + b1 + '_' + b2;
      return 'ok';
    `,
  }),
];
