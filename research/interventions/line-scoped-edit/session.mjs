import assert from 'node:assert/strict';
import { editor, tools } from './editor.mjs';
import { exact } from './grade.mjs';

export async function session({ files, task, expected }, arm, complete) {
  const state = editor(files, arm);
  const calls = Object.keys(files).map((path, i) => ({
    id: 'initial0' + i, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path }) },
  }));
  const messages = [
    { role: 'system', content: 'Edit the project using the available tools. You can read and edit the two workflow modules. Call finish when done.' },
    { role: 'user', content: task },
    { role: 'assistant', tool_calls: calls, content: null },
  ];
  for (const call of calls) {
    const result = await state.apply('read', JSON.parse(call.function.arguments));
    assert(!result.error);
    messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
  }
  let turns = 0, errors = 0, invalid = 0, edits = 0, inserts = 0, reads = 0, first = false;
  const correct = () => exact(expected, state.files);
  const end = mark => ({ mark: mark ?? (correct() ? 'P' : 'F'), turns, errors, edits, inserts, reads, first });
  for (;;) {
    const { message, finish_reason } = await complete(messages, tools(arm));
    turns++;
    if (finish_reason === 'length') return end('C');
    if (!message?.tool_calls?.length) return end(message?.content?.trim() ? undefined : 'I');
    messages.push(message);
    const batch = message.tool_calls;
    let rejected = 0;
    for (const [i, call] of batch.entries()) {
      const name = call.function?.name;
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      if (name === 'insert_after') inserts++;
      if (name === 'edit') edits++;
      if (name === 'read') reads++;
      const result = args && typeof args === 'object' && !Array.isArray(args)
        ? await state.apply(name, args) : { content: 'Invalid tool arguments.', error: true };
      if (result.finish) {
        errors += rejected;
        if (turns === 1) first = correct();
        return end(i === batch.length - 1 ? undefined : 'I');
      }
      if (result.error) rejected++;
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
    }
    if (turns === 1) first = correct();
    errors += rejected;
    invalid = rejected === batch.length ? invalid + 1 : 0;
    if (invalid >= 3) return end('I');
  }
}
