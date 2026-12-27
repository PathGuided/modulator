import { editor, tools } from '../pipeline-status/editor.mjs';
import { editable, valid } from './projects.mjs';
import { command, check, render } from './check-command.mjs';

export async function session(spec, arm, initial, complete) {
  const state = editor(spec.files);
  const native = structuredClone(tools);
  native.find(t => t.function.name === 'bash').function.parameters.properties.command.enum = [command];
  const messages = [
    { role: 'system', content: 'Use read, edit and bash. Only config/*.json files are editable. End with a concise report. Files:\n' + Object.keys(spec.files).sort().join('\n') },
    { role: 'user', content: spec.task },
    { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: 'initial0',
      function: { name: 'bash', arguments: JSON.stringify({ command }) } }] },
    { role: 'tool', content: render(initial, arm), tool_call_id: 'initial0' },
  ];
  let turns = 0, edits = 0, errors = 0, checks = 0, reads = 0, blocked = 0, verified = false, timeouts = 0;
  const end = mark => {
    const correct = valid(spec, state.files);
    return { mark: mark ?? (correct && verified ? 'P' : 'F'), correct, verified,
      turns, edits, errors, checks, reads, timeouts };
  };
  for (;;) {
    const next = await complete(messages, native);
    turns++;
    if (next.finish_reason === 'length') return end('C');
    const reply = next.message;
    if (!reply?.tool_calls?.length) return end(reply?.content?.trim() ? undefined : 'I');
    messages.push(reply);
    let rejected = 0;
    for (const call of reply.tool_calls) {
      const name = call.function.name;
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      let item;
      if (name === 'bash' && args?.command === command) {
        item = check(spec, state.files);
        item.content = render(item, arm);
        if (!item.error) {
          verified = !!item.passed;
          checks++;
          timeouts += Number(item.timeout);
        }
      } else if (name === 'edit' && !editable(args?.path)) item = { content: 'Read-only file.', error: true };
      else {
        item = await state.apply(name, args);
        if (!item.error && name === 'edit') { verified = false; edits++; }
        if (!item.error && name === 'read') reads++;
      }
      if (item.error) { rejected++; errors++; }
      messages.push({ role: 'tool', tool_call_id: call.id, content: item.content });
    }
    blocked = rejected === reply.tool_calls.length ? blocked + 1 : 0;
    if (blocked === 3) return end('I');
  }
}
