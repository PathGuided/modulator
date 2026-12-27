import assert from 'node:assert/strict';
import { calibration, observe, grade } from './fixture.mjs';

for (const arm of ['stock','exported','local']) {
  let score = '';
  for (const task of Object.keys(calibration)) {
    const result = await observe(task,arm,calibration);
    const mark = grade(result);
    console.log(arm, task, mark, result.shared, result.bytes);
    score += mark;
    if (mark==='P') {
      for (const key of ['current','edited','command','prefix','integrity','clean'])
        assert.equal(grade({...result,[key]:false}),'F');
    }
  }
  assert.equal(score,arm==='stock'?'PF':arm==='exported'?'FF':'PP');
}
for (const key of ['stale','skip','changed']) {
  const row = await observe('fault','local',{fault:{[key]:true,rows:64}});
  assert.equal(grade(row),'F');
  if (key === 'stale') assert(!row.integrity && !row.current);
  if (key === 'changed') assert(!row.prefix);
  if (key === 'skip') assert(!row.edited);
  console.log('rejected',key);
}
