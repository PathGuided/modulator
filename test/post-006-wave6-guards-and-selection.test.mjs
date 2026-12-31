import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeEvaluatorRegistrationParity,
  analyzeRecursionCutoffAndSymbolicStop,
  createPiAdapter,
  createPiHookController,
  explainAffectedJsTestSelection,
  explainAffectedPythonTestSelection,
  formatEvaluatorParityAuditBlock,
  formatRecursionCutoffAuditBlock,
  stripCommentsAndStrings,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-wave6-')));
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

function buildController(cwd, scratchDir, stateDir, { model = 'deepseek/deepseek-flash', disabledRules = [], reviewRunner = null } = {}) {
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
    sessionId: 'wave6-test',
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

test('Wave 6 built-in guard trait scoping and standalone greenTestRun delivery work when other first-green guards are disabled', async (t) => {
  assert.equal(isGuardEnabled('evaluator-registration-parity', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('evaluator-registration-parity', { model: 'meta/muse-ember-1.1' }), false);
  assert.equal(isGuardEnabled('recursion-cutoff-audit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('recursion-cutoff-audit', { model: 'meta/muse-ember-1.1' }), true);

  const otherFirstGreenGuards = [
    'test-setup-weakening-audit',
    'falsification-contract-audit',
    'representation-consumer-sweep',
    'context-variation-falsification',
    'convergent-path-agreement',
    'snapshot-rollback-fidelity',
  ];

  // 1. Standalone `evaluator-registration-parity` with all other first-green guards + recursion-cutoff-audit disabled
  {
    const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
      'src/ast/IndexNode.java': [
        'package ast;',
        'public class IndexNode extends ExprNode {',
        '  private final ExprNode[] indexExpressions = new ExprNode[0];',
        '  public ExprNode[] getIndexExpressions() { return indexExpressions; }',
        '  public Object getValueInternal() {',
        '    for (ExprNode idx : this.indexExpressions) { idx.getValueInternal(); }',
        '    return null;',
        '  }',
        '}',
      ].join('\n'),
      'src/ast/Walker.java': 'package ast;\npublic class Walker {}\n',
    });
    const { controller } = buildController(cwd, scratchDir, stateDir, {
      disabledRules: [...otherFirstGreenGuards, 'recursion-cutoff-audit'],
    });
    await controller.onSessionStart(
      { session_id: 'ep-standalone', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' },
      { cwd },
    );
    const walkerCode = [
      'package ast;',
      'public class Walker {',
      '  public void walk(ExprNode n) {',
      '    if (n instanceof IndexNode) {}',
      '    for (int i = 0; i < n.getChildCount(); i++) { walk(n.getChild(i)); }',
      '  }',
      '}',
    ].join('\n');
    const edit = { toolName: 'write', toolCallId: 'ep-w1', input: { path: 'src/ast/Walker.java', content: walkerCode } };
    await controller.onToolCall(edit);
    write('src/ast/Walker.java', walkerCode);
    await controller.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });

    const run1 = { toolName: 'bash', toolCallId: 'ep-t1', input: { command: 'node --test' } };
    await controller.onToolCall(run1);
    const out1 = await controller.onToolResult({
      ...run1,
      isError: false,
      exitCode: 0,
      content: [{ type: 'text', text: '✔ walker (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    });
    const notes1 = (out1?.content ?? []).map((c) => c.text).join('\n');
    assert.match(notes1, /evaluator-registration-parity:visitor_vs_evaluator_field_gap/);
    assert.match(notes1, /IndexNode\.indexExpressions/);

    // Second green test run does not repeat the pre-F0 note
    const run2 = { toolName: 'bash', toolCallId: 'ep-t2', input: { command: 'node --test' } };
    await controller.onToolCall(run2);
    const out2 = await controller.onToolResult({
      ...run2,
      isError: false,
      exitCode: 0,
      content: [{ type: 'text', text: '✔ walker (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    });
    const notes2 = (out2?.content ?? []).map((c) => c.text).join('\n');
    assert.equal(notes2.includes('evaluator-registration-parity'), false);
  }

  // 2. Standalone `recursion-cutoff-audit` on sprinter with all other first-green guards disabled
  {
    const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
      'src/depthSim.ts': 'export function evalDepth() { return 0; }\n',
    });
    const { controller } = buildController(cwd, scratchDir, stateDir, {
      disabledRules: [...otherFirstGreenGuards, 'evaluator-registration-parity'],
    });
    await controller.onSessionStart(
      { session_id: 'rc-standalone', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1' },
      { cwd },
    );
    const simCode = [
      'export function evalDepth(node: any, maxTypeDepth: number, stack: any[] = [], steps = { n: 0 }): number {',
      '  steps.n += 1;',
      '  if (steps.n > 2000 || stack.length >= 80) return maxTypeDepth + 1;',
      '  const depth = stack.length;',
      '  if (depth > maxTypeDepth) return depth;',
      '  return node?.next ? evalDepth(node.next, maxTypeDepth, [...stack, node], steps) : depth;',
      '}',
    ].join('\n');
    const edit = { toolName: 'write', toolCallId: 'rc-w1', input: { path: 'src/depthSim.ts', content: simCode } };
    await controller.onToolCall(edit);
    write('src/depthSim.ts', simCode);
    await controller.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });

    const run1 = { toolName: 'bash', toolCallId: 'rc-t1', input: { command: 'node --test' } };
    await controller.onToolCall(run1);
    const out1 = await controller.onToolResult({
      ...run1,
      isError: false,
      exitCode: 0,
      content: [{ type: 'text', text: '✔ deep cycle exceeds budget (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    });
    const notes1 = (out1?.content ?? []).map((c) => c.text).join('\n');
    assert.match(notes1, /recursion-cutoff-audit:recursive_budget_missing_shallow_stop_control/);
  }
});

test('evaluator-registration-parity (Study 17) detects Mechanisms A/B/C, ignores symlinks outside checkout, preserves Rust lifetimes, stays silent on same-key pop->set (Meson control), and caps reviewer audit at 2 deliveries', async (t) => {
  // Rust lifetime + comment-quote safety check
  const rustStripped = stripCommentsAndStrings(
    "// don't swallow the next line's lifetime\nimpl<'a> Expr<'a> {\n  fn evaluate(&'a self) { self.extra_slot.evaluate(); }\n}\n",
    'src/eval.rs',
  );
  assert.match(rustStripped, /self\.extra_slot\.evaluate/);

  const outsideDir = mkdtempSync(join(tmpdir(), 'outside-secret-'));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));
  writeFileSync(
    join(outsideDir, 'SecretNode.java'),
    'public class SecretNode extends ExprNode { ExprNode secretField; void evaluate() { this.secretField.evaluate(); } }\n',
    'utf8',
  );

  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/expr/CallNode.java': [
      'public class CallNode extends ExprNode {',
      '  private ExprNode qualifierExpr;',
      '  public ExprNode getQualifierExpr() { return qualifierExpr; }',
      '  public Object evaluate() { return this.qualifierExpr.evaluate(); }',
      '}',
    ].join('\n'),
    'src/reg/ScannerA.java': 'public class ScannerA { void register(Def d) { d.setAttribute(REG_MODE_KEY, "background"); } }\n',
    'src/reg/ScannerB.java': 'public class ScannerB { void register(Def d) { d.setAttribute(REG_MODE_KEY, "on_demand"); } }\n',
    'src/walker/GraphInspector.java': 'public class GraphInspector {}\n',
    'src/options/translator.py': 'class OptionTranslator:\n    pass\n',
  });

  // Symlink outside checkout MUST NEVER be scanned or leaked into findings
  symlinkSync(join(outsideDir, 'SecretNode.java'), join(cwd, 'src/expr/LinkedSecretNode.java'));

  write(
    'src/walker/GraphInspector.java',
    [
      'public class GraphInspector {',
      '  public boolean shouldInspect(Def d) {',
      '    return d.getAttribute(REG_MODE_KEY) == null;',
      '  }',
      '  public void inspect(ExprNode node) {',
      '    if (node instanceof CallNode) {}',
      '    for (int i = 0; i < node.getChildCount(); i++) { inspect(node.getChild(i)); }',
      '  }',
      '}',
    ].join('\n'),
  );

  // Same-key `self.options.pop(key)` -> `self.options[key] = val` (Meson 6/6 control) must NOT trigger Mechanism C1!
  write(
    'src/options/translator.py',
    [
      'class OptionTranslator:',
      '    def normalize_pattern_value(self, key, val):',
      '        self.options.pop(key, None)',
      '        self.options[key] = val',
    ].join('\n'),
  );

  const snapAB = analyzeEvaluatorRegistrationParity({ cwd });
  assert.equal(snapAB.triggered, true);
  assert.deepEqual(snapAB.mechanisms, ['visitor_vs_evaluator_field_gap', 'attribute_presence_vs_mode_values']);
  const blockAB = formatEvaluatorParityAuditBlock(snapAB);
  assert.match(blockAB, /CallNode\.qualifierExpr/);
  assert.doesNotMatch(blockAB, /SecretNode|secretField/);
  assert.match(blockAB, /"background"/);
  assert.match(blockAB, /"on_demand"/);

  // Now introduce distinct-key delete+reinsert (`old_key` -> `translated_key`) and secondary alias gap -> triggers C1 + C2
  write(
    'src/options/translator.py',
    [
      'class OptionTranslator:',
      '    def rewrite(self, old_key, translated_key):',
      '        val = self.option_patterns.pop(old_key)',
      '        self.option_patterns[translated_key] = val',
      '    def resolve(self, node, name):',
      '        node._local_aliases.add(name)',
      '        if node.known_as and name != node.known_as:',
      '            return None',
      '        return node',
    ].join('\n'),
  );

  const snapABC = analyzeEvaluatorRegistrationParity({ cwd });
  assert.deepEqual(snapABC.mechanisms, [
    'visitor_vs_evaluator_field_gap',
    'attribute_presence_vs_mode_values',
    'map_delete_reinsert_order_loss',
    'secondary_alias_exclusivity_gap',
  ]);

  // Reviewer 2-delivery advisory cap check
  const { controller } = buildController(cwd, scratchDir, stateDir);
  await controller.onSessionStart(
    { session_id: 'ep-cap', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' },
    { cwd },
  );
  assert.equal(controller.evaluateEvaluatorParity().triggered, true);
  assert.equal(controller.evaluateEvaluatorParity().triggered, true);
  const third = controller.evaluateEvaluatorParity();
  assert.equal(third.triggered, false);
  assert.equal(third.reason, 'evaluator_parity_advisory_cap_reached');

  // Clear all 4 mechanisms cleanly
  write(
    'src/walker/GraphInspector.java',
    [
      'public class GraphInspector {',
      '  public boolean shouldInspect(Def d) {',
      '    return !"background".equals(d.getAttribute(REG_MODE_KEY));',
      '  }',
      '  public void inspect(ExprNode node) {',
      '    if (node instanceof CallNode c && c.getQualifierExpr() != null) { inspect(c.getQualifierExpr()); }',
      '    for (int i = 0; i < node.getChildCount(); i++) { inspect(node.getChild(i)); }',
      '  }',
      '}',
    ].join('\n'),
  );
  write(
    'src/options/translator.py',
    [
      'class OptionTranslator:',
      '    def rewrite(self, old_key, translated_key):',
      '        self.option_patterns = {',
      '            (translated_key if k == old_key else k): v',
      '            for k, v in self.option_patterns.items()',
      '        }',
      '    def resolve(self, node, name):',
      '        if (node.known_as or node._local_aliases) and name not in node._local_aliases and name != node.known_as:',
      '            return None',
      '        return node',
    ].join('\n'),
  );

  const cleared = analyzeEvaluatorRegistrationParity({ cwd });
  assert.equal(cleared.triggered, false);
  assert.deepEqual(cleared.mechanisms, []);
});

test('recursion-cutoff-audit (Study 18) detects >= 3x repair threshold inflation (including bare len(stack)) and clears on shallow zero-diagnostic controls while staying silent on streaming parser guards', async (t) => {
  // Streaming parser depth guard control (OXC 006 shape): compares directly against caller limit with 0 internal step cutoffs
  const parserControl = analyzeRecursionCutoffAndSymbolicStop({
    patchText: [
      'diff --git a/crates/parser/src/lib.rs b/crates/parser/src/lib.rs',
      '--- a/crates/parser/src/lib.rs',
      '+++ b/crates/parser/src/lib.rs',
      '+pub fn enter_ast_node(&mut self) -> Result<(), String> {',
      '+    self.ast_depth += 1;',
      '+    if self.ast_depth > self.max_ast_depth { return Err("exceeded".into()); }',
      '+    Ok(())',
      '+}',
    ].join('\n'),
  });
  assert.equal(parserControl.triggered, false);

  // Bare Python `len(stack)` >= 3x inflation check (`50 -> 2500`, 50x)
  const pyStackInflation = analyzeRecursionCutoffAndSymbolicStop({
    beforePatchText: [
      'diff --git a/pkg/checker.py b/pkg/checker.py',
      '+++ b/pkg/checker.py',
      '+def check_rec(node, stack):',
      '+    if len(stack) > 50:',
      '+        return False',
    ].join('\n'),
    afterPatchText: [
      'diff --git a/pkg/checker.py b/pkg/checker.py',
      '+++ b/pkg/checker.py',
      '+def check_rec(node, stack):',
      '+    if len(stack) > 2500:',
      '+        return False',
    ].join('\n'),
  });
  assert.equal(pyStackInflation.triggered, true);
  assert.deepEqual(pyStackInflation.triggers, ['repair_threshold_inflation']);
  assert.match(formatRecursionCutoffAuditBlock(pyStackInflation), /50 -> 2500/);

  // Minor tuning < 3x (`40 -> 80`, 2.0x) stays silent
  const minorTuning = analyzeRecursionCutoffAndSymbolicStop({
    beforePatchText: 'diff --git a/pkg/checker.py b/pkg/checker.py\n+++ b/pkg/checker.py\n+MAX_DEPTH = 40\n',
    afterPatchText: 'diff --git a/pkg/checker.py b/pkg/checker.py\n+++ b/pkg/checker.py\n+MAX_DEPTH = 80\n',
  });
  assert.equal(minorTuning.triggered, false);

  // End-to-end Pi hook lifecycle: F0 -> needs-fix review -> builder inflates cutoff `80 -> 5000` in repair -> gets 1 repair advisory & reviewer audit block -> clears after adding shallow zero-diagnostic control!
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/typeBudget.ts': 'export function checkTypeDepth() { return []; }\n',
    'tests/typeBudget.test.ts': 'import test from "node:test";\ntest("init", () => {});\n',
  });

  let reviewCall = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    reviewRunner: async () => {
      reviewCall += 1;
      if (reviewCall === 1) {
        return {
          verdict: 'needs-fix',
          findings: [
            {
              severity: 'blocking',
              path: 'src/typeBudget.ts',
              line: 3,
              summary: 'Tuple tail recursion hits internal cutoff prematurely',
              evidence: 'if (stack.length > 80) return ["TS_BUDGET"];',
              correction: 'Handle concrete tuple base case before triggering cutoff.',
            },
          ],
        };
      }
      return { verdict: 'pass', findings: [] };
    },
  });

  await controller.onSessionStart(
    { session_id: 'rc-e2e', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );

  // F0 build: add simulator with `stack.length > 80` and `steps > 2000`
  const f0Code = [
    'export function checkTypeDepth(t: any, maxInstantiationDepth: number, stack: any[] = [], ctx = { steps: 0 }): string[] {',
    '  ctx.steps += 1;',
    '  if (stack.length > 80 || ctx.steps > 2000) return ["BUDGET_EXCEEDED"];',
    '  if (stack.length > maxInstantiationDepth) return ["BUDGET_EXCEEDED"];',
    '  return t?.inner ? checkTypeDepth(t.inner, maxInstantiationDepth, [...stack, t], ctx) : [];',
    '}',
  ].join('\n');
  const e1 = { toolName: 'write', toolCallId: 'rc-e1', input: { path: 'src/typeBudget.ts', content: f0Code } };
  await controller.onToolCall(e1);
  write('src/typeBudget.ts', f0Code);
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const t1 = { toolName: 'bash', toolCallId: 'rc-run1', input: { command: 'node --test tests/typeBudget.test.ts' } };
  await controller.onToolCall(t1);
  await controller.onToolResult({
    ...t1,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ deep (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });

  const d1 = { toolName: 'bash', toolCallId: 'rc-diff1', input: { command: 'git diff' } };
  await controller.onToolCall(d1);
  await controller.onToolResult({ ...d1, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff --git a/src/typeBudget.ts b/src/typeBudget.ts\n' }] });

  const f0Attempt = await controller.onFinishAttempt({ summary: 'F0 ready' });
  assert.equal(f0Attempt.accepted, false);
  assert.equal(f0Attempt.reviewResult?.verdict, 'needs-fix');
  assert.equal(controller.getState().recursionCutoff.hasPreReviewSnapshot, true);

  // Repair anti-pattern: builder inflates `80 -> 5000` and `2000 -> 500000` without adding a shallow zero-diagnostic control!
  const inflatedCode = f0Code.replace('stack.length > 80 || ctx.steps > 2000', 'stack.length > 5000 || ctx.steps > 500000');
  const e2 = { toolName: 'write', toolCallId: 'rc-e2', input: { path: 'src/typeBudget.ts', content: inflatedCode } };
  await controller.onToolCall(e2);
  write('src/typeBudget.ts', inflatedCode);
  await controller.onToolResult({ ...e2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const t2 = { toolName: 'bash', toolCallId: 'rc-run2', input: { command: 'node --test tests/typeBudget.test.ts' } };
  await controller.onToolCall(t2);
  const repairRes = await controller.onToolResult({
    ...t2,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ deep (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const repairNotes = (repairRes?.content ?? []).map((c) => c.text).join('\n');
  assert.match(repairNotes, /recursion-cutoff-audit:repair_threshold_inflation/);
  assert.match(repairNotes, /80 -> 5000/);

  // Reviewer audit sees `repair_threshold_inflation` and respects 2-delivery cap
  const revAudit1 = controller.evaluateRecursionCutoff();
  assert.equal(revAudit1.triggered, true);
  assert.equal(revAudit1.triggers.includes('repair_threshold_inflation'), true);
  assert.equal(controller.evaluateRecursionCutoff().triggered, true);
  const revAudit3 = controller.evaluateRecursionCutoff();
  assert.equal(revAudit3.triggered, false);
  assert.equal(revAudit3.reason, 'recursion_cutoff_advisory_cap_reached');

  // Adding a concrete shallow terminating negative control asserting 0 diagnostics clears the audit!
  const shallowTest = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { checkTypeDepth } from "../src/typeBudget.ts";',
    'test("shallow concrete recursive tuple terminates within budget", () => {',
    '  const shallow = checkTypeDepth({ inner: { inner: null } }, 10);',
    '  assert.equal(shallow.length, 0);',
    '});',
  ].join('\n');
  write('tests/typeBudget.test.ts', shallowTest);
  const cleared = analyzeRecursionCutoffAndSymbolicStop({
    cwd,
    beforeGuards: new Map([['src/typeBudget.ts::stack.length', 80]]),
  });
  assert.equal(cleared.triggered, false);
});

test('rothermel-verify (Study 16) reserves shared-core integration & search-surfaced alternate slots across 12+ unit buckets, rescues high-affinity opaque GHxxxx suites, and leaks 0 slow suites on small edits', async (t) => {
  // 1. Shared-core Python graph edit with 12 distinct fast `unittests/*` buckets + 3 integration suites
  {
    const files = {
      'pkg/__init__.py': '',
      'pkg/graph/__init__.py': '',
      'pkg/graph/builder.py': 'class GraphBuilder:\n    def resolve_graph(self, node):\n        return node\n',
    };
    for (let i = 1; i <= 12; i += 1) {
      const b = String(i).padStart(2, '0');
      files[`test/unittests/sub_${b}/test_unit_${b}.py`] =
        'from pkg.graph.builder import GraphBuilder\ndef test_u():\n    assert GraphBuilder()\n';
    }
    files['test/integration/toolchains/test_cmake_graph.py'] =
      'from pkg.graph.builder import GraphBuilder\ndef test_int_cmake():\n    assert GraphBuilder()\n';
    files['test/integration/alt_sources/test_env_requires.py'] =
      'from pkg.graph.builder import GraphBuilder\ndef test_int_env():\n    assert GraphBuilder()\n';

    files['test/integration/z_sources/test_channel.py'] =
      'from pkg.graph.builder import GraphBuilder\ndef test_channel():\n    assert GraphBuilder()\n';
    const { cwd, scratchDir, stateDir, write } = makeRepo(t, files);
    write(
      'pkg/graph/builder.py',
      'class GraphBuilder:\n    def resolve_graph(self, node):\n        return [node]\n',
    );

    // Without search hits, shared-core edit still reserves 1 integration slot even across 12 fast unit buckets!
    const noSearchSel = explainAffectedPythonTestSelection({
      cwd,
      uncheckedPy: ['pkg/graph/builder.py'],
      allModifiedPy: ['pkg/graph/builder.py'],
      maxFastResults: 8,
    });
    assert.equal(noSearchSel.isSharedCore, true);
    assert.equal(noSearchSel.selected.length, 8);
    assert.equal(noSearchSel.selected.some((p) => p.startsWith('test/integration/')), true);

    assert.equal(noSearchSel.selected.includes('test/integration/z_sources/test_channel.py'), false);

    // With end-to-end `grep` tool output surfacing `test/integration/z_sources/test_channel.py`,
    // `evaluateRothermelVerifyGate` prioritizes that search-surfaced integration suite within the 8-file cap!
    const { controller } = buildController(cwd, scratchDir, stateDir);
    await controller.onSessionStart(
      { session_id: 'sg-py-e2e', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' },
      { cwd },
    );
    const edit = {
      toolName: 'write',
      toolCallId: 'sg-e1',
      input: { path: 'pkg/graph/builder.py', content: 'class GraphBuilder:\n    def resolve_graph(self, node):\n        return [node, None]\n' },
    };
    await controller.onToolCall(edit);
    write('pkg/graph/builder.py', edit.input.content);
    await controller.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });

    const grepCall = { toolName: 'grep', toolCallId: 'sg-g1', input: { pattern: 'resolve_graph' } };
    await controller.onToolCall(grepCall);
    await controller.onToolResult({
      ...grepCall,
      isError: false,
      content: [{ type: 'text', text: 'test/integration/z_sources/test_channel.py:2:def test_channel():\n' }],
    });

    const hold = await controller.onFinishAttempt({ summary: 'Attempt before running affected tests' });
    assert.equal(hold.accepted, false);
    assert.match(hold.reason ?? '', /test\/integration\/z_sources\/test_channel\.py/);
  }

  // 2. Opaque issue-numbered JS regression rescue (`GH4102` matching composite-PK body signature rescued; unrelated `GH9001` skipped)
  {
    const files = {
      'packages/core/src/journal.mjs': 'export function snapshotIdentifier(pk) { return pk; }\n',
      'tests/issues/GH4102.test.mjs': [
        "import { snapshotIdentifier } from '../../packages/core/src/journal.mjs';",
        "test('composite primaryKey rollback with undefined slot', () => {",
        '  expect(snapshotIdentifier([10, undefined])).toEqual([10, undefined]);',
        '});',
      ].join('\n'),
      'tests/issues/GH9001.test.mjs': [
        "import { snapshotIdentifier } from '../../packages/core/src/journal.mjs';",
        "test('unrelated string formatting banner', () => { expect(Boolean(snapshotIdentifier)).toBe(true); });",
      ].join('\n'),
    };
    for (let i = 1; i <= 10; i += 1) {
      const pad = String(i).padStart(2, '0');
      files[`tests/features/f_${pad}/feature_${pad}.test.mjs`] =
        "import { snapshotIdentifier } from '../../../packages/core/src/journal.mjs';\ntest('f', () => { snapshotIdentifier('a'); });\n";
    }
    const { cwd, write } = makeRepo(t, files);
    write(
      'packages/core/src/journal.mjs',
      'export function snapshotIdentifier(pk) { return Array.isArray(pk) ? pk.map((x) => (x == null ? undefined : x.id)) : pk; }\n',
    );

    const ormSel = explainAffectedJsTestSelection({
      cwd,
      uncheckedJs: ['packages/core/src/journal.mjs'],
      allModifiedJs: ['packages/core/src/journal.mjs'],
      maxFastResults: 8,
    });
    assert.equal(ormSel.selected.length, 8);
    assert.equal(ormSel.selected.includes('tests/issues/GH4102.test.mjs'), true);
    assert.equal(ormSel.selected.includes('tests/issues/GH9001.test.mjs'), false);
  }

  // 3. Fast single-module edit (`< 12` affected tests) leaks 0 slow integration suites (including ticket-named integration suites!)
  {
    const { cwd, write } = makeRepo(t, {
      'src/help.mjs': 'export function formatHelp(pk) { return Array.isArray(pk) ? pk.join(",") : String(pk ?? ""); }\n',
      'tests/help_basic.test.mjs': "import { formatHelp } from '../src/help.mjs';\ntest('basic', () => { formatHelp('x'); });\n",
      'tests/issues/GH123.test.mjs': "import { formatHelp } from '../../src/help.mjs';\ntest('composite primaryKey', () => { formatHelp([1, undefined]); });\n",
      'tests/integration/cli_e2e.test.mjs': "import { formatHelp } from '../../src/help.mjs';\ntest('e2e', () => { formatHelp('x'); });\n",
      'tests/integration/GH124.test.mjs': "import { formatHelp } from '../../src/help.mjs';\ntest('composite primaryKey e2e', () => { formatHelp([1, undefined]); });\n",
    });
    write(
      'src/help.mjs',
      'export function formatHelp(pk) { return Array.isArray(pk) ? pk.map((x) => x ?? "").join(",") : String(pk ?? ""); }\n',
    );

    const smallSel = explainAffectedJsTestSelection({
      cwd,
      uncheckedJs: ['src/help.mjs'],
      allModifiedJs: ['src/help.mjs'],
      maxFastResults: 8,
    });
    assert.equal(smallSel.isSharedCore, false);
    assert.deepEqual(smallSel.selected, ['tests/help_basic.test.mjs', 'tests/issues/GH123.test.mjs']);
    assert.equal(smallSel.selected.some((p) => p.includes('/integration/')), false);
  }
});

// node --test --test-name-pattern='verified unit coverage' test/post-006-wave6-guards-and-selection.test.mjs
test('verified unit coverage keeps small edits out of slow suites while integration-only edits still get checked', (t) => {
  const jsUnit = 'tests/help.test.mjs';
  const pyUnit = 'tests/test_help.py';
  const jsSlow = 'tests/integration/help.test.mjs';
  const pySlow = 'tests/integration/test_help.py';
  const slowFiles = {
    'src/help.mjs': 'export function formatHelp() {}',
    'pkg/help.py': 'def format_help(): pass',
    [jsSlow]: "import { formatHelp } from '../../src/help.mjs'; formatHelp();",
    [pySlow]: 'from pkg.help import format_help\ndef test_help(): format_help()',
  };
  const slowOnly = makeRepo(t, slowFiles);
  const { cwd } = makeRepo(t, {
    ...slowFiles,
    [jsUnit]: "import { formatHelp } from '../src/help.mjs'; formatHelp();",
    [pyUnit]: 'from pkg.help import format_help\ndef test_help(): format_help()',
  });
  const js = { cwd, allModifiedJs: ['src/help.mjs'] };
  const py = { cwd, allModifiedPy: ['pkg/help.py'] };
  assert.deepEqual(explainAffectedJsTestSelection({ ...js, cwd: slowOnly.cwd }).selected, [jsSlow]);
  assert.deepEqual(explainAffectedPythonTestSelection({ ...py, cwd: slowOnly.cwd }).selected, [pySlow]);
  assert.deepEqual(explainAffectedJsTestSelection(js).selected, [jsUnit]);
  assert.deepEqual(explainAffectedPythonTestSelection(py).selected, [pyUnit]);
  const verifiedTestFiles = new Set([jsUnit, pyUnit]);
  assert.deepEqual(explainAffectedJsTestSelection({ ...js, verifiedTestFiles }).selected, []);
  assert.deepEqual(explainAffectedPythonTestSelection({ ...py, verifiedTestFiles }).selected, []);
});

// node --test --test-name-pattern='shared-core reservations' test/post-006-wave6-guards-and-selection.test.mjs
test('shared-core reservations survive broad listings, alternate hits and rotation after a source edit', (t) => {
  const slow = 'tests/integration/test_env.py';
  const source = 'pkg/graph.py';
  const body = 'from pkg.graph import GraphBuilder\ndef test_graph(): assert GraphBuilder()';
  for (const buckets of [7, 12]) {
    const units = Array.from({ length: 12 }, (_, i) => `tests/sub${i % buckets}/test_unit_${i}.py`);
    const { cwd, write } = makeRepo(t, {
      [source]: 'class GraphBuilder: pass',
      [slow]: body,
      ...Object.fromEntries(units.map((path) => [path, body])),
    });
    write(source, 'class GraphBuilder: value = 2');
    const select = (opts) => explainAffectedPythonTestSelection({ cwd, uncheckedPy: [source], ...opts }).selected;
    const initial = select({});
    const alternate = units.find((path) => !initial.includes(path));
    const searchHitPaths = new Set([alternate]);
    const promoted = select({ searchHitPaths });
    assert.ok(promoted.includes(alternate));
    const repeated = select({ searchHitPaths, previouslyPassedTestFiles: new Set(promoted) });
    assert.ok(repeated.includes(alternate));
    for (const batch of [initial, select({ searchHitPaths: new Set(units) }), promoted, repeated]) {
      assert.equal(new Set(batch).size, 8);
      assert.equal(batch.length, 8);
      assert.deepEqual(batch.slice(0, 2), initial.slice(0, 2));
      assert.ok(batch.includes(slow), batch.join(', '));
    }
  }
});

// node --test --test-name-pattern='unprefixed secondary' test/post-006-wave6-guards-and-selection.test.mjs
test('parity detects unprefixed secondary aliases and empty-string checks on a quoted registration key', (t) => {
  const { cwd } = makeRepo(t, {
    'src/modes.js': 'd.setAttribute("mode", "lazy");\nd.setAttribute("mode", "eager");',
  });
  const analyze = (added) => analyzeEvaluatorRegistrationParity({
    cwd, prodFiles: [{ path: 'src/use.js', added }], testFiles: [],
  }).mechanisms;
  assert.deepEqual(analyze('node.secondary_aliases.add(name); if (node.primary_alias != name) return;'),
    ['secondary_alias_exclusivity_gap']);
  assert.deepEqual(analyze('node.secondary_aliases.add(name); if (node.primary_alias != name && !node.secondary_aliases.has(name)) return;'), []);
  assert.deepEqual(analyze('if (d.getAttribute("mode") !== "") return;'), ['attribute_presence_vs_mode_values']);
  assert.deepEqual(analyze('const v = d.getAttribute("mode"); if (v !== "") return;'), ['attribute_presence_vs_mode_values']);
  assert.deepEqual(analyze('if (d.getAttribute("mode") !== "" && d.getAttribute("mode") === "lazy") return;'), []);
});
