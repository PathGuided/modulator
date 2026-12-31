import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { CLAUDE_CODE_HOST, handleHook } from '../src/adapters/claude-code/hook.mjs';
import { AGY_HOST } from '../src/adapters/agy/index.mjs';
import { describeSkippedChecks } from '../src/adapters/activity-line.mjs';
import { CODEX_HOST } from '../src/adapters/codex/index.mjs';
import { createIsolatedWorkspace } from '../src/adapters/pi/isolated-review.mjs';
import { captureBuildBaseline } from '../src/adapters/pi/session-commits.mjs';

// One case: node --test --test-name-pattern='<name>' test/hook-activity.test.mjs
const FILES = { 'pyproject.toml': '[tool.pytest.ini_options]\n', 'app.py': 'x = 1\n', 'spec.md': '# Spec\n' };

/** One session of a host in a real Git checkout with a Python project. */
function createSession(t, { host = CLAUDE_CODE_HOST, env = {}, pytest = true } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'hook-activity-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(outer, 'repo');
  mkdirSync(repo);
  for (const [path, text] of Object.entries(FILES)) writeFileSync(join(repo, path), text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');
  // The rule holds a finish only where pytest is installed. The check reads the PATH of this process.
  const bin = join(outer, 'bin');
  mkdirSync(bin);
  if (pytest) writeFileSync(join(bin, 'pytest'), '#!/bin/sh\n', { mode: 0o755 });
  const path = process.env.PATH;
  const launchers = ['pytest', 'pytest.exe', 'pytest.cmd', 'pytest.bat'];
  const searchPath = pytest ? path : path.split(delimiter)
    .filter((folder) => !launchers.some((launcher) => existsSync(join(folder, launcher))))
    .join(delimiter);
  process.env.PATH = [bin, searchPath].join(delimiter);
  t.after(() => { process.env.PATH = path; });
  let calls = 0;
  const settings = {
    PATH: process.env.PATH, HOME: outer, MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: join(outer, 'state'),
    CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: '/plugin', ...env,
  };
  const hook = (hook_event_name, fields = {}) =>
    handleHook({ session_id: 's', cwd: repo, hook_event_name, ...fields }, settings, host);
  const call = async (tool_name, tool_input, response) => {
    const fields = { tool_name, tool_input, tool_use_id: `c${++calls}` };
    await hook('PreToolUse', fields);
    return hook('PostToolUse', { ...fields, tool_response: response });
  };
  return {
    repo, outer, git, hook, settings,
    start: (source = 'startup') => hook('SessionStart', { source }),
    prompt: (prompt) => hook('UserPromptSubmit', { prompt }),
    stop: (stop_hook_active = false) => hook('Stop', { stop_hook_active }),
    edit(path, text) {
      writeFileSync(join(repo, path), text);
      return call('Write', { file_path: join(repo, path), content: text }, { type: 'update', filePath: join(repo, path) });
    },
    bash: (command, stdout = '') => call('Bash', { command }, { stdout, stderr: '', interrupted: false }),
  };
}
const line = (output) => /^Modulator · .*$/m.exec(output.systemMessage ?? '')?.[0] ?? null;

describe('the build command in the hooks', () => {
  it('shows a reviewer only the edits of the build beside untouched links that the copy omits', { skip: process.platform === 'win32' }, (t) => {
    const { repo, outer } = createSession(t);
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    symlinkSync('missing', join(repo, 'dangling'));
    symlinkSync(outer, join(repo, 'outside [1]'));
    writeFileSync(join(repo, 'spec.md'), '# Earlier edit\n');
    const store = join(outer, 'baseline');
    const baseline = { repo: store, ...captureBuildBaseline(repo, git('rev-parse', 'HEAD'), store) };
    writeFileSync(join(repo, 'app.py'), 'x = 2\n');
    const copy = createIsolatedWorkspace({ cwd: repo, scratchDir: join(outer, 'scratch'), baseline });
    t.after(copy.cleanup);
    assert.deepEqual(copy.omittedLinks.sort(), ['dangling', 'outside [1]']);
    assert.equal(execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: copy.workspacePath, encoding: 'utf8' }), 'app.py\n');
  });

  it('keeps baseline file deletions when the build replaces files or directories with omitted links', { skip: process.platform === 'win32' }, (t) => {
    const { repo, outer } = createSession(t);
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    const file = join(repo, 'local-file');
    const dir = join(repo, 'local-dir');
    mkdirSync(dir);
    writeFileSync(file, 'previous file');
    writeFileSync(join(dir, 'nested.txt'), 'previous directory member');
    const store = join(outer, 'baseline');
    const baseline = { repo: store, ...captureBuildBaseline(repo, git('rev-parse', 'HEAD'), store) };
    rmSync(file);
    rmSync(dir, { recursive: true });
    symlinkSync('missing', file);
    symlinkSync(outer, dir);
    const copy = createIsolatedWorkspace({ cwd: repo, scratchDir: join(outer, 'scratch'), baseline });
    t.after(copy.cleanup);
    assert.deepEqual(copy.omittedLinks.sort(), ['local-dir', 'local-file']);
    assert.equal(execFileSync('git', ['diff', '--name-status', 'HEAD'], { cwd: copy.workspacePath, encoding: 'utf8' }),
      'D\tlocal-dir/nested.txt\nD\tlocal-file\n');
  });

  it('holds a finish until the check passes, without any role setting', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.prompt('/modulator:build spec.md');
    await session.edit('app.py', 'x = 2\n');
    const held = await session.stop();
    assert.equal(held.decision, 'block');
    assert.match(line(held), /finish held/);
    await session.bash('pytest', '1 passed');
    const released = await session.stop(true);
    assert.equal(released.decision, undefined);
    assert.match(line(released), /allowed/);
  });

  it('leaves edits from before the command out of the build', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.prompt('Change x');
    await session.edit('app.py', 'x = 2\n');
    assert.equal((await session.stop()).decision, undefined);
    await session.prompt('/modulator:build spec.md');
    await session.bash('pwd');
    assert.equal((await session.stop()).decision, undefined);
    await session.edit('app.py', 'x = 3\n');
    assert.equal((await session.stop()).decision, 'block');
  });

  it('prunes expired sessions only when a command activates the hooks', async t => {
    const session = createSession(t);
    const dir = join(session.settings.MODULATOR_STATE_DIR, 'claude-code-sessions');
    mkdirSync(dir, { recursive: true });
    const stale = join(dir, 'expired.json');
    writeFileSync(stale, '{}');
    utimesSync(stale, 1, 1);
    await session.start();
    assert.ok(existsSync(stale));
    await session.prompt('/modulator:build spec.md');
    assert.equal(existsSync(stale), false);
  });

  it('gives the start text of a build when it is the first prompt', async (t) => {
    const chat = createSession(t);
    const build = createSession(t, { env: { MODULATOR_ROLE: 'build' } });
    const expected = (await build.start()).hookSpecificOutput?.additionalContext;
    await chat.start();
    const text = (await chat.prompt('/modulator:build spec.md')).hookSpecificOutput?.additionalContext;
    assert.ok(expected);
    assert.equal(text, expected.replaceAll(build.repo, chat.repo));
  });

  it('does nothing when Modulator is off', async (t) => {
    const session = createSession(t, { env: { MODULATOR_MODE: 'off' } });
    assert.deepEqual(await session.prompt('/modulator:build spec.md'), {});
  });
});

