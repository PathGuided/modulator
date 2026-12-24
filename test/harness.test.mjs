// Scripted sessions for the headless harness: no network and no API cost.
// Run one case: node --test --test-name-pattern="<name>" test/harness.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main, prepareReview } from '../src/cli/harness.mjs';
import { killGroups, runBash } from '../src/harness/bash.mjs';
import { openPiFileTools } from '../src/harness/pi-model.mjs';
import { runSession, transcriptProblem } from '../src/harness/session.mjs';
import { importPiJsonl } from '../src/replay/index.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function setup(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'harness-test-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', cwd]);
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(cwd, 'add.mjs'), 'export const add = (a, b) => a - b;\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'start');
  return { outer, cwd };
}

let callId = 0;
const bash = (command, extra = {}) => ({ type: 'toolCall', id: `c${++callId}`, name: 'bash', arguments: { command, ...extra } });
const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });

// Each step is a content block, or a function of the request context.
function scripted(steps, cost = 0.01) {
  const contexts = [];
  const complete = async context => {
    contexts.push(structuredClone(context));
    const step = steps.shift();
    assert.ok(step, 'the session asked for more replies than the script has');
    const block = typeof step === 'function' ? step(context) : step;
    return {
      role: 'assistant', content: [block], stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop',
      usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: cost } }, timestamp: 0,
    };
  };
  return { complete, contexts, steps };
}

const build = ({ outer, cwd }, complete, extra = {}) => runSession({
  role: 'build', task: 'Make add() add.', cwd, complete, model: 'mock/workhorse', stateDir: join(outer, 'state'),
  runDir: join(outer, 'run'), signal: new AbortController().signal, spend: { usd: 0, limit: 1 }, minutes: 5, ...extra,
});

const PASS = { verdict: 'pass', summary: 'Correct.', findings: [] };
const REJECT = { verdict: 'needs-fix', summary: 'Wrong.', findings: [{ severity: 'blocking', summary: 'multiplies', file: 'add.mjs', line: 1 }] };
const fix = operator => bash(`printf 'export const add = (a, b) => a ${operator} b;\\n' > add.mjs`);

function configure(repo, config) {
  mkdirSync(join(repo.cwd, '.modulator'));
  writeFileSync(join(repo.cwd, '.modulator', 'config.json'), JSON.stringify(config));
  git(repo.cwd, 'add', '.modulator');
  git(repo.cwd, 'commit', '-qm', 'Configure Modulator');
}

test('a missing diff digest cannot skip an active self-review', async t => {
  const repo = setup(t);
  const { complete } = scripted([() => {
    truncateSync(join(repo.cwd, 'add.mjs'), 17 * 1024 * 1024);
    return text('Done.');
  }]);
  assert.equal((await build(repo, complete)).outcome, 'blocked');
});

test('explicitly disabling self-review still permits an unreviewed build', async t => {
  const repo = setup(t);
  configure(repo, { disabled_rules: ['fresh-self-review'] });
  const result = await build(repo, scripted([fix('+'), text('Done.')]).complete);
  assert.equal(result.outcome, 'finished');
  assert.equal(result.reviewed, false);
});

test('the repository review cap stops a second paid review after repair', async t => {
  const repo = setup(t);
  configure(repo, { budgets: { retries: { max_review_passes_per_session: 1 } } });
  const script = scripted([fix('*'), text('Done.'), text(REJECT), fix('+'), text('Fixed.'), text(PASS)]);
  const warnings = [];
  const result = await build(repo, script.complete, { onWarning: warning => warnings.push(warning) });
  assert.equal(result.outcome, 'blocked');
  assert.equal(script.steps.length, 1);
  assert.match(result.reason, /limit on automatic reviews/);
  assert.equal(warnings.filter(warning => /limit on automatic reviews/.test(warning)).length, 1);
});

test('a tighter repository spending limit stops the next model request', async t => {
  const repo = setup(t);
  configure(repo, { budgets: { parent_task_limits: { max_spend_usd: 0.01 } } });
  const script = scripted([fix('+'), text('Done.')]);
  assert.equal((await build(repo, script.complete)).outcome, 'out-of-budget');
  assert.equal(script.contexts.length, 1);
});

