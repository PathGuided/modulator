import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { project, probe } from './fixture.mjs';

const { piAgent: pi, piAi: ai } = await loadHostPi();
const extension = fileURLToPath(new URL('../../../extensions/modulator.ts', import.meta.url));
const provider = 'openrouter-mistral-contributor';
const modelId = 'mistralai/mistral-5-nano';
const command = 'node --test --test-reporter=tap test/order.test.mjs';

export async function replay(id, reversed = false) {
  const fixture = project(id);
  const { path, oldText, newText } = fixture.input;
  const root = mkdtempSync(join(tmpdir(), 'overlap-'));
  const cwd = join(root, 'repo'), agentDir = join(root, 'agent');
  const env = process.env;
  let session;
  try {
    process.env = { PATH: env.PATH, HOME: root, TMPDIR: tmpdir(), PI_MODULATOR_ENGINE: 'v2',
      PI_MODULATOR_ROLE: 'build', PI_MODULATOR_STATE_DIR: agentDir, PI_MODULATOR_NO_REVIEW: '1',
      PI_MODULATOR_RECORDS_DIR: join(agentDir, 'records') };
    for (const [file, text] of Object.entries(fixture.files)) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), text);
    }
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'start');
    mkdirSync(agentDir);
    const faux = ai.fauxProvider({ provider, models: [{ id: modelId, reasoning: true }] });
    const calls = [ai.fauxToolCall('edit', fixture.input), ai.fauxToolCall('bash', { command })];
    const replies = [];
    const done = ({ messages }) => {
      replies.push(JSON.stringify(messages));
      return ai.fauxAssistantMessage('Done.');
    };
    faux.setResponses([
      () => ai.fauxAssistantMessage(reversed ? calls.reverse() : calls, { stopReason: 'toolUse' }),
      done, done,
    ]);
    const modelRuntime = await pi.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(faux.provider);
    const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true,
      additionalExtensionPaths: [extension] });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);
    const edit = pi.createEditTool(cwd);
    const customTools = fixture.phase === 'free' ? [] : [{ ...edit, async execute(...args) {
      for (let n = 0; !existsSync(join(root, 'ready')); n++) {
        if (n > 2000) throw Error('test did not reach requested phase');
        await delay(10);
      }
      // Leave two Bash update periods for the first test's output to flush.
      await delay(200);
      return edit.execute(...args);
    } }];
    ({ session } = await pi.createAgentSession({ cwd, agentDir, modelRuntime, resourceLoader, customTools,
      model: modelRuntime.getModel(provider, modelId), thinkingLevel: 'low', sessionManager: pi.SessionManager.inMemory() }));
    await session.bindExtensions({});
    assert.equal(session.agent.toolExecution, 'parallel');
    const ends = [], errors = [];
    let partial = false, pass = false, checking = false, overlap = false;
    session.subscribe(e => {
      if (/auth failed/i.test(JSON.stringify(e))) errors.push('auth failed');
      if (e.type === 'tool_execution_start' && e.toolName === 'bash') checking = true;
      if (checking && e.type === 'tool_execution_update' && e.toolName === 'bash') {
        const output = e.partialResult.content.map(b => b.text).join('\n');
        if (output.trim() && readFileSync(join(cwd, path), 'utf8') === oldText) {
          partial = true;
          pass ||= /^ok \d+ - [^\n]+$/m.test(output);
        }
      }
      if (e.type === 'tool_execution_end') {
        ends.push(e.toolName);
        if (e.isError) errors.push(e.result.content);
        if (e.toolName === 'edit' && checking) overlap = true;
        if (e.toolName === 'bash') checking = false;
      }
      if (e.type === 'message_end' && e.message.errorMessage) errors.push(e.message.errorMessage);
    });
    await session.prompt('Update the order limit and run the order test.');
    assert.deepEqual(errors, []);
    assert.deepEqual([...ends].sort(), ['bash', 'edit']);
    assert.equal(readFileSync(join(cwd, path), 'utf8'), newText);
    const stock = replies.some(r => r.includes('Rothermel post-edit verification'));
    assert.equal(replies.length, stock ? 2 : 1);
    const observed = Number(readFileSync(join(root, 'receipt'), 'utf8'));
    const result = probe(cwd, fixture.limit);
    assert.equal(result.allowed, !fixture.breaks);
    assert.ok([fixture.limit, result.limit].includes(observed));
    const final = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/order.test.mjs'],
      { cwd, encoding: 'utf8' });
    assert.equal(final.status, fixture.breaks ? 1 : 0, final.stdout + final.stderr);
    if (fixture.breaks) assert.match(final.stdout, /ERR_ASSERTION/);
    return { stock, overlap, partial, pass, stale: observed !== result.limit, broken: !result.allowed };
  } finally {
    session?.dispose();
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  }
}
