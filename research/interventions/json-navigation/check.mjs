import assert from 'node:assert/strict';
import { histories, snapshot, request, sourcePath } from './histories.mjs';
import { reference, grade } from './grade.mjs';
import { lookup } from '../json-slices/ranges.mjs';
import { session } from './reader.mjs';

const labels = new Set();
for (const [id, task] of Object.entries(histories)) {
  const text = snapshot(task.change);
  const expected = reference(text, task);
  const before = JSON.parse(text).rules;
  const after = JSON.parse(snapshot(task.change, false)).rules;
  const affected = before.filter(r => task.targets.includes(r.id));
  assert.ok(affected.some(r => JSON.stringify(r) !== JSON.stringify(after.find(a => a.id === r.id))));
  if (id === 'h02') assert.deepEqual(affected, before.filter(r => r.when.role === 'review' && r.when.model?.exclude));
  if (id === 'h06') assert.deepEqual(affected, before.filter(r => r.tags.includes('recovery')));
  for (const row of affected) {
    assert.ok(!labels.has(row.id) && !request(task).includes(row.id) && !request(task).includes(row.when.detector));
    labels.add(row.id);
  }
  const pass = rows => grade(JSON.stringify(rows), expected) === 'P';
  assert.ok(pass(expected.toReversed()));
  assert.ok(!pass(expected.slice(1)));
  assert.ok(!pass([...expected, expected[0]]));
  assert.ok(!pass(expected.map(r => ({ ...r, 'when.detector': 'obsolete' }))));
  assert.ok(!pass(expected.map(r => ({ ...r, [task.fields.at(-1)]: 'wrong' }))));
  if (expected.length > 1) {
    const swapped = structuredClone(expected);
    [swapped[0]['when.detector'], swapped[1]['when.detector']] = [swapped[1]['when.detector'], swapped[0]['when.detector']];
    assert.ok(!pass(swapped));
  }

  let stock;
  for (const arm of ['stock', 'named']) {
    const result = await session(task, arm, async messages => {
      const preview = messages[3].content;
      if (arm === 'stock') stock = preview;
      else assert.ok(preview.startsWith(stock) && preview.length > stock.length);
      const path = preview.match(/at (\/artifacts\/\S+) /)[1];
      const ranges = arm === 'stock' ? [{ path }] : task.targets.map(key => ({ path, ...lookup(preview, key) }));
      if (messages.length === 4) {
        const reads = [...ranges, { path: '../not-allowed' }, { path: sourcePath, offset: 0 }];
        return { message: { tool_calls: reads.map((args, i) => ({
          id: String(i), function: { name: 'read', arguments: JSON.stringify(args) },
        })) } };
      }
      if (arm === 'stock') assert.equal(messages[5].content, text);
      for (const [n, row] of affected.entries()) {
        const body = messages[arm === 'stock' ? 5 : n + 5].content;
        assert.ok(body.includes(row.when.detector));
      }
      return { message: { content: JSON.stringify(expected) } };
    });
    assert.deepEqual(result.actions.slice(-2).map(a => a.kind), ['invalid', 'invalid']);
    assert.equal(result.actions[0].kind, arm === 'stock' ? 'whole' : 'range');
    assert.equal(grade(result.answer, expected), 'P');
  }
  console.log(id, affected.length, 'targets, original preview bytes', Buffer.byteLength(stock));
}
console.log('Source, native read, disjoint target and grader checks passed.');
