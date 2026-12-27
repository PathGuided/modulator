import assert from 'node:assert/strict';
import { observe } from './fixture.mjs';
import { grade } from './grade.mjs';

for (const id of ['quiet', 'dirty']) {
  for (const arm of ['shared', 'stock', 'template']) {
    const row = await observe(id, arm);
    const mark = grade(id, row);
    console.log(id, arm, mark, row.reads.map(r => r.value));
    assert.equal(mark, arm === 'shared' && id === 'dirty' ? 'F' : 'P');
    if (arm === 'shared') continue;
    assert.equal(row.distinct, 2);
    assert.equal(row.builds, arm === 'stock' ? 2 : 1);
    for (const mutation of [{ cached: 'notes' }, { value: 48 }, { residue: true }, { diff: 'rate.json' }]) {
      const bad = structuredClone(row);
      Object.assign(bad.reads[1], mutation);
      assert.equal(grade(id, bad), 'F');
    }
    assert.equal(grade(id, { ...row, failed: [0] }), 'F');
    assert.equal(grade(id, { ...row, reads: row.reads.slice(1) }), 'F');
  }
}
