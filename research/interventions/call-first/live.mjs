import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { formatSecondLookMessage, parseSecondLookPicks } from './renderer.mjs';
import { tools, editor } from '../pipeline-status/editor.mjs';
import { project, views, shared, local } from './projects.mjs';

const native = tools.filter(t => ['read', 'edit'].includes(t.function.name));
export const pass = (spec, files) => isDeepStrictEqual(spec.expected, files);
export async function session(t, arm, reviewer, complete) {
  const spec = project(t);
  const { mode, prompt } = views(spec)[arm];
  const { message, finish_reason } = await complete([
    { role: 'system', content: 'You check a code change against its requirements. You have no tools. Answer in one reply.' },
    { role: 'user', content: prompt },
  ]);
  const state = editor(spec.base);
  const changes = [shared, local].map(path =>
    ({ path, edits: [{ oldText: spec.base[path], newText: spec.proposed[path] }] }));
  const receipts = [];
  for (const [i, change] of changes.entries()) {
    const result = await state.apply('edit', change);
    assert(!result.error);
    receipts.push({ role: 'tool', content: result.content, tool_call_id: 'initial' + i });
  }
  assert(isDeepStrictEqual(spec.proposed, state.files));
  let turns = 1, edits = 0, errors = 0, delivered = false;
  const end = mark => ({ mark: mark ?? (pass(spec, state.files) ? 'P' : 'F'), turns, edits, errors, delivered });
  if (finish_reason === 'length') return end('C');
  const picks = parseSecondLookPicks({ role: 'assistant', stopReason: finish_reason,
    content: [{ type: 'text', text: message.content ?? '' }] }, mode);
  if (!picks) return end('I');
  if (!picks.length) return end();
  delivered = true;
  const messages = [
    { role: 'system', content: 'Finish the requested change with read and edit. Available project files: ' +
      Object.keys(spec.base).join(', ') + '. End with a short report once correct.' },
    { role: 'user', content: spec.task },
    { role: 'assistant', content: null, tool_calls: changes.map((change, i) => ({ type: 'function', id: 'initial' + i,
      function: { name: 'edit', arguments: JSON.stringify(change) } })) },
    ...receipts,
    { role: 'user', content: formatSecondLookMessage({ mode, picks, model: reviewer }) },
  ];
  let blocked = 0;
  for (;;) {
    const next = await complete(messages, native);
    turns++;
    if (next.finish_reason === 'length') return end('C');
    const reply = next.message;
    if (!reply?.tool_calls?.length) return end(reply?.content?.trim() ? undefined : 'I');
    messages.push(reply);
    let rejected = 0;
    for (const call of reply.tool_calls) {
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      const item = await state.apply(call.function.name, args);
      if (item.error) { rejected++; errors++; }
      else if (call.function.name === 'edit') edits++;
      messages.push({ role: 'tool', tool_call_id: call.id, content: item.content });
    }
    blocked = rejected === reply.tool_calls.length ? blocked + 1 : 0;
    if (blocked === 3) return end('I');
  }
}
