#!/usr/bin/env node
// Unified cross-OS verification entrypoint for Modulator (macOS, Linux, Windows).
// Runs identically inside native macOS, a Linux Podman container, a Lima Windows VM,
// or a Windows Server Core container — using an isolated throwaway HOME/state dir.
//
// Usage:
//   node scripts/test-plugins.mjs [--full] [--skip-unit] [--json]
// Pure Node >=22.19 ESM, zero external dependencies.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ARGS = new Set(process.argv.slice(2));
const FULL = ARGS.has('--full');
const SKIP_UNIT = ARGS.has('--skip-unit');
const JSON_OUT = ARGS.has('--json');

const CORE_ADAPTER_TESTS = [
  'test/build-plugin.test.mjs',
  'test/spec-workflow.test.mjs',
  'test/hook-activity.test.mjs',
  'test/cursor-adapter.test.mjs',
  'test/claude-code-adapter.test.mjs',
  'test/codex-adapter.test.mjs',
  'test/agy-adapter.test.mjs',
  'test/omp-adapter.test.mjs',
  'test/cline-adapter.test.mjs',
  'test/opencode-v2-adapter.test.mjs',
  'test/kilo-adapter.test.mjs',
  'test/dsh-commands.test.mjs',
  'test/hermes-adapter.test.mjs',
  'test/strix-adapter.test.mjs',
  'test/pi-activity-log.test.mjs',
  'test/skill-rule-author.test.mjs',
  'test/universal-build-guards.test.mjs',
];

const results = [];
function log(line) {
  if (!JSON_OUT) process.stdout.write(`${line}\n`);
}

function formatError(error) {
  const parts = [];
  if (error?.message) parts.push(error.message);
  if (error?.status != null) parts.push(`exit=${error.status}`);
  const stderr = error?.stderr?.toString?.().trim();
  const stdout = error?.stdout?.toString?.().trim();
  if (stderr) parts.push(`stderr: ${stderr}`);
  if (stdout && !stderr) parts.push(`stdout: ${stdout.slice(0, 600)}`);
  return parts.join('\n') || String(error);
}

function runStep(name, fn) {
  const started = Date.now();
  try {
    const detail = fn() ?? 'ok';
    const ms = Date.now() - started;
    results.push({ name, status: 'pass', ms, detail });
    log(`PASS [${ms}ms] ${name}${typeof detail === 'string' && detail !== 'ok' ? ` — ${detail}` : ''}`);
  } catch (error) {
    const ms = Date.now() - started;
    const message = formatError(error);
    results.push({ name, status: 'fail', ms, error: message });
    log(`FAIL [${ms}ms] ${name}\n${message}`);
  }
}

async function runStepAsync(name, fn) {
  const started = Date.now();
  try {
    const detail = (await fn()) ?? 'ok';
    const ms = Date.now() - started;
    results.push({ name, status: 'pass', ms, detail });
    log(`PASS [${ms}ms] ${name}${typeof detail === 'string' && detail !== 'ok' ? ` — ${detail}` : ''}`);
  } catch (error) {
    const ms = Date.now() - started;
    const message = formatError(error);
    results.push({ name, status: 'fail', ms, error: message });
    log(`FAIL [${ms}ms] ${name}\n${message}`);
  }
}

function withPath(env, prefixDir = null) {
  const out = {};
  let existing = '';
  for (const [k, v] of Object.entries(env)) {
    if (/^path$/i.test(k)) {
      if (v && !existing) existing = v;
    } else {
      out[k] = v;
    }
  }
  const key = platform() === 'win32' ? 'Path' : 'PATH';
  out[key] = prefixDir ? `${prefixDir}${delimiter}${existing}` : existing;
  return out;
}

function makeIsolatedEnv(workDir, extra = {}) {
  const home = join(workDir, 'home');
  const xdgConfig = join(workDir, 'xdg-config');
  const xdgState = join(workDir, 'xdg-state');
  const piDir = join(workDir, 'pi-agent');
  for (const dir of [home, xdgConfig, xdgState, piDir]) mkdirSync(dir, { recursive: true });
  return withPath({
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:[A-Z]+_)*MODULATOR_/i.test(name))),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: xdgState,
    PI_CODING_AGENT_DIR: piDir,
    MODULATOR_USER_CONFIG: '',
    MODULATOR_STATE_DIR: join(workDir, 'state'),
    ...extra,
  });
}

