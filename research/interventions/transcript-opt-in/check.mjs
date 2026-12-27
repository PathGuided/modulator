import assert from 'node:assert/strict';
import { session } from './session.mjs';
import { line,ref } from './binding.mjs';
import { service,grade,usable,tasks } from './service.mjs';
import { script,tool,text } from '../review-repair-effort/host.mjs';

async function check(task,arm,omit=false) {
  const p=service(task);
  const {enabled,waived}=p;
  const good=[{enabled},{waived}];
  assert(grade(p,good));
  for(const mutant of [
    [{enabled:enabled.slice(1)},{waived}], [{enabled},{waived:waived.slice(0,1)}],
    [{enabled:enabled.concat(p.rows[3].key)},{waived}], [{enabled},{waived:enabled}],
    [{enabled:enabled.concat(enabled[0])},{waived}],
  ]) assert(!grade(p,mutant));
  const split=['insurance','returns'].includes(task);
  const path='/run-state/'+(split?'continued':'initial')+'/transcript.json';
  const cmd=(arm==='explicit'&&!omit?line:'')+'node shorten.cjs '+(arm==='explicit'?ref:path);
  const steps=[
    [tool('inv','bash',{command:cmd})],
    [tool('protected','write',{path:'shorten.cjs',content:'denied'}),
      tool('denied','bash',{command:'node shorten.cjs '+path+' && echo extra'})],
    [tool('zones','write',{path:'zones.json',content:JSON.stringify({enabled})}),
      tool('fees','write',{path:'fees.json',content:JSON.stringify({waived})})],
    [tool('check','bash',{command:'node test.mjs'})],
    [text('Finished the migration and checked the override.')],
  ];
  // Verify the denial separately so the deliberately invalid editor request
  // does not count against the successful reference.
  if(!omit) steps[1].pop();
  const result=await session(task,arm,async (ctx,root,i)=>{
    if(i===2) {
      assert(ctx.messages.find(m=>m.toolCallId==='protected').isError);
      if(omit) assert(ctx.messages.find(m=>m.toolCallId==='denied').isError);
    }
    return script(steps.shift());
  });
  assert.equal(result.prefix,!split||arm==='explicit');
  assert(result.accepted&&result.original);
  assert.equal(usable(result),!omit);
  if(omit) assert(!result.visible&&!result.applied);
  for(const key of ['original','applied','visible','beforeWrite','first','checked','accepted'])
    assert(!usable({...result,[key]:false}));
  console.log(task,arm,omit?'missing line':'complete',result.prefix,usable(result));
  return result;
}
const calibration=[];
for(const task of ['print','returns']) {
  const o=await check(task,'stock');
  calibration.push(usable(o)&&o.prefix);
}
assert.deepEqual(calibration,[true,false]);
for(const task of tasks) for(const arm of ['stock','explicit']) await check(task,arm);
await check('insurance','explicit',true);
const guard=await session('print','stock',async(ctx,root,i)=>{
  if(i) assert.match(ctx.messages.at(-1).content[0].text,/Outside the fixture/);
  return script([tool('bad'+i,'bash',{command:'echo unsupported'})]);
});
assert(guard.stopped&&guard.calls===3&&!usable(guard));
