import assert from 'node:assert/strict';
import { grade, groups, workspace, prepare } from './packs.mjs';

const id = process.argv[2];
if (id) {
  const data = {};
  for (const task of Object.keys(groups[id])) data[task] = await prepare(id, task);
  console.log(JSON.stringify(data));
} else for (const [group, tasks] of Object.entries(groups)) {
  for (const task of Object.keys(tasks)) {
    const ws = workspace(group, task);
    const call = (path, newText) => ({ function: { name: 'edit', arguments: JSON.stringify({
      path, edits: [{ oldText: ws.final[path], newText }],
    }) } });
    const check = async (...calls) => (await grade({ message: { tool_calls: calls } }, ws)).mark;
    const [a, b] = Object.keys(ws.final);
    const ref = Object.keys(ws.final).filter(p => ws.final[p] !== ws.expected[p]).map(p => call(p, ws.expected[p]));
    assert.equal(await check(...ref), 'P');
    assert.equal(await check(call(b, ws.expected[b])), 'F');
    assert.equal(await check(call(a, ws.final[a].replace('"version": "', '"version": "3.')), ...ref.slice(1)), 'F');
    assert.equal(await check(call(a, ws.expected[a] + '\n'), ...ref.slice(1)), 'F');
    assert.equal(await check(call('../pack.json', 'x')), 'I');
    console.log(group, task, 'reference and mutants checked');
  }
}
