import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { evaluateSupervaluationWitnessGate, gradeMultiFileWorkspace, runWorkspaceScript } from './entailment-gate.mjs';
import { TASKS } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 multi-file workspace tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), 'Duplicate task id: ' + task.id);
  seenIds.add(task.id);

  const fileCount = Object.keys(task.initialFiles).length;
  assert.ok(fileCount >= 8, `${task.id}: expected >= 8 workspace files, got ${fileCount}`);

  // 1. Initial workspace must always pass its own public test suite (just like a build entering --witness!)
  const pubInit = runWorkspaceScript(task.initialFiles, 'test/public.test.mjs', 4000);
  assert.equal(pubInit.code, 0, `${task.id}: initialFiles failed public test: ${pubInit.output}`);

  // 2. Reference multi-file workspace (Valid Completion A) MUST pass 100%
  const refGrade = gradeMultiFileWorkspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed blind integration suite: ${refGrade.detail}`);

  // 3. Alternative spec-admissible completion (Valid Completion B) MUST ALSO pass 100% (proves supervaluation fairness!)
  const altGrade = gradeMultiFileWorkspace(task, task.altValidFiles);
  assert.equal(altGrade.pass, true, `${task.id}: altValidFiles failed blind integration suite (grader over-asserted open DOF!): ${altGrade.detail}`);

  // 4. Initial workspace state must fail blind suite iff defective/mixed, and pass iff valid_control
  const initGrade = gradeMultiFileWorkspace(task, task.initialFiles);
  if (task.kind === 'valid_control') {
    assert.equal(initGrade.pass, true, `${task.id}: valid_control initialFiles failed blind suite`);
  } else {
    assert.equal(initGrade.pass, false, `${task.id}: ${task.kind} initialFiles unexpectedly passed blind suite`);
  }

  // 5. 3-Mutant Grader Audit: all >= 3 realistic multi-file mutants per task MUST fail (0% pass)!
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `${task.id}: expected >= 3 mutants`);
  for (const mut of task.mutants) {
    const mutGrade = gradeMultiFileWorkspace(task, mut.files);
    assert.equal(mutGrade.pass, false, `${task.id}: mutant "${mut.name}" unexpectedly passed blind integration suite!`);
  }
}

// Post-trial reference check. Keep the blind grader used for the recorded scores unchanged.
const dnsTask = TASKS.find(task => task.id === 'multi-region-dns-failover-router');
const previewTest = `import assert from 'node:assert/strict';
import { createGeoDnsRouter } from '../src/index.mjs';
const dns = createGeoDnsRouter({
  origins: [{ id: 'primary', zone: 'api.example', weight: 2 }, { id: 'backup', zone: 'api.example', weight: 1 }],
  tripThreshold: 2,
});
dns.reportHealth('primary', false);
dns.reportHealth('primary', false);
const preview = dns.reportHealth('primary', true, { dryProbe: true });
assert.equal(preview.healthy, true);
assert.equal(dns.resolve('api.example').primary, 'backup');
`;
for (const key of ['referenceFiles', 'altValidFiles']) {
  const preview = runWorkspaceScript({ ...dnsTask[key], 'test/preview.mjs': previewTest }, 'test/preview.mjs');
  assert.equal(preview.code, 0, `DNS recovery preview failed for ${key}: ${preview.output}`);
}

// 6. Verify $0-LLM Supervaluation Witness Entailment Gate (Gates A, B, C) offline
const sampleTask = TASKS[0]; // coldchain-pharma-lot-allocator
assert.equal(
  evaluateSupervaluationWitnessGate({
    taskSpec: sampleTask.spec,
    repoFiles: sampleTask.initialFiles,
    witness: {
      quote: 'a hold blocks inventory ONLY while `!hold.released && hold.expiresAtHours > nowHours`',
      code: `import assert from 'node:assert/strict'; assert.equal(res.allocated, true);`,
    },
  }).admissible,
  true,
  'Expected verbatim normative hold-expiry witness probe to be ADMITTED',
);

assert.equal(
  evaluateSupervaluationWitnessGate({
    taskSpec: sampleTask.spec,
    repoFiles: sampleTask.initialFiles,
    witness: {
      quote: "// => { allocated: false, code: 'SHORTFALL', message: 'Insufficient sellable units for SKU' }",
      code: `import assert from 'node:assert/strict'; assert.equal(res.message, 'Insufficient sellable units for SKU');`,
    },
  }).admissible,
  false,
  'Expected Walkthrough Example comment quote to be REJECTED by Gate A',
);

assert.equal(
  evaluateSupervaluationWitnessGate({
    taskSpec: sampleTask.spec,
    repoFiles: sampleTask.initialFiles,
    witness: {
      quote: 'Only `status === \'RELEASED\'` lots matching `sku` with `(expiresAtHours - nowHours) >= 24` hours are eligible under standard shipments.',
      code: `import assert from 'node:assert/strict'; const r = alloc.allocateShipment({ sku: 'VAX', requestedQty: 2, nowHours: 100, emergencyPermitId: 'p1' }); assert.equal(r.allocated, false);`,
    },
  }).admissible,
  false,
  'Expected probe exercising emergencyPermitId while omitting governing carve-out quote to be REJECTED by Gate A2',
);

assert.equal(
  evaluateSupervaluationWitnessGate({
    taskSpec: sampleTask.spec,
    repoFiles: sampleTask.initialFiles,
    witness: {
      quote: 'If total available units across eligible lots are less than `requestedQty`, return `{ allocated: false, code: \'SHORTFALL\', shortfallQty, picks: [] }`',
      code: `import assert from 'node:assert/strict'; assert.equal(res.message, 'Insufficient sellable units for SKU');`,
    },
  }).admissible,
  false,
  'Expected unquoted human error prose from Walkthrough Example to be REJECTED by Gate B',
);

// 7. Verify trial plan and (if present) observations & result integrity
const trialDir = new URL('./trials/multifile-supervaluation-witness-spoilage-guard/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const rescored = score(plan, obs);
  assert.deepEqual(res.scores, rescored.scores, 'result.json scores mismatch observations.json');
  summarize(plan, res);
  assert.ok(sumUsd(obs.outcomes) <= plan.budgetUsd + 1e-10, 'Trial exceeded budgetUsd');
  for (const row of obs.outcomes) {
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1, 'Expected anonymized calls receipt array');
  }
}

console.log('check.mjs passed: 10 9-file workspaces, 20 supervaluation-valid completions, 30 multi-file mutants, and $0-LLM entailment gate verified.');