describe('the activity line in the hooks', () => {
  it('is never part of the text for the model', async (t) => {
    const session = createSession(t);
    const outputs = [await session.start(), await session.prompt('/modulator:build spec.md'), await session.edit('app.py', 'x = 2\n'), await session.stop()];
    assert.ok(outputs.filter(line).length >= 3);
    for (const { systemMessage, ...forModel } of outputs) assert.doesNotMatch(JSON.stringify(forModel), /Modulator ·/);
  });

  it('is off in silent mode and with notices turned off, which keeps the checks', async (t) => {
    for (const notices of [true, false]) {
      const session = createSession(t, { env: notices ? { MODULATOR_MODE: 'silent' } : {} });
      if (!notices) {
        session.settings.MODULATOR_USER_CONFIG = join(session.outer, 'own.json');
        writeFileSync(session.settings.MODULATOR_USER_CONFIG, '{"notices":"off"}');
      }
      const outputs = [await session.start(), await session.prompt('/modulator:build spec.md'), await session.edit('app.py', 'x = 2\n'), await session.stop()];
      assert.deepEqual(outputs.map(line), [null, null, null, null]);
      assert.equal(outputs[3].decision, notices ? undefined : 'block');
    }
  });

  it('holds a finish with the role of the user config, unless a variable chooses chat', async (t) => {
    for (const role of [undefined, 'chat']) {
      const session = createSession(t, role ? { env: { MODULATOR_ROLE: role } } : {});
      session.settings.MODULATOR_USER_CONFIG = join(session.outer, 'own.json');
      writeFileSync(session.settings.MODULATOR_USER_CONFIG, '{"role":"build"}');
      await session.start();
      await session.prompt('Change x');
      await session.edit('app.py', 'x = 2\n');
      assert.equal((await session.stop()).decision, role ? undefined : 'block');
    }
  });

  it('uses the checkout boundary for the activity line preference', async (t) => {
    const session = createSession(t, { env: { MODULATOR_ROLE: 'build' } });
    session.settings.MODULATOR_USER_CONFIG = join(session.repo, 'own.json');
    writeFileSync(session.settings.MODULATOR_USER_CONFIG, '{"notices":"off"}');
    assert.match(line(await session.start()), /on/);

    session.settings.MODULATOR_USER_CONFIG = join(session.outer, 'own.json');
    writeFileSync(session.settings.MODULATOR_USER_CONFIG, '{"notices":"off"}');
    assert.equal(line(await session.start()), null);
    await session.prompt('Change x');
    await session.edit('app.py', 'x = 2\n');
    const held = await session.stop();
    assert.equal(held.decision, 'block');
    assert.equal(line(held), null);
  });

  it('stays completely dormant in chat with zero notices, rules, or state until build is invoked', async (t) => {
    const session = createSession(t);
    assert.deepEqual(await session.start(), {});
    assert.deepEqual(await session.prompt('Change x'), {});
    assert.deepEqual(await session.edit('app.py', 'x = 2\n'), {});
    assert.deepEqual(await session.stop(), {});
    assert.equal(existsSync(join(session.outer, 'state')), false, 'dormant chat must not create state files or records');
  });

  it('says once that nothing checked a build whose tool is not installed', async (t) => {
    const session = createSession(t, { pytest: false });
    await session.prompt('/modulator:build spec.md');
    assert.equal(line(await session.stop()), null); // Nothing changed yet.
    await session.prompt('Continue');
    await session.edit('app.py', 'x = 2\n');
    const finish = await session.stop();
    assert.equal(finish.decision, undefined);
    assert.match(line(finish), /pytest/);
    assert.equal(line(await session.stop()), null);
  });

  it('reports only new reasons as the set of skipped checks changes', () => {
    const seen = new Set();
    const isNew = (reason) => {
      if (seen.has(reason)) return false;
      seen.add(reason);
      return true;
    };
    const facts = { python_checker_missing: 'a'.repeat(150), ts_checker_missing: 'no TypeScript compiler' };
    assert.ok(describeSkippedChecks(facts, ['python'], { isNew }));
    const next = describeSkippedChecks(facts, ['python', 'ts'], { isNew });
    assert.match(next, /no TypeScript compiler/);
    assert.doesNotMatch(next, /a{20}/);
    assert.equal(describeSkippedChecks(facts, ['python', 'ts'], { isNew }), null);
  });

  for (const committed of [false, true]) {
    it(`reports a skipped check when an ${committed ? 'already committed' : 'uncommitted'} edit exceeds the input limit`, async (t) => {
      const session = createSession(t);
      await session.prompt('/modulator:build spec.md');
      await session.prompt('Make the edit');
      truncateSync(join(session.repo, 'app.py'), 17 * 1024 * 1024);
      if (committed) {
        session.git('add', '--', 'app.py');
        session.git('commit', '-qm', 'Enlarge the fixture');
      }
      const finish = await session.stop();
      assert.equal(finish.decision, undefined);
      assert.match(finish.systemMessage, /more than 16 MiB/);
    });
  }

  it('stays out of hosts that would pass it to the model', async (t) => {
    const env = { MODULATOR_ROLE: 'build' };
    const [codex, agy] = [CODEX_HOST, AGY_HOST].map((host) => createSession(t, { host: { ...host, projectDir: (own) => own.CLAUDE_PROJECT_DIR }, env }));
    assert.match(line(await codex.start()), /on/);
    assert.equal(line(await agy.start()), null);
  });
});
