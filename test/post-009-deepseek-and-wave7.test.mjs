import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeEvaluatorRegistrationParity,
  analyzeSiblingContinuationScope,
  classifyModuleVerificationScope,
  classifyVerifiedTestsFromCommand,
  createPiAdapter,
  createPiHookController,
  createVerificationIntegrityTracker,
  detectUnavailableTestServices,
  explainAffectedJsTestSelection,
  jsTestDriverTag,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p009-ds-')));
  const cwd = join(root, 'repo');
  const scratchDir = join(root, 'scratch');
  const stateDir = join(root, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);

  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });

  return { root, cwd, scratchDir, stateDir, write };
}

function buildController(
  cwd,
  scratchDir,
  stateDir,
  { model = 'deepseek/deepseek-flash', disabledRules = [], reviewRunner = null } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-009-ds-test',
    disabledRules,
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
    disabledRules,
  });
  return { controller, adapter, engine };
}

test('DeepSeek 009 Priority 1 (Spring AST walker blind spots): prioritizes walked AST package past 600-file cap, resolves intermediate node inheritance, detects getTypedValue on dimensions, suppresses ctorResolvers, and distinguishes getChild calls from declarations', (t) => {
  // Build a >700-file repo where the AST package `z_expr/src/main/java/com/acme/expr/ast/`
  // ranks past index 650 in Git alphabetical order!
  const initialFiles = {};
  for (let i = 0; i < 660; i += 1) {
    const pad = String(i).padStart(4, '0');
    initialFiles[`a_core/src/main/java/com/acme/core/Filler${pad}.java`] =
      `package com.acme.core;\npublic class Filler${pad} { public int id() { return ${i}; } }\n`;
  }

  // Base walked interface + intermediate abstract base + concrete node with:
  //   1) `private ExprNodeImpl[] dimensions;` evaluated via `dimensions[i].getTypedValue(state)`
  //   2) `private List<CtorResolver> ctorResolvers;` calling `resolver.resolve(...)` (must be suppressed!)
  //   3) `String name = getChild(0).toStringAST(); if (this.hasDimensions) { ... dimensions ... }`
  //      (call expression followed by `{ ... }`, NOT a `getChild` override declaration!)
  initialFiles['z_expr/src/main/java/com/acme/expr/ExprNode.java'] = [
    'package com.acme.expr;',
    'public interface ExprNode {',
    '  int getChildCount();',
    '  ExprNode getChild(int index);',
    '  String toStringAST();',
    '}',
  ].join('\n');

  initialFiles['z_expr/src/main/java/com/acme/expr/ast/ExprNodeImpl.java'] = [
    'package com.acme.expr.ast;',
    'import com.acme.expr.ExprNode;',
    'public abstract class ExprNodeImpl implements ExprNode {',
    '  protected ExprNodeImpl[] children = new ExprNodeImpl[0];',
    '  @Override public int getChildCount() { return this.children.length; }',
    '  @Override public ExprNode getChild(int index) { return this.children[index]; }',
    '}',
  ].join('\n');

  initialFiles['z_expr/src/main/java/com/acme/expr/ast/TypeRefNode.java'] = [
    'package com.acme.expr.ast;',
    'public class TypeRefNode extends ExprNodeImpl {',
    '  @Override public String toStringAST() { return "T(Type)"; }',
    '}',
  ].join('\n');

  initialFiles['z_expr/src/main/java/com/acme/expr/ast/ConstructorRefNode.java'] = [
    'package com.acme.expr.ast;',
    'import java.util.List;',
    'public class ConstructorRefNode extends ExprNodeImpl {',
    '  private ExprNodeImpl[] dimensions;',
    '  private boolean hasDimensions;',
    '  private List<ConstructorResolver> ctorResolvers;',
    '  @Override',
    '  public String toStringAST() {',
    '    StringBuilder sb = new StringBuilder(getChild(0).toStringAST());',
    '    if (this.hasDimensions) {',
    '      for (ExprNodeImpl dim : this.dimensions) { sb.append(dim.toStringAST()); }',
    '    }',
    '    return sb.toString();',
    '  }',
    '  public Object createArray(ExpressionState state) {',
    '    for (ConstructorResolver resolver : this.ctorResolvers) {',
    '      resolver.resolve(state);',
    '    }',
    '    int[] dims = new int[this.dimensions.length];',
    '    for (int i = 0; i < this.dimensions.length; i++) {',
    '      dims[i] = this.dimensions[i].getTypedValue(state);',
    '    }',
    '    return dims;',
    '  }',
    '}',
  ].join('\n');

  // Control node that DOES expose its extra field via a real `getChild` override declaration -> must stay silent!
  initialFiles['z_expr/src/main/java/com/acme/expr/ast/IndexedNode.java'] = [
    'package com.acme.expr.ast;',
    'public class IndexedNode extends ExprNodeImpl {',
    '  private ExprNodeImpl indexExpr;',
    '  @Override',
    '  public com.acme.expr.ExprNode getChild(int index) {',
    '    return index == 0 ? this.indexExpr : super.getChild(index - 1);',
    '  }',
    '  public Object evalIndex(ExpressionState state) {',
    '    return this.indexExpr.getTypedValue(state);',
    '  }',
    '}',
  ].join('\n');

  const { cwd, write } = makeRepo(t, initialFiles);

  // Add generic walker that only imports `ExprNode` and `TypeRefNode` (NOT `ExprNodeImpl` or `ConstructorRefNode`)!
  write(
    'm_gov/src/main/java/com/acme/gov/ExprGovernanceWalker.java',
    [
      'package com.acme.gov;',
      'import java.util.Set;',
      'import com.acme.expr.ExprNode;',
      'import com.acme.expr.ast.TypeRefNode;',
      'final class ExprGovernanceWalker {',
      '  static int walk(ExprNode node, Set<String> types) {',
      '    if (node instanceof TypeRefNode) {',
      '      types.add(node.toStringAST());',
      '    }',
      '    int count = node.getChildCount();',
      '    int max = 0;',
      '    for (int i = 0; i < count; i++) {',
      '      max = Math.max(max, walk(node.getChild(i), types));',
      '    }',
      '    return 1 + max;',
      '  }',
      '}',
    ].join('\n'),
  );

  const missed = analyzeEvaluatorRegistrationParity({ cwd });
  assert.equal(missed.triggered, true);
  assert.deepEqual(missed.mechanisms, ['visitor_vs_evaluator_field_gap']);
  const gaps = missed.findings[0].gaps;
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].subtype, 'ConstructorRefNode');
  assert.equal(gaps[0].field, 'dimensions');
  assert.doesNotMatch(missed.bullets.join('\n'), /ctorResolvers|indexExpr/);

  // Once the walker explicitly inspects `ConstructorRefNode` / `getDimensions()`, the audit stays completely quiet!
  write(
    'm_gov/src/main/java/com/acme/gov/ExprGovernanceWalker.java',
    [
      'package com.acme.gov;',
      'import java.util.Set;',
      'import com.acme.expr.ExprNode;',
      'import com.acme.expr.ast.ConstructorRefNode;',
      'import com.acme.expr.ast.TypeRefNode;',
      'final class ExprGovernanceWalker {',
      '  static int walk(ExprNode node, Set<String> types) {',
      '    if (node instanceof TypeRefNode) types.add(node.toStringAST());',
      '    if (node instanceof ConstructorRefNode ctor) {',
      '      for (ExprNode dim : ctor.getDimensions()) maxChild(dim, types);',
      '    }',
      '    int count = node.getChildCount();',
      '    int max = 0;',
      '    for (int i = 0; i < count; i++) max = Math.max(max, walk(node.getChild(i), types));',
      '    return 1 + max;',
      '  }',
      '  static void maxChild(ExprNode d, Set<String> t) { walk(d, t); }',
      '}',
    ].join('\n'),
  );
  const repaired = analyzeEvaluatorRegistrationParity({ cwd });
  assert.equal(repaired.triggered, false);
});

