import assert from 'node:assert/strict';
import { workspace } from './fixture.mjs';
import { run } from './host.mjs';

for (const patch of [
  { 0: 'missing', 1: 'exit', 2: 'duplicate', 3: 'missing', 5: 'rename' },
  { 0: 'missing', 1: 'exit', 2: 'duplicate', 3: 'missing', 7: 'brace' },
]) {
  workspace(['packages', patch, true], (state, truth) => {
    const stock = run(state, 'stock');
    const batch = run(state, 'batch');
    const priority = run(state, 'priority');
    assert.equal(priority.calls, 1);
    assert.equal(priority.fallbacks, 0);
    assert.deepEqual(priority.tests, truth.tests);
    assert.equal(priority.syntax.length + priority.imports.length, 4);
    assert.equal(truth.syntax.length + truth.imports.length, 5);
    assert.equal(batch.calls, 1);
    assert.equal(batch.fallbacks, 0);
    assert.deepEqual(batch.tests, truth.tests);
    for (const kind of ['syntax', 'imports']) {
      assert.ok(stock[kind].every(path => priority[kind].includes(path)));
      assert.ok(priority[kind].every(path => truth[kind].includes(path)));
      console.log(kind, {
        priority: priority[kind],
        stock: stock[kind], batch: batch[kind],
        missing: truth[kind].filter(path => !batch[kind].includes(path)),
        displaced: stock[kind].filter(path => !batch[kind].includes(path)),
      });
    }
  });
}
