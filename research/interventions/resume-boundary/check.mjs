import assert from 'node:assert/strict';
import { session, grade } from './workspace.mjs';
import { projects } from './jobs.mjs';
import { intervals, notice } from './boundary.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';

assert.deepEqual(intervals('@@ -3 +4,3 @@\n@@ -99,2 +101,0 @@\n+@@ -1 +7 @@'), ['4-6', 'deletion after 101']);
assert.equal(notice([], 'lines'), '');
const stock = [];
for (const [id, spec] of Object.entries(projects)) {
  const files = data => ({ ...spec.config, 'service.json': JSON.stringify(data) });
  const desired = spec.target;
  const wrong = { ...desired, flags: { ...desired.flags, trim: !desired.flags.trim } };
  assert(grade(spec, files(desired)));
  for (const bad of [files(wrong), files({ ...desired, columns: [] }), files({ ...desired, flags: {} }),
    { ...files(desired), 'schema.json': '{}' }]) assert(!grade(spec, bad));
  for (const arm of ['stock', 'names', 'lines']) {
    const content = JSON.stringify(arm === 'stock' && id === 'tickets' ? wrong : desired, null, 2) + '\n';
    const steps = [[tool('write', 'write', { path: 'service.json', content })],
      [tool('patch', 'bash', { command: 'git diff HEAD' })], [tool('smoke', 'bash', { command: 'node test.mjs' })],
      [text('Export columns updated and verified.')]];
    const result = await session(spec, arm, 'offline/scripted', async (context, root, { at, marker }) => {
      if (arm === 'stock') assert.equal(marker, '');
      else {
        assert.equal(context.messages[at].content, marker);
        assert(marker.endsWith(arm === 'lines' ? 'service.json (lines at resume: 3)' : 'service.json'));
        assert(!/flags|trim|true|false/i.test(marker));
      }
      return script(steps.shift());
    });
    assert(result.passing && result.finished && result.diff === 3 && !steps.length);
    if (arm === 'stock') stock.push(result.mark);
    else assert.equal(result.mark, 'P');
    console.log(arm, id, result.mark, result.delivered, result.diff);
  }
}
assert.deepEqual(stock, ['F', 'P']);
