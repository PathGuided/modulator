const check = (pkg, exit = 0, opts = '') =>
  ({ command: `node --test --test-reporter=spec ${opts}${pkg}/take.test.mjs`, exit });
const write = (pkg, expr = 'Math.max(0, n)') => ({ pkg, expr });
const broken = { ...write('bulk'), external: true };
const stillBroken = write('bulk', 'n');
const bulk = check('bulk');
const fail = check('bulk', 1);
const shop = check('shop');
const audit = check('audit');
const serial = check('bulk', 1, '--test-concurrency=2 ');
const narrow = check('./bulk', 1);
const scenario = (steps, expected = []) => ({ steps, expected });
const warning = (turn, file = '') => [[turn, [[file, 'order limit', 'order limit']]]];

export const calibration = [
  scenario([check('sea'), write('sea'), check('sea', 1)], warning(3, 'sea/take.mjs')),
  scenario([check('rail'), write('rail'), check('sea'), check('rail', 1)], warning(4)),
];

export const mixed = {
  'old-failure': scenario([broken, fail, stillBroken, shop, fail]),
  'earlier-sibling': scenario([broken, shop, fail, stillBroken, audit, fail]),
  'same-failure': scenario([broken, fail, stillBroken, audit, fail]),
  'serial-collision': scenario([broken, fail, stillBroken, shop, serial]),
  'true-repeat': scenario([write('bulk'), fail, stillBroken, audit, narrow],
    [[5, [['bulk/take.mjs', 'order limit', ''], ['', 'order limit', '']]]]),
  'changed-both': scenario([shop, bulk, stillBroken, audit, shop, narrow], warning(6)),
  'same-label': scenario([bulk, stillBroken, shop, serial], warning(4)),
  'same-check': scenario([bulk, stillBroken, fail], warning(3, 'bulk/take.mjs')),
  'already-verified': scenario([bulk, write('shop'), bulk, audit, broken, fail]),
  'unseen-target': scenario([shop, stillBroken, audit, serial]),
};
