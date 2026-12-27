import assert from 'node:assert/strict';
import { wire, mayStart, reserve } from './wire.mjs';
import { grade, manifests, services } from './services.mjs';
import { limitShell, script, session, text, tool } from './host.mjs';

assert.ok((1048576 * 0.0549 + 384000 * 0.2196) / 1e6 < reserve);
assert.ok(mayStart(0.15, 0.30));
assert.ok(!mayStart(0.151, 0.30));
for (const command of ['node test.mjs; pwd', 'ls \n cat .git/config', 'git diff HEAD | cat', 'node service.mjs', ['ls']]) {
  assert.equal(limitShell(tool('1', 'bash', { command })).arguments.command, '');
}

for (const service of Object.values(services)) {
  const ok = { missed: 0, regressions: 0 };
  assert.deepEqual(grade(service, service.fixed), ok);
  assert.equal(grade(service, service.base).regressions, 0);
  for (const mutate of service.mutants) {
    const candidate = structuredClone(service.fixed);
    mutate(candidate);
    assert.notDeepEqual(grade(service, candidate), ok);
  }
  let initial;
  for (const arm of ['max', 'low']) {
    const steps = [
      [tool('source', 'read', { path: 'service.mjs' }), tool('outside', 'read', { path: '../no' }),
        tool('unsafe', 'write', { path: 'test.mjs', content: 'blocked' })],
      Object.entries(manifests(service.fixed)).map(([path, content], i) => tool('patch' + i, 'write', { path, content })),
      [tool('verify', 'bash', { command: 'node test.mjs' })], [text('Repaired and checked the service.')]
    ];
    const result = await session(service, arm, (ctx, level, root) => {
      const { reasoning, ...payload } = wire(ctx, level, root);
      assert.equal(reasoning.effort, arm);
      assert.deepEqual(payload.provider, { only: ['pareto-inference/fp8'], allow_fallbacks: false });
      if (steps.length === 4) {
        initial ??= payload;
        assert.deepEqual(payload, initial);
      }
      assert.equal(level, arm);
      if (steps.length === 3) assert.deepEqual(ctx.messages.slice(-3).map(m => m.isError), [false, true, true]);
      if (steps.length === 1) assert.equal(ctx.messages.at(-1).isError, false);
      return script(steps.shift());
    });
    assert.equal(result.mark, 'P', JSON.stringify(result));
  }
}
