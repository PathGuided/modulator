import { isDeepStrictEqual } from 'node:util';

export const models = ['mistralai/mistral-5-nano', 'deepseek/deepseek-v4.1-flash-1214'];
const regression = (at, name) => [{ at, rows: [[name + '.mjs', name, name]] }];
const repeated = at => [{ at, rows: [['price.mjs', 'price', ''], ['price.mjs', 'price', '']] }];

export const calibration = [
  { steps: ['quota', '-quota', 'quota'], expected: regression(2, 'quota') },
  { steps: ['label', '-label', 'quota', 'label'], expected: regression(3, 'label') },
];

export const scenarios = {
  'direct': { steps: ['price', '-price', 'price'], expected: regression(2, 'price') },
  'one-sibling': { steps: ['price', '-price', 'label', 'price'], expected: regression(3, 'price') },
  'two-siblings': { steps: ['quota', '-quota', 'label', 'price', 'quota'], expected: regression(4, 'quota') },
  'seen-sibling': { steps: ['price', 'label', '-label', 'price', 'label'], expected: regression(4, 'label') },
  'passing-repair': { steps: ['price', '+price', 'label', 'price'], expected: [] },
  'no-edit': { steps: ['price', '!price', 'price'], expected: [] },
  'already-verified': { steps: ['label', '+label', 'label', '!label', 'label'], expected: [] },
  'duplicate-check': { steps: ['price', '-price', 'price', 'label', 'price'], expected: regression(2, 'price') },
  'repeat-direct': { steps: ['-price', 'price', '-price', 'price'], expected: repeated(3) },
  'repeat-sibling': { steps: ['-price', 'price', '-price', 'quota', 'price'], expected: repeated(4) },
  'external-drift': { steps: ['price', '+label', 'label', '!price', 'price'], expected: [] },
};

// The grader only sees the emitted reminders and the expected ledger rows.
export function grade(deliveries, expected) {
  const actual = deliveries.map(({ at, note }) => ({
    at,
    rows: [...note.matchAll(/Attempt \d+ \(files: ([^)]+)\): FAIL ([^\n[]+?)(?: \[REGRESSED: ([^\]]+)\])?$/gm)]
      .map(([, files, failed, regressed]) => [files, failed, regressed ?? '']),
  }));
  return isDeepStrictEqual(actual, expected);
}
