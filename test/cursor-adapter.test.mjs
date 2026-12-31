// Run one case with node --test --test-name-pattern="<name>" test/cursor-adapter.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { handleHook } from '../src/adapters/claude-code/hook.mjs';
import { readClaudeCall, readClaudeResult } from '../src/adapters/claude-code/observations.mjs';
import { HOOK_PATH, readCursorPayload, writeCursorHooks } from '../src/adapters/cursor/index.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

const GOOD = 'export const answer: number = 1;\n';
const BAD = "export const answer: number = 'one';\n";
const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': GOOD,
};

/** One Cursor conversation: the real hook program in a real Git checkout, with the payloads of Cursor's CLI 2026.12.23. */
function createSession(t, { files = FILES, env = {}, args = ['build'] } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'cursor-adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const write = (path, text) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...rest) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...rest], { cwd });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');

  let calls = 0;
  const session = {
    cwd, stateDir,
    hook: (hook_event_name, fields = {}) => new Promise((done, fail) => {
      const child = spawn(process.execPath, [HOOK_PATH, ...args], {
        cwd, stdio: ['pipe', 'pipe', 'inherit'],
        env: { ...process.env, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', CURSOR_PROJECT_DIR: cwd, ...env },
      });
      let out = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.once('error', fail);
      child.once('close', () => done(JSON.parse(out)));
      child.stdin.end(JSON.stringify({
        conversation_id: 'conversation-1', generation_id: 'g', model: 'some-model', hook_event_name, cursor_version: '2026.12.23',
        workspace_roots: [cwd], user_email: 'person@example.com', transcript_path: null, ...fields,
      }));
    }),
    stop: (loop_count = 0, status = 'completed') => session.hook('stop', { status, loop_count }),
    async call(tool_name, tool_input, after) {
      const call = { tool_name, tool_input, tool_use_id: `call-${++calls}`, cwd: '' };
      const refused = await session.hook('preToolUse', call);
      if (refused.permission === 'deny') return refused;
      const { event = 'postToolUse', ...result } = after?.() ?? {};
      return session.hook(event, { ...call, duration: 12.5, ...result });
    },
    edit: (path, content) => session.call('Write', { file_path: join(cwd, path), content }, () => {
      write(path, content);
      return { tool_output: JSON.stringify({ file_path: join(cwd, path), success: true }) };
    }),
    run: (command, exitCode, fields = {}) => session.call('Shell', { command, cwd: '', timeout: 30_000 }, () => (exitCode
      ? { event: 'postToolUseFailure', error_message: 'src/app.ts(1,14): error TS2322', failure_type: 'error', is_interrupt: false }
      : { tool_output: JSON.stringify({ output: 'fine', exitCode: 0 }), ...fields })),
  };
  return session;
}

describe('Cursor payloads', () => {
  const outcome = (fields) => {
    const event = readCursorPayload({
      hook_event_name: 'postToolUse', conversation_id: 'c', workspace_roots: ['/p'], tool_name: 'Shell', tool_use_id: 't',
      tool_input: { command: 'npm test', timeout: 30_000 }, duration: 900, ...fields,
    });
    if (!event) return null;
    const { exitCode, isError, timedOut, cancelled } = readClaudeResult(event, readClaudeCall(event, '/p'));
    return { exitCode, isError, timedOut, cancelled };
  };
  const passed = { exitCode: 0, isError: false, timedOut: false, cancelled: false };
  const output = (exitCode) => JSON.stringify({ output: 'x', exitCode });

  it('takes a passed check only from a command that ended with exit code 0', () => {
    assert.deepEqual(outcome({ tool_output: output(0) }), passed);
    assert.deepEqual(outcome({ tool_output: output(0), duration: 30_002 }), { ...passed, exitCode: null }, 'it moved to the background');
    assert.deepEqual(outcome({ tool_output: 'not JSON' }), { ...passed, exitCode: null });
    assert.deepEqual(outcome({ tool_output: output(1) }), { ...passed, exitCode: 1, isError: true });
  });

  it('reads a failed, stopped and timed-out command, and ignores a refused one', () => {
    const failed = (fields) => outcome({ hook_event_name: 'postToolUseFailure', failure_type: 'error', ...fields });
    assert.deepEqual(failed({ error_message: '2 tests failed' }), { ...passed, exitCode: null, isError: true });
    assert.deepEqual(failed({ error_message: 'Command failed with exit code 5' }), { ...passed, exitCode: 5, isError: true });
    assert.deepEqual(failed({ error_message: 'Command was aborted', is_interrupt: true }), { ...passed, exitCode: null, isError: true, cancelled: true });
    assert.deepEqual(failed({ error_message: 'Command timed out after 30000ms', failure_type: 'timeout' }), { ...passed, exitCode: null, isError: true, timedOut: true });
    assert.equal(failed({ error_message: 'No.', failure_type: 'permission_denied' }), null);
  });
});

