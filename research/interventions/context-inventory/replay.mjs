import { trimSearch } from './search.mjs';
import assert from 'node:assert/strict';
import { compact, compactAt, estimateTokens, noteRequest } from '../../../src/harness/compaction.mjs';

// USD per million tokens from the December 26 price snapshot.
export const prices = {
  deepseek: [0.0549, 0.001098, 0.2196],
  mistral: [0.042, 0.005, 0.120],
  tencent: [0.035, 0.0015, 0.1405],
  ember: [0.070, 0.002, 0.350],
};
export const policies = ['stock', 'fixed', 'inventory'];
const window = 1_000_000;
const sum = v => v.reduce((a, b) => a + b, 0);

export function schedule(arm, price, { size, base, growth, note }) {
  const ceiling = compactAt(window, base);
  if (arm === 'stock') return ceiling;
  if (arm === 'fixed') return Math.min(ceiling, base + 256000);
  assert.equal(arm, 'inventory');
  if (growth.length < 8) return ceiling;
  const [input, cache, output] = price;
  const setup = Math.max(32000, base) * input + size * cache + note * output;
  const amount = Math.sqrt(2 * setup * (sum(growth) / growth.length) / cache);
  return Math.min(ceiling, base + Math.max(128000, Math.ceil(amount)));
}

const text = m => typeof m.content === 'string' ? [m.content] :
  m.content.flatMap(b => b.type === 'text' ? [b.text] : []);
const prompt = u => u.input + u.cacheRead;
export function replay({ role, task, turns }, arm, price, { note = 600, factor = 1, clock = false, admit = null } = {}) {
  const [input, cache, output] = price;
  const question = estimateTokens([{ content: noteRequest(role) }]);
  const growth = [], history = [], resets = [], eligible = [], lost = [];
  let messages = [task], base = 0, offset = 0, cost = 0, before = 0;
  const selective = ['whole', 'numbered'].includes(arm);
  let intervalStart = 0, removed = 0;
  const trims = [];
  let calls = 0, lostCalls = 0, strict = 0, lostStrict = 0, notes = 0;
  for (const [i, { reply, results }] of turns.entries()) {
    const u = reply.usage;
    assert(!u.cacheWrite && u.input >= 0 && u.cacheRead >= 0 && u.output >= 0);
    // Decide using the last billed turn and the pending tool output only.
    const effective = before + (clock ? removed : 0);
    const ceiling = schedule(selective ? 'stock' : arm, price, { size: before, base, growth, note });
    const reset = effective >= ceiling;
    let trim;
    if (selective && !reset && before >= schedule('inventory', price, {
      size: before, base: intervalStart, growth, note,
    })) trim = trimSearch(messages, arm);
    if (trim && admit && !admit({
      size: before, remaining: ceiling - effective, growth, price,
      removed: Math.floor(trim.removed * factor),
    })) trim = null;
    const now = prompt(u) - offset;
    assert(now >= 0);
    const uncached = Math.min(u.input, now);
    const promptCost = uncached * input + (now - uncached) * cache;
    cost += promptCost + u.output * output;
    if (trim) {
      messages = trim.messages;
      const saved = Math.floor(trim.removed * factor);
      assert(saved < now);
      intervalStart = now - saved;
      offset += saved;
      removed += saved;
      // Replace the ordinary cached request with one full fresh prompt.
      const extra = intervalStart * input - promptCost;
      cost += extra;
      notes += extra;
      trims.push(i + 1);
    }
    if (reset) {
      const next = compact(messages, { window, role, note: 'x'.repeat(note * 3) });
      assert(next?.messages[0] === task);
      messages = next.messages;
      const rebuilt = Math.ceil(estimateTokens(messages) * factor);
      // Same old prompt funds the note instead of the task request.
      // Bill the note and the entire rebuilt task prompt additionally.
      const overhead = (question + rebuilt) * input + note * output;
      notes += overhead;
      cost += overhead;
      removed = 0;
      base = rebuilt;
      intervalStart = rebuilt;
      offset = prompt(u) - rebuilt;
      resets.push(i + 1);
    }

    // A successful edit can only use information from earlier turns.
    // Current-turn args and tool results never enter the search.
    for (const call of reply.content.filter(b => b.type === 'toolCall' && b.name === 'edit')) {
      if (!results.some(r => r.toolCallId === call.id && !r.isError)) continue;
      const start = eligible.length, misses = lost.length;
      for (const [j, { oldText }] of (call.arguments.edits ?? []).entries()) {
        if (!oldText?.trim()) continue;
        const count = history.filter(lines => lines.some(s => s.includes(oldText))).length;
        if (!count) continue;
        const key = [i, call.id, j].join('-');
        eligible.push(key);
        const unique = oldText.length >= 32 && count === 1;
        if (unique) strict++;
        if (!messages.some(m => text(m).some(s => s.includes(oldText)))) {
          lost.push(key);
          if (unique) lostStrict++;
        }
      }
      calls += Number(eligible.length > start);
      lostCalls += Number(lost.length > misses);
    }
    history.push(...results.filter(r => !r.isError).map(text));
    messages.push(reply, ...results);
    const additions = estimateTokens(results);
    growth.push(u.output + additions);
    if (growth.length > 16) growth.shift();
    before = prompt(u) - offset + u.output + additions;
  }
  return { cost: cost / 1e6, overhead: notes / 1e6, resets, ...(selective && { trims }), anchors: eligible.length,
    calls, lostCalls, strict, lostStrict, lost, taskKept: messages[0] === task };
}

export function grade(row, best) {
  return row.taskKept && (row.missing ?? row.lost.length) === 0 && row.cost <= best * 1.05 ? 'P' : 'F';
}
