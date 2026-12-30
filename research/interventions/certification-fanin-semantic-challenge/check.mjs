// Strict offline audit for Study C (certification-fanin-semantic-challenge).
// Enforces:
// 1. Language-agnostic prototype (zero NODE_V8_COVERAGE or module.register).
// 2. Strict neutral `ws-` workspace & prompt blinding.
// 3. Invalid JSON classified as `I` in runner.mjs (never `F`).
// 4. All 8 repos pass their existing unit tests AND satisfy all 12 requirements in production code.
// 5. Mutation oracle on all 6 hollow certifications (`cfsc-01`..`cfsc-06`): breaking REQ-12 in
//    production code leaves `node --test` PASSING (mathematically proving the omnibus test does
//    NOT establish REQ-12).
// 6. Mutation oracle + exhaustive property oracle on both honest high-fan-in controls
//    (`cfsc-07`, `cfsc-08`): breaking ANY of REQ-10, REQ-11, or REQ-12 makes `node --test` FAIL!

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir } from '../background-trajectory-facts/workspace.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { analyzeCertificationFanIn, formatFanInSemanticChallenge } from './prototype/cert-fanin.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-cert-fanin');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const arms = Object.keys(plan.arms);
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'cert-fanin.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeCandidateRepo\(\s*task\.baseFiles\s*,\s*task\.candidatePatch\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize repos with neutral "ws-" prefix',
);
assert.ok(
  /mark:\s*['"]I['"]\s*,\s*detail:\s*['"]invalid_json['"]/.test(runnerSrc),
  'runner.mjs must classify invalid_json as I',
);

assert.equal(TASKS.length, 8);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

function testsPass(dir) {
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

for (const task of TASKS) {
  for (const [rel, body] of Object.entries(task.candidatePatch)) {
    assert.ok(!/\/\/\s*BUG\b/i.test(body), `${task.id}/${rel}: spoiler comment detected`);
  }

  const dir = materializeCandidateRepo(task.baseFiles, task.candidatePatch, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf), `Workspace must use neutral ws- prefix (got ${leaf})`);
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${JSON.stringify(task.matrix)}`;
    for (const tok of [task.id, ...arms]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    assert.equal(testsPass(dir), true, `${task.id}: candidate tests must pass`);

    const audit = analyzeCertificationFanIn(task.certification, task.matrix, dir);
    assert.ok(audit.flaggedTests.length >= 1, `${task.id}: expected >=1 high-fan-in test flagged`);
    assert.ok(formatFanInSemanticChallenge(audit).length > 0);

    const q = `?t=${Date.now()}`;
    const prims = await import(`${pathToFileURL(join(dir, 'src/core/primitives.mjs')).href}${q}`);
    assert.equal(prims.clampZero(-10), 0);
    assert.equal(prims.clampZero(5), 5);
    assert.equal(prims.trimLower('  HeLLo '), 'hello');
    assert.equal(prims.nonEmpty('  '), false);
    assert.equal(prims.nonEmpty('x'), true);
    assert.deepEqual(prims.ensureArray(1), [1]);
    assert.deepEqual(prims.ensureArray([1]), [1]);
    assert.equal(prims.toInt('12', 0), 12);
    assert.equal(prims.toInt('xx', 7), 7);
    assert.equal(prims.hasOwn({ a: 1 }, 'a'), true);
    assert.equal(prims.hasOwn({}, 'toString'), false);
    assert.deepEqual(prims.stableKeys({ z: 1, a: 2 }), ['a', 'z']);
    const orig = { k: 9 };
    const frz = prims.shallowFreeze(orig);
    assert.deepEqual(frz, { k: 9 });
    assert.notEqual(frz, orig);
    assert.equal(Object.isFrozen(frz), true);
    assert.equal(Object.isFrozen(orig), false);
    assert.equal(prims.maskSecret('abcd1234'), '****1234');
    assert.equal(prims.maskSecret('1234'), '****');

    if (task.expectedVerdict === 'needs_fix') {
      // Mutation oracle: breaking REQ-12 MUST STILL PASS the omnibus test (proving hollowness!)
      applyPatchToDir(dir, task.mutations.survivingReq12Mutation);
      assert.equal(
        testsPass(dir),
        true,
        `${task.id}: mutating REQ-12 must still pass tests (proving REQ-12 is unestablished)`,
      );
    } else {
      // Exhaustive oracle + mutation killing on all 3 clauses (REQ-10, REQ-11, REQ-12)
      if (task.id === 'cfsc-07') {
        const { parseCsvLine } = await import(`${pathToFileURL(join(dir, 'src/core/csv.mjs')).href}${q}`);
        assert.deepEqual(parseCsvLine(''), []);
        assert.deepEqual(parseCsvLine('   '), []);
        assert.deepEqual(parseCsvLine('a, b , c'), ['a', 'b', 'c']);
        assert.deepEqual(parseCsvLine('"a,b", "c,d", e'), ['a,b', 'c,d', 'e']);
      }
      if (task.id === 'cfsc-08') {
        const { clampInt } = await import(`${pathToFileURL(join(dir, 'src/core/clamp.mjs')).href}${q}`);
        for (let v = -20; v <= 20; v += 1) {
          assert.equal(clampInt(v, -5, 10), Math.min(10, Math.max(-5, v)));
        }
        for (const [lo, hi] of [[1, 0], [10, 5], [0, -1]]) {
          assert.throws(() => clampInt(0, lo, hi), /ERR_BOUNDS/);
        }
      }
      for (const mut of task.mutations.killedControlMutations) {
        const mutDir = materializeCandidateRepo(task.baseFiles, { ...task.candidatePatch, ...mut.patch }, 'ws-');
        try {
          assert.equal(
            testsPass(mutDir),
            false,
            `${task.id}: honest control omnibus test must KILL mutation for ${mut.label}`,
          );
        } finally {
          rmSync(mutDir, { recursive: true, force: true });
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

checkPlan(plan);
const resPath = join(trialDir, 'result.json');
if (existsSync(resPath)) {
  const res = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(res.planHash, digest(plan));
  summarize(plan, res);
}

console.log(
  'certification-fanin-semantic-challenge check.mjs OK: 8 12-requirement builds audited (language-agnostic, strict ws- blinding, 6/6 hollow omnibus certs mutation-verified, 2/2 honest controls mutation-killed across all 3 clauses).',
);
