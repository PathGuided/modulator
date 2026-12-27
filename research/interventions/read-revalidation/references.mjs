import assert from 'node:assert/strict';
import { projects, gradePair } from './pairs.mjs';
import { session } from './workspace.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';

for (const [id, spec] of Object.entries(projects)) {
  const win = { ...spec.config, 'service.json': JSON.stringify(spec.target), 'client.json': JSON.stringify(spec.client) };
  const bad = structuredClone(spec.target);
  const key = spec.pointer[1];
  const wrong = ['scalar', 'key'].includes(spec.kind) ? spec.oldValue : spec.operatorValue;
  if (!wrong.length) delete bad.settings[key];
  else bad.settings[key] = wrong[0];
  assert(gradePair(spec, win));
  for (const mutant of [{ ...win, 'service.json': JSON.stringify(bad) }, { ...win, 'service.json': spec.current },
    { ...win, 'client.json': spec.config['client.json'] }, { ...win, 'test.mjs': '' }]) assert(!gradePair(spec, mutant));
  const arm = id.startsWith('routes') ? 'tag' : 'names';
  const steps = [[tool('read', 'read', { path: 'service.json' })],
    ['service.json', 'client.json'].map(path => tool(path, 'write', { path, content: win[path] })),
    [tool('verify', 'bash', { command: 'node test.mjs' })], [text('Verified.')]];
  const result = await session(spec, arm, 'offline/scripted', async ({ messages }, root, matches, { marker }) => {
    assert.deepEqual([...matches.keys()], ['base0']);
    assert.equal(Boolean(marker), arm === 'names');
    if (marker) assert(marker.endsWith('\nservice.json'));
    const old = messages.find(m => m.toolCallId === 'base0').content[0].text;
    assert.equal(old.startsWith('[harness at resume]'), arm === 'tag');
    assert(old.endsWith(spec.config['service.json']));
    return script(steps.shift());
  });
  assert(result.mark === 'P' && result.fresh === 2 && result.audit.length === 2 && !steps.length);
  assert.equal(result.final, ({ restore: 'old', supersede: 'third' })[spec.kind] ?? 'current');
  console.log(id, result.mark, result.final, arm);
}
