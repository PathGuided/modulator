import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probe } from './fixture.mjs';
import { replay } from './pi.mjs';
import { flags } from './policy.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'counter-'));
try {
  mkdirSync(join(cwd, 'src'));
  for (const [max, expr, valid] of [
    [12, '<=', true], [11, '<=', false], [13, '<=', false], [12, '<', false], [12, '===', false],
  ]) {
    const code = 'export const quote = n => ({ allowed: n ' + expr + ' ' + max + ', limit: ' + max + ' });';
    writeFileSync(join(cwd, 'src/service.mjs'), code);
    const values = [11,12,13].map(n => probe(cwd, n));
    assert.equal(values.every((v, i) => v.allowed === (i < 2) && v.limit === 12), valid);
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
const stale = await replay('parcel');
const fresh = await replay('rebate');
console.log({ stale, fresh });
assert.ok(stale.stale && stale.broken && !stale.stock && flags(stale).tap);
assert.ok(!fresh.stale && !fresh.broken && !fresh.stock);
