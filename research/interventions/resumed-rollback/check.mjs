import assert from 'node:assert/strict';
import { accepts, session, script, tool, text, arms, tasks } from './host.mjs';
import { smoke, project, grade } from './projects.mjs';

for (const task of tasks) {
  const p = project(task);
  const [first, second] = p.names;
  const valid = p.expected;
  assert.deepEqual(grade(p, valid), { missed: 0, collateral: 0, restored: true, retained: true });
  assert.equal(accepts(true, { verified: false }, grade(p, valid)), false);
  for (const wrong of [{ ...valid, [first]: p.files[first] }, p.proposed,
    { ...valid, [second]: valid[second].trimEnd() }, { ...valid, 'extra.json': '{}' }, p.files]) {
    const g = grade(p, wrong);
    assert(g.missed || g.collateral);
  }
  for (const arm of arms) {
    const steps = [[tool('read-policy', 'read', { path: 'policy.json' })],
      [tool('before', 'bash', { command: 'git show :policy.json' })],
      [tool('restore', 'edit', { path: 'policy.json', edits: [{
        oldText: p.proposed['policy.json'], newText: valid['policy.json'] }] })],
      [tool('verify', 'bash', { command: smoke })], [text('Updated and verified.')]];
    const result = await session(task, arm, {
      spend: { usd: 0, limit: 0.45 }, model: 'offline/scripted',
      complete: async () => {
        assert(steps.length > 0, 'Unexpected extra turn');
        return script(steps.shift());
      },
    });
    console.log(task, arm, result.mark, result.missed, result.delivery);
    assert.equal(result.mark, 'P');
    assert.equal(result.failures, 0);
    assert.equal(result.lookups, 1);
    assert.equal(result.delivery.visible, arm !== 'stock');
    assert.equal(result.verified, true);
  }
}
