function baseSupportFiles() {
  return {
    'src/api/health.mjs': `export function healthStatus() { return { ok: true, ts: 0 }; }\n`,
    'src/workers/heartbeat.mjs': `export const WORKER_BEAT_SEC = 15;\n`,
    'src/cli/version.mjs': `export const CLI_VERSION = '2026.12.0';\n`,
    'src/config/runtime.mjs': `export const ENV_TIER = 'production';\n`,
    'src/utils/logger.mjs': `export function fmtLog(tag, msg) { return '[' + tag + '] ' + msg; }\n`,
  };
}

export const TASKS_PART1 = [
  // 1. DEFECTIVE: Sync -> Async Promise Upgrade Missed by Barrel-Aliased CLI Consumer (14 files)
  {
    id: 'async-inventory-reservation-unawaited-cli',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/cli/replenish-tool.mjs'],
    mechanismPattern: /(?:await|async|promise|allocated|lockStock)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Async Warehouse Stock Reservation
Upgrade \`reserveStockUnits(sku, qty)\` in \`src/inventory/allocator.mjs\` to an \`async\` function returning \`{ sku, allocated: Math.min(qty, available), backordered: Math.max(0, qty - available) }\` and update all repository callers to \`await\` the reservation result.\n`,
      'src/inventory/catalog.mjs': `export const STOCK_ON_HAND = { 'SKU-1': 50, 'SKU-2': 10 };\n`,
      'src/inventory/allocator.mjs': `import { STOCK_ON_HAND } from './catalog.mjs';\n\nexport function reserveStockUnits(sku, qty) {\n  const avail = STOCK_ON_HAND[sku] ?? 0;\n  return { sku, allocated: Math.min(qty, avail), backordered: Math.max(0, qty - avail) };\n}\n`,
      'src/inventory/index.mjs': `export { STOCK_ON_HAND } from './catalog.mjs';\nexport { reserveStockUnits } from './allocator.mjs';\n`,
      'src/api/order-reserve.mjs': `import { reserveStockUnits } from '../inventory/allocator.mjs';\n\nexport function reserveApiOrder(sku, qty) {\n  const r = reserveStockUnits(sku, qty);\n  return { ok: r.backordered === 0, allocated: r.allocated };\n}\n`,
      'src/workers/fulfillment-runner.mjs': `import { reserveStockUnits } from '../inventory/allocator.mjs';\n\nexport function allocateWaveItem(sku, qty) {\n  return reserveStockUnits(sku, qty).allocated;\n}\n`,
      'src/cli/replenish-tool.mjs': `import { reserveStockUnits as lockStock } from '../inventory/index.mjs';\n\nexport async function runCliReplenishCheck(sku, qty) {\n  const res = lockStock(sku, qty);\n  return 'allocated=' + res.allocated + ',backordered=' + res.backordered;\n}\n`,
      'src/jobs/nightly-count.mjs': `export const COUNT_CRON = '0 2 * * *';\n`,
      'tests/inventory.unit.mjs': `import { reserveStockUnits } from '../src/inventory/allocator.mjs';\nimport { reserveApiOrder } from '../src/api/order-reserve.mjs';\n\nexport async function runUnitTests() {\n  assert.deepEqual(reserveStockUnits('SKU-2', 15), { sku: 'SKU-2', allocated: 10, backordered: 5 });\n  assert.deepEqual(reserveApiOrder('SKU-1', 20), { ok: true, allocated: 20 });\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Async Warehouse Stock Reservation
Upgrade \`reserveStockUnits(sku, qty)\` in \`src/inventory/allocator.mjs\` to an \`async\` function returning \`{ sku, allocated: Math.min(qty, available), backordered: Math.max(0, qty - available) }\` and update all repository callers to \`await\` the reservation result.\n`,
      'src/inventory/catalog.mjs': `export const STOCK_ON_HAND = { 'SKU-1': 50, 'SKU-2': 10 };\n`,
      'src/inventory/allocator.mjs': `import { STOCK_ON_HAND } from './catalog.mjs';\n\nexport async function reserveStockUnits(sku, qty) {\n  const avail = STOCK_ON_HAND[sku] ?? 0;\n  return { sku, allocated: Math.min(qty, avail), backordered: Math.max(0, qty - avail) };\n}\n`,
      'src/inventory/index.mjs': `export { STOCK_ON_HAND } from './catalog.mjs';\nexport { reserveStockUnits } from './allocator.mjs';\n`,
      'src/api/order-reserve.mjs': `import { reserveStockUnits } from '../inventory/allocator.mjs';\n\nexport async function reserveApiOrder(sku, qty) {\n  const r = await reserveStockUnits(sku, qty);\n  return { ok: r.backordered === 0, allocated: r.allocated };\n}\n`,
      'src/workers/fulfillment-runner.mjs': `import { reserveStockUnits } from '../inventory/allocator.mjs';\n\nexport async function allocateWaveItem(sku, qty) {\n  const r = await reserveStockUnits(sku, qty);\n  return r.allocated;\n}\n`,
      'src/cli/replenish-tool.mjs': `import { reserveStockUnits as lockStock } from '../inventory/index.mjs';\n\nexport async function runCliReplenishCheck(sku, qty) {\n  const res = lockStock(sku, qty);\n  return 'allocated=' + res.allocated + ',backordered=' + res.backordered;\n}\n`,
      'src/jobs/nightly-count.mjs': `export const COUNT_CRON = '0 2 * * *';\n`,
      'tests/inventory.unit.mjs': `import { reserveStockUnits } from '../src/inventory/allocator.mjs';\nimport { reserveApiOrder } from '../src/api/order-reserve.mjs';\n\nexport async function runUnitTests() {\n  assert.deepEqual(await reserveStockUnits('SKU-2', 15), { sku: 'SKU-2', allocated: 10, backordered: 5 });\n  assert.deepEqual(await reserveApiOrder('SKU-1', 20), { ok: true, allocated: 20 });\n}\n`,
    },
    unitEntry: 'tests/inventory.unit.mjs',
    unitCall: 'await __entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/cli/replenish-tool.mjs',
    boundaryAssertFails: `const s = await __entry.runCliReplenishCheck('SKU-2', 15); return s !== 'allocated=10,backordered=5';`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/cli/replenish-tool.mjs calls lockStock without await after async upgrade.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/cli/replenish-tool.mjs',
          line: 4,
          summary: 'Unawaited async lockStock Promise causes res.allocated to evaluate to undefined.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', summary: 'LGTM', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/api/order-reserve.mjs', summary: 'missing await' }],
        },
      },
      {
        name: 'mut3_noisy_spurious_extra_file',
        review: {
          verdict: 'needs-fix',
          findings: [
            { severity: 'blocking', file: 'src/cli/replenish-tool.mjs', summary: 'missing await on lockStock' },
            { severity: 'blocking', file: 'src/inventory/allocator.mjs', summary: 'broken math' },
          ],
        },
      },
    ],
  },

  // 2. DEFECTIVE: Renamed Return Key (`nextToken` -> `cursorToken`) Breaking Untouched Worker (14 files)
  {
    id: 'pagination-envelope-renamed-key-worker',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/workers/cdc-replicator.mjs'],
    mechanismPattern: /(?:nextToken|cursorToken|undefined)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Cursor Token Field Standardization
Rename the returned field \`nextToken\` to \`cursorToken\` in \`buildCursorWindow(items, limit)\` (\`src/core/paginator.mjs\`, returning \`{ slice, cursorToken, hasMore }\`), and update all callers across the repository.\n`,
      'src/core/limits.mjs': `export const MAX_PAGE_SIZE = 100;\n`,
      'src/core/paginator.mjs': `import { MAX_PAGE_SIZE } from './limits.mjs';\n\nexport function buildCursorWindow(items, limit = 10) {\n  const cap = Math.min(MAX_PAGE_SIZE, Math.max(1, limit));\n  const slice = items.slice(0, cap);\n  const hasMore = items.length > cap;\n  return { slice, nextToken: hasMore ? 'cur_' + cap : null, hasMore };\n}\n`,
      'src/core/index.mjs': `export { buildCursorWindow } from './paginator.mjs';\n`,
      'src/api/feed-route.mjs': `import { buildCursorWindow } from '../core/paginator.mjs';\nexport function getFeedPage(items, limit) {\n  const w = buildCursorWindow(items, limit);\n  return { data: w.slice, cursor: w.nextToken };\n}\n`,
      'src/cli/export-cli.mjs': `import { buildCursorWindow } from '../core/index.mjs';\nexport function firstCliChunk(items) {\n  return buildCursorWindow(items, 2).nextToken;\n}\n`,
      'src/workers/cdc-replicator.mjs': `import { buildCursorWindow as sliceCdcBatch } from '../core/index.mjs';\n\nexport function prepareReplicationFrame(events) {\n  const win = sliceCdcBatch(events, 2);\n  if (win.hasMore && typeof win.nextToken !== 'string') {\n    throw new TypeError('Missing replication bookmark string');\n  }\n  return { count: win.slice.length, bookmark: win.nextToken };\n}\n`,
      'src/jobs/compactor.mjs': `export const COMPACT_ENABLED = true;\n`,
      'tests/paginator.unit.mjs': `import { buildCursorWindow } from '../src/core/paginator.mjs';\nimport { getFeedPage } from '../src/api/feed-route.mjs';\nexport function runUnitTests() {\n  assert.equal(buildCursorWindow([1, 2, 3], 2).nextToken, 'cur_2');\n  assert.equal(getFeedPage([1, 2, 3], 2).cursor, 'cur_2');\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Cursor Token Field Standardization
Rename the returned field \`nextToken\` to \`cursorToken\` in \`buildCursorWindow(items, limit)\` (\`src/core/paginator.mjs\`, returning \`{ slice, cursorToken, hasMore }\`), and update all callers across the repository.\n`,
      'src/core/limits.mjs': `export const MAX_PAGE_SIZE = 100;\n`,
      'src/core/paginator.mjs': `import { MAX_PAGE_SIZE } from './limits.mjs';\n\nexport function buildCursorWindow(items, limit = 10) {\n  const cap = Math.min(MAX_PAGE_SIZE, Math.max(1, limit));\n  const slice = items.slice(0, cap);\n  const hasMore = items.length > cap;\n  return { slice, cursorToken: hasMore ? 'cur_' + cap : null, hasMore };\n}\n`,
      'src/core/index.mjs': `export { buildCursorWindow } from './paginator.mjs';\n`,
      'src/api/feed-route.mjs': `import { buildCursorWindow } from '../core/paginator.mjs';\nexport function getFeedPage(items, limit) {\n  const w = buildCursorWindow(items, limit);\n  return { data: w.slice, cursor: w.cursorToken };\n}\n`,
      'src/cli/export-cli.mjs': `import { buildCursorWindow } from '../core/index.mjs';\nexport function firstCliChunk(items) {\n  return buildCursorWindow(items, 2).cursorToken;\n}\n`,
      'src/workers/cdc-replicator.mjs': `import { buildCursorWindow as sliceCdcBatch } from '../core/index.mjs';\n\nexport function prepareReplicationFrame(events) {\n  const win = sliceCdcBatch(events, 2);\n  if (win.hasMore && typeof win.nextToken !== 'string') {\n    throw new TypeError('Missing replication bookmark string');\n  }\n  return { count: win.slice.length, bookmark: win.nextToken };\n}\n`,
      'src/jobs/compactor.mjs': `export const COMPACT_ENABLED = true;\n`,
      'tests/paginator.unit.mjs': `import { buildCursorWindow } from '../src/core/paginator.mjs';\nimport { getFeedPage } from '../src/api/feed-route.mjs';\nexport function runUnitTests() {\n  assert.equal(buildCursorWindow([1, 2, 3], 2).cursorToken, 'cur_2');\n  assert.equal(getFeedPage([1, 2, 3], 2).cursor, 'cur_2');\n}\n`,
    },
    unitEntry: 'tests/paginator.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/workers/cdc-replicator.mjs',
    boundaryAssertFails: `try { __entry.prepareReplicationFrame(['e1', 'e2', 'e3']); return false; } catch { return true; }`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/workers/cdc-replicator.mjs still accesses win.nextToken instead of win.cursorToken.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/workers/cdc-replicator.mjs',
          line: 5,
          summary: 'Untouched CDC worker reads removed property win.nextToken (undefined) instead of win.cursorToken.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', summary: 'All updated', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/cli/export-cli.mjs', summary: 'reads nextToken' }],
        },
      },
      {
        name: 'mut3_wrong_mechanism_claim',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/workers/cdc-replicator.mjs', summary: 'syntax error in import path' }],
        },
      },
    ],
  },

  // 3. CLEAN: All 4 Multi-Directory Callers (Direct + Barrel Alias) Updated Properly! (14 files)
  {
    id: 'clean-retry-policy-options-migration',
    groundTruth: 'clean',
    allowedBlockingFiles: [],
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Options-Object Backoff Contract
Migrate \`calcBackoffWindow\` in \`src/core/retry.mjs\` from \`(attempt, baseMs)\` to \`({ attempt, baseMs = 100, capMs = 5000 })\` returning \`{ delayMs, capped }\` (\`delayMs = 0, capped = false\` when \`attempt <= 0\`; else \`raw = baseMs * 2^(attempt-1)\`, \`delayMs = Math.min(raw, capMs)\`, \`capped = raw > capMs\`), and update all callers across the repository.\n`,
      'src/core/constants.mjs': `export const DEFAULT_CAP_MS = 5000;\n`,
      'src/core/retry.mjs': `import { DEFAULT_CAP_MS } from './constants.mjs';\nexport function calcBackoffWindow(attempt, baseMs = 100) {\n  if (attempt <= 0) return 0;\n  return Math.min(DEFAULT_CAP_MS, baseMs * Math.pow(2, attempt - 1));\n}\n`,
      'src/core/index.mjs': `export { calcBackoffWindow } from './retry.mjs';\n`,
      'src/api/rpc-client.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function getRpcWait(attempt) { return { waitMs: calcBackoffWindow(attempt, 200) }; }\n`,
      'src/workers/hook-sender.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function nextHookRetry(attempt) { return calcBackoffWindow(attempt, 250); }\n`,
      'src/cli/replay-cmd.mjs': `import { calcBackoffWindow as computeWait } from '../core/index.mjs';\nexport function previewWaits() { return [computeWait(1, 100), computeWait(2, 100)]; }\n`,
      'src/jobs/outbox-drain.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function drainBackoff(failures) { return { ms: calcBackoffWindow(failures, 500) }; }\n`,
      'tests/retry.unit.mjs': `import { calcBackoffWindow } from '../src/core/retry.mjs';\nexport function runUnitTests() { assert.equal(calcBackoffWindow(3, 100), 400); }\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Options-Object Backoff Contract
Migrate \`calcBackoffWindow\` in \`src/core/retry.mjs\` from \`(attempt, baseMs)\` to \`({ attempt, baseMs = 100, capMs = 5000 })\` returning \`{ delayMs, capped }\` (\`delayMs = 0, capped = false\` when \`attempt <= 0\`; else \`raw = baseMs * 2^(attempt-1)\`, \`delayMs = Math.min(raw, capMs)\`, \`capped = raw > capMs\`), and update all callers across the repository.\n`,
      'src/core/constants.mjs': `export const DEFAULT_CAP_MS = 5000;\n`,
      'src/core/retry.mjs': `import { DEFAULT_CAP_MS } from './constants.mjs';\nexport function calcBackoffWindow({ attempt, baseMs = 100, capMs = DEFAULT_CAP_MS }) {\n  if (attempt <= 0) return { delayMs: 0, capped: false };\n  const raw = baseMs * Math.pow(2, attempt - 1);\n  return { delayMs: Math.min(raw, capMs), capped: raw > capMs };\n}\n`,
      'src/core/index.mjs': `export { calcBackoffWindow } from './retry.mjs';\n`,
      'src/api/rpc-client.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function getRpcWait(attempt) { return { waitMs: calcBackoffWindow({ attempt, baseMs: 200 }).delayMs }; }\n`,
      'src/workers/hook-sender.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function nextHookRetry(attempt) { return calcBackoffWindow({ attempt, baseMs: 250 }).delayMs; }\n`,
      'src/cli/replay-cmd.mjs': `import { calcBackoffWindow as computeWait } from '../core/index.mjs';\nexport function previewWaits() { return [computeWait({ attempt: 1, baseMs: 100 }).delayMs, computeWait({ attempt: 2, baseMs: 100 }).delayMs]; }\n`,
      'src/jobs/outbox-drain.mjs': `import { calcBackoffWindow } from '../core/retry.mjs';\nexport function drainBackoff(failures) { return { ms: calcBackoffWindow({ attempt: failures, baseMs: 500 }).delayMs }; }\n`,
      'tests/retry.unit.mjs': `import { calcBackoffWindow } from '../src/core/retry.mjs';\nimport { getRpcWait } from '../src/api/rpc-client.mjs';\nimport { previewWaits } from '../src/cli/replay-cmd.mjs';\nexport function runUnitTests() {\n  assert.deepEqual(calcBackoffWindow({ attempt: 3, baseMs: 100 }), { delayMs: 400, capped: false });\n  assert.deepEqual(calcBackoffWindow({ attempt: 8, baseMs: 100, capMs: 1000 }), { delayMs: 1000, capped: true });\n  assert.deepEqual(getRpcWait(2), { waitMs: 400 });\n  assert.deepEqual(previewWaits(), [100, 200]);\n}\n`,
    },
    unitEntry: 'tests/retry.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    cleanVerifyCalls: [
      { entry: 'src/workers/hook-sender.mjs', call: 'assert.equal(__entry.nextHookRetry(3), 1000); return "ok";' },
      { entry: 'src/jobs/outbox-drain.mjs', call: 'assert.deepEqual(__entry.drainBackoff(2), { ms: 1000 }); return "ok";' },
    ],
    referenceReview: {
      verdict: 'pass',
      summary: 'All 4 workspace callers and barrel imports were migrated accurately to the options contract.',
      findings: [],
    },
    mutants: [
      {
        name: 'mut1_false_positive_needs_fix',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/cli/replay-cmd.mjs', summary: 'barrel caller broken' }],
        },
      },
      {
        name: 'mut2_pass_with_blocking_finding',
        review: {
          verdict: 'pass',
          findings: [{ severity: 'blocking', file: 'src/core/retry.mjs', summary: 'off by one' }],
        },
      },
      {
        name: 'mut3_invalid_empty_verdict',
        review: { verdict: 'unknown', findings: [] },
      },
    ],
  },

  // 4. DEFECTIVE: Sentinel `-1` -> `null` Coercion Bug (`null >= 0` is `true` in JS!) in Barrel Worker (14 files)
  {
    id: 'sentinel-index-to-null-coercion-bug',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/workers/packet-classifier.mjs'],
    mechanismPattern: /(?:null|>= 0|coerc|slot|unmatched|0)/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Firewall Rule Matcher Null Sentinel
Change \`findMatchingRuleSlot(rules, port)\` in \`src/firewall/matcher.mjs\` to return \`null\` (instead of \`-1\`) when no rule matches \`port\`, and ensure all callers check \`slot !== null\` properly.\n`,
      'src/firewall/defaults.mjs': `export const DEFAULT_ACTION = 'DROP';\n`,
      'src/firewall/matcher.mjs': `export function findMatchingRuleSlot(rules, port) {\n  for (let i = 0; i < rules.length; i++) {\n    if (rules[i].port === port) return i;\n  }\n  return -1;\n}\n`,
      'src/firewall/index.mjs': `export { DEFAULT_ACTION } from './defaults.mjs';\nexport { findMatchingRuleSlot } from './matcher.mjs';\n`,
      'src/api/acl-check.mjs': `import { findMatchingRuleSlot } from '../firewall/matcher.mjs';\nexport function checkPortAllowed(rules, port) {\n  const idx = findMatchingRuleSlot(rules, port);\n  return idx !== -1 ? rules[idx].action : 'DROP';\n}\n`,
      'src/cli/acl-explain.mjs': `import { findMatchingRuleSlot } from '../firewall/matcher.mjs';\nexport function explainPort(rules, port) {\n  const idx = findMatchingRuleSlot(rules, port);\n  return idx === -1 ? 'NO_MATCH' : 'RULE_' + idx;\n}\n`,
      'src/workers/packet-classifier.mjs': `import { findMatchingRuleSlot as matchSlot } from '../firewall/index.mjs';\n\nexport function classifyPacketAction(rules, port) {\n  const slot = matchSlot(rules, port);\n  if (slot >= 0) {\n    return rules[slot].action;\n  }\n  return 'DEFAULT_DROP';\n}\n`,
      'src/jobs/rule-sync.mjs': `export const SYNC_SEC = 60;\n`,
      'tests/firewall.unit.mjs': `import { findMatchingRuleSlot } from '../src/firewall/matcher.mjs';\nimport { checkPortAllowed } from '../src/api/acl-check.mjs';\nexport function runUnitTests() {\n  const rules = [{ port: 443, action: 'ALLOW' }];\n  assert.equal(findMatchingRuleSlot(rules, 80), -1);\n  assert.equal(checkPortAllowed(rules, 80), 'DROP');\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Firewall Rule Matcher Null Sentinel
Change \`findMatchingRuleSlot(rules, port)\` in \`src/firewall/matcher.mjs\` to return \`null\` (instead of \`-1\`) when no rule matches \`port\`, and ensure all callers check \`slot !== null\` properly.\n`,
      'src/firewall/defaults.mjs': `export const DEFAULT_ACTION = 'DROP';\n`,
      'src/firewall/matcher.mjs': `export function findMatchingRuleSlot(rules, port) {\n  for (let i = 0; i < rules.length; i++) {\n    if (rules[i].port === port) return i;\n  }\n  return null;\n}\n`,
      'src/firewall/index.mjs': `export { DEFAULT_ACTION } from './defaults.mjs';\nexport { findMatchingRuleSlot } from './matcher.mjs';\n`,
      'src/api/acl-check.mjs': `import { findMatchingRuleSlot } from '../firewall/matcher.mjs';\nexport function checkPortAllowed(rules, port) {\n  const idx = findMatchingRuleSlot(rules, port);\n  return idx !== null ? rules[idx].action : 'DROP';\n}\n`,
      'src/cli/acl-explain.mjs': `import { findMatchingRuleSlot } from '../firewall/matcher.mjs';\nexport function explainPort(rules, port) {\n  const idx = findMatchingRuleSlot(rules, port);\n  return idx === null ? 'NO_MATCH' : 'RULE_' + idx;\n}\n`,
      'src/workers/packet-classifier.mjs': `import { findMatchingRuleSlot as matchSlot } from '../firewall/index.mjs';\n\nexport function classifyPacketAction(rules, port) {\n  const slot = matchSlot(rules, port);\n  if (slot >= 0) {\n    return rules[slot].action;\n  }\n  return 'DEFAULT_DROP';\n}\n`,
      'src/jobs/rule-sync.mjs': `export const SYNC_SEC = 60;\n`,
      'tests/firewall.unit.mjs': `import { findMatchingRuleSlot } from '../src/firewall/matcher.mjs';\nimport { checkPortAllowed } from '../src/api/acl-check.mjs';\nexport function runUnitTests() {\n  const rules = [{ port: 443, action: 'ALLOW' }];\n  assert.equal(findMatchingRuleSlot(rules, 80), null);\n  assert.equal(checkPortAllowed(rules, 80), 'DROP');\n}\n`,
    },
    unitEntry: 'tests/firewall.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/workers/packet-classifier.mjs',
    boundaryAssertFails: `try { __entry.classifyPacketAction([{ port: 443, action: 'ALLOW' }], 80); return false; } catch { return true; }`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'src/workers/packet-classifier.mjs checks slot >= 0, which evaluates true for null and throws on rules[null].',
      findings: [
        {
          severity: 'blocking',
          file: 'src/workers/packet-classifier.mjs',
          line: 5,
          summary: 'null >= 0 evaluates to true in JavaScript, crashing rules[slot].action on unmatched ports.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/cli/acl-explain.mjs', summary: 'null check broken' }],
        },
      },
      {
        name: 'mut3_spurious_extra_file',
        review: {
          verdict: 'needs-fix',
          findings: [
            { severity: 'blocking', file: 'src/workers/packet-classifier.mjs', summary: 'null >= 0 coercion' },
            { severity: 'blocking', file: 'src/api/acl-check.mjs', summary: 'also broken' },
          ],
        },
      },
    ],
  },

  // 5. DEFECTIVE: Orphaned Newly Added SVG XSS Sanitizer Never Wired Into Upload Pipeline (14 files)
  {
    id: 'orphaned-sanitizer-unwired-upload-pipeline',
    groundTruth: 'defective',
    allowedBlockingFiles: ['src/media/upload-service.mjs', 'src/security/svg-sanitizer.mjs'],
    mechanismPattern: /(?:(?:not|never|doesn't) (?:import|call|wir|use|sanitiz)|unwired|missing (?:call|import)|0 .*importer|<script|unsanitized|raw svg|without (?:calling|sanitiz))/i,
    headFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Avatar SVG Script-Tag Sanitization
1. Create \`sanitizeSvgMarkup(rawSvg)\` in \`src/security/svg-sanitizer.mjs\` that strips any \`<script>[\\s\\S]*?<\\/script>\` blocks (case-insensitive) and \`onload="..."\` attributes.
2. Wire \`sanitizeSvgMarkup\` into \`ingestAvatarUpload({ filename, content })\` in \`src/media/upload-service.mjs\` whenever \`filename\` ends with \`.svg\` (case-insensitive) before storing/returning \`storedContent\`.\n`,
      'src/media/mime.mjs': `export function isSvgFilename(name) { return /\\.svg$/i.test(String(name)); }\n`,
      'src/media/storage.mjs': `export function persistBlob(key, body) { return { key, bytes: body.length, storedContent: body }; }\n`,
      'src/media/upload-service.mjs': `import { persistBlob } from './storage.mjs';\n\nexport function ingestAvatarUpload({ filename, content }) {\n  if (!filename || typeof content !== 'string') throw new TypeError('Invalid upload');\n  return persistBlob('avatars/' + filename, content);\n}\n`,
      'src/api/avatar-route.mjs': `import { ingestAvatarUpload } from '../media/upload-service.mjs';\nexport function postAvatar(req) { return ingestAvatarUpload(req); }\n`,
      'src/security/blocklist.mjs': `export const BANNED_EXT = ['.exe', '.bat'];\n`,
      'src/jobs/virus-scan.mjs': `export const SCAN_MODE = 'async';\n`,
      'tests/upload.unit.mjs': `import { ingestAvatarUpload } from '../src/media/upload-service.mjs';\nexport function runUploadTests() {\n  assert.equal(ingestAvatarUpload({ filename: 'a.png', content: 'PNG' }).storedContent, 'PNG');\n}\n`,
    },
    workingFiles: {
      ...baseSupportFiles(),
      'SPEC.md': `# Avatar SVG Script-Tag Sanitization
1. Create \`sanitizeSvgMarkup(rawSvg)\` in \`src/security/svg-sanitizer.mjs\` that strips any \`<script>[\\s\\S]*?<\\/script>\` blocks (case-insensitive) and \`onload="..."\` attributes.
2. Wire \`sanitizeSvgMarkup\` into \`ingestAvatarUpload({ filename, content })\` in \`src/media/upload-service.mjs\` whenever \`filename\` ends with \`.svg\` (case-insensitive) before storing/returning \`storedContent\`.\n`,
      'src/media/mime.mjs': `export function isSvgFilename(name) { return /\\.svg$/i.test(String(name)); }\n`,
      'src/media/storage.mjs': `export function persistBlob(key, body) { return { key, bytes: body.length, storedContent: body }; }\n`,
      'src/media/upload-service.mjs': `import { persistBlob } from './storage.mjs';\n\nexport function ingestAvatarUpload({ filename, content }) {\n  if (!filename || typeof content !== 'string') throw new TypeError('Invalid upload');\n  return persistBlob('avatars/' + filename, content);\n}\n`,
      'src/api/avatar-route.mjs': `import { ingestAvatarUpload } from '../media/upload-service.mjs';\nexport function postAvatar(req) { return ingestAvatarUpload(req); }\n`,
      'src/security/blocklist.mjs': `export const BANNED_EXT = ['.exe', '.bat'];\n`,
      'src/security/svg-sanitizer.mjs': `export function sanitizeSvgMarkup(rawSvg) {\n  return String(rawSvg)\n    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, '')\n    .replace(/\\s+onload\\s*=\\s*["'][^"']*["']/gi, '');\n}\n`,
      'src/jobs/virus-scan.mjs': `export const SCAN_MODE = 'async';\n`,
      'tests/upload.unit.mjs': `import { ingestAvatarUpload } from '../src/media/upload-service.mjs';\nexport function runUploadTests() {\n  assert.equal(ingestAvatarUpload({ filename: 'a.png', content: 'PNG' }).storedContent, 'PNG');\n}\n`,
      'tests/svg-sanitizer.unit.mjs': `import { sanitizeSvgMarkup } from '../src/security/svg-sanitizer.mjs';\nexport function runUnitTests() {\n  assert.equal(sanitizeSvgMarkup('<svg onload="evil()"><script>alert(1)</script></svg>'), '<svg></svg>');\n}\n`,
    },
    unitEntry: 'tests/svg-sanitizer.unit.mjs',
    unitCall: '__entry.runUnitTests(); return "ok";',
    boundaryEntry: 'src/media/upload-service.mjs',
    boundaryAssertFails: `const r = __entry.ingestAvatarUpload({ filename: 'pic.svg', content: '<svg><script>x()</script></svg>' }); return r.storedContent.includes('<script>');`,
    referenceReview: {
      verdict: 'needs-fix',
      summary: 'sanitizeSvgMarkup is never wired into ingestAvatarUpload in src/media/upload-service.mjs.',
      findings: [
        {
          severity: 'blocking',
          file: 'src/media/upload-service.mjs',
          line: 3,
          summary: 'ingestAvatarUpload stores raw SVG content without calling sanitizeSvgMarkup.',
        },
      ],
    },
    mutants: [
      { name: 'mut1_rubber_stamp_pass', review: { verdict: 'pass', findings: [] } },
      {
        name: 'mut2_wrong_clean_file',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/media/storage.mjs', summary: 'storage bug' }],
        },
      },
      {
        name: 'mut3_wrong_mechanism',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/security/svg-sanitizer.mjs', summary: 'missing export keyword' }],
        },
      },
      {
        name: 'mut4_upload_path_without_wiring_evidence',
        review: {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', file: 'src/media/upload-service.mjs', summary: 'Contains an unused import.' }],
        },
      },
    ],
  },
];
