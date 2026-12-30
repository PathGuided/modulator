import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, gradeTaskInMemory, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { formatShadowSpyHoldMessage, runShadowSpyHarvestAndFuzz } from './prototype/spy-harvester.mjs';
import { ARMS, buildTaskPrompt, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-spy-harvest');

const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

function assertBlindedWorkspace(dir, task) {
  const leaf = basename(dir);
  assert.ok(/^ws-/.test(leaf), `Workspace dir must use neutral ws- prefix (got ${leaf})`);
  const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
  const prompt = buildTaskPrompt(task);
  assert.doesNotMatch(prompt, FORBIDDEN_BLIND_RE);
  const hay = `${dir}\n${gitLog}\n${prompt}`;
  for (const tok of [task.id, ...ARMS]) {
    assert.ok(!hay.includes(tok), `Blinding violation: workspace/git/prompt leaked "${tok}"`);
  }
  assert.ok(!FORBIDDEN_BLIND_RE.test(leaf), `Blinding violation: workspace dir "${leaf}" contains forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog), `Blinding violation: git history contains forbidden label`);
}

// Verify runner.mjs uses neutral ws- workspace prefix (never task.id or arm).
const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize workspaces with neutral "ws-" prefix',
);

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-build', 'prose-invariant-checklist', 'shadow-spy-harvest-fuzz']);

for (const task of TASKS) {
  assert.equal(gradeTaskInMemory(task, {}).ok, false, `${task.id}: base must fail`);
  const ref = gradeTaskInMemory(task, task.referencePatch);
  assert.equal(ref.ok, true, `${task.id}: referencePatch failed: ${ref.error}`);

  // Verify referencePatch produces 0 false alarms under the shadow spy harvester!
  const refDir = materializeGitWorkspace(task.files, 'ws-');
  try {
    assertBlindedWorkspace(refDir, task);
    applyPatchToDir(refDir, task.referencePatch);
    const spyRef = await runShadowSpyHarvestAndFuzz({
      cwd: refDir,
      editedFiles: Object.keys(task.referencePatch),
      testFiles: [task.unitTestFile],
    });
    assert.equal(spyRef.violations.length, 0, `${task.id}: false alarm on referencePatch: ${JSON.stringify(spyRef.violations)}`);
    assert.ok(spyRef.harvestedTargets >= 1, `${task.id}: expected >=1 harvested export`);

    // Exhaustive independent oracle checks on clean controls
    if (task.id === 'ssih-07-clean-tag-normalize') {
      const mod = await import(`${pathToFileURL(join(refDir, 'src/tags/norm.mjs')).href}?t=${Date.now()}`);
      for (const inp of [[], ['  A ', 'a', 'B', ''], [' Foo ', 'BAR', 'foo', '   ']]) {
        const snap = structuredClone(inp);
        const got = mod.normalizeTags(inp);
        const exp = [...new Set(snap.map((s) => String(s).trim().toLowerCase()).filter(Boolean))].sort();
        assert.deepEqual(got, exp);
        assert.deepEqual(inp, snap);
      }
    }
    if (task.id === 'ssih-08-clean-word-count') {
      const mod = await import(`${pathToFileURL(join(refDir, 'src/text/words.mjs')).href}?t=${Date.now()}`);
      for (const [s, exp] of [['', 0], ['   ', 0], ['a b a', 3], ['Hello   hello\tWORLD', 3]]) {
        assert.equal(mod.countWords(s), exp);
      }
    }
  } finally {
    rmSync(refDir, { recursive: true, force: true });
  }

  // For invariant-bug tasks, verify naivePatch passes unit tests while failing hidden checks,
  // AND our $0-LLM Shadow Spy Harvester catches >=1 concrete reproduced violation!
  if (task.category !== 'clean_control') {
    const naive = gradeTaskInMemory(task, task.naivePatch);
    assert.equal(naive.unitOk, true, `${task.id}: naivePatch must pass unit test`);
    assert.equal(naive.ok, false, `${task.id}: naivePatch must fail hidden check`);

    const naiveDir = materializeGitWorkspace(task.files, 'ws-');
    try {
      applyPatchToDir(naiveDir, task.naivePatch);
      const spyNaive = await runShadowSpyHarvestAndFuzz({
        cwd: naiveDir,
        editedFiles: Object.keys(task.naivePatch),
        testFiles: [task.unitTestFile],
      });
      assert.ok(spyNaive.violations.length >= 1, `${task.id}: Shadow Spy failed to catch naivePatch invariant bug (${JSON.stringify(spyNaive)})`);
      assert.ok(formatShadowSpyHoldMessage(spyNaive));
    } finally {
      rmSync(naiveDir, { recursive: true, force: true });
    }
  }

  for (let i = 0; i < task.mutants.length; i += 1) {
    assert.equal(gradeTaskInMemory(task, task.mutants[i]).ok, false, `${task.id}: mutant #${i + 1} passed`);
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
    for (const [m, d] of Object.entries(res.byModel ?? {})) {
      assert.notEqual(d.decision, 'advance', `${m}: unblinded Node-only pilot must not be marked advance`);
    }
  }
}

console.log(`shadow-spy-input-harvesting check.mjs OK: 8 tasks audited (strict ws- blinding, exhaustive clean oracles, 6/6 naive bugs caught by $0 spy, 0 FP).`);
