// Run one test with node --test --test-name-pattern="<name>" research/trials/paired.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from './paired.mjs';
import { summarize } from './registry.mjs';

function fixture() {
  const plan = JSON.parse(readFileSync(new URL('./plan.example.json', import.meta.url)));
  plan.repeats = 2;
  const { planHash, jobs } = assignments(plan);
  const outcomes = jobs.map(job => ({ ...job, mark: 'P', usd: 0.001 }));
  return { plan, run: { planHash, date: '2026-12-25', outcomes } };
}

test('A tie can hide a gain and a regression on different tasks', () => {
  const { plan, run } = fixture();
  for (const row of run.outcomes.reverse()) {
    if (row.model !== plan.models[0]) continue;
    const marks = row.arm === 'silence' ? 'FPFC' : 'PFII';
    row.mark = marks[2 * (row.repeat - 1) + plan.tasks.indexOf(row.task)];
  }
  const result = { ...score(plan, run), finding: 'Tie', next: 'Inspect invalid answers', decision: 'hold' };
  const [base, candidate, , other] = summarize(plan, result);
  assert.equal(base.cutoffs, 1);
  assert.deepEqual([candidate.passes, candidate.gains, candidate.losses, candidate.invalid, candidate.usd], [1, 1, 1, 2, 0.004]);
  assert.equal(other.passes, 4);
  assert.throws(() => summarize(plan, { ...result, scores: result.scores.slice(1) }), /Incomplete/);
});

test('A plan edit, duplicate, incomplete block or unpriced call invalidates a comparison', () => {
  const { plan, run } = fixture();
  assert.throws(() => score({ ...plan, seed: 23 }, run), /Plan changed/);
  assert.throws(() => score(plan, { ...run, outcomes: run.outcomes.slice(1) }), /Missing assignment/);
  run.outcomes[0].usd = null;
  assert.throws(() => score(plan, run), /cost/);
  run.outcomes[0] = run.outcomes[1];
  assert.throws(() => score(plan, run), /Duplicate/);
});

test('Partial trials preserve known spend without contributing paired results', () => {
  const { plan, run } = fixture();
  const result = { planHash: run.planHash, date: run.date, knownUsd: 0.001, decision: 'incomplete',
    finding: 'Timeout with one charge unknown', next: 'Reconcile the reservation' };
  assert.deepEqual(summarize(plan, result), []);
  assert.throws(() => summarize(plan, { ...result, scores: [] }), /partial costs/);
});
