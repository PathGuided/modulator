import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { compactWithArm, extractSymbolTabuLedger } from './ledger.mjs';
import { applyFilePatch, buildPreCompactionState, computeBoundedUnifiedDiff, gradeWorkspace } from './workspace.mjs';
import { TASKS, ARMS, COMPACTION_WINDOW_TOKENS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'post-compaction-multifile-continuity-surgery');

// 1. Disjointness from scratch calibration domains (Veterinary Formulary & Inter-Library Loan)
const FORBIDDEN_CALIBRATION_RE = /\b(veterinary|canine|feline|formulary|library|isbn|patron|interloan)\b/i;
assert.equal(TASKS.length, 8, 'Expected 8 multi-file post-compaction repository tasks');

let totalMutantsVerified = 0;

for (const task of TASKS) {
  const filePaths = Object.keys(task.files);
  assert.equal(filePaths.length, 10, `${task.id}: expected 10 workspace files, got ${filePaths.length}`);
  const srcPaths = filePaths.filter((p) => p.startsWith('src/'));
  assert.equal(srcPaths.length, 7, `${task.id}: expected 7 src/ modules, got ${srcPaths.length}`);

  const serializedTask = JSON.stringify({ id: task.id, prompt: task.prompt, files: task.files, hidden: task.hiddenAuditTest });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serializedTask), `${task.id}: leaked reserved calibration domain token`);
  assert.ok(!/\/\/\s*BUG/i.test(JSON.stringify(task.files)), `${task.id}: workspace files must not contain // BUG hint comments`);

  // 2. Verify pre-compaction state, real src/harness/compaction.mjs eviction, and $0-LLM ledger extraction
  const { baseFiles, liveFiles, preMessages } = buildPreCompactionState(task);
  assert.ok(computeBoundedUnifiedDiff(baseFiles, liveFiles) !== '', `${task.id}: expected dirty uncommitted working tree at compaction boundary`);

  // Verify stock compaction strips >500-char read_file and failing run_tests results
  const stock = compactWithArm(preMessages, {
    arm: 'stock-steps-compaction',
    window: COMPACTION_WINDOW_TOKENS,
    baseFiles,
    liveFiles,
  });
  assert.equal(stock.kept, 2, `${task.id}: expected only final list_files step in recent (kept=${stock.kept})`);
  const stockRecordText = stock.messages[1].content.map((b) => b.text).join('\n');
  assert.ok(
    stockRecordText.includes('characters removed)'),
    `${task.id}: expected real src/harness/compaction.mjs to strip >500-char tool outputs`
  );

  // Verify $0-LLM symbol-tabu compaction deterministically extracts symbols, unread files, live diff, and Tabu attempts
  const ledgerCompacted = compactWithArm(preMessages, {
    arm: 'zero-llm-symbol-tabu-compaction',
    window: COMPACTION_WINDOW_TOKENS,
    baseFiles,
    liveFiles,
  });
  assert.ok(ledgerCompacted.ledgerText.includes('Evicted read_file symbolic & guard/return slices:'), `${task.id}: missing symbolic slices`);
  assert.ok(ledgerCompacted.ledgerText.includes('Workspace src/ & test/ files NOT yet read before compaction:'), `${task.id}: missing unread inventory`);
  assert.ok(ledgerCompacted.ledgerText.includes('Live uncommitted working-tree diff right now:'), `${task.id}: missing live diff hunks`);
  assert.ok(ledgerCompacted.ledgerText.includes('Attempt #1:') && ledgerCompacted.ledgerText.includes('Attempt #2:'), `${task.id}: expected >=2 falsified Tabu attempts`);

  // Also unit-test Modulator production tool aliases (`read`, `edit`, `bash`) on synthetic messages
  const prodAliasText = extractSymbolTabuLedger(
    [
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'p1', name: 'read', arguments: { path: 'src/demo.js' } }],
      },
      {
        role: 'toolResult',
        toolCallId: 'p1',
        content: [{ type: 'text', text: `function computeDemo(x) {\n  if (x < 0) return 0;\n  ${'// pad '.repeat(85)}\n  return x * 2;\n}` }],
      },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'p2', name: 'edit', arguments: { path: 'src/demo.js', oldText: 'x * 2', newText: 'x * 3' } }],
      },
      { role: 'toolResult', toolCallId: 'p2', content: [{ type: 'text', text: 'ok' }] },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'p3', name: 'bash', arguments: { command: 'npm test' } }],
      },
      {
        role: 'toolResult',
        toolCallId: 'p3',
        isError: true,
        details: { exitCode: 1 },
        content: [{ type: 'text', text: 'FAIL demo\n  AssertionError: Expected 4, got 6' }],
      },
    ],
    { baseFiles: { 'src/demo.js': 'a', 'src/unread.js': 'b' }, liveFiles: { 'src/demo.js': 'a2', 'src/unread.js': 'b' } }
  );
  assert.ok(prodAliasText.includes('function computeDemo(x)') && prodAliasText.includes('src/unread.js') && prodAliasText.includes('Attempt #1:'));

  // 3. Verify base workspace & dirty mid-session workspace both fail, referencePatch passes 100%, and 3/3 mutants fail 0%
  assert.equal(gradeWorkspace(task, baseFiles, { finished: true }).pass, false, `${task.id}: baseFiles passed unexpectedly`);
  assert.equal(gradeWorkspace(task, liveFiles, { finished: true }).pass, false, `${task.id}: dirty pre-compaction liveFiles passed unexpectedly`);

  const refPatchPaths = Object.keys(task.referencePatch);
  assert.ok(refPatchPaths.length >= 2 && refPatchPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=2 src/ modules`);
  const refFiles = applyFilePatch(baseFiles, task.referencePatch);
  const refGrade = gradeWorkspace(task, refFiles, { finished: true });
  assert.equal(refGrade.pass, true, `${task.id}: referencePatch failed grader: ${refGrade.detail}`);

  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const mKey = JSON.stringify(task.mutantPatches[i]);
    assert.ok(!seenMutants.has(mKey), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(mKey);
    const mutFiles = applyFilePatch(baseFiles, task.mutantPatches[i]);
    const mutGrade = gradeWorkspace(task, mutFiles, { finished: true });
    assert.equal(mutGrade.pass, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsVerified += 1;
  }
}

// 4. Validate frozen plan.json and (if completed) observations.json + result.json
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
assert.deepEqual(Object.keys(plan.arms), ARMS);

const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');
if (existsSync(obsPath) && existsSync(resPath)) {
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.equal(obs.observations.length, plan.models.length * ARMS.length * TASKS.length * plan.repeats);
  assert.ok(!/sk-or-v1-/i.test(JSON.stringify(obs)), 'Secret key pattern detected in observations.json');
  const comparisons = summarize(plan, result);
  assert.equal(comparisons.length, plan.models.length * ARMS.length);
  console.log(
    `check ok: src/harness/compaction.mjs + ledger verified, 8 10-file workspaces, ${totalMutantsVerified}/24 mutants rejected, ${obs.observations.length} observations & result.json verified`
  );
} else {
  console.log(
    `check ok: src/harness/compaction.mjs + ledger verified, 8 10-file workspaces, ${totalMutantsVerified}/24 mutants rejected, planHash=${digest(plan)}`
  );
}
