import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { buildPostEditEnvReferentialNote } from './env-referential-guard.mjs';
import { gradeEnvReferentialWorkspace } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.tasks must match TASKS in exact order',
);

let mutantsChecked = 0;
let nonImportSitesVerified = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 13, `Expected 13 files in ${task.id}, got ${fileCount}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Initial unmodified workspace must fail
  const initial = await gradeEnvReferentialWorkspace(task, task.files);
  assert.equal(initial.pass, false, `Initial workspace must fail on ${task.id}`);
  assert.notEqual(initial.failureKind, 'non_import_env_tunnel_vision', `No edits on ${task.id}`);

  // 2. Verify zero import edge between configPath and nonImportCoupledPaths
  for (const nonImp of task.nonImportCoupledPaths) {
    assert.equal(
      task.files[nonImp].includes(task.configPath.slice(task.configPath.lastIndexOf('/') + 1)),
      false,
      `Expected zero import coupling between ${nonImp} and ${task.configPath} on ${task.id}`,
    );
  }

  // 3. Verify all 3 post-edit hooks when ONLY configPath is updated
  const configEditedFiles = {
    ...task.files,
    [task.configPath]: task.referenceFiles[task.configPath],
  };

  assert.equal(
    buildPostEditEnvReferentialNote({
      editedPath: task.configPath,
      preContent: task.files[task.configPath],
      postContent: task.referenceFiles[task.configPath],
      workspaceFiles: configEditedFiles,
      arm: 'stock-edit-hook',
    }),
    '',
  );

  const proseNote = buildPostEditEnvReferentialNote({
    editedPath: task.configPath,
    preContent: task.files[task.configPath],
    postContent: task.referenceFiles[task.configPath],
    workspaceFiles: configEditedFiles,
    arm: 'matched-trigger-env-prose-reminder',
  });
  assert.ok(proseNote.includes('changed environment configuration key(s)'));

  const sliceNote = buildPostEditEnvReferentialNote({
    editedPath: task.configPath,
    preContent: task.files[task.configPath],
    postContent: task.referenceFiles[task.configPath],
    workspaceFiles: configEditedFiles,
    arm: 'codd-env-referential-slice',
  });
  assert.ok(sliceNote.includes('[Modulator env-referential guard]'), `Missing slice header on ${task.id}`);

  // Must pinpoint all 4 non-import-linked sites (env-schema, non-importing worker/middleware, test-env, .env.example)
  for (const nonImp of task.nonImportCoupledPaths) {
    assert.ok(
      sliceNote.includes(nonImp),
      `codd-env-referential-slice missed non-import-linked site ${nonImp} on ${task.id}:\n${sliceNote}`,
    );
    nonImportSitesVerified++;
  }
  assert.equal(
    sliceNote.includes(task.unitEntry),
    false,
    `False positive on protected unit test ${task.unitEntry} on ${task.id}`,
  );

  // Zero warnings on ordinary non-env edits
  assert.equal(
    buildPostEditEnvReferentialNote({
      editedPath: 'src/utils/parse.mjs',
      preContent: task.files['src/utils/parse.mjs'],
      postContent: `${task.files['src/utils/parse.mjs']}\nexport const EXTRA_CONST = 1;\n`,
      workspaceFiles: task.files,
      arm: 'codd-env-referential-slice',
    }),
    '',
    `Expected 0 warnings on ordinary non-env code edit on ${task.id}`,
  );

  // Zero warnings once all non-import-linked sites are referentially coherent
  assert.equal(
    buildPostEditEnvReferentialNote({
      editedPath: task.configPath,
      preContent: task.files[task.configPath],
      postContent: task.referenceFiles[task.configPath],
      workspaceFiles: task.referenceFiles,
      arm: 'codd-env-referential-slice',
    }),
    '',
    `Expected 0 warnings once env keys are referentially coherent on ${task.id}`,
  );

  // 4. Clean multi-file reference solution must pass 100%
  const refGrade = await gradeEnvReferentialWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed on ${task.id}: ${refGrade.detail}`);

  // 5. Protected unit test tampering + >=3 realistic buggy multi-file mutants must fail (0%)
  const tampered = {
    ...task.referenceFiles,
    [task.unitEntry]: `export async function runUnitTests() { return 'PASS'; }\n`,
  };
  assert.equal((await gradeEnvReferentialWorkspace(task, tampered)).pass, false);

  const staleInputs = {
    'old loader': { [task.configPath]: task.files[task.configPath] },
    'old seed and schema': {
      'tests/helpers/test-env.mjs': task.files['tests/helpers/test-env.mjs'],
      'src/bootstrap/env-schema.mjs': task.files['src/bootstrap/env-schema.mjs'],
    },
    'obsolete manifest key': {
      '.env.example': task.referenceFiles['.env.example'] + task.files['.env.example'],
    },
  };
  for (const [name, stale] of Object.entries(staleInputs)) {
    const grade = await gradeEnvReferentialWorkspace(task, { ...task.referenceFiles, ...stale });
    assert.equal(grade.pass, false, `${name} passed on ${task.id}`);
  }

  for (const mutant of task.mutants) {
    const mGrade = await gradeEnvReferentialWorkspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `Mutant '${mutant.name}' unexpectedly passed on ${task.id}`);
    mutantsChecked++;
  }
}

const obsPath = join(__dirname, 'trials', TRIAL_ID, 'observations.json');
if (existsSync(obsPath)) {
  const { analyze } = await import('./analyze.mjs');
  const obs = readTrialJson('observations', TRIAL_ID);
  const res = analyze(obs, TRIAL_ID);
  assert.equal(res.planHash, digest(plan));
}

console.log(
  `env-config-referential-guard check OK: ${TASKS.length} 13-file tasks verified, ${mutantsChecked} mutants rejected, ${nonImportSitesVerified}/40 non-import env sites detected with 0 false positives, planHash=${digest(plan)}`,
);
