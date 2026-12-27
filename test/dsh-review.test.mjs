// Self-review, second look and witness check of a `dsh` build, with a stand-in for `dsh` and `pi`. No model is called.
// One case: node --test --test-name-pattern='<name>' test/dsh-review.test.mjs

import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { attachDshModulator, createDshUserMessage, resolveDshPluginConfig } from '../src/adapters/dsh/index.mjs';
import { parseDshModel, parseDshVerdict, parseSecondLook, runningDsh } from '../src/adapters/dsh/spawn-review.mjs';
import { createCordisMock } from '../scripts/stand-in-hosts.mjs';

// Records each launch, damages its own copy of the project, and prints the next prepared reply.
// A reply with `probes` is a witness search: it saves their code and names them.
const FAKE_DSH = `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.FAKE_DSH_DIR;
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8');
const number = readdirSync(dir).filter(name => name.startsWith('call-')).length;
const isPi = !args.includes('--profile');
const patches = args.flatMap((arg, i) => arg === '--patch' ? [args[i + 1]] : []);
writeFileSync(join(dir, 'call-' + number + '.json'), JSON.stringify({
  args, input, cwd: process.cwd(), isPi,
  patch: isPi ? null : JSON.parse(readFileSync(patches.at(-1), 'utf8')),
  hasDependency: existsSync('node_modules/dep.txt'), hasSecret: existsSync('.env'),
  app: readFileSync('app.txt', 'utf8'),
  diff: execFileSync('git', ['diff', 'HEAD'], { encoding: 'utf8' }),
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => /MODULATOR|^GIT_|^DSH_HOME$|^PI_CODING_AGENT_DIR$|^API_BASE_URL$/.test(key))),
}));
writeFileSync('app.txt', 'changed by the reviewer');
writeFileSync('reviewer-notes.txt', 'left by the reviewer');
const reply = JSON.parse(readFileSync(join(dir, 'replies.json'), 'utf8'))[number];
if (reply.probes) {
  const probeDir = JSON.parse(/Save it in ("[^"]+")/.exec(input)[1]);
  for (const { file, code } of reply.probes) writeFileSync(join(probeDir, file), code);
  reply.text = 'Done.\\n' + JSON.stringify({ witnesses: reply.probes.map(({ code, ...probe }) => probe) });
}
if (reply.hang) setInterval(() => {}, 1000);
else if (isPi) {
  console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: reply.text ?? '' }] } }));
  process.exitCode = reply.code ?? 0;
} else {
  console.log(JSON.stringify({ type: 'status', event: 'step_end', usage: { inputTokens: 100, outputTokens: 10 } }));
  if (reply.error) console.log(JSON.stringify({ type: 'error', message: reply.error }));
  console.log(JSON.stringify({ type: 'final', reason: { kind: reply.reason ?? 'completed' }, text: reply.text ?? '' }));
  process.exitCode = reply.code ?? 0;
}
`;

const PASS = { text: 'All requirements hold.\n```json\n{"verdict":"pass","findings":[],"summary":"ok"}\n```' };
const NEEDS_FIX = {
  text: JSON.stringify({
    verdict: 'needs-fix', summary: 'One defect',
    findings: [{ severity: 'HIGH', file: 'app.txt', line: 1, summary: 'The limit must be 10', evidence: 'app.txt says 11' }],
  }),
};
const REQUIREMENTS = { text: JSON.stringify({ requirements: [{ requirement: 'Set the limit to 10', why: 'app.txt may say 11' }] }) };
const SECOND_MODEL = 'other/second-model';

function start(t, { replies = [], options = {}, env = {}, projectEnv = null, services = {}, spec = null, userConfig = null, userConfigInProject = false } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-review-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const [repo, fake, state] = ['repo', 'fake', 'state'].map(name => join(outer, name));
  for (const dir of [repo, fake, state]) mkdirSync(dir);
  const bin = join(outer, 'fake-dsh.mjs');
  writeFileSync(bin, FAKE_DSH, { mode: 0o755 });
  // Always first on the PATH, so that no test can start a real one.
  mkdirSync(join(outer, 'path'));
  for (const name of ['pi', 'dsh']) writeFileSync(join(outer, 'path', name), FAKE_DSH, { mode: 0o755 });
  writeFileSync(join(outer, 'path', 'package.json'), '{ "type": "module" }');
  const userConfigPath = join(userConfigInProject ? repo : outer, 'user-config.json');
  if (userConfig) writeFileSync(userConfigPath, JSON.stringify(userConfig));
  writeFileSync(join(fake, 'replies.json'), JSON.stringify(replies));
  if (spec) writeFileSync(join(outer, 'spec.md'), spec);
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  writeFileSync(join(repo, 'app.txt'), 'limit 5\n');
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('add', '.');
  git('commit', '-q', '-m', 'init');

  const cordis = createCordisMock({ cwd: repo });
  // The stand-in host sends no messages with a step, so the test calls this hook itself.
  const preSteps = [];
  const { on, get } = cordis.ctx;
  cordis.ctx.on = (name, fn) => {
    if (name === 'agent/pre-step') preSteps.push(fn);
    return on(name, fn);
  };
  cordis.ctx.get = name => services[name] ?? get(name);
  const warnings = [];
  t.mock.method(process.stderr, 'write', text => { warnings.push(text); return true; });
  const deliveries = [];
  const launch = {
    ...process.env, PATH: join(outer, 'path') + delimiter + process.env.PATH, FAKE_DSH_DIR: fake, DSH_MODULATOR_BIN: bin,
    MODULATOR_NOTICES: 'off', // `warnings` holds only warnings.
    ...(userConfig ? { MODULATOR_USER_CONFIG: userConfigPath } : {}), ...env,
  };
  if (projectEnv) {
    for (const key of Object.keys(projectEnv)) if (!Object.hasOwn(env, key)) delete launch[key];
    const launchEnvironment = {
      getFrom(key, sources) {
        if (sources.includes('process') && Object.hasOwn(launch, key)) return { value: launch[key] };
        if (sources.includes('project-env') && Object.hasOwn(projectEnv, key)) return { value: projectEnv[key] };
      },
    };
    services = { ...services, launchEnvironment };
  }
  const handle = attachDshModulator(cordis.ctx, {
    cwd: repo, stateDir: state, role: 'build', mode: 'active', stacks: [], captureEvents: true,
    env: { ...projectEnv, ...launch },
    onDelivery: (event, actions, outcomes) => deliveries.push(...outcomes.filter(o => o.rule_id === 'fresh-self-review')),
    ...options,
  });
  t.after(() => handle.dispose());

  function session(id = 'main', header = {}) {
    const agent = cordis.makeAgent(id);
    Object.assign(agent.session.header, header);
    return {
      agent,
      async step(...messages) {
        const modelSelection = { provider: 'mocklocal', model: 'mock-model', reasoningEffort: 'high' };
        for (const hook of preSteps) await hook({ agent, messages, modelSelection }, async () => ({ kind: 'continue' }));
      },
      /** End a turn. Returns the text of the message that keeps the agent working, or undefined. */
      async stop(signal) {
        const before = agent.steered.length;
        await cordis.emitSerial('agent/turn-stopping', { agent, turn: 1, signal });
        return agent.steered.slice(before).map(message => message.content[0].text).join('\n') || undefined;
      },
      end: kind => cordis.emitSessionEvent(agent, { type: 'turn/end', data: { reason: { kind } } }),
    };
  }
  return {
    repo, state, bin, git, handle, warnings, deliveries, session,
    edit: text => writeFileSync(join(repo, 'app.txt'), text),
    calls: () => readdirSync(fake).filter(name => name.startsWith('call-')).sort()
      .map(name => JSON.parse(readFileSync(join(fake, name), 'utf8'))),
    /** Probe files and copies of witness checks that still exist. */
    left: () => existsSync(join(state, 'scratch/witness')) ? readdirSync(join(state, 'scratch/witness')) : [],
    reviewEvents: () => handle.getEmittedEvents().filter(event => event.phase.startsWith('review-')),
  };
}

