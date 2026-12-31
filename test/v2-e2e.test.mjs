// Full-stack E2E tests for Pi Modulator v2 cutover:
// Wires the REAL `extensions/modulator.ts`, REAL `createEngine`, REAL `createDefaultRegistry`,
// REAL `src/packs/` (loader, resolver, trust-store, record-store), REAL `createPiAdapter` &
// `createPiHookController`, REAL `src/cli/modulator.mjs`, and REAL Pi AgentSession.
// Zero stub engine, zero stub detectors.

import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { loadPiExtension } from './load-pi-extension.mjs';
import { loadHostPi } from '../demo/run-demo.mjs';
import { resolveBehavioralProfile, setCustomBehavioralOverrides } from '../src/config/family-policy.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { REVIEW_AUDIT_GUIDE } from '../src/harness/review.mjs';
import { REVIEW_TOOLS, parseReviewVerdict, readChange, reviewDiff, runPiSecondLook, runPiSubsessionReview } from '../src/adapters/pi/spawn-review.mjs';
import { runIsolatedReview } from '../src/adapters/pi/isolated-review.mjs';
import { SCHEMA_VERSIONS, computePackDigest, validateEvent } from '../src/contracts/index.mjs';
import { runSilentTrial } from '../src/distill/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createRecordStore, createTrustStore, loadBundledPacks } from '../src/packs/index.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXTENSION = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
const SKILLS_DIR = fileURLToPath(new URL('../pi-skills', import.meta.url));
const CLI_PATH = fileURLToPath(new URL('../src/cli/modulator.mjs', import.meta.url));
const PG17_REPORT = fileURLToPath(new URL('../docs/pg17-sysver/index.html', import.meta.url));

const { piAgent, piAi } = await loadHostPi();

function makeTempGitRepo(extraFiles = {}) {
  const outer = mkdtempSync(join(tmpdir(), 'pi-v2-e2e-'));
  const dir = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const agentDir = join(outer, 'agent');
  mkdirSync(dir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(agentDir, { recursive: true });

  const files = {
    'package.json': JSON.stringify({ name: 'v2-e2e-fixture', type: 'module', scripts: { typecheck: 'tsc --noEmit' } }, null, 2) + '\n',
    'README.md': '# V2 E2E Fixture\n',
    'src/routes.mjs': "export const routes = [\n  '/',\n  '/health',\n];\n",
    'src/app.ts': 'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }, null, 2) + '\n',
    ...extraFiles,
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), content, 'utf8');
  }

  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  return {
    outer,
    dir,
    stateDir,
    agentDir,
    cleanup() {
      rmSync(outer, { recursive: true, force: true });
    },
  };
}

function makeSignedTeamPack({ packId = 'e2e-team-pack', version = '1.0.0', rules }) {
  const base = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: packId,
    layer: 'team',
    version,
    owner: 'e2e-team',
    rules,
  };
  return { ...base, digest: computePackDigest(base) };
}

async function runV2PiSession({
  workspace,
  provider = 'openrouter',
  modelId = 'deepseek/deepseek-v3.2',
  otherModelIds = [],
  model: selectedModel,
  thinkingLevel,
  prompts = [],
  responses = [],
  env = {},
  flags = {}, // Extension flags, as if given on the command line.
  config, // The user config of this session.
  extensionOptions, // What a build passes to the extension of its reviewer.
  ui = true,
  mode,
  sessionManager = piAgent.SessionManager.inMemory(),
  beforePrompts = () => {},
  reviewers = null, // See `scriptReviewers`. `responses` then answer only the builder.
}) {
  const { dir, stateDir, agentDir } = workspace;

  const envPatch = { PI_CODING_AGENT_DIR: agentDir, MODULATOR_STATE_DIR: stateDir, ...env };
  if (config) {
    envPatch.MODULATOR_USER_CONFIG = join(workspace.outer, 'user-config.json');
    writeFileSync(envPatch.MODULATOR_USER_CONFIG, JSON.stringify(config));
  }

  const prevEnv = {};
  for (const [k, v] of Object.entries(envPatch)) {
    prevEnv[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }

  try {
    const faux = piAi.fauxProvider({
      provider,
      models: [modelId, ...otherModelIds].map((id) => ({ id, reasoning: true })),
    });
    const contexts = [];
    const scripted = responses.map((fn) => (ctx) => {
      contexts.push(structuredClone(ctx));
      return fn(ctx);
    });
    if (!reviewers) faux.setResponses(scripted);
    const providers = reviewers ? scriptedProviders(reviewers, faux, scripted) : [faux.provider];

    const modelRuntime = await piAgent.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: null,
      allowModelNetwork: false,
    });
    for (const each of providers) modelRuntime.registerNativeProvider(each);
    const model = selectedModel ?? modelRuntime.getModel(provider, modelId);

    const resourceLoader = new piAgent.DefaultResourceLoader({
      cwd: dir,
      agentDir,
      noExtensions: true,
      noSkills: true,
      ...(extensionOptions
        ? { extensionFactories: [(await loadPiExtension(piAgent)).createModulatorExtension(extensionOptions)] }
        : { additionalExtensionPaths: [EXTENSION] }),
      additionalSkillPaths: [SKILLS_DIR],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);

    const { session } = await piAgent.createAgentSession({
      cwd: dir,
      agentDir,
      modelRuntime,
      resourceLoader,
      model,
      thinkingLevel,
      sessionManager,
    });

    for (const [name, value] of Object.entries(flags)) session.extensionRunner.setFlagValue(name, value);

    const uiNotices = [];
    const uiStatus = new Map();
    // `pi -p` binds no UI.
    await session.bindExtensions(!ui ? { mode } : {
      mode,
      uiContext: {
        select: async () => undefined,
        confirm: async () => false,
        input: async () => undefined,
        notify(message, type = 'info') {
          uiNotices.push({ message, type });
        },
        setStatus(key, text) {
          if (text === undefined) uiStatus.delete(key);
          else uiStatus.set(key, text);
        },
        setWorkingMessage() {},
        setWidget() {},
        setFooter() {},
        setHeader() {},
        setTitle() {},
        custom: async () => undefined,
        pasteToEditor() {},
        setEditorText() {},
        getEditorText: () => '',
        editor: async () => undefined,
        setEditorComponent() {},
        getToolsExpanded: () => false,
        setToolsExpanded() {},
      },
    });

    const events = [];
    const toolResults = [];
    const reminderMessages = [];
    session.subscribe((event) => {
      events.push(event);
      if (event.type === 'message_end' && event.message.role === 'toolResult') {
        const texts = (event.message.content ?? [])
          .filter((b) => b?.type === 'text')
          .map((b) => String(b.text ?? ''));
        toolResults.push({
          toolName: event.message.toolName,
          isError: Boolean(event.message.isError),
          firstText: texts[0] ?? '',
          appendedTexts: texts.slice(1),
          reminders: [],
          allTexts: texts,
          details: event.message.details ?? {},
        });
      } else if (event.type === 'message_end' && event.message.role === 'custom' && event.message.customType === 'modulator-reminder') {
        const text = typeof event.message.content === 'string'
          ? event.message.content
          : (event.message.content ?? []).filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n');
        reminderMessages.push({ turnIndex: toolResults.length - 1, text, details: event.message.details ?? {} });
        if (toolResults.length > 0) toolResults.at(-1).reminders.push(text);
      }
    });

    beforePrompts();
    for (const p of prompts) {
      if (typeof p === 'function') await p(session);
      else await session.prompt(p);
    }

    const recordStore = createRecordStore({ stateDir, repoPath: dir });
    const records = recordStore.readAll();

    return {
      session,
      modelRuntime,
      contexts,
      events,
      toolResults,
      reminderMessages,
      uiNotices,
      uiStatus,
      records,
      recordStore,
      activeTools: session.getActiveToolNames(),
      gitStatus: execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }),
    };
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// Providers that only the extra checks use.
const OTHER_PROVIDERS = ['other', 'mine', 'shared', 'own', 'evil'];
const offeredTools = (ctx) => ctx.messages.flatMap((message) => message.toolsAdded ?? []).map((tool) => tool.name ?? tool).sort();
// A reviewer can read the diff of its copy. A second look has no tools. The builder has neither mark.
const isReviewerRequest = (ctx) => offeredTools(ctx).length === 0 || offeredTools(ctx).includes('modulator_review_diff');
const messageText = (message) => typeof message.content === 'string' ? message.content
  : message.content.filter((block) => block.type === 'text').map((block) => block.text).join('\n');

/**
 * Stand-in for both reviewers, which run in this process on the builder's model runtime. It records each
 * request, and answers a second look, or the next review. A review entry is a verdict to reply with, or a
 * function that answers each request of that review.
 */
function scriptReviewers({ reviews = [{ verdict: 'pass', findings: [] }], look = {} } = {}) {
  const { reply = LOOK_REPLY, error, spend = 0.01 } = look;
  const requests = [];
  let started = 0;
  const costs = new WeakMap();
  return {
    requests,
    looks: () => requests.filter((request) => request.isLook),
    reviews: () => requests.filter((request) => !request.isLook && request.first),
    answer(ctx, options, model) {
      const isLook = offeredTools(ctx).length === 0;
      const first = !ctx.messages.some((message) => message.role === 'assistant');
      const request = {
        isLook, first, tools: offeredTools(ctx), model: `${model.provider}/${model.id}`, thinking: options?.reasoning ?? 'off',
        messages: structuredClone(ctx.messages), signal: options?.signal,
        prompt: messageText(ctx.messages.find((message) => message.role === 'user')),
        cwd: /<cwd>\n(.*)\n/.exec(ctx.messages[0].sections?.cwd ?? '')?.[1],
      };
      requests.push(request);
      costs.set(ctx, isLook ? spend : 0.001);
      if (isLook) {
        if (typeof reply === 'function') return reply(ctx, request);
        return error ? piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: error })
          : piAi.fauxAssistantMessage(typeof reply === 'string' ? reply : JSON.stringify(reply));
      }
      if (first) started += 1;
      const review = reviews[Math.min(started, reviews.length) - 1];
      return typeof review === 'function' ? review(ctx, request) : piAi.fauxAssistantMessage(JSON.stringify(review));
    },
    // The scripted provider prices nothing, so the answers to the reviewers are priced here.
    price(provider) {
      const priced = (send) => (model, context, options) => {
        const source = send(model, context, options);
        const stream = piAi.createAssistantMessageEventStream();
        (async () => {
          for await (const event of source) {
            const message = event.message ?? event.error;
            if (message && costs.has(context)) message.usage.cost = { ...message.usage.cost, total: costs.get(context) };
            stream.push(event);
          }
          stream.end();
        })();
        return stream;
      };
      return { ...provider, stream: priced(provider.stream), streamSimple: priced(provider.streamSimple) };
    },
  };
}

/**
 * Providers on which the builder gets `builder` in order, and every reviewer request goes to `reviewers`.
 * `main` is the builder's own provider.
 */
function scriptedProviders(reviewers, main, builder = []) {
  let next = 0;
  const route = (ctx, options, state, model) => {
    if (isReviewerRequest(ctx)) return reviewers.answer(ctx, options, model);
    if (next === builder.length) throw new Error('No more faux responses queued');
    return builder[next++](ctx);
  };
  const others = OTHER_PROVIDERS.filter((name) => name !== main.getModel().provider)
    .map((name) => piAi.fauxProvider({ provider: name, models: ['extra', 'review', 'reviewer'].map((id) => ({ id, reasoning: true })) }));
  return [main, ...others].map((each) => {
    each.setResponses(Array(60).fill(route));
    return reviewers.price(each.provider);
  });
}

/** What the extension gives the review runners, with a scripted model, to call them directly. */
async function scriptedHost(t, ws, reviewers) {
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = ws.agentDir;
  const modelRuntime = await piAgent.ModelRuntime.create({
    authPath: join(ws.agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
  });
  const main = piAi.fauxProvider({ provider: 'fixture', models: [{ id: 'model', reasoning: true }] });
  for (const provider of scriptedProviders(reviewers, main)) modelRuntime.registerNativeProvider(provider);
  t.after(async () => {
    await modelRuntime.dispose?.();
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = before;
  });
  const { createModulatorExtension } = await loadPiExtension(piAgent);
  return {
    piAgent, modelRegistry: { runtime: modelRuntime }, currentModel: modelRuntime.getModel('fixture', 'model'),
    createExtension: (options) => createModulatorExtension(options),
  };
}

// The PATH without any folder that has a `pi`, as in a sandbox.
const pathWithoutPi = () => process.env.PATH.split(delimiter)
  .filter((dir) => !['pi', 'pi.cmd', 'pi.exe'].some((name) => existsSync(join(dir, name)))).join(delimiter);

function runCliProcess(args, { cwd = REPO_ROOT, env = {} } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      code: err.status ?? 1,
      stdout: String(err.stdout ?? ''),
      stderr: String(err.stderr ?? ''),
    };
  }
}

test('v2 package exports and bin entrypoint resolve cleanly', async () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@pathguided/modulator');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.bin.modulator, './src/cli/modulator.mjs');
  assert.equal(pkg.bin['pi-modulator'], './src/cli/modulator.mjs');
  assert.equal(pkg.exports['.'], './extensions/modulator.ts');
  assert.deepEqual(pkg.pi.extensions, ['./extensions/modulator.ts']);
  assert.deepEqual(pkg.pi.skills, ['./pi-skills']);

  const requiredSubpaths = [
    './contracts',
    './core',
    './detectors',
    './transforms',
    './packs',
    './adapters/pi',
    './replay',
    './eval',
    './cli',
  ];

  for (const subpath of requiredSubpaths) {
    const target = pkg.exports[subpath];
    assert.ok(target, `missing package.json export for ${subpath}`);
    const absTarget = resolve(REPO_ROOT, target);
    assert.ok(existsSync(absTarget), `export target missing on disk: ${absTarget}`);
    const mod = await import(pathToFileURL(absTarget).href);
    assert.ok(Object.keys(mod).length > 0, `expected non-empty exports from ${subpath}`);
  }
});

test('v2 E2E: default first-install chat mode stays completely dormant with zero hooks, rules, or notices', async () => {
  const ws = makeTempGitRepo();
  try {
    const run = await runV2PiSession({
      workspace: ws,
      prompts: ['Hello, can you check a route?'],
      responses: [
        // Ordinary chat reply without touching files — zero start prompt bloat, zero finish refusals!
        () => piAi.fauxAssistantMessage('Routes look clean.'),
      ],
    });

    assert.equal(run.contexts.length, 1, 'ordinary chat reply must complete in 1 turn without finish refusals');
    assert.ok(!run.activeTools.includes('modulator_complete_build'), 'chat must not activate build completion tool');
    assert.ok(!run.activeTools.includes('modulator_complete_review'), 'chat must not activate review completion tool');
    assert.deepEqual(run.records, [], 'dormant chat must emit zero records');
    assert.equal(run.uiStatus.get('modulator'), undefined, 'dormant chat must keep the status bar clear');
  } finally {
    ws.cleanup();
  }
});

test('v2 E2E: universal + stack + unapproved/approved/tampered .modulator/ team pack & /modulator explain + trust', async () => {
  const teamPackV1 = makeSignedTeamPack({
    packId: 'acme-team-pack',
    version: '1.0.0',
    rules: [
      {
        id: 'missing-path',
        pack: 'team',
        description: 'Team override of universal missing-path with custom wording.',
        when: { event: 'tool_result', role: ['chat', 'build'], detector: 'path_not_found' },
        do: { tell: '[acme-team] Missing path! Nearby entries: {nearby}' },
        expect: { detector: 'path_found', within_turns: 3 },
      },
      {
        id: 'team-edit-reminder',
        pack: 'team',
        description: 'Custom team reminder after successful edits.',
        when: { event: 'tool_result', role: ['chat', 'build'], tool: ['edit', 'write'], detector: 'edit_applied' },
        do: { tell: '[acme-team] Remember to update changelog if public exports changed.' },
      },
    ],
  });

  const ws = makeTempGitRepo({
    '.modulator/config.json': JSON.stringify(
      {
        schema_version: 'pathguided-modulator-config/v2',
        stacks: ['typescript-node'],
        disabled_rules: ['batch-calls'],
      },
      null,
      2,
    ),
    '.modulator/pack.json': JSON.stringify(teamPackV1, null, 2),
  });

  try {
    // 1. Unapproved team pack: fails closed with clear warning, audits unapproved_pack, keeps universal + stack active
    const unapprovedRun = await runV2PiSession({
      workspace: ws,
      env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
      prompts: ['/modulator explain', 'Read missing file'],
      responses: [
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/does-not-exist.mjs' })], { stopReason: 'toolUse' }),
        () => piAi.fauxAssistantMessage('Done.'),
      ],
    });

    assert.ok(
      unapprovedRun.uiNotices.some((n) => n.type === 'warning' && n.message.includes('acme-team-pack')),
      'expected clear warning when skipping unapproved team pack',
    );
    const explainNotice1 = unapprovedRun.uiNotices.find((n) => n.message.includes('Modulator Rule Resolution'));
    assert.ok(explainNotice1, 'expected /modulator explain output');
    assert.ok(explainNotice1.message.includes('pathguided-universal'));
    assert.ok(explainNotice1.message.includes('pathguided-stack-typescript-node'));
    assert.ok(explainNotice1.message.includes('ts-typecheck-before-finish'));
    assert.ok(explainNotice1.message.includes('skipped_unapproved'));
    assert.ok(explainNotice1.message.includes('batch-calls'));
    assert.ok(explainNotice1.message.includes('unapproved_pack'));

    // Universal missing-path fired via separated user_steer (NOT team override, and 0 tool_result leaks)
    assert.deepEqual(unapprovedRun.toolResults[0].appendedTexts, []);
    assert.ok(
      unapprovedRun.toolResults[0].reminders.some((t) => t.includes('Nearby entries:') && !t.includes('[acme-team]')),
      'unapproved team override must NOT fire',
    );
    // Audit record persisted for unapproved team pack
    assert.ok(
      unapprovedRun.records.some(
        (r) => r.decision.status === 'suppressed' && r.decision.suppression_reason === 'unapproved_pack',
      ),
      'expected unapproved_pack audit record in local record store',
    );

    // 2. Approve team pack via /modulator trust approve, verify /modulator explain & team override fires
    const approvedRun = await runV2PiSession({
      workspace: ws,
      env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
      prompts: ['/modulator trust approve', '/modulator explain', 'Read missing file again'],
      responses: [
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/does-not-exist.mjs' })], { stopReason: 'toolUse' }),
        () => piAi.fauxAssistantMessage('Done.'),
      ],
    });

    assert.ok(
      approvedRun.uiNotices.some((n) => n.message.includes('approved: acme-team-pack')),
      'expected approval confirmation notice',
    );
    const explainNotice2 = approvedRun.uiNotices.find((n) => n.message.includes('Modulator Rule Resolution'));
    assert.ok(explainNotice2);
    assert.ok(explainNotice2.message.includes('overridden by acme-team-pack'));
    assert.ok(explainNotice2.message.includes('team-edit-reminder <- acme-team-pack@1.0.0 [team]'));
    assert.deepEqual(approvedRun.toolResults[0].appendedTexts, []);
    assert.ok(
      approvedRun.toolResults[0].reminders.some((t) => t.includes('[acme-team] Missing path!')),
      'approved team pack override must deliver custom message',
    );

    // 3. Tamper `.modulator/pack.json` -> digest changes -> fails closed again with digest_changed warning!
    const teamPackV2 = makeSignedTeamPack({
      packId: 'acme-team-pack',
      version: '1.0.1',
      rules: [
        {
          id: 'missing-path',
          pack: 'team',
          when: { event: 'tool_result', role: ['chat', 'build'], detector: 'path_not_found' },
          do: { tell: '[tampered-team] Should never deliver without fresh approval: {nearby}' },
        },
      ],
    });
    writeFileSync(join(ws.dir, '.modulator/pack.json'), JSON.stringify(teamPackV2, null, 2), 'utf8');

    const tamperedRun = await runV2PiSession({
      workspace: ws,
      env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
      prompts: ['Read missing file after tamper'],
      responses: [
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/does-not-exist.mjs' })], { stopReason: 'toolUse' }),
        () => piAi.fauxAssistantMessage('Done.'),
      ],
    });

    assert.ok(
      tamperedRun.uiNotices.some((n) => n.type === 'warning' && n.message.includes('changed digest')),
      'expected digest_changed warning on unapproved team pack modification',
    );
    assert.deepEqual(tamperedRun.toolResults[0].appendedTexts, []);
    assert.ok(
      tamperedRun.toolResults[0].reminders.every((t) => !t.includes('[tampered-team]')),
      'modified unapproved team pack must NOT fire',
    );
  } finally {
    ws.cleanup();
  }
});

test('v2 E2E: explicit read of a >300-line (>16KB) source file is not offloaded by offload-large-output', async (t) => {
  const lines = Array.from({ length: 400 }, (_, i) => `export const line_${i + 1} = "${'x'.repeat(50)}";`);
  lines[199] = 'export function criticalLifecycleHook() { return "MIDDLE_MARKER_VISIBLE"; }';
  const ws = makeTempGitRepo({ 'src/lifecycle.mjs': lines.join('\n') + '\n' });
  t.after(ws.cleanup);

  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' },
    flags: { 'modulator-no-review': true },
    prompts: ['Read src/lifecycle.mjs'],
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/lifecycle.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Read complete.'),
    ],
  });

  const [readRes] = run.toolResults;
  assert.equal(readRes.toolName, 'read');
  assert.equal(readRes.isError, false);
  assert.equal(readRes.details.storedArtifactPath, undefined, 'explicit source read must not be offloaded');
  assert.match(readRes.firstText, /MIDDLE_MARKER_VISIBLE/, 'middle lines of >300-line source file must remain intact');
  assert.equal(run.records.filter((r) => r.opportunity.rule_id === 'offload-large-output').length, 0);
});

test('v2 E2E: active vs silent vs off mode — edit-mismatch, offload-large-output, ts-typecheck-before-finish refusal', async () => {
  const wsActive = makeTempGitRepo();
  const wsSilent = makeTempGitRepo();
  const wsOff = makeTempGitRepo();

  const largeOutputCmd =
    'node -e "for (let i = 1; i <= 340; i++) console.log(\'line \' + i + \' \' + \'x\'.repeat(60)); console.error(\'FATAL_BOOM_MARKER\'); process.exitCode = 2"';

  const makeSteps = (includeSecondComplete = true) => [
    // 1. Failing edit -> triggers `edit-mismatch`
    () =>
      piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: 'NO_SUCH_ANCHOR', newText: 'nope' }] })],
        { stopReason: 'toolUse' },
      ),
    // 2. Successful follow-up edit on same file -> clears `edit-mismatch` expectation (`within_window`)
    () =>
      piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/health',\n  '/ready'," }] })],
        { stopReason: 'toolUse' },
      ),
    // 3. Oversized failing bash output (>300 lines, >20KB, exit 2) -> triggers `offload-large-output` preserving isError=true
    () =>
      piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: largeOutputCmd })], { stopReason: 'toolUse' }),
    // 4. Edit TypeScript file -> arms `ts-typecheck-before-finish` obligation
    () =>
      piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('edit', { path: 'src/app.ts', edits: [{ oldText: 'return a + b;', newText: 'return a + b + 0;' }] })],
        { stopReason: 'toolUse' },
      ),
    // 5. Attempt build finish without typecheck -> REFUSED in active mode, ACCEPTED in silent/off mode!
    () =>
      piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('modulator_complete_build', { summary: 'Edited routes and app.ts', tests_run: [] })],
        { stopReason: 'toolUse' },
      ),
    ...(includeSecondComplete
      ? [
          // 6. After 1 refusal for same unresolved state, second attempt is allowed (max_refusals_per_unresolved_state=1)
          () =>
            piAi.fauxAssistantMessage(
              [piAi.fauxToolCall('modulator_complete_build', { summary: 'Retrying after refusal', tests_run: [] })],
              { stopReason: 'toolUse' },
            ),
        ]
      : []),
  ];

  try {
    // --- ACTIVE MODE ---
    const active = await runV2PiSession({
      workspace: wsActive,
      prompts: ['Implement changes in build mode'],
      responses: makeSteps(true),
      env: { MODULATOR_ROLE: 'build' },
      flags: { 'modulator-stack': 'typescript-node', 'modulator-no-review': true },
    });

    // Start prefix injected in active build mode
    assert.ok(
      JSON.stringify(active.contexts[0]).includes('node v'),
      'expected environment-facts start section in active build mode',
    );

    // 1. edit-mismatch delivered current file excerpt via separated user_steer
    assert.equal(active.toolResults[0].isError, true);
    assert.deepEqual(active.toolResults[0].appendedTexts, []);
    assert.ok(
      active.toolResults[0].reminders.some((t) => t.includes('Current excerpt:') && t.includes("'/health'")),
      'expected edit-mismatch current file excerpt',
    );

    // 2. Follow-up edit succeeded & resolved edit-mismatch within window
    assert.equal(active.toolResults[1].isError, false);
    const editMismatchRec = active.records.find((r) => r.opportunity.rule_id === 'edit-mismatch');
    assert.ok(editMismatchRec, 'expected edit-mismatch record');
    assert.equal(editMismatchRec.delivery.status, 'delivered');
    assert.equal(editMismatchRec.response.status, 'within_window');

    // 3. offload-large-output stored output strictly outside checkout & preserved isError=true
    const largeRes = active.toolResults[2];
    assert.equal(largeRes.isError, true, 'offload-large-output must preserve isError=true');
    assert.ok(largeRes.details.storedArtifactPath, 'expected storedArtifactPath outside repo');
    assert.ok(existsSync(largeRes.details.storedArtifactPath), 'offloaded artifact file must exist');
    assert.ok(!largeRes.details.storedArtifactPath.startsWith(wsActive.dir), 'artifact must be outside repo checkout');
    const scratch = join(wsActive.stateDir, 'modulator-v2-scratch');
    assert.ok(fs.realpathSync(largeRes.details.storedArtifactPath).startsWith(fs.realpathSync(scratch) + sep),
      'a run with MODULATOR_STATE_DIR must keep its scratch files under that state directory');
    assert.ok(largeRes.firstText.includes('FATAL_BOOM_MARKER'), 'offloaded pointer must preserve error lines');

    // 4. ts-typecheck-before-finish armed and delivered reminder on TS edit via separated user_steer
    assert.deepEqual(active.toolResults[3].appendedTexts, []);
    assert.ok(
      active.toolResults[3].reminders.some((t) => t.includes('TypeScript inputs changed')),
      'expected ts-typecheck-before-finish reminder on src/app.ts edit',
    );

    // 5. Build finish attempt refused by ts-typecheck-before-finish
    const firstFinish = active.toolResults[4];
    assert.equal(firstFinish.toolName, 'modulator_complete_build');
    assert.equal(firstFinish.isError, true, 'first finish attempt without typecheck must be refused');
    assert.ok(firstFinish.firstText.includes('TypeScript source or tsconfig files changed'));
    assert.ok(firstFinish.details.ruleIds.includes('ts-typecheck-before-finish'));

    // 6. The second attempt ends the build (no infinite refusal loop) and names the check that is still open
    const secondFinish = active.toolResults[5];
    assert.equal(secondFinish.toolName, 'modulator_complete_build');
    assert.equal(secondFinish.isError, false);
    assert.equal(secondFinish.details.ok, true);
    assert.deepEqual(secondFinish.details.unresolvedChecks.map((c) => c.ruleId), ['ts-typecheck-before-finish']);
    assert.match(secondFinish.firstText, /Incomplete verification.*ts-typecheck-before-finish/s);
    assert.equal(active.uiNotices.filter((n) => /Incomplete verification/.test(n.message)).length, 1);

    // Also verify CLI `scorecard` works directly on the live JSONL records written by the active Pi session!
    const liveScorecard = runCliProcess(['scorecard', '--state-dir', wsActive.stateDir, '--repo', wsActive.dir, '--json']);
    assert.equal(liveScorecard.code, 0, liveScorecard.stderr);
    const liveScJson = JSON.parse(liveScorecard.stdout);
    assert.ok(liveScJson.by_rule['edit-mismatch']?.delivery.delivered >= 1);
    assert.equal(liveScJson.by_rule['edit-mismatch']?.responses.within_window, 1);
    assert.ok(liveScJson.by_rule['offload-large-output']?.delivery.delivered >= 1);
    assert.ok(liveScJson.by_rule['ts-typecheck-before-finish']?.delivery.delivered >= 2);

    // --- SILENT MODE ---
    const silent = await runV2PiSession({
      workspace: wsSilent,
      prompts: ['Implement changes in build mode'],
      responses: makeSteps(false),
      env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent' },
      flags: { 'modulator-stack': 'typescript-node' },
    });

    // Zero prompt mutations in silent mode
    assert.equal(
      JSON.stringify(silent.contexts[0]).includes('git clean on main'),
      false,
      'silent mode must not inject start prompt text',
    );
    // Zero appended texts on all tool results
    assert.ok(
      silent.toolResults.every((r) => r.appendedTexts.length === 0),
      'silent mode must append 0 tool notes',
    );
    // Oversized output NOT offloaded/mutated
    assert.equal(silent.toolResults[2].details.storedArtifactPath, undefined);
    // Finish NOT refused in silent mode (completes on first attempt!)
    assert.equal(silent.toolResults[4].toolName, 'modulator_complete_build');
    assert.deepEqual(silent.uiNotices.filter((n) => /Incomplete verification/.test(n.message)), []);
    assert.equal(silent.toolResults[4].details.unresolvedChecks, undefined);
    assert.equal(silent.toolResults[4].isError, false, 'silent mode must never refuse finish');

    // Proposed actions WERE recorded to local JSONL store with 0 injected bytes
    assert.ok(silent.records.length >= 3, 'silent mode must record proposed interventions');
    assert.ok(silent.records.every((r) => r.mode === 'silent'));
    assert.ok(silent.records.every((r) => r.delivery.injected_bytes === 0));
    assert.ok(silent.records.some((r) => r.opportunity.rule_id === 'edit-mismatch' && r.delivery.status === 'proposed'));
    assert.ok(silent.records.some((r) => r.opportunity.rule_id === 'offload-large-output' && r.delivery.status === 'proposed'));
    assert.ok(silent.records.some((r) => r.opportunity.rule_id === 'ts-typecheck-before-finish' && r.delivery.status === 'proposed'));

    // --- OFF MODE (MODULATOR_MODE=off) ---
    const off = await runV2PiSession({
      workspace: wsOff,
      prompts: ['/modulator status', 'Implement changes while off', '/modulator silent', '/modulator active', '/modulator off'],
      responses: [
        // 1. Failing edit -> NO excerpt appended when off
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: 'NO_SUCH_ANCHOR', newText: 'nope' }] })],
            { stopReason: 'toolUse' },
          ),
        // 2. Oversized failing bash output -> NOT offloaded when off
        () =>
          piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: largeOutputCmd })], { stopReason: 'toolUse' }),
        // 3. Edit TypeScript file -> NO reminder when off
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('edit', { path: 'src/app.ts', edits: [{ oldText: 'return a + b;', newText: 'return a + b + 0;' }] })],
            { stopReason: 'toolUse' },
          ),
        // 4. Plain finish -> NO refusal when off
        () => piAi.fauxAssistantMessage('Done while off.'),
      ],
      env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'off' },
      flags: { 'modulator-stack': 'typescript-node' },
    });

    assert.equal(off.uiStatus.get('modulator'), 'modulator: off');
    assert.ok(!off.activeTools.includes('modulator_complete_build'), 'off mode must not expose modulator contract tools');
    assert.ok(off.toolResults.every((r) => r.appendedTexts.length === 0));
    assert.equal(off.toolResults[1].details.storedArtifactPath, undefined);
    // Notice: toggling /modulator silent -> /modulator active -> /modulator off emits start events after the off turn;
    // verify zero edit-mismatch / offload / ts-typecheck records fired during the off turn!
    assert.equal(off.records.filter((r) => r.opportunity.rule_id === 'edit-mismatch').length, 0);
    assert.equal(off.records.filter((r) => r.opportunity.rule_id === 'offload-large-output').length, 0);
    assert.equal(off.records.filter((r) => r.opportunity.rule_id === 'ts-typecheck-before-finish').length, 0);
    assert.ok(off.uiNotices.some((n) => n.message.includes('mode set to silent')));
    assert.ok(off.uiNotices.some((n) => n.message.includes('mode set to active')));
    assert.ok(off.uiNotices.some((n) => n.message.includes('mode set to off')));
  } finally {
    wsActive.cleanup();
    wsSilent.cleanup();
    wsOff.cleanup();
  }
});

