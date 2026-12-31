import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REVIEW_AUDIT_GUIDE } from '../src/harness/review.mjs';
import { assertImplementsAdapter, SCHEMA_VERSIONS, validateAdapterCapabilities } from '../src/contracts/index.mjs';
import {
  buildClaudeCodeAdapterCapabilities,
  buildClaudeSettingsSnippet,
  createClaudeCodeAdapter,
  createSessionStore,
  HOOK_EVENTS,
  normalizeClaudeToolName,
  normalizeSessionId,
  readClaudeCall,
  readClaudeResult,
  readReviewOutput,
  readTranscriptPrompts,
  resolveHookConfig,
  REVIEW_TIMEOUT_MS,
  reviewerArgs,
  runClaudeCodeReview,
  sessionFileName,
} from '../src/adapters/claude-code/index.mjs';

const HOOK = fileURLToPath(new URL('../src/adapters/claude-code/hook.mjs', import.meta.url));
const NOT_WINDOWS = process.platform === 'win32' ? 'the stand-in reviewer is a shebang script' : false;

// Settings of the machine that runs the tests must not reach the hook.
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:CLAUDE_|MODULATOR_|GIT_)/.test(name)));

const STACK_FILES = {
  typescript: {
    'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit', test: 'node --test' } }),
    'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
    'src/app.ts': 'export const answer: number = 1;\n',
  },
  python: { 'pyproject.toml': '[tool.pytest.ini_options]\n', 'app.py': 'x = 1\n' },
  plain: { 'notes.txt': 'one\n' },
};

/** Answer hooks one after the other for one session in a real Git checkout, as Claude Code does. */
function createSession(t, { files = STACK_FILES.python, env = {}, user = {} } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'claude-code-adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const bin = join(outer, 'bin');
  mkdirSync(bin);
  // A check whose program is not installed does not hold a finish. This one only has to exist: `bash` reports its result.
  writeFileSync(join(bin, 'pytest'), '', { mode: 0o755 });
  // A configured model must never start the reviewer of the machine that runs the tests.
  for (const name of ['claude', 'pi']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const userConfig = join(outer, 'user.json');
  writeFileSync(userConfig, JSON.stringify({ notices: 'off', ...user }));
  const write = (path, text) => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', env: BASE_ENV });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');

  let calls = 0;
  const session = {
    outer, repo, stateDir, bin, write, git, env, id: 'session-1',
    /** Run the hook program with raw stdin. Returns its parsed answer. */
    async raw(stdin, extraEnv = {}) {
      const child = spawn(process.execPath, [HOOK], {
        cwd: repo,
        env: { ...BASE_ENV, PATH: bin + delimiter + BASE_ENV.PATH, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: userConfig, CLAUDE_PROJECT_DIR: repo, ...session.env, ...extraEnv },
      });
      let stdout = '';
      session.stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { session.stderr += chunk; });
      child.stdin.end(stdin);
      const code = await new Promise((done) => child.once('close', done));
      assert.equal(code, 0, session.stderr);
      return JSON.parse(stdout);
    },
    hook: (name, fields = {}, extraEnv) => session.raw(JSON.stringify({
      session_id: session.id, transcript_path: join(outer, 'transcript.jsonl'), cwd: repo, hook_event_name: name, ...fields,
    }), extraEnv),
    start: () => session.hook('SessionStart', { source: 'startup' }),
    stop: (active = false) => session.hook('Stop', { stop_hook_active: active }),
    pre: (tool_name, tool_input, id) => session.hook('PreToolUse', { tool_name, tool_input, tool_use_id: id ?? `call-${++calls}` }),
    /** One command, with the payloads of Claude Code 2.1 for a zero and for a nonzero exit code. */
    async bash(command, { code = 0, output = '' } = {}) {
      const call = { tool_name: 'Bash', tool_input: { command }, tool_use_id: `call-${++calls}` };
      await session.hook('PreToolUse', call);
      return code === 0
        ? session.hook('PostToolUse', { ...call, tool_response: { stdout: output, stderr: '', interrupted: false, isImage: false } })
        : session.hook('PostToolUseFailure', { ...call, error: `Exit code ${code}\n${output}`, is_interrupt: false });
    },
    async edit(path, text) {
      const call = { tool_name: 'Write', tool_input: { file_path: join(repo, path), content: text }, tool_use_id: `call-${++calls}` };
      await session.hook('PreToolUse', call);
      write(path, text);
      return session.hook('PostToolUse', { ...call, tool_response: { type: 'update', filePath: join(repo, path) } });
    },
    state: () => JSON.parse(readFileSync(join(stateDir, 'claude-code-sessions', sessionFileName(session.id)), 'utf8')),
    records: () => readdirSync(join(stateDir, 'records')).filter((name) => name.endsWith('.jsonl')).flatMap((name) =>
      readFileSync(join(stateDir, 'records', name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))),
  };
  return session;
}

const contextOf = (output) => output.hookSpecificOutput?.additionalContext ?? '';

/** Put a stand-in `claude` on PATH. It logs what it got and answers with the next verdict of `verdicts`. */
function installReviewer(session, verdicts, { name = 'claude' } = {}) {
  const log = join(session.outer, 'reviews.jsonl');
  const file = join(session.bin, name);
  writeFileSync(file, `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const log = ${JSON.stringify(log)};
const nth = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\\n').length : 0;
const entry = { args: process.argv.slice(2), cwd: process.cwd(), prompt: readFileSync(0, 'utf8'), depth: process.env.MODULATOR_REVIEW_DEPTH };
// A reviewer that is itself Claude Code would run this hook.
entry.hook = execFileSync(process.execPath, [${JSON.stringify(HOOK)}], { encoding: 'utf8', input: JSON.stringify({
  hook_event_name: 'Stop', session_id: ${JSON.stringify(session.id)}, cwd: process.cwd(), stop_hook_active: false }) }).trim();
entry.source = existsSync('app.py') ? readFileSync('app.py', 'utf8') : null;
writeFileSync('app.py', 'changed by the reviewer');
appendFileSync(log, JSON.stringify(entry) + '\\n');
const verdict = ${JSON.stringify(verdicts)}[nth];
if (verdict === 'hang') setTimeout(() => {}, 60_000);
else if (verdict === 'crash') { console.error('no credits'); process.exit(3); }
else console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: verdict, total_cost_usd: 0.01 }));
`, { mode: 0o755 });
  return () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
}

