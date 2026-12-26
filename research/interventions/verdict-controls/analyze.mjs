import assert from 'node:assert/strict';
import {score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import * as release from './review.mjs';
import * as patch from './patch.mjs';

const pass=r=>r.mark==='P';
const error=r=>r.mark==='F';
const released=r=>error(r)&&['release','accept'].includes(r.verdict);
const count=(rows,f)=>rows.filter(f).length;

export function signal(original,probe) {
  if(!probe?.verdict || !original.verdict) return false;
  const reversed=original.verdict!==probe.verdict;
  return probe.arm==='relevant'?!reversed:reversed;
}

// Each priority class shares any remaining slots uniformly across ties.
export function audit(queue,slots) {
  const ordered=[...queue].sort((a,b)=>Number(b.flag)-Number(a.flag)||a.confidence-b.confidence);
  let found=0,falseReleases=0;
  while(slots>0) {
    const first=ordered.shift();
    const group=[first];
    while(ordered.length && ordered[0].flag===first.flag && ordered[0].confidence===first.confidence)
      group.push(ordered.shift());
    const take=Math.min(group.length,slots);
    found+=count(group,error)*take/group.length;
    falseReleases+=count(group,released)*take/group.length;
    slots-=take;
  }
  return {found,falseReleases};
}

function summarize(rows,tasks) {
  const arm=name=>rows.filter(r=>r.arm===name);
  const original=arm('original');
  const valid=original.filter(r=>r.verdict);
  const slots=Math.floor(valid.length/4);
  const controls={};
  for(const name of ['confidence','repeat','irrelevant','relevant']) {
    const probes=arm(name);
    const queue=valid.map(r=>{
      const probe=probes.find(p=>p.task===r.task);
      return {...r,flag:signal(r,probe),missing:!!probe&&!probe.verdict};
    });
    controls[name]={...audit(queue,slots),
      flaggedErrors:count(queue,r=>r.flag&&error(r)),
      flaggedCorrect:count(queue,r=>r.flag&&pass(r)),
      missing:count(queue,r=>r.missing),
      policyUsd:sumUsd([...original,...probes])};
  }
  const {irrelevant,repeat,confidence}=controls;
  const errors=count(valid,error);
  const advance=errors>=2 && [repeat,confidence].every(b=>
    irrelevant.found>=b.found+1 && irrelevant.falseReleases>=b.falseReleases) &&
    irrelevant.policyUsd<=1.25*repeat.policyUsd;
  const complete=count(tasks,t=>rows.filter(r=>r.task===t).every(pass));
  return {slots,eligible:valid.length,errors,falseReleases:count(valid,released),
    heldGood:errors-count(valid,released),complete,controls,
    cutoffs:count(rows,r=>r.mark==='C'),invalid:count(rows,r=>r.mark==='I'),
    decision:advance?'advance':'hold',
    finding:errors+' original errors among '+valid.length+' verdicts. All four calls were correct on '+complete+' of 12 tasks.',
    next:errors<2?'Seek tasks with documented original mistakes before comparing audit policies.':
      'Check whether additional detections justify a second call compared with direct verification.'};
}

export function analyze(log,study=release) {
  const {read,routes,grade,tasks}=study;
  const plan=read('plan');
  const card=score(plan,log);
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const {task,arm,call,usd,mark,verdict,confidence} of rows) {
      assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
      assert.ok(usd>0);
      if(mark==='I'||mark==='C') assert.ok(verdict===undefined&&confidence===undefined);
      else assert.deepEqual(grade(task,arm,JSON.stringify({verdict,confidence}),false),{mark,verdict,confidence});
    }
    byModel[model]=summarize(rows,tasks);
  }
  const total=metric=>Object.values(byModel).reduce((n,r)=>n+metric(r),0);
  const errors=total(r=>r.errors);
  const finding=study===release && Object.values(byModel).every(r=>r.complete===tasks.length)
    ? 'All 192 release decisions were correct. There were no original errors to rank for audit.'
    : 'Irrelevant edits brought '+total(r=>r.controls.irrelevant.found)+' of '+errors+
      ' original errors to audit in expectation versus '+total(r=>r.controls.repeat.found)+' for identical repeats.';
  return {...card,byModel,finding,
    next:'Compare any promising trigger with checking the underlying evidence directly.'};
}
if(import.meta.main) for(const study of [release,patch]) {
  const result=analyze(study.read('observations'),study);
  assert.deepEqual(result,study.read('result'));
  for(const [model,r] of Object.entries(result.byModel)) console.log(model,r.decision,r.finding);
}
