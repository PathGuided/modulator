import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePhaseMetrics } from '../scripts/ab.mjs';
import { metricsFromEvents, reconcileRunMetrics } from '../src/run-metrics.mjs';

// node --test --test-name-pattern='post-edit verification' test/run-metrics.test.mjs
test('Pi counts post-edit verification alongside a recorded refusal exactly once', () => {
  const refusal = (ruleId, text) => ({
    type: 'message_end',
    message: {
      role: 'toolResult',
      toolName: 'modulator_complete_build',
      isError: true,
      details: { ok: false, refused: true, ruleIds: [ruleId] },
      content: [{ type: 'text', text }],
    },
  });
  const events = metricsFromEvents([
    refusal('check-format', '[check-format] Format first.'),
    refusal('rothermel-verify', 'Run café tests.'),
  ]);
  const records = [{
    mode: 'active',
    opportunity: { rule_id: 'check-format' },
    delivery: { status: 'delivered', injected_bytes: 13 },
  }];
  const initial = reconcileRunMetrics(mergePhaseMetrics([events]), null, records);
  const reloaded = reconcileRunMetrics(initial, events, records);
  for (const result of [initial, reloaded]) {
    assert.deepEqual(result.acted, { 'check-format': 1, 'rothermel-verify': 1 });
    assert.equal(result.interventionCount, 2);
    assert.equal(result.injectedMessages, 2);
    assert.equal(result.midSessionMessages, 2);
    assert.equal(result.injectedBytes, 29);
    assert.equal(result.midSessionInjectedBytes, 29);
    assert.equal(result.v2Summary.delivered, 1);
  }
});

// node --test test/run-metrics.test.mjs
test('Pi event metrics count each batched reminder once in either event form', () => {
  const reminder = {
    customType: 'modulator-reminder',
    content: 'Café ✓',
    details: { call_ids: ['read', 'write'] },
  };
  const end = { type: 'message_end', message: { role: 'custom', ...reminder } };
  const append = { type: 'entry_appended', entry: { type: 'custom_message', ...reminder } };

  for (const events of [[end], [append], [end, append], [append, end]]) {
    const metrics = metricsFromEvents(events);
    assert.equal(metrics.injectedMessages, 1);
    assert.equal(metrics.midSessionMessages, 1);
    assert.equal(metrics.injectedBytes, 9);
    assert.equal(metrics.midSessionInjectedBytes, 9);
    assert.equal(metrics.interventionCount, 1);
  }

  assert.equal(metricsFromEvents([end, append, { type: 'turn_end' }, end]).midSessionMessages, 2);
  const later = { ...end, message: { ...end.message, details: { call_ids: ['edit'] } } };
  const metrics = metricsFromEvents([end, append, later]);
  assert.equal(metrics.midSessionMessages, 2);
  assert.equal(metrics.midSessionInjectedBytes, 18);

  const reconciled = reconcileRunMetrics({}, metrics, [{
    mode: 'active',
    opportunity: { rule_id: 'tool_note' },
    delivery: { status: 'delivered', injected_bytes: 5 },
  }]);
  assert.equal(reconciled.midSessionMessages, 1);
  assert.equal(reconciled.midSessionInjectedBytes, 5);
  assert.deepEqual(reconciled.acted, { tool_note: 1 });
});
