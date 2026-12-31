import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyze } from './analyze.mjs';
import { gradeSession } from './runner.mjs';

const trial = new URL('./trials/brownfield-blinded-container-inheritance-audit/', import.meta.url);
const read = file => readFileSync(new URL(file, trial), 'utf8');
const plan = JSON.parse(read('plan.json'));
const episodes = read('episodes.jsonl').trim().split('\n').map(line => JSON.parse(line));

test('replaying the recorded assignments reproduces the scorecard and retains the trial date', () => {
  assert.deepEqual(analyze(plan, episodes), JSON.parse(read('result.json')));
  const earlier = episodes.map(row => ({ ...row, date: '2026-01-01' }));
  assert.equal(analyze(plan, earlier).date, '2026-01-01');
});

test('replay rejects changed plans, mixed runs and duplicate or missing assignments', () => {
  const [first, ...rest] = episodes;
  assert.throws(() => analyze({ ...plan, seed: plan.seed + 1 }, episodes), /Plan changed/);
  assert.throws(() => analyze(plan, [{ ...first, planHash: 'different' }, ...rest]), /Inconsistent/);
  assert.throws(() => analyze(plan, [{ ...first, date: '2026-01-01' }, ...rest]), /Inconsistent/);
  assert.throws(() => analyze(plan, [...episodes, first]), /Duplicate assignment/);
  assert.throws(() => analyze(plan, rest), /Missing assignment/);
});

test('provider failures and cutoffs bypass workspace grading and cannot earn paired gains', () => {
  const invalid = gradeSession({ error: 'provider unavailable' }, false);
  const cutoff = gradeSession({ error: 'aborted' }, true);
  assert.equal(invalid.status, 'I');
  assert.equal(cutoff.status, 'C');
  const model = plan.models[0];
  const rows = episodes.map(row => {
    if (row.model !== model || row.arm !== plan.primary[0] || row.status !== 'F') return row;
    return { ...row, ...(row.kind === 'sub_a' ? invalid : cutoff) };
  });
  assert.equal(analyze(plan, rows).byModel[model].decision, 'hold');
});
