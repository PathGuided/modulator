import assert from 'node:assert/strict';
import {score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import * as manifest from './screen.mjs';
import * as choices from './choices.mjs';
import * as prerequisites from './prerequisites.mjs';
import { routes } from './screen.mjs';

const pass = row => row.mark==='P';
const count = (xs,f) => xs.filter(f).length;

function diagnostic(rows,{truth,candidates,tickets,requiredKey},plan) {
  if(plan.id==='prerequisites') {
    let acceptedWithoutPrerequisite=0;
    for (const {task,errors} of rows) {
      const {catalog}=tickets.find(t=>t.id===task);
      const key=requiredKey(task);
      const violations=candidates(task).map(items=>
        items.includes(catalog[key.indexOf('A')]) && !items.includes(catalog[key.indexOf('B')]));
      assert.equal(violations.filter(Boolean).length,1);
      acceptedWithoutPrerequisite+=count(violations,(v,i)=>v && errors?.[i]==='A');
    }
    return {acceptedWithoutPrerequisite};
  }
  const flips={possible:0,correct:0,wrong:0,unanswered:0};
  for (let i=0;i<plan.tasks.length;i+=2) {
    const [a,b]=plan.tasks.slice(i,i+2);
    assert.deepEqual(candidates(a),candidates(b));
    const [left,right]=[a,b].map(task=>rows.find(r=>r.task===task).errors);
    truth(a).forEach((value,j)=>{
      if(value===truth(b)[j]) return;
      flips.possible++;
      if(!left||!right) flips.unanswered++;
      else if(left[j]==='.' && right[j]==='.') flips.correct++;
      else flips.wrong++;
    });
  }
  return {flips};
}

function summary(rows,study,plan) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  const errors=rows.map(r=>r.errors||'').join('');
  return {passes,usd,perPass:passes?usd/passes:null,
    falseApprovals:count([...errors],c=>c==='A'),falseRejections:count([...errors],c=>c==='R'),
    incorrectInventories:rows[0].arm==='direct'?null:count(rows,r=>r.classificationErrors>0),
    cutoffs:count(rows,r=>r.mark==='C'),invalid:count(rows,r=>r.mark==='I'),...diagnostic(rows,study,plan)};
}

export function analyze(log,study=manifest) {
  const {tickets,read,applyInventory,requiredKey,truth}=study;
  const plan=read('plan');
  assert.deepEqual(plan.tasks,tickets.map(t=>t.id));
  for (const {id} of tickets) assert.deepEqual(applyInventory(id,requiredKey(id)),truth(id));
  const card=score(plan,log);
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for (const r of rows) {
      assert.equal(r.call.model,model);
      assert.equal(r.call.provider,provider);
      assert.equal(r.call.pin,pin);
      assert.ok(r.usd>0 && r.usd===r.call.usd);
      if (['C','I'].includes(r.mark)) {
        assert.equal(r.errors,undefined);
        continue;
      }
      const target=truth(r.task);
      assert.equal(r.errors.length,target.length);
      assert.match(r.errors,/^[.AR]+$/);
      assert.equal(pass(r),r.errors==='.'.repeat(target.length));
      for (const [j,c] of [...r.errors].entries()) if(c!=='.') assert.equal(c,target[j]?'R':'A');
      if (r.arm!=='direct') {
        assert.ok(Number.isInteger(r.classificationErrors)&&r.classificationErrors>=0&&r.classificationErrors<=requiredKey(r.task).length);
        if(!r.classificationErrors) assert.ok(pass(r));
      }
    }
    const arm=name=>rows.filter(r=>r.arm===name);
    const direct=summary(arm('direct'),study,plan);
    const compare=name=>{
      const group=arm(name);
      const report=summary(group,study,plan);
      const prior=r=>arm('direct').find(p=>p.task===r.task);
      const gains=count(group,r=>pass(r)&&!pass(prior(r)));
      const losses=count(group,r=>!pass(r)&&pass(prior(r)));
      const saved=direct.perPass && report.perPass ? 1-report.perPass/direct.perPass : null;
      const complete=study===prerequisites
        ? report.passes===6 && report.incorrectInventories===0
        : report.passes>=7;
      const advance=complete && !report.falseApprovals && !losses && saved!==null &&
        ((gains>=2 && saved>=0)||saved>=0.25);
      return {...report,gains,losses,saved,decision:advance?'advance':'hold'};
    };
    const blind=compare('blind'),visible=compare('visible');
    byModel[model]={direct,blind,visible,decision:blind.decision,
      finding:'Complete batches out of '+(study===prerequisites?'six':'eight')+' for direct, blind and visible review were '+
        [direct,blind,visible].map(x=>x.passes).join(', ')+'. The separate visible decision was '+visible.decision+'.',
      next:study===prerequisites?'Test whether reviewers defer when a rule cannot be represented.':'Repeat on unfamiliar requirements, including dependencies between items.'};
  }
  return {...card,byModel,finding:'The primary decision compares a blind inventory with direct review.',
    next:study===prerequisites?'Check unsupported requirements before using the checker.':'Check whether the inventory still captures conditional requirements outside the independent membership grammar.'};
}
if(import.meta.main) for (const study of [manifest,choices,prerequisites]) {
  const result=analyze(study.read('observations'),study);
  assert.deepEqual(result,study.read('result'));
  for(const [model,r] of Object.entries(result.byModel)) console.log(model,JSON.stringify(r));
}
