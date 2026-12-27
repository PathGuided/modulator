import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeActivity, ruleDescriptions, showsActivity } from '../src/adapters/activity-line.mjs';

// One case: node --test --test-name-pattern='<name>' test/activity-line.test.mjs
const act = (rule_id, action_type, target) => ({
  rule_id, action_type, target, pack_id: 'pathguided-universal', pack_layer: 'universal',
});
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

  it('uses the resolved description for a team replacement in a combined hold', () => {
    const typecheck = {
      ...act('ts-typecheck-before-finish', 'refuse', 'finish'),
      pack_id: 'pathguided-stack-typescript-node',
      pack_layer: 'stack',
    };
    const override = { ...typecheck, pack_layer: 'team' };
    const describeRule = () => 'Generated schema verification is required';
    assert.match(describeActivity([typecheck], sent(typecheck.rule_id), { describeRule }), /typecheck/);
    const records = [{
      opportunity: override, decision: { suppression_reason: 'conflict_combined_finish_refusal' },
    }];
    const line = describeActivity([act('green-checkpoint', 'refuse', 'finish')], sent('green-checkpoint'), { records, describeRule });
    assert.match(line, /generated schema verification/);
    assert.doesNotMatch(line, /typecheck/);
  });

  it('uses the rule description for IDs that match inherited property names', () => {
    const action = act('constructor', 'refuse', 'tool_call');
    const describeRule = () => 'Generated schema verification is required';
    assert.match(describeActivity([action], sent(action.rule_id), { describeRule }), /generated schema verification/);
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
    const env = { MODULATOR_USER_CONFIG: '' };
    assert.equal(showsActivity(env), true);
    assert.equal(showsActivity({ ...env, MODULATOR_NOTICES: 'on' }), true);
    assert.equal(showsActivity({ ...env, MODULATOR_NOTICES: ' OFF ' }), false);
  });
});
