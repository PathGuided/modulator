import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { buildCodexAdapterCapabilities, HOOK_PATH, readExitCode, readPatch } from '../src/adapters/codex/index.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { readReviewOutput } from '../src/adapters/claude-code/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

// Settings of the machine that runs the tests must not reach the hook.
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE_|CODEX_|MODULATOR_|GIT_)/.test(name)));

const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': 'export const answer: number = 1;\n',
};

const update = (path, from, to) => `*** Update File: ${path}\n@@\n-${from}\n+${to}\n`;
const patchOf = (...files) => `*** Begin Patch\n${files.join('')}*** End Patch\n`;

/** Send the hook events of one Codex 0.180 session in a real Git checkout. */
function createSession(t, { files = FILES, env = {}, saved = true } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'codex-adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const transcript = join(outer, 'rollout.jsonl');
  writeFileSync(transcript, '');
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
  const session = {
    repo, stateDir, write,
    async hook(name, fields = {}) {
      const child = spawn(process.execPath, [HOOK_PATH], {
        cwd: repo, env: { ...BASE_ENV, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', CODEX_MODULATOR_ROLE: 'build', ...env },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.stdin.end(JSON.stringify({
        session_id: 'session-1', transcript_path: saved ? transcript : null, cwd: repo, hook_event_name: name, model: 'some-model', ...fields,
      }));
      const code = await new Promise((done) => child.once('close', done));
      assert.equal(code, 0, stderr);
      assert.equal(stderr, '');
      return JSON.parse(stdout);
    },
    start: () => session.hook('SessionStart', { source: 'startup' }),
    stop: (active = false) => session.hook('Stop', { stop_hook_active: active, last_assistant_message: 'Done.' }),
    /** One command. The payload never has the exit code. `logged: false` leaves it out of the session file too. */
    async bash(command, { code = 0, output = '', logged = true, cwd = repo } = {}) {
      const call = { cwd, tool_name: 'Bash', tool_input: { command }, tool_use_id: `call_${++calls}` };
      const before = await session.hook('PreToolUse', call);
      if (before.hookSpecificOutput?.permissionDecision === 'deny') return before;
      if (logged) appendFileSync(transcript, `${JSON.stringify({ type: 'event_msg', payload: {
        type: 'item_completed', item: { type: 'CommandExecution', id: call.tool_use_id, status: code ? 'failed' : 'completed', aggregated_output: output, exit_code: code },
      } })}\n`);
      return session.hook('PostToolUse', { ...call, tool_response: output });
    },
    /** One patch. Codex sends no result for a patch that does not apply. */
    async patch(text, apply) {
      const call = { tool_name: 'apply_patch', tool_input: { command: text }, tool_use_id: `call_${++calls}` };
      const before = await session.hook('PreToolUse', call);
      if (!apply || before.hookSpecificOutput?.permissionDecision === 'deny') return before;
      apply();
      return session.hook('PostToolUse', { ...call, tool_response: 'Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess.' });
    },
  };
  return session;
}

const contextOf = (output) => output.hookSpecificOutput?.additionalContext ?? '';
const breakTypes = (session) => session.patch(
  patchOf(update('src/app.ts', FILES['src/app.ts'].trim(), "export const answer: number = 'one';")),
  () => session.write('src/app.ts', "export const answer: number = 'one';\n"),
);

