import assert from 'node:assert/strict';
import { appendFileSync,realpathSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,relative,resolve,sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import plan from './trials/pilot/plan.json' with {type:'json'};

const key=process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
const mock=process.argv[3]==='--mock';
assert(mock?!key:key?.length>10);
const {prepare,arms}=await import('./prelude.mjs');
const {session}=await import('./host.mjs');
const {tasks,service}=await import('./service.mjs');
const {payload,validate,reserve,routes,withoutExcerpt}=await import('./provider.mjs');
const {jobs,planHash}=assignments(plan);
assert.equal(planHash,'1afe0043d0919d0aa70f460e3173cf803497180af7860627a3c224a2f7b90a8d');
assert.deepEqual(plan.tasks,tasks);
assert.deepEqual(Object.keys(plan.arms),arms);
assert.deepEqual(plan.models,Object.keys(routes));
const scratch=realpathSync(tmpdir());
assert(relative(resolve(import.meta.dirname,'../../..'),scratch).startsWith('..'+sep));
assert.match(process.argv[2],/^[a-z0-9-]+\.jsonl$/);
const file=join(scratch,process.argv[2]);
writeFileSync(file,JSON.stringify({planHash,start:new Date().toISOString(),mock})+'\n',{flag:'wx',mode:0o600});
const log=r=>appendFileSync(file,JSON.stringify(r)+'\n');
const seeds={},seen=new Map();
for (const id of tasks) seeds[id]=await prepare(id);

function mockResponse(job,turn) {
  const s=service(job.task);
  const args={path:s.second,edits:[{oldText:s.from,newText:s.to}]};
  const choice=turn===1?{finish_reason:'tool_calls',message:{tool_calls:[
    {id:'edit12345',type:'function',function:{name:'edit',arguments:JSON.stringify(args)}}]}}:
    {finish_reason:'stop',message:{content:'Done.'}};
  return {model:job.model,provider:routes[job.model][1],usage:{cost:0,prompt_tokens:1,completion_tokens:1},choices:[choice]};
}

let spent=0;
for (const [i,job] of jobs.entries()) {
  let usd=0,turn=0,invalid;
  const start=Date.now();
  const complete=async(context,root)=>{
    const request=payload(context,root,job.model);
    const body=JSON.stringify(request);
    assert(mock || !body.includes(key));
    if (!turn) {
      const id=job.model+'/'+job.task;
      const base=withoutExcerpt(request);
      if (seen.has(id)) assert(base===seen.get(id),'First exposure changed');
      seen.set(id,base);
    }
    const amount=reserve(body,spent,plan.budgetUsd);
    const pin=request.provider.only[0];
    log({i,stage:'sent',turn:++turn,model:job.model,pin,amount,spent});
    const sent=Date.now();
    let reply;
    if (mock) reply=mockResponse(job,turn);
    else {
      const response=await fetch('https://openrouter.ai/api/v1/chat/completions',{
        method:'POST',redirect:'error',body,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key}});
      assert(response.ok,'Provider failure. Reconcile before continuing.');
      reply=await response.json();
    }
    assert(Number.isFinite(reply.usage?.cost) && reply.usage.cost>=0);
    const {usage}=reply;
    usd+=usage.cost;
    spent+=usage.cost;
    log({i,stage:'billed',turn,provider:reply.provider,model:reply.model,usd:usage.cost,spent,
      input:usage.prompt_tokens,output:usage.completion_tokens,cached:usage.prompt_tokens_details?.cached_tokens??0,
      providerMs:Date.now()-sent,stop:reply.choices?.[0]?.finish_reason});
    const result=validate(reply,job.model,amount);
    if (typeof result!=='string') return result;
    invalid=result;
    throw Error('Unusable response');
  };
  let result;
  try { result=await session(job.task,seeds[job.task][job.arm],complete); }
  catch (error) {
    if (!invalid) throw error;
    result={mark:invalid,turns:turn,elapsedMs:Date.now()-start};
  }
  assert.equal(result.turns,turn);
  if (mock) assert.equal(result.mark,'P');
  log({i,outcome:{...job,...result,usd}});
  console.log(i,job.task,job.arm,result.mark,result.accepted,result.prior,turn,spent);
}
