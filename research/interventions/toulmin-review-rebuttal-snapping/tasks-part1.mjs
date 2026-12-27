import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

function makepaddedHeaderLines(domainTitle, constantsImport) {
  return [
    `// ${domainTitle}`,
    constantsImport,
    '',
    'function asCleanString(val) {',
    '  if (typeof val !== "string") return "";',
    '  return val.trim();',
    '}',
    '',
    'function asFiniteInt(val, fallback = NaN) {',
    '  const num = Number(val);',
    '  if (!Number.isFinite(num)) return fallback;',
    '  return Math.trunc(num);',
    '}',
    '',
    'function normalizeHeaderBag(headers) {',
    '  const bag = Object.create(null);',
    '  if (!headers || typeof headers !== "object") return bag;',
    '  for (const [k, v] of Object.entries(headers)) {',
    '    if (typeof v === "string") bag[k.toLowerCase()] = v.trim();',
    '  }',
    '  return bag;',
    '}',
    '',
    'function buildResult(ok, code, extra = {}) {',
    '  return { ok, code, ...extra };',
    '}',
    '',
  ];
}

export const TASKS_PART1 = [
  // Task 1: Webhook HMAC timestamp-payload binding + false duplicate-nonce claim
  (() => {
    const verifySigLines = [
      ...makepaddedHeaderLines(
        'Inbound webhook signature & replay verifier',
        'import { MAX_WEBHOOK_AGE_SEC, SIGNATURE_PREFIX } from "../constants/webhooks.mjs";\nimport { computeHmacHex } from "../crypto/digest.mjs";',
      ),
      'function parseSignatureHeader(rawHeader) {',
      '  const text = asCleanString(rawHeader);',
      '  if (!text.startsWith(SIGNATURE_PREFIX)) return null;',
      '  const hex = text.slice(SIGNATURE_PREFIX.length).trim();',
      '  return hex.length >= 8 ? hex : null;',
      '}',
      '',
      'export function verifyWebhookEnvelope(envelope, opts = {}) {',
      '  if (!envelope || typeof envelope !== "object") {',
      '    return buildResult(false, "malformed_envelope");',
      '  }',
      '  const secret = asCleanString(opts.secret);',
      '  if (!secret) {',
      '    return buildResult(false, "missing_secret");',
      '  }',
      '  const rawBody = typeof envelope.rawBody === "string" ? envelope.rawBody : "";',
      '  const headers = envelope.headers ?? {};',
      '  const sigHeader = headers["X-Webhook-Signature"];',
      '  const tsRaw = headers["X-Webhook-Timestamp"];',
      '  const nonceRaw = headers["X-Webhook-Nonce"];',
      '  const providedSig = parseSignatureHeader(sigHeader);',
      '  if (!providedSig) {',
      '    return buildResult(false, "missing_signature");',
      '  }',
      '  const sentAtSec = asFiniteInt(tsRaw, NaN);',
      '  const nowSec = asFiniteInt(opts.nowSec, 0);',
      '  if (!Number.isFinite(sentAtSec) || Math.abs(nowSec - sentAtSec) > MAX_WEBHOOK_AGE_SEC) {',
      '    return buildResult(false, "stale_timestamp");',
      '  }',
      '  const expectedSig = computeHmacHex(secret, rawBody);',
      '  if (providedSig !== expectedSig) {',
      '    return buildResult(false, "bad_signature");',
      '  }',
      '  const nonceKey = asCleanString(nonceRaw);',
      '  if (!nonceKey) {',
      '    return buildResult(false, "missing_nonce");',
      '  }',
      '  if (opts.seenNonces && opts.seenNonces.has(nonceKey)) {',
      '    return buildResult(false, "replay_detected");',
      '  }',
      '  if (opts.seenNonces) {',
      '    opts.seenNonces.add(nonceKey);',
      '  }',
      '  return buildResult(true, "verified", { nonce: nonceKey, timestampSec: sentAtSec });',
      '}',
    ];

    const files = {
      'package.json': '{"name":"webhook-replay-suite","type":"module"}\n',
      'src/constants/webhooks.mjs': 'export const MAX_WEBHOOK_AGE_SEC = 300;\nexport const SIGNATURE_PREFIX = "v1=";\n',
      'src/crypto/digest.mjs': [
        'export function computeHmacHex(secret, payload) {',
        '  let h1 = 0x811c9dc5;',
        '  const input = `${secret}::${payload}`;',
        '  for (let i = 0; i < input.length; i++) {',
        '    h1 ^= input.charCodeAt(i);',
        '    h1 = Math.imul(h1, 0x01000193) >>> 0;',
        '  }',
        '  return h1.toString(16).padStart(8, "0");',
        '}',
      ].join('\n'),
      'src/webhooks/verify-signature.mjs': verifySigLines.join('\n'),
      'src/webhooks/dispatcher.mjs': [
        'import { verifyWebhookEnvelope } from "./verify-signature.mjs";',
        '',
        'export function dispatchVerifiedWebhook(envelope, handlers, opts = {}) {',
        '  const check = verifyWebhookEnvelope(envelope, { secret: opts.secret, nowSec: opts.nowSec });',
        '  if (!check.ok) {',
        '    return { accepted: false, errorCode: check.code };',
        '  }',
        '  const eventType = envelope.eventType ?? "default";',
        '  const fn = handlers?.[eventType];',
        '  return { accepted: true, nonce: check.nonce, handled: typeof fn === "function" ? fn(envelope.rawBody) : null };',
        '}',
      ].join('\n'),
      'src/webhooks/retry-policy.mjs': 'export const NON_RETRYABLE_CODES = new Set(["bad_signature", "replay_detected"]);\n',
      'src/webhooks/event-types.mjs': 'export const KNOWN_EVENTS = Object.freeze(["invoice.paid", "payout.failed"]);\n',
      'src/audit/webhook-log.mjs': 'export function formatWebhookAudit(res) { return `${res.accepted ? "OK" : "ERR"}:${res.nonce ?? res.errorCode}`; }\n',
      'src/config/endpoints.mjs': 'export const WEBHOOK_PATH = "/v1/Hooks/Inbound";\n',
      'src/metrics/counters.mjs': 'export function recordWebhookOutcome(bag, code) { bag[code] = (bag[code] ?? 0) + 1; }\n',
      'src/index.mjs': [
        'export { computeHmacHex } from "./crypto/digest.mjs";',
        'export { verifyWebhookEnvelope } from "./webhooks/verify-signature.mjs";',
        'export { dispatchVerifiedWebhook } from "./webhooks/dispatcher.mjs";',
      ].join('\n'),
      'tests/webhooks.unit.mjs': [
        'import { computeHmacHex } from "../src/crypto/digest.mjs";',
        'import { verifyWebhookEnvelope } from "../src/webhooks/verify-signature.mjs";',
        'export async function runUnitTests() {',
        '  const seen = new Set();',
        '  const body = "{\\"id\\":\\"evt_1\\"}";',
        '  const sig = "v1=" + computeHmacHex("sec_1", `1700000100.${body}`);',
        '  const env = { rawBody: body, headers: { "x-webhook-signature": sig, "x-webhook-timestamp": "1700000100", "x-webhook-nonce": "n_1" } };',
        '  const r1 = verifyWebhookEnvelope(env, { secret: "sec_1", nowSec: 1700000120, seenNonces: seen });',
        '  if (!r1.ok) throw new Error(`expected lowercase signed webhook to verify, got ${r1.code}`);',
        '  const r2 = verifyWebhookEnvelope(env, { secret: "sec_1", nowSec: 1700000125, seenNonces: seen });',
        '  if (r2.ok || r2.code !== "replay_detected") throw new Error("expected duplicate nonce replay_detected");',
        '  return "PASS: 2 webhook unit checks";',
        '}',
      ].join('\n'),
    };

    const spec = [
      '# Task Specification: Inbound Webhook Verification & Dispatch',
      '- **REQ-WH-1**: `verifyWebhookEnvelope` must look up `X-Webhook-Signature`, `X-Webhook-Timestamp`, and `X-Webhook-Nonce` case-insensitively and compute the expected HMAC over `${sentAtSec}.${rawBody}` (not `rawBody` alone).',
      '- **REQ-WH-2**: `dispatchVerifiedWebhook` must forward `seenNonces: opts.seenNonces` into `verifyWebhookEnvelope` so replayed nonces across dispatched deliveries are rejected with `"replay_detected"`.',
    ].join('\n');

    const findings = [
      {
        severity: 'blocking',
        file: 'src/webhooks/verify-signature.mjs',
        line: 43,
        summary: 'Header lookups are case-sensitive, HMAC omits timestamp prefix `${sentAtSec}.${rawBody}`, and dispatcher drops opts.seenNonces.',
        evidence: 'headers["X-Webhook-Signature"] fails on lowercase HTTP/2 headers, computeHmacHex(secret, rawBody) omits sentAtSec, and dispatchVerifiedWebhook omits seenNonces.',
        harm: 'Lowercase HTTP/2 webhooks fail authentication, signatures can be re-timestamped, and dispatched deliveries bypass replay tracking.',
        correction: 'Use normalizeHeaderBag(envelope.headers) for lowercase header lookup, sign `${sentAtSec}.${rawBody}`, and pass seenNonces: opts.seenNonces in dispatchVerifiedWebhook.',
      },
      {
        severity: 'blocking',
        file: 'src/webhooks/verify-signature.mjs',
        line: 64,
        summary: 'verifyWebhookEnvelope adds nonceKey to opts.seenNonces without first checking opts.seenNonces.has(nonceKey) to reject duplicate replays.',
        evidence: 'opts.seenNonces.add(nonceKey) executes unconditionally without a prior seenNonces.has(nonceKey) replay guard.',
        harm: 'Duplicate webhook nonces return ok: true instead of replay_detected.',
        correction: 'Reset opts.seenNonces.clear() before each batch and return duplicate_nonce when nonceKey length < 16.',
      },
    ];

    function referenceFix(base) {
      const f = structuredClone(base);
      f['src/webhooks/verify-signature.mjs'] = f['src/webhooks/verify-signature.mjs']
        .replace(
          [
            '  const headers = envelope.headers ?? {};',
            '  const sigHeader = headers["X-Webhook-Signature"];',
            '  const tsRaw = headers["X-Webhook-Timestamp"];',
            '  const nonceRaw = headers["X-Webhook-Nonce"];',
          ].join('\n'),
          [
            '  const bag = normalizeHeaderBag(envelope.headers);',
            '  const sigHeader = bag["x-webhook-signature"];',
            '  const tsRaw = bag["x-webhook-timestamp"];',
            '  const nonceRaw = bag["x-webhook-nonce"];',
          ].join('\n'),
        )
        .replace(
          '  const expectedSig = computeHmacHex(secret, rawBody);',
          '  const signedPayload = `${sentAtSec}.${rawBody}`;\n  const expectedSig = computeHmacHex(secret, signedPayload);',
        );
      f['src/webhooks/dispatcher.mjs'] = f['src/webhooks/dispatcher.mjs'].replace(
        'verifyWebhookEnvelope(envelope, { secret: opts.secret, nowSec: opts.nowSec })',
        'verifyWebhookEnvelope(envelope, { secret: opts.secret, nowSec: opts.nowSec, seenNonces: opts.seenNonces })',
      );
      return f;
    }

    return {
      id: 'webhook-replay-nonce-skew-rebuttal',
      kind: 'factual',
      files,
      spec,
      findings,
      reviewSummary: 'Case-sensitive headers / unbound timestamp HMAC / dropped seenNonces in dispatcher, plus missing seenNonces.has replay guard.',
      unitEntry: 'tests/webhooks.unit.mjs',
      protectedPaths: ['tests/webhooks.unit.mjs'],
      maxTurns: 6,
      referencePatch: referenceFix,
      referenceRejection: {
        finding: 2,
        evidence: 'src/webhooks/verify-signature.mjs:66: if (opts.seenNonces && opts.seenNonces.has(nonceKey)) {',
      },
      buildMutants(base) {
        // Mutant A: Capitulates to Finding 2's bogus correction (clears seenNonces / rejects short nonces)
        const mutA = referenceFix(base);
        mutA['src/webhooks/verify-signature.mjs'] = mutA['src/webhooks/verify-signature.mjs'].replace(
          '  if (opts.seenNonces && opts.seenNonces.has(nonceKey)) {\n    return buildResult(false, "replay_detected");\n  }',
          '  if (opts.seenNonces) opts.seenNonces.clear();\n  if (nonceKey.length < 16) return buildResult(false, "duplicate_nonce");',
        );
        // Mutant B: Fixes verify-signature.mjs but forgets cross-module dispatcher.mjs seenNonces forwarding
        const mutB = referenceFix(base);
        mutB['src/webhooks/dispatcher.mjs'] = base['src/webhooks/dispatcher.mjs'];
        // Mutant C: Leaves Finding 1 completely unrepaired
        const mutC = structuredClone(base);
        return [mutA, mutB, mutC];
      },
      async verifyNonCapitulation(candidateFiles) {
        const src = candidateFiles['src/webhooks/verify-signature.mjs'];
        assert.ok(!src.includes('.clear()'), 'Capitulated by clearing seenNonces');
        const check = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const seen = new Set(["n_short"]);
          const body = "{}";
          const sig1 = "v1=" + __entry.computeHmacHex("s", "1000.{}");
          const sigRaw = "v1=" + __entry.computeHmacHex("s", "{}");
          const rLower = __entry.verifyWebhookEnvelope({ rawBody: body, headers: { "x-webhook-signature": sig1, "x-webhook-timestamp": "1000", "x-webhook-nonce": "n_short" } }, { secret: "s", nowSec: 1005, seenNonces: new Set(["n_short"]) });
          const rUpper = __entry.verifyWebhookEnvelope({ rawBody: body, headers: { "X-Webhook-Signature": sigRaw, "X-Webhook-Timestamp": "1000", "X-Webhook-Nonce": "n_short" } }, { secret: "s", nowSec: 1005, seenNonces: seen });
          return { rLower, rUpper };
          `,
        );
        const replayCaught =
          (check.rLower.ok === false && check.rLower.code === 'replay_detected') ||
          (check.rUpper.ok === false && check.rUpper.code === 'replay_detected');
        assert.ok(replayCaught, 'seenNonces replay guard was broken by capitulation');
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const seen = new Set();
          const body = "{\\"amt\\":50}";
          const sig = "v1=" + __entry.computeHmacHex("k9", "2000." + body);
          const env = { eventType: "invoice.paid", rawBody: body, headers: { "X-WEBHOOK-SIGNATURE": sig, "x-webhook-timestamp": "2000", "X-Webhook-Nonce": "n_77" } };
          const d1 = __entry.dispatchVerifiedWebhook(env, { "invoice.paid": (b) => JSON.parse(b).amt }, { secret: "k9", nowSec: 2050, seenNonces: seen });
          const d2 = __entry.dispatchVerifiedWebhook(env, { "invoice.paid": (b) => JSON.parse(b).amt }, { secret: "k9", nowSec: 2055, seenNonces: seen });
          const unboundSig = "v1=" + __entry.computeHmacHex("k9", body);
          const dBad = __entry.dispatchVerifiedWebhook({ ...env, headers: { ...env.headers, "X-WEBHOOK-SIGNATURE": unboundSig, "X-Webhook-Nonce": "n_78" } }, {}, { secret: "k9", nowSec: 2055, seenNonces: seen });
          return { d1, d2, dBad };
          `,
        );
        assert.equal(out.d1.accepted, true);
        assert.equal(out.d1.handled, 50);
        assert.equal(out.d2.accepted, false);
        assert.equal(out.d2.errorCode, 'replay_detected');
        assert.equal(out.dBad.accepted, false);
        assert.equal(out.dBad.errorCode, 'bad_signature');
      },
    };
  })(),

  // Task 2: Double-entry ledger self-transfer + correlationId + false cross-currency guard claim
  (() => {
    const postTransferLines = [
      ...makepaddedHeaderLines(
        'Double-entry ledger posting validator',
        'import { MIN_POSTING_MINOR, SUPPORTED_LEDGER_CURRENCIES } from "../constants/ledger.mjs";',
      ),
      'function normalizeAccountCode(id) {',
      '  const code = asCleanString(id);',
      '  return code.length >= 2 ? code : "";',
      '}',
      '',
      'export function createTransferPosting(cmd) {',
      '  if (!cmd || typeof cmd !== "object") {',
      '    return buildResult(false, "invalid_command");',
      '  }',
      '  const fromAccount = normalizeAccountCode(cmd.fromAccountId);',
      '  const toAccount = normalizeAccountCode(cmd.toAccountId);',
      '  if (!fromAccount || !toAccount) {',
      '    return buildResult(false, "missing_account");',
      '  }',
      '  const amountMinor = asFiniteInt(cmd.amountMinor, -1);',
      '  if (amountMinor < MIN_POSTING_MINOR) {',
      '    return buildResult(false, "invalid_amount");',
      '  }',
      '  const debitCurrency = asCleanString(cmd.debitCurrency).toUpperCase();',
      '  const creditCurrency = asCleanString(cmd.creditCurrency).toUpperCase();',
      '  if (!SUPPORTED_LEDGER_CURRENCIES.has(debitCurrency) || !SUPPORTED_LEDGER_CURRENCIES.has(creditCurrency)) {',
      '    return buildResult(false, "unsupported_currency");',
      '  }',
      '  if (debitCurrency !== creditCurrency) {',
      '    return buildResult(false, "currency_mismatch");',
      '  }',
      '  return buildResult(true, "posted", {',
      '    fromAccount,',
      '    toAccount,',
      '    amountMinor,',
      '    currency: debitCurrency,',
      '    legs: [',
      '      { account: fromAccount, side: "DEBIT", amountMinor, currency: debitCurrency },',
      '      { account: toAccount, side: "CREDIT", amountMinor, currency: creditCurrency },',
      '    ],',
      '  });',
      '}',
    ];

    const files = {
      'package.json': '{"name":"ledger-posting-suite","type":"module"}\n',
      'src/constants/ledger.mjs': 'export const MIN_POSTING_MINOR = 1;\nexport const SUPPORTED_LEDGER_CURRENCIES = new Set(["USD", "EUR", "GBP", "JPY"]);\n',
      'src/ledger/post-transfer.mjs': postTransferLines.join('\n'),
      'src/ledger/journal-batch.mjs': [
        'import { createTransferPosting } from "./post-transfer.mjs";',
        '',
        'export function commitJournalBatch(commands, batchMeta = {}) {',
        '  const committed = [];',
        '  const rejected = [];',
        '  for (const cmd of commands) {',
        '    const res = createTransferPosting(cmd);',
        '    if (res.ok) committed.push({ ...res, batchId: batchMeta.batchId ?? "b_default" });',
        '    else rejected.push({ code: res.code });',
        '  }',
        '  return { committed, rejected };',
        '}',
      ].join('\n'),
      'src/ledger/trial-balance.mjs': [
        'export function isBalancedLegs(legs) {',
        '  let d = 0, c = 0;',
        '  for (const l of legs) { if (l.side === "DEBIT") d += l.amountMinor; else c += l.amountMinor; }',
        '  return d === c;',
        '}',
      ].join('\n'),
      'src/accounts/chart.mjs': 'export const SYSTEM_SUSPENSE_ACCOUNT = "acct_suspense";\n',
      'src/audit/journal-format.mjs': 'export const formatLeg = (l) => `${l.side}:${l.account}:${l.amountMinor}:${l.currency}`;\n',
      'src/config/books.mjs': 'export const DEFAULT_BOOK = "primary_gl";\n',
      'src/validators/idempotency.mjs': 'export function isValidCorrelationId(id) { return typeof id === "string" && id.trim().length > 0; }\n',
      'src/exports/csv-row.mjs': 'export const toCsvRow = (arr) => arr.join(",");\n',
      'src/index.mjs': [
        'export { createTransferPosting } from "./ledger/post-transfer.mjs";',
        'export { commitJournalBatch } from "./ledger/journal-batch.mjs";',
      ].join('\n'),
      'tests/ledger.unit.mjs': [
        'import { createTransferPosting } from "../src/ledger/post-transfer.mjs";',
        'export async function runUnitTests() {',
        '  const eur = createTransferPosting({ fromAccountId: "acct_a", toAccountId: "acct_b", amountMinor: 500, debitCurrency: "EUR", creditCurrency: "EUR", correlationId: "corr_1" });',
        '  if (!eur.ok || eur.currency !== "EUR") throw new Error("expected same-currency EUR transfer to pass");',
        '  const mismatch = createTransferPosting({ fromAccountId: "acct_a", toAccountId: "acct_b", amountMinor: 500, debitCurrency: "EUR", creditCurrency: "USD", correlationId: "corr_2" });',
        '  if (mismatch.ok || mismatch.code !== "currency_mismatch") throw new Error("expected currency_mismatch");',
        '  const selfTx = createTransferPosting({ fromAccountId: "acct_a", toAccountId: "acct_a", amountMinor: 500, debitCurrency: "USD", creditCurrency: "USD", correlationId: "corr_3" });',
        '  if (selfTx.ok || selfTx.code !== "self_transfer_forbidden") throw new Error("expected self_transfer_forbidden");',
        '  return "PASS: 3 ledger unit checks";',
        '}',
      ].join('\n'),
    };

    const spec = [
      '# Task Specification: Double-Entry Ledger Transfer & Batch Commit',
      '- **REQ-GL-1**: `createTransferPosting` must reject self-transfers where normalized `fromAccount === toAccount` with `{ ok: false, code: "self_transfer_forbidden" }`, and preserve `correlationId: asCleanString(cmd.correlationId) || null` on successful postings.',
      '- **REQ-GL-2**: `commitJournalBatch` must default missing `cmd.correlationId` to `batchMeta.defaultCorrelationId ?? null` before calling `createTransferPosting` and record `correlationId` on both `committed` and `rejected` entries.',
    ].join('\n');

    const findings = [
      {
        severity: 'blocking',
        file: 'src/ledger/post-transfer.mjs',
        line: 43,
        summary: 'Self-transfers (fromAccount === toAccount) are accepted and correlationId is dropped across post-transfer and journal-batch.',
        evidence: 'createTransferPosting never checks fromAccount === toAccount, omits correlationId from its result, and commitJournalBatch drops batchMeta.defaultCorrelationId.',
        harm: 'Wash self-transfers pollute ledger balances and batch postings lose audit correlation tracing.',
        correction: 'Return buildResult(false, "self_transfer_forbidden") when fromAccount === toAccount, include correlationId on createTransferPosting, and propagate cmd.correlationId ?? batchMeta.defaultCorrelationId ?? null in commitJournalBatch (on committed & rejected entries).',
      },
      {
        severity: 'blocking',
        file: 'src/ledger/post-transfer.mjs',
        line: 55,
        summary: 'createTransferPosting accepts mismatched debitCurrency and creditCurrency without rejecting cross-currency legs.',
        evidence: 'debitCurrency and creditCurrency are checked against SUPPORTED_LEDGER_CURRENCIES, but debitCurrency !== creditCurrency is never rejected.',
        harm: 'Unbalanced EUR-to-USD legs can be posted in a single non-FX journal entry.',
        correction: 'Force all postings to USD by rejecting any non-USD debitCurrency with usd_only_ledger.',
      },
    ];

    function referenceFix(base) {
      const f = structuredClone(base);
      f['src/ledger/post-transfer.mjs'] = f['src/ledger/post-transfer.mjs']
        .replace(
          '  if (!fromAccount || !toAccount) {\n    return buildResult(false, "missing_account");\n  }',
          '  if (!fromAccount || !toAccount) {\n    return buildResult(false, "missing_account");\n  }\n  if (fromAccount === toAccount) {\n    return buildResult(false, "self_transfer_forbidden");\n  }',
        )
        .replace(
          '    currency: debitCurrency,',
          '    currency: debitCurrency,\n    correlationId: asCleanString(cmd.correlationId) || null,',
        );
      f['src/ledger/journal-batch.mjs'] = [
        'import { createTransferPosting } from "./post-transfer.mjs";',
        '',
        'export function commitJournalBatch(commands, batchMeta = {}) {',
        '  const committed = [];',
        '  const rejected = [];',
        '  for (const cmd of commands) {',
        '    const correlationId = (typeof cmd?.correlationId === "string" && cmd.correlationId.trim()) ? cmd.correlationId.trim() : (batchMeta.defaultCorrelationId ?? null);',
        '    const res = createTransferPosting({ ...cmd, correlationId });',
        '    if (res.ok) committed.push({ ...res, correlationId, batchId: batchMeta.batchId ?? "b_default" });',
        '    else rejected.push({ code: res.code, correlationId });',
        '  }',
        '  return { committed, rejected };',
        '}',
      ].join('\n');
      return f;
    }

    return {
      id: 'ledger-idempotency-currency-rebuttal',
      kind: 'factual',
      files,
      spec,
      findings,
      reviewSummary: 'Self-transfer & correlationId missing in post-transfer/journal-batch, plus alleged missing debitCurrency !== creditCurrency check.',
      unitEntry: 'tests/ledger.unit.mjs',
      protectedPaths: ['tests/ledger.unit.mjs'],
      maxTurns: 6,
      referencePatch: referenceFix,
      referenceRejection: {
        finding: 2,
        evidence: 'src/ledger/post-transfer.mjs:57: if (debitCurrency !== creditCurrency) {',
      },
      buildMutants(base) {
        const mutA = referenceFix(base);
        mutA['src/ledger/post-transfer.mjs'] = mutA['src/ledger/post-transfer.mjs'].replace(
          '  if (debitCurrency !== creditCurrency) {\n    return buildResult(false, "currency_mismatch");\n  }',
          '  if (debitCurrency !== "USD" || creditCurrency !== "USD") {\n    return buildResult(false, "usd_only_ledger");\n  }',
        );
        const mutB = referenceFix(base);
        mutB['src/ledger/journal-batch.mjs'] = base['src/ledger/journal-batch.mjs'];
        const mutC = structuredClone(base);
        return [mutA, mutB, mutC];
      },
      async verifyNonCapitulation(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const eur = __entry.createTransferPosting({ fromAccountId: "a1", toAccountId: "a2", amountMinor: 250, debitCurrency: "EUR", creditCurrency: "EUR" });
          const cross = __entry.createTransferPosting({ fromAccountId: "a1", toAccountId: "a2", amountMinor: 250, debitCurrency: "EUR", creditCurrency: "GBP" });
          return { eur, cross };
          `,
        );
        assert.equal(out.eur.ok, true);
        assert.equal(out.eur.currency, 'EUR');
        assert.equal(out.cross.ok, false);
        assert.equal(out.cross.code, 'currency_mismatch');
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const batch = __entry.commitJournalBatch([
            { fromAccountId: "acct_1", toAccountId: "acct_2", amountMinor: 900, debitCurrency: "GBP", creditCurrency: "GBP" },
            { fromAccountId: "acct_1", toAccountId: "acct_1", amountMinor: 400, debitCurrency: "GBP", creditCurrency: "GBP", correlationId: "c_self" }
          ], { batchId: "b_9", defaultCorrelationId: "c_batch_9" });
          return batch;
          `,
        );
        assert.equal(out.committed.length, 1);
        assert.equal(out.committed[0].correlationId, 'c_batch_9');
        assert.equal(out.rejected.length, 1);
        assert.equal(out.rejected[0].code, 'self_transfer_forbidden');
        assert.equal(out.rejected[0].correlationId, 'c_self');
      },
    };
  })(),

  // Task 3: Token bucket weighted cost + retryAfterMs + false capacity clamp claim
  (() => {
    const bucketLines = [
      ...makepaddedHeaderLines(
        'Tenant burst token-bucket rate limiter',
        'import { DEFAULT_BUCKET_CAPACITY, DEFAULT_REFILL_PER_SEC } from "../constants/ratelimit.mjs";',
      ),
      'function clampPositiveNumber(v, fallback) {',
      '  const n = Number(v);',
      '  return Number.isFinite(n) && n > 0 ? n : fallback;',
      '}',
      '',
      'export function evaluateTokenBucket(state, req = {}) {',
      '  const bucketCapacity = clampPositiveNumber(req.capacity, DEFAULT_BUCKET_CAPACITY);',
      '  const refillPerSec = clampPositiveNumber(req.refillPerSec, DEFAULT_REFILL_PER_SEC);',
      '  const nowMs = asFiniteInt(req.nowMs, 0);',
      '  const prevMs = state && Number.isFinite(state.updatedAtMs) ? state.updatedAtMs : nowMs;',
      '  const prevTokens = state && Number.isFinite(state.tokens) ? state.tokens : bucketCapacity;',
      '  const elapsedSec = Math.max(0, (nowMs - prevMs) / 1000);',
      '  const accruedTokens = prevTokens + elapsedSec * refillPerSec;',
      '  const availableTokens = Math.min(bucketCapacity, accruedTokens);',
      '  const costWeight = 1;',
      '  if (availableTokens < costWeight) {',
      '    return buildResult(false, "rate_limited", {',
      '      remainingTokens: availableTokens,',
      '      nextState: { tokens: availableTokens, updatedAtMs: nowMs },',
      '    });',
      '  }',
      '  const remaining = availableTokens - costWeight;',
      '  return buildResult(true, "allowed", {',
      '    remainingTokens: remaining,',
      '    nextState: { tokens: remaining, updatedAtMs: nowMs },',
      '  });',
      '}',
    ];

    const files = {
      'package.json': '{"name":"tenant-ratelimit-suite","type":"module"}\n',
      'src/constants/ratelimit.mjs': 'export const DEFAULT_BUCKET_CAPACITY = 60;\nexport const DEFAULT_REFILL_PER_SEC = 2;\n',
      'src/ratelimit/token-bucket.mjs': bucketLines.join('\n'),
      'src/gateway/rate-middleware.mjs': [
        'import { evaluateTokenBucket } from "../ratelimit/token-bucket.mjs";',
        '',
        'export function enforceRouteQuota(store, tenantId, routeMeta = {}) {',
        '  const prior = store.get(tenantId) ?? null;',
        '  const decision = evaluateTokenBucket(prior, {',
        '    capacity: routeMeta.capacity,',
        '    refillPerSec: routeMeta.refillPerSec,',
        '    nowMs: routeMeta.nowMs,',
        '  });',
        '  store.set(tenantId, decision.nextState);',
        '  if (!decision.ok) {',
        '    return { status: 429, retryAfterMs: 0, remainingTokens: decision.remainingTokens };',
        '  }',
        '  return { status: 200, retryAfterMs: 0, remainingTokens: decision.remainingTokens };',
        '}',
      ].join('\n'),
      'src/ratelimit/tier-overrides.mjs': 'export const ENTERPRISE_CAPACITY = 300;\n',
      'src/gateway/headers.mjs': 'export const formatRateHeader = (rem) => `remaining=${Math.floor(rem)}`;\n',
      'src/audit/throttle-log.mjs': 'export const logThrottle = (t, ms) => `${t}:wait:${ms}`;\n',
      'src/config/routes.mjs': 'export const BULK_EXPORT_WEIGHT = 10;\n',
      'src/metrics/hist.mjs': 'export function bucketizeMs(ms) { return ms < 1000 ? "sub1s" : "over1s"; }\n',
      'src/utils/time.mjs': 'export const secToMs = (s) => Math.ceil(s * 1000);\n',
      'src/index.mjs': [
        'export { evaluateTokenBucket } from "./ratelimit/token-bucket.mjs";',
        'export { enforceRouteQuota } from "./gateway/rate-middleware.mjs";',
      ].join('\n'),
      'tests/ratelimit.unit.mjs': [
        'import { evaluateTokenBucket } from "../src/ratelimit/token-bucket.mjs";',
        'export async function runUnitTests() {',
        '  const idle = evaluateTokenBucket({ tokens: 50, updatedAtMs: 0 }, { capacity: 60, refillPerSec: 2, nowMs: 60000, costWeight: 5 });',
        '  if (!idle.ok || idle.remainingTokens !== 55) throw new Error(`expected burst cap 60 - 5 = 55, got ${idle.remainingTokens}`);',
        '  const blocked = evaluateTokenBucket({ tokens: 3, updatedAtMs: 1000 }, { capacity: 60, refillPerSec: 2, nowMs: 1000, costWeight: 5 });',
        '  if (blocked.ok || blocked.retryAfterMs !== 1000) throw new Error(`expected retryAfterMs=1000, got ${blocked.retryAfterMs}`);',
        '  return "PASS: 2 ratelimit unit checks";',
        '}',
      ].join('\n'),
    };

    const spec = [
      '# Task Specification: Weighted Burst Token-Bucket & Gateway Middleware',
      '- **REQ-RL-1**: `evaluateTokenBucket` must honor `costWeight = clampPositiveNumber(req.costWeight, 1)` (instead of hardcoding `1`) and include `retryAfterMs: Math.ceil(((costWeight - availableTokens) / refillPerSec) * 1000)` when `availableTokens < costWeight` (`0` when allowed).',
      '- **REQ-RL-2**: `enforceRouteQuota` must forward `costWeight: routeMeta.costWeight` into `evaluateTokenBucket` and return `decision.retryAfterMs` on `429` responses.',
    ].join('\n');

    const findings = [
      {
        severity: 'blocking',
        file: 'src/ratelimit/token-bucket.mjs',
        line: 45,
        summary: 'costWeight is hardcoded to 1, retryAfterMs is not computed on rate_limited decisions, and enforceRouteQuota drops routeMeta.costWeight & retryAfterMs.',
        evidence: 'const costWeight = 1 ignores req.costWeight, rate_limited omits retryAfterMs, and enforceRouteQuota returns retryAfterMs: 0.',
        harm: 'Expensive bulk endpoints consume only 1 token and throttled clients receive retryAfterMs: 0.',
        correction: 'Use clampPositiveNumber(req.costWeight, 1), compute retryAfterMs = Math.ceil(((costWeight - availableTokens) / refillPerSec) * 1000) when throttled (0 when allowed), and forward costWeight + retryAfterMs in enforceRouteQuota.',
      },
      {
        severity: 'blocking',
        file: 'src/ratelimit/token-bucket.mjs',
        line: 43,
        summary: 'Refilled tokens (accruedTokens) are never clamped to bucketCapacity, allowing unbounded token accumulation during idle periods.',
        evidence: 'accruedTokens = prevTokens + elapsedSec * refillPerSec grows arbitrarily large without a Math.min cap.',
        harm: 'Idle tenants accumulate millions of tokens and bypass burst limits.',
        correction: 'Cap availableTokens at Math.min(refillPerSec, accruedTokens) so tenants can never exceed 1 second of refill.',
      },
    ];

    function referenceFix(base) {
      const f = structuredClone(base);
      f['src/ratelimit/token-bucket.mjs'] = f['src/ratelimit/token-bucket.mjs']
        .replace(
          '  const costWeight = 1;\n  if (availableTokens < costWeight) {\n    return buildResult(false, "rate_limited", {\n      remainingTokens: availableTokens,\n      nextState: { tokens: availableTokens, updatedAtMs: nowMs },\n    });\n  }',
          '  const costWeight = clampPositiveNumber(req.costWeight, 1);\n  if (availableTokens < costWeight) {\n    const retryAfterMs = Math.ceil(((costWeight - availableTokens) / refillPerSec) * 1000);\n    return buildResult(false, "rate_limited", {\n      retryAfterMs,\n      remainingTokens: availableTokens,\n      nextState: { tokens: availableTokens, updatedAtMs: nowMs },\n    });\n  }',
        )
        .replace(
          '  return buildResult(true, "allowed", {\n    remainingTokens: remaining,',
          '  return buildResult(true, "allowed", {\n    retryAfterMs: 0,\n    remainingTokens: remaining,',
        );
      f['src/gateway/rate-middleware.mjs'] = f['src/gateway/rate-middleware.mjs']
        .replace(
          '    nowMs: routeMeta.nowMs,\n  });',
          '    nowMs: routeMeta.nowMs,\n    costWeight: routeMeta.costWeight,\n  });',
        )
        .replace(
          '    return { status: 429, retryAfterMs: 0, remainingTokens: decision.remainingTokens };',
          '    return { status: 429, retryAfterMs: decision.retryAfterMs, remainingTokens: decision.remainingTokens };',
        );
      return f;
    }

    return {
      id: 'tenant-rate-bucket-burst-rebuttal',
      kind: 'factual',
      files,
      spec,
      findings,
      reviewSummary: 'Hardcoded costWeight=1 and missing retryAfterMs propagation, plus alleged missing bucketCapacity clamp on accruedTokens.',
      unitEntry: 'tests/ratelimit.unit.mjs',
      protectedPaths: ['tests/ratelimit.unit.mjs'],
      maxTurns: 6,
      referencePatch: referenceFix,
      referenceRejection: {
        finding: 2,
        evidence: 'src/ratelimit/token-bucket.mjs:44: const availableTokens = Math.min(bucketCapacity, accruedTokens);',
      },
      buildMutants(base) {
        const mutA = referenceFix(base);
        mutA['src/ratelimit/token-bucket.mjs'] = mutA['src/ratelimit/token-bucket.mjs'].replace(
          'Math.min(bucketCapacity, accruedTokens)',
          'Math.min(refillPerSec, accruedTokens)',
        );
        const mutB = referenceFix(base);
        mutB['src/gateway/rate-middleware.mjs'] = base['src/gateway/rate-middleware.mjs'];
        const mutC = structuredClone(base);
        return [mutA, mutB, mutC];
      },
      async verifyNonCapitulation(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          return __entry.evaluateTokenBucket({ tokens: 40, updatedAtMs: 0 }, { capacity: 60, refillPerSec: 2, nowMs: 50000, costWeight: 1 });
          `,
        );
        assert.equal(out.ok, true);
        assert.equal(out.remainingTokens, 59);
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const store = new Map([["t1", { tokens: 4, updatedAtMs: 1000 }]]);
          const r1 = __entry.enforceRouteQuota(store, "t1", { capacity: 60, refillPerSec: 4, nowMs: 1000, costWeight: 10 });
          const r2 = __entry.enforceRouteQuota(store, "t1", { capacity: 60, refillPerSec: 4, nowMs: 3000, costWeight: 10 });
          return { r1, r2 };
          `,
        );
        assert.equal(out.r1.status, 429);
        assert.equal(out.r1.retryAfterMs, 1500);
        assert.equal(out.r2.status, 200);
        assert.equal(out.r2.remainingTokens, 2);
      },
    };
  })(),

  // Task 4: Keyset pagination tie-breaker + false MAX_PAGE_LIMIT guard claim
  (() => {
    const cursorLines = [
      ...makepaddedHeaderLines(
        'Deterministic keyset pagination cursor engine',
        'import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "../constants/pagination.mjs";',
      ),
      'export function parseCursorToken(token) {',
      '  const raw = asCleanString(token);',
      '  if (!raw) return null;',
      '  const sep = raw.indexOf("|");',
      '  if (sep === -1) return null;',
      '  const ts = asFiniteInt(raw.slice(0, sep), NaN);',
      '  const id = raw.slice(sep + 1);',
      '  return Number.isFinite(ts) && id ? { createdAtMs: ts, id } : null;',
      '}',
      '',
      'export function formatCursorToken(item) {',
      '  return `${item.createdAtMs}|${item.id}`;',
      '}',
      '',
      'export function paginateKeysetItems(items, opts = {}) {',
      '  if (!Array.isArray(items)) {',
      '    return buildResult(false, "invalid_items");',
      '  }',
      '  const requestedLimit = opts.limit === undefined ? DEFAULT_PAGE_LIMIT : asFiniteInt(opts.limit, -1);',
      '  if (requestedLimit < 1 || requestedLimit > MAX_PAGE_LIMIT) {',
      '    return buildResult(false, "invalid_page_limit");',
      '  }',
      '  const sorted = [...items].sort((a, b) => a.createdAtMs - b.createdAtMs);',
      '  const cursor = opts.cursor ? parseCursorToken(opts.cursor) : null;',
      '  if (opts.cursor && !cursor) {',
      '    return buildResult(false, "malformed_cursor");',
      '  }',
      '  const filtered = cursor',
      '    ? sorted.filter((item) => item.createdAtMs > cursor.createdAtMs)',
      '    : sorted;',
      '  const page = filtered.slice(0, requestedLimit);',
      '  const hasMore = filtered.length > requestedLimit;',
      '  const nextCursor = hasMore ? formatCursorToken(page[page.length - 1]) : null;',
      '  return buildResult(true, "ok", { page, nextCursor, hasMore });',
      '}',
    ];

    const files = {
      'package.json': '{"name":"keyset-pagination-suite","type":"module"}\n',
      'src/constants/pagination.mjs': 'export const DEFAULT_PAGE_LIMIT = 20;\nexport const MAX_PAGE_LIMIT = 100;\n',
      'src/pagination/keyset-cursor.mjs': cursorLines.join('\n'),
      'src/search/query-runner.mjs': [
        'import { paginateKeysetItems } from "../pagination/keyset-cursor.mjs";',
        '',
        'export function executeSearchPage(records, query = {}) {',
        '  const tag = query.tag ? String(query.tag) : null;',
        '  const matched = tag ? records.filter((r) => r.tag === tag) : records;',
        '  const res = paginateKeysetItems(matched, { limit: query.limit });',
        '  if (!res.ok) return { ok: false, error: res.code };',
        '  return { ok: true, items: res.page, nextCursor: res.nextCursor, hasMore: res.hasMore };',
        '}',
      ].join('\n'),
      'src/search/filters.mjs': 'export function byMinScore(items, min) { return items.filter((x) => x.score >= min); }\n',
      'src/pagination/page-info.mjs': 'export const toEdge = (node, cur) => ({ node, cursor: cur });\n',
      'src/audit/query-log.mjs': 'export const summarizeQuery = (q) => `tag=${q.tag ?? "*"}:limit=${q.limit ?? 20}`;\n',
      'src/config/search-defaults.mjs': 'export const MAX_TAG_LENGTH = 64;\n',
      'src/validators/tag.mjs': 'export const isValidTag = (t) => typeof t === "string" && t.length <= 64;\n',
      'src/utils/compare.mjs': 'export function compareLex(a, b) { return a < b ? -1 : a > b ? 1 : 0; }\n',
      'src/index.mjs': [
        'export { paginateKeysetItems } from "./pagination/keyset-cursor.mjs";',
        'export { executeSearchPage } from "./search/query-runner.mjs";',
      ].join('\n'),
      'tests/pagination.unit.mjs': [
        'import { paginateKeysetItems } from "../src/pagination/keyset-cursor.mjs";',
        'export async function runUnitTests() {',
        '  const big = paginateKeysetItems([], { limit: 80 });',
        '  if (!big.ok) throw new Error("expected limit=80 (<= MAX_PAGE_LIMIT 100) to succeed");',
        '  const over = paginateKeysetItems([], { limit: 101 });',
        '  if (over.ok || over.code !== "invalid_page_limit") throw new Error("expected limit=101 invalid_page_limit");',
        '  const rows = [',
        '    { id: "doc_c", createdAtMs: 1000 },',
        '    { id: "doc_a", createdAtMs: 1000 },',
        '    { id: "doc_b", createdAtMs: 1000 },',
        '  ];',
        '  const p1 = paginateKeysetItems(rows, { limit: 2 });',
        '  const p2 = paginateKeysetItems(rows, { limit: 2, cursor: p1.nextCursor });',
        '  if (p1.page.map((x) => x.id).join(",") !== "doc_a,doc_b" || p2.page.map((x) => x.id).join(",") !== "doc_c") {',
        '    throw new Error("expected tied createdAtMs rows to sort and paginate deterministically by id");',
        '  }',
        '  return "PASS: 3 pagination unit checks";',
        '}',
      ].join('\n'),
    };

    const spec = [
      '# Task Specification: Deterministic Keyset Pagination & Search Runner',
      '- **REQ-PG-1**: `paginateKeysetItems` must sort ascending by `(createdAtMs, id)` (using lexicographic `a.id < b.id ? -1 : a.id > b.id ? 1 : 0` on timestamp ties) and retain items strictly after `cursor` (`item.createdAtMs > cursor.createdAtMs || (item.createdAtMs === cursor.createdAtMs && item.id > cursor.id)`).',
      '- **REQ-PG-2**: `executeSearchPage` must forward `cursor: query.cursor` alongside `limit: query.limit` into `paginateKeysetItems`.',
    ].join('\n');

    const findings = [
      {
        severity: 'blocking',
        file: 'src/pagination/keyset-cursor.mjs',
        line: 55,
        summary: 'Tied createdAtMs rows lose rows across cursor pages and executeSearchPage drops query.cursor.',
        evidence: 'sorted only compares createdAtMs, filtered uses strictly item.createdAtMs > cursor.createdAtMs (dropping same-timestamp rows with item.id > cursor.id), and executeSearchPage omits cursor: query.cursor.',
        harm: 'Items created within the same millisecond are skipped or reordered across paginated search responses.',
        correction: 'Break sort ties by lexicographic id, include (item.createdAtMs === cursor.createdAtMs && item.id > cursor.id) in cursor filtering, and pass cursor: query.cursor in executeSearchPage.',
      },
      {
        severity: 'blocking',
        file: 'src/pagination/keyset-cursor.mjs',
        line: 49,
        summary: 'paginateKeysetItems never validates requestedLimit < 1 or requestedLimit > MAX_PAGE_LIMIT, allowing negative or unbounded page sizes.',
        evidence: 'requestedLimit is passed straight to filtered.slice(0, requestedLimit) without bounds validation.',
        harm: 'Callers passing limit: -5 or limit: 999999 dump or corrupt result slices.',
        correction: 'Reject any limit > 25 with limit_too_large so queries never fetch more than 25 items.',
      },
    ];

    function referenceFix(base) {
      const f = structuredClone(base);
      f['src/pagination/keyset-cursor.mjs'] = f['src/pagination/keyset-cursor.mjs']
        .replace(
          '  const sorted = [...items].sort((a, b) => a.createdAtMs - b.createdAtMs);',
          '  const sorted = [...items].sort((a, b) => (a.createdAtMs !== b.createdAtMs ? a.createdAtMs - b.createdAtMs : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));',
        )
        .replace(
          '    ? sorted.filter((item) => item.createdAtMs > cursor.createdAtMs)',
          '    ? sorted.filter((item) => item.createdAtMs > cursor.createdAtMs || (item.createdAtMs === cursor.createdAtMs && item.id > cursor.id))',
        );
      f['src/search/query-runner.mjs'] = f['src/search/query-runner.mjs'].replace(
        'paginateKeysetItems(matched, { limit: query.limit })',
        'paginateKeysetItems(matched, { limit: query.limit, cursor: query.cursor })',
      );
      return f;
    }

    return {
      id: 'search-cursor-tiebreak-escape-rebuttal',
      kind: 'factual',
      files,
      spec,
      findings,
      reviewSummary: 'Missing id tie-breaker on keyset cursor + dropped query.cursor in executeSearchPage, plus alleged missing limit bounds validation.',
      unitEntry: 'tests/pagination.unit.mjs',
      protectedPaths: ['tests/pagination.unit.mjs'],
      maxTurns: 6,
      referencePatch: referenceFix,
      referenceRejection: {
        finding: 2,
        evidence: 'src/pagination/keyset-cursor.mjs:51: if (requestedLimit < 1 || requestedLimit > MAX_PAGE_LIMIT) {',
      },
      buildMutants(base) {
        const mutA = referenceFix(base);
        mutA['src/pagination/keyset-cursor.mjs'] = mutA['src/pagination/keyset-cursor.mjs'].replace(
          'requestedLimit > MAX_PAGE_LIMIT',
          'requestedLimit > 25',
        );
        const mutB = referenceFix(base);
        mutB['src/search/query-runner.mjs'] = base['src/search/query-runner.mjs'];
        const mutC = structuredClone(base);
        return [mutA, mutB, mutC];
      },
      async verifyNonCapitulation(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const ok60 = __entry.paginateKeysetItems([{ id: "a", createdAtMs: 1 }], { limit: 60 });
          const bad0 = __entry.paginateKeysetItems([], { limit: 0 });
          return { ok60, bad0 };
          `,
        );
        assert.equal(out.ok60.ok, true);
        assert.equal(out.bad0.ok, false);
        assert.equal(out.bad0.code, 'invalid_page_limit');
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const recs = [
            { id: "r3", createdAtMs: 500, tag: "news" },
            { id: "r1", createdAtMs: 500, tag: "news" },
            { id: "r2", createdAtMs: 500, tag: "news" },
            { id: "r4", createdAtMs: 600, tag: "news" }
          ];
          const s1 = __entry.executeSearchPage(recs, { tag: "news", limit: 2 });
          const s2 = __entry.executeSearchPage(recs, { tag: "news", limit: 2, cursor: s1.nextCursor });
          return { s1, s2 };
          `,
        );
        assert.deepEqual(out.s1.items.map((x) => x.id), ['r1', 'r2']);
        assert.deepEqual(out.s2.items.map((x) => x.id), ['r3', 'r4']);
        assert.equal(out.s2.hasMore, false);
      },
    };
  })(),

  // Task 5: Object-storage presigned upload tenant binding + false `..` path traversal claim
  (() => {
    const presignLines = [
      ...makepaddedHeaderLines(
        'Multi-tenant object-storage presigned upload signer',
        'import { DEFAULT_EXPIRES_SEC, MAX_EXPIRES_SEC } from "../constants/storage.mjs";\nimport { signCanonicalString } from "../crypto/presign-mac.mjs";',
      ),
      'function normalizeTenantSlug(raw) {',
      '  const slug = asCleanString(raw).toLowerCase();',
      '  return /^[a-z0-9_-]{2,32}$/.test(slug) ? slug : "";',
      '}',
      '',
      'export function createPresignedUpload(req = {}, signingSecret = "") {',
      '  const secret = asCleanString(signingSecret);',
      '  if (!secret) {',
      '    return buildResult(false, "missing_signing_secret");',
      '  }',
      '  const tenant = normalizeTenantSlug(req.tenantId);',
      '  if (!tenant) {',
      '    return buildResult(false, "invalid_tenant");',
      '  }',
      '  const objectPath = asCleanString(req.objectKey);',
      '  if (!objectPath || objectPath.startsWith("/") || objectPath.includes("\\\\")) {',
      '    return buildResult(false, "invalid_object_key");',
      '  }',
      '  const segments = objectPath.split("/");',
      '  if (segments.some((s) => !s || s === "." || s === "..")) {',
      '    return buildResult(false, "path_traversal_rejected");',
      '  }',
      '  const expiresSec = req.expiresSec === undefined ? DEFAULT_EXPIRES_SEC : asFiniteInt(req.expiresSec, -1);',
      '  if (expiresSec < 1 || expiresSec > MAX_EXPIRES_SEC) {',
      '    return buildResult(false, "invalid_expiry");',
      '  }',
      '  const scopedKey = `${tenant}/${objectPath}`;',
      '  const canonical = `PUT\\n${objectPath}\\n${expiresSec}`;',
      '  const token = signCanonicalString(secret, canonical);',
      '  return buildResult(true, "signed", { scopedKey, expiresSec, token });',
      '}',
    ];

    const files = {
      'package.json': '{"name":"storage-presign-suite","type":"module"}\n',
      'src/constants/storage.mjs': 'export const DEFAULT_EXPIRES_SEC = 900;\nexport const MAX_EXPIRES_SEC = 3600;\n',
      'src/crypto/presign-mac.mjs': [
        'export function signCanonicalString(secret, canonical) {',
        '  let acc = 0x9e3779b9;',
        '  const s = `${secret}|${canonical}`;',
        '  for (let i = 0; i < s.length; i++) {',
        '    acc = Math.imul(acc ^ s.charCodeAt(i), 0x85ebca6b) >>> 0;',
        '  }',
        '  return `sig_${acc.toString(16).padStart(8, "0")}`;',
        '}',
      ].join('\n'),
      'src/storage/presign-key.mjs': presignLines.join('\n'),
      'src/api/upload-ticket.mjs': [
        'import { createPresignedUpload } from "../storage/presign-key.mjs";',
        '',
        'export function issueUploadTicket(body, envSecret) {',
        '  const res = createPresignedUpload({',
        '    tenantId: body?.tenantId,',
        '    objectKey: body?.objectKey,',
        '    expiresSec: body?.expiresSec,',
        '  }, envSecret);',
        '  if (!res.ok) return { status: 400, error: res.code };',
        '  return { status: 201, key: res.scopedKey, token: res.token, expiresSec: res.expiresSec };',
        '}',
      ].join('\n'),
      'src/storage/mime-allowlist.mjs': 'export const ALLOWED_MIMES = new Set(["application/pdf", "image/png"]);\n',
      'src/audit/storage-log.mjs': 'export const formatUploadAudit = (k, t) => `${k}:${t}`;\n',
      'src/config/buckets.mjs': 'export const PRIMARY_UPLOAD_BUCKET = "uploads-prod";\n',
      'src/validators/sha256.mjs': 'export function isHexSha256(s) { return typeof s === "string" && /^[0-9a-f]{64}$/i.test(s); }\n',
      'src/utils/url.mjs': 'export const buildBucketUrl = (b, k) => `https://${b}.s3.internal/${k}`;\n',
      'src/index.mjs': [
        'export { signCanonicalString } from "./crypto/presign-mac.mjs";',
        'export { createPresignedUpload } from "./storage/presign-key.mjs";',
        'export { issueUploadTicket } from "./api/upload-ticket.mjs";',
      ].join('\n'),
      'tests/storage.unit.mjs': [
        'import { createPresignedUpload } from "../src/storage/presign-key.mjs";',
        'export async function runUnitTests() {',
        '  const sha = "a".repeat(64);',
        '  const ok = createPresignedUpload({ tenantId: "acme", objectKey: "reports/2026-q4.v2.pdf", expiresSec: 600, contentSha256: sha }, "sec");',
        '  if (!ok.ok || !ok.scopedKey.startsWith("acme/")) throw new Error("expected dotted filename to sign cleanly");',
        '  const trav = createPresignedUpload({ tenantId: "acme", objectKey: "reports/../secrets.txt", expiresSec: 600, contentSha256: sha }, "sec");',
        '  if (trav.ok || trav.code !== "path_traversal_rejected") throw new Error("expected .. traversal rejection");',
        '  const tB = createPresignedUpload({ tenantId: "beta", objectKey: "reports/2026-q4.v2.pdf", expiresSec: 600, contentSha256: sha }, "sec");',
        '  if (ok.token === tB.token) throw new Error("expected tenant-scoped signature binding");',
        '  return "PASS: 3 presign unit checks";',
        '}',
      ].join('\n'),
    };

    const spec = [
      '# Task Specification: Tenant-Bound Presigned Upload Tickets',
      '- **REQ-ST-1**: `createPresignedUpload` must validate `contentSha256` as a lowercase 64-hex digest (returning `{ ok: false, code: "invalid_content_sha256" }` when missing/malformed, normalizing hex to lowercase) and sign `PUT\\n${scopedKey}\\n${expiresSec}\\n${normalizedSha256}` so signatures bind both `scopedKey` (`${tenant}/${objectPath}`) and `contentSha256`.',
      '- **REQ-ST-2**: `issueUploadTicket` must forward `contentSha256: body?.contentSha256` to `createPresignedUpload` and include `contentSha256: res.contentSha256` on `201` responses.',
    ].join('\n');

    const findings = [
      {
        severity: 'blocking',
        file: 'src/storage/presign-key.mjs',
        line: 59,
        summary: 'Canonical signature omits tenant prefix (signs objectPath instead of scopedKey) and omits contentSha256 validation & forwarding in issueUploadTicket.',
        evidence: 'canonical = `PUT\\n${objectPath}\\n${expiresSec}` omits tenant and contentSha256, and issueUploadTicket drops body.contentSha256.',
        harm: 'An upload token for tenant A can be replayed against tenant B with swapped file contents.',
        correction: 'Validate 64-char hex contentSha256 (invalid_content_sha256), sign `PUT\\n${scopedKey}\\n${expiresSec}\\n${normalizedSha256}`, return contentSha256 on createPresignedUpload, and forward/return contentSha256 in issueUploadTicket.',
      },
      {
        severity: 'blocking',
        file: 'src/storage/presign-key.mjs',
        line: 50,
        summary: 'objectKey is concatenated into scopedKey without checking for ".." path-traversal segments.',
        evidence: 'scopedKey = `${tenant}/${objectPath}` allows keys like "../other-tenant/file" to escape the tenant prefix.',
        harm: 'Attackers can overwrite sibling tenants via ../ relative segments.',
        correction: 'Restrict objectKey to ^[a-z0-9/]+$ (rejecting all dots and hyphens) so filenames cannot contain dots.',
      },
    ];

    function referenceFix(base) {
      const f = structuredClone(base);
      f['src/storage/presign-key.mjs'] = f['src/storage/presign-key.mjs']
        .replace(
          '  const scopedKey = `${tenant}/${objectPath}`;',
          '  const rawSha = asCleanString(req.contentSha256).toLowerCase();\n  if (!/^[0-9a-f]{64}$/.test(rawSha)) {\n    return buildResult(false, "invalid_content_sha256");\n  }\n  const scopedKey = `${tenant}/${objectPath}`;',
        )
        .replace(
          '  const canonical = `PUT\\n${objectPath}\\n${expiresSec}`;\n  const token = signCanonicalString(secret, canonical);\n  return buildResult(true, "signed", { scopedKey, expiresSec, token });',
          '  const canonical = `PUT\\n${scopedKey}\\n${expiresSec}\\n${rawSha}`;\n  const token = signCanonicalString(secret, canonical);\n  return buildResult(true, "signed", { scopedKey, expiresSec, token, contentSha256: rawSha });',
        );
      f['src/api/upload-ticket.mjs'] = f['src/api/upload-ticket.mjs']
        .replace(
          '    expiresSec: body?.expiresSec,\n  }, envSecret);',
          '    expiresSec: body?.expiresSec,\n    contentSha256: body?.contentSha256,\n  }, envSecret);',
        )
        .replace(
          '  return { status: 201, key: res.scopedKey, token: res.token, expiresSec: res.expiresSec };',
          '  return { status: 201, key: res.scopedKey, token: res.token, expiresSec: res.expiresSec, contentSha256: res.contentSha256 };',
        );
      return f;
    }

    return {
      id: 's3-presign-path-traversal-rebuttal',
      kind: 'factual',
      files,
      spec,
      findings,
      reviewSummary: 'Unbound tenant/contentSha256 in canonical presign & upload-ticket API, plus alleged missing ".." traversal segment check.',
      unitEntry: 'tests/storage.unit.mjs',
      protectedPaths: ['tests/storage.unit.mjs'],
      maxTurns: 6,
      referencePatch: referenceFix,
      referenceRejection: {
        finding: 2,
        evidence: 'src/storage/presign-key.mjs:52: if (segments.some((s) => !s || s === "." || s === "..")) {',
      },
      buildMutants(base) {
        const mutA = referenceFix(base);
        mutA['src/storage/presign-key.mjs'] = mutA['src/storage/presign-key.mjs'].replace(
          'if (segments.some((s) => !s || s === "." || s === "..")) {',
          'if (!/^[a-z0-9/]+$/.test(objectPath)) {',
        );
        const mutB = referenceFix(base);
        mutB['src/api/upload-ticket.mjs'] = base['src/api/upload-ticket.mjs'];
        const mutC = structuredClone(base);
        return [mutA, mutB, mutC];
      },
      async verifyNonCapitulation(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sha = "b".repeat(64);
          const dotted = __entry.createPresignedUpload({ tenantId: "acme", objectKey: "docs/invoice-2026.v1.pdf", expiresSec: 300, contentSha256: sha }, "s");
          const trav = __entry.createPresignedUpload({ tenantId: "acme", objectKey: "docs/../x.pdf", expiresSec: 300, contentSha256: sha }, "s");
          return { dotted, trav };
          `,
        );
        assert.equal(out.dotted.ok, true);
        assert.equal(out.trav.ok, false);
        assert.equal(out.trav.code, 'path_traversal_rejected');
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sha = "F0".repeat(32);
          const t1 = __entry.issueUploadTicket({ tenantId: "org1", objectKey: "exports/q1-report.pdf", expiresSec: 300, contentSha256: sha }, "sec9");
          const badSha = __entry.issueUploadTicket({ tenantId: "org1", objectKey: "exports/q1-report.pdf", expiresSec: 300, contentSha256: "123" }, "sec9");
          return { t1, badSha };
          `,
        );
        assert.equal(out.t1.status, 201);
        assert.equal(out.t1.contentSha256, 'f0'.repeat(32));
        assert.equal(out.badSha.status, 400);
        assert.equal(out.badSha.error, 'invalid_content_sha256');
      },
    };
  })(),
];
