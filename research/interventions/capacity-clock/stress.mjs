import assert from 'node:assert/strict';
import { estimateTokens } from '../../../src/harness/compaction.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';

export function workload(name) {
  const [seed, period, length, source] = name.split('-');
  const task = { role: 'user', content: 'Inspect service configuration and update the current retention policy.' };
  const target = 'export const keep_' + seed + ' = 19;';
  let cached = 0, fresh = 1200;
  const turns = Array.from({ length: Number(length) }, (_, i) => {
    const calls = [], results = [];
    function tool(toolName, args, text) {
      const id = i + '_' + calls.length;
      calls.push({ id, name: toolName, type: 'toolCall', arguments: args });
      const compact = compactOutput({ text, exit_code: 0 }, { max_bytes: 8192, max_lines: 120 });
      assert(!compact.changed);
      results.push({ role: 'toolResult', toolCallId: id, toolName, isError: false,
        content: [{ type: 'text', text }] });
    }
    if (i === Number(length) - 1) {
      tool('edit', { path: 'src/policy.ts', edits: [{ oldText: target, newText: target.replace('19', '21') }] }, 'edited');
    } else if (i === Number(length) - 2 && source === 'fresh') {
      tool('read', { path: 'src/policy.ts' }, target);
    } else {
      for (let j = 0; j < 2; j++) {
        const dir = 'domain' + (2 * i + j), path = !i && !j ? 'src/policy.ts' : 'src/' + dir + '.ts';
        const search = i % Number(period) === 0;
        const lines = Array.from({ length: 100 }, (_, k) => {
          const decl = !i && !j && k === 34 ? target :
            'export const ' + dir + '_field_' + k + ' = "tenant_' + seed + '_' + k + '";';
          return (search ? (k + 1) + ':' : '') + decl;
        });
        tool('bash', { command: (search ? 'grep -n export ' : 'cat ') + path }, lines.join('\n'));
      }
    }
    const usage = { input: fresh, cacheRead: cached, output: 450 };
    cached += fresh + usage.output;
    fresh = estimateTokens(results);
    return { reply: { role: 'assistant', content: calls, usage }, results };
  });
  return { role: 'build', task, turns };
}