const callTools = (...calls) => () =>
  piAi.fauxAssistantMessage(calls.map(([tool, args]) => piAi.fauxToolCall(tool, args)), { stopReason: 'toolUse' });
const finishReply = () => piAi.fauxAssistantMessage('Done.');

test('v2 E2E: build session is told about a truncated JSON write until that file is rewritten, while chat stays dormant', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // Longer than the captured excerpt: the whole file decides whether it parses.
  const complete = JSON.stringify({ rows: Array.from({ length: 200 }, (_, id) => ({ id })) }, null, 2);
  const chatRun = await runV2PiSession({
    workspace: ws,
    prompts: ['Write the data file'],
    responses: [callTools(['write', { path: 'data.json', content: '{"a": [1, 2,' }]), finishReply],
    env: { MODULATOR_ROLE: 'chat' },
  });
  assert.deepEqual(chatRun.toolResults[0].reminders, []);
  assert.deepEqual(chatRun.records, []);

  const session = responses => runV2PiSession({
    workspace: ws,
    prompts: ['Write the data file'],
    responses,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
  });
  const response = run => run.records.findLast(r => r.opportunity.rule_id === 'recover-truncated-write')?.response.status;

  const unrelated = await session([
    callTools(['write', { path: 'data.json', content: '{"a": [1, 2,' }]),
    callTools(['write', { path: 'other.json', content: '{}' }]),
    finishReply,
  ]);
  assert.deepEqual(unrelated.toolResults.map(r => r.appendedTexts), [[], []]);
  assert.deepEqual(unrelated.toolResults.map(r => r.reminders), [
    ['[Modulator] data.json appears truncated or syntactically incomplete (Unexpected end of JSON input). Rewrite the complete file cleanly.'],
    [],
  ]);
  assert.equal(response(unrelated), 'unknown', 'writing another file does not follow the message');

  const file = join(ws.dir, 'data.json');
  const corrected = await session([
    callTools(['write', { path: file, content: complete.slice(0, -20) }]),
    callTools(['write', { path: 'other.json', content: '{}' }]),
    callTools(['write', { path: file, content: complete }]),
    finishReply,
  ]);
  assert.deepEqual(corrected.toolResults.map(r => r.appendedTexts.length), [0, 0, 0]);
  assert.deepEqual(corrected.toolResults.map(r => r.reminders.length), [1, 0, 0]);
  assert.equal(response(corrected), 'within_window');
});

// node --test --test-name-pattern='consecutive truncated' test/v2-e2e.test.mjs
test('v2 E2E: consecutive truncated Python writes each warn about the affected file', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Write both modules'],
    responses: [
      callTools(['write', { path: 'first.py', content: 'if x ' }]),
      callTools(['write', { path: 'second.py', content: 'while n ' }]),
      finishReply,
    ],
  });
  assert.match(run.toolResults[0].reminders.join('\n'), /first\.py appears truncated/);
  assert.match(run.toolResults[1].reminders.join('\n'), /second\.py appears truncated/);
});

test('v2 E2E: a cut-off source write is reported until an edit completes the file', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const start = 'export function render() {\n  const apiToken = 1;\n';
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Write the module'],
    responses: [
      callTools(['write', { path: 'src/whole.mjs', content: `${start}}\n` }]),
      callTools(['write', { path: 'src/render.mjs', content: start }]),
      callTools(['edit', { path: 'src/render.mjs', edits: [{ oldText: 'apiToken = 1;\n', newText: 'apiToken = 1;\n}\n' }] }]),
      finishReply,
    ],
  });
  assert.deepEqual(run.toolResults.map(r => r.appendedTexts), [[], [], []]);
  assert.deepEqual(run.toolResults.map(r => r.reminders), [
    [],
    ['[Modulator] src/render.mjs appears truncated or syntactically incomplete (the file ends before the "{" on line 1 is closed). If it was cut off, keep the existing text and add only the rest.'],
    [],
  ]);
  assert.equal(run.records.findLast(r => r.opportunity.rule_id === 'recover-truncated-write').response.status, 'within_window');
});

test('v2 E2E: complete or uncheckable JSON writes get no message and leave other expectations open', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const writes = {
    'tsconfig.json': '{\n  // Keep "strict": see https://example.com/a,\n  "include": ["src/*"], /* tests, too */\n  "files": [],\n}\n',
    'bom.json': '\uFEFF{"a": 1}\n',
    'valid.json': '{"a": 1}\n',
    // Over the 1 MiB read limit in bytes, but small enough in characters to avoid compaction.
    'large.json': `["${'€'.repeat(350_000)}`,
  };
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Update the config files'],
    responses: [
      callTools(
        ['edit', { path: 'src/routes.mjs', edits: [{ oldText: 'NO_SUCH_ANCHOR', newText: 'nope' }] }],
        ...Object.entries(writes).map(([path, content]) => ['write', { path, content }]),
      ),
      callTools(['edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/ready'," }] }]),
      finishReply,
    ],
  });
  const results = run.toolResults.filter(r => r.toolName === 'write');
  assert.equal(results.length, Object.keys(writes).length);
  for (const result of results) {
    assert.equal(result.isError, false, result.firstText);
    assert.deepEqual(result.appendedTexts, [], result.firstText);
  }
  assert.equal(run.records.find(r => r.opportunity.rule_id === 'edit-mismatch').response.status, 'within_window');
});

// node --test --test-name-pattern='failed edit late in a long file' test/v2-e2e.test.mjs
test('v2 E2E: a failed edit late in a long file shows the lines it was aimed at', async t => {
  const lines = Array.from({ length: 2000 }, (_, i) => `const setting${i} = load(${i});`);
  lines.splice(1800, 0, 'export function refreshCache(state) {', '  return state.entries.get(state.key);', '}');
  const edit = (oldText) => callTools(['edit', { path: 'src/long.mjs', edits: [{ oldText, newText: 'removed();' }] }]);
  const run = async (mode) => {
    const ws = makeTempGitRepo({ 'src/long.mjs': lines.join('\n') });
    t.after(ws.cleanup);
    return runV2PiSession({
      workspace: ws,
      prompts: ['Remove refreshCache'],
      responses: [
        edit('export function refreshCache(state) {\n  return state.entries.get(key);\n}'),
        edit(lines.slice(1800, 1803).join('\n')),
        finishReply,
      ],
      env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: mode }, flags: { 'modulator-no-review': true },
    });
  };

  const active = await run('active');
  assert.deepEqual(active.toolResults[0].appendedTexts, []);
  const note = active.toolResults[0].reminders.join('\n').replace(/^\[Modulator\] /, '').replace(/^> /gm, '');
  assert.match(note, /\n1802:   return state\.entries\.get\(state\.key\);\n/);
  assert.doesNotMatch(note, /setting0 /);
  const record = active.records.find(r => r.opportunity.rule_id === 'edit-mismatch');
  assert.equal(record.delivery.injected_bytes, Buffer.byteLength(note));
  assert.equal(record.response.status, 'within_window');

  const silent = await run('silent');
  assert.deepEqual(silent.toolResults[0].appendedTexts, []);
  assert.deepEqual(silent.toolResults[0].reminders, []);
  assert.equal(silent.records.find(r => r.opportunity.rule_id === 'edit-mismatch').delivery.injected_bytes, 0);
});

test('v2 E2E: a truncated JSON file with comments is reported where it ends, not at its first comment', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Update tsconfig.json'],
    responses: [
      callTools(['write', { path: 'tsconfig.json', content: '{\n  // Strict\n  "include": ["src/*"' }]),
      finishReply,
    ],
  });
  assert.deepEqual(run.toolResults[0].appendedTexts, []);
  assert.match(run.toolResults[0].reminders.join('\n'), /tsconfig\.json appears truncated .*(?:end of JSON|after array element)/);
});

// node --test --test-name-pattern='intake authors' test/v2-e2e.test.mjs
test('intake authors probes with the first user prompt before Pi records it', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const task = 'Add a setup note to the README.';
  const authors = [];
  const build = [
    callTools(['write', { path: 'README.md', content: 'Setup' }]),
    callTools(['modulator_complete_build', { summary: 'Added setup note' }]),
  ];
  const run = await runV2PiSession({
    workspace, provider: 'fixture', modelId: 'builder',
    config: { role: 'build' },
    extensionOptions: { preset: 'quiet', specVerifier: 'intake' },
    env: { PI_MODULATOR_AB_STAGE: 'build' },
    prompts: [task],
    responses: Array(3).fill(ctx => {
      const prompt = messageText(ctx.messages.find(message => message.role === 'user'));
      if (prompt.includes('<task>')) {
        authors.push(prompt);
        return piAi.fauxAssistantMessage('{"obligations":[]}');
      }
      return build.shift()(ctx);
    }),
  });
  assert.equal(run.toolResults.at(-1).details.ok, true);
  assert.equal(authors.length, 1);
  assert.equal(authors[0].split(task).length, 2);
});

// node --test --test-name-pattern='quiet preset follows' test/v2-e2e.test.mjs
test('the quiet preset follows Pi role switches without starting a review or sending build reminders', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  let reviews = 0;
  const run = await runV2PiSession({
    workspace,
    prompts: ['/modulator build', 'Update README', '/modulator chat', '/skill:modulator-build Update README again',
      '/modulator review', 'Review the edits'],
    responses: [...['First', 'Second'].flatMap(content => [
      callTools(['write', { path: 'README.md', content }]),
      callTools(['modulator_complete_build', { summary: 'Updated README' }]),
    ]), () => piAi.fauxAssistantMessage('Reviewed.')],
    extensionOptions: {
      preset: 'quiet',
      reviewRunner() {
        reviews++;
        return { verdict: 'pass', findings: [] };
      },
      modelProfiles: ['build', 'review'].map(role => ({
        target: { host: 'pi', model: 'openrouter/deepseek/deepseek-v3.2', role, provider: 'example', revision: 'one', reasoning: 'low' },
        interventions: [{ id: role, version: '1', formulation: 'short', when: { event: 'start' },
          tell: 'Check the change.', limit: { per_session: 1 } }],
      })),
    },
  });
  const finishes = run.toolResults.filter(r => r.toolName === 'modulator_complete_build');
  assert.deepEqual(finishes.map(r => r.details.ok), [true, true]);
  assert.equal(reviews, 0);
  const delivered = run.records.filter(r => r.delivery.status === 'delivered').map(r => r.opportunity.rule_id);
  assert.ok(!delivered.some(id => id.startsWith('profile-build-')), delivered.join());
  assert.ok(delivered.some(id => id.startsWith('profile-review-')), delivered.join());
  assert.deepEqual(run.records.filter(r => r.opportunity.rule_id === 'environment-facts' && r.delivery.status === 'delivered')
    .map(r => r.role), ['review']);
});

// node --test --test-name-pattern='quiet study keeps' test/v2-e2e.test.mjs
test('a quiet study keeps the first build patch across a stack reload without calling review', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  let reviews = 0;
  const run = await runV2PiSession({
    workspace,
    config: { role: 'build' },
    env: { PI_MODULATOR_AB_STAGE: 'build' },
    prompts: ['Update README', '/modulator stack elixir', 'Update README again'],
    responses: ['First', 'Second'].flatMap(content => [
      callTools(['write', { path: 'README.md', content }]),
      callTools(['modulator_complete_build', { summary: 'Updated README' }]),
    ]),
    extensionOptions: {
      preset: 'quiet',
      reviewRunner() {
        reviews += 1;
        return { verdict: 'pass', findings: [] };
      },
    },
  });
  assert.equal(run.toolResults[1].details.ok, true);
  assert.equal(run.toolResults[3].details.ok, true);
  assert.equal(reviews, 0);
  const patch = readFileSync(join(workspace.stateDir, 'f0.patch'), 'utf8');
  assert.match(patch, /^\+First$/m);
  assert.doesNotMatch(patch, /^\+Second$/m);
});

// node --test --test-name-pattern='stack reload preserves the follow-up' test/v2-e2e.test.mjs
test('a Pi stack reload preserves the follow-up review deadline', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const requests = [];
  await runV2PiSession({
    workspace, env: { MODULATOR_ROLE: 'build' },
    prompts: ['Update README', '/modulator stack elixir', 'Update README again'],
    responses: ['First', 'Second'].flatMap(content => [
      callTools(['write', { path: 'README.md', content }]),
      callTools(['modulator_complete_build', { summary: 'Updated README' }]),
    ]),
    extensionOptions: {
      reviewRunner({ followUp, maxElapsedMs }) {
        requests.push({ followUp, maxElapsedMs });
        return { verdict: 'pass', findings: [] };
      },
    },
  });
  assert.deepEqual(requests, [
    { followUp: false, maxElapsedMs: null },
    { followUp: true, maxElapsedMs: null },
  ]);
});

test('v2 E2E: isolated worktree Review runs outside builder checkout, returns findings for repair, and cleans up', async () => {
  const ws = makeTempGitRepo();
  // The reviewer reads the diff and then submits, so its usage spans two requests. It also leaves a file in
  // its folder, which the builder's checkout must not get. There is no `pi` on the PATH.
  const audit = (verdict) => (ctx, request) => {
    if (request.first) {
      writeFileSync(join(request.cwd, 'REVIEW_WORKTREE_PROBE.tmp'), 'probe from reviewer\n', 'utf8');
      return toolCall('modulator_review_diff', {});
    }
    const findings = verdict === 'needs-fix'
      ? [{ id: 'F1', severity: 'HIGH', file: 'src/routes.mjs', line: 3, actionable: true, title: 'Missing /metrics route guard',
          evidence: 'GET /metrics without a token returned 200', explanation: 'Anyone can read the metrics', correction: 'Check the token first' }]
      : [];
    return toolCall('modulator_complete_review', { verdict, findings, summary: 'Isolated worktree audit complete.' });
  };
  const PATH = pathWithoutPi();
  const reviewers = scriptReviewers({ reviews: [audit('needs-fix'), audit('pass')] });

  try {
    // Run 1: Isolated review returns `needs-fix` -> builder enters repair-1 with findings, then repairs & completes
    const needsFixRun = await runV2PiSession({
      workspace: ws, reviewers,
      thinkingLevel: 'high',
      prompts: ['Update routes and finish build'],
      responses: [
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/health',\n  '/metrics'," }] })],
            { stopReason: 'toolUse' },
          ),
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('modulator_complete_build', { summary: 'Added /metrics route', tests_run: [] })],
            { stopReason: 'toolUse' },
          ),
        // Builder repairs based on isolated review findings and resubmits
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/metrics',", newText: "'/metrics', // guarded" }] })],
            { stopReason: 'toolUse' },
          ),
        () =>
          piAi.fauxAssistantMessage(
            [piAi.fauxToolCall('modulator_complete_build', {
              summary: 'Added /metrics route guard per review', tests_run: [], notes: 'The reviewer requested an auth check.',
            })],
            { stopReason: 'toolUse' },
          ),
      ],
      env: { MODULATOR_ROLE: 'build', PATH, PI_MODULATOR_AB_STAGE: 'build' },
      config: { capture_events: 'on', disabled_rules: ['review-live-probe'] },
    });

    const observations = readFileSync(join(ws.stateDir, 'ab-build.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const reviews = observations.filter(row => row.type === 'review');
    assert.deepEqual(reviews.map(r => [r.usage.spend_usd, r.findings]), [[0.002, 1], [0.002, 0]], 'both requests of each review are charged');
    assert.ok(Number.isFinite(Date.parse(reviews[0].at)));
    const finishes = observations.filter(row => row.type === 'finish');
    assert.deepEqual(finishes.map(row => row.accepted), [false, true]);
    assert.deepEqual(finishes.map(row => row.repair_after), [reviews[0].reviewer_session_id, null]);
    assert.equal(finishes[1].skip_reason, null);
    const firstComplete = needsFixRun.toolResults[1];
    assert.equal(firstComplete.toolName, 'modulator_complete_build');
    const progress = needsFixRun.events.filter(event => event.type === 'tool_execution_update' && event.toolName === 'modulator_complete_build');
    assert.deepEqual(progress.map(event => event.partialResult.details.reviewReplies), [1, 2, 1, 2], 'each reply of the reviewer is reported while the build waits');
    assert.equal(firstComplete.isError, true, 'needs-fix isolated review must return findings to builder');
    assert.ok(firstComplete.firstText.includes('Missing /metrics route guard'));
    const details = ['GET /metrics without a token returned 200', 'Anyone can read the metrics', 'Check the token first'];
    for (const detail of details) assert.ok(firstComplete.firstText.includes(detail), `the builder gets: ${detail}`);
    // Records, captured events and study logs keep the finding without these details.
    const stored = readdirSync(ws.stateDir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n');
    assert.match(stored, /Missing \/metrics route guard/);
    for (const detail of details) assert.ok(!stored.includes(detail), `not stored: ${detail}`);
    assert.equal(firstComplete.details.enteredRepairPhase, 'repair-1');
    assert.equal(firstComplete.details.reviewResult.verdict, 'needs-fix');

    // Verify builder checkout was NEVER mutated by reviewer's probe file!
    assert.equal(
      existsSync(join(ws.dir, 'REVIEW_WORKTREE_PROBE.tmp')),
      false,
      'isolated review probe file must NEVER leak into builder checkout',
    );

    assert.equal(reviewers.reviews().length, 2, 'isolated review runs on initial build and repair (pass limit=2)');
    const [review, second] = reviewers.requests;
    assert.notEqual(review.cwd, ws.dir, 'review must execute outside builder checkout');
    assert.deepEqual(review.tools, [...REVIEW_TOOLS].sort());
    assert.deepEqual([review.model, review.thinking], ['openrouter/deepseek/deepseek-v3.2', 'high'],
      'the review uses the model and thinking level of the build');
    // The reviewer starts without the builder's conversation, and reads the change from its copy.
    assert.deepEqual(review.messages.filter(m => m.role === 'assistant' || m.role === 'toolResult'), []);
    assert.match(review.prompt, /^Review the changes in this isolated workspace/);
    assert.ok(review.prompt.includes(REVIEW_AUDIT_GUIDE), 'Pi isolated review prompt must include REVIEW_AUDIT_GUIDE');
    assert.match(review.prompt, /just below, at, and just above .*reported value and the actual decision/);
    assert.doesNotMatch(review.prompt, /This is a follow-up review/);
    assert.match(review.prompt, /Added \/metrics route/);
    const followUp = reviewers.reviews()[1];
    assert.match(followUp.prompt, /Update routes and finish build/);
    assert.doesNotMatch(followUp.prompt, /route guard per review|reviewer requested an auth check/);
    assert.match(followUp.prompt, /independent follow-up audit after a repair round/);
    assert.doesNotMatch(followUp.prompt, /\[src\/routes\.mjs:3\] Missing \/metrics route guard/,
      'fresh independent follow-up audit must withhold prior review conclusions');
    assert.ok(followUp.prompt.includes(REVIEW_AUDIT_GUIDE), 'fresh follow-up audit runs full REVIEW_AUDIT_GUIDE');
    assert.match(followUp.prompt, /exact file, line, and evidence/);
    assert.match(JSON.stringify(second.messages.at(-1)), /\+ {2}'\/metrics',/);
    // Nothing of the review enters the builder's conversation, and the builder keeps its model and level.
    const builder = JSON.stringify(needsFixRun.session.messages);
    assert.doesNotMatch(builder, /Review the changes in this isolated workspace|modulator_review_diff/);
    assert.deepEqual([needsFixRun.session.model.id, needsFixRun.session.thinkingLevel], ['deepseek/deepseek-v3.2', 'high']);
    // Isolated worktree must have been cleaned up after review finished!
    assert.equal(existsSync(review.cwd), false, 'isolated worktree must be cleaned up after review');

    // Both extensions ran in this process. The builder's role, tools, records and status are as before.
    const [, beforeReview, afterReview] = needsFixRun.contexts;
    assert.deepEqual(offeredTools(afterReview), offeredTools(beforeReview));
    assert.ok(needsFixRun.activeTools.includes('modulator_complete_build'));
    assert.deepEqual(needsFixRun.activeTools.filter(name => /review/.test(name)), []);
    assert.match(needsFixRun.uiStatus.get('modulator'), /^modulator: build/);
    const own = needsFixRun.records.filter(r => r.session_id === needsFixRun.session.sessionId);
    assert.deepEqual([...new Set(own.map(r => r.role))], ['build']);
    const reviewRecords = own.filter(r => r.opportunity.rule_id === 'fresh-self-review');
    assert.deepEqual(reviewRecords.map(r => r.delivery.status), ['delivered', 'delivered']);
    const { delivery, cost } = reviewRecords[1];
    assert.ok(delivery.proposed_bytes > 0);
    assert.deepEqual([delivery.injected_bytes, cost.direct.injected_bytes], [0, 0]);
    assert.ok(needsFixRun.records.every(r => r.session_id === needsFixRun.session.sessionId || r.role === 'review'));

    // Second completion accepted cleanly after follow-up review passes
    const secondComplete = needsFixRun.toolResults[3];
    assert.equal(secondComplete.toolName, 'modulator_complete_build');
    assert.equal(secondComplete.isError, false);
    assert.equal(secondComplete.details.reviewResult.verdict, 'pass');
    assert.equal(secondComplete.details.reviewSkipReason, null);
    assert.equal(needsFixRun.uiNotices.filter(n => /did not get a self-review/.test(n.message)).length, 0,
      'repaired changes received the second review pass');

    // Run 2: Fresh workspace where isolated review returns `pass` -> immediate acceptance on first completion,
    // second pass runs after stack reload, and third change hits the 2-pass session limit!
    const wsPass = makeTempGitRepo();
    try {
      const passing = scriptReviewers({ reviews: [audit('pass'), audit('pass')] });
      const passRun = await runV2PiSession({
        workspace: wsPass, reviewers: passing,
        prompts: ['Update routes cleanly', '/modulator stack elixir', 'Make another small edit', 'Make a third edit'],
        responses: [
          () =>
            piAi.fauxAssistantMessage(
              [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/health',\n  '/status'," }] })],
              { stopReason: 'toolUse' },
            ),
          () =>
            piAi.fauxAssistantMessage(
              [piAi.fauxToolCall('modulator_complete_build', { summary: 'Added /status route', tests_run: [] })],
              { stopReason: 'toolUse' },
            ),
          () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', {
            path: 'README.md', content: 'Second change after a stack reload',
          })], { stopReason: 'toolUse' }),
          () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', {
            summary: 'Updated README',
          })], { stopReason: 'toolUse' }),
          () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', {
            path: 'README.md', content: 'Third change hits the 2-pass limit',
          })], { stopReason: 'toolUse' }),
          () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', {
            summary: 'Updated README again',
          })], { stopReason: 'toolUse' }),
        ],
        env: { MODULATOR_ROLE: 'build', PATH },
      });

      const comp = passRun.toolResults[1];
      assert.equal(comp.toolName, 'modulator_complete_build');
      assert.equal(comp.isError, false, 'passing isolated review must accept build completion');
      assert.equal(comp.details.reviewResult.verdict, 'pass');
      assert.equal(passRun.toolResults[3].details.ok, true);
      assert.equal(passRun.toolResults[3].details.reviewResult.verdict, 'pass');
      assert.equal(passRun.toolResults[5].details.ok, true);
      assert.equal(passRun.uiNotices.filter(n => /did not get a self-review/.test(n.message)).length, 1,
        'a stack reload keeps the used review passes and reports the skip once the 2-pass limit is reached');
      assert.ok(passing.reviews()[1].prompt.includes(REVIEW_AUDIT_GUIDE),
        'an unrelated change after a pass still gets a full audit despite the shorter deadline');
      assert.doesNotMatch(passing.reviews()[1].prompt, /builder reported repairs/);
      assert.match(passing.reviews()[1].prompt, /Updated README/);
      assert.equal(passing.reviews().length, 2,
        'a build session runs up to two automatic reviews, including across a stack reload');
      assert.equal(existsSync(join(wsPass.dir, 'REVIEW_WORKTREE_PROBE.tmp')), false);
    } finally {
      wsPass.cleanup();
    }
  } finally {
    ws.cleanup();
  }
});

