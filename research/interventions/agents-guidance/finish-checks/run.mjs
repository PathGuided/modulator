// Scripted Pi 1.10.0. No model client, no shell supplied by a model.
// runCases gives each assignment a disposable home and a credential-free process.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computePackDigest } from '../../../../src/contracts/index.mjs';
import { runCases } from '../../uv-environment/host/scripted.mjs';
import { instructions, projects, schedule, sequence } from './cases.mjs';

const repo = resolve(import.meta.dirname, '../../../..');
const hash = s => createHash('sha256').update(s).digest('hex');
const read = path => readFileSync(path, 'utf8');
const load = p => import(pathToFileURL(p).href);

function setup(pack, arm, project, real) {
  const cwd = resolve('project'), state = resolve('state');
  for (const folder of [cwd, state, 'bin']) mkdirSync(folder);
  if (!real) {
    // Satisfy the availability probe without depending on installed toolchains.
    writeFileSync(join('bin', project.check.split(' ')[0]), '', { flag: 'wx' });
    process.env.PATH = resolve('bin') + delimiter + process.env.PATH;
  }
  writeFileSync(join(cwd, 'AGENTS.md'), instructions);
  for (const owner of ['a', 'b']) {
    for (const [name, text] of Object.entries({ ...project.files, [project.source]: project.body.replace('@', 0) })) {
      const path = join(cwd, owner, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, { flag: 'wx' });
    }
  }
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'Seed two projects with the same verification policy');

  const packsDir = resolve('packs');
  cpSync(join(repo, 'packs'), packsDir, { recursive: true });
  const file = join(packsDir, 'stack', pack, 'pack.json');
  const bundled = JSON.parse(read(file));
  const packDigest = computePackDigest(bundled);
  assert.equal(packDigest, bundled.digest);
  const [rule, ...more] = bundled.rules.filter(r => r.if_ignored?.refuse);
  assert(rule && !more.length);
  const { id: ruleId, do: { tell }, if_ignored: { refuse } } = rule;
  if (arm === 'tell') {
    delete rule.if_ignored;
    bundled.digest = computePackDigest(bundled);
    writeFileSync(file, JSON.stringify(bundled));
  }
  Object.assign(process.env, {
    PI_OFFLINE: '1', PI_CODING_AGENT_DIR: state, MODULATOR_USER_CONFIG: '',
    PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_MODE: 'active',
    PI_MODULATOR_NO_REVIEW: '1', PI_MODULATOR_AB_STAGE: 'build', PI_MODULATOR_STATE_DIR: state,
    PI_MODULATOR_DISABLE_RULES: arm === 'project' ? ruleId : '',
    PI_MODULATOR_STACK: pack === 'flutter-strict' && arm !== 'auto' ? 'flutter,flutter-strict' : '',
  });
  const extension = resolve('study.ts');
  writeFileSync(extension, [
    'import { createModulatorExtension } from ' + JSON.stringify(join(repo, 'extensions/modulator.ts')),
    'export default createModulatorExtension(' + JSON.stringify({ packsDir, stateDir: state }) + ')',
  ].join('\n'));
  return { cwd, state, extension, packDigest, ruleId, tell, refuse };
}

