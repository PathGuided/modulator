import assert from 'node:assert/strict';
import { compilers, predict, versions } from './context.mjs';
import { calibration, project } from './projects.mjs';
import { detected, probe } from './probe.mjs';

const correct = { status: 1, output: 'app.ts(4,11): error TS2322: type incompatible' };
const edit = { file: 'app.ts', line: 4 };
assert(detected(correct, edit));
for (const mutant of [
  { ...correct, status: 0 },
  { ...correct, output: 'other/' + correct.output },
  { ...correct, output: correct.output.replace('4,', '5,') },
  { ...correct, output: correct.output.replace('2322', '2304') },
]) assert(!detected(mutant, edit));

for (const [index, compiler] of (await compilers()).entries()) {
  for (const [i, spec] of calibration.entries()) {
    const r = probe(compiler, project(spec));
    const predictions = predict(r.stock, r.rows);
    console.log(versions[index], i, r);
    assert.deepEqual(r.oracle, [[true, true], [!i, !i]]);
    assert(r.stock);
    assert.equal(predictions.stable, !i);
  }
}
