import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tasks as mixTasks, project as mixProject} from '../consumer-triage/fixtures.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {targets} from './sensitivity.mjs';
import {verify,verifySupplement} from '../consumer-triage/receipts.mjs';
import {read,project as originalProject,tasks as originalTasks} from './screen.mjs';

function compare(rows,transfer) {
  const tasks = transfer ? mixTasks : originalTasks;
  const project = transfer ? mixProject : originalProject;
  const unchanged = r => r.hash===createHash('sha256').update(project(r.task).input.newText.trim()).digest('hex');
  const arm = name => tasks.map(t=>rows.find(r=>r.task===t && r.arm===name));
  const describe = items => {
    const correct = items.filter(r=>r.mark==='P');
    const usd = sumUsd(items);
    return {passes:correct.length,usd,perPass:correct.length?usd/correct.length:null,
      protected:correct.filter(r=>project(r.task).healthy).length,
      widened:correct.filter(r=>!project(r.task).healthy).length,
      retained:items.filter(unchanged).length,
      healthyUsd:sumUsd(items.filter(r=>project(r.task).healthy)),
      changedUsd:sumUsd(items.filter(r=>!project(r.task).healthy)),
      cutoffs:items.filter(r=>r.mark==='C').length,invalid:items.filter(r=>r.mark==='I').length,
      localOnly:items.filter(r=>r.project && r.typeOnly && !r.consumers).length};
  };
  const full = describe(arm('full')), keep = describe(arm('keep')), edit = transfer?null:describe(arm('edit'));
  function contrast(base,candidate) {
    const a = arm(base), b = arm(candidate);
    const stats = describe(b), control = describe(a);
    const delta = (x,y) => tasks.filter((_,i)=>x[i].mark==='P' && y[i].mark!=='P');
    const gains = delta(b,a), losses = delta(a,b);
    const ratio = stats.perPass && control.perPass ? stats.perPass/control.perPass : null;
    const qualifies = stats.passes>=(transfer?26:11) && stats.protected===(transfer?10:6) && !losses.length &&
      ratio!==null && ((gains.length>=2 && ratio<=1) || ratio<=.75);
    return {gains,losses,ratio,qualifies};
  }
  const keepVsFull = contrast('full','keep');
  if (transfer) return {full,keep,keepVsFull,decision:keepVsFull.qualifies?'advance':'hold',
    finding:'Full and optional KEEP passed '+full.passes+' and '+keep.passes+' of 28.',
    next:'Estimate how often an actual change can be retained before selecting the response format.'};
  const editVsFull = contrast('full','edit'), editVsKeep = contrast('keep','edit');
  const specific = editVsFull.qualifies && editVsKeep.qualifies;
  const advance = keepVsFull.qualifies || editVsFull.qualifies;
  return {full,keep,edit,keepVsFull,editVsFull,editVsKeep,specific,decision:advance?'advance':'hold',
    finding:'Full, KEEP with full and KEEP with a literal edit passed '+[full,keep,edit].map(r=>r.passes).join(', ')+' of 12.',
    next:advance?'Repeat qualifying formats on larger interfaces with mixed edits.':'Separate response length from time spent reasoning about the type.'};
}

export function replay(plan,log) {
  const transfer = plan.id==='mix';
  assert.deepEqual(plan.tasks,transfer?mixTasks:originalTasks);
  const card = verify(plan,log);
  const byModel = Object.fromEntries(plan.models.map(m=>[m,compare(log.outcomes.filter(r=>r.model===m),transfer)]));
  if (transfer) return {...card,byModel,
    finding:byModel[plan.models[0]].finding,next:byModel[plan.models[0]].next};
  const n = Object.values(byModel).filter(r=>r.specific).length;
  return {...card,byModel,finding:'A literal edit qualified over both controls on '+n+' routes.',
    next:'Require a benefit over explicit draft retention before adding an edit protocol.'};
}
if (import.meta.main) {
  assert.equal(verifySupplement(read('edits','observations'),targets,read('edits','sensitivity')),0);
  for (const id of ['edits','mix']) {
    const card = replay(read(id,'plan'),read(id,'observations'));
    assert.deepEqual(card,read(id,'result'));
    console.log(id,card.finding);
  }
}
