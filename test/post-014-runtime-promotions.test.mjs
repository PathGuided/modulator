// Unit & Pi Hook Controller Integration Tests for Post-014 Runtime Promotions:
//   - Study 38: `post-panic-operator-sibling-sweep` (`src/adapters/pi/panic-operator-sweep.mjs`)
//   - Study 39: `independent-observer-review-audit` (`src/adapters/pi/independent-observer-audit.mjs`)

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  analyzeIndependentObserverGaps,
  buildPiAdapterCapabilities,
  createPanicOperatorSweepTracker,
  createPiAdapter,
  createPiHookController,
  detectRuntimePanicInOutput,
  detectSemanticOperatorSwap,
  extractChangedLineSlices,
  formatIndependentObserverAuditBlock,
} from '../src/adapters/pi/index.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const FORBIDDEN_RE = /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy|chi|opa|oxc|k8s|postgres)\b/i;

function makeGitRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'post014-promo-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

test('promoted runtime modules contain zero benchmark identifiers', () => {
  for (const rel of [
    'src/adapters/pi/panic-operator-sweep.mjs',
    'src/adapters/pi/independent-observer-audit.mjs',
  ]) {
    const content = readFileSync(join(repoRoot, rel), 'utf8');
    assert.equal(FORBIDDEN_RE.test(content), false, `Forbidden benchmark token in ${rel}`);
  }
});

test('both promoted guards are enabled on DeepSeek Flash and Muse Ember 1.1 and honor disabledRules', () => {
  for (const model of ['deepseek/deepseek-flash', 'meta/muse-ember-1.1']) {
    assert.equal(isGuardEnabled('post-panic-operator-sibling-sweep', { model }), true);
    assert.equal(isGuardEnabled('independent-observer-review-audit', { model }), true);
    assert.equal(
      isGuardEnabled('post-panic-operator-sibling-sweep', {
        model,
        disabledRules: ['post-panic-operator-sibling-sweep'],
      }),
      false,
    );
    assert.equal(
      isGuardEnabled('independent-observer-review-audit', {
        model,
        disabledRules: ['independent-observer-review-audit'],
      }),
      false,
    );
  }
});

test('post-panic-operator-sibling-sweep detects Go, Python, and JS panic swaps and diffs whole-file writes', () => {
  assert.equal(detectRuntimePanicInOutput('panic: runtime error: comparing uncomparable type schema.Type').kind, 'uncomparable_type');
  assert.equal(detectRuntimePanicInOutput("TypeError: unhashable type: 'dict'").kind, 'unhashable_type');
  assert.equal(detectRuntimePanicInOutput('  err: Do not know how to serialize a BigInt').kind, 'json_serialize_error');
  assert.equal(detectRuntimePanicInOutput('Converting circular structure to JSON').kind, 'json_serialize_error');

  assert.ok(
    detectSemanticOperatorSwap('if a.Type() != b.Type() {', 'if !a.Type().Equals(b.Type()) {', 'uncomparable_type'),
  );
  assert.ok(
    detectSemanticOperatorSwap('if a.Type() != b.Type() {', 'if !reflect.DeepEqual(a.Type(), b.Type()) {', 'uncomparable_type'),
  );
  assert.ok(
    detectSemanticOperatorSwap('seen.add(item)', 'seen.add(canonical_key(item))', 'unhashable_type'),
  );
  assert.ok(
    detectSemanticOperatorSwap('return JSON.stringify(payload)', 'return safeJson(payload)', 'json_serialize_error'),
  );

  const slices = extractChangedLineSlices(
    'func a() {\n  if x.Type() != y.Type() {\n  }\n}\n',
    'func a() {\n  if !x.Type().Equals(y.Type()) {\n  }\n}\n',
  );
  assert.match(slices.oldText, /x\.Type\(\) != y\.Type\(\)/);
  assert.match(slices.newText, /!x\.Type\(\)\.Equals\(y\.Type\(\)\)/);
});

