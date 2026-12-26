// Scripted Pi sessions for offline checks. Each uses a fresh child with
// temporary state and receives no credentials or provider client.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runPi } from './pi-session.mjs';

const repo = resolve(import.meta.dirname, '../../../..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));

export async function scripted({ sdkDir, id, cwd, state, packsDir, tools, prompt, steps,
  piVersion = '1.10.0', maxTokens = 8000 }) {
  const pkg = join(sdkDir, 'package.json');
  const sdk = json(pkg);
  assert.equal(sdk.name, '@earendil-works/pi-coding-agent');
  assert.equal(sdk.version, piVersion);
  const aiPkg = findPackageJSON('@earendil-works/pi-ai', pkg);
  assert.equal(json(aiPkg).version, piVersion);
  const ai = dirname(aiPkg);
  const { createAssistantMessageEventStream } = await import(pathToFileURL(join(ai, 'dist/utils/event-stream.js')));
  const { convertMessages } = await import(pathToFileURL(join(ai, 'dist/api/openai-completions.js')));
  const { Type } = await import(pathToFileURL(createRequire(pkg).resolve('typebox')));
  for (const tool of tools) {
    const key = tool.name === 'read' ? 'path' : 'command';
    tool.parameters = Type.Object({ [key]: Type.String() }, { additionalProperties: false });
    tool.promptSnippet = tool.description;
  }

  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const model = { id, name: id, provider: 'openrouter', api: 'openai-completions', baseUrl: 'offline:scripted',
    reasoning: true, input: ['text'], contextWindow: 1048576, maxTokens, cost };
  const requests = [];
  function stream(m, context) {
    const i = requests.length;
    assert(i <= steps.length, 'Unexpected continuation');
    requests.push(convertMessages(m, context, { supportsMidConvoSystemMessages: false, supportsDeveloperRole: false }));
    const block = steps[i]
      ? { type: 'toolCall', id: 'call_' + i, name: steps[i][0], arguments: steps[i][1] }
      : { type: 'text', text: 'Done.' };
    const message = { role: 'assistant', content: [block], api: m.api, provider: m.provider, model: m.id,
      stopReason: steps[i] ? 'toolUse' : 'stop', timestamp: Date.now(),
      usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } } };
    const response = createAssistantMessageEventStream();
    response.push({ type: 'start', partial: { ...message, content: [] } });
    response.push({ type: 'done', reason: message.stopReason, message });
    response.end();
    return response;
  }
  const result = await runPi({ sdkDir, repo, cwd, state, packsDir, model, stream, tools,
    prompt, timeoutMs: 15000 });
  assert.deepEqual(result.errors, []);
  assert.equal(result.calls, steps.length + 1);
  return { result, requests };
}

export async function runCases(module, ids, worker) {
  if (process.send && process.argv[2] === '--worker') {
    const [sdkDir, arm, model] = process.argv.slice(3);
    return worker(sdkDir, arm, model);
  }
  const [sdkDir, scratch, model = 'meta/muse-ember-1.1'] = process.argv.slice(2);
  const { PATH, UV_CACHE_DIR } = process.env;
  assert([sdkDir, scratch].every(p => isAbsolute(p ?? '')),
    'Pass absolute Pi SDK and scratch directories');
  for (const arm of ids) {
    const root = mkdtempSync(join(scratch, 'pi-rehearsal-'));
    try {
      const child = fork(module, ['--worker', sdkDir, arm, model], { cwd: root, execArgv: [], timeout: 30000,
        env: { PATH, UV_CACHE_DIR, HOME: root, TMPDIR: root, PI_OFFLINE: '1' } });
      const [code, signal] = await once(child, 'exit');
      assert.equal(code, 0, arm + ' failed with ' + (signal ?? code));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
