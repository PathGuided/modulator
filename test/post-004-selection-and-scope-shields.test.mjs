import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeRepresentationConsumerSweep,
  buildFindingPeerReaderAnnotations,
  createPiAdapter,
  createPiHookController,
  createProbeRatchet,
  detectUnavailableTestDrivers,
  diffFailingToPassingTestBlocks,
  evaluateRothermelVerifyGate,
  explainAffectedJsTestSelection,
  formatProbeRatchetAuditBlock,
  formatReviewFindingsForBuilder,
  formatSetupWeakeningAndMaskingAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p2p3-004-')));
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

test('Study 11 MikroORM 3-hop workspace replay: explainAffectedJsTestSelection resolves @mikro-orm/core -> sql -> sqlite, extracts enclosing method via backward walk, ranks EntityManager.sqlite.test.ts in top-8, and excludes Mongo/fixtures', (t) => {
  const baseFiles = {
    'package.json': JSON.stringify({ name: '@mikro-orm/root', private: true, workspaces: ['packages/*'] }),
    'packages/core/package.json': JSON.stringify({ name: '@mikro-orm/core', main: './dist/index.js', source: './src/index.ts' }),
    'packages/core/src/index.ts': 'export * from "./EntityManager.js";\nexport * from "./unit-of-work/UnitOfWork.js";\n',
    'packages/core/src/EntityManager.ts': [
      'import { UnitOfWork } from "./unit-of-work/UnitOfWork.js";',
      'export class EntityManager {',
      '  private uow = new UnitOfWork();',
      '  async transactional(cb: () => Promise<void>) { return cb(); }',
      '  async rollback() { return this.uow.rollback(); }',
      '  async flush() { return this.uow.flush(); }',
      '}',
    ].join('\n'),
    'packages/core/src/unit-of-work/UnitOfWork.ts': [
      'export class UnitOfWork {',
      '  private stack: unknown[] = [];',
      '  async flush() {',
      '    return this.stack.length;',
      '  }',
      '  async rollback() {',
      '    const count = this.stack.length;',
      '    // padding lines so git diff -U0 @@ header shows only class UnitOfWork',
      ...Array.from({ length: 18 }, (_, i) => `    const step${i} = ${i}; void step${i};`),
      '    this.stack.length = 0;',
      '    return count;',
      '  }',
      '}',
    ].join('\n'),
    'packages/sql/package.json': JSON.stringify({
      name: '@mikro-orm/sql',
      source: './src/index.ts',
      dependencies: { '@mikro-orm/core': 'workspace:*' },
    }),
    'packages/sql/src/index.ts': 'export * from "@mikro-orm/core";\nexport class SqlEntityManager {}\n',
    'packages/sqlite/package.json': JSON.stringify({
      name: '@mikro-orm/sqlite',
      source: './src/index.ts',
      dependencies: { '@mikro-orm/core': 'workspace:*', '@mikro-orm/sql': 'workspace:*' },
    }),
    'packages/sqlite/src/index.ts': 'export * from "@mikro-orm/sql";\nexport class MikroORM {}\n',
    // Target suites that actually exercise `.rollback()` / `.transactional()` via 3-hop `@mikro-orm/sqlite`
    'tests/features/entity-manager/EntityManager.sqlite.test.ts':
      'import { MikroORM } from "@mikro-orm/sqlite";\ntest("em", async () => { const em = orm.em; await em.rollback(); await em.flush(); });\n',
    'tests/features/transactions/transaction-propagation.sqlite.test.ts':
      'import { MikroORM } from "@mikro-orm/sqlite";\ntest("tx", async () => { await orm.em.transactional(async () => {}); });\n',
    'tests/features/transactions/rollback-pending.sqlite.test.ts':
      'import { MikroORM } from "@mikro-orm/sqlite";\ntest("rb", async () => { await orm.em.rollback(); });\n',
    // External DB daemon suites + CamelCase driver suite + suffixed fixture helper
    'tests/features/entity-manager/EntityManager.mongo.test.ts':
      'import { MikroORM } from "@mikro-orm/core";\ntest("mongo", async () => { await orm.em.rollback(); });\n',
    'tests/features/mongo/MongoClient.test.ts':
      'import { MikroORM } from "@mikro-orm/core";\ntest("mongo client", async () => { await orm.em.rollback(); });\n',
    'tests/fixtures-extensions/pm.js':
      'import { EntityManager } from "../packages/core/src/EntityManager.js";\nconsole.log(EntityManager);\n',
  };

  // Add 40 unrelated `@mikro-orm/sqlite` bystander suites that never touch rollback/transactional/UnitOfWork
  for (let i = 1; i <= 40; i += 1) {
    const pad = String(i).padStart(2, '0');
    baseFiles[`tests/features/schema-${pad}/schema-${pad}.sqlite.test.ts`] =
      'import { MikroORM } from "@mikro-orm/sqlite";\ntest("schema", () => { expect(Boolean(MikroORM)).toBe(true); });\n';
  }

  const { cwd, write } = makeRepo(t, baseFiles);

  // Mid-method edit inside `UnitOfWork.rollback()` + newly created internal `RollbackJournal.ts`
  write(
    'packages/core/src/unit-of-work/RollbackJournal.ts',
    'export class RollbackJournal { restoreSnapshot() { return true; } }\n',
  );
  write(
    'packages/core/src/unit-of-work/UnitOfWork.ts',
    baseFiles['packages/core/src/unit-of-work/UnitOfWork.ts']
      .replace('export class UnitOfWork {', 'import { RollbackJournal } from "./RollbackJournal.js";\nexport class UnitOfWork {')
      .replace('this.stack.length = 0;', 'new RollbackJournal().restoreSnapshot();\n    this.stack.length = 0;'),
  );

  assert.deepEqual(
    detectUnavailableTestDrivers(
      'npx vitest --run tests/transactions.mongo.test.ts',
      'MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017',
    ),
    ['mongo'],
  );

  const diag = explainAffectedJsTestSelection({
    cwd,
    uncheckedJs: [],
    allModifiedJs: [
      'packages/core/src/unit-of-work/RollbackJournal.ts',
      'packages/core/src/unit-of-work/UnitOfWork.ts',
    ],
    verifiedTestFiles: new Set(['tests/features/transactions/transaction-propagation.sqlite.test.ts']),
  });

  assert.ok(diag.modifiedMethods.includes('rollback'), `backward walk must capture enclosing rollback(), got: ${diag.modifiedMethods}`);
  assert.ok(
    diag.selected.includes('tests/features/entity-manager/EntityManager.sqlite.test.ts'),
    `expected EntityManager.sqlite.test.ts in selected top-8, got: ${diag.selected.join(', ')}`,
  );
  assert.ok(
    diag.selected.includes('tests/features/transactions/rollback-pending.sqlite.test.ts'),
    `expected rollback-pending.sqlite.test.ts in selected top-8, got: ${diag.selected.join(', ')}`,
  );
  assert.equal(diag.selected.includes('tests/features/entity-manager/EntityManager.mongo.test.ts'), false, 'external mongo suite must be excluded by default when SQLite suites exist');
  assert.equal(diag.selected.includes('tests/features/mongo/MongoClient.test.ts'), false, 'CamelCase MongoClient suite must be excluded without throwing');
  assert.equal(diag.selected.includes('tests/fixtures-extensions/pm.js'), false, 'suffixed fixture helper must stay excluded');
  assert.equal(diag.selected.some((p) => p.includes('/schema-')), false, 'zero-signal broad-barrel bystanders must be pruned');

  const gateMsg = evaluateRothermelVerifyGate({
    cwd,
    editedSinceCheck: new Set(),
    lastCheckedContent: new Map(),
    allEditedSources: new Set([
      'packages/core/src/unit-of-work/RollbackJournal.ts',
      'packages/core/src/unit-of-work/UnitOfWork.ts',
    ]),
    verifiedTestFiles: new Set(['tests/features/transactions/transaction-propagation.sqlite.test.ts']),
  });
  assert.ok(gateMsg);
  assert.match(gateMsg, /tests\/features\/entity-manager\/EntityManager\.sqlite\.test\.ts/);
});