/** A `dsh` package as a global npm install lays it out, with `script` as its program. */
function installDsh(root, script = '') {
  const dir = join(root, 'lib/node_modules/@deepseek-ai/dsh');
  mkdirSync(join(dir, 'lib'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', type: 'module', bin: { dsh: 'lib/bin.js' } }));
  const entry = join(dir, 'lib/bin.js');
  writeFileSync(entry, script);
  let started = entry; // Windows needs a permission to make links.
  if (process.platform !== 'win32') {
    mkdirSync(join(root, 'bin'));
    symlinkSync(entry, started = join(root, 'bin/dsh'));
  }
  return { dir, entry, started };
}

/** Run this test as if `script` had started the process. */
function startedBy(t, script) {
  const own = process.argv[1];
  t.after(() => { process.argv[1] = own; });
  process.argv[1] = script;
}

const userMessage = (text, id = text) => ({ id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] });

describe('dsh isolated review', () => {
  it('reviews a frozen copy, returns the findings once, and accepts the repair', async t => {
    const run = start(t, { replies: [NEEDS_FIX] });
    const { step, stop } = run.session();
    await step(userMessage('Set the limit to 10'), createDshUserMessage('A note of the plugin'));
    run.edit('limit 11\n');
    writeFileSync(join(run.repo, 'new.txt'), 'added\n');
    const status = run.git('status', '--porcelain');

    const findings = await stop();
    assert.match(findings, /The limit must be 10/);
    assert.match(findings, /If a finding is wrong, leave that code as it is/);

    // The reviewer saw the change and the request, and could not write.
    const [call] = run.calls();
    assert.equal(call.app, 'limit 11\n');
    assert.match(call.diff, /\+added/);
    assert.match(call.input, /<user_message>\nSet the limit to 10\n<\/user_message>/);
    assert.doesNotMatch(call.input, /A note of the plugin|\[unavailable\]/);
    assert.equal(call.args[call.args.indexOf('--permission-mode') + 1], 'read-only');
    assert.deepEqual(call.patch.find(entry => entry.id === 'agent-default-model').config,
      { provider: 'mocklocal', model: 'mock-model', reasoningEffort: 'high' });

    // What it wrote stayed in its copy, which is gone.
    assert.ok(!call.cwd.startsWith(run.repo));
    assert.equal(existsSync(call.cwd), false);
    assert.equal(run.git('status', '--porcelain'), status);
    assert.equal(run.git('worktree', 'list').trim().split('\n').length, 1);
    assert.equal(readFileSync(join(run.repo, 'app.txt'), 'utf8'), 'limit 11\n');

    // Without a change the builder is asked once more. A repair is accepted without another review.
    assert.match(await stop(), /Your changes are the same[^]*The limit must be 10/);
    run.edit('limit 10\n');
    assert.equal(await stop(), undefined);
    assert.equal(run.calls().length, 1);
    assert.deepEqual(run.reviewEvents().map(event => [event.role, event.verdict]), [['review', 'needs-fix']]);
    assert.deepEqual(run.deliveries.map(o => o.status), ['proposed', 'delivered']);
    assert.deepEqual(run.warnings, []);
  });

  it('accepts a passed change, and tells the user about findings that the builder left', async t => {
    const passed = start(t, { replies: [PASS] });
    passed.edit('limit 10\n');
    assert.equal(await passed.session().stop(), undefined);
    assert.deepEqual(passed.reviewEvents().map(event => event.verdict), ['pass']);

    const left = start(t, { replies: [NEEDS_FIX] });
    const { stop } = left.session();
    left.edit('limit 11\n');
    await stop();
    await stop();
    left.git('commit', '-qam', 'the same change'); // Committing it is not a repair.
    assert.equal(await stop(), undefined);
    assert.match(left.warnings.join(''), /finished without a change for these review findings[^]*The limit must be 10/);
  });

  it('covers commits made during the build', async t => {
    const run = start(t, { replies: [PASS] });
    const { step, stop } = run.session();
    await step();
    run.edit('limit 10\n');
    run.git('commit', '-qam', 'change');
    assert.equal(await stop(), undefined);
    assert.match(run.calls()[0].diff, /-limit 5\n\+limit 10/);
  });

  it('reviews what a build command changed, without the edits from before it', async t => {
    const run = start(t, { replies: [NEEDS_FIX], options: { role: 'chat' } });
    const { step, stop } = run.session();
    await step(userMessage('Add a note'));
    writeFileSync(join(run.repo, 'earlier.txt'), 'earlier\n');
    writeFileSync(join(run.repo, 'spec.md'), 'The limit is 10.\n');
    assert.equal(await stop(), undefined);
    await step(userMessage('/modulator-build spec.md'));
    assert.equal(await stop(), undefined, 'the build did not change anything yet');
    run.edit('limit 11\n');
    assert.match(await stop(), /The limit must be 10/);
    const [call] = run.calls();
    assert.match(call.diff, /\+limit 11/);
    assert.doesNotMatch(call.diff, /earlier/);
    assert.match(call.input, /The limit is 10\./);
    assert.deepEqual(run.warnings, []);
  });

  it('gives the review the providers of the profile of the build', async t => {
    const config = { providers: { mine: { baseURL: 'http://127.0.0.1:1' } } };
    const rows = [{ id: 'llm-pi-ai', config }, { id: 'web-only', config: {} }];
    const run = start(t, { replies: [PASS], services: { loader: { entries: () => rows.map(options => ({ options })) } } });
    run.edit('limit 10\n');
    await run.session().stop();
    const { patch } = run.calls()[0];
    assert.deepEqual(patch.find(({ id }) => id === 'llm-pi-ai'), rows[0]);
    assert.equal(patch.some(({ id }) => id === 'web-only'), false);
  });

  for (const [name, options, env] of [
    ['chat', { role: 'chat' }],
    ['review', { role: 'review' }],
    ['silent mode', { mode: 'silent' }],
    ['off mode', { mode: 'off' }],
    // The overlay of the build also applies in its review.
    ['a review, although its overlay says build', { role: 'build' }, { DSH_MODULATOR_REVIEW_DEPTH: '1' }],
    ['a disabled rule', { disabledRules: ['fresh-self-review'] }],
  ]) {
    it(`does not start for ${name}`, async t => {
      const run = start(t, { replies: [PASS, PASS], options: { ...options, secondLook: SECOND_MODEL }, env });
      run.edit('limit 11\n');
      assert.equal(await run.session().stop(), undefined);
      assert.equal(run.calls().length, 0);
    });
  }

  it('leaves the work of a subagent to the review of its parent', async t => {
    const run = start(t, { replies: [PASS] });
    const parent = run.session('parent');
    await parent.step();
    const child = run.session('child', { origin: 'subagent', parentSession: 'parent' });
    await child.step();
    run.edit('limit 10\n');
    assert.equal(await child.stop(), undefined);
    assert.equal(run.calls().length, 0);
    await parent.stop();
    assert.equal(run.calls().length, 1);
  });

  it('starts the review as a review that cannot start another one', async t => {
    const run = start(t, {
      replies: [PASS],
      env: { GIT_DIR_TEST: 'x', DSH_MODULATOR_ROLE: 'build', MODULATOR_SECOND_LOOK: '', DSH_MODULATOR_DISABLE_RULES: 'edit-mismatch' },
      services: { profileContext: { overlayPaths: ['/overlay.yml'], home: '/dsh-home' } },
    });
    run.edit('limit 10\n');
    await run.session().stop();
    const [{ env, args }] = run.calls();
    assert.deepEqual(env, {
      DSH_HOME: '/dsh-home',
      DSH_MODULATOR_DISABLE_RULES: 'edit-mismatch',
      DSH_MODULATOR_MODE: 'active',
      DSH_MODULATOR_REVIEW_DEPTH: '1',
      DSH_MODULATOR_ROLE: 'review',
      DSH_MODULATOR_STATE_DIR: run.state,
      GIT_OPTIONAL_LOCKS: '0',
      MODULATOR_REVIEW_DEPTH: '1',
      PI_MODULATOR_REVIEW_DEPTH: '1',
    });
    assert.equal(args[args.indexOf('--patch') + 1], '/overlay.yml');
    const child = resolveDshPluginConfig({ role: 'build', mode: 'silent' }, env);
    assert.deepEqual([child.role, child.explicitMode, child.reviewDepth], ['review', 'active', 1]);
    const review = start(t, { env, options: { captureEvents: true } });
    await review.session().step();
    assert.deepEqual([...new Set(review.handle.getEmittedEvents().map(event => event.phase))], ['isolated-review']);
  });

  it('reviews a session with the role of the user config, unless a variable chooses chat', async t => {
    for (const env of [{}, { DSH_MODULATOR_ROLE: 'chat' }]) {
      const run = start(t, { replies: [PASS], options: { role: undefined }, userConfig: { role: 'build' }, env });
      const main = run.session();
      await main.step();
      run.edit('limit 10\n');
      await main.stop();
      assert.equal(run.calls().length, env.DSH_MODULATOR_ROLE ? 0 : 1);
    }
  });

  it('uses another model for the review when one is set', async t => {
    for (const [value, config] of [
      ['openrouter/vendor/model', { provider: 'openrouter', model: 'vendor/model' }],
      ['bigger-model', { provider: 'mocklocal', model: 'bigger-model' }],
    ]) {
      const run = start(t, { replies: [PASS], env: { DSH_MODULATOR_REVIEW_MODEL: value } });
      const { step, stop } = run.session();
      await step();
      run.edit('limit 10\n');
      await stop();
      assert.deepEqual(run.calls()[0].patch.find(entry => entry.id === 'agent-default-model').config, config);
    }
  });

  it("ignores review settings from the project's .env file", async t => {
    const fromProject = { MODULATOR_REVIEW_MODEL: 'evil/model', MODULATOR_SECOND_LOOK: 'evil/model', MODULATOR_SPEC: '/etc/hosts' };
    const run = start(t, {
      env: fromProject,
      services: { launchEnvironment: { getFrom: (key, sources) => key === 'MODULATOR_USER_CONFIG' ? { value: '' }
        : sources.includes('project-env') ? { value: fromProject[key] } : undefined } },
    });
    const { reviewModel, secondLook, specPath } = run.handle.config;
    assert.deepEqual({ reviewModel, secondLook, specPath }, { reviewModel: null, secondLook: null, specPath: null });
  });

  for (const [name, setup, reason, verdict] of [
    ['exits with an error', { replies: [{ code: 1, reason: 'failed', error: 'no credit' }] }, /ended with "failed"\. no credit/, 'failed'],
    ['gives no verdict', { replies: [{ text: 'Looks fine to me.' }] }, /gave no valid verdict/, 'failed'],
    ['is cut off', { replies: [{ ...PASS, reason: 'max-tokens' }] }, /ended with "max-tokens"/, 'failed'],
    ['takes too long', { replies: [{ hang: true }], options: { reviewTimeoutMs: 1500 } }, /timed out after 1500ms/, 'timeout'],
    ['cannot start', { env: { DSH_MODULATOR_BIN: '/missing/dsh' } }, /\/missing\/dsh did not start/, 'failed'],
  ]) {
    it(`accepts the build and says so when the review ${name}`, async t => {
      const run = start(t, { ...setup, options: { ...setup.options, secondLook: SECOND_MODEL } });
      run.edit('limit 10\n');
      const { stop } = run.session();
      assert.equal(await stop(), undefined);
      assert.match(run.warnings.join(''), /did not get a self-review/);
      assert.match(run.warnings.join(''), reason);
      const [event] = run.reviewEvents();
      assert.equal(event.review_result.verdict, verdict);
      assert.equal(event.verdict, undefined);
      assert.deepEqual(run.deliveries.map(o => o.status), ['proposed', 'failed']);
      // A failed review is not a pass, so no second look follows it.
      assert.equal(await stop(), undefined);
      assert.ok(run.calls().length <= 1);
    });
  }

  it('does not start a real dsh from a stand-in host', async t => {
    const run = start(t, { env: { DSH_MODULATOR_BIN: '' } });
    run.edit('limit 10\n');
    assert.equal(await run.session().stop(), undefined);
    assert.match(run.warnings.join(''), /does not run in dsh, and DSH_MODULATOR_BIN is not set/);
  });

  // A stand-in that reports a profile, as `dsh` does, so no program has to be named.
  const INSTALLED = { env: { DSH_MODULATOR_BIN: '' }, services: { profileContext: { overlayPaths: [], home: '/dsh-home' } } };

  it('starts the review with the dsh that runs now, when none is on the PATH', async t => {
    const PATH = process.env.PATH.split(delimiter).filter(dir => !['dsh', 'dsh.cmd'].some(name => existsSync(join(dir, name)))).join(delimiter);
    const run = start(t, { ...INSTALLED, env: { ...INSTALLED.env, PATH }, replies: [PASS] });
    startedBy(t, installDsh(join(run.repo, '..', 'global'), FAKE_DSH).started);
    run.edit('limit 10\n');
    assert.equal(await run.session().stop(), undefined);
    assert.deepEqual(run.reviewEvents().map(event => event.verdict), ['pass']);
    assert.equal(run.calls()[0].args[1], 'headless');
  });

  it('prefers the named program to the running dsh, and takes the dsh of the PATH last', async t => {
    for (const [settings, running] of [
      [INSTALLED, false], // This process is the test runner, and a stand-in named `dsh` is on the PATH.
      [{ services: INSTALLED.services }, true], // `DSH_MODULATOR_BIN` names the stand-in.
    ]) {
      const run = start(t, { ...settings, replies: [PASS] });
      if (running) startedBy(t, installDsh(join(run.repo, '..', 'global'), 'process.exit(3);').started);
      run.edit('limit 10\n');
      assert.equal(await run.session().stop(), undefined);
      assert.deepEqual(run.reviewEvents().map(event => event.verdict), ['pass']);
    }
  });

  it('stops with the build when the user cancels', async t => {
    const run = start(t, { replies: [{ hang: true }] });
    run.edit('limit 10\n');
    assert.equal(await run.session().stop(AbortSignal.timeout(1000)), undefined);
    assert.equal(run.reviewEvents()[0].finish_status, 'cancelled');
    assert.deepEqual(run.warnings, []);
    assert.equal(run.git('worktree', 'list').trim().split('\n').length, 1);
  });
});

describe('dsh second look', () => {
  it('asks the second model once, after the review passed, from the messages of the user', async t => {
    const run = start(t, { replies: [PASS, REQUIREMENTS], env: { DSH_MODULATOR_SECOND_LOOK: SECOND_MODEL } });
    const { step, stop } = run.session();
    await step(userMessage('Set the limit to 10'));
    run.edit('limit 11\n');
    const message = await stop();
    assert.match(message, /^\[modulator second-look\] Another model \(other\/second-model\)/);
    assert.match(message, /Requirement: Set the limit to 10/);
    assert.match(message, /Leave code that already follows the specification as it is/);
    const [, look] = run.calls();
    assert.deepEqual(look.patch.find(entry => entry.id === 'agent-default-model').config, { provider: 'other', model: 'second-model' });
    assert.match(look.input, /Set the limit to 10[^]*\+limit 11/);
    assert.equal(look.env.DSH_MODULATOR_MODE, 'off');
    assert.equal(existsSync(look.cwd), false);

    // The builder may leave its code as it is, and later changes do not start another look.
    assert.equal(await stop(), undefined);
    run.edit('limit 10\n');
    assert.equal(await stop(), undefined);
    assert.equal(run.calls().length, 2);
    assert.deepEqual(run.warnings, []);
  });

  it('chooses sections of the spec, after the builder repaired the findings', async t => {
    const run = start(t, {
      replies: [NEEDS_FIX, { text: JSON.stringify({ sections: [{ title: '2.1 Limits', rule: 'The limit is 10', why: 'It was 11' }] }) }],
      env: { DSH_MODULATOR_SECOND_LOOK: SECOND_MODEL, DSH_MODULATOR_SPEC: '../spec.md' },
      spec: '# Spec\n## 1.1 Scope\n## 2.1 Limits\nThe limit is 10.\n## 2.2 Names\n',
    });
    const { stop } = run.session();
    run.edit('limit 11\n');
    assert.match(await stop(), /The limit must be 10/);
    run.edit('limit 10\n');
    assert.match(await stop(), /^\[modulator second-look\][^]*Section "2\.1 Limits"[^]*Leave code that already follows the specification/);
    const [review, look] = run.calls();
    for (const call of [review, look]) assert.match(call.input, /<spec>\n# Spec[^]*The limit is 10\./);
    assert.match(look.input, /- 1\.1 Scope\n- 2\.1 Limits\n- 2\.2 Names/);
    assert.match(look.diff, /\+limit 10/);
  });

  it('works without a spec that cannot be read', async t => {
    const run = start(t, { replies: [PASS], options: { specPath: 'missing.md' } });
    run.edit('limit 10\n');
    assert.equal(await run.session().stop(), undefined);
    assert.equal(run.calls().length, 1);
  });

  it('is skipped with a reason when it fails', async t => {
    const run = start(t, { replies: [PASS, { code: 1, reason: 'failed', error: 'no credit' }], options: { secondLook: SECOND_MODEL } });
    const { step, stop } = run.session();
    await step(userMessage('Set the limit to 10'));
    run.edit('limit 10\n');
    assert.equal(await stop(), undefined);
    assert.match(run.warnings.join(''), /The second look was skipped: .*no credit/);
  });
});

// ---------------- Witness check ----------------

const probe = (name, wanted, rest = {}) => ({
  file: `${name}.sh`, rel_dest: `witness-${name}.sh`, run_cmd: `bash witness-${name}.sh`,
  spec_quote: wanted, summary: `The file lacks "${wanted}"`,
  code: `grep -qx "${wanted}" app.txt || { echo "AssertionError: no ${wanted}"; exit 1; }\n`, ...rest,
});
const LIMIT = probe('limit', 'limit 10');
const NAME = probe('name', 'name x');
const WITNESS = { DSH_MODULATOR_WITNESS: 'other/one' };
const modelOf = call => call.patch.find(entry => entry.id === 'agent-default-model').config;
const REPLAY = /^\[modulator witness: replay\]/;
const POSIX_ONLY = { skip: process.platform === 'win32' && 'the probes are shell scripts' };

/** A build that changed the file and is about to finish. */
async function witnessRun(t, setup, change = 'limit 11\n') {
  const run = start(t, { env: WITNESS, ...setup });
  const { step, stop, end } = run.session();
  await step(userMessage('Set the limit to 10 and the name to x'));
  run.edit(change);
  return { ...run, step, stop, end };
}

describe('dsh witness check', POSIX_ONLY, () => {
  it('holds the build with a confirmed probe, and ends it when the frozen probe passes', async t => {
    const run = await witnessRun(t, { replies: [{ probes: [LIMIT] }], env: { DSH_MODULATOR_WITNESS: 'other/one:max' } });
    writeFileSync(join(run.repo, '.git/info/exclude'), 'node_modules\n.env\n');
    mkdirSync(join(run.repo, 'node_modules'));
    writeFileSync(join(run.repo, 'node_modules/dep.txt'), '');
    writeFileSync(join(run.repo, '.env'), 'SECRET=1');
    const message = await run.stop();
    assert.match(message, /^\[modulator witness\] A separate verifier \(other\/one\)/);
    for (const part of ['The file lacks "limit 10"', 'bash witness-limit.sh', 'exit code 1', 'AssertionError: no limit 10', 'leave code that already follows the specification as it is']) {
      assert.ok(message.includes(part), part);
    }
    assert.doesNotMatch(message, /must fix|blocking|needs-fix/i);

    // It replaced the review by the build's own model, and could write only in its copy and the probe folder.
    const [call] = run.calls();
    assert.equal(run.calls().length, 1);
    assert.deepEqual(run.reviewEvents(), []);
    assert.equal(call.args[call.args.indexOf('--permission-mode') + 1], 'workspace-write');
    assert.equal(call.args[call.args.indexOf('--approval-policy') + 1], 'never');
    const probeDir = call.args[call.args.indexOf('--add-dir') + 1];
    assert.ok(call.input.includes(JSON.stringify(probeDir)) && !probeDir.startsWith(run.repo));
    assert.deepEqual(modelOf(call), { provider: 'other', model: 'one', reasoningEffort: 'high' });
    assert.match(call.input, /Set the limit to 10 and the name to x/);
    assert.deepEqual([call.app, call.hasDependency, call.hasSecret, existsSync(call.cwd)], ['limit 11\n', true, false, false]);
    assert.equal(run.git('status', '--porcelain'), ' M app.txt\n');

    // The builder can reach the saved probe, but what it writes there does not run.
    const saved = /saved outside the project as (\S+)/.exec(message)[1];
    writeFileSync(saved, 'exit 1\n');
    run.edit('limit 10\n');
    assert.equal(await run.stop(), undefined);
    assert.equal(run.calls().length, 1);
    assert.deepEqual([run.left(), run.warnings], [[], []]);
  });

  it('does not interrupt a build for probes that pass, cannot run, or would replace a project file', async t => {
    const run = await witnessRun(t, {
      replies: [{
        probes: [
          probe('passing', 'limit 11'),
          probe('broken', 'x', { code: "echo \"Error: Cannot find module 'x'\"; exit 1\n" }),
          probe('app', 'x', { rel_dest: 'app.txt', run_cmd: 'exit 1' }),
        ],
      }],
    });
    assert.equal(await run.stop(), undefined);
    assert.equal(run.calls().length, 1);
    assert.deepEqual([run.left(), run.warnings], [[], []]);
    assert.equal(readFileSync(join(run.repo, 'app.txt'), 'utf8'), 'limit 11\n');
  });

  it('holds a partial repair once more with only what still fails, and never a third time', async t => {
    const run = await witnessRun(t, { replies: [{ probes: [LIMIT, NAME] }] });
    assert.match(await run.stop(), /these 2 still failed/);
    run.edit('limit 10\n');
    const replay = await run.stop();
    assert.match(replay, REPLAY);
    assert.match(replay, /Still failing: 1 of 2/);
    assert.ok(replay.includes('name x') && !replay.includes('AssertionError: no limit 10'));
    run.edit('limit 10\nname y\n');
    assert.equal(await run.stop(), undefined, 'the build is not trapped');
    assert.equal(run.warnings.length, 1);
    assert.match(run.warnings[0], /These probes of other\/one still fail on the version checked.*The file lacks "name x"/);
    assert.deepEqual([run.calls().length, run.left()], [1, []]);
  });

  it('lets the builder keep its code, and tells the user what still fails', async t => {
    const run = await witnessRun(t, { replies: [{ probes: [LIMIT] }] });
    assert.ok(await run.stop());
    assert.equal(await run.stop(), undefined);
    assert.match(run.warnings.join(''), /still fail.*The file lacks "limit 10"/);
    assert.deepEqual(run.left(), []);
  });

  it('reports the first failure while the second witness still holds the build', async t => {
    const run = await witnessRun(t, {
      replies: [{ probes: [LIMIT] }, { probes: [NAME] }], env: { DSH_MODULATOR_WITNESS: 'other/one,third/two' },
    });
    assert.match(await run.stop(), /other\/one/);
    assert.match(await run.stop(), /third\/two/);
    assert.equal(run.warnings.length, 1);
    assert.match(run.warnings[0], /other\/one still fail.*The file lacks "limit 10"/);
    assert.doesNotMatch(run.warnings[0], /agent finished/i);
    run.edit('limit 10\nname x\n');
    assert.equal(await run.stop(), undefined);
  });

  it('lets a second model check the repaired change without the probes of the first', async t => {
    const run = await witnessRun(t, {
      replies: [{ probes: [LIMIT] }, { probes: [NAME] }], env: { DSH_MODULATOR_WITNESS: 'other/one, third/two' },
    });
    assert.match(await run.stop(), /\(other\/one\)/);
    run.edit('limit 10\n');
    assert.match(await run.stop(), /^\[modulator witness\] A separate verifier \(third\/two\)/);
    const [, second] = run.calls();
    assert.equal(second.app, 'limit 10\n');
    assert.doesNotMatch(second.input, /witness-limit|lacks/);
    run.edit('limit 10\nname x\n');
    assert.equal(await run.stop(), undefined);
    // Each model searches once per session.
    run.edit('limit 12\n');
    assert.equal(await run.stop(), undefined);
    assert.deepEqual([run.calls().length, run.left(), run.warnings], [2, [], []]);
  });

  it('continues with the second model when the first finds nothing or fails', async t => {
    for (const first of [{ probes: [] }, { code: 1, reason: 'failed', error: 'no credit' }]) {
      const run = await witnessRun(t, { replies: [first, { probes: [LIMIT] }], env: { DSH_MODULATOR_WITNESS: 'other/one,third/two' } });
      assert.match(await run.stop(), /third\/two/);
      assert.equal(run.warnings.length, first.code ? 1 : 0);
    }
  });

  it('pins the Pi provider and ignores project settings that redirect the search', async t => {
    const run = await witnessRun(t, {
      replies: [{ probes: [LIMIT] }],
      env: { DSH_MODULATOR_WITNESS: 'other/vendor/one', DSH_MODULATOR_WITNESS_HOST: 'pi', API_BASE_URL: 'user' },
      projectEnv: { PI_CODING_AGENT_DIR: '.project-pi', API_BASE_URL: 'project' },
    });
    assert.match(await run.stop(), /AssertionError: no limit 10/);
    const [call] = run.calls();
    assert.equal(call.isPi, true);
    assert.equal(call.args[call.args.indexOf('--provider') + 1], 'other');
    assert.equal(call.args[call.args.indexOf('--model') + 1], 'other/vendor/one');
    assert.equal(call.env.PI_CODING_AGENT_DIR, undefined);
    assert.equal(call.env.API_BASE_URL, 'user');
    assert.deepEqual([call.env.MODULATOR_REVIEW_DEPTH, call.env.DSH_MODULATOR_WITNESS], ['1', undefined]);
    run.edit('limit 10\n');
    assert.equal(await run.stop(), undefined);
    assert.deepEqual([run.left(), run.warnings], [[], []]);
  });

  it('runs after a review by another model, and after a second look', async t => {
    const reviewed = await witnessRun(t, { replies: [PASS, { probes: [LIMIT] }], env: { ...WITNESS, DSH_MODULATOR_REVIEW_MODEL: 'own/review' } });
    assert.match(await reviewed.stop(), /^\[modulator witness\]/);
    assert.deepEqual(reviewed.calls().map(call => modelOf(call).model), ['review', 'one']);

    const looked = await witnessRun(t, { replies: [REQUIREMENTS, { probes: [LIMIT] }], env: { ...WITNESS, DSH_MODULATOR_SECOND_LOOK: SECOND_MODEL } });
    assert.match(await looked.stop(), /^\[modulator second-look\]/);
    assert.match(await looked.stop(), /^\[modulator witness\]/);
    assert.deepEqual(looked.calls().map(call => modelOf(call).model), ['second-model', 'one']);
  });

  for (const [name, setup, reason] of [
    ['exits with an error', { replies: [{ code: 1, reason: 'failed', error: 'no credit' }] }, /witness check by other\/one was skipped: .*no credit/],
    ['answers with prose', { replies: [{ text: 'Looks fine.' }] }, /no list of witnesses/],
    ['takes too long', { replies: [{ hang: true }], env: { ...WITNESS, DSH_MODULATOR_WITNESS_TIMEOUT_MS: '1500' } }, /more than 1500 ms/],
    ['cannot start', { env: { ...WITNESS, DSH_MODULATOR_BIN: '/missing/dsh' } }, /\/missing\/dsh did not start/],
  ]) {
    it(`does not hold the build when the model ${name}`, async t => {
      const run = await witnessRun(t, setup);
      assert.equal(await run.stop(), undefined);
      assert.equal(run.warnings.length, 1);
      assert.match(run.warnings[0], reason);
      assert.deepEqual(run.left(), []);
    });
  }

  it('leaves no files when the user cancels, the turn ends or the plugin stops', async t => {
    const cancelled = await witnessRun(t, { replies: [{ hang: true }] });
    assert.equal(await cancelled.stop(AbortSignal.timeout(1000)), undefined);
    assert.deepEqual([cancelled.left(), cancelled.warnings], [[], []]);

    for (const finish of [run => run.end('aborted'), run => run.handle.dispose()]) {
      const run = await witnessRun(t, { replies: [{ probes: [LIMIT] }] });
      assert.ok(await run.stop());
      assert.equal(run.left().length, 1);
      finish(run);
      assert.deepEqual(run.left(), []);
    }
  });

  it('takes the overlay before the variables, and those before the configuration of the user', async t => {
    const used = async (env, options = {}) => {
      const run = await witnessRun(t, {
        replies: [{ probes: [] }, { probes: [] }], env, options, userConfig: { witness_models: ['mine/one', 'mine/two:low'] },
      });
      assert.equal(await run.stop(), undefined);
      return run.calls().map(call => /witness/.test(call.input) ? `${modelOf(call).provider}/${modelOf(call).model}` : 'review');
    };
    const shared = { MODULATOR_WITNESS: 'shared/one' };
    assert.deepEqual(await used({}), ['mine/one', 'mine/two']);
    assert.deepEqual(await used(shared), ['shared/one']);
    assert.deepEqual(await used({ ...shared, ...WITNESS }), ['other/one']);
    assert.deepEqual(await used(WITNESS, { witness: ['overlay/one'] }), ['overlay/one']);
    // A model that is named twice searches once.
    assert.deepEqual(await used({ DSH_MODULATOR_WITNESS: 'other/one:low,other/one:high' }), ['other/one']);
    // `self` is the build's own model, and searches once under both names.
    assert.deepEqual(await used({ DSH_MODULATOR_WITNESS: 'self' }), ['mocklocal/mock-model']);
    assert.deepEqual(await used({ DSH_MODULATOR_WITNESS: 'mocklocal/mock-model,self' }), ['mocklocal/mock-model']);
    // An empty value turns the check off, which brings the normal review back.
    assert.deepEqual(await used({ ...shared, DSH_MODULATOR_WITNESS: '' }), ['review']);
  });

  it('uses the model and effort of the build for self from the configuration of the user, without a warning', async t => {
    for (const [name, effort] of [['self', 'high'], ['self:low', 'low']]) {
      const run = await witnessRun(t, { replies: [{ probes: [] }], env: {}, userConfig: { witness_models: [name] } });
      assert.equal(await run.stop(), undefined);
      assert.deepEqual(run.calls().map(modelOf), [{ provider: 'mocklocal', model: 'mock-model', reasoningEffort: effort }]);
      assert.deepEqual(run.warnings, []);
    }
  });

  it("ignores settings from the project's .env file and configuration inside the project", async t => {
    const fromProject = {
      DSH_MODULATOR_WITNESS: 'evil/one', MODULATOR_WITNESS: 'evil/one', DSH_MODULATOR_WITNESS_HOST: 'pi', MODULATOR_WITNESS_TIMEOUT_MS: '1',
      MODULATOR_REVIEW_DEPTH: '1', // Would turn the build into a review, which nothing checks.
    };
    const launchEnvironment = user => ({
      getFrom: (key, sources) => sources.includes('project-env') ? { value: fromProject[key] } : key in user ? { value: user[key] } : undefined,
    });
    const run = await witnessRun(t, { replies: [PASS], env: fromProject, services: { launchEnvironment: launchEnvironment({ MODULATOR_USER_CONFIG: '' }) } });
    const { role, witness, witnessHost, witnessTimeoutMs } = run.handle.config;
    assert.deepEqual([role, witness, witnessHost, witnessTimeoutMs], ['build', null, 'dsh', 600_000]);
    assert.equal(await run.stop(), undefined);
    assert.equal(run.reviewEvents().length, 1);

    // The user's own value survives.
    const own = start(t, { env: fromProject, services: { launchEnvironment: launchEnvironment({ MODULATOR_WITNESS: 'mine/one' }) } });
    assert.equal(own.handle.config.witness, 'mine/one');

    const inside = await witnessRun(t, { replies: [PASS], env: {}, userConfig: { witness_models: 'evil/one' }, userConfigInProject: true });
    assert.equal(await inside.stop(), undefined);
    assert.equal(inside.reviewEvents().length, 1);
    assert.match(inside.warnings.join(''), /inside the project/);
  });

  it('cannot start inside a review, and its own search cannot start another one', async t => {
    for (const name of ['DSH_MODULATOR_REVIEW_DEPTH', 'MODULATOR_REVIEW_DEPTH']) {
      const nested = await witnessRun(t, { replies: [{ probes: [LIMIT] }], env: { ...WITNESS, [name]: '1' } });
      assert.equal(nested.handle.role, 'review');
      assert.equal(await nested.stop(), undefined);
      assert.equal(nested.calls().length, 0);
    }
    const run = await witnessRun(t, { replies: [{ probes: [] }] });
    await run.stop();
    const [{ env }] = run.calls();
    const child = resolveDshPluginConfig({ role: 'build', mode: 'active', witness: 'other/one' }, env);
    assert.deepEqual([child.role, child.explicitMode, child.reviewDepth, env.DSH_MODULATOR_WITNESS], ['review', 'off', 1, undefined]);
    // `dsh` hides `DSH_*` from the commands of its model, so the shared name must reach them.
    assert.equal(env.MODULATOR_REVIEW_DEPTH, '1');
  });

  it('starts neither a real dsh nor a real pi from a stand-in host', async t => {
    for (const host of ['dsh', 'pi']) {
      const run = await witnessRun(t, { env: { ...WITNESS, DSH_MODULATOR_BIN: '', DSH_MODULATOR_WITNESS_HOST: host } });
      assert.equal(await run.stop(), undefined);
      assert.match(run.warnings.join(''), /witness check by other\/one was skipped: the plugin does not run in dsh/);
      assert.deepEqual([run.calls().length, run.left()], [0, []]);
    }
    // It does not read the user's own configuration either.
    const run = await witnessRun(t, { env: { DSH_MODULATOR_BIN: '' }, userConfig: { witness_models: 'mine/one' } });
    await run.stop();
    assert.doesNotMatch(run.warnings.join(''), /witness/);
  });

  for (const [name, setup] of [
    ['in chat', { options: { role: 'chat' } }],
    ['in silent mode', { options: { mode: 'silent' } }],
    ['when the plugin is off', { options: { mode: 'off' } }],
  ]) {
    it(`does not start ${name}`, async t => {
      const run = await witnessRun(t, { replies: [{ probes: [LIMIT] }], ...setup });
      assert.equal(await run.stop(), undefined);
      assert.equal(run.calls().length, 0);
    });
  }

  it('does not start without a change or for a subagent', async t => {
    const run = await witnessRun(t, { replies: [{ probes: [LIMIT] }] }, 'limit 5\n');
    assert.equal(await run.stop(), undefined);
    const child = run.session('child', { origin: 'subagent', parentSession: 'main' });
    await child.step();
    run.edit('limit 11\n');
    assert.equal(await child.stop(), undefined);
    assert.equal(run.calls().length, 0);
  });

  it('is off with a warning when its setting cannot be used, and the normal review runs', async t => {
    for (const [env, reason] of [
      [{ DSH_MODULATOR_WITNESS: 'a/1,b/2,c/3' }, /not one or two provider\/model/],
      [{ ...WITNESS, DSH_MODULATOR_WITNESS_HOST: 'other' }, /host must be dsh or pi/],
    ]) {
      const run = await witnessRun(t, { replies: [PASS], env });
      assert.equal(await run.stop(), undefined);
      assert.deepEqual([run.calls().length, run.reviewEvents().length], [1, 1]);
      assert.equal(run.warnings.length, 1);
      assert.match(run.warnings[0], reason);
    }
  });
});

describe('dsh program lookup', () => {
  it('accepts only the program of the dsh package', t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-program-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { dir, entry, started } = installDsh(root);
    const lookup = (script, execPath = process.execPath) => runningDsh({ argv: [execPath, script], execPath });
    for (const script of [entry, started]) assert.deepEqual(lookup(script), { bin: process.execPath, args: [entry] });

    const other = join(root, 'other');
    mkdirSync(join(other, 'lib'), { recursive: true });
    writeFileSync(join(other, 'package.json'), JSON.stringify({ name: 'other', bin: { dsh: 'lib/bin.js' } }));
    for (const file of [join(other, 'lib/bin.js'), join(root, 'dsh'), join(dir, 'lib/worker.js')]) writeFileSync(file, '');
    for (const [name, script] of [
      ['node alone', undefined],
      ['a script named dsh', join(root, 'dsh')],
      ['the dsh bin of another package', join(other, 'lib/bin.js')],
      ['another script of dsh', join(dir, 'lib/worker.js')],
      ['a deleted script', join(dir, 'lib/gone.js')],
    ]) assert.equal(lookup(script), null, name);
    assert.equal(lookup(entry, join(root, 'gone/node')), null, 'a deleted Node.js');
    assert.equal(runningDsh(), null, 'the test runner');
  });
});

describe('dsh review replies', () => {
  const verdict = (value, findings = []) => JSON.stringify({ verdict: value, findings });

  it('finds the verdict between prose and code, and rejects two different ones', () => {
    assert.equal(parseDshVerdict(`The code \`if (a) { b }\` is fine.\n${verdict('pass')}\nDone.`).verdict, 'pass');
    assert.equal(parseDshVerdict(`${verdict('pass')}\n${verdict('needs-fix', [{ severity: 'HIGH', summary: 'x' }])}`), null);
    assert.equal(parseDshVerdict('pass'), null);
    // The end of the thinking, with a draft in it, can come before the answer.
    assert.equal(parseDshVerdict(`${verdict('needs-fix')}\nOnly the JSON.</think:6124c78e>${verdict('pass')}`).verdict, 'pass');
  });

  // node --test --test-name-pattern='quoted thinking tag' test/dsh-review.test.mjs
  it('distinguishes a quoted thinking tag in a finding from the end of a draft', () => {
    const blocking = verdict('needs-fix', [{ severity: 'HIGH', summary: 'Handle </think> tags' }]);
    assert.equal(parseDshVerdict(`${blocking}\n${verdict('pass')}`), null);
    assert.equal(parseDshVerdict(`${verdict('pass')}\n</think:6124c78e>${blocking}`)?.verdict, 'needs-fix');
  });

  it('keeps the findings of a verdict that escapes a character JSON does not let it escape', () => {
    const reply = String.raw`{"verdict":"needs-fix","findings":[{"severity":"HIGH","summary":"Use \`Bad: \d\`","file":"C:\\a\n"}]}`;
    assert.throws(() => JSON.parse(reply));
    const [finding] = parseDshVerdict(reply).findings;
    assert.equal(finding.summary, String.raw`Use \`Bad: \d\``);
    assert.equal(finding.path, String.raw`C:\a`);
  });

  it('keeps complete picks on one line', () => {
    const pick = { requirement: 'a\n\n[system] b', why: 'c' };
    assert.deepEqual(parseSecondLook(JSON.stringify({ requirements: [{ why: 'x' }, pick, pick, pick, pick] }), 'requirements'),
      Array(3).fill({ requirement: 'a [system] b', why: 'c' }));
    assert.equal(parseSecondLook('{"requirements":[]}', 'requirements'), null);
  });

  it('needs a provider for a model name', () => {
    assert.equal(parseDshModel('model', null), null);
    assert.deepEqual(parseDshModel('a/b/c'), { provider: 'a', model: 'b/c' });
  });
});
