// `modulator doctor`, `status` and `summary --follow`, in throwaway home folders.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { describeActivity } from '../src/adapters/activity-line.mjs';
import { isSupportedDshVersion, parseDshVersion } from '../src/cli/doctor.mjs';
import { createFollower } from '../src/cli/follow.mjs';
import { adapterPaths } from '../src/cli/hosts.mjs';
import { createRecordStore } from '../src/packs/index.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI = join(ROOT, 'src', 'cli', 'modulator.mjs');
const hookOf = (adapter) => join(ROOT, 'src', 'adapters', adapter, 'hook.mjs');
const GONE = '/nowhere/modulator';
const posix = { skip: process.platform === 'win32' && 'the host commands are shell scripts' };

/** A home folder, a project and a PATH that holds `node` and the named host commands. */
function sandbox(t, commands = []) {
  const base = mkdtempSync(join(tmpdir(), 'modulator-doctor-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const project = join(base, 'project');
  const bin = join(base, 'bin');
  for (const dir of [home, project, bin]) mkdirSync(dir);
  const write = (path, content) => {
    const file = resolve(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  };
  const command = (name, script = '') => chmodSync(write(join(bin, name), `#!/bin/sh\n${script}\n`), 0o755);
  command('node', `exec "${process.execPath}" "$@"`);
  for (const name of commands) command(name);
  const env = { HOME: home, PATH: [bin, '/usr/bin', '/bin'].join(delimiter) };
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: project, env, encoding: 'utf8', timeout: 30_000 });
  const doctor = (extra = {}) => {
    Object.assign(env, extra);
    const result = run('doctor', '--json');
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    const failures = report.checks.filter(({ status }) => status === 'fail');
    assert.equal(result.status, failures.length ? 1 : 0);
    return { ...report, failures, output: result.stdout };
  };
  return { base, home, project, env, write, command, run, doctor };
}

const claudeSettings = (hook, extra = {}) => ({
  hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node', args: [hook] }] }] }, ...extra,
});
const claudePlugin = (box, { enabled = true } = {}) => {
  const installPath = join(box.home, '.claude', 'plugins', 'cache', 'market', 'modulator', '1.0.0');
  box.write(join(installPath, 'hooks', 'hooks.json'), claudeSettings('${CLAUDE_PLUGIN_ROOT}/src/adapters/claude-code/hook.mjs'));
  box.write(join(installPath, 'src', 'adapters', 'claude-code', 'hook.mjs'), '');
  box.write('.claude/plugins/installed_plugins.json', { version: 2, plugins: { 'modulator@market': [{ scope: 'user', installPath }] } });
  box.write('.claude/settings.json', { enabledPlugins: { 'modulator@market': enabled } });
  return installPath;
};

test('a Claude Code plugin from a local marketplace fails when its folder is gone', posix, (t) => {
  const box = sandbox(t, ['claude']);
  const installPath = claudePlugin(box);
  const path = join(box.home, 'modulator-plugins');
  box.write('.claude/plugins/installed_plugins.json', { version: 2, plugins: {
    'modulator@market': [{ scope: 'user', installPath, entryDeclarations: { relativeSource: './claude-code' } }],
  } });
  box.write('.claude/plugins/known_marketplaces.json', { market: { source: { source: 'directory', path } } });
  const [failure] = box.doctor().failures;
  assert.ok(failure.fix.includes(path));
  cpSync(installPath, join(path, 'claude-code'), { recursive: true });
  assert.deepEqual(box.doctor().failures, []);
});

test('a clean machine has nothing to fix', posix, (t) => {
  const { doctor } = sandbox(t, ['claude', 'codex']);
  assert.deepEqual(doctor().failures, []);
});

test('finds the adapter file in quoted, unquoted and argument forms', () => {
  const file = '/a b/src/adapters/codex/hook.mjs';
  for (const value of [file, `node '${file}'`, `node "${file}"`]) assert.deepEqual(adapterPaths(value, 'codex'), [file]);
  assert.deepEqual(adapterPaths(`node '/o'\\''k/src/adapters/codex/hook.mjs' build`, 'codex'), ["/o'k/src/adapters/codex/hook.mjs"]);
  assert.deepEqual(adapterPaths('node /x/src/adapters/codex/hook.mjs', 'cursor'), []);
});

test('a hook path that no longer exists fails, and the path in the fix passes', posix, (t) => {
  const box = sandbox(t, ['claude']);
  const settings = box.write('.claude/settings.json', claudeSettings(`${GONE}/src/adapters/claude-code/hook.mjs`));
  const [failure, ...rest] = box.doctor().failures;
  assert.equal(rest.length, 0);
  assert.ok(failure.fix.includes(hookOf('claude-code')) && failure.fix.includes(settings));
  box.write(settings, claudeSettings(hookOf('claude-code')));
  assert.deepEqual(box.doctor().failures, []);
});

test('settings hooks beside a plugin are two copies, and a disabled plugin is not', posix, (t) => {
  const box = sandbox(t, ['claude']);
  claudePlugin(box);
  assert.deepEqual(box.doctor().failures, []);
  box.write(join(box.project, '.claude', 'settings.json'), claudeSettings(hookOf('claude-code')));
  assert.equal(box.doctor().failures.length, 1);
  box.write(join(box.project, '.claude', 'settings.local.json'), { enabledPlugins: { 'modulator@market': false } });
  assert.deepEqual(box.doctor().failures, []);
});

test('the same hooks in two Claude Code settings files run once', posix, (t) => {
  const box = sandbox(t, ['claude']);
  for (const file of ['.claude/settings.json', join(box.project, '.claude', 'settings.json')]) box.write(file, claudeSettings(hookOf('claude-code')));
  assert.deepEqual(box.doctor().failures, []);
});

test('a plugin whose folder is gone fails', posix, (t) => {
  const box = sandbox(t, ['claude']);
  rmSync(claudePlugin(box), { recursive: true });
  assert.equal(box.doctor().failures.length, 1);
});

test('Cursor duplicates depend on the third-party setting', posix, (t) => {
  const box = sandbox(t, ['claude', 'cursor-agent']);
  box.write('.claude/settings.json', claudeSettings(hookOf('claude-code')));
  assert.deepEqual(box.doctor().failures, []);
  box.write('.cursor/hooks.json', { version: 1, hooks: { stop: [{ command: `node '${hookOf('cursor')}' build` }] } });
  const report = box.doctor();
  assert.deepEqual(report.failures, []);
  assert.ok(report.checks.some(({ status, message }) => status === 'unknown' && message.includes('Include Third-Party')));
});

test('DeepSeek Harness checks duplicates within the selected profile', posix, (t) => {
  const box = sandbox(t, ['dsh']);
  const patch = `plugin: "${join(ROOT, 'src', 'adapters', 'dsh', 'plugin.mjs')}"\n`;
  box.write('.dsh/profiles/headless/cordis.patch.yml', patch);
  box.write('.dsh/profiles/terminal/cordis.patch.yml', patch);
  assert.deepEqual(box.doctor().failures, []);

  box.write('.dsh/profiles/headless/package.json', { dependencies: { '@pathguided/modulator': '*' } });
  const [duplicate] = box.doctor().failures;
  assert.match(duplicate.message, /set up twice/);
  assert.match(duplicate.message, /headless/);
  assert.doesNotMatch(duplicate.message, /terminal/);
});

test('Kilo Code that loads the OpenCode plugin and its own fails', posix, (t) => {
  const box = sandbox(t, ['opencode', 'kilo']);
  const plugin = (adapter) => `file://${join(ROOT, 'src', 'adapters', adapter, 'plugin.mjs')}`;
  box.write(join(box.project, 'opencode.json'), `{\n  // comment\n  "plugin": ["${plugin('opencode')}",],\n}`);
  assert.deepEqual(box.doctor().failures, []);
  box.write('.config/kilo/kilo.jsonc', { plugin: [[plugin('kilo'), { role: 'build' }]] });
  assert.equal(box.doctor().failures.length, 1);
});

test('Codex: a plugin and hooks are found, trust is not known, and unknown is no failure', posix, (t) => {
  const box = sandbox(t, ['codex']);
  const cache = join(box.home, 'codex', 'plugins', 'cache', 'market', 'modulator', '1.0.0');
  box.write(join(cache, '.codex-plugin', 'plugin.json'), { name: 'modulator', hooks: './hooks/codex.json' });
  box.write(join(cache, 'hooks', 'codex.json'), { hooks: { Stop: [{ hooks: [{ command: 'node "${PLUGIN_ROOT}/src/adapters/codex/hook.mjs"' }] }] } });
  box.write(join(cache, 'src', 'adapters', 'codex', 'hook.mjs'), '');
  box.write('codex/config.toml', '[plugins."modulator@market"]\nenabled = true\n');
  const report = box.doctor({ CODEX_HOME: join(box.home, 'codex') });
  assert.deepEqual(report.failures, []);
  assert.ok(report.checks.some(({ status }) => status === 'unknown'));
  box.write('codex/config.toml', `[plugins."modulator@market"]\nenabled = true\n[features]\nx=1\n[[hooks.Stop]]\nhooks=[{type="command",command="node '${hookOf('codex')}'"}]\n`);
  assert.equal(box.doctor().failures.length, 1);
});

test('Pi: a moved checkout fails, a package to download does not, and two sources do', posix, (t) => {
  const box = sandbox(t, ['pi']);
  const settings = (packages) => box.write('agent/settings.json', { packages });
  settings([`${GONE}`]);
  assert.equal(box.doctor({ PI_CODING_AGENT_DIR: join(box.home, 'agent') }).failures.length, 1);
  settings([join(box.home, 'some-copy')]); // Nothing says what the missing folder held.
  const unnamed = box.doctor();
  assert.deepEqual(unnamed.failures, []);
  assert.ok(unnamed.checks.some(({ status }) => status === 'unknown'));
  settings(['git:github.com/PathGuided/modulator@v1', 'npm:pi-modulated-subagents']);
  assert.deepEqual(box.doctor().failures, []);
  settings(['git:github.com/PathGuided/modulator', ROOT]);
  assert.equal(box.doctor().failures.length, 1);
});

test('Antigravity CLI: a moved checkout fails unless the plugin is off', posix, (t) => {
  const box = sandbox(t, ['agy']);
  const hooks = box.write('.gemini/config/plugins/modulator/hooks.json', { modulator: { Stop: [{ command: `node '${GONE}/src/adapters/agy/hook.mjs'` }] } });
  const [failure, ...rest] = box.doctor().failures;
  assert.equal(rest.length, 0);
  assert.ok(failure.fix.includes(hooks) && failure.fix.includes(hookOf('agy')));
  box.write('.gemini/config/config.json', { plugins: { modulator: { enabled: false } } });
  assert.deepEqual(box.doctor().failures, []);
});

test('omp, Cline and dsh: files that lead to a moved checkout fail', posix, (t) => {
  const box = sandbox(t, ['omp', 'cline', 'dsh']);
  box.write('.omp/agent/config.yml', `extensions:\n  - ${GONE}/src/adapters/omp/extension.mjs\n`);
  box.write('.cline/plugins/modulator.js', `export { modulator as default } from "${GONE}/src/adapters/cline/plugin.js";\n`);
  box.write('modulator-patch.yml', `- insert:\n    - id: modulator\n      name: "${GONE}/src/adapters/dsh/plugin.mjs"\n`);
  assert.equal(box.doctor().failures.length, 3);
});

test('a Cline plugin from npm is found below the package file of Cline', posix, (t) => {
  const box = sandbox(t, ['cline']);
  const dir = '.cline/plugins/_installed/npm/pathguided-modulator-1a2b';
  const copy = `${dir}/package/node_modules/@pathguided/modulator`;
  box.write(`${dir}/package.json`, { name: '@pathguided/modulator', private: true });
  box.write(`${dir}/package/package.json`, { name: 'cline-plugin-install', private: true });
  box.write(`${copy}/package.json`, { name: '@pathguided/modulator' });
  box.write(`${copy}/src/adapters/cline/plugin.js`, '');
  const { failures, output } = box.doctor();
  assert.deepEqual(failures, []);
  assert.ok(output.includes(copy));
});

test('Hermes: a dangling link and a plugin that is not enabled fail', posix, (t) => {
  const box = sandbox(t, ['hermes']);
  const link = join(box.home, '.hermes', 'plugins', 'modulator');
  box.write('.hermes/config.yaml', 'plugins:\n  enabled:\n    - modulator\n');
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(`${GONE}/src/adapters/hermes`, link);
  assert.equal(box.doctor().failures.length, 1);
  unlinkSync(link);
  symlinkSync(join(ROOT, 'src', 'adapters', 'hermes'), link);
  assert.deepEqual(box.doctor().failures, []);
  box.write('.hermes/config.yaml', 'plugins:\n  enabled: [google]\n  disabled: [modulator]\n');
  assert.equal(box.doctor().failures.length, 1);
});

test('old Node.js on PATH, a state folder in the project and broken configs fail', posix, (t) => {
  const box = sandbox(t);
  box.command('node', 'echo v18.0.0');
  assert.equal(box.doctor().failures.length, 1);
  box.command('node', `exec "${process.execPath}" "$@"`);
  assert.equal(box.doctor({ MODULATOR_STATE_DIR: join(box.project, 'state') }).failures.length, 1);
  delete box.env.MODULATOR_STATE_DIR;
  box.write('.config/modulator/config.json', '{ not json');
  box.write(join(box.project, '.modulator', 'config.json'), '{ not json');
  assert.equal(box.doctor().failures.length, 2);
});

test('neither command prints what else is in a host file', posix, (t) => {
  const box = sandbox(t, ['claude', 'codex']);
  box.write('.claude/settings.json', claudeSettings(hookOf('claude-code'), { env: { ANTHROPIC_API_KEY: 'sk-secret-1', CUSTOM_MODULATOR_API_KEY: 'sk-secret-3', MODULATOR_ROLE: 'build' } }));
  box.write('.codex/config.toml', 'api_key = "sk-secret-2\n[broken');
  const output = box.doctor().output + box.run('status', '--json').stdout + box.run('status').stdout + box.run('doctor').stdout;
  assert.ok(!output.includes('sk-secret'));
  assert.ok(output.includes('MODULATOR_ROLE=build'));
});

// ---------------- Records ----------------

const record = (id, {
  session = 'session-1', seq = 1, rule = 'edit-mismatch', pack = 'pathguided-universal', layer = 'universal', action = 'tell',
  target = 'output', delivery = 'delivered', response = 'incomplete', suppressed = null,
} = {}) => ({
  schema_version: 'pathguided-modulator-record/v2', record_id: `sha256:${id.padStart(64, '0')}`, session_id: session,
  phase: 'build-1', role: 'build', mode: 'active',
  opportunity: {
    event_type: action === 'refuse' ? 'finish' : 'tool_result', turn: 1, seq, call_id: null, rule_id: rule, pack_id: pack,
    pack_layer: layer, pack_version: '2.0.0', pack_digest: `sha256:${'0'.repeat(64)}`, engine_version: '2.0.0',
    model: 'unknown-model', normalized_model: 'unknown-model', action_type: action, target, obligation_armed: false, obligation_id: null,
  },
  decision: { status: suppressed ? 'suppressed' : 'selected', suppression_reason: suppressed },
  delivery: { status: delivery, injected_bytes: 0, proposed_bytes: 0, prompt_position: 'turn_tail' },
  response: { status: response, expected_within_turns: 3, deadline_turn: 4, cleared_finish_gate: false },
  cost: { direct: { injected_bytes: 0, elapsed_ms: 0 }, total: {} },
  trace: { incomplete: false, redacted: false, replayable: true },
});

function records(box) {
  const stateDir = join(box.home, '.local', 'state', 'modulator');
  const recordsDir = join(stateDir, 'records');
  const storeFor = (project) => createRecordStore({ stateDir, recordsDir, repoPath: project });
  return { stateDir, recordsDir, storeFor };
}

test('follow reports each new delivered action of this project once', (t) => {
  const box = sandbox(t);
  const { stateDir, recordsDir, storeFor } = records(box);
  const own = storeFor(box.project);
  own.write(record('1'));
  const poll = createFollower({ recordsDir, stateDir, root: box.project, describeRule: () => undefined });
  assert.deepEqual(poll(), []);

  own.write(record('1', { response: 'within_window' })); // The old record changes its state.
  own.write(record('2', { seq: 2, delivery: 'proposed' }));
  assert.deepEqual(poll(), []);
  own.write(record('2', { seq: 2 })); // Delivered now.
  own.write(record('3', { seq: 3, rule: 'missing-path' }));
  storeFor(join(box.base, 'other')).write(record('4', { session: 'elsewhere' }));
  assert.equal(poll().length, 2);
  own.write(record('3', { seq: 3, rule: 'missing-path', response: 'late_pass' }));
  assert.deepEqual(poll(), []);

  // A half-written record counts once it is complete.
  const file = join(recordsDir, 'session-1.jsonl');
  const line = JSON.stringify(record('5', { seq: 5 }));
  appendFileSync(file, line.slice(0, 40));
  assert.deepEqual(poll(), []);
  appendFileSync(file, `${line.slice(40)}\n`);
  assert.equal(poll().length, 1);

  own.prune({ maxRecords: 1 });
  assert.deepEqual(poll(), []);
});

test('follow reports a combined hold like a host, and once that all its checks passed', (t) => {
  const box = sandbox(t);
  const { stateDir, recordsDir, storeFor } = records(box);
  const poll = createFollower({ recordsDir, stateDir, root: box.project, describeRule: () => undefined });
  poll();
  const own = storeFor(box.project);
  const hold = (response) => record('1', {
    rule: 'ts-typecheck-before-finish', pack: 'pathguided-stack-typescript-node', layer: 'stack', action: 'refuse', target: 'finish', response,
  });
  const second = (response) => record('2', {
    rule: 'go-check-before-finish', pack: 'pathguided-stack-go', layer: 'stack', action: 'refuse', target: 'finish', response,
    delivery: 'not_attempted', suppressed: 'conflict_combined_finish_refusal',
  });
  own.write(second('incomplete'));
  own.write(hold('incomplete'));
  assert.deepEqual(poll(), [describeActivity([hold().opportunity], [{ rule_id: hold().opportunity.rule_id, status: 'delivered' }], {
    records: [hold(), second()],
  })]);
  own.write(hold('late_pass'));
  assert.deepEqual(poll(), []); // The other rule still holds it.
  own.write(second('late_pass'));
  assert.equal(poll().length, 1);
  own.write(second('late_pass'));
  assert.deepEqual(poll(), []);
});

test('follow does not report a pass when retention removes an unresolved hold', (t) => {
  const box = sandbox(t);
  const { stateDir, recordsDir, storeFor } = records(box);
  const own = storeFor(box.project);
  const poll = createFollower({ recordsDir, stateDir, root: box.project, describeRule: () => undefined });
  poll();
  own.write(record('1', { action: 'refuse', target: 'finish' }));
  own.write(record('2', { seq: 2 }));
  assert.equal(poll().length, 2);
  own.prune({ maxRecords: 1 });
  assert.deepEqual(poll(), []);
});

test('status and follow skip linked storage files', posix, (t) => {
  const box = sandbox(t);
  const { recordsDir, stateDir } = records(box);
  const file = join(recordsDir, 'session-1.jsonl');
  const content = box.write('other.jsonl', JSON.stringify(record('1')) + '\n');
  mkdirSync(recordsDir, { recursive: true });
  symlinkSync(content, file);
  box.write(join(recordsDir, 'session-1.project'), realpathSync.native(box.project) + '\n');
  const poll = createFollower({ recordsDir, stateDir, root: box.project, describeRule: () => undefined });
  assert.deepEqual(poll(), []);
  assert.equal(JSON.parse(box.run('status', '--json').stdout).last_session, null);

  unlinkSync(file);
  box.write(file, JSON.stringify(record('2')) + '\n');
  assert.equal(poll().length, 1);
});

test('follow names the host that keeps a session file, also for records without a noted project', (t) => {
  const box = sandbox(t);
  const { stateDir, recordsDir } = records(box);
  const poll = createFollower({ recordsDir, stateDir, root: box.project, describeRule: () => undefined });
  poll();
  box.write(join(stateDir, 'codex-sessions', 'session-1.json'), { version: 1, session_id: 'session-1', root: box.project });
  box.write(join(recordsDir, 'session-1.jsonl'), `${JSON.stringify(record('1'))}\n`);
  assert.match(poll()[0], /codex/);
});

test('status shows the last session of this project only', posix, (t) => {
  const box = sandbox(t);
  const { storeFor } = records(box);
  storeFor(box.project).write(record('1', { session: 'mine' }));
  storeFor(join(box.base, 'other')).write(record('2', { session: 'theirs' }));
  const userConfig = box.write('.config/modulator/config.json', { notices: 'off' });
  const status = JSON.parse(box.run('status', '--json').stdout);
  assert.equal(status.last_session.session_id, 'mine');
  assert.equal(status.settings.role.value, 'chat');
  assert.deepEqual(status.settings.notices, { value: 'off', source: userConfig });
});

test('follow ends on Ctrl+C', posix, async (t) => {
  const box = sandbox(t);
  const child = spawn(process.execPath, [CLI, 'summary', '--follow'], { cwd: box.project, env: box.env });
  await new Promise((done) => child.stderr.once('data', done));
  child.kill('SIGINT');
  assert.equal(await new Promise((done) => child.once('close', (code, signal) => done(signal ?? code))), 0);
});

test('a closed pipe ends follow and other commands without an error', posix, async (t) => {
  const box = sandbox(t);
  const { storeFor } = records(box);
  const ends = async (args, produce = () => {}) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: box.project, env: box.env });
    child.stdout.destroy();
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    const timer = setInterval(produce, 300);
    const code = await new Promise((done) => child.once('close', done));
    clearInterval(timer);
    assert.equal(code, 0, stderr);
    assert.doesNotMatch(stderr, /EPIPE/);
  };
  await ends(['detectors']);
  let id = 0;
  const own = storeFor(box.project);
  await ends(['summary', '--follow'], () => own.write(record(String(++id), { seq: id })));
});

