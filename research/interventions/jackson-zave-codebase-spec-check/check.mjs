import assert from 'node:assert/strict';
import { buildAmbiguityPrompt } from '../../../src/cli/check-spec.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import {
  extractRepositoryContracts,
  buildCheckSpecPromptForArm,
  simulateAuthorSettlement,
} from './extractor.mjs';
import { applyFilePatch, gradeSpecWorkspaceTask } from './workspace.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-world-grounded-spec-ambiguity-settling');

// Run with node research/interventions/jackson-zave-codebase-spec-check/check.mjs
// An empty repository must use the stock prompt and respect the requested item limit.
const greenfieldSpec = 'Create an appointment scheduler.';
assert.equal(
  buildCheckSpecPromptForArm('jackson-zave-contract-grounded-check', greenfieldSpec, {}, { maxItems: 2 }),
  buildAmbiguityPrompt(greenfieldSpec, { maxItems: 2 })
);

// 1. Unit-test $0-LLM Jackson-Zave <repository_contracts> extractor & author settlement
assert.equal(TASKS.length, 8, 'Expected 8 disjoint 12-file ESM tasks');
for (const task of TASKS) {
  const slice = extractRepositoryContracts(task.files, task.specText, { maxLines: 55 });
  const lines = slice.split('\n');
  assert.ok(lines.length <= 55, `Contract slice exceeded 55 lines on ${task.id}`);
  assert.ok(slice.includes('@settled-convention:'), `Expected @settled-convention lines in slice on ${task.id}`);

  const vacPrompt = buildCheckSpecPromptForArm('vacuum-spec-only-check', task.specText, task.files);
  const treePrompt = buildCheckSpecPromptForArm('repo-filetree-spec-check', task.specText, task.files);
  const jzPrompt = buildCheckSpecPromptForArm('jackson-zave-contract-grounded-check', task.specText, task.files);
  assert.equal(vacPrompt.includes('<repository_'), false);
  assert.equal(treePrompt.includes('<repository_files>'), true);
  assert.equal(jzPrompt.includes('<repository_contracts>'), true);

  // Verify author responder ignores settled false alarms and settles genuine W ∩ S collisions
  const fakeItems = [
    {
      index: 1,
      quote: 'standard currency units',
      situation: 'cents vs float dollars with half-even rounding',
      reading_a: 'integer cents',
      reading_b: 'float dollars',
      model_default: 'A',
    },
  ];
  const sim = simulateAuthorSettlement(task, fakeItems);
  assert.equal(sim.surfacedCount, 0);
  assert.equal(sim.settled.length, 0);
}

// 2. Audit all 8 12-file ESM workspaces + reference patches + 24/24 multi-file mutants
let rejectedMutants = 0;
for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 12, `Task ${task.id} must have 12 files, got ${fileCount}`);
  assert.equal(task.collisions.length, 2, `Task ${task.id} must define 2 W ∩ S collisions`);

  const baseGrade = gradeSpecWorkspaceTask(task, task.files);
  assert.equal(baseGrade.ok, false, `Unimplemented baseline unexpectedly passed on ${task.id}`);

  assert.ok(Object.keys(task.referencePatch).length >= 2, `referencePatch in ${task.id} must touch >= 2 files`);
  const refGrade = gradeSpecWorkspaceTask(task, applyFilePatch(task.files, task.referencePatch));
  assert.equal(refGrade.ok, true, `referencePatch failed on ${task.id}: ${refGrade.error}`);

  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id} needs >= 3 mutants`);
  task.mutantPatches.forEach((mp, idx) => {
    assert.ok(Object.keys(mp).length >= 2, `Mutant #${idx + 1} in ${task.id} must touch >= 2 files`);
    const mutGrade = gradeSpecWorkspaceTask(task, applyFilePatch(task.files, mp));
    assert.equal(mutGrade.ok, false, `Mutant #${idx + 1} in ${task.id} unexpectedly passed!`);
    rejectedMutants += 1;
  });
}

// 3. Validate plan.json (and observations.json / result.json once populated)
const planPath = join(trialDir, 'plan.json');
assert.equal(existsSync(planPath), true, 'Missing plan.json');
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');
let obsSummary = 'pre-run (plan verified)';
if (existsSync(obsPath) && existsSync(resPath)) {
  const obsDoc = JSON.parse(readFileSync(obsPath, 'utf8'));
  const resDoc = JSON.parse(readFileSync(resPath, 'utf8'));
  const expectedHash = digest(plan);
  assert.equal(obsDoc.planHash, expectedHash, 'observations.json planHash mismatch');
  assert.equal(resDoc.planHash, expectedHash, 'result.json planHash mismatch');
  assert.equal(obsDoc.observations.length, plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats);
  assert.ok(sumUsd(obsDoc.observations) <= plan.budgetUsd, 'Trial exceeded plan.budgetUsd');
  summarize(plan, resDoc);
  obsSummary = `${obsDoc.observations.length} observations & result.json verified`;
}

console.log(
  `check ok: Jackson-Zave codebase-grounded check-spec verified, ${TASKS.length} 12-file ESM workspaces, ${rejectedMutants}/${rejectedMutants} mutants rejected, ${obsSummary}`
);
