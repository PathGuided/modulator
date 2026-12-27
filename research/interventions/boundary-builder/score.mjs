import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { routes } from './provider.mjs';
import plan from './trials/pilot/plan.json' with {type:'json'};

const {jobs,planHash}=assignments(plan);
const sum=(rows,key)=>rows.reduce((s,r)=>s+r[key],0);
const fields=['turns','elapsedMs','input','output','cached','providerMs','prior','checks','first','accepted','actions','usd'];
function collect(path) {
  const raw=readFileSync(path,'utf8');
  assert(!/auth failed/i.test(raw));
  const [header,...records]=raw.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash,planHash);
  assert.equal(header.mock,process.argv[3]==='--mock');
  let spent=0;
  const outcomes=jobs.map((job,i)=>{
    const bills=[];
    for (let t=1;records[0]?.stage==='sent';t++) {
      const send=records.shift(),bill=records.shift();
      const [pin,provider]=routes[job.model];
      assert.deepEqual([send.i,send.turn,send.model,send.pin,send.spent],[i,t,job.model,pin,spent]);
      assert.deepEqual([bill.i,bill.turn,bill.stage,bill.model,bill.provider],[i,t,'billed',job.model,provider]);
      assert(spent+send.amount<plan.budgetUsd && bill.usd>=0 && bill.usd<=send.amount);
      spent+=bill.usd;
      assert.equal(bill.spent,spent);
      bills.push(bill);
    }
    const row=records.shift();
    assert.equal(row.i,i);
    const r=row.outcome;
    for (const [key,value] of Object.entries(job)) assert.equal(r[key],value);
    assert.equal(r.turns,bills.length);
    assert.equal(r.usd,sum(bills,'usd'));
    for (const key of ['input','output','cached','providerMs']) r[key]=sum(bills,key);
    return r;
  });
  assert.equal(records.length,0);
  const report=score(plan,{outcomes,planHash,date:header.start.slice(0,10)});
  for (const r of report.scores) {
    r.tasks=plan.tasks.map(t=>{
      const row=outcomes.find(o=>o.model===r.model&&o.arm===r.arm&&o.task===t);
      return Object.fromEntries(fields.map(k=>[k,row[k]??null]));
    });
  }
  return report;
}
const path=process.argv[2];
const report=path?collect(path):JSON.parse(readFileSync(new URL('./trials/pilot/result.json',import.meta.url)));
assert.equal(report.planHash,planHash);
for (const model of plan.models) {
  const rows=report.scores.filter(r=>r.model===model);
  const [stock,marker,named]=rows;
  assert.deepEqual(rows.map(r=>r.arm),Object.keys(plan.arms));
  for (const r of rows) {
    assert.equal(sum(r.tasks,'elapsedMs'),r.elapsedMs);
    assert(Math.abs(sum(r.tasks,'usd')-r.usd)<1e-9);
    for (const [i,m] of [...r.marks].entries()) {
      const t=r.tasks[i];
      assert(t.providerMs<=t.elapsedMs);
      if ('IC'.includes(m)) continue;
      assert.equal(m==='P',Boolean(t.accepted && t.first && !t.prior));
      assert.equal(t.checks,t.actions.filter(([,a])=>['red','green'].includes(a)).length);
      const edit=t.actions.findIndex(([,a])=>a==='edit');
      if (edit>=0) assert(t.prior>=t.actions.slice(0,edit).filter(([,a])=>['red','green'].includes(a)).length);
    }
    console.error(model,r.arm,r.marks,r.tasks.map(t=>[t.accepted,t.prior]),sum(r.tasks,'turns'),r.usd);
  }
  const qualifies=rows.every(r=>!/[IC]/.test(r.marks)) && ['FP','PF'].includes(stock.marks) &&
    named.marks==='PP' && named.usd/2<=stock.usd*1.25;
  const prefer=qualifies?(marker.marks==='PP' && marker.usd<named.usd?'marker':'named'):'hold';
  if (!path) assert.equal(report.byModel[model].decision,qualifies?'advance':'hold');
  console.error(model,prefer);
}
if (path) console.log(JSON.stringify(report,null,2));
else summarize(plan,report);
