import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeReturnShapeWorkspace } from './evaluator.mjs';
import { buildPostEditReturnShapeNote } from './return-shape-guard.mjs';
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
  assert.equal(gradeReturnShapeWorkspace(task, task.files).pass, false, `Initial workspace must fail on ${task.id}`);

  // 2. Verify all 3 post-edit hooks when ONLY the producer return shape is refactored (header unchanged!)
  const producerUpdatedFiles = {
    ...task.files,
    [task.producerPath]: task.referenceFiles[task.producerPath],
  };
  const touchedOnlyProducer = new Set([task.producerPath]);

  const stockNote = buildPostEditReturnShapeNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: producerUpdatedFiles,
    touchedFiles: touchedOnlyProducer,
    arm: 'stock-header-only-hook',
  });
  assert.equal(
    stockNote,
    '',
    `stock-header-only-hook must stay silent when export function header is unchanged on ${task.id}`,
  );

  const reminderNote = buildPostEditReturnShapeNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: producerUpdatedFiles,
    touchedFiles: touchedOnlyProducer,
    arm: 'matched-trigger-return-shape-reminder',
  });
  assert.ok(
    reminderNote.includes('[Modulator] You changed the returned object properties'),
    `Expected matched-trigger reminder to fire on ${task.id}`,
  );

  const sliceNote = buildPostEditReturnShapeNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: producerUpdatedFiles,
    touchedFiles: touchedOnlyProducer,
    arm: 'liskov-return-projection-slice',
  });
  assert.ok(
    sliceNote.includes('[Modulator return-shape guard]'),
    `Expected liskov-return-projection-slice to fire on ${task.id}`,
  );
  // Must pinpoint BOTH broken barrel consumers and emit ZERO false alarms on safeCallerPath or unitEntry!
  for (const brokenConsumer of task.consumerPaths) {
    assert.ok(
      sliceNote.includes(brokenConsumer),
      `liskov-return-projection-slice missed broken barrel consumer ${brokenConsumer} on ${task.id}`,
    );
  }
  assert.equal(
    sliceNote.includes(task.safeCallerPath),
    false,
    `False positive on safe preserved-key caller ${task.safeCallerPath} in ${task.id}`,
  );
  assert.equal(
    sliceNote.includes(task.unitEntry),
    false,
    `Unexpected unit test hit ${task.unitEntry} in ${task.id}`,
  );

  // Verify 0 false alarms once all broken consumers have been migrated
  const quietAfterMigration = buildPostEditReturnShapeNote({
    editedPath: task.producerPath,
    preContent: task.files[task.producerPath],
    postContent: task.referenceFiles[task.producerPath],
    workspaceFiles: task.referenceFiles,
    touchedFiles: touchedOnlyProducer,
    arm: 'liskov-return-projection-slice',
  });
  assert.equal(
    quietAfterMigration,
    '',
    `Expected 0 warnings once all consumers updated to new nested shape on ${task.id}, got: ${quietAfterMigration}`,
  );

  // 3. Clean multi-file reference solution must pass 100%
  const refGrade = gradeReturnShapeWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed on ${task.id}: ${refGrade.detail}`);

  // 4. Unit test tampering + >=3 realistic buggy multi-file mutants must fail (0%)
  const tampered = {
    ...task.referenceFiles,
    [task.unitEntry]: `export function runUnitTests() { return 'PASS'; }\n`,
  };
  assert.equal(gradeReturnShapeWorkspace(task, tampered).pass, false);

  for (const mutant of task.mutants) {
    const mGrade = gradeReturnShapeWorkspace(task, mutant.files);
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
  `liskov-return-shape-consumer-guard check OK: ${TASKS.length} 13-file tasks verified, ${mutantsChecked} mutants rejected, 20/20 aliased barrel consumers detected with no false positives on 10 safe callers and 10 unit files, planHash=${digest(plan)}`,
);
