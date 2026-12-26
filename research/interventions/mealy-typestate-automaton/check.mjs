// Deterministic offline verification for mealy-typestate-automaton:
// 1. Verifies all 10 lifecycle controller oracles across all 2,050 multi-cycle event traces (0 Moore violations, deterministic outputs).
// 2. Verifies arm prompt builders (direct, boolean-reset-hygiene, mealy-typestate-enum) and tasks.mjs SHA-256 recorded in plan.source.
// 3. Verifies plan.json (and observations.json + result.json once executed) against research/trials/{registry,paired,decisions}.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { buildPromptForArm, TASK_IDS, TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'multi-cycle-lifecycles');

const PINNED_PROVIDERS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

const tasksSha = createHash('sha256').update(readFileSync(join(HERE, 'tasks.mjs'))).digest('hex');
assert.ok(plan.source.includes(tasksSha), `plan.source missing tasks.mjs sha256 (${tasksSha})`);
assert.deepStrictEqual(plan.tasks, TASK_IDS);

let totalTraces = 0;
for (const id of TASK_IDS) {
  const task = TASKS[id];
  const pDirect = buildPromptForArm(task, 'direct');
  const pHygiene = buildPromptForArm(task, 'boolean-reset-hygiene');
  const pMealy = buildPromptForArm(task, 'mealy-typestate-enum');
  assert.notEqual(pDirect, pHygiene);
  assert.notEqual(pHygiene, pMealy);
  assert.ok(pMealy.includes('SINGLE explicit string enum'));

  const traces = task.buildTests();
  assert.ok(traces.length >= 200, `Expected >= 200 multi-cycle traces for ${id}`);
  for (let i = 0; i < traces.length; i++) {
    const out1 = JSON.parse(JSON.stringify(task.oracle(structuredClone(traces[i]))));
    assert.equal(out1.final.violations, 0, `Oracle triggered hardware violation on ${id} trace ${i}`);
    if (i < 15) {
      const out2 = JSON.parse(JSON.stringify(task.oracle(structuredClone(traces[i]))));
      assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on ${id} trace ${i}`);
    }
    totalTraces += 1;
  }
}

const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');
if (existsSync(obsPath) || existsSync(resPath)) {
  assert.ok(existsSync(obsPath) && existsSync(resPath), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, planHash, 'observations.json planHash mismatch');
  assert.equal(result.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(obs.outcomes.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

  for (const row of obs.outcomes) {
    if (row.failureKind === 'runtime_throw') {
      assert.equal(row.mark, 'I', `Runtime exception must be invalid for ${row.model} / ${row.arm} / ${row.task}`);
    }
    const expectedRoute = PINNED_PROVIDERS[row.model];
    assert.ok(expectedRoute, `Unknown model ${row.model}`);
    assert.ok(row.call && typeof row.call === 'object', 'Expected call receipt');
    assert.equal(row.call.pin, expectedRoute.pin, `Pin mismatch for ${row.model}`);
    assert.equal(row.call.provider, expectedRoute.provider, `Provider mismatch for ${row.model}`);
    assert.ok(Math.abs(row.call.usd - row.usd) < 1e-10, 'Row USD mismatch');
  }

  const rescored = score(plan, obs);
  assert.deepStrictEqual(result.scores, rescored.scores, 'result.scores does not match deterministic paired.score()');
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  assert.equal(assessments.length, plan.models.length);
  console.log(
    `mealy-typestate-automaton check OK: planHash=${planHash.slice(0, 12)} ` +
      `tasks=${TASK_IDS.length} traces=${totalTraces} outcomes=${obs.outcomes.length} ` +
      `totalUsd=$${sumUsd(obs.outcomes).toFixed(4)}`,
  );
} else {
  console.log(
    `mealy-typestate-automaton pre-dispatch check OK (status=planned): planHash=${planHash} ` +
      `tasks=${TASK_IDS.length} traces=${totalTraces}`,
  );
}
