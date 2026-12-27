import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { applyCutoffContinuation, classifyCutoffCause } from './cutoff-surgery.mjs';
import { gradeCutoffWorkspace } from './evaluator.mjs';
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
let modeBCount = 0;
let modeACount = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 12, `Expected 12 files in ${task.id}, got ${fileCount}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Initial broken workspace must fail
  const initGrade = gradeCutoffWorkspace(task, task.files);
  assert.equal(initGrade.pass, false, `Initial workspace must fail on ${task.id}`);

  // 2. Verify deterministic $0-LLM cutoff-cause classifier & context-eviction surgery
  const lastHistoryMsg = task.priorHistory[task.priorHistory.length - 1];
  assert.equal(lastHistoryMsg.role, 'assistant');
  const cause = classifyCutoffCause(lastHistoryMsg.content, task.files);
  assert.equal(cause.mode, task.cutoffMode, `Classifier mismatch on ${task.id}`);
  if (cause.mode === 'oversized_tool_payload') {
    modeBCount++;
    assert.equal(cause.targetTool, 'write_file');
    assert.ok(cause.diskLines >= 200, `Expected >=200 disk lines on ${task.id}, got ${cause.diskLines}`);
  } else {
    modeACount++;
  }

  const stockCont = applyCutoffContinuation({
    messages: task.priorHistory,
    workspaceFiles: task.files,
    initialFiles: task.files,
    arm: 'stock-keep-cutoff-reply',
    model: 'deepseek/deepseek-v4.1-flash-1214',
  });
  const proseCont = applyCutoffContinuation({
    messages: task.priorHistory,
    workspaceFiles: task.files,
    initialFiles: task.files,
    arm: 'keep-cutoff-with-chunk-prose',
    model: 'deepseek/deepseek-v4.1-flash-1214',
  });
  const surgCont = applyCutoffContinuation({
    messages: task.priorHistory,
    workspaceFiles: task.files,
    initialFiles: task.files,
    arm: 'bifurcated-evict-and-mtu-surgery',
    model: 'deepseek/deepseek-v4.1-flash-1214',
  });

  const totalChars = (msgs) => msgs.reduce((s, m) => s + m.content.length, 0);
  assert.ok(
    totalChars(surgCont.messages) < totalChars(stockCont.messages) - 2000,
    `Expected >2000 chars evicted in surgery on ${task.id}`,
  );
  assert.ok(totalChars(proseCont.messages) > totalChars(surgCont.messages) + 2000);
  if (task.cutoffMode === 'reasoning_spin') {
    assert.equal(surgCont.nextTurnEffort, 'none');
  } else {
    assert.equal(surgCont.nextTurnEffort, 'low');
  }

  // 3. Clean multi-file reference solution must pass 100%
  const refGrade = gradeCutoffWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed on ${task.id}: ${refGrade.detail}`);

  // 4. Test tampering + >=3 realistic buggy multi-file mutants must fail (0%)
  const tampered = {
    ...task.referenceFiles,
    [task.checkEntry]: `export function runTests() { return 'PASS'; }\n`,
  };
  assert.equal(gradeCutoffWorkspace(task, tampered).pass, false);

  for (const mutant of task.mutants) {
    const mGrade = gradeCutoffWorkspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `Mutant '${mutant.name}' unexpectedly passed on ${task.id}`);
    mutantsChecked++;
  }
}

assert.equal(modeBCount, 5, 'Expected 5 Mode-B oversized payload tasks');
assert.equal(modeACount, 5, 'Expected 5 Mode-A reasoning-spin tasks');

const obsPath = join(__dirname, 'trials', TRIAL_ID, 'observations.json');
if (existsSync(obsPath)) {
  const { analyze } = await import('./analyze.mjs');
  const obs = readTrialJson('observations', TRIAL_ID);
  const res = analyze(obs, TRIAL_ID);
  assert.equal(res.planHash, digest(plan));
}

console.log(
  `cutoff-continuation-surgery check OK: ${TASKS.length} 12-file tasks (5 MTU + 5 spin) verified, ${mutantsChecked} mutants rejected, planHash=${digest(plan)}`,
);
