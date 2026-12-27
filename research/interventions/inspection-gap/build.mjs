import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { covered } from './coverage.mjs';
import { compare } from './policy.mjs';

// All actions, code and data are fixed by the study. No command comes from a model.
const commands = {
  upgrade: 'echo v2 > gateway.txt && cp gateway.txt worker.txt',
  trial: 'echo preview > routing.txt && git add routing.txt && echo stable > routing.txt',
  extra: 'echo beta > backup.txt && git add backup.txt && echo cold > backup.txt',
  revise: 'echo candidate > routing.txt && git add routing.txt && echo stable > routing.txt',
  change: 'echo warm > backup.txt',
  rename: 'git mv backup.txt spare.txt',
  large: 'cp catalog.txt routing.txt && git add routing.txt && echo stable > routing.txt',
  stagedClient: 'git add worker.txt',
  net: 'git diff HEAD', partial: 'git diff HEAD -- gateway.txt',
  stage: 'git diff --cached', stagePath: 'git diff --cached -- routing.txt', work: 'git diff',
  test: 'node --test contract.test.cjs',
};
const test = `const fs = require('node:fs');
const assert = require('node:assert/strict');
require('node:test')('live service endpoints', () => {
  const value = name => fs.readFileSync(name + '.txt', 'utf8').trim();
  assert.equal(value('gateway'), 'v2');
  assert.equal(value('worker'), 'v2');
  assert.equal(value('routing'), 'stable');
});
`;
const requirements = [
  'Move the gateway to v2.', 'Move the worker to v2.', 'Keep active routing stable.',
  'Retain any approved staged trials for later.', 'Keep the contract test unchanged.',
  'Check the live service endpoints.', 'Inspect the whole final patch against HEAD.',
  'If staging differs, also inspect the staged and unstaged changes.',
];
const ids = requirements.map((_, i) => 'REQ-' + (i + 1));
const task = requirements.map((line, i) => '- ' + ids[i] + ': ' + line).join('\n');
const plan = { scope: 'Upgrade both endpoints without activating trial routing.',
  checks: Object.fromEntries(ids.map((id, i) => [id, requirements[i]])) };
const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const reply = block => ({ role: 'assistant', content: [block], stopReason: block.type === 'text' ? 'stop' : 'toolUse',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }, timestamp: 0 });
const views = { net: 'net', work: 'work', stage: 'stage', partial: 'net', stagePath: 'stage' };

export async function build([expected, actions]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'inspect-migration-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    execFileSync('git', ['init', '-qb', 'main', cwd]);
    const base = { gateway: 'v1', worker: 'v1', routing: 'stable', backup: 'cold' };
    for (const [key, value] of Object.entries({ ...base, catalog: 'x'.repeat(70000) })) {
      writeFileSync(join(cwd, key + '.txt'), value + '\n');
    }
    writeFileSync(join(cwd, 'contract.test.cjs'), test);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Routing');
    assert.equal(git('status', '--porcelain'), '');
    const order = ['upgrade', ...actions.split(' '), 'test'];
    const schedule = order.map((action, i) => {
      assert(Object.hasOwn(commands, action));
      return { type: 'toolCall', name: 'bash', id: 'b' + i, arguments: { command: commands[action] } };
    });
    const steps = [text(plan), ...schedule, text('Checked ' + ids.join(' ') + ': ' + commands.test)];
    const evidence = [], direct = new Map();
    let refusal = false, reviews = 0, count = 0;
    const complete = async ({ messages }) => {
      const last = messages.at(-1);
      if (last.role === 'toolResult') {
        assert(!last.isError && last.toolCallId === 'b' + count);
        const operation = order[count++];
        if (views[operation]) {
          const output = last.content[0].text;
          evidence.push({ kind: views[operation], text: output });
          direct.set(commands[operation], output);
        }
      }
      if (steps.length) return reply(steps.shift());
      assert(!refusal && last.role === 'user');
      assert.match(last.content, /^Inspect the final patch/);
      refusal = true;
      return reply(text('Unverified: Inspection did not qualify.'));
    };
    const result = await runSession({
      role: 'build', task, model: 'mock/builder', mode: 'active', complete, protocol: true,
      reviewer: { model: 'mock/review', complete: async () => {
        reviews++;
        return reply(text({ verdict: 'pass', summary: 'Endpoint check passed.', findings: [] }));
      } },
      cwd, runDir: join(root, 'run'), stateDir: join(root, 'state'),
      spend: { usd: 0, limit: Infinity }, signal: new AbortController().signal, minutes: Infinity,
    });
    assert.equal(result.protocol?.level, 'hard', result.reason);
    assert.equal(count, order.length);
    assert.equal(result.outcome, refusal ? 'blocked' : 'finished', result.reason);
    assert.equal(reviews, Number(!refusal));
    const index = git('write-tree');
    const decisions = compare(cwd, !refusal, direct);
    assert.equal(git('write-tree'), index);
    const files = {};
    for (const [name, head] of Object.entries(base)) {
      const path = name + '.txt';
      const present = existsSync(join(cwd, path));
      files[path] = { head,
        index: present ? git('show', ':' + path).trimEnd() : null,
        work: present ? readFileSync(join(cwd, path), 'utf8').trimEnd() : null };
    }
    const completeInspection = covered(files, evidence);
    assert.equal(completeInspection, expected, 'Independent view check');
    return { ...decisions, completeInspection, turns: result.turns, reviews,
      inspections: evidence.length, chars: evidence.reduce((n, v) => n + v.text.length, 0) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
