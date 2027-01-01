import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  createPanicOperatorSweepTracker,
  detectRuntimePanicInOutput,
  detectSemanticOperatorSwap,
} from './prototype/panic-operator-sweep.mjs';
import { gradeWorkspace } from './runner.mjs';
import { TASKS_38 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const FORBIDDEN_BENCHMARK_TOKENS_RE =
  /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy|chi|opa|oxc|k8s|postgres)\b/i;

test('Study 38 files contain zero benchmark identifiers', () => {
  for (const rel of [
    'prototype/panic-operator-sweep.mjs',
    'tasks.mjs',
    'runner.mjs',
    'analyze.mjs',
    'trials/brownfield-post-panic-operator-sweep/plan.json',
  ]) {
    const src = readFileSync(join(here, rel), 'utf8');
    assert.doesNotMatch(src, FORBIDDEN_BENCHMARK_TOKENS_RE, `unexpected token in ${rel}`);
  }
});

test('detectRuntimePanicInOutput and detectSemanticOperatorSwap cover Go, Python, and JS panic swaps', () => {
  const goPanic = detectRuntimePanicInOutput('panic: runtime error: comparing uncomparable type schema.ObjectType');
  assert.equal(goPanic?.kind, 'uncomparable_type');
  const goSwap = detectSemanticOperatorSwap(
    'if got.Type() != orig.Type() {',
    'if !got.Type().Equals(orig.Type()) {',
    goPanic.kind,
  );
  assert.equal(goSwap?.key, 'method_eq:Type');

  const pyPanic = detectRuntimePanicInOutput("TypeError: unhashable type: 'dict'");
  assert.equal(pyPanic?.kind, 'unhashable_type');
  const pySwap = detectSemanticOperatorSwap(
    'seen.add(item)',
    'seen.add(canonical_key(item))',
    pyPanic.kind,
  );
  assert.equal(pySwap?.key, 'py_set_add:canonical_key');

  const jsPanic = detectRuntimePanicInOutput('TypeError: Do not know how to serialize a BigInt');
  assert.equal(jsPanic?.kind, 'json_serialize_error');
  const jsSwap = detectSemanticOperatorSwap(
    'return JSON.stringify(record);',
    'return safeJson(record);',
    jsPanic.kind,
  );
  assert.equal(jsSwap?.kind, 'json_serialize_error');
});

test('createPanicOperatorSweepTracker fires on surviving earlier production line after panic + swap and stays silent without panic or when clean', () => {
  const task = TASKS_38.find((t) => t.id === 's38-go-uncomparable-schema-type-diff');
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-s38-unit-');
  try {
    const tracker = createPanicOperatorSweepTracker();
    tracker.recordModifiedFile('internal/plan/trigger_diff.go');

    // Without a prior panic, editing stays completely silent.
    const noPanicRes = tracker.observeEdit({
      filePath: 'internal/state/roundtrip_test.go',
      oldText: 'if got.Type() != orig.Type() {',
      newText: 'if !got.Type().Equals(orig.Type()) {',
      cwd: dir,
      turn: 2,
    });
    assert.equal(noPanicRes, null);

    // After panic + test swap, detects remaining internal/plan/trigger_diff.go!
    tracker.observeCommandResult({
      output: 'panic: runtime error: comparing uncomparable type schema.ObjectType',
      exitCode: 1,
      turn: 3,
    });
    const hit = tracker.observeEdit({
      filePath: 'internal/state/roundtrip_test.go',
      oldText: 'if got.Type() != orig.Type() {',
      newText: 'if !got.Type().Equals(orig.Type()) {',
      cwd: dir,
      turn: 4,
    });
    assert.equal(hit?.triggered, true);
    assert.equal(hit.sites.length, 1);
    assert.equal(hit.sites[0].path, 'internal/plan/trigger_diff.go');
    assert.match(hit.note, /internal\/plan\/trigger_diff\.go:\d+: if snap\.Type\(\) != target\.Type\(\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('all 8 Study 38 base workspaces start failing their oracle before repair', () => {
  for (const task of TASKS_38) {
    const dir = materializeGitWorkspace(task.baseFiles, 'ws-s38-base-');
    try {
      const g = gradeWorkspace(task, dir);
      assert.equal(g.ok, false, `${task.id} base workspace must fail before repair`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
