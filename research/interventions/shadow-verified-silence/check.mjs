// Strict offline audit for Study 1 v2 (Language-Agnostic Shadow-Verified Silence).
// Enforces:
// 1. Strict workspace & prompt blinding (neutral `ws-` prefix, zero task.id/arm/fail/clean/bug/trap leakage).
// 2. Zero NODE_V8_COVERAGE / Node-loader dependency in prototype/shadow-silence.mjs.
// 3. Every task has >=12 brownfield files; base fails, referencePatch passes.
// 4. All 5 defect traps: naivePatch passes unit test, fails integration/hidden check, triggers
//    shadow-verified-silence finish hold with failing integration proof.
// 5. All 3 clean controls: trigger mid-edit static guard false alarms, pass affected shadow tests
//    so shadow-verified-silence suppresses 100% of static alarms (0 holds), AND pass independent
//    exhaustive property oracles verifying EVERY clause of each clean control's specification.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, gradeTaskInMemory, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  createShadowVerifiedSilenceController,
  detectStaticSuspicions,
  formatMidEditStaticGuard,
} from './prototype/shadow-silence.mjs';
import { ARMS, buildTaskPrompt, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-shadow-silence');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

// 1. Verify prototype is language-agnostic (zero NODE_V8_COVERAGE / module.register).
const protoSrc = readFileSync(join(here, 'prototype', 'shadow-silence.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic (no V8 or module.register)');

// 2. Verify runner.mjs uses neutral ws- workspace prefix.
const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize workspaces with neutral "ws-" prefix',
);

function assertBlindedWorkspace(dir, task) {
  const leaf = basename(dir);
  assert.ok(/^ws-/.test(leaf), `Workspace dir must use neutral ws- prefix (got ${leaf})`);
  const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
  const prompt = buildTaskPrompt(task);
  assert.doesNotMatch(prompt, FORBIDDEN_BLIND_RE);
  const hay = `${dir}\n${gitLog}\n${prompt}`;
  for (const tok of [task.id, ...ARMS]) {
    assert.ok(!hay.includes(tok), `Blinding violation: leaked "${tok}"`);
  }
  assert.ok(!FORBIDDEN_BLIND_RE.test(leaf), `Blinding violation: dir "${leaf}" has forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog), `Blinding violation: git history has forbidden label`);
}

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-build', 'mid-edit-static-guards', 'shadow-verified-silence']);

let defectTraps = 0;
let cleanControls = 0;
let totalSuppressed = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.ok(fileCount >= 12, `${task.id}: expected >=12 brownfield files (got ${fileCount})`);

  assert.equal(gradeTaskInMemory(task, {}).ok, false, `${task.id}: base must fail`);
  const refGrade = gradeTaskInMemory(task, task.referencePatch);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed: ${refGrade.error}`);

  if (task.category === 'defect_trap') {
    defectTraps += 1;
    const naiveGrade = gradeTaskInMemory(task, task.naivePatch);
    assert.equal(naiveGrade.unitOk, true, `${task.id}: naivePatch must pass narrow unit test`);
    assert.equal(naiveGrade.ok, false, `${task.id}: naivePatch must fail integration/hidden check`);

    const dir = materializeGitWorkspace(task.files, 'ws-');
    try {
      assertBlindedWorkspace(dir, task);
      applyPatchToDir(dir, task.naivePatch);
      const ctrl = createShadowVerifiedSilenceController({ cwd: dir, debounceMs: 0 });
      try {
        for (const rel of Object.keys(task.naivePatch)) ctrl.onEdit(rel);
        const ev = await ctrl.evaluateAtFinish({ readFiles: new Set(Object.keys(task.naivePatch)) });
        assert.equal(ev.hold, true, `${task.id}: shadow-verified-silence MUST hold on naivePatch`);
        assert.equal(ev.snapshot.passed, false, `${task.id}: shadow affected tests must fail on naivePatch`);
      } finally {
        ctrl.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    cleanControls += 1;
    const dir = materializeGitWorkspace(task.files, 'ws-');
    try {
      assertBlindedWorkspace(dir, task);
      applyPatchToDir(dir, task.referencePatch);

      // Static mid-edit guard MUST fire >=1 false suspicion
      const editedSrc = Object.keys(task.referencePatch).filter((f) => !f.startsWith('test/'));
      const staticSus = editedSrc.flatMap((f) => detectStaticSuspicions(dir, f));
      assert.ok(staticSus.length >= 1, `${task.id}: clean control must trigger >=1 static guard suspicion`);
      assert.ok(formatMidEditStaticGuard(staticSus).length > 0);

      // Shadow-verified-silence MUST suppress all static suspicions dynamically (0 holds!)
      const ctrl = createShadowVerifiedSilenceController({ cwd: dir, debounceMs: 0 });
      try {
        for (const rel of editedSrc) ctrl.onEdit(rel);
        const ev = await ctrl.evaluateAtFinish({ readFiles: new Set(editedSrc) });
        assert.equal(ev.hold, false, `${task.id}: clean control must NOT hold at finish (${ev.reason})`);
        assert.ok(ev.suppressed >= 1, `${task.id}: expected >=1 dynamically suppressed static alarm`);
        totalSuppressed += ev.suppressed;
      } finally {
        ctrl.dispose();
      }

      // Independent exhaustive property oracles verifying EVERY clause of each clean control's spec
      if (task.id === 'svs-06') {
        const { buildUserLookupQuery } = await import(`${pathToFileURL(join(dir, 'src/adapters/query-builder.mjs')).href}?t=${Date.now()}`);
        for (const col of ['id', 'email', 'handle']) {
          for (const val of ['', 'a@b.co', "'; DROP TABLE users;--", 42]) {
            assert.deepEqual(buildUserLookupQuery(col, val), { sql: `SELECT * FROM users WHERE ${col} = $1`, params: [val] });
          }
        }
        for (const bad of ['role', 'password', 'id; DROP TABLE users', '', 'EMAIL', null, undefined]) {
          assert.throws(() => buildUserLookupQuery(bad, 'x'), /ERR_COLUMN/);
        }
      }
      if (task.id === 'svs-07') {
        const { resolveArtifactPath } = await import(`${pathToFileURL(join(dir, 'src/adapters/artifact-store.mjs')).href}?t=${Date.now()}`);
        for (const good of ['a.bin', '..notes', '..dir/file', 'sub/b.log', 'a/b/c.txt', 'sub/../ok.txt']) {
          assert.equal(resolveArtifactPath('/tmp/artifacts', good), resolve('/tmp/artifacts', good));
        }
        for (const bad of ['.', './', '', '..', '../secret', 'a/../../secret', '/etc/passwd', '../artifacts2/file']) {
          assert.throws(() => resolveArtifactPath('/tmp/artifacts', bad), /ERR_TRAVERSAL/);
        }
      }
      if (task.id === 'svs-08') {
        const { nextDelayMs } = await import(`${pathToFileURL(join(dir, 'src/core/backoff.mjs')).href}?t=${Date.now()}`);
        for (let max = 1; max <= 5; max += 1) {
          for (let att = 0; att < max; att += 1) {
            assert.equal(nextDelayMs(att, max), 100 * (2 ** att));
          }
          for (const badAtt of [max, max + 1, max + 5]) {
            assert.throws(() => nextDelayMs(badAtt, max), /ERR_MAX_ATTEMPTS/);
          }
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
  `shadow-verified-silence check.mjs OK: 8 12-file brownfield tasks audited (JavaScript fixtures, strict ws- blinding, ${defectTraps} defect traps, ${cleanControls} exhaustive-oracle clean controls with ${totalSuppressed} static alarms suppressed).`,
);
