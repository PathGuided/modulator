// The `files_edited` and `command_passed_for_head` pair, in the Pi adapter with the pack from packs/README.md.
// Run one case: node --test --test-name-pattern='<name>' test/file-checks.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { computePackDigest, validateRulePack } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { replayTrace } from '../src/replay/index.mjs';

const README = readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8');
const EXAMPLE = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(README)[1]);
const RULE = EXAMPLE.rules[0];
const registry = createDefaultRegistry();

function packWith({ when = {}, expect = {} } = {}) {
  const pack = structuredClone(EXAMPLE);
  const [rule] = pack.rules;
  Object.assign(rule.when.params, when);
  Object.assign(rule.expect.params, expect);
  pack.digest = computePackDigest(pack);
  return pack;
}

async function startSession(t, { params, files = {}, review = false } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'file-checks-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const write = (path, text) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  mkdirSync(cwd);
  for (const [path, text] of Object.entries({ 'src/app.js': '1\n', 'notes.txt': '', ...files })) write(path, text);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');

  const pack = packWith(params);
  const reviews = [];
  const adapter = createPiAdapter({
    cwd, scratchDir: join(outer, 'scratch'), registry,
    reviewRunner: async () => { reviews.push('pass'); return { verdict: 'pass', findings: [] }; },
  });
  // The universal pack asks for the self-review. The other cases run faster without it.
  const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
  const engine = createEngine({
    packs: [...(review ? [universal] : []), pack], approvedTeamDigests: [pack.digest], registry, capabilities: adapter.getCapabilities(), mode: 'active',
  });
  const controller = createPiHookController({
    adapter, engine, cwd, role: 'build', mode: 'active', observeTypeScript: false, observeElixir: false,
    fileRules: fileCheckRules(pack.rules.map(rule => ({ rule }))),
  });
  await controller.onSessionStart({ session_id: 'files', role: 'build' });
  let id = 0;
  const call = async (toolName, input, { change, exitCode = 0, text = '', ...result } = {}) => {
    await controller.onTurnStart();
    const event = { toolName, toolCallId: `c${++id}`, input };
    await controller.onToolCall(event);
    change?.();
    await controller.onToolResult({ ...event, content: [{ type: 'text', text }], details: { exitCode }, isError: exitCode !== 0, ...result });
  };
  return {
    cwd, controller, engine, reviews, write, git, pack, capabilities: adapter.getCapabilities(),
    edit: (path, text) => call('edit', { path, edits: [] }, { change: () => write(path, text) }),
    bash: (command, result) => call('bash', { command }, result),
    finish: () => controller.onFinishAttempt({ finish_kind: 'completion_tool' }),
    isOpen: () => engine.getOpenObligations('files').some(o => o.rule_id === RULE.id),
    statuses: () => engine.getRecords().filter(r => r.opportunity.rule_id === RULE.id).map(r => r.response.status),
  };
}

test('the documented pack holds a finish until the command passes on the current files', async t => {
  const result = validateRulePack(packWith(), { registry, requireDetectorImpl: true });
  assert.deepEqual(result.errors, []);
  const s = await startSession(t);
  await s.edit('notes.txt', 'unrelated');
  assert.equal(s.isOpen(), false);

  await s.edit('src/app.js', '2\n');
  await s.bash('npm test', { exitCode: 1 });
  const refused = await s.finish();
  assert.equal(refused.refused, true);
  assert.deepEqual(refused.ruleIds, [RULE.id]);

  await s.bash('npm test');
  await s.edit('notes.txt', 'still unrelated');
  s.git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qam', 'work');
  await s.bash('git status');
  assert.equal(s.isOpen(), false, 'neither another file nor a commit reopens the check');
  assert.equal((await s.finish()).accepted, true);

  // The recorded events hold everything that the decisions need.
  const replayed = replayTrace({
    events: s.controller.getEmittedEvents(),
    engine: createEngine({ packs: [s.pack], approvedTeamDigests: [s.pack.digest], registry, capabilities: s.capabilities, mode: 'active' }),
  });
  const decisions = records => records.filter(r => r.opportunity.rule_id === RULE.id)
    .map(r => [r.opportunity.event_type, r.response.status, r.response.cleared_finish_gate]);
  assert.deepEqual(decisions(replayed.records), decisions(s.engine.getRecords()));
});

test('any change of a matching file after the check reopens it, and undoing the change closes it', async t => {
  const s = await startSession(t, { files: { 'src/old.js': 'old\n' } });
  const changes = {
    'a shell command': [() => s.write('src/app.js', '3\n'), () => s.write('src/app.js', '1\n')],
    'a new file': [() => s.write('src/new.js', ''), () => rmSync(join(s.cwd, 'src/new.js'))],
    'a deletion': [() => rmSync(join(s.cwd, 'src/old.js')), () => s.write('src/old.js', 'old\n')],
    'a rename': [
      () => renameSync(join(s.cwd, 'src/old.js'), join(s.cwd, 'src/moved.js')),
      () => renameSync(join(s.cwd, 'src/moved.js'), join(s.cwd, 'src/old.js')),
    ],
  };
  for (const [name, [change, undo]] of Object.entries(changes)) {
    await s.bash('./change', { change });
    assert.equal(s.isOpen(), true, name);
    await s.bash('npm test');
    assert.equal(s.isOpen(), false, name);
    await s.bash('./undo', { change: undo });
    assert.equal(s.isOpen(), false, `undoing ${name}`);
  }
  // Changed by a program that was still running after the last command.
  s.write('src/app.js', '4\n');
  assert.deepEqual((await s.finish()).ruleIds, [RULE.id]);
});

