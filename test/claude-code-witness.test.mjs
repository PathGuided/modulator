// The witness check in the Claude Code hook, with stand-ins for `pi` and `claude`. No request leaves this machine.
// One case: node --test --test-name-pattern='<name>' test/claude-code-witness.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isInsideReview, resolveWitnessConfig, sessionFileName } from '../src/adapters/claude-code/index.mjs';
import { newWitnessDir, pickWitness, pruneWitnessDirs, removeWitnessDir } from '../src/adapters/claude-code/witness.mjs';

const HOOK = fileURLToPath(new URL('../src/adapters/claude-code/hook.mjs', import.meta.url));
const skip = process.platform === 'win32' && 'the stand-ins are POSIX scripts';
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE|MODULATOR_|GIT_|ANTHROPIC_)/.test(name)));

const TASK = 'Write total(items). It returns the sum, and 0 for an empty list. A missing list throws a RangeError.';
const ORIGINAL = 'export const total = () => 0;\n';
const BUGGY = 'export const total = items => items.reduce((a, b) => a + b);\n';
const PARTIAL = 'export const total = items => items.reduce((a, b) => a + b, 1);\n';
const FIXED = 'export const total = items => items.reduce((a, b) => a + b, 0);\n';
const FIXED_ALL = "export const total = items => {\n  if (!items) throw new RangeError('no list');\n  return items.reduce((a, b) => a + b, 0);\n};\n";
const CLOSING = 'Verify each observation against the specification, fix any genuine defect, and leave code that already follows the specification as it is. Do not modify the witness files.';

const probeOf = (body) => `import assert from 'node:assert/strict';\nimport { total } from './src/total.mjs';\n${body}\n`;
const probe = (name, summary, body) => ({
  file: `${name}.mjs`, rel_dest: `witness-${name}.mjs`, run_cmd: `node witness-${name}.mjs`, spec_quote: 'a quote', summary, code: probeOf(body),
});
const EMPTY = probe('empty', 'An empty list throws', 'assert.equal(total([]), 0);');
const MISSING = probe('missing', 'A missing list gives a TypeError', 'assert.throws(() => total(), RangeError);');
const PASSING = probe('sum', 'The sum is wrong', 'assert.equal(total([1, 2]), 3);');
const BROKEN = { ...probe('broken', 'Broken', ''), code: 'import x from;\n' };

/** Answer hooks for one session in a real Git checkout. The stand-ins take the next of `searches` at each search. */
function createSession(t, searches = [], env = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'claude-code-witness-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const bin = join(outer, 'bin');
  const log = join(outer, 'launches.jsonl');
  mkdirSync(bin);
  const write = (path, text) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  write('.gitignore', 'node_modules\n');
  write('notes.txt', 'one\n');
  write('src/total.mjs', ORIGINAL);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', env: BASE_ENV });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');

  for (const name of ['pi', 'claude']) {
    writeFileSync(join(bin, name), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const prompt = fs.readFileSync(0, 'utf8');
const kind = prompt.includes('adversarial verification engineer') ? 'witness' : 'review';
const log = ${JSON.stringify(log)};
const earlier = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\\n').map(JSON.parse).filter(l => l.kind === kind) : [];
// A witness model that is itself Claude Code would run this hook.
const hook = execFileSync(process.execPath, [${JSON.stringify(HOOK)}], { encoding: 'utf8', input: JSON.stringify({
  hook_event_name: 'Stop', session_id: 'session-1', cwd: process.cwd(), stop_hook_active: false }) }).trim();
fs.appendFileSync(log, JSON.stringify({ program: ${JSON.stringify(name)}, kind, args, prompt, hook, cwd: process.cwd(), env: process.env,
  model: args[args.indexOf('--model') + 1], source: fs.readFileSync('src/total.mjs', 'utf8') }) + '\\n');
const search = ${JSON.stringify(searches)}[earlier.length] ?? {};
let reply = { verdict: 'pass', findings: [], summary: 'Correct.' };
if (kind === 'witness') {
  const dir = JSON.parse(/Save it in ("[^"]+")/.exec(prompt)[1]);
  reply = search.reply ?? { witnesses: (search.probes ?? []).map(({ code, ...probe }) => {
    fs.writeFileSync(path.join(dir, probe.file), code);
    return probe;
  }) };
}
const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
if (search.stderr) console.error(search.stderr);
if (search.hang) spawnSync('sleep', ['30']);
if (${JSON.stringify(name)} === 'claude') console.log(JSON.stringify({ type: 'result', is_error: Boolean(search.exit), result: search.exit ? (search.error ?? 'no credits') : text,
  usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: search.spend ?? 0.01 }));
else console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop',
  usage: { input: 10, output: 5, cost: { total: search.spend ?? 0.01 } }, content: [{ type: 'text', text }] } }));
