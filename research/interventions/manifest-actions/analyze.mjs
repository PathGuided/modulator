import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks,unsupported } from './manifest.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/history/'+name+'.json',import.meta.url)));
const plan=read('plan');
assert.deepEqual(plan.tasks,tasks);
const pass=r=>r.mark==='P';
const count=(xs,predicate)=>xs.filter(predicate).length;

function totals(rows) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  return {
    passes,usd,perPass:passes ? usd/passes : null,
    wrong:count(rows,r=>r.mark==='F'),invalid:count(rows,r=>r.mark==='I'),
    cutoffs:count(rows,r=>r.mark==='C'),
    failures:rows.filter(r=>!pass(r)).map(r=>[r.task,r.mark]),
  };
}

export function analyze(log) {
  const card=score(plan,log);
  const reports=plan.models.map((model,i)=>{
    const rows=log.outcomes.filter(r=>r.model===model);
    for (const r of rows) {
      assert.equal(r.call.provider,['Meta','Tencent'][i]);
      assert.equal(r.call.model,model);
      assert.equal(r.usd,r.call.usd);
      assert.ok(r.usd>0 && r.usd<0.01);
      if (pass(r) || r.mark==='F') {
        if (r.arm==='choice') assert.ok(['add','merge'].includes(r.action));
        else assert.equal(r.action,r.arm);
      }
      if (pass(r) && unsupported.has(r.task)) assert.notEqual(r.action,'add');
    }
    const byArm=arm=>rows.filter(r=>r.arm===arm);
    const merge=totals(byArm('merge')),choice=totals(byArm('choice')),fields=totals(byArm('fields'));
    const pairs=byArm('choice').map(b=>({a:byArm('merge').find(a=>a.task===b.task),b}));
    const gains=count(pairs,({a,b})=>!pass(a)&&pass(b));
    const losses=count(pairs,({a,b})=>pass(a)&&!pass(b));
    const joint=pairs.filter(({a,b})=>pass(a)&&pass(b));
    const cheaper=count(joint,({a,b})=>b.usd<a.usd);
    const feasible=byArm('choice').filter(r=>!unsupported.has(r.task));
    const fallback=byArm('choice').filter(r=>unsupported.has(r.task));
    const correctAdd=count(feasible,r=>r.action==='add' && pass(r));
    const correctFallback=count(fallback,r=>r.action==='merge' && pass(r));
    const savings=choice.perPass && merge.perPass ? 1-choice.perPass/merge.perPass : null;
    const advance=losses===0 && choice.wrong<=merge.wrong && correctAdd>=6 && correctFallback===4 &&
      ((gains>=2 && savings!==null && savings>=0) || (savings>=0.25 && cheaper>=8));
    return {
      model,merge,choice,fields,gains,losses,savings,joint:joint.length,cheaper,
      usedAdd:count(feasible,r=>r.action==='add'),correctAdd,
      usedFallback:count(fallback,r=>r.action==='merge'),correctFallback,advance,
    };
  });
  return {card,reports,calls:log.outcomes.length,usd:sumUsd(log.outcomes)};
}
if (import.meta.main) {
  const {card,...results}=analyze(read('observations'));
  const saved=read('result');
  for (const k of Object.keys(card)) assert.deepEqual(saved[k],card[k]);
  for (const r of results.reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify(results,null,2));
}
