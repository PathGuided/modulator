import assert from 'node:assert/strict';
import { calibration, covers, report } from './fixtures.mjs';
import { render, select } from './selection.mjs';

for (const change of ['type', 'limit', 'presence']) {
  const spec = { ...calibration.receipt, change };
  const reference = report(spec, true);
  const mutant = report(spec);
  assert(!covers(reference.text, mutant.evidence));
  assert(covers(mutant.text, mutant.evidence));
  const [before, after] = mutant.evidence;
  assert(!covers(before, mutant.evidence));
  assert(!covers(after, mutant.evidence));
  assert(!covers(before + '\n' + after.replace('billing', 'assets'), mutant.evidence));
}
for (const [id, spec] of Object.entries(calibration)) {
  const { text, evidence } = report(spec);
  const { stock, preview, extra } = render(text, 'shape');
  assert.equal(covers(stock.text, evidence), id === 'welcome');
  assert(covers(preview, evidence));
  assert.equal(select(text, stock.text.padEnd(4096), 'shape'), '');
  assert.equal(stock.storage_instruction.content, text);
  assert(Buffer.byteLength(preview) <= 4096 && Buffer.byteLength(extra) <= 1024);
}
const ambiguous = report({ ...calibration.receipt, second: true }).text;
assert.equal(render(ambiguous, 'shape').extra, '');
console.log('Reference passed, three mutations rejected. Two calibration reports, stock 1/2, shape 2/2.');
