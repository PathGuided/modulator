// Scripted sessions for the headless harness: no network and no API cost.
// Run one case: node --test --test-name-pattern="<name>" test/harness.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli/harness.mjs';
import { runBash } from '../src/harness/bash.mjs';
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
  const { complete } = scripted([fix('*'), text('Done.'), text(REJECT), text('I disagree.')]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'blocked');
  assert.equal(result.findings[0].summary, 'multiplies');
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
  await build(blocked, scripted([fix('*'), text('Done.'), text(REJECT), text('I disagree.')]).complete);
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
  const transcript = join(repo.outer, 'run', 'transcript.json');
  const edit = code => bash(`node -e 'const fs=require("fs"),p="${transcript}";let m=JSON.parse(fs.readFileSync(p));${code};fs.writeFileSync(p,JSON.stringify(m))'`);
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

test('bash hides credentials, enforces its timeout and does not wait for background processes', async t => {
  const { cwd } = setup(t);
  process.env.HARNESS_TEST_API_KEY = 'secret-value';
  t.after(() => { delete process.env.HARNESS_TEST_API_KEY; });
  assert.doesNotMatch((await runBash({ command: 'env', cwd })).text, /secret-value/);
  assert.equal((await runBash({ command: 'sleep 30', cwd, timeoutS: 0.2 })).timedOut, true);
  const groups = new Set();
  const started = Date.now();
  const run = await runBash({ command: 'sleep 30 & echo started', cwd, groups });
  assert.match(run.text, /started/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(groups.size, 1);
  for (const pid of groups) process.kill(-pid, 'SIGKILL');
});

test('review checks a commit range in a clone and leaves the checkout alone', async t => {
  const { outer, cwd } = setup(t);
  git(cwd, 'checkout', '-qb', 'change');
  writeFileSync(join(cwd, 'add.mjs'), 'export const add = (a, b) => a * b;\n');
  git(cwd, 'commit', '-qam', 'Make add() add');
  git(cwd, 'checkout', '-q', 'main');
  const { complete, contexts } = scripted([bash('git diff HEAD; echo x > stray.txt'), text(REJECT)]);

  const previous = { cwd: process.cwd(), state: process.env.MODULATOR_STATE_DIR };
  process.chdir(cwd);
  process.env.MODULATOR_STATE_DIR = join(outer, 'state');
  let code;
  try {
    code = await main(['review', 'main..change'], {
      openModel: async () => ({ label: 'mock/workhorse', priced: true, complete }),
    });
  } finally {
    process.chdir(previous.cwd);
    if (previous.state === undefined) delete process.env.MODULATOR_STATE_DIR;
    else process.env.MODULATOR_STATE_DIR = previous.state;
  }
  assert.equal(code, 1);
  const [run] = readdirSync(join(outer, 'state', 'runs'));
  const result = JSON.parse(readFileSync(join(outer, 'state', 'runs', run, 'result.json'), 'utf8'));
  assert.equal(result.outcome, 'needs-fix');
  assert.equal(result.findings[0].path, 'add.mjs');
  assert.match(contexts[0].messages[0].content, /Make add\(\) add/, 'the reviewer sees what the change claims to do');
  assert.match(contexts[1].messages.at(-1).content[0].text, /a \* b/);
  assert.equal(git(cwd, 'status', '--porcelain'), '');
});
