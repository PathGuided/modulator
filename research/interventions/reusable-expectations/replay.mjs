import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { routes } from '../source-twins/probe.mjs';
import { probes, parse, grade, sets } from './screen.mjs';

export const read = (id,file) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+file+'.json',import.meta.url)));

export function replay(plan,log) {
  const cases = sets[plan.id];
  const tasks = cases.map(c=>c.id);
  const required = Math.ceil(.9*tasks.length);
  assert.deepEqual(plan.tasks,tasks);
  const card = score(plan,log);
  const {jobs} = assignments(plan);
  for (const [index,r] of log.outcomes.entries()) {
    const {answers,calls,reviews,usd,mark,...job} = r;
    assert.deepEqual(job,jobs[index]);
    const expected = probes(job);
    assert.equal(calls.length,expected.length);
    assert.deepEqual(Object.keys(answers),expected.map(p=>p.kind));
    const [model,pin,provider] = Object.values(routes).find(r=>r[0]===job.model);
    for (const [i,{kind,max_tokens}] of expected.entries()) {
      const c = calls[i];
      assert.deepEqual([c.model,c.pin,c.provider],[model,pin,provider]);
      assert.ok(c.usd>0 && Number.isInteger(c.input) && c.input>0 && Number.isInteger(c.output) && c.output>0);
      assert.ok(c.output<=max_tokens || answers[kind]==='C');
      assert.equal(answers[kind],parse(kind,answers[kind],answers[kind]==='C'));
    }
    assert.equal(usd,sumUsd(calls));
    assert.deepEqual({reviews,mark},grade(job.task,answers));
  }
  const byModel = {};
  for (const model of plan.models) {
    const rows = log.outcomes.filter(r=>r.model===model);
    const stats = arm => {
      const items = rows.filter(r=>r.arm===arm);
      const {marks,usd} = card.scores.find(r=>r.model===model && r.arm===arm);
      const answers = items.flatMap(r=>Object.values(r.answers));
      const passes = items.filter(r=>r.mark==='P').length;
      return {passes,usd,perPass:passes?usd/passes:null,marks,
        falseAlarms:items.filter(r=>r.reviews[0].mark==='F').length,
        detections:items.filter(r=>r.reviews[1].mark==='P').length,
        bothWrong:items.filter(r=>r.reviews.every(v=>v.mark==='F')).length,
        cutoffs:answers.filter(a=>a==='C').length,invalid:answers.filter(a=>a==='I').length};
    };
    const direct = stats('direct'), reuse = stats('reuse');
    const changed = (a,b) => tasks.filter((_,i)=>a.marks[i]==='P' && b.marks[i]!=='P');
    const gains = changed(reuse,direct), losses = changed(direct,reuse);
    const exact = cases.filter(c=>rows.find(r=>r.task===c.id && r.arm==='reuse').answers.mask===c.valid.map(Number).join('')).length;
    const ratio = direct.perPass && reuse.perPass ? reuse.perPass/direct.perPass : null;
    const advance = reuse.passes>=required && !losses.length && !reuse.falseAlarms &&
      reuse.detections>=direct.detections && exact>=required && ratio!==null && ratio<=.75;
    byModel[model] = {direct,reuse,gains,losses,exact,ratio,decision:advance?'advance':'hold',
      finding:'Complete pairs changed from '+direct.passes+' to '+reuse.passes+' of '+(tasks.length===10?'ten':tasks.length)+'. '+exact+' masks were fully correct.',
      next:!advance?'Check for systematic errors before reusing a predicted reference.':
        plan.id==='twins'?'Repeat with varied numbers of valid expectations on unrelated tasks.':
        plan.id==='varied'?'Measure reuse on executable regression tests across real revisions.':
        'Test naturally generated candidate examples on unrelated repositories.'};
  }
  const n = Object.values(byModel).filter(r=>r.decision==='advance').length;
  return {...card,byModel,finding:'Reusable judgments qualified on '+n+' of '+plan.models.length+' routes.',
    next:'Stress changes in contract and test inputs before considering reference reuse.'};
}
if (import.meta.main) {
  for (const id of Object.keys(sets)) {
    const card = replay(read(id,'plan'),read(id,'observations'));
    assert.deepEqual(card,read(id,'result'));
    console.log(id,card.finding);
  }
}
