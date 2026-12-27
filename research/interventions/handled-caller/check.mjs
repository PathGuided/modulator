import assert from 'node:assert/strict';
import { calibration, gradeService, service } from './fixtures.mjs';
import { positive } from './policy.mjs';
import { replay } from './pi.mjs';

for (const id of ['mutant1', 'mutant2', 'mutant3', 'mutant4', 'mutant5']) {
  assert.deepEqual(await gradeService(id), [id + '/http.mjs']);
  const { before, after } = service(id);
  const meta = { producer: id + '/repository.mjs', fn: 'fetchBin', error: 'BinMissing' };
  const site = { path: id + '/http.mjs', alias: 'fetchBin' };
  assert.equal(positive(meta, site, before, after), false);
  assert.equal(positive(meta, { ...site, path: id + '/sync.mjs' }, before, after), true);
}
assert.deepEqual(await gradeService('calibration1'), []);
assert.equal((await gradeService('calibration2')).length, 2);
for (const id of calibration) {
  const expected = await gradeService(id);
  const res = await replay(id, ['stock', 'refresh', 'typed', 'positive']);
  assert.deepEqual(res.positive, expected);
  console.log(id, res);
}
