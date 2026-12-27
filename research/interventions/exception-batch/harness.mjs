import assert from 'node:assert/strict';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Independent headless stock check with the same native edits. Stop as soon as
// the scripted sequence has been inspected, before starting any review.
export async function headless({ root, cwd, batches, recentInput }) {
  const signal = new AbortController();
  let i = 0;
  const inputs = [];
  await runSession({ role: 'build', task: 'Update the service and handlers.', cwd,
    model: 'openrouter-mistral-contributor/mistralai/mistral-5-nano',
    runDir: join(root, 'run'), stateDir: join(root, 'state'),
    minutes: Infinity, maxTurns: Infinity, createFileTools: await openPiFileTools(),
    signal: signal.signal, spend: { usd: 0, limit: 1 },
    complete: async ctx => {
      if (i > 0) {
        const results = ctx.messages.filter(m => m.role === 'toolResult');
        assert.deepEqual(results.map(m => m.isError), batches.slice(0, i).flat().map(e => !!e.error));
        inputs.push(recentInput(ctx));
      }
      if (i === batches.length) {
        signal.abort();
        return { role: 'assistant', content: [], timestamp: Date.now(), stopReason: 'stop' };
      }
      const batch = batches[i++];
      return { role: 'assistant', timestamp: Date.now(), stopReason: 'toolUse',
        content: batch.map(({ args }, n) => ({ type: 'toolCall', id: 'op' + i + '-' + n, name: 'edit', arguments: args })) };
    },
  });
  assert.doesNotMatch(readFileSync(join(root, 'run', 'session.json'), 'utf8'), /auth failed/i);
  assert.equal(inputs.length, batches.length);
  return inputs;
}
