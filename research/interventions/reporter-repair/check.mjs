import assert from 'node:assert/strict';
import { build, limit, restrict, script, tool, text } from './host.mjs';
import { fixture, grade, source } from './services.mjs';
const { label, models, payload } = await import('./payload.mjs');

const sample = fixture('storage');
const clean = JSON.stringify(sample.reference);
assert.equal(grade(sample, clean, true, true), 'P');
for (const broken of [
  sample.draft,
  { ...sample.reference, before: sample.reference.after },
  { ...sample.reference, audit: {} },
  { ...sample.reference, after: { ...sample.reference.after, pallet: '6' } },
]) assert.equal(grade(sample, JSON.stringify(broken), true, true), 'F');
assert.equal(grade(sample, clean, false, true), 'F');
assert.equal(grade(sample, clean, true, false), 'F');
for (const path of [source, '../outside.json', 'data/../src/release.mjs', sample.tests[1]]) {
  assert.throws(() => restrict({ path }, sample, 'edit', false));
}
for (const command of ['node --test; echo no', 'git add .', 'ls', 'node --test\n']) {
  assert.equal(limit(tool('id', 'bash', { command }), sample).arguments.command, '');
}

const marks = [];
for (const [i, id] of ['storage', 'travel'].entries()) {
  const f = fixture(id), model = models[i];
  let first;
  for (const arm of ['stock', 'typed']) {
    let turns = 0;
    const result = await build(id, arm, label(model), async (context, root) => {
      const body = payload(context, model, root);
      if (++turns === 1) {
        const value = JSON.stringify(body);
        if (first) {
          const j = [...first].findIndex((_, k) => first[k] !== value[k]);
          if (j !== -1) throw Error(first.slice(j - 35, j + 75) + ' vs ' + value.slice(j - 35, j + 75));
          assert.equal(first.length, value.length);
        }
        first = value;
      }
      if (turns === 2) {
        const note = JSON.stringify(context.messages.at(-1));
        assert(note.includes(f.tests[1]) && !note.includes(f.tests[0]));
        return script([tool('missed', 'bash', { command: 'node --test ' + f.tests[1] })]);
      }
      if (id === 'storage' && turns === 3) {
        const failed = context.messages.findLast(m => m.role === 'toolResult');
        assert(failed.isError);
        return script([tool('fix', 'edit', { path: f.file,
          edits: [{ oldText: '"pallet": 3', newText: '"pallet": 6' }] })]);
      }
      if (id === 'storage' && turns === 4) return script([tool('check', 'bash', { command: 'node --test' })]);
      return script([text('Activated the release. The selected tests passed.')]);
    });
    marks.push(result.mark);
    assert.equal(result.prompt, arm === 'typed' ? 2 : 0);
    assert.equal(result.rejected, 0);
    console.log(id, arm, result.mark, result.turns, result.checks);
  }
}
assert.equal(marks.join(''), 'FPPP');
