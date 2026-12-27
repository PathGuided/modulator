import assert from 'node:assert/strict';
import { project, distances } from './projects.mjs';
import { rank, count } from './rank.mjs';

export const pins = {
  fastify: '683453c4734ec0e15e11de66d1ce659a232a9776',
  axios: '336118113ba94460b58e93842315e8701163ab9f',
  eslint: '1f911d79da7333141dcb4cc2ab6cd57da2aa9a11'
};
export function check(dir) {
  const projects = {};
  const expected = {
    fastify: ['010010', '010010'], axios: ['101000', '111101'], eslint: ['001000', '111111']
  };
  for (const [name, pin] of Object.entries(pins)) {
    const p = projects[name] = project(dir, name, pin);
    const calibration = [...p.select(0, 1), ...p.select(13, 2)];
    let second = '', any = '';
    for (const sample of calibration) {
      const picks = rank(p.snapshot(sample)).imports;
      const targets = p.targets(sample);
      second += Number(targets.includes(picks[1]));
      any += Number(count(picks, targets) > 0);
    }
    assert.deepEqual([second, any], expected[name]);
    assert(!calibration.some(a => p.select(1, 12).includes(a)));
  }
  return projects;
}

const cases = ['test/a.test.js', 'test/old.test.js', 'test/util.test.js'];
const [first, stale, useful] = cases;
const targets = [first, useful];
assert.equal(count(targets, targets), 2);
assert.equal(count([first, first], targets), 1);
assert.equal(count(['test/other/a.test.js', stale, useful], targets), 0);
assert.equal(count([stale, 'test/future.test.js'], targets), 0);
assert.equal(count(targets, []), 0);
const source = 'lib/a.js';
const steps = distances(new Set([...cases, source, 'main.js']), [source], [
  'x:' + first, "require('../lib/a')", 'x:' + stale, "import '..'", 'x:main.js', "export * from './lib/a.js'"
], 'x', 'main.js');
assert.equal(steps.get(first), 1);
assert.equal(steps.get(stale), 2);
const data = {
  sources: [source], candidates: cases, steps,
  history: [first, first, useful].map(file => ({ src: [source], suites: [file] }))
};
assert.deepEqual(rank(data).imports, [first, stale]);
assert.deepEqual(rank(data).retained, [first, useful]);
assert.deepEqual(rank({ ...data, history: [] }).retained, [first, stale]);
if (import.meta.main) check(process.argv[2]);
