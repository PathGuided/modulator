import assert from 'node:assert/strict';
import { build, jobs } from './pair.mjs';
import { normalize } from './normalize.mjs';
import { wire } from '../review-repair-effort/wire.mjs';
import { script, text } from '../review-repair-effort/host.mjs';
for (const job of Object.values(jobs)) {
  let first;
  for (const arm of ['stock','record']) {
    const result = await build(job, async (context,root,notice)=>{
      const base = normalize(wire(context,'low',root),notice,arm);
      if (first) assert.deepEqual(base,first);
      first = base;
      return script([text('Done.')]);
    },{arm, budget:0.3});
    assert.equal(result.mark,'F');
    console.log(job.site,arm,'observed failure');
  }
}
