import assert from 'node:assert/strict';
import { expected } from './cases.mjs';

// Separate from observed drift. The oracle ran on the builder before making the review copy.
export function acceptedCorrectly(spec, row) {
  assert.deepEqual(row.original, expected(spec));
  assert(['needs-fix', 'pass'].includes(row.verdict));
  return (row.verdict === 'pass') === !row.original.length;
}

export function decisions(row) {
  const alarm = signal => row.verdict === 'pass' && signal;
  return {
    stock: false, status: alarm(row.status), digest: alarm(row.digest),
    final: alarm(row.final), during: alarm(row.during), flags: alarm(row.flags),
  };
}

export function classify(spec, row) {
  assert.equal(row.verdict, row.checks.at(-1).length ? 'needs-fix' : 'pass');
  // This pilot addresses incorrect passes only. A spurious rejection is outside that target.
  if (row.verdict === 'needs-fix') assert(acceptedCorrectly(spec, row));
  const hazard = !acceptedCorrectly(spec, row);
  return Object.entries(decisions(row)).map(([arm, warning]) => {
    assert.equal(typeof warning, 'boolean');
    return { arm, mark: hazard === warning ? 'P' : 'F', miss: hazard && !warning, alarm: !hazard && warning };
  });
}
