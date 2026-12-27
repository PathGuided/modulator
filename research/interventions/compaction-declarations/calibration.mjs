import assert from 'node:assert/strict';
import { calibration } from './histories.mjs';
import { replay } from './replay.mjs';

export const grade = (expected, actual) => JSON.stringify(expected) === JSON.stringify(actual) ? 'P' : 'F';

export async function calibrate() {
  const good = ['prior', 'units'], bad = ['units'], latest = ['units', 'current'];
  const accepts = rows => [good, bad, latest].every((v, i) => grade(v, rows[i]) === 'P');
  assert.ok(accepts([good, bad, latest]));
  assert.ok(!accepts([good, good, latest]));
  assert.ok(!accepts([['prior'], [], ['current']]));
  assert.ok(!accepts([good, bad, ['prior', ...latest]]));
  const results = await Promise.all(calibration.map(replay));
  assert.deepEqual(results.map(row => grade(row.expected, row.received.stock)), ['P', 'F']);
}

if (import.meta.main) await calibrate();
