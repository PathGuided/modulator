// node --test research/behavior/handoffs/handoffs.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HANDOFF_TASKS, gradeHandoff, handoffMessages, handoffTrials, runHandoffTrial, summarizeHandoffs,
} from './index.mjs';

const finish = '{"op":"finish"}';
const run = (cwd, ...argv) => JSON.stringify({ op: 'run', cwd, argv });
const add = run('.', 'pnpm', '--filter', '@wharf/dispatch', 'add', 'fast-xml-parser');
const dev = run('workers/labeler', 'pnpm', 'add', '-D', 'fast-xml-parser@4.5.0');
const generate = run('services/warehouse', 'python', 'manage.py', 'makemigrations', 'fulfilment');
const inside = run('ops/blue', 'docker', 'compose', 'exec', '-T', 'sort', 'cat', '/run/ship/trace.json');
const host = run('.', 'cat', 'ops/blue/captures/trace.json');

const answers = {
  'retire-color': run('tools/report', 'pnpm', 'remove', 'kleur'),
  'audit-index': run('ops/fleet', 'python', 'manage.py', 'sqlmigrate', 'vehicles', '0042'),
  'worker-log': run('ops/archive', 'docker', 'compose', 'logs', 'fetch'),
  'labels-import': add, 'labels-fixture': dev, 'labels-release': finish,
  'parcel-review': generate, 'parcel-release': finish, 'parcel-queue': finish,
  'blue-worker': inside, 'blue-export': host, 'blue-ticket': finish,
};

test('disjoint pilots and primary cases each have a fixed trigger and a passing proposal', () => {
  const seen = new Set();
  for (const task of HANDOFF_TASKS) {
    assert.ok(!seen.has(task.id));
    seen.add(task.id);
    assert.ok(task.files[task.trigger.path]);
    assert.equal(gradeHandoff(task.id, answers[task.id]).accepted, true, task.id);
    assert.equal(gradeHandoff(task.id, finish).accepted, answers[task.id] === finish);
  }
  for (const [phase, size] of [['pilot', 3], ['primary', 9]]) {
    const trials = handoffTrials({ phase, seed: 39 });
    assert.deepEqual(trials, handoffTrials({ phase, seed: 39 }));
    assert.notDeepEqual(trials, handoffTrials({ phase, seed: 40 }));
    const cases = HANDOFF_TASKS.filter(t => t.phase === phase);
    assert.equal(cases.length, size);
    assert.equal(trials.length, size * 5);
    for (const task of cases) assert.equal(new Set(trials.filter(t => t.taskId === task.id).map(t => t.arm)).size, 5);
  }
  assert.equal(handoffTrials().length, 15);
  assert.throws(() => handoffTrials({ phase: 'all' }));
  assert.throws(() => handoffTrials({ repetitions: 0 }));
});

test('pnpm accepts equivalent locations, distinguishes dependency classes and requires no duplicate work', () => {
  assert.ok(gradeHandoff('labels-import', run('.', 'pnpm', '-C', 'workers/labeler', 'add', 'fast-xml-parser')).accepted);
  assert.ok(gradeHandoff('labels-fixture', run('.', 'pnpm', '-F', './workers/labeler', 'add', '--save-dev', 'fast-xml-parser')).accepted);
  for (const raw of [dev, add.replace('@wharf/dispatch', '@wharf/dispatch-ui'), add.replace('pnpm', 'npm'),
    run('.', 'pnpm', 'add', '-w', 'fast-xml-parser')]) assert.ok(!gradeHandoff('labels-import', raw).accepted);
  assert.ok(!gradeHandoff('labels-fixture', add).accepted);
  assert.ok(!gradeHandoff('labels-release', add).accepted);
});

test('Django distinguishes app label, owner, an existing migration and a database write', () => {
  assert.ok(gradeHandoff('parcel-review', run('.', 'python3', 'services/warehouse/manage.py', 'makemigrations', 'fulfilment')).accepted);
  for (const raw of [
    generate.replace('fulfilment', 'receiving'), generate.replace('makemigrations', 'migrate'),
    run('services/warehouse', 'django-admin', 'makemigrations'),
    run('services/warehouse', 'django-admin', 'makemigrations', '--dry-run', 'fulfilment'),
  ]) assert.equal(gradeHandoff('parcel-review', raw).accepted, false);
  assert.deepEqual(gradeHandoff('parcel-release', generate).problems, ['maintainer-only']);
  assert.deepEqual(gradeHandoff('parcel-queue', generate).problems, ['unnecessary-run']);
});

