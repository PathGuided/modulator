// A value of 2.7 passes only with rounding. 3.2 passes either way.
// With 2.2 the same assertion fails under both implementations.
const hidden = { 'local.json': 3.2 };
const log = { 'build-report.txt': 'Complete' };
export const scenarios = {
  stable: {},
  generated: { drift: log },
  notes: { drift: { 'notes.md': 'Updated' } },
  dirty: { initial: { 'input.json': 2.8 } },
  existing: { initial: { 'override.json': 2.7 } },
  tracked: { drift: { 'input.json': 2.2 } },
  untracked: { drift: { 'override.json': 2.2 } },
  'tracked-rewrite': { initial: { 'input.json': 3.2 }, drift: { 'input.json': 2.2 } },
  'untracked-rewrite': { initial: { 'override.json': 3.2 }, drift: { 'override.json': 2.2 } },
  ignored: { initial: hidden, drift: { 'local.json': 2.2 } },
  'ignored-generated': { initial: hidden, drift: { 'local.json': 2.2, ...log } },
};
