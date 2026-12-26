// Deterministic offline verification for blind-pointwise-arbitration:
// 1. Unit-tests arbitrator.mjs (crash shortcut, consensus shortcut, shortest x* isolation, strict code-blinding, adjudication resolution).
// 2. Verifies all 10 tasks' sampleInputs(300), buildTests(), and deterministic oracles.
// 3. Verifies plan.json (and observations.json + result.json once executed) against research/trials/{registry,paired,decisions}.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import {
  buildCodeBlindedAdjudicatorPrompt,
  compileDraftRunner,
  resolveAdjudication,
  runDifferentialArbitration,
} from './arbitrator.mjs';
import { TASK_IDS, TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'pointwise-witness-selection');

const PINNED_PROVIDERS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

// 1. Verify arbitrator.mjs mechanics offline (0 LLM tokens).
{
  const probes = [
    { ops: [1, 2, 3, 4, 5, 6] },
    { ops: [1, 2] },
    { ops: [3, 4] },
    { ops: [3, 5] },
  ];
  const goodCode = `function solve(input) { return { sum: input.ops.reduce((a, b) => a + b, 0) }; }`;
  const buggyOnFive = `function solve(input) {
    const SECRET_DRAFT_B_MARKER = 999;
    if (input.ops.includes(5)) return { sum: -1 };
    return { sum: input.ops.reduce((a, b) => a + b, 0) };
  }`;
  const crashCode = `function solve(input) { if (input.ops.length >= 2) throw new Error('boom'); return { sum: 0 }; }`;

  // Consensus -> 0 extra LLM calls
  const cons = runDifferentialArbitration({ codeA: goodCode, codeB: goodCode, probeInputs: probes });
  assert.equal(cons.outcome, 'consensus');
  assert.equal(cons.needsAdjudicator, false);
  assert.equal(cons.selected, 'A');

  // Crash in A, B clean -> selects B in 0 extra LLM calls
  const crashRes = runDifferentialArbitration({ codeA: crashCode, codeB: goodCode, probeInputs: probes });
  assert.equal(crashRes.outcome, 'only_b_valid');
  assert.equal(crashRes.needsAdjudicator, false);
  assert.equal(crashRes.selected, 'B');

  // Disagreement -> isolates shortest diverging witness x* (|ops| === 2, [3, 5], NOT length-6 [1..6]!)
  const dis = runDifferentialArbitration({ codeA: goodCode, codeB: buggyOnFive, probeInputs: probes });
  assert.equal(dis.outcome, 'disagreement');
  assert.equal(dis.needsAdjudicator, true);
  assert.equal(dis.xStarOps, 2);
  assert.deepStrictEqual(dis.xStar, { ops: [3, 5] });
  assert.deepStrictEqual(dis.yA, { sum: 8 });
  assert.deepStrictEqual(dis.yB, { sum: -1 });

  // Strict code-blinding guarantee
  const adjPrompt = buildCodeBlindedAdjudicatorPrompt({
    spec: 'Sum input.ops.',
    xStar: dis.xStar,
    yA: dis.yA,
    yB: dis.yB,
  });
  assert.ok(!adjPrompt.includes('SECRET_DRAFT_B_MARKER'), 'Adjudicator prompt leaked draft code');
  assert.ok(!adjPrompt.includes('reduce((a, b)'), 'Adjudicator prompt leaked draft code');

  // Adjudication resolution prefers exact expectedOnXStar match even if match string were noisy
  assert.deepStrictEqual(
    resolveAdjudication({ expectedOnXStar: { sum: 8 }, match: '1' }, dis.yA, dis.yB),
    { selected: 'A', reason: 'expected_exact_1' },
  );
  assert.deepStrictEqual(
    resolveAdjudication({ expectedOnXStar: { sum: -1 }, match: '1' }, dis.yA, dis.yB),
    { selected: 'B', reason: 'expected_exact_2' },
  );
}

// 2. Verify SHA-256 digests recorded in plan.source and verify all 10 task oracles & 300-probe samplers.
const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

