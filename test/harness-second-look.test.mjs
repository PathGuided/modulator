// Scripted sessions for the review audit guide and `--second-look`: no network and no API cost.
// Run one case: node --test --test-name-pattern="<name>" test/harness-second-look.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli/harness.mjs';
import { capThinkingLevel } from '../src/harness/pi-model.mjs';
import { readSession } from '../src/harness/saved-session.mjs';
import {
  buildSecondLookPrompt, changeSnapshot, extractInterfaceCone, formatSecondLookMessage, parseSecondLookPicks, specSections,
} from '../src/harness/second-look.mjs';
import { CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE, REVIEW_AUDIT_GUIDE } from '../src/harness/review.mjs';
import { runSession } from '../src/harness/session.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function setup(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'harness-second-look-')));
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
const bash = command => ({ type: 'toolCall', id: `c${++callId}`, name: 'bash', arguments: { command } });
const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const fix = operator => bash(`printf 'export const add = (a, b) => a ${operator} b;\\n' > add.mjs`);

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

const lookAt = (script, model = 'mock/other') => ({ complete: script.complete, model, thinking: 'high' });

const build = ({ outer, cwd }, complete, extra = {}) => runSession({
  role: 'build', task: 'Make add() add.', cwd, complete, model: 'mock/workhorse', stateDir: join(outer, 'state'),
  runDir: join(outer, 'run'), signal: new AbortController().signal, spend: { usd: 0, limit: 1 }, minutes: 5, ...extra,
});

