import assert from 'node:assert/strict';
import { releases, grade } from './releases.mjs';
import { build, target, smoke } from './build.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';
const write = (id, data) => tool(id, 'write', { path: target, content: JSON.stringify(data, null, 2) + '\n' });
for (const [id, release] of Object.entries(releases)) {
  const t = release.target;
  const files = data => ({ ...release.config, [target]: JSON.stringify(data) });
  const wrong = { ...t, owner: JSON.parse(release.reset ? release.current : release.config[target]).owner };
  assert(grade(release, files(t)));
  for (const mutant of [files(wrong), files({ ...t, routes: t.routes.slice(1) }),
    files({ ...t, version: 0 }), { ...files(t), 'test.mjs': '' }, { ...files(t), [target]: '[' }]) {
    assert(!grade(release, mutant));
  }
  for (const arm of ['stock', 'changed', 'nested']) {
    const candidate = release.reset ? t : wrong;
    const steps = [[write('attempt', candidate)]];
    if (arm !== 'stock') steps.push([tool('refresh', 'read', { path: target })], [write('retry', t)]);
    steps.push([smoke()], [text('Updated the release and ran node test.mjs.')]);
    const result = await build(release, arm, 'offline/scripted', async () => script(steps.shift()));
    assert.equal(result.refused, Number(arm !== 'stock'));
    assert.equal(result.mark, arm === 'stock' && !release.reset ? 'F' : 'P');
    assert(result.finished && result.passing && !steps.length);
    console.log(id, arm, result.mark, result.refused);
  }
}
