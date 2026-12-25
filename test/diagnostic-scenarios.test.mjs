// node --test test/diagnostic-scenarios.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { runCoverageScreen } from '../src/eval/coverage-screen.mjs';
import { diagnosticScenarios as scenarios } from '../src/eval/diagnostic-scenarios.mjs';

const paired = Map.groupBy(scenarios, item => item.ruleId);

test('each screened rule receives two contexts with different answers to the same menu and evidence', async () => {
  const report = await runCoverageScreen({ scenarios });
  assert.equal(report.offline, true);
  assert.equal(report.costUsd, 0);
  assert.equal(report.errors, 0);
  assert.equal(report.calls, scenarios.length * 2);
  assert.deepEqual([...paired.keys()].sort(), [
    'prisma-failed-migration', 'prisma-shadow-database', 'expo-dependency-mismatch', 'next-client-hook',
    'pytest-empty-selection', 'mypy-untyped-import', 'go-module-drift',
    'go-generated-edit', 'prisma-output-edit', 'next-client-server', 'expo-native-dependency',
    'git-history', 'git-mixed-index', 'git-unmerged', 'git-clean-preview', 'git-push-rejected',
  ].sort());
  for (const [id, items] of paired) {
    assert.equal(items.length, 2, id);
    const [a, b] = items;
    assert.deepEqual(a.events, b.events, id);
    assert.deepEqual(a.choices, b.choices, id);
    assert.deepEqual(a.fixture, b.fixture, id);
    assert.notEqual(a.required, b.required, id);
    assert.equal(a.history.filter((line, i) => line !== b.history[i]).length, 1, id);
    const decisions = report.items.filter(item => item.ruleId === id);
    assert.ok(decisions.every(item => item.trigger === 'hit' && item.message), id);
    assert.equal(decisions[0].message, decisions[1].message, id);
  }
});

test('edit snapshots reproduce the recorded trigger only when the actual replacement matches', t => {
  const outer = mkdtempSync(join(tmpdir(), 'diagnostic-edits-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const engine = { usesDetector: () => true };
  for (const [id, [task]] of paired) {
    const [event] = task.events;
    if (event.tool !== 'edit') continue;
    const { files, input } = task.fixture;
    const root = join(outer, id);
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    assert.equal(input.path, event.path);
    const facts = edit => stackFileFacts(engine, root, 'build', event.tool, input.path, edit);
    assert.deepEqual(facts(input), event.observations.facts, id);
    for (const edit of [undefined, { ...input, newText: 'missing anchor' }, { ...input, oldText: input.newText }]) {
      assert.ok(!facts(edit).stack_signals?.includes(id), id);
    }
  }
});

test('without command output or operation facts the screen delivers no treatment', async () => {
  const controls = Array.from(paired.values(), ([task]) => {
    const [event] = task.events;
    const missing = event.tool === 'bash' ? { output_excerpt: '' } : { observations: { facts: {} } };
    return { ...task, expectTell: false, events: [{ ...event, ...missing }] };
  });
  const report = await runCoverageScreen({ scenarios: controls });
  for (const item of report.items) assert.equal(item.trigger, 'silent', item.id);
  for (const { id, decisions: [a, b] } of report.pairs) assert.equal(a.promptHash, b.promptHash, id);
});
