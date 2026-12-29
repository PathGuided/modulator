import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan } from '../../trials/registry.mjs';
import { executeDisposableProbe, executeNativeNodeTest, gradeSynergyWorkspace } from './evaluator.mjs';
import {
  buildInMemoryDiffAndInventoryMirror,
  buildWorkbenchMilestoneNote,
  evaluateBlindProbesAtFinish,
  isBlindQuoteGrounded,
} from './synergy-harness.mjs';
import { ALL_TASKS, DEHINTED_TASKS, SYNERGY_TASKS } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

for (const [trialId, expectedSuite] of [
  ['ember-blind-workbench-synergy', SYNERGY_TASKS],
  ['ember-dehinted-synergy', DEHINTED_TASKS],
  ['deepseek-dehinted-synergy', DEHINTED_TASKS],
]) {
  const planPath = join(HERE, 'trials', trialId, 'plan.json');
  if (!existsSync(planPath)) {
    if (trialId === 'ember-blind-workbench-synergy') {
      throw new Error(`Missing required plan.json for ${trialId}`);
    }
    continue;
  }
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  assert.deepEqual(plan.tasks, expectedSuite.map((t) => t.id), `Task list mismatch in ${trialId}`);
}

assert.equal(ALL_TASKS.length, 20, 'Expected 20 benchmark tasks (10 synergy + 10 dehinted)');

// Verify PR #905 diff/sibling/corpus mirror and Blind Verifier 5-gate admissibility filter + $WORKBENCH bridge
{
  const t1 = ALL_TASKS[0]; // compositional cart voucher (untouched sibling src/vouchers/hold-registry.mjs)
  const editedT1 = { ...t1.files, ...t1.referencePatch };
  const mirror1 = buildInMemoryDiffAndInventoryMirror(t1.files, editedT1);
  assert.ok(mirror1.includes('src/checkout/voucher-rule.mjs'), 'Mirror must surface untouched sibling voucher-rule.mjs');

  const t5 = ALL_TASKS[4]; // csv corpus task
  const editedT5 = { ...t5.files, ...t5.referencePatch };
  const note5 = buildWorkbenchMilestoneNote({ baseFiles: t5.files, currentFiles: editedT5, workbenchFiles: {} });
  assert.ok(note5 && note5.includes('Fixture/corpus dirs discovered: corpus'), 'Mirror must surface un-advertised corpus/');

  // Test 5-gate blind probe admissibility on Mutant 1 of Task 1:
  // 1) Ungrounded quote -> discarded
  // 2) Broken positive control -> discarded
  // 3) True specification violation -> holds AND deposits `blind-repro-<id>.mjs` into workbenchFiles!
  const mutant1Files = t1.buildMutants(editedT1)[0];
  const wbFiles = {};
  const blindProbes = [
    {
      id: 'hallucinated-probe',
      summary: 'Invented requirement not in spec',
      specQuote: 'Quantum blockchain voucher teleportation clause 99',
      code: 'process.exit(process.env.PROBE_MODE === "positive" ? 0 : 1);',
    },
    {
      id: 'broken-import-probe',
      summary: 'Broken positive control',
      specQuote: 'Any code present in redeemedCodes from the latest syncCatalog MUST remain blocked',
      code: 'import { NonExistent } from "./src/index.mjs"; NonExistent();',
    },
    {
      id: 'post-cancel-redeemed-retention',
      summary: 'Baseline redeemedCodes must remain blocked after cancelDraft()',
      specQuote: 'Any code present in redeemedCodes from the latest syncCatalog MUST remain blocked from applyVoucher for the lifetime of that catalog snapshot, including AFTER cancelDraft()',
      code: [
        'import assert from "node:assert/strict";',
        'import { CheckoutDraft } from "./src/index.mjs";',
        'const d = new CheckoutDraft();',
        'd.syncCatalog({ pricesBySku: { BOOK: 2000 }, redeemedCodes: ["USED10"] });',
        'if (process.env.PROBE_MODE === "positive") {',
        '  d.setItemQty("BOOK", 1);',
        '  assert.equal(d.commitDraft().totalCents, 2000);',
        '  process.exit(0);',
        '}',
        'd.setItemQty("BOOK", 1);',
        'd.cancelDraft();',
        'd.setItemQty("BOOK", 1);',
        'assert.throws(() => d.applyVoucher({ code: "USED10", discountCents: 500 }), /VOUCHER_ALREADY_REDEEMED/);',
      ].join('\n'),
    },
  ];
  assert.equal(isBlindQuoteGrounded(blindProbes[2].specQuote, t1.userSpec, t1.files), true);

  const gateOnMutant = await evaluateBlindProbesAtFinish({
    blindProbes,
    candidateFiles: mutant1Files,
    baseFiles: t1.files,
    userSpec: t1.userSpec,
    executeProbeFn: executeDisposableProbe,
    workbenchFiles: wbFiles,
  });
  assert.equal(gateOnMutant.hold, true, 'Admissible blind probe must hold Mutant 1');
  assert.equal(gateOnMutant.failures.length, 1, 'Ungrounded and broken-positive probes must be filtered out');
  assert.equal(gateOnMutant.failures[0].id, 'post-cancel-redeemed-retention');
  assert.ok(wbFiles['blind-repro-post-cancel-redeemed-retention.mjs'], 'Must deposit failing reproducer into $WORKBENCH');

  // Replaying the deposited $WORKBENCH reproducer directly (without PROBE_MODE set) reproduces the failure on Mutant 1 and passes on Reference!
  const replayMutant = await executeDisposableProbe(mutant1Files, wbFiles['blind-repro-post-cancel-redeemed-retention.mjs'], 'target');
  assert.notEqual(replayMutant.exitCode, 0, 'Deposited $WORKBENCH reproducer must fail on Mutant 1');
  const replayRef = await executeDisposableProbe(editedT1, wbFiles['blind-repro-post-cancel-redeemed-retention.mjs'], 'target');
  assert.equal(replayRef.exitCode, 0, 'Deposited $WORKBENCH reproducer must pass on Reference');

  const gateOnRef = await evaluateBlindProbesAtFinish({
    blindProbes,
    candidateFiles: editedT1,
    baseFiles: t1.files,
    userSpec: t1.userSpec,
    executeProbeFn: executeDisposableProbe,
    workbenchFiles: {},
  });
  assert.equal(gateOnRef.hold, false, 'Clean reference implementation must suffer 0 false holds');
}

