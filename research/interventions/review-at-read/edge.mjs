import assert from 'node:assert/strict';
import { place } from './attach.mjs';
const record = '[harness] These lines differed from HEAD at build entry and match HEAD now. Selected tracked files only.\nflags.mjs:2';
const msg = [
  { role: 'user', content: 'Review this.\n\n' + record },
  { role: 'assistant', content: [{ type: 'toolCall', id: 'r', name: 'read', arguments: { path: 'flags.mjs' } }] },
  { role: 'toolResult', toolName: 'read', toolCallId: 'r', content: [
    { type: 'text', text: 'const flags = {\r\n  log: false,\r\n};' },
    { type: 'text', text: '[harness] turn 3 | context 1539' },
  ] },
];
const saved = structuredClone(msg);
const result = place(msg, record, 'quote');
assert(result.sent);
assert.equal(result.messages[0].content, 'Review this.');
assert.deepEqual(result.messages[2].content.slice(0, 2), msg[2].content);
assert.equal(result.messages[2].content.at(-1).text, record + '  "  log: false,"');
assert.deepEqual(msg, saved);
assert(!place(msg.slice(0, 2), record, 'at').sent);
for (const modify of [
  (arg, m) => { m.isError = true; },
  (arg, m) => { m.toolCallId = 'q'; },
  (arg, m) => { m.content[1].text = 'other data'; },
  (arg, m) => { m.content[0].text = 'one line'; },
  (arg, m) => { m.content[0].text = 'a\n' + 'z'.repeat(161); },
  arg => { arg.offset = 1; }, arg => { arg.limit = 40; }, arg => { arg.path = 'other.mjs'; },
]) {
  const test = structuredClone(msg);
  modify(test[1].content[0].arguments, test[2]);
  assert(!place(test, record, 'quote').sent);
}
console.log('Checked read placement and eight abstentions.');
