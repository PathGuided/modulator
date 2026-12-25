// node --test test/git-guidance.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { createStubAdapter, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const registry = createDefaultRegistry();
const status = { tool: 'bash', command: 'git status --short', exit_code: 0, is_error: false, output_excerpt: ' M README.md' };

test('a short status recognizes tracked and untracked changes without interpreting other command output', () => {
  const matches = fields => registry.getDetector('git_status_changes').run({ ...status, ...fields }).matched;
  assert.ok(matches({ command: 'git status -sb', output_excerpt: '## main\n?? notes.txt' }));
  assert.ok(matches({ command: 'git status --porcelain=v1', output_excerpt: 'R  old -> new' }));
  assert.ok(matches({}));
  for (const fields of [
    { output_excerpt: '' }, { output_excerpt: '## main...origin/main\n!! cache' },
    { command: 'git status --short && cat notes' }, { command: 'git diff' }, { command: 'git status' },
    { tool: 'read' }, { exit_code: 1 }, { is_error: true }, { timed_out: true }, { cancelled: true },
  ]) assert.equal(matches(fields), false);
});

test('the explicit Git pack gives one reminder without echoing paths or blocking a build', () => {
  const loaded = loadBundledPacks({ registry, stacks: ['git'], includeUniversal: false });
  assert.ok(loaded.ok, loaded.errors.join('\n'));
  const adapter = createStubAdapter();
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: loaded.packs.map(p => p.pack) });
  const base = { schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'review', role: 'build', phase: 'build', model: 'local' };
  engine.evaluate({ ...base, type: 'start', turn: 0, seq: 0 });
  function result(turn) {
    const event = { ...base, ...status, type: 'tool_result', turn, seq: turn, call_id: String(turn) };
    const decision = engine.evaluate(event);
    const delivered = adapter.applyDecision(decision, event);
    if (delivered.length) engine.reportDelivery(delivered);
    return decision.actions;
  }
  const first = result(1);
  assert.equal(first.length, 1);
  assert.equal(first[0].action_type, 'tell');
  assert.doesNotMatch(first[0].message, /README/);
  assert.deepEqual(result(2), []);
  assert.deepEqual(engine.getOpenObligations('review'), []);
});

test('unmerged status takes precedence over mixed work and an ordinary dirty status', () => {
  const detector = registry.getDetector('git_status_changes');
  const kinds = (output_excerpt, fields) => ['unmerged', 'mixed', 'dirty'].filter(kind =>
    detector.run({ ...status, output_excerpt, ...fields }, {}, { kind }).matched);
  for (const xy of ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']) {
    assert.deepEqual(kinds(`MM pending\n${xy} conflict\n?? unknown\n`), ['unmerged']);
  }
  assert.deepEqual(kinds('## branch\r\nA  draft\r\n?? note\r\n'), ['mixed']);
  assert.deepEqual(kinds('MM same-file'), ['mixed']);
  // Rows for a submodule with modified (m) or untracked (?) files.
  assert.deepEqual(kinds(' m vendor/lib\nUU conflict'), ['unmerged']);
  assert.deepEqual(kinds(' ? vendor/lib\nA  draft'), ['mixed']);
  assert.deepEqual(kinds(' m vendor/lib'), ['dirty']);
  assert.deepEqual(kinds(' M UU looks-like-a-conflict\n?? staged'), ['dirty']);
  const hash = '9'.repeat(40);
  const v2 = { command: 'git status --porcelain=v2' };
  assert.deepEqual(kinds(`1 A. N... 000000 100644 100644 ${hash} ${hash} owned\n? new`, v2), ['mixed']);
  assert.deepEqual(kinds(`u UU N... 100644 100644 100644 100644 ${hash} ${hash} ${hash} path`, v2), ['unmerged']);
  for (const fields of [
    { ...v2, output_excerpt: 'u UU N... missing fields' }, { ...v2, output_excerpt: 'UU v1' },
    { output_excerpt: 'U  invalid' }, { output_excerpt: 'debug\nUU path' },
    { command: 'git status -s | cat' }, { command: 'git status -s\ncat output' },
    { command: 'echo git status -s' }, { output_excerpt: '!! UU ignored' },
    { truncated: true }, { redacted: true }, { observations: { facts: { command_unreadable: true } } },
  ]) assert.deepEqual(kinds('UU path', fields), [], JSON.stringify(fields));
});

test('only a removal preview can trigger the cleanup reminder', () => {
  const preview = { ...status, command: 'git clean -ndx', output_excerpt: 'Would remove build/cache' };
  const check = fields => registry.getDetector('git_clean_preview').run({ ...preview, ...fields }).matched;
  assert.ok(check({}));
  assert.ok(check({ command: 'git clean --dry-run -d' }));
  for (const fields of [
    { command: 'git clean -fd' }, { command: 'git clean -n && git clean -f' },
    { command: 'git clean -in' }, { command: 'echo Would remove build/cache' },
    { output_excerpt: '' }, { output_excerpt: 'Would skip repository nested' },
    { output_excerpt: 'warning: Would remove build/cache' }, { cancelled: true }, { exit_code: 1 },
  ]) assert.equal(check(fields), false, JSON.stringify(fields));
});

const rejection = {
  command: 'git push -u origin topic', is_error: true, exit_code: 1,
  output_excerpt: 'To example\n ! [rejected]        topic -> topic (fetch first)\nerror: failed to push some refs',
};