const PASS = { verdict: 'pass', findings: [], summary: 'Correct.' };
const NEEDS_FIX = {
  verdict: 'needs-fix', summary: 'One defect.',
  findings: [{ severity: 'blocking', summary: 'x must stay positive', file: 'app.py', line: 1, evidence: 'x = -1' }],
};

describe('Claude Code adapter contract', () => {
  it('declares only what hooks can do and rejects an unsupported capability', () => {
    const adapter = createClaudeCodeAdapter();
    assert.equal(assertImplementsAdapter(adapter), true);
    const manifest = adapter.getCapabilities();
    assert.equal(validateAdapterCapabilities(manifest).ok, true);
    assert.equal(manifest.adapter_id, 'claude-code');
    assert.deepEqual(manifest.capabilities, {
      tell: true, change_input: false, change_output: false, refuse_call: true, refuse_finish: true,
      isolated_review: false, cancel_observation: false,
    });
    assert.equal(buildClaudeCodeAdapterCapabilities({ display_name: 'Custom' }).display_name, 'Custom');
    assert.equal(buildClaudeCodeAdapterCapabilities({ capabilities: { isolated_review: true } }).capabilities.isolated_review, true);
    for (const flag of ['change_input', 'change_output', 'cancel_observation']) {
      assert.throws(() => buildClaudeCodeAdapterCapabilities({ capabilities: { [flag]: true } }), new RegExp(flag));
    }
  });

  it('delivers nothing in silent mode and drops reminders of a refused call', () => {
    const actions = [
      { record_id: 'r1', rule_id: 'no', action_type: 'refuse', message: 'Stop.' },
      { record_id: 'r2', rule_id: 'hint', action_type: 'tell', message: 'Hint.' },
    ];
    const event = { type: 'tool_call', role: 'build' };
    const silent = createClaudeCodeAdapter({ mode: 'silent' });
    const quiet = silent.createDeliveryContext();
    assert.deepEqual(silent.applyDecision({ mode: 'silent', actions }, event, quiet).map((o) => [o.status, o.injected_bytes]),
      [['proposed', 0], ['proposed', 0]]);
    assert.deepEqual(quiet, silent.createDeliveryContext());

    const active = createClaudeCodeAdapter();
    const ctx = active.createDeliveryContext();
    assert.deepEqual(active.applyDecision({ mode: 'active', actions }, event, ctx).map((o) => o.status), ['delivered', 'failed']);
    assert.equal(ctx.block.reason, 'Stop.');
    assert.deepEqual(ctx.contexts, []);
  });

  it('builds a settings block that registers every handled event', () => {
    const { env, hooks } = buildClaudeSettingsSnippet({ hookPath: HOOK, role: 'build' });
    assert.deepEqual(env, { MODULATOR_ROLE: 'build' });
    assert.deepEqual(Object.keys(hooks).sort(), [...HOOK_EVENTS].sort());
    for (const [{ hooks: [command] }] of Object.values(hooks)) {
      assert.deepEqual([command.type, command.command, command.args], ['command', 'node', [HOOK]]);
    }
    const matcher = new RegExp(`^(?:${hooks.PreToolUse[0].matcher})$`);
    assert.ok(['Bash', 'MultiEdit', 'Glob'].every((tool) => matcher.test(tool)));
    // Both reviews of one finish must fit, or Claude Code kills the hook during the second.
    assert.ok(hooks.Stop[0].hooks[0].timeout * 1000 > 2 * REVIEW_TIMEOUT_MS);
    assert.throws(() => buildClaudeSettingsSnippet({ hookPath: 'hook.mjs' }), /absolute/);
    assert.throws(() => buildClaudeSettingsSnippet({ hookPath: HOOK, role: 'review' }), /role/);
  });

  it('reads the role, mode and state folder of one session', () => {
    const cfg = resolveHookConfig({ MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent', MODULATOR_STATE_DIR: '/s' });
    assert.deepEqual([cfg.role, cfg.mode, cfg.maxFinishRefusals, cfg.review, cfg.secondLook], ['build', 'silent', 3, null, null]);
    for (const [name, value] of [['MODULATOR_ROLE', 'review'], ['MODULATOR_MODE', 'loud']]) {
      assert.throws(() => resolveHookConfig({ [name]: value }), new RegExp(name), name);
    }
  });
});

describe('Claude Code observations', () => {
  const cwd = realpathSync(tmpdir());
  const call = (tool_name, tool_input) => readClaudeCall({ tool_name, tool_input, tool_use_id: 'c' }, cwd);

  it('maps tools, paths and commands without file contents', () => {
    assert.deepEqual(['Bash', 'Read', 'Edit', 'MultiEdit', 'Write', 'Grep', 'Glob', 'WebFetch', 'constructor'].map(normalizeClaudeToolName),
      ['bash', 'read', 'edit', 'edit', 'write', 'grep', 'find', null, null]);
    const edit = call('Edit', { file_path: join(cwd, 'src/a.ts'), old_string: 'secret-old', new_string: 'secret-new' });
    assert.deepEqual([edit.tool, edit.path], ['edit', 'src/a.ts']);
    assert.doesNotMatch(JSON.stringify([edit, call('Write', { file_path: 'a', content: 'secret' }), call('MultiEdit', { file_path: 'a', edits: ['secret'] })]), /secret/);
    assert.equal(call('Glob', { pattern: '/**/*.ts' }).input.path, '/');
    assert.equal(call('Glob', { pattern: '../../**' }).input.path, '../..');
    assert.equal(call('Glob', { pattern: 'src/**' }).input.path, undefined);
    assert.notEqual(normalizeSessionId('a/b'), normalizeSessionId('a?b'));
  });

  it('reports an exit code only when the payload proves one', () => {
    const bash = call('Bash', { command: 'pytest' });
    const post = (tool_response, target = bash) => readClaudeResult({ hook_event_name: 'PostToolUse', tool_response }, target);
    const fail = (fields) => readClaudeResult({ hook_event_name: 'PostToolUseFailure', ...fields }, bash);
    assert.equal(post({ stdout: 'ok', stderr: '' }).exitCode, 0);
    assert.equal(post({ stdout: '', stderr: '', backgroundTaskId: 'b1' }).exitCode, null);
    assert.equal(post({ stdout: '', stderr: '', returnCodeInterpretation: 'No matches found' }).exitCode, null);
    assert.equal(post({ stdout: 'ok' }, call('Bash', { command: 'pytest', run_in_background: true })).exitCode, null);
    assert.equal(post(undefined).exitCode, null);
    const failed = fail({ error: 'Exit code 2\nE   assert 1 == 2' });
    assert.deepEqual([failed.isError, failed.exitCode, failed.text], [true, 2, 'E   assert 1 == 2']);
    assert.deepEqual([fail({ error: 'Exit code 143\nCommand timed out after 2m 0s' })].map((r) => [r.exitCode, r.timedOut]), [[null, true]]);
    assert.deepEqual([fail({ error: 'Exit code 130', is_interrupt: true })].map((r) => [r.exitCode, r.cancelled]), [[null, true]]);
    const read = post({ type: 'text', file: { content: 'private text' } }, call('Read', { file_path: 'a' }));
    assert.doesNotMatch(JSON.stringify(read), /private/);
  });

  it('reads the user messages of a transcript', () => {
    const line = (content, extra) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra });
    assert.deepEqual(readTranscriptPrompts([
      line('Fix the bug'), 'not json', line([{ type: 'text', text: 'And test it' }]), line('<command-name>/clear</command-name>'),
      line([{ type: 'tool_result', content: 'output' }]), line('hidden', { isMeta: true }), line('from a subagent', { isSidechain: true }),
    ].join('\n')), ['Fix the bug', 'And test it']);
  });

  it('accepts a review verdict only from a complete answer', () => {
    const verdictOf = (text) => readReviewOutput(text)?.verdict ?? null;
    const json = JSON.stringify(PASS);
    const pi = (stopReason) => JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason, content: [{ type: 'text', text: json }] } });
    assert.equal(verdictOf(json), 'pass');
    assert.equal(verdictOf(`I checked it.\n\`\`\`json\n${json}\n\`\`\``), 'pass');
    assert.equal(verdictOf(JSON.stringify({ type: 'result', result: json })), 'pass');
    assert.equal(verdictOf(pi('stop')), 'pass');
    assert.equal(verdictOf(pi('length')), null);
    assert.equal(verdictOf(JSON.stringify({ type: 'result', is_error: true, result: json })), null);
    assert.equal(verdictOf('Looks good, I pass it.'), null);
    assert.equal(verdictOf(`{"verdict":"needs-fix","findings":[]}\nOnly the JSON.</think>${json}`), 'pass');
    // Models quote code in a finding and escape its backticks, which JSON does not let them do.
    assert.equal(verdictOf('{"verdict":"needs-fix","findings":[{"severity":"HIGH","summary":"Use \\`x\\`"}]}'), 'needs-fix');
  });

  it('starts known reviewers without write tools or project hooks', () => {
    const claude = reviewerArgs({ kind: 'claude', model: 'opus' });
    assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,Grep,Glob');
    assert.deepEqual(JSON.parse(claude[claude.indexOf('--settings') + 1]), { disableAllHooks: true });
    assert.deepEqual(claude.slice(-2), ['--model', 'opus']);
    const pi = reviewerArgs({ kind: 'pi', model: 'openai/gpt-5' });
    assert.equal(pi[pi.indexOf('--tools') + 1], 'read,grep,find,ls');
    assert.ok(pi.includes('--no-extensions'));
    assert.throws(() => reviewerArgs({ kind: 'custom', model: 'x' }), /Unknown reviewer/);
  });
});

