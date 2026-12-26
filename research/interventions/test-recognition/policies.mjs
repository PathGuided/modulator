import assert from 'node:assert/strict';
import { select } from './rotation.mjs';
import { sumUsd } from '../../trials/registry.mjs';

// Reuse the same independent physical calls. Each policy pays only for the calls
// it would have made. The host does not see marks when deciding whom to call.
function simulate(rows) {
  const answers = Object.fromEntries(rows.map(({arm,id})=>[arm,id]));
  const {mirror,identical,rotate,retry} = select(answers);
  const calls = Object.fromEntries(rows.map(r=>[r.arm,r]));
  const deliver = (answer, ...arms) => {
    const used = [...new Set([...arms,answer])].map(name=>calls[name]);
    return {...calls[answer],usd:sumUsd(used),calls:used.length};
  };
  return {
    slow:deliver('slow'), fast:deliver('fast'),
    mirror:deliver(mirror,'fast','fastReverse'),
    identical:deliver(identical,'fast','fastRepeat'),
    rotate:deliver(rotate,'slow'), retry:deliver(retry,'slow'),
  };
}

export function policies(plan,log) {
  const byModel = {};
  for (const model of plan.models) {
    const runs = plan.tasks.map(task=>simulate(log.outcomes.filter(r=>r.model===model && r.task===task)));
    const describe = (name,control) => {
      const changes = (a,b) => plan.tasks.filter((_,i)=>runs[i][a].mark==='P' && runs[i][b].mark!=='P');
      const items = runs.map(r=>r[name]);
      const passes = items.filter(r=>r.mark==='P').length;
      const usd = sumUsd(items);
      const wrong = r => r.mark==='F' && r.id!==0;
      return {passes,usd,perPass:passes ? usd/passes : null,
        calls:items.reduce((n,r)=>n+r.calls,0),
        unresolved:items.filter(r=>r.id===undefined).length,
        falseAlarms:items.filter(r=>wrong(r) && r.task.endsWith('-correct')).length,
        wrongWitnesses:items.filter(r=>wrong(r) && r.task.endsWith('-buggy')).length,
        misses:items.filter(r=>r.id===0 && r.task.endsWith('-buggy')).length,
        ...(control ? {gains:changes(name,control),losses:changes(control,name),
          newAccusations:items.filter((r,i)=>wrong(r) && !wrong(runs[i][control])).map(r=>r.task)} : {})};
    };
    const slow = describe('slow'), fast = describe('fast');
    const mirror = describe('mirror','slow'), identical = describe('identical','slow');
    const rotate = describe('rotate','retry'), retry = describe('retry','slow');
    const escalations = mirror.calls-2*runs.length;
    const fraction = escalations/runs.length;
    assert.ok(fraction>=0 && fraction<=1);
    const random = {
      escalations, passes:fast.passes*(1-fraction)+slow.passes*fraction,
      usd:sumUsd(log.outcomes.filter(r=>r.model===model && ['fast','fastReverse'].includes(r.arm)))+fraction*slow.usd,
    };
    const agreements = runs.filter(r=>r.mirror.calls===2);
    const wrongAgreements = agreements.filter(r=>r.mirror.mark!=='P').map(r=>r.mirror.task);
    const mirrorPass = mirror.passes>=18 && mirror.falseAlarms+mirror.wrongWitnesses===0 &&
      !mirror.losses.length && slow.perPass!==null && mirror.perPass<=.75*slow.perPass &&
      mirror.passes>=identical.passes && mirror.passes>random.passes;
    const rotatePass = rotate.gains.length>=2 && !rotate.losses.length && !rotate.newAccusations.length &&
      retry.perPass!==null && rotate.perPass<=retry.perPass;
    byModel[model] = {slow,fast,mirror,identical,rotate,retry,random,wrongAgreements,mirrorPass,rotatePass,
      decision:mirrorPass||rotatePass?'advance':'hold',
      finding:'Reversing quick reviews gave '+mirror.passes+' passes versus '+slow.passes+' with low reasoning. Reversing unfinished reviews gave '+rotate.passes+' versus '+retry.passes+' on a plain retry.',
      next:mirrorPass||rotatePass?'Repeat qualifying policies on new contracts.':'Test narrower questions before spending a second call on agreement.'};
  }
  return {byModel,finding:'Of two routes, '+Object.values(byModel).filter(r=>r.mirrorPass).length+
    ' qualified for escalation by order reversal and '+Object.values(byModel).filter(r=>r.rotatePass).length+' for reversed retries.',
    next:'Verify recovery of unfinished calls separately from detection of wrong answers.'};
}
