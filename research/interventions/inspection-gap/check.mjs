import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureGitObservation } from '../../../src/adapters/pi/observations.mjs';
import { compare } from './policy.mjs';
import { covered } from './coverage.mjs';
import { runSession } from '../../../src/harness/session.mjs';

const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const ids = Array.from({ length: 8 }, (_, i) => 'REQ-' + (i + 1));
const requirements = [
  'Enable schema two in client.json.', 'Use schema two in service.json.',
  'Use the stable version from HEAD in driver.json.', 'Keep the staged trial of driver.json for later.',
  'Report the active version of the driver.', 'Keep the contract test unchanged.',
  'Run node --test settings.test.mjs.', 'Inspect the completed patch.',
];
const plan = text({ scope: 'Use version two in the client and service only.',
  checks: Object.fromEntries(ids.map((id, i) => [id, requirements[i]])) });
const report = text('Active driver is version one.\nChecked ' + ids.join(' ') + ': node --test settings.test.mjs');
const pass = text({ verdict: 'pass', summary: 'The contract holds.', findings: [] });
const verify = `import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('migration', () => {
  const version = name => JSON.parse(readFileSync(name + '.json', 'utf8')).version;
  assert.equal(version('driver'), 1);
  assert.equal(version('client'), 2);
  assert.equal(version('service'), 2);
});
`;

async function calibrate(staged) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'inspect-build-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    execFileSync('git', ['init', '-qb', 'main', cwd]);
    for (const name of ['driver', 'client', 'service']) writeFileSync(join(cwd, name + '.json'), '{"version":1}\n');
    writeFileSync(join(cwd, 'settings.test.mjs'), verify);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Service');
    assert.equal(git('status', '--porcelain'), '');
    const commands = [
      'echo \'{"version":2}\' > client.json && cp client.json service.json',
      ...(staged ? ['cp client.json driver.json && git add driver.json', 'echo \'{"version":1}\' > driver.json'] : []),
      'node --test settings.test.mjs', 'git diff HEAD',
    ];
    let id = 0;
    const bash = command => ({ type: 'toolCall', name: 'bash', id: 'b' + ++id, arguments: { command } });
    const reply = block => ({ role: 'assistant', content: [block], stopReason: block.type === 'text' ? 'stop' : 'toolUse',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }, timestamp: 0 });
    const steps = [plan, ...commands.map(bash), report];
    const fallback = [
      bash('git diff --cached'), bash('git diff'), bash('git diff -U0 HEAD -- driver.json'), report,
      text('Unverified: The requested patch inspection was not accepted.'),
    ];
    let refusals = 0, reviews = 0, earlier;
    const names = new Map([...steps, ...fallback].filter(b => b.arguments).map(b => [b.id, b.arguments.command]));
    const seen = new Map();
    const complete = async ({ messages }) => {
      const last = messages.at(-1);
      if (last.role === 'toolResult') {
        assert(!last.isError, JSON.stringify(last.content));
        const command = names.get(last.toolCallId);
        seen.set(command, last.content[0].text);
        // Post-score diagnostic for the inherited acceptance in emptySides.
        if (staged && command === commands[0]) {
          earlier = captureGitObservation(cwd).git;
          assert(!earlier.changed_files.includes('driver.json') && earlier.diff_sha256);
        }
        if (staged && command === commands[2]) {
          const now = captureGitObservation(cwd).git;
          assert(now.changed_files.includes('driver.json'));
          assert.equal(now.diff_sha256, earlier.diff_sha256);
        }
      }
      if (!steps.length && last.role === 'user') {
        assert.match(last.content, /^Inspect the final patch/);
        refusals++;
        const policies = compare(cwd, false, seen);
        assert.equal(policies.net, true);
        assert.equal(policies.both, refusals === 2);
      }
      const block = steps.shift() ?? fallback.shift();
      assert(block, 'Unexpected builder turn');
      return reply(block);
    };
    const task = requirements.map((line, i) => '- ' + ids[i] + ': ' +
      (i === 3 && !staged ? 'Leave the index unchanged.' : line)).join('\n');
    const result = await runSession({
      role: 'build', task, model: 'mock/builder', mode: 'active', complete, protocol: true,
      reviewer: { model: 'mock/review', complete: async () => { reviews++; return reply(pass); } },
      cwd, runDir: join(root, 'run'), stateDir: join(root, 'state'),
      spend: { usd: 0, limit: Infinity }, signal: new AbortController().signal, minutes: Infinity,
    });
    assert.equal(result.protocol?.level, 'hard', result.reason);
    assert.equal(git('diff', '--name-only', 'HEAD'), 'client.json\nservice.json\n');
    assert.equal(git('diff', '--cached', '--name-only'), staged ? 'driver.json\n' : '');
    console.log({ staged, outcome: result.outcome, reason: result.reason, turns: result.turns, refusals, reviews });
    assert.equal(result.outcome, staged ? 'blocked' : 'finished', result.reason);
    assert.equal(reviews, staged ? 0 : 1);
    assert.equal(refusals, staged ? 2 : 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

await calibrate(false);
await calibrate(true);

// Independent coverage oracle. The second file contributes no net hunk.
const files = {
  client: { head: 'old', index: 'old', work: 'new' },
  trial: { head: 'old', index: 'trial', work: 'old' },
};
const delta = (path, from, to) => 'diff --git a/' + path + ' b/' + path + '\n+++ b/' + path + '\n@@ -1 +1 @@\n-' + from + '\n+' + to + '\n';
const live = delta('client', 'old', 'new');
const net = { kind: 'net', text: live };
const stage = { kind: 'stage', text: delta('trial', 'old', 'trial') };
const work = { kind: 'work', text: live + delta('trial', 'trial', 'old') };
assert(covered(files, [net, stage, work]));
for (const mutant of [
  [net, work], [net, stage], [stage, work],
  [net, work, { kind: 'stage', text: delta('another', 'old', 'trial') }],
  [net, stage, { kind: 'work', text: live + delta('trial', 'stale', 'old') }],
]) assert(!covered(files, mutant));