test('an expired repository deadline prevents a first request', async t => {
  const repo = setup(t);
  configure(repo, { budgets: { parent_task_limits: { max_elapsed_ms: 1000 } } });
  const script = scripted([text('Done.')]);
  const result = await build(repo, script.complete, { startedAt: Date.now() - 2000 });
  assert.equal(result.outcome, 'out-of-budget');
  assert.equal(script.contexts.length, 0);
});

for (const [limit, outcome, requests, cents] of [[0.12, 'out-of-budget', 1, 12], [1, 'blocked', 2, 17]]) {
  test(`paid retries count toward a $${limit} budget and replay usage`, async t => {
    const repo = setup(t);
    let attempts = 0;
    const complete = async () => ({
      role: 'assistant', content: [text('No changes.')], timestamp: 0,
      stopReason: ++attempts === 1 ? 'error' : 'stop',
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: attempts === 1 ? 0.12 : 0.05 } },
    });
    const retry = async request => {
      const reply = await request();
      return reply.stopReason === 'error' ? request() : reply;
    };
    const result = await build(repo, complete, { retry, spend: { usd: 0, limit } });
    assert.equal(result.outcome, outcome);
    assert.equal(attempts, requests);
    assert.equal(Math.round(result.usage.cost.total * 100), cents);
    const replay = importPiJsonl(readFileSync(join(repo.outer, 'run', 'events.jsonl'), 'utf8'));
    assert.equal(Math.round(replay.metadata.usage.spend_usd * 100), cents);
  });
}

test('a rejected model request closes the log with an error', async t => {
  const repo = setup(t);
  const result = await build(repo, async () => { throw new Error('provider unavailable'); });
  assert.equal(result.outcome, 'error');
  assert.match(result.reason, /provider unavailable/);
  const last = readFileSync(join(repo.outer, 'run', 'events.jsonl'), 'utf8').trim().split('\n').at(-1);
  assert.deepEqual(JSON.parse(last).result, result);
});

test('a model rejection on abort preserves cancellation', async t => {
  const cancel = new AbortController();
  const result = await build(setup(t), async () => {
    cancel.abort();
    throw cancel.signal.reason;
  }, { signal: cancel.signal });
  assert.equal(result.outcome, 'cancelled');
});

test('replay requires a terminal harness result and recognizes review exit code 1', () => {
  const events = [
    { type: 'harness_start', run: { role: 'review', mode: 'active', model: 'mock/reviewer' } },
    { type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [text(REJECT)] } },
    { type: 'turn_end' },
  ];
  assert.notEqual(importPiJsonl(events).events.at(-1).finish_status, 'accepted');
  events.push({ type: 'harness_end', result: { outcome: 'needs-fix' } });
  const review = importPiJsonl(events, { exitCode: 1 });
  assert.equal(review.events.at(-1).finish_status, 'accepted');
  assert.equal(review.model, 'mock/reviewer');
  assert.equal(importPiJsonl(events, { cancelled: true }).events.at(-1).finish_status, 'cancelled');
});

