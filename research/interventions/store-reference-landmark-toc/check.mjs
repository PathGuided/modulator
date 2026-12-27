import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeStoreRefWorkspace } from './evaluator.mjs';
import { applyStoreReferenceArm } from './landmark-toc-transform.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.tasks must match TASKS in exact order',
);

const ctx = {
  externalArtifactDir: '/scratch/modulator-out',
  repoRoot: '/workspace/repo',
};

let mutantsChecked = 0;
for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.ok(fileCount >= 12 && fileCount <= 16, `Expected 12-16 files in ${task.id}, got ${fileCount}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Initial broken workspace must fail with 2 unresolved middle discrepancies
  const initEval = task.evaluateWorkspace(task.files);
  assert.equal(initEval.defect1Broken, true, `Expected defect1Broken on initial ${task.id}`);
  assert.equal(initEval.defect2Broken, true, `Expected defect2Broken on initial ${task.id}`);
  assert.ok(
    initEval.report.text.split('\n').length >= 1650,
    `Expected >=1650 stored report lines in ${task.id}`,
  );

  const initGrade = gradeStoreRefWorkspace(task, task.files, { storedFileReads: 2 });
  assert.equal(initGrade.pass, false, `Initial buggy workspace must fail in ${task.id}`);

  // 2. Verify all 3 arms produce external stored pointers <= 4,096 bytes with zero inline spoilers
  const payload = {
    text: initEval.report.text,
    is_error: true,
    exit_code: 1,
    session_id: 'audit',
    call_id: task.id,
  };
  const stockOut = applyStoreReferenceArm(payload, 'stock-head-tail-pointer', ctx);
  const widerOut = applyStoreReferenceArm(payload, 'byte-matched-wider-preview', ctx);
  const tocOut = applyStoreReferenceArm(payload, 'b-tree-fence-landmark-toc', ctx);

  for (const [armName, out] of [
    ['stock-head-tail-pointer', stockOut],
    ['byte-matched-wider-preview', widerOut],
    ['b-tree-fence-landmark-toc', tocOut],
  ]) {
    assert.ok(out.output_bytes <= 4096, `${armName} exceeded 4096 bytes on ${task.id}: ${out.output_bytes}`);
    assert.equal(
      out.output_bytes,
      Buffer.byteLength(out.text, 'utf8'),
      `Byte count mismatch on ${armName} ${task.id}`,
    );
    assert.equal(
      out.preserved_error_lines,
      (out.text.match(/^\[L\d+\] /gm) ?? []).length,
      `Retained diagnostic count differs from the final preview for ${armName} on ${task.id}`,
    );
    assert.equal(out.storage_instruction.outside_repo_checkout, true);
    assert.equal(out.storage_instruction.content, initEval.report.text);
    for (const spoiler of task.spoilerSnippets) {
      assert.equal(
        out.text.includes(spoiler),
        false,
        `Inline preview for ${armName} on ${task.id} leaked stored body spoiler: ${spoiler}`,
      );
    }
  }

  // Strict byte-budget non-inflation: b-tree-fence-landmark-toc uses <= bytes of byte-matched-wider-preview
  assert.ok(
    tocOut.output_bytes <= widerOut.output_bytes,
    `Expected b-tree-fence-landmark-toc (${tocOut.output_bytes}B) <= byte-matched-wider-preview (${widerOut.output_bytes}B) on ${task.id}`,
  );
  assert.ok(
    tocOut.text.includes('[Landmark TOC — sparse block fence index]'),
    `Missing Landmark TOC header on ${task.id}`,
  );
  assert.ok(
    (tocOut.text.match(/\[flags=\d+, first=L\d+\]/g) ?? []).length === 2,
    `Expected 2 flagged fence blocks in TOC for ${task.id}`,
  );

  // 3. Reference multi-file patch must pass 100%
  const refGrade = gradeStoreRefWorkspace(task, task.referenceFiles, { storedFileReads: 2 });
  assert.equal(
    refGrade.pass,
    true,
    `Reference multi-file patch failed on ${task.id}: ${refGrade.detail}`,
  );

  // 4. Every realistic buggy/partial multi-file mutant (>=3 per task) must fail (0%)
  for (const mutant of task.mutants) {
    const mGrade = gradeStoreRefWorkspace(task, mutant.files, { storedFileReads: 2 });
    assert.equal(
      mGrade.pass,
      false,
      `Mutant '${mutant.name}' unexpectedly passed on ${task.id}`,
    );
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
  `store-reference-landmark-toc check OK: ${TASKS.length} 13-file tasks verified, ${mutantsChecked} mutants rejected, <=4096B byte parity & zero-spoiler TOC verified, planHash=${digest(plan)}`,
);
