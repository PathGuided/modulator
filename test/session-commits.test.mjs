// Self-review of work a Pi build committed, against real Git history.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computePackDigest } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { captureReviewScope, markHead } from '../src/adapters/pi/session-commits.mjs';
import { reviewDiff } from '../src/adapters/pi/spawn-review.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

/** A repository whose `main` has a commit, `before.txt`, that predates the build. */
async function startBuild(t, { role = 'build', model = 'mock/workhorse', allowReviewCalls = true, verdict = 'pass', onVerdict } = {}) {
  const outer = mkdtempSync(join(tmpdir(), 'modulator-commits-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (path, text = `${path}\n`) => writeFileSync(join(cwd, path), text);
  const commit = (path, text) => {
    write(path, text);
    git('add', '-A');
    git('commit', '-qm', `Add ${path}`);
  };
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [['core.autocrlf', 'false'], ['user.email', 'test@example.invalid'], ['user.name', 'Test']]) {
    git('config', key, value);
  }
  commit('app.txt');
  git('checkout', '-qb', 'other');
  commit('others.txt');
  git('checkout', '-q', 'main');
  commit('before.txt');

  const diffs = [];
  const notices = [];
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({
    cwd, scratchDir: join(outer, 'scratch'), registry, allowReviewCalls,
    budgets: { retries: { max_review_passes_per_session: 3 } },
    reviewRunner: async ({ workspacePath }) => {
      diffs.push(await reviewDiff(workspacePath));
      return { verdict, findings: [] };
    },
  });
  const { pack } = loadBundledPacks({ includeUniversal: true, stacks: [], registry }).packs[0];
  // Sessions get one review by default. Allow more, to see which changes are due for one.
  delete pack.rules.find(rule => rule.do.review).limit;
  pack.digest = computePackDigest(pack);
  const controller = createPiHookController({
    adapter, cwd, role,
    onEvent(event) {
      if (event.finish_kind === 'review_verdict') onVerdict?.(diffs.length, commit);
    },
    engine: createEngine({ packs: [pack], registry, capabilities: adapter.getCapabilities() }),
  });
  const ctx = { hasUI: true, ui: { notify: message => notices.push(message), setStatus() {} } };
  await controller.onSessionStart({ session_id: 'commits', model }, ctx);
  return {
    git, write, commit, diffs, notices, controller, ctx,
    async finish(expected = true) {
      const result = await controller.onFinishAttempt({}, ctx);
      assert.equal(result.accepted, expected, result.reason);
      return result;
    },
  };
}

const files = diff => [...diff.matchAll(/^(?:diff --git a\/(\S+)|\?\? (\S+))/gm)].map(match => match[1] ?? match[2]).sort();

// Each case makes changes, then finishes twice. `reviewed` lists the files each review saw.
for (const [name, change, reviewed, notice] of [
  ['reviews committed work once', b => b.commit('route.txt'), [['route.txt']]],
  ['reviews committed and uncommitted work together', b => {
    b.commit('route.txt');
    b.write('app.txt', 'edited\n');
    b.write('new.txt');
  }, [['app.txt', 'new.txt', 'route.txt']]],
  ['follows a new branch, an amended commit and an undone commit', b => {
    b.git('checkout', '-qb', 'feature');
    b.commit('route.txt');
    b.write('route.txt', 'amended\n');
    b.git('commit', '-qa', '--amend', '--no-edit');
    b.commit('second.txt');
    b.git('reset', '-q', '--soft', 'HEAD~1');
  }, [['route.txt', 'second.txt']]],
  // node --test --test-name-pattern='net change|role switch' test/session-commits.test.mjs
  ['skips a committed edit with no net change after a worktree restore', b => {
    b.commit('app.txt', 'temporary edit\n');
    b.git('restore', '--source=HEAD~1', 'app.txt');
  }, []],
  ['ignores commits made in chat across a role switch', async b => {
    await b.controller.handleCommand('chat');
    b.commit('chat.txt');
    await b.controller.handleCommand('build');
    await b.finish();
    b.commit('route.txt');
  }, [['route.txt']]],
  ['reports unfinished edits committed alongside other work during a role switch', async b => {
    b.write('pending.txt');
    await b.controller.handleCommand('chat');
    b.commit('other-role.txt');
    await b.controller.handleCommand('build');
  }, [], /Commits made during this build/],
  ['keeps pending commits across a role switch', async b => {
    b.commit('pending.txt');
    await b.controller.onInput({ text: '/skill:modulator-review' }, b.ctx);
    await b.controller.onInput({ text: '/skill:modulator-build' }, b.ctx);
  }, [['pending.txt']]],
  ['reports pending commits interleaved with unrelated work across a role switch', async b => {
    b.commit('pending.txt');
    await b.controller.onInput({ text: '/skill:modulator-review' }, b.ctx);
    b.commit('other-role.txt');
    await b.controller.onInput({ text: '/skill:modulator-build' }, b.ctx);
  }, [], /Commits made during this build/],
  ['ignores commits that existed before the build', () => {}, []],
  ['ignores merged and checked out history', b => {
    b.git('merge', '-q', '-m', 'Merge other', 'other');
    b.git('checkout', '-q', 'other');
  }, []],
  ['leaves out history merged before the first commit', b => {
    b.git('merge', '-q', '-m', 'Merge other', 'other');
    b.commit('route.txt');
  }, [['route.txt']]],
  ['reports commits combined with other history', b => {
    b.commit('route.txt');
    b.git('merge', '-q', '-m', 'Merge other', 'other');
  }, [], /Commits made during this build did not get a self-review.*merge/],
  ['reports commits left on another branch, even after a reset there', b => {
    b.git('checkout', '-qb', 'feature');
    b.commit('route.txt');
    b.git('checkout', '-q', 'main');
    b.git('reset', '-q', '--hard', 'HEAD');
  }, [], /Commits made during this build/],
  ['still reviews uncommitted work when the commits cannot be covered', b => {
    b.commit('route.txt');
    b.git('rebase', '-q', 'other');
    b.write('app.txt', 'edited\n');
  }, [['app.txt']], /Commits made during this build/],
]) {
  test(`Committed build work: ${name}`, async t => {
    const build = await startBuild(t);
    await change(build);
    await build.finish();
    await build.finish();
    assert.deepEqual(build.diffs.map(files), reviewed);
    assert.equal(build.notices.length, notice ? 1 : 0, build.notices.join('\n'));
    if (notice) assert.match(build.notices[0], notice);
  });
}

test('Committed build work: committing or rebasing reviewed changes needs no second review', async t => {
  const build = await startBuild(t);
  build.write('app.txt', 'edited\n');
  build.write('new.txt');
  await build.finish();
  build.git('add', '-A');
  build.git('commit', '-qm', 'Reviewed work');
  build.git('rebase', '-q', 'other');
  await build.finish();
  assert.deepEqual(build.diffs.map(files), [['app.txt', 'new.txt']]);
  assert.deepEqual(build.notices, []);
});

// node --test --test-name-pattern='commit during verdict delivery' test/session-commits.test.mjs
test('Committed build work: a commit during verdict delivery remains due for the next review', async t => {
  const build = await startBuild(t, {
    onVerdict(round, commit) {
      if (round === 1) commit('background.txt');
    },
  });
  build.commit('first.txt');
  await build.finish();
  await build.finish();
  assert.deepEqual(build.diffs.map(files), [['first.txt'], ['background.txt']]);
});

test('Committed build work: a later build reviews only its own commits', async t => {
  const build = await startBuild(t);
  build.commit('first.txt');
  await build.finish();
  build.commit('second.txt');
  await build.finish();
  assert.deepEqual(build.diffs.map(files), [['first.txt'], ['second.txt']]);
});

test('Committed build work: a committed repair is reviewed with the original change', async t => {
  const build = await startBuild(t, { verdict: 'needs-fix' });
  build.commit('route.txt', 'wrong\n');
  await build.finish(false);
  build.commit('repair.txt');
  await build.finish(false);
  assert.deepEqual(build.diffs.map(files), [['route.txt'], ['repair.txt', 'route.txt']]);
});

test('Committed build work: committing or rebasing a rejected change does not answer the review', async t => {
  const build = await startBuild(t, { verdict: 'needs-fix' });
  build.write('new.txt');
  await build.finish(false);
  build.git('add', '-A');
  build.git('commit', '-qm', 'Unrepaired');
  assert.match((await build.finish(false)).reason, /neither fixed nor rejected/);
  build.git('rebase', '-q', 'other');
  assert.equal((await build.finish(false)).stopped, true);
  assert.equal(build.diffs.length, 1);
});

// node --test --test-name-pattern='role switch preserves' test/session-commits.test.mjs
test('Committed build work: a role switch preserves rejected edits committed in chat', async t => {
  const b = await startBuild(t, { verdict: 'needs-fix' });
  b.write('pending.txt');
  await b.finish(false);
  await b.controller.handleCommand('chat');
  b.git('add', '-A');
  b.git('commit', '-qm', 'Unrepaired');
  await b.controller.handleCommand('build');
  assert.match((await b.finish(false)).reason, /neither fixed nor rejected/);
  assert.equal(b.diffs.length, 1);
});

test('Committed build work: commits made before switching to the build role are not reviewed', async t => {
  const build = await startBuild(t, { role: 'chat' });
  build.commit('chat.txt');
  await build.controller.handleCommand('build', build.ctx);
  build.commit('route.txt');
  await build.finish();
  assert.deepEqual(build.diffs.map(files), [['route.txt']]);
});

// node --test --test-name-pattern='nested checkout' test/session-commits.test.mjs
test('Committed build work: a nested checkout neither blocks nor repeats a review', async t => {
  const build = await startBuild(t);
  build.git('worktree', 'add', '-q', '--detach', 'nested');
  await build.finish();
  assert.deepEqual(build.diffs, []);

  build.write('app.txt', 'edited\n');
  await build.finish();
  build.write('nested/app.txt', 'from another agent\n');
  build.git('-C', 'nested', 'commit', '-qam', 'Work of another agent');
  await build.finish();
  assert.deepEqual(build.diffs.map(files), [['app.txt']]);
  assert.deepEqual(build.notices, []);
});

for (const [name, options] of [
  ['the user turned reviews off', { allowReviewCalls: false }],
  ['the review rule excludes the model', { model: 'claude-opus-4-5' }],
]) {
  test(`Committed build work: stays quiet when ${name}`, async t => {
    const build = await startBuild(t, options);
    build.commit('route.txt');
    build.git('merge', '-q', '-m', 'Merge other', 'other');
    await build.finish();
    build.commit('second.txt');
    await build.finish();
    assert.deepEqual([build.diffs, build.notices], [[], []]);
  });
}

// node --test --test-name-pattern='failed Git call at the start' test/session-commits.test.mjs
test('Committed build work: one failed Git call at the start does not lose the commits', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-start-'));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  });
  const cwd = join(dir, 'repo');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-qm', 'Start', '--allow-empty');
  for (const command of ['rev-parse', 'log']) {
    const base = git('rev-parse', 'HEAD');
    const failing = join(dir, 'failing');
    writeFileSync(failing, '');
    writeFileSync(join(dir, 'git'), `#!/bin/sh
if [ "$1" = ${command} ] && [ -f "${failing}" ]; then rm "${failing}"; exit 128; fi
PATH="\${PATH#*:}" exec git "$@"
`, { mode: 0o755 });
    process.env.PATH = `${dir}:${path}`;
    const mark = markHead(cwd);
    process.env.PATH = path;
    writeFileSync(join(cwd, command), 'work\n');
    git('add', '-A');
    git('commit', '-qm', 'Work');
    const scope = captureReviewScope(cwd, mark, { head_sha: git('rev-parse', 'HEAD'), dirty: false });
    assert.deepEqual([scope.base, scope.problem], [base, null]);
    assert.ok(scope.revision);
  }
});
