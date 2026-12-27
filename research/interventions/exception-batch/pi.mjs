import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { headless } from './harness.mjs';
import { policy } from './policy.mjs';

const { piAgent: pi, piAi: ai } = await loadHostPi();
const extension = fileURLToPath(new URL('../../../extensions/modulator.ts', import.meta.url));
const provider = 'openrouter-mistral-contributor';
const modelId = 'mistralai/mistral-5-nano';
const warning = /\[Modulator: (?:Uncaught Nullable->Throw Transition|Exception-Boundary Drift)\]/g;

function recentInput({ messages }) {
  const latest = messages.findLastIndex(m => m.role === 'assistant');
  return messages.slice(latest + 1).filter(m => m.role === 'user').flatMap(m =>
    typeof m.content === 'string' ? [m.content] : m.content.map(b => b.text)).join('\n');
}

export async function replay({ start, batches, snapshots, expected }, arm, ordered = true) {
  const root = mkdtempSync(join(tmpdir(), 'batch-guard-'));
  const cwd = join(root, 'repo');
  const agentDir = join(root, 'agent');
  const env = process.env;
  let session;
  try {
    process.env = { PATH: env.PATH, HOME: root, TMPDIR: tmpdir(), PI_MODULATOR_ENGINE: 'v2',
      PI_MODULATOR_ROLE: 'build', PI_MODULATOR_STATE_DIR: agentDir, PI_MODULATOR_NO_REVIEW: '1',
      PI_MODULATOR_RECORDS_DIR: join(agentDir, 'records'),
      ...(arm !== 'stock' && { PI_MODULATOR_EXCEPTION_CONTRACT_GUARD: '0' }) };
    for (const [p, text] of Object.entries(start)) {
      mkdirSync(join(cwd, p, '..'), { recursive: true });
      writeFileSync(join(cwd, p), text);
    }
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['add', '.'], { cwd });
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'Add service resolvers and handlers'], { cwd });
    mkdirSync(agentDir);
    if (arm === 'harness') {
      delete process.env.PI_MODULATOR_EXCEPTION_CONTRACT_GUARD;
      const inputs = await headless({ root, cwd, batches, recentInput });
      for (const [p, text] of Object.entries(expected)) assert.equal(readFileSync(join(cwd, p), 'utf8'), text);
      return inputs;
    }
    const attempts = [], seen = [], received = [], errors = [];
    const faux = ai.fauxProvider({ provider, models: [{ id: modelId, reasoning: true }] });
    faux.setResponses([...batches, null].map(batch => ctx => {
      const files = received.length ? snapshots[received.length - 1] : start;
      for (const [p, text] of Object.entries(files)) assert.equal(readFileSync(join(cwd, p), 'utf8'), text);
      received.push(recentInput(ctx));
      return batch ? ai.fauxAssistantMessage(batch.map(({ args }) =>
        ai.fauxToolCall('edit', args)), { stopReason: 'toolUse' }) : ai.fauxAssistantMessage('Done.');
    }));
    const modelRuntime = await pi.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(faux.provider);
    const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true,
      additionalExtensionPaths: [extension], extensionFactories: ordered ? [policy(arm, seen)] : [] });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);
    ({ session } = await pi.createAgentSession({ cwd, agentDir, modelRuntime, resourceLoader,
      model: modelRuntime.getModel(provider, modelId), thinkingLevel: 'low', sessionManager: pi.SessionManager.inMemory() }));
    await session.bindExtensions({});
    assert.equal(session.agent.toolExecution, 'parallel');
    if (ordered) {
      session.agent.toolExecution = 'sequential';
      // Co-deliver a separate study steer with a concurrent native failure cue.
      session.agent.steeringMode = 'all';
    }
    session.subscribe(e => {
      if (/auth failed/i.test(JSON.stringify(e))) errors.push('auth failed');
      if (e.type !== 'message_end') return;
      if (e.message.role === 'toolResult') attempts.push(e.message.isError);
      if (e.message.errorMessage) errors.push(e.message.errorMessage);
    });
    await session.prompt('Change service errors and update all affected handlers without altering response codes.');
    assert.deepEqual(errors, []);
    assert.deepEqual(attempts, batches.flat().map(e => !!e.error));
    assert.equal(received.length, batches.length + 1);
    if (ordered) assert.equal(seen.length, batches.length);
    for (const [p, text] of Object.entries(expected)) assert.equal(readFileSync(join(cwd, p), 'utf8'), text);
    for (const [i, { notes }] of seen.entries()) {
      const input = received[i + 1];
      assert.equal((input.match(warning) ?? []).length, notes.length, input);
      for (const note of notes) assert.ok(input.includes(note), input);
    }
    if (!ordered) return received.slice(1);
    return seen;
  } finally {
    session?.dispose();
    process.env = env;
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