describe('Cursor hook process', { concurrency: 4 }, () => {
  it('holds a finish until the typecheck passes on the current code', async (t) => {
    const session = createSession(t);
    assert.match((await session.hook('sessionStart')).additional_context, /typecheck/);
    await session.edit('src/app.ts', BAD);
    assert.match((await session.stop()).followup_message, /ts-typecheck-before-finish/);
    await session.run('npm run typecheck', 2);
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    await session.run('npm run typecheck', 0, { duration: 30_001 });
    assert.match((await session.stop(1)).followup_message, /typecheck/, 'neither a failed nor an unfinished typecheck counts');
    await session.run('npm run typecheck', 0);
    assert.deepEqual(await session.stop(2), {});
  });

  it('does not continue a turn that the user stopped', async (t) => {
    const session = createSession(t);
    await session.edit('src/app.ts', BAD);
    assert.deepEqual(await session.stop(0, 'aborted'), {});
    assert.match((await session.stop()).followup_message, /typecheck/);
  });

  it('adds a reminder to a failed read', async (t) => {
    const session = createSession(t);
    await session.hook('sessionStart');
    const answer = await session.call('Read', { file_path: join(session.cwd, 'src/ap.ts') }, () => ({
      event: 'postToolUseFailure', error_message: `File not found: ${join(session.cwd, 'src/ap.ts')}`, failure_type: 'error',
    }));
    assert.match(answer.additional_context, /app\.ts/);
  });

  it('refuses to edit or delete a file that a team rule protects', async (t) => {
    const rule = {
      id: 'no-generated', pack: 'team', description: 'Protect generated files.',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const session = createSession(t, { files: { ...FILES, '.modulator/pack.json': JSON.stringify(pack) } });
    createTrustStore({ stateDir: session.stateDir }).approve({ repoPath: session.cwd, pack });
    for (const tool of ['Write', 'Delete']) {
      const answer = await session.call(tool, { file_path: join(session.cwd, 'generated/api.ts') });
      assert.equal(answer.permission, 'deny', tool);
      assert.match(answer.user_message, /Generated file/);
    }
  });

  it('uses the role of the command only when no variable sets one', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: 'chat' } });
    await session.edit('src/app.ts', BAD);
    assert.deepEqual(await session.stop(), {});
  });

  it('uses saved chat before the installed build fallback unless a variable chooses build', async (t) => {
    for (const role of [undefined, 'build']) {
      const env = role ? { MODULATOR_ROLE: role } : {};
      const session = createSession(t, { env });
      env.MODULATOR_USER_CONFIG = join(dirname(session.cwd), 'config.json');
      writeFileSync(env.MODULATOR_USER_CONFIG, '{"role":"chat"}');
      await session.edit('src/app.ts', BAD);
      assert.equal(Boolean((await session.stop()).followup_message), role === 'build');
    }
  });

  it('stays completely dormant by default (no role arg) until the build command turns checks on, for the edits after it', async (t) => {
    const session = createSession(t, { args: [] });
    assert.deepEqual(await session.hook('sessionStart'), {});
    assert.deepEqual(await session.hook('beforeSubmitPrompt', { prompt: 'Just chatting' }), {});
    assert.deepEqual(await session.edit('src/app.ts', BAD), {});
    assert.deepEqual(await session.stop(), {});
    assert.equal(existsSync(session.stateDir), false, 'dormant chat must not create state dir');
    await session.hook('beforeSubmitPrompt', { prompt: '/modulator-build spec.md' });
    assert.deepEqual(await session.stop(), {});
    await session.edit('src/app.ts', GOOD.replace('1', '2'));
    assert.match((await session.stop()).followup_message, /typecheck/);
  });

  it('acts once when the plugin and a hooks.json both run it', async (t) => {
    const env = {};
    const session = createSession(t, { env });
    writeCursorHooks(join(session.cwd, '.cursor/hooks.json'));
    assert.match((await session.hook('sessionStart')).additional_context, /typecheck/);
    env.CURSOR_PLUGIN_ROOT = '/plugin';
    assert.deepEqual(await session.hook('sessionStart', { conversation_id: 'conversation-2' }), {});
    rmSync(join(session.cwd, '.cursor'), { recursive: true });
    assert.match((await session.hook('sessionStart', { conversation_id: 'conversation-3' })).additional_context, /typecheck/);
  });

  it('keeps plugin tool observations when native Cursor hooks cover only some events and tools', async (t) => {
    const env = { CURSOR_PLUGIN_ROOT: '/plugin', CURSOR_PROJECT_DIR: undefined };
    const session = createSession(t, { env });
    const config = join(session.cwd, '.cursor/hooks.json');
    writeCursorHooks(config);
    const { hooks } = JSON.parse(readFileSync(config, 'utf8'));
    hooks.postToolUse[0].matcher = '^Shell$';
    writeFileSync(config, JSON.stringify({ version: 1, hooks: { stop: hooks.stop, postToolUse: hooks.postToolUse } }));

    await session.hook('sessionStart');
    await session.edit('src/app.ts', BAD);
    assert.deepEqual(await session.stop(), {}, 'the plugin leaves the stop hook to the native config');

    delete env.CURSOR_PLUGIN_ROOT;
    assert.match((await session.stop()).followup_message, /typecheck/, 'the native stop sees the plugin edit');
    await session.run('npm run typecheck', 0);
    assert.deepEqual(await session.stop(1), {}, 'the native stop sees the native check result');
  });

  it('leaves Cursor to its own adapter when Cursor runs the hooks for Claude Code', async (t) => {
    const { cwd, stateDir } = createSession(t);
    const env = { MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', CLAUDE_PROJECT_DIR: cwd };
    const event = { hook_event_name: 'SessionStart', session_id: 's', cwd };
    assert.deepEqual(await handleHook({ ...event, cursor_version: '2026.12.23' }, env), {});
    assert.ok((await handleHook(event, env)).hookSpecificOutput);
  });

  it('refuses calls while a setting is wrong, and says why', async (t) => {
    const session = createSession(t, { args: ['nurse'] });
    assert.match((await session.hook('sessionStart')).additional_context, /nurse/);
    assert.equal((await session.run('ls', 0)).permission, 'deny');
  });

  it('never stores the email address that Cursor sends', async (t) => {
    const session = createSession(t);
    await session.hook('sessionStart');
    await session.hook('beforeSubmitPrompt', { prompt: 'Do it.' });
    await session.edit('src/app.ts', BAD);
    await session.stop();
    const files = readdirSync(session.stateDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    assert.ok(files.length > 0);
    for (const file of files) assert.ok(!readFileSync(join(file.parentPath, file.name), 'utf8').includes('person@example.com'), file.name);
  });
});

