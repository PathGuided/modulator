import assert from 'node:assert/strict';
import { editor, expand } from './editor.mjs';
import { exact } from './grade.mjs';
import { tasks } from './tasks.mjs';

for (const group of Object.values(tasks)) for (const [name, task] of Object.entries(group)) {
  for (const arm of ['stock', 'numbered', 'insert']) {
    const { files, apply } = editor(task.files, arm);
    assert(!exact(task.expected, files));
    for (const path of Object.keys(files)) {
      const source = files[path];
      const lines = source.split('\n');
      const area = path.split('/').at(-1).split('.')[0];
      const addresses = task.selected.filter(key => key.startsWith(area + '.')).map(key =>
        lines.findIndex(s => s.includes("'" + key + "'")) + 2);
      const match = '  verify(entry);';
      const args = { path, lines: addresses, match, text: task.insert };
      assert.equal(expand(source, source + ' ', args), null);
      assert.equal(expand(source, source, { ...args, lines: [1] }), null);
      assert.equal(expand(source, source, { ...args, lines: [5, 5] }), null);
      assert((await apply('insert_after', args)).error);
      const seen = await apply('read', { path });
      assert(!seen.error);
      if (arm === 'insert') {
        assert(!(await apply('insert_after', args)).error);
        assert((await apply('insert_after', args)).error);
      } else {
        const edits = addresses.map(n => {
          const oldText = lines.slice(n - 2, n).join('\n');
          return { oldText, newText: oldText + '\n' + task.insert };
        });
        assert(!(await apply('edit', { path, edits })).error);
      }
    }
    assert(exact(task.expected, files));
    const path = Object.keys(files)[0];
    for (const bad of [task.files[path], files[path] + task.insert + '\n', files[path].replace('dispatch(entry)', 'dispatch(request)'),
      files[path].replace(task.insert, '  traceWrong(entry);')]) {
      assert(!exact(task.expected, { ...files, [path]: bad }));
    }
  }
  console.log(name, 'references and mutations passed');
}
