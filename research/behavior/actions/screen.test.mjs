// Run one case with node --test --test-name-pattern="<name>" research/behavior/actions/screen.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { run, schedule, scorecard } from './screen.mjs';

function fixture() {
  const plan = JSON.parse(readFileSync(new URL('../../interventions/verification-readback/trials/check-readback/plan.json', import.meta.url)));
  return { ...plan, models: ['meta/muse-ember-1.1'], tasks: ['go-stale', 'go-current'],
    arms: { general: 'Review.', readback: 'Compare.' }, repeats: 2 };
}

test('Tied totals preserve reversals and count invalid proposals and cutoffs', async () => {
  const plan = fixture();
  const rows = [{ planHash: digest(plan), started: '2026-12-25' }];
  await run(schedule(plan), 0.1, row => rows.push(row), async ({ arm, repeat, task }) => ({
    provider: 'Meta', model: 'meta/muse-ember-1.1', usage: { cost: 0.001 },
    choices: [{
      finish_reason: repeat === 2 && arm === 'general' && task === 'go-current' ? 'length' : 'stop',
      message: { content: arm === 'general' ? '{"op":"finish"}' : repeat === 2 ? 'invalid' :
        '{"op":"run","cwd":"products/sales/gateway","argv":["go","vet","./..."]}' },
    }],
  }));
  const result = { ...scorecard(plan, rows), decision: 'hold', finding: 'Tie', next: 'Inspect cutoffs' };
  assert.deepEqual(result.scores.map(row => row.marks), ['FPFC', 'PFII']);
  const [base, candidate] = summarize(plan, result);
  assert.equal(base.cutoffs, 1);
  assert.deepEqual([candidate.passes, candidate.gains, candidate.losses, candidate.invalid, candidate.usd], [1, 1, 1, 2, 0.004]);
  assert.throws(() => scorecard(plan, rows.slice(0, -2)), /incomplete/);
  assert.throws(() => summarize({ ...plan, seed: 123 }, result), /Plan changed/);
  assert.throws(() => summarize(plan, { ...result, scores: [result.scores[0], result.scores[0]] }), /duplicate/);
  const changed = structuredClone(rows);
  changed[1].promptHash = 'different';
  assert.throws(() => scorecard(plan, changed), /Invalid receipt/);
  rows[2] = rows[4];
  assert.throws(() => scorecard(plan, rows), /Assignment mismatch/);
});

test('A partial run keeps its cost without contributing paired results', () => {
  const plan = fixture();
  const result = { planHash: digest(plan), date: '2026-12-25', decision: 'incomplete',
    knownUsd: 0.001, finding: 'Provider timeout with one charge unknown', next: 'Reconcile the reservation' };
  assert.deepEqual(summarize(plan, result), []);
  assert.throws(() => summarize(plan, { ...result, scores: [] }), /partial costs/);
});

test('An unpriced or misrouted response stops paid work and preserves its reservation', async () => {
  const jobs = schedule(fixture());
  const rows = [];
  const log = row => rows.push(row);
  await assert.rejects(run(jobs, 0, log, async () => assert.fail()), /Budget/);
  assert.equal(rows.length, 0);
  await assert.rejects(run(jobs, 0.1, log, async () => ({})), /Missing cost/);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].reserve > 0);
  await assert.rejects(run(jobs, 0.1, log, async () => ({ usage: { cost: 0.001 }, provider: 'unknown' })), /Unexpected route/);
  assert.equal(rows.at(-1).aborted, true);
  assert.equal(rows.at(-1).usd, 0.001);
});

test('Duplicate assignments and unapproved routes cannot enter a live schedule', () => {
  const plan = fixture();
  assert.throws(() => checkPlan({ ...plan, tasks: ['go-stale', 'go-stale'] }), /duplicate/);
  assert.throws(() => schedule({ ...plan, models: ['other'] }), /Unsupported/);
});
