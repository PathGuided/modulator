import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { service } from './fixtures.mjs';
import { extract, select } from './policy.mjs';

const { piAgent: pi, piAi: ai } = await loadHostPi();
const extension = fileURLToPath(new URL('../../../extensions/modulator.ts', import.meta.url));
const provider = 'openrouter-mistral-contributor';
const modelId = 'mistralai/mistral-5-nano';

export async function replay(id, arms, fixture = service(id)) {
  const { before, after, calls } = fixture;
  const root = mkdtempSync(join(tmpdir(), 'caller-delivery-'));
  const cwd = join(root, 'repo');
  const agentDir = join(root, 'agent');
  const env = process.env;
  let session;
  try {
    process.env = { PATH: env.PATH, HOME: root, TMPDIR: tmpdir(), PI_MODULATOR_ENGINE: 'v2',
      PI_MODULATOR_ROLE: 'build', PI_MODULATOR_STATE_DIR: agentDir, PI_MODULATOR_NO_REVIEW: '1',
      PI_MODULATOR_RECORDS_DIR: join(agentDir, 'records') };
    for (const [p, text] of Object.entries(before)) {
      mkdirSync(dirname(join(cwd, p)), { recursive: true });
      writeFileSync(join(cwd, p), text);
    }
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['add', '.'], { cwd });
    mkdirSync(agentDir);
    const attempts = [], errors = [];
    let received;
    const faux = ai.fauxProvider({ provider, models: [{ id: modelId, reasoning: true }] });
    faux.setResponses([
      () => ai.fauxAssistantMessage(calls.map(args => ai.fauxToolCall('edit', args)), { stopReason: 'toolUse' }),
      ({ messages }) => {
        const latest = messages.findLastIndex(m => m.role === 'assistant');
        received = messages.slice(latest + 1).filter(m => m.role === 'user').flatMap(m =>
          typeof m.content === 'string' ? [m.content] : m.content.map(b => b.text)).join('\n');
        return ai.fauxAssistantMessage('Done.');
      },
    ]);
    const modelRuntime = await pi.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(faux.provider);
    const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true,
      additionalExtensionPaths: [extension] });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);
    ({ session } = await pi.createAgentSession({ cwd, agentDir, modelRuntime, resourceLoader,
      model: modelRuntime.getModel(provider, modelId), thinkingLevel: 'low', sessionManager: pi.SessionManager.inMemory() }));
    await session.bindExtensions({});
    assert.equal(session.agent.toolExecution, 'parallel');
    session.subscribe(e => {
      if (/auth failed/i.test(JSON.stringify(e))) errors.push('auth failed');
      if (e.type !== 'message_end') return;
      if (e.message.role === 'toolResult') attempts.push(e.message.isError);
      if (e.message.errorMessage) errors.push(e.message.errorMessage);
    });
    await session.prompt('Reject missing records with a domain exception. Preserve both adapters’ missing-record responses.');
    assert.deepEqual(errors, []);
    assert.deepEqual(attempts, calls.map(() => false));
    assert.equal(typeof received, 'string');
    for (const [path, text] of Object.entries(after)) assert.equal(readFileSync(join(cwd, path), 'utf8'), text);
    const note = extract(received);
    return Object.fromEntries(arms.map(arm => [arm, select(arm, { note, cwd, before, after })]));
  } finally {
    session?.dispose();
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  }
}
