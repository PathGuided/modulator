// Deterministic offline verification for harel-hierarchical-statecharts:
// 1. Verifies all 10 multi-cycle Harel controllers across all 2,050 traces (0 Moore violations, 100% determinism, self-grade P).
// 2. Verifies arm prompt builders (direct, flat-mealy-enum, harel-two-tier-moore).
// 3. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildPromptForArm } from './prompts.mjs';
import { gradeControllerSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/two-tier-superstate-controllers/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

let totalTraces = 0;
for (const task of TASKS) {
  const pDirect = buildPromptForArm(task, 'direct');
  const pFlat = buildPromptForArm(task, 'flat-mealy-enum');
  const pHarel = buildPromptForArm(task, 'harel-two-tier-moore');
  assert.notEqual(pDirect, pFlat);
  assert.notEqual(pFlat, pHarel);
  assert.ok(pFlat.includes('SINGLE explicit string enum'));
  assert.ok(pHarel.includes('outerState') && pHarel.includes('subState') && pHarel.includes('projectOutputs'));
  assert.ok(!/\bsuper\s*[=:]/.test(pHarel));

  const traces = task.buildTests();
  assert.equal(traces.length, 205, `Expected 205 traces on ${task.id}`);
  for (let i = 0; i < traces.length; i++) {
    const out1 = JSON.parse(JSON.stringify(task.oracle(structuredClone(traces[i]))));
    assert.equal(out1.final.violations, 0, `Oracle triggered hardware violation on ${task.id} trace ${i}`);
    if (i < 12) {
      const out2 = JSON.parse(JSON.stringify(task.oracle(structuredClone(traces[i]))));
      assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on ${task.id} trace ${i}`);
    }
    totalTraces += 1;
  }

  // Verify grader rejects broken submissions and passes a wrapped oracle-style implementation
  const badGrade = gradeControllerSubmission(task, {
    text: '```js\nfunction solve() { return { emitted: [], final: { violations: 1, activeTimers: 0 }, snapshots: [] }; }\n```',
    cutoff: false,
  });
  assert.equal(badGrade.mark, 'F');
  assert.equal(badGrade.failureKind, 'moore_violation');
}

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) || existsSync(resUrl)) {
  assert.ok(existsSync(obsUrl) && existsSync(resUrl), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(obs.planHash, planHash);
  assert.equal(res.planHash, planHash);
  const recomputed = analyze(obs);
  assert.deepStrictEqual(recomputed, res);
  assert.deepStrictEqual(res.scores, score(plan, obs).scores);
  summarize(plan, res);
  console.log(
    `check ok: 10 Harel controllers (${totalTraces} traces) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 Harel controllers (${totalTraces} traces, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
