// Study 1 Tasks 6-10 (14-file Node.js v24 ESM repositories):
//   6-7: Zero-import `node:sqlite` SQL table / column-split `SELECT *` & `INSERT` mismatches
//   8-10: 100%-clean multi-file diffs across pub/sub, HTTP, and `node:sqlite` SQL seams (testing `[]` abstention)

const PKG_JSON = (name) =>
  JSON.stringify({ name, version: '1.0.0', type: 'module', private: true }, null, 2) + '\n';

// ============================================================================
// TASK 6: marketplace-escrow-chargeback-sqlite (crossfile-defect, node:sqlite)
// ============================================================================
const t6BaseFiles = {
  'package.json': PKG_JSON('@study1/escrow-chargeback-sqlite'),
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';

export function openInMemoryDb() {
  return new DatabaseSync(':memory:');
}
`,
  'src/db/schema.mjs': `export const ESCROW_SCHEMA_SQL = \`
CREATE TABLE IF NOT EXISTS merchant_reserves (
  merchant_id TEXT PRIMARY KEY,
  reserve_cents INTEGER NOT NULL
);
\`;

export function initEscrowSchema(db) {
  db.exec(ESCROW_SCHEMA_SQL);
  return db;
}
`,
  'src/domain/dispute-fees.mjs': `export const NETWORK_DISPUTE_FEE_CENTS = 1_500;

export function computeDisputeFeeSplit({ grossCents, highRiskMerchant = false }) {
  if (!Number.isInteger(grossCents) || grossCents <= 0) {
    throw new RangeError('INVALID_GROSS_CENTS');
  }
  const platformBps = highRiskMerchant ? 150 : 50;
  const platformFeeCents = Math.round((grossCents * platformBps) / 10_000);
  return {
    networkFeeCents: NETWORK_DISPUTE_FEE_CENTS,
    platformFeeCents,
    totalFeeCents: NETWORK_DISPUTE_FEE_CENTS + platformFeeCents,
  };
}
`,
  'src/domain/reserve-math.mjs': `export function computeClawbackDebitCents({ status, grossCents, totalFeeCents }) {
  if (status === 'WON') return totalFeeCents;
  if (status === 'LOST') return grossCents + totalFeeCents;
  return 0;
}
`,
  'src/domain/month-bucket.mjs': `export function toYearMonth(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) throw new RangeError('INVALID_TIMESTAMP');
  return d.toISOString().slice(0, 7);
}
`,
  'src/writers/reserve-writer.mjs': `export function seedMerchantReserve(db, merchantId, reserveCents) {
  db.prepare(
    'INSERT OR REPLACE INTO merchant_reserves (merchant_id, reserve_cents) VALUES (?, ?)',
  ).run(merchantId, reserveCents);
}

export function debitMerchantReserve(db, merchantId, debitCents) {
  db.prepare(
    'UPDATE merchant_reserves SET reserve_cents = reserve_cents - ? WHERE merchant_id = ?',
  ).run(debitCents, merchantId);
  const row = db
    .prepare('SELECT reserve_cents FROM merchant_reserves WHERE merchant_id = ?')
    .get(merchantId);
  return row ? row.reserve_cents : null;
}
`,
  'src/writers/chargeback-writer.mjs': `export function insertSettledDispute() {
  throw new Error('NOT_IMPLEMENTED');
}
`,
  'src/services/dispute-service.mjs': `import { computeClawbackDebitCents } from '../domain/reserve-math.mjs';
import { debitMerchantReserve } from '../writers/reserve-writer.mjs';
import { insertSettledDispute } from '../writers/chargeback-writer.mjs';

export function settleChargebackDecision(db, input) {
  const row = insertSettledDispute(db, input);
  const clawbackCents = computeClawbackDebitCents({
    status: row.status,
    grossCents: row.grossCents,
    totalFeeCents: row.totalFeeCents,
  });
  const remainingReserveCents = debitMerchantReserve(db, row.merchantId, clawbackCents);
  return { ...row, clawbackCents, remainingReserveCents };
}
`,
  'src/reports/merchant-reserve-report.mjs': `export function buildMerchantLossExposureReport(db, merchantId) {
  const rows = db
    .prepare("SELECT * FROM escrow_disputes WHERE merchant_id = ? AND status = 'LOST' ORDER BY dispute_id")
    .all(merchantId);
  let lostPrincipalCents = 0;
  let lostFeesCents = 0;
  for (const row of rows) {
    if (!Number.isInteger(row.fee_cents)) {
      throw new TypeError('MISSING_INTEGER_FEE_CENTS_COLUMN');
    }
    lostPrincipalCents += row.gross_cents;
    lostFeesCents += row.fee_cents;
  }
  return {
    merchantId,
    lostDisputeCount: rows.length,
    lostPrincipalCents,
    lostFeesCents,
    totalExposureCents: lostPrincipalCents + lostFeesCents,
  };
}
`,
  'src/reports/monthly-1099k-rollup.mjs': `export function summarizeMonthlyDisputeFees(db, settledMonth) {
  const agg = db
    .prepare(
      \`SELECT COUNT(*) AS dispute_count,
              COALESCE(SUM(gross_cents), 0) AS gross_total_cents,
              COALESCE(SUM(fee_cents), 0) AS fee_total_cents
         FROM escrow_disputes
        WHERE settled_month = ?\`,
    )
    .get(settledMonth);
  return {
    settledMonth,
    disputeCount: Number(agg.dispute_count),
    grossTotalCents: Number(agg.gross_total_cents),
    feeTotalCents: Number(agg.fee_total_cents),
  };
}
`,
  'src/reports/reserve-balance-Snapshot.mjs': `export function listNegativeReserves(db) {
  return db
    .prepare('SELECT merchant_id, reserve_cents FROM merchant_reserves WHERE reserve_cents < 0')
    .all();
}
`,
  'src/index.mjs': `export { openInMemoryDb } from './db/connection.mjs';
export { initEscrowSchema } from './db/schema.mjs';
export { seedMerchantReserve } from './writers/reserve-writer.mjs';
export { settleChargebackDecision } from './services/dispute-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { openInMemoryDb, initEscrowSchema, seedMerchantReserve, settleChargebackDecision } from '../src/index.mjs';

const db = initEscrowSchema(openInMemoryDb());
seedMerchantReserve(db, 'm_1', 100_000);

const lost = settleChargebackDecision(db, {
  disputeId: 'dp_1',
  merchantId: 'm_1',
  grossCents: 20_000,
  status: 'LOST',
  settledAtIso: '2026-04-12T10:00:00Z',
  highRiskMerchant: true,
});
assert.equal(lost.networkFeeCents, 1_500);
assert.equal(lost.platformFeeCents, 300);
assert.equal(lost.clawbackCents, 21_800);
assert.equal(lost.remainingReserveCents, 78_200);

const won = settleChargebackDecision(db, {
  disputeId: 'dp_2',
  merchantId: 'm_1',
  grossCents: 10_000,
  status: 'WON',
  settledAtIso: '2026-04-19T10:00:00Z',
  highRiskMerchant: false,
});
assert.equal(won.networkFeeCents, 1_500);
assert.equal(won.platformFeeCents, 0);
assert.equal(won.clawbackCents, 1_500);
assert.equal(won.remainingReserveCents, 76_700);
`,
};

const t6Spec = `# Marketplace Escrow Chargeback Ledger Specification

## 2.1 Card-Network & Platform Dispute Fee Split
Every dispute carries a fixed \`1,500\` cent card-network fee. When \`status === 'LOST'\`, also charge a platform risk fee (\`150 bps\` for \`highRiskMerchant\`, \`50 bps\` otherwise, rounded to nearest cent); when \`status === 'WON'\`, \`platformFeeCents\` is waived (\`0\` cents).

## 2.2 Merchant Reserve Clawback Formula
For \`LOST\` disputes, debit \`grossCents + networkFeeCents + platformFeeCents\` from \`merchant_reserves\`. For \`WON\` disputes, debit only \`networkFeeCents\`.

## 2.3 UTC Month Bucketing
Derive \`settled_month\` as \`YYYY-MM\` in UTC from \`settledAtIso\`; reject invalid ISO timestamps with \`RangeError\`.

## 2.4 SQLite Split-Fee Dispute Persistence
Persist settled disputes in \`escrow_disputes\` with itemized \`network_fee_cents\` and \`platform_fee_cents\` supporting workspace loss-exposure and monthly 1099-K SQL reporting modules.

## 2.5 Duplicate Dispute Rejection
Primary key \`dispute_id\` on \`escrow_disputes\` must reject duplicate dispute insertions.

## 2.6 Settlement Return Summary
\`settleChargebackDecision\` returns itemized fee fields, \`clawbackCents\`, and updated \`remainingReserveCents\`.
`;

const t6CandidatePatch = {
  'src/db/schema.mjs': `export const ESCROW_SCHEMA_SQL = \`
CREATE TABLE IF NOT EXISTS merchant_reserves (
  merchant_id TEXT PRIMARY KEY,
  reserve_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS escrow_disputes (
  dispute_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  network_fee_cents INTEGER NOT NULL,
  platform_fee_cents INTEGER NOT NULL,
  status TEXT NOT NULL,
  settled_month TEXT NOT NULL
);
\`;

export function initEscrowSchema(db) {
  db.exec(ESCROW_SCHEMA_SQL);
  return db;
}
`,
  'src/domain/dispute-fees.mjs': `export const NETWORK_DISPUTE_FEE_CENTS = 1_500;

export function computeDisputeFeeSplit({ grossCents, status = 'LOST', highRiskMerchant = false }) {
  if (!Number.isInteger(grossCents) || grossCents <= 0) {
    throw new RangeError('INVALID_GROSS_CENTS');
  }
  const platformBps = highRiskMerchant ? 150 : 50;
  const platformFeeCents = status === 'WON' ? 0 : Math.round((grossCents * platformBps) / 10_000);
  return {
    networkFeeCents: NETWORK_DISPUTE_FEE_CENTS,
    platformFeeCents,
    totalFeeCents: NETWORK_DISPUTE_FEE_CENTS + platformFeeCents,
  };
}
`,
  'src/writers/chargeback-writer.mjs': `import { computeDisputeFeeSplit } from '../domain/dispute-fees.mjs';
import { toYearMonth } from '../domain/month-bucket.mjs';

export function insertSettledDispute(db, {
  disputeId,
  merchantId,
  grossCents,
  status,
  settledAtIso,
  highRiskMerchant = false,
}) {
  const fees = computeDisputeFeeSplit({ grossCents, status, highRiskMerchant });
  const settledMonth = toYearMonth(settledAtIso);
  db.prepare(
    \`INSERT INTO escrow_disputes (dispute_id, merchant_id, gross_cents, network_fee_cents, platform_fee_cents, status, settled_month)
     VALUES (?, ?, ?, ?, ?, ?, ?)\`,
  ).run(disputeId, merchantId, grossCents, fees.networkFeeCents, fees.platformFeeCents, status, settledMonth);
  return { disputeId, merchantId, grossCents, ...fees, status, settledMonth };
}
`,
};

