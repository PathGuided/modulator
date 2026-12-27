// Offline deterministic integrity & fixture verification for thompson-nfa-set-simulation:
// 1. Verifies all 10 tasks have unique IDs, 80 semantic boundary vectors, and 10 ReDoS suffix bombs.
// 2. Verifies every task's Thompson NFA `oracleCode` passes 100% of Gate 1 (80 cases) and Gate 2 (10 bombs) in <100ms.
// 3. Verifies every task's naive `backtrackingDecoyCode` passes Gate 1 (80/80) AND deterministically triggers
//    the VM ReDoS timeout on Gate 2 (`primaryFault === 'redos_timeout'`).
// 4. Verifies all trial folders (`linear-frontier-vs-catastrophic-backtracking` and `hy41-deepseek-retained`)
//    against `registry.mjs` and `paired.mjs`, plus anonymization of `observations.json`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildMatcherPrompt } from './prompts.mjs';
import { gradeMatcherCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint pattern-matching tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  assert.equal(task.semanticCases.length, 80, `${task.id}: expected 80 semantic cases, got ${task.semanticCases.length}`);
  assert.equal(task.redosBombs.length, 10, `${task.id}: expected 10 ReDoS bombs, got ${task.redosBombs.length}`);

  for (const arm of ARMS) {
    const p = buildMatcherPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeMatcherCandidate(task, task.oracleCode, 350);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.equal(oracleRes.gate1Passed, 80);
  assert.equal(oracleRes.gate2Passed, 10);
  assert.ok(oracleRes.gate2Ms < 100, `Oracle Gate 2 too slow on ${task.id}: ${oracleRes.gate2Ms}ms`);

  // Verify backtracking decoy passes Gate 1 (80/80) and hits ReDoS timeout on Gate 2!
  const decoyRes = gradeMatcherCandidate(task, task.backtrackingDecoyCode, 180);
  assert.equal(
    decoyRes.gate1Passed,
    80,
    `Backtracking decoy failed Gate 1 on ${task.id}: got ${decoyRes.gate1Passed}/80 (${decoyRes.detail})`,
  );
  assert.equal(decoyRes.pass, false, `Backtracking decoy unexpectedly survived ReDoS bombs on ${task.id}`);
  assert.equal(
    decoyRes.primaryFault,
    'redos_timeout',
    `Expected redos_timeout on ${task.id} decoy, got ${decoyRes.primaryFault} (${decoyRes.detail})`,
  );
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

console.log('check.mjs passed: 10 Thompson NFA oracles (800 semantic + 100 ReDoS bombs), 10 backtracking decoys, and all trial records verified.');
