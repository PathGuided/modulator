import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeHiddenSymbolAndReasonPair,
  analyzeLifecycleAndProvenance,
  analyzePostF0PreservationDelta,
  createPiAdapter,
  createPiHookController,
  formatHiddenSymbolAndReasonPairAuditBlock,
  formatLifecycleAndProvenanceAuditBlock,
  formatPostF0PreservationAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { isGuardEnabled, isGuardId } from '../src/config/builtin-guards.mjs';
import { computePackDigest, DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p011-w9-')));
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
  {
    model = 'openrouter-meta/meta/muse-ember-1.1',
    role = 'build',
    stacks = [],
    detectStacks = false,
    disabledRules = [],
    reviewRunner = null,
    secondLookRunner = null,
    specText = '',
    maxReviewPasses = 4,
  } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    budgets: {
      ...DEFAULT_BUDGETS,
      retries: {
        ...DEFAULT_BUDGETS.retries,
        max_review_passes_per_session: maxReviewPasses,
        max_review_depth: 1,
      },
    },
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks, detectStacks, registry });
  let repairPackDigest = null;
  const uniIdx = discovered.packs.findIndex((item) => item.default_pack && item.layer === 'universal');
  if (uniIdx >= 0 && maxReviewPasses > 2) {
    const loaded = discovered.packs[uniIdx];
    const cloned = structuredClone(loaded.pack);
    const revRule = cloned.rules.find((r) => r.id === 'fresh-self-review');
    if (revRule?.limit) {
      revRule.limit.per_session = maxReviewPasses;
      cloned.digest = computePackDigest(cloned);
      discovered.packs[uniIdx] = { ...loaded, pack: cloned, digest: cloned.digest };
      repairPackDigest = cloned.digest;
    }
  }
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-011-w9-test',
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
    role,
    mode: 'active',
    disabledRules,
    fileRules: fileCheckRules(resolved.activeRules),
    ...(repairPackDigest ? { repairReview: { after: 2, packDigest: repairPackDigest } } : {}),
    getSpecText: () => specText,
    secondLookRunner,
  });
  return { controller, adapter, engine };
}

test('Wave 9 profile-scoped promotions: enables advance-only guards on their empirically validated model profiles and keeps Study 31 unpromoted', () => {
  const deepseek = { model: 'deepseek/deepseek-flash' };
  const ember = { model: 'openrouter-meta/meta/muse-ember-1.1' };

  // Study 29 (#1005): advanced on BOTH DeepSeek (+5/0) and Ember (+4/0)
  assert.equal(isGuardEnabled('lifecycle-and-provenance-audit', deepseek), true);
  assert.equal(isGuardEnabled('lifecycle-and-provenance-audit', ember), true);

  // Study 28 (#1004): advanced on Ember (+4/0), held on DeepSeek (+4/-1) -> sprinter only
  assert.equal(isGuardEnabled('post-f0-preservation-audit', ember), true);
  assert.equal(isGuardEnabled('post-f0-preservation-audit', deepseek), false);

  // Study 30 (#1006): advanced 8/8 on DeepSeek (+4/0), retired on Ember (+2/-2) -> marathoner only
  assert.equal(isGuardEnabled('hidden-symbol-and-reason-pair-audit', deepseek), true);
  assert.equal(isGuardEnabled('hidden-symbol-and-reason-pair-audit', ember), false);

  // Study 31 (#1008): held on both models (+2/0, +1/0) -> intentionally unpromoted
  assert.equal(isGuardId('composite-rollback-and-override-graph-audit'), false);

  // Task-agnostic audit: zero benchmark package/repository names in the 3 promoted modules
  const forbiddenRe =
    /\b(?:caddy|sqlalchemy|opentofu|mikroorm|svelte|jackson|conan|meson|django|rewrite\.Rewrite)\b/i;
  for (const rel of [
    'src/adapters/pi/lifecycle-and-provenance-audit.mjs',
    'src/adapters/pi/post-f0-preservation-audit.mjs',
    'src/adapters/pi/hidden-symbol-and-reason-pair-audit.mjs',
  ]) {
    const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, forbiddenRe, `unexpected benchmark identifier in ${rel}`);
  }
});