test('Study 12 OPA 004 replay: Shape 4 single-site guarded-read + EffectiveParsedModules helper and post-review peer-reader expansion surface cmd/deps.go while suppressing ubiquitous helpers', (t) => {
  // 1. Pre-Review-2 OPA 004 state: only `v1/tester/runner.go` migrated via Shape 4 + `EffectiveParsedModules` defined in `v1/bundle/layers.go`
  const preReview2Opa = analyzeRepresentationConsumerSweep({
    diffText: [
      '+++ b/v1/bundle/layers.go',
      '@@ -100,2 +100,6 @@',
      '+func EffectiveParsedModules(bundles map[string]*Bundle) map[string]*Module {',
      '+    return nil',
      '+}',
      '+++ b/v1/tester/runner.go',
      '@@ -498,4 +498,8 @@',
      '+    effectiveBundleModules := r.compiler.ParsedModules()',
      '-    maps.Copy(r.modules, b.ParsedModules(path))',
      '+    for id := range b.ParsedModules(path) {',
      '+        if mod, ok := effectiveBundleModules[id]; ok { r.modules[id] = mod }',
      '+    }',
    ].join('\n'),
    filesOverride: {
      'v1/bundle/bundle.go': 'package bundle\nfunc (b *Bundle) ParsedModules(p string) map[string]*Module { return nil }\n',
      'v1/bundle/layers.go': 'package bundle\nfunc EffectiveParsedModules(bundles map[string]*Bundle) map[string]*Module { return nil }\n',
      'v1/tester/runner.go': [
        'package tester',
        'func (r *Runner) load(b *Bundle, path string) {',
        '    effectiveBundleModules := r.compiler.ParsedModules()',
        '    for id := range b.ParsedModules(path) {',
        '        if mod, ok := effectiveBundleModules[id]; ok { r.modules[id] = mod }',
        '    }',
        '}',
      ].join('\n'),
      'v1/repl/repl.go': 'package repl\nfunc runRepl(b *Bundle) { maps.Copy(mods, b.ParsedModules("b")); compile(mods) }\n',
      'cmd/deps.go': 'package cmd\nfunc runDeps(b *Bundle) { maps.Copy(mods, b.ParsedModules("b")); compile(mods) }\n',
    },
  });
  assert.equal(preReview2Opa.triggered, true);
  assert.deepEqual(
    preReview2Opa.unmigratedConsumers.map((c) => c.path).sort(),
    ['cmd/deps.go', 'v1/repl/repl.go'],
    'single-site Shape 4 + EffectiveParsedModules must catch both repl.go and cmd/deps.go while skipping migrated runner.go',
  );

  // 2. Post-review peer-reader expansion on Review 2 finding (`v1/repl/repl.go` -> `cmd/deps.go`), plus >8 caller ubiquity suppression
  const repoFiles = {
    'v1/bundle/bundle.go': 'package bundle\nfunc (b *Bundle) ParsedModules(p string) map[string]*Module { return nil }\nfunc (b *Bundle) getSettings() int { return 1 }\n',
    'v1/repl/repl.go': [
      'package repl',
      'func compileBundles(b *Bundle) {',
      '    _ = b.getSettings()',
      '    maps.Copy(modules, b.ParsedModules("main"))',
      '}',
    ].join('\n'),
    'cmd/deps.go': [
      'package cmd',
      'func analyzeDeps(b *Bundle) {',
      '    _ = b.getSettings()',
      '    maps.Copy(modules, b.ParsedModules("main"))',
      '}',
    ].join('\n'),
  };
  for (let i = 1; i <= 9; i += 1) {
    repoFiles[`v1/pkg${i}/util.go`] = `package pkg${i}\nfunc u(b *Bundle) int { return b.getSettings() }\n`;
  }
  const { cwd } = makeRepo(t, repoFiles);

  const prompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'opa-review-2',
      verdict: 'needs-fix',
      summary: 'REPL still reads raw bundle modules.',
      findings: [
        {
          severity: 'blocking',
          path: 'v1/repl/repl.go',
          line: 4,
          summary: 'REPL copies raw b.ParsedModules without filtering shadowed layered rules.',
          evidence: 'maps.Copy(modules, b.ParsedModules("main"))',
        },
        {
          severity: 'blocking',
          path: 'v1/repl/repl.go',
          line: 3,
          summary: 'Stale settings read in REPL.',
          evidence: '_ = b.getSettings()',
        },
      ],
    },
    { cwd, siblingAssumptionSweep: true, reproduceBeforeEdit: true },
  );

  assert.match(prompt, /Peer callers of \.ParsedModules\(\) across workspace entrypoints.*cmd\/deps\.go:4/);
  assert.match(prompt, /keep intentional raw\/fallback readers intact/);
  assert.doesNotMatch(prompt, /Peer callers of \.getSettings\(\)/, '>8 repo callers must suppress ubiquitous utility methods');
  assert.match(prompt, /retain a passing positive control on the original caller's observable output/);
});

