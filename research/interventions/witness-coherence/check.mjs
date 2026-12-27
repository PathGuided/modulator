import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { calibration, fixture, grade, replay } from './fixture.mjs';
import { files, flags } from './observe.mjs';

await fixture(({ cwd, put }) => {
  assert.ok(files(cwd));
  put('large', 'x'.repeat(1024 * 1024));
  assert.equal(files(cwd), null);
  put('large', 'ok');
  symlinkSync('large', join(cwd, 'link'));
  assert.equal(files(cwd), null);
  const clean = { north: 11, east: 4, west: 17 };
  const check = values => {
    put('src/prices.json', JSON.stringify(values));
    return grade(cwd);
  };
  assert.deepEqual(check(clean), [true, true, true]);
  for (const region of Object.keys(clean)) {
    const result = check({ ...clean, [region]: 10 });
    assert.deepEqual(result, Object.keys(clean).map(key => key !== region));
  }
});
assert.deepEqual(flags({ git: [0, 0, 2, 0, 0], tree: [0, null, 0, 0] }),
  { stock: false, endpoints: false, perCopy: true, content: true });

for (const [name, history] of Object.entries(calibration)) {
  const row = await replay(history);
  console.log(name, row, flags(row));
  assert.equal(row.correct.every(Boolean), name === 'first');
}
