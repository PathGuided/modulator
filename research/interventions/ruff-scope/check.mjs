import assert from 'node:assert/strict';
import { examples, executables, grade, probe, versions } from './probe.mjs';

const correct = { after: examples.sample, codes: ['F401', 'F821'], status: 1, collateral: false };
assert(grade(correct));
assert(grade({ ...correct, after: examples.fixed, codes: ['F821'] }, true));
for (const changes of [
  { after: examples.fixed }, { codes: [] }, { status: 0 }, { codes: ['F401'] }, { collateral: true },
]) assert(!grade({ ...correct, ...changes }));

for (const [i, path] of executables().entries()) {
  for (const only of [false, true]) {
    const files = { 'ruff.toml': 'fix-only = ' + only + '\n', 'lib/ruff.toml': 'fix-only = ' + !only + '\n' };
    const trace = probe(path, { files });
    console.log(versions[i], only, trace);
    assert(probe(path, { files, options: ['--no-fix', '--no-fix-only'] }).inspection);
    assert(probe(path, { files, options: ['--fix', '--no-fix-only'] }).repair);
  }
}
for (const path of executables()) {
  const root = { 'pyproject.toml': '[tool.ruff]\nfix-only = true\n' };
  for (const files of [root, { 'pyproject.toml': '[tool.ruff]\nfix = true\n' }]) {
    const result = probe(path, { files, target: 'src/queue.py' });
    assert(result.source);
    assert.equal(result.wrote, files === root);
    assert.equal(result.mode, result.wrote);
    assert.equal(result.inspection, !result.wrote);
  }
}