test('Pi hook controller delivers $0 post-panic-operator-sibling-sweep note on surviving modified line and stays silent when disabled', async () => {
  const dir = makeGitRepo({
    'pkg/diff/planner.go': [
      'package diff',
      '',
      'func CheckOld(a, b Node) bool {',
      '  return a.Type() != b.Type()',
      '}',
      '',
      'func CheckNew(a, b Node) bool {',
      '  return a.Type() != b.Type()',
      '}',
      '',
    ].join('\n'),
  });

  try {
    const outer = mkdtempSync(join(tmpdir(), 'post014-scratch-'));
    try {
      const makeCtrl = async (disabledRules = [], auditEvents = []) => {
        const registry = createDefaultRegistry();
        const adapter = createPiAdapter({
          cwd: dir,
          scratchDir: join(outer, 'scratch'),
          registry,
          mode: 'active',
        });
        const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
        const ctrl = createPiHookController({
          adapter,
          engine,
          cwd: dir,
          role: 'build',
          mode: 'active',
          disabledRules,
          onAuditDecision: (ev) => auditEvents.push(ev),
        });
        await ctrl.onSessionStart({ session_id: 's38-test', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' }, { cwd: dir });
        return ctrl;
      };

      const auditEvents = [];
      const ctrl = await makeCtrl([], auditEvents);

      // Step 1: Failing test run with uncomparable type panic
      await ctrl.onToolCall({ toolCallId: 'c1', toolName: 'bash', input: { command: 'go test ./...' } });
      await ctrl.onToolResult({
        toolCallId: 'c1',
        toolName: 'bash',
        isError: true,
        content: [{ type: 'text', text: 'panic: runtime error: comparing uncomparable type schema.Type\nFAIL' }],
      });

      // Step 2: Edit fixes only CheckNew, leaving CheckOld panicking on line 4
      await ctrl.onToolCall({
        toolCallId: 'c2',
        toolName: 'edit',
        input: {
          path: 'pkg/diff/planner.go',
          oldText: 'func CheckNew(a, b Node) bool {\n  return a.Type() != b.Type()\n}',
          newText: 'func CheckNew(a, b Node) bool {\n  return !a.Type().Equals(b.Type())\n}',
        },
      });
      writeFileSync(
        join(dir, 'pkg/diff/planner.go'),
        [
          'package diff',
          '',
          'func CheckOld(a, b Node) bool {',
          '  return a.Type() != b.Type()',
          '}',
          '',
          'func CheckNew(a, b Node) bool {',
          '  return !a.Type().Equals(b.Type())',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );
      const editRes = await ctrl.onToolResult({
        toolCallId: 'c2',
        toolName: 'edit',
        isError: false,
        content: [{ type: 'text', text: 'Edited pkg/diff/planner.go' }],
      });

      const joined = (editRes?.content ?? []).map((c) => c.text ?? '').join('\n');
      assert.match(joined, /\[post-panic-operator-sibling-sweep\]/);
      assert.match(joined, /pkg\/diff\/planner\.go:4/);
      assert.ok(auditEvents.some((e) => e.guard === 'post-panic-operator-sibling-sweep' && e.siteCount === 1));

      // Disabled guard stays silent
      const disabledCtrl = await makeCtrl(['post-panic-operator-sibling-sweep']);
      await disabledCtrl.onToolCall({ toolCallId: 'd1', toolName: 'bash', input: { command: 'go test ./...' } });
      await disabledCtrl.onToolResult({
        toolCallId: 'd1',
        toolName: 'bash',
        isError: true,
        content: [{ type: 'text', text: 'panic: runtime error: comparing uncomparable type schema.Type\nFAIL' }],
      });
      await disabledCtrl.onToolCall({
        toolCallId: 'd2',
        toolName: 'edit',
        input: {
          path: 'pkg/diff/planner.go',
          oldText: 'func CheckNew(a, b Node) bool {\n  return a.Type() != b.Type()\n}',
          newText: 'func CheckNew(a, b Node) bool {\n  return !a.Type().Equals(b.Type())\n}',
        },
      });
      const disabledRes = await disabledCtrl.onToolResult({
        toolCallId: 'd2',
        toolName: 'edit',
        isError: false,
        content: [{ type: 'text', text: 'Edited pkg/diff/planner.go' }],
      });
      const disabledText = (disabledRes?.content ?? []).map((c) => c.text ?? '').join('\n');
      assert.doesNotMatch(disabledText, /\[post-panic-operator-sibling-sweep\]/);
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('independent-observer-review-audit triggers on observer gaps & mutated baseline expectations, caps at 2, and stays silent on clean diffs', async () => {
  const dir = makeGitRepo({
    'pkg/pipeline/buffer.go': [
      'package pipeline',
      'import "net/http"',
      'type BufferedResponseWriter struct { inner http.ResponseWriter; flushed bool }',
      'func (b *BufferedResponseWriter) Flush() { b.flushed = true }',
      '',
    ].join('\n'),
    'pkg/pipeline/provision.go': 'package pipeline\nfunc ProvisionRoutes(routes []Route) error { return nil }\n',
    'pkg/pipeline/guard_test.go': 'package pipeline\nimport "testing"\nfunc TestBasic(t *testing.T) {}\n',
  });

  try {
    writeFileSync(
      join(dir, 'pkg/pipeline/provision.go'),
      [
        'package pipeline',
        'import "net/http"',
        'func ProvisionRoutes(routes []Route) error {',
        '  for _, h := range routeHandlers(routes) {',
        '    switch v := h.(type) {',
        '    case *PolicyGuard: _ = v.Provision()',
        '    case *Subroute: _ = ProvisionRoutes(v.Routes)',
        '    }',
        '  }',
        '  _ = NewBufferedResponseWriter(nil)',
        '  return nil',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const outer = mkdtempSync(join(tmpdir(), 'post014-scratch-'));
    try {
      const auditEvents = [];
      const registry = createDefaultRegistry();
      const adapter = createPiAdapter({
        cwd: dir,
        scratchDir: join(outer, 'scratch'),
        registry,
        mode: 'active',
      });
      const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
      const ctrl = createPiHookController({
        adapter,
        engine,
        cwd: dir,
        role: 'build',
        mode: 'active',
        onAuditDecision: (ev) => auditEvents.push(ev),
      });
      await ctrl.onSessionStart({ session_id: 's39-test', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1' }, { cwd: dir });

      const r1 = ctrl.evaluateIndependentObserver();
      assert.equal(r1.triggered, true);
      assert.deepEqual(
        r1.findings.map((f) => f.kind).sort(),
        ['caller_visible_flush_observer', 'composed_handler_lifecycle_observer'],
      );
      const block = formatIndependentObserverAuditBlock(r1);
      assert.match(block, /\[independent-observer-review-audit\]/);
      assert.match(block, /pkg\/pipeline\/buffer\.go/);

      const r2 = ctrl.evaluateIndependentObserver();
      assert.equal(r2.triggered, true);

      // 3rd call hits the <= 2 delivery cap
      const r3 = ctrl.evaluateIndependentObserver();
      assert.equal(r3.triggered, false);
      assert.equal(r3.reason, 'independent_observer_advisory_cap_reached');
      assert.equal(auditEvents.filter((e) => e.guard === 'independent-observer-review-audit').length, 2);
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }

    // Baseline expectation mutation vs purely additive test
    const mutated = analyzeIndependentObserverGaps({
      diffText: [
        'diff --git a/tests/test_vals.py b/tests/test_vals.py',
        '--- a/tests/test_vals.py',
        '+++ b/tests/test_vals.py',
        '@@ -4,2 +4,2 @@',
        '-    assert check(x) == "error: mismatch"',
        '+    assert check(x) == "ok"',
      ].join('\n'),
    });
    assert.equal(mutated.triggered, true);
    assert.equal(mutated.findings[0].kind, 'baseline_expectation_mutation_observer');

    const additive = analyzeIndependentObserverGaps({
      diffText: [
        'diff --git a/tests/test_vals.py b/tests/test_vals.py',
        '--- a/tests/test_vals.py',
        '+++ b/tests/test_vals.py',
        '@@ -4,1 +4,3 @@',
        '     assert check(x) == "ok"',
        '+def test_added():',
        '+    assert check(y) == "ok"',
      ].join('\n'),
    });
    assert.equal(additive.triggered, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