test('DeepSeek 009 Priority 2 (mypy stubgen repair scope-narrowing): 5-test -k filter cannot replace an earlier passing module run after bash heredoc repair edits, while a covering unfiltered rerun clears cleanly', (t) => exerciseStubgenRepair(t));

// node --test --test-name-pattern='unrelated pass' test/post-009-deepseek-and-wave7.test.mjs
test('an unrelated pass preserves the repair warning and the same scope only holds once', (t) =>
  exerciseStubgenRepair(t, { unrelatedPass: true }));

async function exerciseStubgenRepair(t, { unrelatedPass = false } = {}) {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'pkg/__init__.py': '',
    'pkg/types.py': 'def check_type(x):\n    return x\n',
    'pkg/stubgen.py': 'def generate_stub(node):\n    return "ok"\n',
    'pkg/test/__init__.py': '',
    'pkg/test/testtypes.py': 'from pkg.types import check_type\ndef test_types():\n    assert check_type(1) == 1\n',
    'pkg/test/teststubgen.py': 'from pkg.stubgen import generate_stub\ndef test_enum_stub():\n    assert generate_stub(1) == "ok"\ndef test_unreachable_semanal():\n    assert generate_stub(None) == "ok"\n',
  });

  // Verify `classifyModuleVerificationScope` distinguishes unfiltered vs `-k` filtered runs
  const fullMod = classifyModuleVerificationScope('python -m pytest -q pkg/test/teststubgen.py --tb=short', cwd);
  assert.deepEqual(fullMod.unfilteredTestPaths, ['pkg/test/teststubgen.py']);
  assert.deepEqual(fullMod.filteredTargetPaths, []);

  const filteredMod = classifyModuleVerificationScope(
    'python -m pytest -q pkg/test/teststubgen.py -k "Enum or Final" --tb=short',
    cwd,
  );
  assert.deepEqual(filteredMod.unfilteredTestPaths, []);
  assert.deepEqual(filteredMod.filteredTargetPaths, ['pkg/test/teststubgen.py']);

  let reviewCalls = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['repair-repro-before-edit', 'late-spec-recall'],
    reviewRunner: async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return {
          verdict: 'needs-fix',
          findings: [
            {
              severity: 'blocking',
              path: 'pkg/stubgen.py',
              line: 1,
              summary: 'Exported enum alias missing in stub visitor.',
              evidence: 'def generate_stub(node):',
              harm: 'Stub output omits exported enum alias.',
            },
          ],
          summary: 'Fix stubgen enum visitor.',
        };
      }
      return { verdict: 'pass', findings: [], summary: 'LGTM' };
    },
  });

  await controller.onSessionStart(
    { session_id: 'mypy-stubgen-e2e', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  // 1. T170: Builder runs unfiltered `pkg/test/teststubgen.py` (passes!) and edits `pkg/types.py` without running `testtypes.py`
  const t170 = { toolName: 'bash', toolCallId: 'b-170', input: { command: 'python -m pytest -q pkg/test/teststubgen.py --tb=short' } };
  await controller.onToolCall(t170);
  await controller.onToolResult({ ...t170, isError: false, exitCode: 0, content: [{ type: 'text', text: '379 passed in 1.20s\n' }] });

  const editTypes = { toolName: 'write', toolCallId: 'w-types', input: { path: 'pkg/types.py', content: 'def check_type(x):\n    return x + 0\n' } };
  await controller.onToolCall(editTypes);
  write('pkg/types.py', editTypes.input.content);
  await controller.onToolResult({ ...editTypes, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // 2. T199: Pre-F0 finish attempt consumes the first `rothermelRefusals` (`0 -> 1`) asking for `pkg/test/testtypes.py`!
  const hold1 = await controller.onFinishAttempt({ summary: 'First finish' });
  assert.equal(hold1.accepted, false);
  assert.equal(hold1.hold, 'verify');
  assert.match(hold1.reason, /pkg\/test\/testtypes\.py/);

  // Builder runs `testtypes.py` + `git diff` and enters Review 1 (`needs-fix`)
  const t203 = { toolName: 'bash', toolCallId: 'b-203', input: { command: 'python -m pytest -q pkg/test/testtypes.py --tb=short' } };
  await controller.onToolCall(t203);
  await controller.onToolResult({ ...t203, isError: false, exitCode: 0, content: [{ type: 'text', text: '126 passed in 0.40s\n' }] });
  const d1 = { toolName: 'bash', toolCallId: 'd-1', input: { command: 'git diff' } };
  await controller.onToolCall(d1);
  await controller.onToolResult({ ...d1, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  const rev1 = await controller.onFinishAttempt({ summary: 'Enter review 1' });
  assert.equal(rev1.accepted, false);
  assert.equal(reviewCalls, 1);

  // 3. T217: During repair (`reviewRound === 1`), builder rewrites `pkg/stubgen.py` via `python3 - <<'PY'` bash heredoc!
  const pyRewriteCmd = [
    "python3 - <<'PY'",
    "from pathlib import Path",
    "Path('pkg/stubgen.py').write_text('def generate_stub(node):\\n    return node.is_enum\\n')",
    'PY',
  ].join('\n');
  const t217 = { toolName: 'bash', toolCallId: 'b-217', input: { command: pyRewriteCmd } };
  await controller.onToolCall(t217);
  write('pkg/stubgen.py', 'def generate_stub(node):\n    return node.is_enum\n');
  await controller.onToolResult({ ...t217, isError: false, exitCode: 0, content: [{ type: 'text', text: '' }] });

  if (unrelatedPass) {
    const other = { ...t203, toolCallId: 'b-other' };
    await controller.onToolCall(other);
    await controller.onToolResult({ ...other, isError: false, exitCode: 0, content: [{ type: 'text', text: '126 passed' }] });
  }

  // 4. T218: Builder runs ONLY a narrowed 5-test `-k` filter on `pkg/test/teststubgen.py` -> immediate warning + repair hold!
  const t218 = {
    toolName: 'bash',
    toolCallId: 'b-218',
    input: { command: 'python -m pytest -q pkg/test/teststubgen.py -k "enum" --tb=short' },
  };
  await controller.onToolCall(t218);
  const res218 = await controller.onToolResult({
    ...t218,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '5 passed, 374 deselected in 0.15s\n' }],
  });
  const warnText = (res218?.content ?? []).map((c) => c.text).join('\n');
  assert.match(warnText, /Narrowed test scope warning: `pkg\/test\/teststubgen\.py` previously passed as a full module/);

  const d2 = { toolName: 'bash', toolCallId: 'd-2', input: { command: 'git diff' } };
  await controller.onToolCall(d2);
  await controller.onToolResult({ ...d2, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  const holdRepairScope = await controller.onFinishAttempt({
    summary: 'Tried to finish with only 5-test -k filter',
    fixed_findings: [1],
  });
  assert.equal(holdRepairScope.accepted, false);
  assert.equal(holdRepairScope.hold, 'verify');
  assert.match(holdRepairScope.reason, /Previously passing full test module\(s\) were invalidated.*pkg\/test\/teststubgen\.py/);

  if (unrelatedPass) {
    const retry = await controller.onFinishAttempt({ summary: 'Retry unchanged repair', fixed_findings: [1] });
    assert.equal(retry.accepted, true);
    return;
  }

  // 5. Covering unfiltered rerun of `pkg/test/teststubgen.py` restores full module credit and accepts finish!
  const tCover = {
    toolName: 'bash',
    toolCallId: 'b-cover',
    input: { command: 'python -m pytest -q pkg/test/teststubgen.py --tb=short' },
  };
  await controller.onToolCall(tCover);
  await controller.onToolResult({ ...tCover, isError: false, exitCode: 0, content: [{ type: 'text', text: '379 passed in 1.15s\n' }] });

  const accepted = await controller.onFinishAttempt({
    summary: 'Full stubgen module re-verified',
    fixed_findings: [1],
  });
  assert.equal(accepted.accepted, true);
}

test('DeepSeek 009 Priority 3 (worktree subshell integrity & MongoDB opaque suite adaptation): isolates external worktree baseline checks, strips grouping parens on in-checkout subshells, and demotes unavailable MongoDB GH#### suites', (t) => {
  const { cwd } = makeRepo(t, {
    'package.json': JSON.stringify({ name: 'orm-monorepo', workspaces: ['packages/*'] }),
    'packages/core/package.json': JSON.stringify({ name: '@acme/core', main: 'src/index.ts' }),
    'packages/core/src/index.ts': "export { RollbackJournal } from './RollbackJournal.js';\n",
    'packages/core/src/RollbackJournal.ts': 'export class RollbackJournal { rollback() { return true; } }\n',
    'tests/features/transactions/rollback.sqlite.test.ts':
      "import { RollbackJournal } from '@acme/core';\ntest('sqlite rollback', () => { new RollbackJournal().rollback(); });\n",
    'tests/features/lazy-scalar-properties/GH6994.test.ts':
      "import { defineConfig, MikroORM } from '@mikro-orm/mongodb';\nimport { RollbackJournal } from '@acme/core';\ntest('mongo lazy', () => { new RollbackJournal().rollback(); });\n",
    'mypy/test/testtypes.py': 'def test_types(): assert True\n',
  });

  // 1. Exact mypy T200 external worktree comparison must NOT taint the candidate checkout or create `--tb=short)` ghost keys
  const tracker = createVerificationIntegrityTracker();
  const mypyT200 =
    'cd /work && git worktree add -q /tmp/oldmypy_check HEAD && (cd /tmp/oldmypy_check && PYTHONPATH=/tmp/oldmypy_check /work/.venv/bin/python -m pytest -q mypy/test/testtypes.py --tb=short); code=$?; git worktree remove --force /tmp/oldmypy_check; exit $code';
  const obsT200 = tracker.observeToolResult({ cwd, toolName: 'bash', command: mypyT200, passed: false });
  assert.equal(obsT200.taintedVerification, false);
  const snapT200 = tracker.evaluate({ cwd });
  assert.equal(snapT200.hasIntegrityViolation, false);
  assert.equal(snapT200.externalBaselineRuns.length, 1);

  // 2. Conversely, an IN-CHECKOUT parenthesized shim `(PYTHONPATH=/tmp/shim python -m pytest -q mypy/test/testtypes.py --tb=short)`
  //    MUST taint the candidate, strip the grouping `)`, resist clearing from an external worktree or different selector,
  //    and clear cleanly on an exact in-checkout rerun!
  const inCheckoutSubshell = '(PYTHONPATH=/tmp/shim /work/.venv/bin/python -m pytest -q mypy/test/testtypes.py --tb=short)';
  const obsTainted = tracker.observeToolResult({ cwd, toolName: 'bash', command: inCheckoutSubshell, passed: true });
  assert.equal(obsTainted.taintedVerification, true);
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);

  // External worktree passing run MUST NOT certify/clear the candidate checkout!
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'cd /tmp/oldmypy_check && /work/.venv/bin/python -m pytest -q mypy/test/testtypes.py --tb=short',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);

  // Different selector (`-k subset`) MUST NOT clear the pending full-file check!
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: '.venv/bin/python -m pytest -q mypy/test/testtypes.py -k "subset" --tb=short',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);

  // Matching clean in-checkout retry clears cleanly (no `--tb=short)` mismatch!)
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: '.venv/bin/python -m pytest -q mypy/test/testtypes.py --tb=short',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  // Quoted parentheses in argument text (`-k "case(1)"`) stay distinct from `-k "case1"`!
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: '(PYTHONPATH=/tmp/shim pytest -q mypy/test/testtypes.py -k "case(1)")',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'pytest -q mypy/test/testtypes.py -k "case1"',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'pytest -q mypy/test/testtypes.py -k "case(1)"',
    passed: true,
  });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  // 3. MikroORM `GH6994.test.ts` on-disk MongoDB import tagging + ANSI log service-failure binding
  assert.equal(
    jsTestDriverTag(
      'tests/features/lazy-scalar-properties/GH6994.test.ts',
      "import { defineConfig, MikroORM, ObjectId } from '@mikro-orm/mongodb';",
    ),
    'mongo',
  );

  const ansiLogOutput = [
    '\u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m \u001b[30m\u001b[43m legacy \u001b[49m\u001b[39m tests/features/lazy-scalar-properties/GH6994.test.ts',
    '\u001b[31m\u001b[1mDriverException\u001b[22m: connect ECONNREFUSED 127.0.0.1:27017\u001b[39m',
    'Caused by: MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017',
  ].join('\n');
  const svc = detectUnavailableTestServices("sed -n '95,145p' /tmp/downstream.log", ansiLogOutput, cwd);
  assert.deepEqual(svc.drivers, ['mongo']);
  assert.deepEqual(svc.suites, ['tests/features/lazy-scalar-properties/GH6994.test.ts']);

  const jsSel = explainAffectedJsTestSelection({
    cwd,
    uncheckedJs: ['packages/core/src/RollbackJournal.ts'],
    allModifiedJs: ['packages/core/src/RollbackJournal.ts'],
    unavailableDrivers: new Set(svc.drivers),
    unavailableSuites: new Set(svc.suites),
  });
  assert.deepEqual(jsSel.selected, ['tests/features/transactions/rollback.sqlite.test.ts']);
});

