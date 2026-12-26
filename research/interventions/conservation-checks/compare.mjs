import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks as permutations } from './permutation.mjs';
import { tasks as layout } from './layout.mjs';
import { tasks as priority } from './priority.mjs';
import { tasks as operations } from './operations.mjs';

const read = (id,name)=>JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
const pass = row=>row.mark==='P';
const wrong = row=>row.mark==='F' && !row.blocked;
const count = (rows,predicate)=>rows.filter(predicate).length;

function totals(rows) {
  const passes=count(rows,pass);
  return {
    passes,usd:sumUsd(rows),perPass:passes ? sumUsd(rows)/passes : null,
    output:rows.reduce((n,r)=>n+r.call.output,0),
    wrong:count(rows,wrong),blocked:count(rows,r=>r.blocked),
    invalid:count(rows,r=>r.mark==='I'),cutoffs:count(rows,r=>r.mark==='C'),
    balancedErrors:count(rows,r=>wrong(r)&&!r.missing&&!r.unbalanced),
  };
}

export function compare(log,id,contrast) {
  const designs={operations,permutations,priority,layout};
  assert.ok(Object.hasOwn(designs,id));
  const plan=read(id,'plan');
  const {tasks}=plan;
  const [baseline,arm]=contrast ?? plan.primary;
  assert.deepEqual(tasks,designs[id]);
  const [minPasses,minCheaper]=tasks.length===12?[10,6]:[12,8];
  const card=score(plan,{...log,outcomes:log.rows});
  const reports=[];
  for (const [index,model] of plan.models.entries()) {
    const rows=log.rows.filter(r=>r.model===model);
    for (const row of rows) {
      assert.equal(row.call.model,model);
      assert.equal(row.call.provider,['Meta','Tencent'][index]);
      assert.ok(row.usd>0 && row.usd<0.01 && row.usd===row.call.usd);
      if (pass(row)||row.mark==='F') {
        for (const key of ['missing','unbalanced','blocked']) assert.equal(typeof row[key],'boolean');
        if (pass(row)||['moves','maps'].includes(row.arm)) assert.ok(!row.missing&&!row.unbalanced&&!row.blocked);
      }
    }
    const direct=totals(rows.filter(r=>r.arm===baseline));
    const candidate=totals(rows.filter(r=>r.arm===arm));
    const savings=direct.perPass && candidate.perPass ? 1-candidate.perPass/direct.perPass : null;
    const pairs=tasks.map(task=>{
      const get=arm=>rows.find(r=>r.arm===arm && r.task===task);
      return {task,a:get(baseline),b:get(arm)};
    });
    const gains=pairs.filter(({a,b})=>!pass(a)&&pass(b));
    const losses=pairs.filter(({a,b})=>pass(a)&&!pass(b));
    const joint=pairs.filter(({a,b})=>pass(a)&&pass(b));
    const cheaper=count(joint,({a,b})=>b.usd<a.usd);
    const accuracy=gains.length>=2 && savings!==null && savings>=0;
    const efficiency=savings>=0.25 && candidate.passes>=minPasses && cheaper>=minCheaper;
    const advance=!losses.length && candidate.wrong<=direct.wrong && (accuracy||efficiency);
    reports.push({
      model,baseline,arm,direct,candidate,savings,advance,cheaper,joint:joint.length,
      gains:gains.map(({task,a})=>[task,a.mark]),losses:losses.map(({task,b})=>[task,b.mark]),
      fixedWrong:count(gains,({a})=>wrong(a)),fixedCutoffs:count(gains,({a})=>a.mark==='C'),
    });
  }
  return {calls:log.rows.length,usd:sumUsd(log.rows),card,reports};
}

if (import.meta.main) {
  const id=process.argv.includes('--layout')?'layout':process.argv.includes('--priority')?'priority':process.argv.includes('--operations')?'operations':'permutations';
  const {calls,usd,card,reports}=compare(read(id,'observations'),id);
  const result=read(id,'result');
  for (const k of Object.keys(card)) assert.deepEqual(card[k],result[k]);
  for (const r of reports) assert.equal(result.byModel[r.model].decision,r.advance?'advance':'hold');
  if (id==='layout') {
    for (const pair of [['columns','rows'],['rows','moves']]) {
      reports.push(...compare(read(id,'observations'),id,pair).reports);
    }
  }
  console.log(JSON.stringify({calls,usd,reports},null,2));
}