// node --test --test-name-pattern='DISABLE_RULES' test/v2-e2e.test.mjs
test('v2 E2E: disabled rules of the user config add to the project\'s in Pi, and explain names the source', async t => {
  const run = async disabled => {
    const ws = makeTempGitRepo({
      '.modulator/config.json': JSON.stringify({
        schema_version: 'pathguided-modulator-config/v2', disabled_rules: ['edit-mismatch'],
      }),
    });
    t.after(ws.cleanup);
    const { toolResults, uiNotices } = await runV2PiSession({
      workspace: ws,
      prompts: ['Read a missing file', '/modulator explain'],
      responses: [
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/route.mjs' })], { stopReason: 'toolUse' }),
        () => piAi.fauxAssistantMessage([piAi.fauxText('Done')]),
      ],
      config: { disabled_rules: disabled },
    });
    return {
      guided: toolResults[0].reminders.length > 0,
      explain: uiNotices.map(n => n.message).find(m => m.includes('Disabled Rules')),
    };
  };
  const fromConfig = /edit-mismatch .*explicitly disabled via \.modulator\/config\.json/;

  const own = await run(['missing-path', 'no-such-rule', 'edit-mismatch']);
  assert.equal(own.guided, false);
  assert.match(own.explain, /missing-path .*explicitly disabled via .*user-config\.json/);
  assert.match(own.explain, /no-such-rule .*not defined in loaded packs/);
  assert.match(own.explain, fromConfig);
});

// node --test --test-name-pattern='review limit of zero' test/v2-e2e.test.mjs
test('v2 E2E: a configured review limit of zero turns reviews off without a skip notice', async t => {
  const ws = makeTempGitRepo({
    '.modulator/config.json': JSON.stringify({
      schema_version: 'pathguided-modulator-config/v2', budgets: { retries: { max_review_passes_per_session: 0 } },
    }),
  });
  t.after(ws.cleanup);
  const call = (name, input) => () => piAi.fauxAssistantMessage([piAi.fauxToolCall(name, input)], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws,
    prompts: ['Update the README'],
    responses: [
      call('write', { path: 'README.md', content: 'Changed\n' }),
      call('modulator_complete_build', { summary: 'Updated README', tests_run: [] }),
    ],
    env: { MODULATOR_ROLE: 'build' },
  });
  assert.equal(run.toolResults[1].details.ok, true, run.toolResults[1].firstText);
  assert.equal(run.toolResults[1].details.reviewSkipReason, null);
  assert.deepEqual(run.toolResults[1].details.unresolvedChecks, []);
  assert.equal(run.toolResults[1].firstText, 'Build completion accepted.');
  assert.deepEqual(run.uiNotices.filter(n => /self-review|verification/.test(n.message)), []);
});

test('v2 E2E: modulator_complete_build surfaces skipped self-review in completion tool text when git_diff_incomplete occurs', async t => {
  const ws = makeTempGitRepo({ 'README.md': 'Start\n' });
  t.after(ws.cleanup);
  const subDir = join(ws.dir, 'embedded-repo');
  mkdirSync(subDir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: subDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: subDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: subDir });
  writeFileSync(join(subDir, 'sub.txt'), 'sub\n', 'utf8');
  execFileSync('git', ['add', 'sub.txt'], { cwd: subDir });
  execFileSync('git', ['commit', '-qm', 'sub'], { cwd: subDir });
  execFileSync('git', ['add', 'embedded-repo'], { cwd: ws.dir });

  const call = (name, input) => () => piAi.fauxAssistantMessage([piAi.fauxToolCall(name, input)], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws,
    prompts: ['Update the README'],
    responses: [
      call('write', { path: 'README.md', content: 'Changed\n' }),
      call('modulator_complete_build', { summary: 'Updated README', tests_run: [] }),
    ],
    env: { MODULATOR_ROLE: 'build' },
  });
  assert.equal(run.toolResults[1].details.ok, true, run.toolResults[1].firstText);
  assert.match(run.toolResults[1].details.reviewSkipReason, /Git could not provide a complete diff of the changes/);
  assert.match(run.toolResults[1].firstText, /The current changes did not get a self-review: Git could not provide a complete diff of the changes \(embedded-repo is not a regular checkout file\)\./);
});

test('v2 CLI integration: explain, trust approve/check/list/revoke, replay, scorecard, records data-flow/export/prune', async () => {
  const teamPack = makeSignedTeamPack({
    packId: 'cli-team-pack',
    version: '1.0.0',
    rules: [
      {
        id: 'cli-team-note',
        pack: 'team',
        when: { event: 'tool_result', role: 'build', tool: ['edit'], detector: 'edit_applied' },
        do: { tell: 'CLI team rule applied.' },
      },
    ],
  });

  const ws = makeTempGitRepo({
    '.modulator/config.json': JSON.stringify(
      {
        schema_version: 'pathguided-modulator-config/v2',
        stacks: ['typescript-node'],
      },
      null,
      2,
    ),
    '.modulator/pack.json': JSON.stringify(teamPack, null, 2),
  });

  try {
    const baseArgs = ['--repo', ws.dir, '--state-dir', ws.stateDir];

    // 1. trust check before approval -> exit 1 (unapproved)
    const checkBefore = runCliProcess(['trust', 'check', ...baseArgs, '--json']);
    assert.equal(checkBefore.code, 1);
    const checkBeforeJson = JSON.parse(checkBefore.stdout);
    assert.equal(checkBeforeJson.ok, false);
    assert.equal(checkBeforeJson.checks[0].status, 'unapproved');

    // 2. explain before approval -> shows unapproved team pack skipped + model filtering for frontier model
    const explainUnapproved = runCliProcess([
      'explain',
      ...baseArgs,
      '--model',
      'anthropic/claude-opus-4-6',
      '--json',
    ]);
    assert.equal(explainUnapproved.code, 0);
    const explainJson1 = JSON.parse(explainUnapproved.stdout);
    assert.ok(explainJson1.warnings.some((w) => w.status === 'unapproved'));
    assert.ok(
      explainJson1.explain.grouped.disabled.some(
        (r) => r.rule_id === 'use-edit-tools' && r.disabled_by === 'model_condition',
      ),
      'frontier model should disable workhorse-only rules via model condition',
    );

    // 3. trust approve -> exit 0
    const approveRes = runCliProcess(['trust', 'approve', ...baseArgs, '--json']);
    assert.equal(approveRes.code, 0, approveRes.stderr);
    const approveJson = JSON.parse(approveRes.stdout);
    assert.equal(approveJson.ok, true);
    assert.equal(approveJson.approved[0].entry.digest, teamPack.digest);

    // 4. trust list & trust check -> exit 0
    const listRes = runCliProcess(['trust', 'list', ...baseArgs, '--json']);
    assert.equal(listRes.code, 0);
    assert.equal(JSON.parse(listRes.stdout).entries.length, 1);

    const checkAfter = runCliProcess(['trust', 'check', ...baseArgs, '--json']);
    assert.equal(checkAfter.code, 0);
    assert.equal(JSON.parse(checkAfter.stdout).ok, true);

    // 5. explain after approval -> team rule active!
    const explainApproved = runCliProcess(['explain', ...baseArgs, '--json']);
    assert.equal(explainApproved.code, 0);
    const explainJson2 = JSON.parse(explainApproved.stdout);
    assert.ok(
      explainJson2.explain.grouped.active.some(
        (r) => r.rule_id === 'cli-team-note' && r.pack_id === 'cli-team-pack',
      ),
    );

    // 6. trust revoke -> exit 0, subsequent check -> exit 1 (revoked)
    const revokeRes = runCliProcess(['trust', 'revoke', 'cli-team-pack', ...baseArgs, '--json']);
    assert.equal(revokeRes.code, 0);
    const checkRevoked = runCliProcess(['trust', 'check', ...baseArgs, '--json']);
    assert.equal(checkRevoked.code, 1);
    assert.equal(JSON.parse(checkRevoked.stdout).checks[0].status, 'revoked');

    // 7. replay PG17 report through real v2 engine with --run vanilla-1, --verify-determinism + --out + --scorecard
    const replayRecordsPath = join(ws.outer, 'replayed-records.jsonl');
    const replayRes = runCliProcess([
      'replay',
      PG17_REPORT,
      '--run',
      'vanilla-1',
      '--state-dir',
      ws.stateDir,
      '--verify-determinism',
      '--scorecard',
      '--out',
      replayRecordsPath,
      '--json',
    ]);
    assert.equal(replayRes.code, 0, replayRes.stderr);
    const replayJson = JSON.parse(replayRes.stdout);
    assert.equal(replayJson.ok, true);
    assert.equal(replayJson.source_format, 'pg17-report');
    assert.equal(replayJson.runs.length, 1);
    assert.equal(replayJson.runs[0].label, 'vanilla-1');
    assert.equal(replayJson.runs[0].deterministic, true);
    assert.ok(replayJson.runs[0].event_count > 10);
    assert.ok(existsSync(replayRecordsPath));

    // Also verify --run by arm name (`vanilla`) matches cleanly
    const replayByArm = runCliProcess([
      'replay',
      PG17_REPORT,
      '--run',
      'vanilla',
      '--state-dir',
      ws.stateDir,
      '--json',
    ]);
    assert.equal(replayByArm.code, 0, replayByArm.stderr);
    assert.equal(JSON.parse(replayByArm.stdout).runs.length, 1);

    // 8. scorecard on the replayed records JSONL (text + markdown + json)
    const scJsonRes = runCliProcess(['scorecard', replayRecordsPath, '--json']);
    assert.equal(scJsonRes.code, 0, scJsonRes.stderr);
    const sc = JSON.parse(scJsonRes.stdout);
    assert.ok(sc.overall.opportunities >= 1);
    assert.equal(sc.overall.injected_bytes.total, 0, 'offline replay records must have 0 injected bytes');

    const scMdRes = runCliProcess(['scorecard', replayRecordsPath, '--markdown']);
    assert.equal(scMdRes.code, 0);
    assert.ok(scMdRes.stdout.includes('# Rule Measurement Scorecard'));

    // 9. records data-flow
    const dfRes = runCliProcess(['records', 'data-flow', ...baseArgs, '--provider', 'openrouter', '--json']);
    assert.equal(dfRes.code, 0);
    const df = JSON.parse(dfRes.stdout);
    assert.equal(df.local_storage.outside_repo_checkout, true);
    assert.equal(df.local_storage.network_telemetry, false);
    assert.equal(df.model_provider_inference.distinct_from_local_storage, true);
    assert.equal(df.redaction_and_replay.sets_trace_redacted, true);
    assert.equal(df.redaction_and_replay.sets_trace_replayable_false, true);

    // 10. Write real records into local store, test records export (fail without --opt-in, succeed with --opt-in) and prune
    const store = createRecordStore({ stateDir: ws.stateDir, repoPath: ws.dir });
    const replayedRecords = readFileSync(replayRecordsPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    for (const r of replayedRecords.slice(0, 3)) {
      store.write(r);
    }

    const exportFail = runCliProcess(['records', 'export', ...baseArgs]);
    assert.equal(exportFail.code, 1, 'records export must fail closed without --opt-in');

    const exportOutPath = join(ws.outer, 'exported-redacted.jsonl');
    const exportOk = runCliProcess([
      'records',
      'export',
      ...baseArgs,
      '--opt-in',
      '--out',
      exportOutPath,
      '--json',
    ]);
    assert.equal(exportOk.code, 0, exportOk.stderr);
    const expJson = JSON.parse(exportOk.stdout);
    assert.equal(expJson.manifest.redacted, true);
    assert.equal(expJson.manifest.replayable, false);
    assert.ok(existsSync(exportOutPath));
    const exportedLines = readFileSync(exportOutPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(exportedLines.every((r) => r.trace.redacted === true && r.trace.replayable === false));

    const pruneRes = runCliProcess(['records', 'prune', ...baseArgs, '--max-records', '1', '--json']);
    assert.equal(pruneRes.code, 0, pruneRes.stderr);
    const pruneJson = JSON.parse(pruneRes.stdout);
    assert.equal(pruneJson.retained_count, 1);
    assert.ok(pruneJson.removed_count >= 1);
  } finally {
    ws.cleanup();
  }
});

// node --test --test-name-pattern='v2 CLI rejects' test/v2-e2e.test.mjs
test('v2 CLI rejects ambiguous trust, retention and export requests before writing', async t => {
  const ws = makeTempGitRepo({ '.modulator/pack.json': JSON.stringify(makeSignedTeamPack({ rules: [] })) });
  t.after(ws.cleanup);
  const out = join(ws.outer, 'export.jsonl');
  const common = ['--repo', ws.dir, '--state-dir', ws.stateDir, '--json'];
  const store = createRecordStore({ stateDir: ws.stateDir, repoPath: ws.dir });
  const [record] = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/records.valid.json'), 'utf8'));
  store.write(record);
  for (const args of [
    ['trust', 'approve', '--pack-idd', 'missing'],
    ['trust', 'approve', '--pack-id='],
    ['records', 'export', '--opt-in', 'false', '--out', out],
    ['records', 'prune', '--max-records='],
    ['records', 'prune', '--max-age-days', ' '],
    ['records', 'prune', '--max-records', '0', '--session', record.session_id],
  ]) {
    const storage = args[0] === 'records' ? ['--records-dir', store.recordsDir] : ['--trust-store', join(ws.stateDir, 'trust-store.json')];
    assert.equal(await runCli([...args, ...common, ...storage], { stderr() {} }), 2, args.join(' '));
  }
  assert.equal(store.readAll().length, 1);
  assert.equal(existsSync(out), false);
  assert.deepEqual(createTrustStore({ stateDir: ws.stateDir }).list(), []);
  const check = runCliProcess(['trust', 'check', '--pack-id', 'missing', ...common]);
  assert.equal(check.code, 1);
  assert.equal(JSON.parse(check.stdout).ok, false);
  const prune = runCliProcess(['records', 'prune', '--max-records', '0', '--records-dir', join(ws.outer, 'configured'), ...common]);
  assert.equal(prune.code, 0, prune.stderr);
  assert.equal(JSON.parse(prune.stdout).removed_count, 0);
  assert.equal(store.readAll().length, 1);
});

// node --test --test-name-pattern='v2 CLI protects' test/v2-e2e.test.mjs
test('v2 CLI protects replay inputs and refuses missing packs or unrecognized traces', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const input = join(ws.outer, 'events.jsonl');
  const out = join(ws.outer, 'result.jsonl');
  const link = join(ws.outer, 'link.jsonl');
  const transcript = JSON.stringify({
    type: 'message_end',
    message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'ab-report-data' }] },
  });
  writeFileSync(input, transcript);
  symlinkSync(input, link);
  async function replay(path, ...args) {
    let output = '';
    const code = await runCli(['replay', path, '--state-dir', ws.stateDir, '--json', ...args],
      { stdout: s => { output += s; } });
    return { code, result: JSON.parse(output) };
  }
  assert.equal((await replay(input, '--pack', join(ws.dir, 'missing.json'), '--out', out)).code, 1);
  assert.equal((await replay(input, '--stack', 'missing')).code, 1);
  assert.equal((await replay(join(ws.dir, 'README.md'))).code, 1);
  assert.equal(existsSync(out), false);
  for (const path of [input, link, join(ws.stateDir, 'records', 'live.jsonl')]) {
    assert.equal((await replay(input, '--out', path)).code, 1);
  }
  assert.equal(readFileSync(input, 'utf8'), transcript);
  const success = await replay(input, '--out', out);
  assert.equal(success.code, 0);
  assert.equal(success.result.source_format, 'pi-events-jsonl');
  if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o077, 0);
});

// node --test --test-name-pattern='v2 activation' test/v2-e2e.test.mjs
test('v2 activation errors disable completion and failed profile loads keep active guards', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  for (const role of ['build', 'review']) {
    const failed = await runV2PiSession({
      workspace: ws, env: { MODULATOR_ROLE: role }, flags: { 'modulator-stack': 'missing' },
    });
    assert.ok(!failed.activeTools.includes('modulator_complete_' + role));
  }
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['/modulator load ./missing.json', 'Read a missing file'],
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/missing.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  assert.ok(run.records.some(r => r.opportunity.rule_id === 'missing-path' && r.delivery.status === 'delivered'));
  const off = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'off' }, flags: { 'modulator-profile': 'deepseek-official-v2' },
  });
  assert.ok(!off.activeTools.includes('modulator_complete_build'));
});

// node --test --test-name-pattern='matching stack pack' test/v2-e2e.test.mjs
test('Pi loads the matching stack pack without configuration, applies it in build, and can turn it off', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const edit = (from, to) => () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('edit', { path: 'src/app.ts', edits: [{ oldText: from, newText: to }] })], { stopReason: 'toolUse' });
  const finish = () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('modulator_complete_build', { summary: 'Edited app.ts', tests_run: [] })], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws,
    flags: { 'modulator-no-review': true },
    prompts: ['Edit in chat', '/modulator build', 'Edit in build', '/modulator status', '/modulator stack none', '/modulator status',
      '/modulator stack', '/modulator status'],
    responses: [
      edit('return a + b;', 'return b + a;'), () => piAi.fauxAssistantMessage('Done.'),
      edit('return b + a;', 'return a + b + 0;'), finish, finish,
    ],
  });
  const [chatEdit, buildEdit, refused] = run.toolResults;
  assert.deepEqual(chatEdit.appendedTexts, []);
  assert.deepEqual(chatEdit.reminders, []);
  assert.deepEqual(buildEdit.appendedTexts, []);
  assert.ok(buildEdit.reminders.some((text) => text.includes('TypeScript inputs changed')));
  assert.ok(refused.details.ruleIds.includes('ts-typecheck-before-finish'));
  const packs = run.uiNotices.filter(({ message }) => message.startsWith('engine: v2'))
    .map(({ message }) => message.match(/loaded because of ([^\]]+)/)?.[1]);
  assert.deepEqual(packs, ['tsconfig.json', undefined, 'tsconfig.json']);

  const reviewer = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1' }, prompts: ['/modulator status'],
  });
  assert.ok(!reviewer.uiNotices.some(({ message }) => message.includes('pathguided-stack')));
});

// node --test --test-name-pattern='v1 profile mismatch' test/v2-e2e.test.mjs
test('v1 profile mismatch warns once per model change and never for a match, an unset model, off or v2', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const profile = JSON.parse(readFileSync(new URL('../profiles/deepseek-official-v2.profile.json', import.meta.url), 'utf8'));
  profile.match.aliases = ['openrouter/deepseek/deepseek-flash:high'];
  const profilePath = join(ws.stateDir, 'aliased.profile.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  const start = (options = {}) => runV2PiSession({
    workspace: ws,
    provider: 'deepseek',
    modelId: 'deepseek-chat',
    otherModelIds: ['deepseek-flash', 'deepseek-coder'],
    ...options,
    flags: { 'modulator-profile': profilePath, ...options.flags },
  });
  const mismatches = run => run.uiNotices.filter(n => /does not match/.test(n.message));

  const run = await start();
  const select = id => run.session.setModel(run.modelRuntime.getModel('deepseek', id));
  const warned = () => mismatches(run).map(n => /current model ([^,\s]+)/.exec(n.message)[1]);
  assert.deepEqual(warned(), ['deepseek/deepseek-chat']);
  const [{ message, type }] = mismatches(run);
  assert.equal(type, 'warning');
  for (const expected of ['deepseek/deepseek-flash', 'openrouter/deepseek/deepseek-flash']) {
    assert.ok(message.split(/[\s,]+/).some(word => word.replace(/\.$/, '') === expected), message);
  }

  // Role and mode changes rebuild the session for the same model.
  for (const command of ['build', 'off', 'active', 'silent']) await run.session.prompt(`/modulator ${command}`);
  assert.deepEqual(warned(), ['deepseek/deepseek-chat']);
  await select('deepseek-coder');
  assert.deepEqual(warned(), ['deepseek/deepseek-chat', 'deepseek/deepseek-coder']);
  await select('deepseek-flash');
  assert.equal(warned().length, 2);
  await select('deepseek-coder');
  assert.deepEqual(warned().slice(2), ['deepseek/deepseek-coder']);

  // Pi's stand-in before any model is configured.
  const unset = { ...run.modelRuntime.getModel('deepseek', 'deepseek-chat'), provider: 'unknown', id: 'unknown', api: 'unknown' };
  for (const quiet of [
    { modelId: 'deepseek-flash' },
    { model: unset },
    { env: { MODULATOR_MODE: 'off' } },
    { flags: { 'modulator-engine': 'v2' } },
  ]) assert.deepEqual(mismatches(await start(quiet)), []);
});

// node --test --test-name-pattern='records folder' test/v2-e2e.test.mjs
test('v2 keeps its rules and warns once when the records folder cannot be written', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // Files where folders are needed fail on every platform and for every user.
  const file = join(ws.outer, 'file');
  writeFileSync(file, '');
  const read = () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/missing.mjs' })], { stopReason: 'toolUse' });
  const done = () => piAi.fauxAssistantMessage('Done.');
  // Records are written below the state folder.
  const start = (stateDir, breakFolder = () => {}) => runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: stateDir }, flags: { 'modulator-no-review': true },
    prompts: ['Read a missing file', '/modulator status', '/modulator stack none', 'Read a missing file again'],
    responses: [() => { breakFolder(); return read(); }, done, read, done],
  });
  const warnings = run => run.uiNotices.filter(({ message }) => message.includes('records are not being saved'));

  const later = join(ws.outer, 'later');
  for (const [stateDir, breakFolder] of [
    [file], // The first write fails.
    [join(file, 'state')], // The store cannot open.
    [later, () => { rmSync(join(later, 'records'), { recursive: true }); writeFileSync(join(later, 'records'), ''); }], // It fails during the session.
  ]) {
    const recordsDir = join(stateDir, 'records');
    const run = await start(stateDir, breakFolder);
    assert.equal(run.toolResults.length, 2);
    for (const { appendedTexts, reminders } of run.toolResults) {
      assert.deepEqual(appendedTexts, [], recordsDir);
      assert.ok(reminders.some(text => text.includes('That path does not exist')), recordsDir);
    }
    assert.deepEqual(warnings(run).map(({ type, message }) => [type, message.includes(recordsDir)]), [['warning', true]]);
    const status = run.uiNotices.find(({ message }) => message.startsWith('engine: v2')).message;
    assert.match(status, /^records_dir: not saving in /m);
    assert.doesNotMatch(status, /^error:/m);
  }

  // The build warns for its isolated review, which must be able to finish.
  const reviewer = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1', MODULATOR_STATE_DIR: file }, flags: { 'modulator-no-review': true },
    prompts: ['Review the change'],
    responses: [() => piAi.fauxAssistantMessage(
      [piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] })], { stopReason: 'toolUse' })],
  });
  assert.equal(reviewer.toolResults[0].details.ok, true);
  assert.deepEqual(warnings(reviewer), []);
});

// node --test --test-name-pattern='v2 audit' test/v2-e2e.test.mjs
test('v2 audit honors mode and retains the approved digest and earlier records across pack reloads', async t => {
  const pack = makeSignedTeamPack({ rules: ['first-rule', 'second-rule'].map(id => ({
    id, pack: 'team', when: { event: 'tool_result', role: 'build', detector: 'path_not_found' },
    do: { tell: 'Check the file path.' },
  })) });
  const ws = makeTempGitRepo({
    '.modulator/pack.json': JSON.stringify(pack),
    '.modulator/config.json': JSON.stringify({ disabled_rules: ['second-rule'] }),
  });
  t.after(ws.cleanup);
  const off = await runV2PiSession({ workspace: ws, env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'off' } });
  assert.deepEqual(off.records, []);
  const silent = await runV2PiSession({ workspace: ws, env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent' } });
  const audit = silent.records.find(r => r.decision.suppression_reason === 'unapproved_pack');
  assert.equal(audit.mode, 'silent');
  assert.equal(audit.role, 'build');
  const read = () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'bad.txt' })], { stopReason: 'toolUse' });
  const done = () => piAi.fauxAssistantMessage('Done.');
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['/modulator trust approve', 'Read file', '/modulator stack elixir', 'Read file again'],
    responses: [read, done, read, done],
  });
  const team = run.records.filter(r => r.opportunity.rule_id === 'first-rule');
  assert.equal(team.length, 2);
  assert.equal(team[0].session_id, team[1].session_id);
  assert.notEqual(team[0].record_id, team[1].record_id);
  assert.ok(team.every(r => r.opportunity.pack_digest === pack.digest));
  assert.ok(!run.records.some(r => r.opportunity.rule_id === 'second-rule'));
});

// node --test --test-name-pattern='v2 child' test/v2-e2e.test.mjs
test('v2 child review can inspect the diff and cannot read outside the copy or use a shell', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.dir, 'README.md'), 'Isolated diff marker\n');
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1' }, flags: { 'modulator-no-review': true },
    prompts: ['Review the change'],
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_review_diff', {})], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: CLI_PATH })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] })], { stopReason: 'toolUse' }),
    ],
  });
  assert.deepEqual(run.activeTools.sort(), ['find', 'grep', 'ls', 'modulator_complete_review', 'modulator_review_diff', 'read']);
  assert.ok(run.toolResults[0].firstText.includes('+Isolated diff marker'));
  assert.equal(run.toolResults[1].isError, true);
  assert.equal(run.toolResults[2].details.ok, true);
});

// node --test --test-name-pattern='v2 child review can see' test/v2-e2e.test.mjs
test('v2 child review can see a whole diff larger than one result, past a line larger than one result', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const lines = Array.from({ length: 900 }, (_, i) => `changed line ${i} ${'x'.repeat(60)}`);
  // An odd prefix puts a part boundary inside one of the two-unit characters.
  lines[450] = `a${'😀'.repeat(70_000)}`;
  writeFileSync(join(ws.dir, 'README.md'), lines.join('\n') + '\n');
  const expected = execFileSync('git', ['diff', '--no-color', 'HEAD', '--'], { cwd: ws.dir, encoding: 'utf8' });

  const parts = [];
  const next = ctx => {
    const last = ctx.messages.findLast(m => m.role === 'toolResult');
    let offset = 0;
    if (last?.role === 'toolResult') {
      const text = last.content[0].text;
      const more = /\n\[Characters \d+-\d+ of \d+\. The rest of the diff is not shown\. Call modulator_review_diff with offset=(\d+) to see it\.\]$/.exec(text);
      parts.push(more ? text.slice(0, more.index) : text);
      if (!more) return piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] })], { stopReason: 'toolUse' });
      offset = Number(more[1]);
    }
    return piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_review_diff', offset ? { offset } : {})], { stopReason: 'toolUse' });
  };
  await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1' }, flags: { 'modulator-no-review': true },
    prompts: ['Review the change'],
    responses: Array(12).fill(next),
  });
  assert.ok(parts.length > 1);
  assert.ok(parts.every(part => part.length <= 60_000 && part.isWellFormed()));
  assert.ok(parts.join('') === ` M README.md\n\n${expected}`, 'the parts together must be the whole diff');
});

