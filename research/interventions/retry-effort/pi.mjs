// Offline transport. No request may leave the process.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { model, pin, trialExtension } from './effort.mjs';

const { piAgent: pi } = await loadHostPi();
const extension = fileURLToPath(new URL('../../../extensions/modulator.ts', import.meta.url));
const provider = 'openrouter-pareto';
const baseUrl = 'https://openrouter.ai.invalid/api/v1';

function reply(step, n) {
  const delta = step ? { tool_calls: [{ index: 0, id: 'call_' + n, type: 'function',
    function: { name: step.name, arguments: JSON.stringify(step.args) } }] } : { content: 'Done.' };
  const data = { id: 'offline-' + n, model, choices: [{ index: 0, delta: { role: 'assistant', ...delta },
    finish_reason: step ? 'tool_calls' : 'stop' }] };
  return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } });
}

// Runs sequentially in a dedicated process. Each Pi instance sees a new
// checkout, session, agent directory, and Modulator state.
export async function run({ files, steps, prompt, guard = true }, arm) {
  const outer = mkdtempSync(join(tmpdir(), 'retry-effort-'));
  const cwd = join(outer, 'repo');
  const agentDir = join(outer, 'agent');
  const env = process.env;
  const fetch = globalThis.fetch;
  const sent = [], observations = [], completed = [], errors = [];
  const snapshot = path => Object.hasOwn(files, path) ? readFileSync(join(cwd, path), 'utf8') : null;
  let session;
  try {
    process.env = { PATH: env.PATH, HOME: outer, TMPDIR: tmpdir(), PI_MODULATOR_ENGINE: 'v2',
      PI_MODULATOR_ROLE: 'build', PI_MODULATOR_STATE_DIR: agentDir, PI_MODULATOR_NO_REVIEW: '1',
      PI_MODULATOR_RECORDS_DIR: join(agentDir, 'records'), ...(!guard && { PI_MODULATOR_RETRY_IDEMPOTENCY_GUARD: '0' }) };
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), baseUrl + '/chat/completions');
      const body = JSON.parse(options.body);
      assert.deepEqual(body.provider, pin);
      assert.equal(body.model, model);
      const i = sent.length;
      assert.ok(i <= steps.length);
      sent.push(body.reasoning?.effort);
      return reply(steps[i], i);
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(cwd, path, '..'), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['add', '.'], { cwd });
    mkdirSync(agentDir);
    const modelRuntime = await pi.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
    });
    modelRuntime.registerProvider(provider, { api: 'openai-completions', apiKey: 'offline', baseUrl,
      models: [{ id: model, name: model, reasoning: true, input: ['text'], contextWindow: 1000000,
        maxTokens: 384000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        compat: { thinkingFormat: 'openrouter', openRouterRouting: pin } }] });
    const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true,
      additionalExtensionPaths: [extension], extensionFactories: [
        trialExtension({ arm, snapshot, observe: e => observations.push(e) }),
      ] });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);
    ({ session } = await pi.createAgentSession({ cwd, agentDir, modelRuntime, resourceLoader,
      model: modelRuntime.getModel(provider, model), thinkingLevel: 'low', sessionManager: pi.SessionManager.inMemory() }));
    await session.bindExtensions({});
    session.subscribe(e => {
      if (e.type === 'message_end' && e.message.role === 'toolResult') completed.push(e.message.isError);
      if (e.type === 'message_end' && e.message.errorMessage) errors.push(e.message.errorMessage);
      if (/auth failed/i.test(JSON.stringify(e))) errors.push('auth failed');
    });
    await session.prompt(prompt);
    assert.deepEqual(errors, []);
    assert.deepEqual(completed, steps.map(s => !!s.error));
    assert.deepEqual(sent, observations.map(o => o.high ? 'high' : 'low'));
    assert.equal(sent.length, steps.length + 1);
    return { sent, observations, files: Object.fromEntries(Object.keys(files).map(p => [p, snapshot(p)])) };
  } finally {
    session?.dispose();
    process.env = env;
    globalThis.fetch = fetch;
    rmSync(outer, { recursive: true, force: true, maxRetries: 4 });
  }
}
