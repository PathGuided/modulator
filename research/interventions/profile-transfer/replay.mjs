import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';

const read = path => JSON.parse(readFileSync(new URL(path+'.json',import.meta.url)));
const plan = read('./trials/interfaces/plan');
const families = ['batch-edits','failure-groups','build-closure','product-catalog','unit-normalization'];
const pass = row => row.mark==='P';
const cost = rows => sumUsd(rows)/rows.filter(pass).length;

function load(family,phase) {
  const path='../'+family+'/trials/'+phase+'/';
  const source=read(path+'plan'), result=read(path+'result'), charges=read(path+'charges');
  assert.equal(digest(source),result.planHash);
  assert.equal(charges.planHash,result.planHash);
  assert.deepEqual(source.models,plan.models);
  assert.deepEqual(source.primary,['control','tool']);
  assert.equal(source.repeats,1);
  assert.equal(source.tasks.length,phase==='pilot'?8:12);
  const pairs=plan.models.map(model=>{
    const pick=arm=>{
      const match=r=>r.model===model && r.arm===arm;
      const {marks,usd}=result.scores.find(match);
      const prices=charges.rows.find(match).usd;
      assert.equal(marks.length,source.tasks.length);
      assert.equal(prices.length,marks.length);
      const rows=prices.map((usd,i)=>({usd,mark:marks[i]}));
      assert.equal(sumUsd(rows),usd);
      return rows;
    };
    const manual=pick('control'), tool=pick('tool');
    return source.tasks.map((task,i)=>({task:family+'-'+task,manual:manual[i],tool:tool[i]}));
  });
  return {pairs,arms:source.arms};
}

function eligible(pairs) {
  // For a deletion, preserve the same maximum of one miss and two non-cheaper pairs.
  const tools=pairs.map(p=>p.tool);
  return tools.filter(pass).length>=pairs.length-1 &&
    pairs.every(p=>!pass(p.manual)||pass(p.tool)) &&
    pairs.filter(p=>pass(p.manual)&&pass(p.tool)&&p.tool.usd<p.manual.usd).length>=pairs.length-2 &&
    cost(tools)<=0.75*cost(pairs.map(p=>p.manual));
}
const offers = {
  either:(a,b)=>a||b, own:a=>a, other:(_,b)=>b, both:(a,b)=>a&&b,
  always:()=>true, never:()=>false,
};
function fit(family) {
  const {pairs,arms}=load(family,'pilot');
  const use=pairs.map(eligible);
  const flips=pairs.map((group,i)=>group.filter((_,j)=>
    eligible(group.filter((_,k)=>j!==k))!==use[i]).length);
  const pilotUsd=pairs.map(group=>sumUsd(group.flatMap(p=>[p.manual,p.tool])));
  return {family,arms,use,flips,pilotUsd,tasks:pairs[0].map(p=>p.task)};
}

export function replay(date) {
  const pilots=families.map(fit);
  const tests=pilots.map(p=>{
    const {pairs,arms}=load(p.family,'replication');
    assert.deepEqual(arms,p.arms);
    assert.ok(pairs[0].every(row=>!p.tasks.includes(row.task)));
    return pairs;
  });
  assert.deepEqual(tests.flatMap(x=>x[0].map(r=>r.task)),plan.tasks);
  const outcomes=[];
  const reports=plan.models.map((model,i)=>{
    const select=arm=>pilots.map(p=>offers[arm](p.use[i],p.use[1-i]));
    function apply(arm) {
      const use=select(arm);
      return tests.flatMap((pair,j)=>pair[i].map(p=>({
        task:p.task,...(use[j]?p.tool:p.manual),
      })));
    }
    const reference=apply('either');
    const policies=Object.keys(plan.arms).map(arm=>{
      const rows=apply(arm);
      for (const {task,mark} of rows) outcomes.push({task,mark,model,arm,repeat:1,usd:0});
      const enabled=select(arm);
      return {arm,enabled:families.filter((_,j)=>enabled[j]),passes:rows.filter(pass).length,
        gains:rows.filter((r,j)=>pass(r)&&!pass(reference[j])).length,
        losses:rows.filter((r,j)=>!pass(r)&&pass(reference[j])).length,
        usd:sumUsd(rows),perPass:cost(rows),savings:1-cost(rows)/cost(reference)};
    });
    const own=policies.find(p=>p.arm==='own');
    return {model,policies,additionalPilotUsd:sumUsd(pilots.map(p=>({usd:p.pilotUsd[i]}))),
      advance:!own.losses&&own.savings>=0.15};
  });
  return {reports,pilot:pilots.map(({family,use,flips})=>({family,use,flips})),
    card:score(plan,{date,planHash:digest(plan),outcomes})};
}
if (import.meta.main) {
  const saved=read('./trials/interfaces/result');
  const {card,reports,pilot}=replay(saved.date);
  for (const key of Object.keys(card)) assert.deepEqual(saved[key],card[key]);
  for (const r of reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify({reports,pilot},null,2));
}
