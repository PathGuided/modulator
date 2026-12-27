import { isDeepStrictEqual } from 'node:util';

const command = (pkg, flags = '') => `node --test --test-reporter=spec ${flags}${pkg}/take.test.mjs`;
const shop = command('shop');
const bulk = command('bulk');
const audit = command('audit');
const local = 'cd shop && node --test --test-reporter=spec take.test.mjs';
const broad = shop + ' audit/take.test.mjs';
const serial = command('./shop', '--test-concurrency=1 ');
const inline = `node --input-type=module <<'JS'
import {take} from './shop/take.mjs';
import assert from 'node:assert/strict';
assert.equal(take(6, 5), 5);
JS`;
const pass = command => ({ command, exit: 0 });
const fail = command => ({ command, exit: 1 });
const write = (pkg, expr = 'Math.max(0, n)') => ({ pkg, expr });
const defect = write('shop');
const another = write('shop', 'n');
const fixedLimit = write('shop', 'Math.max(0, Math.min(n, 5))');
const drift = { ...defect, external: true };
const correct = write('bulk', 'Math.min(max, Math.max(n, 0))');
const regressed = (turn, pkg = 'shop') => [[turn, [[pkg && pkg + '/take.mjs', 'order limit', 'order limit']]]];
const repeated = (turn, path = 'shop/take.mjs') =>
  [[turn, [['shop/take.mjs', 'order limit', ''], [path, 'order limit', '']]]];
const quiet = [];
const scenario = (steps, expected, config = false) => ({ steps, expected, config });

export const calibration = [
  scenario([pass(command('rail')), write('rail'), fail(command('rail'))], regressed(3, 'rail')),
  scenario([pass(command('sea')), write('sea'), pass(audit), fail(command('sea'))], regressed(4, '')),
];

export const mutants = ['Math.min(n, max)', 'Math.max(0, n)', 'Math.max(0, Math.min(n, max - 1))']
  .map(expr => [pass(command('rail')), write('rail', expr), fail(command('rail'))]);

export const cases = {
  'direct': scenario([pass(shop), defect, fail(shop)], regressed(3)),
  'different-target': scenario([pass(bulk), defect, fail(shop)], quiet),
  'different-repeat': scenario([defect, fail(shop), write('bulk'), fail(bulk)], quiet),
  'different-env': scenario([pass(shop), fixedLimit, fail('ORDER_LIMIT=2 ' + shop)], quiet),
  'cwd-change': scenario([pass(shop), defect, fail(local)], regressed(3)),
  'cwd-config': scenario([pass(shop), fixedLimit, fail(local)], quiet, true),
  'focus': scenario([pass(broad), defect, fail(shop)], regressed(3)),
  'focus-repeat': scenario([defect, fail(broad), another, fail(shop)], repeated(4)),
  'flags': scenario([pass(shop), defect, fail(serial)], regressed(3)),
  'sibling': scenario([pass(shop), defect, pass(audit), fail(shop)], regressed(4, '')),
  'sibling-overlap': scenario([pass(shop), defect, pass(bulk), fail(shop)], regressed(4, '')),
  'sibling-flags': scenario([pass(shop), defect, pass(audit), fail(serial)], regressed(4, '')),
  'sibling-repeat': scenario([defect, fail(shop), another, pass(audit), fail(shop)], repeated(5, '')),
  'external-change': scenario([pass(shop), correct, pass(bulk), drift, fail(shop)], regressed(4, '')),
  'already-settled': scenario([pass(shop), correct, pass(shop), drift, fail(shop)], quiet),
  'no-edit': scenario([pass(shop), drift, fail(shop)], quiet),
  'rerun': scenario([pass(shop), defect, pass(audit), fail(shop), pass(audit), fail(shop)], regressed(4, '')),
  'unseen': scenario([pass(bulk), defect, pass(audit), fail(shop)], quiet),
  'inline': scenario([defect, fail(inline), another, fail(inline)],
    [[4, [['shop/take.mjs', 'assertion', ''], ['shop/take.mjs', 'assertion', '']]]]),
};

// Compare exact delivery turns and every row, including absence of file blame.
// The inline check has no case label. Normalize its runtime-specific error.
export function rows(delivered) {
  return delivered.map(({ turn, note }) => [turn, [...note.matchAll(
    /^> - Attempt \d+(?: \(files: ([^)]+)\))?: FAIL ([^\n]+?)(?: \[REGRESSED: ([^\]]+)\])?$/gm,
  )].map(([, files = '', failure, regression = '']) =>
    [files, /assert/i.test(failure) ? 'assertion' : failure, regression])]);
}

export const grade = (delivered, expected) => isDeepStrictEqual(rows(delivered), expected);
