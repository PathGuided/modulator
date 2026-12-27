import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep, join } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { mark } from './rate.mjs';
import plan from './trials/replica/plan.json' with { type:'json' };

const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
const { jobs:draw,planHash } = assignments(plan);
const jobs = [...new Set(draw.map(j=>j.task))].flatMap((task,i)=>
  (i%2 ? ['local','stock'] : ['stock','local']).map(arm=>draw.find(j=>j.task===task && j.arm===arm)));

assert.equal(planHash,'a4e2d73666083eec3cae3ee038b83b6ae24b1e63e9f6ab044af278cd351d1d28');
const [mode,filename] = process.argv.slice(2);
const paid = mode==='--measure';
if (paid) {
  assert(key && key.length>10);
  const file = join(realpathSync(dirname(resolve(filename))),basename(filename));
  assert(relative(realpathSync(resolve(import.meta.dirname,'../../..')),file).startsWith('..'+sep));
  writeFileSync(file,JSON.stringify({planHash,date:new Date().toISOString().slice(0,10)})+'\n',{mode:0o600,flag:'wx'});
  const record = r => appendFileSync(file,JSON.stringify(r)+'\n');
  const { normalized } = await import('./expose.mjs');
  const { build,settings } = await import('./service.mjs');
  let spent = 0;
  const inputs = new Map();
  for (const [i,job] of jobs.entries()) {
    const [model,pin,provider] = ROUTES[job.model];
    const label = 'openrouter-pareto/'+model;
    const pair = await build(job.task,job.arm,label);
    const id = model+'/'+job.task;
    const canonical = JSON.stringify(normalized(pair));
    if (!inputs.has(id)) inputs.set(id,canonical);
    assert(inputs.get(id)===canonical,'Unexpected exposure difference');
    for (const [turn,p] of pair.entries()) {
      if (turn && settings[job.task][2]) await new Promise(resolve=>setTimeout(resolve,settings[job.task][2]));
      const body = JSON.stringify({...p,model,provider:{only:[pin],allow_fallbacks:false},max_tokens:16384});
      assert(!body.includes(key) && !/auth failed/i.test(body));
      const reserve = ((Buffer.byteLength(body)+2048)*0.06+16384*0.25)/1e6;
      assert(spent+reserve<plan.budgetUsd);
      record({i,turn,stage:'sent',model,pin,reserve});
      const start = Date.now();
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions',{
        method:'POST',body,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},redirect:'error',
      });
      const reply = await response.json();
      assert(response.ok && !reply.error,'Provider failure. Reconcile before continuing.');
      const { usage:u } = reply;
      assert(Number.isFinite(u?.cost) && u.cost>=0);
      spent += u.cost;
      record({i,turn,stage:'billed',provider:reply.provider,model:reply.model,usd:u.cost,
        ms:Date.now()-start,input:u.prompt_tokens,cached:u.prompt_tokens_details?.cached_tokens??null,
        output:u.completion_tokens,stop:reply.choices?.[0]?.finish_reason});
      assert.equal(reply.provider,provider);
      assert.equal(reply.model,model);
      assert(!/auth failed/i.test(JSON.stringify(reply.choices)));
      assert(u.cost<=reserve && spent<plan.budgetUsd);
    }
    console.log(i,job.task,job.arm,spent);
  }
  process.exit(0);
}

const saved = mode === '--score' ? null : JSON.parse(readFileSync(new URL('./trials/replica/result.json',import.meta.url)));
let date = saved?.date, rows = saved?.rows;
if (!saved) {
  const [header,...ledger] = readFileSync(filename,'utf8').trim().split('\n').map(JSON.parse);
  assert(!/auth failed/i.test(JSON.stringify(ledger)));
  assert.equal(header.planHash,planHash);
  date = header.date;
  let spent = 0;
  rows = jobs.map((job,i)=>[0,1].map(turn=>{
    const [model,pin,provider] = ROUTES[job.model];
    const sent = ledger.shift(),bill = ledger.shift();
    assert.deepEqual(sent,{i,turn,stage:'sent',model,pin,reserve:sent.reserve});
    assert.deepEqual([bill.i,bill.turn,bill.model,bill.stage,bill.provider],[i,turn,model,'billed',provider]);
    assert(bill.usd>=0 && bill.usd<=sent.reserve && spent+sent.reserve<plan.budgetUsd);
    spent += bill.usd;
    return bill;
  }));
  assert.equal(ledger.length,0);
}
assert.equal(rows.length,jobs.length);
const outcomes = jobs.map((job,i)=>{
  const pair = rows[i];
  assert.equal(pair.length,2);
  const [model,,provider] = ROUTES[job.model];
  for (const [turn,bill] of pair.entries()) {
    assert.deepEqual([bill.i,bill.turn,bill.model,bill.provider],[i,turn,model,provider]);
    assert(bill.input>0 && (bill.cached===null || (bill.cached>=0 && bill.cached<=bill.input)));
  }
  return {...job,mark:mark(pair),usd:pair[0].usd+pair[1].usd,elapsedMs:pair[0].ms+pair[1].ms};
});
const report = score(plan,{date,planHash,outcomes});
report.rows = rows;
report.totalUsd = sumUsd(report.scores);
const get = (task,arm) => rows[jobs.findIndex(j=>j.task===task && j.arm===arm)];
const regular = plan.tasks.slice(0,6);
const sum = list => list.reduce((s,v)=>s+v,0);
const inCost = r => ((r.input-r.cached)*0.0549+r.cached*0.0011)/1e6;
report.stable = report.scores.map(({arm})=>{
  const pairs = regular.map(task=>get(task,arm));
  const next = pairs.map(p=>p[1]);
  return { arm, marks:pairs.map(mark).join(''), cached:sum(next.map(r=>r.cached)),
    input:sum(next.map(r=>r.input)), output:sum(next.map(r=>r.output)),
    inputUsd:next.some(r=>r.cached===null)?null:sum(next.map(inCost)),
    secondUsd:sumUsd(next), bothUsd:sumUsd(pairs.flat()), secondMs:sum(next.map(r=>r.ms)) };
});
const [stock,local] = report.stable;
const gains = regular.filter((t,i)=>stock.marks[i]==='F' && local.marks[i]==='P').length;
const losses = regular.filter((t,i)=>stock.marks[i]==='P' && local.marks[i]==='F').length;
const cheaper = regular.filter(t=>get(t,'local')[1].usd < get(t,'stock')[1].usd).length;
report.counts = {gains,losses,cheaper};
report.decision = gains>=4 && losses===0 && cheaper>=4 &&
  local.secondUsd<=0.75*stock.secondUsd && local.inputUsd<=0.75*stock.inputUsd &&
  local.bothUsd<stock.bothUsd && report.scores.every(s=>/^[PF]{6}P[PF]$/.test(s.marks))
  ? 'advance' : 'hold';
if (!saved) console.log(JSON.stringify(report,null,2));
else {
  const {finding,next,...expected} = saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  console.log(report.counts,report.decision);
}
