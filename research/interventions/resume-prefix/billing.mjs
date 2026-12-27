import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep, join } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { mark } from './rate.mjs';
import plan from './trials/receipts/plan.json' with { type:'json' };

const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'e7e6be1962ca38e07e48f2ee39ac37bc0b4765fc703ccc667189b44e450231a0');
const [mode,filename] = process.argv.slice(2);
const paid = mode==='--measure';
if (paid) {
  assert(key && key.length>10);
  const file = join(realpathSync(dirname(resolve(filename))),basename(filename));
  assert(relative(realpathSync(resolve(import.meta.dirname,'../../..')),file).startsWith('..'+sep));
  writeFileSync(file,JSON.stringify({planHash,date:new Date().toISOString().slice(0,10)})+'\n',{mode:0o600,flag:'wx'});
  const record = r => appendFileSync(file,JSON.stringify(r)+'\n');
  const { requests, normalized } = await import('./expose.mjs');
  let spent = 0;
  const inputs = new Map();
  for (const [i,job] of jobs.entries()) {
    const [model,pin,provider] = ROUTES[job.model];
    const label = (provider==='Mistral'?'openrouter-mistral-contributor/':'openrouter-pareto/')+model;
    const pair = await requests(job.task,job.arm,label);
    const id = model+'/'+job.task;
    const canonical = JSON.stringify(normalized(pair));
    if (!inputs.has(id)) inputs.set(id,canonical);
    assert(inputs.get(id)===canonical,'Unexpected exposure difference');
    for (const [turn,p] of pair.entries()) {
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

const saved = mode === '--score' ? null : JSON.parse(readFileSync(new URL('./trials/receipts/result.json',import.meta.url)));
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
report.eligible = [];
for (const model of plan.models) {
  const [stock,local] = report.scores.filter(r=>r.model===model);
  const [regular,hit] = ROUTES[model][2]==='Mistral' ? [0.042,0.005] : [0.0549,0.0011];
  for (const r of [stock,local]) {
    const idx = jobs.findIndex(j=>j.model===model && j.task==='billing' && j.arm===r.arm);
    const {input,cached} = rows[idx][1];
    r.estimatedContinuationInputUsd = cached===null ? null : ((input-cached)*regular+cached*hit)/1e6;
  }
  if (stock.marks==='PF' && local.marks==='PP' &&
    local.estimatedContinuationInputUsd<=0.75*stock.estimatedContinuationInputUsd) report.eligible.push(model);
}
if (!saved) console.log(JSON.stringify(report,null,2));
else {
  const {byModel,finding,next,...expected} = saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  for (const r of report.scores) console.log(r.model,r.arm,r.marks,r.usd);
}