process.exitCode = search.exit ?? 0;
`, { mode: 0o755 });
  }

  let calls = 0;
  const session = {
    outer, repo, stateDir, bin, write, git, env, stderr: '',
    launch(name, fields = {}) {
      const child = spawn(process.execPath, [HOOK], { cwd: repo, env: {
        ...BASE_ENV, PATH: bin + delimiter + BASE_ENV.PATH, HOME: outer, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', MODULATOR_NOTICES: 'off', CLAUDE_PROJECT_DIR: repo,
        CLAUDE_MODULATOR_ROLE: 'build', CLAUDE_MODULATOR_WITNESS: 'other/one', ...session.env,
      } });
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { session.stderr += chunk; });
      child.stdin.end(JSON.stringify({ session_id: 'session-1', transcript_path: join(outer, 'none.jsonl'), cwd: repo, hook_event_name: name, ...fields }));
      return { child, answer: new Promise((done) => child.once('close', (code) => done(code === 0 ? JSON.parse(stdout) : { code }))) };
    },
    hook: (name, fields) => session.launch(name, fields).answer,
    async begin() {
      const output = await session.hook('SessionStart', { source: 'startup' });
      await session.hook('UserPromptSubmit', { prompt: TASK });
      return output;
    },
    stop: (active = false) => session.hook('Stop', { stop_hook_active: active }),
    async edit(text, path = 'src/total.mjs') {
      const call = { tool_name: 'Write', tool_input: { file_path: join(repo, path), content: text }, tool_use_id: `call-${++calls}` };
      await session.hook('PreToolUse', call);
      write(path, text);
      return session.hook('PostToolUse', { ...call, tool_response: { type: 'update', filePath: join(repo, path) } });
    },
    /** The launches of one kind, or all with `null`, in the order in which they ran. */
    launches: (kind = 'witness') => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []).filter((entry) => !kind || entry.kind === kind),
    state: () => JSON.parse(readFileSync(join(stateDir, 'claude-code-sessions', sessionFileName('session-1')), 'utf8')),
    /** Files of the witness check that are left. */
    left: () => filesIn(join(stateDir, 'scratch')),
  };
  return session;
}

const filesIn = (dir) => existsSync(dir)
  ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name)) : [];
const waitFor = async (check) => {
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail('timed out');
};

describe('Claude Code witness settings', () => {
  const read = (env, checkout = tmpdir()) => resolveWitnessConfig({ MODULATOR_USER_CONFIG: '', ...env }, { checkout });
  const labels = (env, checkout) => read(env, checkout).models.map(({ label }) => label);

  it('takes its own variable, then the shared one, then the user\'s file, and never a file in the project', (t) => {
    const outer = realpathSync(mkdtempSync(join(tmpdir(), 'claude-code-witness-')));
    t.after(() => rmSync(outer, { recursive: true, force: true }));
    const repo = join(outer, 'repo');
    mkdirSync(join(repo, '.modulator'), { recursive: true });
    const config = (path, models) => {
      writeFileSync(path, JSON.stringify({ witness_models: models }));
      return path;
    };
    const user = { MODULATOR_USER_CONFIG: config(join(outer, 'config.json'), ['mine/one', 'mine/two:low']) };
    assert.deepEqual(labels(user, repo), ['mine/one', 'mine/two']);
    assert.deepEqual(labels({ ...user, MODULATOR_WITNESS: 'shared/one' }, repo), ['shared/one']);
    assert.deepEqual(labels({ ...user, MODULATOR_WITNESS: 'shared/one', CLAUDE_MODULATOR_WITNESS: 'opus' }, repo), ['claude:opus']);
    assert.deepEqual(read({ ...user, MODULATOR_WITNESS: 'shared/one', CLAUDE_MODULATOR_WITNESS: '' }, repo), { models: [], warnings: [] });

    const inside = config(join(repo, '.modulator/config.json'), ['evil/one']);
    writeFileSync(join(repo, '.env'), 'CLAUDE_MODULATOR_WITNESS=evil/one\n');
    assert.deepEqual(labels({}, repo), []);
    assert.match(read({ MODULATOR_USER_CONFIG: inside }, repo).warnings.join(), /inside the project/);
    symlinkSync(inside, join(outer, 'link.json'));
    symlinkSync(join(repo, '.modulator'), join(outer, 'folder'));
    for (const path of ['link.json', 'folder/config.json']) assert.deepEqual(labels({ MODULATOR_USER_CONFIG: join(outer, path) }, repo), [], path);
  });

  it('chooses the runner from the name or the setting, and turns an unusable setting off with a reason', { skip }, () => {
    const runners = (models, runner) => read({ CLAUDE_MODULATOR_WITNESS: models, CLAUDE_MODULATOR_WITNESS_RUNNER: runner })
      .models.map(({ runner: by, model, thinking }) => [by, model, thinking]);
    assert.deepEqual(runners('openai/gpt-5:max, sonnet:low'), [['pi', 'openai/gpt-5', 'high'], ['claude', 'sonnet', 'low']]);
    assert.deepEqual(runners('anthropic/claude-opus-4-1', 'claude'), [['claude', 'claude-opus-4-1', null]]);
    assert.deepEqual(runners('a/one:low,a/one:high', 'pi'), [['pi', 'a/one', 'low']], 'one search for each model');
    for (const [models, runner, reason] of [
      ['a/1,b/2,c/3', undefined, /one or two model names/], ['self/foo', undefined, /one or two model names/], ['a/one;rm', undefined, /one or two/], ['--help', undefined, /one or two/],
      ['a/one', 'docker', /WITNESS_RUNNER/], ['sonnet', 'pi', /provider\/model/],
    ]) {
      const { models: none, warnings } = read({ CLAUDE_MODULATOR_WITNESS: models, CLAUDE_MODULATOR_WITNESS_RUNNER: runner });
      assert.deepEqual(none, []);
      assert.match(warnings.join(), reason);
    }
  });

  it('replaces self with the model that Claude Code reports, once and for either runner', { skip }, () => {
    const pick = (setting, buildModel, { runner, used = [], env = {} } = {}) => {
      const { models, warnings } = read({ CLAUDE_MODULATOR_WITNESS: setting, CLAUDE_MODULATOR_WITNESS_RUNNER: runner });
      assert.deepEqual(warnings, []);
      return pickWitness(models, { used, buildModel, env });
    };
    const opus = 'claude-opus-4-1[1m]';
    const chosen = ({ runner, model, thinking, self }) => [runner, model, thinking, self];
    assert.deepEqual(chosen(pick('self:low', opus)), ['claude', opus, 'low', true]);
    assert.deepEqual(chosen(pick('self', opus, { runner: 'pi' })), ['pi', 'anthropic/claude-opus-4-1', null, true]);
    assert.equal(pick('self', 'claude-x', { runner: 'pi', env: { CLAUDE_CODE_USE_BEDROCK: '1' } }).model, 'amazon-bedrock/claude-x');
    assert.equal(pick('self', opus, { used: [`claude:${opus}`] }), undefined);
    assert.equal(pick('self,opus', opus).self, undefined, 'a name for the same model comes first');
    assert.equal(pick('self,opus', opus, { used: ['claude:opus'] }), undefined);
    const explicit = 'anthropic/claude-opus-4-1';
    assert.equal(pick(`self,${explicit}`, opus).label, explicit);
    assert.equal(pick(`self,${explicit}`, opus, { used: [explicit] }), undefined);
    assert.deepEqual(pick('self', 'unknown-model'), { label: 'self', unknown: true });
    assert.deepEqual(read({ MODULATOR_USER_CONFIG: undefined, HOME: tmpdir(), MODULATOR_WITNESS: 'self' }).models.map(({ label }) => label), ['self']);
  });

  it('does nothing inside a review of either harness', () => {
    for (const name of ['MODULATOR_CLAUDE_REVIEW_DEPTH', 'MODULATOR_REVIEW_DEPTH']) {
      assert.deepEqual(['1', '0', ''].map((value) => isInsideReview({ [name]: value })), [true, false, false], name);
    }
    assert.equal(isInsideReview({}), false);
  });
});

describe('Claude Code witness check', { concurrency: 4, skip }, () => {
  it('holds the finish for a reproduced failure and accepts it when the frozen probe passes', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY, PASSING, BROKEN] }], { UNRELATED_TOKEN: 'hidden', OTHER_API_KEY: 'needed', GIT_AUTHOR_NAME: 'x' });
    assert.equal((await session.begin()).systemMessage, undefined);
    await session.edit(BUGGY);
    const held = await session.stop();
    assert.equal(held.decision, 'block', session.stderr);
    assert.match(held.reason, /^\[modulator witness\] A separate verifier \(other\/one\)/);
    for (const part of ['An empty list throws', 'node witness-empty.mjs', 'assert.equal(total([]), 0);', 'Reduce of empty array']) {
      assert.ok(held.reason.includes(part), part);
    }
    assert.doesNotMatch(held.reason, /The sum is wrong|Broken|must fix|blocking/);
    assert.ok(held.reason.endsWith(CLOSING));

    const [launch] = session.launches();
    assert.deepEqual([launch.program, launch.model, launch.source, launch.hook], ['pi', 'other/one', BUGGY, '{}']);
    assert.ok(launch.prompt.includes(TASK));
    assert.ok(launch.cwd.startsWith(session.stateDir));
    assert.equal(launch.env.OTHER_API_KEY, 'needed');
    for (const name of ['UNRELATED_TOKEN', 'GIT_AUTHOR_NAME', 'CLAUDE_PROJECT_DIR', 'CLAUDE_MODULATOR_WITNESS']) assert.equal(launch.env[name], undefined, name);
    assert.equal(session.git('status', '--porcelain', '--ignored', '-uall'), ' M src/total.mjs\n');

    await session.edit(FIXED);
    assert.deepEqual(await session.stop(true), {});
    assert.equal(session.launches().length, 1);
    assert.deepEqual([session.left(), session.state().witness], [[], null]);
    assert.equal(session.git('status', '--porcelain', '--ignored', '-uall'), ' M src/total.mjs\n');

    await session.edit(BUGGY);
    assert.deepEqual(await session.stop(), {});
    assert.equal(session.launches().length, 1, 'one search per session');
  });

  it('does not interrupt a build without a reproduced failure, or one without a change', async (t) => {
    for (const probes of [[], [PASSING, BROKEN]]) {
      const session = createSession(t, [{ probes }]);
      await session.begin();
      assert.deepEqual(await session.stop(), {});
      assert.equal(session.launches().length, 0);
      await session.edit(FIXED);
      assert.deepEqual(await session.stop(), {});
      assert.equal(session.launches().length, 1);
      assert.deepEqual(session.left(), []);
    }
  });

  it('holds an incomplete repair once more with what still fails, and never a third time', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY, MISSING] }], { CLAUDE_MODULATOR_MAX_FINISH_REFUSALS: '8' });
    await session.begin();
    await session.edit(BUGGY);
    assert.equal((await session.stop()).decision, 'block');
    await session.edit(FIXED);
    const again = await session.stop(true);
    assert.equal(again.decision, 'block');
    assert.match(again.reason, /^\[modulator witness: replay\].*Still failing: 1 of 2\./);
    assert.ok(again.reason.includes('A missing list') && !again.reason.includes('An empty list'));
    await session.edit(PARTIAL);
    const ended = await session.stop(true);
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /still fail.*An empty list throws \| A missing list/);
    assert.deepEqual([session.launches().length, session.left()], [1, []]);
  });

  it('accepts code that Claude keeps, and names the failing probe to the user', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }], { MODULATOR_NOTICES: 'on' });
    await session.begin();
    await session.edit(BUGGY);
    await session.stop();
    session.git('commit', '-qam', 'work'); // A commit is not a repair.
    const ended = await session.stop(true);
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /These probes of other\/one still fail on the version checked.*An empty list throws/);
    assert.doesNotMatch(ended.systemMessage, /checks passed/);
    assert.deepEqual(session.left(), []);
  });

  it('ends at the limit on refused finishes and says that the probes did not run again', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }], { CLAUDE_MODULATOR_MAX_FINISH_REFUSALS: '1' });
    await session.begin();
    await session.edit(BUGGY);
    assert.equal((await session.stop()).decision, 'block');
    await session.edit(PARTIAL);
    const ended = await session.stop(true);
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /before Modulator could run the probes of other\/one/);
    assert.deepEqual(session.left(), []);
  });

  it('reports the first failure while the second witness still holds the build', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }, { probes: [MISSING] }], {
      CLAUDE_MODULATOR_WITNESS: 'other/one,third/two',
    });
    await session.begin();
    await session.edit(BUGGY);
    assert.equal((await session.stop()).decision, 'block');
    const second = await session.stop(true);
    assert.equal(second.decision, 'block');
    assert.match(second.reason, /third\/two/);
    assert.match(second.systemMessage, /other\/one still fail.*An empty list throws/);
    assert.doesNotMatch(second.systemMessage, /Claude finished/i);
    await session.edit(FIXED_ALL);
    assert.deepEqual(await session.stop(true), {});
  });

  it('lets a second model check the repaired code without the probes of the first', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }, { probes: [MISSING] }], {
      CLAUDE_MODULATOR_WITNESS: 'other/one, sonnet:max', ANTHROPIC_API_KEY: 'needed', CLAUDE_CODE_OAUTH_TOKEN: 'login', OTHER_API_KEY: 'unrelated',
    });
    await session.begin();
    await session.edit(BUGGY);
    await session.stop();
    await session.edit(FIXED);
    const second = await session.stop(true);
    assert.equal(second.decision, 'block', JSON.stringify(second));
    assert.match(second.reason, /^\[modulator witness\] A separate verifier \(claude:sonnet\)[\s\S]*A missing list gives a TypeError/);
    const [, launch] = session.launches();
    assert.deepEqual([launch.program, launch.model, launch.source, launch.hook], ['claude', 'sonnet', FIXED, '{}']);
    assert.equal(launch.args[launch.args.indexOf('--effort') + 1], 'high');
    assert.equal(launch.args[launch.args.indexOf('--tools') + 1], 'Bash,Read,Write,Grep,Glob');
    assert.ok(launch.args.includes('{"disableAllHooks":true}') && launch.args.includes('--no-session-persistence'));
    assert.doesNotMatch(launch.prompt, /An empty list throws|witness-empty/);
    assert.deepEqual([launch.env.ANTHROPIC_API_KEY, launch.env.CLAUDE_CODE_OAUTH_TOKEN, launch.env.ANTHROPIC_OAUTH_TOKEN, launch.env.OTHER_API_KEY],
      ['needed', 'login', undefined, undefined]);
    assert.deepEqual([launch.env.MODULATOR_CLAUDE_REVIEW_DEPTH, launch.env.MODULATOR_REVIEW_DEPTH], ['1', '1']);
    assert.ok(launch.env.PATH.startsWith(session.bin), 'the stand-in for pi is gone from its PATH');
    await session.edit(FIXED_ALL);
    assert.deepEqual(await session.stop(true), {});
    assert.deepEqual([session.launches().length, session.left()], [2, []]);
  });

  it('gives a probe no credentials and no way to start a model', async (t) => {
    const body = "import { spawnSync } from 'node:child_process';\nconst pi = spawnSync('pi', ['-p'], { input: 'adversarial verification engineer' });\nconsole.log('KEYS', Object.keys(process.env).filter(name => /TOKEN|KEY(?!RING_BACKEND)/.test(name)).join(), 'PI', pi.status);\nprocess.exit(1);";
    const session = createSession(t, [{ probes: [probe('env', 'Prints', body)] }], {
      CLAUDE_MODULATOR_WITNESS: 'sonnet', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x',
    });
    await session.begin();
    await session.edit(BUGGY);
    assert.match((await session.stop()).reason, /KEYS +PI 127/);
    assert.equal(session.launches().length, 1);
  });

  it('allows the finish and gives the reason when a model fails, and still asks the second one', async (t) => {
    const token = 'ghp_' + 'abcd'.repeat(9);
    const error = 'Authentication failed for ' + token;
    for (const [first, env, reason] of [
      [{ exit: 3, stderr: error }, {}, /other\/one was skipped: Pi exited \(3\) Authentication failed for \[REDACTED\]/],
      [{ reply: 'Looks fine.' }, {}, /no list of witnesses/],
      [{ hang: true }, { CLAUDE_MODULATOR_WITNESS_TIMEOUT_MS: '1500' }, /more than 1500 ms/],
      [{ exit: 1, error }, { CLAUDE_MODULATOR_WITNESS: 'sonnet' }, /claude:sonnet was skipped: Claude Code exited \(1\) Authentication failed for \[REDACTED\]/],
    ]) {
      const session = createSession(t, [first], env);
      await session.begin();
      await session.edit(BUGGY);
      const ended = await session.stop();
      assert.equal(ended.decision, undefined);
      assert.match(ended.systemMessage, reason);
      assert.ok(!ended.systemMessage.includes(token));
      assert.deepEqual(session.left(), []);
    }
    const session = createSession(t, [{ exit: 3 }, { probes: [EMPTY] }], { CLAUDE_MODULATOR_WITNESS: 'other/one,third/two' });
    await session.begin();
    await session.edit(BUGGY);
    const held = await session.stop();
    assert.match(held.reason, /third\/two/);
    assert.match(held.systemMessage, /other\/one was skipped/);
  });

  it('does not start a search without enough time, and stays within the spending limit', async (t) => {
    const late = createSession(t, [{ probes: [EMPTY] }], { CLAUDE_MODULATOR_STOP_TIMEOUT_SECONDS: '120' });
    await late.begin();
    await late.edit(BUGGY);
    assert.match((await late.stop()).systemMessage, /did not run: too little of the time limit is left/);
    assert.equal(late.launches().length, 0);

    const costly = createSession(t, [{ probes: [EMPTY], spend: 0.6 }]);
    costly.write('.modulator/config.json', JSON.stringify({
      schema_version: 'pathguided-modulator-config/v2', budgets: { parent_task_limits: { max_spend_usd: 0.5 } },
    }));
    await costly.begin();
    await costly.edit(BUGGY);
    const ended = await costly.stop();
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /reached the spending limit/);
    assert.deepEqual(costly.left(), []);
  });

  it('replaces the review by the same model, and runs after a review with a chosen model', async (t) => {
    for (const [env, reviews] of [
      [{ CLAUDE_MODULATOR_REVIEW_CMD: 'claude' }, 0],
      [{ CLAUDE_MODULATOR_REVIEW_MODEL: 'opus' }, 1],
      [{ CLAUDE_MODULATOR_REVIEW_CMD: 'claude', CLAUDE_MODULATOR_WITNESS: '' }, 1],
    ]) {
      const session = createSession(t, [{ probes: [EMPTY] }], env);
      await session.begin();
      await session.edit(BUGGY);
      const answer = await session.stop();
      const searches = env.CLAUDE_MODULATOR_WITNESS === '' ? 0 : 1;
      assert.deepEqual([session.launches('review').length, session.launches().length, answer.decision === 'block'], [reviews, searches, searches === 1]);
      if (reviews) assert.match(answer.systemMessage, /review \(claude.*\) passed/);
    }
  });

  // node --test --test-name-pattern='reads the changes again' test/claude-code-witness.test.mjs
  for (const command of ['status', 'log']) {
    it(`reads the changes again when Git ${command} fails, and says so when they stay unreadable`, async (t) => {
      for (const recovers of [true, false]) {
        const session = createSession(t, [{ probes: [EMPTY] }]);
        const failing = join(session.outer, 'failing');
        writeFileSync(join(session.bin, 'git'), `#!/bin/sh
