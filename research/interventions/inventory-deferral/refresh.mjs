import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {read as first} from './scope.mjs';
import {validate} from './analyze.mjs';
import {batches,read as stable} from './revisions.mjs';
import {compare,replay,sequence} from './replay.mjs';
import {read,routes,revised,changes,stale,all} from './change.mjs';

function append(row,final,charges) {
  return {...row,mark:row.mark==='P'?final.mark:row.mark,
    errors:row.errors+(final.errors??'???????'),usd:sumUsd([row,...charges])};
}

export function edited(job,initial,fresh,updates) {
  const {task,arm,model}=job;
  const current=updates.filter(r=>r.task===task && r.model===model);
  if(!current.length) return sequence(job,initial,fresh,3);
  const prior=sequence(job,initial,fresh,2);
  const direct=current.find(r=>r.arm==='direct');
  if(arm==='direct') return append(prior,direct,[direct]);
  const inventory=current.find(r=>r.arm==='inventory');
  if(inventory.deferred || ['C','I'].includes(inventory.mark)) return append(prior,direct,current);
  return append(prior,inventory,[inventory]);
}

export function analyze(log) {
  const plan=read('plan');
  const card=score(plan,log);
  const initial=first('observations').outcomes;
  const fresh=stable('observations');
  const base=replay(fresh);
  assert.deepEqual(base,stable('result'));
  assert.deepEqual(plan.tasks,changes.map(c=>c[0]));
  const jobs=assignments(stable('plan')).jobs;
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const row of rows) validate(row,pin,provider,batches(row.task)[2],revised);
    const inventories=rows.filter(r=>r.arm==='inventory');
    const incorrect=inventories.filter(r=>r.unsafe || r.overblocked).length;
    const fallbacks=inventories.filter(r=>!r.errors).length;
    const histories=jobs.filter(j=>j.model===model).map(j=>edited(j,initial,fresh.outcomes,rows));
    const report=compare(histories);
    const {reuse,losses,saved}=report;
    const advance=!incorrect && !reuse.falseApprovals && !losses && reuse.passes>=11 &&
      saved!==null && saved>=0.15;
    byModel[model]={...report,incorrect,fallbacks,stableSavings:base.byModel[model].horizons[2].saved,
      decision:advance?'advance':'hold',
      finding:reuse.passes+' of 12 histories passed including the requirement edits. '+incorrect+' refreshed inventories were inexact.',
      next:'Measure how often a real requirement remains stable across separately arriving reviews.'};
  }
  const obsolete={};
  for(const id of plan.tasks) {
    const errors=all(id).map(s=>stale(id,s));
    obsolete[id]={displayed:batches(id)[2].map(s=>stale(id,s)).join(''),
      falseApprovals:errors.filter(x=>x==='A').length,falseRejections:errors.filter(x=>x==='R').length};
  }
  return {...card,byModel,obsolete,finding:'Raw calls cover the changed third batches. Policy decisions cover all three batches.',
    next:'Check which repeated reviews have identical requirements, catalogs and checker versions.'};
}
if(import.meta.main) {
  const result=analyze(read('observations'));
  assert.deepEqual(result,read('result'));
  for (const [model,r] of Object.entries(result.byModel)) console.log(model,r.decision,r.saved);
}
