import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd,summarize} from '../../trials/registry.mjs';
import * as low from '../shared-falsifiers/screen.mjs';
import * as high from '../shared-falsifiers/allowance.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/sentinel/'+name+'.json',import.meta.url)));
const plan = read('plan');
const {models,tasks} = plan;
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'6004b2936a4afcae1f068bfc2c39b05b5aaebdffa9d97b635339512f020d09c3');
const count = (xs,f) => xs.filter(f).length;
const mean = xs => xs.reduce((n,x) => n+x,0)/xs.length;
const pairs = xs => xs.flatMap((a,i) => xs.slice(i+1).map(b => [a,b]));
const subsets = models.reduce((sets,m) => [...sets,...sets.map(s => [...s,m])],[[]]);

// One observation is the original A+B union. Never borrow A from another run.
function archive(study) {
  const p = study.read('plan'), log = study.read('observations');
  assert.deepEqual([p.models,p.tasks,p.seed,p.repeats],[models,tasks,plan.seed,1]);
  assert.deepEqual(score(p,log).scores,study.read('result').scores);
  return models.flatMap(model => tasks.map(task => {
    const rows = log.outcomes.filter(r => r.model===model && r.task===task);
    const calls = ['first','independent'].map(a => rows.find(r => r.arm===a));
    const [first,b] = calls;
    const [,pin,provider] = Object.values(study.routes).find(r => r[0]===model);
    for (const {arm,choice,result,mark,call,usd} of calls) {
      assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
      assert.ok(usd>0);
      if (mark==='C'||mark==='I') assert.deepEqual([choice,result],[undefined,undefined]);
      else assert.deepEqual(study.grade(task,arm,JSON.stringify(choice),false,{first}),{choice,result,mark});
    }
    return {model,task,calls,mark:b.mark,falseAlarm:b.result==='falseAlarm',high:study===high};
  }));
}

const small = archive(low);
const schedule = assignments(low.read('plan')).jobs;
const prefix = Object.fromEntries(models.map(m => [m,
  low.blocks(schedule.filter(j => j.model===m)).slice(0,2).map(block => block[0].task)]));
const large = archive(high);

function metrics(rows) {
  const calls = rows.flatMap(r => r.calls);
  return {passes:count(rows,r => r.mark==='P'),cutoffs:count(calls,r => r.mark==='C'),
    invalid:count(calls,r => r.mark==='I'),falseAlarms:count(rows,r => r.falseAlarm),
    highCalls:2*count(rows,r => r.high),usd:sumUsd(calls)};
}
const price = m => ({...m,perPass:m.passes ? m.usd/m.passes : null});
function expected(samples) {
  const averages = Object.keys(samples[0]).map(k => [k,mean(samples.map(s => s[k]))]);
  return price(Object.fromEntries(averages));
}

function compare(early) {
  const sentinel = r => early[r.model].includes(r.task);
  const probes = small.filter(sentinel);
  const cutoffs = models.map(m => metrics(probes.filter(r => r.model===m)).cutoffs);
  const flagged = models.filter((_,i) => cutoffs[i]>=2);
  const policy = routes => {
    const switchCap = r => !sentinel(r) && routes.includes(r.model);
    return [...small.filter(r => !switchCap(r)),...large.filter(switchCap)];
  };
  const adaptive = policy(flagged);
  const draws = subsets.filter(s => s.length===flagged.length).map(policy);
  function report(test) {
    const totals = rows => metrics(rows.filter(test));
    const random = expected(draws.map(totals));
    const observed = price(totals(adaptive));
    return {low:price(totals(small)),adaptive:observed,high:price(totals(large)),random};
  }
  const total = report(() => true);
  assert.equal(total.random.highCalls,total.adaptive.highCalls);
  const later = report(r => !sentinel(r));
  const gap = total.adaptive.passes-total.random.passes;
  assert.ok(Math.abs(gap-(later.adaptive.passes-later.random.passes))<1e-10);
  const signal = gap>0 && total.random.perPass!==null && total.adaptive.perPass<total.random.perPass;
  return {adaptive,report,flagged,cutoffs,total,later,gap,signal,
    randomPasses:draws.map(rows => metrics(rows).passes)};
}

const main = compare(prefix);
const {flagged,cutoffs,total,later,gap,signal,randomPasses} = main;
const routes = models.map((model,i) => {
  const whole = main.report(r => r.model===model);
  const tail = main.report(r => r.model===model && !prefix[model].includes(r.task));
  return {model,early:prefix[model],cutoffs:cutoffs[i],switch:flagged.includes(model),
    laterGain:tail.high.passes-tail.low.passes,...whole};
});

const sensitivity = pairs(tasks).map(early => {
  const split = compare(Object.fromEntries(models.map(m => [m,early])));
  return {early,switches:split.flagged.length,gap:split.gap,signal:split.signal};
});

const saved = process.argv[2]==='--check' ? read('result') : null;
const date = saved?.date ?? new Date().toISOString().slice(0,10);
const choices = {low:small,adaptive:main.adaptive,high:large};
const outcomes = jobs.map(job => {
  const matches = choices[job.arm].filter(r => r.model===job.model && r.task===job.task);
  assert.equal(matches.length,1);
  return {...job,mark:matches[0].mark,usd:0};
});
const result = {...score(plan,{date,planHash,outcomes}),decision:'hold',
  finding:'Switching after two early contracts detected '+total.adaptive.passes+
    ' faults versus '+total.random.passes+' expected with random allocation across the four routes.',
  next:'Measure completion and fault detection separately on fresh randomized task blocks.',
  total,later,flagged,gap,signal,randomPasses,routes,sensitivity};
summarize(plan,result);
if (saved) assert.deepEqual(result,saved);
else console.log(JSON.stringify(result,null,2));
