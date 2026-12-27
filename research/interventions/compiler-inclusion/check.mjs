import assert from 'node:assert/strict';
import { binaries, diagnosed, probe, versions } from './probe.mjs';
import { calibration, project } from './projects.mjs';
import { checking, listedPaths } from './predict.mjs';

const good = { status: 1, output: 'lib/a.ts(8,21): error TS2322: wrong type' };
assert(diagnosed(good, 'lib/a.ts', 8, 2322));
for (const r of [
  { ...good, status: 0 }, { ...good, output: 'other/' + good.output },
  { ...good, output: good.output.replace('8,', '9,') }, { ...good, output: good.output.replace('2322', '2345') },
]) assert(!diagnosed(r, 'lib/a.ts', 8, 2322));
const listed = listedPaths('/root', '/outside/lib/a.ts\n/root/lib/b.ts\nlib/c.ts\n');
assert(!listed.has('lib/a.ts') && listed.has('lib/b.ts') && listed.has('lib/c.ts'));
assert.equal(checking({ 'tsconfig.json': '{}' }, ['--build']), null);
assert.equal(checking({ 'tsconfig.json': '{"extends":"other"}' }, []), null);
for (const [index, binary] of binaries().entries()) {
  for (const [i, setup] of calibration.entries()) {
    const result = probe(binary, project(setup), Boolean(i));
    console.log(versions[index], i, result);
    assert.deepEqual(result.reference, [i === 0, i === 0]);
    assert.equal(result.stock, false);
    assert.equal(result.lines, i === 0);
  }
}