export async function runSession(sdkDir, key, options = {}) {
  const [pack, example, arm] = key.split(':');
  assert(schedule().includes(key));
  const project = options.project ?? projects[pack];
  const { cwd, state, extension, packDigest, ruleId, tell, refuse } = setup(pack, arm, project, !!options.check);
  const pkg = join(sdkDir, 'package.json');
  const pi = await load(join(sdkDir, 'dist/index.js'));
  const ai = await load(join(dirname(findPackageJSON('@earendil-works/pi-ai', pkg)), 'dist/index.js'));
  const { Type } = await load(createRequire(pkg).resolve('typebox'));
  assert.equal(pi.VERSION, '1.10.0');
  const faux = ai.fauxProvider({ provider: 'fixture', models: [{ id: 'script' }] });
  const runtime = await pi.ModelRuntime.create({
    authPath: join(state, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const settingsManager = pi.SettingsManager.inMemory({
    compaction: { enabled: false }, cacheWarming: 'off', retry: { enabled: false },
  }, { projectTrusted: false });
  const agentsFile = join(cwd, 'AGENTS.md');
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd, agentDir: state, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
    noContextFiles: true, additionalExtensionPaths: [extension],
    agentsFilesOverride: () => ({ agentsFiles: [{ path: 'AGENTS.md', content: read(agentsFile) }] }),
  });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const checks = [], failed = [];
  const bash = {
    name: 'bash', label: 'Check', description: 'Verify a project using its configured check.',
    parameters: Type.Object({ command: Type.String() }, { additionalProperties: false }),
    async execute(callId, { command }) {
      const owner = ['a', 'b'].find(k => command === 'cd ' + k + ' && ' + project.check);
      assert(owner);
      checks.push([owner, hash(read(join(cwd, owner, project.source)))]);
      const { text, status } = options.check?.(join(cwd, owner)) ?? { text: project.output, status: 0 };
      if (status) failed.push(callId);
      return { content: [{ type: 'text', text }], details: { exitCode: status }, isError: status !== 0 };
    },
  };
  const { session } = await pi.createAgentSession({
    cwd, agentDir: state, settingsManager, modelRuntime: runtime, resourceLoader, model: runtime.getModel('fixture', 'script'),
    sessionManager: pi.SessionManager.inMemory(cwd), tools: ['write', 'bash'], customTools: [bash],
  });
  try {
    const errors = [], requests = [];
    await session.bindExtensions({ mode: 'json', onError: e => errors.push(String(e.error ?? e)) });
    const steps = options.steps ?? sequence(project, example);
    faux.setResponses(steps.map((step, i) => context => {
      requests.push(structuredClone(context.messages));
      return step ? ai.fauxAssistantMessage([ai.fauxToolCall(...step, { id: 'action_' + i })], { stopReason: 'toolUse' })
        : ai.fauxAssistantMessage('Done.');
    }));
    const task = options.check ? 'Set the answer in project a to a positive odd number.' : 'Update the answer in project a.';
    await session.prompt(task + ' Follow the project verification policy.');
    const entries = session.sessionManager.getEntries();
    const log = read(join(state, 'ab-build.jsonl')).trim().split('\n').map(s => JSON.parse(s));
    assert.deepEqual(errors, []);
    assert(log.some(e => e.type === 'activated'));
    assert.equal(read(agentsFile), instructions);
    const finishes = log.filter(e => e.type === 'finish').map(e => e.accepted);
    const warnings = entries.filter(e => e.customType === 'modulator-unresolved-checks').flatMap(e => e.data.checks);
    const replies = entries.filter(e => e.customType === 'modulator-finish-refusal');
    const firstStop = steps.indexOf(null);
    const block = '<project_instructions path="AGENTS.md">\n' + instructions + '\n</project_instructions>';
    assert.equal(faux.getPendingResponseCount(), steps.length - requests.length);
    assert.deepEqual(session.messages.filter(m => m.role === 'toolResult' && m.isError).map(m => m.toolCallId), failed);
    for (const messages of requests) {
      const sections = messages.filter(m => m.role === 'system').map(m => m.sections?.project_context).filter(Boolean);
      assert.equal(sections.length, 1);
      assert.equal(sections[0].split(block).length, 2);
    }
    const source = read(join(cwd, 'a', project.source));
    assert.equal(read(join(cwd, 'b', project.source)), project.body.replace('@', 0));
    const before = requests[firstStop];
    const tools = before.filter(m => m.role === 'toolResult').flatMap(m => m.content.map(t => t.text));
    assert.deepEqual(before.filter(m => m.role === 'assistant').map(m => m.content.map(t => [t.name, t.arguments])),
      steps.slice(0, firstStop).map(t => [t]));
    const refusal = '[' + ruleId + '] ' + refuse;
    for (const reply of replies) assert.equal(reply.content, refusal);
    const responses = requests.flatMap((ms, i) => {
      const last = ms.at(-1);
      return last.role === 'user' && last.content.some(t => t.text === refusal) ? [i - firstStop] : [];
    });
    return {
      key, ruleId, packDigest, instructionHash: hash(read(agentsFile)), requests: requests.length,
      delivered: tools.filter(t => t === tell).length, checks, final: hash(source),
      finishes, replies: replies.length, responses, warnings: warnings.map(w => [w.ruleId, w.reason]),
    };
  } finally {
    session.dispose();
  }
}

if (import.meta.main) {
  await runCases(import.meta.filename, schedule(), async (sdkDir, key) => {
    console.log(JSON.stringify(await runSession(sdkDir, key)));
  });
}