const events = ({ outer }, run = 'run') =>
  readFileSync(join(outer, run, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const userTexts = context => context.messages.filter(message => message.role === 'user').map(message => message.content);

const PASS = { verdict: 'pass', summary: 'Correct.', findings: [] };
const REJECT = { verdict: 'needs-fix', summary: 'Wrong.', findings: [{ severity: 'blocking', summary: 'multiplies', file: 'add.mjs', line: 1 }] };
const REQUIREMENTS = { requirements: [{ requirement: 'Make add() add.', why: 'Negative numbers are not covered.' }] };
const SPEC = [
  '# Sum', '', '## 1.1 Inputs', 'add() takes two numbers.', '', '```md', '## 9.9 Not a heading', '```',
  '## 1.2 Errors', 'Throw a TypeError for other values.', '', '## 1.3 Output', 'Return the sum.', '',
].join('\n');
const SECTIONS = {
  sections: [
    { title: '1.2 Errors', rule: 'Throw a TypeError for other values.', why: 'add() never checks its arguments.' },
    { title: '1.3 Output', rule: 'Return the sum.', why: 'Floats may round.' },
  ],
};

test('the review prompt carries the audit guide and the builder prompt does not', async t => {
  const script = scripted([fix('+'), text('Done.'), text(PASS)]);
  const result = await build(setup(t), script.complete);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.ok(script.contexts[2].systemPrompt.includes(REVIEW_AUDIT_GUIDE));
  assert.ok(!script.contexts[0].systemPrompt.includes(REVIEW_AUDIT_GUIDE));
  for (const phrase of [/Before reading the diff or the builder's tests, derive the exact expected behavior/,
    /unverified claims that may encode the same misinterpretation/,
    /every changed and newly added file in full/, /keep checking remaining files/,
    /exact literal values, names, error or refusal paths, and null\/empty\/missing semantics/,
    /only checks a method or spy was called/, /setup manually initializes state or preconditions/, /observable side effect or output/,
    /limits, ordering, retries, cancellation, or filtering/, /leave code that already follows the request as it is/,
    /blocking when input or configuration the request allows can reach it\. Whether a test exercises it does not change/]) {
    assert.match(REVIEW_AUDIT_GUIDE, phrase);
  }
  assert.equal(result.second_look, undefined, 'no second look without the option');
});

test('independent harness follow-up receives the task without prior findings or the repair report', async t => {
  const repo = setup(t);
  const initialReport = 'Initial implementation.';
  const script = scripted([fix('*'), text(initialReport), text(REJECT), fix('+'), text('Fixed multiplication per review.'), text(PASS)]);
  const result = await build(repo, script.complete);
  assert.equal(result.outcome, 'finished', result.reason);
  const firstReviewTask = userTexts(script.contexts[2])[0];
  const secondReviewTask = userTexts(script.contexts[5])[0];
  assert.match(script.contexts[2].systemPrompt, /just below, at, and just above/);
  assert.doesNotMatch(firstReviewTask, /independent follow-up audit/);
  assert.match(firstReviewTask, /Initial implementation\./);
  assert.match(secondReviewTask, /Make add\(\) add\./);
  assert.doesNotMatch(secondReviewTask, /Fixed multiplication per review/);
  assert.match(script.contexts[5].systemPrompt, /independent follow-up audit/);
  assert.match(script.contexts[5].systemPrompt, /every changed and newly added file in full/);
  assert.match(secondReviewTask, /independent follow-up audit after a repair round/);
  assert.match(secondReviewTask, /final review pass/);
  assert.doesNotMatch(secondReviewTask, /\[add\.mjs:1\] multiplies/, 'fresh follow-up audit must withhold earlier review conclusions');
  const reviews = events(repo).flatMap(event => event.outcomes ?? [])
    .filter(outcome => outcome.rule_id === 'fresh-self-review' && outcome.status === 'delivered');
  assert.deepEqual(reviews.map(review => review.injected_bytes), [Buffer.byteLength(initialReport), 0]);
});

// node --test --test-name-pattern='sprinter harness review receives' test/harness-second-look.test.mjs
test('sprinter harness review receives the current spec and unresolved probe evidence', async t => {
  const repo = setup(t);
  const probeTest = "const input = 'default';\nassert.equal(parse(input), true);\n";
  const editProbe = input => bash(`printf '%s' "${probeTest.replace('default', input)}" > parser.test.mjs`);
  const buildScript = scripted([
    fix('*'),
    bash("printf 'export const limit = 2;\\n' > limit.mjs"),
    editProbe('default'),
    text('Initial report.'),
    fix('+'),
    editProbe('override'),
    bash(`node -e 'console.log("FAIL first case")'`),
    text('Fixed multiplication per review.'),
    text('The scratch probe still needs investigation.'),
  ]);
  const reviewScript = scripted([text(REJECT), text(PASS)]);
  const sprinter = 'openrouter-meta/meta/muse-ember-1.1';
  const result = await build(repo, buildScript.complete, {
    model: sprinter, reviewer: lookAt(reviewScript, sprinter), disabledRules: ['rothermel-verify'],
  });

  assert.equal(result.outcome, 'finished', result.reason);
  const [initial, followUp] = reviewScript.contexts;
  assert.ok(initial.systemPrompt.includes(CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE));
  const firstTask = userTexts(initial)[0];
  assert.match(firstTask, /^<spec>\nMake add\(\) add\.\n<\/spec>/);
  assert.doesNotMatch(firstTask, /Initial report/);
  const repairTask = userTexts(followUp)[0];
  assert.match(repairTask, /Changed non-test files not yet cited.*limit\.mjs/);
  assert.match(repairTask, /input\/setup.*(?:\n[^\n]*)*default.*override/);
  assert.match(repairTask, /inline scratch probe.*failure marker line/);
});

// node --test --test-name-pattern='oversized repair checklist' test/harness-second-look.test.mjs
test('an oversized repair checklist still withholds the report during an independent full audit', async t => {
  const findings = Array.from({ length: 21 }, (_, i) => ({ severity: 'blocking', summary: `Prior defect ${i + 1}` }));
  const script = scripted([
    fix('*'), text('Initial implementation.'), text({ ...REJECT, findings }),
    fix('+'), text('Fixed multiplication per review.'), text(PASS),
  ]);
  const result = await build(setup(t), script.complete, { disabledRules: ['triage-findings'] });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.report, 'Fixed multiplication per review.');
  const audit = script.contexts.at(-1);
  assert.ok(audit.systemPrompt.includes(REVIEW_AUDIT_GUIDE));
  assert.match(userTexts(audit)[0], /Make add\(\) add\./);
  assert.doesNotMatch(userTexts(audit)[0], /Prior defect|Fixed multiplication per review/);
});

test('a spec-free second look runs once after the review passes and reaches the builder as a check', async t => {
  const repo = setup(t);
  const look = scripted([text(REQUIREMENTS)], 0.015);
  const script = scripted([fix('+'), text('Done.'), text(PASS), text('Checked negative numbers. Nothing to change.')]);
  const spend = { usd: 0, limit: 1 };
  const result = await build(repo, script.complete, { secondLook: lookAt(look), spend });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(script.steps.length, 0);
  assert.equal(look.contexts.length, 1);

  const [asked] = look.contexts;
  assert.equal(asked.tools, undefined, 'the second look has no tools');
  const prompt = asked.messages[0].content;
  assert.match(prompt, /<task>\nMake add\(\) add\.\n<\/task>/);
  assert.match(prompt, /a \+ b/, 'the second look sees the current diff');
  assert.match(prompt, /0 to 3 requirements/);

  const delivered = userTexts(script.contexts[3]).at(-1);
  assert.match(delivered, /^\[modulator second-look\] A separate reviewer \(mock\/other\)/);
  assert.match(delivered, /1\. Requirement: Make add\(\) add\.\n {3}Why to check: Negative numbers/);
  assert.match(delivered, /Leave code that already follows the specification as it is, then finish\./);
  assert.doesNotMatch(delivered, /blocking|Rejected/);

  assert.equal(result.second_look.status, 'delivered');
  assert.equal(result.second_look.mode, 'requirements');
  assert.equal(result.second_look.model, 'mock/other');
  assert.deepEqual(result.second_look.picks, REQUIREMENTS.requirements);
  assert.equal(result.second_look.cost_usd, 0.015);
  assert.equal(Math.round(spend.usd * 1000), 55, 'four builder and review requests plus the second look');
  assert.equal(Math.round(result.usage.cost.total * 1000), 30, 'builder usage leaves the second look out');
  const logged = events(repo).filter(event => event.type === 'second_look');
  assert.equal(logged.length, 1);
  assert.equal(logged[0].status, 'delivered');
});

test('a numbered spec gets section picks, sees new files, and a repair is reviewed without a second look', async t => {
  const repo = setup(t);
  const reply = '```json\n' + JSON.stringify(SECTIONS) + '\n```\nNotes: ' + JSON.stringify({ sections: [] });
  const look = scripted([text(reply)]);
  const script = scripted([
    fix('+'), bash(`printf 'export const NEW_FILE = 1;\\n' > extra.mjs`), text('Done.'), text(PASS),
    context => {
      assert.match(userTexts(context).at(-1), /1\. Section "1\.2 Errors"\n {3}Rule: Throw a TypeError/);
      return bash(`printf 'export const add = (a, b) => { if (typeof a !== "number") throw new TypeError(); return a + b; };\\n' > add.mjs`);
    },
    text('Added the TypeError.'), text(PASS),
  ]);
  const result = await build(repo, script.complete, { task: SPEC, secondLook: lookAt(look) });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(script.steps.length, 0, 'the repaired change was reviewed again');
  assert.equal(look.contexts.length, 1, 'the second look runs at most once');
  const prompt = look.contexts[0].messages[0].content;
  assert.match(prompt, /Copy each title exactly from this list:\n\n- 1\.1 Inputs\n- 1\.2 Errors\n- 1\.3 Output\n/);
  assert.doesNotMatch(prompt, /- 9\.9 Not a heading/);
  assert.match(prompt, /NEW_FILE/, 'untracked files are part of the change');
  assert.equal(result.second_look.mode, 'sections');
  assert.equal(result.second_look.picks.length, 2);
  assert.match(readFileSync(join(repo.cwd, 'add.mjs'), 'utf8'), /TypeError/);
});

test('the second look waits until a repair passes review', async t => {
  const look = scripted([text(REQUIREMENTS)]);
  const script = scripted([fix('*'), text('Done.'), text(REJECT), fix('+'), text('Fixed.'), text(PASS), text('Nothing else.')]);
  const result = await build(setup(t), script.complete, { secondLook: lookAt(look) });
  assert.equal(result.outcome, 'finished', result.reason);
  const repairPrompt = userTexts(script.contexts[5])[0];
  assert.match(repairPrompt, /independent follow-up audit/);
  assert.doesNotMatch(repairPrompt, /multiplies/);
  assert.doesNotMatch(repairPrompt, /final review pass/);
  assert.equal(look.contexts.length, 1);
  const prompt = look.contexts[0].messages[0].content;
  assert.match(prompt, /a \+ b/);
  assert.doesNotMatch(prompt, /a \* b/);
  assert.equal(script.steps.length, 0);
});

test('a build that rejects the review findings finishes without a second look', async t => {
  const look = scripted([]);
  const script = scripted([fix('+'), text('Done.'), text(REJECT), text('Kept as asked.\n\n**Rejected 1:** "Make add() add."')]);
  const result = await build(setup(t), script.complete, { secondLook: lookAt(look) });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, false);
  assert.equal(look.contexts.length, 0);
  assert.equal(result.second_look.status, 'skipped');
  assert.match(result.second_look.reason, /No self-review passed/);
});

