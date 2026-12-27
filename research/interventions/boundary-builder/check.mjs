import assert from 'node:assert/strict';
import { tasks,command,service,grade } from './service.mjs';
import { arms,prepare } from './prelude.mjs';
import { session } from './host.mjs';
import { reserve,routes,validate,payload,withoutExcerpt } from './provider.mjs';

for (const id of tasks) {
  const s=service(id);
  assert(grade(id,s.goal));
  const other=JSON.parse(s.goal[s.second]);
  if (id==='dispatch') other.r04='D8';
  else other.basic=2880;
  const faults=[
    {...s.seeded},
    {...s.goal,[s.first]:s.files[s.first]},
    {...s.goal,[s.second]:JSON.stringify(other)},
    {...s.goal,[s.second]:s.goal[s.second].replace(s.to,id==='dispatch'?'"r05": "D7"':'"plus": 48')},
  ];
  for (const bad of faults) assert(!grade(id,bad));
  const seeds=await prepare(id);
  const call=(name,args,k)=>({id:'fixture'+k,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const edit = path => call('edit',{path,edits:[{oldText:s.from,newText:s.to}]},3);
  const seen=new Map();
  for (const [i,arm] of arms.entries()) {
    let n=0;
    const model=Object.keys(routes)[i%2];
    const out=await session(id,seeds[arm],async(context,root)=>{
      for (const family of Object.keys(routes)) {
        const body=payload(context,root,family);
        assert.deepEqual(body.provider,{only:[routes[family][0]],allow_fallbacks:false});
        assert.equal(body.reasoning.effort,'low');
        if (!n) {
          const base=withoutExcerpt(body);
          if (seen.has(family)) assert(base===seen.get(family),'Initial message differs');
          else seen.set(family,base);
        }
      }
      const steps=[
        [call('bash',{command:command+'; false'},1),call('read',{path:'../outside'},2),edit('consumer.cjs'),call('read',{path:s.first},4)],
        [edit(s.second)],
        [call('bash',{command},5)],
      ];
      const tool_calls=steps[n++];
      const choice=tool_calls?{finish_reason:'tool_calls',message:{tool_calls}}:{finish_reason:'stop',message:{content:'Completed.'}};
      const response={choices:[choice],usage:{cost:0.0003,prompt_tokens:1600,completion_tokens:80},model,provider:routes[model][1]};
      const amount=reserve(JSON.stringify(payload(context,root,model)),0,0.25);
      assert.throws(()=>reserve('x',0.249,0.25));
      assert.throws(()=>validate({...response,provider:'other'},model,amount));
      assert.throws(()=>validate({...response,model:'other'},model,amount));
      assert.throws(()=>validate({...response,usage:{...response.usage,cost:1}},model,amount));
      assert.equal(validate({...response,choices:[{finish_reason:'length'}]},model,amount),'C');
      return validate(response,model,amount);
    });
    assert.equal(out.mark,'P');
    assert.equal(out.accepted,true);
    assert.equal(out.prior,0);
    assert.deepEqual(out.actions.map(a=>a[1]),['invalid','invalid','invalid','read','edit','green']);
  }
  let retriedIndex=0;
  const retried=await session(id,seeds.stock,async()=>{
    const actions=['bash','edit','done'];
    const step=actions[retriedIndex++];
    return {role:'assistant',content:step==='done'?[{type:'text',text:'Done'}]:[{type:'toolCall',name:step,
      id:'fake'+retriedIndex,arguments:step==='bash'?{command}:JSON.parse(edit(s.second).function.arguments)}]};
  });
  assert.equal(retried.accepted,true);
  assert.equal(retried.prior,1);
  assert.equal(retried.mark,'F');
  console.log(id,'4 mutants rejected, 3 positive mocks, negative rerun control, route and spend guards');
}
