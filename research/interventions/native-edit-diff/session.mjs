import assert from 'node:assert/strict';
import { editor, tools } from './editor.mjs';
import { exact } from './grade.mjs';
import { fixture } from './fixtures.mjs';

export async function prefix(task, arm) {
  const spec = fixture(task);
  const state = editor(spec.files, arm);
  const messages = [
    { role: 'system', content: 'Work on the two project files with the available tools. Call finish when done.' },
    { role: 'user', content: spec.task },
  ];
  for (const name of ['read', 'edit']) {
    const inputs = name === 'read' ? Object.keys(spec.files).map(path => ({ path })) : spec.initial;
    const calls = inputs.map((args, i) => ({ id: 'setup' + name + i, type: 'function',
      function: { name, arguments: JSON.stringify(args) } }));
    messages.push({ role: 'assistant', content: null, tool_calls: calls });
    for (const [i, input] of inputs.entries()) {
      const result = await state.apply(name, input);
      assert(!result.error);
      if (name === 'edit') {
        assert(result.diff && Buffer.byteLength(result.diff) <= 2048);
        assert.equal(result.content.includes(result.diff), arm === 'diff');
      }
      messages.push({ role: 'tool', tool_call_id: calls[i].id, content: result.content });
    }
  }
  return { state, messages, spec };
}

export async function session(task, arm, complete) {
  const { state, messages, spec } = await prefix(task, arm);
  const exactNow = () => exact(spec.expected, state.files);
  const clean = exactNow();
  let turns = 0, errors = 0, rejectedBatches = 0, edits = 0, reads = 0;
  const end = mark => ({ mark: mark ?? (exactNow() ? 'P' : 'F'), turns, errors, edits, reads, clean });
  for (;;) {
    const { message, finish_reason } = await complete(messages, tools);
    turns++;
    if (finish_reason === 'length') return end('C');
    if (!message?.tool_calls?.length) return end(message?.content?.trim() ? undefined : 'I');
    messages.push(message);
    let rejected = 0;
    for (const [i, call] of message.tool_calls.entries()) {
      const name = call.function?.name;
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      if (name === 'finish') return end(args && i === message.tool_calls.length - 1 ? undefined : 'I');
      if (name === 'edit') edits++;
      if (name === 'read') reads++;
      const result = args ? await state.apply(name, args) : { content: 'Invalid tool arguments.', error: true };
      if (result.error) { errors++; rejected++; }
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
    }
    rejectedBatches = rejected === message.tool_calls.length ? rejectedBatches + 1 : 0;
    if (rejectedBatches >= 3) return end('I');
  }
}
