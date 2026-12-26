import assert from 'node:assert/strict';
import {sumUsd} from '../../trials/registry.mjs';
import {targets} from '../consumer-triage/sensitivity.mjs';
import {verify,verifySupplement} from '../consumer-triage/receipts.mjs';
import {project} from '../consumer-triage/fixtures.mjs';
import {compareCombined} from './compare-combined.mjs';
import {compareEffort} from './compare-effort.mjs';
import {compareRetention} from './compare-retention.mjs';
import {read,tasks} from './screen.mjs';

const passed = row => row.mark==='P';
const visiblePass = row => row.typeOnly && row.project;

function compare(rows) {
  const arm = name => tasks.map(task=>rows.find(r=>r.task===task && r.arm===name));
  const a = arm('low'), b = arm('off');
  // The escalation decision never uses external consumers.
  const useLow = b.map(r=>!visiblePass(r));
  const n = useLow.filter(Boolean).length;
  const combined = b.map((r,i)=>useLow[i]?{...a[i],usd:r.usd+a[i].usd}:r);
  const stats = (items,calls) => {
    const correct = items.filter(passed);
    const usd = sumUsd(items);
    return {calls,passes:correct.length,usd,perPass:correct.length?usd/correct.length:null,
      healthy:correct.filter(r=>project(r.task).healthy).length,
      cutoffs:items.filter(r=>r.mark==='C').length,invalid:items.filter(r=>r.mark==='I').length,
      localOnly:items.filter(r=>visiblePass(r) && !passed(r)).length,
      gains:tasks.filter((_,i)=>passed(items[i]) && !passed(a[i])),
      losses:tasks.filter((_,i)=>!passed(items[i]) && passed(a[i]))};
  };
  const low = stats(a,a.length), off = stats(b,b.length), cascade = stats(combined,b.length+n);
  const random = {escalations:n,
    passes:((tasks.length-n)*off.passes+n*low.passes)/tasks.length,
    usd:off.usd+low.usd*n/tasks.length};
  const qualifies = r => r.passes>=24 && r.healthy===10 && !r.losses.length &&
    r.perPass!==null && low.perPass!==null && r.perPass<=low.perPass &&
    (r.gains.length>=3 || r.perPass<=low.perPass*.75);
  const fast = qualifies(off);
  const adaptive = qualifies(cascade) && cascade.passes>off.passes && cascade.passes>random.passes;
  return {low,off,cascade,random,escalated:tasks.filter((_,i)=>useLow[i]),fast,adaptive,
    decision:fast||adaptive?'advance':'hold',
    finding:'Low reasoning, off and escalation passed '+[low,off,cascade].map(r=>r.passes).join(', ')+' of 28.',
    next:fast||adaptive?'Validate on fresh projects at different reasoning allowances.':
      'Measure how often a low-effort repair silently changes an external contract.'};
}

export function replay(plan,log) {
  if (plan.id==='combined') return compareCombined(plan,log);
  if (plan.effort) return compareEffort(plan,log);
  if (plan.id==='retention') return compareRetention(plan,log);
  assert.deepEqual(plan.tasks,tasks);
  const card = verify(plan,log);
  const byModel = Object.fromEntries(plan.models.map(m=>[m,compare(log.outcomes.filter(r=>r.model===m))]));
  const n = Object.values(byModel).filter(r=>r.decision==='advance').length;
  return {...card,byModel,finding:'At least one lower-effort policy qualified on '+n+' of two routes.',
    next:'Evaluate completion and external compatibility separately on new projects.'};
}
if (import.meta.main) {
  assert.equal(verifySupplement(read('types','observations'),targets,read('types','sensitivity')),0);
  for (const id of ['types','retention','declarations','contracts','headroom','combined']) {
    const card = replay(read(id,'plan'),read(id,'observations'));
    assert.deepEqual(card,read(id,'result'));
    console.log(id,card.finding);
  }
}
