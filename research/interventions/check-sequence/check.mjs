import assert from 'node:assert/strict';
import { wire } from '../review-repair-effort/wire.mjs';
import { normalize } from './normalize.mjs';
import { text, script } from '../review-repair-effort/host.mjs';
import { projects, correct } from './jobs.mjs';
import { build, recount, shell } from './build.mjs';
import { note } from './history.mjs';

const spec = projects.amber;
function run(index, passed=true, revision='rev') {
  const command = spec.commands[index];
  return { type:'tool_result', role:'build', tool:'bash', command, is_error:!passed,
    observations:{test_runs:[{passed,command,revision_sha256:revision}]} };
}
const edit = { type:'tool_result', role:'build', tool:'edit', is_error:false };
const ready = [run(0),run(1),run(1),run(0)];
assert(recount(spec,ready).confirmed);
for (const incorrect of [ready.slice(0,3), [...ready,run(1,false)], [...ready,edit], [run(0),run(0),run(0),run(1)]]) {
  assert(!recount(spec,incorrect).confirmed);
}
const n = note([...ready,run(1,false),run(1)],'count');
assert(n.includes('pass pass fail pass  (consecutive passes shown: 1)'));
for (const stop of [edit,run(0,true,'other'),{...run(0), observations:{} }]) {
  assert.equal(note([...ready,stop,run(0),run(1)],'count'),'');
}
for (const [name, job] of Object.entries(projects)) {
  assert(correct(job,job.target));
  for (const bad of ['client.json','service.json','release.md']) {
    assert(!correct(job,{...job.target,[bad]:bad.endsWith('md')?'':job.files[bad]}));
  }
  let first;
  for (const arm of ['stock','last','count']) {
    const steps = arm !== 'stock' && name === 'amber' ? [[shell('confirm',job.commands[1])]] : [];
    steps.push([text('Both checks verified.')]);
    const result = await build(job,arm,async (ctx,root,{marker,length})=>{
      if (ctx.messages.length === length + Number(Boolean(marker))) {
        const payload = normalize(wire(ctx,'low',root),{marker,length},arm);
        if (first) assert.deepEqual(payload,first);
        first = payload;
      }
      if (arm === 'stock') assert.equal(marker,'');
      else {
        assert.equal(ctx.messages[length].content,marker);
        assert.equal(marker.includes('consecutive passes shown'),arm === 'count');
      }
      return script(steps.shift());
    });
    assert.equal(result.mark,arm==='stock' && name==='amber'?'F':'P');
    assert(result.finished && result.exact && !steps.length);
    console.log(name,arm,result.count,result.mark);
  }
}