test('a rejected build is repaired and reviewed again before it finishes', async t => {
  const repo = setup(t);
  const { complete, contexts, steps } = scripted([
    fix('*'), text('Done.'),
    text(REJECT),
    context => { assert.match(context.messages.at(-1).content, /multiplies/); return fix('+'); }, text('Fixed.'),
    bash('git diff HEAD'), text(PASS),
  ]);
  const result = await build(repo, complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(steps.length, 0);
  assert.match(contexts[6].messages.at(-1).content[0].text, /a \+ b/, 'the second reviewer sees the repaired copy');
});

test('a build that ignores the review is blocked', async t => {
  const { complete } = scripted([fix('*'), text('Done.'), text(REJECT), text('I disagree.'), text('Still no.')]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'blocked');
  assert.equal(result.findings[0].summary, 'multiplies');
});

const REJECTION = text('Kept as asked.\n\n**Rejected 1:** "Make add() add."');

test('a finding rejected with the words of the task finishes the build and is reported', async t => {
  const { complete } = scripted([fix('+'), text('Done.'), text(REJECT), REJECTION]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, false);
  assert.equal(result.rejected_findings[0].number, 1);
  assert.match(result.rejected_findings[0].requirement, /Make add\(\) add/);
});

// node --test --test-name-pattern='summary-only' test/harness.test.mjs
test('a rejected summary-only review points to the reported finding', async t => {
  const { complete } = scripted([fix('+'), text('Done.'), text({ ...REJECT, findings: [] }), REJECTION]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.findings[result.rejected_findings[0].number - 1].summary, REJECT.summary);
});

// node --test --test-name-pattern='factual rejection' test/harness.test.mjs
test('a factual rejection requires matching source evidence and stays unverified', async t => {
  const evidence = 'add.mjs:1: export const add = (a, b) => a + b;';
  const { complete } = scripted([
    fix('+'), text('Done.'), text(REJECT), text('Rejected 1 evidence: the reviewer is wrong'),
    text(`Rejected 1 evidence: ${evidence}`),
  ]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, false);
  assert.deepEqual(result.rejected_findings, [{ number: 1, evidence, verified: false }]);
});

test('rejecting a finding does not excuse a later change that no review covered', async t => {
  const repo = setup(t);
  configure(repo, { budgets: { retries: { max_review_passes_per_session: 1 } } });
  const { complete } = scripted([
    fix('*'), text('Done.'), text(REJECT), fix('+'), text('Rejected 1: "Something else entirely"'), REJECTION,
  ]);
  assert.match((await build(repo, complete)).reason, /no later review passed/);
});

test('a finish gate that is still open is blocked, not finished', async t => {
  const { complete } = scripted([
    bash(`printf '<<<<<<< HEAD\\nexport const add = 1;\\n=======\\n>>>>>>> x\\n' > add.mjs`), bash('git diff HEAD'),
    text('Done.'), text('Still done.'),
  ]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /diff-hygiene/);
});

test('an unread diff is still reviewed but keeps the build blocked', async t => {
  const pass = `printf '%s\\n' "import test from 'node:test'; test('ok', () => {});" > add.test.mjs`;
  const { complete, steps } = scripted([
    bash(`${pass} && for i in $(seq 50); do echo "// $i" >> add.test.mjs; done`), bash('node --test add.test.mjs'),
    text('Done.'), text('Still done.'), text(PASS),
  ]);
  const result = await build(setup(t), complete);
  assert.equal(steps.length, 0, 'the self-review ran');
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /inspect-diff/);
  assert.doesNotMatch(result.reason, /skipped/);
});

test('the replay importer reads harness events and does not accept a blocked run', async t => {
  const load = repo => importPiJsonl(readFileSync(join(repo.outer, 'run', 'events.jsonl'), 'utf8'));
  const done = setup(t);
  await build(done, scripted([bash('exit 3'), fix('+'), text('Done.'), text(PASS)]).complete);
  const { events, warnings, metadata } = load(done);
  assert.deepEqual(events.map(event => event.type), ['start', 'tool_call', 'tool_result', 'tool_call', 'tool_result', 'finish']);
  assert.deepEqual(events.filter(event => event.type === 'tool_result').map(event => event.exit_code), [3, 0]);
  assert.deepEqual(events.map(event => event.turn), [0, 1, 1, 2, 2, 3]);
  assert.equal(events.at(-1).finish_status, 'accepted');
  assert.equal(metadata.usage.input_tokens, 300);
  assert.deepEqual(warnings, []);

  const review = importPiJsonl(readFileSync(join(done.outer, 'run', 'review-1', 'events.jsonl'), 'utf8'));
  assert.equal(review.events[0].role, 'review');

  const blocked = setup(t);
  await build(blocked, scripted([fix('*'), text('Done.'), text(REJECT), text('I disagree.'), text('Still no.')]).complete);
  const imported = load(blocked);
  assert.notEqual(imported.events.at(-1).finish_status, 'accepted');
  assert.match(imported.warnings.join(), /ended as "blocked"/);
});

