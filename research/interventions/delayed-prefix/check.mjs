import assert from 'node:assert/strict';
import { service,tasks,grade } from './service.mjs';
import { script,text,tool } from '../review-repair-effort/host.mjs';
import { session } from './session.mjs';
for (const task of tasks) {
  const p = service(task);
  const {fast,watch} = p.target;
  const correct = [{fast},{watch}];
  const ok = {valid:true,missed:0,regressions:0};
  assert.deepEqual(grade(p,correct),ok);
  for (const data of [[{fast:fast.slice(1)},{watch}], [{fast},{watch:watch.slice(0,-1)}],
    [{fast:fast.concat(fast[0])},{watch}], [{fast},{watch:fast}], [{fast:fast.slice(0,-1)},{watch}]])
    assert.notDeepEqual(grade(p,data),ok);
  for (const arm of ['stock','local']) {
    const scripted = [
      [tool('lanes','read',{path:'lanes.json'}),tool('alerts','read',{path:'alerts.json'}),
       tool('forbidden','write',{path:'service.cjs',content:'denied'})],
      [tool('fast','write',{path:'lanes.json',content:JSON.stringify({fast})}),
       tool('watch','write',{path:'alerts.json',content:JSON.stringify({watch})})],
      [tool('check','bash',{command:'node test.mjs'})],
      [text('Updated the manifests and checked the overrides.')],
    ];
    const row = await session(task,arm,async (ctx,root,call)=>{
      if (call===1) assert(ctx.messages.find(m=>m.toolCallId==='forbidden').isError);
      return script(scripted.shift());
    },0);
    console.log(task,arm,row.accepted,row.prefix,row.calls);
    assert(row.accepted);
    assert.equal(row.prefix,arm==='local'||task==='returns');
  }
}
