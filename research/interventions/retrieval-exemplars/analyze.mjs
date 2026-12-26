import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks } from './exemplars.mjs';

const read=name=>JSON.parse(readFileSync(new URL('./trials/manifest/'+name+'.json',import.meta.url)));
const plan=read('plan');
assert.deepEqual(plan.tasks,tasks);

function group(rows) {
  const passes=rows.filter(r=>r.mark==='P').length;
  const usd=sumUsd(rows);
  return {
    passes,usd,perPass:passes ? usd/passes : null,
    wrong:rows.filter(r=>r.mark==='F').length,
    cutoffs:rows.filter(r=>r.mark==='C').length,
    invalid:rows.filter(r=>r.mark==='I').length,
    input:rows.reduce((sum,r)=>sum+r.call.input,0),
    output:rows.reduce((sum,r)=>sum+r.call.output,0),
    failures:rows.filter(r=>r.mark!=='P').map(r=>[r.task,r.mark]),
  };
}
export function analyze(log) {
  const card=score(plan,log);
  const reports=plan.models.map((model,i)=>{
    const rows=log.outcomes.filter(r=>r.model===model);
    for (const {call,usd} of rows) {
      assert.equal(call.model,model);
      assert.equal(call.provider,['Meta','Tencent'][i]);
      assert.ok(usd>0 && usd===call.usd);
      for (const tokens of [call.input,call.output]) assert.ok(Number.isInteger(tokens) && tokens>=0);
    }
    const summarize=arm=>group(rows.filter(r=>r.arm===arm));
    const full=summarize('full'),matched=summarize('matched'),unrelated=summarize('unrelated');
    const pairs=tasks.map(task=>{
      const pick=arm=>rows.find(r=>r.task===task && r.arm===arm);
      return {a:pick('full'),b:pick('matched'),c:pick('unrelated')};
    });
    const losses=pairs.filter(({a,b})=>a.mark==='P' && b.mark!=='P').length;
    const gains=pairs.filter(({a,b})=>a.mark!=='P' && b.mark==='P').length;
    const joint=pairs.filter(({a,b})=>a.mark==='P' && b.mark==='P');
    const cheaper=joint.filter(({a,b})=>b.usd<a.usd).length;
    const largestTokenGap=Math.max(...pairs.map(({b,c})=>Math.abs(b.call.input-c.call.input)));
    const savings=full.perPass && matched.perPass ? 1-matched.perPass/full.perPass : null;
    const advance=matched.passes>=9 && !losses && matched.wrong<=full.wrong &&
      matched.passes>=unrelated.passes+2 && savings>=0.25 && cheaper>=7;
    // Exploratory only. Removing a whole family keeps both directions together.
    const leavePairOut=[];
    for (let i=0;i<tasks.length;i+=2) {
      const omitted=tasks.slice(i,i+2);
      const kept=pairs.filter(({a})=>!omitted.includes(a.task));
      const baseline=group(kept.map(r=>r.a)),candidate=group(kept.map(r=>r.b));
      leavePairOut.push({omitted,savings:baseline.perPass && candidate.perPass
        ? 1-candidate.perPass/baseline.perPass : null});
    }
    return {model,full,matched,unrelated,gains,losses,joint:joint.length,cheaper,
      largestTokenGap,savings,advance,leavePairOut};
  });
  return {card,calls:log.outcomes.length,usd:sumUsd(log.outcomes),reports};
}
if (import.meta.main) {
  const {card,...report}=analyze(read('observations'));
  const saved=read('result');
  for (const key of Object.keys(card)) assert.deepEqual(card[key],saved[key]);
  for (const r of report.reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify(report,null,2));
}
