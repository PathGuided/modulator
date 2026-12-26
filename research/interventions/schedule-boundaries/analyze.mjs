import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks } from './schedule.mjs';

const read=name=>JSON.parse(readFileSync(new URL('./trials/cutoffs/'+name+'.json',import.meta.url)));
const plan=read('plan');
assert.deepEqual(plan.tasks,tasks);
const pass=row=>row.mark==='P';
const count=(rows,predicate)=>rows.filter(predicate).length;

function summarize(rows) {
  const passes=count(rows,pass);
  const valid=rows.filter(r=>r.mark==='F'||pass(r));
  const usd=sumUsd(rows);
  const errors=valid.reduce((s,r)=>s+r.errors,0);
  return {
    passes,usd,perPass:passes?usd/passes:null,
    wrong:valid.length-passes,invalid:count(rows,r=>r.mark==='I'),cutoffs:count(rows,r=>r.mark==='C'),
    extra:valid.reduce((s,r)=>s+r.extra,0),errors,perValid:valid.length?errors/valid.length:null,
    onlyEdges:count(valid,r=>r.edgeOnly),
    failures:rows.filter(r=>!pass(r)).map(r=>[r.task,r.mark,r.errors??null]),
    input:rows.reduce((s,r)=>s+r.call.input,0), output:rows.reduce((s,r)=>s+r.call.output,0),
  };
}

export function analyze(log) {
  const card=score(plan,log);
  const reports=plan.models.map((model,i)=>{
    const rows=log.outcomes.filter(r=>r.model===model);
    for (const row of rows) {
      assert.equal(row.call.provider,['Meta','Tencent'][i]);
      assert.equal(row.call.model,model);
      assert.equal(row.usd,row.call.usd);
      assert.ok(row.usd>0);
      if (pass(row)||row.mark==='F') {
        assert.ok(Number.isInteger(row.errors)&&row.errors>=0&&row.errors<=288);
        assert.ok(Number.isInteger(row.extra)&&row.extra>=0&&row.extra<=row.errors);
        assert.equal(pass(row),row.errors===0);
        assert.equal(typeof row.edgeOnly,'boolean');
        if (row.edgeOnly) assert.ok(row.errors>0&&row.errors<=8);
      }
    }
    const interior=summarize(rows.filter(r=>r.arm==='interior'));
    const boundary=summarize(rows.filter(r=>r.arm==='boundary'));
    const pairs=tasks.map(task=>{
      const get=arm=>rows.find(r=>r.arm===arm&&r.task===task);
      return {a:get('interior'),b:get('boundary')};
    });
    const gains=pairs.filter(({a,b})=>!pass(a)&&pass(b));
    const losses=count(pairs,({a,b})=>pass(a)&&!pass(b));
    const joint=pairs.filter(({a,b})=>pass(a)&&pass(b));
    const cheaper=count(joint,({a,b})=>b.usd<a.usd);
    const savings=boundary.perPass&&interior.perPass?1-boundary.perPass/interior.perPass:null;
    const accuracy=gains.length>=2&&savings!==null&&savings>=0;
    const efficiency=savings>=0.25&&boundary.passes>=10&&cheaper>=8;
    return {
      model,interior,boundary,gains:gains.length,correctedFiles:count(gains,({a})=>a.mark==='F'),
      losses,joint:joint.length,cheaper,savings,
      advance:losses===0&&boundary.wrong<=interior.wrong&&(accuracy||efficiency),
    };
  });
  return {card,reports,calls:log.outcomes.length,usd:sumUsd(log.outcomes)};
}

if (import.meta.main) {
  const {card,...summary}=analyze(read('observations'));
  const saved=read('result');
  for (const key of Object.keys(card)) assert.deepEqual(saved[key],card[key]);
  for (const r of summary.reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify(summary,null,2));
}
