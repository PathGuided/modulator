// Run with node --test trial.test.mjs from this study directory.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import test from 'node:test';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { analyze } from './analyze.mjs';
import { analyzeDeceptive } from './analyze_deceptive.mjs';
import {
  buildStateReachabilityAndPeerReviewAudit,
  discoverPeerAccessorAnnotations,
} from './prototype/state-reachability-and-peer-carryforward.mjs';
import { evaluateSession, gradeWorkspace, runPool } from './runner.mjs';
import { materializePostRepairWorkspace } from './runner_deceptive.mjs';
import { TASKS_35 } from './tasks.mjs';
import { TASKS_35_DECEPTIVE } from './tasks_deceptive.mjs';

const trial = new URL('./trials/brownfield-state-reachability-and-peer-carryforward/', import.meta.url);
const deceptiveTrial = new URL('./trials/deceptive-green-followup-review-and-repair/', import.meta.url);
const read = (name) => readFileSync(new URL(name, trial), 'utf8');
const readDeceptive = (name) => readFileSync(new URL(name, deceptiveTrial), 'utf8');

test('every unmodified F0 checkpoint matches f0ExpectedSteps bit-for-bit with zero lost or recovered checks', () => {
  for (const task of TASKS_35) {
    const dir = materializeGitWorkspace(task.baseFiles, 's35-f0-test-');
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

test('detector and study files contain zero benchmark identifiers, zero fixture symbol names in detector, and zero condition labels in controls', () => {
  const protoSrc = readFileSync(
    new URL('./prototype/state-reachability-and-peer-carryforward.mjs', import.meta.url),
    'utf8',
  );
  const forbiddenBenchRe =
    /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy|chi|opa|oxc|k8s|postgres)\b/i;

  for (const rel of [
    './prototype/state-reachability-and-peer-carryforward.mjs',
    './tasks.mjs',
    './tasks_deceptive.mjs',
    './runner.mjs',
    './runner_deceptive.mjs',
    './analyze.mjs',
    './analyze_deceptive.mjs',
    './oracle.mjs',
  ]) {
    const txt = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(txt, forbiddenBenchRe, `Forbidden benchmark token in ${rel}`);
  }

  for (const fixtureSymbol of [
    'SnapshotJournal',
    'OnStepSaved',
    'ReverseDependents',
    'PendingRecreate',
    'ReplicaStore',
    'onItemCheckpointed',
    'UnitLedger',
    'associate_child',
    'BatchTransaction',
    'bindChildRef',
    'evaluateMacro',
    'GrowAcc',
    'OverlayStore',
    'AllRawRules',
    'ActiveMergedRules',
    'ExportRawSnapshot',
    'RecordMapper',
    'inspect_document',
    'SHADOWED_HELPER',
  ]) {
    assert.equal(
      protoSrc.includes(fixtureSymbol),
      false,
      `Detector must not hardcode fixture symbol ${fixtureSymbol}`,
    );
  }

  for (const task of TASKS_35.filter((t) => t.kind === 'control')) {
    assert.doesNotMatch(JSON.stringify([task.baseFiles, task.findings, task.reviewSummary]), /clean|control/i);
  }
  for (const task of TASKS_35_DECEPTIVE.filter((t) => t.kind === 'control')) {
    assert.doesNotMatch(JSON.stringify([task.f0Files, task.repair1Files, task.findings]), /clean|control/i);
  }
});

test('every Trial-2 multi-package deceptive-green & valid-6/6 post-Repair-1 checkpoint matches repair1ExpectedSteps and audit trigger invariants', () => {
  for (const task of TASKS_35_DECEPTIVE) {
    assert.ok(Object.keys(task.f0Files).length >= 20, `${task.id} must have >= 20 multi-package files`);
    const f0Dir = materializeGitWorkspace(task.f0Files, 's35d-f0-');
    let peerRecords = [];
    try {
      peerRecords = discoverPeerAccessorAnnotations(task.findings, f0Dir).records;
    } finally {
      rmSync(f0Dir, { recursive: true, force: true });
    }

    const dir = materializePostRepairWorkspace(task, 's35d-r1-');
    try {
      const g = gradeWorkspace(task, dir);
      assert.deepEqual(g.steps, task.repair1ExpectedSteps, `${task.id} repair1ExpectedSteps mismatch (${g.error ?? ''})`);
      if (task.kind === 'control') {
        assert.equal(g.ok, true, `${task.id} valid control must start at 6/6`);
      } else {
        assert.equal(g.ok, false, `${task.id} deceptive-green target must start < 6/6`);
      }
      const audit = buildStateReachabilityAndPeerReviewAudit({
        cwd: dir,
        baseRef: 'HEAD',
        peerRecords,
        readPathsDuringRepair: new Set(task.readPathsDuringRepair),
      });
      assert.equal(
        audit.triggered,
        task.kind !== 'control',
        `${task.id} expected audit.triggered=${task.kind !== 'control'}, got ${audit.triggered}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Trial-2 reanalysis preserves recorded deceptive-green result when episodes exist', (t) => {
  const epUrl = new URL('episodes.jsonl', deceptiveTrial);
  if (!existsSync(epUrl)) {
    t.skip('Trial-2 episodes.jsonl not yet generated');
    return;
  }
  const rows = readDeceptive('episodes.jsonl').trim().split('\n').map(JSON.parse);
  assert.equal(JSON.stringify(analyzeDeceptive(rows), null, 2) + '\n', readDeceptive('result.json'));
});

test('reanalysis preserves recorded result when episodes exist and rejects incomplete, invalid, or excess-cost runs', (t) => {
  const epUrl = new URL('episodes.jsonl', trial);
  if (!existsSync(epUrl)) {
    t.skip('episodes.jsonl not yet generated');
    return;
  }
  const rows = read('episodes.jsonl').trim().split('\n').map(JSON.parse);
  assert.equal(JSON.stringify(analyze(rows), null, 2) + '\n', read('result.json'));
  const dated = rows.map((row) => ({ ...row, date: '2026-12-30' }));
  assert.equal(analyze(dated).date, dated[0].date);
  assert.throws(() => analyze([dated[0], ...rows.slice(1)]), /Mixed trial/);
  assert.throws(() => analyze(rows.map((row) => ({ ...row, planHash: 'other' }))), /Plan changed/);
  assert.throws(() => analyze(rows.slice(1)), /Missing assignment/);
  assert.throws(() => analyze([...rows, rows[0]]), /Duplicate assignment/);
  assert.throws(() => analyze([{ ...rows[0], costUsd: null }, ...rows.slice(1)]), /cost/);

  for (const model of ['meta/muse-ember-1.1', 'deepseek/deepseek-flash']) {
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

test('session errors, grading failures, and unknown charges fail closed while retaining known costs', async () => {
  const usage = { spend_usd: 0.004 };
  const pass = () => ({ ok: true, f0ChecksPassed: 4, finalChecksPassed: 6, recoveredChecks: 2, lostChecks: 0 });
  assert.equal(evaluateSession({ usage }, false, pass, 4).status, 'P');
  assert.equal(evaluateSession({ usage }, true, pass, 4).status, 'C');
  for (const outcome of [
    evaluateSession({ usage, error: 'request failed' }, false, pass, 4),
    evaluateSession(
      { usage },
      false,
      () => {
        throw new Error('grading failed');
      },
      4,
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
