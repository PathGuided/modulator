import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeContainerGateAndInheritanceInvalidation,
  analyzePartialLoadWriteSet,
  createPiAdapter,
  createPiHookController,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-w7b-')));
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

function buildController(cwd, scratchDir, stateDir, { model = 'deepseek/deepseek-flash', disabledRules = [] } = {}) {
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
    model,
    sessionId: 'w7b-test',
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
  return { controller };
}

test('a ready slot can return before the fallback gate without hiding a second blocked lookup', () => {
  const readyFirst = `def lookup(group, slot):
    if slot.value_ready:
        return slot.value
    if not group.group_resolved:
        return UNRESOLVED
    return fallback(group, slot)`;
  const blocked = `def lookup_other(group, slot):
    if not group.group_resolved:
        return UNRESOLVED
    if slot.value_ready:
        return slot.value`;
  const analyze = (added) => analyzeContainerGateAndInheritanceInvalidation({
    prodFiles: [{ path: 'resolver.py', added }],
    testFiles: [],
  });
  assert.equal(analyze(readyFirst).triggered, false);
  assert.deepEqual(analyze(`${readyFirst}\n${blocked}`).triggers, ['container_gate_over_element_readiness']);
});

test('quoted test titles cannot establish coverage for a blocked slot lookup', () => {
  const prodFiles = [{
    path: 'resolver.js',
    added: 'if (!group.groupResolved) return UNRESOLVED; if (slot.valueReady) return slot.value;',
  }];
  for (const title of ["'interleaved ping pong both orders and self cycle'", '"ping_pong_both_orders_self_cycle"']) {
    const testFiles = [{ path: 'resolver.test.js', added: `test(${title}, () => {\n  expect(1).toBe(1);\n});` }];
    assert.deepEqual(analyzeContainerGateAndInheritanceInvalidation({ prodFiles, testFiles }).triggers,
      ['container_gate_over_element_readiness'], title);
  }
});