function initFixtureRepo(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pyproject.toml'), '[tool.pytest.ini_options]\n');
  writeFileSync(join(dir, 'app.py'), 'x = 1\n');
  writeFileSync(join(dir, 'spec.md'), '# Spec\n\n- REQ-1: Set x to 2.\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=modulator-test', '-c', 'user.email=test@example.com', ...args], {
    cwd: dir, env: isolatedEnv, stdio: 'pipe',
  });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');
}

function addFakePytest(binDir) {
  mkdirSync(binDir, { recursive: true });
  if (platform() === 'win32') {
    writeFileSync(join(binDir, 'pytest.cmd'), '@echo off\r\necho 1 passed\r\nexit /b 0\r\n');
  } else {
    writeFileSync(join(binDir, 'pytest'), '#!/bin/sh\necho "1 passed"\nexit 0\n', { mode: 0o755 });
  }
}

function runHookProcess(scriptPath, payload, { cwd, env, args = [], label = '' }) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`${label ? `[${label}] ` : ''}Hook exited ${res.status}: ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim() || '{}');
}

const workDir = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-cross-os-')));
const isolatedEnv = makeIsolatedEnv(workDir);

try {
  log(`=== Modulator cross-OS verification (${platform()}/${arch()}, Node ${process.version}) ===`);

  runStep('environment prerequisites', () => {
    const [major, minor] = process.versions.node.split('.').map(Number);
    assert.ok(major > 22 || (major === 22 && minor >= 19), `Node >= 22.19.0 required, got ${process.version}`);
    const gitVer = execFileSync('git', ['--version'], { encoding: 'utf8' }).trim();
    return `${platform()}/${arch()}, ${process.version}, ${gitVer}`;
  });

  // Include a space in the output path to exercise cross-platform quoting.
  const pluginDir = join(workDir, 'built plugins');
  runStep('build all host plugins (with space in path)', () => {
    execFileSync(process.execPath, [join(ROOT, 'scripts/build-plugin.mjs'), pluginDir], {
      cwd: ROOT, env: isolatedEnv, stdio: 'pipe',
    });
    for (const rel of [
      '.claude-plugin/marketplace.json',
      '.agents/plugins/marketplace.json',
      'claude-code/.claude-plugin/plugin.json',
      'codex/.codex-plugin/plugin.json',
      'cursor/.cursor-plugin/plugin.json',
      'agy/plugin.json',
      'hermes/plugin.yaml',
      'dsh/package.json',
    ]) {
      assert.ok(existsSync(join(pluginDir, rel)), `Missing built artifact: ${rel}`);
    }
    return '6 host plugins + 2 marketplace manifests built';
  });

  runStep('dormant chat + explicit build lifecycle across built hook plugins', () => {
    const binDir = join(workDir, 'bin');
    addFakePytest(binDir);

    const hosts = [
      {
        id: 'claude-code',
        script: join(pluginDir, 'claude-code/src/adapters/claude-code/hook.mjs'),
        envFor: (repo, stateDir) => withPath({
          ...isolatedEnv, MODULATOR_STATE_DIR: stateDir,
          CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: join(pluginDir, 'claude-code'),
        }, binDir),
        start: (repo) => ({ hook_event_name: 'SessionStart', session_id: 's1', cwd: repo, source: 'startup' }),
        chatPrompt: (repo) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: repo, prompt: 'Just chatting' }),
        buildPrompt: (repo) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: repo, prompt: '/modulator:build spec.md' }),
        editPre: (repo) => ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: repo, tool_name: 'Write', tool_use_id: 'c1', tool_input: { file_path: join(repo, 'app.py'), content: 'x = 2\n' } }),
        editPost: (repo) => ({ hook_event_name: 'PostToolUse', session_id: 's1', cwd: repo, tool_name: 'Write', tool_use_id: 'c1', tool_input: { file_path: join(repo, 'app.py'), content: 'x = 2\n' }, tool_response: { type: 'update' } }),
        stop: (repo) => ({ hook_event_name: 'Stop', session_id: 's1', cwd: repo, stop_hook_active: false }),
        isHeld: (ans) => ans.decision === 'block',
      },
      {
        id: 'codex',
        script: join(pluginDir, 'codex/src/adapters/codex/hook.mjs'),
        envFor: (repo, stateDir) => withPath({
          ...isolatedEnv, MODULATOR_STATE_DIR: stateDir,
          PLUGIN_ROOT: join(pluginDir, 'codex'),
        }, binDir),
        start: (repo) => ({ hook_event_name: 'SessionStart', session_id: 's1', cwd: repo, source: 'startup', transcript_path: join(workDir, 'codex-t.jsonl') }),
        chatPrompt: (repo) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: repo, prompt: 'Just chatting', transcript_path: join(workDir, 'codex-t.jsonl') }),
        buildPrompt: (repo) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: repo, prompt: '$modulator:build spec.md', transcript_path: join(workDir, 'codex-t.jsonl') }),
        editPre: (repo) => ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: repo, tool_name: 'apply_patch', tool_use_id: 'c1', tool_input: { command: '*** Begin Patch\n*** Update File: app.py\n@@\n-x = 1\n+x = 2\n*** End Patch\n' }, transcript_path: join(workDir, 'codex-t.jsonl') }),
        editPost: (repo) => ({ hook_event_name: 'PostToolUse', session_id: 's1', cwd: repo, tool_name: 'apply_patch', tool_use_id: 'c1', tool_input: { command: '*** Begin Patch\n*** Update File: app.py\n@@\n-x = 1\n+x = 2\n*** End Patch\n' }, tool_response: 'Success. Updated the following files:\nM app.py', transcript_path: join(workDir, 'codex-t.jsonl') }),
        stop: (repo) => ({ hook_event_name: 'Stop', session_id: 's1', cwd: repo, stop_hook_active: false, transcript_path: join(workDir, 'codex-t.jsonl') }),
        isHeld: (ans) => ans.decision === 'block',
      },
      {
        id: 'cursor',
        script: join(pluginDir, 'cursor/src/adapters/cursor/hook.mjs'),
        envFor: (repo, stateDir) => withPath({
          ...isolatedEnv, MODULATOR_STATE_DIR: stateDir,
          CURSOR_PROJECT_DIR: repo, CURSOR_PLUGIN_ROOT: join(pluginDir, 'cursor'),
        }, binDir),
        start: (repo) => ({ hook_event_name: 'sessionStart', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23' }),
        chatPrompt: (repo) => ({ hook_event_name: 'beforeSubmitPrompt', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23', prompt: 'Just chatting' }),
        buildPrompt: (repo) => ({ hook_event_name: 'beforeSubmitPrompt', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23', prompt: '/modulator-build spec.md' }),
        editPre: (repo) => ({ hook_event_name: 'preToolUse', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23', tool_name: 'Write', tool_use_id: 'c1', tool_input: { file_path: join(repo, 'app.py'), content: 'x = 2\n' } }),
        editPost: (repo) => ({ hook_event_name: 'postToolUse', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23', tool_name: 'Write', tool_use_id: 'c1', tool_input: { file_path: join(repo, 'app.py'), content: 'x = 2\n' }, tool_output: JSON.stringify({ file_path: join(repo, 'app.py'), success: true }), duration: 5 }),
        stop: (repo) => ({ hook_event_name: 'stop', conversation_id: 's1', workspace_roots: [repo], model: 'm', cursor_version: '2026.12.23', status: 'completed', loop_count: 0 }),
        isHeld: (ans) => typeof ans.followup_message === 'string' && ans.followup_message.length > 0,
      },
      {
        id: 'agy',
        script: join(pluginDir, 'agy/src/adapters/agy/hook.mjs'),
        envFor: (repo, stateDir) => withPath({
          ...isolatedEnv, MODULATOR_STATE_DIR: stateDir,
          PLUGIN_ROOT: join(pluginDir, 'agy'),
        }, binDir),
        start: (repo) => ({ hookEventName: 'SessionStart', conversationId: 's1', cwd: repo, modelName: 'm' }),
        chatPrompt: (repo) => ({ hookEventName: 'PreInvocation', conversationId: 's1', cwd: repo, modelName: 'm', lastUserInput: 'Just chatting' }),
        buildPrompt: (repo) => ({ hookEventName: 'PreInvocation', conversationId: 's1', cwd: repo, modelName: 'm', lastUserInput: '/modulator:build spec.md' }),
        editPre: (repo) => ({ hookEventName: 'PreToolUse', conversationId: 's1', cwd: repo, modelName: 'm', toolCall: { name: 'write_file', id: 'c1', args: { Path: join(repo, 'app.py'), Content: 'x = 2\n' } } }),
        editPost: (repo) => ({ hookEventName: 'PostToolUse', conversationId: 's1', cwd: repo, modelName: 'm', toolCall: { name: 'write_file', id: 'c1', args: { Path: join(repo, 'app.py'), Content: 'x = 2\n' } }, toolResult: 'ok' }),
        stop: (repo) => ({ hookEventName: 'Stop', conversationId: 's1', cwd: repo, modelName: 'm', terminationReason: 'NO_TOOL_CALL', fullyIdle: true }),
        isHeld: (ans) => ans.decision === 'continue' && typeof ans.reason === 'string',
      },
    ];

    for (const h of hosts) {
      const repo = join(workDir, `repo-${h.id}`);
      const stateDir = join(workDir, `state-${h.id}`);
      initFixtureRepo(repo);
      const env = h.envFor(repo, stateDir);

      // 1. Normal chat stays completely dormant (zero hooks, zero notices, zero state dir).
      assert.deepEqual(runHookProcess(h.script, h.start(repo), { cwd: repo, env, label: `${h.id}:start` }), {}, `${h.id} SessionStart should be dormant`);
      assert.deepEqual(runHookProcess(h.script, h.chatPrompt(repo), { cwd: repo, env, label: `${h.id}:chatPrompt` }), {}, `${h.id} chat prompt should be dormant`);
      assert.deepEqual(runHookProcess(h.script, h.stop(repo), { cwd: repo, env, label: `${h.id}:chatStop` }), {}, `${h.id} chat stop should be dormant`);
      assert.equal(existsSync(stateDir), false, `${h.id} dormant chat must not create state dir`);

      // 2. Explicit build command activates checks and holds finish on unchecked edit.
      runHookProcess(h.script, h.buildPrompt(repo), { cwd: repo, env, label: `${h.id}:buildPrompt` });
      runHookProcess(h.script, h.editPre(repo), { cwd: repo, env, label: `${h.id}:editPre` });
      writeFileSync(join(repo, 'app.py'), 'x = 2\n');
      runHookProcess(h.script, h.editPost(repo), { cwd: repo, env, label: `${h.id}:editPost` });
      const stopAns = runHookProcess(h.script, h.stop(repo), { cwd: repo, env, label: `${h.id}:buildStop` });
      assert.ok(h.isHeld(stopAns), `${h.id} build stop should hold finish; got ${JSON.stringify(stopAns)}`);
    }
    return `verified dormant-chat + explicit-build for ${hosts.map((h) => h.id).join(', ')}`;
  });

  await runStepAsync('Hermes bridge + dsh package dormant-chat & build smoke', async () => {
    const repo = join(workDir, 'repo-hermes');
    const stateDir = join(workDir, 'state-hermes');
    initFixtureRepo(repo);
    const bridge = join(pluginDir, 'hermes/src/adapters/hermes/bridge.mjs');
    const chatReply = JSON.parse(execFileSync(process.execPath, [bridge], {
      cwd: repo,
      env: { ...isolatedEnv, MODULATOR_STATE_DIR: stateDir },
      input: `${JSON.stringify({ event: 'start', session_id: 's-chat', cwd: repo, is_new: true, prompt: 'hello' })}\n`,
      encoding: 'utf8',
    }));
    assert.deepEqual(chatReply, { dormant: true });
    assert.equal(existsSync(stateDir), false, 'Hermes dormant chat must not create state dir');

    const buildReply = JSON.parse(execFileSync(process.execPath, [bridge], {
      cwd: repo,
      env: { ...isolatedEnv, MODULATOR_STATE_DIR: stateDir },
      input: `${JSON.stringify({
        event: 'start', session_id: 's-build', cwd: repo, is_new: true, build: true,
        prompt: '[IMPORTANT: The user has invoked the "modulator:build" skill, so follow it.]',
      })}\n`,
      encoding: 'utf8',
    }));
    assert.ok(buildReply.message, 'Hermes build command should return start context');

    const dshMod = await import(pathToFileURL(join(pluginDir, 'dsh/src/adapters/dsh/plugin.mjs')).href);
    assert.equal(typeof dshMod.apply, 'function');
    return 'Hermes bridge + dsh built package verified';
  });

  runStep('CLI smoke (version, explain, doctor, rule lifecycle, demo)', () => {
    const repo = join(workDir, 'repo-cli');
    const stateDir = join(workDir, 'state-cli');
    initFixtureRepo(repo);
    const cli = join(ROOT, 'src/cli/modulator.mjs');
    const runCli = (...args) => execFileSync(process.execPath, [cli, ...args], {
      cwd: repo, env: { ...isolatedEnv, MODULATOR_STATE_DIR: stateDir }, encoding: 'utf8',
    });
    const ver = runCli('--version').trim();
    assert.match(ver, /^\d+\.\d+\.\d+/);
    assert.match(runCli('explain', '--repo', repo, '--state-dir', stateDir), /pathguided-universal/);
    runCli('rule', 'init', '--repo', repo, '--id', 'cross-os-team');
    assert.match(runCli('rule', 'digest', join(repo, '.modulator/pack.json')), /sha256:/);
    assert.match(runCli('rule', 'validate', join(repo, '.modulator/pack.json'), '--repo', repo), /VALID:/);
    execFileSync(process.execPath, [join(ROOT, 'demo/run-demo.mjs')], {
      cwd: ROOT, env: isolatedEnv, stdio: 'pipe',
    });
    return `CLI v${ver} + offline demo passed`;
  });

  runStep('Pi CLI smoke (if pi is on PATH)', () => {
    const probe = platform() === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'pi --version'], { env: isolatedEnv, encoding: 'utf8', windowsHide: true })
      : spawnSync('pi', ['--version'], { env: isolatedEnv, encoding: 'utf8' });
    if (probe.error || probe.status !== 0) {
      return 'skipped (pi CLI not installed in this environment)';
    }
    const piVer = (probe.stdout || '').trim().split(/\r?\n/).at(-1);
    const help = execFileSync(
      platform() === 'win32' ? 'cmd.exe' : 'pi',
      platform() === 'win32'
        ? ['/d', '/s', '/c', 'pi --offline --no-extensions -e extensions/modulator.ts --help']
        : ['--offline', '--no-extensions', '-e', join(ROOT, 'extensions/modulator.ts'), '--help'],
      { cwd: ROOT, env: isolatedEnv, encoding: 'utf8', windowsHide: true },
    );
    assert.match(help, /--modulator-role/);
    assert.match(help, /--modulator-spec/);
    return `pi ${piVer} loaded extension and flags`;
  });

  if (!SKIP_UNIT) {
    runStep(FULL ? 'full test suite (npm test)' : `adapter & workflow test suite (${CORE_ADAPTER_TESTS.length} files)`, () => {
      const args = FULL ? ['--test', 'test/*.test.mjs'] : ['--test', ...CORE_ADAPTER_TESTS];
      const res = spawnSync(process.execPath, args, {
        cwd: ROOT,
        env: isolatedEnv,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      });
      const lines = (res.stdout || '').split(/\r?\n/);
      const summary = lines.filter((l) => /^ℹ (tests|pass|fail|skipped) /.test(l)).join(', ');
      if (res.status !== 0) {
        const failIdx = lines.findIndex((l) => l.startsWith('✖ failing tests:'));
        const failBlock = failIdx >= 0 ? lines.slice(failIdx).join('\n') : lines.slice(-60).join('\n');
        const stderr = (res.stderr || '').trim();
        throw new Error([summary, failBlock, stderr].filter(Boolean).join('\n'));
      }
      return summary || 'all tests passed';
    });
  }
} finally {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}

const failed = results.filter((r) => r.status === 'fail');
if (JSON_OUT) {
  process.stdout.write(`${JSON.stringify({ platform: platform(), arch: arch(), node: process.version, ok: failed.length === 0, results }, null, 2)}\n`);
} else {
  log(`\nSummary: ${results.length - failed.length}/${results.length} passed on ${platform()}/${arch()}`);
}
process.exit(failed.length === 0 ? 0 : 1);
