// `modulator-harness --witness`, with a scripted builder and a local model server as the other models.
// No request leaves this machine. One case: node --test --test-name-pattern="<name>" test/harness-witness.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureGitObservation } from '../src/adapters/pi/observations.mjs';
import { main } from '../src/cli/harness.mjs';
import { resolveRegisteredModel } from '../src/harness/pi-model.mjs';
import { readSession } from '../src/harness/saved-session.mjs';
import { runSession } from '../src/harness/session.mjs';
import { startStub } from './model-stub.mjs';

const skip = process.platform === 'win32' && 'the probes are POSIX commands';

const TASK = 'Write total(items) in total.mjs. It returns the sum, and 0 for an empty list. A missing list throws a RangeError.';
const BUGGY = 'export const total = items => items.reduce((a, b) => a + b);\n';
const PARTIAL = 'export const total = items => items.reduce((a, b) => a + b, 1);\n';
const FIXED = 'export const total = items => items.reduce((a, b) => a + b, 0);\n';
const FIXED_ALL = "export const total = items => {\n  if (!items) throw new RangeError('no list');\n  return items.reduce((a, b) => a + b, 0);\n};\n";

const probe = (name, body, rest = {}) => ({
  file: `${name}.mjs`, rel_dest: `witness-${name}.mjs`, run_cmd: `node witness-${name}.mjs`, spec_quote: '0 for an empty list',
  summary: `${name} is wrong`, code: `import assert from 'node:assert/strict';\nimport { total } from './total.mjs';\n${body}\n`, ...rest,
});
const EMPTY = probe('empty', 'assert.equal(total([]), 0);');
const MISSING = probe('missing', 'assert.throws(() => total(), RangeError);');
const PASSING = probe('sum', 'assert.equal(total([1, 2]), 3);');
const BROKEN = probe('broken', 'this is not JavaScript');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function setup(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'harness-witness-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'total.mjs'), 'export const total = () => 0;\n');
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'config', 'user.email', 'test@example.invalid');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'start');
  return { outer, cwd };
}

// The providers and models of the local server.
const PROVIDERS = {
  a: ['one'], b: ['two'], other: ['extra'], env: ['model'], flag: ['model'], mock: ['workhorse'],
};

/** Name a local server in Pi's `models.json`. Each search takes the next of `searches`. Returns what each was given. */
async function installModels(t, { outer }, searches) {
  const launches = [];
  const stub = await startStub(request => {
    if (!request.results.length) {
      const cwd = /<cwd>\n(.*)\n<\/cwd>/.exec(request.system)[1];
      launches.push({ prompt: request.prompt, model: request.model, thinking: request.thinking, source: readFileSync(join(cwd, 'total.mjs'), 'utf8') });
    }
    const search = searches[launches.length - 1];
    // A first turn that is paid for, before the reply below.
    if (search.command && !request.results.length) return { tool: 'bash', args: { command: search.command }, tokens: 20 };
    if (search.hang) return { hang: true };
    if (search.fail) return { error: search.fail };
    const dir = JSON.parse(/Save it in ("[^"]+")/.exec(request.prompt)[1]);
    const witnesses = (search.probes ?? []).map(({ code, ...probe }) => {
      writeFileSync(join(dir, probe.file), code);
      return probe;
    });
    return { text: search.reply ?? JSON.stringify({ witnesses }), tokens: (search.spend ?? 0.02) * 1000 };
  });
  t.after(() => stub.close());
  const agentDir = join(outer, 'agent');
  stub.writeModels(agentDir, PROVIDERS);
  setEnv(t, 'PI_CODING_AGENT_DIR', agentDir);
  return () => launches;
}

function setEnv(t, name, value) {
  const before = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
}

let callId = 0;
const write = source => ({
  type: 'toolCall', id: `c${++callId}`, name: 'bash', arguments: { command: `cat > total.mjs <<'END'\n${source}END` },
});
const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const PASS = { verdict: 'pass', summary: 'Correct.', findings: [] };
const REJECT = { verdict: 'needs-fix', summary: 'Wrong.', findings: [{ severity: 'blocking', summary: 'no check', file: 'total.mjs', line: 1 }] };

// Each step is a content block, or a function of the request context. Requests cost $0.01.
function scripted(steps) {
  const contexts = [];
  const complete = async context => {
    contexts.push(structuredClone(context));
    const step = steps.shift();
    assert.ok(step, 'the session asked for more replies than the script has');
    const block = typeof step === 'function' ? step(context) : step;
    return {
      role: 'assistant', content: [block], stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop',
      usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } }, timestamp: 0,
    };
  };
  return { complete, contexts, steps };
}

