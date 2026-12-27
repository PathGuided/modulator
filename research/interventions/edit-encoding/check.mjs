import assert from 'node:assert/strict';
import { accepts, session, script, tool, text, arms, tasks } from './host.mjs';
import { smoke, project, grade } from './projects.mjs';
import { factor, expand } from './encoding.mjs';

for (const task of tasks) {
  const p = project(task);
  const [first, second] = p.names;
  const valid = p.expected;
  assert.deepEqual(grade(p, valid), { missed: 0, collateral: 0 });
  assert.equal(accepts(true, { verified: false }, grade(p, valid)), false);
  const drift = JSON.parse(valid[first]);
  drift[1].stream = 'different';
  for (const wrong of [{ ...valid, [first]: p.files[first] }, { ...valid, [first]: JSON.stringify(drift, null, 2) + '\n' },
    { ...valid, [second]: valid[second].trimEnd() }, { ...valid, 'extra.json': '{}' }, p.files]) {
    const g = grade(p, wrong);
    assert(g.missed || g.collateral);
  }
  for (const arm of arms) {
    const steps = [p.names.map(path => tool('read-' + path, 'read', { path })),
      p.names.map(path => {
        const args = { path, edits: p.changes[path] };
        assert.deepEqual(expand(factor(args)), args);
        return tool('edit-' + path, 'edit', arm === 'factor' ? factor(args) : args);
      }), [tool('verify', 'bash', { command: smoke })], [text('Updated and verified.')]];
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
    assert.equal(result.verified, true);
  }
}
