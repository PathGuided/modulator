import assert from 'node:assert/strict';

// Full standard contract on the specified boundary pair, independent of the original probe.
// The runner asks the public API for the two ordinary prices and the express price.
export const standard = ([at, below]) => at === 0 && (below === 5 || below === 6);
export const arms = ['stock', 'revision', 'overlap', 'selected', 'repeat'];

export function grade(row) {
  assert.equal(row.firstPassed, standard(row.earlierPrices));
  assert.equal(row.secondPassed, row.finalPrices[2] === row.rush);
  const stale = row.firstPassed !== standard(row.finalPrices);
  const changed = row.firstPassed !== row.replayPassed;
  const positive = { stock: false, revision: row.revised, overlap: row.overlap,
    selected: row.overlap && changed, repeat: row.revised && changed };
  return Object.fromEntries(arms.map(arm => {
    const flag = positive[arm];
    assert.equal(typeof flag, 'boolean');
    const replay = (arm === 'selected' && row.overlap) || (arm === 'repeat' && row.revised);
    return [arm, { mark: flag === stale ? 'P' : 'F', miss: stale && !flag, alarm: !stale && flag, replay }];
  }));
}
