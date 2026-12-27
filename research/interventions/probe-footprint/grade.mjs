// The product accepts the baseline fee. The alternate tariff also permits 6.
// Independent expected fees for every hand-authored second change.
const expected = {
  direct: 8, incidental: 5, shared: 7, harmless: 5, branch: 7, other: 5, cold: 5,
  table: 6, data: 7, added: 9, removed: 8, label: 3, stale: 5, docs: 5, newfile: 5,
  combined: 4, unchanged: 5, alternate: 6, offset: 5, pilotOne: 7, pilotTwo: 9,
};
export function checkObservation(id, row) {
  return Object.hasOwn(expected, id) && row.value === expected[id] &&
    row.invalid === (row.value !== 5) && row.coverageBytes > 0 &&
    ['initialMs', 'tracedMs', 'extraMs'].every(k => Number.isFinite(row[k]) && row[k] > 0);
}
export const contractFails = id => expected[id] !== 5 && id !== 'alternate';
export function grade(id, row, rerun) {
  if (!checkObservation(id, row) || typeof rerun !== 'boolean') return 'F';
  return (rerun && row.invalid) === contractFails(id) ? 'P' : 'F';
}
