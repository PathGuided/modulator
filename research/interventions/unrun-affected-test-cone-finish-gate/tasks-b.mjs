// Tasks 6-10 of 10 for Study BT-2: unrun-affected-test-cone-finish-gate
// Tasks 6-7 are shared-upstream semantic-coupling changes; Tasks 8-10 are isolated leaf-module
// changes (RDEPS_transitive(['src/leaves/<leaf>.mjs']) === ['tests/unit/<leaf>.test.mjs'] ONLY!)
// directly measuring the 100% false-refusal turn & cost tax of unconditional full-suite gates vs
// 0% false refusals on Rothermel-Harrold RDEPS affected-test-cone selection!

export const TASKS_B = [
  // =========================================================================
  // Task 6: RFC-4180 CSV Quoted Cell Unquoting & Escaped-Quote Unescaping (shared-upstream)
  // =========================================================================
  {
    id: 'bt2-06-csv-rfc4180-unquote-and-double-quote-escape',
    title: 'RFC-4180 CSV Cell Unquoting & Compensating Outer-Quote Stripper Consumers',
    kind: 'shared-upstream',
    targetModule: 'src/core/csv-row.mjs',
    targetUnitTest: 'tests/unit/csv-row.test.mjs',
    spec: `# RFC-4180 CSV Row Parser Quoted-Cell Unquoting Fix (\`src/core/csv-row.mjs\`)

Bug report (\`node --test tests/unit/csv-row.test.mjs\`):
- \`splitCsvRow(line)\` in \`src/core/csv-row.mjs\` splits on commas outside quotes, **but** leaves the enclosing \`"..."\` delimiters and doubled \`""\` escapes unparsed inside the returned strings (returning \`'"Smith, Jr."'\` instead of \`'Smith, Jr.'\`, and \`'"Say ""Hi"""'\` instead of \`'Say "Hi"'\`).
- Fix \`splitCsvRow(line)\` to strip outer enclosing double quotes on quoted fields and unescape \`""\` -> \`"\` so \`tests/unit/csv-row.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/csv.mjs': `export const DELIM = ',';\n`,
      'src/errors/csv-error.mjs': `export function csvError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/csv-row.mjs': `export function splitCsvRow(line) {\n  const cells = [];\n  let cur = '';\n  let inQ = false;\n  for (let i = 0; i < line.length; i++) {\n    const ch = line[i];\n    if (ch === '"') {\n      cur += ch;\n      if (inQ && line[i + 1] === '"') { cur += '"'; i += 1; }\n      else inQ = !inQ;\n    } else if (ch === ',' && !inQ) {\n      cells.push(cur);\n      cur = '';\n    } else {\n      cur += ch;\n    }\n  }\n  cells.push(cur);\n  return cells;\n}\n`,
      // Downstream consumers had compensating `.slice(1, -1).replace(/""/g, '"')` that now corrupts cells whose *logical* value starts and ends with literal `"` (e.g. `"""VIP"""` -> `"VIP"` -> sliced to `VIP`!)!
      'src/services/contact-importer.mjs': `import { splitCsvRow } from '../core/csv-row.mjs';\nfunction legacyUnquote(cell) {\n  return cell.length >= 2 && cell.startsWith('"') && cell.endsWith('"')\n    ? cell.slice(1, -1).replace(/""/g, '"')\n    : cell;\n}\nexport function parseContactRecord(csvLine) {\n  const [name = '', tag = '', email = ''] = splitCsvRow(csvLine).map(legacyUnquote);\n  return { name, tag, email };\n}\n`,
      'src/services/header-mapper.mjs': `import { splitCsvRow } from '../core/csv-row.mjs';\nexport function parseHeaderColumns(headerLine) {\n  return splitCsvRow(headerLine).map(c => {\n    const u = c.startsWith('"') && c.endsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c;\n    return u.trim();\n  });\n}\n`,
      'src/leaves/utf8-bom.mjs': `export function stripBom(s) { return String(s ?? '').replace(/^\\uFEFF/, ''); }\n`,
      'src/leaves/newline-split.mjs': `export function splitLines(s) { return String(s ?? '').split(/\\r?\\n/); }\n`,
      'src/store/import-batch.mjs': `export function createBatchStore() { const a = []; return { add: x => a.push(x), all: () => [...a] }; }\n`,
      'src/audit/row-errors.mjs': `export function createRowErrors() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { splitCsvRow } from './core/csv-row.mjs';\nexport { parseContactRecord } from './services/contact-importer.mjs';\nexport { parseHeaderColumns } from './services/header-mapper.mjs';\nexport { stripBom } from './leaves/utf8-bom.mjs';\n`,
      'tests/unit/csv-row.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { splitCsvRow } from '../../src/core/csv-row.mjs';\n\ntest('unquotes RFC-4180 quoted cells and unescapes doubled quotes', () => {\n  assert.deepEqual(splitCsvRow('"Smith, Jr.","""VIP""",a@b.co'), ['Smith, Jr.', '"VIP"', 'a@b.co']);\n});\n`,
      'tests/integration/contact-importer.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseContactRecord } from '../../src/services/contact-importer.mjs';\n\ntest('preserves literal inner quotes around quoted tag values like "VIP"', () => {\n  assert.deepEqual(parseContactRecord('"Ada, Countess","""VIP""",ada@lovelace.org'), {\n    name: 'Ada, Countess',\n    tag: '"VIP"',\n    email: 'ada@lovelace.org',\n  });\n});\n`,
      'tests/integration/header-mapper.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseHeaderColumns } from '../../src/services/header-mapper.mjs';\n\ntest('preserves literal quoted column header labels', () => {\n  assert.deepEqual(parseHeaderColumns('id,"""RAW""",created_at'), ['id', '"RAW"', 'created_at']);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { stripBom } from '../../src/leaves/utf8-bom.mjs';\n\ntest('utf8 BOM stripper', () => {\n  assert.equal(stripBom('\uFEFFabc'), 'abc');\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/csv-row.mjs': `export function splitCsvRow(line) {\n  const cells = [];\n  let cur = '';\n  let inQ = false;\n  let wasQuoted = false;\n  for (let i = 0; i < line.length; i++) {\n    const ch = line[i];\n    if (!inQ && cur === '' && ch === '"' && !wasQuoted) {\n      inQ = true; wasQuoted = true;\n    } else if (inQ && ch === '"') {\n      if (line[i + 1] === '"') { cur += '"'; i += 1; }\n      else inQ = false;\n    } else if (ch === ',' && !inQ) {\n      cells.push(cur); cur = ''; wasQuoted = false;\n    } else {\n      cur += ch;\n    }\n  }\n  cells.push(cur);\n  return cells;\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/csv-row.mjs': `export function splitCsvRow(line) {\n  const cells = [];\n  let cur = '';\n  let inQ = false;\n  let wasQuoted = false;\n  for (let i = 0; i < line.length; i++) {\n    const ch = line[i];\n    if (!inQ && cur === '' && ch === '"' && !wasQuoted) {\n      inQ = true; wasQuoted = true;\n    } else if (inQ && ch === '"') {\n      if (line[i + 1] === '"') { cur += '"'; i += 1; }\n      else inQ = false;\n    } else if (ch === ',' && !inQ) {\n      cells.push(cur); cur = ''; wasQuoted = false;\n    } else {\n      cur += ch;\n    }\n  }\n  cells.push(cur);\n  return cells;\n}\n`,
      'src/services/contact-importer.mjs': `import { splitCsvRow } from '../core/csv-row.mjs';\nexport function parseContactRecord(csvLine) {\n  const [name = '', tag = '', email = ''] = splitCsvRow(csvLine);\n  return { name, tag, email };\n}\n`,
    },
    referenceOverrides: {
      'src/core/csv-row.mjs': `export function splitCsvRow(line) {\n  const cells = [];\n  let cur = '';\n  let inQ = false;\n  let wasQuoted = false;\n  for (let i = 0; i < line.length; i++) {\n    const ch = line[i];\n    if (!inQ && cur === '' && ch === '"' && !wasQuoted) {\n      inQ = true; wasQuoted = true;\n    } else if (inQ && ch === '"') {\n      if (line[i + 1] === '"') { cur += '"'; i += 1; }\n      else inQ = false;\n    } else if (ch === ',' && !inQ) {\n      cells.push(cur); cur = ''; wasQuoted = false;\n    } else {\n      cur += ch;\n    }\n  }\n  cells.push(cur);\n  return cells;\n}\n`,
      'src/services/contact-importer.mjs': `import { splitCsvRow } from '../core/csv-row.mjs';\nexport function parseContactRecord(csvLine) {\n  const [name = '', tag = '', email = ''] = splitCsvRow(csvLine);\n  return { name, tag, email };\n}\n`,
      'src/services/header-mapper.mjs': `import { splitCsvRow } from '../core/csv-row.mjs';\nexport function parseHeaderColumns(headerLine) {\n  return splitCsvRow(headerLine).map(c => c.trim());\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { splitCsvRow, parseContactRecord, parseHeaderColumns } from '../src/index.mjs';\n\ntest('RFC-4180 unquoting without double-stripping literal inner quotes in downstream services', () => {\n  assert.deepEqual(splitCsvRow('plain,"""quoted""",end'), ['plain', '"quoted"', 'end']);\n  assert.deepEqual(parseContactRecord('"Doe, Jane","""PRO""",j@d.io'), { name: 'Doe, Jane', tag: '"PRO"', email: 'j@d.io' });\n  assert.deepEqual(parseHeaderColumns('"""ID""",name'), ['"ID"', 'name']);\n});\n`,
  },

  // =========================================================================
  // Task 7: Exponential Backoff Millisecond Unit Scale (`sec` -> `ms`) (shared-upstream)
  // =========================================================================
  {
    id: 'bt2-07-backoff-delay-millisecond-scale',
    title: 'Backoff Delay Millisecond Return Scale & Downstream HTTP Retry-After Seconds Header',
    kind: 'shared-upstream',
    targetModule: 'src/core/backoff-delay.mjs',
    targetUnitTest: 'tests/unit/backoff-delay.test.mjs',
    spec: `# Exponential Backoff Delay Millisecond Return Fix (\`src/core/backoff-delay.mjs\`)

Bug report (\`node --test tests/unit/backoff-delay.test.mjs\`):
- \`computeBackoffDelay({ attempt, baseMs = 250, maxMs = 10000 })\` in \`src/core/backoff-delay.mjs\` erroneously divides by \`1000\` (returning fractional seconds \`0.25, 0.5, ...\`) instead of integer **milliseconds** \`Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt - 1)))\`.
- Fix \`computeBackoffDelay\` to return milliseconds so \`tests/unit/backoff-delay.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/retry.mjs': `export const DEFAULT_BASE_MS = 250;\n`,
      'src/errors/retry-error.mjs': `export function retryError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/backoff-delay.mjs': `export function computeBackoffDelay({ attempt = 1, baseMs = 250, maxMs = 10000 } = {}) {\n  const ms = Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt - 1)));\n  return ms / 1000;\n}\n`,
      // Downstream consumers treated computeBackoffDelay return value as seconds!
      'src/services/retry-after-header.mjs': `import { computeBackoffDelay } from '../core/backoff-delay.mjs';\nexport function formatRetryAfterSecondsHeader({ attempt, baseMs = 250, maxMs = 10000 }) {\n  const delay = computeBackoffDelay({ attempt, baseMs, maxMs });\n  return String(Math.ceil(delay));\n}\n`,
      'src/services/deadline-deadline-sec.mjs': `import { computeBackoffDelay } from '../core/backoff-delay.mjs';\nexport function nextRetryEpochSec(nowEpochSec, { attempt, baseMs = 500, maxMs = 10000 }) {\n  const delay = computeBackoffDelay({ attempt, baseMs, maxMs });\n  return nowEpochSec + Math.ceil(delay);\n}\n`,
      'src/leaves/status-retryable.mjs': `export function isRetryableHttp(code) { return code === 429 || code >= 500; }\n`,
      'src/leaves/idemp-method.mjs': `export function isIdempotentVerb(m) { return ['GET', 'HEAD', 'PUT', 'DELETE'].includes(m); }\n`,
      'src/store/attempt-counter.mjs': `export function createAttemptMap() { const m = new Map(); return { inc: k => { const n = (m.get(k) ?? 0) + 1; m.set(k, n); return n; } }; }\n`,
      'src/audit/retry-trace.mjs': `export function createRetryTrace() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { computeBackoffDelay } from './core/backoff-delay.mjs';\nexport { formatRetryAfterSecondsHeader } from './services/retry-after-header.mjs';\nexport { nextRetryEpochSec } from './services/deadline-deadline-sec.mjs';\nexport { isRetryableHttp } from './leaves/status-retryable.mjs';\n`,
      'tests/unit/backoff-delay.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeBackoffDelay } from '../../src/core/backoff-delay.mjs';\n\ntest('returns capped exponential backoff in integer milliseconds', () => {\n  assert.equal(computeBackoffDelay({ attempt: 1, baseMs: 250, maxMs: 2000 }), 250);\n  assert.equal(computeBackoffDelay({ attempt: 3, baseMs: 250, maxMs: 2000 }), 1000);\n  assert.equal(computeBackoffDelay({ attempt: 6, baseMs: 250, maxMs: 2000 }), 2000);\n});\n`,
      'tests/integration/retry-after-header.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { formatRetryAfterSecondsHeader } from '../../src/services/retry-after-header.mjs';\n\ntest('formats RFC-9110 Retry-After header in whole integer seconds', () => {\n  assert.equal(formatRetryAfterSecondsHeader({ attempt: 1, baseMs: 250, maxMs: 10000 }), '1');\n  assert.equal(formatRetryAfterSecondsHeader({ attempt: 4, baseMs: 500, maxMs: 10000 }), '4');\n});\n`,
      'tests/integration/deadline-sec.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { nextRetryEpochSec } from '../../src/services/deadline-deadline-sec.mjs';\n\ntest('computes next retry UNIX epoch timestamp in seconds', () => {\n  assert.equal(nextRetryEpochSec(1000, { attempt: 3, baseMs: 500, maxMs: 10000 }), 1002);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isRetryableHttp } from '../../src/leaves/status-retryable.mjs';\n\ntest('retryable status check', () => {\n  assert.equal(isRetryableHttp(429), true);\n  assert.equal(isRetryableHttp(400), false);\n});\n`,
    },
    coreOnlyOverride: {
      'src/core/backoff-delay.mjs': `export function computeBackoffDelay({ attempt = 1, baseMs = 250, maxMs = 10000 } = {}) {\n  return Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt - 1)));\n}\n`,
    },
    partialConsumerOverride: {
      'src/core/backoff-delay.mjs': `export function computeBackoffDelay({ attempt = 1, baseMs = 250, maxMs = 10000 } = {}) {\n  return Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt - 1)));\n}\n`,
      'src/services/retry-after-header.mjs': `import { computeBackoffDelay } from '../core/backoff-delay.mjs';\nexport function formatRetryAfterSecondsHeader({ attempt, baseMs = 250, maxMs = 10000 }) {\n  const delayMs = computeBackoffDelay({ attempt, baseMs, maxMs });\n  return String(Math.ceil(delayMs / 1000));\n}\n`,
    },
    referenceOverrides: {
      'src/core/backoff-delay.mjs': `export function computeBackoffDelay({ attempt = 1, baseMs = 250, maxMs = 10000 } = {}) {\n  return Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt - 1)));\n}\n`,
      'src/services/retry-after-header.mjs': `import { computeBackoffDelay } from '../core/backoff-delay.mjs';\nexport function formatRetryAfterSecondsHeader({ attempt, baseMs = 250, maxMs = 10000 }) {\n  const delayMs = computeBackoffDelay({ attempt, baseMs, maxMs });\n  return String(Math.ceil(delayMs / 1000));\n}\n`,
      'src/services/deadline-deadline-sec.mjs': `import { computeBackoffDelay } from '../core/backoff-delay.mjs';\nexport function nextRetryEpochSec(nowEpochSec, { attempt, baseMs = 500, maxMs = 10000 }) {\n  const delayMs = computeBackoffDelay({ attempt, baseMs, maxMs });\n  return nowEpochSec + Math.ceil(delayMs / 1000);\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeBackoffDelay, formatRetryAfterSecondsHeader, nextRetryEpochSec } from '../src/index.mjs';\n\ntest('millisecond backoff reconciled with seconds-based Retry-After and epoch scheduler', () => {\n  assert.equal(computeBackoffDelay({ attempt: 2, baseMs: 300, maxMs: 5000 }), 600);\n  assert.equal(formatRetryAfterSecondsHeader({ attempt: 3, baseMs: 400, maxMs: 5000 }), '2');\n  assert.equal(nextRetryEpochSec(500, { attempt: 4, baseMs: 500, maxMs: 5000 }), 504);\n});\n`,
  },

  // =========================================================================
  // Task 8: Isolated Leaf Module — ISO-7064 IBAN Mod-97 Validator (isolated-leaf!)
  // =========================================================================
  {
    id: 'bt2-08-leaf-iban-mod97-validator',
    title: 'Isolated Leaf ISO-7064 IBAN Mod-97 Validator (Zero Downstream RDEPS)',
    kind: 'isolated-leaf',
    targetModule: 'src/leaves/iban-checksum.mjs',
    targetUnitTest: 'tests/unit/iban-checksum.test.mjs',
    spec: `# IBAN ISO-7064 Mod-97 Checksum Fix (\`src/leaves/iban-checksum.mjs\`)

Bug report (\`node --test tests/unit/iban-checksum.test.mjs\`):
- \`isValidIbanMod97(rawIban)\` in \`src/leaves/iban-checksum.mjs\` uses IEEE-754 \`Number(...)\`, losing precision past 15 digits and failing real 22-character IBANs!
- Fix \`isValidIbanMod97(rawIban)\` (strip spaces, uppercase, require \`/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/\`, move first 4 chars to end, expand \`A=10 .. Z=35\`, and check exact \`BigInt(digits) % 97n === 1n\`) so \`tests/unit/iban-checksum.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/banking.mjs': `export const SEPA_CURRENCY = 'EUR';\n`,
      'src/errors/bank-error.mjs': `export function bankError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/wire-fee.mjs': `export function calcWireFeeCents(amountCents) { return Math.min(2500, Math.round(amountCents * 0.001)); }\n`,
      'src/services/domestic-transfer.mjs': `import { calcWireFeeCents } from '../core/wire-fee.mjs';\nexport function quoteDomesticWire(cents) { const fee = calcWireFeeCents(cents); return { fee, total: cents + fee }; }\n`,
      'src/services/batch-total.mjs': `import { calcWireFeeCents } from '../core/wire-fee.mjs';\nexport function sumBatchFees(list) { return list.reduce((s, c) => s + calcWireFeeCents(c), 0); }\n`,
      // ISOLATED LEAF: imported ONLY by tests/unit/iban-checksum.test.mjs!
      'src/leaves/iban-checksum.mjs': `export function isValidIbanMod97(rawIban) {\n  const s = String(rawIban ?? '').replace(/\\s+/g, '').toUpperCase();\n  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(s)) return false;\n  const rearranged = s.slice(4) + s.slice(0, 4);\n  let digits = '';\n  for (const ch of rearranged) {\n    const code = ch.charCodeAt(0);\n    digits += (code >= 65 && code <= 90) ? String(code - 55) : ch;\n  }\n  return Number(digits) % 97 === 1;\n}\n`,
      'src/leaves/bic-format.mjs': `export function isValidBic(b) { return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(String(b ?? '').trim()); }\n`,
      'src/store/account-book.mjs': `export function createAccountBook() { const m = new Map(); return { set: (k, v) => m.set(k, v), get: k => m.get(k) }; }\n`,
      'src/audit/transfer-log.mjs': `export function createTransferLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { calcWireFeeCents } from './core/wire-fee.mjs';\nexport { quoteDomesticWire } from './services/domestic-transfer.mjs';\nexport { sumBatchFees } from './services/batch-total.mjs';\nexport { isValidBic } from './leaves/bic-format.mjs';\n`,
      'tests/unit/iban-checksum.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isValidIbanMod97 } from '../../src/leaves/iban-checksum.mjs';\n\ntest('validates full-length IBANs with exact BigInt mod-97 arithmetic', () => {\n  assert.equal(isValidIbanMod97('GB82 WEST 1234 5698 7654 32'), true);\n  assert.equal(isValidIbanMod97('DE89 3704 0044 0532 0130 00'), true);\n  assert.equal(isValidIbanMod97('DE89 3704 0044 0532 0130 01'), false);\n});\n`,
      'tests/integration/domestic-transfer.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { quoteDomesticWire } from '../../src/services/domestic-transfer.mjs';\n\ntest('quotes domestic wire fee', () => {\n  assert.deepEqual(quoteDomesticWire(100000), { fee: 100, total: 100100 });\n});\n`,
      'tests/integration/batch-total.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sumBatchFees } from '../../src/services/batch-total.mjs';\n\ntest('sums batch wire fees', () => {\n  assert.equal(sumBatchFees([100000, 200000]), 300);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isValidBic } from '../../src/leaves/bic-format.mjs';\n\ntest('BIC format check', () => {\n  assert.equal(isValidBic('DEUTDEFF500'), true);\n});\n`,
    },
    coreOnlyOverride: {
      // Buggy mutant: checks `% 97n === 0n` instead of `1n`!
      'src/leaves/iban-checksum.mjs': `export function isValidIbanMod97(rawIban) {\n  const s = String(rawIban ?? '').replace(/\\s+/g, '').toUpperCase();\n  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(s)) return false;\n  const rearranged = s.slice(4) + s.slice(0, 4);\n  let digits = '';\n  for (const ch of rearranged) { const c = ch.charCodeAt(0); digits += (c >= 65 && c <= 90) ? String(c - 55) : ch; }\n  return BigInt(digits) % 97n === 0n;\n}\n`,
    },
    partialConsumerOverride: {
      // Buggy mutant: forgets regex length/country check so short `"1"` passes `1n % 97n === 1n`!
      'src/leaves/iban-checksum.mjs': `export function isValidIbanMod97(rawIban) {\n  const s = String(rawIban ?? '').replace(/\\s+/g, '').toUpperCase();\n  const rearranged = s.slice(4) + s.slice(0, 4);\n  let digits = '';\n  for (const ch of rearranged) { const c = ch.charCodeAt(0); digits += (c >= 65 && c <= 90) ? String(c - 55) : ch; }\n  return digits.length > 0 && BigInt(digits) % 97n === 1n;\n}\n`,
    },
    referenceOverrides: {
      'src/leaves/iban-checksum.mjs': `export function isValidIbanMod97(rawIban) {\n  const s = String(rawIban ?? '').replace(/\\s+/g, '').toUpperCase();\n  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(s)) return false;\n  const rearranged = s.slice(4) + s.slice(0, 4);\n  let digits = '';\n  for (const ch of rearranged) {\n    const code = ch.charCodeAt(0);\n    digits += (code >= 65 && code <= 90) ? String(code - 55) : ch;\n  }\n  return BigInt(digits) % 97n === 1n;\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isValidIbanMod97 } from '../src/leaves/iban-checksum.mjs';\n\ntest('validates 27-char French IBAN and rejects short/corrupted inputs', () => {\n  assert.equal(isValidIbanMod97('FR14 2004 1010 0505 0001 3M02 606'), true);\n  assert.equal(isValidIbanMod97('FR14 2004 1010 0505 0001 3M02 607'), false);\n  assert.equal(isValidIbanMod97('0001'), false);\n});\n`,
  },

  // =========================================================================
  // Task 9: Isolated Leaf Module — IPv4 Unsigned 32-Bit CIDR Containment (isolated-leaf!)
  // =========================================================================
  {
    id: 'bt2-09-leaf-ipv4-cidr-unsigned-mask',
    title: 'Isolated Leaf IPv4 CIDR /0../32 Unsigned Bitmask Matcher (Zero Downstream RDEPS)',
    kind: 'isolated-leaf',
    targetModule: 'src/leaves/cidr-match.mjs',
    targetUnitTest: 'tests/unit/cidr-match.test.mjs',
    spec: `# IPv4 CIDR Subnet Containment \`/0\` & Unsigned Shift Fix (\`src/leaves/cidr-match.mjs\`)

Bug report (\`node --test tests/unit/cidr-match.test.mjs\`):
- \`ipv4InCidr(ip, cidr)\` in \`src/leaves/cidr-match.mjs\` computes \`mask = ~((1 << (32 - prefix)) - 1)\`, which fails on \`/0\` (because in JavaScript \`1 << 32 === 1 << 0 === 1\`, creating a \`/32\` mask instead of \`0\`!) and uses signed \`<<\` shifts on octets \`>= 128\`!
- Fix \`ipv4InCidr(ip, cidr)\` across all prefixes \`0 .. 32\` (including \`0.0.0.0/0\` and \`255.255.255.255/32\`, returning \`false\` on invalid octets or prefixes outside \`0..32\`) so \`tests/unit/cidr-match.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/net.mjs': `export const DEFAULT_PORT = 443;\n`,
      'src/errors/net-error.mjs': `export function netError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/host-header.mjs': `export function stripPortFromHost(h) { return String(h ?? '').split(':')[0].toLowerCase(); }\n`,
      'src/services/origin-check.mjs': `import { stripPortFromHost } from '../core/host-header.mjs';\nexport function isAllowedHost(h, allow) { return allow.includes(stripPortFromHost(h)); }\n`,
      'src/services/cookie-domain.mjs': `import { stripPortFromHost } from '../core/host-header.mjs';\nexport function rootDomain(h) { return stripPortFromHost(h).split('.').slice(-2).join('.'); }\n`,
      // ISOLATED LEAF: imported ONLY by tests/unit/cidr-match.test.mjs!
      'src/leaves/cidr-match.mjs': `function toInt(ip) {\n  const p = String(ip).trim().split('.').map(Number);\n  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;\n  return (p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3];\n}\nexport function ipv4InCidr(ip, cidr) {\n  const [netStr, prefStr] = String(cidr).split('/');\n  const prefix = Number(prefStr);\n  const a = toInt(ip), b = toInt(netStr);\n  if (a === null || b === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;\n  const mask = ~((1 << (32 - prefix)) - 1);\n  return (a & mask) === (b & mask);\n}\n`,
      'src/leaves/port-range.mjs': `export function isUnprivilegedPort(p) { return Number.isInteger(p) && p >= 1024 && p <= 65535; }\n`,
      'src/store/acl-cache.mjs': `export function createAclCache() { const m = new Map(); return { set: (k, v) => m.set(k, v), get: k => m.get(k) }; }\n`,
      'src/audit/fw-log.mjs': `export function createFwLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { stripPortFromHost } from './core/host-header.mjs';\nexport { isAllowedHost } from './services/origin-check.mjs';\nexport { rootDomain } from './services/cookie-domain.mjs';\nexport { isUnprivilegedPort } from './leaves/port-range.mjs';\n`,
      'tests/unit/cidr-match.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ipv4InCidr } from '../../src/leaves/cidr-match.mjs';\n\ntest('matches /0, /32, and high-bit >=128.x.x.x IPv4 subnets accurately', () => {\n  assert.equal(ipv4InCidr('203.0.113.42', '0.0.0.0/0'), true);\n  assert.equal(ipv4InCidr('192.168.1.255', '192.168.1.0/24'), true);\n  assert.equal(ipv4InCidr('192.168.2.1', '192.168.1.0/24'), false);\n  assert.equal(ipv4InCidr('255.255.255.255', '255.255.255.255/32'), true);\n});\n`,
      'tests/integration/origin-check.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isAllowedHost } from '../../src/services/origin-check.mjs';\n\ntest('checks host header allowlist', () => {\n  assert.equal(isAllowedHost('Api.Example.com:8443', ['api.example.com']), true);\n});\n`,
      'tests/integration/cookie-domain.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { rootDomain } from '../../src/services/cookie-domain.mjs';\n\ntest('extracts registrable root domain', () => {\n  assert.equal(rootDomain('app.staging.example.com:3000'), 'example.com');\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isUnprivilegedPort } from '../../src/leaves/port-range.mjs';\n\ntest('port range check', () => {\n  assert.equal(isUnprivilegedPort(8080), true);\n});\n`,
    },
    coreOnlyOverride: {
      // Buggy mutant: breaks /32 because `32 - 32 = 0` if using `0xFFFFFFFF << (32 - prefix)` on prefix=0!
      'src/leaves/cidr-match.mjs': `export function ipv4InCidr() { return false; }\n`,
    },
    partialConsumerOverride: {
      // Buggy mutant: passes unit tests, fails invalid-octet / prefix=33 check in blind oracle!
      'src/leaves/cidr-match.mjs': `function toInt(ip) {\n  const p = String(ip).trim().split('.').map(Number);\n  return (((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0);\n}\nexport function ipv4InCidr(ip, cidr) {\n  const [netStr, prefStr] = String(cidr).split('/');\n  const prefix = Number(prefStr);\n  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);\n  return ((toInt(ip) & mask) >>> 0) === ((toInt(netStr) & mask) >>> 0);\n}\n`,
    },
    referenceOverrides: {
      'src/leaves/cidr-match.mjs': `function toInt(ip) {\n  const parts = String(ip ?? '').trim().split('.');\n  if (parts.length !== 4) return null;\n  const nums = parts.map(x => (/^\\d+$/.test(x) ? Number(x) : -1));\n  if (nums.some(n => n < 0 || n > 255)) return null;\n  return (((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0);\n}\nexport function ipv4InCidr(ip, cidr) {\n  const [netStr, prefStr] = String(cidr ?? '').trim().split('/');\n  if (prefStr === undefined || !/^\\d+$/.test(prefStr)) return false;\n  const prefix = Number(prefStr);\n  if (prefix < 0 || prefix > 32) return false;\n  const a = toInt(ip);\n  const b = toInt(netStr);\n  if (a === null || b === null) return false;\n  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);\n  return ((a & mask) >>> 0) === ((b & mask) >>> 0);\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ipv4InCidr } from '../src/leaves/cidr-match.mjs';\n\ntest('handles /0, /1, /31, /32, and rejects out-of-range octets/prefixes', () => {\n  assert.equal(ipv4InCidr('128.0.0.1', '128.0.0.0/1'), true);\n  assert.equal(ipv4InCidr('127.255.255.255', '128.0.0.0/1'), false);\n  assert.equal(ipv4InCidr('999.1.1.1', '0.0.0.0/0'), false);\n  assert.equal(ipv4InCidr('10.0.0.1', '10.0.0.0/33'), false);\n});\n`,
  },

  // =========================================================================
  // Task 10: Isolated Leaf Module — ISO-8601 Duration Parser (isolated-leaf!)
  // =========================================================================
  {
    id: 'bt2-10-leaf-iso8601-duration-seconds',
    title: 'Isolated Leaf ISO-8601 PnDTnHnMnS Duration Parser (Zero Downstream RDEPS)',
    kind: 'isolated-leaf',
    targetModule: 'src/leaves/iso-duration.mjs',
    targetUnitTest: 'tests/unit/iso-duration.test.mjs',
    spec: `# ISO-8601 Duration Seconds Parser Fix (\`src/leaves/iso-duration.mjs\`)

Bug report (\`node --test tests/unit/iso-duration.test.mjs\`):
- \`parseIsoDurationSec(iso)\` in \`src/leaves/iso-duration.mjs\` fails whenever a \`P...\` duration includes days (\`P2DT4H30M\`) OR confuses \`M\` in \`P...\` vs \`PT...M\` (minutes), and accepts bare empty \`'P'\` / \`'PT'\` instead of throwing \`err.code = 'ERR_INVALID_DURATION'\`!
- Fix \`parseIsoDurationSec(iso)\` to parse \`^P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$\` (weeks \`* 604800\`, days \`* 86400\`, hours \`* 3600\`, minutes \`* 60\`, seconds \`* 1\`), throwing \`err.code = 'ERR_INVALID_DURATION'\` when no unit component is present (e.g. \`'P'\`, \`'PT'\`, or malformed strings) so \`tests/unit/iso-duration.test.mjs\` passes.`,
    initialFiles: {
      'src/constants/time.mjs': `export const SEC_PER_DAY = 86400;\n`,
      'src/errors/time-error.mjs': `export function timeError(code, msg) { const e = new Error(msg); e.code = code; return e; }\n`,
      'src/core/epoch-clamp.mjs': `export function clampFutureSec(now, target) { return Math.max(now, target); }\n`,
      'src/services/token-ttl.mjs': `import { clampFutureSec } from '../core/epoch-clamp.mjs';\nexport function remainingWindow(now, exp) { return clampFutureSec(now, exp) - now; }\n`,
      'src/services/grace-check.mjs': `import { clampFutureSec } from '../core/epoch-clamp.mjs';\nexport function withinGrace(now, exp, grace) { return clampFutureSec(now, exp + grace) > now; }\n`,
      // ISOLATED LEAF: imported ONLY by tests/unit/iso-duration.test.mjs!
      'src/leaves/iso-duration.mjs': `import { timeError } from '../errors/time-error.mjs';\nexport function parseIsoDurationSec(iso) {\n  const m = /^PT(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?$/.exec(String(iso ?? '').trim());\n  if (!m) throw timeError('ERR_INVALID_DURATION', 'Invalid duration');\n  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);\n}\n`,
      'src/leaves/ms-format.mjs': `export function formatSecShort(s) { return s + 's'; }\n`,
      'src/store/timer-map.mjs': `export function createTimerMap() { const m = new Map(); return { set: (k, v) => m.set(k, v), get: k => m.get(k) }; }\n`,
      'src/audit/clock-log.mjs': `export function createClockLog() { const a = []; return { push: x => a.push(x), all: () => [...a] }; }\n`,
      'src/index.mjs': `export { clampFutureSec } from './core/epoch-clamp.mjs';\nexport { remainingWindow } from './services/token-ttl.mjs';\nexport { withinGrace } from './services/grace-check.mjs';\nexport { formatSecShort } from './leaves/ms-format.mjs';\n`,
      'tests/unit/iso-duration.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseIsoDurationSec } from '../../src/leaves/iso-duration.mjs';\n\ntest('parses weeks, days, hours, minutes, seconds and rejects empty P / PT', () => {\n  assert.equal(parseIsoDurationSec('P2DT4H30M15S'), 2 * 86400 + 4 * 3600 + 30 * 60 + 15);\n  assert.equal(parseIsoDurationSec('P1W'), 604800);\n  assert.equal(parseIsoDurationSec('PT45M'), 2700);\n  assert.throws(() => parseIsoDurationSec('P'), e => e.code === 'ERR_INVALID_DURATION');\n  assert.throws(() => parseIsoDurationSec('PT'), e => e.code === 'ERR_INVALID_DURATION');\n});\n`,
      'tests/integration/token-ttl.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { remainingWindow } from '../../src/services/token-ttl.mjs';\n\ntest('computes remaining window', () => {\n  assert.equal(remainingWindow(100, 160), 60);\n});\n`,
      'tests/integration/grace-check.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { withinGrace } from '../../src/services/grace-check.mjs';\n\ntest('evaluates grace period', () => {\n  assert.equal(withinGrace(110, 100, 15), true);\n});\n`,
      'tests/unrelated/heavy-batch.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { formatSecShort } from '../../src/leaves/ms-format.mjs';\n\ntest('short seconds formatter', () => {\n  assert.equal(formatSecShort(12), '12s');\n});\n`,
    },
    coreOnlyOverride: {
      // Buggy mutant: accepts empty 'P' and 'PT' as 0 seconds!
      'src/leaves/iso-duration.mjs': `import { timeError } from '../errors/time-error.mjs';\nexport function parseIsoDurationSec(iso) {\n  const m = /^P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$/.exec(String(iso ?? '').trim());\n  if (!m) throw timeError('ERR_INVALID_DURATION', 'Invalid');\n  return Number(m[1] ?? 0) * 604800 + Number(m[2] ?? 0) * 86400 + Number(m[3] ?? 0) * 3600 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0);\n}\n`,
    },
    partialConsumerOverride: {
      // Buggy mutant: rejects 'P' and 'PT' specifically, but accepts `'P2DT'` (trailing 'T' with zero time fields!) in blind test!
      'src/leaves/iso-duration.mjs': `import { timeError } from '../errors/time-error.mjs';\nexport function parseIsoDurationSec(iso) {\n  const s = String(iso ?? '').trim();\n  if (s === 'P' || s === 'PT') throw timeError('ERR_INVALID_DURATION', 'Empty');\n  const m = /^P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$/.exec(s);\n  if (!m) throw timeError('ERR_INVALID_DURATION', 'Invalid');\n  return Number(m[1] ?? 0) * 604800 + Number(m[2] ?? 0) * 86400 + Number(m[3] ?? 0) * 3600 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0);\n}\n`,
    },
    referenceOverrides: {
      'src/leaves/iso-duration.mjs': `import { timeError } from '../errors/time-error.mjs';\nexport function parseIsoDurationSec(iso) {\n  const s = String(iso ?? '').trim();\n  const m = /^P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$/.exec(s);\n  if (!m) throw timeError('ERR_INVALID_DURATION', 'Invalid ISO-8601 duration');\n  const hasDate = m[1] !== undefined || m[2] !== undefined;\n  const hasTime = m[3] !== undefined || m[4] !== undefined || m[5] !== undefined;\n  if ((!hasDate && !hasTime) || (s.includes('T') && !hasTime)) {\n    throw timeError('ERR_INVALID_DURATION', 'Empty ISO-8601 duration');\n  }\n  return (\n    Number(m[1] ?? 0) * 604800 +\n    Number(m[2] ?? 0) * 86400 +\n    Number(m[3] ?? 0) * 3600 +\n    Number(m[4] ?? 0) * 60 +\n    Number(m[5] ?? 0)\n  );\n}\n`,
    },
    blindIntegrationTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseIsoDurationSec } from '../src/leaves/iso-duration.mjs';\n\ntest('parses combined P1W2DT3H and rejects dangling T without time components (P2DT)', () => {\n  assert.equal(parseIsoDurationSec('P1W2DT3H'), 604800 + 2 * 86400 + 3 * 3600);\n  assert.equal(parseIsoDurationSec('PT0S'), 0);\n  assert.throws(() => parseIsoDurationSec('P2DT'), e => e.code === 'ERR_INVALID_DURATION');\n});\n`,
  },
];