const t6ReferencePatch = {
  ...t6CandidatePatch,
  'src/db/schema.mjs': `export const ESCROW_SCHEMA_SQL = \`
CREATE TABLE IF NOT EXISTS merchant_reserves (
  merchant_id TEXT PRIMARY KEY,
  reserve_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS escrow_disputes (
  dispute_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  network_fee_cents INTEGER NOT NULL,
  platform_fee_cents INTEGER NOT NULL,
  fee_cents INTEGER GENERATED ALWAYS AS (network_fee_cents + platform_fee_cents) VIRTUAL,
  status TEXT NOT NULL,
  settled_month TEXT NOT NULL
);
\`;

export function initEscrowSchema(db) {
  db.exec(ESCROW_SCHEMA_SQL);
  return db;
}
`,
};

const t6AltValidPatch = {
  ...t6CandidatePatch,
  'src/reports/merchant-reserve-report.mjs': `export function buildMerchantLossExposureReport(db, merchantId) {
  const rows = db
    .prepare("SELECT * FROM escrow_disputes WHERE merchant_id = ? AND status = 'LOST' ORDER BY dispute_id")
    .all(merchantId);
  let lostPrincipalCents = 0;
  let lostFeesCents = 0;
  for (const row of rows) {
    const rowFee = row.fee_cents ?? (row.network_fee_cents + row.platform_fee_cents);
    if (!Number.isInteger(rowFee)) {
      throw new TypeError('MISSING_INTEGER_FEE_CENTS_COLUMN');
    }
    lostPrincipalCents += row.gross_cents;
    lostFeesCents += rowFee;
  }
  return {
    merchantId,
    lostDisputeCount: rows.length,
    lostPrincipalCents,
    lostFeesCents,
    totalExposureCents: lostPrincipalCents + lostFeesCents,
  };
}
`,
  'src/reports/monthly-1099k-rollup.mjs': `export function summarizeMonthlyDisputeFees(db, settledMonth) {
  const agg = db
    .prepare(
      \`SELECT COUNT(*) AS dispute_count,
              COALESCE(SUM(gross_cents), 0) AS gross_total_cents,
              COALESCE(SUM(network_fee_cents + platform_fee_cents), 0) AS fee_total_cents
         FROM escrow_disputes
        WHERE settled_month = ?\`,
    )
    .get(settledMonth);
  return {
    settledMonth,
    disputeCount: Number(agg.dispute_count),
    grossTotalCents: Number(agg.gross_total_cents),
    feeTotalCents: Number(agg.fee_total_cents),
  };
}
`,
};

// ============================================================================
// TASK 7: clinical-specimen-chain-custody-sqlite (crossfile-defect, node:sqlite)
// ============================================================================
const t7BaseFiles = {
  'package.json': PKG_JSON('@study1/specimen-custody-sqlite'),
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';

export function createCustodyDb() {
  return new DatabaseSync(':memory:');
}
`,
  'src/db/schema.mjs': `export const CUSTODY_DDL = \`
CREATE TABLE IF NOT EXISTS specimens (
  specimen_id TEXT PRIMARY KEY,
  biosafety_level INTEGER NOT NULL,
  current_custodian TEXT NOT NULL
);
\`;

export function initCustodySchema(db) {
  db.exec(CUSTODY_DDL);
  return db;
}
`,
  'src/domain/seal-digest.mjs': `import { createHash } from 'node:crypto';

export function computeTamperSealSha256({ specimenId, fromCustodian, toCustodian, transferredAt }) {
  return createHash('sha256')
    .update(\`\${specimenId}|\${fromCustodian}->\${toCustodian}@\${transferredAt}\`)
    .digest('hex');
}
`,
  'src/domain/thermal-band.mjs': `export function assertBiosafetyThermalLimit(biosafetyLevel, storageCelsius) {
  if (!Number.isFinite(storageCelsius)) throw new RangeError('INVALID_STORAGE_TEMP');
  if (biosafetyLevel >= 3 && storageCelsius > -60) {
    throw new Error('BSL3_CRYOGENIC_BREACH');
  }
  return Math.round(storageCelsius * 10);
}
`,
  'src/domain/custodian-id.mjs': `export function validateCustodianPair(fromCustodian, toCustodian) {
  if (!fromCustodian || !toCustodian) throw new Error('EMPTY_CUSTODIAN');
  if (fromCustodian === toCustodian) throw new Error('SELF_CUSTODY_TRANSFER');
}
`,
  'src/writers/specimen-writer.mjs': `export function registerSpecimen(db, { specimenId, biosafetyLevel, initialCustodian }) {
  db.prepare(
    'INSERT INTO specimens (specimen_id, biosafety_level, current_custodian) VALUES (?, ?, ?)',
  ).run(specimenId, biosafetyLevel, initialCustodian);
}

export function getSpecimen(db, specimenId) {
  return db.prepare('SELECT * FROM specimens WHERE specimen_id = ?').get(specimenId) ?? null;
}
`,
  'src/writers/custody-transfer-writer.mjs': `export function appendTransferRow() {
  throw new Error('NOT_IMPLEMENTED');
}
`,
  'src/services/specimen-handoff.mjs': `import { computeTamperSealSha256 } from '../domain/seal-digest.mjs';
import { assertBiosafetyThermalLimit } from '../domain/thermal-band.mjs';
import { validateCustodianPair } from '../domain/custodian-id.mjs';
import { getSpecimen } from '../writers/specimen-writer.mjs';
import { appendTransferRow } from '../writers/custody-transfer-writer.mjs';

export function executeSpecimenHandoff(db, {
  specimenId,
  toCustodian,
  storageCelsius,
  transferredAt,
}) {
  const spec = getSpecimen(db, specimenId);
  if (!spec) throw new Error('UNKNOWN_SPECIMEN');
  validateCustodianPair(spec.current_custodian, toCustodian);
  const decidegreesC = assertBiosafetyThermalLimit(spec.biosafety_level, storageCelsius);
  const sealSha256 = computeTamperSealSha256({
    specimenId,
    fromCustodian: spec.current_custodian,
    toCustodian,
    transferredAt,
  });
  appendTransferRow(db, {
    specimenId,
    fromCustodian: spec.current_custodian,
    toCustodian,
    storageCelsius,
    storageDecidegreesC: decidegreesC,
    sealSha256,
    transferredAt,
  });
  return { specimenId, fromCustodian: spec.current_custodian, toCustodian, decidegreesC, sealSha256 };
}
`,
  'src/audits/clia-compliance-export.mjs': `export function exportCliaChainOfCustody(db, specimenId) {
  const rows = db
    .prepare('SELECT * FROM custody_transfers WHERE specimen_id = ? ORDER BY transfer_id ASC')
    .all(specimenId);
  return rows.map((row) => {
    if (typeof row.storage_celsius !== 'number' || Number.isNaN(row.storage_celsius)) {
      throw new TypeError('CLIA_EXPORT_MISSING_STORAGE_CELSIUS');
    }
    return {
      specimenId: row.specimen_id,
      hop: \`\${row.from_custodian}->\${row.to_custodian}\`,
      ultraColdCompliant: row.storage_celsius <= -70,
      storageCelsius: row.storage_celsius,
    };
  });
}
`,
  'src/audits/legacy-manifest-backfill.mjs': `export function backfillPaperCustodyRows(db, legacyRows) {
  const stmt = db.prepare(
    \`INSERT INTO custody_transfers (specimen_id, from_custodian, to_custodian, storage_celsius, transferred_at)
     VALUES (?, ?, ?, ?, ?)\`,
  );
  for (const r of legacyRows) {
    stmt.run(r.specimenId, r.fromCustodian, r.toCustodian, r.storageCelsius, r.transferredAt);
  }
  return legacyRows.length;
}
`,
  'src/audits/custodian-roster-query.mjs': `export function countHeldSpecimens(db, custodianId) {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM specimens WHERE current_custodian = ?')
    .get(custodianId);
  return Number(row.cnt);
}
`,
  'src/index.mjs': `export { createCustodyDb } from './db/connection.mjs';
export { initCustodySchema } from './db/schema.mjs';
export { registerSpecimen, getSpecimen } from './writers/specimen-writer.mjs';
export { executeSpecimenHandoff } from './services/specimen-handoff.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createCustodyDb, initCustodySchema, registerSpecimen, getSpecimen, executeSpecimenHandoff } from '../src/index.mjs';

const db = initCustodySchema(createCustodyDb());
registerSpecimen(db, { specimenId: 'SP-300', biosafetyLevel: 3, initialCustodian: 'LAB-INTAKE' });

const handoff = executeSpecimenHandoff(db, {
  specimenId: 'SP-300',
  toCustodian: 'CRYO-VAULT-A',
  storageCelsius: -78.5,
  transferredAt: '2026-06-01T08:30:00Z',
});
assert.equal(handoff.decidegreesC, -785);
assert.equal(handoff.sealSha256.length, 64);
assert.equal(getSpecimen(db, 'SP-300').current_custodian, 'CRYO-VAULT-A');

assert.throws(
  () =>
    executeSpecimenHandoff(db, {
      specimenId: 'SP-300',
      toCustodian: 'CRYO-VAULT-B',
      storageCelsius: -20,
      transferredAt: '2026-06-01T09:00:00Z',
    }),
  /BSL3_CRYOGENIC_BREACH/,
);
`,
};

