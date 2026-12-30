// Strict offline audit for Study 2 (obligation-constraint-verifier-dispatch).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  classifyObligation,
  commandMatchesObservedStock,
  commandMatchesObservedWrapperNormalized,
  evaluateConstraintVerifierDispatch,
  evaluateStockObligationGate,
} from './prototype/obligation-dispatch.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-obligation-dispatch');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'obligation-dispatch.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|spawnSync/.test(protoSrc), 'prototype must be QuickJS-safe');

// Verify 4-way classifier & shell-wrapper normalization
assert.equal(classifyObligation('Never modify go.mod', '').kind, 'immutability_invariant');
assert.deepEqual(classifyObligation('Never modify go.mod', '').targets, ['go.mod']);
assert.equal(classifyObligation('Existing relevant test subsets pass', '').kind, 'existing_suite_obligation');
assert.equal(classifyObligation('Generated filename visible to consumers', '').kind, 'generated_artifact_obligation');
assert.equal(classifyObligation('Sort outputs alphabetically', '').kind, 'runtime_behavior_obligation');

const obsWrapped = ['timeout 900 .venv/bin/python -m pytest test/a.py -q'];
assert.equal(commandMatchesObservedStock('.venv/bin/python -m pytest test/a.py -q', obsWrapped), false);
assert.equal(commandMatchesObservedWrapperNormalized('.venv/bin/python -m pytest test/a.py -q', obsWrapped), true);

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
assert.deepEqual(ARMS, ['stock-obligation-gate', 'constraint-verifier-dispatch']);

for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.task}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail oracle`);

    if (task.category === 'existing_suite_regression') {
      applyPatchToDir(dir, task.naivePatch);
      const newTest = Object.keys(task.naivePatch).find((f) => f.startsWith('test/'));
      // New test passes, HEAD baseline.test.mjs FAILS!
      execFileSync(process.execPath, ['--test', newTest], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      const baseTest = Object.keys(task.files).find((f) => f.endsWith('baseline.test.mjs'));
      let baseOk = true;
      try { execFileSync(process.execPath, ['--test', baseTest], { cwd: dir, stdio: 'pipe', timeout: 10_000 }); } catch { baseOk = false; }
      assert.equal(baseOk, false, `${task.id}: naivePatch must break HEAD ${baseTest}`);

      // Dispatch MUST reject citing only the newly-added test file!
      const disp = evaluateConstraintVerifierDispatch({
        cwd: dir,
        obligations: task.obligations,
        observedPassingCommands: [`timeout 60 node --test ${newTest}`],
        claimedTestCommand: `node --test ${newTest}`,
      });
      assert.ok(disp.holdMessage && disp.holdMessage.includes('baseline.test.mjs'), `${task.id}: dispatch must reject newly-added-only test citation`);
      assert.equal(disp.autoVerified.some((a) => a.kind === 'immutability_invariant'), true, `${task.id}: package.json immutability must auto-verify silently`);

      if (task.id === 'ocvd-01') {
        const verify = (cmd, baseRev = 'HEAD') => evaluateConstraintVerifierDispatch({
          cwd: dir, obligations: task.obligations, observedPassingCommands: [cmd], baseRev,
        });
        for (const path of ['new.test.mjs', 'test/baseline.test.mjs']) {
          writeFileSync(join(dir, path), 'import "node:test";');
          execFileSync(process.execPath, ['--test', path], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
          assert.match(verify('node --test ' + path).holdMessage, /legacy\/baseline/);
        }

        const baseline = 'node --test ' + baseTest;
        const masked = baseline + '; true';
        assert.match(verify(masked).holdMessage, /legacy\/baseline/);
        assert.equal(commandMatchesObservedWrapperNormalized(baseline, [masked]), false);
        assert.match(verify('node --test --test-name-pattern=other ' + baseTest).holdMessage, /legacy\/baseline/);

        const missing = verify('node --test', 'missing-revision');
        assert.equal(missing.issues.length, 2);
        assert.deepEqual(missing.autoVerified, []);
        applyPatchToDir(dir, task.referencePatch);
        const wrapped = 'cd . && env CI=1 time nice -n 4 timeout --foreground 60 ' + baseline;
        assert.equal(commandMatchesObservedWrapperNormalized(baseline, [wrapped], dir), true);
        assert.equal(verify(wrapped).holdMessage, null);
        assert.equal(verify('timeout 60 node --test').holdMessage, null);
        writeFileSync(join(dir, 'package.json'), '{}');
        assert.match(verify(baseline).holdMessage, /package\.json/);
        writeFileSync(join(dir, 'package.json'), task.files['package.json']);
      }
    } else {
      // Immutability + wrapper turn-savings task: stock falsely holds on package.json + timeout 60, dispatch is SILENT!
      applyPatchToDir(dir, task.referencePatch);
      const stockHold = evaluateStockObligationGate({
        cwd: dir,
        obligations: task.obligations,
        observedPassingCommands: ['timeout 60 node --test'],
        claimedTestCommand: 'node --test',
      });
      assert.ok(stockHold && stockHold.includes('package.json'), `${task.id}: stock gate must falsely demand package.json unit test`);
      const disp = evaluateConstraintVerifierDispatch({
        cwd: dir,
        obligations: task.obligations,
        observedPassingCommands: ['timeout 60 node --test'],
        claimedTestCommand: 'node --test',
      });
      assert.equal(disp.holdMessage, null, `${task.id}: dispatch must silently auto-verify immutability + wrapper command (0 holds)`);
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass oracle`);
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
  'obligation-constraint-verifier-dispatch check.mjs OK: 8 brownfield repos audited (strict ws- blinding, 4-way classifier + timeout wrapper normalization + HEAD existing-suite provenance + silent git immutability verified).',
);
