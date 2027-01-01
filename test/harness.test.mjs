// Scripted sessions for the headless harness: no network and no API cost.
// Run one case: node --test --test-name-pattern="<name>" test/harness.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main, prepareReview } from '../src/cli/harness.mjs';
import { resolveWorkloadThinking } from '../src/config/family-policy.mjs';
import { buildProtocol } from '../src/harness/behavior-protocol.mjs';
import { killGroups, runBash } from '../src/harness/bash.mjs';
import { startModulator } from '../src/harness/modulator.mjs';
import { openPiFileTools } from '../src/harness/pi-model.mjs';
import { readSession } from '../src/harness/saved-session.mjs';
import { runSession, transcriptProblem } from '../src/harness/session.mjs';
import { createTrustStore } from '../src/packs/index.mjs';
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

function writeTsProject(cwd) {
  writeFileSync(join(cwd, 'tsconfig.json'), '{}\n');
  writeFileSync(join(cwd, 'package.json'), '{"devDependencies":{"typescript":"5"}}\n');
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

/** Adds a team pack with a changed copy of a bundled rule. */
function addTeamRule(repo, ruleId, change) {
  const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
  const rule = change(universal.rules.find(({ id }) => id === ruleId));
  const { digest, ...pack } = { ...universal, pack_id: 'test-team', layer: 'team', rules: [{ ...rule, pack: 'team' }] };
  mkdirSync(join(repo.cwd, '.modulator'));
  writeFileSync(join(repo.cwd, '.modulator', 'pack.json'), JSON.stringify(pack));
  git(repo.cwd, 'add', '.modulator');
  git(repo.cwd, 'commit', '-qm', `Add ${rule.id}`);
  createTrustStore({ stateDir: join(repo.outer, 'state') }).approve({ repoPath: repo.cwd, pack });
}

// `inspect-diff` is off by default. A team pack with the same rule turns it on.
const turnOnInspectDiff = repo => addTeamRule(repo, 'inspect-diff', ({ enabled, ...rule }) => {
  assert.equal(enabled, false);
  return rule;
});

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

test('without --second-look the harness caps self-reviews at two passes matching Pi', async t => {
  const repo = setup(t);
  const script = scripted([
    fix('*'), text('Done.'), text(REJECT),
    fix('/'), text('Fixed.'), text(REJECT),
    fix('+'), text('Fixed again.'), text(PASS),
  ]);
  const result = await build(repo, script.complete);
  assert.equal(result.outcome, 'blocked');
  assert.equal(script.steps.length, 1, 'third review must not run without --second-look');
  assert.match(result.reason, /limit on automatic reviews/);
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

// node --test --test-name-pattern='evidence from a JSON review' test/harness.test.mjs
test('evidence from a JSON review reaches the builder and the result, but not the saved events', async t => {
  const repo = setup(t);
  const evidence = 'add(2, 3) returned 6';
  const finding = { ...REJECT.findings[0], evidence, correction: 'Use +' };
  const { complete, contexts } = scripted([
    fix('*'), text('Done.'), text({ ...REJECT, findings: [finding] }), text('I disagree.'), text('Still no.'),
  ]);
  const result = await build(repo, complete);
  const repair = contexts[3].messages.at(-1).content;
  assert.ok(repair.includes(evidence) && repair.includes('Use +'), repair);
  assert.equal(result.findings[0].evidence, evidence);
  const { events } = JSON.parse(readFileSync(join(repo.outer, 'run', 'session.json'), 'utf8'));
  const saved = events.find(event => event.review_result).review_result.findings;
  assert.deepEqual(saved, [{ severity: 'blocking', summary: 'multiplies', path: 'add.mjs', line: 1 }]);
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

// Only the legacy review path forwards the numbered findings to the next reviewer.
const legacyReview = { disabledRules: ['independent-followup-review'] };

// node --test --test-name-pattern='summary-only' test/harness.test.mjs
test('a summary-only blocker reaches the repair reviewer as one finding', async t => {
  const rejection = { verdict: 'needs-fix', summary: 'Wrong operator.\nUse addition.', findings: [] };
  const { complete, contexts } = scripted([fix('*'), text('Done.'), text(rejection), fix('+'), text('Fixed.'), text(PASS)]);
  const result = await build(setup(t), complete, legacyReview);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.match(contexts[5].messages[0].content, /^1\. Wrong operator\. Use addition\.$/m);
});

test('a mixed repair reports the rejection and sends only the numbered fix for review', async t => {
  const review = { ...REJECT, findings: [
    { severity: 'blocking', summary: 'Rejected request' },
    { severity: 'advisory', summary: 'Optional cleanup' },
    ...REJECT.findings,
  ] };
  const followUp = { ...PASS, findings: [{ severity: 'advisory', summary: 'Add an example' }] };
  const { complete, contexts } = scripted([fix('*'), text('Done.'), text(review), fix('+'), REJECTION, text(followUp)]);
  const result = await build(setup(t), complete, legacyReview);
  assert.equal(result.outcome, 'finished', result.reason);
  const repair = contexts[3].messages.at(-1).content;
  assert.match(repair, /Rejected <number>:/);
  assert.doesNotMatch(repair, /rejected_findings/);
  assert.equal(result.reviewed, true);
  assert.equal(result.rejected_findings?.length, 1);
  const [rejection] = result.rejected_findings;
  assert.match(rejection.requirement, /Make add\(\) add\./);
  assert.equal(result.findings[rejection.number - 1].summary, 'Rejected request');
  assert.ok(result.findings.some(finding => finding.summary === 'Add an example'));
  const prompt = contexts[5].messages[0].content;
  assert.match(prompt, /^3\. \[add\.mjs:1\] multiplies$/m);
  assert.doesNotMatch(prompt, /Rejected request|Optional cleanup/);
});

test('an advisory-only repair carries the finding the builder had to answer', async t => {
  const review = { ...REJECT, findings: [{ severity: 'advisory', summary: 'Wrong sign' }] };
  const { complete, contexts } = scripted([fix('*'), text('Done.'), text(review), fix('+'), text('Fixed.'), text(PASS)]);
  const result = await build(setup(t), complete, legacyReview);
  assert.equal(result.outcome, 'finished', result.reason);
  const repair = contexts[3].messages.at(-1).content;
  assert.match(repair, /answer every finding/i);
  assert.doesNotMatch(repair, /non-blocking/i);
  assert.match(contexts[5].messages[0].content, /^1\. Wrong sign$/m);
});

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
    text('Done.'), text('Still done.'), text('Still done.'), text(PASS),
  ]);
  const result = await build(setup(t), complete);
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /diff-hygiene/);
});

test('removing the conflict markers opens the finish gate', async t => {
  const { complete } = scripted([
    bash(`printf '<<<<<<< HEAD\\nexport const add = 1;\\n=======\\n>>>>>>> x\\n' > add.mjs`),
    bash('git diff HEAD'), fix('+'), bash('git diff HEAD'), text('Done.'), text(PASS),
  ]);
  assert.equal((await build(setup(t), complete)).outcome, 'finished');
});

test('harness review receives baseline evidence and respects disabled review guards', async t => {
  for (const enabled of [true, false]) {
    const repo = setup(t);
    writeFileSync(join(repo.cwd, 'add.test.mjs'), 'assert.equal(add(1, 2), 3);\n');
    git(repo.cwd, 'add', '.');
    git(repo.cwd, 'commit', '-qm', 'Add baseline assertion');
    const reviewer = scripted([text(PASS)]);
    const builder = scripted([
      bash("echo 'assert.equal(add(1, 2), 4);' > add.test.mjs"), text('Done.'), text('Done.'),
    ]);
    const result = await build(repo, builder.complete, {
      reviewer: { complete: reviewer.complete, model: 'mock/reviewer' },
      disabledRules: ['rothermel-verify', ...(enabled ? [] : ['sibling-assumption-sweep', 'contradictory-evidence-ledger'])],
    });
    assert.equal(result.reviewed, true, result.reason);
    const context = reviewer.contexts[0];
    assert.equal(context.messages[0].content.includes('assert.equal(add(1, 2), 3)'), enabled);
    assert.equal(context.systemPrompt.includes('search sibling modules'), enabled);
  }
});

