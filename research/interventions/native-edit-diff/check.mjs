import assert from 'node:assert/strict';
import { prefix } from './session.mjs';
import { exact } from './grade.mjs';
import { tasks } from './fixtures.mjs';

for (const group of Object.values(tasks)) for (const [id, task] of Object.entries(group)) {
  const stock = await prefix(task, 'stock');
  const candidate = await prefix(task, 'diff');
  assert.deepEqual(stock.state.files, candidate.state.files);
  assert.deepEqual(stock.messages, candidate.messages.map(m =>
    m.role === 'tool' ? { ...m, content: m.content.split('\nApplied diff:')[0] } : m));
  const { label, client, service, expected } = stock.spec;
  for (const { state } of [stock, candidate]) {
    const good = exact(expected, state.files);
    assert.equal(good, !task.tag.includes('–'));
    if (!good) {
      const patch = { oldText: label.replace('–', '-'), newText: label };
      const applied = await state.apply('edit', { path: service, edits: [patch] });
      assert(!applied.error);
    }
    assert(exact(expected, state.files));
    for (const mutant of [
      { [client]: stock.spec.files[client] },
      { [service]: expected[service].replace(' v2', '') },
      { [service]: expected[service].replace('max: 2,', 'max: 5,') },
      { [service]: expected[service].replace(label, label.replace('–', '-')) },
    ]) assert(!exact(expected, { ...state.files, ...mutant }));
  }
  console.log(id, 'native reference and mutations passed');
}