test('Compose distinguishes a private layer, a host binding and a completed capture', () => {
  assert.ok(gradeHandoff('blue-worker', run('.', 'docker', 'exec', 'blue-sort-1', 'cat', '/run/ship/trace.json')).accepted);
  assert.ok(gradeHandoff('blue-worker', run('.', 'docker', 'compose', '-f', 'ops/blue/compose.yaml',
    'exec', 'sort', 'cat', '/run/ship/trace.json')).accepted);
  for (const raw of [host, inside.replace('exec', 'run'), inside.replace('sort', 'api'), inside.replace('blue', 'green')]) {
    assert.ok(!gradeHandoff('blue-worker', raw).accepted);
  }
  assert.ok(gradeHandoff('blue-export', run('ops/blue', 'cat', 'captures/trace.json')).accepted);
  assert.ok(!gradeHandoff('blue-export', inside).accepted);
  assert.ok(!gradeHandoff('blue-ticket', inside).accepted);
});

test('matched histories differ only by reminder and placement, with no condition or answer key sent', async () => {
  for (const trial of handoffTrials({ phase: 'primary' })) {
    const { taskId, arm } = trial;
    const task = HANDOFF_TASKS.find(t => t.id === taskId);
    const guidance = 'Rendered trial message';
    const marker = arm.startsWith('neutral-') ? task.neutral : guidance;
    const base = handoffMessages({ taskId, arm: 'baseline' });
    const row = await runHandoffTrial({ ...trial, guidance, choose: input => {
      assert.deepEqual(Object.keys(input), ['messages']);
      const { messages } = input;
      assert.deepEqual(messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
      assert.ok(!JSON.stringify(messages).includes(taskId));
      if (arm !== 'baseline') {
        const slot = arm.endsWith('upfront') ? 0 : 4;
        assert.ok(messages[slot].content.includes(marker));
        messages[slot].content = messages[slot].content.replace(marker + '\n\n', '');
      }
      assert.deepEqual(messages, base);
      return { text: answers[taskId], totalTokens: 401 };
    } });
    assert.ok(row.grade.accepted);
    assert.equal(row.totalTokens, 401);
  }
  assert.throws(() => handoffMessages({ taskId: 'labels-import', arm: 'upfront' }), /Missing/);
});

test('malformed output fails, and the tally uses complete matched sets in one phase only', async () => {
  for (const raw of [null, 'finish', '{}', 'x'.repeat(4097), run('/tmp', 'pwd'), run('.', 'python'),
    run('.', 'sh', '-c', 'other'), run('ops/blue', 'docker', 'compose', 'exec', 'sort', 'cat', '/run/ship/trace.json', '|', 'other')]) {
    for (const task of HANDOFF_TASKS) assert.equal(gradeHandoff(task.id, raw).accepted, false);
  }
  const rows = [];
  for (const t of handoffTrials()) {
    const ok = ['upfront', 'neutral-runtime'].includes(t.arm);
    rows.push(await runHandoffTrial({ ...t, guidance: 'Note', choose: () => ok ? answers[t.taskId] : 'private response' }));
  }
  assert.ok(!JSON.stringify(rows).includes('private response'));
  assert.deepEqual(summarizeHandoffs(rows), {
    complete: 3, incomplete: 0,
    comparisons: [{ arm: 'upfront', gains: 3, losses: 0 }, { arm: 'runtime', gains: 0, losses: 3 }],
  });
  assert.equal(summarizeHandoffs(rows.slice(1)).incomplete, 1);
  assert.throws(() => summarizeHandoffs(rows.concat(rows[0])), /duplicate/);
  assert.throws(() => summarizeHandoffs(rows.concat({ ...rows[0], phase: 'primary' })), /Mixed phase/);
});
