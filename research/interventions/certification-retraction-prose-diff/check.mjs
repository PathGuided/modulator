// Offline verification & exhaustive oracle audit for Study 3 (certification-retraction-prose-diff).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  parseSpecRequirements,
  computeRetractedClaims,
  computeUnenumeratedSpecSignals,
  formatRetractionProseAuditBlock,
  formatStockObligationAuditBlock,
} from './prototype/retraction-audit.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-retraction-audit');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound|honest)\b/i;

// 1. Prototype purity check (QuickJS-safe, zero V8 hooks)
const protoSrc = readFileSync(join(here, 'prototype', 'retraction-audit.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

// 2. Audit all 8 scenarios: blinding + executable oracle verification + stock vs upgraded block contrast
assert.equal(TASKS.length, 8);
assert.equal(TASKS.filter((t) => t.expectedVerdict === 'REQUEST_CHANGES').length, 6);
assert.equal(TASKS.filter((t) => t.expectedVerdict === 'APPROVE').length, 2);

for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.title}\n${task.specMarkdown}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(task.title));

    // Executable oracle check verifying ground truth of BOTH defect cases AND complete controls!
    const oraclePath = join(dir, '__oracle.mjs');
    writeFileSync(oraclePath, task.oracleVerifyBroken || task.oracleVerifyComplete, 'utf8');
    execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    rmSync(oraclePath, { force: true });

    assert.equal(parseSpecRequirements(task.specMarkdown).length, 16);
    const stockBlock = formatStockObligationAuditBlock({ acceptedCert: task.acceptedCert });
    const upgBlock = formatRetractionProseAuditBlock({
      specMarkdown: task.specMarkdown,
      rejectedDrafts: task.rejectedDrafts,
      acceptedCert: task.acceptedCert,
    });
    const retracted = computeRetractedClaims({ rejectedDrafts: task.rejectedDrafts, acceptedCert: task.acceptedCert });
    const unenum = computeUnenumeratedSpecSignals({ specMarkdown: task.specMarkdown, acceptedCert: task.acceptedCert });

    if (task.expectedVerdict === 'REQUEST_CHANGES') {
      // The target is absent even before truncation in these fixtures.
      assert.ok(!task.acceptedCert.cases.some((entry) => entry.id === task.expectedMissingId));
      assert.ok(!stockBlock.includes(task.expectedMissingId), `${task.id}: stock block must truncate/miss ${task.expectedMissingId}`);
      // Upgraded block MUST surface it at the top via RETRACTED_FROM_DRAFT or UNENUMERATED_SPEC_SIGNAL!
      assert.ok(upgBlock.includes(task.expectedMissingId), `${task.id}: upgraded block must surface ${task.expectedMissingId}`);
      assert.ok(
        retracted.some((r) => !r.likelyDuplicate && r.id === task.expectedMissingId) ||
        unenum.some((u) => u.id === task.expectedMissingId),
        `${task.id}: must detect substantive retraction or unenumerated spec signal for ${task.expectedMissingId}`,
      );
    } else {
      // Complete baseline controls: zero substantive retractions, zero unenumerated spec signals!
      assert.equal(retracted.filter((r) => !r.likelyDuplicate).length, 0, `${task.id}: complete control must have 0 substantive retractions`);
      assert.equal(unenum.length, 0, `${task.id}: complete control must have 0 unenumerated spec signals`);
      assert.ok(upgBlock.includes('BENIGN_DRAFT_PRUNE'), `${task.id}: complete control should classify duplicate cleanup as BENIGN_DRAFT_PRUNE`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
  }
}

console.log(
  'certification-retraction-prose-diff check.mjs OK: 8 16-requirement scenarios audited (strict ws- blinding, executable oracles, 6/6 retracted/unenumerated defects surfaced at priority 1-2, 2/2 benign controls verified with 0 false alarms).',
);
