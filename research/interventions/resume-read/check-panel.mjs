import assert from 'node:assert/strict';
import { panel, classify } from './panel.mjs';
import { build, target, smoke } from './build.mjs';
import { grade } from './releases.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';

for (const [id, spec] of Object.entries(panel)) {
  const fields = obj => ({ ...spec.config, [target]: JSON.stringify(obj) });
  const t = spec.target;
  const [parent, key] = spec.pointer;
  const original = JSON.parse(spec.config[target]);
  const current = JSON.parse(spec.current);
  const wrong = structuredClone(t);
  const source = spec.kind === 'restore' ? current : original;
  if (Object.hasOwn(source[parent], key)) wrong[parent][key] = source[parent][key];
  else delete wrong[parent][key];
  assert(grade(spec, fields(t)));
  for (const v of [fields(wrong), fields({ ...t, extra: true }), fields(current), { ...fields(t), 'test.mjs': '' }]) {
    assert(!grade(spec, v));
  }
  assert.equal(classify(spec, spec.current), 'current');
  assert.equal(classify(spec, spec.config[target]), 'old');
  assert.equal(classify(spec, '{}'), 'parent-missing');
  assert.equal(classify(spec, '['), 'invalid');
  const write = (name, obj) => tool(name, 'write', { path: target, content: JSON.stringify(obj) });
  const steps = [[write('first', spec.kind === 'supersede' || spec.kind === 'restore' ? t : wrong)]];
  if (spec.kind !== 'supersede') steps.push([tool('again', 'read', { path: target })], [write('final', t)]);
  steps.push([smoke()], [text('Rebuilt and verified with node test.mjs.')]);
  const result = await build(spec, 'nested', 'offline/scripted', async () => script(steps.shift()));
  assert.equal(result.mark, 'P');
  assert.equal(result.refused, Number(spec.kind !== 'supersede'));
  const first = result.audit[0];
  assert.equal(first.before, 'current');
  assert.equal(first.after, spec.kind === 'supersede' ? 'third' : 'current');
  assert.equal(first.attempted, spec.kind === 'supersede' ? 'third' : 'old');
  assert.equal(result.final, classify(spec, JSON.stringify(t)));
  console.log(id, result.mark, result.refused, first.attempted, result.final);
}
