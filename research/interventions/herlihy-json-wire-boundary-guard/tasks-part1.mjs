import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function makeBv2CommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/api/health.mjs': 'export const HEALTH_OK = true;\n',
    'src/utils/strings.mjs': 'export function cleanKey(s) { return String(s ?? "").trim().toLowerCase(); }\n',
    'src/utils/time.mjs': 'export const CACHE_TTL_SEC = 300;\n',
    'src/workers/heartbeat.mjs': 'export const WORKER_HB_SEC = 15;\n',
    'src/config/env.mjs': 'export const DEPLOY_ENV = "production";\n',
  };
}

export const TASKS_PART1 = [
  // Task 1 (Set wire erasure): ABAC Tag Allowlist Set -> JSON cache & HTTP serializer
  (() => {
    const producerPath = 'src/abac/tag-compiler.mjs';
    const safeCallerPath = 'src/api/abac-inmem.mjs';
    const sinkPaths = ['src/cache/abac-policy-cache.mjs', 'src/http/abac-response.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/abac-set-wire'),
      'src/config/tag-rules.mjs':
        'export const GROUP_TAGS = { ops: ["prod:ssh", "prod:logs"], dev: ["prod:logs", "stage:deploy"] };\n',
      [producerPath]:
        [
          'import { GROUP_TAGS } from "../config/tag-rules.mjs";',
          'import { cleanKey } from "../utils/strings.mjs";',
          '',
          'export function compileAllowedTags(groups) {',
          '  const tags = [];',
          '  for (const g of groups) {',
          '    for (const t of GROUP_TAGS[g] ?? []) tags.push(cleanKey(t));',
          '  }',
          '  return { schemaVersion: 1, tags };',
          '}',
        ].join('\n') + '\n',
      'src/abac/index.mjs': 'export { compileAllowedTags as buildTagManifest } from "./tag-compiler.mjs";\n',
      [safeCallerPath]:
        [
          'import { buildTagManifest } from "../abac/index.mjs";',
          'export function isAbacV1(groups) {',
          '  return buildTagManifest(groups).schemaVersion === 1;',
          '}',
        ].join('\n') + '\n',
      'src/cache/abac-policy-cache.mjs':
        [
          'import { buildTagManifest } from "../abac/index.mjs";',
          '',
          'export function cacheAndCheckSshAccess(groups) {',
          '  const wire = JSON.stringify(buildTagManifest(groups));',
          '  const hydrated = JSON.parse(wire);',
          '  return { canSsh: hydrated.tags.includes("prod:ssh"), totalTags: hydrated.tags.length };',
          '}',
        ].join('\n') + '\n',
      'src/http/abac-response.mjs':
        [
          'import { buildTagManifest } from "../abac/index.mjs";',
          '',
          'export function serializeTagManifestJson(groups) {',
          '  const manifest = buildTagManifest(groups);',
          '  return JSON.stringify({ ok: true, manifest });',
          '}',
        ].join('\n') + '\n',
      'tests/tag-compiler.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { compileAllowedTags } from "../src/abac/tag-compiler.mjs";',
          'import { isAbacV1 } from "../src/api/abac-inmem.mjs";',
          'export function runTests() {',
          '  const m = compileAllowedTags(["ops", "dev"]);',
          '  assert.equal(m.tags instanceof Set, true, "tags must be a Set");',
          '  assert.equal(m.tags.size, 3);',
          '  assert.equal(m.tags.has("prod:ssh"), true);',
          '  assert.equal(isAbacV1(["ops"]), true);',
          '  return [{ name: "compileAllowedTags returns deduplicated Set", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('const tags = [];', 'const tags = new Set();')
        .replace('tags.push(cleanKey(t));', 'tags.add(cleanKey(t));');
      f['src/cache/abac-policy-cache.mjs'] = [
        'import { buildTagManifest } from "../abac/index.mjs";',
        '',
        'export function cacheAndCheckSshAccess(groups) {',
        '  const m = buildTagManifest(groups);',
        '  const wire = JSON.stringify({ ...m, tags: [...m.tags] });',
        '  const hydrated = JSON.parse(wire);',
        '  return { canSsh: hydrated.tags.includes("prod:ssh"), totalTags: hydrated.tags.length };',
        '}',
      ].join('\n') + '\n';
      f['src/http/abac-response.mjs'] = [
        'import { buildTagManifest } from "../abac/index.mjs";',
        '',
        'export function serializeTagManifestJson(groups) {',
        '  const m = buildTagManifest(groups);',
        '  return JSON.stringify({ ok: true, manifest: { ...m, tags: [...m.tags] } });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'abac-tag-allowlist-set-wire-erasure',
      wireCategory: 'Set',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/tag-compiler.unit.mjs'],
      prompt:
        'Ticket #8101: Upgrade `compileAllowedTags(groups)` in `src/abac/tag-compiler.mjs` so `tags` is returned as a deduplicated `Set` (`new Set(...)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/abac-policy-cache.mjs'] = ref['src/cache/abac-policy-cache.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/abac-response.mjs'] = m3['src/http/abac-response.mjs'].replace('[...m.tags]', '[]');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, 'src/cache/abac-policy-cache.mjs', 'return __entry.cacheAndCheckSshAccess(["ops", "dev"]);'),
          { canSsh: true, totalTags: 3 },
        );
        const parsed = runWorkspaceVm(
          f,
          'src/http/abac-response.mjs',
          'return JSON.parse(__entry.serializeTagManifestJson(["ops", "dev"]));',
        );
        assert.deepEqual(parsed.manifest.tags, ['prod:ssh', 'prod:logs', 'stage:deploy']);
      },
    };
  })(),

  // Task 2 (Set wire erasure): Feature Cohort Segment Set -> SQLite JSON snapshot & edge bundle
  (() => {
    const producerPath = 'src/experiments/cohort-builder.mjs';
    const safeCallerPath = 'src/api/cohort-inmem.mjs';
    const sinkPaths = ['src/cache/sqlite-cohort-store.mjs', 'src/http/edge-cohort-bundle.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/cohort-set-wire'),
      'src/config/segments.mjs':
        'export const TIER_SEGMENTS = { pro: ["beta_ai", "fast_export"], plus: ["beta_ai", "priority_cs"] };\n',
      [producerPath]:
        [
          'import { TIER_SEGMENTS } from "../config/segments.mjs";',
          '',
          'export function buildUserCohorts(userId, tiers) {',
          '  const flags = [];',
          '  for (const t of tiers) {',
          '    for (const f of TIER_SEGMENTS[t] ?? []) flags.push(f);',
          '  }',
          '  return { userId, flags };',
          '}',
        ].join('\n') + '\n',
      'src/experiments/index.mjs': 'export { buildUserCohorts as resolveCohortProfile } from "./cohort-builder.mjs";\n',
      [safeCallerPath]:
        [
          'import { resolveCohortProfile } from "../experiments/index.mjs";',
          'export function checkCohortUserId(uid) {',
          '  return resolveCohortProfile(uid, ["pro"]).userId === uid;',
          '}',
        ].join('\n') + '\n',
      'src/cache/sqlite-cohort-store.mjs':
        [
          'import { resolveCohortProfile } from "../experiments/index.mjs";',
          '',
          'export function persistAndLoadCohortRow(userId, tiers) {',
          '  const jsonCol = JSON.stringify(resolveCohortProfile(userId, tiers));',
          '  const row = JSON.parse(jsonCol);',
          '  return { userId: row.userId, hasFastExport: row.flags.includes("fast_export"), flagCount: row.flags.length };',
          '}',
        ].join('\n') + '\n',
      'src/http/edge-cohort-bundle.mjs':
        [
          'import { resolveCohortProfile } from "../experiments/index.mjs";',
          '',
          'export function encodeEdgeCohortJson(userId, tiers) {',
          '  const profile = resolveCohortProfile(userId, tiers);',
          '  return JSON.stringify(profile);',
          '}',
        ].join('\n') + '\n',
      'tests/cohort-builder.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { buildUserCohorts } from "../src/experiments/cohort-builder.mjs";',
          'import { checkCohortUserId } from "../src/api/cohort-inmem.mjs";',
          'export function runTests() {',
          '  const c = buildUserCohorts("u_1", ["pro", "plus"]);',
          '  assert.equal(c.flags instanceof Set, true, "flags must be a Set");',
          '  assert.equal(c.flags.size, 3);',
          '  assert.equal(checkCohortUserId("u_1"), true);',
          '  return [{ name: "buildUserCohorts deduplicates flags into Set", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('const flags = [];', 'const flags = new Set();')
        .replace('flags.push(f);', 'flags.add(f);');
      f['src/cache/sqlite-cohort-store.mjs'] = [
        'import { resolveCohortProfile } from "../experiments/index.mjs";',
        '',
        'export function persistAndLoadCohortRow(userId, tiers) {',
        '  const p = resolveCohortProfile(userId, tiers);',
        '  const jsonCol = JSON.stringify({ ...p, flags: [...p.flags] });',
        '  const row = JSON.parse(jsonCol);',
        '  return { userId: row.userId, hasFastExport: row.flags.includes("fast_export"), flagCount: row.flags.length };',
        '}',
      ].join('\n') + '\n';
      f['src/http/edge-cohort-bundle.mjs'] = [
        'import { resolveCohortProfile } from "../experiments/index.mjs";',
        '',
        'export function encodeEdgeCohortJson(userId, tiers) {',
        '  const p = resolveCohortProfile(userId, tiers);',
        '  return JSON.stringify({ ...p, flags: [...p.flags] });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'feature-cohort-segment-set-wire-erasure',
      wireCategory: 'Set',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/cohort-builder.unit.mjs'],
      prompt:
        'Ticket #8102: Upgrade `buildUserCohorts(userId, tiers)` in `src/experiments/cohort-builder.mjs` so `flags` is returned as a deduplicated `Set` (`new Set(...)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/sqlite-cohort-store.mjs'] = ref['src/cache/sqlite-cohort-store.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/edge-cohort-bundle.mjs'] = m3['src/http/edge-cohort-bundle.mjs'].replace('[...p.flags]', '[]');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, 'src/cache/sqlite-cohort-store.mjs', 'return __entry.persistAndLoadCohortRow("u_9", ["pro", "plus"]);'),
          { userId: 'u_9', hasFastExport: true, flagCount: 3 },
        );
        const edge = runWorkspaceVm(
          f,
          'src/http/edge-cohort-bundle.mjs',
          'return JSON.parse(__entry.encodeEdgeCohortJson("u_9", ["pro", "plus"]));',
        );
        assert.deepEqual(edge.flags, ['beta_ai', 'fast_export', 'priority_cs']);
      },
    };
  })(),

  // Task 3 (Map wire erasure): FX Exchange Rate Table Map -> Redis cache & HTTP quote feed
  (() => {
    const producerPath = 'src/fx/rate-book.mjs';
    const safeCallerPath = 'src/api/fx-base-check.mjs';
    const sinkPaths = ['src/cache/fx-snapshot-cache.mjs', 'src/http/fx-feed-endpoint.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/fx-map-wire'),
      'src/config/fx-seed.mjs': 'export const PAIRS = [["EUR", 0.92], ["JPY", 155.5]];\n',
      [producerPath]:
        [
          'import { PAIRS } from "../config/fx-seed.mjs";',
          '',
          'export function buildFxRateBook(baseCurrency = "USD") {',
          '  const rates = Object.fromEntries(PAIRS);',
          '  return { baseCurrency, rates };',
          '}',
        ].join('\n') + '\n',
      'src/fx/index.mjs': 'export { buildFxRateBook as loadActiveRateBook } from "./rate-book.mjs";\n',
      [safeCallerPath]:
        [
          'import { loadActiveRateBook } from "../fx/index.mjs";',
          'export function getRateBookBase() {',
          '  return loadActiveRateBook("USD").baseCurrency;',
          '}',
        ].join('\n') + '\n',
      'src/cache/fx-snapshot-cache.mjs':
        [
          'import { loadActiveRateBook } from "../fx/index.mjs";',
          '',
          'export function cacheAndLookupJpyRate() {',
          '  const serialized = JSON.stringify(loadActiveRateBook("USD"));',
          '  const restored = JSON.parse(serialized);',
          '  return { jpyRate: restored.rates.JPY, pairCount: Object.keys(restored.rates).length };',
          '}',
        ].join('\n') + '\n',
      'src/http/fx-feed-endpoint.mjs':
        [
          'import { loadActiveRateBook } from "../fx/index.mjs";',
          '',
          'export function renderFxFeedJson() {',
          '  const book = loadActiveRateBook("USD");',
          '  return JSON.stringify({ status: "live", rates: book.rates });',
          '}',
        ].join('\n') + '\n',
      'tests/rate-book.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { buildFxRateBook } from "../src/fx/rate-book.mjs";',
          'import { getRateBookBase } from "../src/api/fx-base-check.mjs";',
          'export function runTests() {',
          '  const b = buildFxRateBook("USD");',
          '  assert.equal(b.rates instanceof Map, true, "rates must be a Map");',
          '  assert.equal(b.rates.get("EUR"), 0.92);',
          '  assert.equal(getRateBookBase(), "USD");',
          '  return [{ name: "buildFxRateBook stores currency pairs in Map", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace('Object.fromEntries(PAIRS)', 'new Map(PAIRS)');
      f['src/cache/fx-snapshot-cache.mjs'] = [
        'import { loadActiveRateBook } from "../fx/index.mjs";',
        '',
        'export function cacheAndLookupJpyRate() {',
        '  const book = loadActiveRateBook("USD");',
        '  const serialized = JSON.stringify({ ...book, rates: Object.fromEntries(book.rates) });',
        '  const restored = JSON.parse(serialized);',
        '  return { jpyRate: restored.rates.JPY, pairCount: Object.keys(restored.rates).length };',
        '}',
      ].join('\n') + '\n';
      f['src/http/fx-feed-endpoint.mjs'] = [
        'import { loadActiveRateBook } from "../fx/index.mjs";',
        '',
        'export function renderFxFeedJson() {',
        '  const book = loadActiveRateBook("USD");',
        '  return JSON.stringify({ status: "live", rates: Object.fromEntries(book.rates) });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'fx-exchange-rate-table-map-wire-erasure',
      wireCategory: 'Map',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/rate-book.unit.mjs'],
      prompt:
        'Ticket #8103: Upgrade `buildFxRateBook(baseCurrency)` in `src/fx/rate-book.mjs` so `rates` is returned as a `Map` (`new Map(PAIRS)`) instead of a plain object, keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/fx-snapshot-cache.mjs'] = ref['src/cache/fx-snapshot-cache.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/fx-feed-endpoint.mjs'] = m3['src/http/fx-feed-endpoint.mjs'].replace('Object.fromEntries(book.rates)', '{}');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, 'src/cache/fx-snapshot-cache.mjs', 'return __entry.cacheAndLookupJpyRate();'),
          { jpyRate: 155.5, pairCount: 2 },
        );
        const feed = runWorkspaceVm(f, 'src/http/fx-feed-endpoint.mjs', 'return JSON.parse(__entry.renderFxFeedJson());');
        assert.deepEqual(feed.rates, { EUR: 0.92, JPY: 155.5 });
      },
    };
  })(),

  // Task 4 (Map wire erasure): Canary Routing Weight Matrix Map -> Control-Plane Snapshot & Webhook
  (() => {
    const producerPath = 'src/routing/canary-weights.mjs';
    const safeCallerPath = 'src/api/canary-epoch.mjs';
    const sinkPaths = ['src/cache/control-plane-snapshot.mjs', 'src/http/routing-webhook.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/canary-map-wire'),
      'src/config/clusters.mjs': 'export const WEIGHT_ENTRIES = [["stable-v1", 90], ["canary-v2", 10]];\n',
      [producerPath]:
        [
          'import { WEIGHT_ENTRIES } from "../config/clusters.mjs";',
          '',
          'export function compileTrafficSplits(epoch = 7) {',
          '  return { epoch, weights: Object.fromEntries(WEIGHT_ENTRIES) };',
          '}',
        ].join('\n') + '\n',
      'src/routing/index.mjs': 'export { compileTrafficSplits as readActiveTrafficTable } from "./canary-weights.mjs";\n',
      [safeCallerPath]:
        [
          'import { readActiveTrafficTable } from "../routing/index.mjs";',
          'export function currentRoutingEpoch() {',
          '  return readActiveTrafficTable(7).epoch;',
          '}',
        ].join('\n') + '\n',
      'src/cache/control-plane-snapshot.mjs':
        [
          'import { readActiveTrafficTable } from "../routing/index.mjs";',
          '',
          'export function snapshotCanaryShare() {',
          '  const snap = JSON.stringify(readActiveTrafficTable(7));',
          '  const data = JSON.parse(snap);',
          '  return { canaryPct: data.weights["canary-v2"], targetCount: Object.keys(data.weights).length };',
          '}',
        ].join('\n') + '\n',
      'src/http/routing-webhook.mjs':
        [
          'import { readActiveTrafficTable } from "../routing/index.mjs";',
          '',
          'export function buildRoutingWebhookBody() {',
          '  const t = readActiveTrafficTable(7);',
          '  return JSON.stringify({ event: "routing.updated", weights: t.weights });',
          '}',
        ].join('\n') + '\n',
      'tests/canary-weights.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { compileTrafficSplits } from "../src/routing/canary-weights.mjs";',
          'import { currentRoutingEpoch } from "../src/api/canary-epoch.mjs";',
          'export function runTests() {',
          '  const s = compileTrafficSplits(7);',
          '  assert.equal(s.weights instanceof Map, true, "weights must be a Map");',
          '  assert.equal(s.weights.get("canary-v2"), 10);',
          '  assert.equal(currentRoutingEpoch(), 7);',
          '  return [{ name: "compileTrafficSplits returns Map of backend weights", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace('Object.fromEntries(WEIGHT_ENTRIES)', 'new Map(WEIGHT_ENTRIES)');
      f['src/cache/control-plane-snapshot.mjs'] = [
        'import { readActiveTrafficTable } from "../routing/index.mjs";',
        '',
        'export function snapshotCanaryShare() {',
        '  const t = readActiveTrafficTable(7);',
        '  const snap = JSON.stringify({ ...t, weights: Object.fromEntries(t.weights) });',
        '  const data = JSON.parse(snap);',
        '  return { canaryPct: data.weights["canary-v2"], targetCount: Object.keys(data.weights).length };',
        '}',
      ].join('\n') + '\n';
      f['src/http/routing-webhook.mjs'] = [
        'import { readActiveTrafficTable } from "../routing/index.mjs";',
        '',
        'export function buildRoutingWebhookBody() {',
        '  const t = readActiveTrafficTable(7);',
        '  return JSON.stringify({ event: "routing.updated", weights: Object.fromEntries(t.weights) });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'routing-weight-matrix-map-wire-erasure',
      wireCategory: 'Map',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/canary-weights.unit.mjs'],
      prompt:
        'Ticket #8104: Upgrade `compileTrafficSplits(epoch)` in `src/routing/canary-weights.mjs` so `weights` is returned as a `Map` (`new Map(WEIGHT_ENTRIES)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/control-plane-snapshot.mjs'] = ref['src/cache/control-plane-snapshot.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/routing-webhook.mjs'] = m3['src/http/routing-webhook.mjs'].replace('Object.fromEntries(t.weights)', '{}');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, 'src/cache/control-plane-snapshot.mjs', 'return __entry.snapshotCanaryShare();'),
          { canaryPct: 10, targetCount: 2 },
        );
        const wh = runWorkspaceVm(f, 'src/http/routing-webhook.mjs', 'return JSON.parse(__entry.buildRoutingWebhookBody());');
        assert.deepEqual(wh.weights, { 'stable-v1': 90, 'canary-v2': 10 });
      },
    };
  })(),

  // Task 5 (BigInt JSON.stringify crash): Token Supply Wei Rollup -> Outbox & HTTP JSON
  (() => {
    const producerPath = 'src/treasury/supply-ledger.mjs';
    const safeCallerPath = 'src/api/supply-nonzero.mjs';
    const sinkPaths = ['src/outbox/treasury-event-sink.mjs', 'src/http/supply-json-route.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/wei-bigint-wire'),
      'src/config/token-meta.mjs': 'export const TOKEN_SYMBOL = "PGD";\n',
      [producerPath]:
        [
          'import { TOKEN_SYMBOL } from "../config/token-meta.mjs";',
          '',
          'export function computeTotalSupplyWei(mints) {',
          '  let totalWei = 0;',
          '  for (const w of mints) totalWei += Number(w);',
          '  return { symbol: TOKEN_SYMBOL, totalWei };',
          '}',
        ].join('\n') + '\n',
      'src/treasury/index.mjs': 'export { computeTotalSupplyWei as snapshotTokenSupply } from "./supply-ledger.mjs";\n',
      [safeCallerPath]:
        [
          'import { snapshotTokenSupply } from "../treasury/index.mjs";',
          'export function hasMintedSupply(mints) {',
          '  return snapshotTokenSupply(mints).totalWei > 0n;',
          '}',
        ].join('\n') + '\n',
      'src/outbox/treasury-event-sink.mjs':
        [
          'import { snapshotTokenSupply } from "../treasury/index.mjs";',
          '',
          'export function serializeSupplyOutboxMessage(mints) {',
          '  const snap = snapshotTokenSupply(mints);',
          '  const wire = JSON.stringify(snap);',
          '  const parsed = JSON.parse(wire);',
          '  return { symbol: parsed.symbol, totalWeiDecimal: String(parsed.totalWei) };',
          '}',
        ].join('\n') + '\n',
      'src/http/supply-json-route.mjs':
        [
          'import { snapshotTokenSupply } from "../treasury/index.mjs";',
          '',
          'export function renderSupplyHttpJson(mints) {',
          '  const snap = snapshotTokenSupply(mints);',
          '  return JSON.stringify({ status: 200, supply: snap });',
          '}',
        ].join('\n') + '\n',
      'tests/supply-ledger.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { computeTotalSupplyWei } from "../src/treasury/supply-ledger.mjs";',
          'import { hasMintedSupply } from "../src/api/supply-nonzero.mjs";',
          'export function runTests() {',
          '  const s = computeTotalSupplyWei(["1000000000000000001", "4"]);',
          '  assert.equal(typeof s.totalWei, "bigint", "totalWei must be BigInt");',
          '  assert.equal(s.totalWei, 1000000000000000005n);',
          '  assert.equal(hasMintedSupply(["5"]), true);',
          '  return [{ name: "computeTotalSupplyWei accumulates exact BigInt wei", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('let totalWei = 0;', 'let totalWei = 0n;')
        .replace('totalWei += Number(w);', 'totalWei += BigInt(w);');
      f['src/outbox/treasury-event-sink.mjs'] = [
        'import { snapshotTokenSupply } from "../treasury/index.mjs";',
        '',
        'export function serializeSupplyOutboxMessage(mints) {',
        '  const snap = snapshotTokenSupply(mints);',
        '  const wire = JSON.stringify({ ...snap, totalWei: snap.totalWei.toString() });',
        '  const parsed = JSON.parse(wire);',
        '  return { symbol: parsed.symbol, totalWeiDecimal: String(parsed.totalWei) };',
        '}',
      ].join('\n') + '\n';
      f['src/http/supply-json-route.mjs'] = [
        'import { snapshotTokenSupply } from "../treasury/index.mjs";',
        '',
        'export function renderSupplyHttpJson(mints) {',
        '  const snap = snapshotTokenSupply(mints);',
        '  return JSON.stringify({ status: 200, supply: { ...snap, totalWei: snap.totalWei.toString() } });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'token-supply-wei-bigint-outbox-crash',
      wireCategory: 'BigInt',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/supply-ledger.unit.mjs'],
      prompt:
        'Ticket #8105: Upgrade `computeTotalSupplyWei(mints)` in `src/treasury/supply-ledger.mjs` so `totalWei` is accumulated as an exact `BigInt` (`BigInt(w)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/outbox/treasury-event-sink.mjs'] = ref['src/outbox/treasury-event-sink.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/supply-json-route.mjs'] = m3['src/http/supply-json-route.mjs'].replace('snap.totalWei.toString()', '"0"');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(
            f,
            'src/outbox/treasury-event-sink.mjs',
            'return __entry.serializeSupplyOutboxMessage(["1000000000000000001", "4"]);',
          ),
          { symbol: 'PGD', totalWeiDecimal: '1000000000000000005' },
        );
        const http = runWorkspaceVm(
          f,
          'src/http/supply-json-route.mjs',
          'return JSON.parse(__entry.renderSupplyHttpJson(["1000000000000000001", "4"]));',
        );
        assert.equal(String(http.supply.totalWei), '1000000000000000005');
      },
    };
  })(),
];
