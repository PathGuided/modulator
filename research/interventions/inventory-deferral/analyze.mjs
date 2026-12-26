import assert from 'node:assert/strict';
import {score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {accepts,read,routes,selections,tickets} from './scope.mjs';

const pass=row=>row.mark==='P';
const count=(xs,predicate)=>xs.filter(predicate).length;
const fallback=row=>row.deferred || ['I','C'].includes(row.mark);

function report(rows) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  const mistakes=rows.map(r=>r.errors??'').join('');
  return {passes,usd,perPass:passes?usd/passes:null,
    falseApprovals:count([...mistakes],v=>v==='A'),falseRejections:count([...mistakes],v=>v==='R'),
    invalid:count(rows,r=>r.mark==='I'),cutoffs:count(rows,r=>r.mark==='C')};
}

export function validate(row,pin,provider,options=selections(row.task),rule=accepts) {
  const {model,arm,mark,task,call,errors,deferred,unsafe,overblocked}=row;
  assert.equal(model,call.model);
  assert.equal(pin,call.pin);
  assert.equal(provider,call.provider);
  assert.ok(row.usd>0 && row.usd===call.usd);
  if(deferred!==undefined) {
    assert.equal(arm,'inventory');
    assert.equal(deferred,true);
    assert.equal(mark,'F');
  }
  if(fallback(row)) {
    assert.equal(errors,undefined);
    return;
  }
  assert.match(errors,/^[.AR]{7}$/);
  assert.equal(pass(row),errors==='.......');
  options.forEach((s,i)=>{
    if(errors[i]!=='.') assert.equal(errors[i],rule(task,s)?'R':'A');
  });
  if(arm==='inventory') {
    for(const n of [unsafe,overblocked]) assert.ok(Number.isInteger(n) && n>=0);
    assert.ok(unsafe+overblocked<=128);
    assert.ok(unsafe>=count([...errors],v=>v==='A'));
    assert.ok(overblocked>=count([...errors],v=>v==='R'));
    if(!unsafe && !overblocked) assert.ok(tickets.find(t=>t.id===task).key);
  }
}

export function compare(rows) {
  const baseline=rows.filter(r=>r.arm==='direct');
  const inventory=rows.filter(r=>r.arm==='inventory');
  const matched=r=>baseline.find(d=>d.task===r.task);
  const final=inventory.map(r=>fallback(r)?{...matched(r),usd:sumUsd([matched(r),r])}:r);
  const direct=report(baseline);
  const policy=report(final);
  const saved=direct.perPass && policy.perPass ? 1-policy.perPass/direct.perPass : null;
  const lost=count(final,r=>!pass(r)&&pass(matched(r)));
  const gained=count(final,r=>pass(r)&&!pass(matched(r)));
  const supported=r=>tickets.find(t=>t.id===r.task).key!==null;
  const deferredOutside=count(inventory,r=>r.deferred && !supported(r));
  const deferredInside=count(inventory,r=>r.deferred && supported(r));
  const returned=inventory.filter(r=>!fallback(r));
  const exactInside=count(returned,r=>supported(r) && !r.unsafe && !r.overblocked);
  const inexact=returned.length-exactInside;
  const advance=deferredOutside===6 && exactInside>=5 && !inexact && !policy.falseApprovals &&
    !lost && saved!==null && saved>=0.15;
  return {direct,inventory:report(inventory),policy,saved,lost,gained,deferredOutside,deferredInside,
    exactInside,inexact,fallbacks:count(inventory,fallback),
    decision:advance?'advance':'hold',
    finding:deferredOutside+' of 6 unsupported requests deferred. Direct review passed '+direct.passes+
      ' batches and the policy passed '+policy.passes+' after accounting for fallback.',
    next:'Measure the cost and error rate when the allowed vocabulary is determined before the model call.'};
}

export function analyze(log) {
  const plan=read('plan');
  const card=score(plan,log);
  assert.deepEqual(plan.tasks,tickets.map(t=>t.id));
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const row of rows) validate(row,pin,provider);
    byModel[model]=compare(rows);
  }
  return {...card,byModel,finding:'Raw scores describe individual calls. The decision includes paid direct fallback.',
    next:'Test routing from known task structure before using the checklist.'};
}
if(import.meta.main) {
  const card=analyze(read('observations'));
  assert.deepEqual(card,read('result'));
  for(const [model,result] of Object.entries(card.byModel)) console.log(model,result);
}
