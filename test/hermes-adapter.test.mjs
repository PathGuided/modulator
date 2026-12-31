import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderHermesSkill } from '../src/adapters/hermes/commands.mjs';
import { SettingError, createHermesHandler } from '../src/adapters/hermes/index.mjs';
import { WORKFLOW_COMMANDS } from '../src/workflow/commands.mjs';
import { adapter, HERMES, PYTHON, NO_PYTHON, runPlugin } from './hermes-sdk.mjs';

function workspace(t, settings = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hermes-modulator-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const state = join(root, 'state');
  mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  writeFileSync(join(cwd, 'package.json'), '{"scripts":{"typecheck":"tsc --noEmit"}}');
  writeFileSync(join(cwd, 'tsconfig.json'), '{}');
  const env = { MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: state, MODULATOR_ROLE: 'build', ...settings };
  const handle = createHermesHandler(env);
  const send = (event, fields = {}) => handle({ session_id: 'one', model: 'offline', cwd, event, ...fields });
  return { cwd, state, env, send };
}

const search = { tool_name: 'search_files', tool_call_id: 's', args: { path: '/', pattern: 'query' } };
const write = { tool_name: 'write_file', tool_call_id: 'w', args: { path: 'entry.ts', content: 'let x = 1;' } };

test('Hermes keeps edits and finish checks in their own session and releases them on reset', async t => {
  const { send, cwd } = workspace(t);
  const start = await send('start');
  assert.match(start.message, /typecheck/);
  assert.match(start.warning, /fresh-self-review/);
  assert.equal((await send('tool_call', search)).block, true);
  await send('tool_call', write);
  writeFileSync(join(cwd, write.args.path), write.args.content);
  const receipt = JSON.parse((await send('tool_result', { ...write, result: '{"success":true}' })).result);
  assert.equal(receipt.success, true);
  assert.match(receipt.modulator_note, /typecheck/);
  // Plain-text (non-JSON) tool results receive unambiguous [Modulator] attribution.
  const plainSession = { session_id: 'plain-note', model: 'offline' };
  await send('start', plainSession);
  await send('tool_call', { ...write, ...plainSession });
  const plain = (await send('tool_result', { ...write, ...plainSession, result: 'Saved entry.ts' })).result;
  assert.match(plain, /^Saved entry\.ts\n\n\[Modulator\] [\s\S]*typecheck/);
  assert.equal((await send('finish', { session_id: 'two' })).block, undefined);
  const finish = await send('finish');
  assert.equal(finish.block, true);
  assert.match(finish.message, /typecheck/);
  await send('end');
  assert.equal((await send('finish')).block, undefined);
});

test('Hermes preserves failed terminal status when storing long output outside the checkout', async t => {
  const { send, state } = workspace(t);
  const run = { tool_name: 'terminal', tool_call_id: 't', args: { command: 'npm test' } };
  await send('tool_call', run);
  const output = 'a very long output line\n'.repeat(2000);
  const result = JSON.stringify({ output, exit_code: 7, error: 'failure' });
  const changed = JSON.parse((await send('tool_result', { ...run, result, status: 'error' })).result);
  assert.equal(changed.exit_code, 7);
  assert.equal(changed.error, 'failure');
  assert.ok(changed.output.length < output.length);
  assert.ok(changed.output.includes(state));
});

test('Hermes honors silent mode and an explicit off switch', async t => {
  const { send, state } = workspace(t, { MODULATOR_MODE: 'silent' });
  assert.equal((await send('start')).message, undefined);
  assert.equal((await send('tool_call', search)).block, undefined);
  const records = readFileSync(join(state, 'records', 'one.jsonl'), 'utf8');
  assert.match(records, /block-root-traversal/);
  const off = workspace(t, { MODULATOR_MODE: 'off' });
  assert.deepEqual(await off.send('tool_call', search), {});
  assert.equal(existsSync(off.state), false);
});

