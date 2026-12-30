import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  analyzeContextVariationFalsification,
  analyzeRepresentationConsumerSweep,
  createPiAdapter,
  createPiHookController,
  createSetupWeakeningTracker,
  createSiblingSearchTracker,
  formatContextVariationAuditBlock,
  formatRepresentationConsumerAuditBlock,
  formatSetupWeakeningAndMaskingAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { readAuditSource } from '../src/adapters/pi/audit-source.mjs';
import { splitIntoTestBlocks } from '../src/test-blocks.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeGitRepo(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-wave3-grad-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const write = (rel, text) => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };

  for (const [rel, text] of Object.entries(files)) {
    write(rel, text);
  }

  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'initial'], { cwd: dir });
  return { cwd: dir, write };
}

test('Wave 3 built-in guards register cleanly and exclude sprinters while enabling marathoners', () => {
  for (const id of [
    'representation-consumer-sweep',
    'context-variation-falsification',
    'test-setup-weakening-audit',
  ]) {
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash' }), true);
    assert.equal(
      isGuardEnabled(id, { model: 'openrouter/meta/muse-ember-1.1' }),
      false,
      `sprinter Ember must exclude ${id}`,
    );
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash', disabledRules: [id] }), false);
  }
});

test('Study 5 OPA replay: representation-consumer-sweep detects unmigrated cmd/deps.go, ignores defining methods/comments/sibling cmd tests, and search-ledger ranks cmd/ entrypoints first across up to 24 hits', (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'v1/bundle/bundle.go': [
      'package bundle',
      'type Bundle struct{}',
      'func (b *Bundle) ParsedModules(name string) map[string]string { return nil }',
      'func (b *Bundle) EffectiveModules(name string) map[string]string { return nil }',
      '',
    ].join('\n'),
    'v1/tester/runner.go': [
      'package tester',
      'func Load(b *Bundle) {',
      '    _ = b.ParsedModules("test")',
      '}',
      '',
    ].join('\n'),
    'v1/repl/repl.go': [
      'package repl',
      'func Init(b *Bundle) {',
      '    _ = b.ParsedModules("repl")',
      '}',
      '',
    ].join('\n'),
    'internal/helper/helper.go': [
      'package helper',
      'func Inspect(b *Bundle) {',
      '    _ = b.ParsedModules("helper")',
      '}',
      '',
    ].join('\n'),
    'cmd/deps.go': [
      'package cmd',
      '// Note: legacy comment mentioning .ParsedModules',
      'func RunDeps(b *Bundle) {',
      '    _ = b.ParsedModules("deps")',
      '}',
      '',
    ].join('\n'),
    'cmd/info.go': [
      'package cmd',
      'func RunInfo() string {',
      '    // .ParsedModules in comment and string literal must be ignored',
      '    return "see .ParsedModules docs"',
      '}',
      '',
    ].join('\n'),
    // Another test in `cmd/` testing `build` with shadowed layers must NOT falsely exempt `cmd/deps.go`!
    'cmd/build_test.go': [
      'package cmd',
      'import "testing"',
      'func TestBuildShadowedOverrideLayers(t *testing.T) {}',
      '',
    ].join('\n'),
  });

  // Migrate `tester` and `repl` off `.ParsedModules(` to `.EffectiveModules(`
  write(
    'v1/tester/runner.go',
    'package tester\nfunc Load(b *Bundle) {\n    _ = b.EffectiveModules("test")\n}\n',
  );
  write(
    'v1/repl/repl.go',
    'package repl\nfunc Init(b *Bundle) {\n    _ = b.EffectiveModules("repl")\n}\n',
  );

  const sweep = analyzeRepresentationConsumerSweep({ cwd });
  assert.equal(sweep.triggered, true);
  assert.equal(sweep.migrated.length, 1);
  assert.equal(sweep.migrated[0].rawAccessor, 'ParsedModules');
  assert.equal(sweep.migrated[0].replacementAccessor, 'EffectiveModules');

  const consumerPaths = sweep.unmigratedConsumers.map((c) => c.path);
  assert.deepEqual(
    consumerPaths,
    ['cmd/deps.go', 'internal/helper/helper.go'],
    'entrypoint cmd/deps.go must rank ahead of internal/helper/helper.go while skipping defining bundle.go and comment-only cmd/info.go',
  );
  assert.equal(sweep.unmigratedConsumers[0].line, 4);

  const auditBlock = formatRepresentationConsumerAuditBlock(sweep);
  assert.match(auditBlock, /cmd\/deps\.go:4 still reads \.ParsedModules/);

  // Ruling out `internal/helper/helper.go` and adding a shadowed-layer test for `deps` clears all unmigrated consumers!
  write(
    'cmd/deps_test.go',
    'package cmd\nimport "testing"\nfunc TestRunDepsShadowedLayerOverride(t *testing.T) { RunDeps(nil) }\n',
  );
  const afterTest = analyzeRepresentationConsumerSweep({
    cwd,
    ruledOutPaths: ['internal/helper/helper.go'],
  });
  assert.equal(afterTest.triggered, false);

  // Also verify `search-ledger` retains 14-file multi-edit clusters (`>10` files) and ranks `cmd/` entrypoints first!
  const searchFiles = {};
  for (let i = 1; i <= 11; i += 1) {
    searchFiles[`v1/pkg${i}/mod.go`] = 'package pkg\n';
  }
  searchFiles['v1/tester/r.go'] = 'package tester\n';
  searchFiles['v1/repl/r.go'] = 'package repl\n';
  searchFiles['cmd/deps.go'] = 'package cmd\n';
  const { cwd: sCwd } = makeGitRepo(t, searchFiles);
  const ledger = createSiblingSearchTracker();
  const grepLines = Object.keys(searchFiles)
    .map((p) => `${p}:12: b.ParsedModules()`)
    .join('\n');
  ledger.observeSearch({ cwd: sCwd, turn: 10, toolName: 'grep', outputText: grepLines });
  for (const p of Object.keys(searchFiles)) {
    ledger.observeRead({ cwd: sCwd, turn: 11, path: p, startLine: 1, endLine: 30 });
  }
  // With only 1 edit, a 14-file cluster (`> 10`) stays ignored to avoid noisy broad greps:
  ledger.observeEdit({ cwd: sCwd, turn: 12, path: 'v1/tester/r.go' });
  assert.equal(ledger.evaluate({ cwd: sCwd }).unresolvedClusters.length, 0);

  // Once a 2nd file in the cluster is edited, the multi-edit migration cluster activates and puts `cmd/deps.go` #1!
  ledger.observeEdit({ cwd: sCwd, turn: 13, path: 'v1/repl/r.go' });
  const activeSnap = ledger.evaluate({ cwd: sCwd });
  assert.equal(activeSnap.unresolvedClusters.length, 1);
  assert.equal(activeSnap.unresolvedClusters[0].unaddressedSiblings[0].path, 'cmd/deps.go');
});

