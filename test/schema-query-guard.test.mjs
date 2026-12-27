import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSchemaQueryCouplingNote } from '../src/adapters/pi/schema-query-guard.mjs';

describe('Codd SQL schema-query coupling guard', () => {
  it('flags unupdated INSERT writers and 2-hop SELECT * downstream projections across table constants', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-schema-query-'));
    try {
      mkdirSync(join(dir, 'src/db'), { recursive: true });
      mkdirSync(join(dir, 'src/repos'), { recursive: true });
      mkdirSync(join(dir, 'src/services'), { recursive: true });

      writeFileSync(
        join(dir, 'src/db/tables.mjs'),
        `export const TABLES = Object.freeze({ SHIPMENTS: 'shipments' });\n`,
      );

      const schemaBefore = `export const SCHEMA_SQL = \`
CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  carrier TEXT NOT NULL,
  weight_grams INTEGER NOT NULL
);
\`;
`;
      const schemaAfter = `export const SCHEMA_SQL = \`
CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  carrier TEXT NOT NULL,
  net_weight_grams INTEGER NOT NULL,
  origin_hub TEXT NOT NULL
);
\`;
`;
      writeFileSync(join(dir, 'src/db/schema.mjs'), schemaAfter);

      // INSERT writer using interpolated table constant omitting origin_hub and writing removed weight_grams
      writeFileSync(
        join(dir, 'src/repos/write-shipment.mjs'),
        `import { TABLES } from '../db/tables.mjs';
export function insertShipment(db, s) {
  db.prepare(\`INSERT INTO \${TABLES.SHIPMENTS} (carrier, weight_grams) VALUES (?, ?)\`).run(s.carrier, s.weight);
}
`,
      );

      // 2-hop SELECT * query + downstream projector reading removed weight_grams
      writeFileSync(
        join(dir, 'src/repos/read-shipment.mjs'),
        `export function getShipment(db, id) {
  return db.prepare('SELECT * FROM shipments WHERE id = ?').get(id);
}
`,
      );
      writeFileSync(
        join(dir, 'src/services/manifest.mjs'),
        `import { getShipment } from '../repos/read-shipment.mjs';
export function formatLabel(db, id) {
  const row = getShipment(db, id);
  return \`\${row.carrier}: \${row.weight_grams}g\`;
}
`,
      );

      const hit = buildSchemaQueryCouplingNote(dir, 'src/db/schema.mjs', schemaBefore, schemaAfter);
      assert.ok(hit, 'should flag coupled INSERT and SELECT * downstream projector');
      assert.match(hit.text, /src\/repos\/write-shipment\.mjs:L3/);
      assert.match(hit.text, /omits required NOT NULL column\(s\) \[net_weight_grams, origin_hub\]|origin_hub/);
      assert.match(hit.text, /writes removed column\(s\) \[weight_grams\]/);
      assert.match(hit.text, /src\/services\/manifest\.mjs:L4/);

      // Non-DDL edit returns null immediately
      const nonDdl = buildSchemaQueryCouplingNote(dir, 'src/db/tables.mjs', 'const a = 1;', 'const a = 2;');
      assert.equal(nonDdl, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
