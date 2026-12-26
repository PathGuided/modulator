import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { assignments,score } from '../../trials/paired.mjs';
import { start,edit,call,selected } from './fixtures.mjs';

function permutations(xs) {
  return xs.length ? xs.flatMap(x=>permutations(xs.filter(y=>y!==x)).map(ys=>[x,...ys])) : [[]];
}
const positions=[0,1,2,3,4,5];
const orders=permutations(positions);
const keys=new Map(orders.map((xs,i)=>[xs.join(''),i]));
// Each different modular offset yields six different ordered pairs under label shifts.
const coverage = row => [1,2,3].map(k =>
  6 * new Set(row.slice(k).map((x,i) => (x-row[i]+6)%6)).size);
const spread = orders.find(row => coverage(row).every((count,i) => count === 6*(5-i)));
const templates = {cyclic:positions, williams:[0,1,5,2,4,3], spread};
assert.deepEqual(coverage(templates.williams), [30,12,18]);
assert.deepEqual(spread, [0,2,1,4,5,3]);
function schedule(arm, labels) {
  return positions.map(shift=>keys.get(templates[arm].map(i=>labels[(i+shift)%6]).join('')));
}
function sample(random) {
  const picked=new Set();
  while (picked.size<6) picked.add(Math.floor(random()*orders.length));
  return [...picked];
}

// For k revealing permutations, count the complement of drawing only misses.
function randomDetection(k, budget=6) {
  let miss=1;
  for (let i=0;i<budget;i++) miss*=Math.max(0,orders.length-k-i)/(orders.length-i);
  return 1-miss;
}

const read=(id,name)=>JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
const sum=xs=>xs.reduce((s,x)=>s+x,0);
function evaluate(id,fixture) {
  const plan=read(id,'plan');
  const transforms={...fixture.controls,...fixture.faults};
  assert.deepEqual(Object.keys(transforms),plan.tasks);
  const {jobs,planHash}=assignments(plan);
  // Cache each possible execution. Each virtual suite still has six distinct calls.
  const fails={};
  for (const [name,transform] of Object.entries(transforms)) {
    const outcomes=orders.map(order=>!isDeepStrictEqual(selected(fixture,transform,order),fixture.expected));
    if (Object.hasOwn(fixture.controls,name)) assert.equal(sum(outcomes),0,name);
    fails[name]=outcomes;
  }
  const detects=(name,suite)=>suite.some(i=>fails[name][i]);
  const structured = Object.keys(plan.arms).filter(arm => arm !== 'random');
  const designs = Object.fromEntries(structured.map(arm => [arm, orders.map(o => schedule(arm,o))]));
  const details=Object.keys(fixture.faults).map(name=>{
    const revealing=sum(fails[name]);
    const rates=Object.fromEntries(Object.entries(designs).map(([arm,suites])=>
      [arm,suites.filter(s=>detects(name,s)).length/orders.length]));
    return {name,revealing,random:randomDetection(revealing),...rates};
  });
  const expected=Object.fromEntries(Object.keys(plan.arms).map(arm=>[arm,sum(details.map(d=>d[arm]))]));
  const treatment = plan.primary[1];
  const minGain = Math.min(...details.map(d => d[treatment]-d.random));
  const beatsComparison = treatment === 'spread'
    ? expected.spread > expected.williams
    : expected.williams >= expected.cyclic;
  const advance = expected[treatment] >= expected.random+1 && beatsComparison && minGain >= -0.15;
  // The registry records a finite seeded replay. The decision uses the exact means above.
  const random=createSeededRng(plan.seed);
  const repeats=Array.from({length:plan.repeats},()=>{
    const labels=orders[Math.floor(random()*orders.length)];
    return {random:sample(random), ...Object.fromEntries(structured.map(arm => [arm,schedule(arm,labels)]))};
  });
  const outcomes=jobs.map(job=>{
    const detected=detects(job.task,repeats[job.repeat-1][job.arm]);
    const fault=Object.hasOwn(fixture.faults,job.task);
    return {...job,usd:0,mark:detected===fault?'P':'F'};
  });
  const card=score(plan,{planHash,date:new Date().toISOString().slice(0,10),outcomes});
  const result = {id,expected,minGain,advance,details,card};
  if (process.argv.includes('--explore') && treatment === 'williams') {
    // Revisit the original examples only after scoring the registered designs.
    const suites = orders.map(o => schedule('spread',o));
    result.exploratory = Object.fromEntries(details.map(({name}) =>
      [name, suites.filter(s => detects(name,s)).length / orders.length]));
    result.exploratory.total = sum(Object.values(result.exploratory));
  }
  if (process.argv.includes('--explore') && treatment === 'spread') {
    const randomAt = n => sum(details.map(d => randomDetection(d.revealing,n)));
    let budget = 1;
    while (budget < orders.length && randomAt(budget) < expected.spread) budget++;
    result.exploratory = {budget, before:randomAt(budget-1), at:randomAt(budget)};
  }
  return result;
}

for (const [id,fixture] of [['start',start()],['edit',edit()],['call',call()]]) {
  const {card,...summary}=evaluate(id,fixture);
  if (process.argv.includes('--check')) {
    const result=read(id,'result');
    assert.equal(card.planHash,result.planHash);
    assert.deepEqual(card.scores,result.scores);
    assert.equal(result.decision,summary.advance?'advance':'hold');
    assert.deepEqual(result.exact,summary.expected);
  } else summary.card=card;
  console.log(JSON.stringify(summary));
}
