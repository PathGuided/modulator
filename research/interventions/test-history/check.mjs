import assert from 'node:assert/strict';
import { fixes, labels, snapshot, rank, hits } from './rank.mjs';

export const anchor = '20ef6008f587e975cc0c865f2f669687f873fd7f';
const explore = fixes(anchor).slice(0, 12);
const calibration = explore.map(rev => {
  const parent = snapshot(rev);
  const order = rank(parent);
  const truth = labels(rev);
  assert(parent.tests.some(path => parent.steps.has(path)));
  assert.equal(parent.history.length, 128);
  assert(truth.every(([op, file]) => op === 'M' && parent.tests.includes(file)));
  assert.equal(hits([truth[0][1]], truth), 1);
  return hits(order.path, truth);
});
assert.equal(calibration.join(''), '101110100010');

const target = 'test/routes.test.mjs';
const wrong = 'test/channel.test.mjs';
const truth = [['M', target]];
assert.equal(hits([wrong, target], truth), 0);
assert.equal(hits([target], [['A', target]]), 0);
assert.equal(hits([target], [['D', target]]), 0);
assert.equal(hits(['test/old/routes.test.mjs'], truth), 0);
assert.equal(hits([target, target], truth, 2), 1);
assert.equal(hits([wrong, target], truth, 2), 1);

const source = 'src/channel.mjs';
const data = {
  tests: [wrong, target], sources: [source], steps: new Map([[target, 2]]),
  history: [[source, wrong, 'test/noise.test.mjs', 'src/noise.mjs'], [source, target], [wrong]]
};
const order = rank(data);
assert.equal(order.path[0], wrong);
assert.equal(order.recent[0], wrong);
assert.equal(order.imports[0], target);
assert.equal(order.history[0], target);
for (const picks of Object.values(order)) assert.deepEqual(new Set(picks), new Set(data.tests));
assert.deepEqual(rank({ ...data, history: [] }).history, order.imports);