test('Study 29 (lifecycle-and-provenance-audit): flags narrow lifecycle switches, unguarded lazy-load checks, and merged provenance / kind overwrites until discriminating tests or structural fixes land', () => {
  // Sub-check A: Narrow concrete type-switch with synthetic zero-field dummy double -> triggers
  const subAHit = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'pkg/router/pipeline.go',
        isTest: false,
        added: [
          'func (p *Pipeline) Provision(ctx Context) error {',
          '  for _, raw := range p.Handlers {',
          '    switch h := raw.(type) {',
          '    case *SubPipeline:',
          '      if err := h.Provision(ctx); err != nil { return err }',
          '    }',
          '  }',
          '  return nil',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'pkg/router/pipeline_test.go',
        isTest: true,
        added: [
          'func TestPipeline(t *testing.T) {',
          '  p := &Pipeline{Handlers: []Handler{&testDummyHandler{}}}',
          '  _ = p.Provision(ctx)',
          '  _ = p.ServeHTTP(w, req)',
          '}',
        ].join('\n'),
      },
    ],
  });
  assert.equal(subAHit.triggered, true);
  assert.deepEqual(subAHit.triggers, ['lifecycle_consumer_vs_synthetic_double']);
  assert.match(formatLifecycleAndProvenanceAuditBlock(subAHit), /lifecycle_consumer_vs_synthetic_double/);

  // Clears when generic Provisioner interface assertion is added:
  const subAFixed = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'pkg/router/pipeline.go',
        isTest: false,
        added: [
          'func (p *Pipeline) Provision(ctx Context) error {',
          '  for _, raw := range p.Handlers {',
          '    if prov, ok := raw.(Provisioner); ok {',
          '      if err := prov.Provision(ctx); err != nil { return err }',
          '    }',
          '  }',
          '  return nil',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subAFixed.triggered, false);

  // Also clears when test exercises standalone setup -> dispatch on a real external stateful handler:
  const subATested = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'pkg/router/pipeline.go',
        isTest: false,
        added: [
          'func (p *Pipeline) Provision(ctx Context) error {',
          '  for _, raw := range p.Handlers {',
          '    switch h := raw.(type) {',
          '    case *SubPipeline:',
          '      if err := h.Provision(ctx); err != nil { return err }',
          '    }',
          '  }',
          '  return nil',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'pkg/router/pipeline_test.go',
        isTest: true,
        added: [
          'func TestPipelineWithStatefulHandler(t *testing.T) {',
          '  p := &Pipeline{Handlers: []Handler{&headers.Transform{Prefix: "/api"}}}',
          '  if err := p.Provision(ctx); err != nil { t.Fatal(err) }',
          '  if err := p.ServeHTTP(w, req); err != nil { t.Fatal(err) }',
          '}',
        ].join('\n'),
      },
    ],
  });
  assert.equal(subATested.triggered, false);

  // Sub-check B: Unguarded _check_lazy_load -> triggers until guarded or paired test added
  const subBHit = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'orm/loader.py',
        isTest: false,
        added: [
          'def load_on_attr(session, state, key):',
          '    _check_lazy_load(session, state, key)',
          '    return fetch_related(session, state, key)',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subBHit.triggered, true);
  assert.deepEqual(subBHit.triggers, ['explicit_refresh_vs_implicit_lazy_load_pair']);

  // Sub-check C (Mode C1 & Mode C2):
  const subC1Hit = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'planner/node.go',
        isTest: false,
        added: [
          'func (n *Node) collectTriggered() {',
          '  for _, derived := range n.triggeredTargets {',
          '    n.forceReplace = append(n.forceReplace, derived)',
          '  }',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subC1Hit.triggered, true);
  assert.equal(subC1Hit.findings[0].mode, 'merged_provenance');

  const subC2Hit = analyzeLifecycleAndProvenance({
    prodFiles: [
      {
        path: 'checker/symbols.go',
        isTest: false,
        added: [
          'func classifyMember(node *MemberNode, rootInEnv bool) SymbolKind {',
          '  kind := SymbolKindMemberField',
          '  if rootInEnv {',
          '    kind = SymbolKindEnvField',
          '  }',
          '  return kind',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subC2Hit.triggered, true);
  assert.equal(subC2Hit.findings[0].mode, 'ancestor_kind_overwrite');
});

test('Study 28 (post-f0-preservation-audit): snapshots F0 baseline on Ember controller before repair and flags cardinality collapse, optionality tightening, and rollback guard removal', async (t) => {
  // 1. Offline patch-delta verification for Sub-checks B & C:
  const subBRes = analyzePostF0PreservationDelta({
    beforePatchText: [
      'diff --git a/lib/validator.ex b/lib/validator.ex',
      '--- a/lib/validator.ex',
      '+++ b/lib/validator.ex',
      '@@ -1,3 +1,4 @@',
      '+  defp check_note(val), do: is_nil(val) or validate_optional_note(val)',
    ].join('\n'),
    patchText: [
      'diff --git a/lib/validator.ex b/lib/validator.ex',
      '--- a/lib/validator.ex',
      '+++ b/lib/validator.ex',
      '@@ -1,3 +1,4 @@',
      '+  defp check_note(val), do: validate_required_note(val)',
    ].join('\n'),
  });
  assert.equal(subBRes.triggered, true);
  assert.deepEqual(subBRes.triggers, ['validator_optionality_tightening_after_f0']);

  const subCRes = analyzePostF0PreservationDelta({
    beforePatchText: [
      'diff --git a/src/unit-of-work.ts b/src/unit-of-work.ts',
      '--- a/src/unit-of-work.ts',
      '+++ b/src/unit-of-work.ts',
      '@@ -1,8 +1,9 @@',
      '+  private restoreBaseline(entity: any, snap: Map<string, any>) {',
      '+    for (const [k, oldVal] of snap.entries()) {',
      '+      const newVal = entity[k];',
      '+      if (valuesEqual(oldVal, newVal)) continue;',
      '+      this.baseline.set(k, oldVal);',
      '+    }',
      '+  }',
    ].join('\n'),
    patchText: [
      'diff --git a/src/unit-of-work.ts b/src/unit-of-work.ts',
      '--- a/src/unit-of-work.ts',
      '+++ b/src/unit-of-work.ts',
      '@@ -1,7 +1,7 @@',
      '+  private restoreBaseline(entity: any, snap: Map<string, any>) {',
      '+    for (const [k, oldVal] of snap.entries()) {',
      '+      this.baseline.set(k, oldVal);',
      '+    }',
      '+  }',
    ].join('\n'),
  });
  assert.equal(subCRes.triggered, true);
  assert.deepEqual(subCRes.triggers, ['rollback_or_baseline_guard_removal_after_f0']);

  // 2. Live Ember createPiHookController lifecycle: F0 clean -> Review 1 needs-fix -> repair collapses loop to singleWinner -> green test & Review 2 surface preservation audit
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'package.json': JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node --test' } }),
    'src/checker.js': 'export function collectViolations() { return []; }\n',
    'test/checker.test.js': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { collectViolations } from "../src/checker.js";\ntest("one", () => assert.equal(collectViolations([{ bad: true }]).length, 1));\n',
  });

  let reviewCalls = 0;
  let review2Block = '';
  let ctrlRef = null;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'openrouter-meta/meta/muse-ember-1.1',
    disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
    reviewRunner: async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        // Before any post-F0 edit, preservation block must be empty:
        assert.equal(formatPostF0PreservationAuditBlock(ctrlRef.evaluatePostF0Preservation()), '');
        return {
          verdict: 'needs-fix',
          summary: 'Check trigger ordering',
          findings: [
            {
              severity: 'blocking',
              path: 'src/checker.js',
              line: 2,
              summary: 'Check duplicate reporting on single root.',
              evidence: 'const hitsByNode = new Map();',
            },
          ],
        };
      }
      review2Block = formatPostF0PreservationAuditBlock(ctrlRef.evaluatePostF0Preservation());
      return { verdict: 'pass', summary: 'All clear', findings: [] };
    },
  });
  ctrlRef = controller;

  await controller.onSessionStart({ model: { provider: 'openrouter-meta', id: 'meta/muse-ember-1.1' } }, { cwd });

  // F0 implementation accumulates per-root violations in a Map + loop:
  const f0Code = [
    'export function collectViolations(nodes) {',
    '  const hitsByNode = new Map();',
    '  for (const n of nodes) {',
    '    if (n.bad) hitsByNode.set(n, { node: n });',
    '  }',
    '  const diagnostics = [];',
    '  for (const [, v] of hitsByNode) {',
    '    diagnostics.push(v);',
    '  }',
    '  return diagnostics;',
    '}',
    '',
  ].join('\n');
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'src/checker.js' } });
  write('src/checker.js', f0Code);
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/checker.js' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  // Review 1 returns needs-fix and snapshots the F0 baseline:
  const r1 = await controller.onFinishAttempt({ summary: 'Initial implementation' }, { cwd });
  assert.equal(r1.accepted, false);
  assert.equal(controller.getState().postF0Preservation.hasBaseline, true);

  // Repair over-narrows F0 Map+loop into a single scalar `firstTrigger`:
  const collapsedCode = [
    'export function collectViolations(nodes) {',
    '  let firstTrigger = null;',
    '  for (const n of nodes) {',
    '    if (n.bad && !firstTrigger) firstTrigger = { node: n };',
    '  }',
    '  return firstTrigger ? [firstTrigger] : [];',
    '}',
    '',
  ].join('\n');
  await controller.onToolCall({ toolCallId: 'e2', toolName: 'edit', input: { path: 'src/checker.js' } });
  write('src/checker.js', collapsedCode);
  await controller.onToolResult({
    toolCallId: 'e2',
    toolName: 'edit',
    input: { path: 'src/checker.js' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  // Running a green test in repair emits the 1-bullet post-F0 cardinality collapse note:
  await controller.onToolCall({ toolCallId: 'b1', toolName: 'bash', input: { command: 'node --test test/checker.test.js' } });
  const testRes = await controller.onToolResult({
    toolCallId: 'b1',
    toolName: 'bash',
    input: { command: 'node --test test/checker.test.js' },
    content: [{ type: 'text', text: '✔ one (0.4ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    exitCode: 0,
    isError: false,
  });
  const combinedText = (testRes?.content ?? []).map((c) => c.text ?? '').join('\n');
  assert.match(combinedText, /\[post-f0-preservation-audit:cardinality_collapse_after_f0\]/);

  // Review 2 also receives the preservation audit block when unresolved:
  const r2 = await controller.onFinishAttempt(
    {
      summary: 'Fixed trigger check',
      fixed_findings: [1],
    },
    { cwd },
  );
  assert.equal(r2.accepted, true);
  assert.match(review2Block, /cardinality_collapse_after_f0/);
});

test('Study 28 detects an F0 validator reverted to its original form after a second look', async t => {
  const path = 'src/validator.js';
  const required = 'export function check(v) { return requiredString(v); }\n';
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, { [path]: required });
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
    secondLookRunner: async () => ({ model: 'mock/extra', message: 'Check the validator.' }),
  });
  await controller.onSessionStart({ model: { provider: 'openrouter-meta', id: 'meta/muse-ember-1.1' } }, { cwd });
  write(path, 'export function check(v) { return v === undefined || optionalString(v); }\n');
  const held = await controller.onFinishAttempt({ summary: 'Allow omitted values' }, { cwd });
  assert.equal(held.reviewResult?.verdict, 'pass');
  assert.equal(held.secondLook?.model, 'mock/extra');
  assert.equal(controller.getState().postF0Preservation.hasBaseline, true);
  assert.equal(controller.evaluatePostF0Preservation().triggered, false);

  write(path, required);
  assert.deepEqual(controller.evaluatePostF0Preservation().triggers, ['validator_optionality_tightening_after_f0']);
});