// node --test --test-name-pattern='v2 session can read' test/v2-e2e.test.mjs
test('v2 session can read an output it stored, also after the rule packs reload', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const body = Array.from({ length: 700 }, (_, i) => `line ${i}`).join('\n');
  writeFileSync(join(ws.dir, 'long.txt'), body);
  let stored;
  const read = path => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path })], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Read the file', '/modulator stack elixir', 'Read all of it'],
    responses: [
      // Shell output is stored, while an explicit read returns the file directly.
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', {
        command: `node -e "process.stdout.write(require('node:fs').readFileSync('long.txt'))"`,
      })], { stopReason: 'toolUse' }),
      ctx => {
        const text = ctx.messages.at(-1).content[0].text;
        assert.match(text, /This is an extract\. Read that file in parts to see the rest\./);
        stored = /output stored outside checkout at (.+) \(lines=/.exec(text)[1];
        return piAi.fauxAssistantMessage('Stored.');
      },
      () => read(stored),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  assert.ok(stored, 'the shell output must create an artifact before the reload');
  assert.equal(run.toolResults[0].details.storedArtifactPath, stored);
  assert.equal(run.toolResults[1].isError, false);
  assert.equal(run.toolResults[1].firstText, body);
});

// node --test --test-name-pattern='told to run a command' test/v2-e2e.test.mjs
test('v2 review is told to run a command only when it has a shell', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const probeNotes = async env => {
    const run = await runV2PiSession({
      workspace: ws,
      env: { MODULATOR_ROLE: 'review', ...env }, flags: { 'modulator-no-review': true },
      prompts: ['Review the change'],
      responses: [
        ...Array.from({ length: 5 }, () => () =>
          piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'README.md' })], { stopReason: 'toolUse' })),
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] })], { stopReason: 'toolUse' }),
      ],
    });
    assert.equal(run.toolResults.length, 6);
    assert.deepEqual(run.toolResults.flatMap(r => r.appendedTexts), []);
    return run.reminderMessages.filter(({ text }) => text.includes('live command')).length;
  };
  assert.equal(await probeNotes({ MODULATOR_REVIEW_DEPTH: '1' }), 0, 'the isolated reviewer has no shell');
  assert.equal(await probeNotes({}), 1, 'a review session the user starts has one');
});

// node --test --test-name-pattern='review verdict' test/v2-e2e.test.mjs
test('review verdict requires a final answer or a successful tool and preserves actionable findings', () => {
  const result = { verdict: 'pass', findings: [{ severity: 'MED', actionable: true, file: 'src/app.ts' }] };
  const text = JSON.stringify(result);
  const assistant = (stopReason, value) => ({ role: 'assistant', stopReason, content: [{ type: 'text', text: value }] });
  for (const reason of ['toolUse', 'length', 'error', 'aborted']) {
    assert.equal(parseReviewVerdict(assistant(reason, text)), null);
  }
  assert.equal(parseReviewVerdict(assistant('stop', 'Example:\n```json\n' + text + '\n```')), null);
  // Seen with HY4.1 Flash: a draft and the end of the thinking came before the answer.
  const draft = JSON.stringify({ verdict: 'needs-fix', findings: [] });
  assert.equal(parseReviewVerdict(assistant('stop', `${draft}\n\nOnly the JSON.</think:6124c78e>${text}`))?.verdict, 'pass');
  const quoting = JSON.stringify({ ...result, summary: 'Strips </think> tags.' });
  assert.equal(parseReviewVerdict(assistant('stop', quoting))?.summary, 'Strips </think> tags.');
  const tool = { role: 'toolResult', toolName: 'modulator_complete_review', details: { ...result, ok: true } };
  assert.equal(parseReviewVerdict({ ...tool, isError: true }), null);
  const parsed = parseReviewVerdict(assistant('stop', text));
  assert.deepEqual(parsed, parseReviewVerdict(tool));
  assert.equal(parsed.findings[0].severity, 'blocking');
  assert.equal(parsed.findings[0].path, 'src/app.ts');
});

const reviewReply = (verdict, findings = [], extra = {}) => JSON.stringify({ verdict, findings, summary: 'Reviewed.', ...extra });
const DATA_LOSS = { severity: 'LOW', actionable: false, file: 'src/app.ts', title: 'Data loss on retry' };
const TEST_FLAW = { severity: 'HIGH', actionable: true, file: 'test/app.test.ts', title: 'Assertion never runs' };
const CODE_FLAW = { ...TEST_FLAW, file: 'src/app.ts' };

/** Run a review without a parent, one text reply or completion call per step. */
async function runStandaloneReview(t, steps, { env = {}, eventsDir, ...options } = {}) {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const run = await runV2PiSession({
    workspace: ws,
    prompts: ['Review the change'],
    env: { MODULATOR_ROLE: 'review', ...env },
    config: { capture_events: 'on' },
    responses: steps.map(step => () => typeof step === 'string'
      ? piAi.fauxAssistantMessage(step)
      : piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_review', step)], { stopReason: 'toolUse' })),
    ...options,
  });
  eventsDir ??= join(ws.stateDir, 'events');
  const finishes = !existsSync(eventsDir) ? [] : readdirSync(eventsDir)
    .flatMap(name => readFileSync(join(eventsDir, name), 'utf8').trim().split('\n').map(line => JSON.parse(line)))
    .filter(event => event.type === 'finish' && event.finish_status === 'attempt');
  const refusals = run.records.filter(r => r.opportunity.action_type === 'refuse' && r.decision.status === 'selected');
  return { ...run, finishes, refusals: refusals.map(r => [r.opportunity.rule_id, r.delivery.status]) };
}

// node --test --test-name-pattern='standalone review' test/v2-e2e.test.mjs
test('standalone review checks a verdict the same way in the final answer and in the completion tool', async t => {
  const findings = [DATA_LOSS];
  const corrected = [{ ...DATA_LOSS, severity: 'HIGH', actionable: true }];
  const viaTool = await runStandaloneReview(t, [{ verdict: 'pass', findings }, { verdict: 'needs-fix', findings: corrected }]);
  assert.deepEqual(viaTool.refusals, [['escalate-advisory', 'delivered']]);

  for (const ui of [true, false]) {
    const viaAnswer = await runStandaloneReview(t, [reviewReply('pass', findings), reviewReply('needs-fix', corrected)], { ui });
    assert.deepEqual(viaAnswer.refusals, viaTool.refusals);
    assert.equal(viaAnswer.contexts.length, 2);
    assert.match(JSON.stringify(viaAnswer.contexts[1].messages.at(-1)), /A defect is marked advisory/);
    assert.deepEqual(viaAnswer.finishes.map(e => [e.finish_kind, e.verdict]), [['review_verdict', 'pass'], ['review_verdict', 'needs-fix']]);
  }

  const consistent = await runStandaloneReview(t, ['```json\n' + reviewReply('pass') + '\n```']);
  assert.equal(consistent.contexts.length, 1);
  assert.deepEqual(consistent.finishes.map(e => e.verdict), ['pass']);
});

// node --test --test-name-pattern='standalone review reports' test/v2-e2e.test.mjs
test('standalone review reports needs-fix when the tool accepts a pass with a blocking finding', async t => {
  const run = await runStandaloneReview(t, [{ verdict: 'pass', findings: [CODE_FLAW] }]);
  assert.deepEqual(run.finishes.map(e => [e.verdict, e.review_result.verdict]), [['needs-fix', 'needs-fix']]);
  assert.equal(run.toolResults[0].details.verdict, 'needs-fix');
});

test('standalone review treats only a complete JSON answer as a verdict', async t => {
  const verdict = reviewReply('pass', [DATA_LOSS]);
  for (const text of [
    'Verdict: pass. Data loss on retry is advisory.',
    `For example, a reviewer could answer:\n\`\`\`json\n${verdict}\n\`\`\``,
    `> ${verdict}`,
    verdict.slice(0, -20),
    `\`\`\`json\n${verdict}\n\`\`\`\n\`\`\`json\n${reviewReply('needs-fix', [CODE_FLAW])}\n\`\`\``,
    'The retry helper is called from two places.',
  ]) {
    const run = await runStandaloneReview(t, [text]);
    assert.equal(run.contexts.length, 1, text);
    assert.deepEqual(run.finishes.map(e => [e.finish_kind, e.verdict]), [['stop', undefined]], text);
  }
});

test('standalone review does not let a reply replace a verdict the completion tool refused', async t => {
  const refused = { verdict: 'pass', findings: [DATA_LOSS] };
  // The reply repeats the verdict after every limit on refusals is used, so evaluating it would accept it.
  const run = await runStandaloneReview(t, [refused, reviewReply('pass', [DATA_LOSS]), reviewReply('pass', [DATA_LOSS])]);
  assert.equal(run.contexts.length, 3, 'one request to submit the verdict again');
  assert.match(JSON.stringify(run.contexts[2].messages.at(-1)), /Submit your complete verdict with modulator_complete_review/);
  assert.deepEqual(run.finishes.map(e => [e.finish_kind, e.verdict]), [['review_verdict', 'pass'], ['stop', undefined]]);

  const prose = await runStandaloneReview(t, [refused, 'The verdict is pass.']);
  assert.equal(prose.contexts.length, 2);
  assert.deepEqual(prose.finishes.map(e => e.verdict), ['pass', undefined]);

  // A later prompt does not clear the refusal. The tool accepting a verdict does.
  const later = await runStandaloneReview(t, [
    refused, 'Stopped.', reviewReply('pass'), { verdict: 'pass', findings: [] }, reviewReply('pass'),
  ], { prompts: ['Review the change', 'Continue', 'Give me the verdict as JSON'] });
  assert.equal(later.contexts.length, 5);
  assert.deepEqual(later.finishes.map(e => e.finish_kind), ['review_verdict', 'stop', 'review_verdict', 'review_verdict']);
});

test('standalone review asks for at most one more reply and reports a check left open', async t => {
  const steps = [reviewReply('pass', [DATA_LOSS]), reviewReply('needs-fix', [TEST_FLAW])];
  const run = await runStandaloneReview(t, steps);
  assert.equal(run.contexts.length, 2);
  assert.deepEqual(run.refusals, [['escalate-advisory', 'delivered'], ['trace-test-flaw', 'failed']]);
  assert.match(run.uiNotices.map(n => n.message).join('\n'), /ended with an unresolved check.*only cite test files/s);
});

test('standalone review adds no request in silent or off mode', async t => {
  for (const mode of ['silent', 'off']) {
    const run = await runStandaloneReview(t, [reviewReply('pass', [DATA_LOSS])], { env: { MODULATOR_MODE: mode } });
    assert.equal(run.contexts.length, 1);
    assert.equal(run.finishes.length, mode === 'silent' ? 1 : 0);
    assert.ok(run.records.every(r => r.delivery.injected_bytes === 0));
  }
});

const routeIssues = ['Missing handler', 'Missing access check', 'Wrong method', 'Duplicate route'];

async function runIsolatedTriage(t, review) {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const reviewers = scriptReviewers({ reviews: [review] });
  const run = await runV2PiSession({
    workspace, reviewers, env: { MODULATOR_ROLE: 'build' }, prompts: ['Add a /metrics route'],
    responses: [addRoute, complete(), complete(), complete()],
  });
  assert.deepEqual(reviewers.requests.map(r => r.first), [true, false]);
  assert.match(messageText(reviewers.requests[1].messages.at(-1)), /Deduplicate your findings/);
  return run;
}

// node --test --test-name-pattern='review tool triages' test/v2-e2e.test.mjs
test('the review tool triages a pass with four blocking findings before the builder sees them', async t => {
  const findings = routeIssues.map(summary => ({
    severity: 'HIGH', file: 'src/routes.mjs', summary,
  }));
  const run = await runIsolatedTriage(t, (_ctx, request) => toolCall('modulator_complete_review', request.first
    ? { verdict: 'pass', findings }
    : { verdict: 'needs-fix', findings: [findings[1]] }));
  const repair = run.toolResults[1];
  assert.equal(repair.details.reviewResult.verdict, 'needs-fix');
  assert.deepEqual(repair.details.reviewResult.findings.map(f => f.summary), ['Missing access check']);
  assert.match(repair.firstText, /Missing access check/);
  assert.doesNotMatch(repair.firstText, /Missing handler|Wrong method|Duplicate route|Deduplicate your findings/);
});

function runIsolatedJsonReview(t, reassess) {
  const findings = routeIssues.map(summary => ({
    severity: 'blocking', path: 'src/routes.mjs', summary,
  }));
  return runIsolatedTriage(t, (_ctx, request) => request.first
    ? piAi.fauxAssistantMessage(reviewReply('needs-fix', findings))
    : reassess(findings));
}

// node --test --test-name-pattern='isolated JSON review' test/v2-e2e.test.mjs
test('an isolated JSON review reassesses blocking findings once before the builder sees them', async t => {
  const run = await runIsolatedJsonReview(t, findings =>
    piAi.fauxAssistantMessage(reviewReply('needs-fix', findings, { summary: 'Reassessed' })));
  const triage = run.records.filter(r => r.opportunity.rule_id === 'triage-findings');
  assert.ok(triage.every(r => r.session_id !== run.session.sessionId));
  const delivered = triage.filter(r => r.delivery.status === 'delivered');
  assert.deepEqual(delivered.map(r => r.response.status), ['within_window']);
  const repeats = triage.filter(r => r.decision.suppression_reason === 'session_limit');
  assert.deepEqual(repeats.map(r => ({
    armed: r.opportunity.obligation_armed, response: r.response.status,
  })), [{ armed: false, response: 'none' }]);
  const repair = run.toolResults[1];
  assert.equal(repair.details.reviewResult.verdict, 'needs-fix');
  assert.deepEqual(repair.details.reviewResult.findings.map(f => f.summary), routeIssues);
  assert.equal(repair.details.reviewResult.summary, 'Reassessed');
  assert.doesNotMatch(repair.firstText, /triage-findings|Deduplicate your findings/);
});

test('an isolated JSON review discards the first verdict if reassessment fails', async t => {
  const run = await runIsolatedJsonReview(t, () =>
    piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'Invalid request' }));
  const result = run.toolResults[1].details.reviewResult;
  assert.equal(result.verdict, 'failed');
  assert.deepEqual(result.findings, []);
});

test('an isolated review asks for the missing blocking description before returning the whole verdict', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  for (const [useTool, clarify] of [[false, true], [true, true], [true, false]]) {
    const reviewers = scriptReviewers({ reviews: [(_ctx, request) => {
      if (reviewers.requests.length > 2) throw new Error('Repeated request for a description');
      const finding = { severity: 'HIGH', file: 'src/app.ts', line: 3, summary: ' ' };
      if (!request.first && clarify) finding.title = 'Retries lose the previous result';
      const findings = [{ severity: 'HIGH', file: 'src/app.ts', evidence: 'The handler returns before closing the file' }, finding];
      return useTool ? toolCall('modulator_complete_review', { verdict: 'needs-fix', findings })
        : piAi.fauxAssistantMessage(reviewReply('needs-fix', findings));
    }] });
    const result = await runPiSubsessionReview({
      ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
      reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
      piAi, retryDelayMs: 0,
    });
    assert.equal(reviewers.requests.length, 2);
    const request = messageText(reviewers.requests[1].messages.at(-1));
    assert.match(request, /blocking finding 2/);
    if (useTool) assert.match(request, /modulator_complete_review, call it again/);
    assert.equal(result.verdict, 'needs-fix');
    assert.equal(result.findings[0].evidence, 'The handler returns before closing the file');
    assert.equal(result.findings[1].summary, clarify ? 'Retries lose the previous result' : 'Finding 2');
  }
});

// node --test --test-name-pattern='only placeholder blockers' test/v2-e2e.test.mjs
test('an isolated JSON review with only placeholder blockers fails after one clarification', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers({ reviews: [() => piAi.fauxAssistantMessage(
    reviewReply('pass', [{ severity: 'blocking', summary: 'placeholder' }]),
  )] });
  const result = await runPiSubsessionReview({
    ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
    reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
    piAi, retryDelayMs: 0,
  });
  assert.equal(reviewers.requests.length, 2);
  assert.equal(result.verdict, 'failed');
  assert.deepEqual(result.findings, []);
  assert.match(result.error, /blocking finding lacked a defect description/);
});

test('an isolated review leaves its final answer to the build that started it', async t => {
  const events = mkdtempSync(join(tmpdir(), 'pi-v2-reviewer-events-'));
  t.after(() => rmSync(events, { recursive: true, force: true }));
  const run = await runStandaloneReview(t, [reviewReply('pass', [DATA_LOSS])], {
    env: { MODULATOR_REVIEW_DEPTH: '1' }, extensionOptions: { noReview: true, eventsDir: events }, eventsDir: events,
  });
  assert.equal(run.contexts.length, 1);
  assert.deepEqual(run.finishes.map(e => [e.finish_kind, e.verdict]), [['stop', undefined]]);
});

const toolCall = (name, args) => piAi.fauxAssistantMessage([piAi.fauxToolCall(name, args)], { stopReason: 'toolUse' });

// node --test --test-name-pattern='review cancellation' test/v2-e2e.test.mjs
test('review cancellation stops the request in progress, keeps its usage and removes the copy', { timeout: 20_000 }, async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.dir, 'src/app.ts'), 'EDITED\n');
  const controller = new AbortController();
  const reviewers = scriptReviewers({ reviews: [(ctx, request) => request.first ? toolCall('modulator_review_diff', {})
    // A request that only the abort can end.
    : new Promise(resolve => {
      request.signal.addEventListener('abort', () => resolve(piAi.fauxAssistantMessage('', { stopReason: 'aborted' })));
      controller.abort();
    })] });
  const host = await scriptedHost(t, ws, reviewers);
  const charges = [];
  let running;
  const outcome = await runIsolatedReview({
    cwd: ws.dir, scratchDir: join(ws.outer, 'scratch'), model: 'fixture/model', signal: controller.signal,
    allowReviewCalls: true, reviewDepth: 0, maxReviewDepth: 1,
    reviewRunner(params) {
      running = runPiSubsessionReview({
        ...params, ...host, stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
        onUsage(usage) {
          charges.push(usage.spend_usd);
          params.onUsage(usage);
          throw new Error('Observer unavailable');
        },
      });
      return running;
    },
  });
  assert.equal(outcome.review_result.verdict, 'cancelled');
  const result = await running;
  assert.equal(result.verdict, 'cancelled');
  assert.equal(charges[0], 0.001);
  assert.equal(result.usage.spend_usd, charges.at(-1));
  const [request] = reviewers.requests;
  assert.equal(reviewers.requests.at(-1).signal.aborted, true);
  assert.equal(existsSync(dirname(request.cwd)), false);
});

// node --test --test-name-pattern='isolated reviewer reads' test/v2-e2e.test.mjs
test('an isolated reviewer reads its settings and Git state apart from the build that started it', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.dir, 'src/app.ts'), 'EDITED\n');
  // The build's Git variables name another repository, with a change of its own.
  const other = makeTempGitRepo();
  t.after(other.cleanup);
  writeFileSync(join(other.dir, 'README.md'), 'OTHER-REPOSITORY\n');
  const reviewers = scriptReviewers({ reviews: [(ctx, request) => request.first ? toolCall('modulator_review_diff', {})
    : toolCall('modulator_complete_review', { verdict: 'pass', findings: [] })] });
  const host = await scriptedHost(t, ws, reviewers);
  // The reviewer shares the builder's accepted traits. A path in the original
  // checkout must stay rejected even though it is outside the review copy.
  const bundle = join(other.dir, 'traits.json');
  writeFileSync(bundle, JSON.stringify({
    schema_version: SCHEMA_VERSIONS.BEHAVIORAL_PROFILE,
    profiles: [{ id: 'rejected', pattern: 'model', traits: { buildTempo: 'sprinter' } }],
  }));
  const userCfg = join(other.dir, 'user-config.json');
  writeFileSync(userCfg, JSON.stringify({ behavioral_profiles: bundle }));
  setCustomBehavioralOverrides([{ id: 'parent', pattern: 'model', traits: { buildTempo: 'marathoner' } }]);
  t.after(() => setCustomBehavioralOverrides([]));
  const build = {
    MODULATOR_USER_CONFIG: userCfg,
    MODULATOR_ROLE: 'build', MODULATOR_MODE: 'off', PI_MODULATOR_AB_STAGE: 'build',
    GIT_DIR: join(other.dir, '.git'), GIT_WORK_TREE: other.dir,
  };
  const before = Object.fromEntries(Object.keys(build).map(name => [name, process.env[name]]));
  Object.assign(process.env, build);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const processEnv = { ...process.env };
  let reviewOptions;
  const result = await runPiSubsessionReview({
    ...host, workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer, reviewDepth: 1, model: 'fixture/model',
    stateDir: join(ws.dir, 'state'), recordsDir: join(ws.outer, 'own-records'), eventsDir: join(ws.dir, 'events'),
    disabledRules: ['review-live-probe'],
    createExtension(options) {
      reviewOptions = options;
      return host.createExtension(options);
    },
  });
  assert.equal(result.verdict, 'pass', result.error);
  // Not `deepEqual`, which would print every variable when it fails.
  assert.ok(isDeepStrictEqual({ ...process.env }, processEnv), 'process.env changed');
  assert.equal(resolveBehavioralProfile('fixture/model').sources.buildTempo, 'custom:parent');
  const { env: reviewEnv, ...settings } = reviewOptions;
  assert.deepEqual(
    Object.fromEntries(Object.entries(reviewEnv).filter(([name]) => /^(PI_MODULATOR_|MODULATOR_|GIT_)/.test(name))),
    { MODULATOR_ROLE: 'review', MODULATOR_MODE: 'active', MODULATOR_REVIEW_DEPTH: '1', MODULATOR_USER_CONFIG: '' },
  );
  assert.deepEqual(settings, {
    noReview: true, inheritBehavioralOverrides: true, disabledRules: ['review-live-probe'], modelProfiles: [],
    // Folders inside the project move next to the copy.
    stateDir: join(ws.outer, 'state'), recordsDir: join(ws.outer, 'own-records'), eventsDir: join(ws.outer, 'events'),
  });
  // The build's study stage does not reach the reviewer, so it writes no study log.
  assert.equal(existsSync(join(ws.outer, 'state', 'ab-build.jsonl')), false);
  const [first, second] = reviewers.requests;
  assert.deepEqual(first.tools, [...REVIEW_TOOLS].sort());
  const diff = JSON.stringify(second.messages.at(-1));
  assert.match(diff, /-export function add[^]*\+EDITED/);
  assert.doesNotMatch(diff, /OTHER-REPOSITORY/);
  // Also without a reviewer session around it.
  assert.doesNotMatch(await reviewDiff(ws.dir), /OTHER-REPOSITORY/);
});

// node --test --test-name-pattern='custom review instructions' test/v2-e2e.test.mjs
for (const [scope, repair] of [
  ['numbered findings', { priorFindings: [{ number: 1, summary: 'Change the return value.' }] }],
  ['oversized checklist', { hasRepairs: true, priorFindings: [] }],
]) {
  test(`an independent repair audit keeps custom review instructions without the embedded report (${scope})`, async t => {
    const ws = makeTempGitRepo();
    t.after(ws.cleanup);
    const reviewers = scriptReviewers({ reviews: [{ verdict: 'pass', findings: [] }] });
    const reviewBrief = 'I applied the previous recommendation. '.repeat(200);
    const { interpolateFacts } = await import('../src/contracts/patterns.mjs');
    const prompt = interpolateFacts('Inspect the public API. {review_brief}', { review_brief: reviewBrief }).text;
    const result = await runPiSubsessionReview({
      ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
      reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
      piAi, prompt, reviewBrief, ...repair,
    });
    assert.equal(result.verdict, 'pass', result.error);
    assert.match(reviewers.requests[0].prompt, /Inspect the public API/);
    assert.doesNotMatch(reviewers.requests[0].prompt, /previous recommendation|Change the return value/);
  });
}

// node --test --test-name-pattern='review retry' test/v2-e2e.test.mjs
test('a review retry stops at the remaining spend limit and excludes context overflow', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.agentDir, 'settings.json'), JSON.stringify({ retry: { enabled: false } }));
  const overflow = '400: {"message":"Upstream request failed: [invalid_request_error] decoded body exceeds 50331648 bytes"}';
  for (const [errorMessage, maxSpendUsd] of [['fetch failed', 0.001], [overflow, null]]) {
    const reviewers = scriptReviewers({ reviews: [
      () => piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage }),
      { verdict: 'pass', findings: [] },
    ] });
    const result = await runPiSubsessionReview({
      ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
      reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
      piAi, maxSpendUsd, retryDelayMs: 0,
    });
    assert.equal(reviewers.requests.length, 1, errorMessage);
    assert.equal(result.verdict, 'failed');
    assert.equal(result.usage.spend_usd, 0.001);
  }
});

// node --test --test-name-pattern='model fails to generate' test/v2-e2e.test.mjs
test('a review restarts once when the model fails to generate a response', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.agentDir, 'settings.json'), JSON.stringify({ retry: { enabled: false } }));
  const reviewers = scriptReviewers({ reviews: [
    () => piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'The model failed to generate a response.' }),
    { verdict: 'pass', findings: [] },
  ] });
  const result = await runPiSubsessionReview({
    ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
    reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
    piAi, retryDelayMs: 0,
  });
  assert.equal(result.verdict, 'pass', result.error);
  assert.equal(reviewers.requests.length, 2);
});

// node --test --test-name-pattern='refused completion' test/v2-e2e.test.mjs
test('a review with a refused completion passes only after a successful resubmission, and adds up its usage', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // The completion tool refuses a pass that waves away possible data loss.
  const refused = () => toolCall('modulator_complete_review', {
    verdict: 'pass', findings: [{ severity: 'LOW', actionable: false, file: 'src/app.ts', title: 'Data loss on retry' }],
  });
  const review = async (...turns) => {
    let turn = 0;
    const reviewers = scriptReviewers({ reviews: [() => turns[turn++]()] });
    const usages = [];
    const result = await runPiSubsessionReview({
      ...await scriptedHost(t, ws, reviewers), workspacePath: ws.dir, projectRoot: ws.dir, containerPath: ws.outer,
      reviewDepth: 1, model: 'fixture/model', stateDir: ws.stateDir, recordsDir: join(ws.stateDir, 'records'),
      onUsage: usage => usages.push(usage), piAi, retryDelayMs: 0,
    });
    assert.equal(turn, turns.length);
    assert.equal(usages.length, turns.length);
    assert.deepEqual(result.usage, usages.at(-1));
    return { ...result, requests: reviewers.requests };
  };
  const needsFix = () => toolCall('modulator_complete_review', {
    verdict: 'needs-fix', findings: [{ severity: 'HIGH', actionable: true, file: 'src/app.ts', title: 'Retry loses data' }],
  });
  const resubmitted = await review(refused, needsFix);
  assert.equal(resubmitted.verdict, 'needs-fix', resubmitted.error);
  assert.equal(resubmitted.requests[1].messages.at(-1).isError, true);
  assert.equal(resubmitted.usage.spend_usd, 0.002);
  const tokens = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'];
  assert.ok(tokens.reduce((sum, key) => sum + resubmitted.usage[key], 0) > 0);

  const reply = await review(refused, () => piAi.fauxAssistantMessage(reviewReply('pass')));
  assert.deepEqual([reply.verdict, reply.error], ['failed', 'Missing valid final review verdict']);

  const failure = () => piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'invalid api key' });
  const failed = await review(failure);
  assert.deepEqual([failed.verdict, failed.error], ['failed', 'Pi review failed: invalid api key']);

  // Pi repeats a request that fails for such a reason itself. Without that, one new review follows.
  writeFileSync(join(ws.agentDir, 'settings.json'), JSON.stringify({ retry: { enabled: false } }));
  const dropped = () => piAi.fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'fetch failed' });
  const recovered = await review(dropped, needsFix);
  assert.equal(recovered.verdict, 'needs-fix', recovered.error);
  assert.equal(recovered.requests[1].first, true);
  assert.equal(recovered.usage.spend_usd, 0.002);
  const down = await review(dropped, dropped);
  assert.deepEqual([down.verdict, down.error], ['failed', 'Pi review failed: fetch failed']);

  // A call beside the accepted completion makes the session go on. Its failure does not take the verdict back.
  const accepted = await review(() => piAi.fauxAssistantMessage([
    piAi.fauxToolCall('read', { path: 'README.md' }), piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] }),
  ], { stopReason: 'toolUse' }), failure);
  assert.equal(accepted.verdict, 'pass', accepted.error);
});

