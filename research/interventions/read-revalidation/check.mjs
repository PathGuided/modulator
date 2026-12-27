import assert from 'node:assert/strict';
import { join } from 'node:path';
import { session, grade } from './workspace.mjs';
import { projects } from './jobs.mjs';
import { identify, overlay } from './revalidate.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';

for (const [id, spec] of Object.entries(projects)) {
  const files = v => ({ ...spec.config, 'service.json': JSON.stringify(v) });
  const target = spec.target;
  const wrong = { ...target, printer: { ...target.printer, copies: id === 'press' ? 1 : 3 } };
  assert(grade(spec, files(target)));
  for (const bad of [files(wrong), files({ ...target, trays: {} }), files({ ...target, printer: {} }),
    { ...files(target), 'presets.json': '{}' }]) assert(!grade(spec, bad));
  for (const arm of ['stock', 'tag', 'withdraw']) {
    const fail = arm === 'stock' && id === 'press';
    const content = json(fail ? wrong : target);
    const steps = [[tool('again', 'read', { path: 'service.json' })],
      [tool('write', 'write', { path: 'service.json', content })],
      [tool('smoke', 'bash', { command: 'node test.mjs' })], [text('Checked.')]];
    const result = await session(spec, arm, 'offline/scripted', async ({ messages }, root, matches) => {
      assert.deepEqual([...matches], [['base0', spec.config['service.json']]]);
      const read = id => messages.find(m => m.toolCallId === id)?.content[0].text;
      const first = read('base0');
      assert.equal(first.includes(spec.config['service.json']), arm !== 'withdraw');
      assert.equal(first.includes('[harness'), arm !== 'stock');
      assert.equal(read('base1'), spec.config['presets.json']);
      if (steps.length < 4) assert.equal(read('again'), spec.current);
      if (arm === 'stock' && steps.length === 4) {
        const cwd = join(root, 'project');
        const single = structuredClone(messages);
        const last = single.find(m => m.toolCallId === 'base3').content.at(-1);
        assert.match(last.text, /^\[harness\] turn /);
        single.find(m => m.toolCallId === 'base0').content.push(last);
        const detected = identify(cwd, single);
        assert.deepEqual(detected, matches);
        const replaced = overlay(single, detected, 'withdraw');
        assert.deepEqual(replaced.find(m => m.toolCallId === 'base0').content, [
          { type: 'text', text: '[harness at resume] This saved read no longer matches the file on disk.' }, last,
        ]);
        assert.equal(single.find(m => m.toolCallId === 'base0').content[0].text, first);
        last.text = 'more file content';
        assert.equal(identify(cwd, single).size, 0);
        for (const change of ['limit', 'offset', 'error', 'truncated', 'path', 'duplicate']) {
          const copy = structuredClone(messages);
          const msg = copy.find(m => m.toolCallId === 'base0');
          const call = copy.find(m => m.role === 'assistant').content.find(c => c.id === 'base0');
          if (change === 'error') msg.isError = true;
          else if (change === 'duplicate') copy.push(msg);
          else if (change === 'truncated') msg.content[0].text = first.slice(0, -10);
          else if (change === 'path') call.arguments.path = '../service.json';
          else call.arguments[change] = 1;
          assert.equal(identify(cwd, copy).size, 0);
        }
      }
      return script(steps.shift());
    });
    assert(result.passing && result.finished && result.fresh === 2 && !steps.length);
    assert.equal(result.mark, fail ? 'F' : 'P');
    console.log(arm, id, result.mark, result.matches, result.fresh);
  }
}
function json(v) { return JSON.stringify(v, null, 2) + '\n'; }
