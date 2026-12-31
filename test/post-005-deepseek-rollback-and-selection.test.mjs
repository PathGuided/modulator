import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeContextVariationFalsification,
  analyzeSnapshotRollbackFidelity,
  createPiAdapter,
  createPiHookController,
  explainAffectedJsTestSelection,
  formatSnapshotRollbackAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { recordTestRun } from '../src/detectors/helpers.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';
import { chainIncludesCheck } from '../src/shell-command.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p005-ds-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const workbenchDir = join(outer, 'workbench');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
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
  return { outer, cwd, scratchDir, workbenchDir, stateDir, write };
}

function buildController(cwd, scratchDir, stateDir, { model = 'deepseek/deepseek-flash', reviewRunner, disabledRules = [] } = {}) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner:
      reviewRunner ??
      (async () => ({
        verdict: 'pass',
        findings: [],
      })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'p005-deepseek-test',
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

test('snapshot-rollback-fidelity registers on Pi and harness and honors disabledRules', () => {
  const deepseek = 'deepseek/deepseek-flash';
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  assert.equal(isGuardEnabled('snapshot-rollback-fidelity', { model: deepseek }), true);
  assert.equal(isGuardEnabled('snapshot-rollback-fidelity', { model: ember }), true);
  assert.equal(
    isGuardEnabled('snapshot-rollback-fidelity', {
      model: deepseek,
      disabledRules: ['snapshot-rollback-fidelity'],
    }),
    false,
  );
});

// node --test --test-name-pattern='flat prefix' test/post-005-deepseek-rollback-and-selection.test.mjs
test('a flat prefix near an unwrap call or local variable does not imply propagation', () => {
  for (const prodDiffOverride of [
    'const prefix = key.slice(0, 2); const unwrapped = unwrapRelation(value);',
    'let prefix = input.parse().unwrap();',
  ]) {
    const result = analyzeContextVariationFalsification({
      prodDiffOverride,
      testFilesOverride: [{ path: 'tests/key.test.ts', text: 'test("key", () => expect(key).toBeDefined());' }],
    });
    assert.equal(result.reason, 'flat_or_non_contextual_diff', prodDiffOverride);
  }
});

test('Priority 1: bare local `unwrapped` variable in ORM/rollback code stays silent while hierarchical prefix/UnwrappingWriter triggers and caps ALL context-variation advisories at 2 deliveries', async (t) => {
  // 1. ORM rollback diff with `const unwrapped = unwrapRelation(value)` MUST NOT trigger context-variation-falsification
  const ormRes = analyzeContextVariationFalsification({
    prodDiffOverride: [
      'export class RollbackJournal {',
      '  private readRelation(value: unknown) {',
      '    const unwrapped = unwrapRelation(value);',
      '    return Array.isArray(unwrapped) ? [...unwrapped] : unwrapped;',
      '  }',
      '}',
    ].join('\n'),
    testFilesOverride: [
      {
        path: 'tests/RollbackJournal.test.ts',
        text: 'test("restores entity fields on rollback", async () => { expect(a.name).toBe("orig"); });',
      },
    ],
  });
  assert.equal(ormRes.triggered, false);
  assert.equal(ormRes.reason, 'flat_or_non_contextual_diff');

  // 2. Real hierarchical prefix/UnwrappingWriter diff (`Jackson` shape) STILL triggers `nested_binding_mode_myopia`
  const jacksonRes = analyzeContextVariationFalsification({
    prodDiffOverride: [
      'public class UnwrappingBeanPropertyWriter extends BeanPropertyWriter {',
      '  protected JsonSerializer<Object> _boundSerializer;',
      '  public UnwrappingBeanPropertyWriter rename(NameTransformer transformer) {',
      '    return new UnwrappingBeanPropertyWriter(this, NameTransformer.chainedTransformer(transformer, _nameTransformer));',
      '  }',
      '}',
    ].join('\n'),
    testFilesOverride: [
      {
        path: 'src/test/java/UnwrapTest.java',
        text: '@Test void testSingle() { assertEquals("{\\"a_x\\":1}", mapper.writeValueAsString(bean)); }',
      },
    ],
  });
  assert.equal(jacksonRes.triggered, true);
  assert.equal(jacksonRes.reason, 'nested_binding_mode_myopia');

  // 3. `single_context_myopia` (without `EARLY_OR_CACHED_BINDING_DIFF_RE`) ALSO caps at 2 reviewer audit deliveries
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/PrefixEncoder.ts': 'export class PrefixEncoder {}\n',
    'tests/PrefixEncoder.test.ts': 'test("init", () => {});\n',
  });
  write(
    'src/PrefixEncoder.ts',
    [
      'export class PrefixEncoder {',
      '  encodeWithPrefix(outerPrefix: string, parentPrefix: string, payload: Record<string, unknown>) {',
      '    return { prefix: outerPrefix + parentPrefix, payload };',
      '  }',
      '}',
    ].join('\n'),
  );
  write(
    'tests/PrefixEncoder.test.ts',
    [
      'test("single parent prefix only", () => {',
      '  const enc = new PrefixEncoder();',
      '  expect(enc.encodeWithPrefix("a_", "b_", { x: 1 })).toBeTruthy();',
      '});',
    ].join('\n'),
  );

  const { controller } = buildController(cwd, scratchDir, stateDir);
  await controller.onSessionStart(
    { session_id: 'cv-cap-test', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  const d1 = controller.evaluateContextVariation();
  assert.equal(d1.triggered, true);
  assert.equal(d1.reason, 'single_context_myopia');

  const d2 = controller.evaluateContextVariation();
  assert.equal(d2.triggered, true);
  assert.equal(d2.reason, 'single_context_myopia');

  const d3 = controller.evaluateContextVariation();
  assert.equal(d3.triggered, false);
  assert.equal(d3.reason, 'single_context_myopia_advisory_cap_reached');
});

// node --test --test-name-pattern='one representation risk' test/post-005-deepseek-rollback-and-selection.test.mjs
test('one representation risk prompts only for its own missing rollback check', () => {
  for (const [expression, missing] of [
    ['Object.getOwnPropertyDescriptor(value, key)', 'accessor_property_delete_restore'],
    ['isPlainObject(value) ? { ...value } : value', 'embedded_class_instance_isolation'],
    ['persist(oldState)', 'durable_retry_and_noop_flush'],
    ['Object.keys(value)', null],
  ]) {
    const result = analyzeSnapshotRollbackFidelity({
      diffText: [
        '+++ b/src/state.ts',
        '+function snapshot(value) { return ' + expression + '; }',
        '+function restore(value, saved) { Object.assign(value, saved); }',
      ].join('\n'),
    });
    assert.deepEqual(result.missingChecks, missing ? [missing] : [], expression);
  }
});

// node --test --test-name-pattern='independent first-green' test/post-005-deepseek-rollback-and-selection.test.mjs
test('snapshot rollback has an independent first-green note even with other audits disabled', async t => {
  const path = 'src/journal.ts';
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, { [path]: 'export class Journal {}\n' });
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: [
      'test-setup-weakening-audit', 'falsification-contract-audit', 'representation-consumer-sweep',
      'context-variation-falsification', 'convergent-path-agreement',
    ],
  });
  await controller.onSessionStart(
    { session_id: 'journal', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' }, { cwd },
  );
  const content = [
    'export class Journal {',
    '  snapshot(v) { return cloneValue(Object.getOwnPropertyDescriptor(v, "id")); }',
    '  restore(v, s) { Object.assign(v, s); }',
    '}',
  ].join('\n');
  const edit = { toolName: 'write', toolCallId: 'edit', input: { path, content } };
  await controller.onToolCall(edit);
  write(path, content);
  await controller.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });
  for (const toolCallId of ['first', 'second']) {
    const check = { toolName: 'bash', toolCallId, input: { command: 'node --test' } };
    await controller.onToolCall(check);
    const result = await controller.onToolResult({
      ...check, isError: false, exitCode: 0,
      content: [{ type: 'text', text: '✔ rollback (2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    });
    const notes = (result?.content ?? []).map(c => c.text).join('\n');
    assert.equal(notes.includes('snapshot-rollback-fidelity'), toolCallId === 'first');
  }
});

test('Priority 2: snapshot-rollback-fidelity detects representation blind spots, rejects partial entity-only clearance, fires pre-F0 once, and stays silent on non-snapshot controls', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/uow/UnitOfWork.ts': 'export class UnitOfWork { async flush() {} }\n',
    'tests/rollback.test.ts': 'test("placeholder", () => {});\n',
  });

  // Control check: router / policy / serializer code without snapshot-and-restore has 0 triggers
  const controlRes = analyzeSnapshotRollbackFidelity({
    diffText: [
      '+++ b/src/router/PolicyCompiler.ts',
      '+export function compilePolicy(rules: Rule[]) {',
      '+  const copy = Object.keys(rules);',
      '+  return copy.length;',
      '+}',
    ].join('\n'),
  });
  assert.equal(controlRes.triggered, false);
  assert.deepEqual(controlRes.missingChecks, []);

  // Write a snapshot-diff-restore journal exhibiting all 3 structural risks
  write(
    'src/uow/StateJournal.ts',
    [
      'function isPlainObject(v: unknown): v is Record<string, unknown> {',
      '  return typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;',
      '}',
      'function cloneSnapshotValue(v: unknown): unknown {',
      '  if (Array.isArray(v)) return v.map(cloneSnapshotValue);',
      '  if (isPlainObject(v)) return Object.assign({}, v);',
      '  return v;',
      '}',
      'export class StateJournal {',
      '  snapshotEntity(entity: Record<string, unknown>) {',
      '    const out: Record<string, unknown> = {};',
      '    for (const k of Reflect.ownKeys(entity)) {',
      '      const desc = Object.getOwnPropertyDescriptor(entity, k);',
      '      if (desc && "value" in desc) out[String(k)] = cloneSnapshotValue(desc.value);',
      '    }',
      '    return out;',
      '  }',
      '  applyRollback(entity: Record<string, unknown>, oldState: Record<string, unknown>, newState: Record<string, unknown>) {',
      '    for (const k of Object.keys(newState)) {',
      '      if (!(k in oldState)) delete entity[k];',
      '    }',
      '    Object.assign(entity, oldState);',
      '  }',
      '  markCleanAfterFlush() { return "flush"; }',
      '}',
    ].join('\n'),
  );

  // Partial test with `@Entity() class Author` + `author.friend.name = 'Bob'` MUST NOT clear embedded_class_instance_isolation!
  write(
    'tests/rollback.test.ts',
    [
      'class Other {}',
      '@Entity()',
      'class Author {',
      '  name = "Alice";',
      '  friend?: Author;',
      '}',
      'test("basic entity rollback", async () => {',
      '  const a = new Author();',
      '  a.friend = new Author();',
      '  a.friend.name = "Bob";',
      '  await uow.rollback();',
      '  expect(a.name).toBe("Alice");',
      '});',
    ].join('\n'),
  );

  const partial = analyzeSnapshotRollbackFidelity({ cwd });
  assert.equal(partial.triggered, true);
  assert.deepEqual(partial.missingChecks, [
    'accessor_property_delete_restore',
    'embedded_class_instance_isolation',
    'durable_retry_and_noop_flush',
  ]);
  const blockText = formatSnapshotRollbackAuditBlock(partial);
  assert.match(blockText, /\[snapshot-rollback-fidelity\]/);
  assert.match(blockText, /Accessor vs data-descriptor deletion/);
  assert.match(blockText, /Non-plain embedded class aliasing/);
  assert.match(blockText, /Durable retry, join-table & partial-ID fidelity/);

  // End-to-end Pi hook delivery: compile-only `cargo test --no-run` does not consume pre-F0 note; real test run delivers 1 bullet
  const { controller } = buildController(cwd, scratchDir, stateDir);
  await controller.onSessionStart(
    { session_id: 'sr-e2e', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  const editCall = {
    toolName: 'edit',
    toolCallId: 'e-sr',
    input: { path: 'src/uow/UnitOfWork.ts', oldText: 'flush() {}', newText: 'flush() { return true; }' },
  };
  await controller.onToolCall(editCall);
  write('src/uow/UnitOfWork.ts', 'export class UnitOfWork { async flush() { return true; } }\n');
  await controller.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const noRun = { toolName: 'bash', toolCallId: 'b-norun', input: { command: 'cargo test --no-run' } };
  await controller.onToolCall(noRun);
  const noRunOut = await controller.onToolResult({
    ...noRun,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'Finished `test` profile [unoptimized + debuginfo] target(s)\n' }],
  });
  assert.equal(
    (noRunOut?.content ?? []).some((c) => String(c.text ?? '').includes('snapshot-rollback-fidelity')),
    false,
  );

  const greenRun = { toolName: 'bash', toolCallId: 'b-green', input: { command: 'node --test tests/rollback.test.ts' } };
  await controller.onToolCall(greenRun);
  const greenOut = await controller.onToolResult({
    ...greenRun,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ basic entity rollback (2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const greenTexts = (greenOut?.content ?? []).map((c) => String(c.text ?? '')).join('\n');
  assert.match(greenTexts, /snapshot-rollback-fidelity/);
  assert.match(greenTexts, /getter\/accessor-backed property/);

  // Reviewer audit block caps at 2 deliveries
  assert.equal(controller.evaluateSnapshotRollback().triggered, true);
  assert.equal(controller.evaluateSnapshotRollback().triggered, true);
  const thirdSr = controller.evaluateSnapshotRollback();
  assert.equal(thirdSr.triggered, false);
  assert.equal(thirdSr.reason, 'snapshot_rollback_advisory_cap_reached');

  // Adding all 3 representation counterexamples clears `analyzeSnapshotRollbackFidelity` completely
  write(
    'tests/rollback.test.ts',
    [
      'class AuditMetadata {',
      '  constructor(public stamp: string) {}',
      '}',
      '@Entity()',
      'class Author {',
      '  name = "Alice";',
      '  audit = new AuditMetadata("v1");',
      '}',
      'test("restores deleted getter property, isolates non-plain embedded class, and verifies zero-write follow-up flush", async () => {',
      '  const a = new Author();',
      '  let backingFriend: Author | undefined = new Author();',
      '  Object.defineProperty(a, "friend", {',
      '    get() { return backingFriend; },',
      '    configurable: true,',
      '  });',
      '  a.audit.stamp = "mutated-in-place";',
      '  try {',
      '    await em.flush();',
      '  } catch {',
      '    await em.rollback();',
      '  }',
      '  expect((a as any).friend).toBeDefined();',
      '  expect(a.audit.stamp).toBe("v1");',
      '  await em.flush();',
      '  const queries: string[] = [];',
      '  await em.flush();',
      '  expect(queries).toHaveLength(0);',
      '});',
    ].join('\n'),
  );
  const cleared = analyzeSnapshotRollbackFidelity({ cwd });
  assert.equal(cleared.triggered, false);
  assert.deepEqual(cleared.missingChecks, []);
});

test('Priority 3: Rothermel repeated-selection rotation keeps top broad SQLite suites while dedicating tail slots to never-yet-run affected tests matching newly-touched assumptions', (t) => {
  const files = {
    'package.json': JSON.stringify({
      name: 'orm-monorepo',
      private: true,
      workspaces: ['packages/*'],
    }),
    'packages/core/package.json': JSON.stringify({
      name: '@orm/core',
      main: './src/index.ts',
    }),
    'packages/core/src/index.ts': [
      "export { EntityManager } from './EntityManager';",
      "export { UnitOfWork } from './unit-of-work/UnitOfWork';",
    ].join('\n'),
    'packages/core/src/EntityManager.ts': [
      "import { UnitOfWork } from './unit-of-work/UnitOfWork';",
      'export class EntityManager {',
      '  private uow = new UnitOfWork();',
      '  async flush() { return this.uow.commit(); }',
      '  async rollback() { return this.uow.rollback(); }',
      '}',
    ].join('\n'),
    'packages/core/src/unit-of-work/UnitOfWork.ts': [
      'export class UnitOfWork {',
      '  async commit() { return true; }',
      '  async rollback() { return true; }',
      '}',
    ].join('\n'),
    // Broad core SQLite suite + 7 subsystem suites initially selected in Hold 1
    'tests/EntityManager.sqlite.test.ts': "import { EntityManager, UnitOfWork } from '@orm/core';\ntest('broad em', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/uow/UnitOfWork.test.ts': "import { UnitOfWork } from '@orm/core';\ntest('uow', async () => { const u = new UnitOfWork(); await u.rollback(); });\n",
    'tests/transactions/tx-basic.sqlite.test.ts': "import { EntityManager } from '@orm/core';\ntest('tx', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/flush/flush-hooks.sqlite.test.ts': "import { EntityManager } from '@orm/core';\ntest('flush', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/identity/identity-map.test.ts': "import { EntityManager } from '@orm/core';\ntest('idmap', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/cascades/cascade-persist.sqlite.test.ts': "import { EntityManager } from '@orm/core';\ntest('cascade', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/locking/optimistic-lock.sqlite.test.ts': "import { EntityManager } from '@orm/core';\ntest('lock', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/events/lifecycle-events.test.ts': "import { EntityManager } from '@orm/core';\ntest('events', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    // Deeper evicted affected suites in shared `tests/features/` bucket exercising composite identifiers and M:N pivot collections
    'tests/features/basic-relations.sqlite.test.ts': "import { EntityManager } from '@orm/core';\ntest('basic rel', async () => { const em = new EntityManager(); await em.rollback(); });\n",
    'tests/features/composite-identifier.sqlite.test.ts': [
      "import { EntityManager } from '@orm/core';",
      'class CompositeKey { constructor(public a: number, public b?: number) {} }',
      "test('partial composite identifier', async () => { const em = new EntityManager(); const pk = (em as any).__identifier; await em.flush(); expect(CompositeKey).toBeDefined(); });",
    ].join('\n'),
    'tests/features/many-to-many-pivot.sqlite.test.ts': [
      "import { EntityManager } from '@orm/core';",
      'class PivotCollection { getDirtySnapshots() { return []; } }',
      "test('m:n pivot rollback', async () => { const em = new EntityManager(); const c = new PivotCollection(); c.getDirtySnapshots(); await em.flush(); });",
    ].join('\n'),
  };

  const { cwd, write } = makeRepo(t, files);

  // Hold 1 edit: touch basic `rollback()` in `UnitOfWork.ts`
  const hold1Source = [
    'export class UnitOfWork {',
    '  async commit() { return true; }',
    '  async rollback() {',
    '    const restored = true;',
    '    return restored;',
    '  }',
    '}',
  ].join('\n');
  write('packages/core/src/unit-of-work/UnitOfWork.ts', hold1Source);

  const hold1 = explainAffectedJsTestSelection({
    cwd,
    uncheckedJs: ['packages/core/src/unit-of-work/UnitOfWork.ts'],
    allModifiedJs: ['packages/core/src/unit-of-work/UnitOfWork.ts'],
    maxFastResults: 8,
  });
  assert.equal(hold1.selected.length, 8);
  assert.equal(hold1.selected.includes('tests/EntityManager.sqlite.test.ts'), true);
  assert.equal(hold1.selected.includes('tests/features/composite-identifier.sqlite.test.ts'), false);
  assert.equal(hold1.selected.includes('tests/features/many-to-many-pivot.sqlite.test.ts'), false);

  // Builder runs and passes all 8 Hold-1 suites; then edits `UnitOfWork.ts` touching `__identifier`, `CompositeKey`, and `PivotCollection.getDirtySnapshots()`
  const passedAfterHold1 = new Set(hold1.selected);
  const priorHoldContent = new Map([['packages/core/src/unit-of-work/UnitOfWork.ts', hold1Source]]);

  write(
    'packages/core/src/unit-of-work/UnitOfWork.ts',
    [
      'export class UnitOfWork {',
      '  async commit() { return true; }',
      '  async rollback(entity?: any, pivot?: PivotCollection) {',
      '    if (entity && entity.__identifier instanceof CompositeKey) {',
      '      pivot?.getDirtySnapshots();',
      '    }',
      '    return true;',
      '  }',
      '}',
    ].join('\n'),
  );

  const hold2 = explainAffectedJsTestSelection({
    cwd,
    uncheckedJs: ['packages/core/src/unit-of-work/UnitOfWork.ts'],
    allModifiedJs: ['packages/core/src/unit-of-work/UnitOfWork.ts'],
    previouslyPassedTestFiles: passedAfterHold1,
    priorHoldContent,
    maxFastResults: 8,
  });

  // Cap remains strictly 8, top broad `EntityManager.sqlite.test.ts` & `UnitOfWork.test.ts` stay protected,
  // and 2 tail slots rotate onto the never-yet-run composite-key & M:N pivot suites!
  assert.equal(hold2.selected.length, 8);
  assert.equal(hold2.selected.includes('tests/EntityManager.sqlite.test.ts'), true);
  assert.equal(hold2.selected.includes('tests/uow/UnitOfWork.test.ts'), true);
  assert.equal(hold2.selected.includes('tests/features/composite-identifier.sqlite.test.ts'), true);
  assert.equal(hold2.selected.includes('tests/features/many-to-many-pivot.sqlite.test.ts'), true);
});

// node --test --test-name-pattern='Go package recovery' test/post-005-deepseek-rollback-and-selection.test.mjs
test('Go package recovery keeps regressions open when the passing command omits the failing work', () => {
  for (const [failed, rerun] of [
    ['./a -run TestA', './... -count=0'],
    ['./a -run TestA -count=10', './a'],
    ['./a -run TestA', './other -v ./a'],
    ['./a -bench BenchmarkSave', './a'],
    ['./a -run TestA', './... -short=t'],
    ['./a -race -run TestA', './... -race -race=false'],
    ['./a -tags integration -run TestA', './...'],
  ]) {
    const checks = new Map();
    const command = 'go test ' + failed;
    recordTestRun(checks, { command, passed: true });
    recordTestRun(checks, { command, passed: false });
    recordTestRun(checks, { command: 'go test ' + rerun, passed: true });
    assert.equal([...checks.values()][0].failing, true, failed + ' after ' + rerun);
  }
  assert.equal(chainIncludesCheck('go test -count 10 ./a ./b', 'go test ./a -count=10 -run TestA'), true);
});

test('Priority 4 (OPA T216->T229 replay): lossy piped failure does not overwrite unpiped check command, empty grep pipeline cannot certify recovery, unfiltered Go package superset clears, and invalid final review verdict stays refused', async (t) => {
  // 1. Unit checks on `recordTestRun` and `chainIncludesCheck`
  const checks = new Map();
  recordTestRun(
    checks,
    {
      command: 'cd /work && go test ./v1/plugins/bundle -count=1',
      passed: true,
    },
    1,
  );
  recordTestRun(
    checks,
    {
      command: "cd /work && go test ./v1/plugins/bundle -count=1 2>&1 | grep -E '--- FAIL|FAIL' | head -80",
      passed: false,
    },
    2,
  );
  const stored = [...checks.values()][0];
  assert.equal(stored.failing, true);
  // Preserves the unmasked command so `green-checkpoint` never instructs the builder to rerun `| grep`!
  assert.equal(stored.command, 'cd /work && go test ./v1/plugins/bundle -count=1');

  // Empty `| grep` rerun (`passed: null`) leaves the check unresolved
  recordTestRun(
    checks,
    {
      command: "cd /work && go test ./v1/plugins/bundle -count=1 2>&1 | grep -E '--- FAIL|FAIL' | head -80",
      passed: null,
    },
  );
  assert.equal([...checks.values()][0].failing, true);

  // Unfiltered multi-package `go test` and `./...` cover `./v1/plugins/bundle`, while narrower/short/non-race runs do NOT
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test ./v1/bundle ./v1/plugins/bundle ./cmd -count=1',
      'cd /work && go test ./v1/plugins/bundle -count=1',
    ),
    true,
  );
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test ./...',
      'cd /work && go test ./v1/plugins/bundle -count=1',
    ),
    true,
  );
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test ./v1/plugins/bundle -count=1',
      "cd /work && go test ./v1/plugins/bundle -run 'TestBundle' -count=1",
    ),
    true,
  );
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test ./v1/bundle -count=1',
      'cd /work && go test ./v1/plugins/bundle -count=1',
    ),
    false,
  );
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test -short ./v1/bundle ./v1/plugins/bundle -count=1',
      'cd /work && go test ./v1/plugins/bundle -count=1',
    ),
    false,
  );
  assert.equal(
    chainIncludesCheck(
      'cd /work && go test ./v1/bundle ./v1/plugins/bundle -count=1',
      'cd /work && go test -race ./v1/plugins/bundle -count=1',
    ),
    false,
  );

  // 2. End-to-end Pi hook replay of OPA T216 -> T227 -> T228
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'go.mod': 'module example.com/opa\n\ngo 1.22\n',
    'v1/plugins/bundle/plugin.go': 'package bundle\n\nfunc Verify() bool { return true }\n',
    'v1/plugins/bundle/plugin_test.go': 'package bundle\n\nimport "testing"\nfunc TestVerify(t *testing.T) {}\n',
  });

  let reviewVerdict = {
    verdict: 'failed',
    error: 'Missing valid final review verdict',
    findings: [],
  };
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    reviewRunner: async () => reviewVerdict,
  });
  await controller.onSessionStart(
    { session_id: 'opa-t216-replay', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  // Initial passing unpiped package test
  const tPass = { toolName: 'bash', toolCallId: 'opa-1', input: { command: 'go test ./v1/plugins/bundle -count=1' } };
  await controller.onToolCall(tPass);
  await controller.onToolResult({
    ...tPass,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'ok  \texample.com/opa/v1/plugins/bundle\t0.012s\n' }],
  });

  // Edit production file, then run piped `go test ... | grep` that fails (`--- FAIL`)
  const edit = {
    toolName: 'edit',
    toolCallId: 'opa-2',
    input: { path: 'v1/plugins/bundle/plugin.go', oldText: 'return true', newText: 'return false' },
  };
  await controller.onToolCall(edit);
  write('v1/plugins/bundle/plugin.go', 'package bundle\n\nfunc Verify() bool { return false }\n');
  await controller.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const tPipedFail = {
    toolName: 'bash',
    toolCallId: 'opa-3',
    input: { command: "go test ./v1/plugins/bundle -count=1 2>&1 | grep -E '--- FAIL|FAIL' | head -80" },
  };
  await controller.onToolCall(tPipedFail);
  await controller.onToolResult({
    ...tPipedFail,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '--- FAIL: TestVerify (0.00s)\nFAIL\texample.com/opa/v1/plugins/bundle\t0.010s\n' }],
  });

  // Fix code, then run empty `| grep` (`(no output)`): MUST still be refused by green-checkpoint (and cite unpiped command!)
  const fixEdit = {
    toolName: 'edit',
    toolCallId: 'opa-4',
    input: { path: 'v1/plugins/bundle/plugin.go', oldText: 'return false', newText: 'return true // fixed' },
  };
  await controller.onToolCall(fixEdit);
  write('v1/plugins/bundle/plugin.go', 'package bundle\n\nfunc Verify() bool { return true /* fixed */ }\n');
  await controller.onToolResult({ ...fixEdit, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const tEmptyPipe = {
    toolName: 'bash',
    toolCallId: 'opa-5',
    input: { command: "go test ./v1/plugins/bundle -count=1 2>&1 | grep -E '--- FAIL|FAIL' | head -80" },
  };
  await controller.onToolCall(tEmptyPipe);
  await controller.onToolResult({
    ...tEmptyPipe,
    isError: true,
    exitCode: 1,
    content: [{ type: 'text', text: '' }],
  });

  const diff1 = { toolName: 'bash', toolCallId: 'opa-diff1', input: { command: 'git diff' } };
  await controller.onToolCall(diff1);
  await controller.onToolResult({
    ...diff1,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'diff --git a/v1/plugins/bundle/plugin.go b/v1/plugins/bundle/plugin.go\n' }],
  });

  const heldOnEmptyPipe = await controller.onFinishAttempt({ summary: 'Attempt after empty grep' });
  assert.equal(heldOnEmptyPipe.accepted, false);
  assert.equal(heldOnEmptyPipe.ruleIds?.includes('green-checkpoint'), true);
  assert.doesNotMatch(heldOnEmptyPipe.reason ?? '', /grep/);

  // Now run unfiltered multi-package `go test ./v1/bundle ./v1/plugins/bundle -count=1` -> clears `green-checkpoint`!
  const tMultiPkg = {
    toolName: 'bash',
    toolCallId: 'opa-6',
    input: { command: 'go test ./v1/bundle ./v1/plugins/bundle -count=1' },
  };
  await controller.onToolCall(tMultiPkg);
  await controller.onToolResult({
    ...tMultiPkg,
    isError: false,
    exitCode: 0,
    content: [
      {
        type: 'text',
        text: 'ok  \texample.com/opa/v1/bundle\t0.010s\nok  \texample.com/opa/v1/plugins/bundle\t0.014s\n',
      },
    ],
  });

  // Incomplete review (`Missing valid final review verdict`) MUST still be refused (never silently accepted!)
  const heldOnBrokenReview = await controller.onFinishAttempt({ summary: 'Attempt with incomplete review verdict' });
  assert.equal(heldOnBrokenReview.accepted, false);
  assert.equal(heldOnBrokenReview.reviewResult?.verdict, 'failed');

  // Once a fresh revision receives a valid `pass` verdict, finish succeeds cleanly with zero unresolved green-checkpoint gap!
  const finalTouch = {
    toolName: 'edit',
    toolCallId: 'opa-7',
    input: { path: 'v1/plugins/bundle/plugin.go', oldText: '/* fixed */', newText: '/* verified */' },
  };
  await controller.onToolCall(finalTouch);
  write('v1/plugins/bundle/plugin.go', 'package bundle\n\nfunc Verify() bool { return true /* verified */ }\n');
  await controller.onToolResult({ ...finalTouch, isError: false, content: [{ type: 'text', text: 'ok' }] });

  await controller.onToolCall(tMultiPkg);
  await controller.onToolResult({
    ...tMultiPkg,
    isError: false,
    exitCode: 0,
    content: [
      {
        type: 'text',
        text: 'ok  \texample.com/opa/v1/bundle\t0.010s\nok  \texample.com/opa/v1/plugins/bundle\t0.014s\n',
      },
    ],
  });

  const diff2 = { toolName: 'bash', toolCallId: 'opa-diff2', input: { command: 'git diff' } };
  await controller.onToolCall(diff2);
  await controller.onToolResult({
    ...diff2,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'diff --git a/v1/plugins/bundle/plugin.go b/v1/plugins/bundle/plugin.go\n' }],
  });

  reviewVerdict = { verdict: 'pass', findings: [] };
  const accepted = await controller.onFinishAttempt({ summary: 'Verified clean' });
  assert.equal(accepted.accepted, true);
});
