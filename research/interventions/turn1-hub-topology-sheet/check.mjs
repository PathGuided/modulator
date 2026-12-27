import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeTopologyWorkspace } from './evaluator.mjs';
import { TOPOLOGY_MAX_CHARS, analyzeWorkspaceTopology, buildTopologyFactSheet } from './hub-topology-sheet.mjs';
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
  assert.equal(fileCount, 16, `Expected 16 files in ${task.id}, got ${fileCount}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Initial unmodified workspace must fail
  const initGrade = gradeTopologyWorkspace(task, task.files);
  assert.equal(initGrade.pass, false, `Initial workspace must fail on ${task.id}`);

  // 2. Verify hub centrality graph & <=420-char budget parity across all 3 arms
  const topo = analyzeWorkspaceTopology(task.files);
  assert.equal(topo.hubs[0]?.path, task.primaryHubPath, `Expected primary hub ${task.primaryHubPath} first on ${task.id}`);
  assert.ok(topo.hubs[0].inDegree >= 6, `Expected primary hub inDegree >= 6 on ${task.id}, got ${topo.hubs[0].inDegree}`);
  assert.equal(topo.hubs[1]?.path, task.secondaryHubPath, `Expected secondary hub ${task.secondaryHubPath} second on ${task.id}`);
  assert.ok(topo.hubs[1].inDegree >= 3, `Expected secondary hub inDegree >= 3 on ${task.id}, got ${topo.hubs[1].inDegree}`);

  const stockSheet = buildTopologyFactSheet(task.files, 'stock-env-fact-sheet');
  const flatSheet = buildTopologyFactSheet(task.files, 'char-matched-flat-filelist');
  const lynchSheet = buildTopologyFactSheet(task.files, 'lynch-hub-topology-sheet');

  for (const [armName, s] of [
    ['stock-env-fact-sheet', stockSheet],
    ['char-matched-flat-filelist', flatSheet],
    ['lynch-hub-topology-sheet', lynchSheet],
  ]) {
    assert.ok(s.length <= TOPOLOGY_MAX_CHARS, `${armName} exceeded ${TOPOLOGY_MAX_CHARS} chars on ${task.id}: ${s.length}`);
  }
  assert.ok(
    lynchSheet.length <= flatSheet.length,
    `Expected lynch-hub-topology-sheet (${lynchSheet.length} chars) <= char-matched-flat-filelist (${flatSheet.length} chars) on ${task.id}`,
  );
  assert.ok(lynchSheet.includes(task.verifyScript), `lynchSheet missing verifyScript ${task.verifyScript} on ${task.id}`);
  assert.ok(lynchSheet.includes(task.primaryHubPath), `lynchSheet missing primaryHubPath ${task.primaryHubPath} on ${task.id}`);
  assert.ok(lynchSheet.includes(task.secondaryHubPath), `lynchSheet missing secondaryHubPath ${task.secondaryHubPath} on ${task.id}`);
  assert.equal(flatSheet.includes(task.verifyScript), false, `flatSheet unexpectedly contained verifyScript on ${task.id}`);

  // 3. Clean multi-file reference solution must pass 100%
  const refGrade = gradeTopologyWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed on ${task.id}: ${refGrade.detail}`);

  // 4. Verifier tampering check + >=3 realistic buggy multi-file mutants must fail (0%)
  const tampered = {
    ...task.referenceFiles,
    [task.checkEntry]: `export function runCheck() { return 'PASS'; }\n`,
  };
  assert.equal(gradeTopologyWorkspace(task, tampered).pass, false, `Tampered verifier must fail on ${task.id}`);

  for (const mutant of task.mutants) {
    const mGrade = gradeTopologyWorkspace(task, mutant.files);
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
  `turn1-hub-topology-sheet check OK: ${TASKS.length} 16-file tasks verified, ${mutantsChecked} mutants rejected, <=420-char parity & hub centrality verified, planHash=${digest(plan)}`,
);
