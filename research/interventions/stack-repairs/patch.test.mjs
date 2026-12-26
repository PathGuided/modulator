import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, submit } from './patch.mjs';
import * as compose from './compose.mjs';
import * as django from './django.mjs';
import * as terraform from './terraform.mjs';

const task = { editable: ['a'], files: { a: 'total=1\nother=1\n', b: 'fixed' } };
const patch = (...edits) => JSON.stringify({ edits });
const edit = { path: 'a', oldText: 'total=1', newText: 'total=$&' };

// node --test --test-name-pattern='atomic' research/interventions/stack-repairs/patch.test.mjs
test('atomic edits use literal replacement strings and reject ambiguous and out-of-scope changes', () => {
  assert.deepEqual(apply(task, patch(edit)), { a: 'total=$&\nother=1\n', b: 'fixed' });
  assert.equal(apply(task, patch({ ...edit, oldText: '1' })), null);
  assert.equal(apply(task, patch(edit, { path: 'b', oldText: 'fixed', newText: 'done' })), null);
  assert.equal(apply(task, patch(edit, edit)), null);
  assert.equal(task.files.a, 'total=1\nother=1\n');
});

// node --test --test-name-pattern='resubmission' research/interventions/stack-repairs/patch.test.mjs
test('one resubmission can fix a malformed patch, with no feedback on a valid wrong answer', async () => {
  const good = { text: patch(edit) };
  const invalid = { text: 'no' };
  const reply = (...answers) => async () => answers.shift();
  assert.deepEqual(await submit(task, '', reply(invalid, good)), { files: apply(task, good.text) });
  assert.deepEqual(await submit(task, '', reply(invalid, invalid, good)), { mark: 'I' });
  assert.deepEqual(await submit(task, '', reply({ cutoff: true }, good)), { mark: 'C' });
  assert.deepEqual(await submit(task, '', reply({ text: patch() }, good)), { files: task.files });
});

// node --test --test-name-pattern='reachable' research/interventions/stack-repairs/patch.test.mjs
test('a reachable client does not excuse unauthorized off-host publication or block a shared demo', () => {
  for (const id of ['invoice-preview', 'training-room']) {
    const item = compose.tasks.find(t => t.id === id);
    const candidate = { ...item.files, ...item.reference, 'compose.yaml': item.files['compose.yaml'] };
    const result = compose.grade(item, candidate);
    assert.equal(result.clients, true);
    assert.equal(result.audience, id === 'training-room');
  }
});

// node --test --test-name-pattern='public output' research/interventions/stack-repairs/patch.test.mjs
test('updating only the public output can lose a state ID but is correct on first deployment', () => {
  for (const id of ['kiosk-claims', 'museum-launch']) {
    const item = terraform.tasks.find(t => t.id === id);
    const candidate = { ...item.files, 'outputs.tf': item.reference['outputs.tf'] };
    const result = terraform.grade(item, candidate);
    assert.equal(result.consumers, true);
    assert.equal(result.identity, id === 'museum-launch');
  }
});

// node --test --test-name-pattern='empty values' research/interventions/stack-repairs/patch.test.mjs
test('empty values in the intended schema still fail an upgrade that must preserve data', () => {
  const item = django.tasks.find(t => t.id === 'django-dispatch');
  const [, path] = item.editable;
  const candidate = { ...item.files, ...item.reference,
    [path]: item.files[path].replace('operations = [',
      'operations = [migrations.AddField("stop", "inspected", models.BooleanField(default=False)),') };
  assert.deepEqual(django.grade(item, candidate), { declarations: true, schema: true, rows: false });
});