describe('Codex payloads', () => {
  it('reads each file of a patch, with its new text, and no header from unchanged text', () => {
    const calls = readPatch(patchOf(
      '*** Update File: docs/a.md\n*** Move to: docs/b.md\n@@ intro\n *** Update File: generated/api.ts\n-old\n+new\n@@\n-x\n+y\n',
      '*** Add File: src/new.ts\n+export const a = 1;\n+\n',
      '*** Delete File: gone.ts\n',
    ));
    assert.deepEqual(calls, [
      { tool_name: 'MultiEdit', tool_input: { file_path: 'docs/a.md', edits: [
        { old_string: '*** Update File: generated/api.ts\nold\n', new_string: '*** Update File: generated/api.ts\nnew\n' },
        { old_string: 'x\n', new_string: 'y\n' },
      ] } },
      { tool_name: 'Edit', tool_input: { file_path: 'docs/b.md' } },
      { tool_name: 'Write', tool_input: { file_path: 'src/new.ts', content: 'export const a = 1;\n\n' } },
      { tool_name: 'Edit', tool_input: { file_path: 'gone.ts' } },
    ]);
  });

  it('reads an exit code only from the finished command with the same ID', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-exit-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'rollout.jsonl');
    const line = (type, id, exit_code) => JSON.stringify({ payload: { type, item: { type: 'CommandExecution', id, exit_code } } });
    writeFileSync(file, [
      line('item_completed', 'call_1', 0), line('item_started', 'call_2', 0), line('item_completed', 'call_22', 0),
      line('item_completed', 'call_3', 4), '{"payload":{"type":"item_completed","item":{"type":"CommandExecution","id":"call_4"',
    ].join('\n'));
    assert.deepEqual(['call_1', 'call_2', 'call_3', 'call_4'].map((id) => readExitCode(file, id, 0)), [0, null, 4, null]);
    assert.equal(readExitCode(null, 'call_1', 0), null);
  });

  it('refuses a capability that the hooks do not have', () => {
    for (const flag of ['change_input', 'change_output']) {
      assert.throws(() => buildCodexAdapterCapabilities({ capabilities: { [flag]: true } }), /Codex adapter cannot enable/);
    }
  });
});

