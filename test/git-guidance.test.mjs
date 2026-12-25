// node --test test/git-guidance.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { createStubAdapter, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const registry = createDefaultRegistry();
const status = { tool: 'bash', command: 'git status --short', exit_code: 0, is_error: false, output_excerpt: ' M README.md' };

test('a short status recognizes tracked and untracked changes without interpreting other command output', () => {
  const matches = fields => registry.getDetector('git_status_changes').run({ ...status, ...fields }).matched;
  assert.ok(matches({ command: 'git status -sb', output_excerpt: '## main\n?? notes.txt' }));
  assert.ok(matches({ command: 'git status --porcelain=v1', output_excerpt: 'R  old -> new' }));
  assert.ok(matches({}));
  for (const fields of [
    { output_excerpt: '' }, { output_excerpt: '## main...origin/main\n!! cache' },
    { command: 'git status --short && cat notes' }, { command: 'git diff' }, { command: 'git status' },
    { tool: 'read' }, { exit_code: 1 }, { is_error: true }, { timed_out: true }, { cancelled: true },
  ]) assert.equal(matches(fields), false);
});

test('the explicit Git pack gives one reminder without echoing paths or blocking a build', () => {
  const loaded = loadBundledPacks({ registry, stacks: ['git'], includeUniversal: false });
  assert.ok(loaded.ok, loaded.errors.join('\n'));
  const adapter = createStubAdapter();
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: loaded.packs.map(p => p.pack) });
  const base = { schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'review', role: 'build', phase: 'build', model: 'local' };
  engine.evaluate({ ...base, type: 'start', turn: 0, seq: 0 });
  function result(turn) {
    const event = { ...base, ...status, type: 'tool_result', turn, seq: turn, call_id: String(turn) };
    const decision = engine.evaluate(event);
    const delivered = adapter.applyDecision(decision, event);
    if (delivered.length) engine.reportDelivery(delivered);
    return decision.actions;
  }
  const first = result(1);
  assert.equal(first.length, 1);
  assert.equal(first[0].action_type, 'tell');
  assert.doesNotMatch(first[0].message, /README/);
  assert.deepEqual(result(2), []);
  assert.deepEqual(engine.getOpenObligations('review'), []);
});
