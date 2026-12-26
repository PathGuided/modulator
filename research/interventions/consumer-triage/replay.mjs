import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {routes} from '../source-twins/probe.mjs';
import {tasks,diagnostics,read} from './screen.mjs';
import {project} from './fixtures.mjs';

const group = id => diagnostics[id].length ? 'visible' : project(id).healthy ? 'healthy' : 'silent';
const passes = row => row.mark==='P';
const count = (items,fn) => items.filter(fn).length;

function describe(rows) {
  const usd = sumUsd(rows), correct = count(rows,passes);
  const success = label => count(rows,r=>group(r.task)===label && passes(r));
  return {
    passes:correct,usd,perPass:correct ? usd/correct : null,
    visible:success('visible'), silent:success('silent'), healthy:success('healthy'),
    calls:count(rows,r=>r.usd>0),
    cutoffs:count(rows,r=>r.mark==='C'), invalid:count(rows,r=>r.mark==='I'),
    localOnly:count(rows,r=>r.project && r.typeOnly && !r.consumers),
  };
}

function compare(rows) {
  const arm = name => tasks.map(task=>rows.find(r=>r.arm===name && r.task===task));
  const a = arm('direct'), b = arm('routed');
  // Route with public compiler diagnostics only. Grade the preserved file
  // using the original acceptance label checked independently in qualify.mjs.
  const skipped = b.map(row=>diagnostics[row.task].length ? row : {
    task:row.task,usd:0,mark:project(row.task).healthy?'P':'F',
    project:true,typeOnly:true,consumers:project(row.task).healthy,
  });
  const changed = (x,y) => tasks.filter((_,i)=>passes(x[i]) && !passes(y[i]));
  const direct = describe(a), routed = describe(b), skip = describe(skipped);
  const gains = changed(b,a), losses = changed(a,b);
  const advance = gains.length-losses.length>=2 && gains.some(t=>group(t)==='silent') &&
    !losses.some(t=>group(t)==='healthy') && routed.visible>=direct.visible &&
    routed.perPass!==null && direct.perPass!==null && routed.perPass<=direct.perPass;
  return {direct,routed,skip,gains,losses,decision:advance?'advance':'hold',
    finding:'Routing moved accepted declarations from '+direct.passes+' to '+routed.passes+
      ' of 28. Skipping locally clean projects gave '+skip.passes+'.',
    next:advance?'Replicate on unfamiliar consumers with new starting drafts.':
      'Look for independent evidence of a broken contract before discarding a compiling draft.'};
}

export function replay(plan,log) {
  assert.deepEqual(plan.tasks,tasks);
  assert.deepEqual(plan.models,Object.values(routes).map(r=>r[0]));
  const {jobs} = assignments(plan);
  const card = score(plan,log);
  const observed = new Map();
  for (const [i,row] of log.outcomes.entries()) {
    const {call,usd,mark,hash,typeOnly,project,consumers,...job} = row;
    assert.deepEqual(job,jobs[i]);
    const [model,pin,provider] = Object.values(routes).find(r=>r[0]===row.model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0 && Number.isInteger(call.input) && call.input>0 && Number.isInteger(call.output) && call.output>0);
    if (['I','C'].includes(mark)) {
      assert.deepEqual([hash,typeOnly,project,consumers],Array(4).fill(undefined));
      continue;
    }
    assert.match(hash,/^[a-f0-9]{64}$/);
    const flags = [typeOnly,project,consumers];
    assert.ok(flags.every(x=>typeof x==='boolean'));
    assert.equal(mark,flags.every(Boolean)?'P':'F');
    const key = row.task+':'+hash;
    if (observed.has(key)) assert.deepEqual(observed.get(key),flags);
    observed.set(key,flags);
  }
  const byModel = Object.fromEntries(plan.models.map(model=>[model,compare(log.outcomes.filter(r=>r.model===model))]));
  const qualified = count(Object.values(byModel),r=>r.decision==='advance');
  return {...card,byModel,finding:'Compiler-directed review qualified on '+qualified+' of four routes.',
    next:'Check whether the compiler distinguishes a needed edit from an edit that only adds risk.'};
}

if (import.meta.main) {
  const card = replay(read('repair','plan'),read('repair','observations'));
  assert.deepEqual(card,read('repair','result'));
  console.log(card.finding);
}
