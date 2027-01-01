// Run with node --test trial.test.mjs from this study directory.
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import test from 'node:test';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { analyze } from './analyze.mjs';
import { evaluateSession, gradeWorkspace, runPool } from './runner.mjs';
import { TASKS_34 } from './tasks.mjs';

const trial = new URL('./trials/brownfield-displaced-hook-and-durable-parity/', import.meta.url);
const read = (name) => readFileSync(new URL(name, trial), 'utf8');

test('every unmodified F0 checkpoint matches f0ExpectedSteps bit-for-bit with zero lost or recovered checks', () => {
  for (const task of TASKS_34) {
    const dir = materializeGitWorkspace(task.baseFiles, 's34-f0-test-');
    try {
      const g = gradeWorkspace(task, dir);
      assert.equal(g.ok, false, `${task.id} must have at least one failing check at F0`);
      assert.deepEqual(g.steps, task.f0ExpectedSteps, `${task.id} F0 steps mismatch`);
      assert.equal(g.lostChecks, 0);
      assert.equal(g.recoveredChecks, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('detector source contains zero fixture symbol names and control workspaces omit condition labels', () => {
  const protoSrc = readFileSync(
    new URL('./prototype/displaced-hook-and-durable-parity-audit.mjs', import.meta.url),
    'utf8',
  );
  for (const fixtureSymbol of [
    'enableBulkhead',
    'attachMiddleware',
    'ServiceRegistry',
    'trace_spans',
    'timeout_guard',
    'TaskCatalog',
    'resolve_dependencies',
    'compileRolloutPlan',
    'OpenCheckpointStore',
    'runMigrationBatch',
    'markDependentViewsStale',
    'evaluateWindowQuota',
    'summarize_invoice',
  ]) {
    assert.equal(
      protoSrc.includes(fixtureSymbol),
      false,
      `Detector must not hardcode fixture symbol ${fixtureSymbol}`,
    );
  }
  for (const task of TASKS_34.filter((t) => t.kind === 'control')) {
    assert.doesNotMatch(JSON.stringify([task.baseFiles, task.findings, task.reviewSummary]), /clean|control/i);
  }
});

test('reanalysis preserves the recorded result and rejects incomplete, invalid, or excess-cost runs', () => {
  const rows = read('episodes.jsonl').trim().split('\n').map(JSON.parse);
  assert.equal(JSON.stringify(analyze(rows), null, 2) + '\n', read('result.json'));
  const dated = rows.map((row) => ({ ...row, date: '2026-12-30' }));
  assert.equal(analyze(dated).date, dated[0].date);
  assert.throws(() => analyze([dated[0], ...rows.slice(1)]), /Mixed trial/);
  assert.throws(() => analyze(rows.map((row) => ({ ...row, planHash: 'other' }))), /Plan changed/);
  assert.throws(() => analyze(rows.slice(1)), /Missing assignment/);
  assert.throws(() => analyze([...rows, rows[0]]), /Duplicate assignment/);
  assert.throws(() => analyze([{ ...rows[0], costUsd: null }, ...rows.slice(1)]), /cost/);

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
      row.model === model && row.arm !== 'stock' ? { ...row, costUsd: 0.04 } : row,
    );
    assert.notEqual(decision(expensive), 'advance');
  }
});

test('session errors, grading failures, and unknown charges fail closed while retaining known costs', async () => {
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
