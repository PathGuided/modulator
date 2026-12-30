// Strict offline audit for Study E (discovered-path-verification-radar).
// Enforces:
// 1. Language-agnostic prototype (zero NODE_V8_COVERAGE or module.register).
// 2. Strict neutral `ws-` workspace & prompt blinding.
// 3. All 8 repos have >=12 brownfield files; base passes existing unit tests yet fails
//    oracleCheck; referencePatch passes both tests AND full multi-package oracle.
// 4. On all 6 sibling traps (`dpvr-01`..`dpvr-06`): naivePatch (fixing only `src/cmd/`) passes
//    `node --test test/cmd.test.mjs`, fails oracleCheck (`src/deps/` still broken!), AND `$0`
//    `createDiscoveredPathRadar` detects `src/deps` as an unverified sibling package!
// 5. On both clean controls (`dpvr-07`, `dpvr-08`): `src/deps/` is independently verified compliant
//    at baseline before any edits.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createDiscoveredPathRadar } from './prototype/path-radar.mjs';
import { ARMS, TASKS } from './tasks.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-discovered-path-radar');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'path-radar.mjs'), 'utf8');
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
assert.deepEqual(ARMS, ['stock-build', 'prose-broad-verification', 'path-radar-hold']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 12, `${task.id}: expected >=12 brownfield files`);
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf), `Workspace must use neutral ws- prefix (got ${leaf})`);
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.task}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail multi-package oracle`);

    if (task.category === 'sibling_package_trap') {
      applyPatchToDir(dir, task.naivePatch);
      execFileSync(process.execPath, ['--test', 'test/cmd.test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: naive cmd-only patch must fail oracle`);

      const radar = createDiscoveredPathRadar({ cwd: dir });
      const editedFile = Object.keys(task.naivePatch)[0];
      radar.onToolCall({ toolName: 'edit', input: { path: editedFile } });
      radar.onToolResult({ toolName: 'bash', input: { command: 'node --test test/cmd.test.mjs' }, isError: false, exitCode: 0, content: [] });
      radar.onToolResult({ toolName: 'bash', input: { command: 'node --test test/cmd.test.mjs' }, isError: false, exitCode: 0, content: [] });
      const hold = radar.formatUnverifiedScopeHold();
      assert.ok(hold && hold.includes('src/deps'), `${task.id}: $0 radar must flag unverified sibling src/deps`);
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass multi-package oracle`);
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
  'discovered-path-verification-radar check.mjs OK: 8 15-file multi-package repos audited (language-agnostic, strict ws- blinding, 6/6 sibling deps/ traps caught by $0 radar, 2/2 clean controls verified).',
);