test('only a run that proves the command passed on these files closes the check', async t => {
  const s = await startSession(t, {
    params: { expect: { command_patterns: ['npm test*'], exclude_command_patterns: ['* --list*'] } },
  });
  let content = 1;
  const reopen = () => s.edit('src/app.js', `${++content} changed\n`);
  await reopen();
  for (const [command, result] of [
    ['npm test', { exitCode: 1 }],
    ['npm test', { exitCode: null, isError: true }],
    ['npm test', { timedOut: true }],
    ['npm test', { cancelled: true }],
    ['npm test', { change: () => s.write('src/app.js', `${++content} during the run\n`) }],
    ['npm run lint'],
    ['npm test -- --list'],
    ['npm test -- --help'],
    ['npm test -- $OPTIONS'],
    ['npm test || true'],
    ['npm test; echo done'],
    ['npm test | tail -5'],
    ['npm test &'],
    ['(npm test)'],
    ['echo "$(npm test)"'],
    ['echo npm test'],
    ['cd .. && npm test'],
  ]) {
    await s.bash(command, result);
    assert.equal(s.isOpen(), true, `${command} ${JSON.stringify(result ?? {})}`);
  }
  for (const command of [
    'npm test', 'npm test 2>&1', 'CI=1 timeout 60 npm test -- --bail', 'env CI=1 npm test', 'cd src && npm test',
    'npm ci && npm test && git status', 'set -o pipefail; npm test | tail -5',
  ]) {
    await reopen();
    await s.bash(command);
    assert.equal(s.isOpen(), false, command);
  }
  await s.bash('npm test', { exitCode: 1 });
  assert.equal(s.isOpen(), true, 'a failed rerun on the same files takes the pass back');
});

test('a monorepo rule accepts the command only in its own folder', async t => {
  const s = await startSession(t, {
    files: { 'api/a.js': '', 'web/w.js': '' },
    params: { when: { globs: ['api/**'] }, expect: { directory: 'api/' } },
  });
  await s.edit('web/w.js', '1');
  assert.equal(s.isOpen(), false);
  await s.edit('api/a.js', '1');
  for (const command of ['npm test', 'cd web && npm test', 'cd api && cd .. && npm test', 'cd api && cd "$X" && npm test']) {
    await s.bash(command);
    assert.equal(s.isOpen(), true, command);
  }
  await s.bash('cd api && npm test');
  assert.equal(s.isOpen(), false);
});

test('a check that cannot run here neither holds the finish nor skips the self-review', async t => {
  const missing = { expect: { command_patterns: ['no-such-tool-here check'] } };
  const cases = [
    ['not installed', missing, null, /no installed command for this check \(no-such-tool-here\)/],
    ['not found', {}, s => s.bash('npm test', { exitCode: 127 }), /`npm test` could not start/],
    ['too large', {}, null, /more than 16 MiB/, { 'src/big.js': '\0'.repeat(17 * 1024 * 1024) }],
  ];
  for (const [name, params, attempt, reason, files] of cases) {
    const s = await startSession(t, { params, files, review: true });
    await s.edit('src/app.js', '2\n');
    await attempt?.(s);
    assert.equal((await s.finish()).accepted, true, name);
    assert.deepEqual(s.reviews, ['pass'], name);
    assert.match(s.controller.getState().untrackedStacks[RULE.id], reason);
    assert.ok(s.statuses().every(status => status === 'unknown'), `${name} is never recorded as passed`);
  }
  // The command works after all, for example once its dependencies are installed.
  const s = await startSession(t);
  await s.edit('src/app.js', '2\n');
  await s.bash('npm test', { exitCode: 127 });
  await s.bash('npm test', { exitCode: 1 });
  assert.equal((await s.finish()).refused, true);
});

test('without file evidence the result is unknown, never a pass', () => {
  const [trigger, expected] = ['files_edited', 'command_passed_for_head'].map(name => registry.getDetector(name));
  const event = (observations, extra) => ({ type: 'tool_result', tool: 'bash', command: 'npm test', exit_code: 0, is_error: false, observations, ...extra });
  for (const observations of [undefined, {}, { facts: { files_000000000000_input_digest: 'sha256:other' } }]) {
    assert.deepEqual(expected.run(event(observations), { rule: RULE }), { matched: false, unknown: true });
  }
  // An event stream recorded before this rule existed still shows native edits.
  const edited = path => trigger.run(event({}, { tool: 'edit', path }), { rule: RULE }, RULE.when.params);
  assert.equal(edited('src/app.js').matched, true);
  assert.equal(edited('src/notes.md').matched, false);
});

test('validation explains a glob, command or pairing that can never work', () => {
  const problems = (pack) => validateRulePack(pack, { registry, requireDetectorImpl: true, verifyDigest: false }).errors.join('\n');
  for (const [glob, message] of [
    ['/src/**', /relative to the repository root/], ['./src/**', /relative to the repository root/],
    ['../other/**', /relative to the repository root/], ['src/**/*.{js,ts}', /list each alternative/], ['src/', /end the glob with "\/\*\*"/],
  ]) assert.match(problems(packWith({ when: { globs: [glob] } })), message, glob);
  for (const [pattern, message] of [
    ['*', /name a command/], ['cd api && npm test', /leave out "cd"/], ['timeout 60 npm test', /leave out "timeout"/],
    ['CI=1 npm test', /leave out "CI=1"/], ['npm test | tail', /without pipes/],
  ]) assert.match(problems(packWith({ expect: { command_patterns: [pattern] } })), message, pattern);
  assert.match(problems(packWith({ expect: { directory: '../api' } })), /name one folder/);

  const unpaired = packWith();
  unpaired.rules[0].when = { event: 'tool_result', role: 'build', tool: 'edit', detector: 'edit_applied' };
  assert.match(problems(unpaired), /needs "files_edited" as when\.detector/);
});