test('Wave 7 Study 20 (sibling-continuation-audit): catches deferred depth exit beside unchanged outer continuation handoff across multiple hunks, rejects string-only test titles, and clears on executable sibling+nested+unwind tests', (t) => {
  assert.equal(isGuardEnabled('sibling-continuation-audit', { model: 'meta/muse-ember-1.1' }), true);
  assert.equal(isGuardEnabled('sibling-continuation-audit', { model: 'deepseek/deepseek-flash' }), true);

  // `Compile(next)` sits on an UNCHANGED baseline line 18 lines below the first hunk!
  const { cwd, write } = makeRepo(t, {
    'modules/http/subroute.go': [
      'package http',
      'type Handler interface { ServeHTTP(w any, r *Req) error }',
      'type Chain interface { Compile(next Handler) Handler }',
      'type Req struct { depth int }',
      'type Subroute struct { Routes Chain; MaxDepth int }',
      'func (sr *Subroute) ServeHTTP(w any, r *Req, next Handler) error {',
      '  if sr.Routes == nil {',
      '    return next.ServeHTTP(w, r)',
      '  }',
      '  // unchanged intermediate lines',
      '  compiled := sr.Routes.Compile(next)',
      '  return compiled.ServeHTTP(w, r)',
      '}',
    ].join('\n'),
  });

  // Modify `subroute.go` to add `enterDepth` + `defer exitDepth(r)` WITHOUT touching `Compile(next)`
  write(
    'modules/http/subroute.go',
    [
      'package http',
      'type Handler interface { ServeHTTP(w any, r *Req) error }',
      'type Chain interface { Compile(next Handler) Handler }',
      'type Req struct { depth int }',
      'type Subroute struct { Routes Chain; MaxDepth int }',
      'func exitDepth(r *Req) { r.depth-- }',
      'func (sr *Subroute) ServeHTTP(w any, r *Req, next Handler) error {',
      '  r.depth++',
      '  defer exitDepth(r)',
      '  if sr.Routes == nil {',
      '    return next.ServeHTTP(w, r)',
      '  }',
      '  // unchanged intermediate lines',
      '  compiled := sr.Routes.Compile(next)',
      '  return compiled.ServeHTTP(w, r)',
      '}',
    ].join('\n'),
  );

  // String-only test title mentioning "siblings depth 200 nested 508 terminal" MUST NOT clear the audit!
  write(
    'modules/http/subroute_test.go',
    [
      'package http',
      'import "testing"',
      'func TestFakeTitleOnly(t *testing.T) {',
      '  msg := "siblings max_depth=1 status 200 peak_depth=1 current_depth=0 nested 508 terminal"',
      '  if msg == "" { t.Fatal("empty") }',
      '}',
    ].join('\n'),
  );

  const flagged = analyzeSiblingContinuationScope({ cwd });
  assert.equal(flagged.triggered, true);
  assert.deepEqual(flagged.flaggedFiles, ['modules/http/subroute.go']);
  assert.equal(flagged.matchedDetails[0].unchangedContinuationOnly, true);

  // Real executable assertions for sequential siblings (`maxDepth := 1`, `status != 200`, `peakDepth != 1`, `currentDepth != 0`),
  // nested grandchild breach (`status != 508`), and terminal child unwind (`currentDepth != 0`) clear the audit!
  write(
    'modules/http/subroute_test.go',
    [
      'package http',
      'import "testing"',
      'func TestSequentialSiblingsAtLimit(t *testing.T) {',
      '  maxDepth := 1',
      '  status, peakDepth, currentDepth := 200, 1, 0',
      '  _ = maxDepth',
      '  if status != 200 { t.Fatal("expected 200") }',
      '  if peakDepth != 1 { t.Fatal("expected peak 1") }',
      '  if currentDepth != 0 { t.Fatal("expected restored 0") }',
      '}',
      'func TestNestedGrandchildBreach(t *testing.T) {',
      '  maxDepth := 1',
      '  _ = maxDepth',
      '  status := 508',
      '  if status != 508 { t.Fatal("expected 508") }',
      '}',
      'func TestTerminalChildUnwind(t *testing.T) {',
      '  currentDepth := 0',
      '  if currentDepth != 0 { t.Fatal("expected unwind to 0") }',
      '}',
    ].join('\n'),
  );

  const cleared = analyzeSiblingContinuationScope({ cwd });
  assert.equal(cleared.triggered, false);
});