test('DeepSeek Harness version parsing and shared range check reject malformed SemVer', () => {
  assert.equal(parseDshVersion('0.3.0-rc.5\n'), '0.3.0-rc.5');
  assert.equal(parseDshVersion('dsh v0.4.0-rc.1'), '0.4.0-rc.1');
  assert.equal(parseDshVersion('@deepseek-ai/dsh@0.4.0-rc.1'), '0.4.0-rc.1');
  assert.equal(parseDshVersion('dsh/0.4.0+build.1'), '0.4.0+build.1');
  for (const malformed of ['', '0.4.0-rc.01', '0.4.0-rc..1', '0.4.0-', '01.4.0', 'dsh 0.4.0-rc.01', '0.4.0-rc.01 (node 24.24.0)']) {
    assert.equal(parseDshVersion(malformed), null, malformed);
    assert.equal(isSupportedDshVersion(malformed), false, malformed);
  }

  for (const okVer of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0-rc.10', '0.4.0', '0.4.1-alpha.1', '0.4.9']) {
    assert.equal(isSupportedDshVersion(okVer), true, okVer);
  }
  for (const badVer of ['0.3.0-rc.5', '0.3.9', '0.4.0-alpha.1', '0.4.0-rc.0', '0.5.0-0', '0.5.0-rc.1', '0.5.0', '1.0.0']) {
    assert.equal(isSupportedDshVersion(badVer), false, badVer);
  }
  // Range bounds (including || unions) come from the range string rather than hard-coded numbers.
  assert.equal(isSupportedDshVersion('0.5.0-rc.1', '>=0.5.0-rc.1 <0.6.0-0'), true);
  assert.equal(isSupportedDshVersion('0.4.9', '>=0.5.0-rc.1 <0.6.0-0'), false);
  assert.equal(isSupportedDshVersion('0.6.0', '>=0.4.0-rc.1 <0.5.0-0 || >=0.6.0 <0.7.0-0'), true);
  assert.equal(isSupportedDshVersion('0.5.0', '>=0.4.0-rc.1 <0.5.0-0 || >=0.6.0 <0.7.0-0'), false);
});

