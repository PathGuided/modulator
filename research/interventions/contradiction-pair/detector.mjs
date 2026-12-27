import assert from 'node:assert/strict';
import { contradiction } from './record.mjs';

const command = 'node --test inventory.test.mjs';
const event = (passed, revision_sha256) => ({
  type: 'tool_result', tool: 'bash', command, is_error: !passed,
  call_id: passed ? 'old' : 'new',
  observations: { test_runs: [{ command, passed, revision_sha256 }] },
});
const previous = event(true, 'same');
const failed = event(false, 'same');
assert.equal(contradiction([previous, failed]).id, 'new');
for (const rows of [
  [failed], [previous], [failed, previous],
  [previous, event(false, 'different')], [previous, event(false, '')],
  [previous, failed, failed],
  [previous, { ...failed, command: 'node --test other.test.mjs' }],
  [previous, { ...failed, is_error: false }],
  [previous, { ...failed, observations: { test_runs: Array(2).fill(failed.observations.test_runs[0]) } }],
]) assert.equal(contradiction(rows), undefined);
console.log('Paired result and nine abstention controls passed.');