test('Phase 3A Ember OXC T182->T189 & Jackson T522 replay: pre-reread F0 snapshot surfaces multi-arm constant-rejection gap to Review 1 with 0 builder holds, and normalizes List.of -> singletonList', async (t) => {
  // 1. Unit check on Jackson T522 equivalent-assertion normalization vs real assertion/observer changes
  const { cwd: jCwd, write: jWrite } = makeRepo(t, {
    'src/OutTest.java': [
      'class OutTest {',
      '  @Test void t() {',
      '    assertEquals(List.of("a"), actual);',
      '  }',
      '}',
    ].join('\n'),
  });
  const ratchet = createProbeRatchet();
  ratchet.snapshotBeforeRepair({ cwd: jCwd, changedFiles: ['src/OutTest.java'], reviewRound: 1 });
  jWrite(
    'src/OutTest.java',
    [
      'class OutTest {',
      '  @Test void t() {',
      '    assertEquals(Collections.singletonList("a"), actual);',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    ratchet.evaluate({ cwd: jCwd }).mutatedProbes,
    [],
    'Jackson T522 List.of("a") -> Collections.singletonList("a") must not trigger probe-ratchet',
  );

  // 2. End-to-end Ember OXC T182 -> T189 pre-reread snapshot -> Review 1 `[late-edit-branch-scope-gap]`
  const { cwd, scratchDir, workbenchDir, stateDir, write } = makeRepo(t, {
    'spec.md': '# Oxc Refactor Spec\nPreserve used declaration-level type imports when pruning.\n',
    'crates/oxc_semantic/src/refactor.rs': 'pub fn prune() {}\n',
  });

  // Initial F0 state at T182 (passing refactor planner!)
  const f0Refactor = [
    'pub fn should_keep(decl_type: bool, is_inline_type: bool, prune_type_imports: bool, used: bool) -> bool {',
    '    let keep = if decl_type {',
    '        used',
    '    } else if is_inline_type {',
    '        !prune_type_imports || used',
    '    } else {',
    '        used',
    '    };',
    '    keep',
    '}',
  ].join('\n');
  const f0Test = [
    '#[test]',
    'fn probe_prune() {',
    '    assert_eq!(prune_src("import { a } from \\"m\\";", false), "import { a } from \\"m\\";");',
    '}',
  ].join('\n');
  write('crates/oxc_semantic/src/refactor.rs', f0Refactor);
  write('crates/oxc_semantic/tests/spec_probe.rs', f0Test);

  let review1AuditBlock = '';
  let reviewCount = 0;
  let controllerRef = null;
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => {
      reviewCount += 1;
      review1AuditBlock = formatProbeRatchetAuditBlock(controllerRef.evaluateProbeRatchet(), {
        includeSetupChanges: true,
      });
      return { verdict: 'pass', findings: [] };
    },
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'oxc-t186',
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
    workbenchDir,
    role: 'build',
    mode: 'active',
    getSpecPath: () => join(cwd, 'spec.md'),
    lateSpecRecallThresholds: { minTurnsSinceRead: 5, minEditsSinceRead: 1 },
  });
  controllerRef = controller;

  await controller.onSessionStart(
    { session_id: 'oxc-t186', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );

  // Turn 1: Read spec early
  const rSpec1 = { toolName: 'read', toolCallId: 'r1', input: { path: 'spec.md' } };
  await controller.onToolCall(rSpec1);
  await controller.onToolResult({ ...rSpec1, isError: false, content: [{ type: 'text', text: '# Oxc Refactor Spec\n' }] });

  // Advance turns + edit + pass cargo test so `sprinter-closeout-spec-recall` arms at T20
  const eInit = {
    toolName: 'edit',
    toolCallId: 'e0',
    input: { path: 'crates/oxc_semantic/src/refactor.rs', oldText: 'pub fn prune() {}', newText: f0Refactor },
  };
  await controller.onToolCall(eInit);
  await controller.onToolResult({ ...eInit, isError: false, content: [{ type: 'text', text: 'ok' }] });

  for (let i = 0; i < 20; i += 1) {
    controller.onTurnStart({ turnIndex: i + 2 });
  }
  const cargoRun = { toolName: 'bash', toolCallId: 'b1', input: { command: 'cargo test --test spec_probe' } };
  await controller.onToolCall(cargoRun);
  await controller.onToolResult({
    ...cargoRun,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'running 1 test\ntest probe_prune ... ok\ntest result: ok. 1 passed; 0 failed;\n' }],
  });
  const diffRun = { toolName: 'bash', toolCallId: 'b2', input: { command: 'git diff' } };
  await controller.onToolCall(diffRun);
  await controller.onToolResult({ ...diffRun, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff --git a/crates/oxc_semantic/src/refactor.rs\n' }] });

  // T182: First finish attempt holds on `sprinter-closeout-spec-recall` AND snapshots F0!
  const t182 = await controller.onFinishAttempt({ summary: 'F0 ready' });
  assert.equal(t182.accepted, false);
  assert.equal(t182.hold, 'spec_recall');
  assert.equal(reviewCount, 0);

  // T183-187: Re-read spec, then widen edit across BOTH `if decl_type` (`used -> false`) and `else if is_inline_type`, while adding only 1 inline assertion!
  await controller.onToolCall(rSpec1);
  await controller.onToolResult({ ...rSpec1, isError: false, content: [{ type: 'text', text: '# Oxc Refactor Spec\n' }] });

  const t186Refactor = f0Refactor
    .replace('    let keep = if decl_type {\n        used', '    let keep = if decl_type {\n        false')
    .replace('!prune_type_imports || used', '!prune_type_imports');
  const eT186 = {
    toolName: 'edit',
    toolCallId: 'e186',
    input: { path: 'crates/oxc_semantic/src/refactor.rs', oldText: f0Refactor, newText: t186Refactor },
  };
  await controller.onToolCall(eT186);
  write('crates/oxc_semantic/src/refactor.rs', t186Refactor);
  await controller.onToolResult({ ...eT186, isError: false, content: [{ type: 'text', text: 'ok' }] });

  write(
    'crates/oxc_semantic/tests/spec_probe.rs',
    [
      '#[test]',
      'fn probe_prune() {',
      '    assert_eq!(prune_src("import { a } from \\"m\\";", false), "import { a } from \\"m\\";");',
      '    assert_eq!(prune_src("import { type A, used } from \\"m\\";", true), "import { used } from \\"m\\";");',
      '}',
    ].join('\n'),
  );
  await controller.onToolCall(cargoRun);
  await controller.onToolResult({
    ...cargoRun,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'running 1 test\ntest probe_prune ... ok\ntest result: ok. 1 passed; 0 failed;\n' }],
  });
  await controller.onToolCall(diffRun);
  await controller.onToolResult({ ...diffRun, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff --git a/crates/oxc_semantic/src/refactor.rs\n' }] });

  // T189: Finish proceeds straight into Review 1 (0 extra builder holds!) and Review 1 receives `[late-edit-branch-scope-gap]`!
  const t189 = await controller.onFinishAttempt({ summary: 'Updated inline specifiers after reread' });
  assert.equal(t189.accepted, true);
  assert.equal(reviewCount, 1);
  assert.match(review1AuditBlock, /\[late-edit-branch-scope-gap\]/);
  assert.match(review1AuditBlock, /crates\/oxc_semantic\/src\/refactor\.rs/);
  assert.match(review1AuditBlock, /if decl_type/);

  // 3. Negative controls: adding a 2nd assertion covering the sibling branch clears `[late-edit-branch-scope-gap]`
  write(
    'crates/oxc_semantic/tests/spec_probe.rs',
    [
      '#[test]',
      'fn probe_prune() {',
      '    assert_eq!(prune_src("import { a } from \\"m\\";", false), "import { a } from \\"m\\";");',
      '    assert_eq!(prune_src("import { type A, used } from \\"m\\";", true), "import { used } from \\"m\\";");',
      '    assert_eq!(prune_src("import type { UsedDecl } from \\"m\\";", true), "import type { UsedDecl } from \\"m\\";");',
      '}',
    ].join('\n'),
  );
  assert.equal(
    formatProbeRatchetAuditBlock(controller.evaluateProbeRatchet(), { includeSetupChanges: true }),
    '',
    'matching assertion coverage for both modified conditional arms must suppress late-edit-branch-scope-gap',
  );
});

