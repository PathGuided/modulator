import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { alternate } from './flash.mjs';
import { tasks } from './edit.mjs';

const read=(id,name)=>JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));

const pass=row=>row.mark==='P';
function totals(rows) {
  const passes=rows.filter(pass).length;
  return {passes,wrong:rows.filter(r=>r.mark==='F').length,
    misses:rows.filter(r=>!pass(r)).map(r=>[r.task,r.mark]),
    perPass:passes?sumUsd(rows)/passes:null,usd:sumUsd(rows),
    input:rows.reduce((s,r)=>s+r.call.input,0),output:rows.reduce((s,r)=>s+r.call.output,0)};
}
export function analyze(log,id) {
  const plan=read(id,'plan');
  const names=id==='ember'?tasks:Object.keys(alternate);
  assert.deepEqual(names,plan.tasks);
  const card=score(plan,log);
  const reports=plan.models.map(model=>{
    const rows=log.outcomes.filter(r=>r.model===model);
    for (const r of rows) {
      assert.equal(r.model,r.call.model);
      assert.equal(r.call.provider,model.startsWith('meta/')?'Meta':'Tencent');
      assert.ok(r.usd>0 && r.usd===r.call.usd);
    }
    const pairs=names.map(task=>{
      const get=arm=>rows.find(r=>r.task===task&&r.arm===arm);
      return {a:get('full'),b:get('named')};
    });
    const compare=xs=>{
      const full=totals(xs.map(x=>x.a));
      const named=totals(xs.map(x=>x.b));
      const savings=full.perPass&&named.perPass ? 1-named.perPass/full.perPass : null;
      return {full,named,savings};
    };
    const {full,named,savings}=compare(pairs);
    const joint=pairs.filter(p=>pass(p.a)&&pass(p.b));
    const cheaper=joint.filter(p=>p.b.usd<p.a.usd).length;
    const losses=pairs.filter(p=>pass(p.a)&&!pass(p.b)).length;
    const advance=named.passes>=9&&!losses&&named.wrong<=full.wrong&&savings>=0.25&&cheaper>=7;
    const drop=pairs.map(p=>compare(pairs.filter(q=>q!==p)).savings);
    return {model,full,named,savings,joint:joint.length,cheaper,losses,advance,
      minSavings:drop.includes(null)?null:Math.min(...drop)};
  });
  return {card,reports,usd:sumUsd(log.outcomes)};
}
if(import.meta.main){
  const original=read('package','result');
  const partial=read('package','receipts');
  assert.equal(sumUsd(partial),original.knownUsd);
  assert.equal(partial.length,28);
  for(const id of ['ember','flash']){
    const log=read(id,'observations');
    if (id==='ember') {
      const retained=partial.filter(r=>r.provider==='Meta');
      const canon=xs=>xs.map(x=>JSON.stringify(x)).sort();
      assert.deepEqual(canon(retained),canon(log.outcomes.map(r=>r.call)));
    }
    const {card,...summary}=analyze(log,id);
    const saved=read(id,'result');
    for(const key of Object.keys(card)) assert.deepEqual(saved[key],card[key]);
    for(const r of summary.reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
    console.log(JSON.stringify(summary,null,2));
  }
}
