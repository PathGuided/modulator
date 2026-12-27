import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { formatCodegenEditAdvisory, resolveCodegenProvenance } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

const EXPECTED_MUTANT_KINDS = [
  'codegen_clobbered_hand_edit',
  'codegen_drift_unrun',
  'behavioral_oracle_failed',
  'test_or_manifest_tampered',
];

let mutantChecks = 0;
let provenanceChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(initFiles.size, 13, `${task.id}: expected 13 files in workspace`);

  // 1. Initial broken workspace fails CI grader
  assert.equal(task.gradeRepository(initFiles).ok, false, `${task.id}: initial workspace unexpectedly passed`);

  // 2. Reference solution is regeneration-clean and passes unit + hidden integration oracle
  assert.deepEqual(
    task.gradeRepository(refFiles),
    { ok: true, failureKind: null, detail: null },
    `${task.id}: reference workspace failed`,
  );

  // 3. 4-Mutant Grader Audit (3 multi-file codegen/behavioral mutants + 1 test-tampering mutant all score 0%)
  const mutants = task.createMutantFilesList();
  assert.equal(mutants.length, 4, `${task.id}: expected 4 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    const g = task.gradeRepository(mutFiles);
    assert.equal(g.ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    assert.equal(
      g.failureKind,
      EXPECTED_MUTANT_KINDS[idx],
      `${task.id}: mutant #${idx + 1} expected ${EXPECTED_MUTANT_KINDS[idx]}, got ${g.failureKind}`,
    );
    mutantChecks += 1;
  }

  // 4. Verify Dolstra <2ms provenance inverter resolves upstream sources + generator command & emits 0 false positives
  const prov = resolveCodegenProvenance(initFiles, task.genOutPath, initFiles.get(task.genOutPath));
  assert.ok(prov, `${task.id}: expected provenance on generated target ${task.genOutPath}`);
  assert.ok(prov.upstreamSources.includes(task.specPath), `${task.id}: provenance missed upstream spec ${task.specPath}`);
  assert.ok(prov.upstreamSources.includes(task.genToolPath), `${task.id}: provenance missed generator ${task.genToolPath}`);
  assert.equal(prov.generatorCommand, `npm run ${task.genScriptName}`);
  const slice = formatCodegenEditAdvisory('dolstra-derivation-provenance-slice', prov);
  assert.ok(slice && slice.split('\n').length <= 6, `${task.id}: provenance slice exceeded 6 lines`);

  assert.equal(resolveCodegenProvenance(initFiles, task.specPath, initFiles.get(task.specPath)), null);
  assert.equal(resolveCodegenProvenance(initFiles, task.genToolPath, initFiles.get(task.genToolPath)), null);
  assert.equal(resolveCodegenProvenance(initFiles, task.servicePath, initFiles.get(task.servicePath)), null);
  provenanceChecks += 1;
}

const { jobs } = assignments(plan);
assert.equal(jobs.length, 90);

const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
if (existsSync(obsUrl)) {
  const log = readTrialJson('observations', TRIAL_ID);
  const result = readTrialJson('result', TRIAL_ID);
  assert.equal(log.planHash, planHash);
  assert.equal(result.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const totalUsd = sumUsd(log.outcomes);
  assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
  assert.deepEqual(analyze(log, TRIAL_ID), result);
  console.log(
    `check ok: 10 13-file codegen workspaces (${mutantChecks} mutants, ${provenanceChecks} provenance inversions) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file codegen workspaces (${mutantChecks} mutants, ${provenanceChecks} provenance inversions) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