// node --test --test-name-pattern='pytest directory credit' test/post-009-deepseek-and-wave7.test.mjs
test('pytest directory credit respects exclusions and mixed node IDs at finish', async t => {
  const { cwd } = makeRepo(t, {
    'parser.py': 'value = 1\n',
    'tests/test_parser.py': 'from parser import value\ndef test_one(): assert value\n',
    'tests/test_other.py': 'from parser import value\ndef test_other(): assert value\n',
  });
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, registry, allowReviewCalls: false });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities() });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build' });
  async function finish(command) {
    await controller.onSessionStart({ model: 'deepseek/deepseek-flash' }, { cwd });
    await controller.onToolResult({ toolName: 'edit', input: { path: 'parser.py' }, content: [] });
    await controller.onToolResult({
      toolName: 'bash', input: { command }, exitCode: 0, content: [{ type: 'text', text: '2 passed in 0.01s' }],
    });
    return controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  }
  for (const command of [
    'pytest tests --ignore tests/test_parser.py',
    'pytest tests/test_other.py tests/test_parser.py::test_one',
  ]) {
    const pending = await finish(command);
    assert.match(pending.reason, /test_parser\.py/);
    assert.doesNotMatch(pending.reason, /test_other\.py/);
  }
  assert.equal((await finish('pytest tests')).accepted, true);
  assert.equal((await finish('pytest .')).accepted, true);
});

