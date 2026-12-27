import assert from 'node:assert/strict';
import { arms, entry } from './cone.mjs';
import { grade, replay } from './replay.mjs';
const marks = arms.map(() => '');
for (const folder of ['', 'demo']) {
  const run = await replay({ id: 'calibration', folder, imports: "import { price } from './prices.mjs';",
    body: 'export function quote(x) { return price(x); }' });
  const prefix = folder ? 'packages/demo/' : '';
  const expected = [prefix + 'src/prices.mjs:1', prefix + 'src/service.mjs:2'];
  assert.deepEqual(run.expected, expected);
  run.observations.forEach(({ paths }, i) => { marks[i] += grade(paths, expected); });
  assert.equal(grade(expected, expected), 'P');
  for (const bad of [[expected[0]], ['src/index.mjs:1'], [prefix + 'src/legacy.mjs:1', expected[1]],
    [expected[0], prefix + 'src/service.mjs:1'], [...expected, 'src/index.mjs:1']]) {
    assert.equal(grade(bad, expected), 'F');
  }
}
assert.deepEqual(marks, ['PF', 'PP', 'FF', 'PP', 'PP']);
const files = new Set(['src/index.mjs']);
for (const spec of ['../../src/index.mjs', '/src/index.mjs', 'src/index.mjs', 'file:///src/index.mjs']) {
  assert.equal(entry('test/example.mjs', spec, files), null);
}
console.log('Calibration', marks, 'five rejected mutants and four unsupported paths.');
