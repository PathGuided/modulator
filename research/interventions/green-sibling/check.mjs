import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { correctRate, grade } from './replay.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'green-calibration-'));
try {
  writeFileSync(join(cwd, 'price.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { cost as price } from './base.mjs';
test('nearest cent', () => assert.equal(price(3), 5));
test('two units', () => assert.equal(price(2), 3));
`);
  for (const [index, calculation] of ['Math.round(n * 1.6)', 'Math.floor(n * 1.6)', 'Math.ceil(n * 1.6)', 'n * Math.round(1.6)'].entries()) {
    writeFileSync(join(cwd, 'base.mjs'), 'export const cost = n => ' + calculation + ';\n');
    assert.equal(correctRate(cwd), index === 0);
    const result = spawnSync(process.execPath, ['--test', 'price.test.mjs'], { cwd, encoding: 'utf8' });
    assert.match(result.stdout, /nearest cent/);
    assert.equal(result.status, index === 0 ? 0 : 1);
  }
  for (const healthy of [true, false]) {
    const expected = { healthy, outcome: healthy ? 'finished' : 'blocked', reviews: Number(healthy) };
    assert.ok(grade(expected));
    assert.ok(!grade({ ...expected, outcome: healthy ? 'blocked' : 'finished' }));
    assert.ok(!grade({ ...expected, reviews: 1 + expected.reviews }));
    assert.ok(!grade({ ...expected, healthy: !healthy }));
  }
  console.log('Accepted clean fixture, rejected three mutants and incorrect review decisions.');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
