import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {grade,outcome,routes} from '../shared-falsifiers/screen.mjs';

const read = path => JSON.parse(readFileSync(new URL(path+'.json',import.meta.url)));
const plan = read('trials/pairs/plan');
const policies = Object.keys(plan.arms);
const models = Object.values(routes).map(([model])=>model);

// Dispatch uses only route identities. Both positions are uniform in every design.
export function pairs(arm) {
  assert.ok(policies.includes(arm));
  const all = models.flatMap(a=>models.map(b=>[a,b]));
  const chosen = all.filter(([a,b])=>arm==='random' || (arm==='same' ? a===b : a!==b));
  for (const position of [0,1]) for (const model of models) {
    assert.equal(chosen.filter(pair=>pair[position]===model).length,chosen.length/4);
  }
  return chosen;
}

export function evaluate(task, a, b) {
  const choices = [a,b].filter(x=>x!==undefined);
  const unique = [...new Set(choices)];
  const available = unique.length ? outcome(task,unique) : 'missing';
  return {strict:choices.length===2 ? available : 'missing', available,
    duplicate:choices.length===2 && unique.length===1};
}

function records(id) {
  const base = '../shared-falsifiers/trials/'+id+'/';
  const source = read(base+'plan'), log = read(base+'observations');
  score(source,log);
  assert.deepEqual(source.models,models);
  const rows = {};
  for (const task of source.tasks) {
    const byRoute = rows[task] = {};
    for (const [model,pin,provider] of Object.values(routes)) {
      const history = byRoute[model] = {};
      for (const arm of ['first','independent']) {
        const r = log.outcomes.find(x=>x.task===task && x.model===model && x.arm===arm);
        assert.deepEqual([r.call.model,r.call.pin,r.call.provider,r.call.usd],[model,pin,provider,r.usd]);
        assert.ok(r.usd>0);
        if (['I','C'].includes(r.mark)) assert.equal(r.choice,undefined);
        else {
          const answer = grade(task,arm,JSON.stringify(r.choice),false,history);
          assert.deepEqual([answer.mark,answer.result],[r.mark,r.result]);
        }
        history[arm] = r;
      }
    }
  }
  return rows;
}

function compare(rows, arm) {
  const allocation = pairs(arm);
  const counts = {caught:0,missed:0,falseAlarm:0,missing:0,duplicate:0,
    availableCaught:0,availableFalseAlarm:0,cutoffs:0,invalid:0};
  const byFirst = Object.fromEntries(models.map(m=>[m,0]));
  const cells = {}, calls = [];
  for (const [task,byRoute] of Object.entries(rows)) {
    const cell = cells[task] = {caught:0,falseAlarm:0};
    for (const [a,b] of allocation) {
      const first = byRoute[a].first, second = byRoute[b].independent;
      calls.push(first,second);
      const {strict,available,duplicate} = evaluate(task,first.choice,second.choice);
      counts[strict]++;
      if (strict==='caught') byFirst[a]++;
      if (strict in cell) cell[strict]++;
      if (duplicate) counts.duplicate++;
      if (available==='caught') counts.availableCaught++;
      if (available==='falseAlarm') counts.availableFalseAlarm++;
    }
  }
  counts.cutoffs = calls.filter(r=>r.mark==='C').length;
  counts.invalid = calls.filter(r=>r.mark==='I').length;
  const n = allocation.length;
  const usd = sumUsd(calls)/n;
  assert.equal(calls.length,12*n);
  assert.equal(counts.caught+counts.missed+counts.falseAlarm+counts.missing,6*n);
  const cutoffUsd = sumUsd(calls.filter(r=>r.mark==='C'))/n;
  return {n,counts,byFirst,cells,usd,cutoffUsd,perDetection:counts.caught?usd*n/counts.caught:null};
}

function study(id) {
  const rows = records(id);
  const arms = Object.fromEntries(policies.map(arm=>[arm,compare(rows,arm)]));
  const {random,same,different} = arms;
  for (const key of Object.keys(random.counts)) {
    assert.equal(random.counts[key],same.counts[key]+different.counts[key]);
  }
  const beats = control => {
    const d = different, c = control;
    return d.counts.caught*c.n>c.counts.caught*d.n &&
      d.counts.falseAlarm*c.n<=c.counts.falseAlarm*d.n &&
      d.perDetection!==null && c.perDetection!==null && d.perDetection<=c.perDetection;
  };
  for (const arm of Object.values(arms)) {
    assert.ok(Math.abs(random.usd-arm.usd)<1e-12);
    assert.ok(Math.abs(random.cutoffUsd-arm.cutoffUsd)<1e-12);
  }
  return {arms,supports:beats(random) && beats(same)};
}

if (import.meta.main) {
  const {jobs,planHash} = assignments(plan);
  const data = {contracts:study('contracts'),allowance:study('allowance')};
  const outcomes = jobs.map(job=>{
    const [id,task] = job.task.split('/');
    const {arms} = data[id];
    const x = arms[job.arm], y = arms.random;
    const pass = x.cells[task].caught*y.n>y.cells[task].caught*x.n &&
      x.cells[task].falseAlarm*y.n<=y.cells[task].falseAlarm*x.n;
    return {...job,mark:pass?'P':'F',usd:0};
  });
  const saved = process.argv.includes('--check') ? read('trials/pairs/result') : null;
  const date = saved?.date ?? new Date().toISOString().slice(0,10);
  const result = {...score(plan,{planHash,date,outcomes}),decision:'hold',data,
    supports:Object.values(data).every(x=>x.supports)};
  if (saved) {
    const {finding,next,...rest} = saved;
    assert.deepEqual(result,rest);
    for (const [id,{arms}] of Object.entries(data)) {
      console.log(id);
      console.table(Object.fromEntries(Object.entries(arms).map(([arm,r])=>[
        arm,Object.fromEntries(Object.entries(r.counts).map(([k,v])=>[k,v/r.n])),
      ])));
    }
  } else console.log(JSON.stringify(result,null,2));
}
