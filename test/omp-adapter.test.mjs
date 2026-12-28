// Run one case with node --test --test-name-pattern="<name>" test/omp-adapter.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readClaudeCall, readClaudeResult } from '../src/adapters/claude-code/observations.mjs';
import modulator from '../src/adapters/omp/extension.mjs';
import { readOmpToolEvent } from '../src/adapters/omp/index.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

const GOOD = 'export const answer: number = 1;\n';
const BAD = "export const answer: number = 'one';\n";
const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': GOOD,
};

/** One omp 19.8.14 session: the real extension and hook program in a real Git checkout, without omp. */
function createSession(t, { files = FILES, env = {}, mode = 'tui' } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'omp-adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const write = (path, text) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');

  const settings = { MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', MODULATOR_ROLE: 'build', ...env };
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const handlers = {};
  const commands = {};
  const prompts = []; // What a command sent to the model.
  modulator({
    on: (name, handler) => { handlers[name] = handler; },
    registerCommand: (name, { handler }) => { commands[name] = handler; },
    sendUserMessage: (text) => prompts.push(text),
  });
  const shown = [];
  const lines = []; // The activity lines, which only the user gets.
  const ctx = {
    cwd, mode, hasUI: mode === 'tui',
    ui: { notify: (text, type) => (type === 'info' ? lines : shown).push(text), setStatus() {} },
    model: { provider: 'acme', id: 'some-model' }, sessionManager: { getSessionId: () => 'session-1' },
  };
  let calls = 0;
  const session = {
    cwd, stateDir, shown, lines, prompts,
    emit: (type, fields = {}) => handlers[type]({ type, ...fields }, ctx),
    command: (name, args) => commands[name](args, ctx),
    prompt: async () => (await session.emit('before_agent_start', { reason: 'prompt', prompt: 'Do it.' }))?.message.content,
    stop: (stop_hook_active = false) => session.emit('session_stop', { stop_hook_active }),
    async call(toolName, input, { text = '', details, isError = false, apply } = {}) {
      const call = { toolName, toolCallId: `call_${++calls}`, input };
      const refused = await session.emit('tool_call', call);
      if (refused?.block) return refused;
      apply?.();
      return session.emit('tool_result', { ...call, content: [{ type: 'text', text }], details, isError });
    },
    edit: (path, text) => session.call('edit', { input: `@@:open ${path}\n@@:find\nx\n@@:rep\ny\n` }, { apply: () => write(path, text) }),
    run: (command, exitCode) => session.call('bash', { command }, exitCode
      ? { text: `bad\n\n[exit code ${exitCode}]`, details: { exitCode }, isError: true } : { text: 'fine', details: {} }),
  };
  return session;
}

