import assert from 'node:assert/strict';
import { cases } from './fresh.mjs';
import { study, read } from './screen.mjs';
import { routes } from '../source-twins/probe.mjs';
import { assignments, score } from '../../trials/paired.mjs';

import { cases as history } from '../reusable-expectations/history/index.mjs';
import * as rotation from './rotation.mjs';
import { policies } from './policies.mjs';

export function replay(plan,log) {
  const rotating = plan.id==='rotation';
  const {tasks,prompt,grade} = rotating ? rotation : study(plan.id==='menu' ? undefined : plan.id==='fixes' ? history : cases);
  assert.deepEqual(plan.tasks,tasks);
  const {jobs} = assignments(plan);
  const card = score(plan,log);
  for (const [i,row] of log.outcomes.entries()) {
    const {call,usd,mark,id,...job} = row;
    assert.deepEqual(job,jobs[i]);
    const [model,pin,provider] = Object.values(routes).find(r => r[0]===job.model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0 && Number.isInteger(call.input) && call.input>0 && Number.isInteger(call.output) &&
      call.output>0 && (call.output<=(rotating?rotation.config(job.arm).max_tokens:1024) || mark==='C'));
    const expected = grade(job.task,job.arm,String(id),mark==='C');
    assert.equal(expected.mark,mark);
    assert.equal(expected.id,id);
    if (rotating) {
      const list = prompt(job.task,'slow').split('\n');
      assert.equal(list.length,6);
      const reverse = [...list.slice(0,3),...list.slice(3).reverse()];
      assert.equal(prompt(job.task,job.arm),(job.arm.endsWith('Reverse') ? reverse : list).join('\n'));
    } else assert.equal(prompt(job.task,'residual'),prompt(job.task,'all').split('\n').filter(x=>!/^\d match /.test(x)).join('\n'));
  }
  if (rotating) return {...card,...policies(plan,log)};
  const byModel = {};
  for (const model of plan.models) {
    const rows = log.outcomes.filter(r=>r.model===model);
    const stats = arm => {
      const items = rows.filter(r=>r.arm===arm);
      const {marks,usd} = card.scores.find(r=>r.model===model && r.arm===arm);
      const passed = items.filter(r=>r.mark==='P').map(r=>r.task);
      const count = fn => items.filter(fn).length;
      const clean = r => r.task.endsWith('-correct');
      return {
        passes:passed.length, usd, perPass:passed.length ? usd/passed.length : null,
        completePairs:passed.filter(t=>t.endsWith('-correct') && passed.includes(t.replace(/correct$/,'buggy'))).length,
        detections:count(r=>!clean(r) && r.mark==='P'),
        cleanFalseAlarms:count(r=>clean(r) && r.mark==='F'),
        wrongWitnesses:count(r=>!clean(r) && r.mark==='F' && r.id!==0),
        missedByZero:count(r=>!clean(r) && r.id===0),
        cutoffs:count(r=>r.mark==='C'),invalid:count(r=>r.mark==='I'), marks,
      };
    };
    const all = stats('all'), residual = stats('residual');
    const changed = (a,b) => tasks.filter((_,i)=>a.marks[i]==='P' && b.marks[i]!=='P');
    const gains = changed(residual,all), losses = changed(all,residual);
    const ratio = all.perPass && residual.perPass ? residual.perPass/all.perPass : null;
    const advance = residual.passes >= .8*tasks.length && losses.length===0 &&
      !residual.cleanFalseAlarms && !residual.wrongWitnesses && ratio!==null &&
      ((gains.length>=2 && ratio<=1) || ratio<=.75);
    byModel[model] = {all,residual,gains,losses,ratio,
      decision:advance?'advance':'hold',
      finding:'Filtering changed passes from '+all.passes+' to '+residual.passes+' of '+tasks.length+' and complete pairs from '+all.completePairs+' to '+residual.completePairs+'.',
      next:advance?'Check generalization with natural candidate generation and execution costs.':'Separate errors in judging a single prediction from errors in searching a list.'};
  }
  const n = Object.values(byModel).filter(r=>r.decision==='advance').length;
  return {...card,byModel,finding:'Filtering qualified on '+n+' of '+plan.models.length+' routes.',
    next:'Check both faulty and clean outcomes before pursuing a model profile.'};
}

if (import.meta.main) {
  for (const id of ['menu','fresh','speed','rotation','fixes']) {
    const actual = replay(read(id,'plan'),read(id,'observations'));
    assert.deepEqual(actual,read(id,'result'));
    console.log(id,actual.finding);
  }
}
