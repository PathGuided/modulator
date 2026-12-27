// Run alone: node --test research/trials/micro.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computePackDigest, createStubAdapterCapabilities, SCHEMA_VERSIONS, validateRecord } from '../../src/contracts/index.mjs';
import { createEngine } from '../../src/core/index.mjs';
import { createDefaultRegistry } from '../../src/detectors/index.mjs';
import { compare, decisionPoints, score, sessionRows } from './micro.mjs';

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

test('study sessions score JSONL records alongside project metadata', (t) => {
  const session = mkdtempSync(join(tmpdir(), 'modulator-micro-'));
  t.after(() => rmSync(session, { recursive: true, force: true }));
  const state = join(session, 'state');
  const records = join(state, 'records');
  mkdirSync(records, { recursive: true });
  const log = [{ type: 'micro', rule_id: 'batch-calls', arm: 'shipped', turn: 5, seq: 10 }, { type: 'finish', turn: 9 }];
  writeFileSync(join(state, 'ab-build.jsonl'), log.map((row) => JSON.stringify(row)).join('\n'));
  writeFileSync(join(records, 's1.jsonl'), JSON.stringify(record(10, 5, 'within_window', 6)));
  writeFileSync(join(records, 's1.project'), '/project\n');

  assert.deepEqual(sessionRows([session]).map(({ y }) => y), [1]);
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

test('only interruptions through the deadline remove a completed batch-calls miss', () => {
  const universal = JSON.parse(readFileSync(new URL('../../packs/universal/pack.json', import.meta.url)));
  const pack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'example', layer: 'universal',
    version: '1.0.0', owner: 'test', rules: universal.rules.filter(r => r.id === 'batch-calls'),
  };
  pack.digest = computePackDigest(pack);

  function scoreFinish(turn, finish_status) {
    const log = [];
    const engine = createEngine({
      packs: [pack], registry: createDefaultRegistry(), capabilities: createStubAdapterCapabilities(),
      microRandomize: {
        seed: 'study', rules: { 'batch-calls': { arms: { none: null, shipped: true } } },
        onAssign: row => log.push({ type: 'micro', ...row }),
      },
    });
    let seq = 0;
    const event = (turn, type, extra) => engine.evaluate({
      schema_version: SCHEMA_VERSIONS.EVENT, session_id: 's1', phase: 'build-1', role: 'build',
      model: 'test-model', turn, seq: seq++, type, call_id: null, ...extra,
    });
    event(0, 'start');
    for (let t = 2; t <= 8; t++) {
      const call = { tool: 'read', turn_call_count: 1, call_id: 'c' + t };
      event(t, 'tool_call', call);
      event(t, 'tool_result', { ...call, is_error: false });
    }
    event(turn, 'finish', { finish_status, finish_kind: 'stop' });
    log.push({ type: 'finish', turn });
    const records = engine.getRecords();
    for (const record of records) assert.ok(validateRecord(record).ok);
    return decisionPoints(log, records).find(row => row.turn === 5).y;
  }

  assert.equal(scoreFinish(9, 'accepted'), 0);
  for (const status of ['cancelled', 'timeout']) {
    assert.equal(scoreFinish(8, status), null, status);
    assert.equal(scoreFinish(9, status), 0, status);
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
