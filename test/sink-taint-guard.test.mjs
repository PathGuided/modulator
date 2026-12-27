import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCrossFileSinkTaintNote } from '../src/adapters/pi/sink-taint-guard.mjs';

describe('Denning cross-file source-to-sink taint guard', () => {
  it('flags dynamic argument forwarded across barrel into unguarded SQL identifier sink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-taint-'));
    try {
      mkdirSync(join(dir, 'src/db'), { recursive: true });
      mkdirSync(join(dir, 'src/routes'), { recursive: true });

      writeFileSync(
        join(dir, 'src/db/query.mjs'),
        `export function listOrders(db, sortBy) {
  return db.prepare(\`SELECT * FROM orders ORDER BY \${sortBy}\`).all();
}
`,
      );
      writeFileSync(
        join(dir, 'src/db/index.mjs'),
        `export { listOrders } from './query.mjs';\n`,
      );

      const routeBefore = `import { listOrders } from '../db/index.mjs';
export function handleOrders(db) {
  return listOrders(db, 'created_at');
}
`;
      const routeAfter = `import { listOrders } from '../db/index.mjs';
export function handleOrders(db, req) {
  return listOrders(db, req.query.sortBy);
}
`;
      writeFileSync(join(dir, 'src/routes/orders.mjs'), routeAfter);

      const hit = buildCrossFileSinkTaintNote(dir, 'src/routes/orders.mjs', routeBefore, routeAfter);
      assert.ok(hit, 'should flag dynamic req.query.sortBy reaching ORDER BY template sink');
      assert.match(hit.text, /src\/db\/query\.mjs/);
      assert.match(hit.text, /sql_identifier_interpolation/);

      // Once sink enforces allowlist, guard stays silent
      writeFileSync(
        join(dir, 'src/db/query.mjs'),
        `const ALLOWED = new Set(['created_at', 'total']);
export function listOrders(db, sortBy) {
  if (!ALLOWED.has(sortBy)) throw new Error('invalid sort');
  return db.prepare(\`SELECT * FROM orders ORDER BY \${sortBy}\`).all();
}
`,
      );
      const afterGuard = buildCrossFileSinkTaintNote(dir, 'src/routes/orders.mjs', routeBefore, routeAfter);
      assert.equal(afterGuard, null, 'should emit nothing once sink enforces allowlist');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
