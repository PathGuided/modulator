import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import {
  checkEsmSyntaxInProcess,
  extractModuleExports,
  scanWorkspaceImporters,
  evaluateWriteGuard,
} from './guard.mjs';
import { applyFilePatch, gradeWorkspaceTask } from './workspace.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-post-write-abi-clobber-and-syntax-guard');

// 1. Unit-test the $0-LLM in-process syntax & ABI guard (`guard.mjs`)
{
  const okRes = checkEsmSyntaxInProcess(
    `import { a, b as c } from './dep.mjs';\nexport const K = 7;\nexport async function run(x) { return (await Promise.resolve(x)) + a + c + K; }\n`,
    'src/ok.mjs'
  );
  assert.equal(okRes.ok, true);

  // Mid-file duplicate binding caught with exact 1-based line number (line 3)
  const dupRes = checkEsmSyntaxInProcess(
    `export function calc(v) {\n  const rate = 10;\n  const rate = 20;\n  return v * rate;\n}\n`,
    'src/dup.mjs'
  );
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.line, 3);

  // Mid-file extra brace caught by abi-symbol-and-syntax-guard while stock-eof-partial-write stays silent!
  const midBrace = `export function f(x) {\n  if (x > 0) {\n    return 1;\n  }}\n  return 0;\n}\n`;
  const stockMid = evaluateWriteGuard({
    arm: 'stock-eof-partial-write',
    toolName: 'edit_file',
    path: 'src/f.mjs',
    baselineContent: 'export function f(x) { return x; }\n',
    prevContent: 'export function f(x) { return x; }\n',
    nextContent: midBrace,
    files: { 'src/f.mjs': midBrace },
  });
  assert.equal(stockMid.note, '');
  const abiMid = evaluateWriteGuard({
    arm: 'abi-symbol-and-syntax-guard',
    toolName: 'edit_file',
    path: 'src/f.mjs',
    baselineContent: 'export function f(x) { return x; }\n',
    prevContent: 'export function f(x) { return x; }\n',
    nextContent: midBrace,
    files: { 'src/f.mjs': midBrace },
  });
  assert.equal(abiMid.kind, 'syntax_error');
  assert.ok(abiMid.note.includes('src/f.mjs:5'));

  // ABI export clobber caught ONLY when an untouched sibling module imports the dropped export!
  const baseHub = `export function activeApi() { return 1; }\nexport function unusedOldHelper() { return 2; }\nexport const WIRE_VER = 'V1';\n`;
  const rewrittenHub = `export function activeApi() { return 99; }\n`;
  const wsFiles = {
    'src/core/hub.mjs': rewrittenHub,
    'src/jobs/worker.mjs': `import { WIRE_VER } from '../core/hub.mjs';\nexport const TAG = WIRE_VER;\n`,
  };
  assert.equal(extractModuleExports(baseHub).size, 3);
  assert.equal(scanWorkspaceImporters(wsFiles, 'src/core/hub.mjs').has('WIRE_VER'), true);
  const clobberRes = evaluateWriteGuard({
    arm: 'abi-symbol-and-syntax-guard',
    toolName: 'write_file',
    path: 'src/core/hub.mjs',
    baselineContent: baseHub,
    prevContent: baseHub,
    nextContent: rewrittenHub,
    files: wsFiles,
  });
  assert.equal(clobberRes.kind, 'abi_export_clobber');
  assert.ok(clobberRes.note.includes("Removed export 'WIRE_VER'"));
  assert.ok(clobberRes.note.includes('src/jobs/worker.mjs:1'));
  // Unused export `unusedOldHelper` (0 importers) must NOT generate a false-positive ABI warning!
  assert.equal(clobberRes.note.includes('unusedOldHelper'), false);
}

// 2. Audit all 10 12-file ESM tasks + reference solutions + 30/30 multi-file mutants
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 12-file ESM tasks');
let rejectedMutants = 0;

for (const task of TASKS) {
  const fileNames = Object.keys(task.files);
  assert.equal(fileNames.length, 12, `Task ${task.id} must have 12 files, got ${fileNames.length}`);
  assert.ok(Object.hasOwn(task.files, task.hubPath), `Missing hubPath ${task.hubPath} in ${task.id}`);

  // Unpatched baseline workspace must fail unit/integration grading
  const baseGrade = gradeWorkspaceTask(task, task.files);
  assert.equal(baseGrade.ok, false, `Baseline workspace unexpectedly passed on ${task.id}`);

  // Clean multi-file referencePatch must touch >= 2 files and pass 100%
  assert.ok(Object.keys(task.referencePatch).length >= 2, `referencePatch in ${task.id} must span >= 2 files`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeWorkspaceTask(task, refFiles);
  assert.equal(refGrade.ok, true, `referencePatch failed on ${task.id}: ${refGrade.error}`);

  // Every task must have >= 3 realistic buggy multi-file mutant patches that ALL fail (0%)
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id} needs >= 3 mutants`);
  task.mutantPatches.forEach((mp, idx) => {
    assert.ok(Object.keys(mp).length >= 2, `Mutant #${idx + 1} in ${task.id} must span >= 2 files`);
    const mutFiles = applyFilePatch(task.files, mp);
    const mutGrade = gradeWorkspaceTask(task, mutFiles);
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
  `check ok: ABI & syntax write-guard verified, ${TASKS.length} 12-file ESM workspaces, ${rejectedMutants}/${rejectedMutants} mutants rejected, ${obsSummary}`
);
