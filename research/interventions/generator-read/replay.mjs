import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { generatorCue, arms } from './cue.mjs';
import { workspace, target, owner, value } from './workspace.mjs';

const native = await openPiFileTools();
const read = (id, input) => ({ type: 'toolCall', id, name: 'read', arguments: input });
const reply = (...content) => ({ role: 'assistant', content, stopReason: 'toolUse',
  usage: { input: 1, output: 1, cost: { total: 0 } }, timestamp: 0 });

export function grade(notes, needs) {
  const [first, repeat] = notes;
  const correct = first === '[modulator] Possible writer of this file: ' + owner + '.' ||
    first === '[modulator] Earlier header marks this file as generated or protected.';
  return !repeat && (needs ? correct : !first) ? 'P' : 'F';
}

export async function replay(spec) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'generator-read-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd });
  try {
    for (const [name, source] of Object.entries(workspace(spec))) {
      mkdirSync(dirname(join(cwd, name)), { recursive: true });
      writeFileSync(join(cwd, name), source);
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    const cues = arms.map(arm => generatorCue(cwd, arm));
    const notes = arms.map(() => []);
    const times = arms.map(() => 0);
    const stop = new AbortController();
    const input = { path: target, offset: spec.offset ?? 46, limit: 20 };
    let turn = 0, post;
    const run = await runSession({
      role: 'build', mode: 'active', model: 'offline/scripted', cwd,
      task: 'Raise the service limit from four to five and keep all public names intact.',
      runDir: join(root, 'run'), stateDir: join(root, 'state'), minutes: Infinity,
      spend: { usd: 0, limit: 1 }, signal: stop.signal, createFileTools: native,
      complete: async ctx => {
        if (++turn === 1) return reply(read('client', { path: 'src/client.mjs' }), read('output', input));
        const result = ctx.messages.findLast(m => m.role === 'toolResult');
        assert(result && !result.isError);
        if (turn < 4) {
          assert.equal(result.toolCallId, turn === 2 ? 'output' : 'reread');
          assert(!JSON.stringify(ctx.messages).includes('Generated-artifact provenance guard'));
          for (const [i, cue] of cues.entries()) {
            const start = performance.now();
            const note = cue({ input, result });
            times[i] += performance.now() - start;
            notes[i].push(note);
          }
          if (turn === 2) return reply(read('reread', input));
          return reply({ type: 'toolCall', id: 'change', name: 'edit',
            arguments: { path: target, edits: [{ oldText: value, newText: 'export const limit = 5;' }] } });
        }
        assert.equal(result.toolCallId, 'change');
        post = JSON.stringify(ctx.messages).includes('Generated-artifact provenance guard');
        stop.abort();
        return reply();
      },
    });
    assert.equal(run.outcome, 'cancelled', run.reason);
    assert.equal(turn, 4);
    assert(!/auth failed/i.test(readFileSync(join(root, 'run/events.jsonl'), 'utf8')));
    assert.equal(git('diff', '--name-only').toString().trim(), target);
    assert(readFileSync(join(cwd, target), 'utf8').includes('export const limit = 5;'));
    return { post, notes, times };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
