// Self-review and second look of a `dsh` build, with a stand-in for the `dsh` command. No model is called.
// One case: node --test --test-name-pattern='<name>' test/dsh-review.test.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { attachDshModulator, createDshUserMessage, resolveDshPluginConfig } from '../src/adapters/dsh/index.mjs';
import { parseDshModel, parseDshVerdict, parseSecondLook } from '../src/adapters/dsh/spawn-review.mjs';
import { createCordisMock } from '../scripts/stand-in-hosts.mjs';

// Records each launch, damages its own copy of the project, and prints the next prepared reply.
const FAKE_DSH = `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.FAKE_DSH_DIR;
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8');
const number = readdirSync(dir).filter(name => name.startsWith('call-')).length;
const patches = args.flatMap((arg, i) => arg === '--patch' ? [args[i + 1]] : []);
writeFileSync(join(dir, 'call-' + number + '.json'), JSON.stringify({
  args, input, cwd: process.cwd(),
  patch: JSON.parse(readFileSync(patches.at(-1), 'utf8')),
  app: readFileSync('app.txt', 'utf8'),
  diff: execFileSync('git', ['diff', 'HEAD'], { encoding: 'utf8' }),
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => /MODULATOR|^GIT_|^DSH_HOME$/.test(key))),
}));
writeFileSync('app.txt', 'changed by the reviewer');
writeFileSync('reviewer-notes.txt', 'left by the reviewer');
const reply = JSON.parse(readFileSync(join(dir, 'replies.json'), 'utf8'))[number];
if (reply.hang) setInterval(() => {}, 1000);
else {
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

function start(t, { replies = [], options = {}, env = {}, services = {}, spec = null } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-review-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const [repo, fake, state] = ['repo', 'fake', 'state'].map(name => join(outer, name));
  for (const dir of [repo, fake, state]) mkdirSync(dir);
  const bin = join(outer, 'fake-dsh.mjs');
  writeFileSync(bin, FAKE_DSH, { mode: 0o755 });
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
  const deliveries = [];
  const handle = attachDshModulator(cordis.ctx, {
    cwd: repo, stateDir: state, role: 'build', mode: 'active', stacks: [], captureEvents: true,
    env: { ...process.env, FAKE_DSH_DIR: fake, DSH_MODULATOR_BIN: bin, ...env },
    onDelivery: (event, actions, outcomes) => deliveries.push(...outcomes.filter(o => o.rule_id === 'fresh-self-review')),
    ...options,
  });
  t.after(() => handle.dispose());
  const warnings = [];
  t.mock.method(process.stderr, 'write', text => { warnings.push(text); return true; });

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
    };
  }
  return {
    repo, state, bin, git, handle, warnings, deliveries, session,
    edit: text => writeFileSync(join(repo, 'app.txt'), text),
    calls: () => readdirSync(fake).filter(name => name.startsWith('call-')).sort()
      .map(name => JSON.parse(readFileSync(join(fake, name), 'utf8'))),
    reviewEvents: () => handle.getEmittedEvents().filter(event => event.phase.startsWith('review-')),
  };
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
    });
    assert.equal(args[args.indexOf('--patch') + 1], '/overlay.yml');
    const child = resolveDshPluginConfig({ role: 'build', mode: 'silent' }, env);
    assert.deepEqual([child.role, child.explicitMode, child.reviewDepth], ['review', 'active', 1]);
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
      services: { launchEnvironment: { getFrom: (key, sources) => sources.includes('project-env') ? { value: fromProject[key] } : undefined } },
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

describe('dsh review replies', () => {
  const verdict = (value, findings = []) => JSON.stringify({ verdict: value, findings });

  it('finds the verdict between prose and code, and rejects two different ones', () => {
    assert.equal(parseDshVerdict(`The code \`if (a) { b }\` is fine.\n${verdict('pass')}\nDone.`).verdict, 'pass');
    assert.equal(parseDshVerdict(`${verdict('pass')}\n${verdict('needs-fix', [{ severity: 'HIGH', summary: 'x' }])}`), null);
    assert.equal(parseDshVerdict('pass'), null);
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
