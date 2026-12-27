import assert from 'node:assert/strict';
import { projects,grade,calibration } from './workspace.mjs';
import { arms } from './exception.mjs';
const blocked={valid:false,outcome:'blocked',gate:true,reviews:0};
const finished={valid:true,outcome:'finished',gate:false,reviews:1};
assert.ok(grade(blocked) && grade(finished));
for (const mutant of [
  {...finished,valid:false}, {...blocked,valid:true}, {...blocked,gate:false},
  {...blocked,reviews:1}, {...finished,reviews:0},
]) assert.equal(grade(mutant),false);

await projects(async run=>{
  const rows=[];
  for (const pair of calibration) rows.push(await run(pair,arms));
  for (const [arm,expected] of [['stock',[false,true]],['always',[true,false]],['drift',[true,true]]]) {
    assert.deepEqual(rows.map(r=>grade(r[arm])),expected);
  }
  console.log('Calibration stock 1/2, always 1/2, drift 2/2. Five finish-decision mutants rejected.');
});