test('Study 6A Jackson Java replay: context-variation-falsification stays silent on flat utilities, catches single-parent a_b_x_s test myopia, and clears on two-parent reused ObjectMapper + readerForUpdating', (t) => {
  // 1. Flat utility diff with `stripPrefix` must NOT trigger!
  const { cwd: flatCwd, write: writeFlat } = makeGitRepo(t, {
    'src/strings.mjs': 'export function stripPrefix(s, p) { return s; }\n',
    'tests/strings.test.mjs': "import test from 'node:test';\ntest('strip', () => {});\n",
  });
  writeFlat(
    'src/strings.mjs',
    'export function stripPrefix(s, p) { return s.startsWith(p) ? s.slice(p.length) : s; }\n',
  );
  writeFlat(
    'tests/strings.test.mjs',
    "import test from 'node:test';\nimport { stripPrefix } from '../src/strings.mjs';\ntest('strip', () => { stripPrefix('abc', 'a'); });\n",
  );
  assert.equal(analyzeContextVariationFalsification({ cwd: flatCwd }).triggered, false);

  // 2. Jackson Java hierarchical `NameTransformer` + `readerForUpdating` diff with single-parent `a_b_x_s` test!
  const { cwd, write } = makeGitRepo(t, {
    'src/main/java/databind/BeanSerializerBase.java': 'public class BeanSerializerBase {}\n',
    'src/test/java/databind/UnwrapNestedTest.java': 'public class UnwrapNestedTest {}\n',
  });
  write(
    'src/main/java/databind/BeanSerializerBase.java',
    [
      'public class BeanSerializerBase {',
      '    void serializeConsistent(NameTransformer prevXf, NameTransformer thisXf) {',
      '        UnwrappingBeanSerializer ser = null;',
      '        Object updated = readerForUpdating(this);',
      '    }',
      '}',
      '',
    ].join('\n'),
  );
  write(
    'src/test/java/databind/UnwrapNestedTest.java',
    [
      'import org.junit.jupiter.api.Test;',
      'public class UnwrapNestedTest {',
      '    static class OuterA { @JsonUnwrapped(prefix = "a_") MidB b; }',
      '    @Test',
      '    public void testSingleNested() throws Exception {',
      '        ObjectMapper mapper = new ObjectMapper();',
      '        String json = mapper.writeValueAsString(new OuterA());',
      '        assertTrue(json.contains("a_b_x_s"));',
      '    }',
      '}',
      '',
    ].join('\n'),
  );

  const before = analyzeContextVariationFalsification({ cwd });
  assert.equal(before.triggered, true);
  assert.equal(before.diversity.hasTwoParentsSameLeaf, false);
  assert.equal(before.diversity.hasReusedInstance, false);
  assert.equal(before.diversity.needsReadUpdateWrite, true);
  assert.equal(before.diversity.hasReadUpdateWrite, false);
  assert.match(formatContextVariationAuditBlock(before), /two different outer parents\/prefixes/);

  // Reusing `Coords` under `@JsonUnwrapped(prefix = "o_")` and `@JsonUnwrapped(prefix = "emp_")`,
  // invoking `mapper.writeValueAsString(...)` twice on the same `ObjectMapper`, and exercising `readerForUpdating` clears all 3!
  write(
    'src/test/java/databind/UnwrapNestedTest.java',
    [
      'import org.junit.jupiter.api.Test;',
      'public class UnwrapNestedTest {',
      '    static class Coords { public int lat = 1; }',
      '    static class Account { @JsonUnwrapped(prefix = "o_") Coords geo = new Coords(); }',
      '    static class Employee { @JsonUnwrapped(prefix = "emp_") Coords home = new Coords(); }',
      '    @Test',
      '    public void testTwoParentsReusedMapperAndUpdate() throws Exception {',
      '        ObjectMapper mapper = new ObjectMapper();',
      '        String j1 = mapper.writeValueAsString(new Account());',
      '        String j2 = mapper.writeValueAsString(new Employee());',
      '        Account updated = mapper.readerForUpdating(new Account()).readValue(j1);',
      '        assertTrue(j1.contains("o_lat") && j2.contains("emp_lat"));',
      '    }',
      '}',
      '',
    ].join('\n'),
  );

  const after = analyzeContextVariationFalsification({ cwd });
  assert.equal(after.triggered, false);
  assert.equal(after.reason, 'context_variation_covered');
});

