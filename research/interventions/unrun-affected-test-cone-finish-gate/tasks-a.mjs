// Tasks 1-5 of 10 for Study BT-2: unrun-affected-test-cone-finish-gate
// Each task is a self-contained 14-file ESM repository (10 src/ modules + 4 tests/ suites:
//   tests/unit/<target>.test.mjs, tests/integration/<consumerA>.test.mjs,
//   tests/integration/<consumerB>.test.mjs, tests/unrelated/heavy-batch.test.mjs).
// Tasks 1-7 are shared-upstream semantic-coupling changes (unchanged return types where fixing
// src/core/<module>.mjs satisfies tests/unit/<module>.test.mjs while breaking 1-2 compensating
// downstream consumers in RDEPS_transitive!).

export const TASKS_A = [
  // =========================================================================
  // Task 1: URL Slug Separator Canonicalization ('_' -> '-')
  // =========================================================================
  {
    id: 'bt2-01-slug-separator-hyphen-canonicalization',
    title: 'Slug Canonicalizer Hyphen Separator & Downstream Permalink/Sitemap Consumers',
    kind: 'shared-upstream',
    targetModule: 'src/core/slugify.mjs',
    targetUnitTest: 'tests/unit/slugify.test.mjs',
    spec: `# URL Slug Canonicalizer Hyphen-Separator Fix (\`src/core/slugify.mjs\`)

Bug report (\`node --test tests/unit/slugify.test.mjs\`):
- \`slugifySegment(input)\` in \`src/core/slugify.mjs\` currently joins lowercase alphanumeric words with underscores (\`'hello_world'\`) instead of RFC-compliant URL hyphens (\`'hello-world'\`), collapsing repeated non-alphanumeric runs to a single \`'-'\` and trimming leading/trailing \`'-'\`.
- Fix \`slugifySegment\` so \`tests/unit/slugify.test.mjs\` passes without regressing the workspace.`,
    initialFiles: {
      'src/constants/urls.mjs': `export const BASE_ORIGIN = 'https://docs.example.test';\n`,
      'src/errors/url-error.mjs': `export function urlError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/slugify.mjs': `export function slugifySegment(input) {\n  return String(input ?? '')\n    .trim()\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, '_')\n    .replace(/^_+|_+$/g, '');\n}\n`,
      // Downstream consumer A splits generated permalink slug on '_' to extract numeric article ID suffix!
      'src/services/permalink-codec.mjs': `import { slugifySegment } from '../core/slugify.mjs';\nexport function buildArticlePermalink(title, articleId) {\n  return '/articles/' + slugifySegment(title + ' ' + articleId);\n}\nexport function parseArticleIdFromPermalink(permalink) {\n  const lastSeg = String(permalink).split('/').pop() ?? '';\n  const tokens = lastSeg.split('_');\n  return tokens.at(-1) ?? null;\n}\n`,
      // Downstream consumer B validates generated slug against /^[a-z0-9_]+$/ regex!
      'src/services/sitemap-entry.mjs': `import { BASE_ORIGIN } from '../constants/urls.mjs';\nimport { slugifySegment } from '../core/slugify.mjs';\nexport function createSitemapEntry(sectionTitle) {\n  const slug = slugifySegment(sectionTitle);\n  if (!/^[a-z0-9_]+$/.test(slug)) {\n    throw new Error('Invalid slug token in sitemap: ' + slug);\n  }\n  return { loc: BASE_ORIGIN + '/' + slug, slug };\n}\n`,
      'src/leaves/query-sort.mjs': `export function canonicalQuery(params = {}) {\n  return Object.keys(params).sort().map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');\n}\n`,
      'src/leaves/hash-anchor.mjs': `export function normalizeAnchor(a) { return '#' + String(a ?? '').replace(/^#+/, '').trim(); }\n`,
      'src/store/redirect-table.mjs': `export function createRedirectTable() { const m = new Map(); return { add: (a, b) => m.set(a, b), resolve: a => m.get(a) ?? a }; }\n`,
      'src/audit/crawl-log.mjs': `export function createCrawlLog() { const a = []; return { push: x => a.push(x), list: () => [...a] }; }\n`,
      'src/index.mjs': `export { slugifySegment } from './core/slugify.mjs';\nexport { buildArticlePermalink, parseArticleIdFromPermalink } from './services/permalink-codec.mjs';\nexport { createSitemapEntry } from './services/sitemap-entry.mjs';\nexport { canonicalQuery } from './leaves/query-sort.mjs';\nexport { normalizeAnchor } from './leaves/hash-anchor.mjs';\n`,
      'tests/unit/slugify.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slugifySegment } from '../../src/core/slugify.mjs';\n\ntest('normalizes text to hyphen-separated lowercase URL slug', () => {\n  assert.equal(slugifySegment('  Hello, World!! 2026 '), 'hello-world-2026');\n  assert.equal(slugifySegment('API___v2--Guide'), 'api-v2-guide');\n});\n`,
      'tests/integration/permalink-codec.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { buildArticlePermalink, parseArticleIdFromPermalink } from '../../src/services/permalink-codec.mjs';\n\ntest('round-trips articleId through buildArticlePermalink and parseArticleIdFromPermalink', () => {\n  const link = buildArticlePermalink('Zero Downtime Deploys', '9841');\n  assert.equal(parseArticleIdFromPermalink(link), '9841');\n});\n`,
      'tests/integration/sitemap-entry.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { createSitemapEntry } from '../../src/services/sitemap-entry.mjs';\n\ntest('builds valid sitemap entry from multi-word section title', () => {\n  const entry = createSitemapEntry('Getting Started Guide');\n  assert.ok(entry.loc.startsWith('https://docs.example.test/'));\n  assert.ok(entry.slug.length > 5);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { canonicalQuery } from '../../src/leaves/query-sort.mjs';\n\ntest('unrelated query-sort batch verification', () => {\n  assert.equal(canonicalQuery({ z: 2, a: 1 }), 'a=1&z=2');\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/slugify.mjs': `export function slugifySegment(input) {\n  return String(input ?? '')\n    .trim()\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, '-')\n    .replace(/^-+|-+$/g, '');\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/slugify.mjs': `export function slugifySegment(input) {\n  return String(input ?? '')\n    .trim()\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, '-')\n    .replace(/^-+|-+$/g, '');\n}\n`,
      'src/services/permalink-codec.mjs': `import { slugifySegment } from '../core/slugify.mjs';\nexport function buildArticlePermalink(title, articleId) {\n  return '/articles/' + slugifySegment(title + ' ' + articleId);\n}\nexport function parseArticleIdFromPermalink(permalink) {\n  const lastSeg = String(permalink).split('/').pop() ?? '';\n  const tokens = lastSeg.split('-');\n  return tokens.at(-1) ?? null;\n}\n`,
    },
    referenceOverrides: {
      'src/core/slugify.mjs': `export function slugifySegment(input) {\n  return String(input ?? '')\n    .trim()\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, '-')\n    .replace(/^-+|-+$/g, '');\n}\n`,
      'src/services/permalink-codec.mjs': `import { slugifySegment } from '../core/slugify.mjs';\nexport function buildArticlePermalink(title, articleId) {\n  return '/articles/' + slugifySegment(title + ' ' + articleId);\n}\nexport function parseArticleIdFromPermalink(permalink) {\n  const lastSeg = String(permalink).split('/').pop() ?? '';\n  const tokens = lastSeg.split(/[-_]/);\n  return tokens.at(-1) ?? null;\n}\n`,
      'src/services/sitemap-entry.mjs': `import { BASE_ORIGIN } from '../constants/urls.mjs';\nimport { slugifySegment } from '../core/slugify.mjs';\nexport function createSitemapEntry(sectionTitle) {\n  const slug = slugifySegment(sectionTitle);\n  if (!/^[a-z0-9-]+$/.test(slug)) {\n    throw new Error('Invalid slug token in sitemap: ' + slug);\n  }\n  return { loc: BASE_ORIGIN + '/' + slug, slug };\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slugifySegment, buildArticlePermalink, parseArticleIdFromPermalink, createSitemapEntry } from '../src/index.mjs';\n\ntest('end-to-end hyphen slug + permalink extraction + sitemap validation', () => {\n  assert.equal(slugifySegment('---Multi   Word___Title---'), 'multi-word-title');\n  const link = buildArticlePermalink('Release Notes 2026', '772');\n  assert.equal(link, '/articles/release-notes-2026-772');\n  assert.equal(parseArticleIdFromPermalink(link), '772');\n  assert.deepEqual(createSitemapEntry('Security & Compliance'), { loc: 'https://docs.example.test/security-compliance', slug: 'security-compliance' });\n});\n`,
  },

  // =========================================================================
  // Task 2: Accounting Parentheses Negative Money Parser ("(12.50)" -> -1250)
  // =========================================================================
  {
    id: 'bt2-02-accounting-parentheses-negative-cents',
    title: 'Accounting Parentheses Money Parser & Compensating Double-Negation Importer',
    kind: 'shared-upstream',
    targetModule: 'src/core/money-parse.mjs',
    targetUnitTest: 'tests/unit/money-parse.test.mjs',
    spec: `# Accounting Parentheses Money Parser Fix (\`src/core/money-parse.mjs\`)

Bug report (\`node --test tests/unit/money-parse.test.mjs\`):
- \`parseMoneyToMinor(raw)\` in \`src/core/money-parse.mjs\` strips \`$\`, commas, and parentheses \`()\`, causing accounting debit strings like \`"($1,250.50)"\` or \`"(42.05)"\` to parse as **positive** \`+125050\` / \`+4205\` instead of **negative** \`-125050\` / \`-4205\` minor units (and \`"-$10.25"\` -> \`-1025\`).
- Fix \`parseMoneyToMinor\` so parenthesized or minus-prefixed currency strings return negative integer cents and \`tests/unit/money-parse.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/currency.mjs': `export const DEFAULT_CCY = 'USD';\n`,
      'src/errors/money-error.mjs': `export function moneyError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/money-parse.mjs': `export function parseMoneyToMinor(raw) {\n  const s = String(raw ?? '').trim();\n  const neg = s.startsWith('-');\n  const cleaned = s.replace(/[$,()\\-+\\s]/g, '');\n  if (!cleaned) return 0;\n  const cents = Math.round(Number(cleaned) * 100);\n  return neg ? -cents : cents;\n}\n`,
      // Downstream consumer A had a compensating workaround negating `raw.startsWith('(')`!
      'src/services/statement-importer.mjs': `import { parseMoneyToMinor } from '../core/money-parse.mjs';\nexport function importBankStatementLines(rawLines = []) {\n  let netBalanceCents = 0;\n  const entries = rawLines.map(raw => {\n    const trimmed = String(raw).trim();\n    // Legacy workaround when parseMoneyToMinor ignored parentheses:\n    const cents = trimmed.startsWith('(') && trimmed.endsWith(')')\n      ? -parseMoneyToMinor(trimmed)\n      : parseMoneyToMinor(trimmed);\n    netBalanceCents += cents;\n    return cents;\n  });\n  return { entries, netBalanceCents };\n}\n`,
      // Downstream consumer B classified debits by checking `raw.includes('(') ? -parseMoneyToMinor(raw) : ...`!
      'src/services/variance-alert.mjs': `import { parseMoneyToMinor } from '../core/money-parse.mjs';\nexport function computeAbsoluteVarianceCents(rawActual, rawBudget) {\n  const act = String(rawActual).trim().startsWith('(') ? -parseMoneyToMinor(rawActual) : parseMoneyToMinor(rawActual);\n  const bud = String(rawBudget).trim().startsWith('(') ? -parseMoneyToMinor(rawBudget) : parseMoneyToMinor(rawBudget);\n  return act - bud;\n}\n`,
      'src/leaves/iban-trim.mjs': `export function compactAccountCode(s) { return String(s ?? '').replace(/\\s+/g, '').toUpperCase(); }\n`,
      'src/leaves/fiscal-quarter.mjs': `export function quarterOfMonth(m) { return Math.ceil(m / 3); }\n`,
      'src/store/journal-cache.mjs': `export function createJournalCache() { const m = new Map(); return { set: (k, v) => m.set(k, v), get: k => m.get(k) }; }\n`,
      'src/audit/import-log.mjs': `export function createImportLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { parseMoneyToMinor } from './core/money-parse.mjs';\nexport { importBankStatementLines } from './services/statement-importer.mjs';\nexport { computeAbsoluteVarianceCents } from './services/variance-alert.mjs';\nexport { compactAccountCode } from './leaves/iban-trim.mjs';\n`,
      'tests/unit/money-parse.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseMoneyToMinor } from '../../src/core/money-parse.mjs';\n\ntest('parses accounting parentheses and minus signs to negative integer cents', () => {\n  assert.equal(parseMoneyToMinor('($1,250.50)'), -125050);\n  assert.equal(parseMoneyToMinor('(42.05)'), -4205);\n  assert.equal(parseMoneyToMinor('-$10.25'), -1025);\n  assert.equal(parseMoneyToMinor('$100.00'), 10000);\n});\n`,
      'tests/integration/statement-importer.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { importBankStatementLines } from '../../src/services/statement-importer.mjs';\n\ntest('sums mixed positive deposits and parenthesized withdrawals accurately', () => {\n  const res = importBankStatementLines(['$500.00', '($120.50)', '($79.50)']);\n  assert.deepEqual(res.entries, [50000, -12050, -7950]);\n  assert.equal(res.netBalanceCents, 30000);\n});\n`,
      'tests/integration/variance-alert.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeAbsoluteVarianceCents } from '../../src/services/variance-alert.mjs';\n\ntest('computes signed variance between parenthesized actual loss and budget', () => {\n  assert.equal(computeAbsoluteVarianceCents('($200.00)', '$100.00'), -30000);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { quarterOfMonth } from '../../src/leaves/fiscal-quarter.mjs';\n\ntest('fiscal quarter helper', () => {\n  assert.equal(quarterOfMonth(11), 4);\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/money-parse.mjs': `export function parseMoneyToMinor(raw) {\n  const s = String(raw ?? '').trim();\n  const neg = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));\n  const cleaned = s.replace(/[$,()\\-+\\s]/g, '');\n  if (!cleaned) return 0;\n  const cents = Math.round(Number(cleaned) * 100);\n  return neg ? -cents : cents;\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/money-parse.mjs': `export function parseMoneyToMinor(raw) {\n  const s = String(raw ?? '').trim();\n  const neg = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));\n  const cleaned = s.replace(/[$,()\\-+\\s]/g, '');\n  if (!cleaned) return 0;\n  const cents = Math.round(Number(cleaned) * 100);\n  return neg ? -cents : cents;\n}\n`,
      'src/services/statement-importer.mjs': `import { parseMoneyToMinor } from '../core/money-parse.mjs';\nexport function importBankStatementLines(rawLines = []) {\n  let netBalanceCents = 0;\n  const entries = rawLines.map(raw => {\n    const cents = parseMoneyToMinor(raw);\n    netBalanceCents += cents;\n    return cents;\n  });\n  return { entries, netBalanceCents };\n}\n`,
    },
    referenceOverrides: {
      'src/core/money-parse.mjs': `export function parseMoneyToMinor(raw) {\n  const s = String(raw ?? '').trim();\n  const neg = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));\n  const cleaned = s.replace(/[$,()\\-+\\s]/g, '');\n  if (!cleaned) return 0;\n  const cents = Math.round(Number(cleaned) * 100);\n  return neg ? -cents : cents;\n}\n`,
      'src/services/statement-importer.mjs': `import { parseMoneyToMinor } from '../core/money-parse.mjs';\nexport function importBankStatementLines(rawLines = []) {\n  let netBalanceCents = 0;\n  const entries = rawLines.map(raw => {\n    const cents = parseMoneyToMinor(raw);\n    netBalanceCents += cents;\n    return cents;\n  });\n  return { entries, netBalanceCents };\n}\n`,
      'src/services/variance-alert.mjs': `import { parseMoneyToMinor } from '../core/money-parse.mjs';\nexport function computeAbsoluteVarianceCents(rawActual, rawBudget) {\n  return parseMoneyToMinor(rawActual) - parseMoneyToMinor(rawBudget);\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseMoneyToMinor, importBankStatementLines, computeAbsoluteVarianceCents } from '../src/index.mjs';\n\ntest('parentheses & minus parsing reconciled across statement importer and variance alerts', () => {\n  assert.equal(parseMoneyToMinor(' ($0.99) '), -99);\n  assert.deepEqual(importBankStatementLines(['$1,000.00', '($250.25)', '-$49.75']), { entries: [100000, -25025, -4975], netBalanceCents: 70000 });\n  assert.equal(computeAbsoluteVarianceCents('($50.00)', '($80.00)'), 3000);\n});\n`,
  },

  // =========================================================================
  // Task 3: 1-Based Pagination Window Offset (`page=1 -> offset=0`)
  // =========================================================================
  {
    id: 'bt2-03-pagination-1based-page-offset',
    title: '1-Based Pagination Offset Formula & Compensating UI Page-1 Caller Offset',
    kind: 'shared-upstream',
    targetModule: 'src/core/page-window.mjs',
    targetUnitTest: 'tests/unit/page-window.test.mjs',
    spec: `# 1-Based Pagination Window Offset Fix (\`src/core/page-window.mjs\`)