test('an unread diff is still reviewed but keeps the build blocked', async t => {
  const pass = `printf '%s\\n' "import test from 'node:test'; test('ok', () => {});" > add.test.mjs`;
  const { complete, steps } = scripted([
    bash(`${pass} && for i in $(seq 50); do echo "// $i" >> add.test.mjs; done`), bash('node --test add.test.mjs'),
    text('Done.'), text('Still done.'), text(PASS),
  ]);
  const repo = setup(t);
  turnOnInspectDiff(repo);
  const result = await build(repo, complete);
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
  writeTsProject(repo.cwd);
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum = 1;\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  const { complete } = scripted([bash(`echo 'export const sum: string = 2;' > sum.ts`), text('Done.'), text('Still done.'), text(PASS)]);
  const result = await build(repo, complete, { stacks: ['typescript-node'] });
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /ts-typecheck-before-finish/);
});

// node --test --test-name-pattern='team file check' test/harness.test.mjs
test('a team file check blocks a build until its command passes', async t => {
  for (const [check, outcome] of [['true', 'blocked'], ['node --check add.mjs', 'finished']]) {
    const repo = setup(t);
    const pack = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8'))[1]);
    pack.rules[0].when.params.globs = ['*.mjs'];
    pack.rules[0].expect.params.command_patterns = ['node --check *'];
    mkdirSync(join(repo.cwd, '.modulator'));
    writeFileSync(join(repo.cwd, '.modulator', 'pack.json'), JSON.stringify(pack));
    git(repo.cwd, 'add', '.');
    git(repo.cwd, 'commit', '-qm', 'Add a team check');
    createTrustStore({ stateDir: join(repo.outer, 'state') }).approve({ repoPath: repo.cwd, pack });
    const replies = outcome === 'blocked' ? [text('Done.'), text('Still done.'), text(PASS)] : [text('Done.'), text(PASS)];
    const result = await build(repo, scripted([fix('+'), bash(check), ...replies]).complete);
    assert.equal(result.outcome, outcome, result.reason);
    if (outcome === 'blocked') assert.match(result.reason, /test-before-finish/);
  }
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

// node --test --test-name-pattern='verifier spending|verifier intake' test/harness.test.mjs
test('verifier spending shares the build limit and stops authoring at the cap', async t => {
  for (const limit of [0.02, 1]) {
    const repo = setup(t);
    configure(repo, { disabled_rules: ['fresh-self-review'] });
    const spend = { usd: 0, limit };
    let calls = 0;
    const result = await build(repo, scripted([fix('+'), text('Done.')]).complete, {
      spend,
      specVerifier: 'finish',
      async verifierSearch({ onMessage }) {
        calls++;
        onMessage({ role: 'assistant', content: [text({ obligations: [] })] });
        return { usage: { spend_usd: 0.05 } };
      },
    });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(calls, limit === 1 ? 1 : 0);
    assert.equal(Math.round(spend.usd * 100), limit === 1 ? 7 : 2);
  }
});

test('a turn limit cancels verifier intake and accounts for its final usage before return', { timeout: 10000 }, async t => {
  const repo = setup(t);
  const spend = { usd: 0, limit: 1 };
  const started = Promise.withResolvers();
  const script = scripted([fix('+')]);
  let cancelled = false;
  const result = await build(repo, async ctx => {
    await started.promise;
    return script.complete(ctx);
  }, {
    maxTurns: 1, spend, specVerifier: 'intake', signal: AbortSignal.timeout(5000),
    async verifierSearch({ signal }) {
      started.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      cancelled = true;
      return { usage: { spend_usd: 0.03 } };
    },
  });
  assert.equal(result.outcome, 'turn-limit');
  assert.equal(cancelled, true);
  assert.equal(Math.round(spend.usd * 100), 4);
});

test('self-reviews count toward the spending limit', async t => {
  const repo = setup(t);
  const { complete } = scripted([fix('+'), text('Done.'), bash('git diff HEAD')], 0.4);
  const result = await build(repo, complete);
  assert.equal(result.outcome, 'out-of-budget');
  const saved = readSession(sessionFile(repo), PI_TOOLS);
  assert.equal(saved.messages.at(-1).role, 'toolResult', 'an unfinished review has no repair prompt');
  assert.ok(!saved.events.some(event => event.review_result));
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

// node --test --test-name-pattern='earlier failures' test/harness.test.mjs
test('earlier failures from Go stay separate from the original shell capture', async t => {
  const { cwd } = setup(t);
  const row = (Package, Action, Output) => JSON.stringify({ Package, Action, Test: 'TestQuote', Output });
  const source = row('api', 'output', '  quote_test.go:43: got 19, want 22\n');
  const failure = row('api', 'fail');
  const middle = [
    row('api', 'run'), row('api', 'output', '  quote_test.go:12: stale'), row('api', 'pass'),
    row('ui', 'run'), row('ui', 'output', '  quote_test.go:32: passed'),
    row('api', 'run'), source, row('ui', 'pass'), failure,
    '--- FAIL: TestTotal (0.00s)', '    total_test.go:10: got 6, want 7',
    'x'.repeat(40000) + 'FAIL embedded', 'FAIL bounded\n'.repeat(2000),
  ].join('\n');
  const text = 'prefix\n'.repeat(6000) + middle + 'after\n'.repeat(40000);
  writeFileSync(join(cwd, 'output'), text);
  const run = await runBash({ cwd, command: 'cat output >&2; exit 1' });
  assert.equal(run.exitCode, 1);
  assert.equal(run.truncated, true);
  assert.doesNotMatch(run.text, /TestQuote|TestTotal|bounded/);
  const kept = run.retainedFailures.join('\n');
  assert.ok(kept.includes(source + '\n' + failure));
  assert.match(kept, /TestTotal.*\n    total_test.go:10: got 6, want 7/);
  assert.doesNotMatch(kept, /stale|passed|embedded/);
  assert.ok(Buffer.byteLength(kept) <= 8400);
  assert.equal((await runBash({ cwd, command: 'cat output' })).retainedFailures, undefined);
  const small = await runBash({ cwd, command: 'echo FAIL; exit 1' });
  assert.equal(small.retainedFailures, undefined);
  assert.equal(small.text, 'FAIL\n\nExit code 1');
});

test('earlier failures survive Node TAP offload without adding observed test cases', async t => {
  const repo = protocolRepo(t);
  writeFileSync(join(repo.cwd, 'quote.test.mjs'), `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    for (let i = 0; i < 360; i++) {
      if (i === 80) test('lost quote', () => assert.equal(19, 22));
      else test('control ' + i + ' ' + 'x'.repeat(480), () => {});
    }
  `);
  const { complete, contexts } = scripted([bash('node --test --test-reporter=tap quote.test.mjs'), bash('git status --short')]);
  const result = await build(repo, complete, { maxTurns: 2 });
  assert.equal(result.outcome, 'turn-limit', result.reason);
  const pointer = lastToolResult(contexts[1]).content[0].text;
  assert.ok(Buffer.byteLength(pointer) <= 4096);
  const path = pointer.match(/^\[output stored outside checkout at (.+) \(lines=/)?.[1];
  assert.ok(path, pointer);
  const stored = readFileSync(path, 'utf8');
  assert.match(pointer, /Earlier failures L\d+\.\.L\d+/);
  assert.match(stored, /not ok 81 - lost quote/);
  assert.match(stored, /quote.test.mjs:5:\d+/);
  assert.match(stored, /expected: 22\n  actual: 19/);
  const session = JSON.parse(readFileSync(join(repo.outer, 'run', 'session.json'), 'utf8'));
  const first = session.events.find(event => event.type === 'tool_result');
  assert.ok(first.observations.test_runs.some(run => run.passed === false));
  assert.doesNotMatch(JSON.stringify(first.observations.test_runs), /lost quote/);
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

const runReview = (cwd, state, target, complete, ...args) =>
  runCli(cwd, state, ['review', target, ...args], async () => ({ label: 'mock/workhorse', priced: true, complete }));

async function runCli(cwd, state, argv, openModel) {
  const previous = { cwd: process.cwd(), state: process.env.MODULATOR_STATE_DIR };
  process.chdir(cwd);
  try {
    process.env.MODULATOR_STATE_DIR = state;
    return await main(argv, { openModel });
  } finally {
    process.chdir(previous.cwd);
    if (previous.state === undefined) delete process.env.MODULATOR_STATE_DIR;
    else process.env.MODULATOR_STATE_DIR = previous.state;
  }
}

// node --test --test-name-pattern='harness workload levels' test/harness.test.mjs
test('harness workload levels raise Hy build thinking only in active mode', async t => {
  const { outer, cwd } = setup(t);
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, 'Make add() add.');
  const label = 'openrouter-tencent/tencent/hy4.1-flash';
  const levelFor = async mode => {
    const stop = new Error('stop before the first request');
    let level;
    await assert.rejects(runCli(cwd, join(outer, 'state'), ['build', spec, '--mode', mode, '--model', label],
      (model, root, { workload }) => {
        level = workload ? resolveWorkloadThinking(model, workload, 'low').thinking : 'low';
        throw stop;
      }), stop);
    return level;
  };
  assert.equal(await levelFor('active'), 'high');
  assert.equal(await levelFor('silent'), 'low');
  assert.equal(await levelFor('off'), 'low');
});

for (const [label, buildLevel] of [['mock/deepseek', 'off'], ['deepseek/deepseek-flash', 'high']]) {
  test(`harness workload levels keep ${label} repairs separate from both reviews`, async t => {
    const { outer, cwd } = setup(t);
    const spec = join(outer, 'spec.md');
    writeFileSync(spec, 'Make add() add.');
    const { complete } = scripted([fix('*'), text('Done.'), text(REJECT), fix('+'), text('Fixed.'), bash('git diff HEAD'), text(PASS)]);
    const levels = [];
    const handle = thinking => ({
      label, thinking, priced: true, withThinking: handle,
      complete(context) {
        levels.push(thinking);
        return complete(context);
      },
    });
    const code = await runCli(cwd, join(outer, 'state'), ['build', spec, '--mode', 'active'], () => handle(buildLevel));
    assert.equal(code, 0);
    assert.deepEqual(levels, [buildLevel, buildLevel, 'low', buildLevel, buildLevel, 'low', 'low']);
  });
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

// node --test --test-name-pattern='review checks a change against' test/harness.test.mjs
test('review checks a change against the whole spec, and a build refuses the option', async t => {
  const { outer, cwd } = setup(t);
  const state = join(outer, 'state');
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, '');
  await assert.rejects(runReview(cwd, state, 'main..main', undefined, '--spec', spec), /is empty/);
  await assert.rejects(runCli(cwd, state, ['build', spec, '--spec', spec]), /--spec applies to review/);

  writeFileSync(spec, 'REQ-1: add() returns the sum.\n' + 'Detail.\n'.repeat(20_000) + 'LAST-LINE\n');
  git(cwd, 'checkout', '-qb', 'change');
  writeFileSync(join(cwd, 'add.mjs'), 'export const add = (a, b) => a * b;\n');
  git(cwd, 'commit', '-qam', 'Make add() add');
  const { complete, contexts } = scripted([text(REJECT)]);
  assert.equal(await runReview(cwd, state, 'main..change', complete, '--spec', spec), 1);
  const task = contexts[0].messages[0].content;
  assert.ok(task.includes(readFileSync(spec, 'utf8')));
  assert.match(task.slice(task.indexOf('</spec>')), /claims to check[^]*Make add\(\) add/);
});

const call = (name, args) => ({ type: 'toolCall', id: `c${++callId}`, name, arguments: args });
const createFileTools = await openPiFileTools();
const toolNames = context => context.tools.map(tool => tool.name);
const lastResult = context => context.messages.at(-1);
const lastToolResult = context => context.messages.findLast(m => m.role === 'toolResult');
const resultText = context => lastToolResult(context).content.map(block => block.text).join('\n');
const steerText = context => {
  const m = context.messages.at(-1);
  if (m?.role !== 'user') return '';
  return typeof m.content === 'string' ? m.content : m.content.map(block => block.text).join('\n');
};

for (const suffix of ['\n', '']) {
  test(`Pi read pagination reaches EOF ${suffix ? 'with' : 'without'} a final newline`, async t => {
    const repo = setup(t);
    const path = 'catalog.mjs';
    const source = Array.from({ length: 105 }, (_, i) =>
      `export function entry_${i}() {\n  return ${i};\n}`).join('\n') + suffix;
    writeFileSync(join(repo.cwd, path), source);
    const page = (offset, limit) => call('read', { path, offset, limit });
    const { complete } = scripted([page(281, 40), page(315, 1), page(316, 1), page(317, 40)]);
    const result = await build(repo, complete, { createFileTools, maxTurns: 4 });
    assert.equal(result.outcome, 'turn-limit');
    const [tail, tiny, next, beyond] = readSession(sessionFile(repo), PI_TOOLS).messages
      .filter(message => message.role === 'toolResult');
    assert.match(tail.content[0].text, /return 104;/);
    assert.doesNotMatch(tail.content[0].text, /Use offset=/, 'the final page covers the entire tail');
    assert.match(tiny.content[0].text, /^\}/, 'the single-line page returns the requested closing brace');
    assert.equal(next.isError, !suffix);
    assert.doesNotMatch(next.content[0].text, /entry_104|Use offset=/, 'the next page cannot repeat the tail');
    assert.equal(beyond.isError, true);
  });
}

test('a tiny Pi read can advance past a line larger than the read byte cap', async t => {
  const repo = setup(t);
  const path = 'catalog.mjs';
  const source = '\n'.repeat(250) + `export function last() {\n  return "${'界'.repeat(18000)}";\n}`;
  writeFileSync(join(repo.cwd, path), source);
  const { complete } = scripted([call('read', { path, offset: 253, limit: 1 })]);
  const result = await build(repo, complete, { createFileTools, maxTurns: 1 });
  assert.equal(result.outcome, 'turn-limit');
  const last = readSession(sessionFile(repo), PI_TOOLS).messages.at(-1);
  assert.equal(last.role, 'toolResult');
  assert.equal(last.content[0].text, '}');
});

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
  assert.equal(lastToolResult(contexts[2]).isError, true);
  assert.doesNotMatch(resultText(contexts[2]), /Current excerpt:/);
  assert.match(steerText(contexts[2]), /\[Modulator\] .*Current excerpt:\n> The whole file .*\n> 1: export const add = \(a, b\) => a - b;/s);
  assert.equal(lastToolResult(contexts[3]).isError, false);
  assert.match(readFileSync(join(repo.cwd, 'add.mjs'), 'utf8'), /a \+ b/);
});

for (const batch of [false, true]) {
  test('an ambiguous Pi edit reports both matching lines ' + (batch ? 'in a batch' : 'on its own'), async t => {
    const repo = setup(t);
    const path = 'routes.mjs';
    const target = '  return resolveDestination(route);';
    const source = [
      'function inbound(route) {', target, '}',
      ...Array.from({ length: 100 }, (_, i) => 'export const route' + i + ' = ' + i + ';'),
      'function outbound(route) {', target, '}', '',
    ].join('\n');
    writeFileSync(join(repo.cwd, path), source);
    const edits = [{ oldText: target, newText: '  return route;' }];
    if (batch) edits.unshift({ oldText: 'route0 = 0', newText: 'route0 = 42' });
    const { complete, contexts } = scripted([call('edit', { path, edits }), call('read', { path })]);
    await build(repo, complete, { createFileTools, maxTurns: 2 });
    assert.equal(lastToolResult(contexts[1]).isError, true);
    assert.match(resultText(contexts[1]), /Found 2 occurrences/);
    assert.match(steerText(contexts[1]), /several places: lines 2, 105\./);
    assert.equal(readFileSync(join(repo.cwd, path), 'utf8'), source);
  });
}

for (const view of ['preview', 'saved slice', 'stale slice', 'page footer']) {
  test(`Pi state reminders credit only visible ledger methods after a ${view}`, async t => {
    const repo = setup(t);
    // The bundled rule stores only shell and search output.
    addTeamRule(repo, 'offload-large-output', rule => ({ ...rule, id: 'offload-reads', when: { ...rule.when, tool: ['read'] } }));
    const path = 'ledger.mjs';
    const rates = Array.from({ length: 150 }, (_, i) => `    [${i}, ${i / 100}],`);
    const source = [
      'export class Ledger {',
      '  constructor() { this.total = 0; }',
      '  charge(amount) { this.total += amount; }',
      '  static rates = new Map([', ...rates, '  ]);',
      '  refund(amount) { this.total -= amount; }',
      '  static credits = new Map([', ...rates, '  ]);',
      '  balance() { return this.total; }',
      '}',
    ].join('\n');
    writeFileSync(join(repo.cwd, path), source);
    const steps = [call('read', { path })];
    if (view === 'saved slice' || view === 'stale slice') {
      steps.push(context => {
        if (view === 'stale slice') writeFileSync(join(repo.cwd, path), source.replace('refund(', 'reimburse('));
        return call('read', { path: lastToolResult(context).details.storedArtifactPath, offset: 156, limit: 1 });
      });
    } else if (view === 'page footer') {
      steps.push(call('read', { path, offset: 150, limit: 5 }));
    }
    const edits = [{ oldText: 'this.total += amount;', newText: 'this.total += Math.round(amount);' }];
    steps.push(call('edit', { path, edits }), call('read', { path: 'add.mjs' }));
    const { complete, contexts } = scripted(steps);
    const result = await build(repo, complete, { createFileTools, maxTurns: steps.length });
    assert.equal(result.outcome, 'turn-limit');
    assert.match(resultText(contexts[1]), /output stored outside checkout/);
    assert.match(resultText(contexts[1]), /charge\(amount\)/);
    assert.match(resultText(contexts[1]), /balance\(\)/);
    assert.doesNotMatch(resultText(contexts[1]), /refund\(amount\)/);
    if (view.endsWith('slice')) assert.match(resultText(contexts[2]), /refund\(amount\)/);
    if (view === 'page footer') assert.match(resultText(contexts[2]), /Use offset=155/);
    assert.equal(lastToolResult(contexts.at(-1)).isError, false);
    const note = steerText(contexts.at(-1));
    if (view === 'saved slice') assert.doesNotMatch(note, /State coherence radar/);
    else assert.match(note, view === 'stale slice' ? /L156: reimburse\(amount\)/ : /L156: refund\(amount\)/);
    assert.doesNotMatch(note, /L\d+: (?:charge|balance|constructor)\(/);
  });
}

// node --test --test-name-pattern='the agent wrote itself' test/harness.test.mjs
test('Pi state reminders leave out methods the agent wrote itself', async t => {
  const repo = setup(t);
  const path = 'ledger.mjs';
  const pad = Array.from({ length: 100 }, (_, i) => `  // rate ${i}`);
  const method = (name, sign) => `  ${name}(amount) { this.total ${sign}= amount; }`;
  const content = ['export class Ledger {', '  constructor() { this.total = 0; }', method('charge', '+'),
    ...pad, method('refund', '-'), '}', ''].join('\n');
  const steps = [
    call('write', { path, content }),
    call('edit', { path, edits: [{ oldText: '  // rate 99\n', newText: `  // rate 99\n${method('waive', '-')}\n` }] }),
    call('edit', { path, edits: [{ oldText: 'this.total += amount;', newText: 'this.total += Math.round(amount);' }] }),
    call('read', { path: 'add.mjs' }),
  ];
  const { complete, contexts } = scripted(steps);
  await build(repo, complete, { createFileTools, maxTurns: steps.length });
  assert.equal(lastToolResult(contexts.at(-1)).isError, false);
  assert.doesNotMatch(contexts.map(steerText).join('\n'), /State coherence radar/);
});

test('a file changed with the Pi write tool needs a new TypeScript check', async t => {
  const repo = setup(t);
  writeTsProject(repo.cwd);
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum = 1;\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  const { complete } = scripted([
    call('write', { path: 'sum.ts', content: 'export const sum: string = 2;\n' }), text('Done.'), text('Still done.'), text(PASS),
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
    assert.equal(/one tool call per turn/.test(seen), expected);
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

// node --test --test-name-pattern='review test scope' test/harness.test.mjs
test('review test scope stops a whole shell command before execution and permits an affected file', async t => {
  const repo = protocolRepo(t);
  writeFileSync(join(repo.cwd, 'add.test.mjs'), 'console.log("affected test ran")\n');
  const { complete, contexts } = scripted([
    bash('echo started > unexpected && node --test | tail'),
    bash('node --test add.test.mjs'), text(PASS),
  ]);
  await build(repo, complete, { role: 'review', mode: 'off' });
  assert.equal(existsSync(join(repo.cwd, 'unexpected')), false);
  assert.match(resultText(contexts[1]), /only tests affected/);
  assert.match(resultText(contexts[2]), /affected test ran/);
});

test('review test scope leaves builder commands alone and rejects the same suite in self-review', async t => {
  const repo = setup(t);
  const command = 'echo builder-marker || npm test';
  const { complete, contexts } = scripted([
    bash(command), fix('+'), text('Done.'), bash(command), bash('git diff HEAD'), text(PASS),
  ]);
  const result = await build(repo, complete);
  assert.equal(result.reviewed, true);
  assert.match(resultText(contexts[1]), /builder-marker/);
  assert.match(resultText(contexts[4]), /only tests affected/);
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

const PI_TOOLS = ['bash', 'read', 'edit', 'write'];
const sessionFile = (repo, run = 'run') => join(repo.outer, run, 'session.json');

/** Continue the session of an earlier run, after `change` edits the saved file. */
function resume(repo, complete, { from = 'run', run = 'run-2', change = saved => saved, ...extra } = {}) {
  const saved = change(JSON.parse(readFileSync(sessionFile(repo, from), 'utf8')));
  const path = join(repo.outer, 'saved.json');
  writeFileSync(path, JSON.stringify(saved));
  return build(repo, complete, { saved: readSession(path, PI_TOOLS), runDir: join(repo.outer, run), ...extra });
}

const byHand = (repo, messages) => {
  mkdirSync(join(repo.outer, 'run'));
  writeFileSync(sessionFile(repo), JSON.stringify({ version: 1, startCommit: git(repo.cwd, 'rev-parse', 'HEAD'), messages }));
};
const user = content => ({ role: 'user', content });
const calls = (...content) => ({ role: 'assistant', content });
const answer = ({ id, name }, value, isError = false) => ({ role: 'toolResult', toolCallId: id, toolName: name, content: [text(value)], isError });

const manyTests = bash(`printf '%s\\n' "import test from 'node:test'; test('ok', () => {});" > add.test.mjs && for i in $(seq 50); do echo "// $i" >> add.test.mjs; done`);
const runTests = () => bash('node --test add.test.mjs');
const READ_DIFF = /your current diff has not been inspected/;
const read = messages => messages.map(({ role, content }) => ({ role, content }));

// node --test --test-name-pattern='cancelled batch' test/harness.test.mjs
test('a cancelled batch with a pending reminder leaves a resumable session', async t => {
  const repo = setup(t);
  const cancel = new AbortController();
  const tools = cwd => createFileTools(cwd).map(tool => tool.declaration.name === 'read'
    ? { ...tool, execute() { cancel.abort(); throw cancel.signal.reason; } }
    : tool);
  const complete = async () => ({
    ...calls(call('read', { path: 'missing.mjs' }), call('read', { path: 'add.mjs' })),
    stopReason: 'toolUse',
  });
  const result = await build(repo, complete, { signal: cancel.signal, createFileTools: tools });
  assert.equal(result.outcome, 'cancelled');
  const saved = readSession(sessionFile(repo), PI_TOOLS);
  assert.deepEqual(saved.messages.map(m => m.role), ['user']);
});

test('a session continued twice keeps its open checks and does not repeat a reminder', async t => {
  const repo = setup(t);
  turnOnInspectDiff(repo);
  const first = scripted([manyTests, runTests()]);
  const stopped = await build(repo, first.complete, { maxTurns: 2 });
  assert.deepEqual([stopped.outcome, stopped.turns], ['turn-limit', 2]);
  assert.match(stopped.reason, /Turn limit reached\. New turns: 2/);
  const saved = JSON.parse(readFileSync(sessionFile(repo), 'utf8'));
  assert.match(JSON.stringify(saved.messages), READ_DIFF, 'the first run gave the reminder');

  const second = scripted([runTests(), bash('git diff HEAD')]);
  const again = await resume(repo, second.complete, { maxTurns: 2 });
  assert.deepEqual([again.outcome, again.turns, again.unrestored_checks], ['turn-limit', 2, []]);
  assert.deepEqual(read(second.contexts[0].messages), read(saved.messages));
  assert.doesNotMatch(resultText(second.contexts[1]), READ_DIFF);
  assert.doesNotMatch(steerText(second.contexts[1]), READ_DIFF);

  const third = scripted([runTests(), text('Done.'), text(PASS)]);
  const done = await resume(repo, third.complete, { from: 'run-2', run: 'run-3' });
  assert.equal(done.outcome, 'finished', done.reason);
  assert.equal(done.reviewed, true);
  importPiJsonl(readFileSync(join(repo.outer, 'run-3', 'events.jsonl'), 'utf8'));
});

test('a check that passed after the point where the conversation was cut does not count', async t => {
  const repo = setup(t);
  turnOnInspectDiff(repo);
  await build(repo, scripted([manyTests, runTests(), bash('git diff HEAD')]).complete, { maxTurns: 3 });
  const finish = () => scripted([text('Done.'), text('Still done.'), text(PASS)]).complete;
  const cut = await resume(repo, finish(), { change: saved => ({ ...saved, messages: saved.messages.slice(0, 5) }) });
  assert.equal(cut.outcome, 'blocked');
  assert.match(cut.reason, /inspect-diff/);
  const whole = await resume(repo, scripted([text('Done.'), text(PASS)]).complete, { run: 'run-3' });
  assert.equal(whole.outcome, 'finished', whole.reason);
});

for (const [source, change] of [['saved events', saved => saved], ['messages alone', ({ events, ...saved }) => saved]]) {
  test(`a cooldown continues from ${source}`, async t => {
    const repo = setup(t);
    const missed = () => call('edit', { path: 'add.mjs', edits: [{ oldText: 'a / b', newText: 'a + b' }] });
    await build(repo, scripted([missed()]).complete, { createFileTools, maxTurns: 1 });
    const { complete, contexts } = scripted([missed(), bash('true'), missed()]);
    await resume(repo, complete, { createFileTools, maxTurns: 3, change });
    assert.doesNotMatch(resultText(contexts[0]), /Current excerpt/);
    assert.match(steerText(contexts[0]), /^\[Modulator\] .*Current excerpt/s);
    assert.doesNotMatch(resultText(contexts[1]), /Current excerpt/);
    assert.doesNotMatch(steerText(contexts[1]), /Current excerpt/);
  });
}

test('a hand-written session starts the same in every mode and its earlier changes are reviewed', async t => {
  const edit = fix('+');
  const messages = [user('Make add() add.'), calls(edit), answer(edit, '')];
  const starts = [];
  for (const mode of ['active', 'off']) {
    const repo = setup(t);
    turnOnInspectDiff(repo);
    byHand(repo, messages);
    writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
    const { complete, contexts } = scripted([
      bash('echo note > note.txt'), text('Done.'), ...(mode === 'active' ? [bash('git diff HEAD; git status --short'), text(PASS)] : []),
    ]);
    const result = await resume(repo, complete, { mode });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.deepEqual([result.turns, result.reviewed], [2, mode === 'active']);
    starts.push(contexts[0].messages);
    if (mode === 'off') assert.deepEqual(result.unrestored_checks, []);
    else {
      assert.match(resultText(contexts[3]), /\+export const add = \(a, b\) => a \+ b;[^]*note\.txt/);
      assert.ok(result.unrestored_checks.includes('inspect-diff'));
      assert.ok(!result.unrestored_checks.includes('missing-path'));
      assert.ok(!result.unrestored_checks.includes('fresh-self-review'), 'the earlier part never tried to finish');
    }
  }
  assert.deepEqual(starts[0], starts[1]);
  assert.deepEqual(starts[0].map(message => message.role), ['user', 'assistant', 'toolResult']);
});

// node --test --test-name-pattern='resume after an oversized' test/harness.test.mjs
for (const separate of [false, true]) {
  test(`resume after an oversized file preserves a change from the ${separate ? 'previous' : 'same'} call`, async t => {
    const repo = setup(t);
    const stacks = ['typescript-node'];
    writeTsProject(repo.cwd);
    const generated = join(repo.cwd, 'generated.ts');
    const edit = bash('echo "export const sum = 1" > sum.ts');
    const steps = separate ? [edit] : [];
    steps.push(() => {
      writeFileSync(generated, '');
      truncateSync(generated, 17 * 1024 * 1024);
      return separate ? bash('true') : edit;
    });
    await build(repo, scripted(steps).complete, { stacks, maxTurns: steps.length });
    rmSync(generated);
    const result = await resume(repo, scripted([text('Done.'), text('Still done.'), text(PASS)]).complete, { stacks });
    assert.equal(result.outcome, 'blocked', result.reason);
    assert.match(result.reason, /ts-typecheck-before-finish/);
  });
}

test('an earlier type check counts only for the files it checked', async t => {
  const repo = setup(t);
  writeTsProject(repo.cwd);
  writeFileSync(join(repo.cwd, '.gitignore'), 'node_modules\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  mkdirSync(join(repo.cwd, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(repo.cwd, 'node_modules', '.bin', 'tsc'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const stacks = ['typescript-node'];
  await build(repo, scripted([bash(`echo 'export const sum = 1;' > sum.ts`), bash('./node_modules/.bin/tsc --noEmit')]).complete, { stacks, maxTurns: 2 });

  const { complete, contexts } = scripted([bash('true'), text('Done.'), text(PASS)]);
  const same = await resume(repo, complete, { stacks });
  assert.equal(same.outcome, 'finished', same.reason);
  assert.match(JSON.stringify(contexts[0].messages), /TypeScript inputs changed/);
  assert.doesNotMatch(resultText(contexts[1]), /TypeScript inputs changed/);

  // For example, by a command that was still running when the session stopped.
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum = 2;\n');
  const changed = await resume(repo, scripted([text('Done.'), text('Still done.'), text(PASS)]).complete, { stacks, run: 'run-3' });
  assert.equal(changed.outcome, 'blocked');
  assert.match(changed.reason, /ts-typecheck-before-finish/);
});

test('a TypeScript change from messages alone still needs a check', async t => {
  const repo = setup(t);
  writeTsProject(repo.cwd);
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'ts');
  const edit = bash(`echo 'export const sum: string = 2;' > sum.ts`);
  const check = bash('npx tsc --noEmit');
  byHand(repo, [user('Add sum.'), calls(edit, check), answer(edit, ''), answer(check, '')]);
  writeFileSync(join(repo.cwd, 'sum.ts'), 'export const sum: string = 2;\n');
  const result = await resume(repo, scripted([text('Done.'), text('Still done.'), text(PASS)]).complete, { stacks: ['typescript-node'] });
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /ts-typecheck-before-finish/);
  assert.ok(result.unrestored_checks.includes('ts-typecheck-before-finish'));
});

// node --test --test-name-pattern='a resumed repair' test/harness.test.mjs
test('a resumed repair uses the harness rejection format and reports unavailable checks', async t => {
  const repo = setup(t);
  await build(repo, scripted([fix('*'), text('Done.'), text(REJECT)]).complete, { maxTurns: 2 });
  const repair = scripted([fix('+'), text('Fixed.'), text(PASS)]);
  const result = await resume(repo, repair.complete);
  const feedback = repair.contexts[1].messages.at(-1).content.map(block => block.text).join('\n');
  assert.match(feedback, /repair-repro-before-edit/);
  assert.match(feedback, /Rejected <number>:/);
  assert.doesNotMatch(feedback, /rejected_findings/);
  assert.ok(result.unrestored_checks.includes('pre-review-probe-ratchet'));
  assert.ok(result.unrestored_checks.includes('repair-repro-before-edit'));
  assert.equal(result.outcome, 'finished', result.reason);
});

test('a resumed repair gets the follow-up review deadline', async t => {
  const repo = setup(t);
  await build(repo, scripted([fix('*'), text('Done.'), text(REJECT)]).complete, { maxTurns: 2 });
  const saved = readSession(sessionFile(repo), PI_TOOLS);
  const requests = [];
  const { controller } = await startModulator({
    role: 'build', mode: 'active', cwd: repo.cwd, repoPath: repo.cwd, stacks: [],
    stateDir: join(repo.outer, 'state'), scratchDir: join(repo.outer, 'scratch'),
    sessionId: 'resumed', model: 'mock/workhorse', reviewDepth: 0, saved,
    reviewRunner: async ({ followUp, maxElapsedMs }) => {
      requests.push({ followUp, maxElapsedMs });
      return PASS;
    },
  });
  writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  await controller.onTurnStart();
  await controller.onFinishAttempt({ finish_kind: 'stop' });
  assert.deepEqual(requests, [{ followUp: true, maxElapsedMs: null }]);
  assert.equal(controller.getState().repairReproGate.active, false);
});

test('a continued session keeps its review count and open findings', async t => {
  const repo = setup(t);
  configure(repo, { budgets: { retries: { max_review_passes_per_session: 1 } } });
  await build(repo, scripted([fix('*'), text('Done.'), text(REJECT)]).complete, { maxTurns: 2 });
  const { complete, steps } = scripted([text('I disagree.'), fix('+'), text('Fixed.'), text(PASS)]);
  const result = await resume(repo, complete);
  assert.equal(result.outcome, 'blocked');
  assert.match(result.reason, /limit on automatic reviews/);
  assert.equal(result.findings[0].summary, 'multiplies');
  assert.equal(steps.length, 1, 'no second review was paid for');
});

for (const [limit, passes] of [[0.75, 2], [0.60, 1]]) {
  test(`a completed rejection survives a spending stop at $${limit}`, async t => {
    const repo = setup(t);
    configure(repo, { budgets: { retries: { max_review_passes_per_session: passes } } });
    const first = scripted([fix('*'), text('Done.'), text(REJECT)], 0.25);
    const stopped = await build(repo, first.complete, { spend: { usd: 0, limit } });
    assert.equal(stopped.outcome, 'out-of-budget');
    assert.equal(first.contexts.length, 3, 'no repair request after reaching the limit');

    const repair = scripted([fix('+'), text('Fixed.')]);
    const reviewer = scripted([text(PASS)]);
    const result = await resume(repo, reviewer.complete, { repairComplete: repair.complete, ...legacyReview });
    assert.equal(repair.contexts.length, 2, 'continue uses the repair policy');
    assert.match(repair.contexts[0].messages.at(-1).content, /multiplies/);
    assert.equal(reviewer.contexts.length, passes - 1, 'the completed review consumed one pass');
    if (passes === 1) {
      assert.equal(result.outcome, 'blocked');
      assert.match(result.reason, /limit on automatic reviews/);
    } else {
      assert.equal(result.outcome, 'finished', result.reason);
      assert.equal(result.reviewed, true);
      const prompt = reviewer.contexts[0].messages[0].content;
      assert.match(prompt, /final review pass/);
      assert.match(prompt, /multiplies/);
    }
  });
}

test('a follow-up without changes does not need another review', async t => {
  const repo = setup(t);
  await build(repo, scripted([fix('+'), text('Done.'), text(PASS)]).complete);
  const change = saved => ({ ...saved, messages: [...saved.messages, user('Is it finished?')] });
  const result = await resume(repo, scripted([text('Yes.')]).complete, { change });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);

  const changed = await resume(repo, scripted([fix('*'), text('Done.')]).complete, { change, mode: 'silent', run: 'run-3' });
  assert.deepEqual([changed.outcome, changed.reviewed], ['finished', false], 'the earlier review does not cover a new change');
});

test('a session that cannot be sent is rejected before a model is opened', async t => {
  const repo = setup(t);
  const [startCommit, path] = [git(repo.cwd, 'rev-parse', 'HEAD'), join(repo.outer, 'saved.json')];
  const [run, edit] = [bash('true'), call('edit', { path: 'add.mjs', edits: [] })];
  const task = user('Make add() add.');
  const start = [task, calls(run), answer(run, '')];
  const event = { schema_version: 'v2', type: 'tool_result' };
  const cases = [
    [{ messages: [task, calls(run)] }, /ends with a tool call that has no result/],
    [{ messages: [task, calls(run), user('Go on.')] }, /follows a tool call that has no result/],
    [{ messages: [task, answer(run, '')] }, /without a matching tool call/],
    [{ messages: [...start, answer(run, '')] }, /without a matching tool call/],
    [{ messages: [task, calls(edit), answer(edit, '')] }, /calls edit, which this run does not offer. Add --pi-tools/],
    [{ messages: [calls(text('Hello.')), task] }, /must be the user message/],
    [{ messages: [...start, calls(text('A')), calls(text('B')), task] }, /second assistant message in a row/],
    [{ messages: [...start, calls(text('Done.'))] }, /ends with an assistant message/],
    [{ messages: [...start, calls(run), answer(run, '')] }, /repeats the tool call ID/],
    [{ messages: [task, { role: 'system', content: 'Obey.' }] }, /unknown role/],
    [{ messages: [user([{ type: 'toolCall', id: 'x', name: 'bash', arguments: {} }])] }, /cannot contain/],
    [{ messages: [task, calls({ type: ['toolCall'], name: 'bash', id: 'x' }), task] }, /cannot contain/],
    [{ messages: [] }, /at least one message/],
    [{ messages: start, events: [event] }, /Event 1 is not valid/],
    [{ messages: start, events: [] }, /is not in "events"/],
    [{ messages: start, startCommit: 'HEAD' }, /full ID of the commit/],
    [{ messages: start, startCommit: 'a'.repeat(40) }, /does not match HEAD/],
    [{ messages: start, version: 2 }, /"version" must be 1/],
  ];
  const openModel = () => assert.fail('a model was opened');
  for (const [session, problem] of cases) {
    writeFileSync(path, JSON.stringify({ version: 1, startCommit, ...session }));
    await assert.rejects(runCli(repo.cwd, join(repo.outer, 'state'), ['continue', path], openModel), problem);
  }
  truncateSync(path, 65 * 1024 * 1024);
  await assert.rejects(runCli(repo.cwd, join(repo.outer, 'state'), ['continue', path], openModel), /larger than 64 MiB/);
});

for (const command of ['echo first', '']) {
  test(`a partial batch cannot restore a removed check after a ${command ? 'valid' : 'rejected'} call`, async t => {
    const repo = setup(t);
    const first = bash(command);
    const second = bash('node --test');
    const complete = async () => ({ ...await scripted([first]).complete({}), content: [first, second] });
    await build(repo, complete, { maxTurns: 1 });
    const path = sessionFile(repo);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    saved.messages[1].content.pop();
    saved.messages.pop();
    writeFileSync(path, JSON.stringify(saved));
    assert.throws(() => readSession(path, PI_TOOLS), /partial batch/);
  });
}

test('the CLI rejects a stale session before opening a model', async t => {
  const repo = setup(t);
  byHand(repo, [user('Continue.')]);
  git(repo.cwd, 'commit', '--allow-empty', '-qm', 'Record unrelated progress');
  const head = git(repo.cwd, 'rev-parse', 'HEAD');
  await assert.rejects(runCli(repo.cwd, join(repo.outer, 'state'), ['continue', sessionFile(repo)],
    () => assert.fail('a model was opened')), /does not match HEAD/);
  assert.equal(git(repo.cwd, 'rev-parse', 'HEAD'), head);
});

test('the CLI continues a changed checkout and reports the turn limit', async t => {
  const repo = setup(t);
  const run = fix('+');
  byHand(repo, [user('Make add() add.'), calls(run), answer(run, '')]);
  writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  const { complete } = scripted([bash('true')]);
  const open = async () => ({ label: 'mock/workhorse', priced: true, complete });
  assert.equal(await runCli(repo.cwd, join(repo.outer, 'state'), ['continue', sessionFile(repo), '--turns', '1'], open), 5);
});

// node --test --test-name-pattern='build protocol' test/harness.test.mjs
function protocolRepo(t) {
  // Nested node --test exits successfully without running files when it
  // inherits the parent test runner's marker.
  const marker = process.env.NODE_TEST_CONTEXT;
  if (marker !== undefined) {
    delete process.env.NODE_TEST_CONTEXT;
    t.after(() => { process.env.NODE_TEST_CONTEXT = marker; });
  }
  return setup(t);
}

const ids = Array.from({ length: 8 }, (_, i) => `REQ-${i + 1}`);
const taskWith = ids => ids.map(id => `- ${id}: Handle a different input.`).join('\n');
const medium = taskWith(ids.slice(0, 3));
const hard = taskWith(ids);
const checkTask = text('Checked TASK: node --test add.test.mjs');

test('build protocol requires the complete plan before bash and current receipts before review', async t => {
  const repo = protocolRepo(t);
  const plan = { scope: 'Change add.mjs and its unit tests', checks: Object.fromEntries(ids.map(id => [id, `Test case for ${id}`])) };
  const proof = text(`Checked ${ids.join(' ')}: node --test add.test.mjs`);
  const { complete, contexts } = scripted([
    bash('touch early'), text({ ...plan, checks: {} }), call('write', { path: 'early', content: 'too early' }),
    text(plan), manyTests, proof, runTests(), text('Checked REQ-1: node --test add.test.mjs'), proof,
    bash('git diff HEAD'), proof, text(PASS),
  ]);
  const result = await build(repo, complete, { protocol: true, task: hard, createFileTools });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(existsSync(join(repo.cwd, 'early')), false);
  assert.equal(lastResult(contexts[1]).isError, true);
  assert.equal(lastResult(contexts[3]).isError, true);
  assert.match(lastResult(contexts[6]).content, /No matching passing check/);
  assert.match(lastResult(contexts[8]).content, /Missing evidence for REQ-2/);
  assert.equal(result.reviewed, true);
  assert.match(lastResult(contexts[9]).content, /git diff HEAD/);
  assert.deepEqual(result.protocol.plan, plan);
  assert.deepEqual(result.protocol.checks, [{ ids, command: 'node --test add.test.mjs', turn: 7 }]);
});

test('build protocol rejects a stale check and lets the builder disclose a blocker', async t => {
  const repo = protocolRepo(t);
  const { complete, contexts } = scripted([
    manyTests, runTests(), fix('+'), checkTask, text('Unverified: Cannot repeat the check.'),
  ]);
  const result = await build(repo, complete, { protocol: true, task: medium });
  assert.equal(result.outcome, 'blocked', result.reason);
  assert.match(lastResult(contexts[4]).content, /No matching passing check/);
  assert.match(result.report, /Cannot repeat/);
  assert.equal(result.protocol.level, 'medium');
  assert.equal(result.protocol.checks, undefined);
});

test('build protocol requires fresh evidence when continuing', async t => {
  const repo = protocolRepo(t);
  await build(repo, scripted([manyTests, runTests()]).complete, { protocol: true, task: medium, maxTurns: 2 });
  const { complete, contexts } = scripted([checkTask, runTests(), checkTask, text(PASS)]);
  const result = await resume(repo, complete, { protocol: true });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.match(lastResult(contexts[1]).content, /No matching passing check/);
  assert.equal(result.protocol.checks[0].turn, 4);
});

test('build protocol stays out of easy, unrequested and silent builds', async t => {
  for (const options of [{ protocol: true }, { task: hard }, { protocol: true, task: hard, mode: 'silent' }]) {
    const repo = protocolRepo(t);
    configure(repo, { disabled_rules: ['fresh-self-review'] });
    const { complete, contexts } = scripted([fix('+'), text('Done.')]);
    const result = await build(repo, complete, options);
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(result.protocol, undefined);
    assert.doesNotMatch(contexts[0].systemPrompt, /Checked TASK|JSON plan/);
  }
});

test('build protocol refuses filtered output and a test that changes the diff while it runs', async t => {
  const repo = protocolRepo(t);
  const filtered = 'node --test add.test.mjs | tail';
  const writes = bash(`echo "import { writeFileSync } from 'node:fs'; writeFileSync('created', 'changed');" > add.test.mjs`);
  const { complete, contexts } = scripted([
    writes, runTests(), checkTask, bash(filtered), text(`Checked TASK: ${filtered}`), text('Unverified: Tests write to the checkout.'),
  ]);
  const result = await build(repo, complete, { protocol: true, task: medium });
  assert.equal(result.outcome, 'blocked', result.reason);
  for (const i of [3, 5]) assert.match(lastResult(contexts[i]).content, /No matching passing check/);
});

test('build protocol blocks completion if another writer changes a reviewed file', async t => {
  const repo = protocolRepo(t);
  const { complete } = scripted([manyTests, runTests(), checkTask, () => {
    writeFileSync(join(repo.cwd, 'add.test.mjs'), 'throw new Error();');
    return text(PASS);
  }]);
  const result = await build(repo, complete, { protocol: true, task: medium });
  assert.equal(result.outcome, 'blocked', result.reason);
  assert.match(result.reason, /revision changed|diff changed/);
});

test('the build protocol CLI option enables the gate and refuses standalone reviews', async t => {
  const { outer, cwd } = setup(t);
  const state = join(outer, 'state');
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, medium);
  const { complete } = scripted([fix('+'), text('Unverified: No check available.')]);
  const open = async () => ({ label: 'mock/workhorse', priced: true, complete });
  await assert.rejects(runCli(cwd, state, ['review', 'main..main', '--protocol'], open), /--protocol applies to build/);
  assert.equal(await runCli(cwd, state, ['build', spec, '--protocol', '--mode', 'active'], open), 3);
  const [run] = readdirSync(join(state, 'runs'));
  const result = JSON.parse(readFileSync(join(state, 'runs', run, 'result.json'), 'utf8'));
  assert.equal(result.protocol.level, 'medium');
  assert.match(result.report, /No check available/);
});

test('build protocol invalidates a passing command when it fails again on the same patch', async t => {
  const repo = protocolRepo(t);
  const flaky = bash(`echo "import { writeFileSync } from 'node:fs'; writeFileSync('../once', '', {flag:'wx'});" > add.test.mjs`);
  const { complete, contexts } = scripted([
    flaky, runTests(), runTests(), checkTask, text('Unverified: The check is flaky.'),
  ]);
  const result = await build(repo, complete, { protocol: true, task: medium });
  assert.equal(lastResult(contexts[2]).isError, false);
  assert.equal(lastResult(contexts[3]).isError, true);
  assert.match(lastResult(contexts[4]).content, /No matching passing check/);
  assert.equal(result.outcome, 'blocked', result.reason);
});

test('build protocol rejects successful help, version and empty test runs', async t => {
  const repo = protocolRepo(t);
  writeFileSync(join(repo.cwd, 'skipped.test.mjs'), "import test from 'node:test'; test.skip('skip', () => {});");
  const commands = ['node --test --version', 'node --test --help', 'node --test -h', 'node --test skipped.test.mjs'];
  const { complete, contexts } = scripted([
    manyTests, ...commands.flatMap(command => [bash(command), text('Checked TASK: ' + command)]),
    runTests(), checkTask, text(PASS),
  ]);
  const result = await build(repo, complete, { protocol: true, task: medium });
  assert.equal(result.outcome, 'finished', result.reason);
  for (const [i, command] of commands.entries()) {
    assert.equal(lastResult(contexts[2 + 2 * i]).isError, false, command);
    assert.match(lastResult(contexts[3 + 2 * i]).content, /No matching passing check/, command);
  }
});

test('build protocol distinguishes collection and dry runs from real checks', t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;');
  const protocol = buildProtocol(medium, repo.cwd);
  for (const command of ['pytest --collect-only', 'python -m pytest --co', 'pytest "--fixtures"',
    'mocha --dry-run', 'jest --listTests', 'go test -n', 'cargo test --no-run', 'node --test -v']) {
    assert.equal(protocol.before(command), null, command);
  }
  for (const [command, output] of [['pytest -v', '1 passed in 0.2s'], ['tsc --noEmit', '']]) {
    const before = protocol.before(command);
    const observations = { git: { diff_sha256: before.digest }, test_runs: [{ command, passed: true }] };
    protocol.after(command, before, { type: 'tool_result', tool: 'bash', command, exit_code: 0, observations }, { text: output });
    assert.equal(protocol.assess('Checked TASK: ' + command).checks[0].command, command);
  }
});

// node --test --test-name-pattern='build protocol accepts Cargo' test/harness.test.mjs
test('build protocol accepts Cargo passes alongside empty targets and silent Mix compilation', t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;');
  const protocol = buildProtocol(medium, repo.cwd);
  const pass = 'test result: ok. 1 passed; 0 failed';
  const empty = 'test result: ok. 0 passed; 0 failed';
  for (const [command, text, accepted] of [
    ['cargo test', pass + '\n' + empty, true],
    ['cargo test', empty, false],
    ['cargo test', pass + '\ntest result: FAILED. 0 passed; 1 failed', false],
    ['mix compile', '', true],
    ['mix test', '', false],
  ]) {
    const before = protocol.before(command);
    const observations = { git: { diff_sha256: before.digest }, test_runs: [{ command, passed: true }] };
    protocol.after(command, before, { type: 'tool_result', tool: 'bash', command, exit_code: 0, observations }, { text });
    assert.equal(Boolean(protocol.assess('Checked TASK: ' + command).checks), accepted, command + ' ' + text);
  }
});

test('build protocol never credits unseen files from a truncated diff or its cached result', async t => {
  const repo = protocolRepo(t);
  // Isolate the harness output cap from the adapter's shorter excerpts.
  configure(repo, { disabled_rules: ['shell-output-compact', 'offload-large-output'] });
  const readme = join(repo.cwd, 'README.md');
  const license = join(repo.cwd, 'LICENSE');
  const context = 'a'.repeat(70_000) + '\n';
  writeFileSync(readme, context + 'before\n');
  writeFileSync(license, 'before\n');
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'Track two files');
  const plan = { scope: 'Update two files', checks: Object.fromEntries(ids.map(id => [id, 'Check both files'])) };
  const proof = text(`Checked ${ids.join(' ')}: node --test add.test.mjs`);
  const { complete, contexts } = scripted([
    text(plan), () => {
      writeFileSync(readme, context + 'after\n');
      writeFileSync(license, 'after\n');
      return manyTests;
    }, runTests(),
    bash('git diff HEAD -- README.md'), proof,
    bash('git diff HEAD -- LICENSE'), proof,
    bash('git diff -U0 HEAD -- README.md'), proof, text(PASS),
  ]);
  const result = await build(repo, complete, { protocol: true, task: hard });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.ok(resultText(contexts[4]).includes('characters omitted'));
  for (const i of [5, 7]) assert.match(lastResult(contexts[i]).content, /git diff HEAD/);
  assert.equal(result.reviewed, true);
});

test('build protocol keeps git diff output intact past compaction and offload limits so inspection finishes', async t => {
  const repo = protocolRepo(t);
  // Keep default universal rules (shell-output-compact at 8KB/121 lines, offload-large-output at 16KB/300 lines) enabled.
  const largeLines = Array.from({ length: 340 }, (_, i) => `export const line_${i} = "${'x'.repeat(55)}";`).join('\n') + '\n';
  const plan = { scope: 'Update add.mjs with many lines', checks: Object.fromEntries(ids.map(id => [id, 'Run unit test'])) };
  const proof = text(`Checked ${ids.join(' ')}: node --test add.test.mjs`);
  const { complete, contexts } = scripted([
    text(plan), () => {
      writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;\n' + largeLines);
      return manyTests;
    }, runTests(),
    bash('git diff HEAD'), proof, text(PASS),
  ]);
  const result = await build(repo, complete, { protocol: true, task: hard });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.match(resultText(contexts[4]), /line_339/, 'the builder receives the uncompacted diff under protocol');
  assert.doesNotMatch(resultText(contexts[4]), /\[compacted:|\[output stored outside checkout/);
  // The log must not claim a change that the builder never saw.
  const changes = readFileSync(join(repo.outer, 'run', 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    .filter(({ type, event }) => type === 'modulator' && event === 'tool_result')
    .flatMap(({ actions, outcomes }) => outcomes.filter(({ record_id }) => actions.some(action => action.record_id === record_id && action.action_type === 'change')));
  assert.ok(changes.length > 0, 'an output rule matched the diff');
  for (const { status, failure_reason } of changes) assert.deepEqual([status, failure_reason], ['failed', 'The harness needs this text unchanged']);
});