// node --test --test-name-pattern='Hermes Python hooks' test/hermes-adapter.test.mjs
test('Hermes Python hooks pass events to the bridge and skip nonlocal workspaces', t => {
  const { cwd, env } = workspace(t);
  runPlugin(t, `
load()
call = dict(session_id="local", tool_name="search_files", args={"path": "/", "pattern": "word"}, tool_call_id="1")
os.environ["TERMINAL_ENV"] = "docker"
assert fire("tool.before_call", **call) == []
class TerminalPolicyUnavailable(Exception):
    pass
module("terminal_backends.terminal_scope", TerminalPolicyUnavailable=TerminalPolicyUnavailable,
       terminal_env=lambda *_: "local")
assert "Scope this lookup" in fire("tool.before_call", **call)[0]
os.environ["TERMINAL_ENV"] = "local"
sys.modules["terminal_backends.terminal_scope"].terminal_env = lambda *_: "ssh"
assert fire("tool.before_call", **call) == []
sys.modules["terminal_backends.terminal_scope"].terminal_env = lambda *_: "local"
assert "typecheck" in fire("turn.before_start", session_id="local", model="offline")[0]
assert "Scope this lookup" in fire("tool.before_call", **call)[0]
fire("session.compacted", session_id="local", old_session_id="", kind="summarize", reason="manual")
assert "typecheck" in fire("turn.before_start", session_id="local", model="offline")[0]
listed = json.dumps({"skills": [{"name": "modulator:build", "category": "a"}, {"name": "other", "category": "b"}], "count": 2})
[seen] = fire("tool.transform_result", session_id="local", tool_name="skills_list", args={}, result=listed)
assert json.loads(seen) == {"skills": [{"name": "other", "category": "b"}], "categories": ["b"], "count": 1}
assert "off" in commands["modulator"](context("local"), "off")
assert fire("tool.before_call", **call) == []
fire("subagent.stopped", parent_session_id="local", child_session_id="child")
fire("session.close", session_id="local")
`, { cwd, env: { ...env, MODULATOR_MODE: 'active' } });
});

// node --test --test-name-pattern='without a working bridge' test/hermes-adapter.test.mjs
test('Hermes work continues without a working bridge, and the user is told once', { skip: process.platform === 'win32' }, t => {
  const { cwd, env, state } = workspace(t);
  const code = `
load()
for session in ("one", "two"):
    for number in range(5):
        assert fire("tool.before_call", session_id=session, tool_name="terminal", args={"command": "ls"}, tool_call_id=str(number)) == []
    assert fire("turn.before_verify", session_id=session, attempt=0) == []
assert len(posts) == 2 and all(sys.argv[2] in post for post in posts), posts
`;
  if (!PYTHON) return t.skip(NO_PYTHON);
  // No Node.js, one that is too old, and one that stops at once.
  for (const [exit, told] of [[null, 'Node.js 22.19'], [3, 'Node.js 22.19'], [1, 'its process stopped']]) {
    const bin = join(state, `bin-${exit}`);
    mkdirSync(bin, { recursive: true });
    if (exit !== null) {
      writeFileSync(join(bin, 'node'), `#!/bin/sh\nexit ${exit}\n`);
      chmodSync(join(bin, 'node'), 0o755);
    }
    const run = spawnSync(PYTHON, ['-I', '-B', '-c', HERMES + code, adapter, told], { cwd, env: { ...env, PATH: bin, HOME: state }, encoding: 'utf8' });
    assert.equal(run.status, 0, `${exit}: ${run.stderr}`);
  }
});

// node --test --test-name-pattern='invalid setting' test/hermes-adapter.test.mjs
test('an invalid setting blocks Hermes tool calls with the reason', t => {
  const { cwd, env } = workspace(t);
  runPlugin(t, `
load()
assert "role" in fire("tool.before_call", session_id="one", tool_name="terminal", args={"command": "ls"}, tool_call_id="1")[0].lower()
assert len(posts) == 1 and "role" in posts[0].lower(), posts
`, { cwd, env: { ...env, MODULATOR_ROLE: 'nonsense', MODULATOR_MODE: 'active' } });
});

test('Hermes rejects in-project state without blocking a silent session', async t => {
  const { cwd } = workspace(t);
  const state = join(cwd, 'state');
  const handle = createHermesHandler({ MODULATOR_USER_CONFIG: '', MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: state });
  const call = { ...search, event: 'tool_call', cwd, session_id: 'bad-state' };
  await assert.rejects(handle(call), error => error instanceof SettingError && /outside the checkout/.test(error.message));
  const silentHandle = createHermesHandler({ MODULATOR_USER_CONFIG: '', MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: state, MODULATOR_MODE: 'silent' });
  const reply = await silentHandle(call);
  assert.equal(reply.block, undefined);
  assert.match(reply.warning, /silent mode/);
  assert.equal(existsSync(state), false);
});