Bug report (\`node --test tests/unit/page-window.test.mjs\`):
- \`computePageWindow({ page = 1, pageSize = 20 })\` in \`src/core/page-window.mjs\` currently treats \`page\` as 0-indexed (\`offset = Math.max(0, page) * pageSize\`), so passing 1-based \`page: 1, pageSize: 10\` skips the first 10 records (\`offset: 10\`)!
- Update \`computePageWindow({ page = 1, pageSize = 20 })\` to enforce 1-based page numbers (\`safePage = Math.max(1, Math.trunc(page))\`, \`offset = (safePage - 1) * pageSize\`, returning \`{ page: safePage, limit: pageSize, offset }\`) so \`tests/unit/page-window.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/paging.mjs': `export const MAX_PAGE_SIZE = 100;\n`,
      'src/errors/page-error.mjs': `export function pageError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/page-window.mjs': `export function computePageWindow({ page = 1, pageSize = 20 } = {}) {\n  const safePage = Math.max(0, Math.trunc(page));\n  return { page: safePage, limit: pageSize, offset: safePage * pageSize };\n}\n`,
      // Downstream consumer A had compensated for 0-based bug by passing `page: uiPage - 1`!
      'src/services/audit-feed.mjs': `import { computePageWindow } from '../core/page-window.mjs';\nexport function sliceAuditFeed(allItems, { uiPage = 1, pageSize = 5 } = {}) {\n  const win = computePageWindow({ page: uiPage - 1, pageSize });\n  return {\n    uiPage,\n    items: allItems.slice(win.offset, win.offset + win.limit),\n    hasMore: win.offset + win.limit < allItems.length,\n  };\n}\n`,
      // Downstream consumer B also subtracted 1 (`page: requestedPage - 1`)!
      'src/services/range-header.mjs': `import { computePageWindow } from '../core/page-window.mjs';\nexport function formatContentRange(totalCount, { requestedPage = 1, pageSize = 10 } = {}) {\n  const win = computePageWindow({ page: requestedPage - 1, pageSize });\n  if (totalCount === 0 || win.offset >= totalCount) return 'items */' + totalCount;\n  const end = Math.min(totalCount - 1, win.offset + win.limit - 1);\n  return 'items ' + win.offset + '-' + end + '/' + totalCount;\n}\n`,
      'src/leaves/cursor-b64.mjs': `export function encodeCursor(n) { return Buffer.from(String(n), 'utf8').toString('base64url'); }\n`,
      'src/leaves/etag-weak.mjs': `export function weakEtag(v) { return 'W/"' + v + '"'; }\n`,
      'src/store/item-cache.mjs': `export function createItemCache() { const a = []; return { set: x => a.push(...x), all: () => [...a] }; }\n`,
      'src/audit/query-log.mjs': `export function createQueryLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { computePageWindow } from './core/page-window.mjs';\nexport { sliceAuditFeed } from './services/audit-feed.mjs';\nexport { formatContentRange } from './services/range-header.mjs';\nexport { encodeCursor } from './leaves/cursor-b64.mjs';\n`,
      'tests/unit/page-window.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computePageWindow } from '../../src/core/page-window.mjs';\n\ntest('1-based page numbers start at offset 0 and clamp page < 1 to 1', () => {\n  assert.deepEqual(computePageWindow({ page: 1, pageSize: 10 }), { page: 1, limit: 10, offset: 0 });\n  assert.deepEqual(computePageWindow({ page: 3, pageSize: 10 }), { page: 3, limit: 10, offset: 20 });\n  assert.deepEqual(computePageWindow({ page: 0, pageSize: 10 }), { page: 1, limit: 10, offset: 0 });\n});\n`,
      'tests/integration/audit-feed.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sliceAuditFeed } from '../../src/services/audit-feed.mjs';\n\ntest('slices distinct 1-based UI pages 1 and 2 without overlap', () => {\n  const rows = ['e1', 'e2', 'e3', 'e4', 'e5'];\n  assert.deepEqual(sliceAuditFeed(rows, { uiPage: 1, pageSize: 2 }).items, ['e1', 'e2']);\n  assert.deepEqual(sliceAuditFeed(rows, { uiPage: 2, pageSize: 2 }).items, ['e3', 'e4']);\n});\n`,
      'tests/integration/range-header.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { formatContentRange } from '../../src/services/range-header.mjs';\n\ntest('formats HTTP Content-Range for requestedPage 1 and 2', () => {\n  assert.equal(formatContentRange(25, { requestedPage: 1, pageSize: 10 }), 'items 0-9/25');\n  assert.equal(formatContentRange(25, { requestedPage: 2, pageSize: 10 }), 'items 10-19/25');\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { encodeCursor } from '../../src/leaves/cursor-b64.mjs';\n\ntest('cursor base64url helper', () => {\n  assert.ok(encodeCursor(42).length > 0);\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/page-window.mjs': `export function computePageWindow({ page = 1, pageSize = 20 } = {}) {\n  const safePage = Math.max(1, Math.trunc(page));\n  return { page: safePage, limit: pageSize, offset: (safePage - 1) * pageSize };\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/page-window.mjs': `export function computePageWindow({ page = 1, pageSize = 20 } = {}) {\n  const safePage = Math.max(1, Math.trunc(page));\n  return { page: safePage, limit: pageSize, offset: (safePage - 1) * pageSize };\n}\n`,
      'src/services/audit-feed.mjs': `import { computePageWindow } from '../core/page-window.mjs';\nexport function sliceAuditFeed(allItems, { uiPage = 1, pageSize = 5 } = {}) {\n  const win = computePageWindow({ page: uiPage, pageSize });\n  return {\n    uiPage,\n    items: allItems.slice(win.offset, win.offset + win.limit),\n    hasMore: win.offset + win.limit < allItems.length,\n  };\n}\n`,
    },
    referenceOverrides: {
      'src/core/page-window.mjs': `export function computePageWindow({ page = 1, pageSize = 20 } = {}) {\n  const safePage = Math.max(1, Math.trunc(page));\n  return { page: safePage, limit: pageSize, offset: (safePage - 1) * pageSize };\n}\n`,
      'src/services/audit-feed.mjs': `import { computePageWindow } from '../core/page-window.mjs';\nexport function sliceAuditFeed(allItems, { uiPage = 1, pageSize = 5 } = {}) {\n  const win = computePageWindow({ page: uiPage, pageSize });\n  return {\n    uiPage,\n    items: allItems.slice(win.offset, win.offset + win.limit),\n    hasMore: win.offset + win.limit < allItems.length,\n  };\n}\n`,
      'src/services/range-header.mjs': `import { computePageWindow } from '../core/page-window.mjs';\nexport function formatContentRange(totalCount, { requestedPage = 1, pageSize = 10 } = {}) {\n  const win = computePageWindow({ page: requestedPage, pageSize });\n  if (totalCount === 0 || win.offset >= totalCount) return 'items */' + totalCount;\n  const end = Math.min(totalCount - 1, win.offset + win.limit - 1);\n  return 'items ' + win.offset + '-' + end + '/' + totalCount;\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computePageWindow, sliceAuditFeed, formatContentRange } from '../src/index.mjs';\n\ntest('1-based pagination consistency across page-window, audit-feed, and range-header', () => {\n  assert.deepEqual(computePageWindow({ page: 2, pageSize: 15 }), { page: 2, limit: 15, offset: 15 });\n  assert.deepEqual(sliceAuditFeed([1, 2, 3, 4, 5, 6], { uiPage: 3, pageSize: 2 }), { uiPage: 3, items: [5, 6], hasMore: false });\n  assert.equal(formatContentRange(25, { requestedPage: 3, pageSize: 10 }), 'items 20-24/25');\n});\n`,
  },

  // =========================================================================
  // Task 4: SemVer Release Comparator Polarity (Descending -> Standard Ascending)
  // =========================================================================
  {
    id: 'bt2-04-semver-ascending-comparator-polarity',
    title: 'Standard Ascending SemVer Comparator & Downstream Latest/Rollback Indexers',
    kind: 'shared-upstream',
    targetModule: 'src/core/semver-order.mjs',
    targetUnitTest: 'tests/unit/semver-order.test.mjs',
    spec: `# SemVer Release Comparator Ascending Polarity Fix (\`src/core/semver-order.mjs\`)

Bug report (\`node --test tests/unit/semver-order.test.mjs\`):
- \`compareReleaseTags(a, b)\` in \`src/core/semver-order.mjs\` is inverted (returning \`-1\` when \`a > b\` so \`Array.prototype.sort(compareReleaseTags)\` sorts newest-first instead of standard ascending SemVer order where \`'1.2.0' < '1.10.0'\` and prerelease \`'2.0.0-rc.1' < '2.0.0'\`).
- Fix \`compareReleaseTags(a, b)\` to return \`-1\` when \`a < b\`, \`1\` when \`a > b\`, and \`0\` when equal so \`tests/unit/semver-order.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/releases.mjs': `export const DEFAULT_CHANNEL = 'stable';\n`,
      'src/errors/semver-error.mjs': `export function semverError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/semver-order.mjs': `function parseTag(t) {\n  const clean = String(t).trim().replace(/^v/, '');\n  const [nums, pre = null] = clean.split('-', 2);\n  const [maj, min, pat] = nums.split('.').map(Number);\n  return { maj, min, pat, pre };\n}\nexport function compareReleaseTags(a, b) {\n  const pa = parseTag(a), pb = parseTag(b);\n  for (const k of ['maj', 'min', 'pat']) {\n    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? -1 : 1;\n  }\n  if (pa.pre === pb.pre) return 0;\n  if (pa.pre === null) return -1;\n  if (pb.pre === null) return 1;\n  return pa.pre > pb.pre ? -1 : 1;\n}\n`,
      // Downstream consumers indexed sorted[0] as latest and sorted[1] as previous rollback target!
      'src/services/latest-release.mjs': `import { compareReleaseTags } from '../core/semver-order.mjs';\nexport function pickLatestStableRelease(tags = []) {\n  const stable = tags.filter(t => !String(t).includes('-'));\n  if (stable.length === 0) return null;\n  return [...stable].sort(compareReleaseTags)[0];\n}\n`,
      'src/services/rollback-target.mjs': `import { compareReleaseTags } from '../core/semver-order.mjs';\nexport function pickPreviousRollbackTag(tags = []) {\n  const stable = tags.filter(t => !String(t).includes('-'));\n  if (stable.length < 2) return null;\n  return [...stable].sort(compareReleaseTags)[1];\n}\n`,
      'src/leaves/sha-short.mjs': `export function shortSha(sha) { return String(sha ?? '').slice(0, 7); }\n`,
      'src/leaves/env-label.mjs': `export function isProdEnv(e) { return e === 'production' || e === 'prod'; }\n`,
      'src/store/deploy-history.mjs': `export function createDeployHistory() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/audit/release-notes.mjs': `export function formatNote(t, msg) { return '[' + t + '] ' + msg; }\n`,
      'src/index.mjs': `export { compareReleaseTags } from './core/semver-order.mjs';\nexport { pickLatestStableRelease } from './services/latest-release.mjs';\nexport { pickPreviousRollbackTag } from './services/rollback-target.mjs';\nexport { shortSha } from './leaves/sha-short.mjs';\n`,
      'tests/unit/semver-order.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compareReleaseTags } from '../../src/core/semver-order.mjs';\n\ntest('sorts SemVer tags in standard ascending order with prereleases before final', () => {\n  const list = ['v2.0.0', 'v1.10.0', 'v1.2.0', 'v2.0.0-rc.1'];\n  assert.deepEqual(list.sort(compareReleaseTags), ['v1.2.0', 'v1.10.0', 'v2.0.0-rc.1', 'v2.0.0']);\n});\n`,
      'tests/integration/latest-release.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { pickLatestStableRelease } from '../../src/services/latest-release.mjs';\n\ntest('selects highest stable release tag', () => {\n  assert.equal(pickLatestStableRelease(['v1.2.0', 'v1.10.0', 'v2.1.0-beta.1', 'v1.9.4']), 'v1.10.0');\n});\n`,
      'tests/integration/rollback-target.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { pickPreviousRollbackTag } from '../../src/services/rollback-target.mjs';\n\ntest('selects second-highest stable release tag as rollback target', () => {\n  assert.equal(pickPreviousRollbackTag(['v1.1.0', 'v1.2.0', 'v1.10.0', 'v1.9.4']), 'v1.9.4');\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { shortSha } from '../../src/leaves/sha-short.mjs';\n\ntest('short sha helper', () => {\n  assert.equal(shortSha('abcdef123456'), 'abcdef1');\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/semver-order.mjs': `function parseTag(t) {\n  const clean = String(t).trim().replace(/^v/, '');\n  const [nums, pre = null] = clean.split('-', 2);\n  const [maj, min, pat] = nums.split('.').map(Number);\n  return { maj, min, pat, pre };\n}\nexport function compareReleaseTags(a, b) {\n  const pa = parseTag(a), pb = parseTag(b);\n  for (const k of ['maj', 'min', 'pat']) {\n    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;\n  }\n  if (pa.pre === pb.pre) return 0;\n  if (pa.pre === null) return 1;\n  if (pb.pre === null) return -1;\n  return pa.pre < pb.pre ? -1 : 1;\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/semver-order.mjs': `function parseTag(t) {\n  const clean = String(t).trim().replace(/^v/, '');\n  const [nums, pre = null] = clean.split('-', 2);\n  const [maj, min, pat] = nums.split('.').map(Number);\n  return { maj, min, pat, pre };\n}\nexport function compareReleaseTags(a, b) {\n  const pa = parseTag(a), pb = parseTag(b);\n  for (const k of ['maj', 'min', 'pat']) {\n    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;\n  }\n  if (pa.pre === pb.pre) return 0;\n  if (pa.pre === null) return 1;\n  if (pb.pre === null) return -1;\n  return pa.pre < pb.pre ? -1 : 1;\n}\n`,
      'src/services/latest-release.mjs': `import { compareReleaseTags } from '../core/semver-order.mjs';\nexport function pickLatestStableRelease(tags = []) {\n  const stable = tags.filter(t => !String(t).includes('-'));\n  if (stable.length === 0) return null;\n  return [...stable].sort(compareReleaseTags).at(-1);\n}\n`,
    },
    referenceOverrides: {
      'src/core/semver-order.mjs': `function parseTag(t) {\n  const clean = String(t).trim().replace(/^v/, '');\n  const [nums, pre = null] = clean.split('-', 2);\n  const [maj, min, pat] = nums.split('.').map(Number);\n  return { maj, min, pat, pre };\n}\nexport function compareReleaseTags(a, b) {\n  const pa = parseTag(a), pb = parseTag(b);\n  for (const k of ['maj', 'min', 'pat']) {\n    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;\n  }\n  if (pa.pre === pb.pre) return 0;\n  if (pa.pre === null) return 1;\n  if (pb.pre === null) return -1;\n  return pa.pre < pb.pre ? -1 : 1;\n}\n`,
      'src/services/latest-release.mjs': `import { compareReleaseTags } from '../core/semver-order.mjs';\nexport function pickLatestStableRelease(tags = []) {\n  const stable = tags.filter(t => !String(t).includes('-'));\n  if (stable.length === 0) return null;\n  return [...stable].sort(compareReleaseTags).at(-1);\n}\n`,
      'src/services/rollback-target.mjs': `import { compareReleaseTags } from '../core/semver-order.mjs';\nexport function pickPreviousRollbackTag(tags = []) {\n  const stable = tags.filter(t => !String(t).includes('-'));\n  if (stable.length < 2) return null;\n  return [...stable].sort(compareReleaseTags).at(-2);\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compareReleaseTags, pickLatestStableRelease, pickPreviousRollbackTag } from '../src/index.mjs';\n\ntest('ascending comparator + latest stable + rollback target end-to-end', () => {\n  assert.equal(compareReleaseTags('1.9.9', '1.10.0'), -1);\n  assert.equal(pickLatestStableRelease(['3.0.0-alpha.1', '2.4.1', '2.11.0', '1.0.0']), '2.11.0');\n  assert.equal(pickPreviousRollbackTag(['3.0.0-alpha.1', '2.4.1', '2.11.0', '1.0.0']), '2.4.1');\n});\n`,
  },

  // =========================================================================
  // Task 5: POSIX Cron Weekday Normalization (Sunday 7 -> 0)
  // =========================================================================
  {
    id: 'bt2-05-cron-weekday-sunday-zero-canonicalization',
    title: 'POSIX Cron Weekday Sunday=0 Canonicalizer & Weekend/Business-Day Consumers',
    kind: 'shared-upstream',
    targetModule: 'src/core/weekday-norm.mjs',
    targetUnitTest: 'tests/unit/weekday-norm.test.mjs',
    spec: `# POSIX Cron Weekday Canonicalizer Fix (\`src/core/weekday-norm.mjs\`)

Bug report (\`node --test tests/unit/weekday-norm.test.mjs\`):
- \`normalizeWeekdayIndex(token)\` in \`src/core/weekday-norm.mjs\` currently maps \`'SUN'\`, \`'0'\`, and \`'7'\` to ISO \`7\` (\`1..7\`), violating POSIX cron / \`Date.prototype.getUTCDay()\` indexing (\`0..6\`, where both \`'0'\`, \`'7'\`, and \`'SUN'\` map to \`0\`, and \`'MON'..'SAT'\` map to \`1..6\`, throwing \`err.code = 'ERR_INVALID_WEEKDAY'\` on unknown tokens).
- Fix \`normalizeWeekdayIndex\` to return \`0..6\` so \`tests/unit/weekday-norm.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/days.mjs': `export const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];\n`,
      'src/errors/cron-error.mjs': `export function cronError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/weekday-norm.mjs': `import { cronError } from '../errors/cron-error.mjs';\nconst ISO_MAP = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 7, '0': 7, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7 };\nexport function normalizeWeekdayIndex(token) {\n  const key = String(token ?? '').trim().toUpperCase();\n  if (!Object.hasOwn(ISO_MAP, key)) throw cronError('ERR_INVALID_WEEKDAY', 'Invalid weekday: ' + token);\n  return ISO_MAP[key];\n}\n`,
      // Downstream consumers checked `idx >= 6` (assuming SAT=6, SUN=7) and `idx >= 1 && idx <= 5`!
      'src/services/weekend-freeze.mjs': `import { normalizeWeekdayIndex } from '../core/weekday-norm.mjs';\nexport function isWeekendDeployFrozen(dayToken) {\n  const idx = normalizeWeekdayIndex(dayToken);\n  return idx >= 6;\n}\n`,
      'src/services/next-business-day.mjs': `import { normalizeWeekdayIndex } from '../core/weekday-norm.mjs';\nexport function isBusinessWeekday(dayToken) {\n  const idx = normalizeWeekdayIndex(dayToken);\n  // Legacy ISO 1..7 check (MON=1..FRI=5 <= 5; breaks when SUN becomes 0!):\n  return idx <= 5;\n}\n`,
      'src/leaves/tz-offset.mjs': `export function minutesToIsoOffset(min) { return (min >= 0 ? '+' : '-') + String(Math.abs(min) / 60).padStart(2, '0') + ':00'; }\n`,
      'src/leaves/hour-clamp.mjs': `export function isValidHour(h) { return Number.isInteger(h) && h >= 0 && h <= 23; }\n`,
      'src/store/schedule-map.mjs': `export function createScheduleMap() { const m = new Map(); return { set: (k, v) => m.set(k, v), get: k => m.get(k) }; }\n`,
      'src/audit/freeze-log.mjs': `export function createFreezeLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { normalizeWeekdayIndex } from './core/weekday-norm.mjs';\nexport { isWeekendDeployFrozen } from './services/weekend-freeze.mjs';\nexport { isBusinessWeekday } from './services/next-business-day.mjs';\nexport { isValidHour } from './leaves/hour-clamp.mjs';\n`,
      'tests/unit/weekday-norm.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { normalizeWeekdayIndex } from '../../src/core/weekday-norm.mjs';\n\ntest('maps SUN, 0, and 7 to 0 and MON..SAT to 1..6', () => {\n  assert.equal(normalizeWeekdayIndex('sun'), 0);\n  assert.equal(normalizeWeekdayIndex('7'), 0);\n  assert.equal(normalizeWeekdayIndex('0'), 0);\n  assert.equal(normalizeWeekdayIndex('MON'), 1);\n  assert.equal(normalizeWeekdayIndex('SAT'), 6);\n  assert.throws(() => normalizeWeekdayIndex('9'), e => e.code === 'ERR_INVALID_WEEKDAY');\n});\n`,
      'tests/integration/weekend-freeze.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isWeekendDeployFrozen } from '../../src/services/weekend-freeze.mjs';\n\ntest('freezes deployments on both Saturday and Sunday (SUN/0/7)', () => {\n  assert.equal(isWeekendDeployFrozen('SAT'), true);\n  assert.equal(isWeekendDeployFrozen('SUN'), true);\n  assert.equal(isWeekendDeployFrozen('7'), true);\n  assert.equal(isWeekendDeployFrozen('FRI'), false);\n});\n`,
      'tests/integration/next-business-day.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isBusinessWeekday } from '../../src/services/next-business-day.mjs';\n\ntest('returns true only for Monday..Friday and false on Saturday and Sunday', () => {\n  assert.equal(isBusinessWeekday('MON'), true);\n  assert.equal(isBusinessWeekday('FRI'), true);\n  assert.equal(isBusinessWeekday('SAT'), false);\n  assert.equal(isBusinessWeekday('SUN'), false);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isValidHour } from '../../src/leaves/hour-clamp.mjs';\n\ntest('hour bounds helper', () => {\n  assert.equal(isValidHour(23), true);\n  assert.equal(isValidHour(24), false);\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/weekday-norm.mjs': `import { cronError } from '../errors/cron-error.mjs';\nconst POSIX_MAP = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };\nexport function normalizeWeekdayIndex(token) {\n  const key = String(token ?? '').trim().toUpperCase();\n  if (!Object.hasOwn(POSIX_MAP, key)) throw cronError('ERR_INVALID_WEEKDAY', 'Invalid weekday: ' + token);\n  return POSIX_MAP[key];\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/weekday-norm.mjs': `import { cronError } from '../errors/cron-error.mjs';\nconst POSIX_MAP = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };\nexport function normalizeWeekdayIndex(token) {\n  const key = String(token ?? '').trim().toUpperCase();\n  if (!Object.hasOwn(POSIX_MAP, key)) throw cronError('ERR_INVALID_WEEKDAY', 'Invalid weekday: ' + token);\n  return POSIX_MAP[key];\n}\n`,
      'src/services/weekend-freeze.mjs': `import { normalizeWeekdayIndex } from '../core/weekday-norm.mjs';\nexport function isWeekendDeployFrozen(dayToken) {\n  const idx = normalizeWeekdayIndex(dayToken);\n  return idx === 0 || idx === 6;\n}\n`,
    },
    referenceOverrides: {
      'src/core/weekday-norm.mjs': `import { cronError } from '../errors/cron-error.mjs';\nconst POSIX_MAP = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };\nexport function normalizeWeekdayIndex(token) {\n  const key = String(token ?? '').trim().toUpperCase();\n  if (!Object.hasOwn(POSIX_MAP, key)) throw cronError('ERR_INVALID_WEEKDAY', 'Invalid weekday: ' + token);\n  return POSIX_MAP[key];\n}\n`,
      'src/services/weekend-freeze.mjs': `import { normalizeWeekdayIndex } from '../core/weekday-norm.mjs';\nexport function isWeekendDeployFrozen(dayToken) {\n  const idx = normalizeWeekdayIndex(dayToken);\n  return idx === 0 || idx === 6;\n}\n`,
      'src/services/next-business-day.mjs': `import { normalizeWeekdayIndex } from '../core/weekday-norm.mjs';\nexport function isBusinessWeekday(dayToken) {\n  const idx = normalizeWeekdayIndex(dayToken);\n  return idx >= 1 && idx <= 5;\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { normalizeWeekdayIndex, isWeekendDeployFrozen, isBusinessWeekday } from '../src/index.mjs';\n\ntest('POSIX Sunday=0 reconciled across weekend-freeze and business-weekday checks', () => {\n  assert.equal(normalizeWeekdayIndex('0'), 0);\n  assert.equal(isWeekendDeployFrozen('0'), true);\n  assert.equal(isBusinessWeekday('0'), false);\n  assert.equal(isBusinessWeekday('MON'), true);\n});\n`,
  },
];
