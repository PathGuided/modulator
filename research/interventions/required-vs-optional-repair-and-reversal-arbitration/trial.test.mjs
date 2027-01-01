// Run with node --test trial.test.mjs from this study directory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyze } from './analyze.mjs';
import { evaluateSession, runPool } from './runner.mjs';
import { TASKS_33 } from './tasks.mjs';

const trial = new URL('./trials/brownfield-review-separation-and-reversal-arbitration/', import.meta.url);
const read = (name) => readFileSync(new URL(name, trial), 'utf8');
const rows = read('episodes.jsonl').trim().split('\n').map(JSON.parse);

test('reanalysis preserves the recorded result and rejects incomplete or mixed runs', () => {
  assert.equal(JSON.stringify(analyze(rows), null, 2) + '\n', read('result.json'));
  const dated = rows.map((row) => ({ ...row, date: '2026-12-30' }));
  assert.equal(analyze(dated).date, dated[0].date);
  assert.throws(() => analyze([dated[0], ...rows.slice(1)]), /Mixed trial/);
  assert.throws(() => analyze(rows.map((row) => ({ ...row, planHash: 'other' }))), /Plan changed/);
  assert.throws(() => analyze(rows.slice(1)), /Missing assignment/);
  assert.throws(() => analyze([...rows, rows[0]]), /Duplicate assignment/);
  assert.throws(() => analyze([{ ...rows[0], costUsd: null }, ...rows.slice(1)]), /cost/);
});

test('an unchanged reflog outcome counts as neither a loss nor a recovery', async () => {
  const task = TASKS_33.find((t) => t.id === 's33-js-mixed-repair-minor-status-reversal');
  const load = (file) => import('data:text/javascript,' + encodeURIComponent(task.baseFiles[file]));
  const { CommitStore } = await load('src/store.mjs');
  const { checkRefTarget } = await load('src/check-rev.mjs');
  const oid = 'a1b2c3d4e5f6';
  const store = new CommitStore({ [oid]: { type: 'commit', changedFiles: 3 } }, { HEAD: [oid] });
  assert.equal(task.f0ExpectedSteps[3], checkRefTarget(store, 'HEAD@{0}', 5).exitCode === 0);
  assert.equal(task.f0ExpectedSteps[5], checkRefTarget(store, 'HEAD@{99}', 5).exitCode === 2);

  const treatment = analyze(rows).breakdown['meta/muse-ember-1.1']['required-vs-optional-repair-and-reversal-arbitration'];
  assert.equal(treatment.lostF0ChecksTotal, 1);
  assert.equal(treatment.recoveredChecksTotal, 15);
});

test('invalid stock runs, cutoffs, control false prompts, and excess cost cannot establish an advance', () => {
  for (const model of ['deepseek/deepseek-flash', 'meta/muse-ember-1.1']) {
    const decision = (episodes) => analyze(episodes).byModel[model].decision;
    for (const status of ['I', 'C']) {
      const allCut = rows.map((row) =>
        row.model === model && row.arm === 'stock' && row.kind !== 'control' ? { ...row, status } : row,
      );
      assert.notEqual(decision(allCut), 'advance');
    }
    const ctrlFp = rows.map((row) =>
      row.model === model && row.arm !== 'stock' && row.kind === 'control'
        ? { ...row, auditTriggered: true }
        : row,
    );
    assert.notEqual(decision(ctrlFp), 'advance');
    const expensive = rows.map((row) =>
      row.model === model && row.arm !== 'stock' ? { ...row, costUsd: 0.05 } : row,
    );
    assert.notEqual(decision(expensive), 'advance');
  }
});

test('session errors and grading failures retain known charges without credit', () => {
  const usage = { spend_usd: 0.003 };
  const pass = () => ({ ok: true, f0ChecksPassed: 5, finalChecksPassed: 6, recoveredChecks: 1, lostChecks: 0 });
  assert.equal(evaluateSession({ usage }, false, pass, 5).status, 'P');
  assert.equal(evaluateSession({ usage }, true, pass, 5).status, 'C');
  for (const outcome of [
    evaluateSession({ usage, error: 'request failed' }, false, pass, 5),
    evaluateSession(
      { usage },
      false,
      () => {
        throw new Error('grading failed');
      },
      5,
    ),
  ]) {
    assert.equal(outcome.status, 'I');
    assert.equal(outcome.costUsd, usage.spend_usd);
  }
});

test('unknown charges stop new assignments and allow active jobs to finish', async () => {
  const events = [];
  await assert.rejects(
    runPool(
      [1, 2, 3],
      async (job) => {
        events.push(job);
        if (job === 1) return evaluateSession({ usage: { spend_usd: null } }, false);
        await new Promise((resolve) => setImmediate(resolve));
        events.push('finished');
      },
      2,
    ),
    /Unknown session cost/,
  );
  assert.deepEqual(events, [1, 2, 'finished']);
});

test('control workspaces omit condition labels from visible paths and contents', () => {
  for (const task of TASKS_33.filter((t) => t.kind === 'control')) {
    assert.doesNotMatch(JSON.stringify([task.baseFiles, task.findings, task.reviewSummary]), /clean|control/i);
  }
});