test('a build that stays blocked never asks for a second look', async t => {
  const look = scripted([]);
  const script = scripted([fix('*'), text('Done.'), text(REJECT), text('I disagree.'), text('Still no.')]);
  const result = await build(setup(t), script.complete, { secondLook: lookAt(look) });
  assert.equal(result.outcome, 'blocked');
  assert.equal(look.contexts.length, 0);
  assert.equal(result.second_look, undefined);
});

for (const [name, makeLook, expected] of [
  ['an error', () => ({ complete: async () => { throw new Error('provider unavailable'); } }), /provider unavailable/],
  ['an empty answer', () => scripted([text('I would look at everything.')]), /named no requirements/],
  ['a failed reply', () => ({
    complete: async () => ({ role: 'assistant', content: [], stopReason: 'error', errorMessage: 'overloaded', usage: {} }),
  }), /overloaded/],
  ['a timeout', () => ({
    timeoutMs: 20,
    complete: (context, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  }), /timed out after 20 ms/],
]) {
  test(`a second look that ends with ${name} lets the passing build finish`, async t => {
    const repo = setup(t);
    const warnings = [];
    const script = scripted([fix('+'), text('Done.'), text(PASS)]);
    const result = await build(repo, script.complete, {
      secondLook: { model: 'mock/other', ...makeLook() }, onWarning: warning => warnings.push(warning),
    });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(result.reviewed, true);
    assert.equal(result.second_look.status, 'failed');
    assert.match(result.second_look.error, expected);
    assert.ok(warnings.some(warning => /^Second look failed/.test(warning)), warnings.join('\n'));
    assert.equal(events(repo).filter(event => event.type === 'second_look').length, 1);
    assert.ok(!script.contexts.some(context => userTexts(context).some(content => content.includes('[modulator second-look]'))));
  });
}

test('a second look that reaches the spending limit is charged but not delivered', async t => {
  const look = scripted([text(REQUIREMENTS)], 0.05);
  const spend = { usd: 0, limit: 0.06 };
  const script = scripted([fix('+'), text('Done.'), text(PASS)]);
  const result = await build(setup(t), script.complete, { secondLook: lookAt(look), spend });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.second_look.status, 'skipped');
  assert.match(result.second_look.reason, /spending limit of \$0\.06/);
  assert.equal(result.second_look.cost_usd, 0.05);
  assert.equal(Math.round(spend.usd * 100), 8);
});