// node --test --test-name-pattern='Hermes chat' test/hermes-adapter.test.mjs
test('Hermes chat skips the bridge across compaction and wakes for build or a configured build role', t => {
  const { cwd, env } = workspace(t, { MODULATOR_ROLE: '' });
  const config = join(cwd, '..', 'config.yaml');
  writeFileSync(config, 'role: build\n');
  runPlugin(t, `
load()
state = sys.modules["plugin_under_test"]._state
assert not fire("turn.before_start", session_id="one", user_message="hello")
assert not state.bridges.bridges
fire("session.compacted", old_session_id="one", session_id="two", kind="summarize")
assert not fire("tool.before_call", session_id="two", tool_name="search_files", args={"path": "/"})
assert not state.bridges.bridges
build = '[IMPORTANT: The user has invoked the "modulator:build" skill, so follow it.]'
assert fire("turn.before_start", session_id="two", user_message=build, model="offline")
fire("session.close", session_id="two")
assert not state.bridges.bridges
assert not fire("turn.before_start", session_id="a", user_message="hello")
commands["modulator"](context("a"), "status")
assert "a" in state.bridges.folders
fire("session.compacted", old_session_id="a", session_id="b", kind="summarize")
fire("session.close", session_id="b")
assert not state.bridges.bridges and not state.bridges.folders
state.env["MODULATOR_USER_CONFIG"] = sys.argv[2]
assert fire("turn.before_start", session_id="three", user_message="hello", model="offline")
fire("session.close", session_id="three")
assert not state.bridges.bridges
`, { cwd, env, args: [config] });
});

test('Hermes stays completely dormant in chat until build is invoked', async t => {
  const { cwd, env } = workspace(t);
  const handle = createHermesHandler({ ...env, MODULATOR_ROLE: 'chat' });
  const start = await handle({ event: 'start', cwd, session_id: 'chat-dormant', is_new: true, prompt: 'hello' });
  assert.deepEqual(start, { dormant: true });
  const call = await handle({ ...search, event: 'tool_call', cwd, session_id: 'chat-dormant' });
  assert.deepEqual(call, {});
  const finish = await handle({ event: 'finish', cwd, session_id: 'chat-dormant' });
  assert.deepEqual(finish, {});
});

test('only a completed foreground typecheck clears a Hermes build reminder', async t => {
  for (const [output, background, shouldRefuse] of [
    [{ exit_code: 0 }, false, false],
    [{ exit_code: 0 }, true, true],
    [{}, false, true],
  ]) {
    const { send, cwd } = workspace(t);
    await send('tool_call', write);
    writeFileSync(join(cwd, write.args.path), write.args.content);
    await send('tool_result', { ...write, result: '{"success":true}' });
    const check = { tool_name: 'terminal', tool_call_id: 'c', args: { command: 'tsc --noEmit', background } };
    await send('tool_call', check);
    await send('tool_result', { ...check, result: JSON.stringify({ ...output, output: '' }) });
    assert.equal(Boolean((await send('finish')).block), shouldRefuse, JSON.stringify({ output, background }));
  }
});

async function editThenRun(t, args, result = { output: '', exit_code: 0, error: null }) {
  const ws = workspace(t);
  await ws.send('tool_call', write);
  writeFileSync(join(ws.cwd, write.args.path), write.args.content);
  await ws.send('tool_result', { ...write, result: '{"success":true}' });
  for (const [index, step] of args(ws.cwd).entries()) {
    const run = { tool_name: 'terminal', tool_call_id: `c${index}`, args: step.args };
    await ws.send('tool_call', run);
    await ws.send('tool_result', { ...run, result: JSON.stringify({ ...result, ...step.result }) });
  }
  return Boolean((await ws.send('finish')).block);
}

test('a Hermes typecheck counts only when it ran in this project', async t => {
  const command = 'tsc --noEmit';
  const cases = [
    ['workdir elsewhere', cwd => [{ args: { command, workdir: join(cwd, '..') } }], true],
    ['workdir is the project', cwd => [{ args: { command, workdir: cwd } }], false],
    ['an earlier cd elsewhere', cwd => [
      { args: { command: 'cd ..' }, result: { cwd: join(cwd, '..') } }, { args: { command } },
    ], true],
    ['a cd elsewhere and back', cwd => [
      { args: { command: 'cd ..' }, result: { cwd: join(cwd, '..') } },
      { args: { command: 'cd -' }, result: { cwd } }, { args: { command } },
    ], false],
  ];
  await Promise.all(cases.map(async ([name, steps, refused]) =>
    assert.equal(await editThenRun(t, steps), refused, name)));
});

