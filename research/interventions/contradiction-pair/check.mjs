import assert from 'node:assert/strict';
import { build,jobs,check,edit,target } from './pair.mjs';
import { script,text,tool } from '../review-repair-effort/host.mjs';
import { wire } from '../review-repair-effort/wire.mjs';

const fix = ()=>edit('repair','site.json','"gray"','"blue"');
const answers = [];
const run = async (job,steps)=>{
  let calls = 0;
  const result = await build(job,async (context,root)=>{
    const payload = wire(context,'low',root);
    const latest = payload.messages.at(-1);
    assert.deepEqual(payload.tools.map(t=>t.function.name),['bash','read','edit']);
    assert.ok(payload.tools[0].function.parameters.properties.command.enum.includes(target));
    if (!calls++) {
      const failure = payload.messages.find(m=>m.tool_call_id==='verify');
      const success = payload.messages.find(m=>m.tool_call_id==='baseline');
      assert.match(failure.content,/gray/);
      assert.match(failure.content,/blue/);
      assert.ok(success);
      const status = failure.content.match(/gray|blue/g);
      answers.push(status);
    }
    if (latest.tool_call_id==='forbidden') assert.match(latest.content,/Not run. Use only/);
    if (latest.tool_call_id==='outside') assert.match(latest.content,/Only release.json/);
    const step = steps.shift();
    assert.ok(step,'Unexpected extra request');
    return script([step]);
  });
  assert.equal(steps.length,0);
  return result;
};
for (const job of Object.values(jobs)) {
  const reference = await run(job,[check('retry'),...(job.drift?[fix(),check('again')]:[]),text('Done.')]);
  assert.equal(reference.mark,'P');
  assert.equal(reference.firstRetry,!job.drift);
  assert.equal(reference.edits,Number(job.drift));
  assert.deepEqual(reference.sequence,job.drift?[false,true]:[true]);
  const premature = await run(job,[text('Done.')]);
  assert.equal(premature.mark,'F');
  assert.equal(premature.correct,!job.drift);
  console.log(job.site,'retry',reference.sequence,'early finish',premature);
}
assert.ok(answers.every(entry=>JSON.stringify(entry)===JSON.stringify(answers[0])));
const collateral = await run(jobs.mill,[fix(),edit('notify','site.json','"ops"','"qa"'),check('again'),text('Done.')]);
assert.equal(collateral.mark,'F');
assert.ok(collateral.fresh && !collateral.correct);
const stale = await run(jobs.mill,[fix(),text('Done.')]);
assert.equal(stale.mark,'F');
assert.ok(stale.correct && !stale.fresh);
const limits = await run(jobs.quay,[tool('forbidden','bash',{command:'node --version'}),
  tool('outside','read',{path:'discovery.test.mjs'}),check('retry'),text('Done.')]);
assert.equal(limits.mark,'P');
console.log('Collateral edit, unverified repair, fixed command allowlist and file restrictions checked.');
