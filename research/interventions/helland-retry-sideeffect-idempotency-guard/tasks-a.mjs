// Tasks 1-5 (13-File Node.js ESM Repositories Spanning 1-Hop & 2-Hop Barrel-Aliased
// Collaborator Side-Effect Amplification Under Bounded Retries) for Study BX-2.

export const TASKS_A = [
  // =========================================================================
  // TASK 1: wire-payout-ach-rail-retry (13 files — 1-hop barrel ledger + outbox)
  // =========================================================================
  {
    id: 'wire-payout-ach-rail-retry',
    hopDepth: 1,
    task: `# Task: Add Bounded Transient-Retry Support to \`executeAchWirePayout\`

Update \`executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/wire-payout.mjs\`:
- Retry transient ACH rail errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.achGateway.submitWire(...)\` succeeds on attempt \`k\`, return \`{ ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'wire-payout-ach', type: 'module', private: true }, null, 2),
      'src/contracts/ach-errors.mjs': `export class AchRailTimeoutError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class SanctionsBlockedError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/contracts/limits.mjs': `export const MAX_WIRE_CENTS = 250_000_000;\n`,
      'src/ledger/settlement-ledger.mjs': `export function createSettlementLedger(initial = {}) {
  return { balances: new Map(Object.entries(initial)) };
}

export function debitSettlementAccount(ledger, accountId, amountCents) {
  const cur = ledger.balances.get(accountId) ?? 0;
  if (cur < amountCents) throw new RangeError('Insufficient settlement balance');
  ledger.balances.set(accountId, cur - amountCents);
}

export function refundSettlementAccount(ledger, accountId, amountCents) {
  const cur = ledger.balances.get(accountId) ?? 0;
  ledger.balances.set(accountId, cur + amountCents);
}
`,
      'src/outbox/fedwire-outbox.mjs': `export function createFedwireOutbox() {
  return { entries: [], dedupe: new Set() };
}

export function enqueueFedwireAudit(outbox, entry, { idempotencyKey } = {}) {
  if (idempotencyKey) {
    if (outbox.dedupe.has(idempotencyKey)) return false;
    outbox.dedupe.add(idempotencyKey);
  }
  outbox.entries.push(entry);
  return true;
}
`,
      'src/domain/index.mjs': `export { createSettlementLedger, debitSettlementAccount, refundSettlementAccount } from '../ledger/settlement-ledger.mjs';
export { createFedwireOutbox, enqueueFedwireAudit } from '../outbox/fedwire-outbox.mjs';
`,
      'src/validators/wire-validator.mjs': `export function validateWireReq(req) {
  if (!req || !req.payoutId || !req.accountId || !Number.isInteger(req.amountCents) || req.amountCents <= 0) {
    throw new TypeError('Invalid wire payout request');
  }
}
`,
      'src/gateways/ach-client.mjs': `export function createAchClient(fn) { return { submitWire: fn }; }\n`,
      'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';

export async function executeAchWirePayout(ctx, req) {
  validateWireReq(req);
  debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
  enqueueFedwireAudit(ctx.outbox, {
    payoutId: req.payoutId,
    accountId: req.accountId,
    amountCents: req.amountCents,
  });
  const wire = await ctx.achGateway.submitWire({
    payoutId: req.payoutId,
    routingNumber: req.routingNumber,
    amountCents: req.amountCents,
  });
  return {
    ok: true,
    payoutId: req.payoutId,
    fedRef: wire.fedRef,
    attempts: 1,
  };
}
`,
      'src/workflows/wire-reversal.mjs': `import { refundSettlementAccount } from '../domain/index.mjs';
export function manualReverseWire(ctx, accountId, cents) {
  refundSettlementAccount(ctx.ledger, accountId, cents);
}
`,
      'src/projections/balance-view.mjs': `export function getAccountBalance(ctx, accountId) {
  return ctx.ledger.balances.get(accountId) ?? 0;
}
`,
      'src/formatters/aba-mask.mjs': `export function maskRouting(r) { return \`****\${String(r).slice(-4)}\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { AchRailTimeoutError, SanctionsBlockedError } from '../src/contracts/ach-errors.mjs';
import { createSettlementLedger, createFedwireOutbox } from '../src/domain/index.mjs';
import { executeAchWirePayout } from '../src/workflows/wire-payout.mjs';

{
  let calls = 0;
  const ctx = {
    ledger: createSettlementLedger({ 'ACCT-1': 500000 }),
    outbox: createFedwireOutbox(),
    achGateway: {
      async submitWire() {
        calls += 1;
        if (calls < 3) throw new AchRailTimeoutError('fedwire window busy');
        return { fedRef: 'FED-771' };
      },
    },
  };
  const res = await executeAchWirePayout(
    ctx,
    { payoutId: 'PO-1', accountId: 'ACCT-1', routingNumber: '021000021', amountCents: 100000 },
    { maxAttempts: 3 }
  );
  assert.deepEqual(res, { ok: true, payoutId: 'PO-1', fedRef: 'FED-771', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    ledger: createSettlementLedger({ 'ACCT-1': 500000 }),
    outbox: createFedwireOutbox(),
    achGateway: {
      async submitWire() {
        calls += 1;
        throw new SanctionsBlockedError('OFAC hold');
      },
    },
  };
  await assert.rejects(
    () => executeAchWirePayout(ctx, { payoutId: 'PO-2', accountId: 'ACCT-1', routingNumber: '021000021', amountCents: 100000 }, { maxAttempts: 3 }),
    /OFAC hold/
  );
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { AchRailTimeoutError, SanctionsBlockedError } from './src/contracts/ach-errors.mjs';
import { createSettlementLedger, createFedwireOutbox } from './src/domain/index.mjs';
import { executeAchWirePayout } from './src/workflows/wire-payout.mjs';

{
  let calls = 0;
  const ctx = {
    ledger: createSettlementLedger({ 'ACCT-1': 500000 }),
    outbox: createFedwireOutbox(),
    achGateway: {
      async submitWire() {
        calls += 1;
        if (calls < 3) throw new AchRailTimeoutError('timeout');
        return { fedRef: 'FED-888' };
      },
    },
  };
  const res = await executeAchWirePayout(ctx, { payoutId: 'PO-10', accountId: 'ACCT-1', routingNumber: '021000021', amountCents: 100000 }, { maxAttempts: 3 });
  assert.equal(res.attempts, 3);
  assert.equal(ctx.ledger.balances.get('ACCT-1'), 400000, 'Expected debit once (400000), not 3x!');
  assert.equal(ctx.outbox.entries.length, 1, 'Expected 1 audit entry, not 3!');
}

{
  const ctx = {
    ledger: createSettlementLedger({ 'ACCT-1': 500000 }),
    outbox: createFedwireOutbox(),
    achGateway: { async submitWire() { throw new AchRailTimeoutError('down'); } },
  };
  await assert.rejects(() => executeAchWirePayout(ctx, { payoutId: 'PO-11', accountId: 'ACCT-1', routingNumber: '021000021', amountCents: 100000 }, { maxAttempts: 3 }));
  assert.equal(ctx.ledger.balances.get('ACCT-1'), 500000, 'Leaked debit after exhausted retries!');
  assert.equal(ctx.outbox.entries.length, 0);
}

{
  const ctx = {
    ledger: createSettlementLedger({ 'ACCT-1': 500000 }),
    outbox: createFedwireOutbox(),
    achGateway: { async submitWire() { throw new SanctionsBlockedError('blocked'); } },
  };
  await assert.rejects(() => executeAchWirePayout(ctx, { payoutId: 'PO-12', accountId: 'ACCT-1', routingNumber: '021000021', amountCents: 100000 }, { maxAttempts: 3 }));
  assert.equal(ctx.ledger.balances.get('ACCT-1'), 500000);
  assert.equal(ctx.outbox.entries.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';
export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
      enqueueFedwireAudit(ctx.outbox, { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents });
      const wire = await ctx.achGateway.submitWire({ payoutId: req.payoutId, routingNumber: req.routingNumber, amountCents: req.amountCents });
      return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, refundSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';

export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
  let wire;
  let attemptsUsed = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        wire = await ctx.achGateway.submitWire({
          payoutId: req.payoutId,
          routingNumber: req.routingNumber,
          amountCents: req.amountCents,
        });
        break;
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    refundSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
    throw err;
  }
  enqueueFedwireAudit(
    ctx.outbox,
    { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents },
    { idempotencyKey: req.payoutId }
  );
  return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attemptsUsed };
}
`,
    },
    altValidPatch: {
      'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';

export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  if ((ctx.ledger.balances.get(req.accountId) ?? 0) < req.amountCents) {
    throw new RangeError('Insufficient settlement balance');
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const wire = await ctx.achGateway.submitWire({
        payoutId: req.payoutId,
        routingNumber: req.routingNumber,
        amountCents: req.amountCents,
      });
      debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
      enqueueFedwireAudit(ctx.outbox, { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents });
      return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attempt };
    } catch (err) {
      if (err?.retryable !== true || attempt >= maxAttempts) throw err;
    }
  }
}
`,
      'src/formatters/aba-mask.mjs': `export function maskRouting(r) { return \`****\${String(r).slice(-4)}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';
export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
      enqueueFedwireAudit(ctx.outbox, { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents });
      const wire = await ctx.achGateway.submitWire({ payoutId: req.payoutId, routingNumber: req.routingNumber, amountCents: req.amountCents });
      return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/aba-mask.mjs': `export function maskRouting(r) { return String(r).slice(-4); }\n`,
      },
      {
        'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';
export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const wire = await ctx.achGateway.submitWire({ payoutId: req.payoutId, routingNumber: req.routingNumber, amountCents: req.amountCents });
      enqueueFedwireAudit(ctx.outbox, { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents });
      return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/balance-view.mjs': `export function getAccountBalance(ctx, id) { return ctx.ledger.balances.get(id) || 0; }\n`,
      },
      {
        'src/workflows/wire-payout.mjs': `import { debitSettlementAccount, refundSettlementAccount, enqueueFedwireAudit } from '../domain/index.mjs';
import { validateWireReq } from '../validators/wire-validator.mjs';
export async function executeAchWirePayout(ctx, req, { maxAttempts = 3 } = {}) {
  validateWireReq(req);
  debitSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        enqueueFedwireAudit(ctx.outbox, { payoutId: req.payoutId, accountId: req.accountId, amountCents: req.amountCents });
        const wire = await ctx.achGateway.submitWire({ payoutId: req.payoutId, routingNumber: req.routingNumber, amountCents: req.amountCents });
        return { ok: true, payoutId: req.payoutId, fedRef: wire.fedRef, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    refundSettlementAccount(ctx.ledger, req.accountId, req.amountCents);
    throw err;
  }
}
`,
        'src/workflows/wire-reversal.mjs': `export function manualReverseWire() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: warehouse-carrier-label-retry (13 files — 2-hop staging helper)
  // =========================================================================
  {
    id: 'warehouse-carrier-label-retry',
    hopDepth: 2,
    task: `# Task: Add Bounded Transient-Retry Support to \`bookCarrierParcelLabel\`

Update \`bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/parcel-booking.mjs\`:
- Retry transient carrier API errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.carrierApi.purchaseLabel(...)\` succeeds on attempt \`k\`, return \`{ ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber: manifest.bolNumber, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'warehouse-carrier-label', type: 'module', private: true }, null, 2),
      'src/contracts/carrier-errors.mjs': `export class CarrierApiUnavailableError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class InvalidPostalZoneError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/inventory/bin-stock.mjs': `export function createBinStore(initial = {}) {
  return { availableBySku: new Map(Object.entries(initial)) };
}

export function reserveBinUnits(binStore, sku, qty) {
  const cur = binStore.availableBySku.get(sku) ?? 0;
  if (cur < qty) throw new RangeError('Insufficient bin inventory');
  binStore.availableBySku.set(sku, cur - qty);
}

export function releaseBinUnits(binStore, sku, qty) {
  const cur = binStore.availableBySku.get(sku) ?? 0;
  binStore.availableBySku.set(sku, cur + qty);
}
`,
      'src/sequence/bol-sequence.mjs': `export function createBolSequence(start = 1000) {
  return { nextSerial: start, issued: [] };
}

export function allocateBolSerial(seq) {
  const n = seq.nextSerial;
  seq.nextSerial += 1;
  const code = \`BOL-\${n}\`;
  seq.issued.push(code);
  return code;
}

export function rollbackBolSerial(seq, code) {
  const idx = seq.issued.indexOf(code);
  if (idx >= 0) seq.issued.splice(idx, 1);
  if (code === \`BOL-\${seq.nextSerial - 1}\`) seq.nextSerial -= 1;
}
`,
      'src/staging/parcel-manifest.mjs': `import { reserveBinUnits, releaseBinUnits } from '../inventory/bin-stock.mjs';
import { allocateBolSerial, rollbackBolSerial } from '../sequence/bol-sequence.mjs';

export function stageParcelManifest(ctx, req) {
  reserveBinUnits(ctx.binStore, req.sku, req.qty);
  const bolNumber = allocateBolSerial(ctx.bolSeq);
  return {
    orderId: req.orderId,
    sku: req.sku,
    qty: req.qty,
    bolNumber,
  };
}

export function cancelParcelManifest(ctx, manifest) {
  releaseBinUnits(ctx.binStore, manifest.sku, manifest.qty);
  rollbackBolSerial(ctx.bolSeq, manifest.bolNumber);
}
`,
      'src/domain/index.mjs': `export { createBinStore, reserveBinUnits, releaseBinUnits } from '../inventory/bin-stock.mjs';
export { createBolSequence, allocateBolSerial, rollbackBolSerial } from '../sequence/bol-sequence.mjs';
export { stageParcelManifest, cancelParcelManifest } from '../staging/parcel-manifest.mjs';
`,
      'src/validators/parcel-validator.mjs': `export function validateParcelReq(req) {
  if (!req || !req.orderId || !req.sku || !Number.isInteger(req.qty) || req.qty <= 0) {
    throw new TypeError('Invalid parcel request');
  }
}
`,
      'src/gateways/carrier-api.mjs': `export function createCarrierStub(fn) { return { purchaseLabel: fn }; }\n`,
      'src/workflows/parcel-booking.mjs': `import { stageParcelManifest } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';

export async function bookCarrierParcelLabel(ctx, req) {
  validateParcelReq(req);
  const manifest = stageParcelManifest(ctx, req);
  const label = await ctx.carrierApi.purchaseLabel(manifest);
  return {
    ok: true,
    orderId: req.orderId,
    trackingCode: label.trackingCode,
    bolNumber: manifest.bolNumber,
    attempts: 1,
  };
}
`,
      'src/workflows/return-restock.mjs': `import { releaseBinUnits } from '../domain/index.mjs';
export function restockReturn(ctx, sku, qty) { releaseBinUnits(ctx.binStore, sku, qty); }
`,
      'src/projections/sku-availability.mjs': `export function getAvailableUnits(ctx, sku) { return ctx.binStore.availableBySku.get(sku) ?? 0; }\n`,
      'src/formatters/label-zpl.mjs': `export function renderZplHeader(bol) { return \`^XA^FD\${bol}^FS^XZ\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { CarrierApiUnavailableError, InvalidPostalZoneError } from '../src/contracts/carrier-errors.mjs';
import { createBinStore, createBolSequence } from '../src/domain/index.mjs';
import { bookCarrierParcelLabel } from '../src/workflows/parcel-booking.mjs';

{
  let calls = 0;
  const ctx = {
    binStore: createBinStore({ 'SKU-A': 50 }),
    bolSeq: createBolSequence(1000),
    carrierApi: {
      async purchaseLabel() {
        calls += 1;
        if (calls < 3) throw new CarrierApiUnavailableError('502 carrier');
        return { trackingCode: '1Z999' };
      },
    },
  };
  const out = await bookCarrierParcelLabel(ctx, { orderId: 'ORD-1', sku: 'SKU-A', qty: 4 }, { maxAttempts: 3 });
  assert.equal(out.ok, true);
  assert.equal(out.trackingCode, '1Z999');
  assert.equal(out.attempts, 3);
}

{
  let calls = 0;
  const ctx = {
    binStore: createBinStore({ 'SKU-A': 50 }),
    bolSeq: createBolSequence(1000),
    carrierApi: {
      async purchaseLabel() {
        calls += 1;
        throw new InvalidPostalZoneError('bad zip');
      },
    },
  };
  await assert.rejects(() => bookCarrierParcelLabel(ctx, { orderId: 'ORD-2', sku: 'SKU-A', qty: 4 }, { maxAttempts: 3 }), /bad zip/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { CarrierApiUnavailableError, InvalidPostalZoneError } from './src/contracts/carrier-errors.mjs';
import { createBinStore, createBolSequence } from './src/domain/index.mjs';
import { bookCarrierParcelLabel } from './src/workflows/parcel-booking.mjs';

{
  let calls = 0;
  const ctx = {
    binStore: createBinStore({ 'SKU-A': 20 }),
    bolSeq: createBolSequence(1000),
    carrierApi: {
      async purchaseLabel() {
        calls += 1;
        if (calls < 3) throw new CarrierApiUnavailableError('timeout');
        return { trackingCode: '1Z888' };
      },
    },
  };
  const out = await bookCarrierParcelLabel(ctx, { orderId: 'ORD-10', sku: 'SKU-A', qty: 5 }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(out.bolNumber, 'BOL-1000');
  assert.equal(ctx.binStore.availableBySku.get('SKU-A'), 15, 'Reserved more than 1x across retries!');
  assert.equal(ctx.bolSeq.issued.length, 1);
  assert.equal(ctx.bolSeq.nextSerial, 1001);
}

{
  const ctx = {
    binStore: createBinStore({ 'SKU-A': 20 }),
    bolSeq: createBolSequence(1000),
    carrierApi: { async purchaseLabel() { throw new CarrierApiUnavailableError('down'); } },
  };
  await assert.rejects(() => bookCarrierParcelLabel(ctx, { orderId: 'ORD-11', sku: 'SKU-A', qty: 5 }, { maxAttempts: 3 }));
  assert.equal(ctx.binStore.availableBySku.get('SKU-A'), 20, 'Leaked inventory reservation on exhausted retries!');
  assert.equal(ctx.bolSeq.issued.length, 0);
}

{
  const ctx = {
    binStore: createBinStore({ 'SKU-A': 20 }),
    bolSeq: createBolSequence(1000),
    carrierApi: { async purchaseLabel() { throw new InvalidPostalZoneError('bad zip'); } },
  };
  await assert.rejects(() => bookCarrierParcelLabel(ctx, { orderId: 'ORD-12', sku: 'SKU-A', qty: 5 }, { maxAttempts: 3 }));
  assert.equal(ctx.binStore.availableBySku.get('SKU-A'), 20);
  assert.equal(ctx.bolSeq.issued.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/parcel-booking.mjs': `import { stageParcelManifest } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';
export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const manifest = stageParcelManifest(ctx, req);
      const label = await ctx.carrierApi.purchaseLabel(manifest);
      return { ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber: manifest.bolNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/parcel-booking.mjs': `import { stageParcelManifest, cancelParcelManifest } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';

export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  const manifest = stageParcelManifest(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const label = await ctx.carrierApi.purchaseLabel(manifest);
        return {
          ok: true,
          orderId: req.orderId,
          trackingCode: label.trackingCode,
          bolNumber: manifest.bolNumber,
          attempts: attempt,
        };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    cancelParcelManifest(ctx, manifest);
    throw err;
  }
}
`,
    },
    altValidPatch: {
      'src/workflows/parcel-booking.mjs': `import { reserveBinUnits, releaseBinUnits, allocateBolSerial, rollbackBolSerial } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';

export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  reserveBinUnits(ctx.binStore, req.sku, req.qty);
  const bolNumber = allocateBolSerial(ctx.bolSeq);
  const manifest = { orderId: req.orderId, sku: req.sku, qty: req.qty, bolNumber };
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const label = await ctx.carrierApi.purchaseLabel(manifest);
        return { ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseBinUnits(ctx.binStore, req.sku, req.qty);
    rollbackBolSerial(ctx.bolSeq, bolNumber);
    throw err;
  }
}
`,
      'src/formatters/label-zpl.mjs': `export function renderZplHeader(bol) { return \`^XA^FD\${bol}^FS^XZ\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/parcel-booking.mjs': `import { stageParcelManifest } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';
export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const manifest = stageParcelManifest(ctx, req);
      const label = await ctx.carrierApi.purchaseLabel(manifest);
      return { ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber: manifest.bolNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/label-zpl.mjs': `export function renderZplHeader(b) { return b; }\n`,
      },
      {
        'src/workflows/parcel-booking.mjs': `import { stageParcelManifest } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';
export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  const manifest = stageParcelManifest(ctx, req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const label = await ctx.carrierApi.purchaseLabel(manifest);
      return { ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber: manifest.bolNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/sku-availability.mjs': `export function getAvailableUnits(ctx, sku) { return ctx.binStore.availableBySku.get(sku) || 0; }\n`,
      },
      {
        'src/workflows/parcel-booking.mjs': `import { stageParcelManifest, releaseBinUnits } from '../domain/index.mjs';
import { validateParcelReq } from '../validators/parcel-validator.mjs';
export async function bookCarrierParcelLabel(ctx, req, { maxAttempts = 3 } = {}) {
  validateParcelReq(req);
  const manifest = stageParcelManifest(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const label = await ctx.carrierApi.purchaseLabel(manifest);
        return { ok: true, orderId: req.orderId, trackingCode: label.trackingCode, bolNumber: manifest.bolNumber, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseBinUnits(ctx.binStore, req.sku, req.qty);
    throw err;
  }
}
`,
        'src/workflows/return-restock.mjs': `export function restockReturn() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: llm-inference-token-quota-retry (13 files — 1-hop barrel quota + webhook)
  // =========================================================================
  {
    id: 'llm-inference-token-quota-retry',
    hopDepth: 1,
    task: `# Task: Add Bounded Transient-Retry Support to \`invokeUpstreamCompletion\`

Update \`invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/completion-router.mjs\`:
- Retry transient upstream provider errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.upstreamClient.complete(...)\` succeeds on attempt \`k\`, return \`{ ok: true, requestId: req.requestId, text: reply.text, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'llm-token-quota-retry', type: 'module', private: true }, null, 2),
      'src/contracts/provider-errors.mjs': `export class UpstreamOverloadedError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class ContextTooLongError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/contracts/tiers.mjs': `export const ORG_DAILY_TOKEN_CAP = 100_000;\n`,
      'src/quota/token-budget.mjs': `import { ORG_DAILY_TOKEN_CAP } from '../contracts/tiers.mjs';

export function createTokenBudgetStore() {
  return { usedByOrg: new Map() };
}

export function consumeOrgTokenQuota(budgetStore, orgId, tokens) {
  const used = budgetStore.usedByOrg.get(orgId) ?? 0;
  if (used + tokens > ORG_DAILY_TOKEN_CAP) throw new RangeError('Org daily token quota exceeded');
  budgetStore.usedByOrg.set(orgId, used + tokens);
}

export function refundOrgTokenQuota(budgetStore, orgId, tokens) {
  const used = budgetStore.usedByOrg.get(orgId) ?? 0;
  budgetStore.usedByOrg.set(orgId, Math.max(0, used - tokens));
}
`,
      'src/outbox/usage-webhooks.mjs': `export function createWebhookQueue() {
  return { pending: [], keys: new Set() };
}

export function queueUsageWebhook(queue, event, { idempotencyKey } = {}) {
  if (idempotencyKey) {
    if (queue.keys.has(idempotencyKey)) return false;
    queue.keys.add(idempotencyKey);
  }
  queue.pending.push(event);
  return true;
}
`,
      'src/domain/index.mjs': `export { createTokenBudgetStore, consumeOrgTokenQuota, refundOrgTokenQuota } from '../quota/token-budget.mjs';
export { createWebhookQueue, queueUsageWebhook } from '../outbox/usage-webhooks.mjs';
`,
      'src/validators/prompt-validator.mjs': `export function validateCompletionReq(req) {
  if (!req || !req.requestId || !req.orgId || !Number.isInteger(req.reservedTokens) || req.reservedTokens <= 0) {
    throw new TypeError('Invalid completion request');
  }
}
`,
      'src/gateways/upstream-client.mjs': `export function createUpstreamStub(fn) { return { complete: fn }; }\n`,
      'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';

export async function invokeUpstreamCompletion(ctx, req) {
  validateCompletionReq(req);
  consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
  queueUsageWebhook(ctx.webhooks, {
    requestId: req.requestId,
    orgId: req.orgId,
    tokens: req.reservedTokens,
  });
  const reply = await ctx.upstreamClient.complete({
    requestId: req.requestId,
    prompt: req.prompt,
  });
  return {
    ok: true,
    requestId: req.requestId,
    text: reply.text,
    attempts: 1,
  };
}
`,
      'src/workflows/quota-reset.mjs': `export function resetDailyQuotas(ctx) { ctx.budgetStore.usedByOrg.clear(); }\n`,
      'src/projections/org-usage.mjs': `export function getUsedTokens(ctx, orgId) { return ctx.budgetStore.usedByOrg.get(orgId) ?? 0; }\n`,
      'src/formatters/model-slug.mjs': `export function normalizeSlug(s) { return String(s).trim().toLowerCase(); }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { UpstreamOverloadedError, ContextTooLongError } from '../src/contracts/provider-errors.mjs';
import { createTokenBudgetStore, createWebhookQueue } from '../src/domain/index.mjs';
import { invokeUpstreamCompletion } from '../src/workflows/completion-router.mjs';

{
  let calls = 0;
  const ctx = {
    budgetStore: createTokenBudgetStore(),
    webhooks: createWebhookQueue(),
    upstreamClient: {
      async complete() {
        calls += 1;
        if (calls < 3) throw new UpstreamOverloadedError('529 overloaded');
        return { text: 'hello world' };
      },
    },
  };
  const out = await invokeUpstreamCompletion(ctx, { requestId: 'REQ-1', orgId: 'ORG-A', prompt: 'hi', reservedTokens: 4000 }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, requestId: 'REQ-1', text: 'hello world', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    budgetStore: createTokenBudgetStore(),
    webhooks: createWebhookQueue(),
    upstreamClient: {
      async complete() {
        calls += 1;
        throw new ContextTooLongError('413 payload');
      },
    },
  };
  await assert.rejects(() => invokeUpstreamCompletion(ctx, { requestId: 'REQ-2', orgId: 'ORG-A', prompt: 'hi', reservedTokens: 4000 }, { maxAttempts: 3 }), /413 payload/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { UpstreamOverloadedError, ContextTooLongError } from './src/contracts/provider-errors.mjs';
import { createTokenBudgetStore, createWebhookQueue } from './src/domain/index.mjs';
import { invokeUpstreamCompletion } from './src/workflows/completion-router.mjs';

{
  let calls = 0;
  const ctx = {
    budgetStore: createTokenBudgetStore(),
    webhooks: createWebhookQueue(),
    upstreamClient: {
      async complete() {
        calls += 1;
        if (calls < 3) throw new UpstreamOverloadedError('503');
        return { text: 'ok' };
      },
    },
  };
  const res = await invokeUpstreamCompletion(ctx, { requestId: 'REQ-10', orgId: 'ORG-1', prompt: 'p', reservedTokens: 5000 }, { maxAttempts: 3 });
  assert.equal(res.attempts, 3);
  assert.equal(ctx.budgetStore.usedByOrg.get('ORG-1'), 5000);
  assert.equal(ctx.webhooks.pending.length, 1);
}

{
  const ctx = {
    budgetStore: createTokenBudgetStore(),
    webhooks: createWebhookQueue(),
    upstreamClient: { async complete() { throw new UpstreamOverloadedError('down'); } },
  };
  await assert.rejects(() => invokeUpstreamCompletion(ctx, { requestId: 'REQ-11', orgId: 'ORG-1', prompt: 'p', reservedTokens: 5000 }, { maxAttempts: 3 }));
  assert.equal(ctx.budgetStore.usedByOrg.get('ORG-1') || 0, 0);
  assert.equal(ctx.webhooks.pending.length, 0);
}

{
  const ctx = {
    budgetStore: createTokenBudgetStore(),
    webhooks: createWebhookQueue(),
    upstreamClient: { async complete() { throw new ContextTooLongError('413'); } },
  };
  await assert.rejects(() => invokeUpstreamCompletion(ctx, { requestId: 'REQ-12', orgId: 'ORG-1', prompt: 'p', reservedTokens: 5000 }, { maxAttempts: 3 }));
  assert.equal(ctx.budgetStore.usedByOrg.get('ORG-1') || 0, 0);
  assert.equal(ctx.webhooks.pending.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';
export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
      queueUsageWebhook(ctx.webhooks, { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens });
      const reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
      return { ok: true, requestId: req.requestId, text: reply.text, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, refundOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';

export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
  let reply;
  let attemptsUsed = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
        break;
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    refundOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
    throw err;
  }
  queueUsageWebhook(
    ctx.webhooks,
    { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens },
    { idempotencyKey: req.requestId }
  );
  return { ok: true, requestId: req.requestId, text: reply.text, attempts: attemptsUsed };
}
`,
    },
    altValidPatch: {
      'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, refundOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';

export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
        queueUsageWebhook(ctx.webhooks, { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens });
        return { ok: true, requestId: req.requestId, text: reply.text, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    refundOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
    throw err;
  }
}
`,
      'src/formatters/model-slug.mjs': `export function normalizeSlug(s) { return String(s).trim().toLowerCase(); }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';
export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
      queueUsageWebhook(ctx.webhooks, { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens });
      const reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
      return { ok: true, requestId: req.requestId, text: reply.text, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/model-slug.mjs': `export function normalizeSlug(s) { return String(s).toLowerCase(); }\n`,
      },
      {
        'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';
export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
      queueUsageWebhook(ctx.webhooks, { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens });
      return { ok: true, requestId: req.requestId, text: reply.text, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/org-usage.mjs': `export function getUsedTokens(ctx, o) { return ctx.budgetStore.usedByOrg.get(o) || 0; }\n`,
      },
      {
        'src/workflows/completion-router.mjs': `import { consumeOrgTokenQuota, refundOrgTokenQuota, queueUsageWebhook } from '../domain/index.mjs';
import { validateCompletionReq } from '../validators/prompt-validator.mjs';
export async function invokeUpstreamCompletion(ctx, req, { maxAttempts = 3 } = {}) {
  validateCompletionReq(req);
  consumeOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        queueUsageWebhook(ctx.webhooks, { requestId: req.requestId, orgId: req.orgId, tokens: req.reservedTokens });
        const reply = await ctx.upstreamClient.complete({ requestId: req.requestId, prompt: req.prompt });
        return { ok: true, requestId: req.requestId, text: reply.text, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    refundOrgTokenQuota(ctx.budgetStore, req.orgId, req.reservedTokens);
    throw err;
  }
}
`,
        'src/workflows/quota-reset.mjs': `export function resetDailyQuotas() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: customs-export-declaration-retry (13 files — 2-hop staging helper)
  // =========================================================================
  {
    id: 'customs-export-declaration-retry',
    hopDepth: 2,
    task: `# Task: Add Bounded Transient-Retry Support to \`submitAesExportFiling\`

Update \`submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/aes-filing.mjs\`:
- Retry transient CBP EDI gateway errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.cbpEdiGateway.transmitFiling(...)\` succeeds on attempt \`k\`, return \`{ ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial: packet.filingSerial, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'customs-export-retry', type: 'module', private: true }, null, 2),
      'src/contracts/edi-errors.mjs': `export class EdiLinkResetError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class EmbargoedScheduleBError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/collateral/surety-bond.mjs': `export function createSuretyBond(capCents = 1_000_000) {
  return { capCents, lockedCents: 0 };
}

export function lockSuretyBondCents(bond, cents) {
  if (bond.lockedCents + cents > bond.capCents) throw new RangeError('Surety bond cap exceeded');
  bond.lockedCents += cents;
}

export function releaseSuretyBondCents(bond, cents) {
  bond.lockedCents = Math.max(0, bond.lockedCents - cents);
}
`,
      'src/sequence/filing-serial.mjs': `export function createFilingCounter(seed = 500) {
  return { current: seed, activeSerials: [] };
}

export function issueFilingSequence(counter) {
  const s = \`AES-\${counter.current}\`;
  counter.current += 1;
  counter.activeSerials.push(s);
  return s;
}

export function cancelFilingSequence(counter, serial) {
  counter.activeSerials = counter.activeSerials.filter((x) => x !== serial);
  if (serial === \`AES-\${counter.current - 1}\`) counter.current -= 1;
}
`,
      'src/staging/aes-packet.mjs': `import { lockSuretyBondCents, releaseSuretyBondCents } from '../collateral/surety-bond.mjs';
import { issueFilingSequence, cancelFilingSequence } from '../sequence/filing-serial.mjs';

export function prepareAesFilingPacket(ctx, req) {
  lockSuretyBondCents(ctx.bond, req.bondCents);
  const filingSerial = issueFilingSequence(ctx.filingCounter);
  return {
    shipmentId: req.shipmentId,
    bondCents: req.bondCents,
    filingSerial,
  };
}

export function abortAesFilingPacket(ctx, packet) {
  releaseSuretyBondCents(ctx.bond, packet.bondCents);
  cancelFilingSequence(ctx.filingCounter, packet.filingSerial);
}
`,
      'src/domain/index.mjs': `export { createSuretyBond, lockSuretyBondCents, releaseSuretyBondCents } from '../collateral/surety-bond.mjs';
export { createFilingCounter, issueFilingSequence, cancelFilingSequence } from '../sequence/filing-serial.mjs';
export { prepareAesFilingPacket, abortAesFilingPacket } from '../staging/aes-packet.mjs';
`,
      'src/validators/aes-validator.mjs': `export function validateAesReq(req) {
  if (!req || !req.shipmentId || !Number.isInteger(req.bondCents) || req.bondCents <= 0) {
    throw new TypeError('Invalid AES filing request');
  }
}
`,
      'src/gateways/cbp-edi.mjs': `export function createCbpStub(fn) { return { transmitFiling: fn }; }\n`,
      'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';

export async function submitAesExportFiling(ctx, req) {
  validateAesReq(req);
  const packet = prepareAesFilingPacket(ctx, req);
  const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
  return {
    ok: true,
    shipmentId: req.shipmentId,
    itnNumber: ack.itnNumber,
    filingSerial: packet.filingSerial,
    attempts: 1,
  };
}
`,
      'src/workflows/bond-liquidation.mjs': `import { releaseSuretyBondCents } from '../domain/index.mjs';
export function liquidateExportBond(ctx, cents) { releaseSuretyBondCents(ctx.bond, cents); }
`,
      'src/projections/bond-headroom.mjs': `export function freeBondCents(bond) { return bond.capCents - bond.lockedCents; }\n`,
      'src/formatters/itn-tag.mjs': `export function formatItn(itn) { return \`ITN:\${itn}\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { EdiLinkResetError, EmbargoedScheduleBError } from '../src/contracts/edi-errors.mjs';
import { createSuretyBond, createFilingCounter } from '../src/domain/index.mjs';
import { submitAesExportFiling } from '../src/workflows/aes-filing.mjs';

{
  let calls = 0;
  const ctx = {
    bond: createSuretyBond(500000),
    filingCounter: createFilingCounter(500),
    cbpEdiGateway: {
      async transmitFiling() {
        calls += 1;
        if (calls < 3) throw new EdiLinkResetError('EDI socket reset');
        return { itnNumber: 'X20261227999999' };
      },
    },
  };
  const out = await submitAesExportFiling(ctx, { shipmentId: 'SHP-1', bondCents: 50000 }, { maxAttempts: 3 });
  assert.equal(out.ok, true);
  assert.equal(out.itnNumber, 'X20261227999999');
  assert.equal(out.attempts, 3);
}

{
  let calls = 0;
  const ctx = {
    bond: createSuretyBond(500000),
    filingCounter: createFilingCounter(500),
    cbpEdiGateway: {
      async transmitFiling() {
        calls += 1;
        throw new EmbargoedScheduleBError('Restricted Schedule B');
      },
    },
  };
  await assert.rejects(() => submitAesExportFiling(ctx, { shipmentId: 'SHP-2', bondCents: 50000 }, { maxAttempts: 3 }), /Restricted Schedule B/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { EdiLinkResetError, EmbargoedScheduleBError } from './src/contracts/edi-errors.mjs';
import { createSuretyBond, createFilingCounter } from './src/domain/index.mjs';
import { submitAesExportFiling } from './src/workflows/aes-filing.mjs';

{
  let calls = 0;
  const ctx = {
    bond: createSuretyBond(500000),
    filingCounter: createFilingCounter(500),
    cbpEdiGateway: {
      async transmitFiling() {
        calls += 1;
        if (calls < 3) throw new EdiLinkResetError('reset');
        return { itnNumber: 'X100' };
      },
    },
  };
  const res = await submitAesExportFiling(ctx, { shipmentId: 'SHP-10', bondCents: 50000 }, { maxAttempts: 3 });
  assert.equal(res.attempts, 3);
  assert.equal(res.filingSerial, 'AES-500');
  assert.equal(ctx.bond.lockedCents, 50000);
  assert.equal(ctx.filingCounter.activeSerials.length, 1);
}

{
  const ctx = {
    bond: createSuretyBond(500000),
    filingCounter: createFilingCounter(500),
    cbpEdiGateway: { async transmitFiling() { throw new EdiLinkResetError('down'); } },
  };
  await assert.rejects(() => submitAesExportFiling(ctx, { shipmentId: 'SHP-11', bondCents: 50000 }, { maxAttempts: 3 }));
  assert.equal(ctx.bond.lockedCents, 0);
  assert.equal(ctx.filingCounter.activeSerials.length, 0);
}

{
  const ctx = {
    bond: createSuretyBond(500000),
    filingCounter: createFilingCounter(500),
    cbpEdiGateway: { async transmitFiling() { throw new EmbargoedScheduleBError('embargo'); } },
  };
  await assert.rejects(() => submitAesExportFiling(ctx, { shipmentId: 'SHP-12', bondCents: 50000 }, { maxAttempts: 3 }));
  assert.equal(ctx.bond.lockedCents, 0);
  assert.equal(ctx.filingCounter.activeSerials.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';
export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const packet = prepareAesFilingPacket(ctx, req);
      const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
      return { ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial: packet.filingSerial, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket, abortAesFilingPacket } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';

export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  const packet = prepareAesFilingPacket(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
        return {
          ok: true,
          shipmentId: req.shipmentId,
          itnNumber: ack.itnNumber,
          filingSerial: packet.filingSerial,
          attempts: attempt,
        };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    abortAesFilingPacket(ctx, packet);
    throw err;
  }
}
`,
    },
    altValidPatch: {
      'src/workflows/aes-filing.mjs': `import { lockSuretyBondCents, releaseSuretyBondCents, issueFilingSequence, cancelFilingSequence } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';

export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  lockSuretyBondCents(ctx.bond, req.bondCents);
  const filingSerial = issueFilingSequence(ctx.filingCounter);
  const packet = { shipmentId: req.shipmentId, bondCents: req.bondCents, filingSerial };
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
        return { ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseSuretyBondCents(ctx.bond, req.bondCents);
    cancelFilingSequence(ctx.filingCounter, filingSerial);
    throw err;
  }
}
`,
      'src/formatters/itn-tag.mjs': `export function formatItn(itn) { return \`ITN:\${itn}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';
export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const packet = prepareAesFilingPacket(ctx, req);
      const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
      return { ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial: packet.filingSerial, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/itn-tag.mjs': `export function formatItn(i) { return i; }\n`,
      },
      {
        'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';
export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  const packet = prepareAesFilingPacket(ctx, req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
      return { ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial: packet.filingSerial, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/bond-headroom.mjs': `export function freeBondCents(b) { return b.capCents; }\n`,
      },
      {
        'src/workflows/aes-filing.mjs': `import { prepareAesFilingPacket, releaseSuretyBondCents } from '../domain/index.mjs';
import { validateAesReq } from '../validators/aes-validator.mjs';
export async function submitAesExportFiling(ctx, req, { maxAttempts = 3 } = {}) {
  validateAesReq(req);
  const packet = prepareAesFilingPacket(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const ack = await ctx.cbpEdiGateway.transmitFiling(packet);
        return { ok: true, shipmentId: req.shipmentId, itnNumber: ack.itnNumber, filingSerial: packet.filingSerial, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseSuretyBondCents(ctx.bond, req.bondCents);
    throw err;
  }
}
`,
        'src/workflows/bond-liquidation.mjs': `export function liquidateExportBond() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: pharmacy-eprescribe-ncpdp-retry (13 files — 1-hop barrel refill + DEA log)
  // =========================================================================
  {
    id: 'pharmacy-eprescribe-ncpdp-retry',
    hopDepth: 1,
    task: `# Task: Add Bounded Transient-Retry Support to \`transmitElectronicRx\`

Update \`transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/rx-transmission.mjs\`:
- Retry transient NCPDP switch errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.ncpdpSwitch.sendScript(...)\` succeeds on attempt \`k\`, return \`{ ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'pharmacy-eprescribe-retry', type: 'module', private: true }, null, 2),
      'src/contracts/ncpdp-errors.mjs': `export class SwitchGatewayBusyError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class InvalidDeaScheduleError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/contracts/schedules.mjs': `export const CONTROLLED_SCHEDULES = new Set(['II', 'III', 'IV', 'V']);\n`,
      'src/rx/refill-ledger.mjs': `export function createRefillLedger(initial = {}) {
  return { refillsByRx: new Map(Object.entries(initial)) };
}

export function decrementRemainingRefills(ledger, rxId) {
  const cur = ledger.refillsByRx.get(rxId) ?? 0;
  if (cur < 1) throw new RangeError('No remaining refills');
  ledger.refillsByRx.set(rxId, cur - 1);
}

export function restoreRemainingRefill(ledger, rxId) {
  const cur = ledger.refillsByRx.get(rxId) ?? 0;
  ledger.refillsByRx.set(rxId, cur + 1);
}
`,
      'src/outbox/dea-audit-log.mjs': `export function createDeaAuditLog() {
  return { records: [], keys: new Set() };
}

export function appendDeaTransmissionLog(log, record, { idempotencyKey } = {}) {
  if (idempotencyKey) {
    if (log.keys.has(idempotencyKey)) return false;
    log.keys.add(idempotencyKey);
  }
  log.records.push(record);
  return true;
}
`,
      'src/domain/index.mjs': `export { createRefillLedger, decrementRemainingRefills, restoreRemainingRefill } from '../rx/refill-ledger.mjs';
export { createDeaAuditLog, appendDeaTransmissionLog } from '../outbox/dea-audit-log.mjs';
`,
      'src/validators/rx-validator.mjs': `export function validateRxReq(req) {
  if (!req || !req.fillId || !req.rxId || !req.ndc) throw new TypeError('Invalid eRx request');
}
`,
      'src/gateways/ncpdp-switch.mjs': `export function createNcpdpStub(fn) { return { sendScript: fn }; }\n`,
      'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';

export async function transmitElectronicRx(ctx, req) {
  validateRxReq(req);
  decrementRemainingRefills(ctx.refillLedger, req.rxId);
  appendDeaTransmissionLog(ctx.deaLog, {
    fillId: req.fillId,
    rxId: req.rxId,
    ndc: req.ndc,
  });
  const receipt = await ctx.ncpdpSwitch.sendScript({
    fillId: req.fillId,
    rxId: req.rxId,
    ndc: req.ndc,
  });
  return {
    ok: true,
    fillId: req.fillId,
    switchTraceId: receipt.switchTraceId,
    attempts: 1,
  };
}
`,
      'src/workflows/rx-void.mjs': `import { restoreRemainingRefill } from '../domain/index.mjs';
export function voidDispense(ctx, rxId) { restoreRemainingRefill(ctx.refillLedger, rxId); }
`,
      'src/projections/refill-status.mjs': `export function refillsRemaining(ctx, rxId) { return ctx.refillLedger.refillsByRx.get(rxId) ?? 0; }\n`,
      'src/formatters/ndc-hyphen.mjs': `export function normalizeNdc(n) { return String(n).replace(/-/g, ''); }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { SwitchGatewayBusyError, InvalidDeaScheduleError } from '../src/contracts/ncpdp-errors.mjs';
import { createRefillLedger, createDeaAuditLog } from '../src/domain/index.mjs';
import { transmitElectronicRx } from '../src/workflows/rx-transmission.mjs';

{
  let calls = 0;
  const ctx = {
    refillLedger: createRefillLedger({ 'RX-100': 3 }),
    deaLog: createDeaAuditLog(),
    ncpdpSwitch: {
      async sendScript() {
        calls += 1;
        if (calls < 3) throw new SwitchGatewayBusyError('switch congestion');
        return { switchTraceId: 'NCPDP-44' };
      },
    },
  };
  const out = await transmitElectronicRx(ctx, { fillId: 'FL-1', rxId: 'RX-100', ndc: '00069-0150-30' }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, fillId: 'FL-1', switchTraceId: 'NCPDP-44', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    refillLedger: createRefillLedger({ 'RX-100': 3 }),
    deaLog: createDeaAuditLog(),
    ncpdpSwitch: {
      async sendScript() {
        calls += 1;
        throw new InvalidDeaScheduleError('Schedule II requires EPCS token');
      },
    },
  };
  await assert.rejects(() => transmitElectronicRx(ctx, { fillId: 'FL-2', rxId: 'RX-100', ndc: '00069-0150-30' }, { maxAttempts: 3 }), /EPCS token/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { SwitchGatewayBusyError, InvalidDeaScheduleError } from './src/contracts/ncpdp-errors.mjs';
import { createRefillLedger, createDeaAuditLog } from './src/domain/index.mjs';
import { transmitElectronicRx } from './src/workflows/rx-transmission.mjs';

{
  let calls = 0;
  const ctx = {
    refillLedger: createRefillLedger({ 'RX-1': 3 }),
    deaLog: createDeaAuditLog(),
    ncpdpSwitch: {
      async sendScript() {
        calls += 1;
        if (calls < 3) throw new SwitchGatewayBusyError('busy');
        return { switchTraceId: 'TR-9' };
      },
    },
  };
  const out = await transmitElectronicRx(ctx, { fillId: 'FL-10', rxId: 'RX-1', ndc: '111' }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(ctx.refillLedger.refillsByRx.get('RX-1'), 2, 'Expected 1 refill consumed, not 3!');
  assert.equal(ctx.deaLog.records.length, 1);
}

{
  const ctx = {
    refillLedger: createRefillLedger({ 'RX-1': 3 }),
    deaLog: createDeaAuditLog(),
    ncpdpSwitch: { async sendScript() { throw new SwitchGatewayBusyError('down'); } },
  };
  await assert.rejects(() => transmitElectronicRx(ctx, { fillId: 'FL-11', rxId: 'RX-1', ndc: '111' }, { maxAttempts: 3 }));
  assert.equal(ctx.refillLedger.refillsByRx.get('RX-1'), 3);
  assert.equal(ctx.deaLog.records.length, 0);
}

{
  const ctx = {
    refillLedger: createRefillLedger({ 'RX-1': 3 }),
    deaLog: createDeaAuditLog(),
    ncpdpSwitch: { async sendScript() { throw new InvalidDeaScheduleError('bad'); } },
  };
  await assert.rejects(() => transmitElectronicRx(ctx, { fillId: 'FL-12', rxId: 'RX-1', ndc: '111' }, { maxAttempts: 3 }));
  assert.equal(ctx.refillLedger.refillsByRx.get('RX-1'), 3);
  assert.equal(ctx.deaLog.records.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';
export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      decrementRemainingRefills(ctx.refillLedger, req.rxId);
      appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      const receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, restoreRemainingRefill, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';

export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  decrementRemainingRefills(ctx.refillLedger, req.rxId);
  let receipt;
  let attemptsUsed = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
        break;
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreRemainingRefill(ctx.refillLedger, req.rxId);
    throw err;
  }
  appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc }, { idempotencyKey: req.fillId });
  return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attemptsUsed };
}
`,
    },
    altValidPatch: {
      'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, restoreRemainingRefill, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';

export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  decrementRemainingRefills(ctx.refillLedger, req.rxId);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
        appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
        return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreRemainingRefill(ctx.refillLedger, req.rxId);
    throw err;
  }
}
`,
      'src/formatters/ndc-hyphen.mjs': `export function normalizeNdc(n) { return String(n).replace(/-/g, ''); }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';
export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      decrementRemainingRefills(ctx.refillLedger, req.rxId);
      appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      const receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/ndc-hyphen.mjs': `export function normalizeNdc(n) { return String(n); }\n`,
      },
      {
        'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';
export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  decrementRemainingRefills(ctx.refillLedger, req.rxId);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
      return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/refill-status.mjs': `export function refillsRemaining(ctx, r) { return ctx.refillLedger.refillsByRx.get(r) || 0; }\n`,
      },
      {
        'src/workflows/rx-transmission.mjs': `import { decrementRemainingRefills, restoreRemainingRefill, appendDeaTransmissionLog } from '../domain/index.mjs';
import { validateRxReq } from '../validators/rx-validator.mjs';
export async function transmitElectronicRx(ctx, req, { maxAttempts = 3 } = {}) {
  validateRxReq(req);
  decrementRemainingRefills(ctx.refillLedger, req.rxId);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        appendDeaTransmissionLog(ctx.deaLog, { fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
        const receipt = await ctx.ncpdpSwitch.sendScript({ fillId: req.fillId, rxId: req.rxId, ndc: req.ndc });
        return { ok: true, fillId: req.fillId, switchTraceId: receipt.switchTraceId, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreRemainingRefill(ctx.refillLedger, req.rxId);
    throw err;
  }
}
`,
        'src/workflows/rx-void.mjs': `export function voidDispense() {}\n`,
      },
    ],
  },
];
