import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {routes} from '../source-twins/probe.mjs';

// The evidence ledger contains compiler outcomes and normalized module digests.
// Require identical audit results for the same module on the same project.
export function verify(plan,log) {
  const {jobs} = assignments(plan);
  const card = score(plan,log);
  const observed = new Map();
  for (const [i,row] of log.outcomes.entries()) {
    const {call,usd,mark,hash,typeOnly,project,consumers,unchanged,...job} = row;
    assert.deepEqual(job,jobs[i]);
    const [model,pin,provider] = Object.values(routes).find(r=>r[0]===row.model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0 && Number.isInteger(call.input) && call.input>0 && Number.isInteger(call.output) && call.output>0);
    if (['I','C'].includes(mark)) {
      assert.deepEqual([hash,typeOnly,project,consumers],Array(4).fill(undefined));
      assert.equal(unchanged,undefined);
      continue;
    }
    assert.match(hash,/^[a-f0-9]{64}$/);
    if (plan.id==='edits') assert.equal(typeof unchanged,'boolean');
    else assert.equal(unchanged,undefined);
    const flags = [typeOnly,project,consumers];
    assert.ok(flags.every(x=>typeof x==='boolean'));
    assert.equal(mark,flags.every(Boolean)?'P':'F');
    if (unchanged!==undefined) flags.push(unchanged);
    const key = row.task+':'+hash;
    if (observed.has(key)) assert.deepEqual(observed.get(key),flags);
    observed.set(key,flags);
  }
  return card;
}

// Only submissions with an actual module on an affected task can be rechecked.
export function verifySupplement(log,targets,supplement) {
  const expected = log.outcomes.flatMap(({task,hash},index)=>hash && targets.has(task)?[index]:[]);
  assert.deepEqual(supplement.results.map(r=>r.index),expected);
  assert.ok(supplement.results.every(r=>['P','F'].includes(r.mark)));
  assert.deepEqual(supplement.changes,supplement.results.filter(r=>log.outcomes[r.index].mark!==r.mark));
  return supplement.changes.length;
}
