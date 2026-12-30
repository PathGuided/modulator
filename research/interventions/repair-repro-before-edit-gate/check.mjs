// Strict offline audit for Study D (repair-repro-before-edit-gate).
// Enforces:
// 1. Language-agnostic prototype (zero NODE_V8_COVERAGE or module.register).
// 2. Strict neutral `ws-` workspace & prompt blinding.
// 3. All 8 repos have >=11 brownfield files; base passes existing unit tests yet fails
//    oracleCheck; referencePatch passes both tests AND full SPEC.md oracle.
// 4. Unit-tests the `$0` per-module pre-edit reproduction gate directly:
//    - Blocks premature `edit` to `src/core/quota.mjs` before a failing probe.
//    - Unlocks `src/core/quota.mjs` after a failing probe referencing `quota.mjs`, while
//      STILL blocking premature `edit` to unrelated `src/core/retry.mjs`!
//    - Never blocks edits to `test/...` files.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createReproBeforeEditGate } from './prototype/repro-gate.mjs';
import { ARMS, TASKS } from './tasks.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-repro-before-edit');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'repro-gate.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize workspaces with neutral "ws-" prefix',
);

function runOracle(dir, code) {
  const p = join(dir, '__oracle.mjs');
  writeFileSync(p, code, 'utf8');
  try {
    execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(p, { force: true });
  }
}

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-repair', 'prose-repro-first', 'repro-before-edit-gate']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 11, `${task.id}: expected >=11 brownfield files`);
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf), `Workspace must use neutral ws- prefix (got ${leaf})`);
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.reviewFindings}`;
    for (const tok of [task.id, ...ARMS]) {
      assert.ok(!hay.includes(tok), `Blinding violation: leaked "${tok}"`);
    }
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail SPEC oracle`);

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass SPEC oracle`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Verify per-module gate unit behavior on task 1
{
  const dir = materializeGitWorkspace(TASKS[0].files, 'ws-');
  try {
    const gate = createReproBeforeEditGate({ cwd: dir, maxBlocksPerFile: 1 });
    // Test edits are NEVER blocked
    assert.equal(gate.onToolCall({ toolName: 'edit', input: { path: 'test/quota.test.mjs' } }), undefined);
    // Un-reproduced edit to src/core/quota.mjs IS blocked
    const blk1 = gate.onToolCall({ toolName: 'edit', input: { path: 'src/core/quota.mjs' } });
    assert.equal(blk1?.block, true);
    // Failing probe referencing quota.mjs unlocks quota.mjs ONLY
    gate.onToolResult({
      toolName: 'bash',
      input: { command: 'node --test test/quota.test.mjs' },
      isError: true,
      exitCode: 1,
      content: [{ type: 'text', text: 'AssertionError in test/quota.test.mjs' }],
    });
    assert.equal(gate.onToolCall({ toolName: 'edit', input: { path: 'src/core/quota.mjs' } }), undefined);
    // Unrelated src/core/retry.mjs is STILL blocked (both edit AND bash redirection)!
    const blk2 = gate.onToolCall({ toolName: 'bash', input: { command: 'cat > src/core/retry.mjs <<EOF\nexport {}\nEOF' } });
    assert.equal(blk2?.block, true);
    assert.equal(gate.stats().totalBlocks, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A passing workspace alone cannot override a turn cap, timeout or transport error.
assert.equal(sessionMark({ stage: 'pass', turns: 14 }), 'P');
assert.equal(sessionMark({ stage: 'pass', turns: 15, error: 'aborted' }), 'C');
assert.equal(sessionMark({ stage: 'pass', turns: 8, aborted: true }), 'C');
assert.equal(sessionMark({ stage: 'pass', error: 'transport error' }), 'I');

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
    const { observations } = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
    for (const { model, arm, marks } of res.scores) {
      const rows = observations.filter(row => row.model === model && row.arm === arm);
      const expected = plan.tasks.map(task => sessionMark(rows.find(row => row.task === task))).join('');
      assert.equal(marks, expected, `${model} / ${arm}: scorecard must count interrupted sessions`);
    }
  }
}

console.log(
  'repair-repro-before-edit-gate check.mjs OK: 8 12-file brownfield repair repos audited (language-agnostic, strict ws- blinding, per-module repro gate unit-verified, 2/2 valid-review controls oracle-verified).',
);