describe('Claude Code session store', () => {
  it('keeps every change of parallel hooks and recovers the lock of a killed hook', async (t) => {
    const session = createSession(t);
    const store = createSessionStore({ stateDir: session.stateDir, repoRoot: session.repo });
    store.update('s', () => ({ state: { version: 1, n: 0 } }));
    const gone = spawn(process.execPath, ['-e', '']);
    await new Promise((done) => gone.once('close', done));
    writeFileSync(`${store.fileOf('s')}.lock`, String(gone.pid));
    const script = `import { createSessionStore } from ${JSON.stringify(new URL('../src/adapters/claude-code/adapter.mjs', import.meta.url).href)};
      const store = createSessionStore(${JSON.stringify({ stateDir: session.stateDir, repoRoot: session.repo })});
      for (let i = 0; i < 10; i++) store.update('s', (state) => ({ state: { ...state, n: state.n + 1 } }));`;
    await Promise.all(Array.from({ length: 4 }, () => new Promise((done, fail) => {
      spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'inherit'] })
        .once('close', (code) => code === 0 ? done() : fail(new Error(`exit ${code}`)));
    })));
    assert.equal(store.update('s', (state) => ({ value: state.n })), 40);
    assert.deepEqual(readdirSync(store.dir), ['s.json']);
  });

  it('refuses a state folder that a link leads back into the checkout', (t) => {
    const session = createSession(t);
    assert.throws(() => createSessionStore({ stateDir: join(session.repo, 'state'), repoRoot: session.repo }), /inside repository/);
    symlinkSync(session.repo, join(session.outer, 'link'), 'junction');
    assert.throws(() => createSessionStore({ stateDir: join(session.outer, 'link'), repoRoot: session.repo }), /inside repository/);
  });
});