test('the second look is skipped outside active mode and without a turn to act on it', async t => {
  const off = scripted([fix('+'), text('Done.')]);
  const offResult = await build(setup(t), off.complete, { mode: 'off', secondLook: lookAt(scripted([])) });
  assert.equal(offResult.outcome, 'finished', offResult.reason);
  assert.equal(offResult.second_look.status, 'skipped');
  assert.match(offResult.second_look.reason, /off mode/);

  const short = scripted([fix('+'), text('Done.'), text(PASS)]);
  const shortResult = await build(setup(t), short.complete, { maxTurns: 3, secondLook: lookAt(scripted([])) });
  assert.equal(shortResult.outcome, 'finished', shortResult.reason);
  assert.match(shortResult.second_look.reason, /turn limit/);
});

test('a second look is skipped after the last available review', async t => {
  const look = scripted([text(REQUIREMENTS)]);
  const script = scripted([
    fix('*'), text('Done.'), text(REJECT),
    fix('/'), text('Fixed.'), text(REJECT),
    fix('+'), text('Fixed again.'), text(PASS),
  ]);
  const result = await build(setup(t), script.complete, { secondLook: lookAt(look) });
  assert.equal(look.contexts.length, 0);
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.match(result.second_look.reason, /review limit/);
});

test('a continued session does not ask for a second look again', async t => {
  const repo = setup(t);
  const first = scripted([fix('+'), text('Done.'), text(PASS), bash('node -e "1"'), bash('node -e "2"')]);
  const stopped = await build(repo, first.complete, { maxTurns: 4, secondLook: lookAt(scripted([text(REQUIREMENTS)])) });
  assert.equal(stopped.outcome, 'turn-limit');
  assert.equal(stopped.second_look.status, 'delivered');

  const saved = readSession(join(repo.outer, 'run', 'session.json'), ['bash']);
  const look = scripted([]);
  const next = scripted([text('Done.'), text(PASS)]);
  const result = await build(repo, next.complete, { saved, runDir: join(repo.outer, 'run-2'), secondLook: lookAt(look) });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(look.contexts.length, 0);
  assert.equal(result.second_look.status, 'skipped');
  assert.match(result.second_look.reason, /already had a second look/);
});

