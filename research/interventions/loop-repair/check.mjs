import assert from 'node:assert/strict';
import { valid, projects } from './projects.mjs';
import { check, command, render } from './check-command.mjs';
import { session } from './build.mjs';

function script(actions) {
  return async () => {
    const act = actions.shift();
    if (!act) return { message: { content: 'done' } };
    const [name, data] = act;
    return { message: { tool_calls: [{ id: 'a' + actions.length, function: { name, arguments: JSON.stringify(data) } }] } };
  };
}
for (const [name, spec] of Object.entries(projects.pilot)) {
  const { expected, files, key } = spec;
  const change = object => ({ ...expected, [key]: JSON.stringify(object) });
  const fixed = JSON.parse(expected[key]);
  assert(valid(spec, expected) && valid(spec, change(fixed)));
  const partial = name === 'routing' ? { ...fixed, stable: 'east' } : { ...fixed, failover: 0 };
  for (const mutant of [
    files, change(partial), { ...expected, [key]: '{' },
    { ...expected, 'test/run.mjs': '' },
    { ...expected, [Object.keys(files).find(p => p.endsWith('.json') && p !== key)]: expected[key] },
  ]) assert(!valid(spec, mutant));
  assert(check(spec, change(partial)).passed);
  const initial = check(spec, files);
  assert(initial.timeout);
  assert.equal(render(initial, 'stock'), 'Killed after 1 s.');
  assert.equal(render({ ...initial, frames: [] }, 'sample'), render(initial, 'stock'));
  const edit = ['edit', { path: key, edits: [{ oldText: files[key].trim(), newText: expected[key].trim() }] }];
  const verify = ['bash', { command }];
  const good = await session(spec, 'sample', initial, script([['read', { path: key }], edit, verify]));
  assert.equal(good.mark, 'P');
  assert.equal((await session(spec, 'stock', initial, script([edit]))).mark, 'F');
  const after = await session(spec, 'stock', initial, script([edit, verify, ['edit', {
    path: key, edits: [{ oldText: expected[key].trim(), newText: files[key].trim() }],
  }]]));
  assert.equal(after.mark, 'F');
  assert.equal(after.verified, false);
  console.log(name, 'reference, five rejected mutants, green bypass and freshness checks', initial.frames);
}