test('Phase 3B DeepSeek Conan T207->T208 replay: diffFailingToPassingTestBlocks flags zero-prod-edit observer switches while ignoring variable renames and added assertions', () => {
  const failingT207 = [
    'def test_cpp_info_whole_package_with_real_named_component():',
    '    c = TestClient()',
    '    c.save({"app/conanfile.py": "pkg"})',
    '    content = c.load("app/liba-Target-release.cmake")',
    '    assert "zlib-ng::zlib-ng" in content',
    '    assert "zlib-ng::extra" in content',
  ].join('\n');

  // T208: leaves `content = c.load("app/...")` unasserted for `extra` and switches to `dep_content = c.load("zlib-ng-Target-release.cmake")`!
  const passingT208 = [
    'def test_cpp_info_whole_package_with_real_named_component():',
    '    c = TestClient()',
    '    c.save({"app/conanfile.py": "pkg"})',
    '    content = c.load("app/liba-Target-release.cmake")',
    '    dep_content = c.load("zlib-ng-Target-release.cmake")',
    '    assert "zlib-ng::zlib-ng" in dep_content',
    '    assert "zlib-ng::extra" in dep_content',
  ].join('\n');

  const findings = diffFailingToPassingTestBlocks({
    failingTestFiles: [{ path: 'test/integration/graph/test_local_names_test.py', text: failingT207 }],
    passingTestFiles: [{ path: 'test/integration/graph/test_local_names_test.py', text: passingT208 }],
    prodChanged: false,
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'observer_target_switched');

  const block = formatSetupWeakeningAndMaskingAuditBlock({ weakenedTests: findings, hasMaskingRisk: false });
  assert.match(block, /\[test-observer-switched\]/);
  assert.match(block, /var:content/);
  assert.match(block, /var:dep_content/);

  // Benign variable rename keeping the exact same consumer file path must produce 0 findings!
  const benignRename = [
    'def test_cpp_info_whole_package_with_real_named_component():',
    '    c = TestClient()',
    '    c.save({"app/conanfile.py": "pkg"})',
    '    consumer_cmake = c.load("app/liba-Target-release.cmake")',
    '    assert "zlib-ng::zlib-ng" in consumer_cmake',
    '    assert "zlib-ng::extra" in consumer_cmake',
  ].join('\n');
  assert.deepEqual(
    diffFailingToPassingTestBlocks({
      failingTestFiles: [{ path: 'test/integration/graph/test_local_names_test.py', text: failingT207 }],
      passingTestFiles: [{ path: 'test/integration/graph/test_local_names_test.py', text: benignRename }],
      prodChanged: false,
    }),
    [],
  );
});

// node --test --test-name-pattern='workspace main|local suites|refused driver' test/post-004-selection-and-scope-shields.test.mjs
test('workspace main resolves a non-index source and follows helper imports to the runnable test', (t) => {
  const { cwd } = makeRepo(t, {
    'package.json': JSON.stringify({ workspaces: ['packages/*'] }),
    'packages/cli/package.json': JSON.stringify({ name: '@demo/cli', main: './dist/api.js' }),
    'packages/cli/src/api.ts': 'export const parseArgs = () => [];',
    'tests/helpers-cli/setup.mjs': 'import { parseArgs } from "@demo/cli";',
    'tests/cli.test.mjs': 'import * as setup from "./helpers-cli/setup.mjs";',
  });
  const result = explainAffectedJsTestSelection({ cwd, uncheckedJs: ['packages/cli/src/api.ts'] });
  assert.deepEqual(result.selected, ['tests/cli.test.mjs']);
});

test('local suites take priority over Mongo symbol hits even after local verification', (t) => {
  const files = {
    'src/db.ts': 'export class Database {}',
    'tests/data.mongo.test.ts': 'import { Database } from "../src/db";',
  };
  const local = Array.from({ length: 10 }, (_, i) => 'tests/case' + i + '.sqlite.test.ts');
  for (const path of local) files[path] = 'import * as db from "../src/db";';
  const { cwd } = makeRepo(t, files);
  const opts = { cwd, allModifiedJs: ['src/db.ts'] };
  assert.deepEqual(explainAffectedJsTestSelection(opts).selected, local.slice(0, 8));
  assert.deepEqual(explainAffectedJsTestSelection({ ...opts, verifiedTestFiles: new Set(local) }).selected, []);
});

test('refused driver identification uses failing targets and ignores passing suites', () => {
  assert.deepEqual(detectUnavailableTestDrivers('vitest run data.mongo.test.ts', 'connect ECONNREFUSED'), ['mongo']);
  assert.deepEqual(detectUnavailableTestDrivers(
    'vitest run data.mongo.test.ts data.mysql.test.ts',
    'PASS data.mysql.test.ts\nPASS data.postgresql.test.ts\nFAIL data.mongo.test.ts\nconnect ECONNREFUSED',
  ), ['mongo']);
});

// node --test --test-name-pattern='peer limits' test/post-004-selection-and-scope-shields.test.mjs
test('peer limits count unedited entrypoints and skip internal callers near the finding', (t) => {
  const files = {
    'src/runtime/repl.mjs': 'b.readConfig();\nb.parsedModules();',
    'lib/internal.mjs': 'b.readConfig();',
  };
  for (let i = 0; i < 5; i++) files['src/cli/task' + i + '.mjs'] = 'b.parsedModules();';
  const { cwd, write } = makeRepo(t, files);
  const findings = [{ path: 'src/runtime/repl.mjs', line: 2, summary: 'stale reader' }];
  assert.equal(buildFindingPeerReaderAnnotations(findings, cwd).size, 0);
  write('src/cli/task4.mjs', 'b.parsedModules(); // reviewed edit');
  const peers = buildFindingPeerReaderAnnotations(findings, cwd).get(0);
  assert.match(peers, /parsedModules.*task0.*task1.*task2.*task3/);
  assert.doesNotMatch(peers, /task4|internal/);
});

// node --test --test-name-pattern='probe snapshots|probe comparisons' test/post-004-selection-and-scope-shields.test.mjs
test('probe snapshots retain a single assertion across equivalent Java rewrites', (t) => {
  const file = 'src/OutTest.java';
  const { cwd, write } = makeRepo(t, { [file]: 'assertEquals(List.of("a"), actual);' });
  const ratchet = createProbeRatchet();
  const opts = { cwd, changedFiles: [file] };
  ratchet.snapshotBeforeLateEdit(opts);
  write(file, 'assertEquals(Collections.singletonList("a"), actual);');
  ratchet.snapshotBeforeRepair(opts);
  assert.deepEqual(ratchet.evaluate({ cwd }).mutatedProbes, []);
  write(file, 'assertEquals(Collections.singletonList("b"), actual);');
  assert.equal(ratchet.evaluate({ cwd }).mutatedProbes.length, 1);
});

test('probe comparisons retain strict equality and literal content', (t) => {
  const file = 'test/output.test.js';
  const before = ['assert.strictEqual(actual, 1);', 'assert.equal(value, "a  b");'];
  const { cwd, write } = makeRepo(t, { [file]: before.join('\n') });
  const ratchet = createProbeRatchet();
  ratchet.snapshotBeforeRepair({ cwd, changedFiles: [file] });
  write(file, 'assert.equal(actual, 1);\nassert.equal(value, "a b");');
  assert.deepEqual(ratchet.evaluate({ cwd }).mutatedProbes[0]?.removedAssertions, before);
});
