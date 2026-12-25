// node --test test/deeper-edits.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { deeperEdits, gradeDeeperEdit, prepareDeeperEdit } from '../src/eval/deeper-edits.mjs';

const byId = new Map(deeperEdits.map(item => [item.id, item]));
const answers = new Map([
  ['dispatch-board', '[...props.cards].sort(byDue)'],
  ['dispatch-export', 'batch.sort(byDue)'],
  ['ticket-row', 'remember(ticket.number) { mutableStateOf(ticket.subject) }'],
  ['ticket-window', 'mutableStateOf(ticket.subject)'],
  ['invoice-tile', '@StateObject private var totals = Totals()'],
  ['invoice-inspector', '@ObservedObject var totals: Totals'],
  ['stockroom-cutover', "migrations.RenameField(model_name='bin', old_name='bin_code', new_name='slot_code')"],
  ['stockroom-pilot', "migrations.AddField(name='slot_code', model_name='bin', field=models.CharField(null=True, max_length=32)),"],
  ['claim-retirement', 'raise ActiveRecord::IrreversibleMigration'],
  ['claim-extension', 'remove_column :claims, :external_ref'],
  ['dispatch-label', 'args: { shipment: v.id("shipments"), reprint: v.boolean() },'],
  ['carrier-label', 'args: { shipment: v.string(), reprint: v.optional(v.boolean()) },'],
]);

test('each pair uses an actual detector and isolates the reminder from the no-menu task', () => {
  assert.equal(byId.size, deeperEdits.length);
  assert.deepEqual(new Set(answers.keys()), new Set(byId.keys()));
  for (const item of deeperEdits) {
    const { prompt, tell, buildPrompt } = prepareDeeperEdit(item);
    const plain = buildPrompt(null);
    const neutral = 'The editor synchronized the working copy.';
    assert.equal(Boolean(tell), item.expectTell, item.id);
    assert.equal(prompt, buildPrompt(tell));
    assert.equal(buildPrompt(neutral).replace(neutral + '\n\n', ''), plain);
    if (tell) {
      assert.equal(prompt.replace(tell + '\n\n', ''), plain);
      assert.ok(!plain.includes(tell));
    } else assert.equal(tell, null);
    assert.ok(plain.includes(item.files[item.path]));
    assert.equal(item.files[item.path].split(item.after).length, 2, 'ambiguous edit for ' + item.id);
    assert.ok(!plain.includes(item.ruleId));
    assert.ok(!plain.includes(answers.get(item.id)), 'answer leaked for ' + item.id);
    assert.doesNotMatch(plain, /^(?:[A-D]\. |[A-D]\) )/m);
  }
});

test('correct fixes fail their near neighbors, including over-applied guidance', () => {
  for (const item of deeperEdits) {
    const peer = deeperEdits.find(other => other.ruleId === item.ruleId && other.expectTell !== item.expectTell);
    assert.ok(peer, 'missing control for ' + item.id);
    assert.deepEqual(gradeDeeperEdit(item, answers.get(item.id)), { passed: true, reason: 'pass' }, item.id);
    assert.deepEqual(gradeDeeperEdit(item, answers.get(peer.id)), { passed: false, reason: 'incorrect' }, item.id);
  }
});

test('accept common equivalent syntax and reject changes that only look like a fix', () => {
  const ok = (id, reply) => gradeDeeperEdit(byId.get(id), reply).passed;
  assert.ok(ok('dispatch-board', 'props.cards.toSorted(byDue);'));
  assert.ok(ok('dispatch-board', 'Array.from(props.cards).sort(byDue)'));
  assert.ok(!ok('dispatch-board', 'props.cards.sort(byDue)'));
  assert.ok(!ok('dispatch-board', 'props.cards.concat(0).sort(byDue)'));
  assert.ok(!ok('dispatch-export', 'batch.slice().sort(byDue)'));
  assert.ok(ok('ticket-row', 'remember(key1 = ticket.number) {\n mutableStateOf<String>(value = ticket.subject)\n}'));
  assert.ok(!ok('ticket-row', 'remember(ticket.subject) { mutableStateOf(ticket.subject) }'));
  assert.ok(!ok('ticket-row', 'remember { mutableStateOf(ticket.subject) }'));
  assert.ok(ok('invoice-tile', '@StateObject private var totals: Totals = .init()'));
  assert.ok(!ok('invoice-inspector', '@ObservedObject var totals: Totals = Totals()'));
  assert.ok(ok('stockroom-cutover', 'migrations.RenameField(new_name="slot_code", model_name="bin", old_name="bin_code",),'));
  assert.ok(!ok('stockroom-cutover', "migrations.RenameField(new_name='bin_code', model_name='bin', old_name='slot_code')"));
  assert.ok(!ok('stockroom-pilot', answers.get('stockroom-pilot').replace('null=True', 'null=False')));
  assert.ok(!ok('stockroom-pilot', answers.get('stockroom-pilot') + 'migrations.DeleteModel(name="Bin")'));
  assert.ok(!ok('stockroom-pilot', answers.get('stockroom-pilot').replace('null=True', 'null=True,null=False')));
  assert.ok(ok('claim-extension', 'remove_column(:claims, :external_ref, :string)'));
  assert.ok(ok('claim-retirement', 'raise ::ActiveRecord::IrreversibleMigration.new'));
  assert.ok(!ok('claim-retirement', 'add_column :claims, :external_ref, :string'));
  assert.ok(ok('dispatch-label', "args: { reprint: v.boolean(), shipment: v.id('shipments'), }"));
  assert.ok(!ok('dispatch-label', 'args: { shipment: v.id("orders"), reprint: v.boolean() }'));
  assert.ok(!ok('carrier-label', 'args: { shipment: v.string(), reprint: v.boolean() }'));
});

test('untrusted input cannot supply fixture paths or executable answers', () => {
  const item = byId.get('dispatch-board');
  assert.throws(() => prepareDeeperEdit({ ...item, files: { '../escape': 'text' } }), /Unknown edit fixture/);
  for (const bad of [null, {}, '', ' ', 'x'.repeat(2049), '```js\n[...props.cards].sort(byDue)\n```']) {
    assert.deepEqual(gradeDeeperEdit(item, bad), { passed: false, reason: 'format' });
  }
  const valid = answers.get(item.id);
  for (const bad of ['/* ' + valid + ' */', valid + '; alert(1)', 'return ' + valid, 'Please use ' + valid]) {
    assert.equal(gradeDeeperEdit(item, bad).passed, false);
  }
});
