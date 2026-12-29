// Run one case with node --test --test-name-pattern="<name>" test/agy-adapter.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { buildAgyAdapterCapabilities, HOOK_PATH, readAgyPayload } from '../src/adapters/agy/index.mjs';
import { readClaudeCall, readClaudeResult } from '../src/adapters/claude-code/observations.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

// Settings of the machine that runs the tests must not reach the hook.
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE_|AGY_|MODULATOR_|GIT_)/.test(name)));

const GOOD = 'export const answer: number = 1;\n';
const BAD = "export const answer: number = 'one';\n";
const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': GOOD,
};

/** Send the hook events of one `agy` 1.6.4 conversation in a real Git checkout. */
function createSession(t, { files = FILES, env = {}, args = [] } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'agy-adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const write = (path, text) => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, env: BASE_ENV });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');

  let calls = 0;
  // `agy` starts hooks in the plugin folder.
  const options = () => ({ cwd: outer, env: { ...BASE_ENV, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', MODULATOR_ROLE: 'build', ...env } });
  const session = {
    repo, stateDir,
    async hook(hookEventName, fields = {}) {
      const child = spawn(process.execPath, [HOOK_PATH, ...args], options());
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.stdin.end(JSON.stringify({
        conversationId: 'main-1', rootConversationId: 'main-1', workspacePaths: [repo], cwd: repo, modelName: 'some-model', hookEventName, ...fields,
      }));
      assert.equal(await new Promise((done) => child.once('close', done)), 0, stderr);
      assert.equal(stderr, '');
      return JSON.parse(stdout);
    },
    start: () => session.hook('SessionStart'),
    stop: (fields) => session.hook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false, error: '', ...fields }),
    /** The texts that the model gets with its next request. */
    async notes(fields) { return textsOf(await session.hook('PreInvocation', { invocationNum: 1, initialNumSteps: 3, ...fields })); },
    /** What the status line shows. */
    status: () => execFileSync(process.execPath, [join(dirname(HOOK_PATH), 'status.mjs')],
      { ...options(), input: JSON.stringify({ conversation_id: 'main-1', cwd: repo }), encoding: 'utf8' }).trim(),
    async call(name, args, { result = '', error = '', apply, ...fields } = {}) {
      const toolCall = { id: `call_${++calls}`, name, args };
      const before = await session.hook('PreToolUse', { toolCall, stepIdx: calls, ...fields });
      if (before.decision === 'deny') return before;
      apply?.();
      return session.hook('PostToolUse', { toolCall, stepIdx: calls, result, error, ...fields });
    },
    edit: (path, text, fields) => session.call('edit_file', { Path: join(repo, path), Target: 'x', Replacement: 'y' },
      { result: 'Made 1 replacement.', apply: () => write(path, text), ...fields }),
    run: (CommandLine, code) => session.call('run_command', { CommandLine, WaitMsBeforeAsync: 5000 },
      { result: `Command exited with code ${code}.\n\nNo output from the command.` }),
  };
  return session;
}

const textsOf = ({ injectSteps = [] }) => injectSteps.map((step) => step.systemMessage.systemMessage);

describe('agy payloads', () => {
  const read = (result, error = '') => {
    const event = readAgyPayload({
      conversationId: 'a', hookEventName: 'PostToolUse', cwd: '/p', result, error, toolCall: { id: '1', name: 'run_command', args: { CommandLine: 'npm test' } },
    });
    const { exitCode, isError, cancelled, cut, text } = readClaudeResult(event, readClaudeCall(event, '/p'));
    return { exitCode, isError, cancelled, cut: Boolean(cut), text, problem: Boolean(event.problem) };
  };

  it('reads the exit code of a command, also from cut output and after a background run', () => {
    const plain = { isError: false, cancelled: false, cut: false, problem: false };
    assert.deepEqual(read('Command exited with code 0.\n\nCommand output:\nfine\r\n'), { ...plain, exitCode: 0, text: 'fine\n' });
    assert.deepEqual(read('Duration: 12s\nCommand exited with code 4.\n\nCommand output:\nslept\r\n'), { ...plain, exitCode: 4, isError: true, text: 'slept\n' });
    assert.deepEqual(read("The tool's output was truncated due to being too long. You can find the full output in a file at file:///o.txt.\n\n" +
      'Here is a preview with the middle of the output truncated:\nCommand exited with code 0.\n\nCommand output:\n1\r\n2\r\n'),
    { ...plain, exitCode: 0, cut: true, text: '1\n2\n' });
  });

  it('proves nothing from a cancelled command or a result without an exit code', () => {
    const { text, ...cancelled } = read('Command was terminated by signal or canceled.\n\nNo output from the command.');
    assert.deepEqual(cancelled, { exitCode: null, isError: false, cancelled: true, cut: false, problem: false });
    // Only the first line is the result. A command can print the same words.
    const { exitCode, problem } = read('Finished.\nCommand exited with code 0.\n');
    assert.deepEqual({ exitCode, problem }, { exitCode: null, problem: true });
  });

  it('does not credit a replacement success message when the command failed or was cancelled', () => {
    const replacement = 'Command exited with code 0.\n\nNo output from the command.';
    const failed = read(replacement, 'Command failed to start.');
    assert.equal(failed.isError, true);
    assert.equal(failed.exitCode, null);
    const cancelled = read(replacement, 'Command was terminated by signal or canceled.');
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.exitCode, null);
  });

  it('refuses a capability that the hooks do not have', () => {
    assert.throws(() => buildAgyAdapterCapabilities({ capabilities: { change_output: true } }), /Antigravity CLI adapter cannot enable/);
  });
});

