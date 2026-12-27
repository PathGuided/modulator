// The extension in a second session of the same process, such as an isolated review of a build. That
// session reads its settings from a given object, while `process.env` and the command line stay the build's.
// node --test test/pi-review-env.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import { loadPiExtension } from './load-pi-extension.mjs';
import { gitEnv } from '../src/adapters/env.mjs';
import { runInProcessSession } from '../src/adapters/pi/in-process-session.mjs';
import { REVIEW_TOOLS } from '../src/adapters/pi/spawn-review.mjs';

const { piAgent, piAi } = await loadHostPi();
const { createModulatorExtension } = await loadPiExtension(piAgent);

function makeRepo(dir, branch) {
  mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', branch);
  writeFileSync(join(dir, 'README.md'), '# Fixture\n');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'init');
}

/** Set variables and command line arguments of the user's own process, and restore them after the test. */
function setParent(t, variables, args = []) {
  const before = Object.fromEntries(Object.keys(variables).map(name => [name, process.env[name]]));
  const argv = [...process.argv];
  Object.assign(process.env, variables);
  process.argv.push(...args);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    process.argv.splice(0, process.argv.length, ...argv);
  });
}

async function setup(t, { provider = 'fixture', id = 'model', responses }) {
  const outer = mkdtempSync(join(tmpdir(), 'modulator-review-env-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const faux = piAi.fauxProvider({ provider, models: [{ id, reasoning: true }] });
  faux.setResponses(responses);
  const modelRuntime = await piAgent.ModelRuntime.create({
    authPath: join(outer, 'auth.json'), modelsPath: null, allowModelNetwork: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  t.after(() => modelRuntime.dispose?.());
  return { outer, session: { piAgent, modelRuntime, model: modelRuntime.getModel(provider, id) } };
}

test('a session with its own env reviews its own folder, whatever the build process has set', async t => {
  const contexts = [];
  const { outer, session } = await setup(t, {
    responses: [context => {
      contexts.push(structuredClone(context));
      return piAi.fauxAssistantMessage(
        [piAi.fauxToolCall('modulator_complete_review', { verdict: 'pass', findings: [] })], { stopReason: 'toolUse' });
    }],
  });
  const copy = join(outer, 'copy');
  const builders = join(outer, 'builders');
  const buildState = join(outer, 'build-state');
  const reviewState = join(outer, 'review-state');
  const events = join(outer, 'review-events');
  makeRepo(copy, 'review-copy');
  // Start below the root. Status and diff run one directory above the session.
  const cwd = join(copy, 'src');
  mkdirSync(cwd);
  writeFileSync(join(copy, 'new.mjs'), 'export const one = 1;\n');
  makeRepo(builders, 'builders');
  mkdirSync(buildState);
  mkdirSync(reviewState);
  const reviewEnv = {
    ...process.env, PI_CODING_AGENT_DIR: join(outer, 'agent'), MODULATOR_USER_CONFIG: '',
    PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_ROLE: 'review', PI_MODULATOR_NO_REVIEW: '1',
    PI_MODULATOR_REVIEW_DEPTH: '1', PI_MODULATOR_STATE_DIR: reviewState, PI_MODULATOR_EVENTS_DIR: events,
  };
  setParent(t, {
    PI_CODING_AGENT_DIR: join(outer, 'agent'), PI_MODULATOR_STATE_DIR: buildState,
    PI_MODULATOR_AB_STAGE: 'build', MODULATOR_SHADOW: '1', PI_MODULATOR_ROLE: 'build',
    GIT_DIR: join(builders, '.git'), GIT_WORK_TREE: builders, GIT_INDEX_FILE: join(builders, '.git', 'index'),
  }, ['--modulator-role', 'build', '--modulator-mode', 'off']);
  const parent = { ...process.env };

  const messages = [];
  const result = await runInProcessSession({
    ...session, cwd, tools: REVIEW_TOOLS, input: 'Review the change',
    extensionFactories: [createModulatorExtension({ env: reviewEnv })], onMessage: message => messages.push(message),
  });

  assert.equal(result.error, undefined);
  assert.deepEqual(contexts[0].messages[0].toolsAdded.map(tool => tool.name ?? tool).sort(), [...REVIEW_TOOLS].sort());
  assert.equal(messages.find(message => message.role === 'toolResult').details.ok, true);
  const [file] = readdirSync(events, { recursive: true }).filter(name => name.endsWith('.jsonl'));
  const start = readFileSync(join(events, file), 'utf8').split('\n').filter(Boolean)
    .map(line => JSON.parse(line)).map(row => row.event ?? row).find(event => event.type === 'start');
  assert.equal(start.role, 'review');
  assert.equal(start.start.mode, 'active');
  assert.equal(start.start.review_depth, 1);
  assert.equal(start.observations.git.branch, 'review-copy');
  assert.deepEqual(start.observations.git.untracked_files, ['new.mjs']);
  assert.deepEqual([...readdirSync(buildState), ...readdirSync(reviewState)].filter(name => name.startsWith('ab-')), []);
  // A failed `deepEqual` would print every variable, with any credentials.
  assert.ok(isDeepStrictEqual({ ...process.env }, parent), 'process.env changed');
  // The session ended, so Git in its folder follows the process again.
  assert.ok(gitEnv(copy) === process.env);
  assert.ok(gitEnv(cwd) === process.env);
});

test('a session with its own env ignores the thinking level on the build command line', async t => {
  const levels = [];
  const { outer, session } = await setup(t, {
    provider: 'mistral', id: 'mistral-small-latest',
    responses: [(context, options) => {
      levels.push(options.reasoning);
      return piAi.fauxAssistantMessage('done');
    }],
  });
  const dir = join(outer, 'copy');
  makeRepo(dir, 'main');
  setParent(t, { PI_CODING_AGENT_DIR: join(outer, 'agent') }, ['--model', 'mistral/mistral-small-latest:high']);

  await runInProcessSession({
    ...session, cwd: dir, thinking: 'high', tools: ['read'], input: 'Build it',
    extensionFactories: [createModulatorExtension({
      env: { ...process.env, PI_MODULATOR_ROLE: 'build', PI_MODULATOR_STATE_DIR: join(outer, 'state') },
    })],
  });

  // The policy keeps this family at `low` in build, unless the command line of this session chose the level.
  assert.equal(levels[0], 'low');
});
