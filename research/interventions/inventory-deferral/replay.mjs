import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {read as initial,accepts} from './scope.mjs';
import {analyze} from './analyze.mjs';
import {read,routes,batches,expand} from './revisions.mjs';

const pass=row=>row.mark==='P';
const count=(xs,f)=>xs.filter(f).length;

export function sequence(job,initialRows,fresh,waves) {
  const matches=r=>r.model===job.model && r.task===job.task;
  const inventory=initialRows.find(r=>matches(r) && r.arm==='inventory');
  const direct=initialRows.find(r=>matches(r) && r.arm==='direct');
  if(job.arm==='reuse' && !inventory.deferred && !['I','C'].includes(inventory.mark)) {
    // The original check covered every possible selection, including future waves.
    // An inexact cached checklist would require retaining its individual verdicts.
    assert.equal(inventory.unsafe,0);
    assert.equal(inventory.overblocked,0);
    assert.ok(pass(inventory));
    return {...job,mark:'P',errors:'.'.repeat(7*waves),usd:inventory.usd};
  }
  const rows=[direct,...fresh.filter(r=>matches(r) && r.wave<=waves).sort((a,b)=>a.wave-b.wave)];
  assert.equal(rows.length,waves);
  const mark=rows.find(r=>!pass(r))?.mark??'P';
  const errors=rows.map(r=>r.errors??'???????').join('');
  return {...job,mark,errors,usd:sumUsd(job.arm==='direct'?rows:[inventory,...rows])};
}

function report(rows) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  const errors=rows.map(r=>r.errors).join('');
  return {passes,usd,perPass:passes?usd/passes:null,
    falseApprovals:count([...errors],c=>c==='A'),falseRejections:count([...errors],c=>c==='R'),
    unanswered:count([...errors],c=>c==='?')};
}

export function compare(rows) {
  const base=rows.filter(r=>r.arm==='direct');
  const cached=rows.filter(r=>r.arm==='reuse');
  const direct=report(base),reuse=report(cached);
  const prior=r=>base.find(b=>b.task===r.task);
  const gains=count(cached,r=>pass(r)&&!pass(prior(r)));
  const losses=count(cached,r=>!pass(r)&&pass(prior(r)));
  const saved=direct.perPass && reuse.perPass ? 1-reuse.perPass/direct.perPass : null;
  return {direct,reuse,gains,losses,saved};
}

export function replay(log) {
  const plan=read('plan');
  const first=initial('observations');
  assert.deepEqual(analyze(first),initial('result'));
  assert.deepEqual(plan.tasks,initial('plan').tasks);
  const {jobs,planHash}=assignments(plan);
  assert.equal(log.planHash,planHash);
  const expected=expand(jobs);
  assert.equal(log.outcomes.length,expected.length);
  assert.ok(sumUsd(log.outcomes)<=0.052);
  log.outcomes.forEach(({mark,errors,call,usd,...job},i)=>{
    assert.deepEqual(job,expected[i]);
    const {model,task,wave}=job;
    const [,pin,provider]=Object.values(routes).find(r=>r[0]===model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0);
    if(['I','C'].includes(mark)) return assert.equal(errors,undefined);
    assert.match(errors,/^[.AR]{7}$/);
    assert.equal(mark,errors==='.......'?'P':'F');
    batches(task)[wave-1].forEach((s,j)=>{
      if(errors[j]!=='.') assert.equal(errors[j],accepts(task,s)?'R':'A');
    });
  });
  const series=[1,2,3].map(w=>jobs.map(j=>sequence(j,first.outcomes,log.outcomes,w)));
  const card=score(plan,{planHash,date:log.date,outcomes:series[2]});
  const byModel={};
  for(const model of plan.models) {
    const horizons=series.map(rows=>compare(rows.filter(r=>r.model===model)));
    const {reuse,losses,saved}=horizons[2];
    const advance=!reuse.falseApprovals && !losses && reuse.passes>=11 && saved!==null && saved>=0.15;
    byModel[model]={horizons,decision:advance?'advance':'hold',
      finding:reuse.passes+' of 12 complete sequences passed after three batches with '+losses+' lost versus direct review.',
      next:'Measure reuse frequency and invalidation on fresh revision histories.'};
  }
  return {...card,byModel,newUsd:sumUsd(log.outcomes),
    finding:'Sequence costs include the first batch. Both policies share direct calls on fallback tickets.',
    next:'Check whether a material change in requirements invalidates a reused checklist.'};
}
if(import.meta.main) {
  const card=replay(read('observations'));
  assert.deepEqual(card,read('result'));
  for(const [model,r] of Object.entries(card.byModel))
    console.log(model,r.decision,r.horizons.map(h=>[h.direct.passes,h.reuse.passes,h.saved]));
}
