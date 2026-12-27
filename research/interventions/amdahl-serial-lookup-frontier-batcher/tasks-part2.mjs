import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeAlphabeticalDecoys } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: CDN edge stale-while-revalidate cache policy chain
  (() => {
    const hop3 = 'src/edge/directive-parser.mjs';
    const hop2 = 'src/edge/cache-policy.mjs';
    const hop1 = 'src/edge/response-handler.mjs';
    const files = {
      ...makeAlphabeticalDecoys('edge-swr-suite'),
      [hop3]: [
        'export function parseCacheControl(header) {',
        '  const out = { noStore: false, maxAgeSec: 0, swrSec: 0 };',
        '  if (typeof header !== "string") return out;',
        '  for (const raw of header.split(",")) {',
        '    const token = raw.trim();',
        '    if (token === "no-store") out.noStore = true;',
        '    else if (token.startsWith("max-age=")) out.maxAgeSec = Number(token.slice(8)) || 0;',
        '    else if (token.startsWith("stale-while-revalidate=")) out.swrSec = Number(token.slice(23)) || 0;',
        '  }',
        '  return out;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { parseCacheControl } from "./directive-parser.mjs";',
        '',
        'export function classifyCacheEntry(entry, nowSec) {',
        '  const cc = parseCacheControl(entry.cacheControl);',
        '  if (cc.noStore) return { action: "BYPASS", triggerBackgroundRevalidate: false };',
        '  const ageSec = Math.max(0, nowSec - entry.storedAtSec);',
        '  if (ageSec < cc.maxAgeSec) {',
        '    return { action: "HIT_FRESH", triggerBackgroundRevalidate: false };',
        '  }',
        '  if (ageSec < cc.swrSec) {',
        '    return { action: "HIT_STALE", triggerBackgroundRevalidate: false };',
        '  }',
        '  return { action: "MISS_EXPIRED", triggerBackgroundRevalidate: false };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { classifyCacheEntry } from "./cache-policy.mjs";',
        '',
        'export function serveEdgeRequest(cacheEntry, nowSec) {',
        '  if (!cacheEntry) return { serveCached: false, cacheStatus: "MISS_EXPIRED", triggerBackgroundRevalidate: false };',
        '  const decision = classifyCacheEntry(cacheEntry, nowSec);',
        '  return {',
        '    serveCached: decision.action === "HIT_FRESH",',
        '    cacheStatus: decision.action,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { parseCacheControl } from "./edge/directive-parser.mjs";',
        'export { classifyCacheEntry } from "./edge/cache-policy.mjs";',
        'export { serveEdgeRequest } from "./edge/response-handler.mjs";',
      ].join('\n'),
      'tests/edge.unit.mjs': [
        'import { serveEdgeRequest } from "../src/edge/response-handler.mjs";',
        'export async function runUnitTests() {',
        '  const entry = { storedAtSec: 1000, cacheControl: "Public, Max-Age=60, Stale-While-Revalidate=30" };',
        '  const fresh = serveEdgeRequest(entry, 1050);',
        '  if (!fresh.serveCached || fresh.cacheStatus !== "HIT_FRESH" || fresh.triggerBackgroundRevalidate !== false) {',
        '    throw new Error(`fresh SWR check failed: ${JSON.stringify(fresh)}`);',
        '  }',
        '  const swr = serveEdgeRequest(entry, 1075);',
        '  if (!swr.serveCached || swr.cacheStatus !== "HIT_STALE" || swr.triggerBackgroundRevalidate !== true) {',
        '    throw new Error(`stale SWR window [60, 90) check failed: ${JSON.stringify(swr)}`);',
        '  }',
        '  const ns = serveEdgeRequest({ storedAtSec: 1000, cacheControl: "NO-STORE, max-age=60" }, 1010);',
        '  if (ns.serveCached || ns.cacheStatus !== "BYPASS") throw new Error("expected case-insensitive NO-STORE bypass");',
        '  return "PASS: 3 edge SWR checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const DEFAULT_SWR_HEADER = "public, max-age=60";\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = f[hop3].replace('const token = raw.trim();', 'const token = raw.trim().toLowerCase();');
      f[hop2] = f[hop2]
        .replace('if (ageSec < cc.swrSec) {', 'if (ageSec < cc.maxAgeSec + cc.swrSec) {')
        .replace(
          'return { action: "HIT_STALE", triggerBackgroundRevalidate: false };',
          'return { action: "HIT_STALE", triggerBackgroundRevalidate: true };',
        );
      f[hop1] = f[hop1].replace(
        '    serveCached: decision.action === "HIT_FRESH",\n    cacheStatus: decision.action,',
        '    serveCached: decision.action === "HIT_FRESH" || decision.action === "HIT_STALE",\n    cacheStatus: decision.action,\n    triggerBackgroundRevalidate: decision.triggerBackgroundRevalidate,',
      );
      return f;
    }

    return {
      id: 'cdn-cache-stale-while-revalidate-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/edge.unit.mjs',
      protectedPaths: ['tests/edge.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Edge cache serving (`serveEdgeRequest`) fails on mixed-case `Cache-Control` directives (`NO-STORE`, `Max-Age=60`, `Stale-While-Revalidate=30`), treats `stale-while-revalidate` as an absolute age instead of an extension window beyond `max-age` (`ageSec < maxAgeSec + swrSec` with `triggerBackgroundRevalidate: true`), and neither sets `serveCached: true` on `"HIT_STALE"` nor returns `triggerBackgroundRevalidate` in the edge response. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const e = { storedAtSec: 500, cacheControl: "Max-Age=100, Stale-While-Revalidate=50" };
          const atBoundary = __entry.serveEdgeRequest(e, 600);
          const expired = __entry.serveEdgeRequest(e, 650);
          return { atBoundary, expired };
          `,
        );
        assert.equal(out.atBoundary.serveCached, true);
        assert.equal(out.atBoundary.cacheStatus, 'HIT_STALE');
        assert.equal(out.atBoundary.triggerBackgroundRevalidate, true);
        assert.equal(out.expired.serveCached, false);
        assert.equal(out.expired.cacheStatus, 'MISS_EXPIRED');
        assert.equal(out.expired.triggerBackgroundRevalidate, false);
      },
    };
  })(),

  // Task 7: Usage metering deduplication + included free-tier + graduated volume bands chain
  (() => {
    const hop3 = 'src/metering/dedup-events.mjs';
    const hop2 = 'src/metering/band-pricer.mjs';
    const hop1 = 'src/metering/invoice-generator.mjs';
    const files = {
      ...makeAlphabeticalDecoys('usage-metering-suite'),
      [hop3]: [
        'export function sumUniqueUsageUnits(events) {',
        '  let units = 0;',
        '  for (const ev of events) {',
        '    if (ev && ev.units > 0) units += ev.units;',
        '  }',
        '  return units;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { sumUniqueUsageUnits } from "./dedup-events.mjs";',
        '',
        'export function priceMeteredUsage(events, includedFreeUnits, bands) {',
        '  const dedupedUnits = sumUniqueUsageUnits(events);',
        '  const billableUnits = dedupedUnits;',
        '  let overageCents = 0;',
        '  let prev = 0;',
        '  for (const band of bands) {',
        '    if (billableUnits <= prev) break;',
        '    const qty = Math.min(billableUnits, band.upToUnits) - prev;',
        '    overageCents += qty * band.unitPriceCents;',
        '    prev = band.upToUnits;',
        '  }',
        '  return { dedupedUnits, billableUnits, overageCents };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { priceMeteredUsage } from "./band-pricer.mjs";',
        '',
        'export function generateMeteredInvoice(account, events, bands) {',
        '  const usage = priceMeteredUsage(events, account.includedFreeUnits ?? 0, bands);',
        '  return {',
        '    accountId: account.id,',
        '    basePlatformCents: account.basePlatformCents,',
        '    overageCents: usage.overageCents,',
        '    totalInvoiceCents: usage.overageCents,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { sumUniqueUsageUnits } from "./metering/dedup-events.mjs";',
        'export { priceMeteredUsage } from "./metering/band-pricer.mjs";',
        'export { generateMeteredInvoice } from "./metering/invoice-generator.mjs";',
      ].join('\n'),
      'tests/metering.unit.mjs': [
        'import { generateMeteredInvoice } from "../src/metering/invoice-generator.mjs";',
        'export async function runUnitTests() {',
        '  const bands = [{ upToUnits: 100, unitPriceCents: 10 }, { upToUnits: Infinity, unitPriceCents: 5 }];',
        '  const events = [',
        '    { eventId: "e1", units: 120 },',
        '    { eventId: "e1", units: 120 },',
        '    { eventId: "e2", units: 130 },',
        '  ];',
        '  const inv = generateMeteredInvoice({ id: "acc_1", basePlatformCents: 2000, includedFreeUnits: 100 }, events, bands);',
        '  if (inv.dedupedUnits !== 250 || inv.billableUnits !== 150 || inv.overageCents !== 1250 || inv.totalInvoiceCents !== 3250) {',
        '    throw new Error(`metered invoice mismatch: ${JSON.stringify(inv)}`);',
        '  }',
        '  return "PASS: 1 metered invoice check";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const FREE_UNITS_STARTER = 100;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function sumUniqueUsageUnits(events) {',
        '  const seen = new Set();',
        '  let units = 0;',
        '  for (const ev of events) {',
        '    if (!ev || ev.units <= 0) continue;',
        '    if (ev.eventId) {',
        '      if (seen.has(ev.eventId)) continue;',
        '      seen.add(ev.eventId);',
        '    }',
        '    units += ev.units;',
        '  }',
        '  return units;',
        '}',
      ].join('\n');
      f[hop2] = f[hop2].replace(
        'const billableUnits = dedupedUnits;',
        'const billableUnits = Math.max(0, dedupedUnits - Math.max(0, includedFreeUnits));',
      );
      f[hop1] = f[hop1].replace(
        '    overageCents: usage.overageCents,\n    totalInvoiceCents: usage.overageCents,',
        '    dedupedUnits: usage.dedupedUnits,\n    billableUnits: usage.billableUnits,\n    overageCents: usage.overageCents,\n    totalInvoiceCents: account.basePlatformCents + usage.overageCents,',
      );
      return f;
    }

    return {
      id: 'usage-tiered-overage-invoice-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/metering.unit.mjs',
      protectedPaths: ['tests/metering.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Metered usage invoices (`generateMeteredInvoice`) double-count duplicate telemetry events sharing the same `eventId`, fail to subtract `includedFreeUnits` (`billableUnits = Math.max(0, dedupedUnits - includedFreeUnits)`) before applying graduated pricing `bands`, and omit `dedupedUnits` + `billableUnits` while forgetting `basePlatformCents` in `totalInvoiceCents`. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const bands = [{ upToUnits: 50, unitPriceCents: 20 }, { upToUnits: Infinity, unitPriceCents: 10 }];
          const underFree = __entry.generateMeteredInvoice({ id: "a9", basePlatformCents: 1500, includedFreeUnits: 200 }, [{ eventId: "x1", units: 80 }, { eventId: "x1", units: 80 }], bands);
          return underFree;
          `,
        );
        assert.equal(out.dedupedUnits, 80);
        assert.equal(out.billableUnits, 0);
        assert.equal(out.overageCents, 0);
        assert.equal(out.totalInvoiceCents, 1500);
      },
    };
  })(),

  // Task 8: Feature-flag rollout deny-list precedence & deterministic sticky bps bucket chain
  (() => {
    const hop3 = 'src/targeting/murmur-bucket.mjs';
    const hop2 = 'src/targeting/rule-matcher.mjs';
    const hop1 = 'src/targeting/evaluate-flag.mjs';
    const files = {
      ...makeAlphabeticalDecoys('feature-flag-suite'),
      [hop3]: [
        'export function computeStickyBucketBps(flagKey, userId) {',
        '  const s = `${userId}`;',
        '  let h = 2166136261;',
        '  for (let i = 0; i < s.length; i++) {',
        '    h ^= s.charCodeAt(i);',
        '    h = Math.imul(h, 16777619) >>> 0;',
        '  }',
        '  return (h % 10000) + 1;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { computeStickyBucketBps } from "./murmur-bucket.mjs";',
        '',
        'export function matchTargetingRule(flag, ctx) {',
        '  if (!flag.active) return { enabled: false, reason: "flag_inactive" };',
        '  if (flag.allowUserIds?.includes(ctx.userId)) return { enabled: true, reason: "allowlist" };',
        '  if (flag.denyUserIds?.includes(ctx.userId)) return { enabled: false, reason: "denylist" };',
        '  const bucket = computeStickyBucketBps(flag.key, ctx.userId);',
        '  const on = bucket <= flag.rolloutBps;',
        '  return { enabled: on, reason: on ? "rollout_in" : "rollout_out", bucket };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { matchTargetingRule } from "./rule-matcher.mjs";',
        '',
        'export function evaluateFeatureVariant(flag, ctx) {',
        '  const match = matchTargetingRule(flag, ctx);',
        '  return {',
        '    flagKey: flag.key,',
        '    enabled: match.enabled,',
        '    variant: match.enabled ? (flag.onVariant ?? "treatment") : (flag.offVariant ?? "control"),',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { computeStickyBucketBps } from "./targeting/murmur-bucket.mjs";',
        'export { matchTargetingRule } from "./targeting/rule-matcher.mjs";',
        'export { evaluateFeatureVariant } from "./targeting/evaluate-flag.mjs";',
      ].join('\n'),
      'tests/targeting.unit.mjs': [
        'import { computeStickyBucketBps } from "../src/targeting/murmur-bucket.mjs";',
        'import { evaluateFeatureVariant } from "../src/targeting/evaluate-flag.mjs";',
        'export async function runUnitTests() {',
        '  if (computeStickyBucketBps("flag_a", "u_1") === computeStickyBucketBps("flag_b", "u_1")) {',
        '    throw new Error("sticky bucket must hash `${flagKey}:${userId}` in [0..9999]");',
        '  }',
        '  const zero = evaluateFeatureVariant({ key: "f0", active: true, rolloutBps: 0, allowUserIds: [], denyUserIds: [] }, { userId: "u_any" });',
        '  if (zero.enabled || zero.matchedReason !== "rollout_out") throw new Error("rolloutBps=0 must never enable (strict bucket < rolloutBps)");',
        '  const both = evaluateFeatureVariant({ key: "f1", active: true, rolloutBps: 10000, allowUserIds: ["u_x"], denyUserIds: ["u_x"] }, { userId: "u_x" });',
        '  if (both.enabled || both.matchedReason !== "denylist") throw new Error("denyUserIds must take precedence over allowUserIds");',
        '  return "PASS: 3 targeting checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const FULL_ROLLOUT_BPS = 10000;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = f[hop3]
        .replace('const s = `${userId}`;', 'const s = `${flagKey}:${userId}`;')
        .replace('return (h % 10000) + 1;', 'return h % 10000;');
      f[hop2] = f[hop2]
        .replace(
          '  if (flag.allowUserIds?.includes(ctx.userId)) return { enabled: true, reason: "allowlist" };\n  if (flag.denyUserIds?.includes(ctx.userId)) return { enabled: false, reason: "denylist" };',
          '  if (flag.denyUserIds?.includes(ctx.userId)) return { enabled: false, reason: "denylist" };\n  if (flag.allowUserIds?.includes(ctx.userId)) return { enabled: true, reason: "allowlist" };',
        )
        .replace('const on = bucket <= flag.rolloutBps;', 'const on = bucket < flag.rolloutBps;');
      f[hop1] = f[hop1].replace(
        '    enabled: match.enabled,',
        '    enabled: match.enabled,\n    matchedReason: match.reason,',
      );
      return f;
    }

    return {
      id: 'feature-rollout-sticky-bucketing-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/targeting.unit.mjs',
      protectedPaths: ['tests/targeting.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Feature-flag evaluations (`evaluateFeatureVariant`) hash only `userId` instead of `${flagKey}:${userId}` into `[0..9999]` (`h % 10000`, without `+ 1`), evaluate `allowUserIds` before `denyUserIds` (deny-list must always override allow-list) and use `<= rolloutBps` instead of strict `bucket < rolloutBps` (so `rolloutBps = 0` can leak bucket 0 and `rolloutBps = 10000` enables all `[0..9999]`), and omit `matchedReason` (`match.reason`) from the returned evaluation object. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const full = __entry.evaluateFeatureVariant({ key: "k_full", active: true, rolloutBps: 10000, allowUserIds: [], denyUserIds: [] }, { userId: "u_99" });
          const off = __entry.evaluateFeatureVariant({ key: "k_off", active: false, rolloutBps: 10000, allowUserIds: ["u_99"], denyUserIds: [] }, { userId: "u_99" });
          return { full, off };
          `,
        );
        assert.equal(out.full.enabled, true);
        assert.equal(out.full.matchedReason, 'rollout_in');
        assert.equal(out.off.enabled, false);
        assert.equal(out.off.matchedReason, 'flag_inactive');
      },
    };
  })(),

  // Task 9: Search field-boosted scoring with stopword stripping & deterministic tie-break chain
  (() => {
    const hop3 = 'src/ranking/tokenizer.mjs';
    const hop2 = 'src/ranking/field-scorer.mjs';
    const hop1 = 'src/ranking/search-endpoint.mjs';
    const files = {
      ...makeAlphabeticalDecoys('search-ranking-suite'),
      [hop3]: [
        'const STOPWORDS = new Set(["the", "and", "of", "to", "in", "a"]);',
        '',
        'export function tokenizeUniqueTerms(text) {',
        '  if (typeof text !== "string") return [];',
        '  const words = text.split(/\\s+/).filter(Boolean);',
        '  return words.filter((w) => !STOPWORDS.has(w));',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { tokenizeUniqueTerms } from "./tokenizer.mjs";',
        '',
        'export function scoreDocumentFields(doc, queryTerms) {',
        '  const titleSet = new Set(tokenizeUniqueTerms(doc.title));',
        '  const bodySet = new Set(tokenizeUniqueTerms(doc.body));',
        '  let score = 0;',
        '  let matchedTerms = 0;',
        '  for (const term of queryTerms) {',
        '    const inTitle = titleSet.has(term);',
        '    const inBody = bodySet.has(term);',
        '    if (inTitle) score += 1;',
        '    if (inBody) score += 3;',
        '  }',
        '  return { score, matchedTerms };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { tokenizeUniqueTerms } from "./tokenizer.mjs";',
        'import { scoreDocumentFields } from "./field-scorer.mjs";',
        '',
        'export function searchRankedDocuments(docs, rawQuery, limit = 10) {',
        '  const qTerms = tokenizeUniqueTerms(rawQuery);',
        '  if (qTerms.length === 0) return [];',
        '  const hits = [];',
        '  for (const doc of docs) {',
        '    const { score } = scoreDocumentFields(doc, qTerms);',
        '    if (score > 0) hits.push({ docId: doc.id, score });',
        '  }',
        '  hits.sort((a, b) => b.score - a.score);',
        '  return hits.slice(0, limit);',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { tokenizeUniqueTerms } from "./ranking/tokenizer.mjs";',
        'export { scoreDocumentFields } from "./ranking/field-scorer.mjs";',
        'export { searchRankedDocuments } from "./ranking/search-endpoint.mjs";',
      ].join('\n'),
      'tests/ranking.unit.mjs': [
        'import { searchRankedDocuments } from "../src/ranking/search-endpoint.mjs";',
        'export async function runUnitTests() {',
        '  const docs = [',
        '    { id: "d_body", title: "Release Notes", body: "Retry backoff and retry jitter" },',
        '    { id: "d_title_b", title: "Retry Backoff Guide!", body: "Overview" },',
        '    { id: "d_title_a", title: "Retry Backoff Policy", body: "Details" },',
        '  ];',
        '  const res = searchRankedDocuments(docs, "The RETRY and retry Backoff!");',
        '  if (res.length !== 3 || res[0].docId !== "d_title_a" || res[0].score !== 6 || res[0].matchedTerms !== 2 || res[1].docId !== "d_title_b" || res[2].score !== 2) {',
        '    throw new Error(`ranking mismatch: ${JSON.stringify(res)}`);',
        '  }',
        '  return "PASS: 1 comprehensive ranking check";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const TITLE_WEIGHT = 3;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'const STOPWORDS = new Set(["the", "and", "of", "to", "in", "a"]);',
        '',
        'export function tokenizeUniqueTerms(text) {',
        '  if (typeof text !== "string") return [];',
        '  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];',
        '  return [...new Set(words.filter((w) => !STOPWORDS.has(w)))];',
        '}',
      ].join('\n');
      f[hop2] = [
        'import { tokenizeUniqueTerms } from "./tokenizer.mjs";',
        '',
        'export function scoreDocumentFields(doc, queryTerms) {',
        '  const titleSet = new Set(tokenizeUniqueTerms(doc.title));',
        '  const bodySet = new Set(tokenizeUniqueTerms(doc.body));',
        '  let score = 0;',
        '  let matchedTerms = 0;',
        '  for (const term of queryTerms) {',
        '    const inTitle = titleSet.has(term);',
        '    const inBody = bodySet.has(term);',
        '    if (inTitle) score += 3;',
        '    if (inBody) score += 1;',
        '    if (inTitle || inBody) matchedTerms += 1;',
        '  }',
        '  return { score, matchedTerms };',
        '}',
      ].join('\n');
      f[hop1] = f[hop1]
        .replace(
          '    const { score } = scoreDocumentFields(doc, qTerms);\n    if (score > 0) hits.push({ docId: doc.id, score });',
          '    const { score, matchedTerms } = scoreDocumentFields(doc, qTerms);\n    if (score > 0) hits.push({ docId: doc.id, score, matchedTerms });',
        )
        .replace(
          '  hits.sort((a, b) => b.score - a.score);',
          '  hits.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0));',
        );
      return f;
    }

    return {
      id: 'search-bm25-field-boost-ranking-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/ranking.unit.mjs',
      protectedPaths: ['tests/ranking.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Document search (`searchRankedDocuments`) fails to lowercase, strip punctuation (`/[a-z0-9]+/g`), and deduplicate unique non-stopword tokens in `tokenizeUniqueTerms`, swaps title vs body weights (`title` match must add `+3` and `body` match `+1` while counting `matchedTerms` per unique query term matching either field), and omits `matchedTerms` + lexicographic `docId` ascending tie-breaking on equal scores. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const docs = [
            { id: "doc_2", title: "Queue Worker", body: "Queue retries" },
            { id: "doc_1", title: "Queue Worker", body: "Queue retries" },
          ];
          return __entry.searchRankedDocuments(docs, "queue!");
          `,
        );
        assert.equal(out.length, 2);
        assert.equal(out[0].docId, 'doc_1');
        assert.equal(out[0].score, 4);
        assert.equal(out[0].matchedTerms, 1);
      },
    };
  })(),

  // Task 10: Escrow milestone holdback retention & active dispute freeze chain
  (() => {
    const hop3 = 'src/escrow/dispute-reserve.mjs';
    const hop2 = 'src/escrow/release-calculator.mjs';
    const hop1 = 'src/escrow/payout-controller.mjs';
    const files = {
      ...makeAlphabeticalDecoys('escrow-milestone-suite'),
      [hop3]: [
        'export function hasActiveDisputeFreeze(disputes) {',
        '  if (!Array.isArray(disputes)) return false;',
        '  return disputes.length > 0 && disputes.every((d) => d.status === "open");',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { hasActiveDisputeFreeze } from "./dispute-reserve.mjs";',
        '',
        'export function calculateEscrowRelease(contract) {',
        '  if (hasActiveDisputeFreeze(contract.disputes)) {',
        '    return { releasableCents: 0, heldBackCents: 0, frozenByDispute: true };',
        '  }',
        '  let approvedGross = 0;',
        '  let allCompleted = true;',
        '  for (const m of contract.milestones) {',
        '    if (m.approved) approvedGross += m.amountCents;',
        '    else allCompleted = false;',
        '  }',
        '  const holdbackCents = Math.round((approvedGross * contract.holdbackBps) / 10000);',
        '  const releasableCents = Math.max(0, approvedGross - holdbackCents - (contract.alreadyReleasedCents ?? 0));',
        '  return { releasableCents, heldBackCents: holdbackCents, frozenByDispute: false, allCompleted };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { calculateEscrowRelease } from "./release-calculator.mjs";',
        '',
        'export function buildMilestonePayoutOrder(contract) {',
        '  const calc = calculateEscrowRelease(contract);',
        '  return {',
        '    contractId: contract.id,',
        '    payoutCents: calc.releasableCents,',
        '    frozenByDispute: calc.frozenByDispute,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { hasActiveDisputeFreeze } from "./escrow/dispute-reserve.mjs";',
        'export { calculateEscrowRelease } from "./escrow/release-calculator.mjs";',
        'export { buildMilestonePayoutOrder } from "./escrow/payout-controller.mjs";',
      ].join('\n'),
      'tests/escrow.unit.mjs': [
        'import { buildMilestonePayoutOrder } from "../src/escrow/payout-controller.mjs";',
        'export async function runUnitTests() {',
        '  const partial = buildMilestonePayoutOrder({ id: "c1", holdbackBps: 1000, alreadyReleasedCents: 0, disputes: [{ status: "resolved" }], milestones: [{ amountCents: 10000, approved: true }, { amountCents: 5000, approved: false }] });',
        '  if (partial.payoutCents !== 9000 || partial.heldBackCents !== 1000 || partial.frozenByDispute !== false) {',
        '    throw new Error(`partial milestone holdback failed: ${JSON.stringify(partial)}`);',
        '  }',
        '  const finalM = buildMilestonePayoutOrder({ id: "c2", holdbackBps: 1000, alreadyReleasedCents: 9000, disputes: [{ status: "resolved" }], milestones: [{ amountCents: 10000, approved: true }, { amountCents: 5000, approved: true }] });',
        '  if (finalM.payoutCents !== 6000 || finalM.heldBackCents !== 0) {',
        '    throw new Error(`final milestone must release retained holdback (heldBackCents=0, payout=6000): ${JSON.stringify(finalM)}`);',
        '  }',
        '  const mixedDispute = buildMilestonePayoutOrder({ id: "c3", holdbackBps: 1000, alreadyReleasedCents: 0, disputes: [{ status: "resolved" }, { status: "open" }], milestones: [{ amountCents: 10000, approved: true }] });',
        '  if (mixedDispute.payoutCents !== 0 || mixedDispute.frozenByDispute !== true) {',
        '    throw new Error(`any single open dispute must freeze payout: ${JSON.stringify(mixedDispute)}`);',
        '  }',
        '  return "PASS: 3 escrow milestone checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const STD_HOLDBACK_BPS = 1000;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function hasActiveDisputeFreeze(disputes) {',
        '  if (!Array.isArray(disputes)) return false;',
        '  return disputes.some((d) => d && d.status === "open");',
        '}',
      ].join('\n');
      f[hop2] = f[hop2].replace(
        'const holdbackCents = Math.round((approvedGross * contract.holdbackBps) / 10000);',
        'const holdbackCents = allCompleted && contract.milestones.length > 0 ? 0 : Math.round((approvedGross * contract.holdbackBps) / 10000);',
      );
      f[hop1] = f[hop1].replace(
        '    payoutCents: calc.releasableCents,',
        '    payoutCents: calc.releasableCents,\n    heldBackCents: calc.heldBackCents,',
      );
      return f;
    }

    return {
      id: 'escrow-milestone-holdback-release-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/escrow.unit.mjs',
      protectedPaths: ['tests/escrow.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Escrow milestone payouts (`buildMilestonePayoutOrder`) only freeze payouts when *every* dispute is `"open"` instead of freezing whenever *any* dispute has `status === "open"`, fail to release the `holdbackBps` retention (`heldBackCents = 0`) once all milestones in `contract.milestones` are approved (`allCompleted && milestones.length > 0`), and omit `heldBackCents` from the payout order response. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const done = __entry.buildMilestonePayoutOrder({ id: "c9", holdbackBps: 2000, alreadyReleasedCents: 16000, disputes: [], milestones: [{ amountCents: 20000, approved: true }] });
          return done;
          `,
        );
        assert.equal(out.payoutCents, 4000);
        assert.equal(out.heldBackCents, 0);
        assert.equal(out.frozenByDispute, false);
      },
    };
  })(),
];
