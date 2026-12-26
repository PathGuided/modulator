// Run alone: node --test research/trials/micro.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, decisionPoints, score } from './micro.mjs';

const record = (seq, turn, status, observed = null, reason = null) => ({
  record_id: `r${seq}`, role: 'build',
  opportunity: { rule_id: 'batch-calls', turn, seq },
  decision: { status: reason ? 'suppressed' : 'selected', suppression_reason: reason },
  response: { status, expected_within_turns: 3, ...(observed === null ? {} : { observed_at_turn: observed }) },
});

test('a point counts the first batched turn in its window, also after a later trigger replaced it', () => {
  const records = [
    record(10, 5, 'incomplete'), // sent; replaced by the trigger at turn 6, which saw the batch at turn 7
    record(12, 6, 'within_window', 7, 'cooldown'),
    record(30, 20, 'incomplete', null, 'study_withheld'), // withheld; nothing batched by turn 23
    record(31, 24, 'late_pass', 24, 'cooldown'),
    record(40, 30, 'incomplete'), // a missing observation at turn 31 hides what happened in the window
    record(41, 31, 'unknown', null, 'cooldown'),
    record(50, 39, 'within_window', 40), // the session ends at turn 41, inside the window
    { ...record(60, 41, 'none'), opportunity: { rule_id: 'other', turn: 41, seq: 60 } },
    { ...record(11, 5, 'none'), role: 'review' },
    { ...record(10, 5, 'within_window', 6), session_id: 'another build in the same folder' },
  ];
  const draw = (arm, turn, seq) => ({ type: 'micro', rule_id: 'batch-calls', arm, turn, seq, session_id: 's1' });
  const log = [{ type: 'activated' }, draw('shipped', 5, 10), draw('none', 20, 30), draw('shipped', 30, 40), draw('shipped', 39, 50)];
  assert.deepEqual(decisionPoints(log, records.map(r => ({ session_id: 's1', ...r }))), [
    { rule: 'batch-calls', arm: 'shipped', turn: 5, prior: 0, y: 1 },
    { rule: 'batch-calls', arm: 'none', turn: 20, prior: 1, y: 0 },
    { rule: 'batch-calls', arm: 'shipped', turn: 30, prior: 1, y: null },
    { rule: 'batch-calls', arm: 'shipped', turn: 39, prior: 2, y: null },
  ]);
  // A logged finish turn extends the session past its last record.
  const finished = decisionPoints([...log, { type: 'finish', turn: 45 }], records.map(r => ({ session_id: 's1', ...r })));
  assert.equal(finished.at(-1).y, 1);
});

test('an interrupted expectation stays unreadable even if the session continues', () => {
  const log = [{ type: 'micro', rule_id: 'batch-calls', arm: 'none', turn: 5, seq: 10 },
    { type: 'finish', turn: 12 }];
  for (const reason of ['timeout', 'cancelled']) {
    const interrupted = { ...record(10, 5, 'incomplete', null, 'study_withheld'),
      trace: { incomplete_reasons: [reason] } };
    assert.equal(decisionPoints(log, [interrupted])[0].y, null, reason);
  }
});

test('an unbounded expectation cannot be scored as a zero-turn window', () => {
  const log = [{ type: 'micro', rule_id: 'batch-calls', arm: 'shipped', turn: 5, seq: 10 }];
  const success = record(10, 5, 'within_window', 6);
  success.response.expected_within_turns = null;
  assert.throws(() => decisionPoints(log, [success]), /expected_within_turns/);
});

test('the comparison finds a real difference and stays quiet without one', () => {
  const rows = (rates) => Array.from({ length: 240 }, (_, i) => {
    const arm = i % 2 ? 'shipped' : 'none';
    return { session: `s${i % 8}`, arm, y: (i * 7919) % 100 < rates[arm] * 100 ? 1 : 0 };
  });
  const effect = compare(rows({ none: 0.05, shipped: 0.4 }), 'none', 'shipped');
  assert.ok(effect.difference > 0.25 && effect.p < 0.001 && effect.interval[0] > 0);
  const none = compare(rows({ none: 0.2, shipped: 0.2 }), 'none', 'shipped');
  assert.ok(Math.abs(none.difference) < 0.1 && none.p > 0.05);
  const [first] = score([...rows({ none: 0.2, shipped: 0.2 }), { session: 's0', arm: 'none', y: null }], 'none').arms;
  assert.deepEqual([first.arm, first.points, first.unfinished], ['none', 121, 1]);
});
