import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize,sumUsd } from '../../trials/registry.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/calibration/'+name+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'cdc3edf5df8f936834dc3ef65baa1beddd8d32ddf1c0b3f38bb0675ce026de2a');
const routes = {
  'deepseek/deepseek-v4.1-flash-1214':['pareto-inference/fp8','Pareto Inference'],
  'mistralai/mistral-5-nano':['mistral/contributor','Mistral'],
};
function verifyLedger(file) {
  const data = readFileSync(file,'utf8');
  assert(!/auth failed/i.test(data));
  const [header,...events] = data.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash,planHash);
  let spent = 0;
  const attempts = jobs.map(({model},i)=>{
    const [pin,provider] = routes[model];
    const usage = {turns:0,usd:0,input:0,output:0,providerMs:0};
    let stop;
    while (events[0]?.stage==='sent') {
      const a = events.shift(), b = events.shift();
      const n = ++usage.turns;
      assert.deepEqual([a.i,a.turn,a.model,a.pin],[i,n,model,pin]);
      assert.deepEqual([b.i,b.turn,b.model,b.provider,b.stage],[i,n,model,provider,'billed']);
      assert(spent+a.reserve<plan.budgetUsd && b.cost>=0 && b.cost<=a.reserve);
      spent += b.cost;
      assert.equal(spent,b.spent);
      usage.usd += b.cost;
      usage.input += b.input;
      usage.output += b.output;
      usage.providerMs += b.ms;
      stop = b.stop;
    }
    const event = events.shift();
    assert.equal(event.i,i);
    for (const [key,value] of Object.entries(usage)) assert.equal(event.outcome[key],value);
    assert.equal(stop==='length',event.outcome.mark==='C');
    const {task,model:actual,arm,repeat,...row} = event.outcome;
    assert.deepEqual({model:actual,task,arm,repeat},jobs[i]);
    return row;
  });
  assert.equal(events.length,0);
  return {date:header.start.slice(0,10),attempts};
}
const saved = process.argv[2] ? null : read('result');
const {date,attempts} = saved ?? verifyLedger(process.argv[2]);
assert.equal(attempts.length,jobs.length);
const outcomes = jobs.map((job,i)=>{
  const row = attempts[i];
  assert.equal(row.mark==='P',row.reason==='pass');
  assert(row.turns>0 && row.providerMs<=row.elapsedMs);
  return {...job,...row};
});
const result = score(plan,{planHash,date,outcomes});
result.totalUsd = sumUsd(result.scores);
for (const arm of result.scores) {
  const selected = outcomes.filter(r=>r.model===arm.model && r.arm===arm.arm);
  for (const key of ['input','output','providerMs','turns','reads','rechecks','searches','rejected']) {
    arm[key] = selected.reduce((sum,r)=>sum+r[key],0);
  }
}
result.attempts = attempts;
if (!saved) console.log(JSON.stringify(result));
else {
  const {byModel,finding,next,...observations} = saved;
  assert.deepEqual(observations,result);
  summarize(plan,saved);
  for (const model of plan.models) {
    const [stock,edges] = result.scores.filter(s=>s.model===model).map(s=>s.marks);
    const wins = [...stock].filter(x=>x==='P').length;
    const eligible = wins===1 && !/[IC]/.test(stock+edges) && edges[stock.indexOf('P')]==='P';
    const retire = wins!==1 && !/[IC]/.test(stock+edges);
    assert.equal(byModel[model].decision,retire?'retire':'hold');
    console.log(model,stock,edges,'eligible',eligible);
  }
  console.log('Total USD',result.totalUsd);
}
