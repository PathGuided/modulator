import { isDeepStrictEqual } from 'node:util';
import { tools, editor } from '../pipeline-status/editor.mjs';
import { project, compile } from './projects.mjs';
import { preview } from './preview.mjs';

const command = 'tsc --noEmit';
const native = structuredClone(tools);
native.find(t => t.function.name === 'bash').function.parameters.properties.command.enum = [command];
export const pass = (spec, files) => isDeepStrictEqual(spec.expected, files);

export async function session(t, arm, model, complete) {
  const spec = project(t), state = editor(spec.base);
  const check = () => {
    const text = compile(spec, state.files);
    return text ? preview(text, arm) + '\nProcess exited with code 2' : 'Process exited with code 0';
  };
  const messages = [
    { role: 'system', content: 'Work in the TypeScript workspace using read, edit and bash. The only check is ' + command +
      '. Paths: ' + Object.keys(spec.base).join(', ') + '. End with a short report.' },
    { role: 'user', content: spec.task },
    { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: 'initial0',
      function: { name: 'bash', arguments: JSON.stringify({ command }) } }] },
    { role: 'tool', content: check(), tool_call_id: 'initial0' },
  ];
  let turns = 0, edits = 0, errors = 0, checks = 0, reads = 0, blocked = 0;
  let first, verified = false, extra = 0;
  const end = mark => {
    const final = pass(spec, state.files) && verified;
    return { mark: mark ?? (first && final ? 'P' : 'F'), final: !mark && final,
      turns, edits, errors, checks, reads, extra };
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
        checks++;
        item = { content: check() };
        verified = pass(spec, state.files);
        if (edits && first === undefined) first = verified;
      } else {
        item = await state.apply(name, args);
        if (item.error) { rejected++; errors++; }
        else if (name === 'edit') {
          verified = false;
          edits++;
          if (!spec.changed.includes(args.path)) extra++;
        } else reads++;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: item.content });
    }
    blocked = rejected === reply.tool_calls.length ? blocked + 1 : 0;
    if (blocked === 3) return end('I');
  }
}
