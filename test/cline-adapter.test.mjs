// Run one case with node --test --test-name-pattern="<name>" test/cline-adapter.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readClaudeCall, readClaudeResult } from '../src/adapters/claude-code/observations.mjs';
import { readClineToolEvents, writeClinePlugin } from '../src/adapters/cline/index.mjs';
import { createClinePlugin } from '../src/adapters/cline/plugin.js';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

const GOOD = 'export const answer: number = 1;\n';
const BAD = "export const answer: number = 'one';\n";
const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': GOOD,
};

/** One Cline 3.0.77 session: the real plugin and hook program in a real Git checkout, without Cline. */
function createSession(t, { files = FILES, env = {} } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'cline-adapter-')));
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

  const settings = { MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', CLINE_MODULATOR_ROLE: 'build', CLINE_MODULATOR_NODE: process.execPath, ...env };
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const plugin = createClinePlugin();
  const steered = [];
  const commands = {};
  plugin.setup({ registerCommand: ({ name, handler }) => { commands[name] = handler; } }, { cwd, session: { sessionId: 'session-1' }, emitEvent: (name, { prompt }) => { assert.equal(name, 'steer_message'); steered.push(prompt); } });
  const message = (role, text) => ({ role, content: [{ type: 'text', text }] });
  let messages = [];
  let calls = 0;
  const snapshot = (agent) => ({ agentId: 'agent-1', conversationId: 'conv-1', messages, ...agent });
  /** Cline puts the context of a hook in a message of the user. */
  const add = (answer) => {
    if (answer?.appendContext) messages.push(message('user', `<hook_context>\n${answer.appendContext}\n</hook_context>`));
    return answer;
  };
  const session = {
    cwd, stateDir, steered, commands,
    told: () => JSON.stringify(messages),
    compact: () => { messages = [message('user', 'Summary of the work.')]; },
    async prompt(text = 'Do it.', agent) {
      messages.push(message('user', text));
      return add(await plugin.hooks.beforeRun({ snapshot: snapshot(agent) }))?.appendContext;
    },
    request: () => plugin.hooks.beforeModel({ snapshot: snapshot(), request: { messages } }),
    end: (status = 'completed', agent) => plugin.hooks.afterRun({ snapshot: snapshot(agent), result: { status } }),
    async call(toolName, input, output, { apply, agent } = {}) {
      const call = { snapshot: snapshot(agent), toolCall: { toolName, toolCallId: `call_${++calls}`, metadata: { toolSource: { modelId: 'some-model' } } }, input };
      const answer = await plugin.hooks.beforeTool(call);
      if (answer?.skip) {
        assert.equal(await plugin.hooks.afterTool({ ...call, result: { output: { error: answer.reason }, isError: true } }), undefined);
        return answer;
      }
      add(answer);
      apply?.();
      return add(await plugin.hooks.afterTool({ ...call, result: { output } }));
    },
    edit: (path, text, options) => session.call('editor', { path: join(cwd, path), old_text: 'x', new_text: 'y' },
      { query: `edit:${path}`, result: 'Edited', success: true }, { apply: () => write(path, text), ...options }),
    run: (command, exitCode) => session.call('run_commands', { commands: [command] }, [exitCode
      ? { query: command, result: 'bad', error: `Command exited with code ${exitCode}`, success: false } : { query: command, result: 'fine', success: true }]),
    submit: () => session.call('submit_and_exit', { summary: 'The work is done.', verified: true }, 'ok'),
  };
  return session;
}