test('the TypeScript gate blocks a bash edit that was never type-checked', async t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'tsconfig.json'), '{}\n');
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum = 1;\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  const { complete } = scripted([bash(`echo 'export const sum: string = 2;' > sum.ts`), text('Done.'), text('Still done.')]);
  const result = await build(repo, complete, { stacks: ['typescript-node'] });
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /ts-typecheck-before-finish/);
});

test('a model the review rule skips in Pi is still reviewed, on the review model', async t => {
  const builder = scripted([fix('+'), text('Done.')]);
  const reviewer = scripted([text(PASS)]);
  const result = await build(setup(t), builder.complete, {
    model: 'anthropic/claude-sonnet-5-5', reviewer: { complete: reviewer.complete, model: 'mock/reviewer' },
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(reviewer.steps.length, 0);
});

test('a build that changes nothing is blocked', async t => {
  const { complete } = scripted([text('I could not do it.')]);
  assert.equal((await build(setup(t), complete)).outcome, 'blocked');
});

test('a committed change must be uncommitted so it can be reviewed', async t => {
  const repo = setup(t);
  const base = git(repo.cwd, 'rev-parse', 'HEAD');
  const { complete } = scripted([
    fix('+'), bash('git commit -qam work'), text('Done.'),
    context => { assert.match(context.messages.at(-1).content, /HEAD moved/); return bash(`git reset -q --soft ${base}`); },
    text('Done.'), text(PASS),
  ]);
  const result = await build(repo, complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
});

test('self-reviews count toward the spending limit', async t => {
  const { complete } = scripted([fix('+'), text('Done.'), bash('git diff HEAD')], 0.4);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'out-of-budget');
});

test('the time limit stops a running command', async t => {
  const { complete } = scripted([bash('sleep 30')]);
  const started = Date.now();
  const result = await build(setup(t), complete, { signal: AbortSignal.timeout(300) });
  assert.equal(result.outcome, 'out-of-budget');
  assert.ok(Date.now() - started < 5000);
});

test('the model can shorten its transcript but not break it', async t => {
  const repo = setup(t);
  const edit = code => bash(`node -e 'const fs=require("fs"),p=process.argv[1];let m=JSON.parse(fs.readFileSync(p));${code};fs.writeFileSync(p,JSON.stringify(m))' ../run/transcript.json`);
  const { complete, contexts } = scripted([
    bash('echo long-output'),
    edit('m[2].content=[{type:"text",text:"(dropped)"}]'),
    edit('m.splice(2,1)'),
    text('Nothing to do.'),
  ]);
  await build(repo, complete);
  assert.equal(contexts[2].messages[2].content[0].text, '(dropped)');
  assert.match(contexts[2].messages.at(-1).content.at(-1).text, /edit applied/);
  assert.equal(contexts[3].messages[2].content[0].text, '(dropped)', 'the invalid edit is discarded');
  assert.match(contexts[3].messages.at(-1).content.at(-1).text, /edit ignored/);
  assert.equal(transcriptProblem([{ role: 'user', content: 'x' }]), null);
});

test('bash hides credentials and enforces its timeout', async t => {
  const { cwd } = setup(t);
  const previous = process.env.HARNESS_TEST_API_KEY;
  process.env.HARNESS_TEST_API_KEY = 'secret-value';
  t.after(() => {
    if (previous === undefined) delete process.env.HARNESS_TEST_API_KEY;
    else process.env.HARNESS_TEST_API_KEY = previous;
  });
  assert.doesNotMatch((await runBash({ command: 'echo "$HARNESS_TEST_API_KEY"', cwd })).text, /secret-value/);
  const started = Date.now();
  assert.equal((await runBash({ command: 'sleep 30', cwd, timeoutS: 0.2 })).timedOut, true);
  assert.ok(Date.now() - started < 5000);
});

test('bash tracks background process groups without waiting on POSIX', { skip: process.platform === 'win32' }, async t => {
  const { cwd } = setup(t);
  const groups = new Set();
  t.after(() => killGroups(groups));
  const started = Date.now();
  const run = await runBash({ command: 'sleep 30 & echo started', cwd, groups });
  assert.match(run.text, /started/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(groups.size, 1);
});

test('review refuses inherited Git paths before creating the clone', async t => {
  const { cwd, outer } = setup(t);
  const workspace = join(outer, 'workspace');
  const previous = process.env.GIT_DIR;
  process.env.GIT_DIR = join(cwd, '.git');
  try {
    await assert.rejects(prepareReview(cwd, 'main..main', workspace), /GIT_DIR/);
  } finally {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
  }
  assert.equal(existsSync(workspace), false);
});

async function runReview(cwd, state, target, complete, ...args) {
  const previous = { cwd: process.cwd(), state: process.env.MODULATOR_STATE_DIR };
  process.chdir(cwd);
  try {
    process.env.MODULATOR_STATE_DIR = state;
    return await main(['review', target, ...args], {
      openModel: async () => ({ label: 'mock/workhorse', priced: true, complete }),
    });
  } finally {
    process.chdir(previous.cwd);
    if (previous.state === undefined) delete process.env.MODULATOR_STATE_DIR;
    else process.env.MODULATOR_STATE_DIR = previous.state;
  }
}

test('review refuses to write run state inside the original checkout', async t => {
  const { cwd } = setup(t);
  const state = join(cwd, 'private-runs');
  await assert.rejects(runReview(cwd, state, 'main..main'), /MODULATOR_STATE_DIR/);
  assert.equal(existsSync(state), false);
});

test('the CLI deadline includes review preparation and removes the workspace', async t => {
  const { cwd, outer } = setup(t);
  const state = join(outer, 'state');
  const code = await runReview(cwd, state, 'main..main', undefined, '--minutes', '0.00001');
  assert.equal(code, 4);
  const [run] = readdirSync(join(state, 'runs'));
  const runDir = join(state, 'runs', run);
  assert.equal(JSON.parse(readFileSync(join(runDir, 'result.json'))).outcome, 'out-of-budget');
  assert.equal(existsSync(join(runDir, 'workspace')), false);
});

test('review checks a commit range in a clone and leaves the checkout alone', async t => {
  const { outer, cwd } = setup(t);
  git(cwd, 'checkout', '-qb', 'change');
  writeFileSync(join(cwd, 'add.mjs'), 'export const add = (a, b) => a * b;\n');
  git(cwd, 'commit', '-qam', 'Make add() add');
  git(cwd, 'checkout', '-q', 'main');
  const { complete, contexts } = scripted([bash('git diff HEAD; echo x > stray.txt'), text(REJECT)]);

  const code = await runReview(cwd, join(outer, 'state'), 'main..change', complete);
  assert.equal(code, 1);
  const [run] = readdirSync(join(outer, 'state', 'runs'));
  const result = JSON.parse(readFileSync(join(outer, 'state', 'runs', run, 'result.json'), 'utf8'));
  assert.equal(result.outcome, 'needs-fix');
  assert.equal(result.findings[0].path, 'add.mjs');
  assert.match(contexts[0].messages[0].content, /Make add\(\) add/, 'the reviewer sees what the change claims to do');
  assert.match(contexts[1].messages.at(-1).content[0].text, /a \* b/);
  assert.equal(git(cwd, 'status', '--porcelain'), '');
});

const call = (name, args) => ({ type: 'toolCall', id: `c${++callId}`, name, arguments: args });
const createFileTools = await openPiFileTools();
const toolNames = context => context.tools.map(tool => tool.name);
const lastResult = context => context.messages.at(-1);
const resultText = context => lastResult(context).content.map(block => block.text).join('\n');

test('a failed Pi edit shows the model the current file and a corrected edit finishes', async t => {
  const repo = setup(t);
  const { complete, contexts } = scripted([
    call('read', { path: 'add.mjs' }),
    call('edit', { path: 'add.mjs', edits: [{ oldText: 'a / b', newText: 'a + b' }] }),
    call('edit', { path: 'add.mjs', edits: [{ oldText: 'a - b', newText: 'a + b' }] }),
    text('Done.'), text(PASS),
  ]);
  const result = await build(repo, complete, { createFileTools });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.deepEqual(toolNames(contexts[0]), ['bash', 'read', 'edit', 'write']);
  assert.match(resultText(contexts[1]), /a - b/);
  assert.equal(lastResult(contexts[2]).isError, true);
  assert.match(resultText(contexts[2]), /Current excerpt:\nexport const add = \(a, b\) => a - b;/);
  assert.equal(lastResult(contexts[3]).isError, false);
  assert.match(readFileSync(join(repo.cwd, 'add.mjs'), 'utf8'), /a \+ b/);
});

test('a file changed with the Pi write tool needs a new TypeScript check', async t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'tsconfig.json'), '{}\n');
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum = 1;\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  const { complete } = scripted([
    call('write', { path: 'sum.ts', content: 'export const sum: string = 2;\n' }), text('Done.'), text('Still done.'),
  ]);
  const result = await build(repo, complete, { stacks: ['typescript-node'], createFileTools });
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /ts-typecheck-before-finish/);
});

