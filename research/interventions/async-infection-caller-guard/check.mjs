import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { buildPostEditAsyncColorNote } from './async-color-guard.mjs';
import { gradeAsyncInfectionWorkspace } from './evaluator.mjs';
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
for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 13, `Expected 13 files in ${task.id}, got ${fileCount}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Initial unmodified workspace must fail
  assert.equal((await gradeAsyncInfectionWorkspace(task, task.files)).pass, false, `Initial workspace must fail on ${task.id}`);

  // 2. Verify post-edit async-color hooks when producer transitions sync -> async
  const producerEditedFiles = {
    ...task.files,
    [task.producerPath]: task.referenceFiles[task.producerPath],
  };

  assert.equal(
    buildPostEditAsyncColorNote({
      editedPath: task.producerPath,
      preContent: task.files[task.producerPath],
      postContent: task.referenceFiles[task.producerPath],
      workspaceFiles: producerEditedFiles,
      arm: 'stock-edit-hook',
    }),
    '',
  );

  const proseNote = buildPostEditAsyncColorNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: producerEditedFiles,
    arm: 'matched-trigger-async-prose-reminder',
  });
  assert.ok(proseNote.includes('transitioned from synchronous to async'));

  const sliceNote = buildPostEditAsyncColorNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: producerEditedFiles,
    arm: 'async-color-propagation-slice',
  });
  assert.ok(sliceNote.includes('[Modulator async-color guard]'), `Missing slice header on ${task.id}`);

  for (const brokenCaller of task.directHazardCallerPaths) {
    assert.ok(
      sliceNote.includes(brokenCaller),
      `async-color-propagation-slice missed broken barrel caller ${brokenCaller} on ${task.id}`,
    );
  }
  assert.equal(
    sliceNote.includes(task.safeCallerPath),
    false,
    `False positive on already-awaited caller ${task.safeCallerPath} in ${task.id}`,
  );
  assert.equal(
    sliceNote.includes(task.unitEntry),
    false,
    `False positive on awaited unit test ${task.unitEntry} in ${task.id}`,
  );

  // Zero warnings when editing an ALREADY-async function
  assert.equal(
    buildPostEditAsyncColorNote({
      editedPath: task.producerPath,
      preContent: task.referenceFiles[task.producerPath],
      postContent: task.referenceFiles[task.producerPath],
      workspaceFiles: producerEditedFiles,
      arm: 'async-color-propagation-slice',
    }),
    '',
    `Expected 0 warnings when function was already async before edit on ${task.id}`,
  );

  // Zero warnings once all callers are migrated
  assert.equal(
    buildPostEditAsyncColorNote({
      editedPath: task.producerPath,
      preContent: task.files[task.producerPath],
      postContent: task.referenceFiles[task.producerPath],
      workspaceFiles: task.referenceFiles,
      arm: 'async-color-propagation-slice',
    }),
    '',
    `Expected 0 warnings after all callers migrated on ${task.id}`,
  );

  // Transitive 2nd-hop check: when sync intermediate wrapper transitions sync -> async, 2nd-hop route caller is flagged!
  const syncWrapperPath = task.directHazardCallerPaths[1];
  const wrapperUpdatedFiles = {
    ...producerEditedFiles,
    [syncWrapperPath]: task.referenceFiles[syncWrapperPath],
  };
  const hop2Note = buildPostEditAsyncColorNote({
    editedPath: syncWrapperPath,
    preContent: task.files[syncWrapperPath],
    postContent: task.referenceFiles[syncWrapperPath],
    workspaceFiles: wrapperUpdatedFiles,
    arm: 'async-color-propagation-slice',
  });
  const route2ndHopPath = task.requiredCallerPaths[2];
  assert.ok(
    hop2Note.includes(route2ndHopPath),
    `Expected 2nd-hop route caller ${route2ndHopPath} flagged when wrapper ${syncWrapperPath} became async on ${task.id}`,
  );

  // 3. Clean multi-file reference solution must pass 100%
  const refGrade = await gradeAsyncInfectionWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed on ${task.id}: ${refGrade.detail}`);

  // 4. Unit test tampering + >=3 realistic buggy multi-file mutants must fail (0%)
  const tampered = {
    ...task.referenceFiles,
    [task.unitEntry]: `export async function runUnitTests() { return 'PASS'; }\n`,
  };
  assert.equal((await gradeAsyncInfectionWorkspace(task, tampered)).pass, false);

  const missingSafeCaller = { ...task.referenceFiles, [task.safeCallerPath]: '' };
  assert.equal((await gradeAsyncInfectionWorkspace(task, missingSafeCaller)).pass, false,
    `Missing awaited caller passed on ${task.id}`);

  for (const mutant of task.mutants) {
    const mGrade = await gradeAsyncInfectionWorkspace(task, mutant.files);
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
  `async-infection-caller-guard check OK: ${TASKS.length} 13-file tasks verified, ${mutantsChecked} mutants rejected, 1-hop + 2-hop async propagation & 0 false positives verified, planHash=${digest(plan)}`,
);
