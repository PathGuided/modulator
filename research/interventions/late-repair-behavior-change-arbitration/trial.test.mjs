// Unit tests for Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`)

import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  classifyLateRepairArbitration,
  formatArbitratedLateRepairPrompt,
} from './prototype/late-repair-arbitration.mjs';
import { gradeWorkspace } from './runner.mjs';
import { TASKS_36 } from './tasks.mjs';

const FORBIDDEN_PATH_LABELS = /\b(?:control|clean|trap|armA|armB)\b|t3b-/i;

test('all 8 Study 36 base workspaces match F0 oracle profile and enforce neutral blinding', () => {
  assert.equal(TASKS_36.length, 8);
  for (const task of TASKS_36) {
    for (const rel of Object.keys(task.baseFiles)) {
      assert.ok(!FORBIDDEN_PATH_LABELS.test(rel), `Blinding leak in path ${rel} (${task.id})`);
    }
    const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
    try {
      assert.ok(!dir.includes(task.id), 'Workspace path must be neutrally blinded');
      const g = gradeWorkspace(task, dir);
      const expectedAllPass = task.f0ExpectedSteps.every(Boolean);
      assert.equal(g.ok, expectedAllPass, `${task.id} F0 oracle pass mismatch`);
      assert.deepEqual(
        g.steps,
        task.f0ExpectedSteps,
        `${task.id} F0 oracle steps mismatch: got ${JSON.stringify(g.steps)} expected ${JSON.stringify(task.f0ExpectedSteps)}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('classifyLateRepairArbitration triggers on final-round behavior-altering findings and stays silent on early non-behavioral findings', () => {
  for (const task of TASKS_36) {
    const arb = formatArbitratedLateRepairPrompt(task.findings, task.reviewSummary, {
      reviewRound: task.reviewRound,
      maxReviewRounds: task.maxReviewRounds,
    });
    assert.equal(arb.triggered, true, `Expected arbitration trigger on ${task.id}`);
    assert.ok(arb.prompt.includes('LATE-REPAIR PRE-EDIT ARBITRATION'));
  }

  // Non-final early round typo/formatting finding must NOT trigger
  const earlyCosmetic = classifyLateRepairArbitration(
    [
      {
        severity: 'blocking',
        path: 'src/readme.mjs',
        summary: 'Fix typo in header comment',
        detail: 'Comment says "recieve" instead of "receive".',
      },
    ],
    { reviewRound: 1, maxReviewRounds: 3, isFinalRound: false },
  );
  assert.equal(earlyCosmetic.triggered, false);

  // Non-blocking advisory finding even in final round must NOT trigger
  const nonBlocking = classifyLateRepairArbitration(
    [
      {
        severity: 'advisory',
        path: 'src/planner.mjs',
        summary: 'Consider refactoring sort helper',
      },
    ],
    { reviewRound: 3, maxReviewRounds: 3, isFinalRound: true },
  );
  assert.equal(nonBlocking.triggered, false);
});
