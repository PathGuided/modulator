import assert from 'node:assert/strict';
import { session, grade, classify } from './workspace.mjs';
import { continuations } from './continuations.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';
for (const [id, spec] of Object.entries(continuations)) {
  const files = data => ({ ...spec.config, 'service.json': JSON.stringify(data) });
  const pass = files(spec.target);
  const bad = structuredClone(spec.target);
  const [parent, field] = spec.pointer;
  const wrong = spec.kind === 'restore' || spec.kind === 'supersede' ? spec.operatorValue : spec.oldValue;
  if (wrong.length) bad[parent][field] = wrong[0];
  else delete bad[parent][field];
  const final = ({ restore: 'old', supersede: 'third' })[spec.kind] ?? 'current';
  assert.equal(classify(spec, pass['service.json']), final);
  assert(grade(spec, pass));
  for (const mutant of [files(bad), files({ [parent]: spec.target[parent] }), files({ ...spec.target, [parent]: {} }),
    { ...pass, 'test.mjs': '' }]) assert(!grade(spec, mutant));
  const steps = [[tool('write', 'write', { path: 'service.json', content: pass['service.json'] })],
    [tool('smoke', 'bash', { command: 'node test.mjs' })], [text('Changes verified.')]];
  const result = await session(spec, 'names', 'offline/scripted', async () => script(steps.shift()));
  assert.equal(result.final, final);
  assert(result.delivered && result.mark === 'P' && !steps.length);
  console.log(id, final, result.mark);
}
