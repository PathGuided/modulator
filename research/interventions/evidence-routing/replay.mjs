import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {routes} from '../source-twins/probe.mjs';
import {grade,read,tasks,ticket} from './screen.mjs';

const pass = row => row.mark==='P';
const count = (rows,predicate) => rows.filter(predicate).length;
const family = task => ticket(task).family;
const clean = row => row.task.endsWith('-clean');

function compare(rows) {
  const arm = name => tasks.map(task => rows.find(r => r.task===task && r.arm===name));
  const original = arm('direct'), narrowed = arm('filtered');
  // Choose from the measured relation alone. Grades and labels enter only below.
  const selected = original.map((r,i) => ticket(r.task).choices[0].violates ? narrowed[i] : r);
  function describe(items) {
    const passes = count(items,pass), usd = sumUsd(items);
    const changes = (a,b) => a.filter((r,i) => pass(r) && !pass(b[i])).map(r => r.task);
    return {
      passes,usd,perPass:passes ? usd/passes : null,
      clean:count(items,r => clean(r) && pass(r)),
      target:count(items,r => r.task.endsWith('-target') && pass(r)),
      other:count(items,r => r.task.endsWith('-other') && pass(r)),
      rules:count(items,r => family(r.task)==='rules' && pass(r)),
      writes:count(items,r => family(r.task)==='writes' && pass(r)),
      cutoffs:count(items,r => r.mark==='C'),invalid:count(items,r => r.mark==='I'),
      cleanRegressions:count(items,r => clean(r) && r.mark==='F'),
      gains:changes(items,original),losses:changes(original,items),
    };
  }
  const direct = describe(original), filtered = describe(narrowed), triggered = describe(selected);
  const k = count(selected,r => r.arm==='filtered'), n = tasks.length;
  // Every ticket has inclusion probability k/n. Price a pass as the ratio of expectations.
  const expected = key => ((n-k)*direct[key]+k*filtered[key])/n;
  const passes = expected('passes'), usd = expected('usd');
  const random = {filtered:k,passes,usd,perPass:passes ? usd/passes : null};
  const {gains,losses,perPass} = triggered;
  const advance = triggered.passes>=direct.passes+2 && !losses.length &&
    triggered.passes>=filtered.passes && triggered.passes>random.passes &&
    ['rules','writes'].every(f => gains.some(task => family(task)===f)) &&
    perPass!==null && direct.perPass!==null && perPass<=direct.perPass;
  return {direct,filtered,triggered,random,decision:advance?'advance':'hold',
    finding:'Filtering on '+k+' observed failures gave '+triggered.passes+' passes versus '+
      direct.passes+' with direct review and '+filtered.passes+' with filtering throughout.',
    next:advance?'Repeat on new tasks with independently chosen probes.':
      'Check which errors survive filtering before using the trigger on builds.'};
}

export function replay(plan,log) {
  assert.equal(plan.id,'triage');
  assert.deepEqual(plan.tasks,tasks);
  assert.equal(plan.repeats,1);
  assert.deepEqual(plan.models,Object.values(routes).map(([model]) => model));
  assert.deepEqual(Object.keys(plan.arms),['direct','filtered']);
  const {jobs} = assignments(plan);
  const card = score(plan,log);
  for (const [i,{call,usd,mark,id,...job}] of log.outcomes.entries()) {
    assert.deepEqual(job,jobs[i]);
    const [model,pin,provider] = Object.values(routes).find(([m]) => m===job.model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0 && Number.isInteger(call.input) && call.input>0 &&
      Number.isInteger(call.output) && call.output>0 && (call.output<=1536 || mark==='C'));
    const expected = grade(job.task,job.arm,String(id),mark==='C');
    assert.equal(mark,expected.mark);
    assert.equal(id,expected.id);
  }
  const byModel = Object.fromEntries(plan.models.map(model =>
    [model,compare(log.outcomes.filter(r => r.model===model))]));
  const qualified = count(Object.values(byModel),r => r.decision==='advance');
  return {...card,byModel,
    finding:'Filtering on observed violations qualified on '+qualified+' of '+plan.models.length+' routes.',
    next:'Measure the cost of obtaining suitable probes and candidate repairs on real builds.'};
}

if (import.meta.main) {
  const result = replay(read('triage','plan'),read('triage','observations'));
  assert.deepEqual(result,read('triage','result'));
  console.log(result.finding);
}
