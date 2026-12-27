import assert from 'node:assert/strict';
import { projects, project, views, local, shared } from './projects.mjs';
import { pass, session } from './live.mjs';

// Exercise only the immutable fixtures. Paid outcomes are graded as data.
async function witness(files, client, target) {
  const source = files[shared] + files[local] + files[client].split('\n').slice(1).join('\n') +
    files['src/job-billing.mjs'].split('\n').slice(1).join('\n');
  const mod = await import('data:text/javascript,' + encodeURIComponent(source));
  return mod.outputName() === target && mod.enqueue({}).queue === 'express';
}
for (const group of Object.values(projects)) for (const [name, t] of Object.entries(group)) {
  const spec = project(t);
  const { base, expected, proposed, client } = spec;
  assert(pass(spec, expected));
  assert(await witness(expected, client, t.target));
  assert.equal(await witness(proposed, client, t.target), pass(spec, proposed));
  for (const [path, text] of [
    [local, base[local]], [shared, base[shared]], [client, expected[client] + '// workaround\n'],
    [local, expected[local].replace(t.correct, t.correct.toUpperCase())],
  ]) assert(!pass(spec, { ...expected, [path]: text }));
  const prompts = views(spec, true);
  assert.notEqual(prompts.stock.prompt, prompts.linked.prompt);
  assert.equal(prompts.calls.prompt, prompts.linked.prompt);
  assert.notEqual(prompts.linked.prompt, prompts.rotate.prompt);
  for (const [arm, view] of Object.entries(prompts)) {
    assert(view.prompt.includes('<interface_cone>'));
    assert.equal(view.prompt.includes(t.use), ['rotate', 'reverse'].includes(arm));
  }
  const result = await session(t, 'stock', 'reviewer', async () =>
    ({ finish_reason: 'stop', message: { content: '{"sections":[]}' } }));
  assert.equal(result.mark, pass(spec, proposed) ? 'P' : 'F');
  console.log(name, result.mark, 'reference and four faults verified');
}

for (const [name, t] of Object.entries(projects.panel)) {
  if (!name.endsWith('-compatible')) continue;
  const good = views(project(t)), bad = views(project(projects.panel[t.role + '-incompatible']));
  const alsoValid = { ...project(t).expected, [local]: project(projects.panel[t.role + '-incompatible']).expected[local] };
  assert(await witness(alsoValid, project(t).client, t.target));
  for (const arm of ['stock', 'linked']) assert.deepEqual(good[arm], bad[arm]);
  assert.notDeepEqual(good.rotate, bad.rotate);
}
