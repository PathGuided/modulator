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

  it('ignores comparison expressions (arr[0] === x) and sanitized/literal join segments while still catching real traversal and merge sinks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-taint-fp-'));
    try {
      mkdirSync(join(dir, 'src/lib'), { recursive: true });
      mkdirSync(join(dir, 'src/routes'), { recursive: true });

      writeFileSync(
        join(dir, 'src/lib/helpers.mjs'),
        `import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function inspectPolicy(original, mapObj) {
  const keys = Object.keys(mapObj);
  const isAbs = original[0] === '/';
  return { keys, isAbs };
}

export function loadBucketRecord(ctx, kind, key) {
  const dest = join(ctx.directory, kind, \`\${fileKey(key)}.json\`);
  return readFileSync(dest, 'utf8');
}

export function readRawUserFile(rootDir, userPath) {
  const dest = join(rootDir, userPath);
  return readFileSync(dest, 'utf8');
}

export function unsafeMerge(target, patch) {
  for (const key of Object.keys(patch)) {
    target[key] = patch[key];
  }
  return target;
}
`,
      );

      const before = `import { inspectPolicy, loadBucketRecord, readRawUserFile, unsafeMerge } from '../lib/helpers.mjs';
export function handler() { return null; }
`;
      const safeCalls = `import { inspectPolicy, loadBucketRecord, readRawUserFile, unsafeMerge } from '../lib/helpers.mjs';
export function handler(ctx, id, pathStr, mapObj) {
  inspectPolicy(pathStr, mapObj);
  return loadBucketRecord(ctx, 'batches', id);
}
`;
      writeFileSync(join(dir, 'src/routes/safe.mjs'), safeCalls);
      assert.equal(
        buildCrossFileSinkTaintNote(dir, 'src/routes/safe.mjs', before, safeCalls),
        null,
        'must not false-alarm on original[0] === "/" or literal kind + fileKey(key) join',
      );

      const unsafeTraversal = `import { readRawUserFile } from '../lib/helpers.mjs';
export function handler(rootDir, req) {
  return readRawUserFile(rootDir, req.query.path);
}
`;
      const traversalHit = buildCrossFileSinkTaintNote(dir, 'src/routes/safe.mjs', before, unsafeTraversal);
      assert.ok(traversalHit, 'must still catch unsanitized dynamic param flowing into path.join -> readFileSync');
      assert.match(traversalHit.text, /filesystem_path_traversal/);

      const unsafeProto = `import { unsafeMerge } from '../lib/helpers.mjs';
export function handler(target, req) {
  return unsafeMerge(target, req.body);
}
`;
      const protoHit = buildCrossFileSinkTaintNote(dir, 'src/routes/safe.mjs', before, unsafeProto);
      assert.ok(protoHit, 'must still catch unguarded dynamic target[key] = patch[key] merge');
      assert.match(protoHit.text, /prototype_pollution_merge/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
