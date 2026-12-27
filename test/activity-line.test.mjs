import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeActivity, ruleDescriptions, showsActivity } from '../src/adapters/activity-line.mjs';

// One case: node --test --test-name-pattern='<name>' test/activity-line.test.mjs
const act = (rule_id, action_type, target) => ({ rule_id, action_type, target });
const sent = (...ids) => ids.map((rule_id) => ({ rule_id, status: 'delivered' }));

describe('activity line', () => {
  it('leaves out actions that were not delivered', () => {
    const actions = [act('edit-mismatch', 'tell', 'output')];
    for (const status of ['proposed', 'failed']) {
      assert.equal(describeActivity(actions, [{ rule_id: 'edit-mismatch', status }]), null);
    }
    assert.ok(describeActivity(actions, sent('edit-mismatch')));
  });

  it('gives no line for the text at the start of a session', () => {
    assert.equal(describeActivity([act('environment-facts', 'tell', 'start')], sent('environment-facts'), { eventType: 'start' }), null);
  });

  it('combines the actions of one event in one line', () => {
    const line = describeActivity(
      [act('edit-mismatch', 'tell', 'output'), act('diff-hygiene', 'tell', 'output'), act('diff-hygiene', 'tell', 'output')],
      sent('edit-mismatch', 'diff-hygiene'),
    );
    assert.equal(line.split('\n').length, 1);
    assert.equal(line.split(';').length, 2);
  });

  it('tells a held finish from a reminder of the same rule', () => {
    const rule = 'green-checkpoint';
    assert.match(describeActivity([act(rule, 'refuse', 'finish')], sent(rule)), /finish held/);
    assert.doesNotMatch(describeActivity([act(rule, 'tell', 'output')], sent(rule)), /finish held/);
  });

  it('names every rule that holds the same finish', () => {
    const records = [{ opportunity: act('second', 'refuse', 'finish'), decision: { suppression_reason: 'conflict_combined_finish_refusal' } }];
    const line = (outcomes) => describeActivity([act('first', 'refuse', 'finish')], outcomes, { records });
    assert.match(line(sent('first')), /rule first.*rule second/);
    assert.equal(line([]), null);
  });

  it('describes a team rule without letting its text control the terminal', () => {
    const describeRule = ruleDescriptions([{ rule: { id: 'team', description: `Check\u001b[31m the\nrollback. ${'x'.repeat(500)}` } }]);
    const line = describeActivity([act('team', 'tell', 'output')], sent('team'), { describeRule });
    assert.match(line, /check.*the rollback/);
    assert.doesNotMatch(line, /\p{Cc}/u);
    assert.ok(line.length < 160);
    assert.match(describeActivity([act('other', 'refuse', 'finish')], sent('other')), /rule other/);
  });

  it('is on unless MODULATOR_NOTICES turns it off', () => {
    assert.equal(showsActivity({}), true);
    assert.equal(showsActivity({ MODULATOR_NOTICES: 'on' }), true);
    assert.equal(showsActivity({ MODULATOR_NOTICES: ' OFF ' }), false);
  });
});