test('a clean second look survives follow-ups only while the same task and accepted finish are retained', async t => {
  const repo = setup(t);
  const look = scripted([text({ requirements: [] })]);
  const first = scripted([fix('+'), text('Done.'), text(PASS)]);
  const result = await build(repo, first.complete, { secondLook: lookAt(look) });
  assert.equal(result.second_look.status, 'abstained');

  const snapshot = run => JSON.parse(readFileSync(join(repo.outer, run, 'session.json'), 'utf8'));
  const original = snapshot('run');
  const followUp = { role: 'user', content: 'Did you verify the change?' };
  async function resume(run, session, steps, expectedLooks) {
    const file = join(repo.outer, 'follow-up.json');
    writeFileSync(file, JSON.stringify(session));
    const saved = readSession(file, ['bash']);
    const script = scripted(steps);
    const nextLook = scripted([text({ requirements: [] })]);
    const next = await build(repo, script.complete, {
      saved, runDir: join(repo.outer, run), secondLook: lookAt(nextLook),
    });
    assert.equal(next.outcome, 'finished', next.reason);
    assert.equal(next.reviewed, true);
    assert.equal(script.steps.length, 0, run);
    assert.equal(nextLook.contexts.length, expectedLooks, run);
    assert.equal(next.second_look.status, expectedLooks ? 'abstained' : 'skipped', run);
  }

  original.messages.push(followUp);
  await resume('unchanged', original, [text('Yes.')], 0);
  await resume('new-task', { ...original, task: 'Check integer addition.' }, [text('Done.')], 1);
  const unrelated = original.events.map(event => ({ ...event, session_id: 'different-run' }));
  await resume('other-history', { ...original, events: unrelated }, [text('Done.')], 1);
  await resume('rewound', { ...original, messages: original.messages.slice(0, -2) }, [text('Done.'), text(PASS)], 1);

  const next = snapshot('unchanged');
  next.messages.push(followUp);
  await resume('new-change', next, [bash('echo "// verified" >> add.mjs'), text('Done.'), text(PASS)], 0);
});