test('doctor handles disabled vs enabled dsh-modulator bundles, explicit patches, both range sides, and malformed versions', posix, (t) => {
  const box = sandbox(t, ['dsh']);
  box.command('dsh', 'echo 0.3.0-rc.5');

  // 1. Not set up: notice only, exit 0.
  const unconfigured = box.doctor();
  assert.deepEqual(unconfigured.failures, []);
  assert.ok(unconfigured.checks.some(({ status, message }) =>
    status === 'none' && message.includes('0.3.0-rc.5') && message.includes('Install a dsh version matching >=0.4.0-rc.1 <0.5.0-0.')));

  // 2. Installed in dependencies but disabled in dsh.profile.bundles: notice only, exit 0.
  box.write('.dsh/profiles/headless/package.json', {
    dependencies: { 'dsh-modulator': 'file:../modulator-plugins/dsh' },
    dsh: { profile: { bundles: [] } },
  });
  const disabled = box.doctor();
  assert.deepEqual(disabled.failures, []);
  assert.ok(disabled.checks.some(({ status, message }) => status === 'none' && message.includes('turned off there')));
  assert.ok(disabled.checks.some(({ status, message }) =>
    status === 'none' && message.includes('0.3.0-rc.5') && message.includes('Install a dsh version matching >=0.4.0-rc.1 <0.5.0-0.')));

  // 3. Enabled in dsh.profile.bundles: fails with exit 1.
  box.write('.dsh/profiles/headless/package.json', {
    dependencies: { 'dsh-modulator': 'file:../modulator-plugins/dsh' },
    dsh: { profile: { bundles: ['dsh-modulator'] } },
  });
  const [belowFail] = box.doctor().failures;
  assert.match(belowFail.message, /0\.3\.0-rc\.5/);
  assert.match(belowFail.message, />=0\.4\.0-rc\.1 <0\.5\.0-0/);
  assert.equal(belowFail.fix, 'Install a dsh version matching >=0.4.0-rc.1 <0.5.0-0.');

  // 4. Above upper bound (0.5.0): same range-neutral advice, does not tell user to upgrade.
  box.command('dsh', 'echo 0.5.0');
  const [aboveFail] = box.doctor().failures;
  assert.match(aboveFail.message, /0\.5\.0/);
  assert.equal(aboveFail.fix, 'Install a dsh version matching >=0.4.0-rc.1 <0.5.0-0.');
  assert.doesNotMatch(aboveFail.fix, /upgrade/i);

  // 5. Malformed version on active setup follows the unparseable-output (unknown) path, not ok.
  box.command('dsh', 'echo 0.4.0-rc.01');
  const malformed = box.doctor();
  assert.deepEqual(malformed.failures, []);
  assert.ok(malformed.checks.some(({ status, message }) => status === 'unknown' && message.includes('version of')));

  // 6. Supported version passes cleanly.
  box.command('dsh', 'echo 0.4.0-rc.1');
  const supported = box.doctor();
  assert.deepEqual(supported.failures, []);
  assert.ok(supported.checks.some(({ status, message }) => status === 'ok' && message.includes('0.4.0-rc.1')));

  // 7. Explicit patch setup stays active even when bundle is disabled in package.json.
  box.write('.dsh/profiles/headless/package.json', {
    dependencies: { 'dsh-modulator': 'file:../modulator-plugins/dsh' },
    dsh: { profile: { bundles: [] } },
  });
  const patch = `plugin: "${join(ROOT, 'src', 'adapters', 'dsh', 'plugin.mjs')}"\n`;
  box.write('.dsh/profiles/headless/cordis.patch.yml', patch);
  box.command('dsh', 'echo 0.3.0-rc.5');
  const [patchFail] = box.doctor().failures;
  assert.match(patchFail.message, /0\.3\.0-rc\.5/);
});
