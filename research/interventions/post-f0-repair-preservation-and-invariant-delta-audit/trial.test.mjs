// Run with node --test trial.test.mjs from this study directory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyze } from './analyze.mjs';
import { evaluateSession, runPool } from './runner.mjs';
import { TASKS_28 } from './tasks.mjs';

const trial = new URL('./trials/brownfield-blinded-post-f0-preservation-audit/', import.meta.url);
const read = name => readFileSync(new URL(name, trial), 'utf8');
const rows = read('episodes.jsonl').trim().split('\n').map(JSON.parse);

test('reanalysis preserves the recorded result and rejects incomplete or mixed runs', () => {
  assert.equal(JSON.stringify(analyze(rows), null, 2) + '\n', read('result.json'));
  const dated = rows.map(row => ({ ...row, date: '2026-12-30' }));
  assert.equal(analyze(dated).date, dated[0].date);
  assert.throws(() => analyze([dated[0], ...rows.slice(1)]), /Mixed trial/);
  assert.throws(() => analyze(rows.map(row => ({ ...row, planHash: 'other' }))), /Plan changed/);
  assert.throws(() => analyze(rows.slice(1)), /Missing assignment/);
  assert.throws(() => analyze([...rows, rows[0]]), /Duplicate assignment/);
  assert.throws(() => analyze([{ ...rows[0], costUsd: null }, ...rows.slice(1)]), /cost/);
});

test('invalid stock runs, cutoffs and excess cost cannot establish an advance', () => {
  const model = 'meta/muse-ember-1.1';
  const decision = episodes => analyze(episodes).byModel[model].decision;
  assert.equal(decision(rows), 'advance');
  for (const status of ['I', 'C']) {
    const affected = rows.map(row => row.model === model && row.arm === 'stock' && row.kind === 'sub_b'
      ? { ...row, status } : row);
    assert.equal(decision(affected), 'hold');
  }
  const expensive = rows.map(row => row.model === model && row.arm !== 'stock'
    ? { ...row, costUsd: 0.02 } : row);
  assert.equal(decision(expensive), 'hold');
});

test('session errors and grading failures retain known charges without credit for clean controls', () => {
  const usage = { spend_usd: 0.003 };
  const pass = () => ({ ok: true, discriminatingTest: false });
  assert.equal(evaluateSession({ usage }, false, pass).status, 'P');
  assert.equal(evaluateSession({ usage }, true, pass).status, 'C');
  for (const outcome of [
    evaluateSession({ usage, error: 'request failed' }, false, pass),
    evaluateSession({ usage }, false, () => { throw new Error('grading failed'); }),
  ]) {
    assert.equal(outcome.status, 'I');
    assert.equal(outcome.costUsd, usage.spend_usd);
  }
});

test('unknown charges stop new assignments and allow active jobs to finish', async () => {
  const events = [];
  await assert.rejects(runPool([1, 2, 3], async job => {
    events.push(job);
    if (job === 1) return evaluateSession({ usage: { spend_usd: null } }, false);
    await new Promise(resolve => setImmediate(resolve));
    events.push('finished');
  }, 2), /Unknown session cost/);
  assert.deepEqual(events, [1, 2, 'finished']);
});

test('control workspaces omit condition labels from visible paths and contents', () => {
  for (const task of TASKS_28.filter(task => task.kind === 'control')) {
    assert.doesNotMatch(JSON.stringify([task.baseFiles, task.startFiles, task.reviewPrompt]), /clean|control/i);
  }
});