describe('omp events', () => {
  const inputs = (toolName, input) => readOmpToolEvent({ type: 'tool_call', toolName, toolCallId: 'c', input })
    .map((event) => readClaudeCall(event, '/p').input);
  const outcome = (fields) => {
    const [event] = readOmpToolEvent({ type: 'tool_result', toolName: 'bash', toolCallId: 'c', input: { command: 'npm test' }, isError: false, details: {}, ...fields });
    const { exitCode, isError, timedOut, cut } = readClaudeResult(event, readClaudeCall(event, '/p'));
    return { exitCode, isError, timedOut, cut: Boolean(cut) };
  };

  it('finds each file that an edit changes, in every edit format', () => {
    const files = [{ path: 'src/a.ts' }, { path: 'src/b c.ts' }];
    assert.deepEqual(inputs('edit', { input: '@@:open src/a.ts\n@@:find\n1\n@@:rep\n2\n@@:open src/b c.ts\n@@:find\n1\n@@:rep\n2\n@@:open src/a.ts\n' }), files);
    assert.deepEqual(inputs('edit', { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-1\n+2\n*** Add File: src/b c.ts\n+1\n*** End Patch' }), files);
    assert.deepEqual(inputs('edit', { input: '[src/a.ts#1A2B]\nCUT 1', paths: ['src/a.ts', 'src/b c.ts'] }), files);
    assert.deepEqual(inputs('edit', { path: 'src/a.ts', old_text: '1', new_text: '2' }), files.slice(0, 1));
  });

  it('reads a path without its line selector, and leaves out what is not a file', () => {
    for (const path of ['src/a.ts', 'src/a.ts:10-20', 'src/a.ts:5-16,960-973', 'src/a.ts:17:raw', 'src/a.ts:-30']) {
      assert.deepEqual(inputs('read', { path }), [{ path: 'src/a.ts' }], path);
    }
    assert.deepEqual(inputs('read', { path: 'https://example.com/a:80' }), []);
    assert.deepEqual(inputs('write', { path: 'proc://sleep-1/kill', content: '' }), []);
    assert.equal(inputs('glob', { path: '/**/*.ts' })[0].path, '/');
  });

  it('takes a passed check only from a command that ended with exit code 0', () => {
    const passed = { exitCode: 0, isError: false, timedOut: false, cut: false };
    assert.deepEqual(outcome({}), passed);
    assert.deepEqual(outcome({ details: { meta: { truncation: {} } } }), { ...passed, cut: true });
    assert.deepEqual(outcome({ details: { async: { state: 'running' } } }), { ...passed, exitCode: null });
    assert.deepEqual(outcome({ details: { exitCode: 3 }, isError: true }), { ...passed, exitCode: 3, isError: true });
    assert.deepEqual(outcome({ details: { timedOut: true }, isError: true }), { ...passed, exitCode: null, isError: true, timedOut: true });
  });
});

describe('omp extension', () => {
  it('holds a finish until the typecheck passes on the current code', async (t) => {
    const session = createSession(t);
    await session.emit('session_start');
    await session.edit('src/app.ts', BAD);
    const held = await session.stop();
    assert.equal(held.decision, 'block');
    assert.match(held.reason, /ts-typecheck-before-finish/);
    await session.run('npm run typecheck', 2);
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    assert.equal((await session.stop(true)).decision, 'block', 'a failed typecheck does not count');
    await session.run('npm run typecheck', 0);
    assert.equal(await session.stop(true), undefined);
  });

  it('tells the model the project facts once, and again after a compaction', async (t) => {
    const session = createSession(t);
    await session.emit('session_start');
    assert.match(await session.prompt(), /typecheck/);
    assert.equal(await session.prompt(), undefined);
    await session.emit('session_compact');
    const next = await session.emit('tool_call', { toolName: 'bash', toolCallId: 'after', input: { command: 'ls' } });
    assert.match(next.additionalContext, /typecheck/);
  });

  it('turns the checks on with the build command, without a role setting', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: '' } });
    await session.emit('session_start');
    await session.command('modulator-build', 'docs/spec.md');
    assert.match(session.prompts[0], /\n\nUser: docs\/spec\.md$/);
    assert.doesNotMatch(session.prompts[0], /modulator_[a-z_]+|\/skill:/, 'it names only what omp has');
    assert.match(await session.prompt(), /typecheck/, 'the model gets the start text of a build');
    await session.edit('src/app.ts', BAD);
    assert.equal((await session.stop()).decision, 'block');
  });

  // node --test --test-name-pattern='review test scope' test/omp-adapter.test.mjs
  it('preserves review test scope when omp expands the command into a skill', async t => {
    const session = createSession(t);
    await session.command('modulator-review', 'spec.md');
    await session.emit('before_agent_start', { prompt: session.prompts[0] });
    assert.equal((await session.run('node --test', 0))?.block, true);
    assert.equal((await session.run('node --test test/app.test.mjs', 0))?.block, undefined);
  });

  it('runs the omp command when the user types the Pi skill of the same name', async (t) => {
    const session = createSession(t);
    assert.deepEqual(await session.emit('input', { text: '/skill:modulator-build a.md' }), { text: '/modulator-build a.md' });
    for (const text of ['/skill:modulator-rule', '/skill:modulator-builder', 'Explain /skill:modulator-build']) {
      assert.equal(await session.emit('input', { text }), undefined, text);
    }
  });

  it('shows activity lines in the terminal UI only, and never gives one to the model', async (t) => {
    for (const mode of ['tui', 'print', 'rpc']) {
      const session = createSession(t, { mode });
      const forModel = [await session.emit('session_start'), await session.prompt()];
      forModel.push(await session.edit('src/app.ts', BAD), await session.stop());
      assert.equal(forModel[3].decision, 'block', mode);
      assert.equal(session.lines.length > 0, mode === 'tui', mode);
      assert.doesNotMatch(JSON.stringify(forModel), /Modulator ·/, mode);
    }
  });

  it('adds a reminder to a failed read and a failed edit', async (t) => {
    const session = createSession(t);
    await session.emit('session_start');
    await session.prompt();
    const read = await session.call('read', { path: 'src/ap.ts' }, { text: "Path 'src/ap.ts' not found", isError: true });
    assert.match(read.additionalContext, /app\.ts/);
    const edit = await session.call('edit', { input: '@@:open src/app.ts\n@@:find\nz\n@@:rep\ny\n' }, { text: 'no match', details: { errorKind: 'no_match' }, isError: true });
    assert.match(edit.additionalContext, /answer: number = 1/, 'it shows the current text');
  });

  it('refuses a patch when a team rule forbids one of its files', async (t) => {
    const rule = {
      id: 'no-generated', pack: 'team', description: 'Protect generated files.',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const session = createSession(t, { files: { ...FILES, '.modulator/pack.json': JSON.stringify(pack) } });
    createTrustStore({ stateDir: session.stateDir }).approve({ repoPath: session.cwd, pack });
    for (const input of [
      { input: '@@:open src/app.ts\n@@:open generated/api.ts\n' },
      { input: '*** Begin Patch\n*** Update File: src/app.ts\n*** Move to: generated/api.ts\n@@\n-1\n+2\n*** End Patch' },
      { path: 'src/app.ts', edits: [{ op: 'update', rename: 'generated/api.ts', diff: '@@\n-1\n+2\n' }] },
      { path: 'src/app.ts', paths: ['src/app.ts'], input: '[src/app.ts#AB12]\nMV generated/api.ts' },
    ]) {
      const answer = await session.call('edit', input);
      assert.equal(answer?.block, true, JSON.stringify(input));
      assert.match(answer.reason, /Generated file/);
    }
  });

  it('refuses every call while a setting is wrong, and says why', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: 'nurse' } });
    await session.emit('session_start');
    assert.match(session.shown.join(), /Invalid MODULATOR_ROLE "nurse"/);
    assert.equal((await session.run('ls', 0)).block, true);
  });

  it('says once that the rules are not in force when the hook program cannot run', async (t) => {
    const session = createSession(t, { env: { PATH: join(tmpdir(), 'no-such-folder') } });
    await session.emit('session_start');
    assert.equal(await session.run('ls', 0), undefined);
    assert.equal(session.shown.length, 1);
    assert.match(session.shown[0], /not in force.*Node\.js 22\.19 or later on PATH/);
  });
});