test('the second-look helpers pick sections, parse replies and build a frozen diff', t => {
  assert.deepEqual(specSections(SPEC), ['1.1 Inputs', '1.2 Errors', '1.3 Output']);
  assert.deepEqual(specSections('## A\n## B'), ['A', 'B']);
  assert.equal(buildSecondLookPrompt({ task: SPEC, diff: '' }), null);
  assert.equal(buildSecondLookPrompt({ task: 'x', diff: 'y'.repeat(600_000) }), null);
  assert.equal(buildSecondLookPrompt({ task: '## A\n## B\nDo it.', diff: '+x' }).mode, 'requirements');

  const reply = value => ({ role: 'assistant', stopReason: 'stop', content: [text(value)] });
  assert.equal(parseSecondLookPicks(reply(SECTIONS), 'requirements'), null);
  assert.equal(parseSecondLookPicks({ ...reply(SECTIONS), stopReason: 'length' }, 'sections'), null);
  const many = { requirements: Array.from({ length: 5 }, (_, i) => ({ requirement: `R${i}`, why: 'w' })).concat([{ requirement: ' ' }]) };
  assert.deepEqual(parseSecondLookPicks(reply(many), 'requirements').map(pick => pick.requirement), ['R0', 'R1', 'R2']);
  const message = formatSecondLookMessage({ mode: 'sections', model: 'm/x', picks: SECTIONS.sections });
  assert.match(message, /Leave code that already follows the specification as it is/);

  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  writeFileSync(join(repo.cwd, 'new file.mjs'), 'export const fresh = true;\n');
  const diff = changeSnapshot(repo.cwd);
  assert.match(diff, /\+export const add = \(a, b\) => a \+ b;/);
  assert.throws(() => changeSnapshot(repo.cwd, { maxChars: diff.length - 1 }), /size limit/);
  assert.throws(() => changeSnapshot(repo.cwd, { deadline: 0 }), /time limit/);
  assert.match(diff, /\+export const fresh = true;/);
  assert.equal(git(repo.cwd, 'diff', '--cached', '--name-only'), '', 'the index is unchanged');
  assert.equal(git(repo.cwd, 'ls-files', '--others', '--exclude-standard'), 'new file.mjs');
});

test('second-look thinking is capped at high', () => {
  assert.equal(capThinkingLevel('max', 'high'), 'high');
  assert.equal(capThinkingLevel('xhigh', 'high'), 'high');
  assert.equal(capThinkingLevel('medium', 'high'), 'medium');
  assert.equal(capThinkingLevel('xhigh', null), 'xhigh');
});

async function runCli(cwd, state, argv, openModel) {
  const previous = { cwd: process.cwd(), state: process.env.MODULATOR_STATE_DIR, write: process.stderr.write };
  const stderr = [];
  process.chdir(cwd);
  process.stderr.write = chunk => { stderr.push(String(chunk)); return true; };
  try {
    process.env.MODULATOR_STATE_DIR = state;
    return { code: await main(argv, { openModel }), stderr: stderr.join('') };
  } finally {
    process.stderr.write = previous.write;
    process.chdir(previous.cwd);
    if (previous.state === undefined) delete process.env.MODULATOR_STATE_DIR;
    else process.env.MODULATOR_STATE_DIR = previous.state;
  }
}

