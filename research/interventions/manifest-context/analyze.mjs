import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks,history } from '../manifest-actions/manifest.mjs';
import { context } from './sections.mjs';

const read=name=>JSON.parse(readFileSync(new URL('./trials/sections/'+name+'.json',import.meta.url)));
const plan=read('plan');
assert.deepEqual(plan.tasks,tasks);
const pass=r=>r.mark==='P';
const count=(xs,p)=>xs.filter(p).length;

// Coverage is measured after selection. A new field cannot be in the input.
function omitted(row) {
  const {before,after}=history(row.task);
  return Object.keys(before).filter(k=>!row.fields.includes(k)&&!isDeepStrictEqual(before[k],after[k]));
}
function summary(rows,arm) {
  const group=rows.filter(r=>r.arm===arm);
  const passes=count(group,pass);
  const usd=sumUsd(group);
  return {
    passes,usd,perPass:passes?usd/passes:null,
    input:group.reduce((s,r)=>s+r.call.input,0),output:group.reduce((s,r)=>s+r.call.output,0),
    wrong:count(group,r=>r.mark==='F'),covered:count(group,r=>omitted(r).length===0),
    misses:group.filter(r=>!pass(r)).map(r=>[r.task,r.mark,omitted(r)]),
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
      assert.deepEqual(r.fields,context(r.task,r.arm).fields);
      if (pass(r)||r.mark==='F') assert.equal(r.action,'merge');
    }
    const [full,scent,random]=['full','scent','random'].map(arm=>summary(rows,arm));
    const pairs=tasks.map(task=>{
      const get=arm=>rows.find(r=>r.task===task&&r.arm===arm);
      return {a:get('full'),b:get('scent')};
    });
    const joint=pairs.filter(({a,b})=>pass(a)&&pass(b));
    const cheaper=count(joint,({a,b})=>b.usd<a.usd);
    const jointFull=sumUsd(joint.map(p=>p.a));
    const jointSelected=sumUsd(joint.map(p=>p.b));
    const losses=count(pairs,({a,b})=>pass(a)&&!pass(b));
    const gains=count(pairs,({a,b})=>!pass(a)&&pass(b));
    const savings=full.perPass && scent.perPass ? 1-scent.perPass/full.perPass : null;
    const advance=!losses&&scent.wrong<=full.wrong&&savings>=0.25&&cheaper>=8&&scent.passes>=random.passes+2;
    const finding='Selected sections passed '+scent.passes+'/12 vs '+full.passes+' full and '+random.passes+
      ' random. Lost '+losses+' full passes. Cost per pass changed by '+(-100*savings).toFixed(1)+'%.';
    return {model,full,scent,random,gains,losses,joint:joint.length,jointFull,jointSelected,cheaper,savings,advance,finding};
  });
  return {card,calls:log.outcomes.length,usd:sumUsd(log.outcomes),reports};
}
if (import.meta.main) {
  const {card,...result}=analyze(read('observations'));
  const saved=read('result');
  for (const k of Object.keys(card)) assert.deepEqual(saved[k],card[k]);
  for (const r of result.reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify(result,null,2));
}
