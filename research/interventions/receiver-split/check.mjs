import assert from 'node:assert/strict';
import { projects, project, compile } from './projects.mjs';
import { pass, session } from './live.mjs';
import { preview, limits } from './preview.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';

for (const [group, tasks] of Object.entries(projects)) for (const [name, t] of Object.entries(tasks)) {
  const spec = project(t);
  const { base, expected, changed, decl, type } = spec, p = changed[0];
  const other = Object.keys(base).find(k => k.includes('/types/') && !changed.includes(k));
  const client = 'src/integrations/api.ts';
  const text = compile(spec, base);
  assert(Buffer.byteLength(text) > limits.max_bytes && Buffer.byteLength(text) < 16384);
  assert.equal(compile(spec, expected), '');
  assert(pass(spec, expected));
  for (const [path, value] of [
    [p, base[p]], [p, expected[p].replace(type + ';\n}', 'unknown;\n}')],
    [other, expected[other].replace('}', '  ' + decl + '\n}')], [client, expected[client] + '// bypass\n'],
  ]) assert(!pass(spec, { ...expected, [path]: value }));
  const stock = compactOutput({ text, is_error: true, exit_code: 2 }, limits).text;
  for (const arm of ['stock', 'spread', 'even', 'typed']) {
    const out = preview(text, arm);
    assert(out.startsWith(stock));
    assert(Buffer.byteLength(out) <= limits.max_bytes && out.split('\n').length <= limits.max_lines);
    if (arm === 'stock' || changed.length === 1) assert.equal(out, stock);
    else assert.equal(out.split('\n').length - stock.split('\n').length, changed.length);
    for (const m of out.matchAll(/^\[L(\d+)\] (.+)$/gm)) assert.equal(m[2], text.split('\n')[m[1] - 1]);
    if (arm === 'typed') for (const k of changed) assert(out.includes("type '" + k.split('/').at(-1).split('.')[0] + "'"));
  }
  const tool = (name, args) => ({ type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const edits = changed.map(path => tool('edit', { path, edits: [{ oldText: base[path], newText: expected[path] }] }));
  const check = tool('bash', { command: 'tsc --noEmit' });
  for (const early of [false, true]) {
    const queue = early ? [edits.slice(0, 1), [check], edits.slice(1), [check]] : [edits, [check]];
    const result = await session(t, 'typed', 'fixture', async () => {
      const calls = queue.shift();
      return { message: calls?.length ? { tool_calls: calls } : { content: 'done' } };
    });
    assert(result.final);
    assert.equal(result.mark, early && edits.length > 1 ? 'F' : 'P');
  }
  console.log(group, name, 'reference, four mutants and two repair sequences verified');
}
