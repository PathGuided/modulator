// Offline deterministic verification for cahill-ssi-rw-antidependency:
// 1. Verifies all 10 MVCC domain-store tasks have unique IDs and valid 4-gate verification scripts.
// 2. Verifies every task's Kung-Cahill `oracleCode` passes all 4 gates (Gate 1..4).
// 3. Verifies every task's `wwSnapshotDecoyCode` (Write-Write First-Committer-Wins Snapshot Isolation)
//    passes Gate 1 & Gate 4 while failing Gate 2 (`write_skew_escaped`) and Gate 3 (`phantom_skew_escaped`).
// 4. Verifies every task's `coarseLockDecoyCode` (Global/Coarse Version Lock) passes Gates 1..3 while
//    failing Gate 4 (`false_abort_coarse_lock`).
// 5. Verifies all trial folders (`write-skew-and-phantom-serialization` and `hy41-deepseek-retained`)
//    against `registry.mjs` and `paired.mjs`, plus anonymization of `observations.json`.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildSsiPrompt } from './prompts.mjs';
import { gradeSsiCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint MVCC SSI tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildSsiPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeSsiCandidate(task, task.oracleCode, 450);
  assert.equal(
    oracleRes.pass,
    true,
    `Kung-Cahill oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true, g4: true });

  const wwRes = gradeSsiCandidate(task, task.wwSnapshotDecoyCode, 450);
  assert.equal(wwRes.pass, false, `WW-only decoy unexpectedly passed ${task.id}`);
  assert.deepEqual(
    wwRes.gates,
    { g1: true, g2: false, g3: false, g4: true },
    `Unexpected WW-only decoy gate vector on ${task.id}: ${JSON.stringify(wwRes)}`,
  );
  assert.equal(wwRes.primaryFault, 'write_skew_escaped');

  const lockRes = gradeSsiCandidate(task, task.coarseLockDecoyCode, 450);
  assert.equal(lockRes.pass, false, `Coarse-lock decoy unexpectedly passed ${task.id}`);
  assert.deepEqual(
    lockRes.gates,
    { g1: true, g2: true, g3: true, g4: false },
    `Unexpected coarse-lock decoy gate vector on ${task.id}: ${JSON.stringify(lockRes)}`,
  );
  assert.equal(lockRes.primaryFault, 'false_abort_coarse_lock');
}

// Reference-only regressions, separate from the four gates used to score the trial.
const dag = TASKS.find(t => t.id === 'dag-workflow-cycle-editor');
const createStore = vm.runInNewContext(dag.oracleCode + '\ncreateWorkflowDagStore', {}, { timeout: 450 });
const ab = { workspaceId: 'w', fromNode: 'A', toNode: 'B' };
const ba = { workspaceId: 'w', fromNode: 'B', toNode: 'A' };
{
  const store = createStore();
  const first = store.begin(), second = store.begin();
  store.putEdge(first, 'ab', ab);
  store.putEdge(second, 'ba', ba);
  assert.equal(store.hasPath(first, 'w', 'A', 'A'), false);
  assert.equal(store.hasPath(second, 'w', 'A', 'A'), false);
  assert.equal(store.commit(first).committed, true);
  assert.equal(store.commit(second).conflict, true, 'the second reader would see a cycle');
  assert.equal(store.getEdge(store.begin(), 'ba'), null);
}
{
  const store = createStore();
  const first = store.begin(), second = store.begin();
  assert.equal(store.getEdge(first, 'ba'), null);
  assert.equal(store.getEdge(second, 'ab'), null);
  store.putEdge(first, 'ab', ab);
  store.putEdge(second, 'ba', ba);
  assert.equal(store.commit(first).committed, true);
  assert.equal(store.commit(second).conflict, true, 'the missing edge was inserted');
}

const trialsRoot = new URL('./trials/', import.meta.url);
const folders = readdirSync(trialsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
assert.ok(folders.length >= 1, 'Expected at least one trial directory');

for (const folder of folders) {
  const trialDir = new URL(`./${folder}/`, trialsRoot);
  const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
  checkPlan(plan);
  assert.equal(plan.id, folder);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.deepEqual(Object.keys(plan.arms), ARMS);

  const resUrl = new URL('./result.json', trialDir);
  const obsUrl = new URL('./observations.json', trialDir);
  if (existsSync(resUrl)) {
    const result = JSON.parse(readFileSync(resUrl, 'utf8'));
    const rows = summarize(plan, result);
    if (result.decision === 'incomplete') {
      assert.equal(existsSync(obsUrl), false, 'Incomplete trial must not commit partial observations.json');
    } else {
      assert.equal(rows.length, plan.models.length * Object.keys(plan.arms).length);
      assert.equal(existsSync(obsUrl), true, `Scored trial ${folder} missing observations.json`);
      const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
      assert.equal(obs.planHash, digest(plan), `${folder} observations.json planHash mismatch`);
      for (const o of obs.outcomes) {
        assert.equal(Object.hasOwn(o, 'rawReply'), false, 'Raw model prose must not appear in observations.json');
        assert.equal(Object.hasOwn(o, 'text'), false, 'Raw model text must not appear in observations.json');
      }
      const recomputed = score(plan, obs);
      assert.deepEqual(result.scores, recomputed.scores, `${folder} result.json scores diverge from paired.mjs score()`);
    }
  }
}

console.log('check.mjs passed: 10 Kung-Cahill SSI oracles, 10 WW-Snapshot decoys, 10 Coarse-Lock decoys, and all trial records verified.');
