import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const env = { MODULATOR_STATE_DIR: state, HERMES_MODULATOR_ROLE: 'build', ...settings };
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
ctx.hooks["on_session_finalize"](session_id="local")
`, plugin], { cwd, env: { ...process.env, ...env, HERMES_MODULATOR_MODE: 'active' }, encoding: 'utf8' });
  if (smoke.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
  assert.equal(smoke.status, 0, smoke.stderr);
});

test('Hermes rejects in-project state without blocking a silent session', async t => {
  const { cwd } = workspace(t);
  const state = join(cwd, 'state');
  const handle = createHermesHandler({ MODULATOR_STATE_DIR: state });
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