test('the CLI opens the second-look model with capped thinking and reports its cost', async t => {
  const { outer, cwd } = setup(t);
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, 'Make add() add.\n');
  const state = join(outer, 'state');
  const builder = scripted([fix('+'), text('Done.'), text(PASS), text('Nothing to change.')]);
  const look = scripted([text(REQUIREMENTS)], 0.02);
  const opened = [];
  const openModel = async (reference, root, options) => {
    opened.push([reference, options]);
    return reference === 'mock/other:xhigh'
      ? { label: 'mock/other', thinking: 'high', priced: true, complete: look.complete }
      : { label: 'mock/workhorse', priced: true, complete: builder.complete };
  };
  const { code, stderr } = await runCli(cwd, state, ['build', spec, '--second-look', 'mock/other:xhigh'], openModel);
  assert.equal(code, 0, stderr);
  assert.deepEqual(opened, [[undefined, { workload: 'build' }], ['mock/other:xhigh', { thinkingCap: 'high', workload: 'second_look' }]]);
  assert.doesNotMatch(stderr, /uses the build model/);
  const [run] = readdirSync(join(state, 'runs'));
  const result = JSON.parse(readFileSync(join(state, 'runs', run, 'result.json'), 'utf8'));
  assert.equal(result.outcome, 'finished');
  assert.equal(result.second_look.status, 'delivered');
  assert.equal(result.second_look.thinking, 'high');
  assert.equal(Math.round(result.cost_usd * 100), 6, 'cost_usd includes the second look');
});

test('the CLI warns when the second look uses the build model and refuses it for reviews', async t => {
  const { outer, cwd } = setup(t);
  const spec = join(outer, 'spec.md');
  writeFileSync(spec, 'Make add() add.\n');
  const state = join(outer, 'state');
  await assert.rejects(runCli(cwd, state, ['review', 'main..main', '--second-look', 'mock/other']), /--second-look applies to build and continue/);
  await assert.rejects(runCli(cwd, state, ['build', spec, '--second-look', ' ']), /--second-look needs a model/);
  const builder = scripted([fix('+'), text('Done.'), text(PASS), text(REQUIREMENTS), text('Nothing to change.')]);
  const openModel = async () => ({ label: 'mock/workhorse', priced: true, complete: builder.complete });
  const { code, stderr } = await runCli(cwd, state, ['build', spec, '--second-look', 'mock/workhorse'], openModel);
  assert.equal(code, 0, stderr);
  assert.match(stderr, /--second-look uses the build model \(mock\/workhorse\)/);
  assert.equal(builder.steps.length, 0);
});

test('a second look that abstains with an empty array lets a clean build finish without reopening or warning', async t => {
  const repo = setup(t);
  const warnings = [];
  const look = scripted([text({ requirements: [] })], 0.01);
  const script = scripted([fix('+'), text('Done.'), text(PASS)]);
  const result = await build(repo, script.complete, {
    secondLook: lookAt(look), onWarning: warning => warnings.push(warning),
  });
  assert.equal(result.outcome, 'finished', result.reason);
  assert.equal(result.reviewed, true);
  assert.equal(script.steps.length, 0);
  assert.equal(result.second_look.status, 'abstained');
  assert.deepEqual(result.second_look.picks, []);
  assert.equal(warnings.length, 0);
  assert.deepEqual(parseSecondLookPicks({ role: 'assistant', stopReason: 'stop', content: [text({ sections: [] })] }, 'sections'), []);
  assert.equal(parseSecondLookPicks({ role: 'assistant', stopReason: 'stop', content: [text({ sections: [{ title: '' }] })] }, 'sections'), null);
});