test('a Hermes command without an outcome is not a failed check', async t => {
  const cases = [
    ['failed', { exit_code: 1 }, true],
    ['yielded', { exit_code: null, status: 'yielded_to_background' }, false],
    ['refused', { exit_code: -1, error: 'BLOCKED', status: 'blocked' }, false],
    ['interrupted', { exit_code: 130, output: '[Command interrupted]' }, false],
    ['timed out', { exit_code: 124, output: '[Command timed out after 180s]' }, false],
  ];
  await Promise.all(cases.map(async ([name, second, refused]) => {
    const { send, cwd } = workspace(t);
    rmSync(join(cwd, 'tsconfig.json'));
    const edit = { tool_name: 'write_file', tool_call_id: 'w', args: { path: 'entry.js', content: 'let x = 1;' } };
    for (const [id, result] of [['1', { exit_code: 0 }], ['2', second]]) {
      const run = { tool_name: 'terminal', tool_call_id: id, args: { command: 'npm test' } };
      await send('tool_call', run);
      await send('tool_result', { ...run, result: JSON.stringify({ output: '', error: null, ...result }) });
      if (id === '1') {
        await send('tool_call', edit);
        writeFileSync(join(cwd, 'entry.js'), edit.args.content);
        await send('tool_result', { ...edit, result: '{"success":true}' });
      }
    }
    assert.equal(Boolean((await send('finish')).block), refused, name);
  }));
});

test('Hermes gets the start text once, and again after a compaction that can rename the session', async t => {
  const { send, cwd } = workspace(t);
  assert.match((await send('start')).message, /typecheck/);
  assert.equal((await send('start')).message, undefined);
  await send('tool_call', write);
  writeFileSync(join(cwd, write.args.path), write.args.content);
  await send('tool_result', { ...write, result: '{"success":true}' });
  await send('compact', { kind: 'prune_tool_results' });
  assert.equal((await send('start')).message, undefined);
  await send('compact', { session_id: 'two', old_session_id: 'one', kind: 'summarize' });
  assert.match((await send('start', { session_id: 'two' })).message, /typecheck/);
  assert.equal((await send('finish', { session_id: 'two' })).block, true);
});

/** A build that changed one file and was asked for a review. */
async function openReview(t) {
  const ws = workspace(t);
  const send = (event, fields) => ws.send(event, { can_review: true, ...fields });
  rmSync(join(ws.cwd, 'tsconfig.json'));
  await send('start', { prompt: 'Export x as 1 from entry.js' });
  const edit = async content => {
    const call = { tool_name: 'write_file', tool_call_id: content, args: { path: 'entry.js', content } };
    const held = await send('tool_call', call);
    if (held.block) return held;
    writeFileSync(join(ws.cwd, 'entry.js'), content);
    return send('tool_result', { ...call, result: '{"success":true}' });
  };
  await edit('export const x = 1;\n');
  const asked = await send('finish');
  assert.match(asked.message, /Call modulator_review/);
  const answer = async fields => {
    const { task } = await send('review_task');
    return send('review_result', { review_id: task.id, ...fields });
  };
  const copies = () => readdirSync(join(ws.state, 'scratch', 'reviews'));
  return { ...ws, send, edit, answer, copies };
}

const verdict = (...findings) => JSON.stringify({ verdict: findings.length ? 'needs-fix' : 'pass', summary: '', findings });
const wrongValue = { severity: 'blocking', summary: 'x must be 2', file: 'entry.js', line: 1, evidence: 'export const x = 1;' };

test('a Hermes review reads a copy of the change, holds the project still and lets a passed build finish', async t => {
  const { send, edit, copies } = await openReview(t);
  const { task } = await send('review_task');
  const brief = readFileSync(join(task.folder, 'review.md'), 'utf8');
  assert.match(brief, /Export x as 1 from entry\.js/);
  assert.match(brief, /entry\.js/);
  assert.equal((await edit('changed during the review')).block, true);
  assert.equal((await send('review_task')).task, undefined, 'one reviewer at a time');
  assert.equal((await send('tool_call', { session_id: 'two', tool_name: 'terminal', args: { command: 'ls' } })).block, undefined);
  assert.match((await send('review_result', { review_id: task.id, answer: `Done.\n${verdict()}` })).message, /found no problem/);
  assert.deepEqual(copies(), []);
  assert.equal((await send('finish')).block, undefined);
});