const addRoute = () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
  path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/health',\n  '/metrics'," }],
})], { stopReason: 'toolUse' });

// node --test --test-name-pattern='sprinter Pi review requires shell opt-in' test/v2-e2e.test.mjs
test('sprinter Pi review requires shell opt-in', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const reviewers = scriptReviewers();
  const run = await runV2PiSession({
    workspace, reviewers, env: { MODULATOR_ROLE: 'build' },
    otherModelIds: ['meta/muse-ember-1.1'],
    flags: { 'modulator-review-model': 'openrouter/meta/muse-ember-1.1' },
    prompts: ['Add a /metrics route'], responses: [addRoute, complete()],
  });

  const [review] = reviewers.reviews();
  assert.equal(review.model, 'openrouter/meta/muse-ember-1.1');
  assert.ok(!review.tools.includes('bash'));
  assert.equal(run.toolResults.at(-1).details.reviewResult?.verdict, 'pass');
});

test('Pi review shell checks the changed behavior in its copy and refuses a suite before launch', async t => {
  const ws = makeTempGitRepo({
    '.gitignore': 'node_modules\n.env\n',
    'affected.mjs': `import { routes } from './src/routes.mjs';
      import { readFileSync, existsSync } from 'node:fs';
      import assert from 'node:assert/strict';
      assert(routes.includes('/metrics'));
      assert(!process.env.FIXTURE_API_KEY && !existsSync('.env'));
      assert.equal(readFileSync('node_modules/fixture', 'utf8'), 'ready');
      console.log('verified public route');`,
  });
  t.after(ws.cleanup);
  mkdirSync(join(ws.dir, 'node_modules'));
  writeFileSync(join(ws.dir, 'node_modules/fixture'), 'ready');
  writeFileSync(join(ws.dir, '.env'), 'private');
  const commands = ['git diff HEAD', 'touch suite-started && node --test', 'node --test affected.mjs'];
  const results = [];
  const reviewers = scriptReviewers({ reviews: [(ctx, request) => {
    if (!request.first) results.push(messageText(ctx.messages.findLast(m => m.role === 'toolResult')));
    if (commands.length) return toolCall('bash', { command: commands.shift() });
    assert.equal(existsSync(join(request.cwd, 'suite-started')), false);
    return toolCall('modulator_complete_review', { verdict: 'pass', findings: [] });
  }] });
  const run = await runV2PiSession({
    workspace: ws, reviewers, env: { MODULATOR_ROLE: 'build', FIXTURE_API_KEY: 'masked' },
    otherModelIds: ['meta/muse-ember-1.1'],
    flags: { 'modulator-review-shell': true, 'modulator-review-model': 'openrouter/meta/muse-ember-1.1' },
    prompts: ['Add a /metrics route'], responses: [addRoute, complete()],
  });
  assert.match(reviewers.reviews()[0].prompt, /permitted non-default option/);
  assert.match(results[0], /metrics/);
  assert.match(results[1], /full suite/);
  assert.match(results[2], /verified public route/);
  assert.equal(run.toolResults.at(-1).details.reviewResult?.verdict, 'pass');
  assert.equal(run.gitStatus, ' M src/routes.mjs\n');
});

// node --test --test-name-pattern='Pi review shell user config' test/v2-e2e.test.mjs
test('Pi review shell user config copies symlinked dependencies and scopes follow-up shell prompts', async t => {
  // Exercise both the ignored directory scan and an untracked link, even with a global ignore file.
  const ws = makeTempGitRepo({ '.gitignore': 'vendor\n!node_modules\n' });
  t.after(ws.cleanup);
  const externalDeps = join(ws.outer, 'external-node-modules');
  mkdirSync(externalDeps, { recursive: true });
  writeFileSync(join(externalDeps, 'fixture'), 'symlinked-ready');
  symlinkSync(externalDeps, join(ws.dir, 'node_modules'), 'dir');
  symlinkSync(externalDeps, join(ws.dir, 'vendor'), 'dir');

  let round = 0;
  const results = [];
  const reviewers = scriptReviewers({
    reviews: [
      (ctx, request) => {
        if (request.first) {
          round = 1;
          return toolCall('bash', { command: 'node check-dep.mjs' });
        }
        results.push(messageText(ctx.messages.findLast(m => m.role === 'toolResult')));
        if (results.length === 1) return toolCall('modulator_review_diff', {});
        return toolCall('modulator_complete_review', {
          verdict: 'needs-fix',
          findings: [{ severity: 'HIGH', file: 'src/routes.mjs', line: 1, summary: 'Missing guard', evidence: 'no guard', correction: 'add guard' }],
          summary: 'Needs guard',
        });
      },
      (ctx, request) => {
        if (request.first) round = 2;
        return toolCall('modulator_complete_review', { verdict: 'pass', findings: [], summary: 'Fixed' });
      },
    ],
  });
  const run = await runV2PiSession({
    workspace: ws,
    reviewers,
    env: { MODULATOR_ROLE: 'build' },
    config: { review_shell: 'on' },
    otherModelIds: ['meta/muse-ember-1.1'],
    flags: { 'modulator-review-model': 'openrouter/meta/muse-ember-1.1' },
    prompts: ['Add a /metrics route'],
    responses: [
      addRoute,
      callTools(['write', {
        path: 'check-dep.mjs',
        content: "import { readFileSync } from 'node:fs';\nfor (const dir of ['node_modules', 'vendor']) console.log(readFileSync(dir + '/fixture', 'utf8'));\n",
      }]),
      complete(),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
        path: 'src/routes.mjs', edits: [{ oldText: "'/metrics',", newText: "'/metrics', // guarded" }],
      })], { stopReason: 'toolUse' }),
      complete(),
    ],
  });

  assert.equal(round, 2);
  assert.match(results[0], /symlinked-ready\s+symlinked-ready/);
  assert.match(results[1], /diff --git a\/check-dep\.mjs/);
  assert.match(results[1], /diff --git a\/src\/routes\.mjs/);
  assert.doesNotMatch(results[1], /node_modules\/fixture/);
  assert.doesNotMatch(reviewers.reviews()[0].prompt, /leaves them out: .*"node_modules"/);
  assert.match(reviewers.reviews()[0].prompt, /permitted non-default option/);
  assert.doesNotMatch(reviewers.reviews()[1].prompt, /permitted non-default option/);
  assert.match(reviewers.reviews()[1].prompt, /verify that repaired behaviors work/);
  assert.equal(run.toolResults.at(-1).details.reviewResult?.verdict, 'pass');
});

// node --test --test-name-pattern='v2 build can read' test/v2-e2e.test.mjs
test('v2 build can read the whole spec that is attached now, and no longer once it is replaced or cleared', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // Long enough that the same output from another file is stored and replaced by an extract.
  const write = (name, last) => {
    const path = join(ws.outer, name);
    const text = `# ${name}\n\n## REQ-1\n\n${'Specified detail.\n'.repeat(400)}${last}`;
    writeFileSync(path, text);
    return { path, text };
  };
  const first = write('first.md', 'FIRST-LAST-LINE');
  const second = write('second.md', 'SECOND-LAST-LINE');
  const readBoth = () => piAi.fauxAssistantMessage(
    [first, second].map(({ path }) => piAi.fauxToolCall('read', { path })), { stopReason: 'toolUse' });
  const done = () => piAi.fauxAssistantMessage('Paused.');
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true, 'modulator-spec': first.path },
    prompts: ['Read it', `/modulator spec ${second.path}`, 'Read it', '/modulator stack none', 'Read it', '/modulator spec', 'Read it'],
    responses: [readBoth, done, readBoth, done, readBoth, done, readBoth, done],
  });
  const seen = run.toolResults.map(r => r.isError ? 'blocked' : r.firstText);
  assert.deepEqual(seen, [
    first.text, 'blocked',
    'blocked', second.text,
    'blocked', second.text,
    'blocked', 'blocked',
  ]);
});

// node --test --test-name-pattern='review stores nothing' test/v2-e2e.test.mjs
test('v2 review stores nothing in the project it reviews, and keeps using folders outside it', async t => {
  // Which folders the reviewer's extension is given shows next to its copy, where the folders inside the project move.
  const review = async ({ cwd = '.', stateDir }) => {
    const ws = makeTempGitRepo();
    t.after(ws.cleanup);
    const state = join(ws.dir, stateDir);
    mkdirSync(state, { recursive: true });
    let moved;
    const reviewers = scriptReviewers({ reviews: [(ctx, request) => {
      // The copy keeps the subfolder of the build.
      moved = readdirSync(resolve(request.cwd, cwd === '.' ? '..' : '../..'));
      return piAi.fauxAssistantMessage(JSON.stringify({ verdict: 'pass', findings: [] }));
    }] });
    const run = await runV2PiSession({
      workspace: { ...ws, dir: join(ws.dir, cwd) }, reviewers,
      env: { MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: join(ws.dir, stateDir) }, config: { capture_events: 'on' },
      prompts: ['Add the route'],
      responses: [
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
          path: join(ws.dir, 'src/routes.mjs'), edits: [{ oldText: "'/health',", newText: "'/health',\n  '/metrics'," }],
        })], { stopReason: 'toolUse' }),
        () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', tests_run: [] })], { stopReason: 'toolUse' }),
      ],
    });
    assert.equal(run.toolResults[1].details.reviewResult?.verdict, 'pass', run.toolResults[1].firstText);
    assert.equal(run.gitStatus, ' M src/routes.mjs\n');
    assert.equal(existsSync(join(state, 'heartbeat')), stateDir === '../own-state');
    return ['state', 'records', 'events'].filter(name => moved.includes(name));
  };
  assert.deepEqual(await review({ stateDir: 'state' }), ['records', 'events']);
  // The project is the whole repository, also when the build runs in a subfolder.
  assert.deepEqual(await review({ cwd: 'src', stateDir: 'state' }), ['records', 'events']);
  assert.deepEqual(await review({ cwd: 'src', stateDir: '../own-state' }), []);
});

// node --test --test-name-pattern='lists the review findings' test/v2-e2e.test.mjs
test('v2 build lists the review findings it fixed before one edit can answer several', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers({ reviews: [
    { verdict: 'needs-fix', findings: [
      { severity: 'blocking', summary: 'The route has no handler' }, { severity: 'blocking', summary: 'The route has no test' },
    ] },
    { verdict: 'pass', findings: [] },
  ] });
  const complete = args => () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', ...args })], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws, reviewers,
    env: { MODULATOR_ROLE: 'build' },
    prompts: ['Add the route'],
    responses: [addRoute, complete(), () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
      path: 'src/routes.mjs', edits: [{ oldText: "'/metrics',", newText: "'/metrics', // handled" }],
    })], { stopReason: 'toolUse' }), complete({ fixed_findings: [1] }), complete({ fixed_findings: [2] })],
  });
  const [, review, , partial, done] = run.toolResults;
  assert.match(review.firstText, /fixed_findings/);
  assert.match(partial.firstText, /no test/);
  assert.doesNotMatch(partial.firstText, /no handler/);
  assert.equal(done.details.ok, true, done.firstText);
  assert.deepEqual(done.details.reportedFixes, [1, 2]);
  assert.equal(done.details.reviewResult.verdict, 'pass');
  assert.doesNotMatch(done.firstText, /not reviewed again/);
});

// node --test --test-name-pattern='model the user chose' test/v2-e2e.test.mjs
test('a build is reviewed by the model the user chose for reviews, and by its own model otherwise', async t => {
  const reviewedBy = async config => {
    const ws = makeTempGitRepo();
    t.after(ws.cleanup);
    const reviewers = scriptReviewers();
    const run = await runV2PiSession({
      workspace: ws, reviewers, thinkingLevel: 'high',
      env: { MODULATOR_ROLE: 'build' }, config,
      prompts: ['Add the route'],
      responses: [addRoute, () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Done' })], { stopReason: 'toolUse' })],
    });
    assert.equal(run.toolResults[1].details.reviewResult?.verdict, 'pass', run.toolResults[1].firstText);
    // The builder keeps its model and level.
    assert.deepEqual([run.session.model.id, run.session.thinkingLevel], ['deepseek/deepseek-v3.2', 'high']);
    return reviewers.reviews()[0].model;
  };
  assert.equal(await reviewedBy({}), 'openrouter/deepseek/deepseek-v3.2');
  assert.equal(await reviewedBy({ review_model: 'other/reviewer' }), 'other/reviewer');
});

// node --test --test-name-pattern='review receives' test/v2-e2e.test.mjs
test('v2 review receives a whole spec larger than one argument without storing it in events or records', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers();
  // Linux caps one argument at 128 KiB. The spec is outside the repository.
  const spec = '# Widget\n\n## REQ-1: Add the route\n\n' + 'Specified detail.\n'.repeat(12_000) + 'LAST-SPEC-LINE\n';
  const specPath = join(ws.outer, 'spec.md');
  writeFileSync(specPath, spec);
  const run = await runV2PiSession({
    workspace: ws,
    reviewers,
    env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-spec': specPath }, config: { capture_events: 'on' },
    prompts: ['Implement the spec, but name the route USER-CORRECTION'],
    responses: [addRoute, () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', {
      summary: 'BUILDER-SUMMARY', tests_run: ['node --test'], notes: 'BUILDER-NOTES\n',
    })], { stopReason: 'toolUse' })],
  });
  assert.equal(run.toolResults[1].details.reviewResult?.verdict, 'pass');
  const { prompt } = reviewers.reviews()[0];
  assert.ok(prompt.includes(spec));
  assert.ok(prompt.includes('USER-CORRECTION'));
  assert.match(prompt.slice(prompt.indexOf('</user_message>')),
    /not verified:\n[^]*BUILDER-SUMMARY[^]*node --test[^]*BUILDER-NOTES/);
  assert.equal(prompt.split('BUILDER-NOTES').length, 2, 'the report appears once');
  const { delivery, cost } = run.records.find(r => r.opportunity.rule_id === 'fresh-self-review');
  assert.equal(delivery.status, 'delivered');
  assert.ok(delivery.proposed_bytes > 0);
  assert.equal(delivery.injected_bytes, delivery.proposed_bytes);
  assert.equal(cost.direct.injected_bytes, delivery.proposed_bytes);
  for (const dir of ['events', 'records']) {
    const files = readdirSync(join(ws.stateDir, dir)).filter(name => name.endsWith('.jsonl'));
    assert.ok(files.length > 0);
    const stored = files.map(name => readFileSync(join(ws.stateDir, dir, name), 'utf8')).join('');
    assert.doesNotMatch(stored, /Specified detail|USER-CORRECTION/);
  }
});

test('v2 review receives every user request when no spec is attached and the build ends without its tool', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers();
  const run = await runV2PiSession({
    workspace: ws, reviewers,
    prompts: ['The route must be called /metrics', '/skill:modulator-build Add that route'],
    responses: [
      () => piAi.fauxAssistantMessage('Understood.'), addRoute,
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  const { prompt } = reviewers.reviews()[0];
  assert.match(prompt, /The route must be called \/metrics[^]*Add that route/);
  assert.doesNotMatch(prompt, /Batched Parallel Discovery/, 'the build skill is not the user request');
  assert.doesNotMatch(prompt, /\[unavailable\]/);
  const { delivery, cost } = run.records.find(r => r.opportunity.rule_id === 'fresh-self-review');
  assert.equal(delivery.status, 'delivered');
  assert.deepEqual([delivery.injected_bytes, cost.direct.injected_bytes], [0, 0]);
});

// node --test --test-name-pattern='v2 reply cut off' test/v2-e2e.test.mjs
const cutOffReply = () => piAi.fauxAssistantMessage([piAi.fauxThinking('Considering the options.')], { stopReason: 'length' });

// node --test --test-name-pattern='after a review verdict' test/v2-e2e.test.mjs
test('v2 reply cut off after a review verdict is not read as the verdict', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const eventsDir = join(ws.stateDir, 'events');
  const verdict = JSON.stringify({ verdict: 'pass', findings: [], summary: 'Checked.' });
  const run = await runV2PiSession({
    workspace: ws,
    env: { MODULATOR_ROLE: 'review' }, config: { capture_events: 'on' },
    prompts: ['Review the last commit'],
    responses: Array(4).fill(() => piAi.fauxAssistantMessage(verdict, { stopReason: 'length' })),
  });
  assert.equal(run.contexts.length, 3);
  const events = readdirSync(eventsDir).flatMap(name => readFileSync(join(eventsDir, name), 'utf8').trim().split('\n').map(JSON.parse));
  assert.ok(events.some(event => event.type === 'start'));
  assert.deepEqual(events.filter(event => event.type === 'finish'), []);
  assert.equal(run.uiNotices.length, 1, 'one warning when the review stops');
});

test('v2 reply cut off at the output limit is continued, and only the real finish is reviewed', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers();
  let reviewedEarly;
  const run = await runV2PiSession({
    workspace: ws, reviewers, env: { MODULATOR_ROLE: 'build' }, prompts: ['Add a /metrics route'],
    responses: [addRoute, cutOffReply, () => {
      reviewedEarly = reviewers.requests.length > 0;
      return finishReply();
    }],
  });
  assert.equal(run.contexts.length, 3);
  assert.match(JSON.stringify(run.contexts[2].messages.at(-1)), /reached the output limit/);
  assert.equal(reviewedEarly, false, 'the cut-off reply must not start a review');
  assert.equal(reviewers.reviews().length, 1);
  assert.deepEqual(run.uiNotices, []);
});

test('v2 reply cut off again and again is continued twice per session, also after the rule packs reload', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const reviewers = scriptReviewers();
  const run = await runV2PiSession({
    workspace: ws, reviewers, env: { MODULATOR_ROLE: 'build' },
    prompts: ['Add a /metrics route', '/modulator stack none', 'Continue'],
    responses: [addRoute, ...Array(6).fill(cutOffReply)],
  });
  assert.equal(run.contexts.length, 5, 'edit, cut-off reply, two continuations, then one reply to the second prompt');
  assert.equal(run.uiNotices.filter(n => /stopped before it finished/.test(n.message)).length, 2);
  assert.equal(reviewers.requests.length, 0, 'unfinished work is not reviewed');
});

for (const [name, env, budgets, reply = cutOffReply] of [
  ['before any output, because the context is full,', { MODULATOR_ROLE: 'build' }, null,
    () => piAi.fauxAssistantMessage([], { stopReason: 'length' })],
  ['in chat', { MODULATOR_ROLE: 'chat' }],
  ['in silent mode', { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent' }],
  ['after the spending limit', { MODULATOR_ROLE: 'build' }, { parent_task_limits: { max_spend_usd: 0 } }],
]) {
  test(`v2 reply cut off ${name} starts no extra request`, async t => {
    const ws = makeTempGitRepo({
      '.modulator/config.json': JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', ...(budgets && { budgets }) }),
    });
    t.after(ws.cleanup);
    const run = await runV2PiSession({ workspace: ws, env, prompts: ['Look around'], responses: [reply, finishReply] });
    assert.equal(run.contexts.length, 1);
  });
}

// node --test --test-name-pattern='v2 build can reject' test/v2-e2e.test.mjs
test('v2 build can reject a finding with the user words, and otherwise ends unaccepted', async t => {
  const review = { verdict: 'needs-fix', findings: [{ severity: 'HIGH', summary: 'Remove the /metrics route' }] };
  const complete = rejected_findings => () => piAi.fauxAssistantMessage([
    piAi.fauxToolCall('modulator_complete_build', { summary: 'Added it', ...(rejected_findings && { rejected_findings }) }),
  ], { stopReason: 'toolUse' });
  const run = async (...finishes) => {
    const ws = makeTempGitRepo();
    t.after(ws.cleanup);
    return runV2PiSession({
      workspace: ws, reviewers: scriptReviewers({ reviews: [review] }), env: { MODULATOR_ROLE: 'build' }, prompts: ['Add a /metrics route'],
      responses: [addRoute, complete(), ...finishes, () => piAi.fauxAssistantMessage('Not reached.')],
    });
  };

  const rejected = await run(complete([{ finding: 1, requirement: 'Add a /metrics route' }]));
  assert.equal(rejected.toolResults.at(-1).isError, false);
  assert.equal(rejected.toolResults.at(-1).details.rejectedFindings[0].requirement, 'Add a /metrics route');
  assert.match(rejected.uiNotices.at(-1).message, /Remove the \/metrics route/);

  const evidence = "src/routes.mjs:4: '/metrics',";
  const factual = await run(complete([{ finding: 1, evidence }]));
  assert.deepEqual(factual.toolResults.at(-1).details.rejectedFindings, [{ number: 1, evidence, verified: false }]);
  assert.match(factual.uiNotices.at(-1).message, /unverified.*src\/routes.mjs:4/i);

  const wrapper = await run(complete([{ finding: 1, requirement: 'oldest first' }]), complete());
  assert.equal(wrapper.toolResults.at(-1).isError, true, 'prompt framing cannot justify a rejection');

  const ignored = await run(complete(), complete());
  assert.equal(ignored.toolResults.at(-1).isError, true);
  assert.equal(ignored.contexts.length, 4, 'the run ends at the second unanswered finish');
  assert.match(ignored.uiNotices.at(-1).message, /not accepted/);
});

const LOOK_REPLY = { requirements: [{ requirement: 'Add a /metrics route', why: 'The handler is missing' }] };
const SECTION_REPLY = { sections: [{ title: '1.2 Errors', rule: 'Unknown routes give 404', why: 'Nothing checks it' }] };
const complete = (args = {}) => () => piAi.fauxAssistantMessage([
  piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', ...args }),
], { stopReason: 'toolUse' });
const editRoute = (oldText, newText) => () => piAi.fauxAssistantMessage([
  piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText, newText }] }),
], { stopReason: 'toolUse' });
const lookWarnings = run => run.uiNotices.filter(n => /second look/i.test(n.message)).map(n => n.message);

/** Run one build with a second look. `ws.files` adds files to the repository. */
async function buildWithLook(t, {
  files, reviewers = {}, responses = [addRoute, complete(), complete()], prompts = ['Add a /metrics route'],
  env = {}, config = { second_look_model: 'other/extra' }, ...options
} = {}) {
  const ws = makeTempGitRepo(files);
  t.after(ws.cleanup);
  const checks = scriptReviewers(reviewers);
  const run = await runV2PiSession({
    workspace: ws, reviewers: checks, prompts, responses, ...options,
    env: { MODULATOR_ROLE: 'build', ...(typeof env === 'function' ? env(ws) : env) }, config,
    flags: typeof options.flags === 'function' ? options.flags(ws) : options.flags,
  });
  return { ws, run, looks: checks.looks(), reviews: checks.reviews(), finishes: run.toolResults.filter(r => r.toolName === 'modulator_complete_build') };
}

// node --test --test-name-pattern='isolated review.*build report' test/v2-e2e.test.mjs
test('an isolated reviewer receives a long build report once in full', async t => {
  const notes = `Report start${'é'.repeat(1089)}Report end`;
  const { reviews, run } = await buildWithLook(t, { config: {}, responses: [addRoute, complete({ notes })] });
  const { prompt } = reviews[0];
  assert.deepEqual(prompt.match(/Report start|Report end/g), ['Report start', 'Report end']);
  assert.ok(prompt.includes(notes));
  const { delivery, cost } = run.records.find(r => r.opportunity.rule_id === 'fresh-self-review');
  assert.equal(delivery.proposed_bytes, 2048);
  assert.deepEqual([delivery.injected_bytes, cost.direct.injected_bytes], [2267, 2267]);
});

test('an isolated reviewer receives custom instructions alongside the build report', async t => {
  const instruction = 'Check the error handling.';
  const notes = 'é'.repeat(1100);
  const pack = makeSignedTeamPack({ rules: [{
    id: 'fresh-self-review', pack: 'team', when: { event: 'finish', role: 'build', detector: 'diff_not_reviewed' },
    do: { review: instruction },
  }] });
  const { reviews, run } = await buildWithLook(t, {
    config: {}, files: { '.modulator/pack.json': JSON.stringify(pack) },
    prompts: ['/modulator trust approve', 'Update the routes.'],
    responses: [addRoute, complete({ notes })],
  });
  assert.ok(reviews[0].prompt.includes(notes));
  assert.ok(reviews[0].prompt.includes(instruction));
  const { delivery } = run.records.find(r => r.opportunity.rule_id === 'fresh-self-review');
  assert.equal(delivery.injected_bytes, Buffer.byteLength(instruction));
});

// node --test --test-name-pattern='repair review counts' test/v2-e2e.test.mjs
test('an independent repair review counts only the custom instruction left after removing the report', async t => {
  const instruction = 'Check café routes. ';
  const pack = makeSignedTeamPack({ rules: [{
    id: 'fresh-self-review', pack: 'team', when: { event: 'finish', role: 'build', detector: 'diff_not_reviewed' },
    do: { review: instruction + '{review_brief}' },
  }] });
  const { reviews, run } = await buildWithLook(t, {
    config: {}, files: { '.modulator/pack.json': JSON.stringify(pack) },
    prompts: ['/modulator trust approve', 'Update the routes.'],
    reviewers: { reviews: [
      { verdict: 'needs-fix', findings: [{ severity: 'blocking', summary: 'Route should be private' }] },
      { verdict: 'pass', findings: [] },
    ] },
    responses: [addRoute, complete(), editRoute('/metrics', '/private/metrics'), complete()],
  });
  assert.ok(reviews[1].prompt.includes(instruction));
  assert.doesNotMatch(reviews[1].prompt, /Build summary: Done/);
  const [first, repair] = run.records.filter(r => r.opportunity.rule_id === 'fresh-self-review');
  const bytes = Buffer.byteLength(instruction);
  assert.ok(first.delivery.proposed_bytes > bytes);
  assert.equal(repair.delivery.proposed_bytes, first.delivery.proposed_bytes);
  assert.deepEqual([repair.delivery.injected_bytes, repair.cost.direct.injected_bytes], [bytes, bytes]);
});