for (const [name, extra, expected] of [['with', { createFileTools }, true], ['without', {}, false]]) {
  test(`the edit-tool and batching rules are ${expected ? 'active' : 'off'} ${name} the Pi tools`, async t => {
    const { complete, contexts } = scripted([
      bash(`sed -i.bak 's/a - b/a + b/' add.mjs && rm add.mjs.bak`), bash('true'), bash('true'), bash('true'), bash('true'),
      text('Done.'), text(PASS),
    ]);
    await build(setup(t), complete, extra);
    const seen = JSON.stringify(contexts[5].messages);
    assert.equal(/native edit or write tools/.test(seen), expected);
    assert.equal(/Batch independent reads/.test(seen), expected);
    if (!expected) assert.deepEqual(toolNames(contexts[0]), ['bash']);
  });
}

test('invalid Pi tool arguments and paths outside the checkout change nothing', async t => {
  const repo = setup(t);
  const { complete, contexts } = scripted([
    call('write', { path: 'new.txt' }), call('write', { path: '../outside.txt', content: 'x' }), text('Nothing to do.'),
  ]);
  await build(repo, complete, { createFileTools });
  assert.match(resultText(contexts[1]), /Validation failed for tool "write"/);
  assert.match(resultText(contexts[2]), /escapes repository checkout/);
  assert.equal(existsSync(join(repo.outer, 'outside.txt')), false);
  assert.equal(git(repo.cwd, 'status', '--porcelain'), '');
});