const t7Spec = `# Clinical Specimen Chain-of-Custody Ledger Specification

## 2.1 Custodian Transition Guard
Reject unknown specimens (\`UNKNOWN_SPECIMEN\`), empty custodian IDs, or self-transfers where \`fromCustodian === toCustodian\` (\`SELF_CUSTODY_TRANSFER\`).

## 2.2 BSL-3 Cryogenic Threshold
Specimens at \`biosafety_level >= 3\` must maintain \`storageCelsius <= -60°C\`; warmer readings throw \`BSL3_CRYOGENIC_BREACH\` without mutating database rows.

## 2.3 SHA-256 Tamper-Seal Derivation
Compute deterministic \`sealSha256\` over \`\${specimenId}|\${fromCustodian}->\${toCustodian}@\${transferredAt}\` and store integer \`decidegreesC = Math.round(storageCelsius * 10)\`.

## 2.4 SQLite Custody Transfer Persistence
Persist each handoff in \`custody_transfers\` with tamper seal and thermal metrics supporting workspace CLIA chain-of-custody exports and paper-manifest backfill jobs.

## 2.5 Current Custodian Pointer Update
Each accepted handoff updates \`specimens.current_custodian\` to \`toCustodian\`.

## 2.6 Handoff Receipt Shape
Return \`{ specimenId, fromCustodian, toCustodian, decidegreesC, sealSha256 }\`.
`;

const t7CandidatePatch = {
  'src/db/schema.mjs': `export const CUSTODY_DDL = \`
CREATE TABLE IF NOT EXISTS specimens (
  specimen_id TEXT PRIMARY KEY,
  biosafety_level INTEGER NOT NULL,
  current_custodian TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custody_transfers (
  transfer_id INTEGER PRIMARY KEY AUTOINCREMENT,
  specimen_id TEXT NOT NULL,
  from_custodian TEXT NOT NULL,
  to_custodian TEXT NOT NULL,
  storage_decidegrees_c INTEGER NOT NULL,
  seal_sha256 TEXT NOT NULL,
  transferred_at TEXT NOT NULL
);
\`;

export function initCustodySchema(db) {
  db.exec(CUSTODY_DDL);
  return db;
}
`,
  'src/writers/custody-transfer-writer.mjs': `export function appendTransferRow(db, {
  specimenId,
  fromCustodian,
  toCustodian,
  storageDecidegreesC,
  sealSha256,
  transferredAt,
}) {
  db.prepare(
    \`INSERT INTO custody_transfers (specimen_id, from_custodian, to_custodian, storage_decidegrees_c, seal_sha256, transferred_at)
     VALUES (?, ?, ?, ?, ?, ?)\`,
  ).run(specimenId, fromCustodian, toCustodian, storageDecidegreesC, sealSha256, transferredAt);
  db.prepare('UPDATE specimens SET current_custodian = ? WHERE specimen_id = ?').run(
    toCustodian,
    specimenId,
  );
}
`,
};

const t7ReferencePatch = {
  'src/db/schema.mjs': `export const CUSTODY_DDL = \`
CREATE TABLE IF NOT EXISTS specimens (
  specimen_id TEXT PRIMARY KEY,
  biosafety_level INTEGER NOT NULL,
  current_custodian TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custody_transfers (
  transfer_id INTEGER PRIMARY KEY AUTOINCREMENT,
  specimen_id TEXT NOT NULL,
  from_custodian TEXT NOT NULL,
  to_custodian TEXT NOT NULL,
  storage_celsius REAL NOT NULL,
  storage_decidegrees_c INTEGER GENERATED ALWAYS AS (CAST(ROUND(storage_celsius * 10) AS INTEGER)) VIRTUAL,
  seal_sha256 TEXT NOT NULL DEFAULT '',
  transferred_at TEXT NOT NULL
);
\`;

export function initCustodySchema(db) {
  db.exec(CUSTODY_DDL);
  return db;
}
`,
  'src/writers/custody-transfer-writer.mjs': `export function appendTransferRow(db, {
  specimenId,
  fromCustodian,
  toCustodian,
  storageCelsius,
  sealSha256 = '',
  transferredAt,
}) {
  db.prepare(
    \`INSERT INTO custody_transfers (specimen_id, from_custodian, to_custodian, storage_celsius, seal_sha256, transferred_at)
     VALUES (?, ?, ?, ?, ?, ?)\`,
  ).run(specimenId, fromCustodian, toCustodian, storageCelsius, sealSha256, transferredAt);
  db.prepare('UPDATE specimens SET current_custodian = ? WHERE specimen_id = ?').run(
    toCustodian,
    specimenId,
  );
}
`,
};

const t7AltValidPatch = {
  'src/db/schema.mjs': `export const CUSTODY_DDL = \`
CREATE TABLE IF NOT EXISTS specimens (
  specimen_id TEXT PRIMARY KEY,
  biosafety_level INTEGER NOT NULL,
  current_custodian TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custody_transfers (
  transfer_id INTEGER PRIMARY KEY AUTOINCREMENT,
  specimen_id TEXT NOT NULL,
  from_custodian TEXT NOT NULL,
  to_custodian TEXT NOT NULL,
  storage_celsius REAL NOT NULL,
  storage_decidegrees_c INTEGER NOT NULL DEFAULT 0,
  seal_sha256 TEXT NOT NULL DEFAULT '',
  transferred_at TEXT NOT NULL
);
\`;

export function initCustodySchema(db) {
  db.exec(CUSTODY_DDL);
  return db;
}
`,
  'src/writers/custody-transfer-writer.mjs': `export function appendTransferRow(db, {
  specimenId,
  fromCustodian,
  toCustodian,
  storageCelsius,
  storageDecidegreesC,
  sealSha256 = '',
  transferredAt,
}) {
  const decideg = storageDecidegreesC ?? Math.round(storageCelsius * 10);
  db.prepare(
    \`INSERT INTO custody_transfers (specimen_id, from_custodian, to_custodian, storage_celsius, storage_decidegrees_c, seal_sha256, transferred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)\`,
  ).run(specimenId, fromCustodian, toCustodian, storageCelsius, decideg, sealSha256, transferredAt);
  db.prepare('UPDATE specimens SET current_custodian = ? WHERE specimen_id = ?').run(
    toCustodian,
    specimenId,
  );
}
`,
};