describe('Codex hook process', { concurrency: 4 }, () => {
  it('holds a finish until the typecheck passes on the current code', async (t) => {
    const session = createSession(t);
    assert.match(contextOf(await session.start()), /typecheck/);
    await breakTypes(session);
    const held = await session.stop();
    assert.equal(held.decision, 'block');
    assert.match(held.reason, /ts-typecheck-before-finish/);

    await session.bash('npm run typecheck', { code: 2, output: 'src/app.ts(1,14): error TS2322' });
    await session.patch(patchOf(update('src/app.ts', "export const answer: number = 'one';", 'export const answer: number = 2;')),
      () => session.write('src/app.ts', 'export const answer: number = 2;\n'));
    assert.equal((await session.stop(true)).decision, 'block', 'a failed typecheck does not count');
    await session.bash('npm run typecheck');
    assert.equal((await session.stop(true)).decision, undefined);
  });

  it('keeps open checks when a command runs in another folder, and does not count a check from there', async (t) => {
    const session = createSession(t);
    await session.start();
    await breakTypes(session);
    await session.bash('ls', { cwd: join(session.repo, 'src') });
    await session.bash('npm run typecheck', { cwd: session.stateDir });
    assert.equal((await session.stop()).decision, 'block');
  });

  it('counts a patched file only after the patch applied', async (t) => {
    const session = createSession(t);
    await session.start();
    await session.patch(patchOf(update('src/app.ts', 'not in the file', 'x')));
    assert.deepEqual(await session.stop(), {});
  });

  it('refuses a patch when a team replacement protects its second file', async (t) => {
    const rule = {
      id: 'use-edit-tools', pack: 'team', description: 'Protect generated files.',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const session = createSession(t, { files: { ...FILES, '.modulator/pack.json': JSON.stringify(pack) } });
    createTrustStore({ stateDir: session.stateDir }).approve({ repoPath: session.repo, pack });
    await session.start();
    const { hookSpecificOutput: answer } = await session.patch(patchOf('*** Add File: notes.txt\n+a\n', update('generated/api.ts', 'a', 'b')));
    assert.deepEqual([answer.hookEventName, answer.permissionDecision], ['PreToolUse', 'deny']);
    assert.match(answer.permissionDecisionReason, /Generated file/);
    assert.deepEqual(await session.patch(patchOf('*** Update File: docs/a.md\n@@\n *** Update File: generated/api.ts\n-a\n+b\n')), {});
  });

  it('sends the start text again after a compaction, but not when a session is resumed', async (t) => {
    const session = createSession(t);
    const text = contextOf(await session.start());
    assert.ok(text);
    assert.deepEqual(await session.hook('SessionStart', { source: 'resume' }), {});
    assert.equal(contextOf(await session.hook('SessionStart', { source: 'compact' })), text);
  });

  it('says once that exit codes are missing, and does not count such a check as passed', async (t) => {
    const session = createSession(t);
    await session.start();
    await breakTypes(session);
    assert.match((await session.bash('npm run typecheck', { logged: false })).systemMessage, /no exit code/);
    assert.equal((await session.bash('npm run typecheck', { logged: false })).systemMessage, undefined);
    assert.equal((await session.stop()).decision, 'block');
  });

  it('leaves the finish checks off, and says so, in a session without a session file', async (t) => {
    const session = createSession(t, { saved: false });
    assert.match((await session.start()).systemMessage, /cannot run these rules.*ts-typecheck-before-finish/s);
    await breakTypes(session);
    assert.deepEqual(await session.stop(), {});
  });

  it('reads its own variables before the shared ones', async (t) => {
    const session = createSession(t, { env: { CODEX_MODULATOR_ROLE: 'nurse', MODULATOR_ROLE: 'build' } });
    assert.match((await session.start()).systemMessage, /Invalid CODEX_MODULATOR_ROLE "nurse"/);
    assert.equal((await session.hook('UserPromptSubmit', { prompt: 'Go' })).decision, 'block');
  });
});

/** Put a stand-in `codex` first on PATH. It logs what it got and answers with the next verdict of `verdicts`. */
function installReviewer(session, verdicts, { servers = [{ name: 'my.server' }, { name: 'other' }], code = 0 } = {}) {
  const bin = join(session.stateDir, '..', 'bin');
  const log = join(bin, 'reviews.jsonl');
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'mcp') { console.log(JSON.stringify(${JSON.stringify(servers)})); process.exit(${code}); }
const log = ${JSON.stringify(log)};
const nth = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\\n').length : 0;
appendFileSync(log, JSON.stringify({ args, cwd: process.cwd(), prompt: readFileSync(0, 'utf8'), source: readFileSync('src/app.ts', 'utf8') }) + '\\n');
const verdict = ${JSON.stringify(verdicts)}[nth];
console.log('{"type":"thread.started","thread_id":"t"}');
if (!verdict) { console.log('{"type":"turn.failed","error":{"message":"no credits"}}'); process.exit(1); }
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(verdict) } }));
console.log('{"type":"turn.completed","usage":{"input_tokens":9,"cached_input_tokens":4,"output_tokens":2}}');
`, { mode: 0o755 });
  return {
    path: `${bin}${delimiter}${process.env.PATH}`,
    read: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [],
  };
}

const PASS = { verdict: 'pass', findings: [], summary: 'Correct.' };
const NEEDS_FIX = {
  verdict: 'needs-fix', summary: 'One defect.',
  findings: [{ severity: 'blocking', summary: 'answer must stay 1', file: 'src/app.ts', line: 1, evidence: 'answer = 2' }],
};
const setAnswer = (session, from, to) => session.patch(
  patchOf(update('src/app.ts', `export const answer: number = ${from};`, `export const answer: number = ${to};`)),
  () => session.write('src/app.ts', `export const answer: number = ${to};\n`),
);

describe('Codex review', { concurrency: 4, skip: process.platform === 'win32' ? 'the stand-in reviewer is a shebang script' : false }, () => {
  const REVIEW = { CODEX_MODULATOR_STACK: 'none', CODEX_MODULATOR_REVIEW_CMD: 'codex' };

  for (const [reason, listing] of [['failed', { servers: [], code: 1 }], ['malformed', { servers: [{}] }]]) {
    it('does not launch the reviewer after a ' + reason + ' MCP listing', async (t) => {
      const env = { ...REVIEW };
      const session = createSession(t, { env });
      const reviews = installReviewer(session, [PASS], listing);
      env.PATH = reviews.path;
      await session.start();
      await setAnswer(session, 1, 2);
      const answer = await session.stop();
      assert.deepEqual(reviews.read(), []);
      assert.match(answer.systemMessage, /could not list them/);
    });
  }

  it('does not bill a disabled second look as a first review', async (t) => {
    const env = { CODEX_MODULATOR_STACK: 'none', CODEX_MODULATOR_SECOND_LOOK: 'other-model', CODEX_MODULATOR_DISABLE_RULES: 'second-look' };
    const session = createSession(t, { env });
    const reviews = installReviewer(session, [PASS]);
    env.PATH = reviews.path;
    await session.start();
    await setAnswer(session, 1, 2);
    await session.stop();
    assert.deepEqual(reviews.read(), []);
  });

  it('blocks invalid reviewer settings only in active mode', async (t) => {
    const env = { CODEX_MODULATOR_SECOND_LOOK: 'off' };
    const session = createSession(t, { env });
    for (const mode of ['off', 'silent', 'active']) {
      env.CODEX_MODULATOR_MODE = mode;
      const answer = await session.hook('UserPromptSubmit', { prompt: 'Check the build' });
      assert.equal(answer.decision, mode === 'active' ? 'block' : undefined, mode);
    }
    delete env.CODEX_MODULATOR_MODE;
    session.write('.modulator/config.json', JSON.stringify({ mode: 'silent' }));
    assert.deepEqual(await session.hook('UserPromptSubmit', { prompt: 'Check the build' }), {});
  });

  it('reviews a copy without the MCP servers, returns the findings, then runs the second look', async (t) => {
    const env = { ...REVIEW, CODEX_MODULATOR_SECOND_LOOK: 'other-model' };
    const session = createSession(t, { env });
    const reviews = installReviewer(session, [NEEDS_FIX, PASS]);
    env.PATH = reviews.path;
    await session.start();
    await session.hook('UserPromptSubmit', { prompt: 'Keep the answer' });
    assert.deepEqual(await session.stop(), {});
    assert.equal(reviews.read().length, 0, 'an unchanged project costs no review');

    await setAnswer(session, 1, 2);
    const held = await session.stop();
    assert.equal(held.decision, 'block');
    assert.match(held.reason, /answer must stay 1/);
    await setAnswer(session, 2, 3);
    assert.notEqual((await session.stop(true)).decision, 'block');

    const [first, second, ...more] = reviews.read();
    assert.deepEqual(more, []);
    const model = ({ args }) => args[args.indexOf('--model') + 1];
    assert.deepEqual([model(first), model(second)], ['some-model', 'other-model'], 'the first review uses the model of the session');
    assert.match(first.prompt, /Keep the answer/);
    assert.equal(first.source, 'export const answer: number = 2;\n');
    assert.ok(!first.cwd.startsWith(session.repo) && !existsSync(first.cwd));
    assert.equal(first.args[first.args.indexOf('--sandbox') + 1], 'read-only');
    assert.ok(first.args.includes('mcp_servers={"my.server"={enabled=false},"other"={enabled=false}}'));
  });

  it('allows the finish and says why when the review gives no verdict', async (t) => {
    const env = { ...REVIEW };
    const session = createSession(t, { env });
    env.PATH = installReviewer(session, []).path;
    await session.start();
    await setAnswer(session, 1, 2);
    const answer = await session.stop();
    assert.equal(answer.decision, undefined);
    assert.match(answer.systemMessage, /not reviewed: The reviewer exited with 1\. no credits/);
  });

  it('starts no review in a session that cannot return its findings', async (t) => {
    const env = { ...REVIEW };
    const session = createSession(t, { env, saved: false });
    const reviews = installReviewer(session, [NEEDS_FIX]);
    env.PATH = reviews.path;
    await session.start();
    await setAnswer(session, 1, 2);
    assert.notEqual((await session.stop()).decision, 'block');
    assert.deepEqual(reviews.read(), []);
  });

  it('accepts no verdict from a turn that did not end', () => {
    const events = [{ type: 'thread.started' }, { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(PASS) } }];
    const read = (...more) => readReviewOutput([...events, ...more].map((event) => JSON.stringify(event)).join('\n'));
    assert.equal(read(), null);
    assert.equal(read({ type: 'turn.completed', usage: { input_tokens: 9, cached_input_tokens: 4, output_tokens: 2 } }).verdict, 'pass');
  });
});
