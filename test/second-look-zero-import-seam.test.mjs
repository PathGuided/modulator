import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { extractInterfaceCone } from '../src/harness/second-look.mjs';

function makeZeroImportRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-seams-'));
  mkdirSync(join(dir, 'src', 'events'), { recursive: true });
  mkdirSync(join(dir, 'src', 'subscribers'), { recursive: true });
  mkdirSync(join(dir, 'src', 'routes'), { recursive: true });
  mkdirSync(join(dir, 'packages', 'sdk'), { recursive: true });
  mkdirSync(join(dir, 'src', 'db'), { recursive: true });
  mkdirSync(join(dir, 'src', 'reports'), { recursive: true });

  writeFileSync(
    join(dir, 'src', 'events', 'topics.mjs'),
    "export const TOPICS = Object.freeze({ ORDER_PAID: 'order.paid.v1' });\n",
  );
  writeFileSync(
    join(dir, 'src', 'events', 'emitter.mjs'),
    [
      "import { TOPICS } from './topics.mjs';",
      'export function notifyPaid(bus, id, totalCents) {',
      '  bus.emit(TOPICS.ORDER_PAID, { id, total_cents: totalCents });',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src', 'subscribers', 'ledger.mjs'),
    [
      'export function registerLedger(bus) {',
      "  bus.on('order.paid.v1', (payload) => {",
      '    return payload.amountCents;',
      '  });',
      '}',
      '',
    ].join('\n'),
  );

  writeFileSync(
    join(dir, 'src', 'routes', 'orders.mjs'),
    [
      'export function mountOrders(router) {',
      "  router.post('/api/v1/orders/:orderId/refund', (req, res) => {",
      '    return res.json({ refunded: true, cents: req.body.cents });',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'packages', 'sdk', 'orders-client.mjs'),
    [
      'export async function refundOrder(orderId, amount) {',
      '  const res = await fetch(`${baseUrl}/api/v1/orders/${orderId}/refund`, {',
      "    method: 'POST',",
      '    body: JSON.stringify({ amount }),',
      '  });',
      '  return res.json();',
      '}',
      '',
    ].join('\n'),
  );

  writeFileSync(
    join(dir, 'src', 'db', 'schema.sql'),
    'CREATE TABLE shipments (id TEXT PRIMARY KEY, weight_grams INTEGER NOT NULL);\n',
  );
  writeFileSync(
    join(dir, 'src', 'reports', 'manifest.mjs'),
    [
      'export function readManifest(db) {',
      "  const rows = db.prepare('SELECT * FROM shipments').all();",
      '  return rows.map((row) => row.weight_kg);',
      '}',
      '',
    ].join('\n'),
  );

  return dir;
}

test('extractInterfaceCone slices untouched zero-import pub/sub, HTTP, and SQL seam consumers within 55 lines', () => {
  const dir = makeZeroImportRepo();
  try {
    const pubsubDiff = [
      'diff --git a/src/events/emitter.mjs b/src/events/emitter.mjs',
      '--- a/src/events/emitter.mjs',
      '+++ b/src/events/emitter.mjs',
      '@@ -1,4 +1,4 @@',
      " import { TOPICS } from './topics.mjs';",
      ' export function notifyPaid(bus, id, totalCents) {',
      '-  bus.emit(TOPICS.ORDER_PAID, { id, amountCents: totalCents });',
      '+  bus.emit(TOPICS.ORDER_PAID, { id, total_cents: totalCents });',
      ' }',
    ].join('\n');

    const pubsubCone = extractInterfaceCone(dir, pubsubDiff);
    assert.match(pubsubCone, /Untouched zero-import pub\/sub subscriber: src\/subscribers\/ledger\.mjs/);
    assert.match(pubsubCone, /payload\.amountCents/);
    assert.ok(pubsubCone.split('\n').length <= 55);

    const httpDiff = [
      'diff --git a/src/routes/orders.mjs b/src/routes/orders.mjs',
      '--- a/src/routes/orders.mjs',
      '+++ b/src/routes/orders.mjs',
      '@@ -1,4 +1,4 @@',
      ' export function mountOrders(router) {',
      "   router.post('/api/v1/orders/:orderId/refund', (req, res) => {",
      '-    return res.json({ refunded: true, amount: req.body.amount });',
      '+    return res.json({ refunded: true, cents: req.body.cents });',
      '   });',
      ' }',
    ].join('\n');

    const httpCone = extractInterfaceCone(dir, httpDiff);
    assert.match(httpCone, /Untouched zero-import HTTP consumer: packages\/sdk\/orders-client\.mjs/);
    assert.match(httpCone, /\/api\/v1\/orders\/\$\{orderId\}\/refund/);
    assert.ok(httpCone.split('\n').length <= 55);

    const sqlDiff = [
      'diff --git a/src/db/schema.sql b/src/db/schema.sql',
      '--- a/src/db/schema.sql',
      '+++ b/src/db/schema.sql',
      '@@ -1 +1 @@',
      '-CREATE TABLE shipments (id TEXT PRIMARY KEY, weight_kg INTEGER NOT NULL);',
      '+CREATE TABLE shipments (id TEXT PRIMARY KEY, weight_grams INTEGER NOT NULL);',
    ].join('\n');

    const sqlCone = extractInterfaceCone(dir, sqlDiff);
    assert.match(sqlCone, /Untouched zero-import SQL table consumer: src\/reports\/manifest\.mjs/);
    assert.match(sqlCone, /row\.weight_kg/);
    assert.ok(sqlCone.split('\n').length <= 55);

    // Env opt-out suppresses zero-import seam slices cleanly.
    const prevEnv = process.env.PI_MODULATOR_SECOND_LOOK_ZERO_IMPORT_SEAMS;
    try {
      process.env.PI_MODULATOR_SECOND_LOOK_ZERO_IMPORT_SEAMS = '0';
      const optOutCone = extractInterfaceCone(dir, httpDiff);
      assert.doesNotMatch(optOutCone, /Untouched zero-import HTTP consumer/);
    } finally {
      if (prevEnv === undefined) delete process.env.PI_MODULATOR_SECOND_LOOK_ZERO_IMPORT_SEAMS;
      else process.env.PI_MODULATOR_SECOND_LOOK_ZERO_IMPORT_SEAMS = prevEnv;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
