// Deterministic offline verification for decoupled-adjoint-gate:
// 1. Verifies all 10 reference dual codecs pass both runPublicSmoke and 150-160 trace verify(), and rejects mutated codecs.
// 2. Unit-tests lexical-IIFE runExternalVerifier isolation and auditZeroWireLiteralCompliance.
// 3. Verifies the frozen tasks and the updated verifier gate and reconciles observations.json + result.json once executed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import {
  auditZeroWireLiteralCompliance,
  gradeCodecSubmission,
  runExternalVerifier,
  runPublicSmoke,
} from './gate.mjs';
import { TASK_IDS, TASK_LIST, TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'decoupled-codecs');

const PINNED_PROVIDERS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

// The frozen trial recorded the audit separately. The post-trial gate also enforces it.
assert.ok(plan.source.includes('6a727d663ac274fcea18991081fb75fcefea6c89e18901d8daabd582939fe4b7'));
assert.equal(
  createHash('sha256').update(readFileSync(join(HERE, 'gate.mjs'))).digest('hex'),
  '0598ff16871730288196f1ace6ebe9012ccf52534fe9c0f76c451279c890c1f2',
);
for (const file of ['tasks-part1.mjs', 'tasks-part2.mjs', 'tasks.mjs']) {
  const sha = createHash('sha256').update(readFileSync(join(HERE, file))).digest('hex');
  assert.ok(plan.source.includes(sha), `plan.source missing ${file} sha256 (${sha})`);
}
assert.deepStrictEqual(plan.tasks, TASK_IDS);

// 1. Verify lexical-IIFE isolation & zero-wire-literal auditor.
{
  const t0 = TASKS['cbor-canonical-map-codec'];
  const cleanAdj = `
    function helper() { return 42; }
    function verifyAdjoint(mod) {
      const { encodeCbor, decodeCbor } = mod;
      const b = encodeCbor({ a: 1 });
      const d = decodeCbor(b);
      if (d.a !== 1) throw new Error('roundtrip failed');
    }
  `;
  const leakyAdj = `
    function verifyAdjoint(mod) {
      const { encodeCbor } = mod;
      if (encodeCbor(null) !== "bad") throw new Error('bad wire');
    }
  `;
  assert.equal(auditZeroWireLiteralCompliance(cleanAdj, t0).compliant, true);
  assert.equal(auditZeroWireLiteralCompliance(leakyAdj, t0).compliant, false);

  const rejected = runExternalVerifier({
    task: t0,
    codecCode: t0.referenceCode,
    verifierCode: leakyAdj,
    entryFn: 'verifyAdjoint',
  });
  assert.equal(rejected.verifierLoaded, false);
  assert.equal(rejected.passed, true);

  // The corner control deliberately uses concrete expectations.
  const corner = runExternalVerifier({
    task: t0,
    codecCode: t0.referenceCode,
    verifierCode: leakyAdj.replace('verifyAdjoint', 'verifyCorners'),
    entryFn: 'verifyCorners',
  });
  assert.equal(corner.verifierLoaded, true);
  assert.equal(corner.passed, false);

  const extOk = runExternalVerifier({
    task: t0,
    codecCode: `function helper() { return 'no_collision'; }\n` + t0.referenceCode,
    verifierCode: cleanAdj,
    entryFn: 'verifyAdjoint',
  });
  assert.equal(extOk.verifierLoaded, true);
  assert.equal(extOk.passed, true);

  // Broken verifier syntax is ignored non-invasively
  const extBroken = runExternalVerifier({
    task: t0,
    codecCode: t0.referenceCode,
    verifierCode: 'function verifyAdjoint(mod { syntax error',
    entryFn: 'verifyAdjoint',
  });
  assert.equal(extBroken.verifierLoaded, false);
  assert.equal(extBroken.passed, true);

  // Infinite loop in smoke check times out cleanly without hanging host thread
  const infSmoke = runPublicSmoke(
    t0,
    'function encodeCbor() { while (true) {} } function decodeCbor() { while (true) {} }',
  );
  assert.equal(infSmoke.compiled, true);
  assert.equal(infSmoke.smokeOk, false);
}

// 2. Verify all 10 reference codecs pass smoke and exhaustive verify(), and broken codecs fail.
for (const task of TASK_LIST) {
  const smoke = runPublicSmoke(task, task.referenceCode);
  assert.equal(smoke.smokeOk, true, `Reference smoke failed on ${task.id}: ${smoke.error}`);
  const graded = gradeCodecSubmission(task, task.referenceCode, false);
  assert.equal(graded.mark, 'P', `Reference grader failed on ${task.id}: ${graded.reason}`);

  const stub = task.exportsList.map(fn => `function ${fn}() { return null; }`).join('\n');
  assert.equal(gradeCodecSubmission(task, stub, false).mark, 'F');
  assert.equal(gradeCodecSubmission(task, 'const nope = 1;', false).mark, 'I');
  assert.equal(gradeCodecSubmission(task, null, true).mark, 'C');
}

// 3. Verify observations.json + result.json once executed.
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
    const expected = PINNED_PROVIDERS[row.model];
    assert.ok(expected, `Unknown model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1, 'Expected calls array');
    if (row.arm === 'decoupled-smoke-only') {
      assert.ok(row.calls.length === 1 || row.calls.length === 2, 'smoke-only must use 1 or 2 calls');
    } else {
      assert.ok(row.calls.length === 2 || row.calls.length === 3, 'external verifier arms must use 2 or 3 calls');
    }
    for (const c of row.calls) {
      assert.equal(c.pin, expected.pin);
      assert.equal(c.provider, expected.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd >= 0);
    }
    assert.ok(Math.abs(sumUsd(row.calls) - row.usd) < 1e-7, 'Row USD mismatch');
  }

  const rescored = score(plan, obs);
  assert.deepStrictEqual(result.scores, rescored.scores, 'result.scores mismatch with paired.score()');
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  assert.equal(assessments.length, plan.models.length);
  console.log(
    `decoupled-adjoint-gate check OK: planHash=${planHash.slice(0, 12)} tasks=${TASK_LIST.length} ` +
      `outcomes=${obs.outcomes.length} totalUsd=$${sumUsd(obs.outcomes).toFixed(4)}`,
  );
} else {
  console.log(
    `decoupled-adjoint-gate pre-dispatch check OK (status=planned): planHash=${planHash} tasks=${TASK_LIST.length}`,
  );
}