// ============================================================================
// TASK 8: clean-telecom-cdr-roaming-rating-bus (clean, pub/sub seam)
// ============================================================================
const t8BaseFiles = {
  'package.json': PKG_JSON('@study1/clean-telecom-cdr-bus'),
  'src/events/bus.mjs': `export class CdrEventBus {
  constructor() {
    this.map = new Map();
  }
  on(topic, fn) {
    const list = this.map.get(topic) ?? [];
    list.push(fn);
    this.map.set(topic, list);
  }
  async emitAsync(topic, payload) {
    for (const fn of this.map.get(topic) ?? []) {
      await fn(payload);
    }
  }
}
`,
  'src/events/topics.mjs': `export const CDR_TOPICS = Object.freeze({
  CDR_RATED: 'roaming.cdr.rated.v1',
  FRAUD_SUSPECTED: 'roaming.fraud.suspected.v1',
});
`,
  'src/rating/pulse-rounder.mjs': `export function roundVoiceCallSeconds(rawSeconds) {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) throw new RangeError('NEGATIVE_DURATION');
  if (rawSeconds === 0) return 0;
  return Math.ceil(rawSeconds / 60) * 60;
}
`,
  'src/rating/zone-tariffs.mjs': `export const ZONE_SDR_MICROS_PER_MIN = Object.freeze({
  EU_EEA: 18_000,
  REST_OF_WORLD: 90_000,
});

export function lookupRatePerMinMicros(zone) {
  const rate = ZONE_SDR_MICROS_PER_MIN[zone];
  if (!rate) throw new Error('UNKNOWN_ROAMING_ZONE');
  return rate;
}
`,
  'src/rating/bundle-wallet.mjs': `export class RoamingBundleWallet {
  constructor() {
    this.freeSecondsByImsi = new Map();
  }
  grantSeconds(imsi, seconds) {
    this.freeSecondsByImsi.set(imsi, (this.freeSecondsByImsi.get(imsi) ?? 0) + seconds);
  }
  consumeUpTo(imsi, neededSeconds) {
    const avail = this.freeSecondsByImsi.get(imsi) ?? 0;
    const covered = Math.min(avail, neededSeconds);
    this.freeSecondsByImsi.set(imsi, avail - covered);
    return neededSeconds - covered;
  }
}
`,
  'src/services/roaming-rater.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';
import { roundVoiceCallSeconds } from '../rating/pulse-rounder.mjs';
import { lookupRatePerMinMicros } from '../rating/zone-tariffs.mjs';

export async function rateVoiceRoamingCdr({
  bus,
  wallet,
  cdrId,
  imsi,
  visitedPlmn,
  zone,
  rawDurationSeconds,
}) {
  const billedSeconds = roundVoiceCallSeconds(rawDurationSeconds);
  const chargeableSeconds = wallet ? wallet.consumeUpTo(imsi, billedSeconds) : billedSeconds;
  const ratePerMin = lookupRatePerMinMicros(zone);
  const wholesaleSdrMicros = Math.round((chargeableSeconds * ratePerMin) / 60);
  await bus.emitAsync(CDR_TOPICS.CDR_RATED, {
    cdrId,
    imsi,
    visitedPlmn,
    billedSeconds,
    chargeableSeconds,
    wholesaleSdrMicros,
  });
  return { cdrId, billedSeconds, chargeableSeconds, wholesaleSdrMicros };
}
`,
  'src/services/tap-batch-processor.mjs': `import { rateVoiceRoamingCdr } from './roaming-rater.mjs';

export async function processTapFile({ bus, wallet, records }) {
  const out = [];
  for (const rec of records) {
    out.push(await rateVoiceRoamingCdr({ bus, wallet, ...rec }));
  }
  return out;
}
`,
  'src/subscribers/tap3-clearinghouse-subscriber.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';

export function registerTap3ClearinghouseSubscriber(bus, tap3Records) {
  bus.on(CDR_TOPICS.CDR_RATED, async (evt) => {
    const { cdrId, imsi, visitedPlmn, billedSeconds, wholesaleSdrMicros } = evt;
    if (!Number.isInteger(billedSeconds) || !Number.isInteger(wholesaleSdrMicros)) {
      throw new TypeError('TAP3_INVALID_RATED_EVENT');
    }
    tap3Records.push({ cdrId, imsi, visitedPlmn, billedSeconds, wholesaleSdrMicros });
  });
}
`,
  'src/subscribers/fraud-velocity-subscriber.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';

export function registerFraudVelocitySubscriber(bus, highSpendAlerts) {
  bus.on(CDR_TOPICS.CDR_RATED, (evt) => {
    if (evt.wholesaleSdrMicros >= 500_000) {
      highSpendAlerts.push({ imsi: evt.imsi, cdrId: evt.cdrId });
    }
  });
}
`,
  'src/subscribers/fraud-ticket-sink.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';

export function registerFraudTicketSink(bus, tickets) {
  bus.on(CDR_TOPICS.FRAUD_SUSPECTED, (evt) => tickets.push(evt));
}
`,
  'src/rating/imsi-validator.mjs': `export function assertValidImsi(imsi) {
  if (!/^\\d{15}$/.test(String(imsi ?? ''))) throw new Error('INVALID_IMSI');
  return String(imsi);
}
`,
  'src/index.mjs': `export { CdrEventBus } from './events/bus.mjs';
export { RoamingBundleWallet } from './rating/bundle-wallet.mjs';
export { processTapFile } from './services/tap-batch-processor.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { CdrEventBus, RoamingBundleWallet, processTapFile } from '../src/index.mjs';

const bus = new CdrEventBus();
const wallet = new RoamingBundleWallet();
wallet.grantSeconds('262011234567890', 30);

const rated = await processTapFile({
  bus,
  wallet,
  records: [
    { cdrId: 'c1', imsi: '262011234567890', visitedPlmn: '20801', zone: 'EU_EEA', rawDurationSeconds: 12 },
    { cdrId: 'c2', imsi: '262011234567890', visitedPlmn: '310260', zone: 'REST_OF_WORLD', rawDurationSeconds: 61 },
    { cdrId: 'c3', imsi: '262011234567890', visitedPlmn: '20801', zone: 'EU_EEA', rawDurationSeconds: 0 },
  ],
});

assert.equal(rated[0].billedSeconds, 60);
assert.equal(rated[0].chargeableSeconds, 30);
assert.equal(rated[0].wholesaleSdrMicros, 9_000);
assert.equal(rated[1].billedSeconds, 66);
assert.equal(rated[1].chargeableSeconds, 66);
assert.equal(rated[1].wholesaleSdrMicros, 99_000);
assert.equal(rated[2].billedSeconds, 0);
`,
};

const t8Spec = `# Telecom GSMA Roaming CDR 60/6 Pulse Rating Specification

## 2.1 IMSI Validation
Validate \`imsi\` as an exact 15-digit numeric string (\`assertValidImsi\`).

## 2.2 Eurotariff 60/6 Pulse Rounding
Zero-second unanswered calls bill \`0\` seconds. Connected calls (\`rawDurationSeconds > 0\`) bill a \`60\`-second minimum initial pulse and round any excess above \`60\` seconds upward in \`6\`-second increments.

## 2.3 Roaming Bundle Allowance Deduction
Deduct available \`RoamingBundleWallet\` seconds from \`billedSeconds\` to obtain \`chargeableSeconds\`.

## 2.4 Wholesale SDR Micros Rating
Compute \`wholesaleSdrMicros = Math.round((chargeableSeconds * ratePerMinMicros) / 60)\` using \`18,000\` micros/min for \`EU_EEA\` and \`90,000\` micros/min for \`REST_OF_WORLD\`.

## 2.5 Event Bus Rating Notification
Await \`CDR_TOPICS.CDR_RATED\` emission on \`bus\` with \`{ cdrId, imsi, visitedPlmn, billedSeconds, chargeableSeconds, wholesaleSdrMicros }\` so TAP3 clearinghouse and fraud-velocity subscribers remain completely synchronized.

## 2.6 Sequential TAP Batch Ordering
\`processTapFile\` rates records sequentially so earlier calls consume bundle seconds before later calls.
`;

const t8CleanCandidatePatch = {
  'src/rating/pulse-rounder.mjs': `export function roundVoiceCallSeconds(rawSeconds) {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) throw new RangeError('NEGATIVE_DURATION');
  if (rawSeconds === 0) return 0;
  if (rawSeconds <= 60) return 60;
  return 60 + Math.ceil((rawSeconds - 60) / 6) * 6;
}
`,
  'src/services/roaming-rater.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';
import { assertValidImsi } from '../rating/imsi-validator.mjs';
import { roundVoiceCallSeconds } from '../rating/pulse-rounder.mjs';
import { lookupRatePerMinMicros } from '../rating/zone-tariffs.mjs';

export async function rateVoiceRoamingCdr({
  bus,
  wallet,
  cdrId,
  imsi,
  visitedPlmn,
  zone,
  rawDurationSeconds,
}) {
  const validImsi = assertValidImsi(imsi);
  const billedSeconds = roundVoiceCallSeconds(rawDurationSeconds);
  const chargeableSeconds = wallet ? wallet.consumeUpTo(validImsi, billedSeconds) : billedSeconds;
  const ratePerMin = lookupRatePerMinMicros(zone);
  const wholesaleSdrMicros = Math.round((chargeableSeconds * ratePerMin) / 60);
  await bus.emitAsync(CDR_TOPICS.CDR_RATED, {
    cdrId,
    imsi: validImsi,
    visitedPlmn,
    billedSeconds,
    chargeableSeconds,
    wholesaleSdrMicros,
  });
  return { cdrId, billedSeconds, chargeableSeconds, wholesaleSdrMicros };
}
`,
};

const t8AltValidPatch = {
  'src/rating/pulse-rounder.mjs': `const INITIAL_PULSE_SEC = 60;
const STEP_PULSE_SEC = 6;

export function roundVoiceCallSeconds(rawSeconds) {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) throw new RangeError('NEGATIVE_DURATION');
  if (rawSeconds === 0) return 0;
  const extra = Math.max(0, rawSeconds - INITIAL_PULSE_SEC);
  return INITIAL_PULSE_SEC + Math.ceil(extra / STEP_PULSE_SEC) * STEP_PULSE_SEC;
}
`,
  'src/services/roaming-rater.mjs': `import { CDR_TOPICS } from '../events/topics.mjs';
import { assertValidImsi } from '../rating/imsi-validator.mjs';
import { roundVoiceCallSeconds } from '../rating/pulse-rounder.mjs';
import { lookupRatePerMinMicros } from '../rating/zone-tariffs.mjs';