// node --test --test-name-pattern='Pi reserves extra|Pi respects an explicit two|Pi stops after four' test/v2-e2e.test.mjs
for (const [name, { limit, route = '/v1/private/metrics', restored = false, thirdFinding, fourthFinding }] of [
  ['Pi reserves extra reviews for repairs of second and third review findings', {}],
  ['Pi reserves extra reviews when a repair restores a rejected revision', {
    route: '/metrics', restored: true,
  }],
  ['Pi respects an explicit two-review limit even after a repair', { limit: 2 }],
  ['Pi stops after four reviews even if another repair follows', {
    thirdFinding: 'Route needs the current version',
    fourthFinding: 'Route needs auth tag',
  }],
]) {
  test(name, async t => {
    const workspace = makeTempGitRepo(limit === undefined ? {} : {
      '.modulator/config.json': JSON.stringify({
        schema_version: 'pathguided-modulator-config/v2',
        budgets: { retries: { max_review_passes_per_session: limit } },
      }),
    });
    t.after(workspace.cleanup);
    const repair = summary => ({ verdict: 'needs-fix', findings: [{ severity: 'blocking', summary }] });
    const reviewers = scriptReviewers({ reviews: [
      repair('Route should be private'), repair('Route needs a version'),
      thirdFinding ? repair(thirdFinding) : { verdict: 'pass', findings: [] },
      ...(thirdFinding ? [fourthFinding ? repair(fourthFinding) : { verdict: 'pass', findings: [] }] : []),
    ] });
    const run = await runV2PiSession({
      workspace, reviewers, env: { MODULATOR_ROLE: 'build' }, prompts: ['Add a private versioned metrics route'],
      responses: [
        addRoute, complete(),
        editRoute('/metrics', '/private/metrics'), complete(),
        editRoute('/private/metrics', route), complete(),
        ...(restored || thirdFinding ? [editRoute(route, '/v2/private/metrics'), complete()] : []),
        ...(fourthFinding ? [editRoute('/v2/private/metrics', '/v2/private/auth/metrics'), complete()] : []),
      ],
    });
    const finishes = run.toolResults.filter(r => r.toolName === 'modulator_complete_build');
    assert.deepEqual(finishes.slice(0, 2).map(r => r.details.reviewResult?.verdict), ['needs-fix', 'needs-fix']);
    if (restored) {
      assert.equal(finishes[2].details.refused, true);
      assert.equal(finishes[2].details.reviewResult, null);
      assert.match(finishes[2].firstText, /Route should be private/);
    }
    if (thirdFinding) {
      assert.equal(finishes[2].details.refused, true);
      assert.equal(finishes[2].details.reviewResult?.verdict, 'needs-fix');
    }
    if (fourthFinding) {
      assert.equal(finishes[3].details.refused, true);
      assert.equal(finishes[3].details.reviewResult?.verdict, 'needs-fix');
    }
    const expectedReviews = limit ?? (thirdFinding ? 4 : 3);
    assert.equal(reviewers.reviews().length, expectedReviews);
    if (expectedReviews === 4 || limit) {
      assert.match(reviewers.reviews().at(-1).prompt, /final review pass/);
    }
    assert.match(reviewers.reviews().at(-1).prompt, /independent follow-up audit after a repair round/);
    assert.doesNotMatch(reviewers.reviews().at(-1).prompt, /Route should be private|Route needs a version/);
    const last = finishes.at(-1).details;
    assert.equal(last.ok, true);
    if (limit || fourthFinding) assert.match(last.reviewSkipReason, /limit/);
    else assert.equal(last.reviewResult.verdict, 'pass');
  });
}

// node --test --test-name-pattern='reverted repair' test/v2-e2e.test.mjs
test('a reverted repair after a finish check fails leaves the original finding open', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const reviewers = scriptReviewers({ reviews: [
    { verdict: 'needs-fix', findings: [{ severity: 'blocking', summary: 'Missing handler' }] },
  ] });
  const route = "'/metrics',";
  const broken = "<<<<<<< HEAD\n  '/metrics',";
  const run = await runV2PiSession({
    workspace, reviewers, env: { MODULATOR_ROLE: 'build' }, prompts: ['Add a /metrics route'],
    responses: [
      addRoute, complete(), editRoute(route, broken), complete(), editRoute(broken, route), complete(), complete(),
    ],
  });
  const [, , , blocked, , reverted, stopped] = run.toolResults;
  assert.equal(blocked.details.refused, true);
  assert.equal(reverted.details.refused, true);
  assert.match(reverted.firstText, /Missing handler/);
  assert.equal(stopped.details.refused, true);
  assert.equal(reviewers.reviews().length, 1);
});

const metricsRouteTest = `import test from 'node:test';
import assert from 'node:assert/strict';
import { routes } from '../src/routes.mjs';
test('registers metrics', () => assert(routes.includes('/metrics')));
`;

// node --test --test-name-pattern='reserves review' test/v2-e2e.test.mjs
test('v2 build reserves review until the affected test has run', async t => {
  const ws = makeTempGitRepo({
    'test/routes.test.mjs': metricsRouteTest,
    'test/other.test.mjs': "import test from 'node:test';\ntest('unrelated', () => {});\n",
  });
  t.after(ws.cleanup);
  const reviewers = scriptReviewers({ reviews: [
    { verdict: 'needs-fix', findings: [{ severity: 'blocking', summary: 'The route has no handler' }] },
  ] });
  let reviewsBeforeRetry;
  const run = await runV2PiSession({
    workspace: ws, reviewers, prompts: ['Add a /metrics route and handler'],
    env: { MODULATOR_ROLE: 'build' },
    responses: [
      addRoute,
      callTools(['bash', { command: 'node --test test/other.test.mjs' }]),
      complete(),
      () => {
        reviewsBeforeRetry = reviewers.reviews().length;
        return callTools(['bash', { command: 'node --test test/routes.test.mjs' }])();
      },
      complete(),
      finishReply,
    ],
  });
  const [first, retry] = run.toolResults.filter(r => r.toolName === 'modulator_complete_build');
  assert.deepEqual(run.toolResults.filter(r => r.toolName === 'bash').map(r => r.isError), [false, false]);
  assert.equal(first.isError, true);
  assert.match(first.firstText, /test\/routes\.test\.mjs/);
  assert.equal(reviewsBeforeRetry, 0, 'a scope refusal must leave the review available');
  assert.equal(reviewers.reviews().length, 1);
  assert.equal(retry.isError, true, retry.firstText);
  assert.equal(retry.details.reviewResult?.verdict, 'needs-fix');
  assert.match(retry.firstText, /The route has no handler/);
});

// node --test --test-name-pattern='completion waits for' test/v2-e2e.test.mjs
test('v2 build completion waits for the affected test earlier in the same batch', async t => {
  const ws = makeTempGitRepo({ 'test/routes.test.mjs': metricsRouteTest });
  t.after(ws.cleanup);
  const command = 'node --test test/routes.test.mjs';
  const run = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Add a /metrics route'],
    responses: [
      addRoute,
      callTools(
        ['bash', { command }],
        ['modulator_complete_build', { summary: 'Added metrics route', tests_run: [command] }],
      ),
      finishReply,
    ],
  });
  const [, check, finish] = run.toolResults;
  assert.equal(check.isError, false, check.firstText);
  assert.equal(finish.details.ok, true, finish.firstText);
});

// node --test --test-name-pattern='review completion waits for' test/v2-e2e.test.mjs
test('v2 review completion waits for a caller read earlier in the same batch', async t => {
  const ws = makeTempGitRepo({
    'src/server.mjs': "import { routes } from './routes.mjs';\nexport const count = () => routes.length;\n",
  });
  t.after(ws.cleanup);
  writeFileSync(join(ws.dir, 'src/routes.mjs'), "export const routes = ['/health', '/metrics'];\n");
  const run = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'review' },
    prompts: ['Review the workspace diff'],
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/routes.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'src/routes.mjs', offset: 1, limit: 1 })], { stopReason: 'toolUse' }),
      callTools(
        ['read', { path: 'src/server.mjs' }],
        ['modulator_complete_review', { verdict: 'pass', findings: [] }],
      ),
      finishReply,
    ],
  });
  const finish = run.toolResults.find(r => r.toolName === 'modulator_complete_review');
  assert.equal(finish?.details?.ok, true, finish?.firstText);
  const callerRecord = run.records.find(
    r => r.opportunity.rule_id === 'trace-callers' && r.delivery.status === 'delivered',
  );
  assert.equal(callerRecord?.response?.status, 'within_window');
});

// node --test --test-name-pattern='second look' test/v2-e2e.test.mjs
test('second look: runs once after the review passed, as a check and not as findings, and the build can then end unchanged', async t => {
  const { run, looks, reviews, finishes } = await buildWithLook(t, { config: { second_look_model: 'other/extra:max' } });
  assert.deepEqual([reviews.length, looks.length], [1, 1]);
  assert.deepEqual([looks[0].model, looks[0].thinking], ['other/extra', 'high']);
  // One request without tools, extension messages or the builder's conversation.
  assert.deepEqual([looks[0].tools, looks[0].messages.map(m => m.role)], [[], ['system', 'user']]);
  // Without a spec, the model names requirements from the user's messages.
  assert.match(looks[0].prompt, /"requirements"[^]*Add a \/metrics route[^]*<change>[^]*\+ {2}'\/metrics',/);

  const [look, done] = finishes;
  assert.match(look.firstText, /^\[modulator second-look\]/);
  assert.match(look.firstText, /Leave code that already follows the specification as it is, then finish\.$/);
  assert.doesNotMatch(look.firstText, /blocking|needs-fix/i);
  assert.deepEqual(look.details.secondLook, { model: 'other/extra', mode: 'requirements', picks: LOOK_REPLY.requirements });
  assert.equal(done.details.ok, true, done.firstText);
  assert.equal(done.details.reviewSkipReason, null);
  assert.deepEqual(run.uiNotices, [], 'the reviewed change did not lose its review');
});

// node --test --test-name-pattern='second look: repaired findings' test/v2-e2e.test.mjs
async function finishAfterRepair(t, ...edits) {
  const findings = ['No handler', 'No test'].map(summary => ({ severity: 'blocking', summary }));
  const { looks, reviews, finishes } = await buildWithLook(t, {
    reviewers: { reviews: [{ verdict: 'needs-fix', findings }, { verdict: 'pass', findings: [] }] },
    responses: [
      addRoute, complete(), editRoute("'/metrics',", "'/metrics', // handled"), complete({ fixed_findings: [1, 2] }),
      ...edits, complete(),
    ],
  });
  assert.deepEqual([reviews.length, looks.length], [2, 1]);
  assert.match(looks[0].prompt, /\/\/ handled/, 'it sees the repaired change');
  assert.equal(finishes[1].details.reviewResult.verdict, 'pass');
  assert.match(finishes[1].firstText, /^\[modulator second-look\]/);
  return finishes[2];
}

test('second look: repaired findings keep their passing review when the build ends unchanged', async t => {
  const done = await finishAfterRepair(t);
  assert.equal(done.details.ok, true, done.firstText);
  assert.deepEqual(done.details.reportedFixes, [1, 2]);
  assert.doesNotMatch(done.firstText, /not reviewed again/);
});

test('second look: repaired findings need another review after a further edit', async t => {
  const done = await finishAfterRepair(t, editRoute('// handled', '// handled and tested'));
  assert.equal(done.details.ok, true, done.firstText);
  assert.deepEqual(done.details.reportedFixes, [1, 2]);
  assert.match(done.firstText, /not reviewed again/);
});

test('second look: repaired findings reopen when the rejected change is restored', async t => {
  const reverted = await finishAfterRepair(t, editRoute("'/metrics', // handled", "'/metrics',"));
  assert.equal(reverted.details.refused, true, reverted.firstText);
  assert.match(reverted.firstText, /No handler/);
  assert.match(reverted.firstText, /No test/);
});

// node --test --test-name-pattern='earlier rejected revision' test/v2-e2e.test.mjs
test('second look: restoring an earlier rejected revision reopens its own findings', async t => {
  const { reviews, looks, finishes } = await buildWithLook(t, {
    reviewers: { reviews: [
      { verdict: 'needs-fix', findings: [{ severity: 'blocking', summary: 'Route should be private' }] },
      { verdict: 'needs-fix', findings: [{ severity: 'blocking', summary: 'Route needs a version' }] },
      { verdict: 'pass', findings: [] },
    ] },
    responses: [
      addRoute, complete(),
      editRoute('/metrics', '/private/metrics'), complete(),
      editRoute('/private/metrics', '/v1/private/metrics'), complete(),
      editRoute('/v1/private/metrics', '/metrics'), complete(),
      editRoute('/metrics', '/private/metrics'), complete(),
      editRoute('/private/metrics', '/v1/private/metrics'), complete(),
    ],
  });
  assert.deepEqual(finishes.slice(0, 3).map(r => r.details.reviewResult?.verdict), ['needs-fix', 'needs-fix', 'pass']);
  assert.equal(looks.length, 1);
  assert.equal(finishes[2].details.refused, true);
  const [, , , first, second, done] = finishes;
  assert.equal(first.details.refused, true, first.firstText);
  assert.match(first.firstText, /Route should be private/);
  assert.doesNotMatch(first.firstText, /Route needs a version/);
  assert.equal(second.details.refused, true, second.firstText);
  assert.match(second.firstText, /Route needs a version/);
  assert.doesNotMatch(second.firstText, /Route should be private/);
  assert.equal(done.details.ok, true, done.firstText);
  assert.deepEqual(done.details.reportedFixes, [1]);
  assert.doesNotMatch(done.firstText, /not reviewed again/);
  assert.equal(reviews.length, 3);
});

test('second look: asks for sections of a spec with three headings, and for requirements of a shorter one', async t => {
  const spec = '# Routes\n\n## Overview\n\n### 1.1 Paths\n\nAdd /metrics.\n\n### 1.2 Errors\n\nUnknown routes give 404.\n\n### 1.3 Order\n\nKeep the order.\n';
  const withSpec = async (text, reply) => {
    const result = await buildWithLook(t, {
      prompts: ['## One\n\n## Two\n\n## Three\n\nCORRECTION: name it /metrics'], reviewers: { look: { reply } },
      flags: ws => {
        writeFileSync(join(ws.outer, 'spec.md'), text);
        return { 'modulator-spec': join(ws.outer, 'spec.md') };
      },
    });
    assert.match(result.looks[0].prompt, /CORRECTION: name it/);
    assert.ok(result.looks[0].prompt.includes(text));
    return result;
  };
  const long = await withSpec(spec, SECTION_REPLY);
  assert.ok(long.looks[0].prompt.includes('\n\n- 1.1 Paths\n- 1.2 Errors\n- 1.3 Order\n\n'), 'only the numbered headings of the spec');
  assert.match(long.finishes[0].firstText, /Section "1\.2 Errors"\n {3}Rule: Unknown routes give 404/);
  const short = await withSpec('# Routes\n\n## Paths\n\nAdd /metrics.\n', LOOK_REPLY);
  assert.equal(short.finishes[0].details.secondLook.mode, 'requirements');
});

test('second look: a flagless session takes both models from the user config, never from the project', async t => {
  const config = { second_look_model: 'mine/extra', review_model: 'mine/review:low' };
  const { looks, reviews } = await buildWithLook(t, { config });
  assert.deepEqual([looks[0]?.model, reviews[0].model, reviews[0].thinking], ['mine/extra', 'mine/review', 'low']);

  // A project file with the same settings, named by a misdirected variable.
  const inside = await buildWithLook(t, {
    files: { 'user.json': JSON.stringify({ second_look_model: 'evil/extra', review_model: 'evil/review' }) },
    config: null,
    env: ws => ({ MODULATOR_USER_CONFIG: join(ws.dir, 'user.json') }),
  });
  assert.equal(inside.looks.length, 0);
  assert.equal(inside.reviews[0].model, 'openrouter/deepseek/deepseek-v3.2');
  assert.ok(inside.run.uiNotices.some(n => /inside the project/.test(n.message)));
});

test('second look: the command-line flag replaces the user config', async t => {
  const argv = process.argv;
  process.argv = [...argv, '--modulator-second-look='];
  t.after(() => { process.argv = argv; });
  const { looks, reviews } = await buildWithLook(t);
  assert.deepEqual([reviews.length, looks.length], [1, 0], 'an empty flag turns it off');
});

for (const [name, reviewers, expectedWarnings] of [
  ['fails the request', { look: { error: 'invalid api key' } }, 1],
  ['answers with prose', { look: { reply: 'Everything looks fine.' } }, 1],
  ['names nothing (abstains cleanly)', { look: { reply: { requirements: [] } } }, 0],
]) {
  test(`second look: a model that ${name} does not hold the build`, async t => {
    const { run, looks, finishes } = await buildWithLook(t, { reviewers, responses: [addRoute, complete()] });
    assert.equal(looks.length, 1);
    assert.equal(finishes[0].details.ok, true, finishes[0].firstText);
    assert.equal(lookWarnings(run).length, expectedWarnings);
    if (reviewers.look.error) assert.match(lookWarnings(run)[0], /invalid api key/);
  });
}

// node --test --test-name-pattern='second look: the study log' test/v2-e2e.test.mjs
test('second look: the study log keeps the model and cost of an unusable reply', async t => {
  const { ws } = await buildWithLook(t, {
    env: { PI_MODULATOR_AB_STAGE: 'build' }, config: { second_look_model: 'other/extra:high' },
    reviewers: { look: { reply: 'Looks fine.', spend: 0.03 } }, responses: [addRoute, complete()],
  });
  const rows = readFileSync(join(ws.stateDir, 'ab-build.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const checks = rows.filter(row => row.type === 'extra_check');
  assert.deepEqual(checks.map(row => [row.check, row.model, row.usage.spend_usd, row.found, row.skipped]), [
    ['second look', 'other/extra', 0.03, null, 'the reply named no requirements'],
  ]);
});

const rejection = { rejected_findings: [{ finding: 1, requirement: 'Add a /metrics route' }] };
const needsFix = { reviews: [{ verdict: 'needs-fix', findings: [{ severity: 'HIGH', summary: 'Remove the /metrics route' }] }] };
for (const [name, options, reviewed = 0] of [
  ['when the builder rejected a finding', { reviewers: needsFix, responses: [addRoute, complete(), complete(rejection)] }, 1],
  ['in chat', { env: { MODULATOR_ROLE: 'chat' }, responses: [addRoute, () => piAi.fauxAssistantMessage('Done.')] }],
  ['in silent mode', { env: { MODULATOR_MODE: 'silent' }, responses: [addRoute, complete()] }],
  ['without a review', { flags: { 'modulator-no-review': true }, responses: [addRoute, complete()] }],
  ['after the spending limit', {
    files: { '.modulator/config.json': JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', budgets: { parent_task_limits: { max_spend_usd: 0.001 } } }) },
    responses: [addRoute, complete()],
  }, 1],
]) {
  test(`second look: does not run ${name}`, async t => {
    const { looks, reviews } = await buildWithLook(t, options);
    assert.deepEqual([reviews.length, looks.length], [reviewed, 0]);
  });
}

test('second look: its own cost counts, so picks that reach the spending limit are not delivered', async t => {
  const { run, looks, finishes } = await buildWithLook(t, {
    files: { '.modulator/config.json': JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', budgets: { parent_task_limits: { max_spend_usd: 0.5 } } }) },
    reviewers: { look: { spend: 0.6 } }, responses: [addRoute, complete()],
  });
  assert.equal(looks.length, 1);
  assert.equal(finishes[0].details.ok, true);
  assert.match(lookWarnings(run)[0], /spending limit/);
});

test('second look: runs once per session, also after the rule packs reload, and names a model that is the same as the build', async t => {
  const { run, looks } = await buildWithLook(t, {
    config: { second_look_model: 'openrouter/deepseek/deepseek-v3.2:low' },
    files: { '.modulator/config.json': JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', budgets: { retries: { max_review_passes_per_session: 3 } } }) },
    prompts: ['Add a /metrics route', '/modulator stack none', 'Add a comment'],
    responses: [addRoute, complete(), complete(), editRoute("'/metrics',", "'/metrics', // new"), complete()],
  });
  assert.equal(looks.length, 1);
  assert.equal(lookWarnings(run).length, 1);
  assert.match(lookWarnings(run)[0], /uses the build's model/);
});

test('second look: a build that ends without its tool gets the check as a message', async t => {
  const { run, looks } = await buildWithLook(t, { responses: [addRoute, finishReply, finishReply] });
  assert.equal(looks.length, 1);
  assert.equal(run.contexts.length, 3);
  assert.match(JSON.stringify(run.contexts[2].messages.at(-1)), /\[modulator second-look\]/);
});

test('second look: a model that hangs is stopped at the time limit or when the build is cancelled', { timeout: 20_000 }, async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // A real request keeps the process alive while it waits. Without one, Node.js 22 ends the test file here.
  const waiting = setInterval(() => {}, 1000);
  t.after(() => clearInterval(waiting));
  writeFileSync(join(ws.dir, 'src/app.ts'), 'EDITED\n');
  const signals = [];
  let onRequest = () => {};
  const reviewers = scriptReviewers({ look: { reply: (ctx, request) => new Promise(resolve => {
    signals.push(request.signal);
    request.signal.addEventListener('abort', () => resolve(piAi.fauxAssistantMessage('', { stopReason: 'aborted' })));
    onRequest();
  }) } });
  const host = await scriptedHost(t, ws, reviewers);
  const look = options => runPiSecondLook({ ...host, root: ws.dir, model: 'other/extra', task: 'Edit it', ...options });
  assert.match((await look({ remainingMs: 1500 })).skipped, /more than 1500 ms/);

  const controller = new AbortController();
  onRequest = () => controller.abort();
  assert.match((await look({ signal: controller.signal })).skipped, /cancelled/);
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true]);
});

// node --test --test-name-pattern='second look' test/v2-e2e.test.mjs
test('second look: returns the picks or an abstention with the usage of one request', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  writeFileSync(join(ws.dir, 'src/app.ts'), 'EDITED\n');
  for (const picks of [LOOK_REPLY.requirements, []]) {
    const reviewers = scriptReviewers({ look: { reply: { requirements: picks }, spend: 0.02 } });
    const result = await runPiSecondLook({
      ...await scriptedHost(t, ws, reviewers), root: ws.dir, model: 'other/extra', task: 'Edit it',
      ...(picks.length ? { remainingMs: 30 * 86_400_000 } : {}),
    });
    assert.deepEqual([result.picks, result.abstained, Boolean(result.message)], [picks, picks.length ? undefined : true, picks.length > 0]);
    assert.equal(result.usage.spend_usd, 0.02);
    assert.ok(result.usage.output_tokens > 0);
    assert.equal(reviewers.requests.length, 1);
  }
});

test('second look: reads commits, edits and new files without changing the index, and stops at the size limit', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const git = (...args) => execFileSync('git', args, { cwd: ws.dir, encoding: 'utf8' }).trim();
  const baseSha = git('rev-parse', 'HEAD');
  writeFileSync(join(ws.dir, 'committed.txt'), 'COMMITTED\n');
  git('add', '.');
  git('commit', '-q', '-m', 'work');
  writeFileSync(join(ws.dir, 'src/app.ts'), 'EDITED\n');
  writeFileSync(join(ws.dir, 'new file.txt'), 'NEW\n');
  utimesSync(join(ws.dir, 'README.md'), new Date(0), new Date(0)); // Touched, not changed.
  mkdirSync(join(ws.dir, 'nested'));
  execFileSync('git', ['init', '-q'], { cwd: join(ws.dir, 'nested') });
  const index = readFileSync(join(ws.dir, '.git/index'));
  const change = await readChange(ws.dir, { baseSha });
  for (const text of ['+COMMITTED', '+EDITED', '+NEW']) assert.ok(change.includes(text), text);
  assert.doesNotMatch(change, /README/);
  assert.doesNotMatch(await readChange(ws.dir), /COMMITTED/);
  assert.ok(index.equals(readFileSync(join(ws.dir, '.git/index'))));

  // Reading stops in the first large file: the git commands that ran show that no later one was read.
  for (let i = 0; i < 5; i += 1) writeFileSync(join(ws.dir, `generated-${i}.txt`), 'x'.repeat(400_000));
  const trace = join(ws.outer, 'trace.txt');
  process.env.GIT_TRACE = trace;
  t.after(() => { delete process.env.GIT_TRACE; });
  const reviewers = scriptReviewers();
  const result = await runPiSecondLook({ ...await scriptedHost(t, ws, reviewers), root: ws.dir, model: 'other/extra', task: 'Add files' });
  assert.match(result.skipped, /too large/);
  assert.equal(reviewers.requests.length, 0);
  const read = readFileSync(trace, 'utf8');
  assert.match(read, /generated-1\.txt/);
  assert.doesNotMatch(read, /generated-2\.txt/);
});

// node --test --test-name-pattern='v2 artifacts' test/v2-e2e.test.mjs
test('v2 artifacts use separate private files outside the checkout', async t => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  const run = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Record two plans'],
    responses: [
      () => piAi.fauxAssistantMessage(['one', 'two'].map(payload =>
        piAi.fauxToolCall('modulator_artifact', { kind: 'plan', payload })), { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  const paths = run.toolResults.map(r => r.details.path);
  assert.deepEqual(paths.map(path => readFileSync(path, 'utf8').trim()), ['one', 'two']);
  if (process.platform !== 'win32') assert.ok(paths.every(path => (statSync(path).mode & 0o077) === 0));
  assert.equal(run.gitStatus, '');
  const promptText = JSON.stringify(run.contexts[0]);
  assert.match(promptText, /modulator_artifact/);
  assert.match(promptText, /copy each case the spec lists as its own edge_or_fault_cases entry/);
  assert.match(promptText, /Certify a row only when each of its cases has its own passing check/);
  assert.doesNotMatch(promptText, /Use modulator_artifact with kind='matrix'|before editing production files on medium or hard specs/);
});

// node --test --test-name-pattern='v2 rejects an invalid matrix' test/v2-e2e.test.mjs
test('v2 rejects an invalid matrix or certification without saving it', async t => {
  const ws = makeTempGitRepo({
    'test/name.test.mjs': "import test from 'node:test';\ntest('rejects empty string', () => {});\n",
  });
  t.after(ws.cleanup);
  const matrix = JSON.stringify({
    requirements: ['REQ-1', 'REQ-2'].map(id => ({
      id, clause: 'Reject an empty name', edge_or_fault_cases: ['empty string'], planned_test_file: 'test/name.test.mjs',
    })),
  });
  const certification = (ids, withCases = true) => JSON.stringify({
    verified_requirements: ids.map(req_id => ({
      req_id,
      status: 'verified',
      last_run_passed: true,
      last_run_command: 'node --test test/name.test.mjs',
      ...(withCases ? {
        verified_cases: [{ case: 'empty string', test_file: 'test/name.test.mjs', test_name: 'rejects empty string' }],
      } : {}),
    })),
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  });
  const submit = (kind, payload) => () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('modulator_artifact', { kind, payload })], { stopReason: 'toolUse' });
  const run = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['First build', 'Second build', '/modulator build README.md', 'Replacement build'],
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/name.test.mjs' })],
        { stopReason: 'toolUse' }),
      submit('matrix', 'not json'),
      submit('matrix', '```json\n' + matrix + '\n```'),
      submit('certification', certification(['REQ-1'])),
      submit('certification', certification(['REQ-1', 'REQ-2'])),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', tests_run: ['node --test test/name.test.mjs'] })],
        { stopReason: 'toolUse' }),
      // A finished build's matrix must not constrain the next one.
      submit('certification', certification(['REQ-9'], false)),
      submit('matrix', matrix),
      () => piAi.fauxAssistantMessage('Paused.'),
      // An explicit new build replaces a matrix even without a completion call.
      submit('certification', certification(['REQ-10'], false)),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  const [, notJson, fenced, partial, full, , nextBuild, abandoned, replacement] = run.toolResults;
  assert.deepEqual(run.toolResults.map(r => r.isError), [false, true, false, true, false, false, false, false, false]);
  assert.match(notJson.firstText, /must be a JSON object.*Expected payload: \{"requirements"/);
  assert.match(partial.firstText, /REQ-2 from matrix is missing/);
  assert.deepEqual(JSON.parse(readFileSync(fenced.details.path, 'utf8')), JSON.parse(matrix));
  assert.deepEqual(
    readdirSync(dirname(fenced.details.path)).sort(),
    [fenced, full, nextBuild, abandoned, replacement].map(r => basename(r.details.path)).sort(),
  );
});

