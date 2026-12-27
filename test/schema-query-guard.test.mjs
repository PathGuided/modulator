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

  it('flags stale SQL in non-JavaScript source files with path and line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-schema-query-lang-'));
    try {
      mkdirSync(join(dir, 'app'), { recursive: true });
      mkdirSync(join(dir, 'internal/store'), { recursive: true });
      const schemaBefore = `CREATE TABLE shipments (id INTEGER PRIMARY KEY, weight_grams INTEGER NOT NULL);\n`;
      const schemaAfter = `CREATE TABLE shipments (id INTEGER PRIMARY KEY, origin_hub TEXT NOT NULL);\n`;
      writeFileSync(
        join(dir, 'app/store.py'),
        `def insert(cur, s):\n    cur.execute("INSERT INTO shipments (weight_grams) VALUES (?)", (s,))\n`,
      );
      writeFileSync(
        join(dir, 'internal/store/store.go'),
        `package store\n\nfunc Insert(db *sql.DB) {\n\tdb.Exec("INSERT INTO shipments (weight_grams) VALUES (?)")\n}\n`,
      );
      const hit = buildSchemaQueryCouplingNote(dir, 'db/schema.sql', schemaBefore, schemaAfter);
      assert.ok(hit, 'should flag stale INSERT statements');
      assert.match(hit.text, /app\/store\.py:L2: .*writes removed column\(s\) \[weight_grams\]/);
      assert.match(hit.text, /internal\/store\/store\.go:L4: .*writes removed column\(s\) \[weight_grams\]/);

      rmSync(join(dir, 'app/store.py'));
      rmSync(join(dir, 'internal'), { recursive: true });
      writeFileSync(join(dir, 'app/store.lua'), `local function insert(db)\n  -- Use an explicit column list.\n  db:query([[INSERT INTO shipments\n    (weight_grams) VALUES (1)]])\nend\n`);
      writeFileSync(join(dir, 'app/Store.ps1'), `Invoke-Sqlcmd "INSERT INTO shipments (weight_grams) VALUES (1)"\n`);
      const scripts = buildSchemaQueryCouplingNote(dir, 'db/schema.sql', schemaBefore, schemaAfter);
      assert.match(scripts.text, /app\/store\.lua:L3: .*writes removed column\(s\) \[weight_grams\]/);
      assert.match(scripts.text, /app\/Store\.ps1:L1: .*writes removed column\(s\) \[weight_grams\]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not flag test files, migrations, or commented removed columns in non-JavaScript files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-schema-query-skip-'));
    try {
      const schemaBefore = `CREATE TABLE shipments (id INTEGER PRIMARY KEY, weight_grams INTEGER NOT NULL);\n`;
      const schemaAfter = `CREATE TABLE shipments (id INTEGER PRIMARY KEY, origin_hub TEXT NOT NULL);\n`;
      const staleInsert = `INSERT INTO shipments (weight_grams) VALUES (?)`;
      const cases = [
        ['internal/store/store_test.go', `package store\nvar q = "${staleInsert}"\n`],
        ['app/test_store.py', `q = "${staleInsert}"\n`],
        ['db/migrations/0001_add_weight.py', `q = "${staleInsert}"\n`],
        ['db/migrate/0002_add_weight.sh', `sqlite3 db "${staleInsert}"\n`],
        // The same column name on a different table, in a file that also uses the changed table.
        ['app/crates.go', `package app\nvar a = "SELECT weight_grams FROM crates"\n${'\n'.repeat(20)}var b = "SELECT id FROM shipments"\n`],
        ['app/words.py', `from shipments import weight_grams\n${'\n'.repeat(20)}q = "SELECT id FROM shipments"\n`],
        ['app/comment.py', `q = "SELECT id FROM shipments"\n# legacy: SELECT weight_grams FROM shipments\n`],
        ['app/comment.lua', `-- ${staleInsert}\nlocal q = "SELECT id FROM shipments"\n`],
        ['app/Comment.ps1', `# ${staleInsert}\n$q = "SELECT id FROM shipments"\n`],
        ['app/commented-select.lua', '-- SELECT * FROM shipments\nlocal weight = crate.weight_grams\nlocal q = "SELECT id FROM crates"\n'],
        ['app/CommentedUpdate.psm1', '# UPDATE shipments SET id = 2\n$weight_grams = 100\n$q = "SELECT id FROM crates"\n'],
      ];
      for (const [rel, body] of cases) {
        mkdirSync(join(dir, rel, '..'), { recursive: true });
        writeFileSync(join(dir, rel), body);
      }
      const hit = buildSchemaQueryCouplingNote(dir, 'db/schema.sql', schemaBefore, schemaAfter);
      assert.equal(hit, null, hit?.text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