// node --test --test-name-pattern='external Node' test/post-009-deepseek-and-wave7.test.mjs
test('external Node checks cannot certify local files, suites or HEAD coverage in mixed runs', t => {
  const { cwd, write } = makeRepo(t, { 'test/old.test.mjs': 'export {};\n' });
  write('test/new.test.mjs', 'export {};\n');
  const external = 'cd /tmp/old-checkout && NODE_PATH=/tmp/old-checkout/node_modules node --test';
  assert.equal(classifyVerifiedTestsFromCommand(external, cwd).isFullSuite, false);
  assert.equal(classifyModuleVerificationScope(external, cwd).isFullSuite, false);
  const command = 'node --test test/new.test.mjs && ' + external + ' test/old.test.mjs';
  assert.deepEqual(classifyVerifiedTestsFromCommand(command, cwd).testPaths, ['test/new.test.mjs']);
  assert.deepEqual(classifyModuleVerificationScope(command, cwd).unfilteredTestPaths, ['test/new.test.mjs']);
  const tracker = createVerificationIntegrityTracker();
  const baseline = tracker.observeToolResult({ cwd, toolName: 'bash', command: external, passed: true });
  assert.equal(baseline.externalOnly, true);
  const observed = tracker.observeToolResult({ cwd, toolName: 'bash', command, passed: true });
  assert.equal(observed.externalOnly, false);
  assert.equal(observed.taintedVerification, false);
  const snapshot = tracker.evaluate({ cwd });
  assert.equal(snapshot.headTestRunsCount, 0);
  assert.equal(snapshot.totalNewOnlyTestRuns, 1);
});