test('extractInterfaceCone includes untouched callers and imported helpers in the second-look prompt', async t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'math.mjs'), 'export function scale(n) {\n  return n * 100;\n}\n');
  writeFileSync(join(repo.cwd, 'caller.mjs'), "import { add } from './add.mjs';\nexport function runTotal(a, b) {\n  return add(a, b) + 1;\n}\n");
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'add caller and helper');
  writeFileSync(join(repo.cwd, 'add.mjs'), "import { scale } from './math.mjs';\nexport const add = (a, b) => scale(a + b);\n");

  const diff = changeSnapshot(repo.cwd);
  const cone = extractInterfaceCone(repo.cwd, diff);
  assert.match(cone, /Untouched workspace caller\/consumer: caller\.mjs/);
  assert.match(cone, /return add\(a, b\) \+ 1;/);
  assert.match(cone, /Untouched imported dependency: math\.mjs/);
  assert.match(cone, /export function scale\(n\)/);

  const built = buildSecondLookPrompt({ task: SPEC, diff, interfaceCone: cone });
  assert.match(built.prompt, /<interface_cone>/);
  assert.match(built.prompt, /caller\.mjs/);
  assert.match(built.prompt, /abstain with \{"sections":\[\]\}/);
});

test('extractInterfaceCone uses locality fallback when >400 files hide a single changed producer and its sibling caller', async t => {
  const repo = setup(t);
  mkdirSync(join(repo.cwd, 'aaa'), { recursive: true });
  for (let i = 0; i < 405; i += 1) {
    writeFileSync(join(repo.cwd, `aaa/filler_${String(i).padStart(3, '0')}.mjs`), `export const f${i} = ${i};\n`);
  }
  mkdirSync(join(repo.cwd, 'zzz/billing'), { recursive: true });
  writeFileSync(join(repo.cwd, 'zzz/billing/price.mjs'), 'export function calcPrice(n) { return n * 10; }\n');
  writeFileSync(
    join(repo.cwd, 'zzz/billing/invoice.mjs'),
    "import { calcPrice } from './price.mjs';\nexport function makeInvoice(n) { return calcPrice(n) + 5; }\n",
  );
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'add large repo with deep billing dir');

  writeFileSync(join(repo.cwd, 'zzz/billing/price.mjs'), 'export function calcPrice(n, tax = 0) { return n * 10 + tax; }\n');
  const diff = changeSnapshot(repo.cwd);
  const cone = extractInterfaceCone(repo.cwd, diff);
  assert.match(cone, /Untouched workspace caller\/consumer: zzz\/billing\/invoice\.mjs/);
  assert.match(cone, /calcPrice\(n\) \+ 5/);
});

test('extractInterfaceCone rotates call sites across multiple changed producers when preview fills 55 lines', async t => {
  const repo = setup(t);
  writeFileSync(join(repo.cwd, 'hub.mjs'), 'export function formatMoney(n) { return String(n); }\n');
  writeFileSync(join(repo.cwd, 'worker.mjs'), 'export function settleOrder(id) { return { id }; }\n');
  // Many callers of hub.mjs sorted before z_consumer.mjs would crowd out worker.mjs callers
  for (let i = 0; i < 12; i += 1) {
    const pad = String(i).padStart(2, '0');
    writeFileSync(
      join(repo.cwd, `a_hub_user_${pad}.mjs`),
      `import { formatMoney } from './hub.mjs';\nexport const h${pad} = (x) => {\n  const a = formatMoney(x);\n  return a;\n};\n`,
    );
  }
  writeFileSync(
    join(repo.cwd, 'z_worker_user.mjs'),
    "import { settleOrder } from './worker.mjs';\nexport function runSettle(id) {\n  const res = settleOrder(id);\n  return res.id;\n}\n",
  );
  git(repo.cwd, 'add', '.');
  git(repo.cwd, 'commit', '-qm', 'add crowded hub and worker');

  writeFileSync(join(repo.cwd, 'hub.mjs'), 'export function formatMoney(n, c = "USD") { return c + n; }\n');
  writeFileSync(join(repo.cwd, 'worker.mjs'), 'export function settleOrder(id, mode) { return { id, mode }; }\n');
  const diff = changeSnapshot(repo.cwd);
  const cone = extractInterfaceCone(repo.cwd, diff);
  assert.ok(cone.split('\n').length <= 55);
  assert.match(cone, /z_worker_user\.mjs/);
  assert.match(cone, /settleOrder\(id\)/);
});
