import assert from 'node:assert/strict';
import { calibration,grade,trial } from './reports.mjs';
import { preserve } from './preserve.mjs';

const header = 'src/unit.c:3:8: error: incompatible types';
const body = '    3 | record->size = data;';
const raw = [header,body,'      |        ^'].join('\n');
const data = { raw,wanted:[body],headers:[header] };
const stock = { route:'compact',visible:'[L1] '+header };
const valid = stock.visible+'\n[source L2] '+body;
assert.equal(grade(valid,data,stock).mark,'P');
assert.equal(grade(stock.visible,data,stock).mark,'F');
for (const mutant of [valid.replace('size','limit'),valid.replace('L2','L8'),
  valid+'\n[source L3] unexpected line']) assert.equal(grade(mutant,data,stock).mark,'F');
assert.throws(() => grade(valid.replace('src/unit.c','src/other.c'),data,stock));
assert.throws(() => grade(valid+'\n[source L3] '+'λ'.repeat(4100),data,stock));
assert.equal(preserve(raw,stock,'gutter'),valid);
for (const bad of [raw.replace('3 |','4 |'),raw.replace('^',' '),raw.replace('3:8','4:8'),raw+'\n[flags 1] bogus']) {
  assert.equal(preserve(bad,stock,'gutter'),stock.visible);
}
const [noisy,small] = await Promise.all(calibration.map(trial));
assert.deepEqual([noisy.outputs.stock.mark,small.outputs.stock.mark],['F','P']);
assert.deepEqual([noisy.outputs.gutter.mark,small.outputs.gutter.mark],['P','P']);
console.log('Calibration 1/2 stock, 2/2 gutter. Source, location, extra-line, size and header mutations passed.');

// Extra stock-strength control outside the registered matrix.
const intact = await trial(['keep',54,4,'early']);
assert.equal(intact.route,'compact');
assert.equal(intact.outputs.stock.intact,4);
assert.deepEqual(intact.outputs.gutter,intact.outputs.stock);
console.log('All four early assignments remained intact.');
