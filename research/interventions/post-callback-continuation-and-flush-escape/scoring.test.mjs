import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scoreEpisodes, sessionOutcome } from './scoring.mjs';

const trial = new URL('./trials/brownfield-pre-f0-post-callback-escape-3arm/', import.meta.url);
const read = name => readFileSync(new URL(name, trial), 'utf8');
const plan = JSON.parse(read('plan.json'));
const episodes = read('episodes.jsonl').trim().split('\n').map(JSON.parse);

test('a failed session cannot pass on an untouched control and keeps its charge', () => {
  const failed = sessionOutcome({ error: 'request failed', usage: { spend_usd: 0.01 } }, false, assert.fail);
  assert.equal(failed.status, 'I');
  assert.equal(failed.costUsd, 0.01);
  assert.equal(sessionOutcome({ error: 'aborted' }, false, assert.fail).status, 'C');
});

test('an unknown charge prevents scoring while a known zero allows grading', () => {
  const unknown = sessionOutcome({ usage: { spend_usd: null } }, false, assert.fail);
  assert.equal(unknown.costUsd, null);
  assert.throws(() => scoreEpisodes(plan, [{ ...episodes[0], ...unknown }, ...episodes.slice(1)]), /cost/);
  const free = sessionOutcome({ usage: { spend_usd: 0 } }, false, () => ({ ok: true }));
  assert.equal(free.status, 'P');
  assert.equal(free.costUsd, 0);
});

test('offline replay retains the recorded date and all six scores', () => {
  const expected = JSON.parse(read('result.json'));
  const replay = scoreEpisodes(plan, episodes);
  assert.equal(replay.date, episodes[0].date);
  assert.deepEqual(replay.scores, expected.scores);
});

test('replay rejects changed plans, mixed runs and duplicate or missing assignments', () => {
  const [first, ...rest] = episodes;
  assert.throws(() => scoreEpisodes({ ...plan, seed: plan.seed + 1 }, episodes), /Plan changed/);
  assert.throws(() => scoreEpisodes(plan, [{ ...first, date: '2026-01-01' }, ...rest]), /Mixed/);
  assert.throws(() => scoreEpisodes(plan, [{ ...first, planHash: 'other' }, ...rest]), /Mixed/);
  assert.throws(() => scoreEpisodes(plan, [...episodes, first]), /Duplicate assignment/);
  assert.throws(() => scoreEpisodes(plan, [{ ...first, repeat: 2 }, ...rest]), /Missing assignment/);
});
