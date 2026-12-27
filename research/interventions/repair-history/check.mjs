import './mutations.mjs';
import assert from 'node:assert/strict';
import { project } from './projects.mjs';
import { session, tasks, smoke } from './host.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';
import { capture, describe, historyTool } from './evidence.mjs';

for (const id of tasks) {
  const spec = project(id);
  const { files, entry, findings, flawed, fixed } = spec;
  const [{ file: path, line }] = findings;
  const before = entry[path].split('\n')[line - 1];
  const select = capture(files, entry);
  const record = { path, line, before };
  assert.deepEqual(select(findings, flawed), record);
  assert.equal(select(findings, fixed), null);
  for (const change of [{ file: '../' + path }, { line: line + 1 }, { severity: 'minor' }])
    assert.equal(select([{ ...findings[0], ...change }], flawed), null);
  for (const s of [flawed[path] + '\n', flawed[path].replace(files[path].split('\n')[line - 1], 'other'),
    flawed[path].replace('{', before), 'a'.repeat(8193), '\x00' + flawed[path]]) {
    assert.equal(select(findings, { ...flawed, [path]: s }), null);
  }
  assert.equal(capture(files, { ...entry, [path]: entry[path].replace('{', 'other') })(findings, flawed), null);
  let active = record;
  const api = historyTool(() => active);
  assert.throws(() => api.parse(tool('x', 'read_entry', { path: '../' + path, line })));
  const input = api.parse(tool('x', 'read_entry', { path, line }));
  active = null;
  await assert.rejects(api.execute('x', input));

  const edits = findings.map(({ file, line }, i) => tool('fix' + i, 'edit', { path: file, edits: [{
    oldText: flawed[file].split('\n')[line - 1], newText: fixed[file].split('\n')[line - 1],
  }] }));
  const check = [tool('smoke', 'bash', { command: smoke })];
  const done = [text('Repaired both configurations and ran ' + smoke + '.')];
  for (const arm of ['stock', 'inline', 'ask', 'miss']) {
    const read = [tool('history', 'read_entry', { path, line })];
    const steps = [arm === 'ask' ? read : [tool('cached', 'bash', { command: 'git diff --cached' })],
      arm === 'miss' ? edits.slice(1) : edits, check, done];
    const result = await session(id, arm === 'miss' ? 'stock' : arm, {
      model: 'offline/scripted', spend: { usd: 0, limit: 1 },
      complete: async (ctx, { note }) => {
        const step = steps.shift();
        assert.equal(ctx.tools.some(t => t.name === 'read_entry'), arm === 'ask');
        assert(!ctx.tools.some(t => t.name === 'write'));
        if (steps.length === 3) {
          assert.equal(note, arm === 'inline' ? describe(record) : undefined);
          assert.equal(ctx.messages.some(m => typeof m.content === 'string' && m.content.includes(describe(record))), arm === 'inline');
          if (arm !== 'inline') assert(!JSON.stringify(ctx).includes(JSON.parse('{' + before.replace(/,$/, '') + '}')[before.split('"')[1]]));
        } else if (steps.length === 2) {
          const content = ctx.messages.at(-1).content[0].text;
          if (arm === 'ask') assert.equal(content, describe(record));
          else assert.equal(content.includes(before), spec.staged);
        }
        return script(step);
      },
    });
    assert.equal(result.delivered, ['inline', 'ask'].includes(arm));
    assert(result.verified && result.peer && result.finished, JSON.stringify(result));
    assert.equal(result.mark, arm === 'miss' ? 'F' : 'P');
    console.log(id, arm, result.mark, result.delivered, result.edits);
  }
}
