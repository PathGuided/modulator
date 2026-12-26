// Run one test with node --test --test-name-pattern="<name>" research/trials/paired.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from './paired.mjs';
import { measureOffsets } from './offsets.mjs';
import { checkRetained, summarize } from './registry.mjs';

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

test('Scoring and registration require a real UTC calendar date', () => {
  const { plan, run } = fixture();
  const result = { ...score(plan, { ...run, date: '2024-02-29' }), finding: 'Tie', next: 'Repeat', decision: 'hold' };
  assert.equal(summarize(plan, result).length, 4);
  for (const date of ['2025-02-29', '2026-13-01', ['2026-01-01']]) {
    assert.throws(() => score(plan, { ...run, date }), /UTC start date/);
    assert.throws(() => summarize(plan, { ...result, date }), /UTC start date/);
  }
});

test('An exact-budget trial costs the same in any completion order', () => {
  const plan = { ...fixture().plan, repeats: 1250, budgetUsd: 1000 };
  const { jobs, planHash } = assignments(plan);
  const outcomes = jobs.map((job, i) => ({ ...job, mark: 'P', usd: i % 2 ? 0.01 : 0.19 }));
  const run = { planHash, date: '2026-12-25', outcomes };
  const result = score(plan, run);
  outcomes.sort((a, b) => a.usd - b.usd);
  assert.deepEqual(score(plan, run), result);
  const report = { ...result, finding: 'Tie', next: 'Repeat', decision: 'hold' };
  assert.equal(summarize(plan, report).length, 4);
  outcomes[0].usd += 0.01;
  assert.throws(() => score(plan, run), /Budget exceeded/);
  report.scores[0].usd += 0.01;
  assert.throws(() => summarize(plan, report), /Budget exceeded/);
});

test('an interrupted shuffle removes a whole repeat on both routes and leaves later job order intact', () => {
  const initial = { ...fixture().plan, stage: 'build', repeats: 3 };
  const { planHash, jobs } = assignments(initial);
  for (const omit of [1, 2, 3]) {
    const subset = { ...initial, id: 'complete-blocks', design: 'retrospective', repeats: 2,
      interruption: { study: initial.id, planHash, omit } };
    const expected = jobs.filter(j => j.repeat !== omit)
      .map(j => ({ ...j, repeat: j.repeat > omit ? j.repeat - 1 : j.repeat }));
    const matched = assignments(subset);
    assert.notEqual(matched.planHash, planHash);
    assert.deepEqual(matched.jobs, expected);
    assert.throws(() => assignments({ ...subset, design: 'prospective' }), /interrupted/);
    assert.throws(() => assignments({ ...subset, interruption: { ...subset.interruption, omit: 4 } }), /interrupted/);
  }
});

test('retaining a block requires a recorded stop and the same full design', () => {
  const original = { ...fixture().plan, stage: 'build', reverseTasks: ['case-b'] };
  const { planHash } = assignments(original);
  const stopped = { planHash, date: '2026-12-26', knownUsd: 0.01, decision: 'incomplete',
    finding: 'Transport timeout', next: 'Keep the first block' };
  const subset = { ...original, id: 'whole', ruleId: original.id, design: 'retrospective', repeats: 1,
    interruption: { study: original.id, planHash, omit: 2 } };
  checkRetained(subset, original, stopped);
  assert.throws(() => checkRetained(subset, original, { ...stopped, decision: 'hold' }), /interrupted source/);
  assert.throws(() => checkRetained({ ...subset, reverseTasks: [] }, original, stopped), /Changed trial/);
  const arms = Object.fromEntries(Object.entries(subset.arms).reverse());
  assert.throws(() => checkRetained({ ...subset, arms }, original, stopped), /Changed trial/);
  assert.throws(() => checkRetained({ ...subset, seed: subset.seed + 1 }, original, stopped), /Changed trial/);
  assert.throws(() => checkRetained(subset, { ...original, seed: original.seed + 1 }, stopped), /interrupted source/);
});

test('The measured combination can reverse token savings from a change in isolation', () => {
  const {plan} = fixture();
  plan.arms = {base:'Original', first:'Reasoning', second:'Filter', both:'Combined'};
  plan.primary = ['base','both'];
  const {jobs, planHash} = assignments(plan);
  const outcomes = jobs.map(job => ({
    ...job, usd: 0.001, elapsedMs: 4, mark: job.task === 'go-current' ? 'P' : 'C',
    call: {input: ['both','second'].includes(job.arm) ? 5 : 10,
      output: {base:2, first:10, second:2, both:20}[job.arm], reasoningTokens:1},
  }));
  const measure = () => measureOffsets(plan, {planHash, date:'2026-12-26', outcomes}, 'first', 'second');
  const report = measure().offsets[plan.models[0]];
  assert.equal(report.secondChange.tokens, -20);
  assert.equal(report.secondGivenFirst.tokens, 20);
  assert.equal(report.net.tokens, 52);
  assert.equal(report.totals.both.passes, 2);
  delete outcomes[0].call.output;
  assert.throws(measure, /token counts/);
});
