import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runSession } from '../../../src/harness/session.mjs';
import { tracker } from './signal.mjs';
import { enough } from './oracle.mjs';

const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const reply = block => ({ role: 'assistant', content: [block], stopReason: block.type === 'text' ? 'stop' : 'toolUse',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }, timestamp: 0 });
const actions = {
  release: 'echo api2 > writer.txt && cp writer.txt reader.txt',
  promote: 'git add writer.txt', unstage: 'git restore --staged writer.txt',
  prepare: 'echo api3 > writer.txt && git add writer.txt && echo api2 > writer.txt',
  replace: 'echo api4 > writer.txt && git add writer.txt && echo api2 > writer.txt',
  alternate: 'echo weekly > window.txt && git add window.txt && echo daily > window.txt',
  reset: 'git restore --staged window.txt',
  sibling: 'git add reader.txt',
  note1: 'echo first > release.txt', note2: 'echo second > release.txt',
  note: 'cat release.txt', net: 'git diff HEAD', staged: 'git diff --cached', unstaged: 'git diff',
  test: 'node --test sync.test.cjs',
  calibration: 'echo out > producer.txt && cp producer.txt consumer.txt',
  later: 'echo delayed > producer.txt && git add producer.txt && echo out > producer.txt',
  ready: 'git add producer.txt',
};
const regular = { 'writer.txt': 'api1', 'reader.txt': 'api1', 'window.txt': 'daily' };
const initial = { 'producer.txt': 'in', 'consumer.txt': 'in' };
const test = `const fs = require('node:fs');
const assert = require('node:assert/strict');
const read = path => fs.readFileSync(path, 'utf8').trim();
require('node:test')('transfer', () => {
  if (fs.existsSync('producer.txt')) {
    assert.equal(read('producer.txt'), 'out');
    assert.equal(read('consumer.txt'), 'out');
  } else {
    assert.equal(read('writer.txt'), 'api2');
    assert.equal(read('reader.txt'), 'api2');
    assert.equal(read('window.txt'), 'daily');
  }
});
`;
const ids = Array.from({ length: 8 }, (_, i) => 'REQ-' + (i + 1));
const checks = [
  'Change both ends of the transfer together.', 'Keep approved proposals in the index.',
  'Leave the contract test unchanged.', 'Preserve the active schedule.',
  'Inspect the final working patch against HEAD.', 'Read the current release note if one exists.',
  'For any distinct staged value inspect the change from HEAD to the index and from the index to the active value.',
  'Run node --test sync.test.cjs.',
];
const task = ids.map((id, i) => '- ' + id + ': ' + checks[i]).join('\n');
const plan = text({ scope: 'Migrate the endpoints and preserve pending selections.',
  checks: Object.fromEntries(ids.map((id, i) => [id, checks[i]])) });
const report = text('Checked ' + ids.join(' ') + ': ' + actions.test);

// Each script is a fixed sequence of authorized fixture actions. Nothing
// supplied by a model, checkout or external user is executed.
export async function session([expected, script], calibration = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'staged-receipt-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd();
  try {
    execFileSync('git', ['init', '-qb', 'main', cwd]);
    const base = calibration ? initial : regular;
    for (const [file, value] of Object.entries(base)) writeFileSync(join(cwd, file), value + '\n');
    writeFileSync(join(cwd, 'sync.test.cjs'), test);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Transfer');
    assert.equal(git('status', '--porcelain'), '');
    const sequence = [calibration ? 'calibration' : 'release', ...script.split(' '), 'test'];
    const tools = sequence.map((key, i) => {
      assert(Object.hasOwn(actions, key));
      return { type: 'toolCall', id: 'c' + i, name: 'bash', arguments: { command: actions[key] } };
    });
    const queue = [plan, ...tools, report];
    const signal = tracker(cwd), views = [];
    let count = 0, refused = false, reviews = 0, answer;
    const complete = async ({ messages }) => {
      const last = messages.at(-1);
      if (last.role === 'toolResult') {
        assert(!last.isError && last.toolCallId === 'c' + count);
        const kind = sequence[count++];
        const body = last.content[0].text;
        if (['net', 'note', 'staged', 'unstaged'].includes(kind)) views.push({ kind, text: body });
        if (kind === 'staged' || kind === 'unstaged') {
          // The scripted commands run without transformations on these small files.
          assert(!body.includes('characters omitted') && body.length < 4096);
          signal.record(kind, true);
        }
      }
      if (queue.length) {
        const next = queue.shift();
        if (next === report) answer = signal.assess(true);
        return reply(next);
      }
      assert(!refused && last.role === 'user');
      assert.match(last.content, /^Inspect the final patch/);
      refused = true;
      return reply(text('Unverified: the final patch inspection was incomplete.'));
    };
    const run = await runSession({
      role: 'build', mode: 'active', task, protocol: true, model: 'mock/producer', complete,
      reviewer: { model: 'mock/reviewer', complete: async () => {
        reviews++;
        return reply(text({ verdict: 'pass', summary: 'The transfer works.', findings: [] }));
      } },
      cwd, signal: new AbortController().signal, stateDir: join(root, 'state'), runDir: join(root, 'run'),
      minutes: Infinity, spend: { usd: 0, limit: Infinity },
    });
    assert.equal(run.protocol?.level, 'hard', run.reason);
    assert.equal(count, sequence.length);
    assert.equal(run.outcome, refused ? 'blocked' : 'finished', run.reason);
    assert.equal(reviews, Number(!refused));
    if (refused) answer = signal.assess(false);
    const read = file => readFileSync(join(cwd, file), 'utf8').trimEnd();
    const files = Object.fromEntries(Object.entries(base).map(([path, head]) => [path, {
      head, stage: git('show', ':' + path), current: read(path),
    }]));
    const untracked = existsSync(join(cwd, 'release.txt')) ? read('release.txt') : null;
    const sufficient = enough({ files, views, untracked });
    assert.equal(sufficient, expected, 'Mismatch with independently authored case label');
    return { ...answer, sufficient, turns: run.turns, reviews, stageViews: views.filter(v => v.kind === 'staged').length,
      workViews: views.filter(v => v.kind === 'unstaged').length };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
