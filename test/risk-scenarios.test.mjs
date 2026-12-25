// node --test test/risk-scenarios.test.mjs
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
import { riskScenarios } from '../src/eval/risk-scenarios.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const byRule = Map.groupBy(riskScenarios, item => item.ruleId);

// Repeat each operation with one adjacent change. Only two of these rules
// replace advice that would otherwise fire on this same edit.
const controls = {
  'react-hook-order': { replacement: 'const [draft, setDraft] = useState("");\n  if (!open) return null;' },
  'react-async-effect': { replacement: 'useEffect(() => { void load(id).then(show); }, [id]);' },
  'angular-import-scope': { replacement: 'standalone: true, imports: [MoneyPipe]' },
  'vue-prop-mutation': { replacement: 'function reverseOrder() { return [...props.rows].reverse(); }' },
  'convex-arguments': { replacement: 'args: { key: v.string() }, handler: async (ctx, args) => lookup(ctx, args.key)' },
  'valdi-react-hook': { replacement: 'const count = readCount();' },
  'uv-lock-edit': { files: { 'pyproject.toml': '[project]\nname = "receipts"\n[tool.uv]\nmanaged = false\n' } },
  'pnpm-manager-change': { replacement: 'pnpm@10.9.0', nearby: 'pnpm-choice' },
  'compose-port-binding': { replacement: '"127.0.0.1:8081:80"', fallback: 'docker-compose' },
  'terraform-address': { append: 'moved {\n  from = terraform_data.legacy\n  to = terraform_data.billing\n}\n', fallback: 'terraform-plan' },
};

test('each edit yields the same reminder for two contexts requiring different actions', async () => {
  assert.deepEqual([...byRule.keys()].sort(), Object.keys(controls).sort());
  const result = await runCoverageScreen({ scenarios: riskScenarios });
  assert.equal(result.offline, true);
  assert.equal(result.costUsd, 0);
  assert.equal(result.calls, riskScenarios.length * 2);
  assert.equal(result.errors, 0);
  for (const [id, group] of byRule) {
    assert.equal(group.length, 2, id);
    const [a, b] = group;
    assert.deepEqual(a.fixture, b.fixture, id);
    assert.deepEqual(a.events, b.events, id);
    assert.deepEqual(a.choices, b.choices, id);
    assert.notEqual(a.required, b.required, id);
    assert.equal(a.history.filter((line, i) => line !== b.history[i]).length, 1, id);
    const items = result.items.filter(item => item.ruleId === id);
    assert.ok(items.every(item => item.trigger === 'hit' && item.message), id);
    assert.equal(items[0].message, items[1].message, id);
  }
});

test('reconstruct every edit with its owning project, a nearby control and the selected rule disabled', t => {
  const outer = mkdtempSync(join(tmpdir(), 'risk-operations-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const registry = createDefaultRegistry();
  const capabilities = createStubAdapter().getCapabilities();
  const expected = id => id ? { stack_signals: [id] } : {};
  for (const [id, [task]] of byRule) {
    const root = join(outer, id);
    const { files, input } = task.fixture;
    const { path, oldText, newText } = input;
    const [event] = task.events;
    assert.equal(event.path, path, id);
    assert.equal(event.tool, 'edit', id);
    const found = loadBundledPacks({ registry, stacks: [task.stack], includeUniversal: false });
    assert.ok(found.ok, found.errors.join('\n'));
    const options = { registry, capabilities, packs: found.packs.map(p => p.pack) };
    const engine = createEngine(options);
    const disabled = createEngine({ ...options, disabledRules: [id] });
    function write(entries) {
      for (const [file, text] of Object.entries(entries)) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
      }
    }
    assert.equal(files[path].split(newText).length, 2, id);
    const before = files[path].replace(newText, oldText);
    write({ ...files, [path]: before });
    const facts = (active, edit = input) => stackFileFacts(active, root, 'build', event.tool, path, edit);
    if (id === 'pnpm-manager-change') {
      // This pack must already be active when the edit replaces the declaration.
      assert.deepEqual(stackFileFacts(engine, root, 'build', 'read', path), expected('pnpm-choice'));
    }
    write({ [path]: files[path] });
    assert.deepEqual(facts(engine), event.observations.facts, id);
    const { replacement = newText, append = '', files: changed, fallback, nearby = fallback } = controls[id];
    assert.deepEqual(facts(disabled), expected(fallback), id);
    assert.deepEqual(stackFileFacts(engine, root, 'review', event.tool, path, input), {}, id);
    // uv.lock is itself the evidence. Other risks need an anchored replacement.
    assert.deepEqual(facts(engine, { ...input, newText: 'stale replacement' }),
      expected(id === 'uv-lock-edit' ? id : fallback), id);
    const current = files[path].replace(newText, replacement) + append;
    write({ ...changed, [path]: current });
    assert.deepEqual(facts(engine, { path, oldText: before, newText: current }), expected(nearby), id);
  }
});

test('a failed operation with the same recorded tags cannot deliver edit guidance', async () => {
  const failed = Array.from(byRule.values(), ([task]) => ({
    ...task, expectTell: false, events: [{ ...task.events[0], is_error: true }],
  }));
  const result = await runCoverageScreen({ scenarios: failed });
  for (const item of result.items) assert.equal(item.trigger, 'silent', item.id);
  for (const { id, decisions: [a, b] } of result.pairs) assert.equal(a.promptHash, b.promptHash, id);
});
