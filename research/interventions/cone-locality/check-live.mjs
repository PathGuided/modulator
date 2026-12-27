import assert from 'node:assert/strict';
import { projects, project, request } from './projects.mjs';
import { pass, session } from './live.mjs';

for (const [id, tasks] of Object.entries(projects)) for (const t of Object.values(tasks)) {
  const spec = project(t);
  const { expected, policy, consumer, render } = spec;
  assert(pass(spec, expected));
  for (const body of [render(t.expected + 1, 8), render(t.expected, 4), render(t.old, 8)])
    assert(!pass(spec, { ...expected, [policy]: body }));
  assert(!pass(spec, { ...expected, [consumer]: expected[consumer] + '// workaround\n' }));
  // Only immutable fixture code runs. Never import a candidate.
  {
    const mod = await import('data:text/javascript,' + encodeURIComponent(
      expected[policy] + expected[consumer].split('\n').slice(2).join('\n')));
    if (t.examples) {
      for (const [arg, want] of t.examples) assert.equal(mod.applyPolicy(arg), want);
    } else assert.equal(mod.deadline(0), t.name === 'retention' ? 21 * 86400000 : 15 * 60000);
    assert.equal(mod.parallelism(), 8);
  }
  const stock = request(spec, 'stock'), rescue = request(spec, 'rescue');
  assert.equal(stock.mode, 'sections');
  assert(!stock.prompt.includes(t.effect));
  assert(rescue.prompt.includes(t.effect));
  const unflagged = await session(t, 'stock', 'reviewer', () =>
    ({ finish_reason: 'stop', message: { content: '{"sections":[]}' } }));
  assert.equal(unflagged.mark, t.expected === t.draft ? 'P' : 'F');
  assert.equal(unflagged.turns, 1);
  console.log(id, t.name, 'reference accepted, four mutants rejected, controls verified');
}

for (const [key, t] of Object.entries(projects.panel)) {
  if (!key.endsWith('-direct')) continue;
  const adapted = projects.panel[t.name + '-adapted'];
  const a = project(t), b = project(adapted);
  assert.deepEqual(request(a, 'stock'), request(b, 'stock'));
  assert.notDeepEqual(request(a, 'rescue'), request(b, 'rescue'));
  const draft = await import('data:text/javascript,' + encodeURIComponent(
    b.proposed[b.policy] + b.proposed[b.consumer].split('\n').slice(2).join('\n')));
  assert(t.examples.some(([arg, want]) => draft.applyPolicy(arg) !== want));
}
