import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../src/adapters/pi/in-process-session.mjs';
import { requirePiVersion } from '../src/adapters/pi/pi-version.mjs';

const { piAgent, piAi } = await loadHostPi();

// node --test test/in-process-session.test.mjs
async function setup(t, responses) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-session-'));
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(dir, 'agent');
  t.after(() => {
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  });
  const faux = piAi.fauxProvider({ provider: 'fixture', models: [{ id: 'model', reasoning: true }] });
  faux.setResponses(responses);
  const modelRuntime = await piAgent.ModelRuntime.create({
    authPath: join(dir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  t.after(() => modelRuntime.dispose());
  return { dir, session: { piAgent, modelRuntime, cwd: dir, model: modelRuntime.getModel('fixture', 'model'), input: 'Look at it' } };
}

test('runs tools in its folder, offers only the named tools, and tells extensions when it ends', async t => {
  const offered = [];
  const { dir, session } = await setup(t, [
    context => {
      offered.push(context.messages[0].toolsAdded.map(tool => tool.name ?? tool).sort());
      return piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'note.txt' })], { stopReason: 'toolUse' });
    },
    () => piAi.fauxAssistantMessage('done'),
  ]);
  writeFileSync(join(dir, 'note.txt'), 'from the copy');
  const messages = [];
  const usages = [];
  let shutdowns = 0;
  const result = await runInProcessSession({
    ...session, tools: ['read', 'grep'], onMessage: message => messages.push(message),
    onUsage(usage) { usages.push(usage); throw new Error('Observer unavailable'); },
    extensionFactories: [pi => { pi.on('session_shutdown', () => { shutdowns++; }); }],
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(offered, [['grep', 'read']]);
  assert.match(messages.find(message => message.role === 'toolResult').content[0].text, /from the copy/);
  assert.equal(usages.length, 2);
  assert.deepEqual(result.usage, usages.at(-1));
  assert.equal(shutdowns, 1);
});

test('reports a failed request instead of rejecting', async t => {
  const { session } = await setup(t, [
    () => piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'invalid key' }),
  ]);
  const result = await runInProcessSession({ ...session, tools: ['read'] });
  assert.equal(result.error, 'invalid key');
  assert.ok(result.usage);
});

test('an abort ends the session while a tool hangs', { timeout: 10_000 }, async t => {
  const { session } = await setup(t, [
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('hang', {})], { stopReason: 'toolUse' }),
  ]);
  const controller = new AbortController();
  const result = await runInProcessSession({
    ...session, tools: ['hang'], signal: controller.signal,
    customTools: [{
      name: 'hang', label: 'Hang', description: 'Never ends', parameters: { type: 'object', properties: {} },
      execute() { controller.abort(); return new Promise(() => {}); },
    }],
  });
  assert.equal(result.error, 'aborted');
  assert.ok(result.usage);
});

test('a model name never selects another provider', async t => {
  const { session: { modelRuntime } } = await setup(t, []);
  const resolve = (reference, current) => resolveSessionModel({ piAgent, modelRuntime, reference, current });
  assert.equal(resolve('fixture/model').model.id, 'model');
  assert.ok(resolve('unknown-provider/model').error);
  const own = { provider: 'extension-only', id: 'x' };
  assert.equal(resolve('extension-only/x', own).model, own);
});

test('uses the model runtime of the calling session, and disposes only one that it made', async t => {
  const { session: { modelRuntime } } = await setup(t, []);
  const shared = await openModelRuntime(piAgent, { runtime: modelRuntime });
  assert.equal(shared.modelRuntime, modelRuntime);
  await shared.close();
  assert.equal(modelRuntime.lifetime.signal.aborted, false);
  const own = await openModelRuntime(piAgent, {});
  assert.notEqual(own.modelRuntime, modelRuntime);
  await own.close();
  assert.equal(own.modelRuntime.lifetime.signal.aborted, true);
});

test('Pi 1.12 or later is required, and the error says how to update', () => {
  for (const version of ['1.12.0', '1.13.2', '2.0.0', '1.12.0-rc.1']) requirePiVersion(version);
  for (const version of ['1.11.9', '0.99.0', undefined]) assert.throws(() => requirePiVersion(version), /needs Pi 1\.12\.0 or later.*npm install -g/);
});
