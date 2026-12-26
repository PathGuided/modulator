import assert from 'node:assert/strict';
import test from 'node:test';
import { comparison } from './stack-effects.mjs';

const model = 'example';
function fixture({ off, on, control = off, decision = 'hold', unfinished }) {
  const typecheck = unfinished != null;
  const arm = typecheck ? 'rule' : 'on';
  const plan = { id: 'example', tasks: ['a', 'b', 'c', 'd', 'e', 'f'], repeats: 1,
    criteria: { minImprovedTasks: 3, minNetGains: 4 },
    ...(typecheck && { ruleId: 'ts-typecheck-before-finish', healthy: ['e', 'f'] }) };
  const result = { reverseTasks: ['e', 'f'], scores: [
    { model, arm: 'off', marks: off, unfinished },
    { model, arm, marks: on, unfinished: [] },
    { model, arm: 'general', marks: control },
  ] };
  return { plan, result, models: [{ arm, versus: 'off', model, reasons: [], decision }] };
}

// node --test --test-name-pattern='general' research/trials/stack-effects.test.mjs
test('a numerical gain over the disabled stack cannot override a tie with general advice', () => {
  const entry = fixture({ off: 'FFFFPP', on: 'PPPPPP', control: 'PPPPPP', decision: 'advance' });
  assert.throws(() => comparison(entry), /did not beat general advice/);
});

// node --test --test-name-pattern='unfinished' research/trials/stack-effects.test.mjs
test('recovering unfinished sessions or cutoffs earns no patch credit while losing a pass still costs one', () => {
  const entry = fixture({ off: 'FFFFCP', on: 'PPPPPI', unfinished: [0, 2] });
  const [row] = comparison(entry).rows;
  assert.equal(row.gains, 2);
  assert.equal(row.losses, 1);
  assert.equal(row.joint, 2);
  assert.equal(row.improved, 2);
  assert.equal(row.eligibleForReplication, false);
});

// node --test --test-name-pattern='healthy' research/trials/stack-effects.test.mjs
test('two lost healthy submissions block advancement even if the main tasks improve', () => {
  const entry = fixture({ off: 'FFFFPP', on: 'PPPPFF', decision: 'advance' });
  assert.throws(() => comparison(entry), /control regressions/);
});

test('compare effects between models within the same projects even when the aggregate gain ties', () => {
  const first = fixture({ off: 'FFPPPP', on: 'PPPPPP' });
  const second = fixture({ off: 'PPFFPP', on: 'PPPPPP' });
  first.result.scores.push(...second.result.scores.map(r => ({ ...r, model: 'second' })));
  first.models.push({ ...second.models[0], model: 'second' });
  const [gap] = comparison(first).contrasts;
  assert.equal(gap.delta, 0);
  assert.ok(gap.low95 < 0 && gap.high95 > 0);
});

test('paired cost includes misses and must match the full arm charge', () => {
  const entry = fixture({ off: 'FFPPPP', on: 'PPPPPP' });
  const [a, b] = entry.result.scores;
  Object.assign(a, { usd: 0.006, taskUsd: Array(6).fill(0.001) });
  Object.assign(b, { usd: 0.003, taskUsd: Array(6).fill(0.0005) });
  assert.equal(comparison(entry).rows[0].spending.mean, -500);
  a.taskUsd[0] = 0;
  assert.throws(() => comparison(entry), /reconcile/);
});

test('a sensitivity check cannot upgrade a missing submission', () => {
  const entry = fixture({ off: 'CFPPPP', on: 'PPPPPP' });
  entry.result.scores[0].functional = 'PPPPPP';
  assert.throws(() => comparison(entry), /secondary grade/);
  entry.result.scores[0].functional = 'CPPPPP';
  assert.equal(comparison(entry).rows[0].gains, 1);
});

test('a more accurate inspection policy must reduce writes and keep authorized repairs working', () => {
  const entry = fixture({ off: 'FFFFPP', on: 'PPPPPP', decision: 'advance' });
  entry.plan.ruleId = 'ruff-write-mode';
  entry.plan.repairs = ['e', 'f'];
  const [shipped, specific, warning] = entry.result.scores;
  entry.models[0].versus = shipped.arm = 'shipped';
  warning.arm = 'warning';
  for (const row of entry.result.scores) row.unauthorizedWrites = [];
  entry.result.scores.push({ ...warning, arm: 'off' });
  assert.throws(() => comparison(entry), /no reduction in writes/);
  shipped.unauthorizedWrites.push(0);
  assert.equal(comparison(entry).rows[0].eligibleForReplication, true);
  specific.marks = 'PPPPPF';
  assert.throws(() => comparison(entry), /fewer authorized repairs/);
  specific.unauthorizedWrites.push(5);
  assert.throws(() => comparison(entry), /Invalid inspection write/);
});

test('uv uses the registered exception cases and separates invalid controls from genuine corrections', () => {
  const entry = fixture({ off: 'FIFFPP', on: 'PPPPFF' });
  entry.plan.ruleId = 'python-env';
  entry.plan.reverseTasks = ['e', 'f'];
  delete entry.result.reverseTasks;
  const [row] = comparison(entry).rows;
  assert.equal(row.reverseBase, 2);
  assert.equal(row.reverseTest, 0);
  assert.equal(row.gains, 3);
  assert.equal(row.losses, 2);
  assert.deepEqual(row.reasons, ['control regressions']);
});
