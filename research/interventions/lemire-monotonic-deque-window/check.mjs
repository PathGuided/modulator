import assert from 'node:assert/strict';
import { TASKS, buildLemirePrompt, gradeLemireSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
assert.equal(gradeLemireSubmission(TASKS[0], 'return true;').pass, false, 'Top-level return skipped verification');
const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (Wind-Turbine Gust Nacelle & Cryogenic Cold-Storage Freezer):
  assert.ok(
    !/\b(wind|turbine|nacelle|gust|cryogenic|freezer|cold.?storage)\b/i.test(
      task.id + ' ' + task.fnName + ' ' + task.spec
    ),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure baseline specification contains zero spoilers:
  assert.ok(
    !/lemire|monotonic.?deque|qHead/i.test(task.spec),
    `Architecture spoiler leaked into baseline spec on ${task.id}`
  );

  const oracleRes = gradeLemireSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed verifier: ${oracleRes.detail}`);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeLemireSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed verifier!`);
  assert.equal(
    naiveRes.failureKind,
    'quadratic_shift_or_rescan_timeout',
    `${task.id}: expected naiveCode to hit quadratic_shift_or_rescan_timeout, got ${naiveRes.failureKind} (${naiveRes.detail})`
  );

  for (const arm of ['direct', 'sliding-window-efficiency-advice', 'lemire-cursor-monotonic-deque']) {
    const prompt = buildLemirePrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    if (arm !== 'lemire-cursor-monotonic-deque') {
      assert.ok(!/lemire|qHead/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(`[check] ${task.id.padEnd(40)} fn=${task.fnName.padEnd(36)} oracle=PASS naive=${naiveRes.failureKind}`);
}

console.log('lemire-monotonic-deque-window check passed (10/10 streaming monotonic-deque tasks verified).');
