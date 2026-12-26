import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sumUsd} from '../../trials/registry.mjs';
import {verify} from '../consumer-triage/receipts.mjs';
import {project} from '../incremental-types/screen.mjs';
import {tasks,prompt,effort} from './retention.mjs';

function summarize(rows) {
  const arm = name=>tasks.map(task=>rows.find(r=>r.task===task && r.arm===name));
  function describe(name) {
    const items = arm(name);
    const correct = items.filter(r=>r.mark==='P');
    const protectedCount = correct.filter(r=>project(r.task).healthy).length;
    const usd = sumUsd(items);
    const original = r => createHash('sha256').update(project(r.task).input.newText.trim()).digest('hex');
    return {passes:correct.length,usd,perPass:correct.length?usd/correct.length:null,
      protected:protectedCount,widened:correct.length-protectedCount,
      unchanged:items.filter(r=>r.hash===original(r)).length,
      cutoffs:items.filter(r=>r.mark==='C').length,invalid:items.filter(r=>r.mark==='I').length,
      localOnly:items.filter(r=>r.project && r.typeOnly && !r.consumers).length};
  }
  const low = describe('low'), off = describe('off'), lowKeep = describe('lowKeep'), offKeep = describe('offKeep');
  const wins = (x,y)=>arm(x).filter((r,i)=>r.mark==='P' && arm(y)[i].mark!=='P').map(r=>r.task);
  const gains = wins('offKeep','low'), losses = wins('low','offKeep');
  const keepSpecific = offKeep.protected>off.protected && !wins('off','offKeep').some(t=>!project(t).healthy);
  const ratio = offKeep.perPass && low.perPass ? offKeep.perPass/low.perPass : null;
  const advance = offKeep.protected===6 && offKeep.widened>=5 && !losses.length &&
    offKeep.passes>=Math.max(off.passes,lowKeep.passes) && ratio!==null &&
    ((gains.length>=3 && ratio<=1) || ratio<=.75);
  return {low,off,lowKeep,offKeep,gains,losses,keepSpecific,ratio,decision:advance?'advance':'hold',
    finding:'With full output, low and off passed '+low.passes+' and '+off.passes+
      ' of 12. Allowing KEEP gave '+lowKeep.passes+' and '+offKeep.passes+'.',
    next:advance?'Replicate with longer modules and independently sampled changes.':'Check clean and changed callers separately before adopting this format.'};
}

export function compareRetention(plan,log) {
  assert.deepEqual(plan.tasks,tasks);
  for (const id of tasks) {
    for (const suffix of ['','Keep']) {
      assert.equal(prompt(id,'low'+suffix),prompt(id,'off'+suffix));
      assert.equal(effort('off'+suffix),'none');
      assert.equal(effort('low'+suffix),'low');
    }
  }
  const card = verify(plan,log);
  const byModel = Object.fromEntries(plan.models.map(m=>[m,summarize(log.outcomes.filter(r=>r.model===m))]));
  const n = Object.values(byModel).filter(r=>r.decision==='advance').length;
  return {...card,byModel,finding:'Off with optional retention qualified on '+n+' of two routes.',
    next:'Separate the effect of reasoning effort from the contribution of draft retention.'};
}
