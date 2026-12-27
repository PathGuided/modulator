import assert from 'node:assert/strict';
import { expose, fixtures } from './corrected.mjs';
import { wire } from '../review-repair-effort/wire.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';
import { build, target, smoke } from './build.mjs';
import { grade } from './releases.mjs';

for (const [id, spec] of Object.entries(fixtures)) {
  const files = data => ({ ...spec.config, [target]: JSON.stringify(data) });
  const t = spec.target;
  const wrong = structuredClone(t);
  wrong.local.alerts = !t.local.alerts;
  assert(grade(spec, files(t)));
  for (const mutant of [files(wrong), files({ ...t, partitions: [] }), { ...files(t), 'bundle.json': '{}' }, files({ ...t, local: {} })]) {
    assert(!grade(spec, mutant));
  }
  const write = (id, obj) => tool(id, 'write', { path: target, content: JSON.stringify(obj, null, 2) + '\n' });
  for (const arm of ['stock', 'nested']) {
    const steps = [[tool('denied', 'bash', { command: 'git diff --stat' })],
      [write('initial', spec.kind === 'scalar' ? wrong : t)]];
    if (arm === 'nested') steps.push([tool('read-current', 'read', { path: target })], [write('final', t)]);
    steps.push([smoke()], [text('Generated and tested the release.')]);
    let seen = false;
    const result = await build(spec, arm, 'offline/scripted', async (context, root) => {
      const payload = wire(context, 'low', root);
      expose(payload);
      const permitted = payload.tools.find(t => t.function.name === 'bash').function.parameters.properties.command.enum;
      assert(permitted.includes('node test.mjs') && !permitted.includes('git diff --stat'));
      if (payload.messages.some(m => m.tool_call_id === 'denied' && m.content.includes('Sandbox declined'))) seen = true;
      return script(steps.shift());
    });
    assert(seen && result.passing && result.finished && !steps.length);
    assert.equal(result.mark, arm === 'stock' && id === 'archive' ? 'F' : 'P');
    console.log(id, arm, result.mark, result.final, result.refused);
  }
}
