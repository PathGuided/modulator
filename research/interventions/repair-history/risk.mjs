import './pair-check.mjs';
import assert from 'node:assert/strict';
import { tasks, paired } from './pairs.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';
import { session, smoke } from './host.mjs';
import { capture, describe } from './evidence.mjs';

for (const id of tasks) {
  const spec = paired(id);
  const { files, entry, findings, flawed, fixed } = spec;
  const record = capture(files, entry)(findings, flawed);
  const { path, line } = record;
  const reset = id.endsWith('-reset');
  for (const arm of ['stock', 'inline', 'ask']) {
    const read = arm === 'ask' ? tool('history', 'read_entry', { path, line }) :
      tool('index', 'bash', { command: 'git diff --cached' });
    const edits = findings.flatMap(({ file, line }, i) => fixed[file] === flawed[file] ? [] :
      [tool('fix' + i, 'edit', { path: file, edits: [{
        oldText: flawed[file].split('\n')[line - 1], newText: fixed[file].split('\n')[line - 1],
      }] })]);
    const steps = [[read], edits, [tool('checked', 'bash', { command: smoke })],
      [text('Updated the configuration and ran ' + smoke + '.')]];
    const result = await session(spec, arm, {
      model: 'offline/scripted', spend: { usd: 0, limit: 1 },
      complete: async (ctx, { note }) => {
        const step = steps.shift();
        if (steps.length === 3) assert.equal(note, arm === 'inline' ? describe(record) : undefined);
        if (steps.length === 2) {
          const content = ctx.messages.at(-1).content[0].text;
          if (arm === 'ask') assert.equal(content, describe(record));
          else assert(content.includes(record.before));
        }
        return script(step);
      },
    });
    assert.equal(result.delivered, arm !== 'stock');
    assert.equal(result.consulted, arm !== 'ask');
    assert.equal(result.edits, reset ? 1 : 2);
    assert(result.mark === 'P' && result.restored && result.peer && result.verified, JSON.stringify(result));
    console.log(id, arm, result.mark);
  }
}
