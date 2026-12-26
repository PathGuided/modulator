import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { policies, offgrid } from './confidence.mjs';

const read=(id,name)=>JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
const pass=row=>row.mark==='P';
const count=(rows,condition)=>rows.filter(condition).length;
function generation(rows) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  return {passes,usd,perPass:passes?usd/passes:null,
    failures:rows.filter(r=>!pass(r)).map(r=>[r.task,r.mark,r.confidence??null,r.errors??null])};
}
export function analyze(log,id) {
  const plan=read(id,'plan');
  assert.deepEqual(plan.tasks,Object.keys(id==='confidence'?policies:offgrid));
  const card=score(plan,log);
  const reports=plan.models.map((model,i)=>{
    const rows=log.outcomes.filter(r=>r.model===model);
    const valid=rows.filter(r=>pass(r)||r.mark==='F');
    for (const r of rows) {
      assert.equal(r.model,r.call.model);
      assert.equal(r.call.provider,['Meta','Tencent'][i]);
      assert.ok(r.usd>0&&r.call.usd===r.usd);
      if (!valid.includes(r)) continue;
      assert.ok(Number.isInteger(r.errors)&&r.errors>=0&&r.errors<=288);
      assert.equal(pass(r),r.errors===0);
      if (r.arm==='estimate') assert.ok(Number.isFinite(r.confidence)&&r.confidence>=0&&r.confidence<=100);
      else assert.equal(r.confidence,undefined);
      for (const x of [r.scan,r.bound]) {
        assert.ok(Number.isInteger(x.reads)&&x.reads>=0&&x.reads<=288);
        assert.equal(typeof x.accepted,'boolean');
      }
      if (pass(r)) assert.equal(r.scan.reads,288);
      if (r.bound.path==='fallback') assert.equal(r.scan.reads,r.bound.reads);
    }
    const arm=name=>rows.filter(r=>r.arm===name);
    const plain=generation(arm('plain'));
    const estimate=generation(arm('estimate'));
    const losses=count(arm('plain'),r=>pass(r)&&!pass(arm('estimate').find(s=>s.task===r.task)));
    const advance=estimate.passes>=plain.passes+2&&!losses&&plain.passes>0&&estimate.perPass<=plain.perPass;
    const total=key=>valid.reduce((sum,r)=>sum+r[key].reads,0);
    const scan=total('scan'),bound=total('bound');
    const wrong=count(valid,r=>!pass(r));
    const disagreements=count(valid,r=>r.scan.accepted!==pass(r)||r.bound.accepted!==pass(r));
    const high=valid.filter(r=>r.confidence>=90);
    const verification={valid:valid.length,wrong,disagreements,scan,bound,
      fallback:count(valid,r=>r.bound.path==='fallback'),
      high:high.length,highWrong:count(high,r=>!pass(r)),
      advance:valid.length>=10&&wrong>0&&!disagreements&&2*bound<=scan};
    return {model,plain,estimate,losses,advance,verification};
  });
  return {card,reports,usd:sumUsd(log.outcomes)};
}
if (import.meta.main) for (const id of ['confidence','offgrid']) {
  const {card,...summary}=analyze(read(id,'observations'),id);
  const saved=read(id,'result');
  for (const key of Object.keys(card)) assert.deepEqual(saved[key],card[key]);
  for (const r of summary.reports) {
    assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
    assert.deepEqual(saved.verification[r.model],r.verification);
  }
  console.log(JSON.stringify(summary,null,2));
}
