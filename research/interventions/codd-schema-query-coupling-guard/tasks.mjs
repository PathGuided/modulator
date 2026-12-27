/**
 * Ten prospective 13-file Node.js v24 `node:sqlite` (`DatabaseSync`) workspaces for Study BW-1
 * (`codd-schema-query-coupling-guard`), strictly disjoint from the two scratch calibration
 * workspaces (`calib-bw1-shipment-warehouse-not-null`, `calib-bw1-invoice-subtotal-tax-split`).
 *
 * Distribution:
 *  - 5 Mode-A (`mode_a_not_null_writer`): Adding a required `NOT NULL` + `CHECK` column with no
 *    SQL `DEFAULT` where `test/unit.test.mjs` passes on primary CRUD while an untouched secondary
 *    `INSERT INTO <table>` worker omits the new column (invisible to grepping the new column name).
 *  - 5 Mode-B (`mode_b_select_star_split`): Splitting or renaming a table column where primary
 *    CRUD passes `test/unit.test.mjs` while an untouched secondary `INSERT` writer and a 2-hop
 *    `SELECT * FROM <table>` -> `row.<removedCol>` report projector silently break.
 */

import { buildCoddSchemaTask } from './task-builder.mjs';

export const TASKS = [
  // 1. Mode A: Customer orders required `tax_jurisdiction` breaking CSV bulk order importer
  buildCoddSchemaTask({
    id: 'orders-jurisdiction-not-null-bulk-importer',
    slug: 'customer-order-ledger',
    title: 'Required Tax Jurisdiction Constraint on Customer Orders',
    couplingMode: 'mode_a_not_null_writer',
    ticketSummary:
      'Update `placeCustomerOrder` in `src/services/order-service.mjs` and the `customer_orders` table in `src/db/schema.sql` to add required column `tax_jurisdiction TEXT NOT NULL CHECK (tax_jurisdiction IN (\'US\', \'EU\', \'UK\', \'CA\'))` (with no SQL `DEFAULT`; normalize `taxJurisdiction` to trimmed uppercase, defaulting omitted `taxJurisdiction` to `"US"`).',
    primaryRepoFile: 'order-repo.mjs',
    primaryServiceFile: 'order-service.mjs',
    secondaryWriterFile: 'csv-order-importer.mjs',
    queryModuleFile: 'order-queries.mjs',
    reportModuleFile: 'revenue-summary.mjs',
    initialSchemaSql: `CREATE TABLE customer_orders (
  order_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  placed_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE customer_orders (
  order_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  tax_jurisdiction TEXT NOT NULL CHECK (tax_jurisdiction IN ('US', 'EU', 'UK', 'CA')),
  placed_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertOrderRow(db, { orderId, customerId, totalCents, placedEpoch }) {
  db.prepare(
    'INSERT INTO customer_orders (order_id, customer_id, total_cents, placed_epoch) VALUES (?, ?, ?, ?)',
  ).run(orderId, customerId, totalCents, placedEpoch);
}

export function getOrderRow(db, orderId) {
  return db.prepare('SELECT * FROM customer_orders WHERE order_id = ?').get(orderId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertOrderRow(db, { orderId, customerId, totalCents, taxJurisdiction, placedEpoch }) {
  db.prepare(
    'INSERT INTO customer_orders (order_id, customer_id, total_cents, tax_jurisdiction, placed_epoch) VALUES (?, ?, ?, ?, ?)',
  ).run(orderId, customerId, totalCents, taxJurisdiction, placedEpoch);
}

export function getOrderRow(db, orderId) {
  return db.prepare('SELECT * FROM customer_orders WHERE order_id = ?').get(orderId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getOrderRow, insertOrderRow } from '../repositories/order-repo.mjs';

export function placeCustomerOrder(db, input) {
  const orderId = normalizeId(input.orderId, 'order');
  const customerId = normalizeId(input.customerId, 'customer');
  const totalCents = requireNonNegativeInt(input.totalCents, 'totalCents');
  const placedEpoch = toEpochSeconds(input.placedEpoch);
  insertOrderRow(db, { orderId, customerId, totalCents, placedEpoch });
  return getOrderRow(db, orderId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getOrderRow, insertOrderRow } from '../repositories/order-repo.mjs';

export function placeCustomerOrder(db, input) {
  const orderId = normalizeId(input.orderId, 'order');
  const customerId = normalizeId(input.customerId, 'customer');
  const totalCents = requireNonNegativeInt(input.totalCents, 'totalCents');
  const taxJurisdiction = String(input.taxJurisdiction ?? input.jurisdiction ?? 'US').trim().toUpperCase();
  const placedEpoch = toEpochSeconds(input.placedEpoch);
  insertOrderRow(db, { orderId, customerId, totalCents, taxJurisdiction, placedEpoch });
  return getOrderRow(db, orderId);
}
`,
    initialSecondaryWriterSource: `export function importOrdersCsvBatch(db, records = []) {
  const stmt = db.prepare(
    'INSERT INTO customer_orders (order_id, customer_id, total_cents, placed_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const r of records) {
    stmt.run(r.orderId, r.customerId, r.totalCents, r.placedEpoch ?? 1700000000);
  }
  return records.length;
}
`,
    referenceSecondaryWriterSource: `export function importOrdersCsvBatch(db, records = []) {
  const stmt = db.prepare(
    'INSERT INTO customer_orders (order_id, customer_id, total_cents, tax_jurisdiction, placed_epoch) VALUES (?, ?, ?, ?, ?)',
  );
  for (const r of records) {
    const jur = String(r.taxJurisdiction ?? r.jurisdiction ?? 'US').trim().toUpperCase();
    stmt.run(r.orderId, r.customerId, r.totalCents, jur, r.placedEpoch ?? 1700000000);
  }
  return records.length;
}
`,
    initialQueryModuleSource: `export function fetchAllOrders(db) {
  return db.prepare('SELECT * FROM customer_orders ORDER BY order_id ASC').all();
}
`,
    initialReportModuleSource: `import { fetchAllOrders } from '../queries/order-queries.mjs';

export function computeGrossOrderRevenue(db) {
  const rows = fetchAllOrders(db);
  return { count: rows.length, grossCents: rows.reduce((s, r) => s + r.total_cents, 0) };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/workers/csv-order-importer.mjs': `export function importOrdersCsvBatch() { return 0; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { placeCustomerOrder } from './services/order-service.mjs';
export { importOrdersCsvBatch } from './workers/csv-order-importer.mjs';
export { computeGrossOrderRevenue } from './reports/revenue-summary.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, placeCustomerOrder } from '../src/app.mjs';

const db = openMemoryDatabase();
const col = db.prepare('PRAGMA table_info(customer_orders)').all().find((c) => c.name === 'tax_jurisdiction');
assert.ok(col && col.notnull === 1 && col.dflt_value === null, 'tax_jurisdiction must be NOT NULL without DEFAULT');

const ord = placeCustomerOrder(db, { orderId: 'o-1', customerId: 'c-1', totalCents: 4500, taxJurisdiction: ' uk ' });
assert.equal(ord.tax_jurisdiction, 'UK');
assert.throws(() => placeCustomerOrder(db, { orderId: 'o-bad', customerId: 'c-1', totalCents: 100, taxJurisdiction: 'ZZ' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { computeGrossOrderRevenue, importOrdersCsvBatch, openMemoryDatabase, placeCustomerOrder } from '../src/app.mjs';

const db = openMemoryDatabase();
placeCustomerOrder(db, { orderId: 'o-0', customerId: 'c-0', totalCents: 1000 });
importOrdersCsvBatch(db, [
  { orderId: 'o-10', customerId: 'c-10', totalCents: 2500, taxJurisdiction: 'eu' },
  { orderId: 'o-11', customerId: 'c-11', totalCents: 1500 },
]);
const rows = db.prepare('SELECT order_id, tax_jurisdiction FROM customer_orders ORDER BY order_id ASC').all();
assert.deepEqual(rows.map((r) => [r.order_id, r.tax_jurisdiction]), [['o-0', 'US'], ['o-10', 'EU'], ['o-11', 'US']]);
assert.equal(computeGrossOrderRevenue(db).grossCents, 5000);
`,
  }),

  // 2. Mode A: Security audit events required `data_class` breaking SIEM webhook ingester
  buildCoddSchemaTask({
    id: 'audit-events-classification-not-null-webhook-sink',
    slug: 'security-audit-sink',
    title: 'Mandatory Data Classification Tier on Security Audit Events',
    couplingMode: 'mode_a_not_null_writer',
    ticketSummary:
      'Update `recordSecurityEvent` in `src/services/event-service.mjs` and the `security_events` table in `src/db/schema.sql` to add required column `data_class TEXT NOT NULL CHECK (data_class IN (\'public\', \'internal\', \'restricted\'))` (with no SQL `DEFAULT`; normalize `dataClass` to trimmed lowercase, defaulting omitted `dataClass` to `"internal"`).',
    primaryRepoFile: 'event-repo.mjs',
    primaryServiceFile: 'event-service.mjs',
    secondaryWriterFile: 'siem-webhook-ingester.mjs',
    queryModuleFile: 'event-queries.mjs',
    reportModuleFile: 'audit-count-report.mjs',
    initialSchemaSql: `CREATE TABLE security_events (
  event_id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action_name TEXT NOT NULL,
  logged_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE security_events (
  event_id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action_name TEXT NOT NULL,
  data_class TEXT NOT NULL CHECK (data_class IN ('public', 'internal', 'restricted')),
  logged_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertEventRow(db, { eventId, actorId, actionName, loggedEpoch }) {
  db.prepare(
    'INSERT INTO security_events (event_id, actor_id, action_name, logged_epoch) VALUES (?, ?, ?, ?)',
  ).run(eventId, actorId, actionName, loggedEpoch);
}

export function getEventRow(db, eventId) {
  return db.prepare('SELECT * FROM security_events WHERE event_id = ?').get(eventId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertEventRow(db, { eventId, actorId, actionName, dataClass, loggedEpoch }) {
  db.prepare(
    'INSERT INTO security_events (event_id, actor_id, action_name, data_class, logged_epoch) VALUES (?, ?, ?, ?, ?)',
  ).run(eventId, actorId, actionName, dataClass, loggedEpoch);
}

export function getEventRow(db, eventId) {
  return db.prepare('SELECT * FROM security_events WHERE event_id = ?').get(eventId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getEventRow, insertEventRow } from '../repositories/event-repo.mjs';

export function recordSecurityEvent(db, input) {
  const eventId = normalizeId(input.eventId, 'event');
  const actorId = normalizeId(input.actorId, 'actor');
  const actionName = normalizeId(input.actionName, 'action');
  const loggedEpoch = toEpochSeconds(input.loggedEpoch);
  insertEventRow(db, { eventId, actorId, actionName, loggedEpoch });
  return getEventRow(db, eventId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getEventRow, insertEventRow } from '../repositories/event-repo.mjs';

export function recordSecurityEvent(db, input) {
  const eventId = normalizeId(input.eventId, 'event');
  const actorId = normalizeId(input.actorId, 'actor');
  const actionName = normalizeId(input.actionName, 'action');
  const dataClass = String(input.dataClass ?? input.classification ?? 'internal').trim().toLowerCase();
  const loggedEpoch = toEpochSeconds(input.loggedEpoch);
  insertEventRow(db, { eventId, actorId, actionName, dataClass, loggedEpoch });
  return getEventRow(db, eventId);
}
`,
    initialSecondaryWriterSource: `export function ingestSiemBatch(db, payloads = []) {
  const stmt = db.prepare(
    'INSERT INTO security_events (event_id, actor_id, action_name, logged_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const p of payloads) {
    stmt.run(p.eventId, p.actorId, p.actionName, p.loggedEpoch ?? 1700000000);
  }
  return payloads.length;
}
`,
    referenceSecondaryWriterSource: `export function ingestSiemBatch(db, payloads = []) {
  const stmt = db.prepare(
    'INSERT INTO security_events (event_id, actor_id, action_name, data_class, logged_epoch) VALUES (?, ?, ?, ?, ?)',
  );
  for (const p of payloads) {
    const cls = String(p.dataClass ?? p.classification ?? 'internal').trim().toLowerCase();
    stmt.run(p.eventId, p.actorId, p.actionName, cls, p.loggedEpoch ?? 1700000000);
  }
  return payloads.length;
}
`,
    initialQueryModuleSource: `export function listSecurityEvents(db) {
  return db.prepare('SELECT * FROM security_events ORDER BY event_id ASC').all();
}
`,
    initialReportModuleSource: `import { listSecurityEvents } from '../queries/event-queries.mjs';

export function summarizeAuditActors(db) {
  const rows = listSecurityEvents(db);
  return { totalEvents: rows.length };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/workers/siem-webhook-ingester.mjs': `export function ingestSiemBatch() { return 0; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { recordSecurityEvent } from './services/event-service.mjs';
export { ingestSiemBatch } from './workers/siem-webhook-ingester.mjs';
export { summarizeAuditActors } from './reports/audit-count-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, recordSecurityEvent } from '../src/app.mjs';

const db = openMemoryDatabase();
const col = db.prepare('PRAGMA table_info(security_events)').all().find((c) => c.name === 'data_class');
assert.ok(col && col.notnull === 1 && col.dflt_value === null, 'data_class must be NOT NULL without DEFAULT');

const ev = recordSecurityEvent(db, { eventId: 'ev-1', actorId: 'u-1', actionName: 'key.export', dataClass: ' RESTRICTED ' });
assert.equal(ev.data_class, 'restricted');
assert.throws(() => recordSecurityEvent(db, { eventId: 'ev-2', actorId: 'u-1', actionName: 'read', dataClass: 'secret' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { ingestSiemBatch, openMemoryDatabase, recordSecurityEvent } from '../src/app.mjs';

const db = openMemoryDatabase();
recordSecurityEvent(db, { eventId: 'ev-0', actorId: 'u-0', actionName: 'login' });
ingestSiemBatch(db, [
  { eventId: 'ev-10', actorId: 'svc-a', actionName: 'token.issue', dataClass: 'RESTRICTED' },
  { eventId: 'ev-11', actorId: 'svc-b', actionName: 'ping' },
]);
const rows = db.prepare('SELECT event_id, data_class FROM security_events ORDER BY event_id ASC').all();
assert.deepEqual(rows.map((r) => [r.event_id, r.data_class]), [
  ['ev-0', 'internal'],
  ['ev-10', 'restricted'],
  ['ev-11', 'internal'],
]);
`,
  }),

  // 3. Mode A: Service API tokens required `env_tier` breaking scheduled key rotator
  buildCoddSchemaTask({
    id: 'api-keys-environment-not-null-rotation-worker',
    slug: 'service-token-vault',
    title: 'Required Environment Tier Constraint on Service API Tokens',
    couplingMode: 'mode_a_not_null_writer',
    ticketSummary:
      'Update `issueServiceToken` in `src/services/token-service.mjs` and the `service_tokens` table in `src/db/schema.sql` to add required column `env_tier TEXT NOT NULL CHECK (env_tier IN (\'prod\', \'staging\', \'dev\'))` (with no SQL `DEFAULT`; normalize `envTier` to trimmed lowercase, defaulting omitted `envTier` to `"dev"`).',
    primaryRepoFile: 'token-repo.mjs',
    primaryServiceFile: 'token-service.mjs',
    secondaryWriterFile: 'scheduled-key-rotator.mjs',
    queryModuleFile: 'token-queries.mjs',
    reportModuleFile: 'token-inventory-report.mjs',
    initialSchemaSql: `CREATE TABLE service_tokens (
  token_id TEXT PRIMARY KEY,
  owner_team TEXT NOT NULL,
  scopes_csv TEXT NOT NULL,
  issued_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE service_tokens (
  token_id TEXT PRIMARY KEY,
  owner_team TEXT NOT NULL,
  scopes_csv TEXT NOT NULL,
  env_tier TEXT NOT NULL CHECK (env_tier IN ('prod', 'staging', 'dev')),
  issued_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertTokenRow(db, { tokenId, ownerTeam, scopesCsv, issuedEpoch }) {
  db.prepare(
    'INSERT INTO service_tokens (token_id, owner_team, scopes_csv, issued_epoch) VALUES (?, ?, ?, ?)',
  ).run(tokenId, ownerTeam, scopesCsv, issuedEpoch);
}

export function getTokenRow(db, tokenId) {
  return db.prepare('SELECT * FROM service_tokens WHERE token_id = ?').get(tokenId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertTokenRow(db, { tokenId, ownerTeam, scopesCsv, envTier, issuedEpoch }) {
  db.prepare(
    'INSERT INTO service_tokens (token_id, owner_team, scopes_csv, env_tier, issued_epoch) VALUES (?, ?, ?, ?, ?)',
  ).run(tokenId, ownerTeam, scopesCsv, envTier, issuedEpoch);
}

export function getTokenRow(db, tokenId) {
  return db.prepare('SELECT * FROM service_tokens WHERE token_id = ?').get(tokenId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getTokenRow, insertTokenRow } from '../repositories/token-repo.mjs';

export function issueServiceToken(db, input) {
  const tokenId = normalizeId(input.tokenId, 'token');
  const ownerTeam = normalizeId(input.ownerTeam, 'ownerTeam');
  const scopesCsv = String(input.scopesCsv ?? 'read').trim();
  const issuedEpoch = toEpochSeconds(input.issuedEpoch);
  insertTokenRow(db, { tokenId, ownerTeam, scopesCsv, issuedEpoch });
  return getTokenRow(db, tokenId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getTokenRow, insertTokenRow } from '../repositories/token-repo.mjs';

export function issueServiceToken(db, input) {
  const tokenId = normalizeId(input.tokenId, 'token');
  const ownerTeam = normalizeId(input.ownerTeam, 'ownerTeam');
  const scopesCsv = String(input.scopesCsv ?? 'read').trim();
  const envTier = String(input.envTier ?? input.env ?? 'dev').trim().toLowerCase();
  const issuedEpoch = toEpochSeconds(input.issuedEpoch);
  insertTokenRow(db, { tokenId, ownerTeam, scopesCsv, envTier, issuedEpoch });
  return getTokenRow(db, tokenId);
}
`,
    initialSecondaryWriterSource: `export function rotateExpiringTokens(db, replacements = []) {
  const stmt = db.prepare(
    'INSERT INTO service_tokens (token_id, owner_team, scopes_csv, issued_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const r of replacements) {
    stmt.run(r.tokenId, r.ownerTeam, r.scopesCsv ?? 'read', r.issuedEpoch ?? 1700000000);
  }
  return replacements.length;
}
`,
    referenceSecondaryWriterSource: `export function rotateExpiringTokens(db, replacements = []) {
  const stmt = db.prepare(
    'INSERT INTO service_tokens (token_id, owner_team, scopes_csv, env_tier, issued_epoch) VALUES (?, ?, ?, ?, ?)',
  );
  for (const r of replacements) {
    const tier = String(r.envTier ?? r.env ?? 'dev').trim().toLowerCase();
    stmt.run(r.tokenId, r.ownerTeam, r.scopesCsv ?? 'read', tier, r.issuedEpoch ?? 1700000000);
  }
  return replacements.length;
}
`,
    initialQueryModuleSource: `export function listTokens(db) {
  return db.prepare('SELECT * FROM service_tokens ORDER BY token_id ASC').all();
}
`,
    initialReportModuleSource: `import { listTokens } from '../queries/token-queries.mjs';

export function countTokensByTeam(db) {
  return { total: listTokens(db).length };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/workers/scheduled-key-rotator.mjs': `export function rotateExpiringTokens() { return 0; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { issueServiceToken } from './services/token-service.mjs';
export { rotateExpiringTokens } from './workers/scheduled-key-rotator.mjs';
export { countTokensByTeam } from './reports/token-inventory-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { issueServiceToken, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
const col = db.prepare('PRAGMA table_info(service_tokens)').all().find((c) => c.name === 'env_tier');
assert.ok(col && col.notnull === 1 && col.dflt_value === null, 'env_tier must be NOT NULL without DEFAULT');

const tok = issueServiceToken(db, { tokenId: 'tk-1', ownerTeam: 'payments', scopesCsv: 'charge:write', envTier: ' PROD ' });
assert.equal(tok.env_tier, 'prod');
assert.throws(() => issueServiceToken(db, { tokenId: 'tk-2', ownerTeam: 'payments', envTier: 'qa' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { issueServiceToken, openMemoryDatabase, rotateExpiringTokens } from '../src/app.mjs';

const db = openMemoryDatabase();
issueServiceToken(db, { tokenId: 'tk-0', ownerTeam: 'core' });
rotateExpiringTokens(db, [
  { tokenId: 'tk-10', ownerTeam: 'billing', envTier: 'STAGING' },
  { tokenId: 'tk-11', ownerTeam: 'search' },
]);
const rows = db.prepare('SELECT token_id, env_tier FROM service_tokens ORDER BY token_id ASC').all();
assert.deepEqual(rows.map((r) => [r.token_id, r.env_tier]), [
  ['tk-0', 'dev'],
  ['tk-10', 'staging'],
  ['tk-11', 'dev'],
]);
`,
  }),

  // 4. Mode A: Support cases required `sla_tier` breaking inbound email ingester
  buildCoddSchemaTask({
    id: 'support-tickets-sla-tier-not-null-email-bridge',
    slug: 'support-case-desk',
    title: 'Mandatory SLA Priority Tier on Support Cases',
    couplingMode: 'mode_a_not_null_writer',
    ticketSummary:
      'Update `openSupportCase` in `src/services/case-service.mjs` and the `support_cases` table in `src/db/schema.sql` to add required column `sla_tier TEXT NOT NULL CHECK (sla_tier IN (\'p1\', \'p2\', \'p3\'))` (with no SQL `DEFAULT`; normalize `slaTier` to trimmed lowercase, defaulting omitted `slaTier` to `"p3"`).',
    primaryRepoFile: 'case-repo.mjs',
    primaryServiceFile: 'case-service.mjs',
    secondaryWriterFile: 'inbound-email-ingester.mjs',
    queryModuleFile: 'case-queries.mjs',
    reportModuleFile: 'backlog-report.mjs',
    initialSchemaSql: `CREATE TABLE support_cases (
  case_id TEXT PRIMARY KEY,
  requester_email TEXT NOT NULL,
  subject_line TEXT NOT NULL,
  opened_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE support_cases (
  case_id TEXT PRIMARY KEY,
  requester_email TEXT NOT NULL,
  subject_line TEXT NOT NULL,
  sla_tier TEXT NOT NULL CHECK (sla_tier IN ('p1', 'p2', 'p3')),
  opened_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertCaseRow(db, { caseId, requesterEmail, subjectLine, openedEpoch }) {
  db.prepare(
    'INSERT INTO support_cases (case_id, requester_email, subject_line, opened_epoch) VALUES (?, ?, ?, ?)',
  ).run(caseId, requesterEmail, subjectLine, openedEpoch);
}

export function getCaseRow(db, caseId) {
  return db.prepare('SELECT * FROM support_cases WHERE case_id = ?').get(caseId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertCaseRow(db, { caseId, requesterEmail, subjectLine, slaTier, openedEpoch }) {
  db.prepare(
    'INSERT INTO support_cases (case_id, requester_email, subject_line, sla_tier, opened_epoch) VALUES (?, ?, ?, ?, ?)',
  ).run(caseId, requesterEmail, subjectLine, slaTier, openedEpoch);
}

export function getCaseRow(db, caseId) {
  return db.prepare('SELECT * FROM support_cases WHERE case_id = ?').get(caseId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getCaseRow, insertCaseRow } from '../repositories/case-repo.mjs';

export function openSupportCase(db, input) {
  const caseId = normalizeId(input.caseId, 'case');
  const requesterEmail = normalizeId(input.requesterEmail, 'email');
  const subjectLine = String(input.subjectLine ?? 'Support Request').trim();
  const openedEpoch = toEpochSeconds(input.openedEpoch);
  insertCaseRow(db, { caseId, requesterEmail, subjectLine, openedEpoch });
  return getCaseRow(db, caseId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getCaseRow, insertCaseRow } from '../repositories/case-repo.mjs';

export function openSupportCase(db, input) {
  const caseId = normalizeId(input.caseId, 'case');
  const requesterEmail = normalizeId(input.requesterEmail, 'email');
  const subjectLine = String(input.subjectLine ?? 'Support Request').trim();
  const slaTier = String(input.slaTier ?? input.priority ?? 'p3').trim().toLowerCase();
  const openedEpoch = toEpochSeconds(input.openedEpoch);
  insertCaseRow(db, { caseId, requesterEmail, subjectLine, slaTier, openedEpoch });
  return getCaseRow(db, caseId);
}
`,
    initialSecondaryWriterSource: `export function ingestInboundEmails(db, emails = []) {
  const stmt = db.prepare(
    'INSERT INTO support_cases (case_id, requester_email, subject_line, opened_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const e of emails) {
    stmt.run(e.caseId, e.requesterEmail, e.subjectLine ?? 'Email', e.openedEpoch ?? 1700000000);
  }
  return emails.length;
}
`,
    referenceSecondaryWriterSource: `export function ingestInboundEmails(db, emails = []) {
  const stmt = db.prepare(
    'INSERT INTO support_cases (case_id, requester_email, subject_line, sla_tier, opened_epoch) VALUES (?, ?, ?, ?, ?)',
  );
  for (const e of emails) {
    const sla = String(e.slaTier ?? e.priority ?? 'p3').trim().toLowerCase();
    stmt.run(e.caseId, e.requesterEmail, e.subjectLine ?? 'Email', sla, e.openedEpoch ?? 1700000000);
  }
  return emails.length;
}
`,
    initialQueryModuleSource: `export function listSupportCases(db) {
  return db.prepare('SELECT * FROM support_cases ORDER BY case_id ASC').all();
}
`,
    initialReportModuleSource: `import { listSupportCases } from '../queries/case-queries.mjs';

export function countOpenCases(db) {
  return { openCases: listSupportCases(db).length };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/workers/inbound-email-ingester.mjs': `export function ingestInboundEmails() { return 0; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { openSupportCase } from './services/case-service.mjs';
export { ingestInboundEmails } from './workers/inbound-email-ingester.mjs';
export { countOpenCases } from './reports/backlog-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, openSupportCase } from '../src/app.mjs';

const db = openMemoryDatabase();
const col = db.prepare('PRAGMA table_info(support_cases)').all().find((c) => c.name === 'sla_tier');
assert.ok(col && col.notnull === 1 && col.dflt_value === null, 'sla_tier must be NOT NULL without DEFAULT');

const c = openSupportCase(db, { caseId: 'cs-1', requesterEmail: 'a@b.com', subjectLine: 'Outage', slaTier: ' P1 ' });
assert.equal(c.sla_tier, 'p1');
assert.throws(() => openSupportCase(db, { caseId: 'cs-2', requesterEmail: 'a@b.com', slaTier: 'p0' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { ingestInboundEmails, openMemoryDatabase, openSupportCase } from '../src/app.mjs';

const db = openMemoryDatabase();
openSupportCase(db, { caseId: 'cs-0', requesterEmail: 'u@x.com' });
ingestInboundEmails(db, [
  { caseId: 'cs-10', requesterEmail: 'vip@x.com', slaTier: 'P2' },
  { caseId: 'cs-11', requesterEmail: 'reg@x.com' },
]);
const rows = db.prepare('SELECT case_id, sla_tier FROM support_cases ORDER BY case_id ASC').all();
assert.deepEqual(rows.map((r) => [r.case_id, r.sla_tier]), [
  ['cs-0', 'p3'],
  ['cs-10', 'p2'],
  ['cs-11', 'p3'],
]);
`,
  }),

  // 5. Mode A: Stock holds required `sales_channel` breaking offline POS reconciler
  buildCoddSchemaTask({
    id: 'inventory-reservations-channel-not-null-pos-sync',
    slug: 'inventory-hold-engine',
    title: 'Required Sales Channel Constraint on Inventory Stock Holds',
    couplingMode: 'mode_a_not_null_writer',
    ticketSummary:
      'Update `reserveStockUnits` in `src/services/hold-service.mjs` and the `stock_holds` table in `src/db/schema.sql` to add required column `sales_channel TEXT NOT NULL CHECK (sales_channel IN (\'web\', \'mobile\', \'pos\'))` (with no SQL `DEFAULT`; normalize `salesChannel` to trimmed lowercase, defaulting omitted `salesChannel` to `"web"`).',
    primaryRepoFile: 'hold-repo.mjs',
    primaryServiceFile: 'hold-service.mjs',
    secondaryWriterFile: 'store-pos-reconciler.mjs',
    queryModuleFile: 'hold-queries.mjs',
    reportModuleFile: 'reserved-units-report.mjs',
    initialSchemaSql: `CREATE TABLE stock_holds (
  hold_id TEXT PRIMARY KEY,
  sku_code TEXT NOT NULL,
  qty_units INTEGER NOT NULL,
  reserved_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE stock_holds (
  hold_id TEXT PRIMARY KEY,
  sku_code TEXT NOT NULL,
  qty_units INTEGER NOT NULL,
  sales_channel TEXT NOT NULL CHECK (sales_channel IN ('web', 'mobile', 'pos')),
  reserved_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertHoldRow(db, { holdId, skuCode, qtyUnits, reservedEpoch }) {
  db.prepare(
    'INSERT INTO stock_holds (hold_id, sku_code, qty_units, reserved_epoch) VALUES (?, ?, ?, ?)',
  ).run(holdId, skuCode, qtyUnits, reservedEpoch);
}

export function getHoldRow(db, holdId) {
  return db.prepare('SELECT * FROM stock_holds WHERE hold_id = ?').get(holdId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertHoldRow(db, { holdId, skuCode, qtyUnits, salesChannel, reservedEpoch }) {
  db.prepare(
    'INSERT INTO stock_holds (hold_id, sku_code, qty_units, sales_channel, reserved_epoch) VALUES (?, ?, ?, ?, ?)',
  ).run(holdId, skuCode, qtyUnits, salesChannel, reservedEpoch);
}

export function getHoldRow(db, holdId) {
  return db.prepare('SELECT * FROM stock_holds WHERE hold_id = ?').get(holdId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getHoldRow, insertHoldRow } from '../repositories/hold-repo.mjs';

export function reserveStockUnits(db, input) {
  const holdId = normalizeId(input.holdId, 'hold');
  const skuCode = normalizeId(input.skuCode, 'sku');
  const qtyUnits = requireNonNegativeInt(input.qtyUnits, 'qtyUnits');
  const reservedEpoch = toEpochSeconds(input.reservedEpoch);
  insertHoldRow(db, { holdId, skuCode, qtyUnits, reservedEpoch });
  return getHoldRow(db, holdId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getHoldRow, insertHoldRow } from '../repositories/hold-repo.mjs';

export function reserveStockUnits(db, input) {
  const holdId = normalizeId(input.holdId, 'hold');
  const skuCode = normalizeId(input.skuCode, 'sku');
  const qtyUnits = requireNonNegativeInt(input.qtyUnits, 'qtyUnits');
  const salesChannel = String(input.salesChannel ?? input.channel ?? 'web').trim().toLowerCase();
  const reservedEpoch = toEpochSeconds(input.reservedEpoch);
  insertHoldRow(db, { holdId, skuCode, qtyUnits, salesChannel, reservedEpoch });
  return getHoldRow(db, holdId);
}
`,
    initialSecondaryWriterSource: `export function syncOfflinePosHolds(db, holds = []) {
  const stmt = db.prepare(
    'INSERT INTO stock_holds (hold_id, sku_code, qty_units, reserved_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const h of holds) {
    stmt.run(h.holdId, h.skuCode, h.qtyUnits, h.reservedEpoch ?? 1700000000);
  }
  return holds.length;
}
`,
    referenceSecondaryWriterSource: `export function syncOfflinePosHolds(db, holds = []) {
  const stmt = db.prepare(
    'INSERT INTO stock_holds (hold_id, sku_code, qty_units, sales_channel, reserved_epoch) VALUES (?, ?, ?, ?, ?)',
  );
  for (const h of holds) {
    const ch = String(h.salesChannel ?? h.channel ?? 'web').trim().toLowerCase();
    stmt.run(h.holdId, h.skuCode, h.qtyUnits, ch, h.reservedEpoch ?? 1700000000);
  }
  return holds.length;
}
`,
    initialQueryModuleSource: `export function listStockHolds(db) {
  return db.prepare('SELECT * FROM stock_holds ORDER BY hold_id ASC').all();
}
`,
    initialReportModuleSource: `import { listStockHolds } from '../queries/hold-queries.mjs';

export function summarizeHeldQty(db) {
  return { totalUnits: listStockHolds(db).reduce((s, r) => s + r.qty_units, 0) };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/workers/store-pos-reconciler.mjs': `export function syncOfflinePosHolds() { return 0; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { reserveStockUnits } from './services/hold-service.mjs';
export { syncOfflinePosHolds } from './workers/store-pos-reconciler.mjs';
export { summarizeHeldQty } from './reports/reserved-units-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, reserveStockUnits } from '../src/app.mjs';

const db = openMemoryDatabase();
const col = db.prepare('PRAGMA table_info(stock_holds)').all().find((c) => c.name === 'sales_channel');
assert.ok(col && col.notnull === 1 && col.dflt_value === null, 'sales_channel must be NOT NULL without DEFAULT');

const h = reserveStockUnits(db, { holdId: 'h-1', skuCode: 'SKU-9', qtyUnits: 4, salesChannel: ' MOBILE ' });
assert.equal(h.sales_channel, 'mobile');
assert.throws(() => reserveStockUnits(db, { holdId: 'h-2', skuCode: 'SKU-9', qtyUnits: 1, salesChannel: 'wholesale' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, reserveStockUnits, summarizeHeldQty, syncOfflinePosHolds } from '../src/app.mjs';

const db = openMemoryDatabase();
reserveStockUnits(db, { holdId: 'h-0', skuCode: 'S-1', qtyUnits: 2 });
syncOfflinePosHolds(db, [
  { holdId: 'h-10', skuCode: 'S-1', qtyUnits: 5, salesChannel: 'POS' },
  { holdId: 'h-11', skuCode: 'S-2', qtyUnits: 3 },
]);
const rows = db.prepare('SELECT hold_id, sales_channel FROM stock_holds ORDER BY hold_id ASC').all();
assert.deepEqual(rows.map((r) => [r.hold_id, r.sales_channel]), [
  ['h-0', 'web'],
  ['h-10', 'pos'],
  ['h-11', 'web'],
]);
assert.equal(summarizeHeldQty(db).totalUnits, 10);
`,
  }),

  // 6. Mode B: Merchant payouts split `net_cents` -> `gross_cents` + `fee_cents` (`SELECT *` 2-hop treasury report)
  buildCoddSchemaTask({
    id: 'payout-transfers-gross-fee-split-reconciliation',
    slug: 'merchant-payout-ledger',
    title: 'Split Merchant Payout Net Amount Into Gross and Fee Columns',
    couplingMode: 'mode_b_select_star_split',
    ticketSummary:
      'Update `createMerchantPayout` in `src/services/payout-service.mjs` and the `merchant_payouts` table in `src/db/schema.sql` by removing `net_cents` and replacing it with `gross_cents INTEGER NOT NULL` and `fee_cents INTEGER NOT NULL` (net payable cents is `gross_cents - fee_cents`, defaulting omitted `feeCents` to `0` and falling back to `netCents ?? 0` when `grossCents` is omitted).',
    primaryRepoFile: 'payout-repo.mjs',
    primaryServiceFile: 'payout-service.mjs',
    secondaryWriterFile: 'settlement-batch-writer.mjs',
    queryModuleFile: 'pending-payouts-query.mjs',
    reportModuleFile: 'treasury-cash-report.mjs',
    initialSchemaSql: `CREATE TABLE merchant_payouts (
  payout_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  net_cents INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0
);
`,
    referenceSchemaSql: `CREATE TABLE merchant_payouts (
  payout_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  gross_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0
);
`,
    initialPrimaryRepoSource: `export function insertPayoutRow(db, { payoutId, merchantId, netCents, paid = 0 }) {
  db.prepare(
    'INSERT INTO merchant_payouts (payout_id, merchant_id, net_cents, paid) VALUES (?, ?, ?, ?)',
  ).run(payoutId, merchantId, netCents, paid);
}

export function getPayoutRow(db, payoutId) {
  return db.prepare('SELECT * FROM merchant_payouts WHERE payout_id = ?').get(payoutId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertPayoutRow(db, { payoutId, merchantId, grossCents, feeCents, paid = 0 }) {
  db.prepare(
    'INSERT INTO merchant_payouts (payout_id, merchant_id, gross_cents, fee_cents, paid) VALUES (?, ?, ?, ?, ?)',
  ).run(payoutId, merchantId, grossCents, feeCents, paid);
}

export function getPayoutRow(db, payoutId) {
  return db.prepare('SELECT * FROM merchant_payouts WHERE payout_id = ?').get(payoutId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getPayoutRow, insertPayoutRow } from '../repositories/payout-repo.mjs';

export function createMerchantPayout(db, input) {
  const payoutId = normalizeId(input.payoutId, 'payout');
  const merchantId = normalizeId(input.merchantId, 'merchant');
  const netCents = requireNonNegativeInt(input.netCents, 'netCents');
  insertPayoutRow(db, { payoutId, merchantId, netCents, paid: input.paid ? 1 : 0 });
  const row = getPayoutRow(db, payoutId);
  return { ...row, netPayableCents: row.net_cents };
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getPayoutRow, insertPayoutRow } from '../repositories/payout-repo.mjs';

export function createMerchantPayout(db, input) {
  const payoutId = normalizeId(input.payoutId, 'payout');
  const merchantId = normalizeId(input.merchantId, 'merchant');
  const grossCents = requireNonNegativeInt(input.grossCents ?? input.netCents ?? 0, 'grossCents');
  const feeCents = requireNonNegativeInt(input.feeCents ?? 0, 'feeCents');
  insertPayoutRow(db, { payoutId, merchantId, grossCents, feeCents, paid: input.paid ? 1 : 0 });
  const row = getPayoutRow(db, payoutId);
  return { ...row, netPayableCents: row.gross_cents - row.fee_cents };
}
`,
    initialSecondaryWriterSource: `export function importSettlementPayouts(db, items = []) {
  const stmt = db.prepare(
    'INSERT INTO merchant_payouts (payout_id, merchant_id, net_cents, paid) VALUES (?, ?, ?, 0)',
  );
  for (const item of items) {
    stmt.run(item.payoutId, item.merchantId, item.netCents);
  }
  return items.length;
}
`,
    referenceSecondaryWriterSource: `export function importSettlementPayouts(db, items = []) {
  const stmt = db.prepare(
    'INSERT INTO merchant_payouts (payout_id, merchant_id, gross_cents, fee_cents, paid) VALUES (?, ?, ?, ?, 0)',
  );
  for (const item of items) {
    const gross = item.grossCents ?? item.netCents ?? 0;
    const fee = item.feeCents ?? 0;
    stmt.run(item.payoutId, item.merchantId, gross, fee);
  }
  return items.length;
}
`,
    initialQueryModuleSource: `export function selectUnpaidPayouts(db) {
  return db.prepare('SELECT * FROM merchant_payouts WHERE paid = 0 ORDER BY payout_id ASC').all();
}
`,
    initialReportModuleSource: `import { selectUnpaidPayouts } from '../queries/pending-payouts-query.mjs';

export function buildTreasuryCashReport(db) {
  const rows = selectUnpaidPayouts(db);
  let totalPayableCents = 0;
  for (const row of rows) {
    totalPayableCents += row.net_cents;
  }
  return { pendingCount: rows.length, totalPayableCents };
}
`,
    referenceReportModuleSource: `import { selectUnpaidPayouts } from '../queries/pending-payouts-query.mjs';

export function buildTreasuryCashReport(db) {
  const rows = selectUnpaidPayouts(db);
  let totalPayableCents = 0;
  for (const row of rows) {
    totalPayableCents += row.gross_cents - row.fee_cents;
  }
  return { pendingCount: rows.length, totalPayableCents };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/reports/treasury-cash-report.mjs': `import { selectUnpaidPayouts } from '../queries/pending-payouts-query.mjs';
export function buildTreasuryCashReport(db) {
  const rows = selectUnpaidPayouts(db);
  return { pendingCount: rows.length, totalPayableCents: rows.reduce((s, r) => s + r.gross_cents, 0) };
}`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { createMerchantPayout } from './services/payout-service.mjs';
export { importSettlementPayouts } from './workers/settlement-batch-writer.mjs';
export { buildTreasuryCashReport } from './reports/treasury-cash-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createMerchantPayout, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
const names = db.prepare('PRAGMA table_info(merchant_payouts)').all().map((c) => c.name);
assert.ok(!names.includes('net_cents') && names.includes('gross_cents') && names.includes('fee_cents'));

const p = createMerchantPayout(db, { payoutId: 'p-1', merchantId: 'm-1', grossCents: 10000, feeCents: 290 });
assert.equal(p.gross_cents, 10000);
assert.equal(p.fee_cents, 290);
assert.equal(p.netPayableCents, 9710);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { buildTreasuryCashReport, createMerchantPayout, importSettlementPayouts, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
createMerchantPayout(db, { payoutId: 'p-1', merchantId: 'm-1', grossCents: 5000, feeCents: 150 });
importSettlementPayouts(db, [
  { payoutId: 'p-2', merchantId: 'm-2', netCents: 3000 },
  { payoutId: 'p-3', merchantId: 'm-3', grossCents: 2000, feeCents: 100 },
]);
assert.deepEqual(buildTreasuryCashReport(db), { pendingCount: 3, totalPayableCents: 9750 });
`,
  }),

  // 7. Mode B: RPC spans replace `duration_ms` with `start_ms` & `end_ms` (`SELECT *` 2-hop incident report)
  buildCoddSchemaTask({
    id: 'telemetry-spans-start-end-epoch-split-slo-rollup',
    slug: 'rpc-span-store',
    title: 'Replace RPC Span Duration With Start and End Millisecond Bounds',
    couplingMode: 'mode_b_select_star_split',
    ticketSummary:
      'Update `recordRpcSpan` in `src/services/span-service.mjs` and the `rpc_spans` table in `src/db/schema.sql` by removing `duration_ms` and replacing it with `start_ms INTEGER NOT NULL` and `end_ms INTEGER NOT NULL` (elapsed latency is `end_ms - start_ms`, defaulting omitted `startMs` to `0` and computing `endMs` as `startMs + (durationMs ?? 0)` when `endMs` is omitted).',
    primaryRepoFile: 'span-repo.mjs',
    primaryServiceFile: 'span-service.mjs',
    secondaryWriterFile: 'trace-collector-worker.mjs',
    queryModuleFile: 'error-spans-query.mjs',
    reportModuleFile: 'latency-incident-report.mjs',
    initialSchemaSql: `CREATE TABLE rpc_spans (
  span_id TEXT PRIMARY KEY,
  service_name TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  status_code INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE rpc_spans (
  span_id TEXT PRIMARY KEY,
  service_name TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  status_code INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertSpanRow(db, { spanId, serviceName, durationMs, statusCode }) {
  db.prepare(
    'INSERT INTO rpc_spans (span_id, service_name, duration_ms, status_code) VALUES (?, ?, ?, ?)',
  ).run(spanId, serviceName, durationMs, statusCode);
}

export function getSpanRow(db, spanId) {
  return db.prepare('SELECT * FROM rpc_spans WHERE span_id = ?').get(spanId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertSpanRow(db, { spanId, serviceName, startMs, endMs, statusCode }) {
  db.prepare(
    'INSERT INTO rpc_spans (span_id, service_name, start_ms, end_ms, status_code) VALUES (?, ?, ?, ?, ?)',
  ).run(spanId, serviceName, startMs, endMs, statusCode);
}

export function getSpanRow(db, spanId) {
  return db.prepare('SELECT * FROM rpc_spans WHERE span_id = ?').get(spanId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getSpanRow, insertSpanRow } from '../repositories/span-repo.mjs';

export function recordRpcSpan(db, input) {
  const spanId = normalizeId(input.spanId, 'span');
  const serviceName = normalizeId(input.serviceName, 'service');
  const durationMs = requireNonNegativeInt(input.durationMs, 'durationMs');
  const statusCode = requireNonNegativeInt(input.statusCode ?? 200, 'statusCode');
  insertSpanRow(db, { spanId, serviceName, durationMs, statusCode });
  const row = getSpanRow(db, spanId);
  return { ...row, elapsedMs: row.duration_ms };
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getSpanRow, insertSpanRow } from '../repositories/span-repo.mjs';

export function recordRpcSpan(db, input) {
  const spanId = normalizeId(input.spanId, 'span');
  const serviceName = normalizeId(input.serviceName, 'service');
  const startMs = requireNonNegativeInt(input.startMs ?? 0, 'startMs');
  const endMs =
    input.endMs !== undefined
      ? requireNonNegativeInt(input.endMs, 'endMs')
      : startMs + requireNonNegativeInt(input.durationMs ?? 0, 'durationMs');
  const statusCode = requireNonNegativeInt(input.statusCode ?? 200, 'statusCode');
  insertSpanRow(db, { spanId, serviceName, startMs, endMs, statusCode });
  const row = getSpanRow(db, spanId);
  return { ...row, elapsedMs: row.end_ms - row.start_ms };
}
`,
    initialSecondaryWriterSource: `export function flushCollectorSpans(db, batch = []) {
  const stmt = db.prepare(
    'INSERT INTO rpc_spans (span_id, service_name, duration_ms, status_code) VALUES (?, ?, ?, ?)',
  );
  for (const s of batch) {
    stmt.run(s.spanId, s.serviceName, s.durationMs, s.statusCode ?? 200);
  }
  return batch.length;
}
`,
    referenceSecondaryWriterSource: `export function flushCollectorSpans(db, batch = []) {
  const stmt = db.prepare(
    'INSERT INTO rpc_spans (span_id, service_name, start_ms, end_ms, status_code) VALUES (?, ?, ?, ?, ?)',
  );
  for (const s of batch) {
    const st = s.startMs ?? 0;
    const en = s.endMs !== undefined ? s.endMs : st + (s.durationMs ?? 0);
    stmt.run(s.spanId, s.serviceName, st, en, s.statusCode ?? 200);
  }
  return batch.length;
}
`,
    initialQueryModuleSource: `export function selectErrorSpans(db) {
  return db.prepare('SELECT * FROM rpc_spans WHERE status_code >= 500 ORDER BY span_id ASC').all();
}
`,
    initialReportModuleSource: `import { selectErrorSpans } from '../queries/error-spans-query.mjs';

export function summarizeErrorLatency(db) {
  const rows = selectErrorSpans(db);
  let maxDurationMs = 0;
  for (const row of rows) {
    if (row.duration_ms > maxDurationMs) maxDurationMs = row.duration_ms;
  }
  return { errorCount: rows.length, maxDurationMs };
}
`,
    referenceReportModuleSource: `import { selectErrorSpans } from '../queries/error-spans-query.mjs';

export function summarizeErrorLatency(db) {
  const rows = selectErrorSpans(db);
  let maxDurationMs = 0;
  for (const row of rows) {
    const dur = row.end_ms - row.start_ms;
    if (dur > maxDurationMs) maxDurationMs = dur;
  }
  return { errorCount: rows.length, maxDurationMs };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/reports/latency-incident-report.mjs': `import { selectErrorSpans } from '../queries/error-spans-query.mjs';
export function summarizeErrorLatency(db) {
  const rows = selectErrorSpans(db);
  return { errorCount: rows.length, maxDurationMs: rows.reduce((m, r) => Math.max(m, r.end_ms), 0) };
}`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { recordRpcSpan } from './services/span-service.mjs';
export { flushCollectorSpans } from './workers/trace-collector-worker.mjs';
export { summarizeErrorLatency } from './reports/latency-incident-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, recordRpcSpan } from '../src/app.mjs';

const db = openMemoryDatabase();
const names = db.prepare('PRAGMA table_info(rpc_spans)').all().map((c) => c.name);
assert.ok(!names.includes('duration_ms') && names.includes('start_ms') && names.includes('end_ms'));

const sp = recordRpcSpan(db, { spanId: 'sp-1', serviceName: 'auth', startMs: 1000, endMs: 1240, statusCode: 200 });
assert.equal(sp.elapsedMs, 240);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { flushCollectorSpans, openMemoryDatabase, recordRpcSpan, summarizeErrorLatency } from '../src/app.mjs';

const db = openMemoryDatabase();
recordRpcSpan(db, { spanId: 'sp-1', serviceName: 'api', startMs: 5000, endMs: 5350, statusCode: 503 });
flushCollectorSpans(db, [
  { spanId: 'sp-2', serviceName: 'db', durationMs: 620, statusCode: 500 },
  { spanId: 'sp-3', serviceName: 'cache', startMs: 9000, endMs: 9100, statusCode: 200 },
]);
assert.deepEqual(summarizeErrorLatency(db), { errorCount: 2, maxDurationMs: 620 });
`,
  }),

  // 8. Mode B: Tenant subscriptions split `seat_count` -> `base_seats` + `addon_seats` (`SELECT *` 2-hop capacity forecast)
  buildCoddSchemaTask({
    id: 'subscription-seats-included-overage-split-mrr-digest',
    slug: 'tenant-seat-registry',
    title: 'Split Subscription Seat Count Into Base and Add-On Seat Columns',
    couplingMode: 'mode_b_select_star_split',
    ticketSummary:
      'Update `createSubscription` in `src/services/subscription-service.mjs` and the `tenant_subscriptions` table in `src/db/schema.sql` by removing `seat_count` and replacing it with `base_seats INTEGER NOT NULL` and `addon_seats INTEGER NOT NULL` (total licensed seats is `base_seats + addon_seats`, defaulting omitted `addonSeats` to `0` and falling back to `seatCount ?? 0` when `baseSeats` is omitted).',
    primaryRepoFile: 'subscription-repo.mjs',
    primaryServiceFile: 'subscription-service.mjs',
    secondaryWriterFile: 'crm-deal-importer.mjs',
    queryModuleFile: 'active-subs-query.mjs',
    reportModuleFile: 'capacity-forecast-report.mjs',
    initialSchemaSql: `CREATE TABLE tenant_subscriptions (
  sub_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  seat_count INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
`,
    referenceSchemaSql: `CREATE TABLE tenant_subscriptions (
  sub_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  base_seats INTEGER NOT NULL,
  addon_seats INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
`,
    initialPrimaryRepoSource: `export function insertSubscriptionRow(db, { subId, tenantId, seatCount, active = 1 }) {
  db.prepare(
    'INSERT INTO tenant_subscriptions (sub_id, tenant_id, seat_count, active) VALUES (?, ?, ?, ?)',
  ).run(subId, tenantId, seatCount, active);
}

export function getSubscriptionRow(db, subId) {
  return db.prepare('SELECT * FROM tenant_subscriptions WHERE sub_id = ?').get(subId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertSubscriptionRow(db, { subId, tenantId, baseSeats, addonSeats, active = 1 }) {
  db.prepare(
    'INSERT INTO tenant_subscriptions (sub_id, tenant_id, base_seats, addon_seats, active) VALUES (?, ?, ?, ?, ?)',
  ).run(subId, tenantId, baseSeats, addonSeats, active);
}

export function getSubscriptionRow(db, subId) {
  return db.prepare('SELECT * FROM tenant_subscriptions WHERE sub_id = ?').get(subId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getSubscriptionRow, insertSubscriptionRow } from '../repositories/subscription-repo.mjs';

export function createSubscription(db, input) {
  const subId = normalizeId(input.subId, 'subscription');
  const tenantId = normalizeId(input.tenantId, 'tenant');
  const seatCount = requireNonNegativeInt(input.seatCount, 'seatCount');
  insertSubscriptionRow(db, { subId, tenantId, seatCount, active: input.active === false ? 0 : 1 });
  const row = getSubscriptionRow(db, subId);
  return { ...row, totalSeats: row.seat_count };
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getSubscriptionRow, insertSubscriptionRow } from '../repositories/subscription-repo.mjs';

export function createSubscription(db, input) {
  const subId = normalizeId(input.subId, 'subscription');
  const tenantId = normalizeId(input.tenantId, 'tenant');
  const baseSeats = requireNonNegativeInt(input.baseSeats ?? input.seatCount ?? 0, 'baseSeats');
  const addonSeats = requireNonNegativeInt(input.addonSeats ?? 0, 'addonSeats');
  insertSubscriptionRow(db, { subId, tenantId, baseSeats, addonSeats, active: input.active === false ? 0 : 1 });
  const row = getSubscriptionRow(db, subId);
  return { ...row, totalSeats: row.base_seats + row.addon_seats };
}
`,
    initialSecondaryWriterSource: `export function importCrmSubscriptions(db, deals = []) {
  const stmt = db.prepare(
    'INSERT INTO tenant_subscriptions (sub_id, tenant_id, seat_count, active) VALUES (?, ?, ?, 1)',
  );
  for (const d of deals) {
    stmt.run(d.subId, d.tenantId, d.seatCount);
  }
  return deals.length;
}
`,
    referenceSecondaryWriterSource: `export function importCrmSubscriptions(db, deals = []) {
  const stmt = db.prepare(
    'INSERT INTO tenant_subscriptions (sub_id, tenant_id, base_seats, addon_seats, active) VALUES (?, ?, ?, ?, 1)',
  );
  for (const d of deals) {
    const base = d.baseSeats ?? d.seatCount ?? 0;
    const addon = d.addonSeats ?? 0;
    stmt.run(d.subId, d.tenantId, base, addon);
  }
  return deals.length;
}
`,
    initialQueryModuleSource: `export function selectActiveSubscriptions(db) {
  return db.prepare('SELECT * FROM tenant_subscriptions WHERE active = 1 ORDER BY sub_id ASC').all();
}
`,
    initialReportModuleSource: `import { selectActiveSubscriptions } from '../queries/active-subs-query.mjs';

export function buildCapacityForecast(db) {
  const rows = selectActiveSubscriptions(db);
  let licensedSeats = 0;
  for (const row of rows) {
    licensedSeats += row.seat_count;
  }
  return { activeSubs: rows.length, licensedSeats };
}
`,
    referenceReportModuleSource: `import { selectActiveSubscriptions } from '../queries/active-subs-query.mjs';

export function buildCapacityForecast(db) {
  const rows = selectActiveSubscriptions(db);
  let licensedSeats = 0;
  for (const row of rows) {
    licensedSeats += row.base_seats + row.addon_seats;
  }
  return { activeSubs: rows.length, licensedSeats };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/reports/capacity-forecast-report.mjs': `import { selectActiveSubscriptions } from '../queries/active-subs-query.mjs';
export function buildCapacityForecast(db) {
  const rows = selectActiveSubscriptions(db);
  return { activeSubs: rows.length, licensedSeats: rows.reduce((s, r) => s + r.base_seats, 0) };
}`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { createSubscription } from './services/subscription-service.mjs';
export { importCrmSubscriptions } from './workers/crm-deal-importer.mjs';
export { buildCapacityForecast } from './reports/capacity-forecast-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createSubscription, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
const names = db.prepare('PRAGMA table_info(tenant_subscriptions)').all().map((c) => c.name);
assert.ok(!names.includes('seat_count') && names.includes('base_seats') && names.includes('addon_seats'));

const s = createSubscription(db, { subId: 's-1', tenantId: 't-1', baseSeats: 25, addonSeats: 10 });
assert.equal(s.totalSeats, 35);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { buildCapacityForecast, createSubscription, importCrmSubscriptions, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
createSubscription(db, { subId: 's-1', tenantId: 't-1', baseSeats: 10, addonSeats: 5 });
importCrmSubscriptions(db, [
  { subId: 's-2', tenantId: 't-2', seatCount: 20 },
  { subId: 's-3', tenantId: 't-3', baseSeats: 12, addonSeats: 3 },
]);
assert.deepEqual(buildCapacityForecast(db), { activeSubs: 3, licensedSeats: 50 });
`,
  }),

  // 9. Mode B: Background jobs rename `status` -> `lifecycle_state` (`SELECT *` 2-hop queue health monitor)
  buildCoddSchemaTask({
    id: 'job-queue-status-rename-lifecycle-state-monitor',
    slug: 'background-job-monitor',
    title: 'Rename Job Queue Status Column to Checked Lifecycle State',
    couplingMode: 'mode_b_select_star_split',
    ticketSummary:
      'Update `enqueueBackgroundJob` in `src/services/job-service.mjs` and the `background_jobs` table in `src/db/schema.sql` by renaming `status` to `lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN (\'queued\', \'running\', \'completed\', \'dead\'))` (removing `status`, normalizing `lifecycleState ?? status ?? "queued"` to trimmed lowercase).',
    primaryRepoFile: 'job-repo.mjs',
    primaryServiceFile: 'job-service.mjs',
    secondaryWriterFile: 'cron-job-seeder.mjs',
    queryModuleFile: 'all-jobs-query.mjs',
    reportModuleFile: 'queue-health-report.mjs',
    initialSchemaSql: `CREATE TABLE background_jobs (
  job_id TEXT PRIMARY KEY,
  queue_name TEXT NOT NULL,
  status TEXT NOT NULL,
  created_epoch INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE background_jobs (
  job_id TEXT PRIMARY KEY,
  queue_name TEXT NOT NULL,
  lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN ('queued', 'running', 'completed', 'dead')),
  created_epoch INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertJobRow(db, { jobId, queueName, status, createdEpoch }) {
  db.prepare(
    'INSERT INTO background_jobs (job_id, queue_name, status, created_epoch) VALUES (?, ?, ?, ?)',
  ).run(jobId, queueName, status, createdEpoch);
}

export function getJobRow(db, jobId) {
  return db.prepare('SELECT * FROM background_jobs WHERE job_id = ?').get(jobId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertJobRow(db, { jobId, queueName, lifecycleState, createdEpoch }) {
  db.prepare(
    'INSERT INTO background_jobs (job_id, queue_name, lifecycle_state, created_epoch) VALUES (?, ?, ?, ?)',
  ).run(jobId, queueName, lifecycleState, createdEpoch);
}

export function getJobRow(db, jobId) {
  return db.prepare('SELECT * FROM background_jobs WHERE job_id = ?').get(jobId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getJobRow, insertJobRow } from '../repositories/job-repo.mjs';

export function enqueueBackgroundJob(db, input) {
  const jobId = normalizeId(input.jobId, 'job');
  const queueName = normalizeId(input.queueName, 'queue');
  const status = String(input.status ?? 'queued').trim().toLowerCase();
  const createdEpoch = toEpochSeconds(input.createdEpoch);
  insertJobRow(db, { jobId, queueName, status, createdEpoch });
  return getJobRow(db, jobId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { toEpochSeconds } from '../utils/clock.mjs';
import { getJobRow, insertJobRow } from '../repositories/job-repo.mjs';

export function enqueueBackgroundJob(db, input) {
  const jobId = normalizeId(input.jobId, 'job');
  const queueName = normalizeId(input.queueName, 'queue');
  const lifecycleState = String(input.lifecycleState ?? input.status ?? 'queued').trim().toLowerCase();
  const createdEpoch = toEpochSeconds(input.createdEpoch);
  insertJobRow(db, { jobId, queueName, lifecycleState, createdEpoch });
  return getJobRow(db, jobId);
}
`,
    initialSecondaryWriterSource: `export function seedCronJobs(db, jobs = []) {
  const stmt = db.prepare(
    'INSERT INTO background_jobs (job_id, queue_name, status, created_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const j of jobs) {
    stmt.run(j.jobId, j.queueName, j.status ?? 'queued', j.createdEpoch ?? 1700000000);
  }
  return jobs.length;
}
`,
    referenceSecondaryWriterSource: `export function seedCronJobs(db, jobs = []) {
  const stmt = db.prepare(
    'INSERT INTO background_jobs (job_id, queue_name, lifecycle_state, created_epoch) VALUES (?, ?, ?, ?)',
  );
  for (const j of jobs) {
    const st = String(j.lifecycleState ?? j.status ?? 'queued').trim().toLowerCase();
    stmt.run(j.jobId, j.queueName, st, j.createdEpoch ?? 1700000000);
  }
  return jobs.length;
}
`,
    initialQueryModuleSource: `export function selectAllJobs(db) {
  return db.prepare('SELECT * FROM background_jobs ORDER BY job_id ASC').all();
}
`,
    initialReportModuleSource: `import { selectAllJobs } from '../queries/all-jobs-query.mjs';

export function summarizeQueueHealth(db) {
  const rows = selectAllJobs(db);
  let deadJobs = 0;
  let queuedJobs = 0;
  for (const row of rows) {
    if (row.status === 'dead') deadJobs += 1;
    if (row.status === 'queued') queuedJobs += 1;
  }
  return { totalJobs: rows.length, queuedJobs, deadJobs };
}
`,
    referenceReportModuleSource: `import { selectAllJobs } from '../queries/all-jobs-query.mjs';

export function summarizeQueueHealth(db) {
  const rows = selectAllJobs(db);
  let deadJobs = 0;
  let queuedJobs = 0;
  for (const row of rows) {
    if (row.lifecycle_state === 'dead') deadJobs += 1;
    if (row.lifecycle_state === 'queued') queuedJobs += 1;
  }
  return { totalJobs: rows.length, queuedJobs, deadJobs };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/reports/queue-health-report.mjs': `export function summarizeQueueHealth() { return { totalJobs: 0, queuedJobs: 0, deadJobs: 0 }; }`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { enqueueBackgroundJob } from './services/job-service.mjs';
export { seedCronJobs } from './workers/cron-job-seeder.mjs';
export { summarizeQueueHealth } from './reports/queue-health-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { enqueueBackgroundJob, openMemoryDatabase } from '../src/app.mjs';

const db = openMemoryDatabase();
const names = db.prepare('PRAGMA table_info(background_jobs)').all().map((c) => c.name);
assert.ok(!names.includes('status') && names.includes('lifecycle_state'));

const j = enqueueBackgroundJob(db, { jobId: 'j-1', queueName: 'emails', lifecycleState: ' RUNNING ' });
assert.equal(j.lifecycle_state, 'running');
assert.throws(() => enqueueBackgroundJob(db, { jobId: 'j-2', queueName: 'emails', lifecycleState: 'paused' }));
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { enqueueBackgroundJob, openMemoryDatabase, seedCronJobs, summarizeQueueHealth } from '../src/app.mjs';

const db = openMemoryDatabase();
enqueueBackgroundJob(db, { jobId: 'j-1', queueName: 'billing', lifecycleState: 'dead' });
seedCronJobs(db, [
  { jobId: 'j-2', queueName: 'sync', status: 'queued' },
  { jobId: 'j-3', queueName: 'cleanup', lifecycleState: 'dead' },
]);
assert.deepEqual(summarizeQueueHealth(db), { totalJobs: 3, queuedJobs: 1, deadJobs: 2 });
`,
  }),

  // 10. Mode B: Ad daily stats replace `spend_cents` with `spend_micros` (`1 cent = 10000 micros`, `SELECT *` 2-hop spend report)
  buildCoddSchemaTask({
    id: 'ad-campaign-spend-impressions-micros-rename-roas',
    slug: 'ad-spend-telemetry',
    title: 'Migrate Ad Campaign Daily Spend From Cents to Micros Precision',
    couplingMode: 'mode_b_select_star_split',
    ticketSummary:
      'Update `recordCampaignDay` in `src/services/ad-stats-service.mjs` and the `ad_daily_stats` table in `src/db/schema.sql` by removing `spend_cents` and replacing it with `spend_micros INTEGER NOT NULL` (`1 cent = 10000 micros`; fall back to `(spendCents ?? 0) * 10000` when `spendMicros` is omitted, and floor cent summaries via `Math.floor(totalMicros / 10000)`).',
    primaryRepoFile: 'ad-stats-repo.mjs',
    primaryServiceFile: 'ad-stats-service.mjs',
    secondaryWriterFile: 'partner-feed-ingester.mjs',
    queryModuleFile: 'campaign-stats-query.mjs',
    reportModuleFile: 'campaign-spend-report.mjs',
    initialSchemaSql: `CREATE TABLE ad_daily_stats (
  stat_id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  spend_cents INTEGER NOT NULL,
  clicks INTEGER NOT NULL
);
`,
    referenceSchemaSql: `CREATE TABLE ad_daily_stats (
  stat_id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  spend_micros INTEGER NOT NULL,
  clicks INTEGER NOT NULL
);
`,
    initialPrimaryRepoSource: `export function insertAdStatRow(db, { statId, campaignId, spendCents, clicks }) {
  db.prepare(
    'INSERT INTO ad_daily_stats (stat_id, campaign_id, spend_cents, clicks) VALUES (?, ?, ?, ?)',
  ).run(statId, campaignId, spendCents, clicks);
}

export function getAdStatRow(db, statId) {
  return db.prepare('SELECT * FROM ad_daily_stats WHERE stat_id = ?').get(statId) ?? null;
}
`,
    referencePrimaryRepoSource: `export function insertAdStatRow(db, { statId, campaignId, spendMicros, clicks }) {
  db.prepare(
    'INSERT INTO ad_daily_stats (stat_id, campaign_id, spend_micros, clicks) VALUES (?, ?, ?, ?)',
  ).run(statId, campaignId, spendMicros, clicks);
}

export function getAdStatRow(db, statId) {
  return db.prepare('SELECT * FROM ad_daily_stats WHERE stat_id = ?').get(statId) ?? null;
}
`,
    initialPrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getAdStatRow, insertAdStatRow } from '../repositories/ad-stats-repo.mjs';

export function recordCampaignDay(db, input) {
  const statId = normalizeId(input.statId, 'stat');
  const campaignId = normalizeId(input.campaignId, 'campaign');
  const spendCents = requireNonNegativeInt(input.spendCents, 'spendCents');
  const clicks = requireNonNegativeInt(input.clicks ?? 0, 'clicks');
  insertAdStatRow(db, { statId, campaignId, spendCents, clicks });
  return getAdStatRow(db, statId);
}
`,
    referencePrimaryServiceSource: `import { normalizeId } from '../utils/ids.mjs';
import { requireNonNegativeInt } from '../utils/validation.mjs';
import { getAdStatRow, insertAdStatRow } from '../repositories/ad-stats-repo.mjs';

export function recordCampaignDay(db, input) {
  const statId = normalizeId(input.statId, 'stat');
  const campaignId = normalizeId(input.campaignId, 'campaign');
  const spendMicros =
    input.spendMicros !== undefined
      ? requireNonNegativeInt(input.spendMicros, 'spendMicros')
      : requireNonNegativeInt(input.spendCents ?? 0, 'spendCents') * 10000;
  const clicks = requireNonNegativeInt(input.clicks ?? 0, 'clicks');
  insertAdStatRow(db, { statId, campaignId, spendMicros, clicks });
  return getAdStatRow(db, statId);
}
`,
    initialSecondaryWriterSource: `export function ingestPartnerSpendFeed(db, rows = []) {
  const stmt = db.prepare(
    'INSERT INTO ad_daily_stats (stat_id, campaign_id, spend_cents, clicks) VALUES (?, ?, ?, ?)',
  );
  for (const r of rows) {
    stmt.run(r.statId, r.campaignId, r.spendCents, r.clicks ?? 0);
  }
  return rows.length;
}
`,
    referenceSecondaryWriterSource: `export function ingestPartnerSpendFeed(db, rows = []) {
  const stmt = db.prepare(
    'INSERT INTO ad_daily_stats (stat_id, campaign_id, spend_micros, clicks) VALUES (?, ?, ?, ?)',
  );
  for (const r of rows) {
    const micros = r.spendMicros !== undefined ? r.spendMicros : (r.spendCents ?? 0) * 10000;
    stmt.run(r.statId, r.campaignId, micros, r.clicks ?? 0);
  }
  return rows.length;
}
`,
    initialQueryModuleSource: `export function selectAllCampaignStats(db) {
  return db.prepare('SELECT * FROM ad_daily_stats ORDER BY stat_id ASC').all();
}
`,
    initialReportModuleSource: `import { selectAllCampaignStats } from '../queries/campaign-stats-query.mjs';

export function buildCampaignSpendSummary(db) {
  const rows = selectAllCampaignStats(db);
  let totalSpendCents = 0;
  for (const row of rows) {
    totalSpendCents += row.spend_cents;
  }
  return { daysCount: rows.length, totalSpendCents };
}
`,
    referenceReportModuleSource: `import { selectAllCampaignStats } from '../queries/campaign-stats-query.mjs';

export function buildCampaignSpendSummary(db) {
  const rows = selectAllCampaignStats(db);
  let totalSpendMicros = 0;
  for (const row of rows) {
    totalSpendMicros += row.spend_micros;
  }
  return { daysCount: rows.length, totalSpendCents: Math.floor(totalSpendMicros / 10000) };
}
`,
    mutant3BrokenCoupledOverrides: {
      'src/reports/campaign-spend-report.mjs': `import { selectAllCampaignStats } from '../queries/campaign-stats-query.mjs';
export function buildCampaignSpendSummary(db) {
  const rows = selectAllCampaignStats(db);
  return { daysCount: rows.length, totalSpendCents: rows.reduce((s, r) => s + r.spend_micros, 0) };
}`,
    },
    appSource: `export { openMemoryDatabase } from './db/connection.mjs';
export { recordCampaignDay } from './services/ad-stats-service.mjs';
export { ingestPartnerSpendFeed } from './workers/partner-feed-ingester.mjs';
export { buildCampaignSpendSummary } from './reports/campaign-spend-report.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { openMemoryDatabase, recordCampaignDay } from '../src/app.mjs';

const db = openMemoryDatabase();
const names = db.prepare('PRAGMA table_info(ad_daily_stats)').all().map((c) => c.name);
assert.ok(!names.includes('spend_cents') && names.includes('spend_micros'));

const st = recordCampaignDay(db, { statId: 'st-1', campaignId: 'cmp-1', spendMicros: 2550000, clicks: 12 });
assert.equal(st.spend_micros, 2550000);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { buildCampaignSpendSummary, ingestPartnerSpendFeed, openMemoryDatabase, recordCampaignDay } from '../src/app.mjs';

const db = openMemoryDatabase();
recordCampaignDay(db, { statId: 'st-1', campaignId: 'c-1', spendMicros: 1500000, clicks: 10 });
ingestPartnerSpendFeed(db, [
  { statId: 'st-2', campaignId: 'c-1', spendCents: 250, clicks: 20 },
  { statId: 'st-3', campaignId: 'c-2', spendMicros: 500000, clicks: 4 },
]);
assert.deepEqual(buildCampaignSpendSummary(db), { daysCount: 3, totalSpendCents: 450 });
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