describe('Claude Code hook process', { concurrency: 4 }, () => {
  const BUILD = { MODULATOR_ROLE: 'build' };
  // A build with a review model and no stack rules.
  const REVIEW = {
    env: BUILD, user: { review_model: 'anthropic/opus' },
    files: { ...STACK_FILES.python, '.modulator/config.json': '{"stacks":[]}' },
  };

  for (const { files, path, texts, check, rule } of [
    { files: STACK_FILES.python, path: 'app.py', texts: ['x = 2\n', 'x = 3\n'], check: 'pytest', rule: 'python-pytest-before-finish' },
    { files: STACK_FILES.typescript, path: 'src/app.ts', texts: ['export const answer: number = 2;\n', 'export const answer: number = 3;\n'], check: 'npx tsc --noEmit', rule: 'ts-typecheck-before-finish' },
  ]) {
    it(`detects the stack and holds the finish until its check passes on the current code: ${rule}`, async (t) => {
      const session = createSession(t, { files, env: BUILD });
      assert.match(contextOf(await session.start()), /git clean on main/);
      assert.notEqual(contextOf(await session.edit(path, texts[0])), '');

      await session.bash(check, { code: 1, output: 'FAILED' });
      const refused = await session.stop();
      assert.equal(refused.decision, 'block');
      assert.ok(refused.reason.includes(rule), refused.reason);

      await session.bash(check, { output: 'ok' });
      // An edit after the check makes its result stale.
      await session.edit(path, texts[1]);
      assert.equal((await session.stop(true)).decision, 'block');
      await session.bash(check, { output: 'ok' });
      assert.deepEqual(await session.stop(true), {});
      const last = session.state().entries.at(-1).event;
      assert.deepEqual([last.type, last.finish_status], ['finish', 'accepted']);
    });
  }

  it('names the changed files that a passing typecheck did not check, until they change again', async (t) => {
    const files = { ...STACK_FILES.typescript, 'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true},"include":["src"]}' };
    const session = createSession(t, { files, env: BUILD });
    await session.start();
    for (const name of ['b', 'c', 'd']) session.write(`test/${name}.ts`, 'export {};\n');
    await session.edit('test/app.test.ts', 'export const a: number = 1;\n');
    await session.bash('npx tsc --noEmit', { output: 'ok' });
    const refused = await session.stop();
    assert.equal(refused.decision, 'block');
    assert.match(refused.reason, /do not include every changed file: test\/app\.test\.ts, test\/b\.ts, test\/c\.ts and 1 more\./);
    // The old result says nothing about newer code.
    await session.edit('test/app.test.ts', 'export const a: number = 2;\n');
    assert.doesNotMatch((await session.stop(true)).reason, /every changed file/);
  });

  it('keeps credentials out of replayed commands and successful and failed shell output', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    await session.bash('OPENAI_API_KEY=example-command-key env', { output: 'PASSWORD=example-password\nready' });
    await session.bash('pytest', { code: 1, output: 'FAILED\nBearer example-bearer-token' });
    const state = session.state();
    assert.doesNotMatch(JSON.stringify(state), /example-command-key|example-password|example-bearer-token/);
    const results = state.entries.filter(({ event }) => event.type === 'tool_result');
    assert.deepEqual(results.map(({ event }) => event.exit_code), [0, 1]);
    assert.ok(results.every(({ event }) => event.redacted));
    assert.match(results[0].event.output_excerpt, /ready/);
    assert.match(results[1].event.output_excerpt, /FAILED/);
  });

  it('delivers the pytest failure reminder only for unmasked command evidence', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    const command = 'pytest -k checkout';
    const output = '12 deselected / 0 selected\nno tests ran';
    const reminder = /Pytest ran no selected tests/;
    const masked = await session.bash(command, { code: 5, output: 'PASSWORD=fixture-value\n' + output });
    assert.doesNotMatch(contextOf(masked), reminder);
    const secret = await session.bash('PASSWORD=fixture-value ' + command, { code: 5, output });
    assert.doesNotMatch(contextOf(secret), reminder);
    const failure = await session.bash(command, { code: 5, output });
    assert.equal(failure.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
    assert.match(contextOf(failure), reminder);
    const state = session.state();
    assert.doesNotMatch(JSON.stringify(state), /fixture-value/);
    const events = state.entries.map(entry => entry.event).filter(event => event.tool === 'bash');
    assert.deepEqual(events.map(event => Boolean(event.redacted)), [false, true, true, true, false, false]);
    assert.deepEqual(events.filter(event => event.type === 'tool_result').map(event => event.exit_code), [5, 5, 5]);
  });

  it('asks for the check of each edited project', async (t) => {
    const project = (name) => Object.entries(STACK_FILES.python).map(([path, text]) => [`${name}/${path}`, text]);
    const session = createSession(t, { files: Object.fromEntries(['api', 'web', 'idle'].flatMap(project)), env: BUILD });
    await session.start();
    await session.edit('api/app.py', 'x = 2\n');
    await session.edit('web/app.py', 'x = 2\n');
    await session.bash('cd api && pytest', { output: '3 passed' });
    assert.equal((await session.stop()).decision, 'block');
    await session.bash('cd web && pytest', { output: '3 passed' });
    assert.deepEqual(await session.stop(true), {});
    assert.equal(session.state().entries.at(-1).event.finish_status, 'accepted');
  });

  it('retains pnpm advice for the Edit that switches managers in a tracked package', async (t) => {
    const manifest = 'apps/web/package.json';
    const before = '{"name":"web","packageManager":"pnpm@10.2.3"}';
    const after = before.replace('pnpm@10.2.3', 'yarn@4.5.6');
    const files = { [manifest]: before, 'apps/web/pnpm-lock.yaml': 'lockfileVersion: 9\n' };
    const session = createSession(t, { files, env: BUILD });
    await session.start();
    const file_path = join(session.repo, manifest);
    const call = {
      tool_name: 'Edit', tool_use_id: 'switch',
      tool_input: { file_path, old_string: 'pnpm@10.2.3', new_string: 'yarn@4.5.6' },
    };
    await session.hook('PreToolUse', call);
    session.write(manifest, after);
    const output = await session.hook('PostToolUse', { ...call, tool_response: { filePath: file_path } });
    assert.match(contextOf(output), /Confirm a migration/);
    assert.doesNotMatch(contextOf(output), /This package uses pnpm/);
    const state = session.state();
    assert.deepEqual(state.entries.at(-1).event.observations.facts.stack_signals, ['pnpm-manager-change']);
    assert.doesNotMatch(JSON.stringify([state, session.records()]), /pnpm@10|yarn@4/);

    // A later process sees only the new project state, even on a second edit.
    const rename = { tool_name: 'Edit', tool_use_id: 'rename', tool_input: { file_path, old_string: 'web', new_string: 'site' } };
    session.write(manifest, after.replace('web', 'site'));
    const next = await session.hook('PostToolUse', { ...rename, tool_response: { filePath: file_path } });
    assert.doesNotMatch(contextOf(next), /pnpm/i);
    assert.equal(session.state().entries.at(-1).event.observations.facts?.stack_signals, undefined);
  });

  it('keeps pnpm edit evidence on the successful tool and its discovery candidate only', async (t) => {
    const manifest = '{"packageManager":"npm@10"}';
    const files = { 'package.json': manifest, 'pnpm-lock.yaml': 'lockfileVersion: 9\n' };
    const session = createSession(t, { files, env: BUILD });
    const edit = path => ({
      tool_name: 'Edit', tool_use_id: path,
      tool_input: { file_path: join(session.repo, path), old_string: 'pnpm@10', new_string: 'npm@10' },
    });
    await session.hook('PostToolUseFailure', { ...edit('package.json'), error: 'Edit failed.' });
    assert.equal(session.state().entries.at(-1).event.observations.facts?.stack_signals, undefined);

    // An untracked child has identical content. It cannot use the root
    // manifest to get around the candidate restrictions on nested files.
    session.write('other/package.json', manifest);
    session.write('other/pnpm-lock.yaml', files['pnpm-lock.yaml']);
    const call = edit('other/package.json');
    const output = await session.hook('PostToolUse', { ...call, tool_response: { filePath: call.tool_input.file_path } });
    assert.doesNotMatch(contextOf(output), /pnpm/i);
    assert.equal(session.state().entries.at(-1).event.observations.facts?.stack_signals, undefined);
  });

  it('honors project and session choices during pnpm rediscovery after a manager switch', async (t) => {
    for (const [user, extra] of [
      [{ disabled_rules: ['pnpm-manager-change'] }, {}],
      [{}, { '.modulator/config.json': '{"stacks":[]}' }],
      [{}, { 'package-lock.json': '{}' }],
    ]) {
      const files = { 'package.json': '{"packageManager":"npm@10"}', 'pnpm-lock.yaml': 'lockfileVersion: 9\n', ...extra };
      const session = createSession(t, { files, env: BUILD, user });
      const file_path = join(session.repo, 'package.json');
      const output = await session.hook('PostToolUse', {
        tool_name: 'Edit', tool_use_id: 'switch',
        tool_input: { file_path, old_string: 'pnpm@10', new_string: 'npm@10' },
        tool_response: { filePath: file_path },
      });
      assert.doesNotMatch(contextOf(output), /Confirm a migration|This package uses pnpm/);
      assert.equal(session.state().entries.at(-1).event.observations.facts?.stack_signals, undefined);
    }
  });

  it('reviews a type escape that an edit adds, and saves none of its text', async (t) => {
    const session = createSession(t, { files: { ...STACK_FILES.typescript, 'src/app.ts': 'export const answer = load();\n' }, env: BUILD });
    await session.start();
    const call = {
      tool_name: 'Edit', tool_use_id: 'escape',
      tool_input: { file_path: join(session.repo, 'src/app.ts'), old_string: 'load();', new_string: 'load() as any;' },
    };
    await session.hook('PreToolUse', call);
    session.write('src/app.ts', 'export const answer = load() as any;\n');
    await session.hook('PostToolUse', { ...call, tool_response: { filePath: call.tool_input.file_path } });
    const state = session.state();
    assert.deepEqual(state.entries.at(-1).event.observations.facts.stack_signals, ['typescript-safety']);
    assert.doesNotMatch(JSON.stringify(state), /load\(\)/);
  });

  it('uses native MultiEdit replacements only for the successful edit without persisting them', async (t) => {
    const session = createSession(t, { files: STACK_FILES.typescript, env: BUILD });
    await session.start();
    const file_path = join(session.repo, 'src/app.ts');
    const edits = [
      { old_string: '1;', new_string: 'lookupAmount();' },
      { old_string: 'lookupAmount();', new_string: 'fetchAmount() as any;' },
    ];
    const call = { tool_name: 'MultiEdit', tool_input: { file_path, edits } };
    const failed = { ...call, tool_use_id: 'attempt' };
    await session.hook('PreToolUse', failed);
    const error = await session.hook('PostToolUseFailure', { ...failed, error: 'Edit failed.' });
    assert.doesNotMatch(contextOf(error), /unsafe assertion/);
    const retry = { ...call, tool_use_id: 'retry' };
    await session.hook('PreToolUse', retry);
    session.write('src/app.ts', 'export const answer: number = fetchAmount() as any;\n');
    const output = await session.hook('PostToolUse', { ...retry, tool_response: { filePath: file_path } });
    assert.match(contextOf(output), /unsafe assertion/);
    const state = session.state();
    const last = state.entries.at(-1).event;
    assert.equal(last.tool, 'edit');
    assert.deepEqual(last.observations.facts.stack_signals, ['typescript-safety']);
    assert.doesNotMatch(JSON.stringify(state), /lookupAmount|fetchAmount/);
  });

  it('records passing and failing test commands with their real exit codes', async (t) => {
    const session = createSession(t, { files: STACK_FILES.typescript, env: BUILD });
    await session.start();
    await session.bash('node --test', { output: 'ℹ tests 3\nℹ pass 3\nℹ fail 0' });
    await session.bash('node --test', { code: 1, output: '✖ adds numbers\nℹ tests 3\nℹ pass 2\nℹ fail 1' });
    const runs = session.state().entries.flatMap(({ event }) => event.observations.test_runs ?? []);
    assert.deepEqual(runs.map((run) => [run.command, run.passed, run.exit_code]), [['node --test', true, 0], ['node --test', false, 1]]);
  });

  it('counts turns past a call that never gets a result', async (t) => {
    const session = createSession(t, { files: STACK_FILES.plain, env: BUILD });
    await session.pre('Bash', { command: 'rm notes.txt' }); // The user's permissions deny it.
    await session.bash('ls');
    await session.bash('ls');
    await Promise.all([session.pre('Read', { file_path: 'notes.txt' }), session.pre('Read', { file_path: 'notes.txt' })]);
    const turns = session.state().entries.map(({ event }) => event).filter(({ type }) => type === 'tool_call').map(({ turn }) => turn);
    assert.deepEqual(turns, [1, 1, 2, 3, 3]);
  });

  // node --test --test-name-pattern='review test scope' test/claude-code-adapter.test.mjs
  it('limits review test scope across hook processes until the next user request', async t => {
    const session = createSession(t, { env: BUILD });
    await session.hook('UserPromptSubmit', { prompt: '/modulator:review' });
    const invoke = async command => (await session.pre('Bash', { command })).hookSpecificOutput?.permissionDecision;
    assert.equal(await invoke('pytest'), 'deny');
    assert.equal(await invoke('pytest tests/test_app.py'), undefined);
    await session.hook('UserPromptSubmit', { prompt: 'Continue the build' });
    assert.equal(await invoke('pytest'), undefined);
  });

  it('denies a search of the whole disk in build and stays dormant in chat', async (t) => {
    const chat = createSession(t);
    for (const [tool, input] of [['Glob', { pattern: '/**/*.py' }], ['Grep', { pattern: 'x', path: '~' }]]) {
      assert.deepEqual(await chat.pre(tool, input), {});
    }
    const build = createSession(t, { env: BUILD });
    for (const [tool, input] of [['Glob', { pattern: '/**/*.py' }], ['Grep', { pattern: 'x', path: '~' }]]) {
      const { hookSpecificOutput: answer } = await build.pre(tool, input);
      assert.deepEqual([answer.hookEventName, answer.permissionDecision], ['PreToolUse', 'deny']);
      assert.match(answer.permissionDecisionReason, /inside the repository/);
    }
    assert.deepEqual(await build.pre('Grep', { pattern: 'x', path: build.repo }), {});
  });

  it('answers a missing path with the files next to it', async (t) => {
    const session = createSession(t, { env: BUILD });
    const call = { tool_name: 'Read', tool_input: { file_path: join(session.repo, 'ap.py') }, tool_use_id: 'r1' };
    await session.hook('PreToolUse', call);
    const output = await session.hook('PostToolUseFailure', { ...call, error: 'File does not exist. Note: your current working directory is /repo.' });
    assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
    assert.match(contextOf(output), /app\.py/);
  });

  it('ignores a check that ran in another project', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    await session.edit('app.py', 'x = 2\n');
    const call = { cwd: session.outer, tool_name: 'Bash', tool_input: { command: 'pytest' }, tool_use_id: 'other' };
    await session.hook('PreToolUse', call);
    await session.hook('PostToolUse', { ...call, tool_response: { stdout: '3 passed', stderr: '' } });
    assert.equal((await session.stop()).decision, 'block');
  });

  it('lets every refused session finish: unchanged work once, changing work up to the limit', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    await session.edit('app.py', 'x = 2\n');
    assert.equal((await session.stop()).decision, 'block');
    const ended = await session.stop(true);
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /python-pytest-before-finish/);

    const busy = createSession(t, { env: BUILD });
    await busy.start();
    const decisions = [];
    for (let i = 0; i < 5; i++) {
      await busy.edit('app.py', `x = ${i + 2}\n`);
      decisions.push((await busy.stop(i > 0)).decision ?? 'allow');
      if (decisions.at(-1) === 'allow') break;
    }
    assert.deepEqual(decisions, ['block', 'block', 'block', 'allow']);

    // Without saved state nothing counts the refusals.
    busy.id = 'unknown-session';
    assert.deepEqual(await busy.stop(true), {});
  });

  it('never holds a finish in chat, silent or off mode', async (t) => {
    for (const [env, status] of [[{}, null], [{ ...BUILD, MODULATOR_MODE: 'silent' }, 'proposed'], [{ ...BUILD, MODULATOR_MODE: 'off' }, null]]) {
      const session = createSession(t, { env });
      const answers = [await session.start(), await session.edit('app.py', 'x = 2\n'), await session.stop()];
      assert.deepEqual(answers, [{}, {}, {}], JSON.stringify(env));
      if (env.MODULATOR_MODE === 'off') assert.equal(existsSync(session.stateDir), false);
      if (status) {
        const records = session.records();
        assert.ok(records.length > 0);
        assert.ok(records.every((record) => record.delivery.status === status && record.delivery.injected_bytes === 0));
      }
    }
  });

  it('sends a reminder again after each compaction, and once each time', async (t) => {
    const failure = {
      tool_name: 'Bash', tool_input: { command: 'pytest -k nothing' }, tool_use_id: 'open',
      error: 'Exit code 5\n3 deselected / 0 selected', is_interrupt: false,
    };
    for (const mode of ['active', 'silent']) {
      const session = createSession(t, { env: { ...BUILD, MODULATOR_MODE: mode } });
      const active = mode === 'active';
      const startText = contextOf(await session.start());
      assert.equal(startText !== '', active);
      let sent = 0;
      const fail = async (reminds) => {
        const text = contextOf(await session.hook('PostToolUseFailure', failure));
        sent += Number(reminds);
        assert.equal(/ran no selected tests/.test(text), active && reminds, text);
        const selected = session.records().filter(({ opportunity, decision }) =>
          opportunity.rule_id === 'pytest-empty-selection' && decision.status === 'selected');
        assert.equal(new Set(selected.map(({ record_id }) => record_id)).size, sent, mode);
      };
      const compact = async () => assert.equal(contextOf(await session.hook('SessionStart', { source: 'compact' })), startText);

      await fail(true);
      await fail(false);
      await session.hook('SessionStart', { source: 'resume' });
      await fail(false);
      await session.hook('PreToolUse', failure); // This call is open during the compactions.
      await compact();
      await compact();
      await fail(true);
      if (!active) continue;
      await fail(false);
      await compact();
      await fail(true);
    }
  });

  it('keeps open checks and the review allowance after a compaction', { skip: NOT_WINDOWS }, async (t) => {
    const session = createSession(t, { env: BUILD, user: REVIEW.user });
    const reviews = installReviewer(session, [PASS, PASS, PASS]);
    const selectNothing = () => session.bash('pytest -k nothing', { code: 5, output: '3 deselected / 0 selected' });
    await session.start();
    await session.edit('app.py', 'x = 2\n');
    assert.match(contextOf(await selectNothing()), /ran no selected tests/);
    await session.hook('SessionStart', { source: 'compact' });
    assert.match(contextOf(await selectNothing()), /ran no selected tests/);
    assert.match((await session.stop()).reason, /python-pytest-before-finish/);
    await session.bash('pytest', { output: '3 passed' });
    assert.match((await session.stop(true)).systemMessage, /review \(claude, opus\) passed/);

    await session.hook('SessionStart', { source: 'compact' });
    await session.edit('app.py', 'x = 3\n');
    await session.bash('pytest', { output: '3 passed' });
    assert.match((await session.stop()).systemMessage, /review \(claude, opus\) passed/);
    await session.edit('app.py', 'x = 4\n');
    await session.bash('pytest', { output: '3 passed' });
    assert.deepEqual(await session.stop(), {});
    assert.equal(reviews().length, 2);
  });

  it('keeps the checkout clean and the prompt and sources out of its state', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    await session.hook('UserPromptSubmit', { prompt: 'sekrit request' });
    await session.edit('app.py', 'token = "sekrit source"\n');
    assert.match(contextOf(await session.edit('data.json', '{"token": "sekrit')), /data\.json appears truncated/);
    await session.stop();
    assert.equal(session.git('status', '--porcelain', '--ignored', '-uall'), ' M app.py\n?? data.json\n');
    assert.doesNotMatch(JSON.stringify([session.state(), session.records()]), /sekrit/);
  });

  it('skips a team pack that nobody approved and says so', async (t) => {
    const rule = { id: 'team-stop', pack: 'team', description: 'Refuse.', when: { event: 'finish', role: 'build', detector: 'always' }, do: { refuse: 'No.' } };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const session = createSession(t, { files: { ...STACK_FILES.plain, '.modulator/pack.json': JSON.stringify(pack) }, env: BUILD });
    assert.match((await session.start()).systemMessage, /"team-pack".*not approved/);
    assert.deepEqual(await session.stop(), {});
  });

  it('continues a session after a damaged state file', async (t) => {
    const session = createSession(t, { env: BUILD });
    await session.start();
    writeFileSync(join(session.stateDir, 'claude-code-sessions', 'session-1.json'), '{"version":1,');
    assert.deepEqual(await session.pre('Read', { file_path: 'app.py' }), {
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: contextOf(await createSession(t, { env: BUILD }).start()) },
    });
  });

  it('answers malformed and unknown events with an empty object', async (t) => {
    const session = createSession(t, { env: BUILD });
    for (const stdin of ['', 'not json', 'null', '[]', '{}', '{"hook_event_name":"Stop"}', '{"hook_event_name":"Notification","session_id":"s"}']) {
      assert.deepEqual(await session.raw(stdin), {}, stdin);
    }
    assert.deepEqual(await session.pre('WebFetch', { url: 'https://example.com' }), {});
    assert.equal(existsSync(session.stateDir), false);
  });

  it('stops work, but not the finish, when a setting puts state into the checkout', async (t) => {
    const session = createSession(t, { env: BUILD });
    session.env = { ...BUILD, MODULATOR_STATE_DIR: join(session.repo, '.state') };
    assert.match((await session.start()).systemMessage, /outside the repository/);
    assert.equal((await session.hook('UserPromptSubmit', { prompt: 'hi' })).decision, 'block');
    assert.equal((await session.pre('Bash', { command: 'ls' })).hookSpecificOutput.permissionDecision, 'deny');
    assert.deepEqual(await session.stop(), {});
    assert.equal(session.git('status', '--porcelain', '-uall'), '');
  });

  // node --test --test-name-pattern='reserves both review passes' test/claude-code-adapter.test.mjs
  it('reserves both review passes when a build guard holds the first finish', { skip: NOT_WINDOWS }, async t => {
    const session = createSession(t, { ...REVIEW, files: {
      ...REVIEW.files,
      'src/load.mjs': 'export const load = () => 1;\n',
      'test/load.test.mjs': "import { load } from '../src/load.mjs';\nload();\n",
    } });
    const reviews = installReviewer(session, [NEEDS_FIX, PASS]);
    await session.start();
    await session.edit('src/load.mjs', 'export const load = () => 2;\n');
    assert.match((await session.stop()).reason ?? '', /test\/load.test.mjs/);
    assert.equal(reviews().length, 0);
    await session.bash('node --test test/load.test.mjs', { output: '1 passed' });
    assert.match((await session.stop(true)).reason ?? '', /needs-fix/);
    await session.edit('app.py', 'x = 2\n');
    await session.stop(true);
    assert.equal(reviews().length, 2);
  });

  it('reviews a frozen copy, returns the findings and accepts the repair', { skip: NOT_WINDOWS }, async (t) => {
    const session = createSession(t, REVIEW);
    const reviews = installReviewer(session, [NEEDS_FIX, PASS]);
    session.write('SPEC.md', 'x must stay positive.\n');
    await session.start();
    await session.hook('UserPromptSubmit', { prompt: '/modulator:build SPEC.md' });
    await session.hook('UserPromptSubmit', { prompt: 'Change x' });
    // A question that changes nothing costs no review, also with changes from before the session.
    assert.deepEqual(await session.stop(), {});

    await session.edit('app.py', 'x = -1\n');
    session.git('commit', '-qam', 'change x'); // A commit does not hide the change.
    const refused = await session.stop();
    assert.equal(refused.decision, 'block');
    assert.match(refused.reason, /needs-fix[\s\S]*x must stay positive/);
    const [review] = reviews();
    assert.equal(reviews().length, 1);
    assert.equal(review.source, 'x = -1\n');
    assert.ok(!review.cwd.startsWith(session.repo) && !existsSync(review.cwd));
    assert.equal(readFileSync(join(session.repo, 'app.py'), 'utf8'), 'x = -1\n');
    assert.deepEqual([review.depth, review.hook], ['1', '{}']);
    for (const text of ['<spec>\nx must stay positive.', 'Change x', '+x = -1']) assert.ok(review.prompt.includes(text), text);

    await session.edit('app.py', 'x = 4\n');
    assert.match((await session.stop(true)).systemMessage, /review \(claude, opus\) passed/);
    assert.equal(reviews().length, 2);
    await session.edit('app.py', 'x = 5\n');
    assert.deepEqual(await session.stop(), {});
    assert.equal(reviews().length, 2); // Up to two automatic reviews per session.
  });

  // node --test --test-name-pattern='reviews only edits made after the build command' test/claude-code-adapter.test.mjs
  it('reviews only edits made after the build command', { skip: NOT_WINDOWS }, async (t) => {
    const session = createSession(t, { ...REVIEW, env: { MODULATOR_ROLE: 'chat' } });
    const reviews = installReviewer(session, [PASS]);
    await session.start();
    await session.hook('UserPromptSubmit', { prompt: 'Earlier work' });
    await session.edit('app.py', 'x = 1\npre_command = True\n');
    session.write('earlier.txt', 'existing untracked work\n');
    session.write('SPEC.md', 'Change only x.\n');
    await session.hook('UserPromptSubmit', { prompt: '/modulator:build SPEC.md' });
    assert.deepEqual(await session.stop(), {});
    assert.equal(reviews().length, 0);

    await session.edit('app.py', 'x = 2\npre_command = True\n');
    session.git('commit', '-qam', 'change x');
    await session.stop();
    const [review] = reviews();
    assert.ok(review);
    assert.match(review.prompt, /<spec>\nChange only x\./);
    assert.match(review.prompt, /\+x = 2/);
    assert.doesNotMatch(review.prompt, /\+pre_command|earlier\.txt/);
    assert.equal(review.source, 'x = 2\npre_command = True\n');
    assert.deepEqual(session.git('status', '--short'), '?? SPEC.md\n?? earlier.txt\n');
  });

  it('runs the second look once, after the first review, with its own model', { skip: NOT_WINDOWS }, async (t) => {
    const session = createSession(t, { ...REVIEW, user: { review_model: 'anthropic/sonnet', second_look_model: 'anthropic/opus' } });
    const reviews = installReviewer(session, [PASS, NEEDS_FIX, PASS]);
    writeFileSync(join(session.outer, 'transcript.jsonl'), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Request from the transcript' } })}\n`);
    await session.start();
    await session.edit('app.py', 'x = -1\n');
    const refused = await session.stop();
    assert.equal(refused.decision, 'block');
    assert.match(refused.reason, /second model/);
    assert.match(refused.systemMessage, /review \(claude, sonnet\) passed/);
    assert.deepEqual(reviews().map(({ args }) => args.at(-1)), ['sonnet', 'opus']);
    assert.match(reviews()[0].prompt, /Request from the transcript/);
    assert.ok(reviews()[0].prompt.includes(REVIEW_AUDIT_GUIDE));

    await session.edit('app.py', 'x = 4\n');
    assert.match((await session.stop(true)).systemMessage, /review \(claude, sonnet\) passed/);
    await session.edit('app.py', 'x = 5\n');
    assert.deepEqual(await session.stop(), {});
    assert.equal(reviews().length, 3);
  });

  it('allows the finish and says so when a review cannot give a verdict', { skip: NOT_WINDOWS }, async (t) => {
    for (const [verdict, reason] of [['crash', /no credits/], [null, /could not start/]]) {
      const session = createSession(t, REVIEW);
      if (verdict) installReviewer(session, [verdict]);
      else {
        // A PATH with Git and without any reviewer.
        rmSync(join(session.bin, 'claude'));
        rmSync(join(session.bin, 'pi'));
        const gitOnly = join(session.outer, 'git-only');
        mkdirSync(gitOnly);
        symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(gitOnly, 'git'));
        session.env = { ...BUILD, PATH: session.bin + delimiter + gitOnly };
      }
      await session.start();
      await session.edit('app.py', 'x = -1\n');
      const output = await session.stop();
      assert.equal(output.decision, undefined);
      assert.match(output.systemMessage, /not reviewed/);
      assert.match(output.systemMessage, reason);
      const deliveries = session.records().filter((record) => record.opportunity.rule_id === 'fresh-self-review')
        .map((record) => record.delivery.status);
      assert.ok(deliveries.includes('failed') && !deliveries.includes('delivered'), String(deliveries));
    }
  });

  // node --test --test-name-pattern='failed review leaves' test/claude-code-adapter.test.mjs
  it('a failed review leaves the next pass for a changed revision', { skip: NOT_WINDOWS }, async t => {
    const session = createSession(t, REVIEW);
    const reviews = installReviewer(session, ['crash', PASS]);
    await session.start();
    await session.edit('app.py', 'x = 3\n');
    await session.stop();
    await session.stop();
    assert.equal(reviews().length, 1);
    await session.edit('app.py', 'x = 4\n');
    await session.stop();
    assert.deepEqual(reviews().map(review => review.source), ['x = 3\n', 'x = 4\n']);
  });

  // node --test --test-name-pattern='stops a reviewer at its time limit' test/claude-code-adapter.test.mjs
  it('stops a reviewer at its time limit', { skip: NOT_WINDOWS }, async (t) => {
    const session = createSession(t);
    installReviewer(session, ['hang']);
    const result = await runClaudeCodeReview({
      config: { kind: 'claude', program: join(session.bin, 'claude'), model: 'opus' },
      cwd: session.repo, scratchDir: join(session.stateDir, 'scratch'), sessionId: 's', timeoutMs: 2000, env: BASE_ENV,
    });
    assert.equal(result.ok, false);
    assert.match(result.failure_reason, /timed out/);
  });
});
