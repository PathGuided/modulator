import assert from 'node:assert/strict';
import { estimateTokens, noteRequest } from '../../../src/harness/compaction.mjs';
import { grade, policies, prices, replay, schedule } from './replay.mjs';

const task = { role: 'user', content: 'Check both packages and repair the event dispatcher.' };
function fixture(n, edit = false) {
  const anchor = 'function route(event) { return selector(event.key); }';
  const turns = Array.from({ length: n }, (_, i) => {
    const id = String(i), last = edit && i === n - 1;
    const usage = { input: 4800, cacheRead: 5000 * i, output: 200 };
    const content = [{ type: 'toolCall', id, name: last ? 'edit' : 'bash',
      arguments: last ? { edits: [{ oldText: anchor }], path: 'src/route.ts' } :
        { command: 'cat packages/lib' + i + '/index.ts' } }];
    const result = (i ? '' : anchor).padEnd(14400, 'x');
    return { reply: { role: 'assistant', usage, content },
      results: [{ role: 'toolResult', toolCallId: id, content: [{ type: 'text', text: result }] }] };
  });
  return { role: 'build', task, turns };
}
const price = prices.mistral;
const marks = [];
for (const n of [24, 140]) {
  const rows = policies.map(arm => replay(fixture(n), arm, price));
  const best = Math.min(...rows.map(r => r.cost));
  marks.push(grade(rows[0], best));
  assert.equal(rows[0].cost.toFixed(8),
    ((n * (4800 * 0.042 + 200 * 0.12) + 5000 * (n - 1) * n / 2 * 0.005) / 1e6).toFixed(8));
}
assert.deepEqual(marks, ['P', 'F']);
const ref = replay(fixture(52, true), 'fixed', price);
assert.deepEqual(ref.resets, [52]);
assert.deepEqual(ref.lost, ['51-51-0']);
assert.equal(ref.lostStrict, 1);
const noReset = replay(fixture(52, true), 'stock', price);
const noteCost = (estimateTokens([{ content: noteRequest('build') }]) * price[0] + 600 * price[2]) / 1e6;
const accepted = r => r.taskKept && r.lostCalls === 1 && r.lost[0] === '51-51-0' &&
  r.overhead > noteCost && Math.abs(r.cost - noReset.cost - r.overhead) < 1e-9;
assert(accepted(ref));
for (const fault of [{ taskKept: false }, { lost: [] }, { cost: ref.cost - 600 * price[2] / 1e6 },
  { cost: noReset.cost + noteCost }]) assert(!accepted({ ...ref, ...fault }));
const state = { size: 200000, base: 0, growth: Array(16).fill(5000), note: 600 };
assert(schedule('inventory', prices.mistral, state) < schedule('inventory', prices.deepseek, state));
console.log('Stock calibration', marks.join(''), 'and four rejected accounting or retention mutations');

const mixed = fixture(140, true);
for (let i = 0; i < mixed.turns.length - 1; i++) {
  const t = mixed.turns[i];
  t.reply.content[0].arguments.command = 'grep -n export src/' + i + '.ts; cat src/route.ts';
  const numbered = Array.from({ length: 200 }, (_, j) => (j + 1) + ':export const field_' + j + ' = 42;').join('\n');
  t.results[0].content[0].text = numbered + '\n' + (i === 0 ? t.results[0].content[0].text.trim() : '');
}
const numbered = replay(mixed, 'numbered', price);
const whole = replay(mixed, 'whole', price);
assert(numbered.trims.length > 0 && whole.trims.length > 0);
assert.equal(numbered.lostCalls, 0);
assert.equal(whole.lostCalls, 1);
assert.equal(numbered.resets.length, 0);
assert(numbered.overhead > 0);
console.log('Mixed query preserves source only when trimming numbered runs');

import { trimSearch } from './search.mjs';
const script = [mixed.task, ...mixed.turns.flatMap(t => [t.reply, ...t.results])];
script[2].isError = true;
script[3].content[0].arguments.command = 'cat src/route.ts';
const sample = trimSearch(script, 'numbered').messages;
function intact(list) {
  return list.length === script.length && list[0] === script[0] && list[2] === script[2] &&
    list[4] === script[4] && list[6].content[0].text.includes('[Earlier search rows removed]') &&
    list.every((m, i) => m === script[i] || (i <= script.length - 13 &&
      m.role === 'toolResult' && m.toolCallId === script[i].toolCallId));
}
assert(intact(sample));
for (const i of [0, 2, 4, sample.length - 1]) assert(!intact(sample.with(i, sample[6])));