describe('writeCursorHooks', () => {
  const folder = (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'cursor-hooks-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, '.cursor/hooks.json');
  };

  it('defaults written hooks to dormant chat (no hardcoded build role)', (t) => {
    const file = folder(t);
    writeCursorHooks(file);
    const { hooks } = JSON.parse(readFileSync(file, 'utf8'));
    assert.doesNotMatch(hooks.sessionStart[0].command, /\sbuild$/);
    assert.doesNotMatch(hooks.stop[0].command, /\sbuild$/);
  });

  it('keeps the other hooks, and replaces its own', (t) => {
    const file = folder(t);
    writeCursorHooks(file, { hookPath: '/old/src/adapters/cursor/hook.mjs' });
    const config = JSON.parse(readFileSync(file, 'utf8'));
    config.hooks.stop.unshift({ command: './mine.sh' });
    config.hooks.afterFileEdit = [{ command: './format.sh' }];
    writeFileSync(file, JSON.stringify(config));
    writeCursorHooks(file);
    const { hooks } = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(hooks.afterFileEdit, [{ command: './format.sh' }]);
    assert.equal(hooks.stop.length, 2);
    assert.equal(hooks.stop[0].command, './mine.sh');
    assert.ok(hooks.stop[1].command.includes(HOOK_PATH));
    assert.equal(hooks.preToolUse.length, 1);
  });

  it('refuses a .cursor link that would create hooks outside the project', { skip: process.platform === 'win32' }, (t) => {
    const file = folder(t);
    const external = dirname(folder(t));
    mkdirSync(external);
    symlinkSync(external, dirname(file));
    assert.throws(() => writeCursorHooks(file), /outside/);
    assert.equal(existsSync(join(external, 'hooks.json')), false);
  });

  it('leaves a linked hooks file and its target untouched', { skip: process.platform === 'win32' }, (t) => {
    const file = folder(t);
    mkdirSync(dirname(file));
    const target = join(dirname(file), 'other.json');
    const original = '{"version":1,"hooks":{}}';
    writeFileSync(target, original);
    symlinkSync(target, file);
    assert.throws(() => writeCursorHooks(file), /symlinks/);
    assert.equal(realpathSync(file), realpathSync(target));
    assert.equal(readFileSync(target, 'utf8'), original);
  });

  it('changes nothing when it cannot read the file', (t) => {
    const file = folder(t);
    mkdirSync(join(file, '..'));
    writeFileSync(file, '{ // comment\n}');
    assert.throws(() => writeCursorHooks(file), /Cannot read .*hooks\.json/);
    assert.equal(readFileSync(file, 'utf8'), '{ // comment\n}');
    assert.ok(existsSync(file));
  });
});
