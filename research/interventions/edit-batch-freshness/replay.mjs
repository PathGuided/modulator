import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { captureEditTarget } from '../../../src/adapters/pi/observations.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { scenario } from './cases.mjs';

const create = await openPiFileTools();
export async function replay(sequence, assess) {
  const root = mkdtempSync(join(tmpdir(), 'batch-'));
  try {
    const cwd = join(root, 'repo'), runDir = join(root, 'session');
    const { files, calls, final, pending } = typeof sequence === 'string' ? scenario(sequence) : sequence;
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), source);
    }
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Add existing application modules');
    const failed = [];
    let turn = 0, outcome;
    const result = await runSession({
      role: 'build', task: 'Update the callers to use the new APIs.', model: 'offline/scripted', cwd, runDir,
      stateDir: join(root, 'state'), minutes: Infinity, maxTurns: 2,
      createFileTools: dir => create(dir).map(tool => tool.declaration.name !== 'edit' ? tool : {
        ...tool, async execute(id, input, signal) {
          try { return await tool.execute(id, input, signal); }
          catch (e) {
            const snapshot = captureEditTarget(dir, input.path, input, e.message);
            assert(snapshot.excerpt);
            failed.push({ input, error: e.message, snapshot });
            throw e;
          }
        },
      }),
      signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: async ({ messages }) => {
        if (++turn === 1) return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(),
          content: calls.map(({ input }, i) => ({ type: 'toolCall', id: 'op' + i, name: 'edit', arguments: input })) };
        const results = messages.filter(m => m.role === 'toolResult');
        assert.deepEqual(results.map(r => r.isError), calls.map(c => c.miss));
        assert.equal(failed.length, calls.filter(c => c.miss).length);
        for (const [path, text] of Object.entries(final)) assert.equal(readFileSync(join(cwd, path), 'utf8'), text);
        const last = messages.at(-1);
        assert.equal(last.role, 'user');
        const stock = last.content[0].text;
        assert(stock.startsWith('[Modulator] The edit target text did not match the file. Current excerpt:'));
        outcome = await assess({ cwd, failed, stock }, { final, pending }, results);
        return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(),
          content: [{ type: 'toolCall', id: 'end', name: 'read', arguments: { path: calls[0].input.path, limit: 1 } }] };
      },
    });
    assert.equal(result.outcome, 'turn-limit', result.reason);
    assert.doesNotMatch(readFileSync(join(runDir, 'session.json'), 'utf8'), /auth failed/i);
    return outcome;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
