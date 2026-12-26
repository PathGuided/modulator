// Launch in a fresh process with no credentials, a disposable HOME and a
// caller-supplied stream. This module never contacts a provider. The parent
// owns the workspace, bundled pack snapshot, temporary state and time limit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const names = ['bash', 'read'];
const load = path => import(pathToFileURL(path).href);

function instructions(cwd) {
  const path = join(cwd, 'AGENTS.md');
  const file = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!file) return [];
  assert(file.isFile(), 'Only regular project instructions are allowed');
  return [{ path: 'AGENTS.md', content: fs.readFileSync(path, 'utf8') }];
}

function wrapper(repo, options) {
  // Pi's extension loader supplies its own SDK and TypeBox aliases. Normalize
  // the displayed directory only. The actual adapter and tools keep the real cwd.
  return [
    'import { createModulatorExtension } from ' + JSON.stringify(join(repo, 'extensions/modulator.ts')),
    'export default async function(pi) {',
    '  await createModulatorExtension(' + JSON.stringify(options) + ')(pi)',
    '  pi.on("before_agent_start", event => {event.systemPromptOptions.cwd = "."})',
    '}',
  ].join('\n');
}

function studyLog(state) {
  const path = join(state, 'ab-build.jsonl');
  if (!fs.existsSync(path)) return [];
  return fs.readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s));
}

export async function runPi({ sdkDir, repo, cwd, state, packsDir, model, stream, tools, prompt, timeoutMs }) {
  for (const dir of [sdkDir, repo, cwd, state, packsDir]) assert(isAbsolute(dir));
  assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs < 2147483647);
  assert.equal(model.provider, 'openrouter');
  assert(['meta/muse-ember-1.1', 'tencent/hy4.1-flash'].includes(model.id));
  assert.equal(typeof stream, 'function');
  assert.deepEqual(tools.map(t => t.name).sort(), names);
  assert(tools.every(t => typeof t.execute === 'function'));
  assert.deepEqual(fs.readdirSync(state), []);
  const root = fs.realpathSync(cwd);
  for (const dir of [state, packsDir, repo, sdkDir]) {
    const path = fs.realpathSync(dir);
    assert(path !== root && !path.startsWith(root + sep), 'Host resources must be outside the task');
  }
  assert(!fs.existsSync(join(root, '.pi')) && !fs.existsSync(join(root, '.modulator')), 'Unexpected task configuration');

  // Do not let parent settings, provider selection or other extensions leak in.
  const disabled = process.env.PI_MODULATOR_DISABLE_RULES;
  for (const key of Object.keys(process.env)) {
    if (/^(?:PI_MODULATOR_|MODULATOR_)/.test(key)) delete process.env[key];
  }
  const agentDir = join(state, 'agent');
  fs.mkdirSync(agentDir, { mode: 0o700 });
  Object.assign(process.env, {
    PI_OFFLINE: '1',
    PI_CODING_AGENT_DIR: agentDir,
    MODULATOR_USER_CONFIG: '',
    PI_MODULATOR_ENGINE: 'v2',
    PI_MODULATOR_ROLE: 'build',
    PI_MODULATOR_MODE: 'active',
    PI_MODULATOR_NO_REVIEW: '1',
    PI_MODULATOR_AB_STAGE: 'build',
    PI_MODULATOR_DISABLE_RULES: disabled ?? '',
  });
  const sdk = await load(join(sdkDir, 'dist/index.js'));
  const settingsManager = sdk.SettingsManager.inMemory({
    cacheWarming: 'off', compaction: { enabled: false },
    retry: { enabled: false, provider: { maxRetries: 0 } },
  }, { projectTrusted: false });
  const runtime = await sdk.ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false,
  });
  // An explicit model and a local placeholder satisfy Pi's pre-prompt auth
  // check. The only transport is the coordinator's stream supplied below.
  await runtime.setRuntimeApiKey(model.provider, 'local-transport');
  const files = instructions(root);
  const extension = join(state, 'study-extension.ts');
  fs.writeFileSync(extension, wrapper(repo, { packsDir, stateDir: state, recordsDir: join(state, 'records') }), { flag: 'wx', mode: 0o600 });
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd: root, agentDir, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
    noContextFiles: true, agentsFilesOverride: () => ({ agentsFiles: files }),
    additionalExtensionPaths: [extension],
  });
  await resourceLoader.reload();
  const loaded = resourceLoader.getExtensions();
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.extensions.length, 1);
  assert.deepEqual(resourceLoader.getAgentsFiles().agentsFiles, files);
  const { session, modelFallbackMessage } = await sdk.createAgentSession({
    cwd: root, agentDir, settingsManager, resourceLoader, modelRuntime: runtime,
    model, thinkingLevel: 'low', sessionManager: sdk.SessionManager.inMemory(root),
    tools: names, customTools: tools,
  });
  const errors = [];
  let calls = 0;
  const verify = () => {
    assert.deepEqual(session.getActiveToolNames().sort(), names);
    assert.equal(session.model.provider, model.provider);
    assert.equal(session.model.id, model.id);
    assert.equal(session.thinkingLevel, 'low');
  };
  let deadline;
  try {
    assert(!modelFallbackMessage);
    session.agent.streamFunction = (m, context, opts) => {
      verify();
      assert.equal(m.id, model.id);
      assert.equal(m.provider, model.provider);
      assert(!errors.length, 'Extension failed before dispatch');
      calls++;
      return stream(m, context, opts);
    };
    await session.bindExtensions({
      mode: 'json',
      onError: e => errors.push({ event: e.event, error: String(e.error || e.message || e) }),
    });
    verify();
    assert.deepEqual(errors, []);
    assert(studyLog(state).some(r => r.type === 'activated'), 'Modulator failed to activate');
    const expiry = new Promise((_, reject) => {
      deadline = setTimeout(() => {
        void session.abort().catch(() => {});
        reject(new Error('Pi assignment timed out'));
      }, timeoutMs);
    });
    await Promise.race([session.prompt(prompt, { expandPromptTemplates: false }), expiry]);
    verify();
    const messages = JSON.parse(JSON.stringify(session.messages));
    for (const m of messages) {
      if (m.role === 'assistant' && ['error', 'aborted'].includes(m.stopReason)) {
        errors.push({ event: m.stopReason, error: m.errorMessage ?? m.stopReason });
      }
    }
    return { messages, tools: session.getActiveToolNames(), errors, calls, activity: studyLog(state) };
  } finally {
    clearTimeout(deadline);
    session.dispose();
    fs.rmSync(extension, { force: true });
  }
}
