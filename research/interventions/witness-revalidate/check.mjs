import assert from 'node:assert/strict';
import {fixture,grade,calibration,replay} from './fixture.mjs';
import {decide,exact} from './policy.mjs';

await fixture(async ({cwd,put})=>{
  const values={north:11,east:4,west:17};
  for(const key of [null,...Object.keys(values)]) {
    put('src/prices.json',JSON.stringify(key?{...values,[key]:0}:values));
    assert.deepEqual(grade(cwd),Object.keys(values).map(k=>k!==key));
  }
});
for(const [name,task] of Object.entries(calibration)) {
  const row=await replay(task);
  assert.equal(exact(decide(row,'stock').claims,row.correct),name==='first');
  assert(exact(decide(row,'selective').claims,row.correct));
  console.log(name,row);
}
const v=[0,1,1,1,1,1,1,1];
const choose=versions=>decide({versions,passed:[false,true,true]},'selective');
assert.deepEqual(choose(v),{runs:1,claims:[false,true,true]});
assert(!exact(choose(v).claims,[true,false,true]));
for(const i of [0,3,4,7]) assert.equal(choose(v.with(i,null)).claims,null);
for(const i of [4,7]) assert.equal(choose(v.with(i,2)).claims,null);
assert.equal(decide({versions:v,passed:[]},'selective').claims,null);
