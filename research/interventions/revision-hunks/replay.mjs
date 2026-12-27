import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { inspect } from './detect.mjs';

const native = await openPiFileTools();
const hash = s => createHash('sha256').update(s).digest('hex');
const call = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
const reply = (...content) => async () => ({
  role: 'assistant', content, stopReason: 'toolUse', timestamp: 1,
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
});

// One resumed native write. Evaluate the policies on identical inputs before
// dispatch. Stock always reaches the native tool. Compare actual checkout bytes.
export async function replay(task, enforce = false) {
  return temporary(async root => {
    const cwd = join(root, 'repo');
    const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd });
    const { name, old, current, proposal, request, partial } = task;
    const file = join(cwd, name);
    const guide = join(cwd, 'RELEASE.txt');
    const note = 'See RELEASE.txt for the release checklist.';
    mkdirSync(cwd);
    git('init', '-q');
    writeFileSync(file, old);
    writeFileSync(guide, note);
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Save prior release');
    const base = { role: 'build', mode: 'active', model: 'offline/scripted', task: request,
      cwd, stateDir: join(root, 'state'), signal: new AbortController().signal,
      createFileTools: native, spend: { usd: 0, limit: 1 }, maxTurns: 1, minutes: Infinity };
    const runDir = join(root, 'first');
    const initial = await runSession({ ...base, runDir, complete: reply(
      call('guide', 'read', { path: 'RELEASE.txt' }),
      call('log', 'read', { path: name, ...(partial ? { offset: 1, limit: 3 } : {}) })) });
    assert.equal(initial.outcome, 'turn-limit');
    const saved = readSession(join(runDir, 'session.json'), ['bash', 'read', 'edit', 'write']);
    // runSession appends the pending write to saved.messages before the
    // tool executes. Only the prefix predating continuation is a receipt.
    const prefix = saved.messages.slice();
    const previous = prefix.find(m => m.toolCallId === 'log');
    assert.equal(previous.isError, false);
    const exact = previous.content[0].text === old;
    writeFileSync(file, current);
    let flags;
    const createFileTools = dir => native(dir).map(tool => tool.declaration.name !== 'write' ? tool :
      { ...tool, execute(id, args, signal) {
        assert.equal(args.path, name);
        assert.equal(flags, undefined);
        flags = inspect(prefix, args.path, readFileSync(file, 'utf8'), args.content);
        if (enforce && flags.hunks) throw Error('File changed since the saved read. Read it again before replacing it.');
        return tool.execute(id, args, signal);
      } });
    const continued = join(root, 'continued');
    const result = await runSession({ ...base, createFileTools, saved, runDir: continued,
      complete: reply(call('publish', 'write', { path: name, content: proposal })) });
    assert.equal(result.outcome, 'turn-limit');
    const last = JSON.parse(readFileSync(join(continued, 'session.json'))).messages.at(-1);
    assert.equal(last.toolCallId, 'publish');
    assert.equal(last.isError, enforce && flags.hunks);
    assert.equal(readFileSync(guide, 'utf8'), note);
    const final = readFileSync(file, 'utf8');
    assert.equal(final, enforce && flags.hunks ? current : proposal);
    return { flags, exact, final, oldHash: hash(old), nowHash: hash(current) };
  });
}