const lastUser = context => context.messages.filter(message => message.role === 'user').at(-1).content;
const cents = usd => Math.round(usd * 100);

/** Run a build against the searches of the stand-in. */
async function build(t, { steps, searches = [], models = ['other/extra'], replacesReview = true, timeoutMs, repo = setup(t), ...extra }) {
  const launches = await installModels(t, repo, searches);
  const script = scripted(steps);
  const spend = { usd: 0, limit: 1 };
  const warnings = [];
  const runDir = join(repo.outer, 'run');
  const result = await runSession({
    role: 'build', task: TASK, cwd: repo.cwd, complete: script.complete, model: 'mock/workhorse', stateDir: join(repo.outer, 'state'),
    runDir, signal: new AbortController().signal, spend, minutes: 5, onWarning: warning => warnings.push(warning),
    witness: { models, replacesReview, timeoutMs }, ...extra,
  });
  assert.equal(existsSync(join(runDir, 'witness')), false, 'no probe or copy is left');
  assert.equal(git(repo.cwd, 'status', '--porcelain'), 'M total.mjs', 'the checkout has only the change of the builder');
  const events = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ type }) => type === 'witness');
  return { repo, runDir, script, spend, warnings, result, events, launches: launches(), checks: result.witness?.checks };
}

test('a confirmed witness reaches the builder as an observation and the build ends when the frozen probe passes', { skip }, async t => {
  const { result, script, launches, checks, events, spend } = await build(t, {
    models: ['other/extra:xhigh'], searches: [{ probes: [PASSING, EMPTY, BROKEN] }],
    steps: [write(BUGGY), text('Done.'), write(FIXED), text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, false);
  assert.equal(script.steps.length, 0);
  assert.ok(script.contexts.every(context => !context.systemPrompt.includes('Review the uncommitted change')), 'no self-review');

  assert.equal(launches.length, 1);
  assert.equal(launches[0].model, 'other/extra');
  assert.equal(launches[0].thinking, 'high', 'xhigh is lowered');
  assert.equal(launches[0].source, BUGGY);
  assert.match(launches[0].prompt, /0 for an empty list/);

  const message = lastUser(script.contexts[2]);
  assert.match(message, /^\[modulator witness\] A separate verifier \(other\/extra\)/);
  assert.match(message, /empty is wrong/);
  assert.match(message, /leave code that already follows the specification as it is/i);
  assert.doesNotMatch(message, /sum is wrong|broken is wrong/, 'a passing probe and one that cannot load are dropped');

  assert.equal(checks.length, 1);
  assert.equal(checks[0].status, 'delivered');
  assert.equal(checks[0].outcome, 'passed');
  assert.deepEqual(checks[0].witnesses.map(({ command, status }) => [command, status]), [['node witness-empty.mjs', 'failed']]);
  assert.deepEqual(checks[0].replays, [{ still_failing: 0 }]);
  assert.deepEqual(events.map(({ phase }) => phase), ['search', 'replay']);
  assert.equal(cents(result.witness.cost_usd), 2);
  assert.equal(cents(spend.usd), 6, 'four builder requests and the search');
  assert.equal(cents(result.usage.cost.total), 4, 'the usage of the builder leaves the search out');
});

test('probes that pass or cannot load do not interrupt the build', { skip }, async t => {
  const { result, checks, warnings } = await build(t, {
    searches: [{ probes: [PASSING, BROKEN] }], steps: [write(FIXED_ALL), text('Done.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(checks[0].status, 'none');
  assert.deepEqual(checks[0].witnesses, []);
  assert.deepEqual(warnings, []);
});

test('a frozen probe that can no longer import the function leaves the result unknown', { skip }, async t => {
  const { result, checks, events, warnings } = await build(t, {
    searches: [{ probes: [EMPTY] }],
    steps: [write(BUGGY), text('Done.'), write('export default items => items.reduce((a, b) => a + b, 0);\n'), text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(checks[0].outcome, 'unknown');
  assert.deepEqual(checks[0].replays, [{ still_failing: 0, invalid: 1 }]);
  assert.deepEqual(checks[0].still_failing, []);
  assert.equal(events.find(event => event.phase === 'replay').invalid, 1);
  assert.match(warnings.join('\n'), /1 invalid probe/);
});

// One probe relies on a default export which the first repair drops. The named export still works.
const DEFAULT = probe('default', '', {
  code: "import total from './total.mjs';\nimport assert from 'node:assert/strict';\nassert.equal(total([]), 0);\n",
});
const withDefault = source => source + 'export default total;\n';

test('an invalid probe does not hide a failure when the builder keeps the repair', { skip }, async t => {
  const { result, checks, warnings, script } = await build(t, {
    searches: [{ probes: [DEFAULT, MISSING] }],
    steps: [write(withDefault(BUGGY)), text('Done.'), write(FIXED), text('Fixed.'), text('Keeping it.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(checks[0].outcome, 'failing');
  assert.deepEqual(checks[0].replays, [{ still_failing: 1, invalid: 1 }]);
  assert.deepEqual(checks[0].still_failing.map(p => p.summary), ['missing is wrong']);
  assert.match(lastUser(script.contexts[4]), /missing is wrong/);
  assert.doesNotMatch(lastUser(script.contexts[4]), /default is wrong/);
  assert.match(warnings.join('\n'), /1 invalid probe/);
});

test('a new replay can pass after a repair restores the invalid probe and fixes the failure', { skip }, async t => {
  const { result, checks, warnings } = await build(t, {
    searches: [{ probes: [DEFAULT, MISSING] }],
    steps: [write(withDefault(BUGGY)), text('Done.'), write(FIXED), text('Fixed.'), write(withDefault(FIXED_ALL)), text('Fixed both.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(checks[0].outcome, 'passed');
  assert.deepEqual(checks[0].replays, [{ still_failing: 1, invalid: 1 }, { still_failing: 0 }]);
  assert.deepEqual(warnings, []);
});

test('a partial repair is held once more, and never a third time', { skip }, async t => {
  const { result, script, checks, warnings } = await build(t, {
    searches: [{ probes: [EMPTY, MISSING] }],
    steps: [write(BUGGY), text('Done.'), write(FIXED), text('Fixed.'), write(PARTIAL), text('Fixed again.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(script.steps.length, 0);
  const message = lastUser(script.contexts[4]);
  assert.match(message, /^\[modulator witness: replay\].*Still failing: 1 of 2\./);
  assert.match(message, /missing is wrong/);
  assert.doesNotMatch(message, /empty is wrong/);
  assert.deepEqual(checks[0].replays, [{ still_failing: 1 }, { still_failing: 2 }], 'a regression of a repaired probe is seen too');
  assert.equal(checks[0].outcome, 'failing');
  assert.equal(checks[0].still_failing.length, 2);
  assert.ok(warnings.some(warning => /still fail.*empty is wrong \| missing is wrong/.test(warning)), warnings.join('\n'));
});

test('a builder that keeps its code can finish at once', { skip }, async t => {
  const { result, script, checks, warnings } = await build(t, {
    searches: [{ probes: [EMPTY] }], steps: [write(BUGGY), text('Done.'), text('The code is right.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.report, 'The code is right.');
  assert.equal(script.steps.length, 0);
  assert.deepEqual(checks[0].replays, []);
  assert.equal(checks[0].outcome, 'failing');
  assert.equal(warnings.length, 1);
});

test('a second model checks the repaired change without seeing the first probes', { skip }, async t => {
  const { result, launches, checks, spend } = await build(t, {
    models: ['a/one', 'b/two:low'], searches: [{ probes: [EMPTY] }, { probes: [MISSING] }],
    steps: [write(BUGGY), text('Done.'), write(FIXED), text('Fixed.'), write(FIXED_ALL), text('Fixed all.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.deepEqual(launches.map(({ model, source }) => [model, source]), [['a/one', BUGGY], ['b/two', FIXED]]);
  assert.doesNotMatch(launches[1].prompt, /empty is wrong|witness-empty/);
  assert.deepEqual(checks.map(({ model, outcome }) => [model, outcome]), [['a/one', 'passed'], ['b/two:low', 'passed']]);
  assert.equal(cents(spend.usd), 10, 'six builder requests and two searches');
});

for (const [name, search, reason, timeoutMs] of [
  ['fails after a paid turn', { command: 'true', fail: 'no access' }, /could not run the search: .*no access/],
  ['gives no list', { reply: 'All good.' }, /no list of witnesses/],
  ['does not end', { hang: true }, /took more than 3000 ms/, 3000],
]) {
  test(`when a model ${name}, the next one still runs and the build finishes`, { skip }, async t => {
    const { result, checks, warnings, spend } = await build(t, {
      models: ['a/one', 'b/two'], searches: [search, {}], steps: [write(FIXED_ALL), text('Done.')], timeoutMs,
    });
    assert.equal(result.outcome, 'finished', result.reason);
    // A loaded machine can also take more than the short limit for the second model.
    assert.equal(checks.length, 2);
    if (!timeoutMs) assert.equal(checks[1].status, 'none');
    assert.equal(checks[0].status, 'skipped');
    assert.match(checks[0].reason, reason);
    assert.ok(warnings.some(warning => warning.startsWith('Witness check by a/one skipped')));
    if (!timeoutMs) assert.equal(cents(spend.usd), 6, 'a failed search is charged too');
  });
}

for (const [name, extra, reason] of [
  ['no turn is left for a repair', { maxTurns: 3, steps: [write(PARTIAL), write(BUGGY), text('Done.')] }, /turn limit/],
  ['no time is left for a repair', { minutes: 0.9 }, /time limit/],
  ['the budget is spent', { spend: { usd: 0, limit: 0.02 } }, /spending limit of \$0\.02/],
  ['Modulator is silent', { mode: 'silent' }, /silent mode/],
  ['Modulator is off', { mode: 'off' }, /off mode/],
]) {
  test(`a passing build finishes without a paid search when ${name}`, { skip }, async t => {
    const { result, launches, checks } = await build(t, { steps: [write(BUGGY), text('Done.')], ...extra });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(launches.length, 0);
    assert.equal(checks[0].status, 'skipped');
    assert.match(checks[0].reason, reason);
  });
}

test('witnesses that reach the spending limit are charged but not delivered', { skip }, async t => {
  const spend = { usd: 0, limit: 0.05 };
  const { result, script, checks } = await build(t, {
    searches: [{ probes: [EMPTY], spend: 0.04 }], steps: [write(BUGGY), text('Done.')], spend,
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(script.contexts.length, 2);
  assert.equal(checks[0].status, 'skipped');
  assert.match(checks[0].reason, /spending limit/);
  assert.equal(checks[0].witnesses.length, 1, 'the result still names what failed');
  assert.equal(cents(spend.usd), 6);
});

test('a failing replay is not sent when no turn is left to act on it', { skip }, async t => {
  const { result, checks } = await build(t, {
    searches: [{ probes: [EMPTY] }], maxTurns: 5,
    steps: [write(BUGGY), text('Done.'), write(FIXED), write(PARTIAL), text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.deepEqual(checks[0].replays, [{ still_failing: 1 }]);
  assert.equal(checks[0].outcome, 'failing');
});

test('a cancelled search cancels the run', { skip }, async t => {
  const cancel = new AbortController();
  // The search reaches the server, and is cancelled while it waits for the reply.
  const search = { get hang() { setImmediate(() => cancel.abort(new Error('cancelled'))); return true; } };
  const { result } = await build(t, { searches: [search], steps: [write(BUGGY), text('Done.')], signal: cancel.signal });
  assert.equal(result.outcome, 'cancelled');
});

test('with its own review model the review runs first, and a repair is reviewed again', { skip }, async t => {
  const reviewer = scripted([text(PASS), text(PASS)]);
  const { result, checks } = await build(t, {
    replacesReview: false, reviewer: { complete: reviewer.complete, model: 'mock/reviewer' }, searches: [{ probes: [EMPTY] }],
    steps: [write(BUGGY), text('Done.'), () => {
      assert.equal(reviewer.contexts.length, 1, 'the review came before the witness');
      return write(FIXED);
    }, text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(reviewer.contexts.length, 2);
  assert.equal(checks[0].outcome, 'passed');
});

test('a builder that rejected the review and then keeps its code still finishes', { skip }, async t => {
  const reviewer = scripted([text(REJECT)]);
  const { result, checks } = await build(t, {
    replacesReview: false, reviewer: { complete: reviewer.complete, model: 'mock/reviewer' }, searches: [{ probes: [EMPTY] }],
    steps: [write(BUGGY), text('Done.'), text('Rejected 1: "It returns the sum"'), text('The code is right.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.rejected_findings.length, 1);
  assert.equal(checks[0].status, 'delivered');
});

test('no witness check runs when no review is left for a repair', { skip }, async t => {
  const reviewer = scripted([text(REJECT), text(PASS)]);
  const { result, launches, checks } = await build(t, {
    replacesReview: false, reviewer: { complete: reviewer.complete, model: 'mock/reviewer' },
    steps: [write(BUGGY), text('Done.'), write(FIXED), text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(reviewer.contexts.length, 2);
  assert.equal(launches.length, 0);
  assert.match(checks[0].reason, /review limit/);
});

test('a second look runs before the witness check that replaces the review', { skip }, async t => {
  const look = scripted([text({ requirements: [{ requirement: '0 for an empty list', why: 'No start value.' }] })]);
  const { result, script, launches } = await build(t, {
    secondLook: { complete: look.complete, model: 'mock/look' }, searches: [{}],
    steps: [write(BUGGY), text('Done.'), write(FIXED_ALL), text('Fixed.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.second_look.status, 'delivered');
  assert.match(lastUser(script.contexts[2]), /^\[modulator second-look\]/);
  assert.equal(launches[0].source, FIXED_ALL);
});

test('a continued session checks the repair of an earlier review finding with witnesses', { skip }, async t => {
  const repo = setup(t);
  const first = scripted([write(BUGGY), text('Done.'), text(REJECT), write(FIXED)]);
  const stopped = await runSession({
    role: 'build', task: TASK, cwd: repo.cwd, complete: first.complete, model: 'mock/workhorse', stateDir: join(repo.outer, 'state'),
    runDir: join(repo.outer, 'first'), signal: new AbortController().signal, spend: { usd: 0, limit: 1 }, minutes: 5, maxTurns: 3,
  });
  assert.equal(stopped.outcome, 'turn-limit');
  const saved = readSession(join(repo.outer, 'first', 'session.json'), ['bash']);
  const { result, script, checks } = await build(t, {
    repo, saved, searches: [{ probes: [MISSING] }], steps: [text('Fixed.'), write(FIXED_ALL), text('Fixed all.')],
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(script.steps.length, 0);
  assert.equal(checks[0].outcome, 'passed');
});

// ---------------- Command line ----------------

async function runCli(t, { outer, cwd }, argv, { builder = scripted([]), opened = [] } = {}) {
  setEnv(t, 'MODULATOR_STATE_DIR', join(outer, 'state'));
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, TASK);
  const previous = { cwd: process.cwd(), out: process.stdout.write, err: process.stderr.write };
  let stderr = '';
  process.chdir(cwd);
  process.stderr.write = chunk => { stderr += chunk; return true; };
  process.stdout.write = chunk => typeof chunk === 'string' && chunk.startsWith('{') ? true : previous.out.call(process.stdout, chunk);
  try {
    const code = await main(argv.map(arg => arg === 'SPEC' ? spec : arg), {
      async openModel(reference, root, options) {
        opened.push([reference, options]);
        if (reference === 'other/unknown') throw new Error('Model "other/unknown" not found.');
        const [, label, thinking] = /^(.*?)(?::(\w+))?$/.exec(reference ?? 'mock/workhorse');
        return { label, thinking: options?.thinkingCap && thinking === 'max' ? 'high' : thinking, priced: true, complete: builder.complete };
      },
    });
    const runs = join(outer, 'state', 'runs');
    return { code, stderr, result: JSON.parse(readFileSync(join(runs, readdirSync(runs).at(-1), 'result.json'), 'utf8')) };
  } finally {
    process.chdir(previous.cwd);
    process.stdout.write = previous.out;
    process.stderr.write = previous.err;
  }
}

test('the CLI runs the check, counts its cost and reports it', { skip }, async t => {
  const repo = setup(t);
  await installModels(t, repo, [{ probes: [EMPTY] }, {}]);
  const opened = [];
  const builder = scripted([write(BUGGY), text('Done.'), write(FIXED), text('Fixed.')]);
  const { code, stderr, result } = await runCli(t, repo, ['build', 'SPEC', '--witness', 'a/one:max, mock/workhorse'], { builder, opened });
  assert.equal(code, 0, stderr);
  const options = { thinkingCap: 'high', requireRegistered: true, workload: 'witness' };
  assert.deepEqual(opened.slice(1), [['a/one:max', options], ['mock/workhorse', options]]);
  assert.deepEqual(result.witness.models, ['a/one:high', 'mock/workhorse']);
  assert.equal(result.review_model, null);
  assert.equal(cents(result.cost_usd), 8);
  assert.match(stderr, /--witness uses the build model \(mock\/workhorse\)/);
});

test('the CLI scopes an earlier failure to the check before a second repair', { skip }, async t => {
  const repo = setup(t);
  await installModels(t, repo, [{ probes: [EMPTY] }, { probes: [MISSING] }]);
  let before;
  const builder = scripted([
    write(BUGGY), text('Done.'),
    () => {
      before = captureGitObservation(repo.cwd).git.diff_sha256;
      return text('Keep it.');
    },
    write(FIXED_ALL), text('Fixed both.'),
  ]);
  const { code, stderr, result } = await runCli(t, repo, ['build', 'SPEC', '--witness', 'a/one,b/two'], { builder });
  assert.equal(code, 0, stderr);
  assert.equal(result.report, 'Fixed both.');
  assert.doesNotMatch(stderr, /The build finished/);
  assert.match(stderr, /a\/one still fail.*empty is wrong/);
  const after = captureGitObservation(repo.cwd).git.diff_sha256;
  assert.ok(before && after && before !== after);
  assert.deepEqual(result.witness.checks.map(check => [check.outcome, check.outcome_diff_sha256]), [
    ['failing', before], ['passed', after],
  ]);
});

test('self is the build model with its thinking level, needs no second model and gives no warning', { skip }, async t => {
  const repo = setup(t);
  await installModels(t, repo, [{}, {}, {}]);
  const run = async (witness, model = 'mock/workhorse:low') => {
    const opened = [];
    const builder = scripted([write(FIXED_ALL), text('Done.')]);
    const { code, stderr, result } = await runCli(t, repo, ['build', 'SPEC', '--model', model, '--witness', witness], { builder, opened });
    assert.equal(code, 0, stderr);
    git(repo.cwd, 'checkout', '-q', '.');
    rmSync(join(repo.outer, 'state'), { recursive: true });
    return { models: result.witness.models, warned: /uses the build model/.test(stderr), opened: opened.map(([reference]) => reference) };
  };
  assert.deepEqual(await run('self'), { models: ['mock/workhorse:low'], warned: false, opened: ['mock/workhorse:low'] });
  assert.deepEqual((await run('self:max')).models, ['mock/workhorse:high']);
  // The same model under both names searches once. Naming it is what gives the warning.
  const named = await run('mock/workhorse,self');
  assert.deepEqual([named.models, named.warned], [['mock/workhorse'], true]);
});

function useWitnessConfig(t, { outer }, model) {
  const path = join(outer, 'user.json');
  writeFileSync(path, JSON.stringify({ witness_models: [model] }));
  setEnv(t, 'MODULATOR_USER_CONFIG', path);
}

test('the option comes before the user config, and --review-model keeps the review', { skip }, async t => {
  const repo = setup(t);
  await installModels(t, repo, [{}]);
  useWitnessConfig(t, repo, 'env/model');
  const builder = scripted([write(FIXED_ALL), text('Done.'), text(PASS)]);
  const { code, stderr, result } = await runCli(t, repo, ['build', 'SPEC', '--use-user-config', '--witness', 'flag/model', '--review-model', 'mock/reviewer'], { builder });
  assert.equal(code, 0, stderr);
  assert.deepEqual(result.witness.models, ['flag/model']);
  assert.equal(result.reviewed, true);
  assert.equal(result.review_model, 'mock/reviewer');
});

test('harness --config selects both the witness and the internal profile bundle', { skip }, async t => {
  const repo = setup(t);
  useWitnessConfig(t, repo, 'env/model');
  await installModels(t, repo, [{}]);
  const path = join(repo.outer, 'session.yaml');
  const missing = join(repo.outer, 'missing.json');
  writeFileSync(path, `witness_models: [flag/model]\nmodel_profiles:\n  file: ${JSON.stringify(missing)}\n  context: example\n`);
  const { code, stderr, result } = await runCli(t, repo, ['build', 'SPEC', '--config', path], {
    builder: scripted([write(FIXED_ALL), text('Done.')]),
  });
  assert.equal(code, 0, stderr);
  assert.deepEqual(result.witness.models, ['flag/model']);
  assert.match(stderr, /invalid or inaccessible model_profiles/);
});

test('the user config turns the check on with --use-user-config', { skip }, async t => {
  const repo = setup(t);
  await installModels(t, repo, [{}]);
  useWitnessConfig(t, repo, 'env/model');
  const { result } = await runCli(t, repo, ['build', 'SPEC', '--use-user-config'], { builder: scripted([write(FIXED_ALL), text('Done.')]) });
  assert.deepEqual(result.witness.models, ['env/model']);
});

test('witness setup rejects unknown IDs and a matching ID on another provider', () => {
  const gateway = { provider: 'gateway', id: 'acme/demo' };
  const models = [{ provider: 'acme', id: 'other' }, gateway];
  assert.equal(resolveRegisteredModel('acme/unknown', models).model, undefined);
  assert.equal(resolveRegisteredModel('acme/demo', models).model, undefined);
  assert.deepEqual(resolveRegisteredModel('gateway/acme/demo:high', models), { model: gateway, thinkingLevel: 'high' });
});

test('an unusable setting stops the run before any request', async t => {
  const repo = setup(t);
  const opened = [];
  const refuse = (argv, message) => assert.rejects(runCli(t, repo, argv, { opened }), message);
  for (const value of ['', ' ', 'model', 'a/b,', 'a/b,c/d,e/f', 'a/b,$(id)/x', '/b', 'self/b', 'self:loud']) {
    for (const command of ['build', 'continue']) await refuse([command, 'SPEC', '--witness', value], /--witness needs one or two/);
  }
  await refuse(['review', 'main..main', '--witness', 'a/b'], /--witness applies to build and continue/);
  assert.deepEqual(opened, []);
  await refuse(['build', 'SPEC', '--witness', 'other/unknown'], /"other\/unknown" not found/);
});
