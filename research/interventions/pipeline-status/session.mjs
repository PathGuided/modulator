import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { editor, tools } from './editor.mjs';
import { fixture } from './fixtures.mjs';
import { execute, filtered, plain } from './pipeline.mjs';

export function exact(expected, files) {
  try {
    return Object.entries(expected).every(([name, doc]) => isDeepStrictEqual(JSON.parse(files[name]), doc));
  } catch { return false; }
}

export async function prefix(task, arm) {
  const spec = fixture(task);
  const state = editor(spec.files);
  const messages = [
    { role: 'system', content: "Use read and edit for project configuration and bash for the two available checks. Each command starts in a fresh shell. Exit codes are reported for you. A check counts only when its exit code is the command's: run it alone or join checks with `&&`, without `;` or pipes. When done and checked, reply with a short report. A reply without a tool call ends the task." },
    { role: 'user', content: spec.task },
  ];
  for (const [name, inputs] of [
    ['read', Object.keys(spec.files).map(path => ({ path }))], ['edit', spec.initial], ['bash', [{ command: filtered }]],
  ]) {
    const calls = inputs.map((args, i) => ({ id: 'setup' + name + i, type: 'function',
      function: { name, arguments: JSON.stringify(args) } }));
    messages.push({ role: 'assistant', content: null, tool_calls: calls });
    for (const [i, input] of inputs.entries()) {
      const result = name === 'bash' ? await execute(task, state.files, arm, filtered) : await state.apply(name, input);
      assert(!result.error);
      messages.push({ role: 'tool', tool_call_id: calls[i].id, content: result.content });
    }
  }
  return { state, messages, spec };
}

export async function session(task, arm, complete) {
  const { state, messages, spec } = await prefix(task, arm);
  const exactNow = () => exact(spec.expected, state.files);
  const clean = exactNow();
  let turns = 0, errors = 0, rejectedBatches = 0, edits = 0, reads = 0, checks = 0, passed = false;
  const end = mark => ({ mark: mark ?? (exactNow() ? 'P' : 'F'), turns, errors, edits, reads, clean, checks, passed });
  for (;;) {
    const { message, finish_reason } = await complete(messages, tools);
    turns++;
    if (finish_reason === 'length') return end('C');
    if (!message?.tool_calls?.length) return end(message?.content?.trim() ? undefined : 'I');
    messages.push(message);
    let rejected = 0;
    for (const call of message.tool_calls) {
      const name = call.function?.name;
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      if (name === 'edit') edits++;
      if (name === 'read') reads++;
      const command = name === 'bash' ? args?.command : undefined;
      const result = name === 'bash' ? await execute(task, state.files, arm, command)
        : args ? await state.apply(name, args) : { content: 'Invalid tool arguments.', error: true };
      if (command === plain) { checks++; passed = !result.error; }
      if (name === 'edit' && !result.error) passed = false;
      if (result.error) {
        errors++;
        if (command !== plain) rejected++;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
    }
    rejectedBatches = rejected === message.tool_calls.length ? rejectedBatches + 1 : 0;
    if (rejectedBatches >= 3) return end('I');
  }
}