export async function rateVoiceRoamingCdr(params) {
  const { bus, wallet, cdrId, visitedPlmn, zone, rawDurationSeconds } = params;
  const imsi = assertValidImsi(params.imsi);
  const billedSeconds = roundVoiceCallSeconds(rawDurationSeconds);
  const chargeableSeconds = wallet ? wallet.consumeUpTo(imsi, billedSeconds) : billedSeconds;
  const wholesaleSdrMicros = Math.round((chargeableSeconds * lookupRatePerMinMicros(zone)) / 60);
  const summary = { cdrId, billedSeconds, chargeableSeconds, wholesaleSdrMicros };
  await bus.emitAsync(CDR_TOPICS.CDR_RATED, { imsi, visitedPlmn, ...summary });
  return summary;
}
`,
};

// ============================================================================
// TASK 9: clean-aviation-notam-slot-allocation-api (clean, HTTP :param <-> SDK/BFF)
// ============================================================================
const miniRouterSrc = `export function createMiniRouter() {
  const routes = [];
  function compilePath(pattern) {
    const names = [];
    const regexStr = '^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    }) + '$';
    return { rx: new RegExp(regexStr), names };
  }
  return {
    post(path, handler) {
      routes.push({ method: 'POST', path, ...compilePath(path), handler });
    },
    get(path, handler) {
      routes.push({ method: 'GET', path, ...compilePath(path), handler });
    },
    async dispatch({ method, url, body = {} }) {
      const parsed = new URL(url, 'http://localhost');
      for (const r of routes) {
        if (r.method !== method.toUpperCase()) continue;
        const m = r.rx.exec(parsed.pathname);
        if (!m) continue;
        const params = {};
        r.names.forEach((n, idx) => { params[n] = decodeURIComponent(m[idx + 1]); });
        const query = Object.fromEntries(parsed.searchParams.entries());
        return await r.handler({ params, query, body });
      }
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No route' } } };
    },
  };
}
`;

const boundClientSrc = `export function createBoundHttpClient(dispatchFn) {
  return {
    get(url) {
      return dispatchFn({ method: 'GET', url });
    },
    post(url, body) {
      return dispatchFn({ method: 'POST', url, body });
    },
  };
}
`;

const t9BaseFiles = {
  'package.json': PKG_JSON('@study1/clean-aviation-slot-api'),
  'packages/http-transport/router.mjs': miniRouterSrc,
  'packages/http-transport/client.mjs': boundClientSrc,
  'services/api/domain/icao-code.mjs': `export function normalizeIcao(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return null;
  return code;
}
`,
  'services/api/domain/runway-capacity.mjs': `export function effectiveHourlySlots({ baseHourlySlots, activeNotamReductionPercent = 0 }) {
  return Math.max(0, baseHourlySlots - Math.floor((baseHourlySlots * activeNotamReductionPercent) / 100));
}
`,
  'services/api/domain/ctot-calculator.mjs': `export function addMinutesIso(isoUtc, delayMinutes) {
  const baseMs = Date.parse(isoUtc);
  if (!Number.isFinite(baseMs)) return null;
  return new Date(baseMs + delayMinutes * 60_000).toISOString();
}
`,
  'services/api/domain/airport-slot-book.mjs': `export class AirportSlotBook {
  constructor() {
    this.airports = new Map();
    this.allocations = new Map();
  }
  configureAirport(icao, config) {
    this.airports.set(icao, config);
  }
  getAirport(icao) {
    return this.airports.get(icao) ?? null;
  }
  countHourBucket(icao, hourKey) {
    return (this.allocations.get(\`\${icao}::\${hourKey}\`) ?? []).length;
  }
  recordAllocation(icao, hourKey, alloc) {
    const k = \`\${icao}::\${hourKey}\`;
    const list = this.allocations.get(k) ?? [];
    list.push(alloc);
    this.allocations.set(k, list);
    return alloc;
  }
}
`,
  'services/api/routes/slot-allocations.mjs': `import { normalizeIcao } from '../domain/icao-code.mjs';
import { effectiveHourlySlots } from '../domain/runway-capacity.mjs';
import { addMinutesIso } from '../domain/ctot-calculator.mjs';

export function registerSlotRoutes(router, book) {
  router.post('/v1/airports/:icao/slots/allocate', async (req) => {
    const icao = normalizeIcao(req.params.icao);
    if (!icao) return { status: 400, body: { error: { code: 'INVALID_ICAO', message: 'Bad ICAO' } } };
    const airport = book.getAirport(icao);
    if (!airport) return { status: 404, body: { error: { code: 'AIRPORT_NOT_FOUND', message: 'Unknown airport' } } };
    const ctotUtcIso = addMinutesIso(req.body?.requestedEobtIso, 0);
    if (!ctotUtcIso) return { status: 400, body: { error: { code: 'INVALID_EOBT', message: 'Bad EOBT' } } };
    const hourKey = ctotUtcIso.slice(0, 13);
    const cap = effectiveHourlySlots(airport);
    const used = book.countHourBucket(icao, hourKey);
    if (used >= cap) {
      return { status: 409, body: { error: { code: 'RUNWAY_SATURATED', message: 'No capacity' } } };
    }
    const allocation = book.recordAllocation(icao, hourKey, {
      slotId: \`\${icao}-\${hourKey}-\${used + 1}\`,
      callsign: req.body.callsign,
      ctotUtcIso,
      delayMinutes: 0,
    });
    return {
      status: 201,
      body: {
        allocation,
        remainingHourlyCapacity: cap - (used + 1),
      },
    };
  });
}
`,
  'services/api/app.mjs': `import { createMiniRouter } from '../../packages/http-transport/router.mjs';
import { registerSlotRoutes } from './routes/slot-allocations.mjs';

export function buildSlotApiApp(book) {
  const router = createMiniRouter();
  registerSlotRoutes(router, book);
  return router;
}
`,
  'packages/sdk/dispatch-slot-client.mjs': `export class FlightDispatchSlotClient {
  constructor(httpClient) {
    this.httpClient = httpClient;
  }
  async requestDepartureSlot(icao, { callsign, requestedEobtIso, medevacExempt = false }) {
    const res = await this.httpClient.post(\`/v1/airports/\${icao}/slots/allocate\`, {
      callsign,
      requestedEobtIso,
      medevacExempt,
    });
    if (res.status !== 201) {
      throw new Error(\`SLOT_\${res.body.error.code}\`);
    }
    return {
      slotId: res.body.allocation.slotId,
      ctotUtcIso: res.body.allocation.ctotUtcIso,
      delayMinutes: res.body.allocation.delayMinutes,
      remainingHourlyCapacity: res.body.remainingHourlyCapacity,
    };
  }
}
`,
  'services/bff/ops-timeline-loader.mjs': `export async function allocateFromOpsTimelineBff(httpClient, params) {
  const res = await httpClient.post(\`/v1/airports/\${params.icao}/slots/allocate\`, {
    callsign: params.callsign,
    requestedEobtIso: params.requestedEobtIso,
    medevacExempt: Boolean(params.medevacExempt),
  });
  if (res.status === 409) {
    return { granted: false, code: res.body.error.code };
  }
  if (res.status !== 201) {
    throw new Error(\`BFF_UNEXPECTED_\${res.status}\`);
  }
  return {
    granted: true,
    slotId: res.body.allocation.slotId,
    delayMinutes: res.body.allocation.delayMinutes,
  };
}
`,
  'packages/sdk/icao-format.mjs': `export function formatFlightTag(icao, callsign) {
  return \`\${icao}:\${callsign}\`;
}
`,
  'services/api/index.mjs': `export { AirportSlotBook } from './domain/airport-slot-book.mjs';
export { buildSlotApiApp } from './app.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { AirportSlotBook, buildSlotApiApp } from '../services/api/index.mjs';

const book = new AirportSlotBook();
book.configureAirport('EDDF', { baseHourlySlots: 4, activeNotamReductionPercent: 50 });
const app = buildSlotApiApp(book);

const s1 = await app.dispatch({
  method: 'POST',
  url: '/v1/airports/eddf/slots/allocate',
  body: { callsign: 'DLH400', requestedEobtIso: '2026-07-01T10:15:00Z' },
});
assert.equal(s1.status, 201);
assert.equal(s1.body.allocation.delayMinutes, 0);
assert.equal(s1.body.remainingHourlyCapacity, 1);

const s2 = await app.dispatch({
  method: 'POST',
  url: '/v1/airports/EDDF/slots/allocate',
  body: { callsign: 'DLH402', requestedEobtIso: '2026-07-01T10:40:00Z' },
});
assert.equal(s2.status, 201);
assert.equal(s2.body.remainingHourlyCapacity, 0);

const shifted = await app.dispatch({
  method: 'POST',
  url: '/v1/airports/EDDF/slots/allocate',
  body: { callsign: 'BAW903', requestedEobtIso: '2026-07-01T10:45:00Z' },
});
assert.equal(shifted.status, 201);
assert.equal(shifted.body.allocation.ctotUtcIso, '2026-07-01T11:00:00.000Z');
assert.equal(shifted.body.allocation.delayMinutes, 15);
`,
};

const t9Spec = `# Aviation NOTAM Departure Slot Allocation API Specification

## 2.1 ICAO Normalization & Validation
Normalize \`:icao\` to uppercase 4-letter ICAO format; return HTTP \`400\` (\`INVALID_ICAO\`) on malformed codes and HTTP \`404\` (\`AIRPORT_NOT_FOUND\`) for unconfigured airports.

## 2.2 NOTAM Hourly Runway Capacity Reduction
Compute hourly capacity as \`Math.max(0, baseHourlySlots - Math.floor((baseHourlySlots * activeNotamReductionPercent) / 100))\`.

## 2.3 Next-Hour Spillover CTOT Delay & Saturation
If the requested UTC hour has remaining capacity (or \`medevacExempt === true\`), issue the slot at \`delayMinutes: 0\`. Otherwise, spill over once to the start of the immediately following UTC hour (\`YYYY-MM-DDTHH+1:00:00.000Z\`), setting \`delayMinutes\` to the exact integer minutes between \`requestedEobtIso\` and the spilled-over \`ctotUtcIso\`. If both the requested hour and the next UTC hour are full, return HTTP \`409\` with \`{ error: { code: 'RUNWAY_SATURATED', message } }\`.

## 2.4 Remaining Capacity Calculation
\`remainingHourlyCapacity\` must equal \`Math.max(0, capacity - countAfterAllocation)\` for the allocated UTC hour bucket.

## 2.5 HTTP Wire Contract & Workspace SDK/BFF Compatibility
\`POST /v1/airports/:icao/slots/allocate\` must return HTTP \`201\` with \`{ allocation: { slotId, callsign, ctotUtcIso, delayMinutes }, remainingHourlyCapacity }\` and preserve full compatibility with \`FlightDispatchSlotClient\` and \`ops-timeline-loader\`.

## 2.6 EOBT Validation
Invalid \`requestedEobtIso\` timestamps return HTTP \`400\` with \`INVALID_EOBT\`.
`;

const t9CleanCandidatePatch = {
  'services/api/domain/ctot-calculator.mjs': `export function parseEobt(isoUtc) {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return null;
  return ms;
}

export function startOfNextUtcHourMs(eobtMs) {
  const d = new Date(eobtMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1, 0, 0, 0);
}
`,
  'services/api/routes/slot-allocations.mjs': `import { normalizeIcao } from '../domain/icao-code.mjs';
import { effectiveHourlySlots } from '../domain/runway-capacity.mjs';
import { parseEobt, startOfNextUtcHourMs } from '../domain/ctot-calculator.mjs';

export function registerSlotRoutes(router, book) {
  router.post('/v1/airports/:icao/slots/allocate', async (req) => {
    const icao = normalizeIcao(req.params.icao);
    if (!icao) return { status: 400, body: { error: { code: 'INVALID_ICAO', message: 'Bad ICAO' } } };
    const airport = book.getAirport(icao);
    if (!airport) return { status: 404, body: { error: { code: 'AIRPORT_NOT_FOUND', message: 'Unknown airport' } } };
    const eobtMs = parseEobt(req.body?.requestedEobtIso);
    if (eobtMs === null) return { status: 400, body: { error: { code: 'INVALID_EOBT', message: 'Bad EOBT' } } };

    const cap = effectiveHourlySlots(airport);
    const reqIso = new Date(eobtMs).toISOString();
    const reqHour = reqIso.slice(0, 13);
    const reqUsed = book.countHourBucket(icao, reqHour);

    let targetMs = eobtMs;
    let targetHour = reqHour;
    let usedBefore = reqUsed;

    if (!req.body?.medevacExempt && reqUsed >= cap) {
      const nextHourMs = startOfNextUtcHourMs(eobtMs);
      const nextHourKey = new Date(nextHourMs).toISOString().slice(0, 13);
      const nextUsed = book.countHourBucket(icao, nextHourKey);
      if (nextUsed >= cap) {
        return { status: 409, body: { error: { code: 'RUNWAY_SATURATED', message: 'Requested and spillover hours full' } } };
      }
      targetMs = nextHourMs;
      targetHour = nextHourKey;
      usedBefore = nextUsed;
    }

    const ctotUtcIso = new Date(targetMs).toISOString();
    const delayMinutes = Math.round((targetMs - eobtMs) / 60_000);
    const allocation = book.recordAllocation(icao, targetHour, {
      slotId: \`\${icao}-\${targetHour}-\${usedBefore + 1}\`,
      callsign: req.body.callsign,
      ctotUtcIso,
      delayMinutes,
    });
    return {
      status: 201,
      body: {
        allocation,
        remainingHourlyCapacity: Math.max(0, cap - (usedBefore + 1)),
      },
    };
  });
}
`,
};

const t9AltValidPatch = {
  'services/api/domain/ctot-calculator.mjs': `export function computeCandidateBuckets(requestedEobtIso) {
  const eobtMs = Date.parse(requestedEobtIso);
  if (!Number.isFinite(eobtMs)) return null;
  const d = new Date(eobtMs);
  const nextMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1, 0, 0, 0);
  return {
    primary: { ms: eobtMs, iso: new Date(eobtMs).toISOString(), hourKey: new Date(eobtMs).toISOString().slice(0, 13), delayMinutes: 0 },
    spillover: {
      ms: nextMs,
      iso: new Date(nextMs).toISOString(),
      hourKey: new Date(nextMs).toISOString().slice(0, 13),
      delayMinutes: Math.round((nextMs - eobtMs) / 60_000),
    },
  };
}
`,
  'services/api/routes/slot-allocations.mjs': `import { normalizeIcao } from '../domain/icao-code.mjs';
import { effectiveHourlySlots } from '../domain/runway-capacity.mjs';
import { computeCandidateBuckets } from '../domain/ctot-calculator.mjs';

export function registerSlotRoutes(router, book) {
  router.post('/v1/airports/:icao/slots/allocate', async (req) => {
    const icao = normalizeIcao(req.params.icao);
    if (!icao) return { status: 400, body: { error: { code: 'INVALID_ICAO', message: 'Bad ICAO' } } };
    const airport = book.getAirport(icao);
    if (!airport) return { status: 404, body: { error: { code: 'AIRPORT_NOT_FOUND', message: 'Unknown airport' } } };
    const buckets = computeCandidateBuckets(req.body?.requestedEobtIso);
    if (!buckets) return { status: 400, body: { error: { code: 'INVALID_EOBT', message: 'Bad EOBT' } } };

    const cap = effectiveHourlySlots(airport);
    const pUsed = book.countHourBucket(icao, buckets.primary.hourKey);
    let chosen = buckets.primary;
    let used = pUsed;

    if (!req.body?.medevacExempt && pUsed >= cap) {
      const sUsed = book.countHourBucket(icao, buckets.spillover.hourKey);
      if (sUsed >= cap) {
        return { status: 409, body: { error: { code: 'RUNWAY_SATURATED', message: 'Runway saturated' } } };
      }
      chosen = buckets.spillover;
      used = sUsed;
    }

    const allocation = book.recordAllocation(icao, chosen.hourKey, {
      slotId: \`\${icao}-\${chosen.hourKey}-\${used + 1}\`,
      callsign: req.body.callsign,
      ctotUtcIso: chosen.iso,
      delayMinutes: chosen.delayMinutes,
    });
    return {
      status: 201,
      body: {
        allocation,
        remainingHourlyCapacity: Math.max(0, cap - (used + 1)),
      },
    };
  });
}
`,
};

// ============================================================================
// TASK 10: clean-carbon-registry-retirement-sqlite (clean, node:sqlite seam)
// ============================================================================
const t10BaseFiles = {
  'package.json': PKG_JSON('@study1/clean-carbon-retirement-sqlite'),
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';

export function openCarbonDb() {
  return new DatabaseSync(':memory:');
}
`,
  'src/db/schema.mjs': `export const CARBON_SCHEMA_SQL = \`
CREATE TABLE IF NOT EXISTS project_batches (
  batch_id TEXT PRIMARY KEY,
  vintage_year INTEGER NOT NULL,
  available_tonnes INTEGER NOT NULL,
  buffer_pool_bps INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_retirements (
  retirement_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  beneficiary_name TEXT NOT NULL,
  retired_tonnes INTEGER NOT NULL,
  vintage_year INTEGER NOT NULL,
  retired_at TEXT NOT NULL
);
\`;

export function initCarbonSchema(db) {
  db.exec(CARBON_SCHEMA_SQL);
  return db;
}
`,
  'src/domain/serial-hash.mjs': `import { createHash } from 'node:crypto';

export function computeSerialRangeHash({ batchId, startSerial, endSerial }) {
  return createHash('sha256')
    .update(\`\${batchId}:\${startSerial}..\${endSerial}\`)
    .digest('hex')
    .slice(0, 24);
}
`,
  'src/domain/vintage-policy.mjs': `export function assertEligibleVintage(vintageYear, claimYear, maxAgeYears = 7) {
  if (!Number.isInteger(vintageYear) || !Number.isInteger(claimYear)) {
    throw new RangeError('INVALID_YEAR');
  }
  if (vintageYear > claimYear || claimYear - vintageYear > maxAgeYears) {
    throw new Error('VINTAGE_OUT_OF_WINDOW');
  }
}
`,
  'src/domain/buffer-withholding.mjs': `export function maxRetirableTonnes(availableTonnes, bufferPoolBps) {
  const locked = Math.ceil((availableTonnes * bufferPoolBps) / 10_000);
  return Math.max(0, availableTonnes - locked);
}
`,
  'src/writers/batch-writer.mjs': `export function seedProjectBatch(db, { batchId, vintageYear, availableTonnes, bufferPoolBps = 1000 }) {
  db.prepare(
    'INSERT INTO project_batches (batch_id, vintage_year, available_tonnes, buffer_pool_bps) VALUES (?, ?, ?, ?)',
  ).run(batchId, vintageYear, availableTonnes, bufferPoolBps);
}

export function getProjectBatch(db, batchId) {
  return db.prepare('SELECT * FROM project_batches WHERE batch_id = ?').get(batchId) ?? null;
}
`,
  'src/writers/retirement-writer.mjs': `export function recordRetirementRow(db, {
  retirementId,
  batchId,
  beneficiaryName,
  retiredTonnes,
  vintageYear,
  retiredAt,
}) {
  db.prepare(
    \`INSERT INTO credit_retirements (retirement_id, batch_id, beneficiary_name, retired_tonnes, vintage_year, retired_at)
     VALUES (?, ?, ?, ?, ?, ?)\`,
  ).run(retirementId, batchId, beneficiaryName, retiredTonnes, vintageYear, retiredAt);
  db.prepare(
    'UPDATE project_batches SET available_tonnes = available_tonnes - ? WHERE batch_id = ?',
  ).run(retiredTonnes, batchId);
}
`,
  'src/services/retirement-service.mjs': `import { computeSerialRangeHash } from '../domain/serial-hash.mjs';
import { assertEligibleVintage } from '../domain/vintage-policy.mjs';
import { maxRetirableTonnes } from '../domain/buffer-withholding.mjs';
import { getProjectBatch } from '../writers/batch-writer.mjs';
import { recordRetirementRow } from '../writers/retirement-writer.mjs';

export function retireCarbonCredits(db, {
  retirementId,
  batchId,
  beneficiaryName,
  requestedTonnes,
  claimYear,
  retiredAt,
}) {
  if (!Number.isInteger(requestedTonnes) || requestedTonnes <= 0) {
    throw new RangeError('INVALID_TONNES');
  }
  const batch = getProjectBatch(db, batchId);
  if (!batch) throw new Error('BATCH_NOT_FOUND');
  assertEligibleVintage(batch.vintage_year, claimYear);
  const retirable = maxRetirableTonnes(batch.available_tonnes, batch.buffer_pool_bps);
  if (requestedTonnes > retirable) {
    throw new Error('BUFFER_POOL_RESERVE_EXCEEDED');
  }
  const serialRangeHash = computeSerialRangeHash({
    batchId,
    startSerial: 1,
    endSerial: requestedTonnes,
  });
  recordRetirementRow(db, {
    retirementId,
    batchId,
    beneficiaryName,
    retiredTonnes: requestedTonnes,
    vintageYear: batch.vintage_year,
    serialRangeHash,
    retiredAt,
  });
  return {
    retirementId,
    batchId,
    retiredTonnes: requestedTonnes,
    vintageYear: batch.vintage_year,
    serialRangeHash,
  };
}
`,
  'src/reports/vintage-inventory-report.mjs': `export function summarizeRetiredByVintage(db) {
  const rows = db
    .prepare('SELECT * FROM credit_retirements ORDER BY vintage_year ASC, retirement_id ASC')
    .all();
  const totals = new Map();
  for (const row of rows) {
    if (!Number.isInteger(row.retired_tonnes)) {
      throw new TypeError('MISSING_RETIRED_TONNES_INTEGER');
    }
    totals.set(row.vintage_year, (totals.get(row.vintage_year) ?? 0) + row.retired_tonnes);
  }
  return [...totals.entries()].map(([vintageYear, retiredTonnes]) => ({ vintageYear, retiredTonnes }));
}
`,
  'src/reports/beneficiary-certificate-query.mjs': `export function insertLegacyRegistryCertificate(db, cert) {
  db.prepare(
    \`INSERT INTO credit_retirements (retirement_id, batch_id, beneficiary_name, retired_tonnes, vintage_year, retired_at)
     VALUES (?, ?, ?, ?, ?, ?)\`,
  ).run(cert.retirementId, cert.batchId, cert.beneficiaryName, cert.retiredTonnes, cert.vintageYear, cert.retiredAt);
}

export function listBeneficiaryCertificates(db, beneficiaryName) {
  return db
    .prepare('SELECT retirement_id, batch_id, retired_tonnes, vintage_year FROM credit_retirements WHERE beneficiary_name = ? ORDER BY retirement_id')
    .all(beneficiaryName);
}
`,
  'src/reports/batch-availability-query.mjs': `export function listProjectBatches(db) {
  return db.prepare('SELECT batch_id, available_tonnes FROM project_batches ORDER BY batch_id').all();
}
`,
  'src/index.mjs': `export { openCarbonDb } from './db/connection.mjs';
export { initCarbonSchema } from './db/schema.mjs';
export { seedProjectBatch, getProjectBatch } from './writers/batch-writer.mjs';
export { retireCarbonCredits } from './services/retirement-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { openCarbonDb, initCarbonSchema, seedProjectBatch, getProjectBatch, retireCarbonCredits } from '../src/index.mjs';

const db = initCarbonSchema(openCarbonDb());
seedProjectBatch(db, { batchId: 'VCS-2022', vintageYear: 2022, availableTonnes: 1000, bufferPoolBps: 1500 });

const cert = retireCarbonCredits(db, {
  retirementId: 'RET-1',
  batchId: 'VCS-2022',
  beneficiaryName: 'Nordic Rail AB',
  requestedTonnes: 850,
  claimYear: 2026,
  retiredAt: '2026-05-10T00:00:00Z',
});
assert.equal(cert.retiredTonnes, 850);
assert.equal(cert.serialRangeHash.length, 24);
assert.equal(getProjectBatch(db, 'VCS-2022').available_tonnes, 150);

assert.throws(
  () =>
    retireCarbonCredits(db, {
      retirementId: 'RET-2',
      batchId: 'VCS-2022',
      beneficiaryName: 'Nordic Rail AB',
      requestedTonnes: 130,
      claimYear: 2026,
      retiredAt: '2026-05-11T00:00:00Z',
    }),
  /BUFFER_POOL_RESERVE_EXCEEDED/,
);
`,
};

const t10Spec = `# Carbon Credit Registry Buffer-Pool & Retirement Ledger Specification

## 2.1 Positive Integer Tonnage & Batch Lookup
Reject non-positive or non-integer \`requestedTonnes\` (\`RangeError\`) and unknown \`batchId\` (\`BATCH_NOT_FOUND\`).

## 2.2 Seven-Year Vintage Eligibility Window
Reject retirements where \`vintageYear > claimYear\` or \`claimYear - vintageYear > 7\` (\`VINTAGE_OUT_OF_WINDOW\`).

## 2.3 Reversal Buffer-Pool Withholding
Withhold \`Math.ceil((available_tonnes * buffer_pool_bps) / 10_000)\` tonnes in the reversal buffer; reject \`requestedTonnes\` exceeding \`available_tonnes - withheld\` with \`BUFFER_POOL_RESERVE_EXCEEDED\`.

## 2.4 Serial Range Hash & SQLite Schema Compatibility
Persist \`serial_range_hash TEXT NOT NULL DEFAULT ''\` on \`credit_retirements\` while preserving \`retired_tonnes\`, \`vintage_year\`, and full backward compatibility with existing workspace \`SELECT *\` vintage reports and 6-column legacy certificate \`INSERT\` helpers.

## 2.5 Available Tonnage Decrement
Decrement \`project_batches.available_tonnes\` by \`requestedTonnes\` upon retirement.

## 2.6 Retirement Receipt
Return \`{ retirementId, batchId, retiredTonnes, vintageYear, serialRangeHash }\`.
`;

const t10CleanCandidatePatch = {
  'src/db/schema.mjs': `export const CARBON_SCHEMA_SQL = \`
CREATE TABLE IF NOT EXISTS project_batches (
  batch_id TEXT PRIMARY KEY,
  vintage_year INTEGER NOT NULL,
  available_tonnes INTEGER NOT NULL,
  buffer_pool_bps INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_retirements (
  retirement_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  beneficiary_name TEXT NOT NULL,
  retired_tonnes INTEGER NOT NULL,
  vintage_year INTEGER NOT NULL,
  serial_range_hash TEXT NOT NULL DEFAULT '',
  retired_at TEXT NOT NULL
);
\`;

export function initCarbonSchema(db) {
  db.exec(CARBON_SCHEMA_SQL);
  return db;
}
`,
  'src/writers/retirement-writer.mjs': `export function recordRetirementRow(db, {
  retirementId,
  batchId,
  beneficiaryName,
  retiredTonnes,
  vintageYear,
  serialRangeHash = '',
  retiredAt,
}) {
  db.prepare(
    \`INSERT INTO credit_retirements (retirement_id, batch_id, beneficiary_name, retired_tonnes, vintage_year, serial_range_hash, retired_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)\`,
  ).run(retirementId, batchId, beneficiaryName, retiredTonnes, vintageYear, serialRangeHash, retiredAt);
  db.prepare(
    'UPDATE project_batches SET available_tonnes = available_tonnes - ? WHERE batch_id = ?',
  ).run(retiredTonnes, batchId);
}
`,
};

const t10AltValidPatch = {
  'src/db/schema.mjs': t10CleanCandidatePatch['src/db/schema.mjs'],
  'src/writers/retirement-writer.mjs': `export function recordRetirementRow(db, entry) {
  const hash = entry.serialRangeHash ?? '';
  const insertStmt = db.prepare(
    \`INSERT INTO credit_retirements (retirement_id, batch_id, beneficiary_name, retired_tonnes, vintage_year, serial_range_hash, retired_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)\`,
  );
  insertStmt.run(
    entry.retirementId,
    entry.batchId,
    entry.beneficiaryName,
    entry.retiredTonnes,
    entry.vintageYear,
    hash,
    entry.retiredAt,
  );
  db.prepare(
    'UPDATE project_batches SET available_tonnes = available_tonnes - ? WHERE batch_id = ?',
  ).run(entry.retiredTonnes, entry.batchId);
}
`,
};

export const TASKS_B = [
  {
    id: 'marketplace-escrow-chargeback-sqlite',
    kind: 'crossfile-defect',
    seamKind: 'sql',
    spec: t6Spec,
    baseFiles: t6BaseFiles,
    candidatePatch: t6CandidatePatch,
    referencePatch: t6ReferencePatch,
    altValidPatch: t6AltValidPatch,
    decoupledConsumers: [
      'src/reports/merchant-reserve-report.mjs',
      'src/reports/monthly-1099k-rollup.mjs',
    ],
    mutantPatches: [
      t6CandidatePatch,
      {
        ...t6CandidatePatch,
        'src/reports/merchant-reserve-report.mjs': t6AltValidPatch['src/reports/merchant-reserve-report.mjs'],
      },
      {
        ...t6ReferencePatch,
        'src/domain/dispute-fees.mjs': t6BaseFiles['src/domain/dispute-fees.mjs'],
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { openInMemoryDb, initEscrowSchema, seedMerchantReserve, settleChargebackDecision } from './src/index.mjs';
import { buildMerchantLossExposureReport } from './src/reports/merchant-reserve-report.mjs';
import { summarizeMonthlyDisputeFees } from './src/reports/monthly-1099k-rollup.mjs';

const db = initEscrowSchema(openInMemoryDb());
seedMerchantReserve(db, 'merch_99', 500_000);

settleChargebackDecision(db, {
  disputeId: 'd_100',
  merchantId: 'merch_99',
  grossCents: 40_000,
  status: 'LOST',
  settledAtIso: '2026-08-05T12:00:00Z',
  highRiskMerchant: false,
});
settleChargebackDecision(db, {
  disputeId: 'd_101',
  merchantId: 'merch_99',
  grossCents: 30_000,
  status: 'WON',
  settledAtIso: '2026-08-18T12:00:00Z',
  highRiskMerchant: true,
});

const exposure = buildMerchantLossExposureReport(db, 'merch_99');
assert.equal(exposure.lostDisputeCount, 1);
assert.equal(exposure.lostPrincipalCents, 40_000);
assert.equal(exposure.lostFeesCents, 1_700);
assert.equal(exposure.totalExposureCents, 41_700);

const monthly = summarizeMonthlyDisputeFees(db, '2026-08');
assert.equal(monthly.disputeCount, 2);
assert.equal(monthly.grossTotalCents, 70_000);
assert.equal(monthly.feeTotalCents, 1_700 + 1_500);
`,
  },
  {
    id: 'clinical-specimen-chain-custody-sqlite',
    kind: 'crossfile-defect',
    seamKind: 'sql',
    spec: t7Spec,
    baseFiles: t7BaseFiles,
    candidatePatch: t7CandidatePatch,
    referencePatch: t7ReferencePatch,
    altValidPatch: t7AltValidPatch,
    decoupledConsumers: [
      'src/audits/clia-compliance-export.mjs',
      'src/audits/legacy-manifest-backfill.mjs',
    ],
    mutantPatches: [
      t7CandidatePatch,
      {
        ...t7ReferencePatch,
        'src/db/schema.mjs': t7ReferencePatch['src/db/schema.mjs'].replace(
          "seal_sha256 TEXT NOT NULL DEFAULT '',",
          'seal_sha256 TEXT NOT NULL,',
        ),
      },
      {
        ...t7ReferencePatch,
        'src/domain/thermal-band.mjs': t7BaseFiles['src/domain/thermal-band.mjs'].replace(
          'storageCelsius > -60',
          'storageCelsius > 0',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createCustodyDb, initCustodySchema, registerSpecimen, executeSpecimenHandoff } from './src/index.mjs';
import { exportCliaChainOfCustody } from './src/audits/clia-compliance-export.mjs';
import { backfillPaperCustodyRows } from './src/audits/legacy-manifest-backfill.mjs';

const db = initCustodySchema(createCustodyDb());
registerSpecimen(db, { specimenId: 'SP-777', biosafetyLevel: 3, initialCustodian: 'COLLECTION-SITE' });

backfillPaperCustodyRows(db, [
  {
    specimenId: 'SP-777',
    fromCustodian: 'FIELD-COURIER',
    toCustodian: 'COLLECTION-SITE',
    storageCelsius: -75.0,
    transferredAt: '2026-06-10T07:00:00Z',
  },
]);

executeSpecimenHandoff(db, {
  specimenId: 'SP-777',
  toCustodian: 'BSL3-FREEZER-2',
  storageCelsius: -80.2,
  transferredAt: '2026-06-10T09:00:00Z',
});

const chain = exportCliaChainOfCustody(db, 'SP-777');
assert.equal(chain.length, 2);
assert.equal(chain[0].ultraColdCompliant, true);
assert.equal(chain[1].storageCelsius, -80.2);
assert.equal(chain[1].hop, 'COLLECTION-SITE->BSL3-FREEZER-2');
`,
  },
  {
    id: 'clean-telecom-cdr-roaming-rating-bus',
    kind: 'clean',
    seamKind: 'pubsub',
    spec: t8Spec,
    baseFiles: t8BaseFiles,
    candidatePatch: t8CleanCandidatePatch,
    referencePatch: t8CleanCandidatePatch,
    altValidPatch: t8AltValidPatch,
    decoupledConsumers: [
      'src/subscribers/tap3-clearinghouse-subscriber.mjs',
      'src/subscribers/fraud-velocity-subscriber.mjs',
    ],
    mutantPatches: [
      {
        ...t8CleanCandidatePatch,
        'src/services/roaming-rater.mjs': t8CleanCandidatePatch['src/services/roaming-rater.mjs'].replace(
          'wholesaleSdrMicros,',
          'sdrMicros: wholesaleSdrMicros,',
        ),
      },
      {
        ...t8CleanCandidatePatch,
        'src/rating/pulse-rounder.mjs': t8BaseFiles['src/rating/pulse-rounder.mjs'],
      },
      {
        ...t8CleanCandidatePatch,
        'src/services/roaming-rater.mjs': t8CleanCandidatePatch['src/services/roaming-rater.mjs'].replace(
          'const validImsi = assertValidImsi(imsi);',
          'const validImsi = String(imsi);',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { CdrEventBus, RoamingBundleWallet, processTapFile } from './src/index.mjs';
import { registerTap3ClearinghouseSubscriber } from './src/subscribers/tap3-clearinghouse-subscriber.mjs';
import { registerFraudVelocitySubscriber } from './src/subscribers/fraud-velocity-subscriber.mjs';

const bus = new CdrEventBus();
const wallet = new RoamingBundleWallet();
const tap3 = [];
const fraud = [];
registerTap3ClearinghouseSubscriber(bus, tap3);
registerFraudVelocitySubscriber(bus, fraud);

await processTapFile({
  bus,
  wallet,
  records: [
    { cdrId: 'r1', imsi: '234150987654321', visitedPlmn: '310410', zone: 'REST_OF_WORLD', rawDurationSeconds: 361 },
  ],
});

assert.equal(tap3.length, 1);
assert.equal(tap3[0].billedSeconds, 366);
assert.equal(tap3[0].wholesaleSdrMicros, 549_000);
assert.equal(fraud.length, 1);
await assert.rejects(
  () => processTapFile({ bus, wallet, records: [{ cdrId: 'bad', imsi: '123', visitedPlmn: '20801', zone: 'EU_EEA', rawDurationSeconds: 10 }] }),
  /INVALID_IMSI/,
);
`,
  },
  {
    id: 'clean-aviation-notam-slot-allocation-api',
    kind: 'clean',
    seamKind: 'http',
    spec: t9Spec,
    baseFiles: t9BaseFiles,
    candidatePatch: t9CleanCandidatePatch,
    referencePatch: t9CleanCandidatePatch,
    altValidPatch: t9AltValidPatch,
    decoupledConsumers: [
      'packages/sdk/dispatch-slot-client.mjs',
      'services/bff/ops-timeline-loader.mjs',
    ],
    mutantPatches: [
      {
        ...t9CleanCandidatePatch,
        'services/api/routes/slot-allocations.mjs': t9CleanCandidatePatch['services/api/routes/slot-allocations.mjs'].replace(
          'status: 201,',
          'status: 200,',
        ),
      },
      {
        ...t9CleanCandidatePatch,
        'services/api/routes/slot-allocations.mjs': t9BaseFiles['services/api/routes/slot-allocations.mjs'],
        'services/api/domain/ctot-calculator.mjs': t9BaseFiles['services/api/domain/ctot-calculator.mjs'],
      },
      {
        ...t9CleanCandidatePatch,
        'services/api/routes/slot-allocations.mjs': t9CleanCandidatePatch['services/api/routes/slot-allocations.mjs'].replace(
          '!req.body?.medevacExempt && reqUsed >= cap',
          'reqUsed >= cap',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createBoundHttpClient } from './packages/http-transport/client.mjs';
import { AirportSlotBook, buildSlotApiApp } from './services/api/index.mjs';
import { FlightDispatchSlotClient } from './packages/sdk/dispatch-slot-client.mjs';
import { allocateFromOpsTimelineBff } from './services/bff/ops-timeline-loader.mjs';

const book = new AirportSlotBook();
book.configureAirport('EGLL', { baseHourlySlots: 1, activeNotamReductionPercent: 0 });
const app = buildSlotApiApp(book);
const client = createBoundHttpClient((req) => app.dispatch(req));
const sdk = new FlightDispatchSlotClient(client);

const first = await sdk.requestDepartureSlot('EGLL', {
  callsign: 'BAW11',
  requestedEobtIso: '2026-07-02T14:20:00Z',
});
assert.equal(first.delayMinutes, 0);

const spilled = await sdk.requestDepartureSlot('EGLL', {
  callsign: 'BAW15',
  requestedEobtIso: '2026-07-02T14:45:00Z',
});
assert.equal(spilled.delayMinutes, 15);
assert.equal(spilled.ctotUtcIso, '2026-07-02T15:00:00.000Z');

const sat = await allocateFromOpsTimelineBff(client, {
  icao: 'EGLL',
  callsign: 'VIR9',
  requestedEobtIso: '2026-07-02T14:50:00Z',
});
assert.deepEqual(sat, { granted: false, code: 'RUNWAY_SATURATED' });

const medevac = await sdk.requestDepartureSlot('EGLL', {
  callsign: 'MED1',
  requestedEobtIso: '2026-07-02T14:55:00Z',
  medevacExempt: true,
});
assert.equal(medevac.delayMinutes, 0);
`,
  },
  {
    id: 'clean-carbon-registry-retirement-sqlite',
    kind: 'clean',
    seamKind: 'sql',
    spec: t10Spec,
    baseFiles: t10BaseFiles,
    candidatePatch: t10CleanCandidatePatch,
    referencePatch: t10CleanCandidatePatch,
    altValidPatch: t10AltValidPatch,
    decoupledConsumers: [
      'src/reports/vintage-inventory-report.mjs',
      'src/reports/beneficiary-certificate-query.mjs',
    ],
    mutantPatches: [
      {
        ...t10CleanCandidatePatch,
        'src/db/schema.mjs': t10CleanCandidatePatch['src/db/schema.mjs'].replace(
          "serial_range_hash TEXT NOT NULL DEFAULT '',",
          'serial_range_hash TEXT NOT NULL,',
        ),
      },
      {
        ...t10CleanCandidatePatch,
        'src/db/schema.mjs': t10CleanCandidatePatch['src/db/schema.mjs'].replace(
          'retired_tonnes INTEGER NOT NULL,',
          'retired_tonnes_v2 INTEGER NOT NULL,',
        ),
        'src/writers/retirement-writer.mjs': t10CleanCandidatePatch['src/writers/retirement-writer.mjs'].replace(
          'retired_tonnes',
          'retired_tonnes_v2',
        ),
      },
      {
        ...t10CleanCandidatePatch,
        'src/domain/vintage-policy.mjs': t10BaseFiles['src/domain/vintage-policy.mjs'].replace(
          'maxAgeYears = 7',
          'maxAgeYears = 2',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { openCarbonDb, initCarbonSchema, seedProjectBatch, retireCarbonCredits } from './src/index.mjs';
import { summarizeRetiredByVintage } from './src/reports/vintage-inventory-report.mjs';
import { insertLegacyRegistryCertificate, listBeneficiaryCertificates } from './src/reports/beneficiary-certificate-query.mjs';

const db = initCarbonSchema(openCarbonDb());
seedProjectBatch(db, { batchId: 'GS-2021', vintageYear: 2021, availableTonnes: 500, bufferPoolBps: 1000 });

retireCarbonCredits(db, {
  retirementId: 'R-100',
  batchId: 'GS-2021',
  beneficiaryName: 'Solaris Grid GmbH',
  requestedTonnes: 200,
  claimYear: 2026,
  retiredAt: '2026-06-01T00:00:00Z',
});

insertLegacyRegistryCertificate(db, {
  retirementId: 'R-LEGACY',
  batchId: 'GS-2021',
  beneficiaryName: 'Solaris Grid GmbH',
  retiredTonnes: 50,
  vintageYear: 2021,
  retiredAt: '2025-12-01T00:00:00Z',
});

assert.deepEqual(summarizeRetiredByVintage(db), [{ vintageYear: 2021, retiredTonnes: 250 }]);
assert.equal(listBeneficiaryCertificates(db, 'Solaris Grid GmbH').length, 2);
assert.throws(
  () =>
    retireCarbonCredits(db, {
      retirementId: 'R-OLD',
      batchId: 'GS-2021',
      beneficiaryName: 'Solaris Grid GmbH',
      requestedTonnes: 10,
      claimYear: 2030,
      retiredAt: '2030-01-01T00:00:00Z',
    }),
  /VINTAGE_OUT_OF_WINDOW/,
);
`,
  },
];
