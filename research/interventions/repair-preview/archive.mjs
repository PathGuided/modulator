import assert from 'node:assert/strict';
import { histories } from '../context-inventory/archive.mjs';
import { policies, arms } from './previews.mjs';

const data = await histories(process.argv[2]);
for (const segment of ['profiled', 'repair']) {
  const turns = data[segment].turns;
  const calls = turns.flatMap(t => t.reply.content.filter(b => b.type === 'toolCall' && b.name === 'edit' &&
    t.results.some(r => r.toolCallId === b.id && !r.isError)).map(b => b.arguments));
  const messages = turns.flatMap(t => [t.reply, ...t.results]);
  assert(!policies.stock.extractEvictedLedger(messages).includes('=> FAILED:'));
  for (const arm of arms) {
    let same = 0, chars = 0;
    for (const input of calls) {
      const output = policies[arm].show(input);
      const parts = output.slice(5, -2).split('` -> + `');
      assert.equal(parts.length, 2);
      assert(parts.every(p => p.length <= 60));
      if (parts[0] === parts[1]) same++;
      chars += output.length;
    }
    console.log(segment, arm, calls.length, same, chars);
  }
}
