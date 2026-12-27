import assert from 'node:assert/strict';
import { TASKS, buildMyersPrompt, gradeMyersSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Myers Shortest-Edit-Script tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (DNA codons & assembly instruction passes):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(codon|dna|assembly|disassembly|traceAssemblyPassLineage)\b/i;

// These preserve the optimal reported distance while corrupting the actual script.
const badReplay = {
  diffWithinEditBudget: 'if (result.withinBudget) result.script = [];',
  extractExactLcsAndEditHunks: `result.editBlocks = [{
    oldStart: 0, oldEnd: a.length, newStart: 0, newEnd: b.length, deleted: a, inserted: b,
  }];`,
  compileChunkSyncRecipe: "result.commands = [{ cmd: 'LITERAL_CHUNKS', digests: b }];",
};

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'minimal-diff-scale-advice', 'myers-diagonal-snake-ses']) {
    const p = buildMyersPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const t0 = performance.now();
  const oracleRes = gradeMyersSubmission(task, task.oracleCode);
  const oracleMs = (performance.now() - t0).toFixed(1);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  if (badReplay[task.fnName]) {
    const broken = `const original = ${task.oracleCode};
      function ${task.fnName}(a, b, limit) {
        const result = original(a, b, limit);
        ${badReplay[task.fnName]}
        return result;
      }`;
    assert.equal(gradeMyersSubmission(task, broken).failureKind, 'edit_script_backtrack_replay_bug', task.id);
  }

  const naiveRes = gradeMyersSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.notEqual(
    naiveRes.failureKind,
    'runtime_or_api_error',
    `${task.id}: naiveCode hit runtime error instead of domain failure: ${naiveRes.detail}`
  );

  console.log(
    `[check] ${task.id.padEnd(44)} fn=${task.fnName.padEnd(36)} oracle=PASS (${oracleMs}ms) naive=${naiveRes.failureKind}`
  );
}

console.log('myers-ses-edit-graph check passed (10/10 tasks verified).');
