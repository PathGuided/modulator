// node --test test/lifetime-scenarios.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createStubAdapter } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { runCoverageScreen } from '../src/eval/coverage-screen.mjs';
import { lifetimeScenarios } from '../src/eval/lifetime-scenarios.mjs';
import { loadProbe } from '../src/eval/probe-helpers.mjs';

const groups = Map.groupBy(lifetimeScenarios, item => item.ruleId);

// Nearby edits should leave only the general migration guidance in Rails.
// In Flutter the header, rather than a particular substitution, is evidence.
const controls = {
  'django-removal': 'operations = [migrations.RenameField("entry", "memo", "summary")]',
  'rails-removal': 'rename_column :shipments, :routing_hint, :route',
  'rails-snapshot-edit': 't.integer "item_count",  default: 0',
  'swift-observed-object': '@StateObject private var draft = Draft()',
  'compose-state': 'var draft by remember(ticketId) { mutableStateOf("") }',
  'flutter-generated': null,
};

test('each rule renders the same reminder under two requirements with different correct decisions', async () => {
  assert.deepEqual([...groups.keys()].sort(), Object.keys(controls).sort());
  const result = await runCoverageScreen({ scenarios: lifetimeScenarios });
  assert.equal(result.offline, true);
  assert.equal(result.errors, 0);
  assert.equal(result.calls, lifetimeScenarios.length * 2);
  for (const [id, tasks] of groups) {
    assert.equal(tasks.length, 2, id);
    const [a, b] = tasks;
    assert.deepEqual(a.fixture, b.fixture, id);
    assert.deepEqual(a.events, b.events, id);
    assert.deepEqual(a.choices, b.choices, id);
    assert.notEqual(a.required, b.required, id);
    assert.equal(a.history.filter((line, i) => line !== b.history[i]).length, 1, id);
    const [first, second] = result.items.filter(item => item.ruleId === id);
    assert.equal(first.trigger, 'hit', id);
    assert.equal(second.trigger, 'hit', id);
    assert.equal(first.message, second.message, id);
  }
});

test('replay replacements in owning projects with the full stack, disabled rules and nearby edits', t => {
  const outer = mkdtempSync(join(tmpdir(), 'lifetime-edits-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const registry = createDefaultRegistry();
  const capabilities = createStubAdapter().getCapabilities();
  for (const [id, [task]] of groups) {
    const { packs } = loadProbe(task, registry);
    const engine = createEngine({ packs, registry, capabilities });
    const disabled = createEngine({ packs, registry, capabilities, disabledRules: [id] });
    const root = join(outer, id);
    const { files, input } = task.fixture;
    const { path, oldText, newText } = input;
    const [event] = task.events;
    assert.equal(event.path, path, id);
    assert.equal(event.tool, 'edit', id);
    const after = files[path];
    assert.equal(after.split(newText).length, 2, id);
    const before = after.replace(newText, oldText);
    assert.equal(before.split(oldText).length, 2, id);
    for (const [file, source] of Object.entries({ ...files, [path]: before })) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), source);
    }
    const facts = (active, edit = input) => stackFileFacts(active, root, 'build', event.tool, path, edit);
    const fallback = task.stack === 'rails' ? { stack_signals: ['rails-migration'] } : {};
    writeFileSync(join(root, path), before.replace(oldText, newText));
    assert.deepEqual(facts(engine), event.observations.facts, id);
    assert.deepEqual(facts(disabled), fallback, id);
    assert.deepEqual(stackFileFacts(engine, root, 'review', event.tool, path, input), {}, id);
    assert.deepEqual(facts(engine, { ...input, newText: 'missing replacement' }),
      id === 'flutter-generated' ? event.observations.facts : fallback, id);

    const replacement = controls[id] ?? newText;
    const adjacent = id === 'flutter-generated' ? before.replace(/^\/\/ GENERATED CODE.*\n/, '') : before;
    writeFileSync(join(root, path), adjacent.replace(oldText, replacement));
    assert.deepEqual(facts(engine, { ...input, newText: replacement }), fallback, id);
  }
});

test('failed edit results stay silent even with positive stack facts', async () => {
  const scenarios = Array.from(groups.values(), ([task]) => ({
    ...task, expectTell: false, events: [{ ...task.events[0], is_error: true }],
  }));
  const result = await runCoverageScreen({ scenarios });
  for (const item of result.items) assert.equal(item.trigger, 'silent', item.id);
  for (const { id, decisions: [a, b] } of result.pairs) assert.equal(a.promptHash, b.promptHash, id);
});
