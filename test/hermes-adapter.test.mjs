import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHermesHandler } from '../src/adapters/hermes/index.mjs';

function workspace(t, settings = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hermes-modulator-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const state = join(root, 'state');
  mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  writeFileSync(join(cwd, 'package.json'), '{"scripts":{"typecheck":"tsc --noEmit"}}');
  writeFileSync(join(cwd, 'tsconfig.json'), '{}');
  const env = { MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: state, HERMES_MODULATOR_ROLE: 'build', ...settings };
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

test('Hermes honors repository silent mode and an explicit off switch', async t => {
  const { send, cwd, state } = workspace(t);
  mkdirSync(join(cwd, '.modulator'));
  writeFileSync(join(cwd, '.modulator/config.json'), JSON.stringify({
    schema_version: 'pathguided-modulator-config/v2', mode: 'silent',
  }));
  assert.equal((await send('start')).message, undefined);
  assert.equal((await send('tool_call', search)).block, undefined);
  const records = readFileSync(join(state, 'records', 'one.jsonl'), 'utf8');
  assert.match(records, /block-root-traversal/);
  const off = workspace(t, { MODULATOR_MODE: 'active', HERMES_MODULATOR_MODE: 'off' });
  assert.deepEqual(await off.send('tool_call', search), {});
  assert.equal(existsSync(off.state), false);
});

test('Hermes Python hooks use the packaged bridge and skip nonlocal workspaces', t => {
  const { cwd, env } = workspace(t);
  const plugin = fileURLToPath(new URL('../src/adapters/hermes/__init__.py', import.meta.url));
  const smoke = spawnSync('python3', ['-I', '-B', '-c', `
import os, runpy, sys
class Context:
    def __init__(self):
        self.hooks = {}
    def register_hook(self, name, handler):
        self.hooks[name] = handler
    def session_cwd(self):
        return os.getcwd()
ctx = Context()
runpy.run_path(sys.argv[1])["register"](ctx)
call = ctx.hooks["pre_tool_call"]
args = dict(session_id="local", tool_name="search_files", args={"path": "/", "pattern": "word"}, tool_call_id="1")
os.environ["TERMINAL_ENV"] = "docker"
assert call(**args) is None
os.environ["TERMINAL_ENV"] = "local"
assert "typecheck" in ctx.hooks["pre_llm_call"](session_id="local", model="offline")["context"]
assert "Scope this lookup" in call(**args)["message"]
# A value that JSON cannot hold must not end the process that keeps the session.
assert call(**dict(args, args={"path": ".", "limit": float("nan")}))["action"] == "block"
assert ctx.hooks["pre_llm_call"](session_id="local", model="offline") is None
ctx.hooks["post_compaction"](session_id="local", old_session_id="", kind="summarize", reason="manual")
assert "typecheck" in ctx.hooks["pre_llm_call"](session_id="local", model="offline")["context"]
ctx.hooks["subagent_stop"](parent_session_id="local", child_session_id="child")
ctx.hooks["on_session_finalize"](session_id="local")
`, plugin], { cwd, env: { ...process.env, ...env, HERMES_MODULATOR_MODE: 'active' }, encoding: 'utf8' });
  if (smoke.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
  assert.equal(smoke.status, 0, smoke.stderr);
});

test('Hermes rejects in-project state without blocking a silent session', async t => {
  const { cwd } = workspace(t);
  const state = join(cwd, 'state');
  const handle = createHermesHandler({ MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: state });
  const call = { ...search, event: 'tool_call', cwd, session_id: 'bad-state' };
  await assert.rejects(handle(call), /outside the checkout/);
  mkdirSync(join(cwd, '.modulator'));
  writeFileSync(join(cwd, '.modulator/config.json'), JSON.stringify({
    schema_version: 'pathguided-modulator-config/v2', mode: 'silent',
  }));
  const reply = await handle(call);
  assert.equal(reply.block, undefined);
  assert.match(reply.warning, /silent mode/);
  assert.equal(existsSync(state), false);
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
  assert.equal((await fixed.send('finish')).block, undefined);

  const rejected = await openReview(t);
  await rejected.answer({ answer: verdict(wrongValue) });
  await rejected.send('review_task', { rejected_findings: [{ finding: 1, requirement: 'Export x as 1' }] });
  assert.equal((await rejected.send('finish')).block, undefined);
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
  const end = await send('finish');
  assert.equal(end.block, undefined);
  // The original finding is resolved. Only the new edit lacks a review.
  assert.match(end.warning, /did not get a self-review/);
  assert.doesNotMatch(end.warning, /Build stopped|not rejected/);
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
  const plugin = fileURLToPath(new URL('../src/adapters/hermes/__init__.py', import.meta.url));
  const smoke = spawnSync('python3', ['-I', '-B', '-c', `
import contextvars, json, os, runpy, sys
from types import SimpleNamespace as Obj
cwd, state = os.getcwd(), sys.argv[2]
hooks, tools, unload = {}, {}, []
parent = contextvars.ContextVar("parent", default=None)
def fire(name, **event):
    return [reply for hook in hooks.get(name, []) if (reply := hook(**event))]
class Service:
    reloading = False
    cancelled = False
    launched = set()
    def launch(self, request):
        assert request["allowed_toolsets"] == ["file"]
        # Hermes refuses an ID that this session used before, also after the session was resumed.
        assert request.get("correlation_id") not in self.launched
        self.launched |= {request["correlation_id"]} if "correlation_id" in request else set()
        fire("subagent_start", child_session_id="child")
        copy = request["goal"].split("absolute paths inside ")[1].rstrip(".")
        os.symlink(cwd, os.path.join(copy, "link"))
        def blocked(tool, **args):
            return bool(fire("pre_tool_call", session_id="child", tool_name=tool, args=args, tool_call_id="r"))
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
        fire("post_compaction", old_session_id="child", session_id="rotated", kind="summarize")
        assert fire("pre_tool_call", session_id="rotated", tool_name="write_file", args={"path": "entry.js"})
        assert not fire("pre_tool_call", session_id="rotated", tool_name="read_file", args={"path": copy + "/entry.js"})
        return "handle"
    def wait(self, handle, timeout_seconds):
        if self.reloading:
            self.reloading = False
            for callback in reversed(unload):
                contextvars.Context().run(callback)
            hooks.clear()
            unload.clear()
            runpy.run_path(sys.argv[1])["register"](Context())
            # The child can still be winding down when the new plugin takes over.
            self.guarded = bool(fire("pre_tool_call", session_id="rotated", tool_name="read_file",
                                     args={"path": os.path.join(cwd, "entry.js")}))
        return Obj(completed=True)
    def cancel(self, handle, reason):
        self.cancelled = handle == "handle" and parent.get() == "another"
    def result(self, handle):
        return Obj(error_classification=None, summary='{"verdict":"pass","findings":[],"summary":""}')
class Context:
    subagent_lifecycle = Service()
    def on_unload(self, callback):
        unload.append(callback)
    def register_hook(self, name, handler):
        hooks.setdefault(name, []).append(handler)
    def register_tool(self, name, toolset, schema, handler):
        tools[name] = handler
    def session_cwd(self):
        return cwd
    def get_config(self, key, default=None):
        return {"role": "build", "state_dir": state, "disable_rules": ["environment-facts"]}.get(key, default)
runpy.run_path(sys.argv[1])["register"](Context())
session = {"session_id": "main", "model": "offline"}
assert fire("pre_llm_call", user_message="Add entry.js", **session) == []
edit = dict(session_id="main", tool_name="write_file", args={"path": "entry.js", "content": "1"}, tool_call_id="w")
assert fire("pre_tool_call", **edit) == []
open("entry.js", "w").write("1")
fire("transform_tool_result", result='{"success":true}', **edit)
# Hermes calls every registered finish callback. Only one may answer.
assert len(fire("pre_verify", attempt=0, **session)) == 1
assert "found no problem" in json.loads(tools["modulator_review"]({}, session_id="main"))["review"]
assert fire("pre_verify", attempt=1, **session) == []
fire("subagent_stop", child_session_id="child")
fire("on_session_finalize", session_id="main")
# The user resumes the session and changes the file again.
fire("pre_llm_call", user_message="Change entry.js", **session)
open("entry.js", "w").write("3")
assert len(fire("pre_verify", attempt=0, **session)) == 1
assert "found no problem" in json.loads(tools["modulator_review"]({}, session_id="main"))["review"]
fire("on_session_finalize", session_id="main")
service = Context.subagent_lifecycle
service.reloading = True
session["session_id"] = "another"
fire("pre_llm_call", user_message="Change entry.js", **session)
open("entry.js", "w").write("2")
assert len(fire("pre_verify", attempt=0, **session)) == 1
parent.set("another")
tools["modulator_review"]({}, session_id="another")
assert service.cancelled and service.guarded
`, plugin, state], { cwd, env: process.env, encoding: 'utf8' });
  if (smoke.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
  assert.equal(smoke.status, 0, smoke.stderr);
});
