import assert from 'node:assert/strict';
import { observe } from './fixture.mjs';
import { grade } from './grade.mjs';
for (const task of ['calm', 'tune']) {
  for (const arm of ['stock', 'base', 'stale']) {
    const row = await observe(task, arm);
    const mark = grade(task, row);
    assert.equal(mark, arm === 'stale' && task === 'tune' ? 'F' : 'P');
    console.log(task, arm, mark, row.hits, row.reads.map(r => r.minutes));
    assert.equal(row.hits, Number(arm === 'base'));
    if (mark !== 'P') continue;
    for (const delta of [{ minutes: 50 }, { original: 20 }, { index: 'delay.json' }, { config: true }]) {
      const bad = structuredClone(row);
      Object.assign(bad.reads[1], delta);
      assert.equal(grade(task, bad), 'F');
    }
    assert.equal(grade(task, { ...row, failed: [0] }), 'F');
    assert.equal(grade(task, { ...row, reads: row.reads.slice(1) }), 'F');
  }
}