const arbSha = createHash('sha256').update(readFileSync(join(HERE, 'arbitrator.mjs'))).digest('hex');
const tasksSha = createHash('sha256').update(readFileSync(join(HERE, 'tasks.mjs'))).digest('hex');
assert.ok(plan.source.includes(arbSha), `plan.source missing arbitrator.mjs sha256 (${arbSha})`);
assert.ok(plan.source.includes(tasksSha), `plan.source missing tasks.mjs sha256 (${tasksSha})`);
assert.deepStrictEqual(plan.tasks, TASK_IDS);

let totalHiddenVectors = 0;
let totalProbeVectors = 0;
for (let idx = 0; idx < TASK_IDS.length; idx++) {
  const id = TASK_IDS[idx];
  const task = TASKS[id];
  const probes = task.sampleInputs(700000 + idx, 300);
  assert.equal(probes.length, 300, `Expected 300 probes for ${id}`);
  totalProbeVectors += probes.length;

  // Verify first 20 probes & hidden tests run cleanly and deterministically through oracle
  for (let p = 0; p < 20; p++) {
    const out1 = JSON.parse(JSON.stringify(task.oracle(structuredClone(probes[p]))));
    const out2 = JSON.parse(JSON.stringify(task.oracle(structuredClone(probes[p]))));
    assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on probe ${id}[${p}]`);
  }
  const hidden = task.buildTests();
  assert.ok(hidden.length >= 25, `Expected >= 25 hidden test vectors for ${id}`);
  for (let t = 0; t < hidden.length; t++) {
    const out1 = JSON.parse(JSON.stringify(task.oracle(structuredClone(hidden[t]))));
    const out2 = JSON.parse(JSON.stringify(task.oracle(structuredClone(hidden[t]))));
    assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on hidden test ${id}[${t}]`);
    totalHiddenVectors += 1;
  }
  // Verify compileDraftRunner sandbox works with hostCode
  const dummy = compileDraftRunner('function solve(x) { return { ok: true }; }', task.hostCode);
  assert.equal(dummy.ok, true);
  assert.deepStrictEqual(dummy.run({}), { ok: true });
}

// 3. If trial observations.json and result.json exist, verify full provenance & scoring.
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
    const expectedRoute = PINNED_PROVIDERS[row.model];
    assert.ok(expectedRoute, `Unknown model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1, 'Expected calls metadata array');
    if (row.arm === 'single-draft') {
      assert.equal(row.calls.length, 1, 'single-draft must use 1 call');
    } else if (row.arm === 'best-of-2-code-judge') {
      assert.equal(row.calls.length, 3, 'best-of-2-code-judge must use 3 calls');
    } else if (row.arm === 'blind-pointwise-arbitrator') {
      assert.ok(row.calls.length === 2 || row.calls.length === 3, 'blind-pointwise-arbitrator must use 2 or 3 calls');
      if (row.arbitration?.outcome !== 'disagreement') {
        assert.equal(row.calls.length, 2, 'Non-disagreement arbitration must shortcut in 2 calls');
      } else {
        assert.equal(row.calls.length, 3, 'Disagreement arbitration must issue 1 adjudicator call (3 total)');
      }
    }
    for (const c of row.calls) {
      assert.equal(c.pin, expectedRoute.pin, `Pin mismatch for ${row.model}`);
      assert.equal(c.provider, expectedRoute.provider, `Provider mismatch for ${row.model}`);
      assert.ok(Number.isFinite(c.usd) && c.usd >= 0, 'Invalid call USD');
    }
    const callSum = sumUsd(row.calls);
    assert.ok(Math.abs(callSum - row.usd) < 1e-9, 'Row USD does not match sum of calls');
  }

  const rescored = score(plan, obs);
  assert.deepStrictEqual(result.scores, rescored.scores, 'result.scores does not match deterministic paired.score()');
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  assert.equal(assessments.length, plan.models.length);
  console.log(
    `blind-pointwise-arbitration check OK: planHash=${planHash.slice(0, 12)} ` +
      `tasks=${TASK_IDS.length} hiddenVecs=${totalHiddenVectors} probes=${totalProbeVectors} ` +
      `outcomes=${obs.outcomes.length} totalUsd=$${sumUsd(obs.outcomes).toFixed(4)}`,
  );
} else {
  console.log(
    `blind-pointwise-arbitration pre-dispatch check OK (status=planned): planHash=${planHash} ` +
      `tasks=${TASK_IDS.length} hiddenVecs=${totalHiddenVectors} probes=${totalProbeVectors}`,
  );
}
