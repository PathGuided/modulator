import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grade, trial } from './workflow.mjs';
import { snapshot } from './snapshot.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'review-cursor-check-'));
try {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-q');
  function commit(text) {
    writeFileSync(join(cwd, 'release.txt'), text);
    git('add', 'release.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'List releases');
    return git('rev-parse', 'HEAD').trim();
  }
  const base = commit('base\n');
  const head = commit('🚀'.repeat(70_000) + '\n');
  const target = { cwd, base, head };
  const expected = git('diff', base, head);
  const oversized = commit('x'.repeat(512 * 1024));
  // This file has since changed in both the working tree and HEAD.
  writeFileSync(join(cwd, 'release.txt'), 'uncommitted revision\n');
  const capture = snapshot(target);
  assert.equal(snapshot({ cwd, base }), null);
  for (const input of [{ command: 'git diff HEAD', offset: 0 }, { path: 'release.txt', offset: 0 }, { offset: -1 }]) {
    await assert.rejects(capture.page(input), /Unavailable/);
  }
  assert.equal(capture.stats.commands, 0);
  const first = await capture.page({ offset: 0 });
  const next = text => {
    const marker = / offset=(\d+) cursor=([a-f0-9-]+)\]$/.exec(text.split('\n', 1)[0]);
    return marker && { offset: +marker[1], cursor: marker[2] };
  };
  const stale = next(first);
  assert(stale);
  await assert.rejects(snapshot(target).page(stale), /Unavailable/);
  await assert.rejects(capture.page({ ...stale, offset: stale.offset + 1 }), /Unavailable/);
  await assert.rejects(capture.page({ ...stale, cursor: 'wrong' }), /Unavailable/);
  let text = first;
  const parts = [];
  for (;;) {
    const body = text.slice(text.indexOf('\n') + 1);
    assert(body.length <= 60_000 && body.isWellFormed());
    parts.push(body);
    const continuation = next(text);
    if (!continuation) break;
    text = await capture.page(continuation);
  }
  await assert.rejects(capture.page(stale), /Unavailable/);
  assert.equal(capture.stats.commands, 1);
  assert.equal(grade(parts.join(''), expected), 'P');
  for (const mutant of [parts.slice(1), [parts[0], ...parts], parts.toReversed(), [...parts.slice(0, -1), 'changed']]) {
    assert.equal(grade(mutant.join(''), expected), 'F');
  }
  for (const revision of [oversized, '0'.repeat(40)]) {
    const failed = snapshot({ ...target, head: revision });
    await assert.rejects(failed.page({ offset: 0 }), /failed or exceeded/);
    await assert.rejects(failed.page({ offset: 0 }), /Unavailable/);
    assert.deepEqual(failed.stats, { commands: 1, bytes: 0 });
  }
} finally { rmSync(cwd, { recursive: true, force: true }); }

const calibration = [['853cb24c', 'e8ede171', 'static'], ['d332590e', 'fb9135c8', 'same']];
for (const [i, pair] of calibration.entries()) {
  const { bytes, observations } = await trial(pair);
  console.log(bytes, observations);
  assert.equal(observations.stock.mark, 'PF'[i]);
  assert.equal(observations.paged.mark, 'PF'[i]);
  assert.equal(observations.bulk.mark, 'P');
  assert.equal(observations.bound.mark, 'P');
}
