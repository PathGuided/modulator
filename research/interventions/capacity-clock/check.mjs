import assert from 'node:assert/strict';
import { prices, replay } from '../context-inventory/replay.mjs';
import { admit, policies } from './policy.mjs';

const sample = { size: 230000, remaining: 570000, price: prices.mistral, removed: 125000, growth: [5000, 6000] };
assert(admit(sample));
assert(!admit({ ...sample, remaining: 10000 }));
assert(!admit({ ...sample, price: prices.deepseek, removed: 40000 }));

function fixture(n) {
  const task = { role: 'user', content: 'Update the retention and dispatch services. Preserve all API fields.' };
  const turns = Array.from({ length: n }, (_, i) => {
    const id = String(i);
    const command = 'grep -n export src/module' + i + '.ts';
    const usage = { input: 4800, cacheRead: 5000 * i, output: 200 };
    const content = [{ type: 'toolCall', name: 'bash', id, arguments: { command } }];
    const text = Array.from({ length: 360 }, (_, j) => (j + 1) + ':export const field' + j + ' = "service' + i + '";').join('\n');
    return { reply: { role: 'assistant', usage, content },
      results: [{ role: 'toolResult', toolCallId: id, content: [{ type: 'text', text }] }] };
  });
  const line = 'export const retentionDays = 90;';
  turns.at(-2).results[0].content[0].text = line;
  Object.assign(turns.at(-1).reply.content[0], { name: 'edit', arguments: {
    path: 'src/retention.ts', edits: [{ oldText: line, newText: 'export const retentionDays = 30;' }],
  } });
  return { role: 'build', task, turns };
}
const rows = n => Object.values(policies).map(opts => replay(fixture(n), opts.arm, prices.mistral, opts));
const short = rows(14), long = rows(164);
for (const r of short) assert.deepEqual(r, { ...short[0], ...('trims' in r && { trims: [] }) });
const [stock, numbered, clock, payback, both] = long;
assert.equal(stock.resets.length, 1);
assert.deepEqual(clock.resets, stock.resets);
assert.deepEqual(both.resets, stock.resets);
assert(!numbered.resets.length && !payback.resets.length);
assert(both.trims.length > 0 && clock.trims.length >= both.trims.length);
const reference = r => r.taskKept && r.anchors === 1 && !r.lost.length && r.resets.length === 1 && r.resets[0] === 161 &&
  r.trims.length && r.trims.every(t => t < 161) && r.cost > r.overhead && r.cost < stock.cost;
assert(reference(both));
for (const fault of [{ resets: [] }, { resets: [160] }, { trims: [162] }, { taskKept: false }, { lost: ['anchor'] }])
  assert(!reference({ ...both, ...fault }));
const passes = group => group[0].cost <= 1.02 * Math.min(...group.map(row => row.cost));
assert.deepEqual([passes(short), passes(long)], [true, false]);
console.log('Two fixture schedules, five mutants and price, growth and deadline controls verified');

import { workload } from './stress.mjs';
for (const source of ['fresh', 'sole']) {
  const history = workload('calibration-1-72-' + source);
  const control = replay(history, 'stock', prices.mistral);
  const fast = replay(history, 'numbered', prices.mistral, policies.clock);
  assert.equal(control.anchors, 1);
  assert.equal(control.lostCalls, 0);
  assert.equal(fast.lostCalls, source === 'fresh' ? 0 : 1);
  assert(fast.cost < control.cost);
}
console.log('One of two calibration controls preserves the later edit within 2% of the cheapest safe arm');
