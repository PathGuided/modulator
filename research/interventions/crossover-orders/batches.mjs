import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/batches/'+name+'.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);

// Six synthetic receipts, scored by the same function that grades the actual study.
// Use binary fractions for prices so the exact oracle needs no rounding tolerance.
const ledger = {
  ...plan, id:'receipts', tasks:['build','lint','test'], models:['offline/example'],
  arms:{a:'old',b:'new'}, primary:['a','b'], repeats:1, budgetUsd:1,
};
const receiptHash = assignments(ledger).planHash;
const date = '2026-01-01';
const rows = [
  ['build','a','P',4,70], ['build','b','F',8,150],
  ['lint','a','I',3,110], ['lint','b','P',4,140],
  ['test','a','C',9,170], ['test','b','P',6,70],
].map(([task,arm,mark,price,elapsedMs]) =>
  ({model:ledger.models[0],repeat:1,task,arm,mark,usd:price/64,elapsedMs}));
const expected = { planHash:receiptHash, date, scores:[
  {model:ledger.models[0],arm:'a',marks:'PIC',usd:16/64,elapsedMs:350},
  {model:ledger.models[0],arm:'b',marks:'FPP',usd:18/64,elapsedMs:360},
] };

// Each mutant corrupts the later record using its predecessor's original fields.
const faults = {
  price: (a,b) => a.usd === b.usd ? {...b,usd:0} : b,
  clock: (a,b) => a.elapsedMs === b.elapsedMs ? {...b,elapsedMs:0} : b,
  cap: (a,b) => a.usd+b.usd > 16/64 ? {...b,usd:16/64-a.usd} : b,
  status: (a,b) => [a.mark,b.mark].sort().join('') === 'CI' ? {...b,mark:'F'} : b,
  task: (a,b) => a.task === b.task ? {...b,mark:a.mark} : b,
  sticky: (a,b) => a.mark === 'I' && b.mark === 'F' ? {...b,mark:'I'} : b,
};
const groups = ['batch','stream'];
const controls = {original:xs => xs, reverse:xs => xs.toReversed()};
const adapters = {...controls};
for (const mode of groups) {
  for (const [name, mutate] of Object.entries(faults)) {
    adapters[mode+'-'+name] = xs => xs.map((b,i) =>
      i && (mode === 'stream' || i%2) ? mutate(xs[i-1],b) : b);
  }
}
assert.deepEqual(Object.keys(adapters),plan.tasks);

function permutations(items) {
  return items ? [...items].flatMap(x => permutations(items.replace(x,'')).map(s => x+s)) : [''];
}
const orders = permutations('012345');
const batch = ['012345','103254','241530','354102','435021','520413'];
const spread = [...'012345'].map((_,d) => [...'021453'].map(x => (Number(x)+d)%6).join(''));
function schedules(template, pairs) {
  assert.equal(new Set(template).size,6);
  assert.ok(template.every(row => orders.includes(row)));
  const keys = template.flatMap(row => row.match(/../g).map(p => [...p].sort().join('')));
  assert.equal(new Set(keys).size,pairs);
  return orders.map(labels => template.map(row => [...row].map(x => labels[x]).join('')));
}
const designs = {batch:schedules(batch,15), spread:schedules(spread,9)};
const hits = new Map();
const details = [];
for (const [task, adapt] of Object.entries(adapters)) {
  const failures = new Set(orders.filter(order => {
    const outcomes = adapt([...order].map(i => rows[i]));
    return !isDeepStrictEqual(expected,score(ledger,{planHash:receiptHash,date,outcomes}));
  }));
  hits.set(task,failures);
  assert.equal(failures.size === 0,Object.hasOwn(controls,task),task);
  if (!failures.size) continue;
  const rate = suites => suites.filter(s => s.some(x => failures.has(x))).length/720;
  let miss = 1;
  for (let i=0; i<6; i++) miss *= Math.max(0,720-failures.size-i)/(720-i);
  details.push({task,revealing:failures.size,random:1-miss,spread:rate(designs.spread),batch:rate(designs.batch)});
}
const summarize = mode => {
  const items = details.filter(x => x.task.startsWith(mode+'-'));
  const patterns = new Set(items.map(d => [...hits.get(d.task)].join(',')));
  assert.equal(patterns.size,items.length);
  return Object.fromEntries(Object.keys(plan.arms).map(arm =>
    [arm,items.reduce((sum,d) => sum+d[arm],0)]));
};
const exact = {batch:summarize('batch'),stream:summarize('stream')};
const target = exact.batch;
const advance = ['random','spread'].every(arm =>
  target.batch > target[arm] && target.batch-target[arm] >= 0.25*(6-target[arm]) &&
  details.filter(d => d.task.startsWith('batch-')).every(d => d.batch >= d[arm]-0.15));

const rng = createSeededRng(plan.seed);
const pick = () => Math.floor(rng()*720);
const suites = Array.from({length:plan.repeats}, () => {
  const i = pick();
  const random = new Set();
  while (random.size < 6) random.add(orders[pick()]);
  return {random:[...random], spread:designs.spread[i], batch:designs.batch[i]};
});
const outcomes = jobs.map(job => {
  const detected = suites[job.repeat-1][job.arm].some(o => hits.get(job.task).has(o));
  return {...job,usd:0,mark:detected === Object.hasOwn(controls,job.task) ? 'F' : 'P'};
});
const card = score(plan,{planHash,date:new Date().toISOString().slice(0,10),outcomes});
const result = {...card,decision:advance?'advance':'hold',exact,details};
if (process.argv.includes('--check')) {
  const {finding,next,...saved} = read('result');
  assert.deepEqual({...result,date:saved.date},saved);
} else console.log(JSON.stringify(result,null,2));
