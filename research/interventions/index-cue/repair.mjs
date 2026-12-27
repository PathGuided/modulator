import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { enter, cues } from './index.mjs';

await temporary(async root => {
  const cwd = join(root, 'checkout');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const file = 'gateway.json';
  const render = (queue, version) => JSON.stringify({ queue, version }, null, 2) + '\n';
  const save = body => writeFileSync(join(cwd, file), body);
  git('init', '-q');
  save(render('default', 1));
  writeFileSync(join(cwd, 'client.json'), '{"version":1}\n');
  git('add', '-A');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Base');
  save(render('local', 1));
  git('add', file);
  const state = enter(cwd, file);
  const finding = { severity: 'blocking', file, line: 2, summary: 'Lost a local queue setting.' };
  const start = [
    [tool('a', 'write', { path: file, content: render('default', 2) }),
      tool('b', 'write', { path: 'client.json', content: '{"version":2}\n' })],
    [tool('check', 'bash', { command: 'git diff --check' })],
    [text('Updated the gateway and client and checked the diff.')],
  ];
  const review = [
    [tool('patch', 'bash', { command: 'git diff HEAD' })],
    [text(JSON.stringify({ verdict: 'needs-fix', summary: finding.summary, findings: [finding] }))],
  ];
  let reached = false;
  const model = 'offline/scripted';
  const result = await runSession({
    role: 'build', mode: 'active', cwd, model, task: 'Migrate gateway.json and client.json. Keep the local queue.',
    stateDir: join(root, 'state'), runDir: join(root, 'run'), signal: new AbortController().signal,
    spend: { usd: 0, limit: 1 }, minutes: Infinity, maxTurns: 4, createFileTools: await openPiFileTools(),
    complete: () => script(start.shift()),
    reviewer: { model, complete: () => script(review.shift()) },
    repairComplete: context => {
      assert(context.messages.at(-1).content.includes(finding.summary));
      const observed = cues(state, finding);
      assert.deepEqual(observed.index, { path: ':0:' + file, line: 2 });
      assert.equal(observed.file, null);
      assert.equal(observed.adjacent, null);
      assert.deepEqual(observed.prefix, observed.index);
      // The location can become stale even with a fixed HEAD and working file.
      git('add', file);
      assert(Object.values(cues(state, finding)).every(cue => cue === null));
      reached = true;
      return script([tool('stop', 'bash', { command: 'git diff --check' })]);
    },
  });
  assert.equal(result.outcome, 'turn-limit');
  assert(reached);
});
console.log('The first repair request reached the probe. Restaging invalidated its earlier location.');