test('Study 6B MikroORM T113-125 replay: setup-weakening tracker catches FAIL->PASS update/flush deletion and test-only assertion drops with zero false alarms on typo fixes', (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'src/uow.ts': 'export class UnitOfWork { async flush() {} }\n',
    'tests/retry.test.ts': 'import test from "node:test";\n',
  });

  // Production edit touches `rollback` and `postCommitCleanup` (masking risk!)
  write(
    'src/uow.ts',
    'export class UnitOfWork {\n  async rollback() {}\n  postCommitCleanup() { this.pending = []; }\n  async flush() {}\n}\n',
  );
  // Failing test exercises `update` + `flush` + `rollback` + `retry` with 2 assertions
  write(
    'tests/retry.test.ts',
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'test("failed flush retry preserves outer work", async () => {',
      '  uow.update(outerEntity);',
      '  await uow.flush();',
      '  await uow.rollback();',
      '  await uow.retry();',
      '  assert.equal(uow.pendingCount, 1);',
      '  assert.equal(outerEntity.saved, true);',
      '});',
      'test("typo fix control", async () => {',
      '  await uow.flush();',
      '  assert.equal(uow.status, "flushed_typo");',
      '});',
      '',
    ].join('\n'),
  );

  const tracker = createSetupWeakeningTracker();
  const command = 'npx jest tests/retry.test.ts';
  tracker.observeTestRun({ cwd, command, passed: false });

  // Builder deletes `uow.update(outerEntity)` and the inner `await uow.flush()` + 1 assertion WITHOUT touching `src/uow.ts`,
  // while legitimately fixing `"flushed_typo"` -> `"flushed"` in the control test!
  write(
    'tests/retry.test.ts',
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'test("failed flush retry preserves outer work", async () => {',
      '  await uow.rollback();',
      '  await uow.retry();',
      '  assert.equal(uow.pendingCount, 1);',
      '});',
      'test("typo fix control", async () => {',
      '  await uow.flush();',
      '  assert.equal(uow.status, "flushed");',
      '});',
      '',
    ].join('\n'),
  );

  assert.deepEqual(tracker.evaluate({ cwd }).weakenedTests, []);
  tracker.observeTestRun({ cwd, passed: true, command: 'npx jest tests/other.test.ts' });
  assert.deepEqual(tracker.evaluate({ cwd }).weakenedTests, []);
  tracker.observeTestRun({ cwd, command, passed: true });
  const snap = tracker.evaluate({ cwd });
  assert.equal(snap.hasMaskingRisk, true);
  assert.equal(snap.weakenedTests.length, 1, 'must flag weakened test and stay silent on typo fix control');
  assert.equal(snap.weakenedTests[0].testName, 'failed flush retry preserves outer work');
  assert.equal(snap.weakenedTests[0].prodChanged, false, 'production digest did not change between FAIL and PASS');
  assert.deepEqual(snap.weakenedTests[0].removedOps, ['update (1->0)', 'flush (1->0)']);

  const block = formatSetupWeakeningAndMaskingAuditBlock(snap);
  assert.match(block, /\[test-setup-weakened\].*with ZERO production edits.*update \(1->0\), flush \(1->0\)/);
  assert.match(block, /Masking-path verification check/);
});

