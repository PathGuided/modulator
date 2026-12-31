import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WORKFLOW_COMMANDS, parseWorkflowCommand } from '../src/workflow/commands.mjs';

// One case: node --test --test-name-pattern='<name>' test/build-plugin.test.mjs
const SCRIPT = fileURLToPath(new URL('../scripts/build-plugin.mjs', import.meta.url));
let base, out, repo;
before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'build-plugin-')));
  out = join(base, 'two words');
  repo = join(base, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'pyproject.toml'), '[tool.pytest.ini_options]\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync(process.execPath, [SCRIPT, out]);
});
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

const readJson = (...path) => JSON.parse(readFileSync(join(out, ...path), 'utf8'));

/** Start the command that the plugin registers, the way its host does, and return the answer. */
function runHook(host, { command, args }, variable, payload, { role = 'build', stateSuffix = host } = {}) {
  const root = join(out, host);
  const fill = (text) => variable ? text.replace(`\${${variable}}`, root) : text;
  const env = {
    ...process.env, HOME: base, MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: join(base, `state-${stateSuffix}`),
    CLAUDE_PROJECT_DIR: repo, CURSOR_PROJECT_DIR: repo, ...(variable ? { [variable]: root } : {}),
  };
  if (role) env.MODULATOR_ROLE = role;
  else delete env.MODULATOR_ROLE;
  const options = { cwd: variable ? repo : root, input: JSON.stringify(payload), encoding: 'utf8', env };
  return JSON.parse(args ? execFileSync(command, args.map(fill), options) : execSync(fill(command), options));
}

// The start text of a build needs the engine, the rule packs and the schemas. A hook that misses one answers `{}`.
const START = {
  'claude-code': {
    hook: () => readJson('claude-code', 'hooks', 'hooks.json').hooks.SessionStart[0].hooks[0],
    variable: 'CLAUDE_PLUGIN_ROOT',
    payload: () => ({ hook_event_name: 'SessionStart', session_id: 's', cwd: repo, source: 'startup' }),
    text: (answer) => answer.hookSpecificOutput?.additionalContext,
  },
  codex: {
    hook: () => readJson('codex', readJson('codex', '.codex-plugin', 'plugin.json').hooks).hooks.SessionStart[0].hooks[0],
    variable: 'PLUGIN_ROOT',
    payload: () => ({ hook_event_name: 'SessionStart', session_id: 's', cwd: repo, source: 'startup', transcript_path: join(base, 'session.jsonl') }),
    text: (answer) => answer.hookSpecificOutput?.additionalContext,
  },
  cursor: {
    hook: () => readJson('cursor', readJson('cursor', '.cursor-plugin', 'plugin.json').hooks).hooks.sessionStart[0],
    variable: 'CURSOR_PLUGIN_ROOT',
    payload: () => ({ hook_event_name: 'sessionStart', conversation_id: 's', workspace_roots: [repo], model: 'm' }),
    text: (answer) => answer.additional_context,
  },
  agy: {
    hook: () => readJson('agy', 'hooks.json').modulator.SessionStart[0],
    payload: () => ({ hookEventName: 'SessionStart', conversationId: 's', cwd: repo, modelName: 'm' }),
    text: (answer) => answer.injectSteps?.[0].systemMessage.systemMessage,
  },
};

describe('the built plugins', () => {
  for (const [host, { hook, variable, payload, text }] of Object.entries(START)) {
    it(`stay completely dormant by default for ${host} until explicitly invoked`, () => {
      const stateSuffix = `${host}-dormant`;
      assert.deepEqual(runHook(host, hook(), variable, payload(), { role: null, stateSuffix }), {});
      assert.equal(existsSync(join(base, `state-${stateSuffix}`)), false, `${host} dormant start must not create state dir`);
    });

    it(`start their hook program for ${host} from a folder with a space`, () => {
      assert.ok(text(runHook(host, hook(), variable, payload())));
    });
  }

  it('start the Hermes program, which answers the build command with the rules of a build', () => {
    const prompt = '[IMPORTANT: The user has invoked the "modulator:build" skill, so follow it.]';
    const request = { event: 'start', session_id: 's', cwd: repo, is_new: true, build: true, prompt };
    const answer = JSON.parse(execFileSync(process.execPath, [join(out, 'hermes', 'src/adapters/hermes/bridge.mjs')], {
      cwd: repo, input: `${JSON.stringify(request)}\n`, encoding: 'utf8',
      env: { ...process.env, HOME: base, MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: join(base, 'state-hermes') },
    }));
    assert.ok(answer.message, JSON.stringify(answer));
    assert.equal(existsSync(join(out, 'hermes', 'package.json')), false, 'Hermes would install npm packages');
  });

  it('give the Hermes manifest the Modulator release version', () => {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const manifest = readFileSync(join(out, 'hermes', 'plugin.yaml'), 'utf8');
    assert.equal(/^version: (.+)$/m.exec(manifest)?.[1], version);
  });

  it('give dsh a package whose plugin loads, with the text of every command', async () => {
    const { exports } = readJson('dsh', 'package.json');
    assert.equal(typeof (await import(pathToFileURL(join(out, 'dsh', exports['.'])))).apply, 'function');
    assert.ok(existsSync(join(out, 'dsh', exports['./client'])));
    const { skillMessage } = await import(pathToFileURL(join(out, 'dsh', 'src/adapters/dsh/commands.mjs')));
    for (const name of WORKFLOW_COMMANDS) assert.ok(skillMessage(name));
  });

  it('give the skills names that the build command recognises', () => {
    const typed = { 'claude-code': '/modulator:', codex: '$modulator:', cursor: '/', agy: '/modulator:' };
    for (const [host, prefix] of Object.entries(typed)) {
      const commands = readdirSync(join(out, host, 'skills')).map((name) => parseWorkflowCommand(`${prefix}${name} spec.md`)?.command);
      assert.deepEqual(commands.sort(), ['build', 'review', 'spec'], host);
    }
  });

  it('contain the status line program for agy', () => {
    assert.equal(execFileSync(process.execPath, [join(out, 'agy/src/adapters/agy/status.mjs')], { input: '{}', encoding: 'utf8' }), '\n');
  });

  it('have the hooks file that Codex and Cursor load by default only for Claude Code', () => {
    const hosts = Object.keys(START).filter((host) => existsSync(join(out, host, 'hooks', 'hooks.json')));
    assert.deepEqual(hosts, ['claude-code']);
  });
});
