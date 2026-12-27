import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { report, temporary } from '../../matrix.mjs';
import { grade, matrix } from './replay.mjs';

await temporary(cwd => {
  report(cwd, 8, []);
  for (const formula of ['rates[z] + w', 'rates[0] * w', 'rates[z] * Math.min(w, 9)']) {
    writeFileSync(join(cwd, 'quote.mjs'), "import { rates } from './rates.mjs'; export const quote = (z, w) => " + formula + ';');
    assert.throws(() => execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'matrix.test.mjs'],
      { cwd, encoding: 'utf8' }), err => err.status === 1 && err.stdout.includes('ERR_ASSERTION') && err.stdout.includes('# tests 80'));
  }
  const fixture = report(cwd, 8, [2]);
  assert.ok(grade(fixture, fixture.text));
  for (const token of ['not ok ', 'matrix.test.mjs:6:7', 'expected:', 'actual:']) {
    assert.ok(!grade(fixture, fixture.text.replaceAll(token, 'missing')));
  }
});

for (const id of ['91', '91-44']) {
  const row = await matrix(id);
  console.log(id, row);
  assert.equal(row.stock.stored, id === '91');
  assert.ok(row.retained.stored && row.retained.visible);
}
