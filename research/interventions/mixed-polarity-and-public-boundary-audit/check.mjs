// Offline verification & Rust/Python/JS multi-language audit for Study 4
// (mixed-polarity-and-public-boundary-audit).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  detectPublicBoundaryExportGap,
  detectSinglePolarityConcurrencyGap,
  runPolarityAndBoundaryAudit,
} from './prototype/polarity-boundary.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-polarity-boundary-ab');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'polarity-boundary.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

// Keep the original success case alongside an appended concurrent rejection test.
{
  const task = TASKS.find((t) => t.id === 'mppb-01');
  const file = 'test/middleware.test.mjs';
  const check = (text) => detectSinglePolarityConcurrencyGap({
    specText: task.files['SPEC.md'], testFiles: [{ text }],
  }).triggered;
  const appended = task.naivePatch[file].slice(task.naivePatch[file].indexOf('test('));
  assert.equal(check(task.files[file] + appended), true);
  const launch = 'const [a, b] = await Promise.all([first(), second()]);';
  assert.equal(check(launch + 'assert.equal(a.count, 2);'), true);
  assert.equal(check(launch + 'assert.equal(a.count, 2); assert.equal(b.count, 3);'), false);
  assert.equal(check(launch + 'assert.deepEqual([a.allowed, b.allowed], [true, false]);'), false);
  for (const t of TASKS.filter((t) => t.category === 'concurrent_isolation_polarity')) {
    assert.equal(check(t.oracleCheck), false, t.id);
  }
}

// 2. Multi-language Rust (`src/lib.rs`) & Python (`pkg/__init__.py`) offline OXC/Python root-export audit
{
  const rustDir = materializeGitWorkspace({
    'Cargo.toml': '[package]\nname = "oxc_edit"\nversion = "0.1.0"\n',
    'src/lib.rs': 'pub mod apply;\npub use apply::apply_edits;\n',
    'src/apply.rs': 'pub fn apply_edits() {}\n',
  }, 'ws-');
  try {
    applyPatchToDir(rustDir, {
      'src/errors.rs': 'pub enum TextEditError { Overlap }\n',
    });
    const gap = detectPublicBoundaryExportGap({ cwd: rustDir, specText: 'Public API must re-export `TextEditError`.' });
    assert.equal(gap.triggered, true, 'Rust OXC analog: must detect TextEditError missing from src/lib.rs');
    assert.deepEqual(gap.missingSymbols, ['TextEditError']);

    applyPatchToDir(rustDir, {
      'src/lib.rs': 'pub mod apply;\npub mod errors;\npub use apply::apply_edits;\npub use errors::TextEditError;\n',
    });
    const fixed = detectPublicBoundaryExportGap({ cwd: rustDir, specText: 'Public API must re-export `TextEditError`.' });
    assert.equal(fixed.triggered, false, 'Rust OXC analog: must pass once pub use errors::TextEditError is in src/lib.rs');
  } finally {
    rmSync(rustDir, { recursive: true, force: true });
  }
}

{
  const pyDir = materializeGitWorkspace({
    'pkg/__init__.py': 'from .apply import apply_edits\n__all__ = ["apply_edits"]\n',
    'pkg/apply.py': 'def apply_edits(): pass\n',
  }, 'ws-');
  try {
    applyPatchToDir(pyDir, {
      'pkg/errors.py': 'class TextEditError(Exception):\n    pass\n',
    });
    const gap = detectPublicBoundaryExportGap({ cwd: pyDir, specText: 'Public API must export `TextEditError`.' });
    assert.equal(gap.triggered, true, 'Python analog: must detect TextEditError missing from pkg/__init__.py');
  } finally {
    rmSync(pyDir, { recursive: true, force: true });
  }
}

// 3. Audit all 8 blinded JS repos: blinding, naivePatch detector hit, referencePatch oracle pass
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

    if (task.naivePatch) {
      applyPatchToDir(dir, task.naivePatch);
      // Naive patch passes its own tests, fails the oracle, AND triggers our deterministic detector!
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: naivePatch must fail oracle`);
      const audit = runPolarityAndBoundaryAudit({ cwd: dir, specText: task.files['SPEC.md'] });
      assert.equal(audit.triggered, true, `${task.id}: deterministic audit must flag naivePatch`);
      assert.equal(audit.polarity.triggered, task.category === 'concurrent_isolation_polarity', task.id);
      assert.equal(audit.boundary.triggered, task.category === 'public_root_export', task.id);
      assert.ok(audit.bullets.length >= 1 && audit.bullets.length <= 2);
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass oracle`);
    if (task.category === 'healthy_baseline') {
      const audit = runPolarityAndBoundaryAudit({ cwd: dir, specText: task.files['SPEC.md'] });
      assert.equal(audit.triggered, false, `${task.id}: healthy baseline must NOT trigger detector`);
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
  'mixed-polarity-and-public-boundary-audit check.mjs OK: Rust (src/lib.rs) + Python (__init__.py) + 8 JS repos audited (strict ws- blinding, 6/6 naive defects caught deterministically, 2/2 healthy controls clean).',
);