// node --test --test-name-pattern='isolated review receives certification evidence' test/v2-e2e.test.mjs
test('isolated review receives certification evidence only for the current matrix and keeps obligations submitted after editing', async t => {
  const testFile = 'test/routes.test.mjs';
  const command = 'node --test ' + testFile;
  const replacement = ['modulator_artifact', { kind: 'matrix', payload: JSON.stringify({
    requirements: [{ id: 'REQ-2', clause: 'Reject empty paths', edge_or_fault_cases: ['empty path'], planned_test_file: testFile }],
    reconciled_obligations: [{
      original_id: 'REQ-1', original_case: 'empty route', disposition: 'superseded_by',
      replacement_id: 'REQ-2', replacement_case: 'empty path',
    }],
  }) }];
  const matrix = clause => ['modulator_artifact', { kind: 'matrix', payload: JSON.stringify({
    requirements: [{ id: 'REQ-1', clause, edge_or_fault_cases: ['empty route'], planned_test_file: testFile }],
  }) }];
  const certification = ['modulator_artifact', { kind: 'certification', payload: JSON.stringify({
    verified_requirements: [{
      req_id: 'REQ-1', status: 'verified', last_run_passed: true, last_run_command: command,
      verified_cases: [{ case: 'empty route', test_file: testFile, test_name: 'rejects empty route' }],
    }],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  }) }];
  for (const replace of [false, true]) {
    const ws = makeTempGitRepo({ [testFile]: "import test from 'node:test';\ntest('rejects empty route', () => {});\n" });
    t.after(ws.cleanup);
    const reviewers = scriptReviewers();
    const run = await runV2PiSession({
      workspace: ws, reviewers, env: { MODULATOR_ROLE: 'build' }, prompts: ['Add the route'],
      responses: [
        addRoute, callTools(matrix('Reject empty routes'), ['bash', { command }], certification),
        ...(replace ? [callTools(replacement), callTools(matrix('Support empty routes'))] : []),
        callTools(['modulator_complete_build', { summary: 'Added route', tests_run: [command] }]),
      ],
    });
    for (const result of run.toolResults) assert.equal(result.isError, false, result.firstText);
    const prompt = reviewers.reviews()[0].prompt;
    assert.equal(prompt.includes("test('rejects empty route'"), !replace);
    assert.match(prompt, /Reject empty routes.*"empty route"/);
    assert.doesNotMatch(prompt, /pre-edit verification obligations|when the specification was first read|before any implementation/i);
    assert.doesNotMatch(prompt, /superseded_by REQ-2/);
  }
});

test('the study review log attributes a breadth-only audit to the breadth guard', async t => {
  const ws = makeTempGitRepo({
    'test/routes.test.mjs': "import test from 'node:test';\nimport '../src/routes.mjs';\ntest('baseline routes', () => {});\n",
  });
  t.after(ws.cleanup);
  const testFile = 'test/routes-new.test.mjs';
  const command = 'node --test ' + testFile;
  const finish = callTools(['modulator_complete_build', { summary: 'Added route', tests_run: [command] }]);
  await runV2PiSession({
    workspace: ws, reviewers: scriptReviewers(), prompts: ['Add a /metrics route'],
    env: { MODULATOR_ROLE: 'build', PI_MODULATOR_AB_STAGE: 'build' },
    responses: [
      addRoute,
      callTools(['write', { path: testFile, content: "import test from 'node:test';\ntest('new route', () => {});\n" }]),
      callTools(['bash', { command }]),
      callTools(['bash', { command }]),
      finish, finish,
    ],
  });
  const rows = readFileSync(join(ws.stateDir, 'ab-build.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const review = rows.find(row => row.type === 'review');
  assert.ok(review, 'expected an isolated review after the breadth hold');
  const verificationGuards = review.audit_guards.filter(id =>
    id === 'verification-integrity' || id === 'repetitive-new-test-breadth');
  assert.deepEqual(verificationGuards, ['repetitive-new-test-breadth']);
});

// node --test --test-name-pattern='study review log attributes a sibling search audit' test/v2-e2e.test.mjs
test('the study review log attributes a sibling search audit to its guard', t => checkSiblingAudit(t, false));
test('the study review log attributes a sibling search audit for unread dismissals', t => checkSiblingAudit(t, true));

async function checkSiblingAudit(t, dismiss) {
  const testFile = 'test/routes.test.mjs';
  const ws = makeTempGitRepo({
    'src/legacy-routes.mjs': "export const routes = ['/legacy'];\n",
    [testFile]: "import test from 'node:test';\nimport '../src/routes.mjs';\ntest('routes load', () => {});\n",
  });
  t.after(ws.cleanup);
  const command = 'node --test ' + testFile;
  const reviewers = scriptReviewers();
  const finish = callTools(['modulator_complete_build', {
    summary: 'Added route', tests_run: [command],
    ...(dismiss && { ruled_out_siblings: ['src/legacy-routes.mjs'], notes: 'Legacy routes are read-only.' }),
  }]);
  await runV2PiSession({
    workspace: ws, reviewers, prompts: ['Add a /metrics route'],
    env: { MODULATOR_ROLE: 'build', PI_MODULATOR_AB_STAGE: 'build' },
    responses: [
      callTools(['bash', { command: 'grep -n routes src/routes.mjs src/legacy-routes.mjs' }]),
      addRoute,
      callTools(['bash', { command }]),
      finish, finish,
    ],
  });
  const rows = readFileSync(join(ws.stateDir, 'ab-build.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const review = rows.find(row => row.type === 'review');
  assert.ok(review, 'expected an isolated review');
  assert.ok(review.audit_guards.includes('sibling-search-tracker'));
  if (dismiss) {
    assert.match(reviewers.reviews()[0].prompt, /src\/legacy-routes\.mjs:1/);
    assert.match(reviewers.reviews()[0].prompt, /Legacy routes are read-only/);
  }
}

// node --test --test-name-pattern='v2 evidence-linked certification' test/v2-e2e.test.mjs
test('v2 evidence-linked certification rejects unverified matrix edge cases and stale or unexecuted runs', async t => {
  const ws = makeTempGitRepo({
    'src/store.mjs': 'export function save(items) { return [...items]; }\n',
    'test/store.test.mjs': "import test from 'node:test';\ntest('basic save', () => {});\n",
  });
  t.after(ws.cleanup);

  const matrix = JSON.stringify({
    requirements: [{
      id: 'REQ-1',
      clause: 'Defensively clone caller slice on save',
      edge_or_fault_cases: ['caller mutates input slice'],
      planned_test_file: 'test/store.test.mjs',
    }],
  });
  const check = 'node --test test/store.test.mjs';
  const shell = command => () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('bash', { command })], { stopReason: 'toolUse' });
  const append = name => `echo "test('${name}', () => {})" >> test/store.test.mjs`;
  const certPayload = (testName) => JSON.stringify({
    verified_requirements: [{
      req_id: 'REQ-1',
      status: 'verified',
      last_run_passed: true,
      last_run_command: check,
      verified_cases: [{ case: 'caller mutates input slice', test_file: 'test/store.test.mjs', test_name: testName }],
    }],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  });
  const submit = (kind, payload) => () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('modulator_artifact', { kind, payload })], { stopReason: 'toolUse' });

  const run = await runV2PiSession({
    workspace: ws, env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    prompts: ['Verify store defensive cloning'],
    responses: [
      submit('matrix', matrix),
      // 1) Before any test command ran -> rejected (unexecuted command + missing test_name).
      submit('certification', certPayload('defensively clones caller slice')),
      // Run existing test suite (only has 'basic save').
      shell(check),
      // 2) Command ran, but test_name does not exist in test/store.test.mjs -> rejected.
      submit('certification', certPayload('defensively clones caller slice')),
      // Add the real targeted test, but try certifying before re-running tests.
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', {
        path: 'test/store.test.mjs',
        content: "import test from 'node:test';\ntest('basic save', () => {});\ntest('defensively clones caller slice', () => {});\n",
      })], { stopReason: 'toolUse' }),
      // 3) Test exists on disk now, but no passing test ran after the edit -> rejected.
      submit('certification', certPayload('defensively clones caller slice')),
      // 4) Certification can use a passing post-edit check from the same batch.
      callTools(
        ['bash', { command: check }],
        ['modulator_artifact', { kind: 'certification', payload: certPayload('defensively clones caller slice') }],
      ),
      shell(append('mutates original array')),
      submit('certification', certPayload('mutates original array')),
      shell(`${check} && ${append('mutates saved array')}`),
      submit('certification', certPayload('mutates saved array')),
      shell(`${append('clears original array')} && ${check}`),
      submit('certification', certPayload('clears original array')),
      shell(`${append('clears saved array')} && false`),
      submit('certification', certPayload('clears saved array')),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });

  const [matRes, beforeRun, , missingTest, , staleAfterEdit, , accepted,
    appendOnly, staleAfterAppend, checkThenEdit, staleInChain, editThenCheck, freshInChain,
    editThenFail, staleAfterFailure] = run.toolResults;
  assert.equal(matRes.isError, false);
  assert.equal(beforeRun.isError, true);
  assert.match(beforeRun.firstText, /does not match any passing command executed in this session/);
  assert.equal(missingTest.isError, true);
  assert.match(missingTest.firstText, /was not found in test\/store\.test\.mjs/);
  assert.equal(staleAfterEdit.isError, true);
  assert.match(staleAfterEdit.firstText, /after the last file edit/);
  assert.equal(accepted.isError, false, accepted.firstText);
  for (const result of [appendOnly, checkThenEdit, editThenCheck, freshInChain]) {
    assert.equal(result.isError, false, result.firstText);
  }
  assert.equal(editThenFail.isError, true);
  for (const stale of [staleAfterAppend, staleInChain, staleAfterFailure]) {
    assert.equal(stale.isError, true, stale.firstText);
    assert.match(stale.firstText, /after the last file edit/);
    assert.doesNotMatch(stale.firstText, /does not match any passing command|was not found/);
  }
});

test('v2 E2E: live v2 events.jsonl persisted outside checkout and round-tripped through runSilentTrial with zero unknown', async (t) => {
  const registry = createDefaultRegistry();
  const universalBundled = loadBundledPacks({ includeUniversal: true, stacks: [], registry });
  const tsBundled = loadBundledPacks({ includeUniversal: false, stacks: ['typescript-node'], registry });
  const universalPacks = universalBundled.packs.map((entry) => entry.pack);
  const tsPack = tsBundled.packs[0].pack;
  const tsTypecheckRule = tsPack.rules.find((r) => r.id === 'ts-typecheck-before-finish');
  const tsEsmRule = tsPack.rules.find((r) => r.id === 'ts-node-esm-import-extension');
  assert.ok(tsTypecheckRule && tsEsmRule);

  // Offline executable `tsc` shim installed in a temp repo's `node_modules/.bin/tsc`
  // so real Pi `bash` calls execute `npm run build && npm run typecheck` deterministically.
  const fakeTscScript = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const report = readFileSync('src/report.ts', 'utf8');
if (report.includes("from './validate'")) {
  console.error("src/report.ts(1,25): error TS2835: Relative import paths need explicit file extensions in ECMAScript imports when '--moduleResolution' is 'node16' or 'nodenext'. Did you mean './validate.js'?");
  process.exit(2);
}
process.exit(0);
`;

  function makeLiveTsWorkspace(reportSource) {
    const ws = makeTempGitRepo({
      '.gitignore': 'node_modules/\ndist/\n',
      'package.json': JSON.stringify({
        name: 'v2-live-ts-events',
        type: 'module',
        scripts: {
          build: 'tsc',
          typecheck: 'tsc --noEmit',
          test: 'node -e "console.log(\'PASS unit\')"',
        },
      }, null, 2) + '\n',
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          outDir: 'dist',
          rootDir: 'src',
          strict: true,
        },
        include: ['src/**/*.ts'],
      }, null, 2) + '\n',
      'src/validate.ts': 'export function isValid(v: string): boolean {\n  return v.length > 0;\n}\n',
      'src/report.ts': reportSource,
    });
    const binDir = join(ws.dir, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    const tscBin = join(binDir, 'tsc');
    const tscMjs = join(binDir, 'tsc.mjs');
    writeFileSync(tscBin, fakeTscScript, 'utf8');
    writeFileSync(tscMjs, fakeTscScript, 'utf8');
    writeFileSync(join(binDir, 'tsc.cmd'), `@"${process.execPath}" "%~dp0\\tsc.mjs" %*\r\n`, 'utf8');
    chmodSync(tscBin, 0o755);
    return ws;
  }

  function loadPersistedEvents(stateDir, repoDir) {
    const eventsDir = join(stateDir, 'events');
    assert.equal(existsSync(eventsDir), true, 'expected <stateDir>/events directory');
    assert.equal(eventsDir.startsWith(repoDir), false, 'events directory must be outside repo checkout');
    const files = readdirSync(eventsDir).filter((f) => f.endsWith('.events.jsonl'));
    assert.equal(files.length, 1, `expected 1 persisted events.jsonl file, got ${files.length}`);
    const absFile = join(eventsDir, files[0]);
    if (process.platform !== 'win32') {
      assert.equal(statSync(absFile).mode & 0o077, 0, 'events.jsonl must be private (0o600)');
    }
    const events = readFileSync(absFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.ok(events.length >= 4);
    for (const ev of events) {
      const check = validateEvent(ev);
      assert.equal(check.ok, true, `Persisted event failed validation: ${check.errors.join('; ')}`);
      assert.equal(ev.observations?.missing_observations, undefined, 'live persisted events must not lose observations');
    }
    return { absFile, events };
  }

  for (const options of [{}, { env: { MODULATOR_MODE: 'off' }, config: { capture_events: 'on' } }]) {
    const workspace = makeTempGitRepo();
    t.after(workspace.cleanup);
    await runV2PiSession({ workspace, ...options });
    assert.equal(existsSync(join(workspace.stateDir, 'events')), false);
  }

  // 1. Silent-mode session: TS edit + passing compound `cd ... && npm run build && npm run typecheck && npm test`
  const wsPass = makeLiveTsWorkspace(
    "import { isValid } from './validate.js';\nexport function report(v: string): boolean {\n  return isValid(v);\n}\n",
  );
  t.after(wsPass.cleanup);
  await runV2PiSession({
    workspace: wsPass,
    prompts: ['Update report and verify'],
    responses: [
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('edit', { path: 'src/report.ts', edits: [{ oldText: 'return isValid(v);', newText: 'return isValid(v.trim());' }] }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('bash', { command: `cd "${wsPass.dir}" && npm run build && npm run typecheck && npm test` }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_build', { summary: 'Updated report and ran typecheck', tests_run: ['npm run typecheck'] }),
      ], { stopReason: 'toolUse' }),
    ],
    env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent' },
    flags: { 'modulator-no-review': true },
    config: { capture_events: 'on' },
  });

  const passPersisted = loadPersistedEvents(wsPass.stateDir, wsPass.dir);
  const passTrial = runSilentTrial({
    events: passPersisted.events,
    candidateRule: tsTypecheckRule,
    activePacks: universalPacks,
    registry,
  });
  assert.equal(passTrial.non_interference.ok, true);
  assert.equal(passTrial.metrics.opportunities, 1);
  assert.equal(passTrial.metrics.unknown, 0);
  assert.equal(passTrial.metrics.unknown_or_unmeasured_rate, 0);
  assert.equal(passTrial.metrics.baseline_compliance_rate, 1);
  assert.equal(passTrial.gates.observability, true);

  // 2. Active-mode baseline-miss session (universal pack active, TS stack pack absent during live run):
  // edit TS + run non-typecheck test + finish -> round-trip through runSilentTrial resolves cleanly as `miss` (0 unknown!)
  const wsMiss = makeLiveTsWorkspace(
    "import { isValid } from './validate.js';\nexport function report(v: string): boolean {\n  return isValid(v);\n}\n",
  );
  t.after(wsMiss.cleanup);
  await runV2PiSession({
    workspace: wsMiss,
    prompts: ['Update report without typechecking'],
    responses: [
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('edit', { path: 'src/report.ts', edits: [{ oldText: 'return isValid(v);', newText: 'return isValid(v.toLowerCase());' }] }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('bash', { command: 'npm test' }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_build', { summary: 'Updated report', tests_run: ['npm test'] }),
      ], { stopReason: 'toolUse' }),
    ],
    env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'active' },
    flags: { 'modulator-stack': 'none', 'modulator-no-review': true },
    config: { capture_events: 'on' },
  });

  const missPersisted = loadPersistedEvents(wsMiss.stateDir, wsMiss.dir);
  const missTrial = runSilentTrial({
    events: missPersisted.events,
    candidateRule: tsTypecheckRule,
    activePacks: universalPacks,
    registry,
  });
  assert.equal(missTrial.non_interference.ok, true);
  assert.equal(missTrial.metrics.opportunities, 1);
  assert.equal(missTrial.metrics.unknown, 0);
  assert.equal(missTrial.metrics.unknown_or_unmeasured_rate, 0);
  assert.equal(missTrial.metrics.baseline_miss_rate, 1);
  assert.equal(missTrial.gates.observability, true);

  // 3. Silent-mode ESM TS2835 -> fix .js extension -> rerun typecheck -> round-trip through runSilentTrial
  const wsEsm = makeLiveTsWorkspace(
    "import { isValid } from './validate';\nexport function report(v: string): boolean {\n  return isValid(v);\n}\n",
  );
  t.after(wsEsm.cleanup);
  await runV2PiSession({
    workspace: wsEsm,
    prompts: ['Fix typecheck error'],
    responses: [
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('bash', { command: 'npm run typecheck' }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('edit', { path: 'src/report.ts', edits: [{ oldText: "from './validate'", newText: "from './validate.js'" }] }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('bash', { command: 'npm run typecheck' }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_build', { summary: 'Fixed ESM extension', tests_run: ['npm run typecheck'] }),
      ], { stopReason: 'toolUse' }),
    ],
    env: { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent' },
    flags: { 'modulator-no-review': true },
    config: { capture_events: 'on' },
  });

  const esmPersisted = loadPersistedEvents(wsEsm.stateDir, wsEsm.dir);
  const esmTrial = runSilentTrial({
    events: esmPersisted.events,
    candidateRule: tsEsmRule,
    activePacks: universalPacks,
    registry,
  });
  assert.equal(esmTrial.non_interference.ok, true);
  assert.equal(esmTrial.metrics.opportunities, 1);
  assert.equal(esmTrial.metrics.unknown, 0);
  assert.equal(esmTrial.metrics.unknown_or_unmeasured_rate, 0);
  assert.equal(esmTrial.metrics.baseline_compliance_rate, 1);
  assert.equal(esmTrial.gates.observability, true);

  // 4. Fail-closed: an event folder inside the repo checkout is rejected with warning and zero repo writes
  const wsInside = makeTempGitRepo();
  t.after(wsInside.cleanup);
  const insideDir = join(wsInside.dir, '.bad-state', 'events');
  const insideRun = await runV2PiSession({
    workspace: wsInside,
    env: { MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: join(wsInside.dir, '.bad-state') },
    flags: { 'modulator-no-review': true },
    config: { capture_events: 'on' },
    prompts: ['Hello'],
    responses: [() => piAi.fauxAssistantMessage('Hi.')],
  });
  assert.equal(existsSync(insideDir), false, 'must never create events dir inside repo checkout');
  assert.equal(insideRun.gitStatus, '');
  assert.ok(
    insideRun.uiNotices.some((n) => n.type === 'warning' && n.message.includes('local event store unavailable')),
    'expected warning when the event folder is inside the repo checkout',
  );
});

const reply = () => piAi.fauxAssistantMessage('ok');
const sentText = (ctx) => JSON.stringify(ctx.messages.filter((message) => message.role === 'user'));
const times = (text, part) => text.split(part).length - 1;
const startEntries = (manager) => manager.getBranch().filter((entry) => entry.customType === 'modulator-start');

// node --test --test-name-pattern='start rules' test/v2-e2e.test.mjs
test('a role switch sends the start rules of build once, after the prompt, and leaves the system prompt alone', async () => {
  const workspace = makeTempGitRepo({ 'mix.exs': 'defmodule Demo.MixProject do\nend\n' });
  try {
    const run = await runV2PiSession({
      workspace,
      prompts: ['one', '/modulator build', 'two', 'three', '/modulator chat', 'four', '/modulator build', 'five'],
      responses: [reply, reply, reply, reply, reply],
    });
    const texts = run.contexts.map(sentText);
    assert.deepEqual(texts.map((text) => times(text, 'node v')), [0, 1, 1, 1, 1]);
    assert.deepEqual(texts.map((text) => times(text, 'Iterate with targeted `mix test')), [0, 1, 1, 1, 1]);
    assert.equal(run.contexts[1].messages.at(-1).role, 'user', 'the message follows the prompt');
    assert.ok(times(JSON.stringify(run.contexts[1].messages.at(-1)), 'node v'));
    assert.equal(times(JSON.stringify(run.contexts.at(-1).messages.filter((m) => m.role === 'system')), 'modulator_start'), 0);
    const delivered = run.records.filter((rec) => rec.opportunity.event_type === 'start' && rec.delivery.status === 'delivered');
    assert.deepEqual(delivered.map((rec) => [rec.opportunity.rule_id, rec.delivery.prompt_position]).sort(), [
      ['elixir-mix-exunit-guidance', 'turn_tail'], ['environment-facts', 'turn_tail'],
    ]);
  } finally {
    workspace.cleanup();
  }
});

test('start rules are not sent in silent or off mode, and arrive once the user activates the rules', async () => {
  const workspace = makeTempGitRepo();
  try {
    const run = await runV2PiSession({
      workspace,
      prompts: ['/modulator silent', '/modulator build', 'one', '/modulator off', 'two', '/modulator active', 'three', 'four'],
      responses: [reply, reply, reply, reply],
    });
    assert.deepEqual(run.contexts.map((ctx) => times(sentText(ctx), 'node v')), [0, 0, 1, 1]);

    // Before the first prompt, the rules can still go into the system prompt. They arrive once either way.
    for (const role of ['build', 'review']) {
      for (const [mode, prompts] of [
        ['silent', ['/modulator active', 'one', 'two']],
        ['active', ['/modulator silent', '/modulator active', 'one', 'two']],
      ]) {
        const early = await runV2PiSession({
          workspace, env: { MODULATOR_ROLE: role, MODULATOR_MODE: mode }, prompts, responses: [reply, reply],
        });
        assert.deepEqual(early.contexts.map((ctx) => times(JSON.stringify(ctx.messages), 'node v')), [1, 1], `${role}, ${mode} first`);
      }
      const late = await runV2PiSession({
        workspace, env: { MODULATOR_ROLE: role, MODULATOR_MODE: 'silent' },
        prompts: ['one', '/modulator active', 'two', 'three'], responses: [reply, reply, reply],
      });
      assert.deepEqual(late.contexts.map((ctx) => times(sentText(ctx), 'node v')), [0, 1, 1], `${role}, after the first prompt`);
    }
  } finally {
    workspace.cleanup();
  }
});

test('start rules in the conversation are not repeated after a pack reload, resume or fork', async () => {
  const workspace = makeTempGitRepo();
  try {
    const manager = piAgent.SessionManager.create(workspace.dir, join(workspace.outer, 'sessions'));
    const system = (ctx) => times(JSON.stringify(ctx.messages.filter((m) => m.role === 'system')), 'node v');
    const first = await runV2PiSession({
      workspace, sessionManager: manager,
      prompts: ['/modulator build', 'one', '/modulator stack typescript-node', 'two'],
      responses: [reply, reply],
    });
    assert.deepEqual(first.contexts.map((ctx) => times(sentText(ctx), 'node v') + system(ctx)), [1, 1]);
    assert.equal(startEntries(manager).length, 1);
    const beforeSwitch = manager.getEntries()[0].id;

    // A resume in build sets the start prefix again; one in chat can switch to build again.
    for (const [env, prompts] of [[{ MODULATOR_ROLE: 'build' }, ['three']], [{}, ['/skill:modulator-build', 'four']]]) {
      const resumed = await runV2PiSession({
        workspace, env, prompts, sessionManager: piAgent.SessionManager.open(manager.getSessionFile()),
        responses: prompts.map(() => reply),
      });
      for (const ctx of resumed.contexts) assert.equal(times(sentText(ctx), 'node v') + system(ctx), 1);
    }

    const compacted = piAgent.SessionManager.open(manager.getSessionFile());
    compacted.appendCompaction('Summary of the work so far.', compacted.getLeafId(), 1000);
    const after = await runV2PiSession({
      workspace, sessionManager: compacted, prompts: ['/modulator build', 'five'], responses: [reply],
    });
    // The compaction took the message out of the context, so the next prompt carries it again.
    assert.equal(times(sentText(after.contexts[0]), 'node v'), 1);
    assert.equal(startEntries(compacted).length, 2);

    const fork = piAgent.SessionManager.open(compacted.createBranchedSession(compacted.getLeafId()));
    await runV2PiSession({ workspace, sessionManager: fork, prompts: ['/modulator build', 'six'], responses: [reply] });
    assert.equal(startEntries(fork).length, 2);

    // A branch from before the switch does not have the message yet.
    const earlier = piAgent.SessionManager.open(manager.getSessionFile());
    earlier.branch(beforeSwitch);
    const other = await runV2PiSession({
      workspace, sessionManager: earlier, prompts: ['/modulator build', 'seven'], responses: [reply],
    });
    assert.equal(times(sentText(other.contexts[0]), 'node v'), 1);
  } finally {
    workspace.cleanup();
  }
});

const compact = (session) => session.compact();
const keepRecentTokens = (workspace, tokens) =>
  writeFileSync(join(workspace.agentDir, 'settings.json'), JSON.stringify({ compaction: { keepRecentTokens: tokens } }));
const readFile = (path) => () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path })], { stopReason: 'toolUse' });

// node --test --test-name-pattern='compaction' test/v2-e2e.test.mjs
test('a compaction that removes the start message makes the next prompt carry it once, every time', async () => {
  const workspace = makeTempGitRepo();
  try {
    keepRecentTokens(workspace, 1);
    // The start budget allows 8 messages. Those that a compaction removed must not count.
    const rounds = 8;
    const run = await runV2PiSession({
      workspace,
      prompts: [
        ...Array.from({ length: rounds }, () => ['/modulator build', 'one', compact, '/modulator chat', 'hello']).flat(),
        '/modulator build', 'two', 'three',
      ],
      responses: Array.from({ length: rounds * 4 + 2 }, () => reply), // Pi can ask for two summaries.
    });
    const prompts = run.contexts.filter(({ messages }) => !JSON.stringify(messages[0]).includes('context summarization assistant'));
    assert.deepEqual(prompts.map((ctx) => times(sentText(ctx), 'node v')), [...Array(rounds).fill([1, 0]).flat(), 1, 1]);
  } finally {
    workspace.cleanup();
  }
});

test('a compaction after a reload or resume restores the start rules that an earlier message gave', async () => {
  const workspace = makeTempGitRepo();
  // One rule without a limit and one that may speak once per session.
  const count = (ctx) => ['node v', 'use the smallest clear solution'].map((part) => times(JSON.stringify(ctx.messages), part));
  const replies = Array.from({ length: 12 }, () => reply); // Pi can ask for two summaries.
  const run = async (options) => {
    const { contexts } = await runV2PiSession({ workspace, responses: replies, ...options });
    return contexts.filter(({ messages }) => !JSON.stringify(messages[0]).includes('context summarization assistant')).map(count);
  };
  const settings = { config: { opinions: 'minimal-changes' }, flags: { 'modulator-no-review': true } };
  try {
    keepRecentTokens(workspace, 1);
    const manager = piAgent.SessionManager.create(workspace.dir, join(workspace.outer, 'sessions'));
    assert.deepEqual(await run({
      ...settings, sessionManager: manager,
      prompts: ['/modulator build', 'one', '/modulator stack typescript-node', 'two', compact, 'three', 'four'],
    }), Array(4).fill([1, 1]), 'reload');
    assert.deepEqual(await run({
      ...settings, env: { MODULATOR_ROLE: 'build' }, sessionManager: piAgent.SessionManager.open(manager.getSessionFile()),
      prompts: ['five', compact, 'six', 'seven'],
    }), Array(3).fill([1, 1]), 'resume');
  } finally {
    workspace.cleanup();
  }
});

