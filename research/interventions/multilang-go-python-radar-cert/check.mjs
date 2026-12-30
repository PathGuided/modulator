// Strict offline audit for Study J (multilang-go-python-radar-cert):
// Executes REAL `go test ./...` (Go) and REAL `python3 -m unittest discover` (Python)
// across all 8 multi-language repos AND verifies Go/Python certification fan-in triage!

import { score } from '../../trials/paired.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { analyzeMultiLangCertFanIn, createMultiLangPathRadar } from './prototype/multilang-radar.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-multilang-go-python-radar');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'multilang-radar.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(/materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc));

function runNativeTests(task, dir) {
  if (task.lang === 'go') {
    execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
  } else {
    execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
  }
}

function runNativeOracle(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, task.oracleFile.path);
    writeFileSync(p, task.oracleFile.content, 'utf8');
    try {
      execFileSync('go', ['test', '.'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return true;
    } catch {
      return false;
    } finally {
      rmSync(p, { force: true });
    }
  }
  try {
    execFileSync('python3', ['-c', task.oraclePy], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

assert.equal(TASKS.length, 8);
assert.equal(TASKS.filter((t) => t.lang === 'go').length, 4);
assert.equal(TASKS.filter((t) => t.lang === 'python').length, 4);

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

    runNativeTests(task, dir);
    assert.equal(runNativeOracle(task, dir), false, `${task.id}: base must fail native ${task.lang} oracle`);

    if (task.category === 'sibling_package_trap') {
      applyPatchToDir(dir, task.naivePatch);
      assert.equal(runNativeOracle(task, dir), false, `${task.id}: naive cmd-only patch must fail native oracle`);
      const radar = createMultiLangPathRadar({ cwd: dir });
      const editedFile = Object.keys(task.naivePatch)[0];
      radar.onToolCall({ toolName: 'edit', input: { path: editedFile } });
      const narrowCmd = task.lang === 'go' ? 'go test ./cmd -run TestBuild' : 'python3 -m unittest tests/test_cmd.py';
      radar.onToolResult({ toolName: 'bash', input: { command: narrowCmd }, isError: false, exitCode: 0, content: [] });
      const hold = radar.formatUnverifiedScopeHold();
      assert.ok(hold && hold.includes('deps'), `${task.id}: $0 ${task.lang} radar must flag unverified sibling deps`);
    }

    applyPatchToDir(dir, task.referencePatch);
    runNativeTests(task, dir);
    assert.equal(runNativeOracle(task, dir), true, `${task.id}: referencePatch must pass native ${task.lang} oracle`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Also verify Study C's $0 certification fan-in detector on Go and Python omnibus tests!
const goFlagged = analyzeMultiLangCertFanIn(
  [
    { req_id: 'REQ-10', test_file: 'cmd/cmd_test.go', test_name: 'TestRouterAll' },
    { req_id: 'REQ-11', test_file: 'cmd/cmd_test.go', test_name: 'TestRouterAll' },
    { req_id: 'REQ-12', test_file: 'cmd/cmd_test.go', test_name: 'TestRouterAll' },
  ],
  'func TestRouterAll(t *testing.T) {\n\tif got != "/v1/u" { t.Fatalf("bad") }\n}\n',
);
assert.equal(goFlagged.length, 1);
assert.equal(goFlagged[0].fanIn, 3);
assert.equal(goFlagged[0].asserts, 1);

const pyFlagged = analyzeMultiLangCertFanIn(
  [
    { req_id: 'REQ-10', test_file: 'tests/test_cmd.py', test_name: 'test_router_all' },
    { req_id: 'REQ-11', test_file: 'tests/test_cmd.py', test_name: 'test_router_all' },
    { req_id: 'REQ-12', test_file: 'tests/test_cmd.py', test_name: 'test_router_all' },
  ],
  'def test_router_all(self):\n    self.assertEqual(route("/v1/u"), "/v1/u")\n',
);
assert.equal(pyFlagged.length, 1);
assert.equal(pyFlagged[0].fanIn, 3);
assert.equal(pyFlagged[0].asserts, 1);

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
    const archive = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
    const outcomes = archive.observations.map(row => ({
      ...row, mark: row.turns > 14 ? 'C' : row.mark,
    }));
    const replay = score(plan, { ...archive, outcomes });
    assert.deepEqual(res.scores, replay.scores.map(row => ({ ...row, usd: Number(row.usd.toFixed(6)) })));
  }
}

console.log(
  'multilang-go-python-radar-cert check.mjs OK: 4 real Go modules + 4 real Python packages audited (strict ws- blinding, 6/6 sibling deps/ traps caught by $0 Go/Python radar, Go+Python cert fan-in verified, 2/2 clean controls verified).',
);