async function startBuild(t, cwd, options) {
  const outerTmp = mkdtempSync(join(tmpdir(), 'mod-wave3-state-'));
  t.after(() => rmSync(outerTmp, { recursive: true, force: true }));
  const scratchDir = join(outerTmp, 'scratch');
  const stateDir = join(outerTmp, 'state');
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'deepseek/deepseek-flash',
    sessionId: 'sess-wave3',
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
    ...options,
  });
  await controller.onSessionStart({
    session_id: 'sess-wave3',
    cwd,
    model: { provider: 'deepseek', id: 'deepseek-flash' },
  });
  await controller.onTurnStart({ turn: 1 });
  return controller;
}

test('pi-hooks unified 2-bullet first-green arbiter withholds note on piped failing test and caps stacked guidance at 2 bullets', async (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'package.json': JSON.stringify({ name: 'arbpkg', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
    'src/index.mjs': "export { Store } from './store.mjs';\n",
    'src/store.mjs': 'export class Store { rawItems() { return []; } effectiveItems() { return []; } }\n',
    'src/a.mjs': 'export const readA = (s) => s.rawItems();\n',
    'src/b.mjs': 'export const readB = (s) => s.rawItems();\n',
    'src/handlers/deps.mjs': 'export const readDeps = (s) => s.rawItems();\n',
    'src/serializer.mjs': 'export class PrefixSerializer {}\n',
    'tests/app.test.mjs': "import test from 'node:test';\ntest('smoke', () => {});\n",
  });

  const specText = [
    '# Spec',
    '- Publicly export `LayerConflictError` from `src/index.mjs`.',
    '- Enforce concurrent request isolation under `Promise.all` (200 vs 503).',
  ].join('\n');

  const controller = await startBuild(t, cwd, { getSpecText: () => specText });

  // Edit files so ALL THREE first-green guards have gaps:
  // 1. `falsification-contract-audit` (2 bullets: missing `LayerConflictError` root export + missing concurrent mixed test)
  // 2. `representation-consumer-sweep` (1 bullet: `src/handlers/deps.mjs` still reads `.rawItems`)
  // 3. `context-variation-falsification` (1 bullet: `PrefixSerializer` hierarchical prefix diff with 1 fixed prefix test)
  write('src/a.mjs', 'export class LayerConflictError extends Error {}\nexport const readA = (s) => s.effectiveItems();\n');
  write('src/b.mjs', 'export const readB = (s) => s.effectiveItems();\n');
  write(
    'src/serializer.mjs',
    'export class PrefixSerializer { serialize(parentPrefix, child) { return this.unwrap(parentPrefix, child); } }\n',
  );
  write(
    'tests/app.test.mjs',
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('single nested', () => { const s = new PrefixSerializer(); assert.equal('a_b_x', 'a_b_x'); });\n",
  );

  for (const rel of ['src/a.mjs', 'src/b.mjs', 'src/serializer.mjs', 'tests/app.test.mjs']) {
    await controller.onToolCall({ toolCallId: `edit-${rel}`, toolName: 'edit', input: { path: rel } });
    await controller.onToolResult({
      toolCallId: `edit-${rel}`,
      toolName: 'edit',
      input: { path: rel },
      content: [{ type: 'text', text: 'Updated' }],
      isError: false,
    });
  }

  // 1. Piped command exiting 0 while reporting a test failure (`node --test | tail`) must NOT consume first-green guidance!
  await controller.onToolCall({
    toolCallId: 'test-piped-fail',
    toolName: 'bash',
    input: { command: 'node --test | tail -n 20' },
  });
  const pipedOut = await controller.onToolResult({
    toolCallId: 'test-piped-fail',
    toolName: 'bash',
    input: { command: 'node --test | tail -n 20' },
    content: [{ type: 'text', text: '✖ failing test\nℹ tests 1\nℹ pass 0\nℹ fail 1\n' }],
    details: { exitCode: 0 },
    isError: false,
  });
  const pipedText = (pipedOut?.content ?? []).map((c) => c.text ?? '').join('\n');
  assert.doesNotMatch(pipedText, /Before wrapping up verification/);
  assert.equal(controller.getState().falsificationContract.firstGreenNotesDelivered, 0);

  // 2. Real green test run combines 1 bullet from `falsification-contract-audit` + 1 bullet from `representation-consumer-sweep`
  // (capping at <= 2 bullets total) and defers `context-variation-falsification` to the next green run!
  await controller.onToolCall({
    toolCallId: 'test-green-1',
    toolName: 'bash',
    input: { command: 'node --test' },
  });
  const green1 = await controller.onToolResult({
    toolCallId: 'test-green-1',
    toolName: 'bash',
    input: { command: 'node --test' },
    content: [{ type: 'text', text: '✔ single nested\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    details: { exitCode: 0 },
    isError: false,
  });
  const green1Text = (green1?.content ?? []).map((c) => c.text ?? '').join('\n');
  assert.match(
    green1Text,
    /\[falsification-contract-audit \+ representation-consumer-sweep\] Before wrapping up verification/,
  );
  assert.match(green1Text, /LayerConflictError/);
  assert.match(green1Text, /src\/handlers\/deps\.mjs/);
  const bulletLines1 = green1Text.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(bulletLines1.length, 2, `expected <= 2 bullets on green run 1, got ${bulletLines1.length}`);
  assert.equal(controller.getState().falsificationContract.firstGreenNotesDelivered, 1);
  assert.equal(controller.getState().representationConsumers.firstGreenNotesDelivered, 1);
  assert.equal(controller.getState().contextVariation.firstGreenNotesDelivered, 0);

  // 3. Second green test run delivers the deferred 3rd guard (`context-variation-falsification`)!
  await controller.onToolCall({
    toolCallId: 'test-green-2',
    toolName: 'bash',
    input: { command: 'node --test' },
  });
  const green2 = await controller.onToolResult({
    toolCallId: 'test-green-2',
    toolName: 'bash',
    input: { command: 'node --test' },
    content: [{ type: 'text', text: '✔ single nested\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    details: { exitCode: 0 },
    isError: false,
  });
  const green2Text = (green2?.content ?? []).map((c) => c.text ?? '').join('\n');
  assert.match(
    green2Text,
    /\[context-variation-falsification\] Before wrapping up verification/,
  );
  assert.match(green2Text, /Context-variation falsification gap/);
  assert.equal(controller.getState().representationConsumers.firstGreenNotesDelivered, 1);
  assert.equal(controller.getState().contextVariation.firstGreenNotesDelivered, 1);

  // And isolated-review evaluators all return structured audit snapshots cleanly:
  assert.equal(controller.evaluateRepresentationConsumers().triggered, true);
  assert.equal(controller.evaluateContextVariation().triggered, true);
  assert.ok(Array.isArray(controller.evaluateSetupWeakening().weakenedTests));
});

// node --test --test-name-pattern='audit regression' test/consumer-sweep-context-variation-and-setup-weakening.test.mjs
test('audit regression: chained accessors retain uncovered consumers and recognize multiword test stems', t => {
  const { cwd, write } = makeGitRepo(t, {
    'a.go': 's.Bundle.ParsedModules()\n',
    'b.go': 's.Bundle.ParsedModules()\n',
    'cmd/show_deps.go': 's.Bundle.ParsedModules()\n',
    'cmd/listDeps.go': 's.Bundle.ParsedModules()\n',
  });
  for (const file of ['a.go', 'b.go']) write(file, 's.Bundle.EffectiveModules()\n');
  write('cmd/example_test.go', 'func TestShowDepsShadowedLayer(t *testing.T) {}\n');
  const result = analyzeRepresentationConsumerSweep({ cwd });
  assert.equal(result.migrated[0].replacementAccessor, 'EffectiveModules');
  assert.deepEqual(result.unmigratedConsumers.map(hit => hit.path), ['cmd/listDeps.go']);
});

test('audit regression: nearby context terms and flat Rust unwrap calls do not prompt', t => {
  const { cwd, write } = makeGitRepo(t, {
    'src/lib.rs': 'fn f(parentPrefix: String) {\n    let n = 0;\n}\n',
  });
  write('tests/case.rs', '#[test]\nfn flat() {}\n');
  write('src/lib.rs', 'fn f(parentPrefix: String) {\n    let n = value.parse().unwrap();\n}\n');
  assert.equal(analyzeContextVariationFalsification({ cwd }).triggered, false);
  write('src/lib.rs', 'fn f(parentPrefix: String) {\n    let n = parentPrefix.len();\n}\n');
  assert.equal(analyzeContextVariationFalsification({ cwd }).triggered, true);
});

test('Python test evidence stops before sibling declarations and decorators', () => {
  const source = [
    'class First:',
    '    async def test_read(self):',
    '        def prepare():',
    '            return store.read()',
    '        assert prepare()',
    '    def helper(self):',
    '        store.clear()',
    '    def test_save(self):',
    '        store.save()',
    '    @patch("store.flush")',
    '    def test_close(self, flush):',
    '        store.close()',
    'class Other:',
    '    def test_open(self):',
    '        store.open()',
  ].join('\n');
  const blocks = splitIntoTestBlocks(source, 'test_store.py');
  assert.deepEqual(blocks.map(b => b.name), ['test_read', 'test_save', 'test_close', 'test_open']);
  assert.match(blocks[0].body, /store\.read/);
  assert.doesNotMatch(blocks[0].body, /store\.clear/);
  assert.doesNotMatch(blocks[1].body, /store\.flush/);
  assert.doesNotMatch(blocks[2].body, /class Other/);
});

test('audit regression: annotated methods keep mapper calls in separate test blocks', () => {
  for (const [path, signature] of [
    ['Samples.java', '@Test public void'],
    ['Samples.kt', '@Test\nfun'],
    ['Samples.cs', '[Test]\npublic async Task'],
  ]) {
    const blocks = splitIntoTestBlocks(['first', 'second'].map(name =>
      signature + ' ' + name + '() { mapper.serialize(input); }').join('\n'), path);
    assert.deepEqual(blocks.map(block => block.name), ['first', 'second'], path);
  }
});

test('audit regression: a linked directory cannot supply test sources outside the checkout', t => {
  const { cwd } = makeGitRepo(t, { 'local.test.js': 'local' });
  const outside = mkdtempSync(join(tmpdir(), 'audit-src-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'other.test.js'), 'other');
  symlinkSync(outside, join(cwd, 'tests'), 'junction');
  assert.equal(readAuditSource(cwd, 'local.test.js'), 'local');
  assert.equal(readAuditSource(cwd, 'tests/other.test.js'), null);
});

test('audit regression: only the enabled guard records a matching successful test rerun', async t => {
  const { cwd, write } = makeGitRepo(t, { 'tests/app.test.js': '// baseline\n' });
  for (const enabled of [true, false]) {
    const controller = await startBuild(t, cwd, {
      disabledRules: enabled ? [] : ['test-setup-weakening-audit'],
    });
    async function run(toolCallId, command, exitCode, text) {
      const call = { toolCallId, toolName: 'bash', input: { command } };
      await controller.onToolCall(call);
      await controller.onToolResult({
        ...call, content: [{ type: 'text', text }], details: { exitCode }, isError: exitCode > 0,
      });
    }
    const path = 'tests/app.test.js';
    write(path, 'test("case", () => { expect("x").toBe("y"); });\n');
    await run('lint', 'npx tsc --noEmit', 1, 'error TS1234: failed');
    assert.deepEqual(controller.getState().setupWeakening.trackedFailingTestFiles, []);
    await run('failure', 'node --test', 1, '✖ case\nℹ fail 1');
    assert.deepEqual(controller.getState().setupWeakening.trackedFailingTestFiles, enabled ? [path] : []);
    write(path, 'test("case", () => {});\n');
    await run('contradiction', 'node --test', 0, '✖ case\nℹ fail 1');
    assert.deepEqual(controller.evaluateSetupWeakening().weakenedTests, []);
    await run('passing', 'node --test', 0, '✔ case\nℹ tests 1\nℹ pass 1\nℹ fail 0');
    write(path, 'test("case", () => { expect(true).toBe(true); });\n');
    const findings = controller.evaluateSetupWeakening().weakenedTests;
    assert.deepEqual(findings.map(f => f.kind), enabled ? ['assertions_removed'] : []);
  }
});

test('audit regression: path-only spec and direct JVM tests reach first-green guidance', async t => {
  const { cwd, write } = makeGitRepo(t, {
    'spec.md': 'Publicly export LayerConflictError.',
    'src/Serializer.java': 'class Serializer {}\n',
  });
  const controller = await startBuild(t, cwd, { getSpecPath: () => join(cwd, 'spec.md') });
  assert.deepEqual(controller.evaluateFalsificationContracts().obligations.publicSymbols, ['LayerConflictError']);
  write('src/Serializer.java', 'class Serializer { String parentPrefix; }\n');
  write('src/test/ExampleTest.java', '@Test void flat() {}\n');
  async function deliver(toolCallId, toolName, input, text) {
    const call = { toolCallId, toolName, input };
    await controller.onToolCall(call);
    await controller.onToolResult({
      ...call, content: [{ type: 'text', text }], details: { exitCode: 0 }, isError: false,
    });
  }
  await deliver('edit', 'edit', { path: 'src/Serializer.java' }, 'Updated');
  await deliver('failed', 'bash', { command: 'node --test' }, '✖ case\nℹ fail 1');
  await deliver('empty', 'bash', { command: 'mvn test' }, 'Tests run: 0, Failures: 0');
  await deliver('skipped', 'bash', { command: './gradlew test --dry-run' }, 'SKIPPED');
  assert.equal(controller.getState().contextVariation.firstGreenNotesDelivered, 0);
  await deliver('java', 'bash', { command: './mvnw -Dtest=ExampleTest test' }, 'Tests run: 1, Failures: 0');
  assert.equal(controller.getState().contextVariation.firstGreenNotesDelivered, 1);
});