test('rejected push requires a failed direct push and a ref status reporting remote divergence', () => {
  const check = fields => registry.getDetector('git_push_rejected').run({ ...status, ...rejection, ...fields }).matched;
  assert.ok(check({}));
  assert.ok(check({ command: 'git push', exit_code: null, output_excerpt: ' ! [rejected] HEAD -> topic (non-fast-forward)' }));
  assert.ok(check({ command: 'git push --porcelain', output_excerpt: '!\trefs/heads/x:refs/heads/x\t[rejected] (fetch first)' }));
  for (const fields of [
    { exit_code: 0 }, { exit_code: null, is_error: false }, { timed_out: true }, { cancelled: true },
    { command: 'git push --dry-run' }, { command: 'git push && cat log' },
    { command: 'git push --help' }, { command: 'git pull' }, { command: 'cat error' },
    { tool: 'read' }, { output_excerpt: 'fatal: Authentication failed' },
    { output_excerpt: 'remote: ! [rejected] topic -> topic (fetch first)' },
    { output_excerpt: ' ! [remote rejected] topic -> topic (non-fast-forward)' },
    { output_excerpt: ' ! [rejected] topic -> topic (stale info)' },
    { output_excerpt: 'hint: non-fast-forward' },
  ]) assert.equal(check(fields), false, JSON.stringify(fields));
});

test('a broad add needs recent evidence of an uncommitted path present at build start', () => {
  const snapshot = (paths, branch = 'main') => ({ git: { dirty: paths.length > 0, branch, changed_files: paths } });
  const start = { type: 'start', role: 'build', observations: snapshot(['earlier']) };
  const recent = { type: 'tool_result', role: 'build', tool: 'edit', observations: snapshot(['earlier', 'edited']) };
  const check = (history, fields) => registry.getDetector('git_stage_review').run(
    { ...status, command: 'git add --all', output_excerpt: '', ...fields }, { history },
  ).matched;
  assert.ok(check([start, recent]));
  assert.ok(check([start, { ...recent, tool: 'bash', command: 'git diff --cached' }]));
  for (const history of [
    [], [recent], [{ ...start, observations: snapshot([]) }, recent],
    [start, { ...recent, observations: snapshot(['edited']) }],
    [start, { ...recent, observations: snapshot(['earlier'], 'other') }],
    [start, { ...recent, tool: 'bash', command: 'git stash' }],
    [start, ...Array(24).fill(recent)],
  ]) assert.equal(check(history), false);
  assert.equal(check([start], { observations: snapshot([]) }), false);
  for (const fields of [
    { command: 'git add -A -- src' }, { command: 'git add -n --all' }, { command: 'git add -p' },
    { command: 'git add -A && git commit' }, { exit_code: 1 }, { is_error: true },
  ]) assert.equal(check([start], fields), false);
});

test('Pi delivers each Git reminder after the relevant command and preserves push failure', async t => {
  const outer = mkdtempSync(join(tmpdir(), 'git-guidance-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(cwd);
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8' });
  git(['init', '-q']);
  const file = join(cwd, 'private-notes.txt');
  writeFileSync(file, 'earlier content\n');
  const loaded = loadBundledPacks({ registry, stacks: ['git'], includeUniversal: false });
  const adapter = createPiAdapter({ cwd, scratchDir: join(outer, 'scratch') });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: loaded.packs.map(p => p.pack) });
  const pi = createPiHookController({ cwd, role: 'build', adapter, engine, observeTypeScript: false, observeElixir: false });
  await pi.onSessionStart({ session_id: 'git-guidance' });
  let calls = 0;
  async function observe(command, failed = false) {
    await pi.onTurnStart();
    const event = { toolName: 'bash', toolCallId: String(++calls), input: { command } };
    assert.equal(await pi.onToolCall(event), undefined);
    // Only commands in this disposable checkout run. A rejected push uses a
    // recorded format, so the test needs neither a remote nor network access.
    const text = failed ? rejection.output_excerpt : git(command.split(' ').slice(1));
    const result = await pi.onToolResult({ ...event, content: [{ type: 'text', text }], isError: failed });
    if (!result) return undefined;
    assert.equal(result.isError, failed);
    assert.equal(result.content[0].text, text);
    assert.equal(result.content.length, 2);
    assert.doesNotMatch(result.content[1].text, /private-notes|topic/);
    return result.content[1].text;
  }
  assert.match(await observe('git status --short'), /uncommitted files/);
  assert.match(await observe('git add -A'), /repository-wide add/);
  writeFileSync(file, 'unstaged\n');
  assert.match(await observe('git status --porcelain'), /both staged and unstaged/);
  writeFileSync(join(cwd, 'temporary'), '');
  assert.match(await observe('git clean -nd'), /preview/);
  const hash = git(['hash-object', '-w', 'private-notes.txt']).trim();
  git(['update-index', '--index-info'], [1, 2, 3].map(n => `100644 ${hash} ${n}\tconflict\n`).join(''));
  assert.match(await observe('git status --porcelain=v2'), /unmerged paths/);
  assert.match(await observe(rejection.command, true), /rejected a ref/);
  assert.equal(await observe(rejection.command, true), undefined);
  assert.deepEqual(engine.getOpenObligations('git-guidance'), []);
});