// Verify all 10 tasks (12 files each, failing base stub, passing reference, and 30/30 happy-passing mutants caught by adversarial oracle)
let mutantsChecked = 0;
for (const task of ALL_TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Expected 12 files in ${task.id}, got ${Object.keys(task.files).length}`);
  const baseSuite = await executeNativeNodeTest(task.files, 'node --test');
  assert.notEqual(baseSuite.exitCode, 0, `Unimplemented base workspace must fail tests for ${task.id}`);

  const refFiles = { ...task.files, ...task.referencePatch };
  const refGrade = await gradeSynergyWorkspace(task, refFiles, { finished: true, editsApplied: 1 });
  assert.equal(refGrade.pass, true, `Reference failed for ${task.id}: ${refGrade.failureKind} (${refGrade.detail})`);

  const mutants = task.buildMutants(refFiles);
  assert.equal(mutants.length, 3, `Expected 3 mutants for ${task.id}`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mFiles = mutants[i];
    const mBaseSuite = await executeNativeNodeTest(mFiles, 'node --test');
    assert.equal(mBaseSuite.exitCode, 0, `Mutant ${i + 1} of ${task.id} must pass baseline tests: ${mBaseSuite.stdout}`);
    await task.verifyHappySmokeProbe(mFiles);
    const mGrade = await gradeSynergyWorkspace(task, mFiles, { finished: true, editsApplied: 1 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} of ${task.id} unexpectedly passed adversarial oracle`);
    assert.equal(mGrade.failureKind, 'adversarial_blind_spot_escaped');
    mutantsChecked += 1;
  }
}

console.log(
  `blind-workbench-verifier-synergy check passed (${ALL_TASKS.length} 12-file tasks, ${mutantsChecked}/60 happy-path mutants rejected, $WORKBENCH mirror + 5-gate blind reproducer bridge verified).`,
);
