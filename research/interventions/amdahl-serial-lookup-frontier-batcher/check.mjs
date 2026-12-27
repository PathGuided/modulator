import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeFrontierWorkspace } from './evaluator.mjs';
import { buildSerialLookupGuardNote, computeUnreadGraphFrontier } from './frontier-batcher.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 15-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  const fileNames = Object.keys(task.files);
  assert.equal(fileNames.length, 15, `Task ${task.id} must contain 15 files, got ${fileNames.length}`);
  assert.equal(task.causalChainPaths.length, 3, `Task ${task.id} must span a 3-module causal chain`);

  // 1. Unmodified workspace must fail 0%
  const baseGrade = await gradeFrontierWorkspace(task, task.files);
  assert.equal(baseGrade.pass, false, `Base workspace must fail on ${task.id}`);

  // 2. Reference 3-module patch must pass 100%
  const refFiles = task.referencePatch(task.files);
  const refGrade = await gradeFrontierWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference patch must pass 100% on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.chainModulesEdited, 3);

  // 3. Unit-test tampering must fail 0%
  const tampered = structuredClone(refFiles);
  tampered[task.unitEntry] += '\n// tampered\n';
  const tampGrade = await gradeFrontierWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 4. 3-Mutant Grader Audit (leaving each of Hop 3, Hop 2, Hop 1 buggy in turn must fail 0%)
  const mutants = task.buildMutants(task.files);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  for (let i = 0; i < mutants.length; i++) {
    const mGrade = await gradeFrontierWorkspace(task, mutants[i]);
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
  }

  // 5. Verify Amdahl 1-Hop/2-Hop Unread Graph Frontier from Hop 1 discovers Hop 2 & Hop 3 while excluding alphabetical decoys!
  const [hop1, hop2, hop3] = task.causalChainPaths;
  const frontier = computeUnreadGraphFrontier({
    workspaceFiles: task.files,
    readFiles: new Set([hop1]),
    grepHitFiles: new Set(),
    maxPreviewFiles: 3,
  });
  assert.ok(frontier.previewTargets.includes(hop2), `Frontier from ${hop1} must include ${hop2}`);
  assert.ok(frontier.previewTargets.includes(hop3), `Frontier from ${hop1} must include ${hop3}`);
  assert.ok(
    !frontier.previewTargets.some((p) => p.startsWith('src/admin/') || p.startsWith('src/billing/')),
    'Frontier must exclude unrelated alphabetical decoy modules',
  );

  // 6. Verify streak timing: stock stays silent at streak=2 and fires at streak=3; early prose & amdahl fire at streak=2
  assert.equal(
    buildSerialLookupGuardNote({
      arm: 'stock-streak3-alphabetical-stop',
      serialStreak: 2,
      streakAlreadyFired: false,
      workspaceFiles: task.files,
      readFiles: new Set([hop1]),
      grepHitFiles: new Set(),
    }),
    null,
  );
  assert.ok(
    buildSerialLookupGuardNote({
      arm: 'stock-streak3-alphabetical-stop',
      serialStreak: 3,
      streakAlreadyFired: false,
      workspaceFiles: task.files,
      readFiles: new Set([hop1]),
      grepHitFiles: new Set(),
    })?.fired,
  );
  const amdahlNote = buildSerialLookupGuardNote({
    arm: 'amdahl-unread-frontier-prefetch-slice',
    serialStreak: 2,
    streakAlreadyFired: false,
    workspaceFiles: task.files,
    readFiles: new Set([hop1]),
    grepHitFiles: new Set(),
  });
  assert.equal(amdahlNote?.fired, true);
  assert.ok(amdahlNote.note.includes(hop2) && amdahlNote.note.includes(hop3));
}

console.log(
  `amdahl-serial-lookup-frontier-batcher check OK: 10 15-file tasks verified, 30 mutants rejected, unread frontier locality & streak triggers verified, planHash=${digest(plan)}`,
);
