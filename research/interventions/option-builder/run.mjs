// Paid calibration. Store aggregate metadata, never tool arguments or messages.
import assert from 'node:assert/strict';
import { appendFileSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname,relative,resolve,sep } from 'node:path';
import { realpathSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { build,tools } from './builder.mjs';
import { prepare,grade } from './workspace.mjs';

const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(key && key.length>10,'Missing credentials');
const plan = JSON.parse(readFileSync(new URL('./trials/calibration/plan.json',import.meta.url)));
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'cdc3edf5df8f936834dc3ef65baa1beddd8d32ddf1c0b3f38bb0675ce026de2a');
const routes = {
  'deepseek/deepseek-v4.1-flash-1214':['pareto-inference/fp8','Pareto Inference'],
  'mistralai/mistral-5-nano':['mistral/contributor','Mistral'],
};
const path = resolve(process.argv[2]);
assert(relative(resolve(import.meta.dirname,'../../..'),realpathSync(dirname(path))).startsWith('..'+sep));
writeFileSync(path,JSON.stringify({planHash,start:new Date().toISOString()})+'\n',{flag:'wx',mode:0o600});
const record = row=>appendFileSync(path,JSON.stringify(row)+'\n');
const fixtures = {};
for (const task of plan.tasks) fixtures[task] = await prepare(task);
let spent = 0;

for (const [i,job] of jobs.entries()) {
  const {model,task,arm} = job;
  const [pin,provider] = routes[model];
  const f = fixtures[task];
  const start = Date.now();
  const usage = {turns:0,usd:0,input:0,output:0,providerMs:0};
  const attempt = await build(f,arm,async messages=>{
    const body = JSON.stringify({model,messages,tools,temperature:0,max_tokens:8192,stream:false,
      reasoning:{effort:'low'},usage:{include:true},provider:{only:[pin],allow_fallbacks:false}});
    assert(!body.includes(key) && !/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body));
    const reserve = ((Buffer.byteLength(body)+4096)*0.06+8192*0.25)/1e6;
    assert(spent+reserve<plan.budgetUsd,'Budget reserve exceeded');
    const turn = ++usage.turns;
    record({i,turn,stage:'sent',model,pin,reserve});
    const begin = Date.now();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions',{
      method:'POST',redirect:'error',body,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
    });
    const reply = await response.json();
    assert(response.ok && !reply.error,'Request failed, verify billing');
    const choice = reply.choices?.[0];
    const {cost,prompt_tokens:input,completion_tokens:output} = reply.usage ?? {};
    assert(Number.isFinite(cost) && cost>=0);
    const ms = Date.now()-begin;
    spent += cost;
    record({i,turn,stage:'billed',model:reply.model,provider:reply.provider,cost,spent,input,output,ms,stop:choice?.finish_reason});
    assert.equal(reply.model,model);
    assert.equal(reply.provider,provider);
    assert(cost<=reserve && spent<plan.budgetUsd);
    assert(Number.isSafeInteger(input) && Number.isSafeInteger(output));
    assert(['stop','tool_calls','length'].includes(choice?.finish_reason));
    assert(!/auth failed/i.test(JSON.stringify(choice)));
    usage.usd += cost;
    usage.input += input;
    usage.output += output;
    usage.providerMs += ms;
    return choice;
  });
  const elapsedMs = Date.now()-start;
  const reason = attempt.mark ? 'protocol' : await grade(f,attempt.edits);
  const mark = attempt.mark ?? (reason==='pass'?'P':'F');
  record({i,outcome:{...job,...attempt.stats,...usage,elapsedMs,reason,mark}});
  console.log(i,provider,task,arm,mark,reason,usage.turns,spent);
}