test('a Pi file tool does not wait on a named pipe', { skip: process.platform === 'win32', timeout: 10_000 }, async t => {
  const repo = setup(t);
  execFileSync('mkfifo', [join(repo.cwd, 'pipe')]);
  execFileSync('mkfifo', [join(repo.cwd, 'can’t.txt')]);
  const { complete, contexts } = scripted([
    call('write', { path: 'pipe', content: 'x' }), call('read', { path: "can't.txt" }), text('Nothing to do.'),
  ]);
  await build(repo, complete, { createFileTools });
  assert.match(resultText(contexts[1]), /not a regular file/);
  assert.match(resultText(contexts[2]), /File not found/);
});

test('a review started with --pi-tools can read but not edit or write', async t => {
  const { outer, cwd } = setup(t);
  git(cwd, 'checkout', '-qb', 'change');
  writeFileSync(join(cwd, 'add.mjs'), 'export const add = (a, b) => a * b;\n');
  git(cwd, 'commit', '-qam', 'Make add() add');
  git(cwd, 'checkout', '-q', 'main');
  const { complete, contexts } = scripted([
    call('read', { path: 'add.mjs' }), call('write', { path: 'add.mjs', content: '' }), text(REJECT),
  ]);
  await runReview(cwd, join(outer, 'state'), 'main..change', complete, '--pi-tools');
  assert.deepEqual(toolNames(contexts[0]), ['bash', 'read']);
  assert.match(resultText(contexts[1]), /a \* b/);
  assert.match(resultText(contexts[2]), /Not run/);
});
