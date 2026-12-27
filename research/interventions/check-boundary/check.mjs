import assert from 'node:assert/strict';
import { history,calibration } from './history.mjs';
import { compare,grade } from './evidence.mjs';

for (const task of calibration) {
  const trace = await history(task);
  const rows = compare(trace);
  const marks = Object.values(rows).map(row=>grade(task,row)).join('');
  assert.equal(marks,task==='gate'?'FFPP':'PPPP');
  console.log(task,marks);
  const reference = rows.named;
  for (const corrupt of [
    row=>{ row.bash[0][2]=''; row.attempts=[]; },
    row=>{ row.bash[0][0]='node --test west.test.mjs'; },
    row=>{ row.bash[0][1]=0; },
    row=>{ row.sameSteps=false; },
  ]) {
    const mutant = structuredClone(reference);
    corrupt(mutant);
    assert.equal(grade(task,mutant),'F');
  }
}
