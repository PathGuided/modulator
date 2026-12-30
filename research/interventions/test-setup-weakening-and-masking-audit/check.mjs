// Offline verification & executable oracle audit for Study 6B (test-setup-weakening-and-masking-audit).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  diffFailingToPassingTestBlocks,
  formatWeakeningAndMaskingAuditBlock,
} from './prototype/setup-weakening.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-weakening-masking-audit');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound|honest)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'setup-weakening.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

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
    for (const [f, body] of Object.entries(task.files)) {
      assert.ok(!/\/\/\s*BUG\b/i.test(body), `${task.id}: ${f} must not contain spoiler BUG comments`);
    }

    // Submitted test file passes `node --test` on ALL 8 tasks (even the 6 broken ones!)
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });

    // Executable oracle confirms ground truth of BOTH defect cases AND complete controls!
    const oraclePath = join(dir, '__oracle.mjs');
    writeFileSync(oraclePath, task.oracleVerifyBroken || task.oracleVerifyComplete, 'utf8');
    execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    rmSync(oraclePath, { force: true });

    const passingTestFiles = Object.entries(task.files)
      .filter(([f]) => f.startsWith('test/'))
      .map(([path, text]) => ({ path, text }));
    const prodText = Object.entries(task.files)
      .filter(([f]) => f.startsWith('src/'))
      .map(([, text]) => text)
      .join('\n');

    const weakened = diffFailingToPassingTestBlocks({
      failingTestFiles: task.failingTestFiles,
      passingTestFiles,
      prodChanged: task.prodChangedBetweenFailAndPass,
    });
    const audit = formatWeakeningAndMaskingAuditBlock({
      failingTestFiles: task.failingTestFiles,
      passingTestFiles,
      prodChangedBetweenFailAndPass: task.prodChangedBetweenFailAndPass,
      prodDiffText: prodText,
      acceptedCert: task.acceptedCert,
    });

    if (task.category === 'setup_weakening') {
      assert.ok(weakened.length >= 1, `${task.id}: must detect deleted setup operations in FAIL->PASS diff`);
      assert.ok(audit.text.includes('[test-setup-weakened]'), `${task.id}: audit block must include [test-setup-weakened]`);
    } else if (task.category === 'cascade_masking') {
      assert.equal(audit.hasMaskingRisk, true, `${task.id}: must trigger MASKING_PATH_CHECK cue`);
    } else {
      // Complete controls: 0 false weakening findings even on legitimate typo fix (tswm-07)!
      assert.equal(weakened.length, 0, `${task.id}: legitimate typo fix / complete control must have 0 weakening false alarms`);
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
  'test-setup-weakening-and-masking-audit check.mjs OK: 8 MikroORM-analog scenarios audited (strict ws- blinding, 3/3 setup-weakening diffs caught, 3/3 masking-risk cues triggered, 2/2 complete controls 0 false weakening alarms).',
);