test('Wave 7B Study 22 (container-inheritance-audit): enabled for both profiles, catches container-wide readiness gates and missing MRO base-class invalidation edges, clears on passing designs/tests, and ignores out-of-checkout symlinks', async (t) => {
  assert.equal(isGuardEnabled('container-inheritance-audit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('container-inheritance-audit', { model: 'meta/muse-ember-1.1' }), true);

  const { root, cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'resolver/groups.py': 'def lookup():\n    return None\n',
    'resolver/server/deps.py': 'def register_deps(info):\n    pass\n',
  });

  // External symlink inside repo must be ignored safely
  const outsideFile = join(root, 'outside.py');
  writeFileSync(outsideFile, 'if not info.group_resolved: return UNRESOLVED\nslot.value_ready = True\n', 'utf8');
  symlinkSync(outsideFile, join(cwd, 'resolver/escaped_link.py'));
  assert.equal(analyzeContainerGateAndInheritanceInvalidation({ cwd }).triggered, false);
  rmSync(join(cwd, 'resolver/escaped_link.py'));

  // 1. Sub-check A + Sub-check B both fire on container-wide gating + MRO hook lookup without base invalidation edges
  write(
    'resolver/groups.py',
    [
      'UNRESOLVED = object()',
      'def lookup_slot(container, slot):',
      '    if not container.group_resolved:',
      '        return UNRESOLVED',
      '    if slot.value_ready:',
      '        return slot.value',
      '    return UNRESOLVED',
      'def find_hook(info):',
      '    for base in info.mro[1:]:',
      '        fn = base.names.get("compute_default")',
      '        if fn is not None:',
      '            return fn',
      '    return None',
    ].join('\n'),
  );
  write(
    'resolver/server/deps.py',
    [
      'def register_deps(info, add_dependency):',
      '    add_dependency(info.fullname, "direct")',
    ].join('\n'),
  );

  const flagged = analyzeContainerGateAndInheritanceInvalidation({ cwd });
  assert.equal(flagged.triggered, true);
  assert.deepEqual(flagged.triggers, [
    'container_gate_over_element_readiness',
    'mro_hook_without_base_invalidation_test',
  ]);

  // 2. Adding base-class MRO invalidation edges in `deps.py` clears Sub-check B, leaving only Sub-check A
  write(
    'resolver/server/deps.py',
    [
      'def register_deps(info, add_dependency):',
      '    for base in info.mro[1:]:',
      '        add_dependency(base.fullname, info.fullname)',
    ].join('\n'),
  );
  const subAOnly = analyzeContainerGateAndInheritanceInvalidation({ cwd });
  assert.equal(subAOnly.triggered, true);
  assert.deepEqual(subAOnly.triggers, ['container_gate_over_element_readiness']);

  // 3. Adding an untracked ping-pong both-orders + element self-cycle test clears Sub-check A too!
  write(
    'tests/test_cyclic_ping_pong.py',
    [
      'def test_interleaved_ping_pong_both_orders_and_self_cycle():',
      '    order1 = resolve_mutual_import(order_a_first=True)',
      '    order2 = resolve_mutual_import(order_b_first=True)',
      '    assert order1 == order2',
      '    self_cycle = resolve_member_cycle()',
      '    assert self_cycle is None',
    ].join('\n'),
  );
  assert.equal(analyzeContainerGateAndInheritanceInvalidation({ cwd }).triggered, false);

  // 4. Standalone first-green delivery & reviewer audit 2-delivery cap
  rmSync(join(cwd, 'tests/test_cyclic_ping_pong.py'));
  const disableOthers = [
    'test-setup-weakening-audit',
    'falsification-contract-audit',
    'representation-consumer-sweep',
    'context-variation-falsification',
    'convergent-path-agreement',
    'snapshot-rollback-fidelity',
    'evaluator-registration-parity',
    'recursion-cutoff-audit',
    'expected-output-format-validity',
    'sibling-continuation-audit',
    'partial-load-write-set-audit',
  ];
  const { controller } = buildController(cwd, scratchDir, stateDir, { disabledRules: disableOthers });
  await controller.onSessionStart(
    { session_id: 'ci-e2e', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );
  const wCall = {
    toolName: 'write',
    toolCallId: 'ci-w1',
    input: { path: 'resolver/groups.py', content: 'UNRESOLVED = object()\ndef lookup_slot(container, slot):\n    if not container.group_resolved:\n        return UNRESOLVED\n    if slot.value_ready:\n        return slot.value\n    return UNRESOLVED\n' },
  };
  await controller.onToolCall(wCall);
  write('resolver/groups.py', wCall.input.content);
  await controller.onToolResult({ ...wCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const tCall = { toolName: 'bash', toolCallId: 'ci-t1', input: { command: 'pytest -q' } };
  await controller.onToolCall(tCall);
  const tRes = await controller.onToolResult({
    ...tCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '2 passed in 0.05s\n' }],
  });
  const note = (tRes?.content ?? []).map((c) => c.text).join('\n');
  assert.match(note, /container-inheritance-audit/);

  assert.equal(controller.evaluateContainerInheritance().triggered, true);
  assert.equal(controller.evaluateContainerInheritance().triggered, true);
  assert.equal(controller.evaluateContainerInheritance().triggered, false);
});

test('Wave 7B Study 23 (partial-load-write-set-audit): scoped to marathoner, catches wholesale rollback baseline restores alongside partial-load sets, rejects split-record / count-only / missing-positive-edit tests, and clears on ordered same-record payload assertions', (t) => {
  assert.equal(isGuardEnabled('partial-load-write-set-audit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('partial-load-write-set-audit', { model: 'meta/muse-ember-1.1' }), false);

  const { cwd, write } = makeRepo(t, {
    'src/uow/RollbackJournal.ts': 'export class RollbackJournal {}\n',
  });

  // Wholesale overwrite of `__originalEntityData` while tracking `__loadedProperties`
  write(
    'src/uow/RollbackJournal.ts',
    [
      'export class RollbackJournal {',
      '  snapshot(entity: any) {',
      '    return {',
      '      originalData: structuredClone(entity.__originalEntityData),',
      '      loaded: new Set(entity.__loadedProperties),',
      '    };',
      '  }',
      '  rollbackEntity(entity: any, snap: any) {',
      '    entity.__originalEntityData = structuredClone(snap.originalData);',
      '  }',
      '}',
    ].join('\n'),
  );

  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, true);

  // Negative case 1: split-record load (`bookA` mutated, `bookB` loaded, statement count checked) -> stays flagged!
  write(
    'tests/rollback.sqlite.test.ts',
    [
      "test('reading data inside transaction does not create pending writes', async () => {",
      "  bookA.title = 'Updated';",
      '  await em.flush();',
      "  await em.populate(bookB, ['blurb']);",
      '  await em.rollback();',
      '  const res1 = await em.flush();',
      '  expect(res1).toHaveLength(1);',
      '});',
    ].join('\n'),
  );
  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, true);

  // Negative case 2: same-record load + exclusion check WITHOUT the post-rollback positive edit control -> stays flagged!
  write(
    'tests/rollback.sqlite.test.ts',
    [
      "test('same record without positive edit control', async () => {",
      "  bookA.title = 'Updated';",
      '  await em.flush();',
      "  await em.populate(bookA, ['blurb']);",
      '  await em.rollback();',
      '  const res1 = await em.flush();',
      "  expect(res1[0].columns).not.toContain('blurb');",
      '});',
    ].join('\n'),
  );
  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, true);

  // Negative case 3: prose-only test title mentioning every keyword -> stays flagged!
  write(
    'tests/rollback.sqlite.test.ts',
    [
      "test('same instance lazy load after write rollback excludes blurb from columns then post rollback edit flushes blurb', () => {",
      '  expect(1).toBe(1);',
      '});',
    ].join('\n'),
  );
  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, true);

  // Positive case: ordered same-record operations checking payload exclusion after rollback AND inclusion after deliberate edit -> clears!
  write(
    'tests/rollback.sqlite.test.ts',
    [
      "test('same record lazy load across rollback does not pollute write set until explicitly edited', async () => {",
      "  bookA.title = 'Updated';",
      '  await em.flush();',
      "  await em.populate(bookA, ['blurb']);",
      '  await em.rollback();',
      '  const res1 = await em.flush();',
      "  expect(res1[0].columns).not.toContain('blurb');",
      "  bookA.blurb = 'Explicit';",
      '  const res2 = await em.flush();',
      "  expect(res2[0].columns).toContain('blurb');",
      '});',
    ].join('\n'),
  );
  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, false);

  // Selective per-key reconciliation in production code also stays silent even without the extra test!
  rmSync(join(cwd, 'tests/rollback.sqlite.test.ts'));
  write(
    'src/uow/RollbackJournal.ts',
    [
      'export class RollbackJournal {',
      '  rollbackEntity(entity: any, snap: any) {',
      '    for (const key of entity.__loadedProperties) {',
      '      entity.__originalEntityData[key] = snap.postFlush[key];',
      '    }',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzePartialLoadWriteSet({ cwd }).triggered, false);
});