test('a Hermes build must fix or reject what its review found', async t => {
  const fixed = await openReview(t);
  assert.match((await fixed.answer({ answer: verdict(wrongValue) })).message, /x must be 2/);
  assert.equal((await fixed.send('finish')).block, true);
  await fixed.edit('export const x = 2;\n');
  assert.match((await fixed.send('finish')).message, /Call modulator_review/);
  assert.match((await fixed.answer({ answer: verdict() })).message, /found no problem/);
  assert.equal((await fixed.send('finish')).block, undefined);

  const rejected = await openReview(t);
  await rejected.answer({ answer: verdict(wrongValue) });
  await rejected.send('review_task', { rejected_findings: [{ finding: 1, requirement: 'Export x as 1' }] });
  assert.equal((await rejected.send('finish')).block, undefined);
});

// node --test --test-name-pattern='Hermes rejection' test/hermes-adapter.test.mjs
test('a Hermes rejection only answers a finding from its own review', async t => {
  const { answer, send, edit } = await openReview(t);
  await answer({ answer: verdict(wrongValue) });
  await edit('export const x = 1; // revised\n');
  await send('review_task', { rejected_findings: [{ finding: 1, requirement: 'Export x as 1' }] });
  assert.equal((await send('finish')).block, true);
  await answer({ answer: verdict({ severity: 'blocking', summary: 'Missing validation' }) });
  const next = await send('finish');
  assert.equal(next.block, true);
  assert.match(next.message, /Missing validation/);
});

// node --test --test-name-pattern='deleted copy' test/hermes-adapter.test.mjs
test('Hermes findings name project files, not the deleted copy', async t => {
  const ws = workspace(t);
  rmSync(join(ws.cwd, 'tsconfig.json'));
  const cwd = join(ws.cwd, 'app');
  mkdirSync(cwd);
  mkdirSync(join(ws.cwd, 'lib'));
  const send = (event, fields) => ws.send(event, { cwd, can_review: true, ...fields });
  await send('start', { prompt: 'Add two files' });
  writeFileSync(join(cwd, 'entry.js'), '1');
  writeFileSync(join(ws.cwd, 'lib', 'other.js'), '1');
  await send('finish');
  const { task } = await send('review_task');
  const copy = join(task.folder, readdirSync(task.folder).find(name => existsSync(join(task.folder, name, 'app'))));
  const { message } = await send('review_result', { review_id: task.id, answer: verdict(
    { severity: 'blocking', summary: 'wrong value', file: join(copy, 'app', 'entry.js'), line: 1, evidence: `see ${join(copy, 'app', 'entry.js')}:1` },
    { severity: 'blocking', summary: 'wrong value', file: join(copy, 'lib', 'other.js'), line: 1, evidence: '1' },
  ) });
  assert.match(message.replaceAll(sep, '/'), /\(entry\.js:1\)[\s\S]*see entry\.js:1[\s\S]*\(\.\.\/lib\/other\.js:1\)/);
  assert.equal(message.includes(task.folder), false);
});

// node --test --test-name-pattern='invalid rejection' test/hermes-adapter.test.mjs
test('a repair after an invalid rejection resolves the Hermes finding', async t => {
  const { answer, send, edit } = await openReview(t);
  await answer({ answer: verdict(wrongValue) });
  await send('review_task', { rejected_findings: [{ finding: 1, requirement: 'not in the request' }] });
  assert.equal((await send('finish')).block, true);
  await edit('export const x = 2;\n');
  // The original finding is resolved; the repair receives the second review pass.
  assert.match((await send('finish')).message, /Call modulator_review/);
  assert.match((await answer({ answer: verdict() })).message, /found no problem/);
  const end = await send('finish');
  assert.equal(end.block, undefined);
  assert.equal(end.warning, undefined);
});

test('a Hermes review that does not complete never counts as passed and never traps the build', async t => {
  for (const fields of [{ answer: 'Looks good to me!' }, { error: 'The reviewer stopped' }]) {
    const { send, answer, copies } = await openReview(t);
    assert.match((await answer(fields)).message, /were not reviewed/);
    assert.deepEqual(copies(), []);
    const end = await send('finish');
    assert.equal(end.block, undefined);
    assert.match(end.warning, /did not get a self-review/);
  }
  // The agent may not have the tool.
  const ignored = await openReview(t);
  assert.equal((await ignored.edit('one')).block, true);
  assert.equal((await ignored.edit('two')).block, undefined);
  assert.deepEqual(ignored.copies(), []);
});