test('Study 28 (post-f0-preservation-audit pre-recall snapshot): snapshots pre-recall baseline on sprinter-closeout-spec-recall hold (reviewRound = 0) and catches post-recall optionality tightening before and during Review 1', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'package.json': JSON.stringify({ name: 'demo-recall', type: 'module', scripts: { test: 'node --test' } }),
    'spec.md': '# Spec\nField `note` is optional on summary records.\n',
    'src/validator.js': 'export function checkNote(v) { return true; }\n',
    'test/validator.test.js':
      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { checkNote } from "../src/validator.js";\ntest("valid", () => assert.equal(checkNote("ok"), true));\n',
  });

  let review1Block = '';
  let ctrlRef = null;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'openrouter-meta/meta/muse-ember-1.1',
    disabledRules: ['rothermel-verify', 'reconstructed-verification-evidence'],
    reviewRunner: async () => {
      review1Block = formatPostF0PreservationAuditBlock(ctrlRef.evaluatePostF0Preservation());
      return { verdict: 'pass', summary: 'Checked', findings: [] };
    },
  });
  ctrlRef = controller;

  await controller.onSessionStart({ model: { provider: 'openrouter-meta', id: 'meta/muse-ember-1.1' } }, { cwd });
  await controller.onTurnStart({ turnIndex: 1 }, { cwd });

  // Turn 1: Read spec.md and implement optional-allowing F0 validator:
  await controller.onToolCall({ toolCallId: 'r1', toolName: 'read', input: { path: 'spec.md' } });
  await controller.onToolResult({
    toolCallId: 'r1',
    toolName: 'read',
    input: { path: 'spec.md' },
    content: [{ type: 'text', text: '# Spec\nField `note` is optional on summary records.\n' }],
    isError: false,
  });

  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'src/validator.js' } });
  write(
    'src/validator.js',
    'export function checkNote(val) {\n  return val === undefined || optionalString(val);\n}\n',
  );
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/validator.js' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  // Advance to turn 20 without re-reading spec.md -> sprinter-closeout-spec-recall holds & snapshots pre-recall baseline:
  for (let turnIdx = 2; turnIdx <= 20; turnIdx += 1) {
    await controller.onTurnStart({ turnIndex: turnIdx }, { cwd });
  }
  const recallHold = await controller.onFinishAttempt({ summary: 'Ready for review' }, { cwd });
  assert.equal(recallHold.accepted, false);
  assert.equal(recallHold.hold, 'spec_recall');
  assert.equal(controller.getState().postF0Preservation.hasBaseline, true);

  // Builder re-reads spec.md, over-tightens optional branch to required, and runs green test (still reviewRound === 0):
  await controller.onToolCall({ toolCallId: 'r2', toolName: 'read', input: { path: 'spec.md' } });
  await controller.onToolResult({
    toolCallId: 'r2',
    toolName: 'read',
    input: { path: 'spec.md' },
    content: [{ type: 'text', text: '# Spec\nField `note` is optional on summary records.\n' }],
    isError: false,
  });
  await controller.onToolCall({ toolCallId: 'e2', toolName: 'edit', input: { path: 'src/validator.js' } });
  write(
    'src/validator.js',
    'export function checkNote(val) {\n  if (typeof val !== "string" || !val.trim()) throw new Error("note is required");\n  return true;\n}\n',
  );
  await controller.onToolResult({
    toolCallId: 'e2',
    toolName: 'edit',
    input: { path: 'src/validator.js' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  await controller.onToolCall({ toolCallId: 'b1', toolName: 'bash', input: { command: 'node --test test/validator.test.js' } });
  const greenRes = await controller.onToolResult({
    toolCallId: 'b1',
    toolName: 'bash',
    input: { command: 'node --test test/validator.test.js' },
    content: [{ type: 'text', text: '✔ valid (0.3ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
    exitCode: 0,
    isError: false,
  });
  const greenNotes = (greenRes?.content ?? []).map((c) => c.text ?? '').join('\n');
  assert.match(greenNotes, /\[post-f0-preservation-audit:validator_optionality_tightening_after_f0\]/);

  // Review 1 itself receives the pre-recall -> post-recall preservation block:
  const finishRes = await controller.onFinishAttempt({ summary: 'Ready after recall' }, { cwd });
  assert.equal(finishRes.accepted, true);
  assert.match(review1Block, /validator_optionality_tightening_after_f0/);
});

test('Study 30 (hidden-symbol-and-reason-pair-audit): detects shared stub-symbol collisions, option-length fallback diagnostic reasons, and allow/deny polarity & manifest validation gaps', () => {
  // Sub-check A: Synthetic stub alias added to shared rules index
  const subA = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [
      {
        path: 'compile/index.go',
        isTest: false,
        added: [
          'func indexModule(mod *Module, rules map[string]*Rule) {',
          '  hiddenStubAlias := buildStubBaseName(mod)',
          '  rules[hiddenStubAlias] = mod.stubRule',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subA.triggered, true);
  assert.deepEqual(subA.triggers, ['internal_stub_symbol_visibility_collision_pair']);

  // Sub-check B: Option-length ternary overwriting baseline diagnostic reason
  const subB = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [
      {
        path: 'compiler/reasons.js',
        isTest: false,
        added: [
          'export function classifyReason(expr, trustedHelpers) {',
          '  return trustedHelpers.length > 0 ? "untrusted_helper_expr" : "disallowed_dynamic_expr";',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'test/reasons.test.js',
        isTest: true,
        added: [
          'test("only tests untrusted with configured list", () => {',
          '  const opts = ["fmt"];',
          '  assert.equal(classifyReason("bad()", opts), "untrusted_helper_expr");',
          '});',
        ].join('\n'),
      },
    ],
  });
  assert.equal(subB.triggered, true);
  assert.deepEqual(subB.triggers, ['option_conditioned_diagnostic_reason_pair']);
  assert.match(formatHiddenSymbolAndReasonPairAuditBlock(subB), /option_conditioned_diagnostic_reason_pair/);

  // Clears when a single configured-list test asserts BOTH reasons side by side:
  const subBCleared = analyzeHiddenSymbolAndReasonPair({
    prodFiles: subB.findings.length
      ? [
          {
            path: 'compiler/reasons.js',
            isTest: false,
            added:
              'export function classifyReason(expr, trustedHelpers) {\n  return trustedHelpers.length > 0 ? "untrusted_helper_expr" : "disallowed_dynamic_expr";\n}',
          },
        ]
      : [],
    testFiles: [
      {
        path: 'test/reasons.test.js',
        isTest: true,
        added: [
          'test("asserts both specialized and baseline reasons when list is configured", () => {',
          '  const opts = ["fmt"];',
          '  assert.equal(classifyReason("badCall()", opts), "untrusted_helper_expr");',
          '  assert.equal(classifyReason("plainVar", opts), "disallowed_dynamic_expr");',
          '});',
        ].join('\n'),
      },
    ],
  });
  assert.equal(subBCleared.triggered, false);

  // Sub-check C1: Shared validate_rules(rules, kind) allowing respect_public_api on deny
  const subC1 = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [
      {
        path: 'lib/boundary/config.ex',
        isTest: false,
        added: [
          'defp validate_rules(rules, kind) do',
          '  allowed = [:target, :respect_public_api]',
          '  check_keys(rules, allowed, kind)',
          'end',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(subC1.triggered, true);
  assert.equal(subC1.findings[0].mode, 'clause_polarity_asymmetry');

  // Sub-check C2: Strict manifest reader without real compiler fixture test
  const subC2 = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [
      {
        path: 'lib/compiler/manifest.ex',
        isTest: false,
        added: [
          'def verify(path) do',
          '  read_manifest_checked(path)',
          'end',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'test/manifest_test.exs',
        isTest: true,
        added: 'test "synthetic" do assert {:ok, _} = verify(hand_built_fixture()) end\n',
      },
    ],
  });
  assert.equal(subC2.triggered, true);
  assert.equal(subC2.findings[0].mode, 'real_manifest_artifact');
});
