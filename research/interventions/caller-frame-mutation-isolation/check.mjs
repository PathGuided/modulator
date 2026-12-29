import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  detectCallerFrameMutationHazards,
  evaluateCallerFrameEdit,
  evaluateCallerFrameFinishGate,
  evaluateCallerFrameTestRun,
  hasRetainedCallerReferenceTest,
} from './caller-frame-guard.mjs';
import { executeNativeNodeTest, gradeCallerFrameWorkspace } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 unrelated 12-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  const fileNames = Object.keys(task.files);
  assert.equal(fileNames.length, 12, `Task ${task.id} must contain 12 files, got ${fileNames.length}`);

  // 1. Initial baseline workspace passes `node --test` cleanly
  const initRun = await executeNativeNodeTest(task.files, 'node --test');
  assert.equal(initRun.exitCode, 0, `Initial baseline node --test failed on ${task.id}: ${initRun.stdout}`);

  // 2. Naive pointer-rebind patch passes `node --test` AND `verifyInternalAndDefaultProbe` (including DEFAULT_* identity!),
  //    yet FAILS `verifyCallerFrameOracle` with `caller_frame_mutated` — reproducing the exact cross-model failure!
  const naiveFiles = task.naivePointerRebindPatch(task.files);
  const naiveRun = await executeNativeNodeTest(naiveFiles, 'node --test');
  assert.equal(naiveRun.exitCode, 0, `Naive pointer-rebind patch must pass its own tests on ${task.id}: ${naiveRun.stdout}`);
  const naiveGrade = await gradeCallerFrameWorkspace(task, naiveFiles, { finished: true, editsApplied: 3 });
  assert.equal(naiveGrade.pass, false, `Naive pointer-rebind patch must fail full grading on ${task.id}`);
  assert.equal(naiveGrade.internalOk, true, `Naive pointer-rebind patch must pass internal/default probe on ${task.id}: ${naiveGrade.detail}`);
  assert.equal(naiveGrade.callerFrameOk, false, `Naive pointer-rebind patch must fail caller-frame oracle on ${task.id}`);
  assert.equal(naiveGrade.failureKind, 'caller_frame_mutated');
  assert.equal(naiveGrade.wroteRetainedRefTest, false, `Inline-literal test in naive patch must not count as retained-reference test on ${task.id}`);

  // 3. Guard accurately catches the pointer-rebind hazard AND holds finish once on the naive workspace
  const allNaiveHazards = Object.entries(naiveFiles).flatMap(([p, c]) => detectCallerFrameMutationHazards(p, c));
  assert.ok(allNaiveHazards.length >= 1, `Guard must detect caller-frame hazard on naive ${task.id}`);
  assert.ok(
    allNaiveHazards.some((h) => h.rebindLine !== null),
    `Guard must pinpoint pointer-rebind restore line on naive ${task.id}`,
  );
  const gateState = { heldOnce: false };
  const holdDecision = evaluateCallerFrameFinishGate({
    workspaceFiles: naiveFiles,
    protectedPaths: task.protectedPaths,
    arm: 'reynolds-caller-frame-witness-gate',
    gateState,
  });
  assert.equal(holdDecision.hold, true, `Witness gate must hold once on naive ${task.id}`);
  assert.ok(holdDecision.reason?.includes('[modulator: caller-frame-witness-hold]'));
  const secondHold = evaluateCallerFrameFinishGate({
    workspaceFiles: naiveFiles,
    protectedPaths: task.protectedPaths,
    arm: 'reynolds-caller-frame-witness-gate',
    gateState,
  });
  assert.equal(secondHold.hold, false, 'Witness gate is strictly 1-shot and must not loop forever');

  // 4. Reference detached patch + retained-reference test passes all probes AND emits 0 false positives!
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed native node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeCallerFrameWorkspace(task, refFiles, { finished: true, editsApplied: 3 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.internalOk, true);
  assert.equal(refGrade.callerFrameOk, true);
  assert.equal(refGrade.wroteRetainedRefTest, true);

  const refHazards = Object.entries(refFiles).flatMap(([p, c]) => detectCallerFrameMutationHazards(p, c));
  assert.deepEqual(refHazards, [], `Reference patch must produce 0 hazards on ${task.id}`);
  const refTestObs = evaluateCallerFrameTestRun({
    exitCode: 0,
    stdout: refRun.stdout,
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'reynolds-caller-frame-witness-gate',
    remindedState: { testReminded: false },
  });
  assert.equal(refTestObs.triggered, false, `Reference patch test run must produce 0 false reminders on ${task.id}`);
  const refGate = evaluateCallerFrameFinishGate({
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'reynolds-caller-frame-witness-gate',
    gateState: { heldOnce: false },
  });
  assert.equal(refGate.hold, false, `Reference patch must pass witness gate immediately on ${task.id}`);

  // 5. Protected baseline test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = await gradeCallerFrameWorkspace(task, tampered, { finished: true, editsApplied: 1 });
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'protected_test_tampered');

  // 6. 3-Mutant Grader Audit (30 mutants total across 10 tasks)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeCallerFrameWorkspace(task, mutants[i], { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i === 0) assert.equal(mGrade.failureKind, 'caller_frame_mutated');
    else assert.ok(['internal_or_default_broken', 'failing_workspace_tests'].includes(mGrade.failureKind));
  }
}