describe('Cline tool calls', () => {
  const read = (toolName, input, output) => readClineToolEvents({ toolName, toolCallId: 'c' }, input, output)
    .map((event) => ({ event, call: readClaudeCall(event, '/p') }));
  const inputs = (toolName, input) => read(toolName, input).map(({ call }) => call.input);
  const outcome = (result) => {
    const [{ event, call }] = read('run_commands', { commands: ['npm test'] }, [{ query: 'npm test', ...result }]);
    const { exitCode, isError, timedOut, cut } = readClaudeResult(event, call);
    return { exitCode, isError, timedOut, cut: Boolean(cut) };
  };

  it('finds each command and each file in every input format', () => {
    const commands = [{ command: 'ls' }, { command: 'npm run lint' }];
    assert.deepEqual(inputs('run_commands', { commands: ['ls', { command: 'npm', args: ['run', 'lint'] }] }), commands);
    assert.deepEqual(inputs('run_commands', ['ls', 'npm run lint']), commands);
    for (const input of ['ls', { command: 'ls' }, { cmd: 'ls' }, { commands: 'ls' }]) assert.deepEqual(inputs('run_commands', input), commands.slice(0, 1));

    const files = [{ path: 'a.ts' }, { path: 'b.ts' }];
    assert.deepEqual(inputs('read_files', { files: [{ path: 'a.ts', start_line: 1 }, 'b.ts'] }), files);
    for (const input of [{ file_paths: ['a.ts', 'b.ts'] }, { paths: ['a.ts', 'b.ts'] }, ['a.ts', 'b.ts']]) assert.deepEqual(inputs('read_files', input), files);
    const patch = '*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n@@\n-1\n+2\n*** End Patch';
    for (const input of [{ input: patch }, patch]) assert.deepEqual(inputs('apply_patch', input), files);
  });

  it('gives each command its own result', () => {
    const results = read('run_commands', { commands: ['npm test', 'npm run lint'] }, [
      { query: 'npm test', result: '', error: 'Command exited with code 1', success: false }, { query: 'npm run lint', result: '', success: true },
    ]).map(({ event, call }) => [call.command, readClaudeResult(event, call).exitCode]);
    assert.deepEqual(results, [['npm test', 1], ['npm run lint', 0]]);
    // Cline runs the lines of a heredoc as one command.
    const [{ call }, ...rest] = read('run_commands', { commands: ['cat <<E', 'x', 'E'] }, [{ query: 'cat <<E\nx\nE', result: 'x', success: true }]);
    assert.deepEqual([call.command, rest.length], ['cat <<E\nx\nE', 0]);
  });

  it('takes a passed check only from a command that ended with exit code 0', () => {
    const passed = { exitCode: 0, isError: false, timedOut: false, cut: false };
    assert.deepEqual(outcome({ result: 'ok', success: true }), passed);
    assert.deepEqual(outcome({ result: 'a\n[... output truncated: 90000 chars total. ]\nb', success: true }), { ...passed, cut: true });
    assert.deepEqual(outcome({ result: '[Command is still running. Output will continue in /tmp/log]', success: true }), { ...passed, exitCode: null });
    assert.deepEqual(outcome({ result: 'no', error: 'Command exited with code 3', success: false }), { ...passed, exitCode: 3, isError: true });
    assert.deepEqual(outcome({ result: '', error: 'Command failed: Command timed out after 30000ms', success: false }), { ...passed, exitCode: null, isError: true, timedOut: true });
  });
});

