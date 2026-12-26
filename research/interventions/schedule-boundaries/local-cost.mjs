import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { assignments, score } from '../../trials/paired.mjs';
import { verify } from './window-check.mjs';

const file = name => new URL('./trials/local-cost/'+name+'.json', import.meta.url);
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
const day = 288;
const config = file('windows');
const oracle = {
  maintenance:[[15,23]],
  backup:[[0,5],[145,147],[286,287]],
  sync:[[60,63],[150,151],[239,241]],
  retry:[[52,52],[129,129]],
  handover:[[72,113]],
  heartbeat:[[186,188]],
};
assert.deepEqual(Object.keys(oracle), Object.keys(read('windows').windows));
const requests = Object.fromEntries(plan.tasks.map(task => [task,
  Object.entries(oracle).map(([profile,ranges]) => {
    const bits = Array.from({length:day}, (_,i) => Number(ranges.some(([a,b]) => a<=i && i<=b)));
    if (task==='early') bits[0] ^= 1;
    if (task==='late') bits[day-1] ^= 1;
    if (task==='omitted') bits.fill(0);
    if (task==='invalid') bits.pop();
    return JSON.stringify({profile, revision:task==='stale'?26:27, bitmap:bits.join('')});
  })]));

function render(windows) {
  const result = Buffer.alloc(day, '0');
  for (const [start,length] of windows) {
    const first = Math.ceil(start/5);
    const stop = Math.ceil((start+length)/5);
    result.fill('1', first, Math.min(day,stop));
    if (stop>day) result.fill('1', 0, stop-day);
  }
  return result.toString('ascii');
}

// All arms pay for opening a fresh config snapshot and decoding the selected profile.
function run(arm, request, stats) {
  const {revision,windows} = JSON.parse(readFileSync(config,'utf8'));
  const input = JSON.parse(request);
  if (!Number.isInteger(revision) || input.revision!==revision ||
      !Object.hasOwn(windows,input.profile) || typeof input.bitmap!=='string' ||
      input.bitmap.length!==day || /[^01]/.test(input.bitmap)) return 'invalid';
  const intervals = windows[input.profile].map(([clock,n]) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock) || !Number.isInteger(n) || n<=0 || n>1440)
      throw new Error('Invalid window');
    const [h,m] = clock.split(':').map(Number);
    return [60*h+m,n];
  });
  if (arm==='render') return render(intervals)===input.bitmap ? 'accept':'reject';
  const {accepted,path} = verify(arm, input.bitmap, intervals.length, i => {
    stats.queries++;
    return intervals.some(([start,n]) => (5*i-start+1440)%1440 < n) ? '1':'0';
  });
  if (path==='fallback') stats.fallback++;
  return accepted ? 'accept':'reject';
}

const targets = {clean:'accept',early:'reject',late:'reject',omitted:'reject',stale:'invalid',invalid:'invalid'};
function measure({arm,task}, sweeps) {
  const stats = {queries:0,fallback:0,errors:0};
  const start = performance.now();
  for (let s=0; s<sweeps; s++) {
    for (const input of requests[task]) {
      if (run(arm,input,stats)!==targets[task]) stats.errors++;
    }
  }
  const us = (performance.now()-start)*1000/(sweeps*requests[task].length);
  return {us:+us.toFixed(4),queries:stats.queries/sweeps,fallback:stats.fallback/sweeps,errors:stats.errors};
}

const check = process.argv.includes('--check');
const saved = check && read('result');
const date = check ? saved.date : new Date().toISOString().slice(0,10);
if (!check) for (let i=0; i<2; i++) for (const j of jobs) if (j.repeat===1) measure(j,40);
const data = {};
const outcomes = jobs.map(job => {
  const {arm,task,repeat} = job;
  const group = data[task] ??= {};
  const row = measure(job, check?1:40);
  const time = check ? saved.data[task][arm].us[repeat-1] : row.us;
  assert.ok(Number.isFinite(time) && time>0);
  const record = group[arm] ??= {us:[],queries:row.queries,fallback:row.fallback};
  assert.equal(row.queries,record.queries);
  assert.equal(row.fallback,record.fallback);
  record.us.push(time);
  return {...job,mark:row.errors?'F':'P',usd:0};
});
const card = score(plan,{planHash,date,outcomes});
const valid = ['clean','early','late','omitted'];
const sum = (arm,i) => valid.reduce((acc,t) => acc+data[t][arm].us[i],0);
const wins = Array.from({length:plan.repeats},(_,i) =>
  sum('bound',i)<=0.8*Math.min(sum('scan',i),sum('render',i))).filter(Boolean).length;
const advance = wins>=7 && outcomes.every(r=>r.mark==='P');
const result = {...card,decision:advance?'advance':'hold',wins,data};
if (check) {
  const {finding,next,environment,...measured} = saved;
  assert.deepEqual(result,measured);
} else {
  console.log(JSON.stringify({...result,environment:[process.version,process.platform,process.arch]},null,2));
}
