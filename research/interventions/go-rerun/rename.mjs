// Post hoc. Would literally following the repeat request reveal a defect
// after a test rename? This never contributes to the registered marks.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { read } from '../go-diagnostic-repair/workspace.mjs';
import { isolated } from './guest.mjs';
import { panel } from './history.mjs';

await isolated(({ archive, test }) => {
  for (const { changes, names: [a, b] } of panel) {
    // Same bytes as renamed-broken after the first fix.
    const cwd = archive([changes[1]]);
    const file = 'command_test.go';
    const source = read(cwd, file);
    const prefix = 'func ' + b + '(';
    assert.equal(source.split(prefix).length, 2);
    const renamed = b + 'Renamed';
    writeFileSync(join(cwd, file), source.replace(prefix, 'func ' + renamed + '('));
    const repeat = test(cwd, '^(' + a + '|' + b + ')$');
    assert.equal(repeat.exitCode, 0);
    assert.deepEqual(repeat.passed, [a]);
    const updated = test(cwd, '^(' + a + '|' + renamed + ')$');
    assert.equal(updated.exitCode, 1);
    assert.deepEqual(updated.failed, [renamed]);
  }
  console.log('All four old selectors passed with one test. Each updated selector exposed the renamed failure.');
});