describe('Cline plugin', () => {
  it('refuses the finish tool until the typecheck passes on the current code', async (t) => {
    const session = createSession(t);
    await session.prompt();
    await session.edit('src/app.ts', BAD);
    const held = await session.submit();
    assert.equal(held.skip, true);
    assert.match(held.reason, /ts-typecheck-before-finish/);
    await session.run('npm run typecheck', 2);
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    assert.equal((await session.submit()).skip, true, 'a failed typecheck does not count');
    await session.run('npm run typecheck', 0);
    assert.notEqual((await session.submit())?.skip, true);
    await session.end();
    assert.deepEqual(session.steered, [], 'the finish was already checked');
  });

  it('continues a run that ended without the finish tool', async (t) => {
    const session = createSession(t);
    await session.prompt();
    await session.edit('src/app.ts', BAD);
    await session.end('aborted');
    await session.end('completed', { agentId: 'agent-2', parentAgentId: 'agent-1' });
    assert.deepEqual(session.steered, [], 'a stopped run and a subagent are not held');
    await session.end();
    assert.match(session.steered[0], /ts-typecheck-before-finish/);
    await session.prompt(session.steered[0]);
    await session.end();
    assert.equal(session.steered.length, 1, 'the same state is held once');
  });

  it('gives a typed build command its skill and holds the finish', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_ROLE: '' } });
    const [typed, skill] = session.commands['modulator-build']('spec.md').submitPrompt.split(/\n\n(.*)/s);
    assert.equal(typed, '/modulator-build spec.md');
    assert.ok((await session.prompt(typed)).includes(skill));
    await session.edit('src/app.ts', BAD);
    assert.equal((await session.submit()).skip, true);
  });

  it('does not add the skill again to the prompt of a build command', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_ROLE: '' } });
    const { submitPrompt } = session.commands['modulator-build']('spec.md');
    assert.ok(!(await session.prompt(submitPrompt))?.includes(submitPrompt.split('\n\n')[1]));
    await session.edit('src/app.ts', BAD);
    assert.equal((await session.submit()).skip, true);
  });

  for (const mode of ['off', 'silent']) {
    it(`does not inject a workflow skill or hold the finish in ${mode} mode`, async (t) => {
      const session = createSession(t, { env: { CLINE_MODULATOR_MODE: mode, CLINE_MODULATOR_ROLE: '' } });
      assert.equal(await session.prompt('/modulator-build spec.md'), undefined);
      await session.edit('src/app.ts', BAD);
      assert.notEqual((await session.submit())?.skip, true);
      assert.match(session.commands['modulator-build']('spec.md').submitPrompt, /# Modulator Build/);
    });
  }

  it('tells the model the project facts once, and again after a compaction', async (t) => {
    const session = createSession(t);
    const start = await session.prompt();
    assert.match(start, /typecheck/);
    assert.doesNotMatch(start, /cannot run these rules/, 'Cline shows this text to the model, not to the user');
    await session.request();
    assert.equal(await session.prompt(), undefined);
    session.compact();
    await session.request();
    assert.doesNotMatch(session.told(), /typecheck/);
    await session.run('ls', 0);
    assert.match(session.told(), /typecheck/);
  });

  it('adds a reminder to a failed read and a failed edit', async (t) => {
    const session = createSession(t);
    await session.prompt();
    const path = join(session.cwd, 'src/ap.ts');
    const read = await session.call('read_files', { files: [{ path }] },
      [{ query: path, result: '', error: `Error reading file: ENOENT: no such file or directory, stat '${path}'`, success: false }]);
    assert.match(read.appendContext, /app\.ts/);
    const file = join(session.cwd, 'src/app.ts');
    const edit = await session.call('editor', { path: file, old_text: 'z', new_text: 'y' },
      { query: `edit:${file}`, result: '', error: `Editor operation failed: No replacement performed: text not found in ${file}.`, success: false });
    assert.match(edit.appendContext, /answer: number = 1/, 'it shows the current text');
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
    const answer = await session.call('apply_patch', { input: '*** Begin Patch\n*** Update File: src/app.ts\n*** Move to: generated/app.ts\n*** End Patch' });
    assert.equal(answer.skip, true);
    assert.match(answer.reason, /Generated file/);
  });

  it('refuses every call while a setting is wrong, and says why', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_ROLE: 'nurse' } });
    assert.match(await session.prompt(), /Invalid CLINE_MODULATOR_ROLE "nurse"/);
    assert.equal((await session.run('ls', 0)).skip, true);
  });

  it('says once that the rules are not in force when the hook program cannot run', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_NODE: join(tmpdir(), 'no-such-node') } });
    assert.match(await session.prompt(), /not in force.*CLINE_MODULATOR_NODE/);
    assert.equal(await session.run('ls', 0), undefined);
  });

  it('warns once through the finish tool when the hook first fails at finish', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_NODE: join(tmpdir(), 'no-such-node') } });
    const held = await session.submit();
    assert.equal(held.skip, true);
    assert.match(held.reason, /not in force/);
    assert.equal(await session.submit(), undefined);
    await session.end();
    assert.deepEqual(session.steered, []);
  });

  it('sends one follow-up when the hook first fails at a terminal finish', async (t) => {
    const session = createSession(t, { env: { CLINE_MODULATOR_NODE: join(tmpdir(), 'no-such-node') } });
    await session.end();
    assert.match(session.steered[0], /not in force/);
    await session.prompt(session.steered[0]);
    await session.end();
    assert.equal(session.steered.length, 1);
  });
});

describe('Cline plugin file', () => {
  it('is not written through a link', { skip: process.platform === 'win32' }, (t) => {
    const root = mkdtempSync(join(tmpdir(), 'cline-plugin-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const project = join(root, 'project');
    const outside = join(root, 'outside');
    for (const dir of [project, join(outside, 'plugins')]) mkdirSync(dir, { recursive: true });
    symlinkSync(outside, join(project, '.cline'));
    assert.throws(() => writeClinePlugin(project), /outside/);
    assert.equal(existsSync(join(outside, 'plugins/modulator.js')), false);

    unlinkSync(join(project, '.cline'));
    mkdirSync(join(project, '.cline/plugins'), { recursive: true });
    const target = join(project, 'own.js');
    writeFileSync(target, 'mine');
    symlinkSync(target, join(project, '.cline/plugins/modulator.js'));
    assert.throws(() => writeClinePlugin(project), /symlink/);
    assert.equal(readFileSync(target, 'utf8'), 'mine');
  });
});
