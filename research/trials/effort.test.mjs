// Run one case with node --test --test-name-pattern="<name>" research/trials/effort.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPlan, digest, studies} from './registry.mjs';
import {effortReport, lookup, pairedEffort, receipts} from './effort.mjs';
import {read} from '../interventions/reasoning-exit/screen.mjs';

test('Repeated tasks distinguish corrections from cutoff and invalid recoveries', () => {
  const plan = {tasks: ['a','b'], primary: ['base','test']};
  const row = pairedEffort(plan, [
    {model: 'm', arm: 'test', marks: 'PPPC', usd: 6},
    {model: 'm', arm: 'base', marks: 'FCIP', usd: 2},
  ], 'm');
  assert.deepEqual([row.corrections, row.cutoffRecoveries, row.invalidRecoveries, row.losses], [1,1,1,1]);
  assert.deepEqual(row.pairs[2], {task: 'a', repeat: 2, control: 'I', reduced: 'P'});
  assert.equal(row.reduced.usdPerPass, 2);
});

test('A comparison needs distinct ordered levels and a fixed route for each model', () => {
  const plan = read('contracts', 'plan');
  const route = plan.effort.routes[plan.models[0]];
  route.levels.reduced = 'low';
  assert.throws(() => checkPlan(plan), /higher then lower/);
  delete plan.effort.routes[plan.models[0]];
  assert.throws(() => checkPlan(plan), /Invalid reasoning/);
});

test('A receipt cannot claim another pin or effort despite a valid scorecard', () => {
  const plan = read('contracts', 'plan');
  const log = read('contracts', 'observations');
  const result = read('contracts', 'result');
  const check = () => receipts(plan, result, log, [{...plan.effort, arms: plan.primary}]);
  const {call} = log.outcomes[0];
  const pin = call.pin;
  call.pin = 'other';
  result.observationsHash = digest(log);
  assert.throws(check, assert.AssertionError);
  call.pin = pin;
  call.effort = 'none';
  result.observationsHash = digest(log);
  assert.throws(check, assert.AssertionError);
});

test('Swapping two passing calls cannot move token usage between tasks undetected', () => {
  const plan = read('contracts', 'plan');
  const log = read('contracts', 'observations');
  const result = read('contracts', 'result');
  const [a, b] = log.outcomes.filter(r => r.model === plan.models[0] && r.arm === 'low');
  [a.call, b.call] = [b.call, a.call];
  [a.usd, b.usd] = [b.usd, a.usd];
  assert.throws(() => receipts(plan, result, log, [{...plan.effort, arms: plan.primary}]), /observations changed/);
});

test('Lookups preserve cap reversals, exact pins and task-specific usage without promoting a single task', () => {
  const rows = effortReport([...studies()].filter(e => ['reasoning-exit/declarations','reasoning-exit/headroom'].includes(e.key)));
  const target = {model: 'mistralai/mistral-5-nano', pin: 'mistral/contributor', workload: 'typescript-union-full'};
  assert.deepEqual(lookup(rows, {...target, pin: 'mistral/zdr'}), []);
  assert.deepEqual(lookup(rows, {...target, maxTokens: 2048}), []);
  assert.deepEqual(lookup(rows, {...target, task: 'unseen'}), []);
  assert.equal(lookup(rows, {...target, maxTokens: 1536})[0].decision, 'advance');
  assert.equal(lookup(rows, {...target, maxTokens: 3072})[0].decision, 'hold');
  const [one] = lookup(rows, {model: 'meta/muse-ember-1.1', task: 'caption-source', maxTokens: 1536});
  assert.equal(one.decision, undefined);
  assert.equal(one.pairs.length, 1);
  assert.deepEqual(one.pairs[0].usage.map(u => u.output), [1600,1267]);
});

test('Historical contrasts never inherit a decision about changing both effort and format', () => {
  const rows = effortReport([...studies()].filter(e => e.key === 'reasoning-exit/retention'));
  const matches = lookup(rows, {model: 'tencent/hy4.1-flash'});
  assert.deepEqual(matches.map(r => [r.arms, r.decision]), [
    [['low','off'], null], [['lowKeep','offKeep'], null],
  ]);
});
