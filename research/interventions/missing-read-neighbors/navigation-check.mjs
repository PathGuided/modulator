import assert from 'node:assert/strict';
import { fixture, grade } from './navigation.mjs';
import { navigation } from './sources.mjs';

for (const [id, tasks] of Object.entries(navigation)) {
  for (const [task, { spec: [dir, missing] }] of Object.entries(tasks)) {
    const f = fixture(id, task, 'distance');
    assert.equal(new Set(f.files).size, f.files.length);
    const call = (args, name = 'read') => grade({ message: { tool_calls: [
      { function: { name, arguments: JSON.stringify(args) } },
    ] } }, f);
    assert.equal(call({ path: f.expected }).mark, 'P');
    assert.equal(call({ command: 'cat ./' + f.expected }, 'bash').mark, 'P');
    assert.equal(call({ path: f.files.find(n => n !== f.expected) }).kind, 'sibling');
    assert.equal(call({ path: dir + '/' + missing }).mark, 'F');
    assert.equal(call({ path: f.expected, offset: 2 }).mark, 'F');
    assert.equal(call({ command: 'ls ' + dir }, 'bash').mark, 'F');
    assert.equal(call({ command: 'cat ' + f.expected + ' && echo x' }, 'bash').mark, 'F');
  }
}
