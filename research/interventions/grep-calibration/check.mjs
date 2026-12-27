import assert from 'node:assert/strict';
import { arms, tasks, session, script, text, tool } from './host.mjs';
import { project, grade, smoke } from './projects.mjs';

for (const id of tasks) {
  const spec = project(id);
  const { files, names, changes } = spec;
  // Derive reference rows from the public requirements, not from the target table.
  const expected = { ...files };
  let anonymous = null;
  for (const path of names) {
    const rows = JSON.parse(files[path]);
    for (const row of rows) {
      if (id === 'alerts' && row.delivery.transport === 'courier') row.delivery.attempts = 5;
      if (id === 'records' && row.schedule === 'standard' && row.retention.days === 30) row.retention.days = 90;
      if (id === 'records' && row.schedule === 'contractual' && !anonymous) anonymous = [path, row.retention];
    }
    expected[path] = JSON.stringify(rows);
  }
  const clean = { missed: 0, collateral: 0 };
  assert.deepEqual(grade(spec, expected), clean);
  const a = changes[0].path;
  for (const mutant of [
    files, { ...expected, [a]: files[a] }, { ...expected, [a]: '[' },
    { ...expected, [a]: expected[a].replace('true', 'false') },
    { ...expected, [a]: expected[a].replace('":true', '":true,"extra":true') },
    { ...expected, 'smoke.test.mjs': '' },
  ]) assert.notDeepEqual(grade(spec, mutant), clean);
  const changesByFile = names.map(path => ({ path, edits: changes.filter(c => c.path === path)
    .map(({ oldText, newText }) => ({ oldText, newText })) })).filter(c => c.edits.length);
  const patches = changesByFile.map((args, i) => tool('patch' + i, 'edit', args));
  const check = [tool('test', 'bash', { command: smoke })];
  const done = [text('Applied the configuration changes and ran the smoke test.')];
  const exercise = (arm, steps, probe = () => {}) => session(id, arm, {
    model: 'offline/scripted', spend: { usd: 0, limit: 1 },
    complete: context => {
      const step = steps.shift();
      assert.ok(step, 'unexpected request');
      probe(context, step);
      return script(step);
    },
  });
  for (const arm of arms) {
    let first;
    const reads = names.map((path, i) => tool('read' + i, 'read', { path }));
    const result = await exercise(arm, [reads, patches, check, done], (ctx, step) => {
      assert.deepEqual(ctx.tools.map(t => t.name), ['bash', 'read', 'edit']);
      assert.deepEqual(ctx.tools[0].parameters.properties.command.enum, [smoke]);
      assert.ok(ctx.systemPrompt.includes('Bash only accepts ' + smoke));
      const packet = ctx.messages.find(m => m.toolCallId === 'search').content[0].text;
      first ??= packet;
      assert.equal(packet, first);
      if (step === patches) {
        for (const [i, path] of names.entries()) {
          const result = ctx.messages.find(m => m.toolCallId === 'read' + i);
          assert.equal(result.content[0].text.trimEnd(), files[path].trimEnd());
        }
      }
    });
    assert.equal(result.mark, 'P', JSON.stringify(result));
    assert.ok(result.verified && !result.failures);
    assert.equal(result.reads, names.length);
    console.log(id, arm, JSON.stringify(result.delivery));
  }
  const forbidden = [
    tool('pipeline', 'bash', { command: smoke + ' && echo bypass' }),
    tool('searchAgain', 'bash', { command: spec.command }),
    tool('outside', 'read', { path: '../run/transcript.json' }),
    tool('immutable', 'edit', { path: 'smoke.test.mjs', edits: [{ oldText: 'test', newText: 'none' }] }),
    tool('unknown', 'write', { path: 'payload.mjs', content: 'no' }),
  ];
  const denied = await exercise('stock', [forbidden, done], (ctx, step) => {
    if (step !== done) return;
    for (const b of forbidden) {
      const result = ctx.messages.find(m => m.toolCallId === b.id);
      assert.ok(result.isError);
      if (b.name === 'bash') assert.match(result.content[0].text, /Command was not run/);
    }
  });
  assert.equal(denied.mark, 'F');
  assert.equal(denied.checks, 0);
  assert.equal(denied.collateral, 0);
  const stale = await exercise('stock', [check, patches, done]);
  assert.equal(stale.mark, 'F');
  assert.equal(stale.verified, false);
  if (anonymous) {
    const [path, row] = anonymous;
    const extra = tool('broad', 'edit', { path, edits: [
      { oldText: JSON.stringify(row), newText: JSON.stringify({ ...row, days: 90 }) },
    ] });
    const wrong = await exercise('hits', [patches, [extra], check, done]);
    assert.ok(wrong.finished && wrong.verified && !wrong.missed && wrong.collateral === 1);
    assert.equal(wrong.mark, 'F');
  }
}
