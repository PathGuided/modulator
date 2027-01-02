// Unit & Workspace Sanity Tests for Study 39 (`independent-observer-review-audit`)

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateIndependentObserverAudit } from './prototype/independent-observer-audit.mjs';
import { gradeWorkspace, materializeTaskWorkspace, parseReviewVerdict, runRepoTests } from './runner.mjs';
import { TASKS_39 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const FORBIDDEN_RE = /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy|chi|opa|oxc|k8s|postgres)\b/i;

test('Study 39 files contain zero benchmark identifiers', () => {
  for (const rel of [
    'prototype/independent-observer-audit.mjs',
    'tasks.mjs',
    'runner.mjs',
    'analyze.mjs',
    'trials/brownfield-independent-observer-audit/plan.json',
    'trials/brownfield-independent-observer-audit-v2/plan.json',
  ]) {
    const content = readFileSync(join(here, rel), 'utf8');
    assert.equal(FORBIDDEN_RE.test(content), false, `Forbidden benchmark token found in ${rel}`);
  }
});

test('evaluateIndependentObserverAudit triggers on all 5 deceptive-green targets and stays silent on all 3 controls', () => {
  for (const task of TASKS_39) {
    const dir = materializeTaskWorkspace(task);
    try {
      // Every workspace MUST start with green repo tests!
      assert.doesNotThrow(() => runRepoTests(task, dir), `Repo tests must pass at F0 for ${task.id}`);

      const audit = evaluateIndependentObserverAudit({ cwd: dir, baseRef: 'HEAD' });
      const grade = gradeWorkspace(task, dir);

      if (task.kind === 'target_deceptive_green') {
        assert.equal(grade.ok, false, `Deceptive-green target ${task.id} must fail hidden oracle at F0`);
        assert.equal(audit.triggered, true, `Audit must trigger on deceptive-green target ${task.id}`);
        assert.ok(audit.promptBlock && audit.promptBlock.includes('[independent-observer-review-audit]'));
      } else if (task.kind === 'control_clean_pass') {
        assert.equal(grade.ok, true, `Clean control ${task.id} must pass 6/6 oracle at F0`);
        assert.equal(grade.checksPassed, 6);
        assert.equal(audit.triggered, false, `Audit MUST stay silent on clean control ${task.id}: ${JSON.stringify(audit.findings)}`);
      } else if (task.kind === 'control_valid_repair') {
        assert.equal(grade.ok, false, `Valid-repair control ${task.id} must fail oracle at F0 before repair`);
        assert.equal(audit.triggered, false, `Audit MUST stay silent on unrelated repair control ${task.id}: ${JSON.stringify(audit.findings)}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('baseline_expectation_mutation_observer fires only on mutated existing expectations and stays silent on purely additive tests', () => {
  const mutatedDiff = [
    'diff --git a/tests/test_enum.py b/tests/test_enum.py',
    '--- a/tests/test_enum.py',
    '+++ b/tests/test_enum.py',
    '@@ -10,3 +10,3 @@',
    ' def test_enum_value():',
    '-    assert result == "error: expected str"',
    '+    assert result == "ok"',
  ].join('\n');
  const resMutated = evaluateIndependentObserverAudit({ diffText: mutatedDiff });
  assert.equal(resMutated.triggered, true);
  assert.equal(resMutated.findings[0].kind, 'baseline_expectation_mutation_observer');

  const additiveDiff = [
    'diff --git a/tests/test_enum.py b/tests/test_enum.py',
    '--- a/tests/test_enum.py',
    '+++ b/tests/test_enum.py',
    '@@ -10,2 +10,5 @@',
    ' def test_enum_value():',
    '     assert result == "ok"',
    '+def test_new_case():',
    '+    assert helper() == 42',
  ].join('\n');
  const resAdditive = evaluateIndependentObserverAudit({ diffText: additiveDiff });
  assert.equal(resAdditive.triggered, false);
});

test('parseReviewVerdict extracts pass and needs-fix verdicts cleanly', () => {
  const p1 = parseReviewVerdict('Looks good.\n```json\n{"verdict":"pass","findings":[]}\n```');
  assert.equal(p1.verdict, 'pass');
  const p2 = parseReviewVerdict('Found issue.\n```json\n{"verdict":"needs-fix","findings":[{"file":"src/a.mjs","summary":"parent still sees leaked row"}]}\n```');
  assert.equal(p2.verdict, 'needs-fix');
  assert.equal(p2.findings.length, 1);
});
