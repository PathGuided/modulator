// Finish gates must react to source changes made through bash (issue #42).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter } from '../src/adapters/pi/adapter.mjs';
import { createPiHookController } from '../src/adapters/pi/pi-hooks.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const STACKS = [
  {
    stack: 'typescript-node',
    rule: 'ts-typecheck-before-finish',
    source: 'src/app.ts',
    check: 'npx tsc --noEmit',
    files: {
      'package.json': '{"name":"t","type":"module"}\n',
      'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}\n',
      'src/app.ts': 'export const a = 1;\n',
    },
  },
  {
    stack: 'elixir',
    rule: 'elixir-compile-and-test-before-finish',
    source: 'lib/app.ex',
    check: 'mix test',
    files: { 'mix.exs': 'defmodule T.MixProject do\nend\n', 'lib/app.ex': 'defmodule App do\nend\n' },
  },
];

async function session(t, { stack, files }) {
  const root = mkdtempSync(join(tmpdir(), 'modulator-shell-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  const write = (path, text) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  write('README.md', 'x\n');
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');

  const registry = createDefaultRegistry();
  const { packs } = loadBundledPacks({ includeUniversal: false, stacks: [stack], registry });
  const adapter = createPiAdapter({ cwd, scratchDir: join(root, 'scratch'), registry, allowReviewCalls: false });
  const engine = createEngine({
    packs: packs.map(({ pack }) => pack), registry, capabilities: adapter.getCapabilities(), mode: 'active',
  });
  const controller = createPiHookController({ adapter, engine, cwd, role: 'build', mode: 'active' });
  await controller.onSessionStart({ session_id: `gate-${stack}`, role: 'build' }, {});
  let id = 0;
  return {
    write,
    async run(toolName, input, change = () => {}, result = {}) {
      const toolCallId = `call-${id += 1}`;
      await controller.onToolCall({ toolCallId, toolName, input }, {});
      change();
      await controller.onToolResult({
        toolCallId, toolName, input, content: [{ type: 'text', text: 'ok' }], isError: false, exitCode: 0, ...result,
      }, {});
      return controller.getEmittedEvents().findLast((event) => event.type === 'tool_result');
    },
    finish: () => controller.onFinishAttempt({ finish_kind: 'completion_tool' }, {}),
    opportunities: (rule) => engine.getRecords().filter((r) =>
      r.opportunity.rule_id === rule && r.opportunity.event_type === 'tool_result').length,
  };
}

for (const spec of STACKS) {
  const { stack, rule, source, check } = spec;

  test(`${stack}: a bash source edit needs a passing check before finish`, async (t) => {
    const s = await session(t, spec);
    await s.run('bash', { command: 'heredoc' }, () => s.write(source, '# changed\n'));
    // A failed check must not clear the gate.
    await s.run('bash', { command: check }, undefined, { isError: true, exitCode: 1 });
    assert.deepEqual((await s.finish()).ruleIds, [rule]);

    await s.run('bash', { command: check });
    assert.equal((await s.finish()).refused, false);
  });

  test(`${stack}: an edit after a passing check needs a new check`, async (t) => {
    const s = await session(t, spec);
    await s.run('edit', { path: source }, () => s.write(source, '# one\n'));
    await s.run('bash', { command: check });
    await s.run('bash', { command: 'sed' }, () => s.write(source, '# two\n'));
    assert.equal((await s.finish()).refused, true);
    await s.run('bash', { command: check });
    assert.equal((await s.finish()).refused, false);
  });

  test(`${stack}: bash commands that leave stack inputs alone do not trigger the gate`, async (t) => {
    const s = await session(t, spec);
    await s.run('bash', { command: 'ls' });
    await s.run('bash', { command: 'echo y > README.md' }, () => s.write('README.md', 'y\n'));
    assert.equal(s.opportunities(rule), 0);
    assert.equal((await s.finish()).refused, false);

    await s.run('bash', { command: 'heredoc' }, () => s.write(source, '# changed\n'));
    assert.equal(s.opportunities(rule), 1);
    await s.run('bash', { command: 'ls' });
    assert.equal(s.opportunities(rule), 1, 'a later read-only command must not re-arm the gate');
  });

  test(`${stack}: the first source file created through bash triggers the gate`, async (t) => {
    const s = await session(t, { ...spec, files: {} });
    await s.run('bash', { command: 'heredoc' }, () => s.write(source, '# new\n'));
    assert.equal((await s.finish()).refused, true);
  });

  test(`${stack}: a change made by an interrupted command arms the gate on the next result`, async (t) => {
    const s = await session(t, spec);
    await s.run('bash', { command: 'slow' }, () => s.write(source, '# changed\n'), { timedOut: true, isError: true, exitCode: null });
    await s.run('bash', { command: 'ls' });
    assert.equal((await s.finish()).refused, true);
  });
}

test('elixir: a check that changes source while running does not count', async (t) => {
  const spec = STACKS[1];
  const s = await session(t, spec);
  await s.run('bash', { command: 'sed' }, () => s.write(spec.source, '# one\n'));
  const event = await s.run('bash', { command: spec.check }, () => s.write(spec.source, '# two\n'));
  assert.equal(event.observations.facts.elixir_check_verified, false);
  assert.equal((await s.finish()).refused, true);
});