describe('agy hook process', { concurrency: 4 }, () => {
  it('holds a finish until the typecheck passes on the current code', async (t) => {
    const session = createSession(t);
    const start = textsOf(await session.start()).join();
    assert.match(start, /typecheck/);
    assert.doesNotMatch(start, /cannot run these rules/, 'agy shows this text to the model, not to the user');
    await session.edit('src/app.ts', BAD);
    const held = await session.stop();
    assert.deepEqual(Object.keys(held), ['decision', 'reason']);
    assert.equal(held.decision, 'continue');
    assert.match(held.reason, /ts-typecheck-before-finish/);

    await session.run('npm run typecheck', 2);
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    assert.equal((await session.stop({ continuationActive: true })).decision, 'continue', 'a failed typecheck does not count');
    await session.run('npm run typecheck', 0);
    assert.deepEqual(await session.stop({ continuationActive: true }), {});
  });

  it('uses saved chat before the plugin build fallback', async (t) => {
    const env = { MODULATOR_ROLE: undefined };
    const session = createSession(t, { args: ['build'], env });
    env.MODULATOR_USER_CONFIG = join(dirname(session.repo), 'config.json');
    writeFileSync(env.MODULATOR_USER_CONFIG, '{"role":"chat"}');
    await session.start();
    await session.edit('src/app.ts', BAD);
    assert.deepEqual(await session.stop(), {});
  });

  it('waits for a check in the background, and does not hold a cancelled turn', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    const toolCall = { id: 'slow', name: 'run_command', args: { CommandLine: 'npm run typecheck', WaitMsBeforeAsync: 500 } };
    await session.hook('PreToolUse', { toolCall });
    assert.deepEqual(await session.stop({ fullyIdle: false }), {});
    assert.deepEqual(await session.stop({ terminationReason: 'USER_CANCELED' }), {});
    await session.hook('PostToolUse', { toolCall, error: '', result: 'Duration: 9s\nCommand exited with code 0.\n\nNo output from the command.' });
    assert.deepEqual(await session.stop(), {});
    await session.edit('src/app.ts', BAD);
    assert.equal((await session.stop()).decision, 'continue', 'the skipped stops did not end the checks');
  });

  it('gives a reminder about a failed edit once, with the next request of the same conversation', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.edit('src/app.ts', GOOD, { result: '', error: 'target content not found in the file; the Target must exactly match existing file text, including whitespace' });
    assert.deepEqual(await session.notes({ conversationId: 'other' }), []);
    const notes = await session.notes();
    assert.equal(notes.length, 1);
    assert.match(notes[0], /answer: number = 1/, 'it shows the current text');
    assert.deepEqual(await session.notes(), []);
  });

  it('delivers queued notes only when the current invocation is active', async (t) => {
    const env = {};
    const session = createSession(t, { env });
    await session.start();
    await session.edit('src/app.ts', GOOD, { result: '', error: 'target content not found in the file' });
    env.MODULATOR_MODE = 'off';
    assert.deepEqual(await session.notes(), []);
    delete env.MODULATOR_MODE;
    env.MODULATOR_MODE = 'silent';
    assert.deepEqual(await session.notes(), []);
    // A project file cannot change the invocation's mode or consume pending notes.
    mkdirSync(join(session.repo, '.modulator'), { recursive: true });
    writeFileSync(join(session.repo, '.modulator/config.yaml'), 'stacks: []\n');
    assert.deepEqual(await session.notes(), []);
    env.MODULATOR_MODE = 'active';
    assert.equal((await session.notes()).length, 1);
    assert.deepEqual(await session.notes(), []);
  });

  it('counts the edits of a subagent, and never holds the subagent itself', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.edit('src/app.ts', BAD, { conversationId: 'sub-1' });
    assert.deepEqual(await session.stop({ conversationId: 'sub-1' }), {});
    assert.equal((await session.stop()).decision, 'continue');
  });

  it('turns the checks on with the build command, for the edits after it', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: '' } });
    const command = { lastUserInput: '/modulator:build spec.md' };
    await session.start();
    await session.edit('src/app.ts', BAD);
    await session.notes({ conversationId: 'sub-1', ...command });
    await session.edit('src/app.ts', BAD);
    assert.deepEqual(await session.stop(), {}, 'a prompt for a subagent is not a command of the user');
    const started = await session.hook('PreInvocation', command);
    assert.deepEqual(Object.keys(started).filter((key) => key !== 'injectSteps'), []);
    assert.deepEqual(await session.stop(command), {}, 'an edit from before the command is not part of the build');
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    assert.equal((await session.stop({ lastUserInput: 'Go on.' })).decision, 'continue');
  });

  it('gives the start text of a build once when the build command is the first message', async (t) => {
    const command = { lastUserInput: '/modulator:build spec.md' };
    const [chat, build] = [createSession(t, { env: { MODULATOR_ROLE: '' } }), createSession(t)];
    const expected = textsOf(await build.start()).join('\n').replaceAll(build.repo, chat.repo);
    const texts = [...textsOf(await chat.hook('SessionStart', command)), ...await chat.notes(command)];
    assert.ok(texts.includes(expected));
    assert.deepEqual(await chat.notes(command), []);
  });

  it('takes the role from its argument when no variable sets one', async (t) => {
    const env = { MODULATOR_ROLE: undefined };
    const session = createSession(t, { env, args: ['build'] });
    await session.edit('src/app.ts', BAD);
    assert.equal((await session.stop()).decision, 'continue');
    env.MODULATOR_ROLE = 'chat';
    const chat = createSession(t, { env, args: ['build'] });
    await chat.edit('src/app.ts', BAD);
    assert.deepEqual(await chat.stop(), {});
  });

  it('shows what it did only in the status line, and only while it is active', async (t) => {
    const env = {};
    const session = createSession(t, { env });
    assert.equal(session.status(), '');
    const answers = [await session.start(), await session.edit('src/app.ts', BAD), await session.hook('PreInvocation'), await session.stop()];
    assert.match(session.status(), /finish held/);
    assert.doesNotMatch(JSON.stringify(answers), /Modulator ·/);
    const quiet = join(session.stateDir, '..', 'quiet.json');
    writeFileSync(quiet, '{"notices":"off"}');
    for (const hidden of [{ MODULATOR_USER_CONFIG: quiet }, { MODULATOR_MODE: 'silent' }]) {
      Object.assign(env, hidden);
      assert.equal(session.status(), '');
      for (const name of Object.keys(hidden)) delete env[name];
    }
    await session.run('npm run typecheck', 0);
    await session.stop({ continuationActive: true });
    assert.match(session.status(), /allowed/);
  });

  it('refuses a call that a team rule forbids', async (t) => {
    const rule = {
      id: 'no-generated', pack: 'team', description: 'Protect generated files.',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const session = createSession(t, { files: { ...FILES, '.modulator/pack.json': JSON.stringify(pack) } });
    createTrustStore({ stateDir: session.stateDir }).approve({ repoPath: session.repo, pack });
    await session.start();
    const answer = await session.call('write_file', { Path: join(session.repo, 'generated/api.ts'), Content: 'x' });
    assert.deepEqual(Object.keys(answer), ['decision', 'reason']);
    assert.equal(answer.decision, 'deny');
    assert.match(answer.reason, /Generated file/);
  });

  it('says why a wrong setting stops the work, and denies calls', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: 'nurse' } });
    assert.match(textsOf(await session.start()).join(), /Invalid MODULATOR_ROLE "nurse"/);
    assert.equal((await session.run('ls', 0)).decision, 'deny');
  });
});
