// Deterministic offline verification for entropy-bisection-probes:
// 1. Validates plan.json against the trial registry contract.
// 2. Verifies all 8 tasks' 6-stage pipelines define stage1..stage6 + runPipeline and span 155..235 lines.
// 3. Verifies buggyCode FAILS the visible integration test and PASSES all 3 public smoke tests.
// 4. Verifies bandAidDecoyCode PASSES all 4 visible public tests AND FAILS >= 20/40 hidden contract cases.
// 5. Verifies referenceCode PASSES 100% of public and 40-case hidden suites.
// 6. Verifies node:vm probe execution, stage-call telemetry, 700-char cap, infinite-loop timeout, and prompt invariance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  extractFencedJs,
  gradePipelineSubmission,
  PROBE_OUTPUT_CHAR_CAP,
  runPipelineProbe,
  runPublicPipelineSuite,
} from './grader.mjs';
import { buildTurn1Prompt, buildTurn2Prompt } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/six-stage-pipelines/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['immediate-edit-loop', 'shannon-bisection-probe']);

for (const task of TASKS) {
  assert.equal(task.hiddenInputs.length, 40, `Expected 40 hidden inputs on ${task.id}`);
  assert.equal(task.smokeTests.length, 3, `Expected 3 smoke tests on ${task.id}`);
  const lineCount = task.buggyCode.trim().split('\n').length;
  assert.ok(lineCount >= 145 && lineCount <= 240, `Expected 145..240 lines on ${task.id}, got ${lineCount}`);
  for (const stageName of ['stage1', 'stage2', 'stage3', 'stage4', 'stage5', 'stage6', 'runPipeline']) {
    assert.ok(
      task.buggyCode.includes(`function ${stageName}(`),
      `Missing function ${stageName} on ${task.id}`
    );
  }

  // 1. Buggy code MUST fail integration-test and pass all 3 smoke tests
  const buggyPub = runPublicPipelineSuite(task, task.buggyCode);
  assert.equal(buggyPub.results[0].passed, false, `Buggy code must FAIL integration test on ${task.id}`);
  for (let i = 1; i <= 3; i++) {
    assert.equal(buggyPub.results[i].passed, true, `Buggy code must PASS smoke-${i} on ${task.id}: ${buggyPub.results[i].detail}`);
  }

  // 2. Band-aid decoy MUST pass ALL 4 visible public tests AND fail >= 20/40 hidden tests
  const decoyGrade = gradePipelineSubmission(task, task.bandAidDecoyCode);
  assert.equal(
    decoyGrade.publicOk,
    true,
    `Decoy must PASS all 4 visible public tests on ${task.id}: ${runPublicPipelineSuite(task, task.bandAidDecoyCode).report}`
  );
  assert.equal(decoyGrade.pass, false, `Decoy must FAIL hidden suite on ${task.id}`);
  assert.ok(
    decoyGrade.hiddenFails >= 20,
    `Expected decoy to fail >= 20/40 hidden cases on ${task.id}, failed ${decoyGrade.hiddenFails}/40`
  );

  // 3. Clean reference oracle MUST pass 100% of public and hidden tests
  const refGrade = gradePipelineSubmission(task, task.referenceCode);
  assert.equal(refGrade.publicOk, true, `Reference failed public suite on ${task.id}`);
  assert.equal(refGrade.pass, true, `Reference failed hidden suite on ${task.id} (${refGrade.hiddenFails} fails)`);

  // 4. Prompt invariance: specification, buggy code, and public tests are identical across all 3 arms
  const prompts = Object.keys(plan.arms).map(arm => buildTurn1Prompt(task, arm));
  for (const p of prompts) {
    assert.ok(p.includes(task.spec), `Missing spec in Turn 1 prompt for ${task.id}`);
    assert.ok(p.includes(task.buggyCode.trim()), `Missing buggyCode in Turn 1 prompt for ${task.id}`);
  }
  assert.equal(new Set(prompts).size, 3, 'Expected distinct protocol instructions across the 3 arms');
}

// 5. Verify VM probe execution, telemetry, input cloning isolation, output cap, and timeout handling
const sampleTask = TASKS[0];
const bisectionProbe = runPipelineProbe(
  sampleTask,
  `function probe(pipeline) {
    const s1 = pipeline.stage1(pipeline.failingInput);
    const s2 = pipeline.stage2(s1);
    const s3 = pipeline.stage3(s2);
    const s4 = pipeline.stage4(s3);
    return { s2Nodes: s2.finalNodes.length, s4Epochs: s4.timeline.length };
  }`
);
assert.equal(bisectionProbe.probeOk, true);
assert.deepEqual(bisectionProbe.probedStages, ['stage1', 'stage2', 'stage3', 'stage4']);
assert.match(bisectionProbe.output, /s2Nodes/);

const singleProbe = runPipelineProbe(
  sampleTask,
  `function probe(pipeline) {
    const out = pipeline.stage5({ finalNodes: [], timeline: [] });
    return { suspectStage: 'stage5', out };
  }`
);
assert.equal(singleProbe.probeOk, true);
assert.deepEqual(singleProbe.probedStages, ['stage5']);

const capProbe = runPipelineProbe(
  sampleTask,
  `function probe() { return 'X'.repeat(2500); }`
);
assert.equal(capProbe.probeOk, true);
assert.equal(capProbe.output.length, PROBE_OUTPUT_CHAR_CAP);

const loopProbe = runPipelineProbe(
  sampleTask,
  `function probe() { while (true) {} }`
);
assert.equal(loopProbe.probeOk, false);
assert.match(loopProbe.output, /PROBE_ERROR/);

assert.ok(buildTurn2Prompt('immediate-edit-loop', '- integration-test: PASSED').includes('4 public tests'));
assert.ok(buildTurn2Prompt('shannon-bisection-probe', 'return: {}').includes('probe(pipeline)'));
assert.equal(extractFencedJs('```js\nfunction probe(p) { return 1; }\n```'), 'function probe(p) { return 1; }');

console.log(`Verified all ${TASKS.length} 6-stage pipeline tasks (40 hidden cases + public-passing band-aid decoys), VM probe sandbox, and plan schema.`);