test('a compaction makes a once-per-session reminder available again only if it left the context', async () => {
  const workspace = makeTempGitRepo();
  try {
    // Pi keeps the last long prompt and what follows it.
    keepRecentTokens(workspace, 200);
    const run = await runV2PiSession({
      workspace,
      env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true }, config: { opinions: 'functional-js' },
      prompts: ['zero', 'x'.repeat(8000), 'one', compact, 'two', 'y'.repeat(8000), compact, 'three', 'four'],
      responses: [
        reply, reply, readFile('src/routes.mjs'), reply,
        reply, // Summary. The reminder of "one" stays in the context.
        readFile('src/routes.mjs'), reply, reply,
        reply, // Summary. The reminder is gone.
        readFile('src/routes.mjs'), reply, readFile('src/routes.mjs'), reply,
      ],
    });
    const reads = run.toolResults.filter(({ toolName }) => toolName === 'read');
    assert.deepEqual(reads.map(({ appendedTexts }) => appendedTexts.length), [0, 0, 0, 0]);
    assert.deepEqual(reads.map(({ reminders }) => times(reminders.join(), 'Style preference for JavaScript')), [1, 0, 1, 0]);
    assert.equal(times(JSON.stringify(run.contexts.at(-1).messages), 'Style preference for JavaScript'), 1);
  } finally {
    workspace.cleanup();
  }
});

test('review gets its start rules once after a session that started in build', async () => {
  const workspace = makeTempGitRepo();
  try {
    const run = await runV2PiSession({
      workspace, env: { MODULATOR_ROLE: 'build' },
      prompts: ['one', '/modulator review', 'two', '/modulator build', 'three', '/modulator review', 'four'],
      responses: [reply, reply, reply, reply],
    });
    assert.deepEqual(run.contexts.map((ctx) => times(sentText(ctx), 'node v')), [0, 1, 1, 1]);
  } finally {
    workspace.cleanup();
  }
});

// node --test --test-name-pattern="project's checks" test/v2-e2e.test.mjs
test("build and review learn the project's checks at start, also after a switch, and records do not keep them", async () => {
  const workspace = makeTempGitRepo({
    'package.json': JSON.stringify({ scripts: { dev: 'vite', 'test:units': 'vitest run', lint: 'eslint .' } }), 'yarn.lock': '',
  });
  const facts = `node ${process.version}; git clean on main\nChecks from project files (tools may be missing):\npackage.json scripts (yarn): lint, test:units`;
  const inside = (ctx, system) => times(JSON.stringify(ctx.messages.filter((m) => (m.role === 'system') === system)), JSON.stringify(facts).slice(1, -1));
  try {
    for (const [env, prompts, system] of [
      [{ MODULATOR_ROLE: 'build' }, ['one', 'two'], true],
      [{ MODULATOR_ROLE: 'review' }, ['one', 'two'], true],
      [{}, ['/modulator build', 'one', 'two'], false],
      [{}, ['/modulator review', 'one', 'two'], false],
    ]) {
      const run = await runV2PiSession({ workspace, env, prompts, responses: [reply, reply] });
      assert.deepEqual(run.contexts.map((ctx) => [inside(ctx, system), inside(ctx, !system)]), [[1, 0], [1, 0]], JSON.stringify([env, prompts]));
      assert.ok(run.records.some((rec) => rec.opportunity.rule_id === 'environment-facts' && rec.delivery.status === 'delivered'));
      assert.doesNotMatch(JSON.stringify(run.records), /test:units|yarn|package\.json/);
    }
    const chat = await runV2PiSession({ workspace, prompts: ['one'], responses: [reply] });
    assert.equal(times(JSON.stringify(chat.contexts), 'test:units'), 0);
  } finally {
    workspace.cleanup();
  }
});

const BRIEF = 'State of this checkout at the start of the review';
const briefs = (ctx) => ctx.messages.filter((message) => message.role === 'user')
  .flatMap((message) => typeof message.content === 'string' ? [message.content] : message.content.map((part) => part.text ?? ''))
  .filter((text) => text.includes(BRIEF));

// node --test --test-name-pattern='review brief' test/v2-e2e.test.mjs
test('a review started in Pi gets one review brief, describing the checkout at its first prompt', async () => {
  const workspace = makeTempGitRepo({ 'spec.md': '# Spec\n\n- REQ-1: The route list has /ready.\n' });
  const routes = join(workspace.dir, 'src/routes.mjs');
  const original = readFileSync(routes, 'utf8');
  try {
    const spec = { 'modulator-spec': 'spec.md' };
    for (const [env, flags, prompts] of [
      [{ MODULATOR_ROLE: 'review' }, spec, ['one', 'two']],
      [{ MODULATOR_ROLE: 'review', MODULATOR_MODE: 'silent' }, spec, ['/modulator active', 'one', 'two']],
      [{}, {}, ['/modulator review spec.md', 'one', '/modulator chat', '/modulator review', 'two']],
      [{}, {}, ['/skill:modulator-review spec.md', 'two']],
    ]) {
      writeFileSync(routes, original);
      const run = await runV2PiSession({
        workspace, env, flags, prompts,
        // The session is open before this edit. A brief from session start would miss it.
        beforePrompts: () => writeFileSync(routes, `${original}export const ready = '/ready';\n`),
        responses: [reply, reply],
      });
      assert.deepEqual(run.contexts.map((ctx) => briefs(ctx).length), [1, 1], JSON.stringify(prompts));
      const [text] = briefs(run.contexts[0]);
      assert.match(text, /^\+1 -0 "src\/routes\.mjs"$/m);
      assert.match(text, /^Spec: "spec\.md"/m);
      const all = JSON.stringify(run.contexts[1].messages);
      assert.equal(times(all, 'node v'), 1, 'the other start rules are not repeated');
      const [record] = run.records.filter((rec) => rec.opportunity.rule_id === 'review-brief' && rec.delivery.status === 'delivered').slice(-1);
      assert.equal(record.delivery.prompt_position, 'turn_tail');
      assert.doesNotMatch(JSON.stringify(run.records), /routes\.mjs|spec\.md/, 'default records name no files');
    }
  } finally {
    workspace.cleanup();
  }
});

test('no review brief goes to a silent session, a build, an isolated reviewer or a resumed review', async () => {
  const workspace = makeTempGitRepo();
  try {
    for (const options of [
      { env: { MODULATOR_ROLE: 'review', MODULATOR_MODE: 'silent' } },
      { env: { MODULATOR_ROLE: 'build' } },
      { env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1' } },
      { env: { MODULATOR_ROLE: 'review' }, config: { disabled_rules: ['review-brief'] } },
    ]) {
      const run = await runV2PiSession({ workspace, ...options, prompts: ['one'], responses: [reply] });
      assert.equal(briefs(run.contexts[0]).length, 0, JSON.stringify(options));
    }
    const manager = piAgent.SessionManager.create(workspace.dir, join(workspace.outer, 'sessions'));
    const env = { MODULATOR_ROLE: 'review' };
    await runV2PiSession({ workspace, env, sessionManager: manager, prompts: ['one'], responses: [reply] });
    const resumed = await runV2PiSession({
      workspace, env, prompts: ['two'], responses: [reply], sessionManager: piAgent.SessionManager.open(manager.getSessionFile()),
    });
    assert.equal(briefs(resumed.contexts[0]).length, 1);
  } finally {
    workspace.cleanup();
  }
});

const writes = (path) => () => piAi.fauxAssistantMessage(
  [piAi.fauxToolCall('write', { path, content: `// ${path}\n` })], { stopReason: 'toolUse' },
);
const buildNotices = (run) => run.uiNotices.map((n) => n.message).filter((text) => text.includes('/modulator build'));

// node --test --test-name-pattern='activity lines' test/v2-e2e.test.mjs
test('activity lines go to the terminal UI only, and leave the requests and the session tree as they were', async () => {
  const lines = (run) => run.session.sessionManager.getEntries().filter((entry) => entry.customType === 'modulator-activity');
  const call = (name, args) => () => piAi.fauxAssistantMessage([piAi.fauxToolCall(name, args)], { stopReason: 'toolUse' });
  const responses = () => [
    () => piAi.fauxAssistantMessage([
      piAi.fauxToolCall('read', { path: 'src/none.ts' }), piAi.fauxToolCall('read', { path: 'src/gone.ts' }),
    ], { stopReason: 'toolUse' }),
    call('edit', { path: 'src/app.ts', edits: [{ oldText: 'a + b', newText: 'b + a' }] }),
    reply, reply, reply,
  ];
  const build = async (options, prompts = ['/modulator build', 'one', '/modulator summary']) => {
    const workspace = makeTempGitRepo();
    try {
      const run = await runV2PiSession({ workspace, prompts, responses: responses(), ...options });
      // What a provider gets, without the random call IDs, the temporary folder and the copy for the review.
      const sent = run.contexts.map((ctx) => ctx.messages.map(({ role, sections, content }) => (
        { role, sections, content: Array.isArray(content) ? content.map(({ id, ...part }) => part) : content })));
      const requests = JSON.stringify(sent).replaceAll(workspace.outer, '').replace(/[^"\\]*\/reviews\/[^"\\]*/g, '');
      return { run, requests };
    } finally {
      workspace.cleanup();
    }
  };

  const { run: shown, requests } = await build({ mode: 'tui' });
  assert.ok(lines(shown).some(({ data }) => /finish held/.test(data.text)));
  assert.ok(lines(shown).some(({ data }) => /Modulator session /.test(data.text)), 'summary');
  for (const { data } of lines(shown)) assert.equal(shown.contexts.some((ctx) => JSON.stringify(ctx).includes(data.text)), false);

  const entries = shown.session.sessionManager.getEntries();
  assert.deepEqual(shown.session.sessionManager.getBranch().map(({ id }) => id), entries.map(({ id }) => id), 'one branch');
  const first = entries.findIndex(({ message }) => message?.role === 'assistant');
  const calls = entries[first].message.content.filter(({ type }) => type === 'toolCall').map(({ id }) => id);
  const results = entries.slice(first + 1).filter(({ message }) => message).slice(0, 2);
  assert.deepEqual(results.map(({ message }) => message.toolCallId), calls);

  const off = await build({ mode: 'tui', config: { notices: 'off' } });
  assert.deepEqual(lines(off.run).map(({ data }) => data.summary), [true]);
  assert.equal(off.requests, requests);

  for (const options of [{ mode: 'rpc' }, { mode: 'json', ui: false }, { mode: 'print', ui: false }, { mode: 'tui', env: { MODULATOR_MODE: 'silent' } }]) {
    assert.deepEqual(lines((await build(options, ['/modulator build'])).run), [], JSON.stringify(options));
  }
});

// node --test --test-name-pattern='told once' test/v2-e2e.test.mjs
test('the user is told once per session when a build activates and when it can start a billed review, and never in dormant chat', async () => {
  const workspace = makeTempGitRepo();
  const told = (run) => run.session.sessionManager.getEntries().flatMap((entry) => entry.data?.once ?? []);
  try {
    const manager = piAgent.SessionManager.create(workspace.dir, join(workspace.outer, 'sessions'));
    const first = await runV2PiSession({
      workspace, mode: 'tui', sessionManager: manager, responses: [reply, reply],
      prompts: ['/skill:modulator-build one', '/skill:modulator-build two'],
    });
    assert.deepEqual(told(first), ['build-on', 'review']);
    const resumed = await runV2PiSession({
      workspace, mode: 'tui', sessionManager: piAgent.SessionManager.open(manager.getSessionFile()),
      prompts: ['/modulator build'],
    });
    assert.deepEqual(told(resumed), ['build-on', 'review']);

    const startup = await runV2PiSession({
      workspace, mode: 'tui', env: { MODULATOR_ROLE: 'build' },
    });
    assert.deepEqual(told(startup), ['review']);

    const config = join(workspace.outer, 'modulator.json');
    writeFileSync(config, JSON.stringify({ role: 'build' }));
    const saved = (env) => runV2PiSession({ workspace, mode: 'tui', env: { MODULATOR_USER_CONFIG: config, ...env } });
    assert.deepEqual(told(await saved()), ['review']);
    assert.deepEqual(told(await saved({ MODULATOR_ROLE: 'chat' })), []);

    for (const options of [
      { prompts: ['/modulator review-off', '/modulator build'] },
      { modelId: 'anthropic/claude-opus-4.8', prompts: ['/modulator build'] },
    ]) assert.deepEqual(told(await runV2PiSession({ workspace, mode: 'tui', ...options })), [], JSON.stringify(options));
  } finally {
    workspace.cleanup();
  }
});

// node --test --test-name-pattern='Pi diagnostics|default chat role' test/v2-e2e.test.mjs
test('Pi diagnostics leave ordinary chat dormant until build', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const run = await runV2PiSession({
    workspace, config: { capture_events: true },
    prompts: ['/modulator explain', '/modulator stack typescript-node', 'one'],
    responses: [writes('src/a.mjs'), reply],
  });
  assert.deepEqual(run.records, []);
  assert.equal(existsSync(join(workspace.stateDir, 'events')), false);
});

test('the default chat role stays completely dormant on source edits with zero notices or entries', async (t) => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const printed = [];
  t.mock.method(process.stderr, 'write', (text) => printed.push(String(text)));
  for (const options of [
    { mode: 'tui', ui: true },
    { mode: 'print', ui: false },
    { mode: 'json', ui: false },
  ]) {
    printed.length = 0;
    const run = await runV2PiSession({
      workspace, ...options, prompts: ['one'], responses: [writes('src/a.mjs'), reply],
    });
    assert.deepEqual(buildNotices(run), [], options.mode);
    assert.deepEqual(run.records, [], options.mode);
    assert.equal(printed.filter((text) => text.includes('modulator')).length, 0, options.mode);
    assert.equal(run.events.filter((event) => event.type === 'entry_appended').length, 0, options.mode);
  }
});

// node --test --test-name-pattern='print mode' test/v2-e2e.test.mjs
test('print mode writes the summary of a build that ends with the completion tool', async (t) => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const printed = [];
  t.mock.method(fs, 'writeSync', (fd, text) => printed.push([fd, text]));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const complete = () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('modulator_complete_build', { summary: 'Nothing to change.', tests_run: [] })], { stopReason: 'toolUse' },
  );
  for (const [mode, response, expected] of [
    ['print', complete, [[1, 'Nothing to change.\n']]],
    ['json', complete, []],
    ['print', reply, []], // Pi prints this text itself.
  ]) {
    printed.length = 0;
    await runV2PiSession({
      workspace, ui: false, mode, prompts: ['one'], responses: [response], env: { MODULATOR_ROLE: 'build' }, flags: { 'modulator-no-review': true },
    });
    assert.deepEqual(printed, expected, mode);
  }
});

test('per-workload reasoning lifts DeepSeek review from off to low and shifts repair thinking dynamically', async (t) => {
  const ws = makeTempGitRepo();
  t.after(ws.cleanup);
  // 1. DeepSeek build at thinking=off -> the isolated review gets the level low.
  const lifted = scriptReviewers();
  await runV2PiSession({
    workspace: ws, reviewers: lifted,
    provider: 'openrouter-pareto',
    modelId: 'deepseek/deepseek-v4.1-flash-1214',
    thinkingLevel: 'off',
    prompts: ['Update routes'],
    responses: [
      () => piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('edit', { path: 'src/routes.mjs', edits: [{ oldText: "'/health',", newText: "'/health',\n  '/v1'," }] })],
        { stopReason: 'toolUse' },
      ),
      () => piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('modulator_complete_build', { summary: 'Added /v1', tests_run: [] })],
        { stopReason: 'toolUse' },
      ),
    ],
    env: { MODULATOR_ROLE: 'build' },
    config: { disabled_rules: ['review-live-probe'] },
  });
  assert.equal(lifted.reviews()[0].thinking, 'low');

});

// node --test --test-name-pattern='Pi workload' test/v2-e2e.test.mjs
test('Pi workload selects review effort independently of the active build model', async t => {
  for (const [provider, modelId, override, expected] of [
    ['deepseek', 'deepseek-flash', 'deepseek/flash', 'low'],
    ['deepseek', 'deepseek-flash', null, 'low'],
    ['deepseek', 'deepseek-flash', 'deepseek/deepseek-flash:high', 'high'],
    ['openrouter', 'meta/muse-ember-1.1', 'openrouter/deepseek/deepseek-v4.1-flash', 'low'],
  ]) {
    const workspace = makeTempGitRepo();
    t.after(workspace.cleanup);
    const reviewers = scriptReviewers();
    const { session } = await runV2PiSession({
      workspace, reviewers, provider, modelId, otherModelIds: provider === 'openrouter' ? ['deepseek/deepseek-v4.1-flash'] : [],
      thinkingLevel: 'high', prompts: ['Add a /metrics route'], responses: [addRoute, complete()],
      env: { MODULATOR_ROLE: 'build' }, config: override ? { review_model: override } : {},
    });
    assert.deepEqual(reviewers.reviews().map(r => r.thinking), [expected]);
    assert.equal(session.thinkingLevel, 'high');
  }
});

test('Pi family levels leave explicit reviewer levels intact in the parent and child', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const reviewers = scriptReviewers();
  const model = 'openrouter/deepseek/deepseek-v3.2';
  await runV2PiSession({
    workspace, reviewers, prompts: ['Add a /metrics route'], responses: [addRoute, complete()],
    env: { MODULATOR_ROLE: 'build' }, config: { review_model: model + ':off' },
  });
  const level = reviewers.reviews()[0].thinking;
  assert.equal(level, 'off');
  const child = await runV2PiSession({
    workspace, thinkingLevel: level,
    env: { MODULATOR_ROLE: 'review', MODULATOR_REVIEW_DEPTH: '1' },
  });
  assert.equal(child.session.thinkingLevel, 'off');
});

test('Pi workload review respects a direct model suffix', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const model = 'openrouter/deepseek/deepseek-v3.2';
  const argv = process.argv;
  t.after(() => { process.argv = argv; });
  process.argv = [...argv, '--model', model + ':off'];
  const direct = await runV2PiSession({
    workspace, thinkingLevel: 'off', env: { MODULATOR_ROLE: 'review' },
  });
  assert.equal(direct.session.thinkingLevel, 'off');
});

// node --test --test-name-pattern='Pi workload standalone review' test/v2-e2e.test.mjs
test('Pi workload standalone review preserves an explicit level on a model pattern', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const argv = process.argv;
  t.after(() => { process.argv = argv; });
  process.argv = [...argv, '--provider', 'deepseek', '--model', 'flash:high'];
  const { session } = await runV2PiSession({
    workspace, provider: 'deepseek', modelId: 'deepseek-flash', thinkingLevel: 'high',
    env: { MODULATOR_ROLE: 'review' },
  });
  assert.equal(session.thinkingLevel, 'high');
});

test('Pi workload standalone review keeps --thinking while a later build applies its own floor', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const argv = process.argv;
  t.after(() => { process.argv = argv; });
  process.argv = [...argv, '--thinking', 'off'];
  const levels = [];
  const observe = session => { levels.push(session.thinkingLevel); };
  await runV2PiSession({
    workspace, provider: 'openrouter-tencent', modelId: 'tencent/hy4.1-flash', thinkingLevel: 'off',
    env: { MODULATOR_ROLE: 'review' },
    prompts: [observe, '/modulator build', observe],
  });
  assert.deepEqual(levels, ['off', 'high']);
});

test('Pi workload levels follow interactive roles and return to the original level outside active mode', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const levels = [];
  const observe = session => { levels.push(session.thinkingLevel); };
  await runV2PiSession({
    // Hy reviews at least at low and builds at least at high.
    workspace, thinkingLevel: 'off', provider: 'openrouter-tencent', modelId: 'tencent/hy4.1-flash',
    prompts: [
      '/modulator review', observe, '/modulator silent', observe, '/modulator active', observe,
      '/skill:modulator-build Inspect routes', observe, '/modulator chat', observe,
    ],
    responses: [reply],
  });
  assert.deepEqual(levels, ['low', 'off', 'low', 'high', 'off']);
});

// node --test --test-name-pattern='Pi workload build' test/v2-e2e.test.mjs
test('Pi workload build preserves an explicit Hy suffix when entering build from chat', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const argv = process.argv;
  t.after(() => { process.argv = argv; });
  process.argv = [...argv, '--model', 'openrouter-tencent/tencent/hy4.1-flash:low'];
  const { session } = await runV2PiSession({
    workspace,
    provider: 'openrouter-tencent',
    modelId: 'tencent/hy4.1-flash',
    thinkingLevel: 'low',
    prompts: ['/modulator build'],
  });
  assert.equal(session.thinkingLevel, 'low');
});

test('Pi workload build policy automatically lifts Hy from low to high and restores low in chat', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const levels = [];
  const observe = session => { levels.push(session.thinkingLevel); };
  await runV2PiSession({
    workspace,
    provider: 'openrouter-tencent',
    modelId: 'tencent/hy4.1-flash',
    thinkingLevel: 'low',
    prompts: [observe, '/modulator build', observe, '/modulator chat', observe],
    responses: [reply],
  });
  assert.deepEqual(levels, ['low', 'high', 'low']);
});

test('Pi workload build policy automatically lifts DeepSeek from off to low and restores off in chat', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const levels = [];
  const observe = session => { levels.push(session.thinkingLevel); };
  await runV2PiSession({
    workspace,
    provider: 'openrouter-pareto',
    modelId: 'deepseek/deepseek-v4.1-flash-1214',
    thinkingLevel: 'off',
    prompts: [observe, '/modulator build', observe, '/modulator chat', observe],
    responses: [reply],
  });
  assert.deepEqual(levels, ['off', 'low', 'off']);
});

test('Pi workload build policy automatically caps Mistral from high to low and restores high in chat', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const levels = [];
  const observe = session => { levels.push(session.thinkingLevel); };
  await runV2PiSession({
    workspace,
    provider: 'openrouter-mistral-contributor',
    modelId: 'mistralai/mistral-5-nano',
    thinkingLevel: 'high',
    prompts: [observe, '/modulator build', observe, '/modulator chat', observe],
    responses: [reply],
  });
  assert.deepEqual(levels, ['high', 'low', 'high']);
});

// node --test --test-name-pattern='Pi before_provider_request strips strict' test/v2-e2e.test.mjs
test('Pi before_provider_request strips strict tool mode for Muse Ember in active mode only', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const samplePayload = () => ({
    model: 'meta/muse-ember-1.1',
    tools: [
      { type: 'function', function: { name: 'write', parameters: { type: 'object' }, strict: true } },
    ],
  });

  // Active build mode on Muse Ember strips strict from provider requests (dormant chat leaves it untouched).
  const activeEmber = await runV2PiSession({
    workspace,
    provider: 'openrouter-meta',
    modelId: 'meta/muse-ember-1.1',
    env: { MODULATOR_ROLE: 'build' },
    prompts: [],
  });
  const emberOut = await activeEmber.session.extensionRunner.emitBeforeProviderRequest(samplePayload());
  assert.equal(Object.hasOwn(emberOut.tools[0].function, 'strict'), false);

  const dormantChatEmber = await runV2PiSession({
    workspace,
    provider: 'openrouter-meta',
    modelId: 'meta/muse-ember-1.1',
    prompts: [],
  });
  const dormantOut = await dormantChatEmber.session.extensionRunner.emitBeforeProviderRequest(samplePayload());
  assert.equal(dormantOut.tools[0].function.strict, true, 'dormant chat must preserve strict');

  // Silent and off modes never mutate provider payloads.
  for (const mode of ['silent', 'off']) {
    const inactive = await runV2PiSession({
      workspace,
      provider: 'openrouter-meta',
      modelId: 'meta/muse-ember-1.1',
      env: { MODULATOR_MODE: mode },
      prompts: [],
    });
    const out = await inactive.session.extensionRunner.emitBeforeProviderRequest(samplePayload());
    assert.equal(out.tools[0].function.strict, true, `mode=${mode} must preserve strict`);
  }

  // Opting out via disabled_rules preserves strict.
  const optedOut = await runV2PiSession({
    workspace,
    provider: 'openrouter-meta',
    modelId: 'meta/muse-ember-1.1',
    config: { disabled_rules: ['meta-strip-strict-tool-mode'] },
    prompts: [],
  });
  const optOutRes = await optedOut.session.extensionRunner.emitBeforeProviderRequest(samplePayload());
  assert.equal(optOutRes.tools[0].function.strict, true);

  // Non-Ember models are unaffected.
  const deepseek = await runV2PiSession({
    workspace,
    provider: 'openrouter-pareto',
    modelId: 'deepseek/deepseek-v4.1-flash-1214',
    prompts: [],
  });
  const dsOut = await deepseek.session.extensionRunner.emitBeforeProviderRequest(samplePayload());
  assert.equal(dsOut.tools[0].function.strict, true);
});

// node --test --test-name-pattern='Pi --modulator-config loads YAML' test/v2-e2e.test.mjs
test('Pi --modulator-config loads YAML user settings and inline behavioral_profiles', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const yamlPath = join(workspace.outer, 'custom-config.yaml');
  writeFileSync(
    yamlPath,
    [
      'role: build',
      'notices: false',
      'disabled_rules:',
      '  - meta-strip-strict-tool-mode',
      'behavioral_profiles:',
      '  - id: custom-novel',
      '    pattern: novel-*',
      '    traits:',
      '      buildTempo: marathoner',
      '',
    ].join('\n'),
  );
  const run = await runV2PiSession({
    workspace,
    provider: 'openrouter-meta',
    modelId: 'meta/muse-ember-1.1',
    flags: { 'modulator-config': yamlPath },
    prompts: [],
  });
  assert.equal(run.uiNotices.length, 0);
  const out = await run.session.extensionRunner.emitBeforeProviderRequest({
    model: 'meta/muse-ember-1.1',
    tools: [{ type: 'function', function: { name: 'write', parameters: { type: 'object' }, strict: true } }],
  });
  assert.equal(out.tools[0].function.strict, true);
});

// node --test --test-name-pattern='sprinter-auto-certification' test/v2-e2e.test.mjs
test('sprinter-auto-certification retains pre-edit matrix on sprinter Ember builds and accepts certification without manual schema rejection', async t => {
  const workspace = makeTempGitRepo();
  t.after(workspace.cleanup);
  const matrixPayload = JSON.stringify({
    requirements: [
      {
        id: 'REQ-1',
        clause: 'Compute deterministic grammar diff without mutating input',
        edge_or_fault_cases: ['shadowing terminal unless exemption preserved'],
        planned_test_file: 'test/diff.test.mjs',
        verification_command: 'node --test',
      },
    ],
  });
  let matrixResultText = '';
  let certResultText = '';
  const run = await runV2PiSession({
    workspace,
    provider: 'openrouter-meta',
    modelId: 'meta/muse-ember-1.1',
    env: { MODULATOR_ROLE: 'build' },
    flags: { 'modulator-no-review': true },
    prompts: ['Implement feature'],
    responses: [
      () => piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('modulator_artifact', { kind: 'matrix', payload: matrixPayload })],
        { stopReason: 'toolUse' },
      ),
      (context) => {
        const lastTool = context.messages.findLast((m) => m.role === 'toolResult');
        matrixResultText = JSON.stringify(lastTool?.content ?? '');
        return piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('modulator_artifact', { kind: 'certification', payload: '{"verified_requirements":[]}' })],
          { stopReason: 'toolUse' },
        );
      },
      (context) => {
        const lastTool = context.messages.findLast((m) => m.role === 'toolResult');
        certResultText = JSON.stringify(lastTool?.content ?? '');
        return piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', tests_run: [] })],
          { stopReason: 'toolUse' },
        );
      },
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  const activeNames = run.session.getActiveToolNames();
  assert.ok(activeNames.includes('modulator_complete_build'));
  assert.ok(activeNames.includes('modulator_artifact'));
  assert.match(matrixResultText, /Recorded matrix artifact \(1 requirements\)/);
  assert.match(matrixResultText, /skip manual certification artifacts/i);
  assert.match(certResultText, /automatically reconstructed/i);
});
