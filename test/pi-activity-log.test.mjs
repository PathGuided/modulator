import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createActivityLog } from '../src/adapters/pi/activity-log.mjs';

// One case: node --test --test-name-pattern='<name>' test/pi-activity-log.test.mjs
const start = () => {
  const lines = [];
  return { lines, log: createActivityLog({ show: (line) => lines.push(line) }) };
};
const act = (rule_id, action_type = 'tell', target = 'output', status = 'delivered') => [
  { actions: [{ record_id: rule_id, rule_id, action_type, target, pack_id: 'team', pack_layer: 'team' }] },
  [{ record_id: rule_id, rule_id, status }],
];
const deliver = (log, type, [decision, outcomes]) => {
  log.decide({ type }, decision);
  log.report(outcomes);
};
const refuse = (log, id = 'diff-hygiene') => {
  deliver(log, 'finish', act(id, 'refuse', 'finish'));
  log.finish({ refused: true, ruleIds: [id] });
};
const PASSED = /checks passed/;

describe('activity log of a Pi session', () => {
  it('gives one line for one tool call, and none for start rules or failed actions', () => {
    const { lines, log } = start();
    deliver(log, 'start', act('environment-facts', 'tell', 'start'));
    deliver(log, 'tool_result', act('missing-path', 'tell', 'output', 'failed'));
    log.flush();
    assert.deepEqual(lines, []);
    deliver(log, 'tool_result', act('edit-mismatch'));
    log.note('edit');
    log.flush();
    log.flush();
    assert.equal(lines.length, 1);
  });

  it('waits for the outcome of an action that a later event delivers', () => {
    const { lines, log } = start();
    deliver(log, 'tool_call', act('late', 'tell', 'output', 'proposed'));
    log.flush();
    assert.deepEqual(lines, []);
    log.report(act('late')[1]);
    log.flush();
    assert.match(lines[0], /rule late/);
  });

  it('names each rule of a combined hold', () => {
    const { lines, log } = start();
    const [decision, outcomes] = act('one', 'refuse', 'finish');
    deliver(log, 'finish', [{ ...decision, records: [{
      decision: { suppression_reason: 'conflict_combined_finish_refusal' },
      opportunity: { rule_id: 'two', action_type: 'refuse', target: 'finish', pack_id: 'team', pack_layer: 'team' },
    }] }, outcomes]);
    log.finish({ refused: true, ruleIds: ['one', 'two'] });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /rule one; rule two/);
  });

  it('shows a review when it starts, and not again when it ends', () => {
    const { lines, log } = start();
    const [decision, outcomes] = act('look', 'review', 'review');
    log.decide({ type: 'finish' }, decision);
    log.reviewStarted();
    assert.equal(lines.length, 1);
    log.report(outcomes);
    log.finish({ accepted: true });
    assert.equal(lines.length, 1);
  });

  it('says that checks passed only when they did', () => {
    const last = (steps) => {
      const { lines, log } = start();
      steps(log);
      const before = lines.length;
      log.finish({ accepted: true, ...steps.result });
      return lines.slice(before);
    };
    assert.deepEqual(last(() => {}), [], 'nothing was held');
    assert.match(last((log) => refuse(log))[0], PASSED);
    for (const result of [{ hold: 'verify' }, { secondLook: {} }, { witness: {} }, { enteredRepairPhase: 'repair-1' }]) {
      const [line] = last((log) => { refuse(log); log.finish({ refused: true, ...result }); });
      assert.match(line, /finish allowed/);
      assert.doesNotMatch(line, PASSED, JSON.stringify(result));
    }
    const open = (result) => last(Object.assign((log) => refuse(log), { result }));
    assert.doesNotMatch(open({ unresolvedChecks: [{}] })[0], PASSED);
    assert.doesNotMatch(open({ reviewSkipReason: 'Git could not provide a complete diff' })[0], PASSED);
    assert.deepEqual(open({ unresolvedChecks: [{}], incompleteVerification: 'warned' }), []);
  });

  it('names a check that could not run once, and does not call that finish checked', () => {
    const { lines, log } = start();
    const observations = { facts: { ts_checker_missing: 'no compiler' }, git: { review_sha256: 'x' } };
    const finish = (role, seen = observations) => {
      log.decide({ type: 'finish', role, observations: seen }, { actions: [] });
      log.decide({ type: 'finish', role: 'review', observations: { facts: {} } }, { actions: [] });
      log.finish({ accepted: true });
      return lines.splice(0);
    };
    assert.deepEqual(finish('review'), []);
    assert.deepEqual(finish('build', { ...observations, git: {} }), [], 'the build changed nothing');
    assert.match(finish('build').join(), /no compiler/);
    assert.deepEqual(finish('build'), []);
    refuse(log);
    lines.length = 0;
    assert.doesNotMatch(finish('build')[0], PASSED);
  });

  it('restores notice deduplication from the saved session', () => {
    const savedKeys = [];
    const log = createActivityLog({ show: (_line, keys = []) => savedKeys.push(...keys) });
    const timedCall = (activity) => {
      deliver(activity, 'tool_call', act('limit-command-time', 'change', 'input'));
      activity.flush();
    };
    const skippedFinish = (activity) => {
      activity.decide({
        type: 'finish', role: 'build',
        observations: { facts: { ts_checker_missing: 'no compiler' }, git: { review_sha256: 'x' } },
      }, { actions: [] });
      activity.finish({ accepted: true });
    };
    timedCall(log);
    skippedFinish(log);
    assert.equal(savedKeys.length, 2);

    const resumed = start();
    resumed.log.reset(savedKeys);
    timedCall(resumed.log);
    skippedFinish(resumed.log);
    assert.deepEqual(resumed.lines, []);

    resumed.log.reset();
    timedCall(resumed.log);
    skippedFinish(resumed.log);
    assert.equal(resumed.lines.length, 2);
  });

  it('does not call a cancelled finish held', () => {
    const { lines, log } = start();
    log.finish({ refused: true, reason: 'Cancelled during the second look' });
    log.finish({ accepted: true });
    assert.deepEqual(lines, []);
  });

  it('names the time limits of a rule once, and other actions each time', () => {
    const { lines, log } = start();
    for (let i = 0; i < 2; i += 1) {
      deliver(log, 'tool_call', act('limit-command-time', 'change', 'input'));
      log.flush();
      deliver(log, 'tool_result', act('edit-mismatch'));
      log.flush();
    }
    assert.equal(lines.length, 3);
  });
});
