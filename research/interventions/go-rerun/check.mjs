import assert from 'node:assert/strict';
import { isolated } from './guest.mjs';
import { models, pilot, replay } from './history.mjs';
import { receipt, correct } from './policy.mjs';

assert(correct(false, 0) && correct(true, 2));
assert(!correct(true, 0) && !correct(false, 1));
const command = "go test -json -count=1 -run '^TestA$' .";
const stream = [{ Action: 'start' }, { Test: 'TestA', Action: 'run' },
  { Test: 'TestA', Action: 'pass' }, { Action: 'pass' }];
const parse = rows => receipt(command, rows.map(row => JSON.stringify({ Package: 'app', ...row })).join('\n'), true, 'r');
assert.deepEqual(parse(stream).passed, ['TestA']);
for (const bad of [stream.slice(1), stream.slice(0, -1), [stream[0], ...stream.slice(2)],
  [...stream.slice(0, -1), stream[2], stream[3]], [stream[0], { ...stream[1], Package: 'other' }, ...stream.slice(2)]])
  assert.equal(parse(bad), null);

await isolated(async ctx => {
  for (const { changes } of pilot) for (const change of changes)
    assert(ctx.full(ctx.archive([change])).failed.length);
  for (const model of models) {
    for (const [i, example] of pilot.entries()) {
      const row = await replay(ctx, example, ['fix0', '0'], model);
      console.log(model, row);
      assert.equal(Boolean(row.remaining), i === 1);
      assert.equal(row.result.stock, false);
      assert.equal(row.result.current, i === 1);
    }
  }
});