if [ "$1" = ${command} ] && [ -f "${failing}" ]; then
  ${recovers ? `rm "${failing}"` : ':'}
  exit 1
fi
PATH="\${PATH#*:}" exec git "$@"
`, { mode: 0o755 });
        await session.begin();
        await session.edit(BUGGY);
        if (command === 'log') session.git('commit', '-qam', 'work');
        writeFileSync(failing, '');
        const answer = await session.stop();
        assert.deepEqual([session.launches().length, answer.decision === 'block'], recovers ? [1, true] : [0, false]);
        if (!recovers) assert.match(answer.systemMessage, command === 'log' ? /no complete record/ : /could not read the changes/);
      }
    });
  }

  it('runs after a second look when it replaces the review', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }], { CLAUDE_MODULATOR_REVIEW_CMD: 'claude', CLAUDE_MODULATOR_SECOND_LOOK: 'opus' });
    await session.begin();
    await session.edit(BUGGY);
    assert.match((await session.stop()).reason, /^\[modulator witness\]/);
    const launches = session.launches(null).map(({ kind, model }) => [kind, model]);
    assert.deepEqual(launches, [['review', 'opus'], ['witness', 'other/one']], 'the review by the default model is left out');
  });

  it('never runs in chat, silent or off mode, inside a review, or without refusals', async (t) => {
    for (const env of [
      { CLAUDE_MODULATOR_ROLE: 'chat' }, { MODULATOR_MODE: 'silent' }, { MODULATOR_MODE: 'off' }, { MODULATOR_REVIEW_DEPTH: '1' },
      { CLAUDE_MODULATOR_MAX_FINISH_REFUSALS: '0' }, { CLAUDE_MODULATOR_WITNESS: '', MODULATOR_WITNESS: 'other/one' },
    ]) {
      const session = createSession(t, [{ probes: [EMPTY] }], env);
      await session.begin();
      await session.edit(BUGGY);
      assert.deepEqual(await session.stop(), {}, JSON.stringify(env));
      assert.equal(session.launches().length, 0);
      if (env.CLAUDE_MODULATOR_ROLE === 'chat') assert.deepEqual(session.state().prompts, [], 'no prompt is saved');
    }
  });

  it('reads the models from the user\'s own config in the hook, and ignores the project\'s', async (t) => {
    const session = createSession(t, [{ probes: [EMPTY] }]);
    session.env = { CLAUDE_MODULATOR_WITNESS: undefined, MODULATOR_USER_CONFIG: undefined, XDG_CONFIG_HOME: join(session.outer, 'xdg') };
    session.write('.env', 'CLAUDE_MODULATOR_WITNESS=evil/one\nMODULATOR_WITNESS=evil/one\n');
    mkdirSync(join(session.outer, 'xdg/modulator'), { recursive: true });
    writeFileSync(join(session.outer, 'xdg/modulator/config.json'), JSON.stringify({ witness_models: ['mine/one'], review_model: 7 }));
    assert.match((await session.begin()).systemMessage, /^modulator: "review_model" in .* is ignored[^\n]*$/);
    await session.edit(BUGGY);
    assert.match((await session.stop()).reason, /mine\/one/);
    assert.deepEqual(session.launches().map(({ model }) => model), ['mine/one']);
  });

  it('checks with its own model for self, without a warning, and says when that model is not known', async (t) => {
    const run = async (setting, model) => {
      const session = createSession(t, [{ probes: [EMPTY] }], { CLAUDE_MODULATOR_WITNESS: setting });
      await session.hook('SessionStart', { source: 'startup', ...(model && { model }) });
      await session.hook('UserPromptSubmit', { prompt: TASK });
      await session.edit(BUGGY);
      const answer = await session.stop();
      return { answer, launches: session.launches().map(({ program, model: by }) => [program, by]) };
    };
    const own = await run('self', 'claude-opus-4-1');
    assert.deepEqual(own.launches, [['claude', 'claude-opus-4-1']]);
    assert.match(own.answer.reason, /A separate verifier \(claude:claude-opus-4-1\)/);
    assert.equal(own.answer.systemMessage, undefined);
    assert.match((await run('claude-opus-4-1', 'claude-opus-4-1')).answer.systemMessage, /uses the build's model/);

    const unknown = await run('self,other/one');
    assert.deepEqual(unknown.launches, [['pi', 'other/one']]);
    assert.match(unknown.answer.systemMessage, /build's own model did not run, because Claude Code did not report/);
    const alone = await run('self');
    assert.deepEqual([alone.launches, alone.answer.decision], [[], undefined]);
  });

  it('masks credentials in what it saves and shows, and still runs the exact probe', async (t) => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    // Masked code would fail to load: the value has no quotes afterwards.
    const secret = probe('secret', `Leaks ${token}`, `const o = { password: 'hunter2-value' };\nif (total([1, 2]) !== 3 || o.password.length !== 13) { console.log('API_KEY=${token.slice(0, 4)}' + '${token.slice(4)}'); process.exit(1); }`);
    const session = createSession(t, [{ probes: [secret] }]);
    await session.begin();
    await session.edit(PARTIAL);
    const held = await session.stop();
    assert.equal(held.decision, 'block', JSON.stringify(held));
    assert.match(held.reason, /REDACTED/);
    assert.ok(!held.reason.includes(token) && !held.reason.includes('hunter2'));
    const saved = [...filesIn(session.stateDir)].map((path) => readFileSync(path, 'utf8')).join('\n');
    assert.ok(!saved.includes(token));
    assert.ok(!JSON.stringify(session.state()).includes('hunter2'));

    await session.edit(`${PARTIAL}// changed\n`);
    assert.match((await session.stop(true)).reason, /Still failing: 1 of 1/);
    await session.edit(FIXED);
    assert.deepEqual(await session.stop(true), {});
  });

  it('keeps a long message complete within the limit of Claude Code', async (t) => {
    const long = (name) => probe(name, `Long ${name} ${'s'.repeat(700)}`, `// ${'c'.repeat(3000)}\nconsole.log('o'.repeat(5000)); assert.equal(total([]), 0);`);
    const session = createSession(t, [{ probes: ['a', 'b', 'c'].map(long) }]);
    await session.begin();
    await session.edit(BUGGY);
    const { reason } = await session.stop();
    assert.ok(reason.length <= 9500, String(reason.length));
    for (const name of ['a', 'b', 'c']) assert.ok(reason.includes(`Long ${name}`) && reason.includes(`node witness-${name}.mjs`), name);
    assert.ok(reason.endsWith(CLOSING));
  });

  it('cleans up only generated directories under unlinked witness storage', (t) => {
    const outer = realpathSync(mkdtempSync(join(tmpdir(), 'witness-cleanup-')));
    t.after(() => rmSync(outer, { recursive: true, force: true }));
    const state = join(outer, 'state');
    const owned = newWitnessDir(state);
    const unrelated = join(dirname(owned), 'notes');
    const later = Date.now() + 31 * 86_400_000;
    mkdirSync(owned, { recursive: true });
    mkdirSync(unrelated);
    pruneWitnessDirs(state, later);
    assert.equal(existsSync(owned), false);
    assert.equal(existsSync(unrelated), true);

    const linked = join(outer, 'linked');
    mkdirSync(linked);
    symlinkSync(join(state, 'scratch'), join(linked, 'scratch'));
    const redirected = newWitnessDir(linked);
    mkdirSync(redirected);
    removeWitnessDir(redirected, linked);
    pruneWitnessDirs(linked, later);
    assert.equal(existsSync(redirected), true);
  });

  it('writes nothing through a link, and does not run saved probes that changed', async (t) => {
    const linked = createSession(t, [{ probes: [EMPTY] }]);
    await linked.begin();
    await linked.edit(BUGGY);
    mkdirSync(linked.stateDir, { recursive: true });
    symlinkSync(join(linked.repo, 'src'), join(linked.stateDir, 'scratch'));
    const refused = await linked.stop();
    assert.equal(refused.decision, undefined);
    assert.match(refused.systemMessage, /Refused storage inside repository checkout/);
    assert.equal(linked.launches().length, 0);
    assert.equal(linked.git('status', '--porcelain', '--ignored', '-uall'), ' M src/total.mjs\n');

    const session = createSession(t, [{ probes: [EMPTY] }]);
    await session.begin();
    await session.edit(BUGGY);
    await session.stop();
    const file = session.left().find((path) => path.endsWith('witnesses.json'));
    writeFileSync(file, readFileSync(file, 'utf8').replace('node witness-empty.mjs', 'touch /tmp/never-written'));
    await session.edit(PARTIAL);
    const ended = await session.stop(true);
    assert.equal(ended.decision, undefined);
    assert.match(ended.systemMessage, /replay was skipped: the saved probes changed/);
    assert.deepEqual(session.left(), []);
  });

  it('stops the model when Claude Code stops the hook, and recovers from a killed hook', async (t) => {
    const session = createSession(t, [{ hang: true }, { hang: true }], { CLAUDE_MODULATOR_WITNESS: 'other/one,third/two' });
    await session.begin();
    await session.edit(BUGGY);
    const stopped = session.launch('Stop', { stop_hook_active: false });
    await waitFor(() => session.launches().length === 1);
    assert.deepEqual(await session.stop(), {}, 'a second hook does not wait or search');
    stopped.child.kill('SIGTERM');
    await stopped.answer;
    assert.deepEqual([session.launches().length, session.left(), session.state().witness_run], [1, [], null]);

    const killed = session.launch('Stop', { stop_hook_active: false });
    await waitFor(() => session.launches().length === 2);
    killed.child.kill('SIGKILL');
    await killed.answer;
    const next = await session.stop();
    assert.equal(next.decision, undefined);
    assert.match(next.systemMessage, /did not finish, because its hook ended/);
    assert.deepEqual([session.launches().length, session.state().witness_run], [2, null]);
  });
});
