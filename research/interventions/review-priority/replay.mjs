import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';

const read = path => JSON.parse(readFileSync(new URL(path+'.json',import.meta.url)));
const plan = read('trials/queue/plan');

function load(study, model) {
  const base = '../review-allocation/trials/'+study+'/';
  const log = read(base+'traces');
  const {jobs,planHash} = assignments(read(base+'plan'));
  assert.equal(log.planHash,planHash);
  const rows = log.outcomes.filter(r=>r.model===model);
  assert.equal(rows.length,24);
  return jobs.filter(j=>j.model===model && j.arm==='always').map(job=>{
    const row = rows.find(r=>r.task===job.task);
    assert.ok(row && row.arm===job.arm && row.repeat===job.repeat);
    assert.ok(['F','P'].includes(row.initial) && row.mark==='P');
    assert.ok(typeof row.surprise==='boolean' && typeof row.drift==='boolean');
    assert.equal(row.calls.length,2);
    const call = row.calls[1];
    assert.equal(call.model,model);
    assert.ok(Number.isSafeInteger(call.ms) && call.ms>0 && call.usd>0);
    return {surprise:row.surprise, drift:row.drift, wrong:row.initial==='F', ms:call.ms, usd:call.usd};
  });
}

// Only information available at refresh enters priority. Stable ties preserve arrival order.
export function order(arm, queue) {
  const tier = ({surprise,drift}) => surprise ? 0 : drift ? 1 : 2;
  const flagged = row => Number(!row.surprise && !row.drift);
  const rank = {fifo:()=>0, flagged, tiers:tier}[arm];
  return [...queue].sort((a,b)=>rank(a)-rank(b));
}

export function simulate(queue, slots) {
  const free = Array(slots).fill(0);
  const correct = [], wrong = [];
  for (const job of queue) {
    const lane = free.indexOf(Math.min(...free));
    free[lane] += job.ms;
    (job.wrong ? wrong : correct).push(free[lane]);
  }
  const halfway = free.reduce((sum,t)=>sum+t,0)/(2*slots);
  correct.sort((a,b)=>a-b);
  return {
    correctionMs:wrong.reduce((sum,t)=>sum+t,0),
    pending:wrong.filter(t=>t>halfway).length,
    // Added after scoring to expose delays hidden by the registered tail metric.
    correctMeanMs:correct.reduce((sum,t)=>sum+t,0)/correct.length,
    correctP90Ms:correct[Math.ceil(correct.length*0.9)-1],
    lastMs:Math.max(...free),
  };
}

function evaluate({task,model,arm}) {
  const [study,count] = task.split('/');
  const rows = load(study,model);
  assert.equal(rows.length,24);
  assert.equal(rows.filter(r=>r.wrong).length,12);
  const run = q => simulate(order(arm,q),Number(count));
  const original = run(rows);
  const mean = Object.fromEntries(Object.keys(original).map(key=>[key,0]));
  const rng = createSeededRng(plan.seed);
  for (let n=0; n<4096; n++) {
    const q = [...rows];
    for (let i=q.length-1; i>0; i--) {
      const j = Math.floor(rng()*(i+1));
      [q[i],q[j]] = [q[j],q[i]];
    }
    const result = run(q);
    for (const key of Object.keys(mean)) mean[key] += result[key]/4096;
  }
  return {mean,original};
}

function passes(row, fifo) {
  return row.mean.correctionMs <= 0.8*fifo.mean.correctionMs &&
    row.mean.correctP90Ms <= 1.2*fifo.mean.correctP90Ms &&
    row.mean.lastMs <= 1.05*fifo.mean.lastMs &&
    row.original.correctionMs <= fifo.original.correctionMs;
}

if (import.meta.main) {
  const {jobs,planHash} = assignments(plan);
  const data = {};
  const billed = {};
  for (const job of jobs) {
    const model = data[job.model] ??= {};
    const group = model[job.task] ??= {};
    group[job.arm] = evaluate(job);
    const study = job.task.split('/')[0];
    const fees = billed[job.model] ??= {};
    fees[study] ??= sumUsd(load(study,job.model));
  }
  const outcomes = jobs.map(job=>{
    const group = data[job.model][job.task];
    return {...job, mark:passes(group[job.arm],group.fifo)?'P':'F',usd:0};
  });
  const saved = process.argv.includes('--check') ? read('trials/queue/result') : null;
  const date = saved?.date ?? new Date().toISOString().slice(0,10);
  const card = score(plan,{planHash,date,outcomes});
  const result = {...card,billed,data};
  if (saved) {
    const {finding,next,byModel,...rest} = saved;
    assert.deepEqual(result,rest);
    for (const row of card.scores.filter(x=>x.arm==='tiers')) {
      assert.equal(byModel[row.model].decision,row.marks.includes('F')?'hold':'advance');
    }
  } else console.log(JSON.stringify(result,null,2));
}
