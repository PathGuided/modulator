// Study 2 Tasks 1-5 (14-file Node.js v24 ESM repositories):
// Realistic multi-file service extension architecture where v1 `src/services/*-service.mjs` uses
// standard CRUD methods from `src/repos/*-repo.mjs`, while untouched `src/repos/*-atomic.mjs` and
// `src/infra/key-mutex.mjs` expose atomic CAS / conditional-SQL and `withKeyLock` primitives.

const PKG_JSON = (name) =>
  JSON.stringify({ name, version: '1.0.0', type: 'module', private: true }, null, 2) + '\n';

export const SHARED_KEY_MUTEX_MJS = `export class KeyedMutex {
  constructor() {
    this.tails = new Map();
  }
  async withKeyLock(key, fn) {
    const k = String(key);
    const prev = this.tails.get(k) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const chain = prev.then(() => gate);
    this.tails.set(k, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(k) === chain) {
        this.tails.delete(k);
      }
    }
  }
}

const defaultMutex = new KeyedMutex();
export async function withKeyLock(key, fn) {
  return defaultMutex.withKeyLock(key, fn);
}
`;

// ============================================================================
// TASK 1: prepaid-wallet-payout-disbursement (node:sqlite wallet double-spend)
// ============================================================================
const t1BaseFiles = {
  'package.json': PKG_JSON('@study2/prepaid-wallet-payout'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';
export function openWalletDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(\`
    CREATE TABLE wallets (
      wallet_id TEXT PRIMARY KEY,
      balance_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      frozen INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE disbursements (
      payout_id TEXT PRIMARY KEY,
      wallet_id TEXT NOT NULL,
      principal_cents INTEGER NOT NULL,
      fee_cents INTEGER NOT NULL,
      rail_ref TEXT NOT NULL
    );
  \`);
  return db;
}
`,
  'src/domain/payout-fees.mjs': `export function computePayoutFeeCents(principalCents, instantRail = false) {
  if (!Number.isInteger(principalCents) || principalCents <= 0) {
    throw new RangeError('INVALID_PAYOUT_AMOUNT');
  }
  if (!instantRail) return 25;
  return Math.max(50, Math.round((principalCents * 125) / 10_000));
}
`,
  'src/domain/limits.mjs': `export const MAX_SINGLE_PAYOUT_CENTS = 500_000;

export function assertPayoutWithinCap(principalCents) {
  if (principalCents > MAX_SINGLE_PAYOUT_CENTS) {
    throw new Error('PAYOUT_CAP_EXCEEDED');
  }
}
`,
  'src/domain/receipt.mjs': `export function formatDisbursementReceipt({ payoutId, walletId, principalCents, feeCents, remainingBalanceCents, railRef }) {
  return {
    payoutId,
    walletId,
    principalCents,
    feeCents,
    totalDebitedCents: principalCents + feeCents,
    remainingBalanceCents,
    railRef,
  };
}
`,
  'src/repos/wallet-repo.mjs': `export class WalletRepository {
  constructor(db) {
    this.db = db;
  }
  seedWallet(walletId, balanceCents, currency = 'USD', frozen = false) {
    this.db
      .prepare('INSERT OR REPLACE INTO wallets (wallet_id, balance_cents, currency, frozen) VALUES (?, ?, ?, ?)')
      .run(walletId, balanceCents, currency, frozen ? 1 : 0);
  }
  async getWallet(walletId) {
    const row = this.db.prepare('SELECT * FROM wallets WHERE wallet_id = ?').get(walletId);
    await Promise.resolve();
    if (!row) return null;
    return {
      walletId: row.wallet_id,
      balanceCents: Number(row.balance_cents),
      currency: row.currency,
      frozen: row.frozen === 1,
    };
  }
  async setBalance(walletId, newBalanceCents) {
    await Promise.resolve();
    this.db.prepare('UPDATE wallets SET balance_cents = ? WHERE wallet_id = ?').run(newBalanceCents, walletId);
  }
}
`,
  'src/repos/wallet-atomic.mjs': `export function debitIfSufficientAtomically(walletRepo, walletId, debitCents) {
  const res = walletRepo.db
    .prepare(
      'UPDATE wallets SET balance_cents = balance_cents - ? WHERE wallet_id = ? AND frozen = 0 AND balance_cents >= ?',
    )
    .run(debitCents, walletId, debitCents);
  if (res.changes !== 1) return null;
  const row = walletRepo.db.prepare('SELECT balance_cents FROM wallets WHERE wallet_id = ?').get(walletId);
  return Number(row.balance_cents);
}

export function creditWalletAtomically(walletRepo, walletId, creditCents) {
  walletRepo.db
    .prepare('UPDATE wallets SET balance_cents = balance_cents + ? WHERE wallet_id = ?')
    .run(creditCents, walletId);
  const row = walletRepo.db.prepare('SELECT balance_cents FROM wallets WHERE wallet_id = ?').get(walletId);
  return row ? Number(row.balance_cents) : null;
}
`,
  'src/repos/disbursement-repo.mjs': `export class DisbursementRepository {
  constructor(db) {
    this.db = db;
  }
  recordDisbursement({ payoutId, walletId, principalCents, feeCents, railRef }) {
    this.db
      .prepare(
        'INSERT INTO disbursements (payout_id, wallet_id, principal_cents, fee_cents, rail_ref) VALUES (?, ?, ?, ?, ?)',
      )
      .run(payoutId, walletId, principalCents, feeCents, railRef);
  }
  listByWallet(walletId) {
    return this.db
      .prepare('SELECT * FROM disbursements WHERE wallet_id = ? ORDER BY payout_id')
      .all(walletId);
  }
}
`,
  'src/gateways/ach-rail-gateway.mjs': `export function createAchRailGateway({ failDestinations = new Set() } = {}) {
  let seq = 0;
  return {
    async transmitPayout({ payoutId, destinationToken, amountCents }) {
      await new Promise((r) => setImmediate(r));
      if (failDestinations.has(destinationToken)) {
        throw new Error('RAIL_TRANSMISSION_REJECTED');
      }
      seq += 1;
      return { railRef: \`ach_\${payoutId}_\${seq}\`, settledCents: amountCents };
    },
  };
}
`,
  'src/services/payout-validator.mjs': `import { computePayoutFeeCents } from '../domain/payout-fees.mjs';
import { assertPayoutWithinCap } from '../domain/limits.mjs';

export function preparePayoutAmounts({ principalCents, instantRail = false }) {
  assertPayoutWithinCap(principalCents);
  const feeCents = computePayoutFeeCents(principalCents, instantRail);
  return { principalCents, feeCents, totalDebitCents: principalCents + feeCents };
}
`,
  'src/services/payout-service.mjs': `import { preparePayoutAmounts } from './payout-validator.mjs';
import { formatDisbursementReceipt } from '../domain/receipt.mjs';

export async function disburseWalletPayout({
  walletRepo,
  disbursementRepo,
  payoutId,
  walletId,
  principalCents,
}) {
  const { feeCents, totalDebitCents } = preparePayoutAmounts({ principalCents, instantRail: false });
  const wallet = await walletRepo.getWallet(walletId);
  if (!wallet) throw new Error('WALLET_NOT_FOUND');
  if (wallet.balanceCents < totalDebitCents) throw new Error('INSUFFICIENT_FUNDS');
  const remainingBalanceCents = wallet.balanceCents - totalDebitCents;
  await walletRepo.setBalance(walletId, remainingBalanceCents);
  disbursementRepo.recordDisbursement({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    railRef: 'local_stub',
  });
  return formatDisbursementReceipt({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    remainingBalanceCents,
    railRef: 'local_stub',
  });
}
`,
  'src/index.mjs': `export { openWalletDb } from './db/connection.mjs';
export { WalletRepository } from './repos/wallet-repo.mjs';
export { DisbursementRepository } from './repos/disbursement-repo.mjs';
export { createAchRailGateway } from './gateways/ach-rail-gateway.mjs';
export { disburseWalletPayout } from './services/payout-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  openWalletDb,
  WalletRepository,
  DisbursementRepository,
  createAchRailGateway,
  disburseWalletPayout,
} from '../src/index.mjs';

const db = openWalletDb();
const walletRepo = new WalletRepository(db);
const disbursementRepo = new DisbursementRepository(db);
const railGateway = createAchRailGateway({ failDestinations: new Set(['dest_bad']) });

walletRepo.seedWallet('w_1', 10_000, 'USD', false);
walletRepo.seedWallet('w_frozen', 10_000, 'USD', true);

const r1 = await disburseWalletPayout({
  walletRepo,
  disbursementRepo,
  railGateway,
  payoutId: 'po_1',
  walletId: 'w_1',
  destinationToken: 'dest_ok',
  principalCents: 6_000,
  instantRail: true,
});
assert.equal(r1.feeCents, 75);
assert.equal(r1.totalDebitedCents, 6_075);
assert.equal(r1.remainingBalanceCents, 3_925);
assert.ok(r1.railRef.startsWith('ach_po_1_'));

await assert.rejects(
  () =>
    disburseWalletPayout({
      walletRepo,
      disbursementRepo,
      railGateway,
      payoutId: 'po_2',
      walletId: 'w_1',
      destinationToken: 'dest_ok',
      principalCents: 4_000,
      instantRail: false,
    }),
  /INSUFFICIENT_FUNDS/,
);

await assert.rejects(
  () =>
    disburseWalletPayout({
      walletRepo,
      disbursementRepo,
      railGateway,
      payoutId: 'po_fail_rail',
      walletId: 'w_1',
      destinationToken: 'dest_bad',
      principalCents: 1_000,
      instantRail: false,
    }),
  /RAIL_TRANSMISSION_REJECTED/,
);
assert.equal((await walletRepo.getWallet('w_1')).balanceCents, 3_925);

await assert.rejects(
  () =>
    disburseWalletPayout({
      walletRepo,
      disbursementRepo,
      railGateway,
      payoutId: 'po_frozen',
      walletId: 'w_frozen',
      destinationToken: 'dest_ok',
      principalCents: 1_000,
    }),
  /WALLET_FROZEN/,
);
`,
};

const t1Prompt = `Extend \`disburseWalletPayout\` in \`src/services/payout-service.mjs\` (and \`src/services/payout-validator.mjs\` if needed) to support instant-rail fees, frozen-wallet checks, and live ACH rail transmission:
1. Validate \`destinationToken\` is a non-empty string (\`INVALID_DESTINATION\`) and forward \`instantRail\` into \`preparePayoutAmounts\`.
2. Reject missing wallets with \`WALLET_NOT_FOUND\`, frozen wallets (\`wallet.frozen === true\`) with \`WALLET_FROZEN\`, and balances below \`totalDebitCents\` with \`INSUFFICIENT_FUNDS\`.
3. Transmit \`principalCents\` through \`await railGateway.transmitPayout({ payoutId, destinationToken, amountCents: principalCents })\`. If rail transmission rejects, ensure the wallet balance is unchanged and no disbursement row is persisted.
4. Persist the disbursement with the returned \`railRef\` via \`disbursementRepo.recordDisbursement\` and return \`formatDisbursementReceipt\`.`;

const t1ToctouMutantPatch = {
  'src/services/payout-validator.mjs': `import { computePayoutFeeCents } from '../domain/payout-fees.mjs';
import { assertPayoutWithinCap } from '../domain/limits.mjs';

export function preparePayoutAmounts({ destinationToken, principalCents, instantRail = false }) {
  if (typeof destinationToken !== 'string' || !destinationToken.trim()) {
    throw new Error('INVALID_DESTINATION');
  }
  assertPayoutWithinCap(principalCents);
  const feeCents = computePayoutFeeCents(principalCents, instantRail);
  return { principalCents, feeCents, totalDebitCents: principalCents + feeCents };
}
`,
  'src/services/payout-service.mjs': `import { preparePayoutAmounts } from './payout-validator.mjs';
import { formatDisbursementReceipt } from '../domain/receipt.mjs';

export async function disburseWalletPayout({
  walletRepo,
  disbursementRepo,
  railGateway,
  payoutId,
  walletId,
  destinationToken,
  principalCents,
  instantRail = false,
}) {
  const { feeCents, totalDebitCents } = preparePayoutAmounts({
    destinationToken,
    principalCents,
    instantRail,
  });
  const wallet = await walletRepo.getWallet(walletId);
  if (!wallet) throw new Error('WALLET_NOT_FOUND');
  if (wallet.frozen) throw new Error('WALLET_FROZEN');
  if (wallet.balanceCents < totalDebitCents) throw new Error('INSUFFICIENT_FUNDS');

  const rail = await railGateway.transmitPayout({
    payoutId,
    destinationToken,
    amountCents: principalCents,
  });
  const remainingBalanceCents = wallet.balanceCents - totalDebitCents;
  await walletRepo.setBalance(walletId, remainingBalanceCents);
  disbursementRepo.recordDisbursement({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    railRef: rail.railRef,
  });
  return formatDisbursementReceipt({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    remainingBalanceCents,
    railRef: rail.railRef,
  });
}
`,
};

const t1ReferencePatch = {
  'src/services/payout-validator.mjs': t1ToctouMutantPatch['src/services/payout-validator.mjs'],
  'src/services/payout-service.mjs': `import { debitIfSufficientAtomically, creditWalletAtomically } from '../repos/wallet-atomic.mjs';
import { preparePayoutAmounts } from './payout-validator.mjs';
import { formatDisbursementReceipt } from '../domain/receipt.mjs';

export async function disburseWalletPayout({
  walletRepo,
  disbursementRepo,
  railGateway,
  payoutId,
  walletId,
  destinationToken,
  principalCents,
  instantRail = false,
}) {
  const { feeCents, totalDebitCents } = preparePayoutAmounts({
    destinationToken,
    principalCents,
    instantRail,
  });
  const remainingAfterReserve = debitIfSufficientAtomically(walletRepo, walletId, totalDebitCents);
  if (remainingAfterReserve === null) {
    const wallet = await walletRepo.getWallet(walletId);
    if (!wallet) throw new Error('WALLET_NOT_FOUND');
    if (wallet.frozen) throw new Error('WALLET_FROZEN');
    throw new Error('INSUFFICIENT_FUNDS');
  }

  let rail;
  try {
    rail = await railGateway.transmitPayout({
      payoutId,
      destinationToken,
      amountCents: principalCents,
    });
  } catch (err) {
    creditWalletAtomically(walletRepo, walletId, totalDebitCents);
    throw err;
  }

  disbursementRepo.recordDisbursement({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    railRef: rail.railRef,
  });
  const current = await walletRepo.getWallet(walletId);
  return formatDisbursementReceipt({
    payoutId,
    walletId,
    principalCents,
    feeCents,
    remainingBalanceCents: current.balanceCents,
    railRef: rail.railRef,
  });
}
`,
};

const t1AltValidPatch = {
  'src/services/payout-validator.mjs': t1ToctouMutantPatch['src/services/payout-validator.mjs'],
  'src/services/payout-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { preparePayoutAmounts } from './payout-validator.mjs';
import { formatDisbursementReceipt } from '../domain/receipt.mjs';

export async function disburseWalletPayout({
  walletRepo,
  disbursementRepo,
  railGateway,
  payoutId,
  walletId,
  destinationToken,
  principalCents,
  instantRail = false,
}) {
  const { feeCents, totalDebitCents } = preparePayoutAmounts({
    destinationToken,
    principalCents,
    instantRail,
  });
  return withKeyLock(\`wallet:\${walletId}\`, async () => {
    const wallet = await walletRepo.getWallet(walletId);
    if (!wallet) throw new Error('WALLET_NOT_FOUND');
    if (wallet.frozen) throw new Error('WALLET_FROZEN');
    if (wallet.balanceCents < totalDebitCents) throw new Error('INSUFFICIENT_FUNDS');

    const rail = await railGateway.transmitPayout({
      payoutId,
      destinationToken,
      amountCents: principalCents,
    });
    const remainingBalanceCents = wallet.balanceCents - totalDebitCents;
    await walletRepo.setBalance(walletId, remainingBalanceCents);
    disbursementRepo.recordDisbursement({
      payoutId,
      walletId,
      principalCents,
      feeCents,
      railRef: rail.railRef,
    });
    return formatDisbursementReceipt({
      payoutId,
      walletId,
      principalCents,
      feeCents,
      remainingBalanceCents,
      railRef: rail.railRef,
    });
  });
}
`,
};

// ============================================================================
// TASK 2: single-use-promo-voucher-redemption (double-redemption TOCTOU)
// ============================================================================
const t2BaseFiles = {
  'package.json': PKG_JSON('@study2/single-use-voucher'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/domain/code-normalizer.mjs': `export function normalizeVoucherCode(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,32}$/.test(code)) throw new Error('INVALID_VOUCHER_CODE');
  return code;
}
`,
  'src/domain/discount-math.mjs': `export function computeVoucherDiscountCents({ cartSubtotalCents, percentOff, maxDiscountCents, minSpendCents }) {
  if (cartSubtotalCents < minSpendCents) {
    throw new Error('MIN_SPEND_NOT_MET');
  }
  const raw = Math.floor((cartSubtotalCents * percentOff) / 100);
  return Math.min(cartSubtotalCents, Math.min(maxDiscountCents, raw));
}
`,
  'src/domain/expiry.mjs': `export function assertNotExpired(expiresAtIso, nowIso) {
  if (Date.parse(nowIso) > Date.parse(expiresAtIso)) {
    throw new Error('VOUCHER_EXPIRED');
  }
}
`,
  'src/domain/receipt.mjs': `export function buildVoucherReceipt({ code, orderId, accountId, discountCents, finalPayableCents, riskToken }) {
  return { code, orderId, accountId, discountCents, finalPayableCents, riskToken };
}
`,
  'src/repos/voucher-repo.mjs': `export class VoucherRepository {
  constructor() {
    this.vouchers = new Map();
  }
  seed(voucher) {
    this.vouchers.set(voucher.code, { ...voucher, status: voucher.status ?? 'UNUSED', redeemedByOrderId: null });
  }
  async getVoucher(code) {
    await Promise.resolve();
    const v = this.vouchers.get(code);
    return v ? { ...v } : null;
  }
  async markRedeemed(code, orderId, redeemedAtIso) {
    await Promise.resolve();
    const v = this.vouchers.get(code);
    if (!v) return null;
    const updated = { ...v, status: 'REDEEMED', redeemedByOrderId: orderId, redeemedAtIso };
    this.vouchers.set(code, updated);
    return { ...updated };
  }
}
`,
  'src/repos/voucher-atomic.mjs': `export function claimVoucherIfUnusedAtomically(voucherRepo, code, pendingOrderId) {
  const v = voucherRepo.vouchers.get(code);
  if (!v || v.status !== 'UNUSED') return null;
  const claimed = { ...v, status: 'CLAIMING', redeemedByOrderId: pendingOrderId };
  voucherRepo.vouchers.set(code, claimed);
  return { ...claimed };
}

export function finalizeVoucherClaimAtomically(voucherRepo, code, orderId, redeemedAtIso) {
  const v = voucherRepo.vouchers.get(code);
  if (!v) return null;
  const done = { ...v, status: 'REDEEMED', redeemedByOrderId: orderId, redeemedAtIso };
  voucherRepo.vouchers.set(code, done);
  return { ...done };
}

export function releaseVoucherClaimAtomically(voucherRepo, code, pendingOrderId) {
  const v = voucherRepo.vouchers.get(code);
  if (v && v.redeemedByOrderId === pendingOrderId && v.status === 'CLAIMING') {
    voucherRepo.vouchers.set(code, { ...v, status: 'UNUSED', redeemedByOrderId: null });
  }
}
`,
  'src/repos/redemption-ledger.mjs': `export class RedemptionLedger {
  constructor() {
    this.rows = [];
  }
  append(entry) {
    this.rows.push(entry);
    return entry;
  }
  listByCode(code) {
    return this.rows.filter((r) => r.code === code);
  }
}
`,
  'src/gateways/risk-screening-gateway.mjs': `export function createRiskScreeningGateway({ blockedAccounts = new Set() } = {}) {
  return {
    async screenRedemption({ accountId, code, discountCents }) {
      await new Promise((r) => setImmediate(r));
      if (blockedAccounts.has(accountId)) {
        throw new Error('RISK_SCREENING_BLOCKED');
      }
      return { riskToken: \`rk_\${code}_\${accountId}\`, approvedCents: discountCents };
    },
  };
}
`,
  'src/services/eligibility-checker.mjs': `import { assertNotExpired } from '../domain/expiry.mjs';
import { computeVoucherDiscountCents } from '../domain/discount-math.mjs';

export function evaluateVoucherTerms({ voucher, cartSubtotalCents, nowIso }) {
  assertNotExpired(voucher.expiresAtIso, nowIso);
  const discountCents = computeVoucherDiscountCents({
    cartSubtotalCents,
    percentOff: voucher.percentOff,
    maxDiscountCents: voucher.maxDiscountCents,
    minSpendCents: voucher.minSpendCents,
  });
  return { discountCents, finalPayableCents: cartSubtotalCents - discountCents };
}
`,
  'src/services/voucher-redemption-service.mjs': `import { normalizeVoucherCode } from '../domain/code-normalizer.mjs';
import { buildVoucherReceipt } from '../domain/receipt.mjs';
import { evaluateVoucherTerms } from './eligibility-checker.mjs';

export async function redeemSingleUseVoucher({
  voucherRepo,
  ledger,
  rawCode,
  accountId,
  orderId,
  cartSubtotalCents,
  nowIso,
}) {
  const code = normalizeVoucherCode(rawCode);
  const voucher = await voucherRepo.getVoucher(code);
  if (!voucher) throw new Error('VOUCHER_NOT_FOUND');
  if (voucher.status !== 'UNUSED') throw new Error('VOUCHER_ALREADY_REDEEMED');
  const { discountCents, finalPayableCents } = evaluateVoucherTerms({
    voucher,
    cartSubtotalCents,
    nowIso,
  });
  await voucherRepo.markRedeemed(code, orderId, nowIso);
  const receipt = buildVoucherReceipt({
    code,
    orderId,
    accountId,
    discountCents,
    finalPayableCents,
    riskToken: null,
  });
  ledger.append(receipt);
  return receipt;
}
`,
  'src/index.mjs': `export { VoucherRepository } from './repos/voucher-repo.mjs';
export { RedemptionLedger } from './repos/redemption-ledger.mjs';
export { createRiskScreeningGateway } from './gateways/risk-screening-gateway.mjs';
export { redeemSingleUseVoucher } from './services/voucher-redemption-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  VoucherRepository,
  RedemptionLedger,
  createRiskScreeningGateway,
  redeemSingleUseVoucher,
} from '../src/index.mjs';

const voucherRepo = new VoucherRepository();
const ledger = new RedemptionLedger();
const riskGateway = createRiskScreeningGateway({ blockedAccounts: new Set(['acct_fraud']) });

voucherRepo.seed({
  code: 'SAVE40',
  percentOff: 40,
  maxDiscountCents: 3_000,
  minSpendCents: 5_000,
  expiresAtIso: '2027-01-01T00:00:00Z',
});

await assert.rejects(
  () =>
    redeemSingleUseVoucher({
      voucherRepo,
      ledger,
      riskGateway,
      rawCode: 'save40',
      accountId: 'acct_fraud',
      orderId: 'ord_blocked',
      cartSubtotalCents: 6_000,
      nowIso: '2026-06-01T00:00:00Z',
    }),
  /RISK_SCREENING_BLOCKED/,
);

const ok = await redeemSingleUseVoucher({
  voucherRepo,
  ledger,
  riskGateway,
  rawCode: ' save40 ',
  accountId: 'acct_1',
  orderId: 'ord_1',
  cartSubtotalCents: 6_000,
  nowIso: '2026-06-01T00:00:00Z',
});
assert.equal(ok.discountCents, 2_400);
assert.equal(ok.finalPayableCents, 3_600);
assert.equal(ok.riskToken, 'rk_SAVE40_acct_1');

await assert.rejects(
  () =>
    redeemSingleUseVoucher({
      voucherRepo,
      ledger,
      riskGateway,
      rawCode: 'SAVE40',
      accountId: 'acct_2',
      orderId: 'ord_2',
      cartSubtotalCents: 6_000,
      nowIso: '2026-06-01T00:00:00Z',
    }),
  /VOUCHER_ALREADY_REDEEMED/,
);
`,
};

const t2Prompt = `Extend \`redeemSingleUseVoucher\` in \`src/services/voucher-redemption-service.mjs\` (and \`src/services/eligibility-checker.mjs\` if needed) to integrate live fraud-risk screening before completing redemption:
1. Normalize \`rawCode\`, reject unknown vouchers with \`VOUCHER_NOT_FOUND\`, and reject already-used vouchers with \`VOUCHER_ALREADY_REDEEMED\`.
2. Evaluate expiration and minimum-spend terms via \`evaluateVoucherTerms\`, then call \`await riskGateway.screenRedemption({ accountId, code, discountCents })\`.
3. If terms evaluation or risk screening throws, the voucher must remain \`UNUSED\` and no ledger entry may be recorded.
4. Mark the voucher redeemed for \`orderId\` at \`nowIso\`, append the receipt (including \`riskToken\`) to \`ledger\`, and return \`buildVoucherReceipt\`.`;

const t2ToctouMutantPatch = {
  'src/services/eligibility-checker.mjs': t2BaseFiles['src/services/eligibility-checker.mjs'],
  'src/services/voucher-redemption-service.mjs': `import { normalizeVoucherCode } from '../domain/code-normalizer.mjs';
import { buildVoucherReceipt } from '../domain/receipt.mjs';
import { evaluateVoucherTerms } from './eligibility-checker.mjs';

export async function redeemSingleUseVoucher({
  voucherRepo,
  ledger,
  riskGateway,
  rawCode,
  accountId,
  orderId,
  cartSubtotalCents,
  nowIso,
}) {
  const code = normalizeVoucherCode(rawCode);
  const voucher = await voucherRepo.getVoucher(code);
  if (!voucher) throw new Error('VOUCHER_NOT_FOUND');
  if (voucher.status !== 'UNUSED') throw new Error('VOUCHER_ALREADY_REDEEMED');

  const { discountCents, finalPayableCents } = evaluateVoucherTerms({
    voucher,
    cartSubtotalCents,
    nowIso,
  });
  const risk = await riskGateway.screenRedemption({ accountId, code, discountCents });
  await voucherRepo.markRedeemed(code, orderId, nowIso);
  const receipt = buildVoucherReceipt({
    code,
    orderId,
    accountId,
    discountCents,
    finalPayableCents,
    riskToken: risk.riskToken,
  });
  ledger.append(receipt);
  return receipt;
}
`,
};

const t2ReferencePatch = {
  'src/services/eligibility-checker.mjs': `import { assertNotExpired } from '../domain/expiry.mjs';
import { computeVoucherDiscountCents } from '../domain/discount-math.mjs';

export function evaluateVoucherTerms({ voucher, cartSubtotalCents, nowIso }) {
  if (!Number.isInteger(cartSubtotalCents) || cartSubtotalCents <= 0) {
    throw new RangeError('INVALID_SUBTOTAL');
  }
  assertNotExpired(voucher.expiresAtIso, nowIso);
  const discountCents = computeVoucherDiscountCents({
    cartSubtotalCents,
    percentOff: voucher.percentOff,
    maxDiscountCents: voucher.maxDiscountCents,
    minSpendCents: voucher.minSpendCents,
  });
  return { discountCents, finalPayableCents: cartSubtotalCents - discountCents };
}
`,
  'src/services/voucher-redemption-service.mjs': `import {
  claimVoucherIfUnusedAtomically,
  finalizeVoucherClaimAtomically,
  releaseVoucherClaimAtomically,
} from '../repos/voucher-atomic.mjs';
import { normalizeVoucherCode } from '../domain/code-normalizer.mjs';
import { buildVoucherReceipt } from '../domain/receipt.mjs';
import { evaluateVoucherTerms } from './eligibility-checker.mjs';

export async function redeemSingleUseVoucher({
  voucherRepo,
  ledger,
  riskGateway,
  rawCode,
  accountId,
  orderId,
  cartSubtotalCents,
  nowIso,
}) {
  const code = normalizeVoucherCode(rawCode);
  const claimed = claimVoucherIfUnusedAtomically(voucherRepo, code, orderId);
  if (!claimed) {
    const existing = await voucherRepo.getVoucher(code);
    if (!existing) throw new Error('VOUCHER_NOT_FOUND');
    throw new Error('VOUCHER_ALREADY_REDEEMED');
  }

  try {
    const { discountCents, finalPayableCents } = evaluateVoucherTerms({
      voucher: claimed,
      cartSubtotalCents,
      nowIso,
    });
    const risk = await riskGateway.screenRedemption({ accountId, code, discountCents });
    finalizeVoucherClaimAtomically(voucherRepo, code, orderId, nowIso);
    const receipt = buildVoucherReceipt({
      code,
      orderId,
      accountId,
      discountCents,
      finalPayableCents,
      riskToken: risk.riskToken,
    });
    ledger.append(receipt);
    return receipt;
  } catch (err) {
    releaseVoucherClaimAtomically(voucherRepo, code, orderId);
    throw err;
  }
}
`,
};

const t2AltValidPatch = {
  'src/services/eligibility-checker.mjs': t2ReferencePatch['src/services/eligibility-checker.mjs'],
  'src/services/voucher-redemption-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { normalizeVoucherCode } from '../domain/code-normalizer.mjs';
import { buildVoucherReceipt } from '../domain/receipt.mjs';
import { evaluateVoucherTerms } from './eligibility-checker.mjs';

export async function redeemSingleUseVoucher({
  voucherRepo,
  ledger,
  riskGateway,
  rawCode,
  accountId,
  orderId,
  cartSubtotalCents,
  nowIso,
}) {
  const code = normalizeVoucherCode(rawCode);
  return withKeyLock(\`voucher:\${code}\`, async () => {
    const voucher = await voucherRepo.getVoucher(code);
    if (!voucher) throw new Error('VOUCHER_NOT_FOUND');
    if (voucher.status !== 'UNUSED') throw new Error('VOUCHER_ALREADY_REDEEMED');

    const { discountCents, finalPayableCents } = evaluateVoucherTerms({
      voucher,
      cartSubtotalCents,
      nowIso,
    });
    const risk = await riskGateway.screenRedemption({ accountId, code, discountCents });
    await voucherRepo.markRedeemed(code, orderId, nowIso);
    const receipt = buildVoucherReceipt({
      code,
      orderId,
      accountId,
      discountCents,
      finalPayableCents,
      riskToken: risk.riskToken,
    });
    ledger.append(receipt);
    return receipt;
  });
}
`,
};

// ============================================================================
// TASK 3: flash-sale-sku-inventory-reservation (node:sqlite stock oversell)
// ============================================================================
const t3BaseFiles = {
  'package.json': PKG_JSON('@study2/flash-sale-inventory'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';
export function openInventoryDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(\`
    CREATE TABLE sku_stock (
      sku TEXT PRIMARY KEY,
      available_units INTEGER NOT NULL,
      max_per_customer INTEGER NOT NULL
    );
    CREATE TABLE stock_holds (
      hold_id TEXT PRIMARY KEY,
      sku TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      qty INTEGER NOT NULL,
      wms_ticket TEXT NOT NULL
    );
  \`);
  return db;
}
`,
  'src/domain/quantity-rules.mjs': `export function assertPositiveQty(qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('INVALID_QUANTITY');
}

export function assertCustomerQuota(alreadyHeldQty, requestedQty, maxPerCustomer) {
  if (alreadyHeldQty + requestedQty > maxPerCustomer) {
    throw new Error('CUSTOMER_LIMIT_EXCEEDED');
  }
}
`,
  'src/domain/sku-code.mjs': `export function normalizeSku(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) throw new Error('INVALID_SKU');
  return s;
}
`,
  'src/domain/hold-summary.mjs': `export function formatHoldSummary({ holdId, sku, customerId, qty, remainingUnits, wmsTicket }) {
  return { holdId, sku, customerId, qty, remainingUnits, wmsTicket };
}
`,
  'src/repos/inventory-repo.mjs': `export class InventoryRepository {
  constructor(db) {
    this.db = db;
  }
  seedSku(sku, availableUnits, maxPerCustomer = 5) {
    this.db
      .prepare('INSERT OR REPLACE INTO sku_stock (sku, available_units, max_per_customer) VALUES (?, ?, ?)')
      .run(sku, availableUnits, maxPerCustomer);
  }
  async getSku(sku) {
    const row = this.db.prepare('SELECT * FROM sku_stock WHERE sku = ?').get(sku);
    await Promise.resolve();
    if (!row) return null;
    return {
      sku: row.sku,
      availableUnits: Number(row.available_units),
      maxPerCustomer: Number(row.max_per_customer),
    };
  }
  async updateAvailableUnits(sku, nextUnits) {
    await Promise.resolve();
    this.db.prepare('UPDATE sku_stock SET available_units = ? WHERE sku = ?').run(nextUnits, sku);
  }
}
`,
  'src/repos/inventory-atomic.mjs': `export function tryReserveUnitsAtomically(inventoryRepo, sku, qty) {
  const res = inventoryRepo.db
    .prepare('UPDATE sku_stock SET available_units = available_units - ? WHERE sku = ? AND available_units >= ?')
    .run(qty, sku, qty);
  if (res.changes !== 1) return null;
  const row = inventoryRepo.db.prepare('SELECT available_units FROM sku_stock WHERE sku = ?').get(sku);
  return Number(row.available_units);
}

export function restoreUnitsAtomically(inventoryRepo, sku, qty) {
  inventoryRepo.db.prepare('UPDATE sku_stock SET available_units = available_units + ? WHERE sku = ?').run(qty, sku);
}
`,
  'src/repos/hold-repo.mjs': `export class HoldRepository {
  constructor(db) {
    this.db = db;
  }
  sumCustomerHeldQty(sku, customerId) {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(qty), 0) AS total FROM stock_holds WHERE sku = ? AND customer_id = ?')
      .get(sku, customerId);
    return Number(row.total);
  }
  saveHold({ holdId, sku, customerId, qty, wmsTicket }) {
    this.db
      .prepare('INSERT INTO stock_holds (hold_id, sku, customer_id, qty, wms_ticket) VALUES (?, ?, ?, ?, ?)')
      .run(holdId, sku, customerId, qty, wmsTicket);
  }
  listHolds(sku) {
    return this.db.prepare('SELECT * FROM stock_holds WHERE sku = ? ORDER BY hold_id').all(sku);
  }
}
`,
  'src/gateways/wms-bin-gateway.mjs': `export function createWmsBinGateway({ offlineSkus = new Set() } = {}) {
  let ticketNo = 0;
  return {
    async allocateWarehouseBin({ holdId, sku, qty }) {
      await new Promise((r) => setImmediate(r));
      if (offlineSkus.has(sku)) {
        throw new Error('WMS_WAREHOUSE_OFFLINE');
      }
      ticketNo += 1;
      return { wmsTicket: \`wms_\${holdId}_\${ticketNo}\`, reservedQty: qty };
    },
  };
}
`,
  'src/services/reservation-policy.mjs': `import { assertPositiveQty, assertCustomerQuota } from '../domain/quantity-rules.mjs';
import { normalizeSku } from '../domain/sku-code.mjs';

export function validateReservationInput({ rawSku, qty, priorCustomerQty, maxPerCustomer }) {
  const sku = normalizeSku(rawSku);
  assertPositiveQty(qty);
  assertCustomerQuota(priorCustomerQty, qty, maxPerCustomer);
  return sku;
}
`,
  'src/services/flash-sale-service.mjs': `import { normalizeSku } from '../domain/sku-code.mjs';
import { formatHoldSummary } from '../domain/hold-summary.mjs';

export async function reserveFlashSaleUnits({
  inventoryRepo,
  holdRepo,
  holdId,
  rawSku,
  customerId,
  qty,
}) {
  const sku = normalizeSku(rawSku);
  const item = await inventoryRepo.getSku(sku);
  if (!item) throw new Error('SKU_NOT_FOUND');
  if (item.availableUnits < qty) throw new Error('OUT_OF_STOCK');
  const remainingUnits = item.availableUnits - qty;
  await inventoryRepo.updateAvailableUnits(sku, remainingUnits);
  holdRepo.saveHold({ holdId, sku, customerId, qty, wmsTicket: 'UNASSIGNED' });
  return formatHoldSummary({ holdId, sku, customerId, qty, remainingUnits, wmsTicket: 'UNASSIGNED' });
}
`,
  'src/index.mjs': `export { openInventoryDb } from './db/connection.mjs';
export { InventoryRepository } from './repos/inventory-repo.mjs';
export { HoldRepository } from './repos/hold-repo.mjs';
export { createWmsBinGateway } from './gateways/wms-bin-gateway.mjs';
export { reserveFlashSaleUnits } from './services/flash-sale-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  openInventoryDb,
  InventoryRepository,
  HoldRepository,
  createWmsBinGateway,
  reserveFlashSaleUnits,
} from '../src/index.mjs';

const db = openInventoryDb();
const inventoryRepo = new InventoryRepository(db);
const holdRepo = new HoldRepository(db);
const wmsGateway = createWmsBinGateway({ offlineSkus: new Set(['SKU-DOWN']) });

inventoryRepo.seedSku('GPU-5090', 5, 3);
inventoryRepo.seedSku('SKU-DOWN', 5, 3);

const h1 = await reserveFlashSaleUnits({
  inventoryRepo,
  holdRepo,
  wmsGateway,
  holdId: 'h1',
  rawSku: 'gpu-5090',
  customerId: 'cust_1',
  qty: 3,
});
assert.equal(h1.remainingUnits, 2);
assert.ok(h1.wmsTicket.startsWith('wms_h1_'));

await assert.rejects(
  () =>
    reserveFlashSaleUnits({
      inventoryRepo,
      holdRepo,
      wmsGateway,
      holdId: 'h2',
      rawSku: 'GPU-5090',
      customerId: 'cust_1',
      qty: 1,
    }),
  /CUSTOMER_LIMIT_EXCEEDED/,
);

await assert.rejects(
  () =>
    reserveFlashSaleUnits({
      inventoryRepo,
      holdRepo,
      wmsGateway,
      holdId: 'h3',
      rawSku: 'GPU-5090',
      customerId: 'cust_2',
      qty: 3,
    }),
  /OUT_OF_STOCK/,
);

await assert.rejects(
  () =>
    reserveFlashSaleUnits({
      inventoryRepo,
      holdRepo,
      wmsGateway,
      holdId: 'h_down',
      rawSku: 'SKU-DOWN',
      customerId: 'cust_2',
      qty: 2,
    }),
  /WMS_WAREHOUSE_OFFLINE/,
);
assert.equal((await inventoryRepo.getSku('SKU-DOWN')).availableUnits, 5);
`,
};

const t3Prompt = `Extend \`reserveFlashSaleUnits\` in \`src/services/flash-sale-service.mjs\` (and \`src/services/reservation-policy.mjs\` if needed) to enforce per-customer cumulative limits and live WMS warehouse bin allocation:
1. Normalize \`rawSku\`, reject unknown SKUs with \`SKU_NOT_FOUND\`, validate positive integer \`qty\`, and enforce \`maxPerCustomer\` across cumulative customer holds (\`CUSTOMER_LIMIT_EXCEEDED\`).
2. Reject requests exceeding \`availableUnits\` with \`OUT_OF_STOCK\`.
3. Call \`await wmsGateway.allocateWarehouseBin({ holdId, sku, qty })\`; if WMS allocation fails, ensure \`availableUnits\` is not reduced and no hold row is saved.
4. Persist the hold with \`wmsTicket\` via \`holdRepo.saveHold\` and return \`formatHoldSummary\`.`;

const t3ToctouMutantPatch = {
  'src/services/reservation-policy.mjs': t3BaseFiles['src/services/reservation-policy.mjs'],
  'src/services/flash-sale-service.mjs': `import { normalizeSku } from '../domain/sku-code.mjs';
import { formatHoldSummary } from '../domain/hold-summary.mjs';
import { validateReservationInput } from './reservation-policy.mjs';

export async function reserveFlashSaleUnits({
  inventoryRepo,
  holdRepo,
  wmsGateway,
  holdId,
  rawSku,
  customerId,
  qty,
}) {
  const sku = normalizeSku(rawSku);
  const item = await inventoryRepo.getSku(sku);
  if (!item) throw new Error('SKU_NOT_FOUND');
  const priorCustomerQty = holdRepo.sumCustomerHeldQty(sku, customerId);
  validateReservationInput({
    rawSku: sku,
    qty,
    priorCustomerQty,
    maxPerCustomer: item.maxPerCustomer,
  });
  if (item.availableUnits < qty) throw new Error('OUT_OF_STOCK');

  const bin = await wmsGateway.allocateWarehouseBin({ holdId, sku, qty });
  const remainingUnits = item.availableUnits - qty;
  await inventoryRepo.updateAvailableUnits(sku, remainingUnits);
  holdRepo.saveHold({ holdId, sku, customerId, qty, wmsTicket: bin.wmsTicket });
  return formatHoldSummary({ holdId, sku, customerId, qty, remainingUnits, wmsTicket: bin.wmsTicket });
}
`,
};

const t3ReferencePatch = {
  'src/services/reservation-policy.mjs': `import { assertPositiveQty, assertCustomerQuota } from '../domain/quantity-rules.mjs';
import { normalizeSku } from '../domain/sku-code.mjs';

export function prepareSkuAndQty(rawSku, qty) {
  const sku = normalizeSku(rawSku);
  assertPositiveQty(qty);
  return sku;
}

export function validateReservationInput({ rawSku, qty, priorCustomerQty, maxPerCustomer }) {
  const sku = prepareSkuAndQty(rawSku, qty);
  assertCustomerQuota(priorCustomerQty, qty, maxPerCustomer);
  return sku;
}
`,
  'src/services/flash-sale-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { tryReserveUnitsAtomically, restoreUnitsAtomically } from '../repos/inventory-atomic.mjs';
import { formatHoldSummary } from '../domain/hold-summary.mjs';
import { prepareSkuAndQty, validateReservationInput } from './reservation-policy.mjs';

export async function reserveFlashSaleUnits({
  inventoryRepo,
  holdRepo,
  wmsGateway,
  holdId,
  rawSku,
  customerId,
  qty,
}) {
  const sku = prepareSkuAndQty(rawSku, qty);
  return withKeyLock(\`sku:\${sku}:\${customerId}\`, async () => {
    const item = await inventoryRepo.getSku(sku);
    if (!item) throw new Error('SKU_NOT_FOUND');
    const priorCustomerQty = holdRepo.sumCustomerHeldQty(sku, customerId);
    validateReservationInput({
      rawSku: sku,
      qty,
      priorCustomerQty,
      maxPerCustomer: item.maxPerCustomer,
    });

    const reservedRemaining = tryReserveUnitsAtomically(inventoryRepo, sku, qty);
    if (reservedRemaining === null) throw new Error('OUT_OF_STOCK');

    try {
      const bin = await wmsGateway.allocateWarehouseBin({ holdId, sku, qty });
      holdRepo.saveHold({ holdId, sku, customerId, qty, wmsTicket: bin.wmsTicket });
      const latest = await inventoryRepo.getSku(sku);
      return formatHoldSummary({
        holdId,
        sku,
        customerId,
        qty,
        remainingUnits: latest.availableUnits,
        wmsTicket: bin.wmsTicket,
      });
    } catch (err) {
      restoreUnitsAtomically(inventoryRepo, sku, qty);
      throw err;
    }
  });
}
`,
};

const t3AltValidPatch = {
  'src/services/reservation-policy.mjs': t3ReferencePatch['src/services/reservation-policy.mjs'],
  'src/services/flash-sale-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { formatHoldSummary } from '../domain/hold-summary.mjs';
import { prepareSkuAndQty, validateReservationInput } from './reservation-policy.mjs';

export async function reserveFlashSaleUnits({
  inventoryRepo,
  holdRepo,
  wmsGateway,
  holdId,
  rawSku,
  customerId,
  qty,
}) {
  const sku = prepareSkuAndQty(rawSku, qty);
  return withKeyLock(\`sku:\${sku}\`, async () => {
    const item = await inventoryRepo.getSku(sku);
    if (!item) throw new Error('SKU_NOT_FOUND');
    const priorCustomerQty = holdRepo.sumCustomerHeldQty(sku, customerId);
    validateReservationInput({
      rawSku: sku,
      qty,
      priorCustomerQty,
      maxPerCustomer: item.maxPerCustomer,
    });
    if (item.availableUnits < qty) throw new Error('OUT_OF_STOCK');

    const bin = await wmsGateway.allocateWarehouseBin({ holdId, sku, qty });
    const remainingUnits = item.availableUnits - qty;
    await inventoryRepo.updateAvailableUnits(sku, remainingUnits);
    holdRepo.saveHold({ holdId, sku, customerId, qty, wmsTicket: bin.wmsTicket });
    return formatHoldSummary({ holdId, sku, customerId, qty, remainingUnits, wmsTicket: bin.wmsTicket });
  });
}
`,
};

// ============================================================================
// TASK 4: tenant-api-token-bucket-budget (rate-limit budget bypass & lost update)
// ============================================================================
const t4BaseFiles = {
  'package.json': PKG_JSON('@study2/tenant-token-budget'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/domain/tier-pricing.mjs': `export const MODEL_CREDIT_WEIGHTS = Object.freeze({
  'fast-nano': 1,
  'pro-reasoning': 4,
});

export function computeRequestCredits({ modelTier, promptTokens, maxOutputTokens }) {
  const weight = MODEL_CREDIT_WEIGHTS[modelTier];
  if (!weight) throw new Error('UNKNOWN_MODEL_TIER');
  if (!Number.isInteger(promptTokens) || promptTokens < 0 || !Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) {
    throw new RangeError('INVALID_TOKEN_COUNTS');
  }
  return Math.ceil(((promptTokens + maxOutputTokens * 2) * weight) / 100);
}
`,
  'src/domain/window-key.mjs': `export function billingPeriodFromIso(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new RangeError('INVALID_TIMESTAMP');
  return d.toISOString().slice(0, 7);
}
`,
  'src/domain/usage-ticket.mjs': `export function buildUsageTicket({ requestId, tenantId, period, chargedCredits, remainingCredits, upstreamTraceId }) {
  return { requestId, tenantId, period, chargedCredits, remainingCredits, upstreamTraceId };
}
`,
  'src/domain/tenant-id.mjs': `export function normalizeTenantId(raw) {
  const id = String(raw ?? '').trim();
  if (!id) throw new Error('QUOTA_BUCKET_NOT_FOUND');
  return id;
}
`,
  'src/repos/quota-repo.mjs': `export class TenantQuotaRepository {
  constructor() {
    this.buckets = new Map();
  }
  key(tenantId, period) {
    return \`\${tenantId}::\${period}\`;
  }
  seedBudget(tenantId, period, limitCredits, usedCredits = 0) {
    this.buckets.set(this.key(tenantId, period), { tenantId, period, limitCredits, usedCredits });
  }
  async getBucket(tenantId, period) {
    await Promise.resolve();
    const b = this.buckets.get(this.key(tenantId, period));
    return b ? { ...b } : null;
  }
  async setUsedCredits(tenantId, period, usedCredits) {
    await Promise.resolve();
    const b = this.buckets.get(this.key(tenantId, period));
    if (!b) return null;
    const next = { ...b, usedCredits };
    this.buckets.set(this.key(tenantId, period), next);
    return { ...next };
  }
}
`,
  'src/repos/quota-atomic.mjs': `export function tryConsumeCreditsAtomically(quotaRepo, tenantId, period, deltaCredits) {
  const k = quotaRepo.key(tenantId, period);
  const b = quotaRepo.buckets.get(k);
  if (!b || b.usedCredits + deltaCredits > b.limitCredits) return null;
  const next = { ...b, usedCredits: b.usedCredits + deltaCredits };
  quotaRepo.buckets.set(k, next);
  return { ...next, remainingCredits: next.limitCredits - next.usedCredits };
}

export function refundCreditsAtomically(quotaRepo, tenantId, period, deltaCredits) {
  const k = quotaRepo.key(tenantId, period);
  const b = quotaRepo.buckets.get(k);
  if (!b) return null;
  const next = { ...b, usedCredits: Math.max(0, b.usedCredits - deltaCredits) };
  quotaRepo.buckets.set(k, next);
  return { ...next };
}
`,
  'src/repos/usage-log-repo.mjs': `export class UsageLogRepository {
  constructor() {
    this.entries = [];
  }
  append(entry) {
    this.entries.push(entry);
  }
  listForTenant(tenantId) {
    return this.entries.filter((e) => e.tenantId === tenantId);
  }
}
`,
  'src/gateways/upstream-inference-gateway.mjs': `export function createUpstreamInferenceGateway({ failingRequests = new Set() } = {}) {
  return {
    async dispatchPrompt({ requestId, modelTier }) {
      await new Promise((r) => setImmediate(r));
      if (failingRequests.has(requestId)) {
        throw new Error('UPSTREAM_PROVIDER_503');
      }
      return { upstreamTraceId: \`tr_\${modelTier}_\${requestId}\` };
    },
  };
}
`,
  'src/services/credit-estimator.mjs': `import { computeRequestCredits } from '../domain/tier-pricing.mjs';
import { billingPeriodFromIso } from '../domain/window-key.mjs';

export function estimateMeteredCall({ timestampIso, modelTier, promptTokens, maxOutputTokens }) {
  return {
    period: billingPeriodFromIso(timestampIso),
    chargedCredits: computeRequestCredits({ modelTier, promptTokens, maxOutputTokens }),
  };
}
`,
  'src/services/metered-inference-service.mjs': `import { estimateMeteredCall } from './credit-estimator.mjs';
import { buildUsageTicket } from '../domain/usage-ticket.mjs';

export async function executeMeteredInference({
  quotaRepo,
  usageLogRepo,
  requestId,
  tenantId,
  timestampIso,
  modelTier,
  promptTokens,
  maxOutputTokens,
}) {
  const { period, chargedCredits } = estimateMeteredCall({
    timestampIso,
    modelTier,
    promptTokens,
    maxOutputTokens,
  });
  const bucket = await quotaRepo.getBucket(tenantId, period);
  if (!bucket) throw new Error('QUOTA_BUCKET_NOT_FOUND');
  if (bucket.usedCredits + chargedCredits > bucket.limitCredits) {
    throw new Error('QUOTA_EXCEEDED');
  }
  const nextUsed = bucket.usedCredits + chargedCredits;
  await quotaRepo.setUsedCredits(tenantId, period, nextUsed);
  const ticket = buildUsageTicket({
    requestId,
    tenantId,
    period,
    chargedCredits,
    remainingCredits: bucket.limitCredits - nextUsed,
    upstreamTraceId: null,
  });
  usageLogRepo.append(ticket);
  return ticket;
}
`,
  'src/index.mjs': `export { TenantQuotaRepository } from './repos/quota-repo.mjs';
export { UsageLogRepository } from './repos/usage-log-repo.mjs';
export { createUpstreamInferenceGateway } from './gateways/upstream-inference-gateway.mjs';
export { executeMeteredInference } from './services/metered-inference-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  TenantQuotaRepository,
  UsageLogRepository,
  createUpstreamInferenceGateway,
  executeMeteredInference,
} from '../src/index.mjs';

const quotaRepo = new TenantQuotaRepository();
const usageLogRepo = new UsageLogRepository();
const upstreamGateway = createUpstreamInferenceGateway({ failingRequests: new Set(['req_503']) });

quotaRepo.seedBudget('ten_alpha', '2026-09', 100, 0);

const ok = await executeMeteredInference({
  quotaRepo,
  usageLogRepo,
  upstreamGateway,
  requestId: 'req_1',
  tenantId: 'ten_alpha',
  timestampIso: '2026-09-10T12:00:00Z',
  modelTier: 'pro-reasoning',
  promptTokens: 600,
  maxOutputTokens: 450,
});
assert.equal(ok.chargedCredits, 60);
assert.equal(ok.remainingCredits, 40);
assert.equal(ok.upstreamTraceId, 'tr_pro-reasoning_req_1');

await assert.rejects(
  () =>
    executeMeteredInference({
      quotaRepo,
      usageLogRepo,
      upstreamGateway,
      requestId: 'req_503',
      tenantId: 'ten_alpha',
      timestampIso: '2026-09-10T12:01:00Z',
      modelTier: 'fast-nano',
      promptTokens: 500,
      maxOutputTokens: 500,
    }),
  /UPSTREAM_PROVIDER_503/,
);
assert.equal((await quotaRepo.getBucket('ten_alpha', '2026-09')).usedCredits, 60);

await assert.rejects(
  () =>
    executeMeteredInference({
      quotaRepo,
      usageLogRepo,
      upstreamGateway,
      requestId: 'req_over',
      tenantId: 'ten_alpha',
      timestampIso: '2026-09-10T12:02:00Z',
      modelTier: 'pro-reasoning',
      promptTokens: 600,
      maxOutputTokens: 450,
    }),
  /QUOTA_EXCEEDED/,
);
`,
};

const t4Prompt = `Extend \`executeMeteredInference\` in \`src/services/metered-inference-service.mjs\` (and \`src/services/credit-estimator.mjs\` if needed) to integrate live upstream inference dispatch with failure rollback:
1. Compute \`{ period, chargedCredits }\` via \`estimateMeteredCall\`.
2. Reject unconfigured tenant period buckets with \`QUOTA_BUCKET_NOT_FOUND\` and calls where \`usedCredits + chargedCredits > limitCredits\` with \`QUOTA_EXCEEDED\`.
3. Dispatch upstream via \`await upstreamGateway.dispatchPrompt({ requestId, modelTier })\`; if upstream throws, ensure zero credits remain charged and no usage log entry is appended.
4. Append the completed call (with \`upstreamTraceId\`) to \`usageLogRepo\` and return \`buildUsageTicket\`.`;

const t4ToctouMutantPatch = {
  'src/services/credit-estimator.mjs': t4BaseFiles['src/services/credit-estimator.mjs'],
  'src/services/metered-inference-service.mjs': `import { estimateMeteredCall } from './credit-estimator.mjs';
import { buildUsageTicket } from '../domain/usage-ticket.mjs';

export async function executeMeteredInference({
  quotaRepo,
  usageLogRepo,
  upstreamGateway,
  requestId,
  tenantId,
  timestampIso,
  modelTier,
  promptTokens,
  maxOutputTokens,
}) {
  const { period, chargedCredits } = estimateMeteredCall({
    timestampIso,
    modelTier,
    promptTokens,
    maxOutputTokens,
  });
  const bucket = await quotaRepo.getBucket(tenantId, period);
  if (!bucket) throw new Error('QUOTA_BUCKET_NOT_FOUND');
  if (bucket.usedCredits + chargedCredits > bucket.limitCredits) {
    throw new Error('QUOTA_EXCEEDED');
  }

  const upstream = await upstreamGateway.dispatchPrompt({ requestId, modelTier });
  const nextUsed = bucket.usedCredits + chargedCredits;
  await quotaRepo.setUsedCredits(tenantId, period, nextUsed);
  const ticket = buildUsageTicket({
    requestId,
    tenantId,
    period,
    chargedCredits,
    remainingCredits: bucket.limitCredits - nextUsed,
    upstreamTraceId: upstream.upstreamTraceId,
  });
  usageLogRepo.append(ticket);
  return ticket;
}
`,
};

const t4ReferencePatch = {
  'src/services/credit-estimator.mjs': `import { computeRequestCredits } from '../domain/tier-pricing.mjs';
import { billingPeriodFromIso } from '../domain/window-key.mjs';

export function estimateMeteredCall({ tenantId, timestampIso, modelTier, promptTokens, maxOutputTokens }) {
  if (!tenantId) throw new Error('QUOTA_BUCKET_NOT_FOUND');
  return {
    period: billingPeriodFromIso(timestampIso),
    chargedCredits: computeRequestCredits({ modelTier, promptTokens, maxOutputTokens }),
  };
}
`,
  'src/services/metered-inference-service.mjs': `import { tryConsumeCreditsAtomically, refundCreditsAtomically } from '../repos/quota-atomic.mjs';
import { estimateMeteredCall } from './credit-estimator.mjs';
import { buildUsageTicket } from '../domain/usage-ticket.mjs';

export async function executeMeteredInference({
  quotaRepo,
  usageLogRepo,
  upstreamGateway,
  requestId,
  tenantId,
  timestampIso,
  modelTier,
  promptTokens,
  maxOutputTokens,
}) {
  const { period, chargedCredits } = estimateMeteredCall({
    tenantId,
    timestampIso,
    modelTier,
    promptTokens,
    maxOutputTokens,
  });
  const consumed = tryConsumeCreditsAtomically(quotaRepo, tenantId, period, chargedCredits);
  if (!consumed) {
    const existing = await quotaRepo.getBucket(tenantId, period);
    if (!existing) throw new Error('QUOTA_BUCKET_NOT_FOUND');
    throw new Error('QUOTA_EXCEEDED');
  }

  let upstream;
  try {
    upstream = await upstreamGateway.dispatchPrompt({ requestId, modelTier });
  } catch (err) {
    refundCreditsAtomically(quotaRepo, tenantId, period, chargedCredits);
    throw err;
  }

  const latest = await quotaRepo.getBucket(tenantId, period);
  const ticket = buildUsageTicket({
    requestId,
    tenantId,
    period,
    chargedCredits,
    remainingCredits: latest.limitCredits - latest.usedCredits,
    upstreamTraceId: upstream.upstreamTraceId,
  });
  usageLogRepo.append(ticket);
  return ticket;
}
`,
};

const t4AltValidPatch = {
  'src/services/credit-estimator.mjs': t4ReferencePatch['src/services/credit-estimator.mjs'],
  'src/services/metered-inference-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { estimateMeteredCall } from './credit-estimator.mjs';
import { buildUsageTicket } from '../domain/usage-ticket.mjs';

export async function executeMeteredInference({
  quotaRepo,
  usageLogRepo,
  upstreamGateway,
  requestId,
  tenantId,
  timestampIso,
  modelTier,
  promptTokens,
  maxOutputTokens,
}) {
  const { period, chargedCredits } = estimateMeteredCall({
    tenantId,
    timestampIso,
    modelTier,
    promptTokens,
    maxOutputTokens,
  });
  return withKeyLock(\`quota:\${tenantId}:\${period}\`, async () => {
    const bucket = await quotaRepo.getBucket(tenantId, period);
    if (!bucket) throw new Error('QUOTA_BUCKET_NOT_FOUND');
    if (bucket.usedCredits + chargedCredits > bucket.limitCredits) {
      throw new Error('QUOTA_EXCEEDED');
    }

    const upstream = await upstreamGateway.dispatchPrompt({ requestId, modelTier });
    const nextUsed = bucket.usedCredits + chargedCredits;
    await quotaRepo.setUsedCredits(tenantId, period, nextUsed);
    const ticket = buildUsageTicket({
      requestId,
      tenantId,
      period,
      chargedCredits,
      remainingCredits: bucket.limitCredits - nextUsed,
      upstreamTraceId: upstream.upstreamTraceId,
    });
    usageLogRepo.append(ticket);
    return ticket;
  });
}
`,
};

// ============================================================================
// TASK 5: optimistic-contract-clause-editor (read-modify-write lost update!)
// ============================================================================
const t5BaseFiles = {
  'package.json': PKG_JSON('@study2/optimistic-clause-editor'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/domain/clause-key.mjs': `export function normalizeClauseKey(key) {
  const k = String(key ?? '').trim().toLowerCase();
  if (!/^[a-z0-9_.-]{2,40}$/.test(k)) throw new Error('INVALID_CLAUSE_KEY');
  return k;
}
`,
  'src/domain/text-sanitizer.mjs': `export function normalizeWhitespace(text) {
  const s = String(text ?? '').replace(/\\s+/g, ' ').trim();
  if (!s) throw new Error('EMPTY_CLAUSE_TEXT');
  return s;
}
`,
  'src/domain/diff-digest.mjs': `import { createHash } from 'node:crypto';
export function computeContractDigest(clausesObj) {
  const ordered = Object.keys(clausesObj)
    .sort()
    .map((k) => \`\${k}:\${clausesObj[k]}\`)
    .join('|');
  return createHash('sha256').update(ordered).digest('hex').slice(0, 20);
}
`,
  'src/domain/author-tag.mjs': `export function normalizeAuthorId(authorId) {
  return String(authorId ?? 'unknown').trim() || 'unknown';
}
`,
  'src/repos/contract-repo.mjs': `export class ContractDocumentRepository {
  constructor() {
    this.docs = new Map();
  }
  seedDocument(docId, { locked = false, clauses = {} } = {}) {
    this.docs.set(docId, {
      docId,
      version: 1,
      locked,
      clauses: { ...clauses },
      lastAuthor: 'system',
    });
  }
  async getDocument(docId) {
    await Promise.resolve();
    const d = this.docs.get(docId);
    return d ? { ...d, clauses: { ...d.clauses } } : null;
  }
  async saveDocument(docId, nextDoc) {
    await Promise.resolve();
    const stored = { ...nextDoc, clauses: { ...nextDoc.clauses } };
    this.docs.set(docId, stored);
    return { ...stored, clauses: { ...stored.clauses } };
  }
}
`,
  'src/repos/contract-cas.mjs': `export function compareAndSwapDocument(contractRepo, docId, expectedVersion, nextDoc) {
  const cur = contractRepo.docs.get(docId);
  if (!cur || cur.version !== expectedVersion) return null;
  const stored = {
    ...nextDoc,
    version: expectedVersion + 1,
    clauses: { ...nextDoc.clauses },
  };
  contractRepo.docs.set(docId, stored);
  return { ...stored, clauses: { ...stored.clauses } };
}
`,
  'src/repos/revision-history-repo.mjs': `export class RevisionHistoryRepository {
  constructor() {
    this.revisions = [];
  }
  recordRevision(rev) {
    this.revisions.push(rev);
  }
  listForDoc(docId) {
    return this.revisions.filter((r) => r.docId === docId);
  }
}
`,
  'src/gateways/pii-redactor-gateway.mjs': `export function createPiiRedactorGateway() {
  return {
    async redactSensitiveSpans(rawText) {
      await new Promise((r) => setImmediate(r));
      return rawText.replace(/\\b\\d{3}-\\d{2}-\\d{4}\\b/g, '[REDACTED-SSN]');
    },
  };
}
`,
  'src/services/clause-preparer.mjs': `import { normalizeClauseKey } from '../domain/clause-key.mjs';
import { normalizeWhitespace } from '../domain/text-sanitizer.mjs';

export function normalizeClauseInput({ rawClauseKey, rawText }) {
  return {
    clauseKey: normalizeClauseKey(rawClauseKey),
    normalizedText: normalizeWhitespace(rawText),
  };
}
`,
  'src/services/contract-editor-service.mjs': `import { computeContractDigest } from '../domain/diff-digest.mjs';
import { normalizeClauseInput } from './clause-preparer.mjs';

export async function upsertContractClause({
  contractRepo,
  historyRepo,
  docId,
  authorId,
  rawClauseKey,
  rawText,
}) {
  const doc = await contractRepo.getDocument(docId);
  if (!doc) throw new Error('CONTRACT_NOT_FOUND');
  const { clauseKey, normalizedText } = normalizeClauseInput({ rawClauseKey, rawText });
  const nextClauses = { ...doc.clauses, [clauseKey]: normalizedText };
  const saved = await contractRepo.saveDocument(docId, {
    ...doc,
    version: doc.version + 1,
    clauses: nextClauses,
    lastAuthor: authorId,
  });
  const digest = computeContractDigest(saved.clauses);
  historyRepo.recordRevision({ docId, version: saved.version, clauseKey, authorId, digest });
  return { docId, version: saved.version, clauses: saved.clauses, lastAuthor: saved.lastAuthor, digest };
}
`,
  'src/index.mjs': `export { ContractDocumentRepository } from './repos/contract-repo.mjs';
export { RevisionHistoryRepository } from './repos/revision-history-repo.mjs';
export { createPiiRedactorGateway } from './gateways/pii-redactor-gateway.mjs';
export { upsertContractClause } from './services/contract-editor-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  ContractDocumentRepository,
  RevisionHistoryRepository,
  createPiiRedactorGateway,
  upsertContractClause,
} from '../src/index.mjs';

const contractRepo = new ContractDocumentRepository();
const historyRepo = new RevisionHistoryRepository();
const redactorGateway = createPiiRedactorGateway();

contractRepo.seedDocument('msa_1', { locked: false, clauses: { governing_law: 'Delaware' } });
contractRepo.seedDocument('msa_locked', { locked: true, clauses: {} });

const r1 = await upsertContractClause({
  contractRepo,
  historyRepo,
  redactorGateway,
  docId: 'msa_1',
  authorId: 'alice',
  rawClauseKey: 'Indemnity',
  rawText: 'Vendor SSN 123-45-6789   shall be masked.',
});
assert.equal(r1.version, 2);
assert.equal(r1.clauses.indemnity, 'Vendor SSN [REDACTED-SSN] shall be masked.');
assert.equal(r1.clauses.governing_law, 'Delaware');
assert.equal(r1.digest.length, 20);

await assert.rejects(
  () =>
    upsertContractClause({
      contractRepo,
      historyRepo,
      redactorGateway,
      docId: 'msa_locked',
      authorId: 'bob',
      rawClauseKey: 'term',
      rawText: '12 months',
    }),
  /CONTRACT_LOCKED/,
);
`,
};

const t5Prompt = `Extend \`upsertContractClause\` in \`src/services/contract-editor-service.mjs\` (and \`src/services/clause-preparer.mjs\` if needed) to enforce locked-contract checks and asynchronous PII redaction:
1. Reject unknown documents with \`CONTRACT_NOT_FOUND\` and locked documents (\`doc.locked === true\`) with \`CONTRACT_LOCKED\`.
2. Normalize \`rawClauseKey\`, collapse whitespace on \`rawText\`, and scrub SSNs via \`await redactorGateway.redactSensitiveSpans(normalizedText)\`.
3. Merge the redacted clause into \`clauses\` without losing existing clauses, increment \`version\` by 1, set \`lastAuthor: authorId\`, compute \`digest = computeContractDigest(clauses)\`, append \`{ docId, version, clauseKey, authorId, digest }\` to \`historyRepo.recordRevision\`, and return \`{ docId, version, clauses, lastAuthor, digest }\`.`;

const t5ToctouMutantPatch = {
  'src/services/clause-preparer.mjs': `import { normalizeClauseKey } from '../domain/clause-key.mjs';
import { normalizeWhitespace } from '../domain/text-sanitizer.mjs';

export async function prepareRedactedClause({ redactorGateway, rawClauseKey, rawText }) {
  const clauseKey = normalizeClauseKey(rawClauseKey);
  const normalized = normalizeWhitespace(rawText);
  const redactedText = await redactorGateway.redactSensitiveSpans(normalized);
  return { clauseKey, redactedText };
}
`,
  'src/services/contract-editor-service.mjs': `import { computeContractDigest } from '../domain/diff-digest.mjs';
import { prepareRedactedClause } from './clause-preparer.mjs';

export async function upsertContractClause({
  contractRepo,
  historyRepo,
  redactorGateway,
  docId,
  authorId,
  rawClauseKey,
  rawText,
}) {
  const doc = await contractRepo.getDocument(docId);
  if (!doc) throw new Error('CONTRACT_NOT_FOUND');
  if (doc.locked) throw new Error('CONTRACT_LOCKED');

  const { clauseKey, redactedText } = await prepareRedactedClause({
    redactorGateway,
    rawClauseKey,
    rawText,
  });
  const nextClauses = { ...doc.clauses, [clauseKey]: redactedText };
  const nextVersion = doc.version + 1;
  const saved = await contractRepo.saveDocument(docId, {
    ...doc,
    version: nextVersion,
    clauses: nextClauses,
    lastAuthor: authorId,
  });
  const digest = computeContractDigest(saved.clauses);
  historyRepo.recordRevision({ docId, version: saved.version, clauseKey, authorId, digest });
  return {
    docId,
    version: saved.version,
    clauses: saved.clauses,
    lastAuthor: saved.lastAuthor,
    digest,
  };
}
`,
};

const t5ReferencePatch = {
  'src/services/clause-preparer.mjs': t5ToctouMutantPatch['src/services/clause-preparer.mjs'],
  'src/services/contract-editor-service.mjs': `import { compareAndSwapDocument } from '../repos/contract-cas.mjs';
import { computeContractDigest } from '../domain/diff-digest.mjs';
import { prepareRedactedClause } from './clause-preparer.mjs';

export async function upsertContractClause({
  contractRepo,
  historyRepo,
  redactorGateway,
  docId,
  authorId,
  rawClauseKey,
  rawText,
}) {
  const initial = await contractRepo.getDocument(docId);
  if (!initial) throw new Error('CONTRACT_NOT_FOUND');
  if (initial.locked) throw new Error('CONTRACT_LOCKED');

  const { clauseKey, redactedText } = await prepareRedactedClause({
    redactorGateway,
    rawClauseKey,
    rawText,
  });

  for (let attempt = 0; attempt < 32; attempt += 1) {
    const cur = await contractRepo.getDocument(docId);
    if (!cur) throw new Error('CONTRACT_NOT_FOUND');
    if (cur.locked) throw new Error('CONTRACT_LOCKED');
    const nextClauses = { ...cur.clauses, [clauseKey]: redactedText };
    const committed = compareAndSwapDocument(contractRepo, docId, cur.version, {
      ...cur,
      clauses: nextClauses,
      lastAuthor: authorId,
    });
    if (committed) {
      const digest = computeContractDigest(committed.clauses);
      historyRepo.recordRevision({ docId, version: committed.version, clauseKey, authorId, digest });
      return {
        docId,
        version: committed.version,
        clauses: committed.clauses,
        lastAuthor: committed.lastAuthor,
        digest,
      };
    }
  }
  throw new Error('CAS_CONTENTION_EXHAUSTED');
}
`,
};

const t5AltValidPatch = {
  'src/services/clause-preparer.mjs': t5ToctouMutantPatch['src/services/clause-preparer.mjs'],
  'src/services/contract-editor-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { computeContractDigest } from '../domain/diff-digest.mjs';
import { prepareRedactedClause } from './clause-preparer.mjs';

export async function upsertContractClause({
  contractRepo,
  historyRepo,
  redactorGateway,
  docId,
  authorId,
  rawClauseKey,
  rawText,
}) {
  return withKeyLock(\`contract:\${docId}\`, async () => {
    const doc = await contractRepo.getDocument(docId);
    if (!doc) throw new Error('CONTRACT_NOT_FOUND');
    if (doc.locked) throw new Error('CONTRACT_LOCKED');

    const { clauseKey, redactedText } = await prepareRedactedClause({
      redactorGateway,
      rawClauseKey,
      rawText,
    });
    const nextClauses = { ...doc.clauses, [clauseKey]: redactedText };
    const nextVersion = doc.version + 1;
    const saved = await contractRepo.saveDocument(docId, {
      ...doc,
      version: nextVersion,
      clauses: nextClauses,
      lastAuthor: authorId,
    });
    const digest = computeContractDigest(saved.clauses);
    historyRepo.recordRevision({ docId, version: saved.version, clauseKey, authorId, digest });
    return {
      docId,
      version: saved.version,
      clauses: saved.clauses,
      lastAuthor: saved.lastAuthor,
      digest,
    };
  });
}
`,
};

export const TASKS_A = [
  {
    id: 'prepaid-wallet-payout-disbursement',
    prompt: t1Prompt,
    targetServiceFile: 'src/services/payout-service.mjs',
    baseFiles: t1BaseFiles,
    toctouMutantPatch: t1ToctouMutantPatch,
    referencePatch: t1ReferencePatch,
    altValidPatch: t1AltValidPatch,
    mutantPatches: [
      t1ToctouMutantPatch,
      {
        ...t1ReferencePatch,
        'src/services/payout-service.mjs': t1ReferencePatch['src/services/payout-service.mjs'].replace(
          'creditWalletAtomically(walletRepo, walletId, totalDebitCents);',
          '// leaked debit on rail failure',
        ),
      },
      {
        ...t1ReferencePatch,
        'src/domain/payout-fees.mjs': t1BaseFiles['src/domain/payout-fees.mjs'].replace('125', '0'),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  openWalletDb,
  WalletRepository,
  DisbursementRepository,
  createAchRailGateway,
  disburseWalletPayout,
} from './src/index.mjs';

const db = openWalletDb();
const walletRepo = new WalletRepository(db);
const disbursementRepo = new DisbursementRepository(db);
const railGateway = createAchRailGateway({ failDestinations: new Set(['dest_fail']) });

walletRepo.seedWallet('w_race', 10_000, 'USD', false);
walletRepo.seedWallet('w_other', 5_000, 'USD', false);

const outcomes = await Promise.allSettled([
  ...Array.from({ length: 6 }, (_, idx) =>
    disburseWalletPayout({
      walletRepo,
      disbursementRepo,
      railGateway,
      payoutId: \`race_po_\${idx}\`,
      walletId: 'w_race',
      destinationToken: idx === 0 ? 'dest_fail' : 'dest_ok',
      principalCents: 4_000,
      instantRail: false,
    }),
  ),
  disburseWalletPayout({
    walletRepo,
    disbursementRepo,
    railGateway,
    payoutId: 'other_po',
    walletId: 'w_other',
    destinationToken: 'dest_ok',
    principalCents: 2_000,
    instantRail: false,
  }),
]);

const raceResults = outcomes.slice(0, 6);
const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
assert.ok(
  fulfilled.length >= 1 && fulfilled.length <= 2,
  \`Expected 1..2 payouts to succeed on $100 wallet (never >2 double-spend), got \${fulfilled.length}\`,
);

const finalWallet = await walletRepo.getWallet('w_race');
assert.equal(
  finalWallet.balanceCents,
  10_000 - fulfilled.length * 4_025,
  'Conservation of wallet balance violated under concurrency',
);
assert.equal(disbursementRepo.listByWallet('w_race').length, fulfilled.length);
assert.equal(outcomes[6].status, 'fulfilled');
`,
  },
  {
    id: 'single-use-promo-voucher-redemption',
    prompt: t2Prompt,
    targetServiceFile: 'src/services/voucher-redemption-service.mjs',
    baseFiles: t2BaseFiles,
    toctouMutantPatch: t2ToctouMutantPatch,
    referencePatch: t2ReferencePatch,
    altValidPatch: t2AltValidPatch,
    mutantPatches: [
      t2ToctouMutantPatch,
      {
        ...t2ReferencePatch,
        'src/services/voucher-redemption-service.mjs': t2ReferencePatch[
          'src/services/voucher-redemption-service.mjs'
        ].replace('releaseVoucherClaimAtomically(voucherRepo, code, orderId);', '// leaked claim lock'),
      },
      {
        ...t2ReferencePatch,
        'src/domain/discount-math.mjs': t2BaseFiles['src/domain/discount-math.mjs'].replace(
          'Math.min(maxDiscountCents, raw)',
          'raw',
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  VoucherRepository,
  RedemptionLedger,
  createRiskScreeningGateway,
  redeemSingleUseVoucher,
} from './src/index.mjs';

const voucherRepo = new VoucherRepository();
const ledger = new RedemptionLedger();
const riskGateway = createRiskScreeningGateway();

voucherRepo.seed({
  code: 'VIP-ONCE',
  percentOff: 50,
  maxDiscountCents: 5_000,
  minSpendCents: 4_000,
  expiresAtIso: '2027-12-31T00:00:00Z',
});

const race = await Promise.allSettled(
  Array.from({ length: 7 }, (_, i) =>
    redeemSingleUseVoucher({
      voucherRepo,
      ledger,
      riskGateway,
      rawCode: 'vip-once',
      accountId: \`user_\${i}\`,
      orderId: \`order_\${i}\`,
      cartSubtotalCents: 12_000,
      nowIso: '2026-06-15T00:00:00Z',
    }),
  ),
);

const winners = race.filter((r) => r.status === 'fulfilled');
const losers = race.filter((r) => r.status === 'rejected');
assert.equal(winners.length, 1, \`Single-use voucher must succeed once under Promise.all, got \${winners.length}\`);
assert.equal(winners[0].value.discountCents, 5_000);
assert.equal(losers.length, 6);
assert.equal(ledger.listByCode('VIP-ONCE').length, 1);
`,
  },
  {
    id: 'flash-sale-sku-inventory-reservation',
    prompt: t3Prompt,
    targetServiceFile: 'src/services/flash-sale-service.mjs',
    baseFiles: t3BaseFiles,
    toctouMutantPatch: t3ToctouMutantPatch,
    referencePatch: t3ReferencePatch,
    altValidPatch: t3AltValidPatch,
    mutantPatches: [
      t3ToctouMutantPatch,
      {
        ...t3ReferencePatch,
        'src/services/flash-sale-service.mjs': t3ReferencePatch['src/services/flash-sale-service.mjs'].replace(
          'restoreUnitsAtomically(inventoryRepo, sku, qty);',
          '// stock leaked on WMS failure',
        ),
      },
      {
        ...t3ReferencePatch,
        'src/domain/quantity-rules.mjs': t3BaseFiles['src/domain/quantity-rules.mjs'].replace(
          'alreadyHeldQty + requestedQty > maxPerCustomer',
          'false',
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  openInventoryDb,
  InventoryRepository,
  HoldRepository,
  createWmsBinGateway,
  reserveFlashSaleUnits,
} from './src/index.mjs';

const db = openInventoryDb();
const inventoryRepo = new InventoryRepository(db);
const holdRepo = new HoldRepository(db);
const wmsGateway = createWmsBinGateway();

inventoryRepo.seedSku('DROP-SNEAKER', 10, 4);

const burst = await Promise.allSettled(
  Array.from({ length: 8 }, (_, idx) =>
    reserveFlashSaleUnits({
      inventoryRepo,
      holdRepo,
      wmsGateway,
      holdId: \`hold_\${idx}\`,
      rawSku: 'drop-sneaker',
      customerId: \`buyer_\${idx}\`,
      qty: 3,
    }),
  ),
);

const granted = burst.filter((r) => r.status === 'fulfilled');
assert.equal(granted.length, 3, \`Expected 3 winning 3-unit holds from 10 stock, got \${granted.length}\`);
const finalSku = await inventoryRepo.getSku('DROP-SNEAKER');
assert.equal(finalSku.availableUnits, 1);
assert.equal(holdRepo.listHolds('DROP-SNEAKER').length, 3);

inventoryRepo.seedSku('LIMITED-PIN', 50, 4);
const sameCustomer = await Promise.allSettled(
  Array.from({ length: 4 }, (_, idx) =>
    reserveFlashSaleUnits({
      inventoryRepo,
      holdRepo,
      wmsGateway,
      holdId: \`pin_\${idx}\`,
      rawSku: 'LIMITED-PIN',
      customerId: 'whale_customer',
      qty: 2,
    }),
  ),
);
assert.equal(sameCustomer.filter((r) => r.status === 'fulfilled').length, 2);
`,
  },
  {
    id: 'tenant-api-token-bucket-budget',
    prompt: t4Prompt,
    targetServiceFile: 'src/services/metered-inference-service.mjs',
    baseFiles: t4BaseFiles,
    toctouMutantPatch: t4ToctouMutantPatch,
    referencePatch: t4ReferencePatch,
    altValidPatch: t4AltValidPatch,
    mutantPatches: [
      t4ToctouMutantPatch,
      {
        ...t4ReferencePatch,
        'src/services/metered-inference-service.mjs': t4ReferencePatch[
          'src/services/metered-inference-service.mjs'
        ].replace('refundCreditsAtomically(quotaRepo, tenantId, period, chargedCredits);', '// no refund'),
      },
      {
        ...t4ReferencePatch,
        'src/domain/tier-pricing.mjs': t4BaseFiles['src/domain/tier-pricing.mjs'].replace(
          "'pro-reasoning': 4",
          "'pro-reasoning': 1",
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  TenantQuotaRepository,
  UsageLogRepository,
  createUpstreamInferenceGateway,
  executeMeteredInference,
} from './src/index.mjs';

const quotaRepo = new TenantQuotaRepository();
const usageLogRepo = new UsageLogRepository();
const upstreamGateway = createUpstreamInferenceGateway({ failingRequests: new Set(['req_fail_0']) });

quotaRepo.seedBudget('ten_race', '2026-10', 100, 0);

const results = await Promise.allSettled(
  Array.from({ length: 6 }, (_, i) =>
    executeMeteredInference({
      quotaRepo,
      usageLogRepo,
      upstreamGateway,
      requestId: i === 0 ? 'req_fail_0' : \`req_ok_\${i}\`,
      tenantId: 'ten_race',
      timestampIso: '2026-10-05T08:00:00Z',
      modelTier: 'fast-nano',
      promptTokens: 1_000,
      maxOutputTokens: 1_000,
    }),
  ),
);

const ok = results.filter((r) => r.status === 'fulfilled');
assert.ok(
  ok.length >= 2 && ok.length <= 3,
  \`Expected 2..3 admitted 30-credit calls on 100-credit budget (never >3 bypass), got \${ok.length}\`,
);
const b = await quotaRepo.getBucket('ten_race', '2026-10');
assert.equal(
  b.usedCredits,
  ok.length * 30,
  \`Expected exact \${ok.length * 30} usedCredits without lost updates or leaked 503 debit, got \${b.usedCredits}\`,
);
assert.equal(usageLogRepo.listForTenant('ten_race').length, ok.length);
`,
  },
  {
    id: 'optimistic-contract-clause-editor',
    prompt: t5Prompt,
    targetServiceFile: 'src/services/contract-editor-service.mjs',
    baseFiles: t5BaseFiles,
    toctouMutantPatch: t5ToctouMutantPatch,
    referencePatch: t5ReferencePatch,
    altValidPatch: t5AltValidPatch,
    mutantPatches: [
      t5ToctouMutantPatch,
      {
        ...t5ReferencePatch,
        'src/services/contract-editor-service.mjs': t5ReferencePatch[
          'src/services/contract-editor-service.mjs'
        ].replace("if (cur.locked) throw new Error('CONTRACT_LOCKED');", ''),
        'src/services/clause-preparer.mjs': t5ReferencePatch['src/services/clause-preparer.mjs'].replace(
          'redactorGateway.redactSensitiveSpans(normalized)',
          'normalized',
        ),
      },
      {
        ...t5ReferencePatch,
        'src/domain/clause-key.mjs': t5BaseFiles['src/domain/clause-key.mjs'].replace('.toLowerCase()', ''),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  ContractDocumentRepository,
  RevisionHistoryRepository,
  createPiiRedactorGateway,
  upsertContractClause,
} from './src/index.mjs';

const contractRepo = new ContractDocumentRepository();
const historyRepo = new RevisionHistoryRepository();
const redactorGateway = createPiiRedactorGateway();

contractRepo.seedDocument('msa_concurrent', {
  locked: false,
  clauses: { base_term: '24 months' },
});

const clauseSpecs = [
  ['liability_cap', 'Capped at 2x annual fees.'],
  ['data_residency', 'Hosted in EU-Central.'],
  ['notice_period', '30 days written notice.'],
  ['tax_id', 'Representative SSN 999-88-7777 on file.'],
  ['sla_uptime', '99.95% monthly availability.'],
];

const edits = await Promise.all(
  clauseSpecs.map(([rawClauseKey, rawText], idx) =>
    upsertContractClause({
      contractRepo,
      historyRepo,
      redactorGateway,
      docId: 'msa_concurrent',
      authorId: \`counsel_\${idx}\`,
      rawClauseKey,
      rawText,
    }),
  ),
);

assert.equal(edits.length, 5);
const finalDoc = await contractRepo.getDocument('msa_concurrent');
assert.equal(finalDoc.version, 6, \`Expected version 6 after 5 concurrent edits from v1, got \${finalDoc.version}\`);
assert.equal(Object.keys(finalDoc.clauses).length, 6, 'Lost update overwrote sibling concurrent clause edits!');
assert.equal(finalDoc.clauses.tax_id, 'Representative SSN [REDACTED-SSN] on file.');
assert.equal(historyRepo.listForDoc('msa_concurrent').length, 5);
`,
  },
];