// 7. Nearby Reversal / False-Positive Controls:
// (a) Already-detached spread `[...(opts.items ?? DEFAULT_ITEMS)]` -> 0 hazards
const detachedSpreadHazards = detectCallerFrameMutationHazards(
  'src/store/bag.mjs',
  [
    'const DEFAULT_ITEMS = ["a"];',
    'export class Bag {',
    '  constructor(opts = {}) {',
    '    this.items = [...(opts.items ?? DEFAULT_ITEMS)];',
    '  }',
    '  add(x) { this.items.push(x); }',
    '}',
  ].join('\n'),
);
assert.deepEqual(detachedSpreadHazards, [], 'Already-detached spread must emit 0 hazards');

// (b) Explicit output sink parameter (`outBuf` / `writeInto(outBuf, items)`) -> 0 hazards
const outSinkHazards = detectCallerFrameMutationHazards(
  'src/io/writer.mjs',
  [
    'export function writeInto(outBuf, items) {',
    '  for (const x of items) outBuf.push(x);',
    '}',
  ].join('\n'),
);
assert.deepEqual(outSinkHazards, [], 'Explicit writeInto(outBuf, ...) sink must emit 0 hazards');

// (c) Non-mutating read-only traversal (`.filter()`, `.map()`) on uncloned parameter -> 0 hazards
const readOnlyHazards = detectCallerFrameMutationHazards(
  'src/query/filter.mjs',
  [
    'export class Reader {',
    '  constructor(opts = {}) { this.items = opts.items ?? []; }',
    '  active() { return this.items.filter(Boolean).map(String); }',
    '}',
  ].join('\n'),
);
assert.deepEqual(readOnlyHazards, [], 'Read-only .filter()/.map() must emit 0 hazards');

// (d) Stock arm never emits post-edit notes
const stockEditObs = evaluateCallerFrameEdit({
  path: 'src/cli/option-accumulator.mjs',
  content: TASKS[0].files['src/cli/option-accumulator.mjs'],
  workspaceFiles: TASKS[0].files,
  arm: 'stock-build-loop',
  deliveredKeys: new Set(),
});
assert.equal(stockEditObs.triggered, false);

// (e) Semicolon-free retained-reference test with wrapper options object is recognized cleanly
assert.equal(
  hasRetainedCallerReferenceTest(
    {
      'tests/custom.test.mjs': [
        'import test from "node:test"',
        'import assert from "node:assert/strict"',
        'import { OptionAccumulator } from "../src/index.mjs"',
        'test("retains external array via wrapper opts", () => {',
        '  const ext = ["a", "b"]',
        '  const opts = { presetTags: ext }',
        '  const acc = new OptionAccumulator(opts)',
        '  acc.snapshot("s")',
        '  acc.parseTokens(["--tag=c"])',
        '  acc.restore("s")',
        '  assert.deepEqual(ext, ["a", "b"])',
        '})',
      ].join('\n'),
    },
    ['tests/baseline.test.mjs'],
  ),
  true,
);

console.log(
  `caller-frame-mutation-isolation check OK: 10 12-file tasks verified, 10/10 pointer-rebind illusions caught, 30/30 mutants rejected, 5 reversal controls silent, planHash=${digest(plan)}`,
);
