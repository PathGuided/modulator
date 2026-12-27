import assert from 'node:assert/strict';
import { histories } from '../context-inventory/archive.mjs';

// Inspect text only. Never execute commands or retain or print source.
const { profiled: { turns } } = await histories(process.argv[2]);
const calls = turns.flatMap(({ reply, results }, i) => reply.content
  .filter(c => c.type === 'toolCall')
  .map(c => ({ turn: i + 1, call: c, result: results.find(r => r.toolCallId === c.id) })));
const edits = calls.filter(r => r.call.name === 'edit');
const first = edits.find(r => r.turn === 184 && r.result.isError);
const uses = edits.filter(r => r.call.arguments.path === first.call.arguments.path);
const get = (turn, index) => uses.find(r => r.turn === turn).call.arguments.edits[index];
const targets = [get(184, 4), get(186, 3), get(189, 0), get(192, 0)];
const shared = targets[0];
assert(uses.find(r => r.turn === 184).result.content.some(b => /Found 2 occurrences/.test(b.text)));
const stats = targets.map(({ oldText, newText }) => ({
  length: oldText.length, preceding: oldText.indexOf(shared.oldText),
  sameChange: oldText.replace(shared.oldText, () => shared.newText) === newText,
  seen: calls.filter(r => r.turn < 192 && r.call.name === 'bash' &&
    r.result.content.some(b => b.text?.includes(oldText))).map(r => r.turn),
}));
assert.deepEqual(stats.map(r => r.length), [163, 469, 343, 236]);
assert.deepEqual(stats.map(r => r.sameChange), [true, false, true, true]);
assert.deepEqual(stats[3].seen, [58, 102, 181, 185, 191]);
assert(!stats[1].seen.length && !stats[2].seen.length);
console.log(stats);