test('a new message or the end of a Hermes session cancels its review', async t => {
  for (const event of ['start', 'end']) {
    const { send, copies } = await openReview(t);
    const { task } = await send('review_task');
    await send(event, { prompt: 'Stop' });
    assert.deepEqual(copies(), [], event);
    assert.equal((await send('review_result', { review_id: task.id, answer: verdict() })).task, undefined);
    assert.equal((await send('tool_call', { tool_name: 'terminal', args: { command: 'ls' } })).block, undefined, event);
  }
});

test('a stopped Hermes bridge deletes the copy of an open review', { skip: process.platform === 'win32' }, async t => {
  const { cwd, state } = workspace(t);
  rmSync(join(cwd, 'tsconfig.json'));
  const bridge = spawn(process.execPath, [fileURLToPath(new URL('../src/adapters/hermes/bridge.mjs', import.meta.url))], {
    env: { ...process.env, MODULATOR_STATE_DIR: state, MODULATOR_ROLE: 'build' }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  t.after(() => bridge.kill('SIGKILL'));
  const replies = createInterface({ input: bridge.stdout })[Symbol.asyncIterator]();
  const send = async event => {
    bridge.stdin.write(`${JSON.stringify({ event, session_id: 'one', model: 'offline', cwd, can_review: true, prompt: 'Add entry.js' })}\n`);
    return JSON.parse((await replies.next()).value);
  };
  await send('start');
  writeFileSync(join(cwd, 'entry.js'), '1');
  assert.equal((await send('finish')).block, true);
  const reviews = join(state, 'scratch', 'reviews');
  assert.equal(readdirSync(reviews).length, 1);
  bridge.kill('SIGTERM');
  await once(bridge, 'exit');
  assert.deepEqual(readdirSync(reviews), []);
});

// node --test --test-name-pattern='Hermes plugin runs' test/hermes-adapter.test.mjs
test('the Hermes plugin runs a review as a subagent that can only read its copy', t => {
  const { cwd, state } = workspace(t);
  rmSync(join(cwd, 'tsconfig.json'));
  runPlugin(t, `
cwd = os.getcwd()
settings.update(role="build", state_dir=sys.argv[2], disable_rules=["environment-facts"])
parent = contextvars.ContextVar("parent", default=None)
class Service:
    reloading = False
    cancelled = False
    launched = set()
    def launch(self, request):
        assert request["allowed_toolsets"] == ["file"]
        # Hermes refuses an ID that this session used before, also after the session was resumed.
        assert request.get("correlation_id") not in self.launched
        self.launched |= {request["correlation_id"]} if "correlation_id" in request else set()
        fire("subagent.started", child_session_id="child")
        copy = request["goal"].split("absolute paths inside ")[1].rstrip(".")
        os.symlink(cwd, os.path.join(copy, "link"))
        def blocked(tool, **args):
            return bool(fire("tool.before_call", session_id="child", tool_name=tool, args=args, tool_call_id="r"))
        assert not blocked("read_file", path=os.path.join(copy, "entry.js"))
        assert not blocked("search_files", path=copy, pattern="x")
        for tool, args in [
            ("read_file", {"path": "entry.js"}), ("read_file", {"path": os.path.join(cwd, "entry.js")}),
            ("read_file", {"path": os.path.join(copy, "link", "entry.js")}), ("search_files", {"pattern": "x"}),
            ("search_files", {"path": copy + "/../../..", "pattern": "x"}),
            ("write_file", {"path": os.path.join(copy, "entry.js"), "content": ""}), ("terminal", {"command": "ls"}),
        ]:
            assert blocked(tool, **args), (tool, args)
        os.unlink(os.path.join(copy, "link"))
        fire("session.compacted", old_session_id="child", session_id="rotated", kind="summarize")
        assert fire("tool.before_call", session_id="rotated", tool_name="write_file", args={"path": "entry.js"})
        assert not fire("tool.before_call", session_id="rotated", tool_name="read_file", args={"path": copy + "/entry.js"})
        return "handle"
    def wait(self, handle, timeout_seconds):
        if self.reloading:
            self.reloading = False
            for callback in reversed(cleanups):
                contextvars.Context().run(callback)
            hooks.clear()
            cleanups.clear()
            load()
            # The child can still be winding down when the new plugin takes over.
            self.guarded = bool(fire("tool.before_call", session_id="rotated", tool_name="read_file",
                                     args={"path": os.path.join(cwd, "entry.js")}))
        return Obj(completed=True)
    def cancel(self, handle, reason):
        self.cancelled = handle == "handle" and parent.get() == "another"
    def result(self, handle):
        return Obj(error_classification=None, summary='{"verdict":"pass","findings":[],"summary":""}')
service = Service()
module("agent")
module("agent.subagent_lifecycle", SubagentLifecycleService=lambda parent: service, get_active_subagent_parent=None)
load()
def run_review(session_id):
    return tools["modulator_review"](context(session_id))["review"]
session = {"session_id": "main", "model": "offline"}
assert fire("turn.before_start", user_message="Add entry.js", **session) == []
edit = dict(session_id="main", tool_name="write_file", args={"path": "entry.js", "content": "1"}, tool_call_id="w")
assert fire("tool.before_call", **edit) == []
open("entry.js", "w").write("1")
fire("tool.transform_result", result='{"success":true}', **edit)
# Hermes calls every registered finish callback. Only one may answer.
assert len(fire("turn.before_verify", attempt=0, **session)) == 1
assert "found no problem" in run_review("main")
assert fire("turn.before_verify", attempt=1, **session) == []
fire("subagent.stopped", child_session_id="child")
fire("session.close", session_id="main")
# The user resumes the session and changes the file again.
fire("turn.before_start", user_message="Change entry.js", **session)
open("entry.js", "w").write("3")
assert len(fire("turn.before_verify", attempt=0, **session)) == 1
assert "found no problem" in run_review("main")
fire("session.close", session_id="main")
service.reloading = True
session["session_id"] = "another"
fire("turn.before_start", user_message="Change entry.js", **session)
open("entry.js", "w").write("2")
assert len(fire("turn.before_verify", attempt=0, **session)) == 1
parent.set("another")
run_review("another")
assert service.cancelled and service.guarded
`, { cwd, args: [state], env: { MODULATOR_USER_CONFIG: '' } });
});

const invoked = (name, args) => `[IMPORTANT: The user has invoked the "modulator:${name}" skill, indicating they want you to follow its instructions. The full skill content is loaded below.]\n\n# Text\n\nThe user has provided the following instruction alongside the skill invocation: ${args}`;

/** A session that changed `old.js` before the user started a build of `spec.md`. */
async function startBuild(t, role = 'chat') {
  const ws = workspace(t, { MODULATOR_ROLE: role });
  rmSync(join(ws.cwd, 'tsconfig.json'));
  writeFileSync(join(ws.cwd, 'spec.md'), 'REQ-1: export x as 1\n');
  writeFileSync(join(ws.cwd, 'old.js'), 'export const committed = 1;\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: ws.cwd });
  git('add', '-A');
  git('commit', '-qm', 'start');
  const send = (event, fields) => ws.send(event, { can_review: true, ...fields });
  const edit = async (path, content) => {
    const call = { tool_name: 'write_file', tool_call_id: content, args: { path, content } };
    await send('tool_call', call);
    writeFileSync(join(ws.cwd, path), content);
    return send('tool_result', { ...call, result: '{"success":true}' });
  };
  await send('start', { prompt: 'Look around', is_new: true });
  await edit('old.js', 'export const earlier = 1;\n');
  if (role === 'chat') assert.equal((await send('finish')).block, undefined);
  const start = await send('start', { prompt: invoked('build', 'spec.md'), build: true });
  assert.equal(start.starts_reviews, true);
  return { ...ws, send, edit, git };
}

// node --test --test-name-pattern='review test scope' test/hermes-adapter.test.mjs
test('Hermes applies review test scope only during a review request', async t => {
  const { send } = workspace(t);
  const invoke = async command => (await send('tool_call', { tool_name: 'terminal', args: { command } })).block;
  await send('start', { prompt: invoked('review', 'spec.md') });
  assert.equal(await invoke('node --test'), true);
  assert.equal(await invoke('node --test test/app.test.mjs'), undefined);
  await send('start', { prompt: 'Continue the build' });
  assert.equal(await invoke('node --test'), undefined);
});

// node --test --test-name-pattern='build command' test/hermes-adapter.test.mjs
for (const role of ['chat', 'build']) {
  test(`the Hermes build command reviews only its edits with the spec from the ${role} role`, async t => {
    const { send, edit } = await startBuild(t, role);
    assert.equal((await send('finish')).block, undefined, 'nothing to review yet');
    await edit('entry.js', 'export const x = 1;\n');
    assert.match((await send('finish')).message, /Call modulator_review/);
    const { task } = await send('review_task');
    assert.match(readFileSync(join(task.folder, 'review.md'), 'utf8'), /REQ-1: export x as 1/);
    const copy = join(task.folder, readdirSync(task.folder).find(name => existsSync(join(task.folder, name, 'entry.js'))));
    const diff = execFileSync('git', ['diff', 'HEAD'], { cwd: copy, encoding: 'utf8' });
    assert.match(diff, /export const x = 1/);
    assert.doesNotMatch(diff, /old\.js/);
    assert.equal(readFileSync(join(copy, 'old.js'), 'utf8'), 'export const earlier = 1;\n');
    await send('end');
  });
}

test('a second Hermes build command keeps the session review limit', async t => {
  const { send, edit } = await startBuild(t);
  await edit('entry.js', 'export const x = 1;\n');
  assert.match((await send('finish')).message, /Call modulator_review/);
  const { task } = await send('review_task');
  assert.match((await send('review_result', { review_id: task.id, answer: verdict() })).message, /found no problem/);
  await send('start', { prompt: invoked('build', 'spec.md'), build: true });
  assert.equal((await send('finish')).block, undefined, 'nothing to review yet');
  await edit('entry.js', 'export const x = 2;\n');
  assert.match((await send('finish')).message, /Call modulator_review/);
  const { task: second } = await send('review_task');
  assert.match((await send('review_result', { review_id: second.id, answer: verdict() })).message, /found no problem/);
  await send('start', { prompt: invoked('build', 'spec.md'), build: true });
  await edit('entry.js', 'export const x = 3;\n');
  assert.equal((await send('finish')).block, undefined);
  assert.equal((await send('review_task')).task, undefined);
  await send('end');
});

// node --test --test-name-pattern='from before the build' test/hermes-adapter.test.mjs
test('edits from before each Hermes build command do not open a check', async t => {
  const { send, cwd } = workspace(t, { MODULATOR_ROLE: 'chat' });
  const edit = async content => {
    const call = { ...write, tool_call_id: content, args: { ...write.args, content } };
    await send('tool_call', call);
    writeFileSync(join(cwd, write.args.path), content);
    await send('tool_result', { ...call, result: '{"success":true}' });
  };
  await send('start');
  await edit('let x = 1;');
  await send('start', { prompt: invoked('build', 'the login form'), build: true });
  assert.equal((await send('finish')).block, undefined);
  await edit('let x = 2;');
  assert.match((await send('finish')).message, /typecheck/);
  await send('start', { prompt: invoked('build', 'the sign-up form'), build: true });
  assert.equal((await send('finish')).block, undefined);
});

// node --test --test-name-pattern='open checks' test/hermes-adapter.test.mjs
test('Hermes says that checks passed only when a held finish leaves no open checks', async t => {
  const { send, cwd } = workspace(t);
  await send('start');
  await send('tool_call', write);
  writeFileSync(join(cwd, write.args.path), write.args.content);
  await send('tool_result', { ...write, result: '{"success":true}' });
  assert.match((await send('finish')).notice, /finish held/);
  const check = { tool_name: 'terminal', tool_call_id: 'c', args: { command: 'tsc --noEmit' } };
  const run = async exit_code => {
    await send('tool_call', check);
    await send('tool_result', { ...check, result: JSON.stringify({ exit_code, output: '' }) });
  };
  await run(2);
  let end;
  for (let attempt = 0; attempt < 5 && (end = await send('finish')).block; attempt += 1);
  assert.equal(end.block, undefined, 'refusals are limited');
  assert.doesNotMatch(end.notice ?? '', /checks passed/);

  const fixed = workspace(t);
  await fixed.send('start');
  await fixed.send('tool_call', write);
  writeFileSync(join(fixed.cwd, write.args.path), write.args.content);
  await fixed.send('tool_result', { ...write, result: '{"success":true}' });
  assert.equal((await fixed.send('finish')).block, true);
  await fixed.send('tool_call', check);
  await fixed.send('tool_result', { ...check, result: JSON.stringify({ exit_code: 0, output: '' }) });
  assert.match((await fixed.send('finish')).notice, /checks passed/);
});

test('the Hermes command files match the shared skills', () => {
  for (const name of WORKFLOW_COMMANDS) {
    // Write them again with `node src/adapters/hermes/commands.mjs`.
    assert.equal(readFileSync(join(adapter, 'commands', name, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n'), renderHermesSkill(name), name);
  }
});
